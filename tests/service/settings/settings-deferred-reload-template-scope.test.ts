/**
 * tests/service/settings/settings-deferred-reload-template-scope.test.ts
 *
 * R11：验证 settings-service.ts 的各条延迟设置重载路径（IDB 就绪、桥接就绪、
 * 酒馆后端就绪重载、服务器冲突/基线恢复重载）在 loadSettings_ACU() 重新加载全局模板后，
 * 若当前聊天存在聊天级模板（chat_override，如 9 表），必须重新应用聊天模板，
 * 避免 TABLE_TEMPLATE_ACU 退回 8 表全局模板导致模板导出/导入选择器/提示词预览等读错模板；
 * 且整个过程不保存聊天、不写回全局模板、不弹窗。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const GLOBAL_8_TEMPLATE = '{"mate":{"type":"chatSheets","version":1,"updateConfigUiSentinel":-1},"sheet_0":{"name":"全局表","content":[["row_id","值"]],"orderNo":0}}';
  const CHAT_9_TEMPLATE = '{"mate":{"type":"chatSheets","version":1,"updateConfigUiSentinel":-1},"sheet_0":{"name":"全局表","content":[["row_id","值"]],"orderNo":0},"sheet_da_zong_jie":{"name":"大总结","content":[["row_id","总结"]],"orderNo":1}}';
  return {
    GLOBAL_8_TEMPLATE,
    CHAT_9_TEMPLATE,
    currentTemplate: GLOBAL_8_TEMPLATE,
    configIdbCacheLoaded: true,
    idbAvailable: false,
    tavernBridgeSettled: true,
    storeIsTavern: true,
    ns: {} as Record<string, unknown>,
    staleHandler: null as null | (() => void),
    idbResolve: null as null | (() => void),
    bridgeResolve: null as null | (() => void),
    chatScopeState: {
      mode: 'chat_override',
      isolationKey: '',
      presetName: '经典9表',
      templateStr: CHAT_9_TEMPLATE,
    } as any,
    settings: {
      dataIsolationCode: '',
      dataIsolationEnabled: false,
      autoUpdateEnabled: true,
      plotSettings: { plotWorldbookConfig: null },
      plotPresetBindings: {},
      currentTemplatePresetName: '',
      characterSettings: {},
    } as any,
    globalMeta: {
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
      zeroTkOccupyModeGlobal: false,
    } as any,
    wasGlobalMetaMissing: false,
    writeProfileTemplate: vi.fn(),
    persistSettingsToStorage: vi.fn(),
    persistTavernSettings: vi.fn(),
    saveChatToHost: vi.fn(),
    notify: vi.fn(),
  };
});

vi.mock('../../../src/shared/data-constants', () => ({
  STORAGE_KEY_ALL_SETTINGS_ACU: 'ACU_ALL_SETTINGS',
  STORAGE_KEY_CUSTOM_TEMPLATE_ACU: 'ACU_CUSTOM_TEMPLATE',
  STORAGE_KEY_GLOBAL_META_ACU: 'ACU_GLOBAL_META',
  STORAGE_KEY_PROFILE_PREFIX_ACU: 'ACU_PROFILE',
  STORAGE_KEY_TEMPLATE_PRESETS_ACU: 'ACU_TEMPLATE_PRESETS',
  getProfileSettingsKey_ACU: (code: string) => `ACU_PROFILE_${code}`,
  getProfileTemplateKey_ACU: (code: string) => `ACU_TEMPLATE_${code}`,
  normalizeIsolationCode_ACU: (code: any) => String(code || '').trim(),
}));

vi.mock('../../../src/shared/defaults-json.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/defaults-json.js')>()),
  DEFAULT_TABLE_TEMPLATE_ACU: h.GLOBAL_8_TEMPLATE,
  ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU: JSON.stringify(h.GLOBAL_8_TEMPLATE),
  get TABLE_TEMPLATE_ACU() { return h.currentTemplate; },
  _set_TABLE_TEMPLATE_ACU: vi.fn((val: string) => { h.currentTemplate = val; }),
}));

vi.mock('../../../src/shared/notice-hub', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/notice-hub')>()),
  notify_ACU: (...args: any[]) => h.notify(...args),
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: () => h.idbAvailable,
}));

vi.mock('../../../src/data/storage/tavern-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/tavern-storage')>();
  const mod: Record<string, any> = {
    ...actual,
    isConfigIdbCacheLoadFailed_ACU: () => false,
    isTavernBridgeInitSettled_ACU: () => h.tavernBridgeSettled,
    ensureConfigIdbCacheLoaded_ACU: vi.fn(() => new Promise<void>(resolve => { h.idbResolve = resolve; })),
    initTavernSettingsBridge_ACU: vi.fn(() => new Promise<boolean>(resolve => {
      if (h.tavernBridgeSettled) resolve(true);
      else h.bridgeResolve = () => resolve(true);
    })),
    getConfigStorage_ACU: () => ({
      _isTavern: h.storeIsTavern,
      getItem: (key: string) => (Object.prototype.hasOwnProperty.call(h.ns, key) ? h.ns[key] : null),
      setItem: (key: string, val: unknown) => { h.ns[key] = val; },
      removeItem: (key: string) => { delete h.ns[key]; },
      keys: () => Object.keys(h.ns),
    }),
    getTavernSettingsNamespace_ACU: () => h.ns,
    getLoadedTavernSettingsWrittenAt_ACU: () => null,
    persistTavernSettings_ACU: h.persistTavernSettings,
    setConfigBackendStaleHandler_ACU: (fn: any) => { h.staleHandler = fn; },
    markConfigLoadBackend_ACU: vi.fn(),
    migrateKeyToTavernStorageIfNeeded_ACU: vi.fn(),
    setSettingsStorageReadyForSave_ACU: vi.fn(),
    _set_pendingSettingsReloadFromIdb_ACU: vi.fn((val: boolean) => { pendingIdbRef.value = val; }),
  };
  Object.defineProperty(mod, 'configIdbCacheLoaded_ACU', {
    enumerable: true,
    configurable: true,
    get: () => h.configIdbCacheLoaded,
  });
  Object.defineProperty(mod, 'pendingSettingsReloadFromIdb_ACU', {
    enumerable: true,
    configurable: true,
    get: () => pendingIdbRef.value,
  });
  return mod;
});

vi.mock('../../../src/data/repositories/profile-repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/data/repositories/profile-repo')>()),
  get globalMeta_ACU() { return h.globalMeta; },
  loadGlobalMeta_ACU: () => {
    const raw = h.ns.ACU_GLOBAL_META;
    h.wasGlobalMetaMissing = !raw;
    if (raw) Object.assign(h.globalMeta, JSON.parse(String(raw)));
    return h.globalMeta;
  },
  wasGlobalMetaMissingOnLoad_ACU: () => h.wasGlobalMetaMissing,
  saveGlobalMeta_ACU: vi.fn(),
  readProfileSettingsFromStorage_ACU: (code: string) => {
    const raw = h.ns[`ACU_PROFILE_${code}`];
    return raw ? JSON.parse(String(raw)) : null;
  },
  readProfileTemplateFromStorage_ACU: (code: string) => {
    const raw = h.ns[`ACU_TEMPLATE_${code}`];
    return typeof raw === 'string' ? raw : null;
  },
  writeProfileSettingsToStorage_ACU: vi.fn(),
  writeProfileTemplateToStorage_ACU: h.writeProfileTemplate,
  sanitizeSettingsForProfileSave_ACU: (obj: any) => ({ ...obj }),
}));

vi.mock('../../../src/shared/host-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/host-api')>()),
  SillyTavern_API_ACU: {
    chat: [{ is_user: false, mes: '开场白' }],
    chatId: 'r11-deferred-reload-chat',
    chatMetadata: {},
    getCurrentChatId: () => 'r11-deferred-reload-chat',
  },
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => [{ is_user: false, mes: '开场白' }],
  saveChatToHost_ACU: h.saveChatToHost,
  saveChatToHostStrict_ACU: h.saveChatToHost,
}));

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/service/runtime/state-manager')>()),
  currentChatFileIdentifier_ACU: 'r11-deferred-reload-chat',
  get settings_ACU() { return h.settings; },
  _set_settings_ACU: vi.fn((next: any) => { Object.assign(h.settings, next); }),
  getCurrentIsolationKey_ACU: () => '',
  _set_pendingSettingsReloadFromIdb_ACU: vi.fn((val: boolean) => { pendingIdbRef.value = val; }),
  get pendingSettingsReloadFromIdb_ACU() { return pendingIdbRef.value; },
}));

const pendingIdbRef = vi.hoisted(() => ({ value: false }));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => h.chatScopeState),
  migrateLegacyTemplateScopeForCurrentChat_ACU: vi.fn(() => null),
  normalizeTemplateScopeIsolationKey_ACU: (k: any) => String(k ?? ''),
  sanitizeTemplateSnapshotForChat_ACU: (str: any) => (str ? { templateStr: String(str) } : null),
  getGlobalTemplateSnapshotForCurrentProfile_ACU: vi.fn(() => ({ templateStr: h.GLOBAL_8_TEMPLATE })),
  sanitizeChatSheetsObject_ACU: (obj: any) => obj,
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getTemplatePreset_ACU: vi.fn(() => null),
  getDefaultTemplateSnapshot_ACU: vi.fn(() => ({ templateStr: h.GLOBAL_8_TEMPLATE })),
}));

vi.mock('../../../src/service/settings/settings-write-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/service/settings/settings-write-service')>()),
  persistSettingsToStorage_ACU: h.persistSettingsToStorage,
}));

import { TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU } from '../../../src/shared/defaults';
import {
  loadSettings_ACU,
  saveSettings_ACU,
  verifySettingsWithServerBeforeFirstWrite_ACU,
} from '../../../src/service/settings/settings-service';
import { _setServerSettingsFetcherForTests_ACU } from '../../../src/service/settings/settings-server-sync';

beforeEach(() => {
  vi.clearAllMocks();
  h.currentTemplate = h.CHAT_9_TEMPLATE;
  h.configIdbCacheLoaded = false;
  h.idbAvailable = false;
  h.tavernBridgeSettled = true;
  h.storeIsTavern = true;
  h.staleHandler = null;
  h.idbResolve = null;
  h.bridgeResolve = null;
  pendingIdbRef.value = false;
  h.wasGlobalMetaMissing = false;
  h.ns = {
    ACU_GLOBAL_META: JSON.stringify({ activeIsolationCode: '', isolationCodeList: [], migratedLegacySingleStore: true }),
    ACU_PROFILE_: JSON.stringify({
      autoUpdateEnabled: true,
      tableTemplateDefaultsRefreshVersion: TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
    }),
    ACU_TEMPLATE_: h.GLOBAL_8_TEMPLATE,
  };
  h.chatScopeState = {
    mode: 'chat_override',
    isolationKey: '',
    presetName: '经典9表',
    templateStr: h.CHAT_9_TEMPLATE,
  };
  _setServerSettingsFetcherForTests_ACU(null);
});

describe('R11：延迟设置重载后保持当前聊天模板作用域', () => {
  it('IndexedDB 缓存延迟就绪重载后，应重新应用当前聊天的 9 表模板，不退回全局 8 表且无写入副作用', async () => {
    h.idbAvailable = true;
    h.configIdbCacheLoaded = false;

    loadSettings_ACU();
    expect(h.idbResolve).toBeTypeOf('function');

    h.configIdbCacheLoaded = true;
    h.idbResolve!();
    await Promise.resolve();
    await Promise.resolve();

    expect(h.currentTemplate).toBe(h.CHAT_9_TEMPLATE);
    expect(h.writeProfileTemplate).not.toHaveBeenCalled();
    expect(h.saveChatToHost).not.toHaveBeenCalled();
  });

  it('酒馆设置桥接延迟就绪重载后，应重新应用当前聊天的 9 表模板', async () => {
    h.storeIsTavern = false;
    h.tavernBridgeSettled = false;

    loadSettings_ACU();
    expect(h.bridgeResolve).toBeTypeOf('function');

    h.storeIsTavern = true;
    h.tavernBridgeSettled = true;
    h.bridgeResolve!();
    await Promise.resolve();
    await Promise.resolve();

    expect(h.currentTemplate).toBe(h.CHAT_9_TEMPLATE);
    expect(h.writeProfileTemplate).not.toHaveBeenCalled();
    expect(h.saveChatToHost).not.toHaveBeenCalled();
  });

  it('本地副本后收到酒馆后端可用回调重载时，应重新应用当前聊天的 9 表模板', () => {
    h.storeIsTavern = false;
    h.tavernBridgeSettled = true;

    loadSettings_ACU();
    expect(h.staleHandler).toBeTypeOf('function');

    h.storeIsTavern = true;
    h.staleHandler!();

    expect(h.currentTemplate).toBe(h.CHAT_9_TEMPLATE);
    expect(h.writeProfileTemplate).not.toHaveBeenCalled();
    expect(h.saveChatToHost).not.toHaveBeenCalled();
  });

  it('首次写入前服务器核对发现冲突并重载设置后，应重新应用当前聊天的 9 表模板', async () => {
    h.ns = {};
    loadSettings_ACU();
    h.currentTemplate = h.CHAT_9_TEMPLATE;

    const serverNs = {
      ACU_GLOBAL_META: JSON.stringify({ activeIsolationCode: '', isolationCodeList: [], migratedLegacySingleStore: true }),
      ACU_PROFILE_: JSON.stringify({
        autoUpdateEnabled: false,
        tableTemplateDefaultsRefreshVersion: TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
      }),
      ACU_TEMPLATE_: h.GLOBAL_8_TEMPLATE,
      __acuSettingsWrittenAt: 1700000000000,
    };
    _setServerSettingsFetcherForTests_ACU(vi.fn().mockResolvedValue({ status: 'present', namespace: serverNs }));

    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    const verifyResult = await verifySettingsWithServerBeforeFirstWrite_ACU();
    expect(verifyResult).toMatchObject({ status: 'conflict', reloaded: true });

    expect(h.currentTemplate).toBe(h.CHAT_9_TEMPLATE);
    expect(h.writeProfileTemplate).not.toHaveBeenCalled();
    expect(h.saveChatToHost).not.toHaveBeenCalled();
  });
});
