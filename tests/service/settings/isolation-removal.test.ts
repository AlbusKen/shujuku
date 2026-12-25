/**
 * tests/service/settings/isolation-removal.test.ts
 * ISO1 隔离标识移除（第一部分）端到端行为测试：
 * 使用真实 tavern-storage + profile-repo + config-storage + settings-server-sync +
 * settings-service + state-manager，验证堵住全部旧标识启用入口且固定使用默认位置。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockTopLevelWindow,
  mockIsIndexedDbAvailable,
  mockChatArray,
} = vi.hoisted(() => ({
  mockTopLevelWindow: {} as Record<string, any>,
  mockIsIndexedDbAvailable: vi.fn(() => false),
  mockChatArray: [] as any[],
}));

vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: mockTopLevelWindow,
  FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU: true,
  ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU: false,
  legacyLocalStorage_ACU: null,
  storage_ACU: null,
}));

vi.mock('../../../src/shared/runtime-env', () => ({
  isExtensionMode: () => false,
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: mockIsIndexedDbAvailable,
  idbWriteRequest_ACU: vi.fn(async () => undefined),
  idbRequestToPromise_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mockChatArray,
  saveChatToHost_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../../src/data/gateways/ai-gateway', () => ({
  getHostRequestHeaders_ACU: () => ({}),
}));

vi.mock('../../../src/service/settings/character-scope', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/service/settings/character-scope')>(),
  getCurrentCharacterScopeKey_ACU: () => 'char_default',
  resolveCurrentCharacterScope_ACU: () => ({ key: 'char_default', reliable: true }),
}));

import {
  STORAGE_KEY_ALL_SETTINGS_ACU,
  STORAGE_KEY_CUSTOM_TEMPLATE_ACU,
  STORAGE_KEY_GLOBAL_META_ACU,
  STORAGE_KEY_TEMPLATE_PRESETS_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../../src/shared/data-constants';
import {
  DEFAULT_TABLE_TEMPLATE_ACU,
  LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU,
  TABLE_TEMPLATE_ACU,
} from '../../../src/shared/defaults-json.js';
import {
  TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
  VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU,
  VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU,
} from '../../../src/shared/defaults';
import { __resetNoticeHubForTests_ACU } from '../../../src/shared/notice-hub';
import {
  _resetSettingsLoadReadinessForTests_ACU,
  clearProfileTemplateReadFailed_ACU,
} from '../../../src/shared/settings-load-readiness';
import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  TAVERN_SETTINGS_NAMESPACE_ACU,
  TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU,
  _resetTavernStorageState_ACU,
  configIdbCache_ACU,
  configIdbDeletedKeys_ACU,
  initTavernSettingsBridge_ACU,
} from '../../../src/data/storage/tavern-storage';
import { _resetSettingsSaveConfirm_ACU } from '../../../src/data/storage/settings-save-confirm';
import { persistSettingsToStorage_ACU } from '../../../src/data/storage/config-storage';
import {
  globalMeta_ACU,
  saveCurrentProfileTemplate_ACU,
} from '../../../src/data/repositories/profile-repo';
import {
  _set_currentChatFileIdentifier_ACU,
  getCurrentIsolationKey_ACU,
  settings_ACU,
} from '../../../src/service/runtime/state-manager';
import { captureBridgeConfig_ACU } from '../../../src/service/zero-layer/bridge-config';
import { validateZeroLayerBridgeState_ACU } from '../../../src/service/zero-layer/bridge-validation';
import { checkpointFingerprint_ACU } from '../../../src/service/zero-layer/checkpoint-payload';
import {
  _setServerSettingsFetcherForTests_ACU,
  getCurrentSettingsLoadBaseline_ACU,
  inspectServerNamespaceConflict_ACU,
  recordSettingsLoadBaseline_ACU,
  resetServerWriteVerificationState_ACU,
} from '../../../src/service/settings/settings-server-sync';
import { CHAT_SCOPED_CONFIG_FIELD_ACU } from '../../../src/data/storage/chat-history';
import {
  applyCombinedSettingsImport_ACU,
  applyTemplateScopeForCurrentChat_ACU,
  loadSettings_ACU,
  saveSettings_ACU,
  verifySettingsWithServerBeforeFirstWrite_ACU,
} from '../../../src/service/settings/settings-service';
import { getDefaultTemplateSnapshot_ACU } from '../../../src/service/template/template-preset-service';
import { restoreSettingsRescue_ACU } from '../../../src/service/settings/settings-rescue-service';
import { setTakeoverEnabled_ACU } from '../../../src/service/settings/takeover-control-service';
import { saveFillModePreferences_ACU, readFillModePreferences_ACU } from '../../../src/service/fill-mode/fill-mode-preferences';
import { saveHybridAlgoDecisionScoringConfig_ACU, readHybridAlgoDecisionScoringConfig_ACU } from '../../../src/service/hybrid-algo-recall/decision-model-config';
import { getCurrentVectorMemoryConfig_ACU, setSummaryVectorIndexRollingDeltaEnabled_ACU } from '../../../src/service/vector/vector-memory-config';
import { isTakeoverEnabled_ACU, setTakeoverRuntimeEnabled_ACU } from '../../../src/shared/takeover-control';

const TEMPLATE_DEFAULT = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '默认配置档模板',
    content: [['row_id', '字段']],
    sourceData: { ddl: 'CREATE TABLE t_def (row_id INTEGER PRIMARY KEY, f TEXT);' },
  },
});

const TEMPLATE_LEGACY = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '旧标识配置档模板',
    content: [['row_id', '旧列']],
    sourceData: { ddl: 'CREATE TABLE t_old (row_id INTEGER PRIMARY KEY, f TEXT);' },
  },
});

const TEMPLATE_SINGLE_STORE = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '旧单份模板',
    content: [['row_id', '单份列']],
    sourceData: { ddl: 'CREATE TABLE t_single (row_id INTEGER PRIMARY KEY, f TEXT);' },
  },
});

function setupTavernNamespace(entries: Record<string, string>) {
  const ns: Record<string, any> = { ...entries };
  const saveFn = vi.fn();
  mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
    extension_settings: {
      __userscripts: {
        [TAVERN_SETTINGS_NAMESPACE_ACU]: ns,
      },
    },
    saveSettingsDebounced: saveFn,
  };
  return { ns, saveFn };
}

function resetState() {
  vi.clearAllMocks();
  mockChatArray.length = 0;
  Object.keys(mockTopLevelWindow).forEach((k) => delete mockTopLevelWindow[k]);
  configIdbCache_ACU.clear();
  configIdbDeletedKeys_ACU.clear();
  _resetTavernStorageState_ACU();
  _resetSettingsSaveConfirm_ACU();
  __resetNoticeHubForTests_ACU();
  clearProfileTemplateReadFailed_ACU();
  resetServerWriteVerificationState_ACU();
  _resetSettingsLoadReadinessForTests_ACU();
  _setServerSettingsFetcherForTests_ACU(null);
  mockIsIndexedDbAvailable.mockReturnValue(false);
}

beforeEach(() => {
  resetState();
});

afterEach(() => {
  resetState();
});

describe('ISO1 隔离标识移除：堵住启用入口并固定使用默认位置', () => {
  it('残留旧标识时启动、保存、再启动均使用默认配置档，旧标识配置档内容不变', async () => {
    const legacySettingsRaw = JSON.stringify({
      dataIsolationCode: 'old_tag',
      autoUpdateFrequency: 9,
      apiPresets: [{ name: '旧标识专属预设' }],
    });
    const defaultSettingsRaw = JSON.stringify({
      dataIsolationEnabled: true,
      dataIsolationCode: 'old_tag',
      autoUpdateFrequency: 4,
      apiPresets: [{ name: '默认配置档预设' }],
    });
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: 'old_tag',
        isolationCodeList: ['old_tag'],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: defaultSettingsRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [getProfileSettingsKey_ACU('old_tag')]: legacySettingsRaw,
      [getProfileTemplateKey_ACU('old_tag')]: TEMPLATE_LEGACY,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(globalMeta_ACU.activeIsolationCode).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(4);
    expect(settings_ACU.apiPresets.map((p: any) => p.name)).toEqual(['默认配置档预设']);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacySettingsRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);

    // 即使内存里被误写入旧标识，也绝不启用或写入旧配置档
    settings_ACU.dataIsolationEnabled = true;
    settings_ACU.dataIsolationCode = 'old_tag';
    expect(getCurrentIsolationKey_ACU()).toBe('');
    settings_ACU.autoUpdateFrequency = 7;

    const saveRes = saveSettings_ACU();
    expect(saveRes.saved).toBe(true);
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).activeIsolationCode).toBe('');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(7);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).dataIsolationCode).toBe('');
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacySettingsRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);

    // 再启动仍使用默认配置档，旧标识配置档原样保留
    loadSettings_ACU();
    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(7);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacySettingsRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);
  });

  it('底层持久化函数传入旧标识时也固定写入默认配置档，不触碰旧标识槽位', async () => {
    const legacySettingsRaw = JSON.stringify({ autoUpdateFrequency: 9 });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('old_tag')]: legacySettingsRaw,
      [getProfileTemplateKey_ACU('old_tag')]: TEMPLATE_LEGACY,
    });
    await initTavernSettingsBridge_ACU();

    expect(persistSettingsToStorage_ACU({ autoUpdateFrequency: 6, dataIsolationCode: 'old_tag' }, 'old_tag')).toBe(true);
    saveCurrentProfileTemplate_ACU(TEMPLATE_DEFAULT, { dataIsolationCode: 'old_tag' });

    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')])).toMatchObject({
      autoUpdateFrequency: 6,
      dataIsolationCode: '',
    });
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(TEMPLATE_DEFAULT);
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacySettingsRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);
  });

  it('全局元信息缺失 — 只有默认配置档：正常恢复并通过服务器核对后保存，不卡在暂停写入', async () => {
    const defaultRaw = JSON.stringify({
      dataIsolationCode: '',
      autoUpdateFrequency: 5,
      apiPresets: [{ name: '已有默认预设' }],
    });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: defaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
    });
    _setServerSettingsFetcherForTests_ACU(async () => ({
      status: 'present',
      namespace: { ...ns },
    }));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(5);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();

    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    settings_ACU.autoUpdateFrequency = 8;
    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).activeIsolationCode).toBe('');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(8);

    loadSettings_ACU();
    expect(settings_ACU.autoUpdateFrequency).toBe(8);
  });

  it('全局元信息缺失 — 只有旧标识配置档：按默认首次使用处理且不改写旧标识配置档', async () => {
    const legacyRaw = JSON.stringify({
      dataIsolationCode: 'old_tag',
      autoUpdateFrequency: 9,
    });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('old_tag')]: legacyRaw,
      [getProfileTemplateKey_ACU('old_tag')]: TEMPLATE_LEGACY,
    });
    _setServerSettingsFetcherForTests_ACU(async () => ({
      status: 'present',
      namespace: { ...ns },
    }));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(settings_ACU.autoUpdateFrequency).not.toBe(9);
    expect(TABLE_TEMPLATE_ACU).not.toContain('旧标识配置档模板');
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();
    expect(ns[getProfileSettingsKey_ACU('')]).toBeUndefined();

    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    settings_ACU.autoUpdateFrequency = 6;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(6);
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacyRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);
  });

  it('全局元信息缺失 — 默认与旧标识配置档两者都有：使用默认配置档、可保存且旧标识不变', async () => {
    const defaultRaw = JSON.stringify({
      dataIsolationCode: '',
      autoUpdateFrequency: 4,
    });
    const legacyRaw = JSON.stringify({
      dataIsolationCode: 'old_tag',
      autoUpdateFrequency: 9,
    });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: defaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [getProfileSettingsKey_ACU('old_tag')]: legacyRaw,
      [getProfileTemplateKey_ACU('old_tag')]: TEMPLATE_LEGACY,
    });
    _setServerSettingsFetcherForTests_ACU(async () => ({
      status: 'present',
      namespace: { ...ns },
    }));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(4);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');

    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    settings_ACU.autoUpdateFrequency = 11;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).activeIsolationCode).toBe('');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(11);
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacyRaw);
    expect(ns[getProfileTemplateKey_ACU('old_tag')]).toBe(TEMPLATE_LEGACY);
  });

  it('全局元信息缺失 — 两者都没有：按首次使用处理，加载零写回，核对服务器空后才允许保存', async () => {
    const { ns } = setupTavernNamespace({});
    _setServerSettingsFetcherForTests_ACU(async () => ({ status: 'empty', namespace: null }));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(Object.keys(ns)).toEqual([]);

    // 未核对前首次同步保存被拦截
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: true });

    settings_ACU.autoUpdateFrequency = 3;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).activeIsolationCode).toBe('');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(3);
  });

  it.each([
    { hasGlobalMeta: true, hasDefaultSettings: true, hasDefaultTemplate: true, label: '有globalMeta + 默认齐全' },
    { hasGlobalMeta: true, hasDefaultSettings: false, hasDefaultTemplate: true, label: '有globalMeta + 缺默认设置' },
    { hasGlobalMeta: true, hasDefaultSettings: true, hasDefaultTemplate: false, label: '有globalMeta + 缺默认模板' },
    { hasGlobalMeta: true, hasDefaultSettings: false, hasDefaultTemplate: false, label: '有globalMeta + 默认都缺' },
    { hasGlobalMeta: false, hasDefaultSettings: true, hasDefaultTemplate: true, label: '缺globalMeta + 默认齐全' },
    { hasGlobalMeta: false, hasDefaultSettings: false, hasDefaultTemplate: true, label: '缺globalMeta + 缺默认设置' },
    { hasGlobalMeta: false, hasDefaultSettings: true, hasDefaultTemplate: false, label: '缺globalMeta + 缺默认模板' },
    { hasGlobalMeta: false, hasDefaultSettings: false, hasDefaultTemplate: false, label: '缺globalMeta + 默认都缺' },
  ])('带旧标识的旧版单份数据整份不碰（$label）：不迁入默认槽、不删旧键、不写globalMeta，核对后可保存且不反复重载', async ({
    hasGlobalMeta,
    hasDefaultSettings,
    hasDefaultTemplate,
  }) => {
    const existingDefaultRaw = JSON.stringify({
      dataIsolationCode: '',
      autoUpdateFrequency: 2,
    });
    const legacySingleSettingsRaw = JSON.stringify({
      dataIsolationEnabled: true,
      dataIsolationCode: 'legacy_single',
      dataIsolationHistory: ['legacy_single', 'other'],
      autoUpdateFrequency: 12,
    });
    const initialMetaRaw = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: false,
      plotEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
      takeoverEnabledGlobal: true,
    });

    const entries: Record<string, string> = {
      [STORAGE_KEY_ALL_SETTINGS_ACU]: legacySingleSettingsRaw,
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    };
    if (hasGlobalMeta) entries[STORAGE_KEY_GLOBAL_META_ACU] = initialMetaRaw;
    if (hasDefaultSettings) entries[getProfileSettingsKey_ACU('')] = existingDefaultRaw;
    if (hasDefaultTemplate) entries[getProfileTemplateKey_ACU('')] = TEMPLATE_DEFAULT;

    const { ns } = setupTavernNamespace(entries);
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(settings_ACU.autoUpdateFrequency).not.toBe(12);
    expect(TABLE_TEMPLATE_ACU).not.toContain('旧单份模板');
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);
    expect(ns[getProfileSettingsKey_ACU('legacy_single')]).toBeUndefined();
    expect(ns[getProfileTemplateKey_ACU('legacy_single')]).toBeUndefined();
    if (!hasDefaultSettings) {
      expect(ns[getProfileSettingsKey_ACU('')]).toBeUndefined();
    } else {
      expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(2);
    }
    if (!hasDefaultTemplate) {
      expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    } else {
      expect(JSON.parse(ns[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('默认配置档模板');
    }
    if (!hasGlobalMeta) {
      expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();
    } else {
      expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).migratedLegacySingleStore).toBe(false);
    }

    // 再次启动同样整份跳过，不误用保留旧键
    loadSettings_ACU();
    expect(settings_ACU.autoUpdateFrequency).not.toBe(12);
    expect(TABLE_TEMPLATE_ACU).not.toContain('旧单份模板');
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);

    // 需要首写核对的场景（缺 globalMeta 或缺默认设置），服务器与本机保留旧键一致时核对通过并可正常保存，且不反复重载
    if (!hasGlobalMeta || !hasDefaultSettings) {
      const serverSnapshot = { ...ns };
      const fetcher = vi.fn(async () => ({ status: 'present' as const, namespace: { ...serverSnapshot } }));
      _setServerSettingsFetcherForTests_ACU(fetcher);
      const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
      expect(verified).toEqual({ status: 'verified', serverEmpty: false });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    settings_ACU.autoUpdateFrequency = 6;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(6);
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);
  });

  it('不带标识的旧版单份设置与模板维持原行为：默认缺失时迁入默认配置档并删旧键，默认已有时不覆盖且删旧键', async () => {
    // 场景 A：默认缺失 -> 迁入默认配置档并移除旧键
    const { ns: nsA } = setupTavernNamespace({
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({
        dataIsolationCode: '',
        autoUpdateFrequency: 14,
      }),
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(14);
    expect(TABLE_TEMPLATE_ACU).toContain('旧单份模板');
    expect(JSON.parse(nsA[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(14);
    expect(JSON.parse(nsA[STORAGE_KEY_GLOBAL_META_ACU])).toMatchObject({
      activeIsolationCode: '',
      migratedLegacySingleStore: true,
    });
    expect(nsA[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeUndefined();
    expect(nsA[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBeUndefined();

    // 场景 B：不带旧标识且默认槽位已有内容 -> 不覆盖默认槽位并移除旧键
    resetState();
    const { ns: nsB } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 4 }),
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 99 }),
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(JSON.parse(nsB[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(4);
    expect(JSON.parse(nsB[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('默认配置档模板');
    expect(nsB[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeUndefined();
    expect(nsB[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBeUndefined();
  });

  it('导入带标识的合并设置或恢复带标识的配置保全副本都不会启用标识', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        autoUpdateFrequency: 3,
      }),
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    applyCombinedSettingsImport_ACU({
      prompt: [{ role: 'SYSTEM', content: 'imported prompt' }],
      dataIsolationEnabled: true,
      dataIsolationCode: 'imported_tag',
      mergeSummaryPrompt: 'imported merge',
      mergeTargetCount: 2,
    });

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(ns[getProfileSettingsKey_ACU('imported_tag')]).toBeUndefined();
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).dataIsolationCode).toBe('');

    // 配置保全副本恢复带旧标识的命名空间也不会启用标识
    const rescueRes = restoreSettingsRescue_ACU({
      latest: {
        backend: 'idb',
        record: {
          schemaVersion: 1,
          writtenAt: Date.now(),
          savedAt: Date.now(),
          backup: {
            format: 'acu-settings-namespace-backup',
            version: 1,
            namespace: TAVERN_SETTINGS_NAMESPACE_ACU,
            createdAt: Date.now(),
            persistence: 'unsaved',
            latestWriteSeq: 1,
            confirmedWriteSeq: 0,
            entries: {
              [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
                version: 1,
                activeIsolationCode: 'rescue_tag',
                isolationCodeList: ['rescue_tag'],
                migratedLegacySingleStore: true,
              }),
              [getProfileSettingsKey_ACU('')]: JSON.stringify({
                dataIsolationEnabled: true,
                dataIsolationCode: 'rescue_tag',
                autoUpdateFrequency: 15,
              }),
              [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
            },
          },
        },
      },
      pending: [],
    });

    expect(rescueRes.ok).toBe(true);
    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(15);
  });

  it('没用过标识的用户启动、读写与保存行为不变', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        autoUpdateFrequency: 4,
        apiPresets: [{ name: '常用预设' }],
      }),
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(4);
    expect(settings_ACU.apiPresets.map((p: any) => p.name)).toEqual(['常用预设']);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');

    settings_ACU.autoUpdateFrequency = 10;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(10);

    loadSettings_ACU();
    expect(settings_ACU.autoUpdateFrequency).toBe(10);
  });

  it('全局元信息损坏或读取失败时，阻止加载与保存且默认配置档与旧标识配置档均不被覆盖', async () => {
    const defaultRaw = JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 4 });
    const legacyRaw = JSON.stringify({ dataIsolationCode: 'old_tag', autoUpdateFrequency: 9 });
    const corruptMetaRaw = '{"activeIsolationCode":"old_tag",';
    const { ns, saveFn } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: corruptMetaRaw,
      [getProfileSettingsKey_ACU('')]: defaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [getProfileSettingsKey_ACU('old_tag')]: legacyRaw,
      [getProfileTemplateKey_ACU('old_tag')]: TEMPLATE_LEGACY,
    });

    await initTavernSettingsBridge_ACU();
    expect(() => loadSettings_ACU()).toThrow(expect.objectContaining({
      code: 'CONFIG_STORAGE_READ_FAILED',
      reason: 'corrupt',
    }));
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBe(corruptMetaRaw);
    expect(ns[getProfileSettingsKey_ACU('')]).toBe(defaultRaw);
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacyRaw);

    // 读取失败（而非缺失）同样 fail-closed，不把“读不到”当成“没有”
    Object.defineProperty(ns, STORAGE_KEY_GLOBAL_META_ACU, {
      configurable: true,
      enumerable: true,
      get() { throw new Error('boom-secret-read-error'); },
    });
    expect(() => loadSettings_ACU()).toThrow(expect.objectContaining({
      code: 'CONFIG_STORAGE_READ_FAILED',
      reason: 'read_failed',
    }));
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[getProfileSettingsKey_ACU('')]).toBe(defaultRaw);
    expect(ns[getProfileSettingsKey_ACU('old_tag')]).toBe(legacyRaw);
  });

  it('全局元信息缺失且 loadedWrittenAt 为 null 时：模板预设内容不同或服务器多出旧版键必须拦住，全部一致才放行保存且不反复重载', async () => {
    const defaultRaw = JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 4 });
    const presetsLocal = JSON.stringify({ version: 1, presets: { 本地预设: { templateStr: TEMPLATE_DEFAULT, updatedAt: 1 } } });
    const presetsServerDiff = JSON.stringify({ version: 1, presets: { 远端预设: { templateStr: TEMPLATE_LEGACY, updatedAt: 2 } } });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: defaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsLocal,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    // 1) 模板预设内容不同 -> 判冲突并回填重载，不放行保存
    _setServerSettingsFetcherForTests_ACU(async () => ({
      status: 'present',
      namespace: {
        [getProfileSettingsKey_ACU('')]: defaultRaw,
        [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsServerDiff,
      },
    }));
    const presetConflict = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(presetConflict).toMatchObject({ status: 'conflict', reason: 'server_newer_settings' });
    expect(ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU]).toBe(presetsServerDiff);

    // 2) 服务器多出旧版单份键 -> 判冲突，不放行保存
    _setServerSettingsFetcherForTests_ACU(async () => ({
      status: 'present',
      namespace: {
        [getProfileSettingsKey_ACU('')]: defaultRaw,
        [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsServerDiff,
        [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({ autoUpdateFrequency: 88 }),
      },
    }));
    const legacyConflict = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(legacyConflict).toMatchObject({ status: 'conflict', reason: 'server_has_settings' });

    // 3) 冷启动下内容完全一致（globalMeta 缺失且 loadedWrittenAt 为 null）-> 核对通过，可以保存且不会反复重载
    resetState();
    const cleanEntries = {
      [getProfileSettingsKey_ACU('')]: defaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: presetsServerDiff,
    };
    const { ns: nsClean } = setupTavernNamespace(cleanEntries);
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    const fetcher = vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...cleanEntries },
    }));
    _setServerSettingsFetcherForTests_ACU(fetcher);
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });
    settings_ACU.autoUpdateFrequency = 9;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(nsClean[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(9);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('零层桥接冻结配置保留隔离字段且固定为 false 与空串，已有带隔离字段的桥接存档仍通过校验', () => {
    _set_currentChatFileIdentifier_ACU('chat-bridge-iso-test');
    settings_ACU.dataIsolationEnabled = true;
    settings_ACU.dataIsolationCode = 'legacy_tag';
    settings_ACU.storageMode = 'native';

    const parsedTemplate = {
      mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
      sheet_0: {
        uid: 'sheet_0',
        name: '默认配置档模板',
        content: [['row_id', '字段']],
        sourceData: { ddl: 'CREATE TABLE t_def (row_id INTEGER PRIMARY KEY, f TEXT);' },
        updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1 },
        exportConfig: { enabled: false },
        orderNo: 0,
      },
    };
    const chat = [
      {
        is_user: true,
        mes: 'hello',
        TavernDB_ACU_InternalSheetGuide: {
          version: 2,
          tags: {
            '': {
              data: parsedTemplate,
            },
          },
        },
      },
    ];

    const frozen = captureBridgeConfig_ACU(chat);
    expect(frozen.isolationKey).toBe('');
    expect(frozen.settings.dataIsolationEnabled).toBe(false);
    expect(frozen.settings.dataIsolationCode).toBe('');

    const legacyBridgeConfig = {
      ...frozen,
      isolationKey: 'legacy_tag',
      settings: {
        ...frozen.settings,
        dataIsolationEnabled: true,
        dataIsolationCode: 'legacy_tag',
      },
    };
    const scope = { chatId: 'chat-bridge-iso-test', characterId: 'char_default' };
    const source: any = {
      schemaVersion: 1,
      sessionId: 'sess-1',
      enabled: false,
      revision: 2,
      activeBranchId: 'b-main',
      activationFingerprint: 'fp-src',
      activationMessageCount: 1,
      scope,
      turns: [],
    };
    const branch: any = {
      branchId: 'b-main',
      bridge: {
        schemaVersion: 1,
        migrationId: 'mig-1',
        phase: 'inventory',
        sourceRevision: 1,
        sourceFingerprint: 'fp-src',
        createdAt: 1700000000000,
        config: legacyBridgeConfig,
        configFingerprint: checkpointFingerprint_ACU(legacyBridgeConfig),
        activationCut: {
          schemaVersion: 1,
          sourceFingerprint: 'fp-src',
          messageCount: 1,
          completedAiCount: 0,
          refs: [{ kind: 'host', messageIndex: 0, swipeId: 0, sourceFingerprint: 'fp-src', scope }],
        },
        normalizedFingerprint: null,
        candidate: null,
        receipts: [{ phase: 'inventory', sourceRevision: 1, sourceFingerprint: 'fp-src', normalizedFingerprint: null }],
      },
    };
    expect(() => validateZeroLayerBridgeState_ACU(source, branch)).not.toThrow();
  });

  it('直接写全局元信息的四个入口在全局元信息缺失且未核对服务器时被统一拦截并触发核对，核对通过后重试可正常保存', async () => {
    const { ns } = setupTavernNamespace({});
    let resolveServerCheck!: (value: { status: 'empty'; namespace: null }) => void;
    const fetcher = vi.fn(() => new Promise<{ status: 'empty'; namespace: null }>((resolve) => {
      resolveServerCheck = resolve;
    }));
    _setServerSettingsFetcherForTests_ACU(fetcher);

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();

    // 1) takeover-control-service：被拦抛错且回滚，触发服务器核对，零写入存储
    expect(() => setTakeoverEnabled_ACU(false)).toThrow();
    expect(isTakeoverEnabled_ACU()).toBe(true);
    expect(globalMeta_ACU.takeoverEnabledGlobal).toBe(true);
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);

    // 2) fill-mode-preferences：被拦返回 ok:false 且回滚
    const fillBefore = readFillModePreferences_ACU().preferences.selectedMode;
    const fillBlocked = saveFillModePreferences_ACU({
      schemaVersion: 1,
      selectedMode: fillBefore === 'classic' ? 'vector' : 'classic',
    });
    expect(fillBlocked.ok).toBe(false);
    expect(readFillModePreferences_ACU().preferences.selectedMode).toBe(fillBefore);
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();

    // 3) decision-model-config：被拦返回 ok:false 且回滚
    const decisionBefore = readHybridAlgoDecisionScoringConfig_ACU().config.enabled;
    const decisionBlocked = saveHybridAlgoDecisionScoringConfig_ACU({ enabled: !decisionBefore });
    expect(decisionBlocked.ok).toBe(false);
    expect(readHybridAlgoDecisionScoringConfig_ACU().config.enabled).toBe(decisionBefore);
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();

    // 4) vector-memory-config：读兜底不写存储，显式写被拦回滚并返回 saved:false
    delete globalMeta_ACU.vectorMemoryConfigGlobal;
    getCurrentVectorMemoryConfig_ACU();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();
    const deltaBefore = getCurrentVectorMemoryConfig_ACU().summaryIndexRollingDeltaEnabled === true;
    const deltaBlocked = setSummaryVectorIndexRollingDeltaEnabled_ACU(!deltaBefore, 20) as any;
    expect(deltaBlocked.saved).toBe(false);
    expect(getCurrentVectorMemoryConfig_ACU().summaryIndexRollingDeltaEnabled).toBe(deltaBefore);
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();

    // 服务器核对返回 empty 通过后，4 个入口重试均正常保存
    resolveServerCheck({ status: 'empty', namespace: null });
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: true });

    expect(() => setTakeoverEnabled_ACU(false)).not.toThrow();
    expect(isTakeoverEnabled_ACU()).toBe(false);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).takeoverEnabledGlobal).toBe(false);

    const fillSaved = saveFillModePreferences_ACU({
      schemaVersion: 1,
      selectedMode: 'classic',
    });
    expect(fillSaved.ok).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).formFillPreferencesGlobal.selectedMode).toBe('classic');

    const decisionSaved = saveHybridAlgoDecisionScoringConfig_ACU({ enabled: true });
    expect(decisionSaved.ok).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).hybridAlgoDecisionScoringGlobal.enabled).toBe(true);

    const deltaSaved = setSummaryVectorIndexRollingDeltaEnabled_ACU(true, 25) as any;
    expect(deltaSaved.saved).toBe(true);
    expect(deltaSaved.enabled).toBe(true);
    expect(deltaSaved.foldThreshold).toBe(25);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).vectorMemoryConfigGlobal.summaryIndexRollingDeltaEnabled).toBe(true);

    setTakeoverRuntimeEnabled_ACU(true);
  });

  // ═══ 终审阻断回归用例 ═══

  function buildV147DefaultTemplateRaw(): string {
    const base = JSON.parse(JSON.parse(DEFAULT_TABLE_TEMPLATE_ACU));
    const v147Sheets = LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU[0];
    for (const key of Object.keys(base).filter((k) => k.startsWith('sheet_'))) {
      const legacy = v147Sheets.find((s: any) => s.name === base[key].name);
      if (legacy) {
        base[key].content = [legacy.headers];
        base[key].sourceData = {
          ...base[key].sourceData,
          ...legacy.sourceData,
        };
      }
    }
    return JSON.stringify(base);
  }

  it('【1a】元信息存在、缺默认设置 + 需规格化的模板：加载期零写入，首次保存后模板仍原文，下次加载规格化落盘且再加载稳定', async () => {
    // 使用缺少 mate.updateConfigUiSentinel 的有效模板（normalizeLoadedTemplateObject_ACU 会补齐并改变字符串）
    const unnormalizedTemplate = JSON.stringify({
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: {
        name: '需规格化表',
        content: [['row_id', '字段']],
        sourceData: { ddl: 'CREATE TABLE t_norm (row_id INTEGER PRIMARY KEY, f TEXT);' },
      },
    });
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileTemplateKey_ACU('')]: unnormalizedTemplate,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 500,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    // 加载期必须零写入，不改写存储模板，不刷新 __acuSettingsWrittenAt
    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(unnormalizedTemplate);
    expect(ns[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]).toBe(500);
    // 内存中模板已完成规格化
    expect(TABLE_TEMPLATE_ACU).not.toBe(unnormalizedTemplate);
    expect(JSON.parse(TABLE_TEMPLATE_ACU).mate.updateConfigUiSentinel).toBe(-1);

    // 核对一次通过（不会因加载期提前写回产生冲突死循环）
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    // 首次保存只落盘设置，不借暂缓状态回写模板（存储中仍是原文）
    settings_ACU.autoUpdateThreshold = 6;
    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateThreshold).toBe(6);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(unnormalizedTemplate);

    // 下一次加载条件满足，阶段 4 规格化并落盘，且不再进入默认态核对
    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedFromDefaults).toBe(false);
    expect(await verifySettingsWithServerBeforeFirstWrite_ACU()).toEqual({ status: 'not_required' });
    expect(settings_ACU.autoUpdateThreshold).toBe(6);
    expect(JSON.parse(TABLE_TEMPLATE_ACU).mate.updateConfigUiSentinel).toBe(-1);
    expect(JSON.parse(ns[getProfileTemplateKey_ACU('')]).mate.updateConfigUiSentinel).toBe(-1);

    // 再次加载收敛后稳定不来回抖动且可继续保存
    loadSettings_ACU();
    const stableMeta = ns[STORAGE_KEY_GLOBAL_META_ACU];
    const stableSettings = ns[getProfileSettingsKey_ACU('')];
    const stableTemplate = ns[getProfileTemplateKey_ACU('')];
    loadSettings_ACU();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBe(stableMeta);
    expect(ns[getProfileSettingsKey_ACU('')]).toBe(stableSettings);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(stableTemplate);
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it('【1b】元信息存在、缺默认设置 + 需刷新的默认模板：加载期零写入，首次保存模板仍原文且不打标记，下次加载刷新落盘且再加载稳定', async () => {
    const v147Template = buildV147DefaultTemplateRaw();
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileTemplateKey_ACU('')]: v147Template,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 600,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    // 加载期零写入，原模板原文未动，且不提前改 TABLE_TEMPLATE_ACU 或打刷新版本标记
    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(v147Template);
    expect(ns[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]).toBe(600);
    const expectedRefreshedTemplate = getDefaultTemplateSnapshot_ACU()!.templateStr;
    expect(TABLE_TEMPLATE_ACU).not.toBe(expectedRefreshedTemplate);
    expect(settings_ACU.tableTemplateDefaultsRefreshVersion).not.toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 核对一次通过
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    // 首次保存只落盘默认设置，模板仍是原文，版本标记不得提前设为最新
    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(v147Template);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .not.toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 下一次加载默认设置已存在，正常刷新默认模板并写入最新标记，不再判冲突
    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedFromDefaults).toBe(false);
    expect(await verifySettingsWithServerBeforeFirstWrite_ACU()).toEqual({ status: 'not_required' });
    expect(TABLE_TEMPLATE_ACU).toBe(expectedRefreshedTemplate);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(expectedRefreshedTemplate);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 再下一次加载存储内容稳定且可继续保存
    const stableMeta = ns[STORAGE_KEY_GLOBAL_META_ACU];
    const stableSettings = ns[getProfileSettingsKey_ACU('')];
    const stableTemplate = ns[getProfileTemplateKey_ACU('')];
    loadSettings_ACU();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBe(stableMeta);
    expect(ns[getProfileSettingsKey_ACU('')]).toBe(stableSettings);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(stableTemplate);
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it('【a】普通 inherit_global 聊天：加载 -> applyTemplateScopeForCurrentChat_ACU -> 核对通过 -> 首次保存不打刷新标记，下次加载刷新全局模板并写标记', async () => {
    const v147Template = buildV147DefaultTemplateRaw();
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileTemplateKey_ACU('')]: v147Template,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 610,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));
    mockChatArray.push({ is_user: true, mes: '普通聊天首楼' });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(saveFn).not.toHaveBeenCalled();

    // 启动期真实调用 applyTemplateScopeForCurrentChat_ACU（普通 inherit_global 聊天从存储读回旧模板）
    const applied = applyTemplateScopeForCurrentChat_ACU();
    expect(applied?.mode).toBe('inherit_global');

    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(v147Template);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .not.toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 再次 loadSettings_ACU 后，存储中的全局模板已刷新，版本标记为最新
    const expectedRefreshedTemplate = getDefaultTemplateSnapshot_ACU()!.templateStr;
    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedFromDefaults).toBe(false);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(expectedRefreshedTemplate);
    expect(TABLE_TEMPLATE_ACU).toBe(expectedRefreshedTemplate);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);
  });

  it('【b】chat_override 聊天：加载 -> applyTemplateScopeForCurrentChat_ACU -> 核对通过 -> 首次保存不打标记，下次加载刷新全局模板且聊天独立模板不变', async () => {
    const v147Template = buildV147DefaultTemplateRaw();
    const chatOverrideTemplate = JSON.stringify({
      mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
      sheet_0: {
        name: '聊天独立覆盖表',
        content: [['row_id', '独立列']],
        sourceData: { ddl: 'CREATE TABLE t_chat_override (row_id INTEGER PRIMARY KEY, col TEXT);' },
      },
    });
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileTemplateKey_ACU('')]: v147Template,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 620,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));
    mockChatArray.push({
      is_user: true,
      mes: '独立模板聊天首楼',
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: {
        version: 1,
        template: {
          '': {
            mode: 'chat_override',
            isolationKey: '',
            templateStr: chatOverrideTemplate,
          },
        },
      },
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(saveFn).not.toHaveBeenCalled();

    const applied = applyTemplateScopeForCurrentChat_ACU();
    expect(applied?.mode).toBe('chat_override');
    expect(JSON.parse(TABLE_TEMPLATE_ACU).sheet_0.name).toBe('聊天独立覆盖表');

    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(v147Template);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .not.toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 再次 loadSettings_ACU 后，存储中的全局模板已刷新且标记为最新
    const expectedRefreshedTemplate = getDefaultTemplateSnapshot_ACU()!.templateStr;
    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedFromDefaults).toBe(false);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(expectedRefreshedTemplate);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);

    // 聊天自己的独立模板保持不变
    expect(mockChatArray[0][CHAT_SCOPED_CONFIG_FIELD_ACU].template[''].templateStr).toBe(chatOverrideTemplate);
    const reapplied = applyTemplateScopeForCurrentChat_ACU();
    expect(reapplied?.mode).toBe('chat_override');
    expect(JSON.parse(TABLE_TEMPLATE_ACU).sheet_0.name).toBe('聊天独立覆盖表');
  });

  it('【c】首次保存后、下次加载前用户把全局模板换成自定义模板：再次加载不覆盖用户模板并记录最新标记', async () => {
    const v147Template = buildV147DefaultTemplateRaw();
    const userCustomTemplate = JSON.stringify({
      mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
      sheet_0: {
        name: '用户自定义全局表',
        content: [['row_id', '自定义字段']],
        sourceData: { ddl: 'CREATE TABLE t_user_custom (row_id INTEGER PRIMARY KEY, f TEXT);' },
      },
    });
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileTemplateKey_ACU('')]: v147Template,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 630,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));
    mockChatArray.push({ is_user: true, mes: '普通聊天首楼' });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(saveFn).not.toHaveBeenCalled();

    applyTemplateScopeForCurrentChat_ACU();
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });
    expect(saveSettings_ACU().saved).toBe(true);

    // 首次保存后、下次加载前，用户把全局模板换成自定义模板
    saveCurrentProfileTemplate_ACU(userCustomTemplate);
    expect(ns[getProfileTemplateKey_ACU('')]).toBe(userCustomTemplate);

    // 再次加载不得覆盖用户自定义全局模板，且版本标记更新为最新
    loadSettings_ACU();
    expect(JSON.parse(ns[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('用户自定义全局表');
    expect(JSON.parse(TABLE_TEMPLATE_ACU).sheet_0.name).toBe('用户自定义全局表');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).tableTemplateDefaultsRefreshVersion)
      .toBe(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU);
  });

  it('【1c】元信息存在、缺默认设置 + 缺迁移标记的向量配置：加载期零写入，核对一次通过，首次保存落盘，重载稳定', async () => {
    const legacyGlobalMetaRaw = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      plotEnabledGlobal: true,
      takeoverEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
      vectorMemoryConfigGlobal: {
        enabled: true,
        apiUrl: 'https://example.invalid/v1',
        topK: 100,
      },
    });
    const initialEntries: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: legacyGlobalMetaRaw,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 700,
    };
    const { ns, saveFn } = setupTavernNamespace(initialEntries);
    const serverSnapshot = { ...initialEntries };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverSnapshot },
    })));

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    // 加载期零写入：globalMeta 原文和写入时间戳均未变
    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBe(legacyGlobalMetaRaw);
    expect(ns[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]).toBe(700);
    // 内存中元信息迁移已完成
    expect(globalMeta_ACU.vectorMemoryConfigGlobal.defaultsRefreshVersion)
      .toBe(VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU);
    expect(globalMeta_ACU.vectorMemoryConfigGlobal.keywordPromptRefactorVersion)
      .toBe(VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU);

    // 核对一次通过
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });

    // 首次保存把迁移后的 globalMeta 与默认设置一并落盘
    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    const persistedMeta = JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]);
    expect(persistedMeta.vectorMemoryConfigGlobal.apiUrl).toBe('https://example.invalid/v1');
    expect(persistedMeta.vectorMemoryConfigGlobal.defaultsRefreshVersion)
      .toBe(VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU);
    expect(persistedMeta.vectorMemoryConfigGlobal.keywordPromptRefactorVersion)
      .toBe(VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU);

    // 重新加载后迁移标记完整保留、不再判冲突，存储内容稳定且可继续保存
    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedFromDefaults).toBe(false);
    expect(await verifySettingsWithServerBeforeFirstWrite_ACU()).toEqual({ status: 'not_required' });
    expect(globalMeta_ACU.vectorMemoryConfigGlobal.defaultsRefreshVersion)
      .toBe(VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU);
    expect(globalMeta_ACU.vectorMemoryConfigGlobal.keywordPromptRefactorVersion)
      .toBe(VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU);

    const stableMeta = ns[STORAGE_KEY_GLOBAL_META_ACU];
    const stableSettings = ns[getProfileSettingsKey_ACU('')];
    loadSettings_ACU();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBe(stableMeta);
    expect(ns[getProfileSettingsKey_ACU('')]).toBe(stableSettings);
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it('【顺带】旧模板键仅含空白字符且无旧设置时：不进入旧版迁移，不写回全局元信息', async () => {
    const { ns, saveFn } = setupTavernNamespace({
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: '   \n\t  ',
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(saveFn).not.toHaveBeenCalled();
    expect(ns[STORAGE_KEY_GLOBAL_META_ACU]).toBeUndefined();
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe('   \n\t  ');
    expect(getCurrentSettingsLoadBaseline_ACU()?.globalMetaMissing).toBe(true);
  });

  it('【2b】空宿主对象只加载不写入时保持原样，不创建 __userscripts', async () => {
    const extensionSettings: Record<string, any> = {};
    const saveFn = vi.fn();
    mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
      extension_settings: extensionSettings,
      saveSettingsDebounced: saveFn,
    };

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(saveFn).not.toHaveBeenCalled();
    expect(Object.keys(extensionSettings)).toEqual([]);
    expect('__userscripts' in extensionSettings).toBe(false);
  });

  it('【2c】本会话已写过、之后因缺默认设置再次加载：冲突回填更新基线时间为服务器时间，重载后核对一次通过且可保存', async () => {
    const initialMeta = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      plotEnabledGlobal: true,
      takeoverEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
    });
    const initialSettings = JSON.stringify({
      autoUpdateThreshold: 4,
      dataIsolationEnabled: false,
      dataIsolationCode: '',
    });
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: initialMeta,
      [getProfileSettingsKey_ACU('')]: initialSettings,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 100,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    // 本会话先正常写一次：loadedSettingsWrittenAt_ACU 被捕获为 100，ns.__acuSettingsWrittenAt 变为 >100
    settings_ACU.autoUpdateThreshold = 7;
    expect(saveSettings_ACU().saved).toBe(true);
    const writtenAtAfterFirstSave = ns[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU];
    expect(writtenAtAfterFirstSave).toBeGreaterThan(100);

    // 之后本地与服务器都处于缺默认设置态，且服务器时间戳等于 writtenAtAfterFirstSave（>100）
    delete ns[getProfileSettingsKey_ACU('')];
    configIdbCache_ACU.delete(getProfileSettingsKey_ACU(''));
    const serverNs = {
      [STORAGE_KEY_GLOBAL_META_ACU]: ns[STORAGE_KEY_GLOBAL_META_ACU],
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: writtenAtAfterFirstSave,
    };
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: { ...serverNs },
    })));

    loadSettings_ACU();
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedWrittenAt).toBe(100);

    // 第一次核对因 serverWrittenAt > 100 触发冲突并回填重载，重载后基线时间更新为所回填的服务器时间
    const firstCheck = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(firstCheck.status).toBe('conflict');
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedWrittenAt).toBe(writtenAtAfterFirstSave);

    // 第二次核对一次通过，不再反复冲突死循环，且可正常保存
    const secondCheck = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(secondCheck).toEqual({ status: 'verified', serverEmpty: false });
    settings_ACU.autoUpdateThreshold = 9;
    expect(saveSettings_ACU().saved).toBe(true);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateThreshold).toBe(9);
  });

  it('【2d】冲突回填并重载之后（服务器仍缺默认设置）：基线时间为回填服务器时间，未变化时一次通过，其他设备再更新仍判冲突', async () => {
    const serverMeta = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      plotEnabledGlobal: false,
      takeoverEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
    });
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
        plotEnabledGlobal: true,
        takeoverEnabledGlobal: true,
        zeroTkOccupyModeGlobal: false,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({ autoUpdateThreshold: 3 }),
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 100,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    // 本会话先写一次，使 loadedSettingsWrittenAt_ACU 固定为 100
    expect(saveSettings_ACU().saved).toBe(true);

    // 随后加载到缺默认设置态，服务器内容为 serverMeta（缺默认设置，时间戳 5000000000000）
    delete ns[getProfileSettingsKey_ACU('')];
    configIdbCache_ACU.delete(getProfileSettingsKey_ACU(''));
    let serverTime = 5000000000000;
    _setServerSettingsFetcherForTests_ACU(vi.fn(async () => ({
      status: 'present' as const,
      namespace: {
        [STORAGE_KEY_GLOBAL_META_ACU]: serverMeta,
        [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: serverTime,
      },
    })));

    loadSettings_ACU();
    const conflictRes = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(conflictRes.status).toBe('conflict');
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(false);
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedWrittenAt).toBe(5000000000000);

    // 若其他设备再次把服务器时间推进到 5000000000999，仍正确判冲突
    serverTime = 5000000000999;
    const secondConflict = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(secondConflict.status).toBe('conflict');
    expect(getCurrentSettingsLoadBaseline_ACU()?.loadedWrittenAt).toBe(5000000000999);

    // 服务器不再变化时一次通过并可正常保存
    const verified = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verified).toEqual({ status: 'verified', serverEmpty: false });
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it('【3a】基线采样读取失败期间宿主更新了全局元信息：重试核对完整重载后保存，新值完整保留不被旧内存覆盖', async () => {
    const initialMeta = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      plotEnabledGlobal: true,
      takeoverEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
    });
    const updatedMeta = JSON.stringify({
      version: 1,
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      plotEnabledGlobal: false,
      takeoverEnabledGlobal: true,
      zeroTkOccupyModeGlobal: false,
    });
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: initialMeta,
      [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 200,
    });

    await initTavernSettingsBridge_ACU();
    // 第一次加载期间，阶段 1-5 读到 initialMeta，但记录基线时模拟 STORAGE_KEY_TEMPLATE_PRESETS_ACU 读抛错
    let failPresetsRead = true;
    Object.defineProperty(ns, STORAGE_KEY_TEMPLATE_PRESETS_ACU, {
      configurable: true,
      enumerable: true,
      get() {
        if (failPresetsRead) throw new Error('transient-presets-read-error');
        return undefined;
      },
      set(val: any) {
        Object.defineProperty(ns, STORAGE_KEY_TEMPLATE_PRESETS_ACU, {
          configurable: true,
          enumerable: true,
          writable: true,
          value: val,
        });
      },
    });

    loadSettings_ACU();
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(true);
    const epochBeforeRetry = getCurrentSettingsLoadBaseline_ACU()!.loadEpoch;

    // 首次核对：仍读失败，必须拦截且不放行
    const fetcher = vi.fn(async () => ({
      status: 'present' as const,
      namespace: {
        [STORAGE_KEY_GLOBAL_META_ACU]: updatedMeta,
        [TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU]: 200,
      },
    }));
    _setServerSettingsFetcherForTests_ACU(fetcher);

    const stillFailed = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(stillFailed.status).toBe('error');
    expect(fetcher).not.toHaveBeenCalled();

    // 采样失败期间，宿主更新了 globalMeta（plotEnabledGlobal -> false），随后读取恢复
    ns[STORAGE_KEY_GLOBAL_META_ACU] = updatedMeta;
    failPresetsRead = false;

    // 重试核对：必须完整重新加载设置，使内存和基线同步到 updatedMeta，再用新代次核对服务器通过
    const recovered = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(recovered).toEqual({ status: 'verified', serverEmpty: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getCurrentSettingsLoadBaseline_ACU()!.loadEpoch).toBeGreaterThan(epochBeforeRetry);
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(false);

    // 随后保存默认设置：宿主中的 plotEnabledGlobal: false 完整保留，不会被旧内存 true 覆盖
    settings_ACU.autoUpdateThreshold = 8;
    const saved = saveSettings_ACU();
    expect(saved.saved).toBe(true);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).plotEnabledGlobal).toBe(false);
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateThreshold).toBe(8);
  });
});
