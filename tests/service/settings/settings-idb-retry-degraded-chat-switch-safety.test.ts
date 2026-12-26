/**
 * tests/service/settings/settings-idb-retry-degraded-chat-switch-safety.test.ts
 *
 * R14：真实模块集成测试（不 mock chat-scope 与 chat-history）。
 * 验证 retrySettingsLoadAfterIdbFailure_ACU 降级分支（!isLocked 且模板处于 read_failed 隔离态）
 * 在切聊天半切换态、身份一致、聊天模板损坏与全局模板真读失败场景下的行为：
 * 1. A -> B 与 B -> A 两个方向的半切换态下，两个聊天的消息数组与 chatMetadata 必须逐字节不变，
 *    绝不把一个聊天的模板写进另一个聊天，且返回值仍按实际恢复情况给出。
 * 2. 聊天身份稳定一致时，以只读方式套用当前聊天模板，不改写消息或 chatMetadata，不额外发通知。
 * 3. 全局模板已读回但当前聊天模板损坏（只读抛错）时，不能把重试报成失败；
 *    全局模板真的读失败时，仍按原样返回错误。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigStorageReadError_ACU } from '../../../src/data/storage/config-read';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  chatId: 'chat-A' as string | undefined,
  exposeChatId: true,
  configIdbCacheLoaded: true,
  idbAvailable: true,
  idbLoadFailed: true,
  tavernBridgeSettled: true,
  storeIsTavern: true,
  ns: {} as Record<string, unknown>,
  idbData: {} as Record<string, string>,
  forcedTemplateErrorKey: '' as string,
  saveChatCalls: 0,
  updateChatMetadataCalls: [] as Array<Record<string, unknown>>,
  persistTavernSettings: vi.fn(),
}));

const pendingIdbRef = vi.hoisted(() => ({ value: false }));

vi.mock('../../../src/shared/host-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/host-api')>()),
  SillyTavern_API_ACU: new Proxy({} as Record<string, any>, {
    get(_target, prop) {
      if (prop === 'chat') return h.chat;
      if (prop === 'chatMetadata') return h.chatMetadata;
      if (prop === 'chatId') return h.exposeChatId ? h.chatId : undefined;
      if (prop === 'getCurrentChatId') return h.exposeChatId ? () => h.chatId : undefined;
      if (prop === 'saveChat') return vi.fn(async () => { h.saveChatCalls += 1; });
      if (prop === 'updateChatMetadata') {
        return (payload: Record<string, unknown>) => {
          h.updateChatMetadataCalls.push(JSON.parse(JSON.stringify(payload)));
        };
      }
      return undefined;
    },
    has(_target, prop) {
      if (prop === 'chatId' || prop === 'getCurrentChatId') return h.exposeChatId;
      return prop === 'chat' || prop === 'chatMetadata' || prop === 'saveChat' || prop === 'updateChatMetadata';
    },
    getOwnPropertyDescriptor(_target, prop) {
      if ((prop === 'chatId' || prop === 'getCurrentChatId') && !h.exposeChatId) return undefined;
      if (prop === 'chat' || prop === 'chatMetadata' || prop === 'chatId' || prop === 'getCurrentChatId') {
        return { configurable: true, enumerable: true, value: undefined };
      }
      return undefined;
    },
  }),
  jQuery_API_ACU: null,
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: () => h.idbAvailable,
}));

vi.mock('../../../src/data/storage/tavern-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/tavern-storage')>();
  const mod: Record<string, any> = {
    ...actual,
    isConfigIdbCacheLoadFailed_ACU: () => h.idbLoadFailed,
    isTavernBridgeInitSettled_ACU: () => h.tavernBridgeSettled,
    retryConfigIdbCacheLoad_ACU: vi.fn(async () => {
      h.idbLoadFailed = false;
      h.configIdbCacheLoaded = true;
      for (const [k, v] of Object.entries(h.idbData)) {
        if (!Object.prototype.hasOwnProperty.call(h.ns, k)) {
          h.ns[k] = v;
        }
      }
      return true;
    }),
    getConfigStorage_ACU: () => ({
      _isTavern: h.storeIsTavern,
      getItem: (key: string) => {
        if (h.forcedTemplateErrorKey && key === h.forcedTemplateErrorKey) {
          throw new ConfigStorageReadError_ACU(key, 'read_failed', {
            stage: 'template_read_forced',
            causeName: 'ForcedReadError',
          });
        }
        if (Object.prototype.hasOwnProperty.call(h.ns, key)) {
          return h.ns[key];
        }
        if (h.idbLoadFailed) {
          throw new ConfigStorageReadError_ACU(key, 'read_failed', {
            stage: 'idb_cache_failed',
            causeName: 'InvalidStateError',
          });
        }
        return null;
      },
      setItem: (key: string, val: unknown) => { h.ns[key] = val; },
      removeItem: (key: string) => { delete h.ns[key]; },
      keys: () => Object.keys(h.ns),
    }),
    getTavernSettingsNamespace_ACU: () => h.ns,
    getLoadedTavernSettingsWrittenAt_ACU: () => null,
    persistTavernSettings_ACU: h.persistTavernSettings,
    setConfigBackendStaleHandler_ACU: vi.fn(),
    markConfigLoadBackend_ACU: vi.fn(),
    migrateKeyToTavernStorageIfNeeded_ACU: vi.fn(),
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

vi.mock('../../../src/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/utils')>()),
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));

import { TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU } from '../../../src/shared/defaults';
import {
  STORAGE_KEY_GLOBAL_META_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../../src/shared/data-constants';
import { TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../../src/shared/defaults-json.js';
import {
  CHAT_SCOPED_CONFIG_FIELD_ACU,
} from '../../../src/data/storage/chat-history';
import {
  _set_currentChatFileIdentifier_ACU,
  _set_settings_ACU,
} from '../../../src/service/runtime/state-manager';
import {
  applyTemplateScopeForCurrentChat_ACU,
  loadSettings_ACU,
  retrySettingsLoadAfterIdbFailure_ACU,
  saveSettings_ACU,
} from '../../../src/service/settings/settings-service';
import {
  clearProfileTemplateReadFailed_ACU,
  isProfileTemplateReadUnreadable_ACU,
  subscribeSettingsDeferredLoadSettled_ACU,
} from '../../../src/shared/settings-load-readiness';
import { subscribeChatConfigurationChanges_ACU } from '../../../src/shared/chat-configuration-change';

const GLOBAL_TEMPLATE_OBJ = {
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: { name: '全局表', content: [['row_id', '值']], orderNo: 0 },
  sheet_global_persisted: { name: '全局持久化表', content: [['row_id', 'G列']], orderNo: 1 },
};

const CHAT_A_TEMPLATE_OBJ = {
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: { name: '全局表', content: [['row_id', '值']], orderNo: 0 },
  sheet_chat_a_only: { name: '聊天A专属表', content: [['row_id', 'A列']], orderNo: 1 },
};

const CHAT_B_TEMPLATE_OBJ = {
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: { name: '全局表', content: [['row_id', '值']], orderNo: 0 },
  sheet_chat_b_only: { name: '聊天B专属表', content: [['row_id', 'B列']], orderNo: 1 },
};

const GLOBAL_TEMPLATE_STR = JSON.stringify(GLOBAL_TEMPLATE_OBJ);
const CHAT_A_TEMPLATE_STR = JSON.stringify(CHAT_A_TEMPLATE_OBJ);
const CHAT_B_TEMPLATE_STR = JSON.stringify(CHAT_B_TEMPLATE_OBJ);

function buildScopedConfig(templateStr: string, presetName: string) {
  return {
    version: 1,
    template: {
      '': {
        mode: 'chat_override',
        isolationKey: '',
        presetName,
        templateStr,
        guideData: null,
        originGlobalName: '',
        originGlobalRevision: 0,
        updatedAt: 1700000000000,
        source: 'ui',
      },
    },
  };
}

function makeChatWithOverride(mes: string, templateStr: string, presetName: string) {
  return [
    {
      is_user: false,
      mes,
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(templateStr, presetName),
    },
  ];
}

function makeInheritGlobalChat(mes: string) {
  return [{ is_user: false, mes }];
}

function enterDegradedTemplateReadFailedState() {
  h.idbAvailable = true;
  h.idbLoadFailed = true;
  h.configIdbCacheLoaded = true;
  h.forcedTemplateErrorKey = '';
  h.ns = {
    [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
      activeIsolationCode: '',
      isolationCodeList: [],
      migratedLegacySingleStore: true,
    }),
    [getProfileSettingsKey_ACU('')]: JSON.stringify({
      autoUpdateEnabled: true,
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      tableTemplateDefaultsRefreshVersion: TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
    }),
    // 刻意不含模板键，使酒馆完整但模板在 IDB 失败时落入 read_failed 降级运行态（!isLocked）
  };
  h.idbData = {
    [getProfileTemplateKey_ACU('')]: GLOBAL_TEMPLATE_STR,
  };
  loadSettings_ACU();
  expect(isProfileTemplateReadUnreadable_ACU('')).toBe(true);
}

beforeEach(() => {
  vi.clearAllMocks();
  clearProfileTemplateReadFailed_ACU();
  h.chat = [];
  h.chatMetadata = {};
  h.chatId = 'chat-A';
  h.exposeChatId = true;
  h.configIdbCacheLoaded = true;
  h.idbAvailable = true;
  h.idbLoadFailed = true;
  h.tavernBridgeSettled = true;
  h.storeIsTavern = true;
  h.ns = {};
  h.idbData = {};
  h.forcedTemplateErrorKey = '';
  h.saveChatCalls = 0;
  h.updateChatMetadataCalls = [];
  pendingIdbRef.value = false;
  _set_settings_ACU({
    dataIsolationCode: '',
    dataIsolationEnabled: false,
    autoUpdateEnabled: true,
    plotSettings: { plotWorldbookConfig: null },
    plotPresetBindings: {},
    currentTemplatePresetName: '',
    characterSettings: {},
  } as any);
  _set_TABLE_TEMPLATE_ACU(GLOBAL_TEMPLATE_STR);
  _set_currentChatFileIdentifier_ACU('chat-A');
});

describe('R14/R15：本地缓存失败后降级分支重试（!isLocked）只读套用模板与切聊天安全（真实 chat-scope & chat-history）', () => {
  it('降级分支按宿主真实顺序 A -> B 切换（阶段 1 清空、阶段 2 B 填充未发 CHAT_CHANGED）：两聊天消息和 chatMetadata 逐字节不变，返回值按实际恢复返回', async () => {
    const sharedChat: any[] = [];
    const chatAMessages = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const chatBMessages = makeInheritGlobalChat('聊天B开场白');
    const metaB: Record<string, any> = {};

    const chatABefore = JSON.stringify(chatAMessages);
    const metaABefore = JSON.stringify(metaA);
    const chatBBefore = JSON.stringify(chatBMessages);
    const metaBBefore = JSON.stringify(metaB);

    // 停留在聊天 A
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chat = sharedChat;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    enterDegradedTemplateReadFailedState();

    // 真实顺序阶段 1：chatId 变为 B、chat 原地清空、chatMetadata 换空对象
    h.chatId = 'chat-B';
    sharedChat.length = 0;
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    const settledSpy = vi.fn();
    const configChangedSpy = vi.fn();
    const unsubSettled = subscribeSettingsDeferredLoadSettled_ACU(settledSpy);
    const unsubConfig = subscribeChatConfigurationChanges_ACU(configChangedSpy);
    try {
      const result = await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_a_to_b_cleared');
      expect(result).toEqual({ recovered: true });
      expect(settledSpy).not.toHaveBeenCalled();
      expect(configChangedSpy).not.toHaveBeenCalled();
    } finally {
      unsubSettled();
      unsubConfig();
    }

    expect(JSON.stringify(chatAMessages)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_global_persisted');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 真实顺序阶段 2：chat 原地填入 B 的消息，CHAT_CHANGED 尚未到达（runtime 仍是 chat-A）
    enterDegradedTemplateReadFailedState();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatBMessages));
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    expect(await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_a_to_b_filled')).toEqual({ recovered: true });
    expect(JSON.stringify(sharedChat)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_global_persisted');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 切换完成到 B：B 应使用全局模板
    _set_currentChatFileIdentifier_ACU('chat-B');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_global_persisted');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 再切回 A：A 仍使用自己的模板
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
  });

  it('降级分支按宿主真实顺序 B -> A 切换与残留旧 owner metadata：两聊天消息和 chatMetadata 逐字节不变', async () => {
    const sharedChat: any[] = [];
    const chatAMessages = makeInheritGlobalChat('聊天A开场白');
    const metaA: Record<string, any> = {};
    const chatBMessages = makeChatWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaB: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_B_TEMPLATE_STR, '聊天B模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-B',
    };

    const chatABefore = JSON.stringify(chatAMessages);
    const metaABefore = JSON.stringify(metaA);
    const chatBBefore = JSON.stringify(chatBMessages);
    const metaBBefore = JSON.stringify(metaB);

    // 真实顺序阶段 1：B -> A，chatId 变为 A、chat 原地清空、chatMetadata 换空对象
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatBMessages));
    h.chat = sharedChat;
    h.chatMetadata = metaB;
    h.chatId = 'chat-B';
    _set_currentChatFileIdentifier_ACU('chat-B');
    enterDegradedTemplateReadFailedState();

    h.chatId = 'chat-A';
    sharedChat.length = 0;
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-B');
    expect(await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_b_to_a_cleared')).toEqual({ recovered: true });
    expect(JSON.stringify(chatAMessages)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatBMessages)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 真实顺序阶段 2：B -> A，chat 原地填入 A（CHAT_CHANGED 尚未到达，runtime 仍是 B）
    enterDegradedTemplateReadFailedState();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-B');
    expect(await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_b_to_a_filled')).toEqual({ recovered: true });
    expect(JSON.stringify(sharedChat)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 残留旧 owner='chat-B' 的 metaB 时（chat-history 的 owner 隔离生效 + readOnly 零写入）
    enterDegradedTemplateReadFailedState();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');
    expect(await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_b_to_a_stale_owner')).toEqual({ recovered: true });
    expect(JSON.stringify(sharedChat)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');
  });

  it('降级分支身份稳定一致时只读套用当前聊天模板，不改写消息与 chatMetadata，也不多发通知', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {}; // 仅消息有配置，可写模式会向 metaA 补写
    const chatBefore = JSON.stringify(chatA);
    const metaBefore = JSON.stringify(metaA);

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    enterDegradedTemplateReadFailedState();

    const settledSpy = vi.fn();
    const configChangedSpy = vi.fn();
    const unsubSettled = subscribeSettingsDeferredLoadSettled_ACU(settledSpy);
    const unsubConfig = subscribeChatConfigurationChanges_ACU(configChangedSpy);
    try {
      const result = await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_confirmed_readonly');
      expect(result).toEqual({ recovered: true });
      expect(settledSpy).not.toHaveBeenCalled();
      expect(configChangedSpy).not.toHaveBeenCalled();
    } finally {
      unsubSettled();
      unsubConfig();
    }

    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
  });

  it('降级分支全局模板已读回但当前聊天模板损坏（只读抛错）时，重试仍返回 recovered: true 且不改写聊天；全局模板真读失败时按原样返回错误', async () => {
    const corruptChat = [{ is_user: false, mes: '损坏聊天' }];
    const corruptMeta: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: '{not-valid-json',
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'corrupt-chat',
    };
    const chatBefore = JSON.stringify(corruptChat);
    const metaBefore = JSON.stringify(corruptMeta);

    h.chat = corruptChat;
    h.chatMetadata = corruptMeta;
    h.chatId = 'corrupt-chat';
    _set_currentChatFileIdentifier_ACU('corrupt-chat');
    enterDegradedTemplateReadFailedState();

    const settledSpy = vi.fn();
    const configChangedSpy = vi.fn();
    const unsubSettled = subscribeSettingsDeferredLoadSettled_ACU(settledSpy);
    const unsubConfig = subscribeChatConfigurationChanges_ACU(configChangedSpy);
    try {
      const recoveredResult = await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_corrupt_chat_scope');
      expect(recoveredResult).toEqual({ recovered: true });
      expect(settledSpy).not.toHaveBeenCalled();
      expect(configChangedSpy).not.toHaveBeenCalled();
    } finally {
      unsubSettled();
      unsubConfig();
    }

    expect(JSON.stringify(corruptChat)).toBe(chatBefore);
    expect(JSON.stringify(corruptMeta)).toBe(metaBefore);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_global_persisted');

    // 全局模板真的读失败时，仍按原样返回 { recovered: false, error }
    enterDegradedTemplateReadFailedState();
    h.forcedTemplateErrorKey = getProfileTemplateKey_ACU('');
    const failedResult = await retrySettingsLoadAfterIdbFailure_ACU('test_degraded_global_template_read_error');
    expect(failedResult.recovered).toBe(false);
    expect(failedResult.error).toBeInstanceOf(ConfigStorageReadError_ACU);
    expect(failedResult.error?.reason).toBe('read_failed');
  });

  it('saveSettings_ACU 在降级态触发自动重试且恰逢按宿主真实顺序 A -> B 切换时，不串写聊天模板', async () => {
    const sharedChat: any[] = [];
    const chatAMessages = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const chatBMessages = makeInheritGlobalChat('聊天B开场白');
    const metaB: Record<string, any> = {};

    const chatABefore = JSON.stringify(chatAMessages);
    const metaABefore = JSON.stringify(metaA);
    const chatBBefore = JSON.stringify(chatBMessages);
    const metaBBefore = JSON.stringify(metaB);

    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chat = sharedChat;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    enterDegradedTemplateReadFailedState();

    // 按宿主真实顺序进入 A -> B 阶段 1（清空），触发 saveSettings_ACU 自动重试
    h.chatId = 'chat-B';
    sharedChat.length = 0;
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    const saveRes = saveSettings_ACU();
    expect(saveRes.saved).toBe(true);
    const retryRes = await retrySettingsLoadAfterIdbFailure_ACU('await_save_triggered_degraded_retry');
    expect(retryRes).toEqual({ recovered: true });

    expect(JSON.stringify(chatAMessages)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatBMessages)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_global_persisted');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
  });

  it.each([
    { label: '双后缀 backup.jsonl.jsonl', hostChatId: 'backup.jsonl.jsonl', runtimeId: 'backup.jsonl' },
    { label: '双后缀 save.json.json', hostChatId: 'save.json.json', runtimeId: 'save.json' },
    { label: '双后缀 archive.jsonl.json', hostChatId: 'archive.jsonl.json', runtimeId: 'archive.jsonl' },
    { label: '尾随空格 chat-A.jsonl ', hostChatId: 'chat-A.jsonl ', runtimeId: 'chat-A.jsonl ' },
    { label: '单聊改名后 CHAT_CHANGED 到达前', hostChatId: 'chat-A-renamed', runtimeId: 'chat-A' },
  ])('降级分支重试后，$label 仍以只读方式套用自身聊天模板且零写入', async ({ hostChatId, runtimeId }) => {
    const chatA = makeChatWithOverride(`${hostChatId} 开场白`, CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {};
    const chatBefore = JSON.stringify(chatA);
    const metaBefore = JSON.stringify(metaA);

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = hostChatId;
    _set_currentChatFileIdentifier_ACU(runtimeId);
    enterDegradedTemplateReadFailedState();

    const result = await retrySettingsLoadAfterIdbFailure_ACU(`test_degraded_${hostChatId}`);
    expect(result).toEqual({ recovered: true });
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
  });
});
