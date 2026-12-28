/**
 * tests/service/settings/settings-write-rollback-persistence.test.ts
 * M11：宿主保存失败后设置写回滚必须把旧值重新持久化到宿主命名空间与 IndexedDB 缓存。
 *
 * 本测试不 mock settings-service / settings-write-service / config-storage /
 * tavern-storage / settings-save-confirm，走真实保存链路；只替换与本链路无关的
 * 业务编排依赖，并提供可控制的宿主设置桥与 IndexedDB。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const settings: any = {
    dataIsolationCode: '',
    dataIsolationEnabled: false,
    autoUpdateEnabled: true,
    deskPetJokesEnabled: true,
  };
  const globalMeta: any = { activeIsolationCode: '', isolationCodeList: [] };
  const win: any = {};
  return {
    settings,
    globalMeta,
    win,
    logError: vi.fn(),
    logWarn: vi.fn(),
    logDebug: vi.fn(),
    evaluateGate: vi.fn((): any => ({ allow: true })),
    loadedFromDefaults: vi.fn(() => false),
  };
});

vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: h.win,
  FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU: true,
  ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU: false,
  legacyLocalStorage_ACU: null,
  storage_ACU: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}));

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    logError_ACU: h.logError,
    logWarn_ACU: h.logWarn,
    logDebug_ACU: h.logDebug,
  };
});

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: h.settings,
  getCurrentIsolationKey_ACU: () => '',
  _set_settings_ACU: (value: any) => {
    for (const key of Object.keys(h.settings)) delete h.settings[key];
    Object.assign(h.settings, value);
  },
}));

vi.mock('../../../src/data/repositories/profile-repo', () => ({
  globalMeta_ACU: h.globalMeta,
  listStoredProfileCodes_ACU: vi.fn(() => []),
  loadGlobalMeta_ACU: vi.fn(() => h.globalMeta),
  readProfileSettingsFromStorage_ACU: vi.fn(() => null),
  readProfileTemplateFromStorage_ACU: vi.fn(() => null),
  sanitizeSettingsForProfileSave_ACU: (obj: any) => JSON.parse(JSON.stringify(obj)),
  saveGlobalMeta_ACU: vi.fn(() => true),
  setGlobalMetaWriteSuspended_ACU: vi.fn(),
  wasGlobalMetaMissingOnLoad_ACU: vi.fn(() => false),
  writeProfileSettingsToStorage_ACU: vi.fn(),
  writeProfileTemplateToStorage_ACU: vi.fn(),
}));

vi.mock('../../../src/data/repositories/isolation-repo', () => ({
  addDataIsolationHistory_ACU: vi.fn(),
  ensureProfileExists_ACU: vi.fn(),
  normalizeDataIsolationHistory_ACU: vi.fn(),
}));

vi.mock('../../../src/service/settings/settings-server-sync', () => ({
  SERVER_CONFLICT_NOTICE_TEXT_ACU: '服务器已存在其他设备的配置',
  evaluateFirstWriteServerGate_ACU: h.evaluateGate,
  getCurrentSettingsLoadBaseline_ACU: vi.fn(() => null),
  isCurrentSettingsLoadedFromDefaults_ACU: h.loadedFromDefaults,
  markSettingsFirstWriteCommitted_ACU: vi.fn(),
  recordSettingsLoadBaseline_ACU: vi.fn(),
  resetServerWriteVerificationState_ACU: vi.fn(),
  verifySettingsWithServerBeforeFirstWrite_ACU: vi.fn(async () => ({})),
}));

vi.mock('../../../src/service/settings/settings-template-loader', () => ({
  buildInMemoryDefaultTemplate_ACU: vi.fn(() => '{}'),
  isDefaultTableTemplateCandidate_ACU: vi.fn(() => false),
  normalizeLoadedTemplateObject_ACU: vi.fn((obj: any) => obj),
  readAndValidateProfileTemplate_ACU: vi.fn(() => ({ status: 'missing' })),
}));

vi.mock('../../../src/shared/chat-configuration-change', () => ({
  notifyChatConfigurationChanged_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/template-preset-utils', () => ({
  getCurrentTemplatePresetName_ACU: () => '',
  normalizeTemplatePresetSelectionValue_ACU: (value: any) => value || '',
}));

vi.mock('../../../src/service/vector/vector-memory-config', () => ({
  getCurrentVectorMemoryConfig_ACU: () => ({}),
}));

vi.mock('../../../src/service/plot/plot-logic', () => ({
  ensureTagRulesCompat_ACU: vi.fn(),
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getDefaultTemplateSnapshot_ACU: vi.fn(() => null),
  getTemplatePreset_ACU: vi.fn(() => null),
}));

vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentCharSettings_ACU: () => ({}),
  getCurrentWorldbookConfig_ACU: () => ({ zeroTkOccupyMode: false, outlineEntryEnabled: true }),
}));

vi.mock('../../../src/service/settings/character-scope', () => ({
  CHARACTER_SCOPE_DEFAULT_KEY_ACU: 'default',
  getLegacyChatScopeKey_ACU: () => '',
  resolveCurrentCharacterScope_ACU: () => ({ key: '', reliable: false }),
  getCurrentCharacterScopeKey_ACU: () => '',
}));

vi.mock('../../../src/service/settings/api-preset-service', () => ({
  API_PROMPT_POST_PROCESSING_DEFAULT_ACU: '',
  API_REASONING_EFFORT_DEFAULT_ACU: '',
  reconcileApiBindingForCurrentChat_ACU: vi.fn(),
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: () => null,
  getGlobalTemplateSnapshotForCurrentProfile_ACU: () => null,
  migrateLegacyTemplateScopeForCurrentChat_ACU: () => null,
  normalizeTemplateScopeIsolationKey_ACU: (key: any) => key || '',
  sanitizeChatSheetsObject_ACU: (obj: any) => obj,
  sanitizeTemplateSnapshotForChat_ACU: (value: any) => value ? { templateStr: value } : null,
}));

vi.mock('../../../src/shared/notice-hub', () => ({
  notifyNoticeSettingsChanged_ACU: vi.fn(),
  notify_ACU: vi.fn(),
}));

vi.mock('../../../src/service/agent/agent-prompt-template', () => ({
  normalizeEditablePromptSegments_ACU: (value: any) => value,
}));

vi.mock('../../../src/service/settings/independent-modules-service', () => ({
  syncIndependentModuleMirrors_ACU: vi.fn(),
}));

vi.mock('../../../src/service/settings/creative-identity-upgrade', () => ({
  applyCreativeIdentityProfileUpgrade_ACU: vi.fn(),
  applyCreativeIdentityVectorUpgrade_ACU: vi.fn(),
}));

vi.mock('../../../src/service/settings/content-safety-upgrade', () => ({
  applyContentSafetyProfileDefaults_ACU: vi.fn(),
  CONTENT_SAFETY_PROFILE_PROMPT_KEYS_ACU: [],
  restoreCustomPlotPromptGroups_ACU: vi.fn(),
}));

vi.mock('../../../src/service/plot/time-recall-prefill', () => ({
  upgradeTimeRecallPrefill_ACU: vi.fn(),
}));

vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => 'native',
  isSqliteMode: () => false,
}));

vi.mock('../../../src/service/ai/prompt-builder/table-fill-tools', () => ({
  adaptTableFillPromptSegmentsToToolMode_ACU: (segments: any) => segments,
  buildTableFillDefaultPromptSegments_ACU: () => [],
}));

import {
  _set_settingsStorageReadyForSave_ACU,
} from '../../../src/service/settings/settings-service';
import {
  setAutoUpdateEnabled_ACU,
  setDeskPetJokesEnabled_ACU,
} from '../../../src/service/settings/settings-write-service';
import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  TAVERN_SETTINGS_NAMESPACE_ACU,
  configIdbCache_ACU,
  configIdbDeletedKeys_ACU,
  configIdbGetCached_ACU,
  getTavernSettingsNamespace_ACU,
  _resetTavernStorageState_ACU,
} from '../../../src/data/storage/tavern-storage';
import { _resetSettingsSaveConfirm_ACU } from '../../../src/data/storage/settings-save-confirm';
import { getProfileSettingsKey_ACU } from '../../../src/shared/data-constants';

function createFakeIndexedDb() {
  const data = new Map<string, unknown>();
  const request = (fn: () => unknown, tx?: any) => {
    const req: any = {};
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.();
      } catch (error) {
        req.error = error;
        req.onerror?.();
        return;
      }
      if (tx) queueMicrotask(() => tx.oncomplete?.());
    });
    return req;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    transaction: () => {
      const tx: any = {};
      tx.objectStore = () => ({
        get: (key: string) => request(() => data.get(key), tx),
        put: (value: unknown, key: string) => request(() => {
          data.set(key, structuredClone(value));
          return key;
        }, tx),
      });
      return tx;
    },
  };
  return { data, indexedDB: { open: () => request(() => db) } };
}

const fakeIdb = createFakeIndexedDb();
const profileKey = getProfileSettingsKey_ACU('');
let hostSave: ReturnType<typeof vi.fn>;

async function flushAsync(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

function persistFixtures(): { namespace: any; committed: () => any; cached: () => any } {
  const namespace = getTavernSettingsNamespace_ACU();
  return {
    namespace,
    committed: () => JSON.parse(namespace[profileKey]),
    cached: () => JSON.parse(configIdbGetCached_ACU(profileKey)),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.evaluateGate.mockReset().mockReturnValue({ allow: true });
  h.loadedFromDefaults.mockReset().mockReturnValue(false);
  h.logError.mockClear();
  h.logWarn.mockClear();
  h.logDebug.mockClear();
  _resetTavernStorageState_ACU();
  _resetSettingsSaveConfirm_ACU();
  for (const key of Object.keys(h.win)) delete h.win[key];
  configIdbCache_ACU.clear();
  configIdbDeletedKeys_ACU.clear();
  fakeIdb.data.clear();
  for (const key of Object.keys(h.settings)) delete h.settings[key];
  Object.assign(h.settings, {
    dataIsolationCode: '',
    dataIsolationEnabled: false,
    autoUpdateEnabled: true,
    deskPetJokesEnabled: true,
  });
  h.globalMeta.activeIsolationCode = '';
  h.globalMeta.isolationCodeList = [];

  hostSave = vi.fn();
  const initialPayload = JSON.stringify({ ...h.settings, dataIsolationCode: '' });
  h.win.indexedDB = fakeIdb.indexedDB;
  h.win[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
    extension_settings: {
      __userscripts: {
        [TAVERN_SETTINGS_NAMESPACE_ACU]: { [profileKey]: initialPayload },
      },
    },
    saveSettingsDebounced: hostSave,
  };
  _set_settingsStorageReadyForSave_ACU(true);
});

describe('withSettingsWrite_ACU 真实宿主保存失败后的持久化回滚', () => {
  it('宿主 saveSettings 抛错：内存、宿主命名空间与 IndexedDB 缓存都恢复旧值', async () => {
    hostSave.mockImplementation(() => { throw new Error('宿主持久化失败'); });

    const result = setDeskPetJokesEnabled_ACU(false);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('save_failed');
    expect(result.message).toBe('酒馆设置保存调用失败，本次修改未写入磁盘。');
    expect(result.saveResult).toMatchObject({
      saved: false,
      storageType: 'tavern',
      code: 'storage_error',
      persistence: 'unsaved',
    });
    // 首次保存失败 + 用旧值二次保存
    expect(hostSave).toHaveBeenCalledTimes(2);
    // 内存恢复旧值
    expect(h.settings.deskPetJokesEnabled).toBe(true);
    // 宿主命名空间不含失败的新值 false
    const persisted = persistFixtures();
    expect(persisted.committed().deskPetJokesEnabled).toBe(true);
    // IndexedDB 内存缓存不含失败的新值 false
    expect(persisted.cached().deskPetJokesEnabled).toBe(true);
    // IndexedDB 落库内容同样为旧值
    await flushAsync();
    expect(JSON.parse(fakeIdb.data.get(profileKey) as string).deskPetJokesEnabled).toBe(true);
    // 二次保存仍失败必须记录明确错误日志
    expect(h.logError).toHaveBeenCalledWith(
      expect.stringContaining('回滚旧值的二次保存仍失败'),
      expect.objectContaining({ code: 'storage_error' }),
    );
  });

  it('宿主首次保存抛错、二次保存成功：本次写入仍返回失败，但持久化已写回旧值', async () => {
    let calls = 0;
    hostSave.mockImplementation(() => {
      calls += 1;
      if (calls === 1) throw new Error('首次落盘失败');
    });

    const result = setAutoUpdateEnabled_ACU(false);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('save_failed');
    expect(hostSave).toHaveBeenCalledTimes(2);
    expect(h.settings.autoUpdateEnabled).toBe(true);
    const persisted = persistFixtures();
    expect(persisted.committed().autoUpdateEnabled).toBe(true);
    expect(persisted.cached().autoUpdateEnabled).toBe(true);
    await flushAsync();
    expect(JSON.parse(fakeIdb.data.get(profileKey) as string).autoUpdateEnabled).toBe(true);
    expect(h.logError).not.toHaveBeenCalledWith(
      expect.stringContaining('二次保存仍失败'),
      expect.anything(),
    );
  });

  it('宿主找不到 saveSettings（保存未确认）：命名空间与 IndexedDB 缓存回滚到旧值', async () => {
    const bridge = h.win[TAVERN_BRIDGE_GLOBAL_KEY_ACU];
    delete bridge.saveSettingsDebounced;
    delete h.win.saveSettingsDebounced;
    delete h.win.saveSettings;

    const result = setAutoUpdateEnabled_ACU(false);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('save_failed');
    expect(h.settings.autoUpdateEnabled).toBe(true);
    const persisted = persistFixtures();
    expect(persisted.committed().autoUpdateEnabled).toBe(true);
    expect(persisted.cached().autoUpdateEnabled).toBe(true);
    expect(h.logError).toHaveBeenCalledWith(
      expect.stringContaining('回滚旧值的二次保存仍失败'),
      expect.objectContaining({ code: 'storage_error' }),
    );
  });

  it('字段原本不存在时，失败回滚后宿主命名空间与缓存也不包含该字段', async () => {
    delete h.settings.deskPetJokesEnabled;
    const namespace = getTavernSettingsNamespace_ACU();
    namespace[profileKey] = JSON.stringify({ ...h.settings });
    hostSave.mockImplementation(() => { throw new Error('宿主持久化失败'); });

    const result = setDeskPetJokesEnabled_ACU(true);

    expect(result.ok).toBe(false);
    expect('deskPetJokesEnabled' in h.settings).toBe(false);
    expect(persistFixtures().committed()).not.toHaveProperty('deskPetJokesEnabled');
    expect(persistFixtures().cached()).not.toHaveProperty('deskPetJokesEnabled');
  });

  it('settings_loading 写门禁阻断：只恢复内存，不触发二次保存也不写存储', () => {
    _set_settingsStorageReadyForSave_ACU(false);

    const result = setAutoUpdateEnabled_ACU(false);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('settings_loading');
    expect(result.saveResult).toMatchObject({ saved: false, code: 'settings_loading' });
    expect(result.saveResult?.writeSeq).toBeUndefined();
    expect(h.settings.autoUpdateEnabled).toBe(true);
    expect(hostSave).not.toHaveBeenCalled();
    const persisted = persistFixtures();
    expect(persisted.committed().autoUpdateEnabled).toBe(true);
    // 门禁在写入前返回，IndexedDB 缓存不应被触碰
    expect(configIdbGetCached_ACU(profileKey)).toBeNull();
    expect(h.logError).not.toHaveBeenCalledWith(
      expect.stringContaining('二次保存'),
      expect.anything(),
    );
  });

  it('server_conflict 写门禁阻断：只恢复内存，不触发二次保存也不写存储', () => {
    h.loadedFromDefaults.mockReturnValue(true);
    h.evaluateGate.mockReturnValue({
      allow: false,
      code: 'server_conflict',
      shouldStartCheck: false,
      error: '服务器已存在配置',
    });

    const result = setAutoUpdateEnabled_ACU(false);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('save_failed');
    expect(result.saveResult).toMatchObject({ saved: false, code: 'server_conflict' });
    expect(h.settings.autoUpdateEnabled).toBe(true);
    expect(hostSave).not.toHaveBeenCalled();
    expect(persistFixtures().committed().autoUpdateEnabled).toBe(true);
    expect(configIdbGetCached_ACU(profileKey)).toBeNull();
    expect(h.logError).not.toHaveBeenCalledWith(
      expect.stringContaining('二次保存'),
      expect.anything(),
    );
  });
});
