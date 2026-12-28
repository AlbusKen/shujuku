/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const { mockSaveSettings, mockNotifyNoticeSettingsChanged } = vi.hoisted(() => ({
  mockSaveSettings: vi.fn(() => ({ saved: true, storageType: 'tavern' as const })),
  mockNotifyNoticeSettingsChanged: vi.fn(),
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: mockSaveSettings,
}));

vi.mock('../../../src/shared/notice-hub', async () => {
  const actual = await vi.importActual<typeof import('../../../src/shared/notice-hub')>(
    '../../../src/shared/notice-hub',
  );
  return {
    ...actual,
    notifyNoticeSettingsChanged_ACU: mockNotifyNoticeSettingsChanged,
  };
});

import { settings_ACU } from '../../../src/service/runtime/state-manager';
import {
  isContentReplaceEnabledBySettings,
  readRawLegacyContentReplaceEnabled_ACU,
} from '../../../src/service/optimization/content-replace-gate';
import { ACU_V2_STORAGE_KEY } from '../../../src/shared/v2-ui-state';
import { useDevOptionsStore } from '../../../src/presentation-v2/stores/dev-options-store';
import {
  createDefaultIndependentModulesConfig_ACU,
  ensureIndependentModulesMigrated_ACU,
  isIndependentModuleEnabled_ACU,
  readIndependentModulesState_ACU,
  registerDeveloperFlagMirror_ACU,
  resetIndependentModulesToDefault_ACU,
  setIndependentModuleEnabled_ACU,
  syncIndependentModuleMirrors_ACU,
} from '../../../src/service/settings/independent-modules-service';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function ensureTestLocalStorage(): Storage {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  const storage = createMemoryStorage();
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  });
  return storage;
}

function resetSettingsForTest(): void {
  delete settings_ACU.independentModules;
  delete settings_ACU.continuationPageEnabled;
  delete settings_ACU.externalImportPageEnabled;
  delete settings_ACU.worldSimulationPageEnabled;
  settings_ACU.desktopPetEnabled = true;
  settings_ACU.storageMode = 'native';
  settings_ACU.apiPresets = [];
  settings_ACU.defaultApiPresetName = '';
  settings_ACU.tableApiPreset = '';
  settings_ACU.plotApiPreset = '';
  settings_ACU.apiConfig = {
    url: '',
    apiKey: '',
    model: '',
    useMainApi: true,
    sendViaTavern: true,
    max_tokens: 60000,
    temperature: 1.0,
    promptPostProcessing: 'merge_tools',
    customApiFormat: 'openai_compat',
  };
  settings_ACU.plotSettings = {
    agentWorldbookControl: { mode: 'manual' },
  };
  settings_ACU.contentOptimizationSettings = {
    enabled: false,
  };
}

describe('independent-modules-service', () => {
  beforeEach(() => {
    resetSettingsForTest();
    mockSaveSettings.mockReset();
    mockSaveSettings.mockReturnValue({ saved: true, storageType: 'tavern' });
    mockNotifyNoticeSettingsChanged.mockReset();
    registerDeveloperFlagMirror_ACU(() => {});
    ensureTestLocalStorage().removeItem(ACU_V2_STORAGE_KEY);
  });

  afterEach(() => {
    registerDeveloperFlagMirror_ACU(() => {});
    ensureTestLocalStorage().removeItem(ACU_V2_STORAGE_KEY);
  });

  it('全新安装初始化：仅 deskPet 为 true，其余 7 个模块为 false', () => {
    const res = ensureIndependentModulesMigrated_ACU({ legacyUiTier: null, isFreshInstall: true });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.migrated).toBe(true);
      expect(res.config.schemaVersion).toBe(1);
      expect(res.config.migratedFromLegacy).toBe(true);
      expect(res.config.enabled).toEqual({
        agent: false,
        continuation: false,
        worldSimulation: false,
        externalImport: false,
        contentReplace: false,
        deskPet: true,
        sqlConsole: false,
        developer: false,
      });
    }
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
  });

  it('老用户轻量档位迁移：uiTierV2=low 且旧默认未设 false 时，不自动开启 continuation 与 externalImport', () => {
    settings_ACU.continuationPageEnabled = undefined;
    settings_ACU.externalImportPageEnabled = undefined;
    settings_ACU.desktopPetEnabled = false;
    const res = ensureIndependentModulesMigrated_ACU({ legacyUiTier: 'low', isFreshInstall: false });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.config.enabled.continuation).toBe(false);
      expect(res.config.enabled.externalImport).toBe(false);
      expect(res.config.enabled.deskPet).toBe(false);
      expect(res.config.enabled.agent).toBe(false);
    }
  });

  it('老用户进阶/高级与显式开启迁移：保留实际启用模块，且未显式开启 Agent 接管时默认不自动开启 agent', () => {
    settings_ACU.storageMode = 'sqlite';
    settings_ACU.worldSimulationPageEnabled = true;
    settings_ACU.contentOptimizationSettings = { enabled: true };
    const res = ensureIndependentModulesMigrated_ACU({
      legacyUiTier: 'medium',
      isFreshInstall: false,
      legacyDeveloperEnabled: true,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.config.enabled.agent).toBe(false);
      expect(res.config.enabled.continuation).toBe(true);
      expect(res.config.enabled.externalImport).toBe(true);
      expect(res.config.enabled.worldSimulation).toBe(true);
      expect(res.config.enabled.contentReplace).toBe(true);
      expect(res.config.enabled.sqlConsole).toBe(true);
      expect(res.config.enabled.developer).toBe(true);
    }
  });

  it('老用户旧全局配置显式启用 Agent 接管时，迁移保留 agent=true', () => {
    settings_ACU.plotSettings = { agentWorldbookControl: { mode: 'agent' } };
    const res = ensureIndependentModulesMigrated_ACU({
      legacyUiTier: 'medium',
      isFreshInstall: false,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.config.enabled.agent).toBe(true);
    }
  });

  it('老用户幂等迁移与未迁移只读推断：不重复保存且不隐式写回', () => {
    settings_ACU.contentOptimizationSettings = { enabled: true };
    expect(isIndependentModuleEnabled_ACU('contentReplace')).toBe(true);
    expect(settings_ACU.independentModules).toBeUndefined();
    expect(mockSaveSettings).not.toHaveBeenCalled();

    const first = ensureIndependentModulesMigrated_ACU({ legacyUiTier: 'low', isFreshInstall: false });
    expect(first.ok).toBe(true);
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);

    const second = ensureIndependentModulesMigrated_ACU({ legacyUiTier: 'high', isFreshInstall: false });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.migrated).toBe(false);
      expect(second.config.enabled.sqlConsole).toBe(false);
    }
    expect(mockSaveSettings).toHaveBeenCalledTimes(1);
  });

  it('损坏态读取：不改写原始 settings_ACU.independentModules，返回结构化错误，运行时门控全部 fail-closed，且拒绝单项写入', () => {
    (settings_ACU as any).independentModules = { schemaVersion: 1, enabled: { agent: 'yes' } };
    const read = readIndependentModulesState_ACU();
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.code).toBe('invalid_field_type');
      expect(read.rawValue).toEqual({ schemaVersion: 1, enabled: { agent: 'yes' } });
    }
    expect((settings_ACU as any).independentModules.enabled.agent).toBe('yes');
    expect(isIndependentModuleEnabled_ACU('deskPet')).toBe(false);
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(false);
    expect(isIndependentModuleEnabled_ACU('developer')).toBe(false);

    const write = setIndependentModuleEnabled_ACU('agent', true);
    expect(write.ok).toBe(false);

    const migrate = ensureIndependentModulesMigrated_ACU();
    expect(migrate.ok).toBe(false);
    expect(mockSaveSettings).not.toHaveBeenCalled();
  });

  it('损坏态结构校验：拒绝非对象、错误 schemaVersion、缺失字段与非法 migratedFromLegacy', () => {
    for (const broken of [
      null,
      'broken',
      [],
      { schemaVersion: 2, enabled: createDefaultIndependentModulesConfig_ACU().enabled },
      { schemaVersion: 1, migratedFromLegacy: 'yes', enabled: createDefaultIndependentModulesConfig_ACU().enabled },
      { schemaVersion: 1, enabled: { agent: true } },
    ]) {
      (settings_ACU as any).independentModules = broken;
      const res = readIndependentModulesState_ACU();
      expect(res.ok).toBe(false);
      expect((settings_ACU as any).independentModules).toEqual(broken);
    }
  });

  it('损坏态显式修复：resetIndependentModulesToDefault_ACU 写入全新默认值并恢复可写', () => {
    (settings_ACU as any).independentModules = 'broken';
    const reset = resetIndependentModulesToDefault_ACU();
    expect(reset.ok).toBe(true);
    expect(isIndependentModuleEnabled_ACU('deskPet')).toBe(true);
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(false);

    const write = setIndependentModuleEnabled_ACU('agent', true);
    expect(write.ok).toBe(true);
    expect(isIndependentModuleEnabled_ACU('agent')).toBe(true);
  });

  it('写入同步与保存失败回滚：同步各旧镜像字段并在保存失败时回滚', () => {
    const initial = ensureIndependentModulesMigrated_ACU({ legacyUiTier: null, isFreshInstall: true });
    expect(initial.ok).toBe(true);

    expect(setIndependentModuleEnabled_ACU('contentReplace', true).ok).toBe(true);
    expect(settings_ACU.contentOptimizationSettings.enabled).toBe(true);

    expect(setIndependentModuleEnabled_ACU('continuation', true).ok).toBe(true);
    expect(settings_ACU.continuationPageEnabled).toBe(true);

    expect(setIndependentModuleEnabled_ACU('worldSimulation', true).ok).toBe(true);
    expect(settings_ACU.worldSimulationPageEnabled).toBe(true);

    expect(setIndependentModuleEnabled_ACU('externalImport', true).ok).toBe(true);
    expect(settings_ACU.externalImportPageEnabled).toBe(true);

    expect(setIndependentModuleEnabled_ACU('deskPet', false).ok).toBe(true);
    expect(settings_ACU.desktopPetEnabled).toBe(false);

    mockSaveSettings.mockReturnValueOnce({ saved: false, storageType: 'memory', error: '写入失败' } as any);
    const failed = setIndependentModuleEnabled_ACU('deskPet', true);
    expect(failed.ok).toBe(false);
    expect(isIndependentModuleEnabled_ACU('deskPet')).toBe(false);
    expect(settings_ACU.desktopPetEnabled).toBe(false);
  });

  it('权威源同步：切换配置档时以服务端 independentModules.enabled.developer 覆盖本地 devOptions 镜像', () => {
    let mirrored = false;
    registerDeveloperFlagMirror_ACU((v) => {
      mirrored = v;
    });
    setIndependentModuleEnabled_ACU('developer', true);
    expect(mirrored).toBe(true);
    settings_ACU.independentModules.enabled.developer = false;
    syncIndependentModuleMirrors_ACU();
    expect(mirrored).toBe(false);
  });

  it('缺省参数迁移：自动从 localStorage 读取 uiTierV2 与 devOptions 并识别老用户', () => {
    ensureTestLocalStorage().setItem(
      ACU_V2_STORAGE_KEY,
      JSON.stringify({
        uiTierV2: { tier: 'high' },
        devOptions: { developerOptionsEnabled: true },
      }),
    );

    const res = ensureIndependentModulesMigrated_ACU();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.migrated).toBe(true);
      expect(res.config.enabled.agent).toBe(false);
      expect(res.config.enabled.continuation).toBe(true);
      expect(res.config.enabled.externalImport).toBe(true);
      expect(res.config.enabled.sqlConsole).toBe(true);
      expect(res.config.enabled.developer).toBe(true);
    }
  });

  it('dev-options-store 初始化注册镜像回调：服务端 developer 开关单向覆盖本地 store 与持久化', () => {
    ensureTestLocalStorage().setItem(
      ACU_V2_STORAGE_KEY,
      JSON.stringify({ devOptions: { developerOptionsEnabled: true } }),
    );
    ensureIndependentModulesMigrated_ACU({ legacyUiTier: null, isFreshInstall: true });
    setActivePinia(createPinia());

    const devOptions = useDevOptionsStore();
    expect(devOptions.developerOptionsEnabled).toBe(false);

    const enabledRes = setIndependentModuleEnabled_ACU('developer', true);
    expect(enabledRes.ok).toBe(true);
    expect(devOptions.developerOptionsEnabled).toBe(true);

    settings_ACU.independentModules.enabled.developer = false;
    syncIndependentModuleMirrors_ACU();
    expect(devOptions.developerOptionsEnabled).toBe(false);
    const persisted = JSON.parse(ensureTestLocalStorage().getItem(ACU_V2_STORAGE_KEY) || '{}');
    expect(persisted?.devOptions?.developerOptionsEnabled).toBe(false);
  });

  it('损坏态 fail-closed：历史 contentOptimizationSettings/desktopPetEnabled 为 true 时运行时门控均返回 false，仅原始迁移读数保留 true', () => {
    settings_ACU.contentOptimizationSettings = { enabled: true };
    settings_ACU.desktopPetEnabled = true;
    (settings_ACU as any).independentModules = { schemaVersion: 99, enabled: 'broken' };

    expect(readRawLegacyContentReplaceEnabled_ACU()).toBe(true);
    expect(isContentReplaceEnabledBySettings()).toBe(false);
    expect(isIndependentModuleEnabled_ACU('deskPet')).toBe(false);
  });

  it('开关 deskPet 或重置默认变更 deskPet 状态且保存成功时调用 notifyNoticeSettingsChanged_ACU', () => {
    ensureIndependentModulesMigrated_ACU({ legacyUiTier: null, isFreshInstall: true });
    mockNotifyNoticeSettingsChanged.mockClear();

    // 非 deskPet 模块变化不触发桌宠刷新通知
    expect(setIndependentModuleEnabled_ACU('agent', true).ok).toBe(true);
    expect(mockNotifyNoticeSettingsChanged).not.toHaveBeenCalled();

    // 关闭 deskPet 且保存失败不触发通知
    mockSaveSettings.mockReturnValueOnce({ saved: false, storageType: 'memory', error: '保存失败' } as any);
    expect(setIndependentModuleEnabled_ACU('deskPet', false).ok).toBe(false);
    expect(mockNotifyNoticeSettingsChanged).not.toHaveBeenCalled();

    // 关闭 deskPet 成功 -> 通知
    expect(setIndependentModuleEnabled_ACU('deskPet', false).ok).toBe(true);
    expect(mockNotifyNoticeSettingsChanged).toHaveBeenCalledTimes(1);

    // 重复设为相同值不重复通知
    expect(setIndependentModuleEnabled_ACU('deskPet', false).ok).toBe(true);
    expect(mockNotifyNoticeSettingsChanged).toHaveBeenCalledTimes(1);

    // 重置默认将 deskPet 从 false 恢复为 true -> 通知
    expect(resetIndependentModulesToDefault_ACU().ok).toBe(true);
    expect(mockNotifyNoticeSettingsChanged).toHaveBeenCalledTimes(2);
  });

  it('M2：已有合法 independentModules 但缺省 migratedFromLegacy 时，仅补写标记绝不覆盖已有 enabled', () => {
    (settings_ACU as any).independentModules = {
      schemaVersion: 1,
      enabled: {
        agent: true,
        continuation: false,
        worldSimulation: true,
        externalImport: false,
        contentReplace: true,
        deskPet: false,
        sqlConsole: true,
        developer: false,
      },
    };
    const res = ensureIndependentModulesMigrated_ACU({ legacyUiTier: 'low', isFreshInstall: false });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.config.migratedFromLegacy).toBe(true);
      expect(res.config.enabled.agent).toBe(true);
      expect(res.config.enabled.worldSimulation).toBe(true);
      expect(res.config.enabled.contentReplace).toBe(true);
      expect(res.config.enabled.deskPet).toBe(false);
      expect(res.config.enabled.sqlConsole).toBe(true);
    }
  });

  it('M1：无 uiTierV2 时显式旧开关 continuationPageEnabled=true / externalImportPageEnabled=true 在未迁移推断中生效', () => {
    settings_ACU.continuationPageEnabled = true;
    settings_ACU.externalImportPageEnabled = true;
    expect(isIndependentModuleEnabled_ACU('continuation')).toBe(true);
    expect(isIndependentModuleEnabled_ACU('externalImport')).toBe(true);
  });

  it('M6：老用户首次迁移时将 plotSettings.plotWorldbookConfig 的手动世界书迁移到 contentOptimizationSettings.worldbookConfig', () => {
    settings_ACU.plotSettings = {
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['LegacyManualA', ' ', 'LegacyManualA', 'LegacyManualB'],
      },
    };
    settings_ACU.contentOptimizationSettings = { enabled: true };
    const res = ensureIndependentModulesMigrated_ACU({ legacyUiTier: 'low', isFreshInstall: false });
    expect(res.ok).toBe(true);
    expect(settings_ACU.contentOptimizationSettings.worldbookConfig).toEqual({
      source: 'manual',
      manualSelection: ['LegacyManualA', 'LegacyManualB'],
    });
  });
});
