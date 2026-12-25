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
} = vi.hoisted(() => ({
  mockTopLevelWindow: {} as Record<string, any>,
  mockIsIndexedDbAvailable: vi.fn(() => false),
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
  getChatArray_ACU: () => [],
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
import { TABLE_TEMPLATE_ACU } from '../../../src/shared/defaults-json.js';
import { __resetNoticeHubForTests_ACU } from '../../../src/shared/notice-hub';
import {
  _resetSettingsLoadReadinessForTests_ACU,
  clearProfileTemplateReadFailed_ACU,
} from '../../../src/shared/settings-load-readiness';
import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  TAVERN_SETTINGS_NAMESPACE_ACU,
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
  inspectServerNamespaceConflict_ACU,
  recordSettingsLoadBaseline_ACU,
  resetServerWriteVerificationState_ACU,
} from '../../../src/service/settings/settings-server-sync';
import {
  applyCombinedSettingsImport_ACU,
  loadSettings_ACU,
  saveSettings_ACU,
  verifySettingsWithServerBeforeFirstWrite_ACU,
} from '../../../src/service/settings/settings-service';
import { restoreSettingsRescue_ACU } from '../../../src/service/settings/settings-rescue-service';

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

  it('旧版单份设置带标识时迁移到默认配置档，不创建旧标识配置档', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({
        dataIsolationEnabled: true,
        dataIsolationCode: 'legacy_single',
        dataIsolationHistory: ['legacy_single', 'other'],
        autoUpdateFrequency: 12,
      }),
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.dataIsolationEnabled).toBe(false);
    expect(settings_ACU.dataIsolationCode).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(12);
    expect(TABLE_TEMPLATE_ACU).toContain('旧单份模板');
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU])).toMatchObject({
      activeIsolationCode: '',
      migratedLegacySingleStore: true,
    });
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')])).toMatchObject({
      autoUpdateFrequency: 12,
      dataIsolationCode: '',
    });
    expect(ns[getProfileSettingsKey_ACU('legacy_single')]).toBeUndefined();
    expect(ns[getProfileTemplateKey_ACU('legacy_single')]).toBeUndefined();
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeUndefined();
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBeUndefined();
  });

  it('旧版单份设置带标识迁移时，默认配置档已有内容则不覆盖且保留对应旧键，后续启动不误用且服务器核对不误冲突', async () => {
    const existingDefaultRaw = JSON.stringify({
      dataIsolationCode: '',
      autoUpdateFrequency: 2,
    });
    const legacySingleSettingsRaw = JSON.stringify({
      dataIsolationEnabled: true,
      dataIsolationCode: 'legacy_single',
      autoUpdateFrequency: 12,
    });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: existingDefaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_ALL_SETTINGS_ACU]: legacySingleSettingsRaw,
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });

    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();

    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(2);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');
    expect(TABLE_TEMPLATE_ACU).not.toContain('旧单份模板');
    expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(2);
    expect(JSON.parse(ns[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('默认配置档模板');
    expect(ns[getProfileSettingsKey_ACU('legacy_single')]).toBeUndefined();
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU])).toMatchObject({
      activeIsolationCode: '',
      migratedLegacySingleStore: true,
    });
    // 带旧标识且因默认配置档已有内容未迁入：对应旧键必须保留原文，不能丢失旧标识数据
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);

    // 再次启动不会误用保留的旧键
    loadSettings_ACU();
    expect(getCurrentIsolationKey_ACU()).toBe('');
    expect(settings_ACU.autoUpdateFrequency).toBe(2);
    expect(TABLE_TEMPLATE_ACU).toContain('默认配置档模板');
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);

    // 即使此后冷启动出现 globalMeta 缺失，只要服务器与本机保留的旧键一致，服务器核对也不会把保留旧键反复判为冲突
    const nsWithoutMeta: Record<string, string> = {
      [getProfileSettingsKey_ACU('')]: ns[getProfileSettingsKey_ACU('')],
      [getProfileTemplateKey_ACU('')]: ns[getProfileTemplateKey_ACU('')],
      [STORAGE_KEY_ALL_SETTINGS_ACU]: legacySingleSettingsRaw,
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    };
    const baselineWithRetainedLegacy = recordSettingsLoadBaseline_ACU({
      store: {
        _isTavern: true,
        getItem: (key: string) => nsWithoutMeta[key] ?? null,
        keys: () => Object.keys(nsWithoutMeta),
      },
      backend: 'tavern',
      activeCode: '',
      globalMetaMissing: true,
      profileSettingsMissing: false,
      profileTemplateMissing: false,
    });
    expect(inspectServerNamespaceConflict_ACU({
      status: 'present',
      namespace: { ...nsWithoutMeta },
    }, baselineWithRetainedLegacy)).toEqual({ conflict: false });
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);
  });

  it('旧版单份设置带标识迁移时，设置与模板分别判断：迁入项删除旧键，未迁入项保留旧键；不带标识时维持原行为删除旧键', async () => {
    // 场景 A：带旧标识，默认槽位已有设置但无模板 -> 保留旧设置键，迁入并删除旧模板键
    const legacySingleSettingsRaw = JSON.stringify({
      dataIsolationCode: 'legacy_partial',
      autoUpdateFrequency: 19,
    });
    const { ns: nsA } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 3 }),
      [STORAGE_KEY_ALL_SETTINGS_ACU]: legacySingleSettingsRaw,
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(nsA[STORAGE_KEY_ALL_SETTINGS_ACU]).toBe(legacySingleSettingsRaw);
    expect(nsA[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBeUndefined();
    expect(JSON.parse(nsA[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('旧单份模板');
    expect(nsA[getProfileSettingsKey_ACU('legacy_partial')]).toBeUndefined();

    // 场景 B：带旧标识，默认槽位已有模板但无设置 -> 迁入并删除旧设置键，保留旧模板键
    resetState();
    const { ns: nsB } = setupTavernNamespace({
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_ALL_SETTINGS_ACU]: legacySingleSettingsRaw,
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(nsB[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeUndefined();
    expect(nsB[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(TEMPLATE_SINGLE_STORE);
    expect(JSON.parse(nsB[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(19);
    expect(JSON.parse(nsB[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('默认配置档模板');

    // 场景 C：不带旧标识且默认槽位已有内容 -> 维持原行为不覆盖默认槽位并删除旧键
    resetState();
    const { ns: nsC } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 4 }),
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({ dataIsolationCode: '', autoUpdateFrequency: 99 }),
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: TEMPLATE_SINGLE_STORE,
    });
    await initTavernSettingsBridge_ACU();
    loadSettings_ACU();
    expect(JSON.parse(nsC[getProfileSettingsKey_ACU('')]).autoUpdateFrequency).toBe(4);
    expect(JSON.parse(nsC[getProfileTemplateKey_ACU('')]).sheet_0.name).toBe('默认配置档模板');
    expect(nsC[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeUndefined();
    expect(nsC[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBeUndefined();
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
});
