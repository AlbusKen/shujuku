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
  getCurrentIsolationKey_ACU,
  settings_ACU,
} from '../../../src/service/runtime/state-manager';
import {
  _setServerSettingsFetcherForTests_ACU,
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

  it('旧版单份设置带标识迁移时，默认配置档已有内容则不覆盖', async () => {
    const existingDefaultRaw = JSON.stringify({
      dataIsolationCode: '',
      autoUpdateFrequency: 2,
    });
    const { ns } = setupTavernNamespace({
      [getProfileSettingsKey_ACU('')]: existingDefaultRaw,
      [getProfileTemplateKey_ACU('')]: TEMPLATE_DEFAULT,
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({
        dataIsolationEnabled: true,
        dataIsolationCode: 'legacy_single',
        autoUpdateFrequency: 12,
      }),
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
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).activeIsolationCode).toBe('');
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
});
