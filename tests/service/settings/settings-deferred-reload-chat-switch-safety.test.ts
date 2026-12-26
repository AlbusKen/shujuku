/**
 * tests/service/settings/settings-deferred-reload-chat-switch-safety.test.ts
 *
 * R12：真实模块集成测试（不 mock chat-scope 与 chat-history）。
 * 验证延迟设置重载（finalizeDeferredSettingsReload_ACU）在切聊天半切换态、旧版 V1 聊天、
 * 损坏聊天模板容器以及身份未确认场景下的行为：
 * 1. A -> B 与 B -> A 两个方向的半切换态下，两个聊天的消息数组与 chatMetadata 必须逐字节不变，
 *    绝不把一个聊天的模板写进另一个聊天；切换完成后各自使用自己的模板。
 * 2. 旧版 V1 聊天延迟重载只更新内存模板，不向聊天消息或 chatMetadata 补写/冻结模板记录。
 * 3. 只读模式遇损坏容器抛错时，延迟重载照常完成，后续 settled 与 fill-mode 通知照常发出。
 * 4. 聊天身份稳定且一致时，延迟重载仍按只读方式恢复当前聊天模板，且不修改聊天消息与 chatMetadata。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  chatId: 'chat-A' as string | undefined,
  exposeChatId: true,
  configIdbCacheLoaded: true,
  idbAvailable: false,
  tavernBridgeSettled: true,
  storeIsTavern: true,
  ns: {} as Record<string, unknown>,
  staleHandler: null as null | (() => void),
  idbResolve: null as null | (() => void),
  bridgeResolve: null as null | (() => void),
  saveChatCalls: 0,
  updateChatMetadataCalls: [] as Array<Record<string, unknown>>,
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
    persistTavernSettings_ACU: vi.fn(),
    setConfigBackendStaleHandler_ACU: (fn: any) => { h.staleHandler = fn; },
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
  CHAT_SHEET_GUIDE_FIELD_ACU,
} from '../../../src/data/storage/chat-history';
import {
  _set_currentChatFileIdentifier_ACU,
  _set_settings_ACU,
} from '../../../src/service/runtime/state-manager';
import {
  applyTemplateScopeForCurrentChat_ACU,
  loadSettings_ACU,
} from '../../../src/service/settings/settings-service';
import { subscribeSettingsDeferredLoadSettled_ACU } from '../../../src/shared/settings-load-readiness';
import { subscribeChatConfigurationChanges_ACU } from '../../../src/shared/chat-configuration-change';

const GLOBAL_TEMPLATE_OBJ = {
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: { name: '全局表', content: [['row_id', '值']], orderNo: 0 },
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

function seedStorage() {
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
    [getProfileTemplateKey_ACU('')]: GLOBAL_TEMPLATE_STR,
  };
}

function setupDeferredIdbReload() {
  h.idbAvailable = true;
  h.configIdbCacheLoaded = false;
  h.idbResolve = null;
  pendingIdbRef.value = false;
  loadSettings_ACU();
  expect(h.idbResolve).toBeTypeOf('function');
}

async function resolveDeferredIdbReload() {
  h.configIdbCacheLoaded = true;
  h.idbResolve!();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  h.chat = [];
  h.chatMetadata = {};
  h.chatId = 'chat-A';
  h.exposeChatId = true;
  h.configIdbCacheLoaded = true;
  h.idbAvailable = false;
  h.tavernBridgeSettled = true;
  h.storeIsTavern = true;
  h.staleHandler = null;
  h.idbResolve = null;
  h.bridgeResolve = null;
  h.saveChatCalls = 0;
  h.updateChatMetadataCalls = [];
  pendingIdbRef.value = false;
  seedStorage();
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

describe('R12：延迟重载设置切聊天半切换态防串写（真实 chat-scope & chat-history）', () => {
  it('A -> B 半切换（chat 仍是 A，chatId 与 chatMetadata 已切到 B）：延迟重载不改写任一聊天消息或 chatMetadata，切换完成后各自使用正确模板', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const chatB = makeInheritGlobalChat('聊天B开场白');
    const metaB: Record<string, any> = {};

    const chatABefore = JSON.stringify(chatA);
    const metaABefore = JSON.stringify(metaA);
    const chatBBefore = JSON.stringify(chatB);
    const metaBBefore = JSON.stringify(metaB);

    // 停留在 A 时安排延迟重载
    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    setupDeferredIdbReload();

    // 模拟 A -> B 半切换空档：chatId 与 chatMetadata 已切到 B，但 chat 仍是 A，CHAT_CHANGED 尚未更新 runtime 标识
    h.chat = chatA;
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    await resolveDeferredIdbReload();

    // 两个聊天的消息和 chatMetadata 必须逐字节不变
    expect(JSON.stringify(chatA)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatB)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    // 半切换态不误把 A 的模板应用到内存
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 切换完成到 B（等价于 CHAT_CHANGED 延迟收敛后应用模板）：B 必须使用自己的全局模板
    h.chat = chatB;
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-B');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_0');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 再切回 A：A 必须仍使用自己的 A 模板
    h.chat = chatA;
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
  });

  it('B -> A 半切换（两个半切换顺序：chat 仍是 B 而 chatId/meta 已是 A，以及 chat 已是 B 而 chatId/meta 仍是 A）：两聊天逐字节不变且切换后模板正确', async () => {
    const chatA = makeInheritGlobalChat('聊天A开场白');
    const metaA: Record<string, any> = {};
    const chatB = makeChatWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaB: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_B_TEMPLATE_STR, '聊天B模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-B',
    };

    const chatABefore = JSON.stringify(chatA);
    const metaABefore = JSON.stringify(metaA);
    const chatBBefore = JSON.stringify(chatB);
    const metaBBefore = JSON.stringify(metaB);

    // 方向 1：B -> A，chat 仍是 B，chatId 与 meta 已切到 A，runtime 仍是 B
    h.chat = chatB;
    h.chatMetadata = metaB;
    h.chatId = 'chat-B';
    _set_currentChatFileIdentifier_ACU('chat-B');
    setupDeferredIdbReload();

    h.chat = chatB;
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-B');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatA)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatB)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 方向 2：chat 已先换成 B，chatId / meta / runtime 仍停在 A（最容易在只读以外误把 B 写进 A 的 meta）
    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    setupDeferredIdbReload();

    h.chat = chatB;
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatA)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatB)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);

    // 方向 3：chat 与 chatId 与 runtime 已切到 A，但 chatMetadata 仍残留 owner='chat-B' 的 metaB
    setupDeferredIdbReload();
    h.chat = chatA;
    h.chatId = 'chat-A';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatA)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatB)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 切换完成到 A：使用全局模板
    h.chat = chatA;
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 切换完成到 B：使用 B 模板
    h.chat = chatB;
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-B');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_b_only');
  });

  it('旧版 V1 聊天延迟重载只更新内存模板，不向消息或 chatMetadata 补写/冻结模板记录', async () => {
    const legacyChat = [
      {
        is_user: false,
        mes: '旧版开场白',
        [CHAT_SHEET_GUIDE_FIELD_ACU]: {
          version: 2,
          tags: {
            '': {
              templateScopeMode: 'chat_override',
              updatedAt: 1700000000000,
              data: CHAT_A_TEMPLATE_OBJ,
            },
          },
        },
      },
    ];
    const legacyMeta: Record<string, any> = {};
    const chatBefore = JSON.stringify(legacyChat);
    const metaBefore = JSON.stringify(legacyMeta);

    h.chat = legacyChat;
    h.chatMetadata = legacyMeta;
    h.chatId = 'legacy-chat-1';
    _set_currentChatFileIdentifier_ACU('legacy-chat-1');
    setupDeferredIdbReload();
    await resolveDeferredIdbReload();

    // 不改写任何聊天消息或 chatMetadata
    expect(JSON.stringify(legacyChat)).toBe(chatBefore);
    expect(JSON.stringify(legacyMeta)).toBe(metaBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    // 内存中应已解析并更新为该旧版聊天的模板
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
  });

  it('只读模式遇损坏聊天模板容器抛错时，延迟重载照常完成且 settled 与 fill-mode 通知照常发出', async () => {
    const corruptChat = [{ is_user: false, mes: '损坏聊天' }];
    const corruptMeta: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: '{not-valid-json',
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'corrupt-chat',
    };
    const chatBefore = JSON.stringify(corruptChat);
    const metaBefore = JSON.stringify(corruptMeta);

    const settledSpy = vi.fn();
    const configChangedSpy = vi.fn();
    const unsubSettled = subscribeSettingsDeferredLoadSettled_ACU(settledSpy);
    const unsubConfig = subscribeChatConfigurationChanges_ACU(configChangedSpy);

    try {
      h.chat = corruptChat;
      h.chatMetadata = corruptMeta;
      h.chatId = 'corrupt-chat';
      _set_currentChatFileIdentifier_ACU('corrupt-chat');
      setupDeferredIdbReload();
      await resolveDeferredIdbReload();

      expect(JSON.stringify(corruptChat)).toBe(chatBefore);
      expect(JSON.stringify(corruptMeta)).toBe(metaBefore);
      expect(settledSpy).toHaveBeenCalledTimes(1);
      expect(configChangedSpy).toHaveBeenCalledWith('fill-mode');
      expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_0');
    } finally {
      unsubSettled();
      unsubConfig();
    }
  });

  it('聊天身份无法确认（runtime 仍为 unknown_chat_init 或宿主无 chatId）时，延迟重载不应用聊天模板且不改写聊天', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {};
    const chatBefore = JSON.stringify(chatA);
    const metaBefore = JSON.stringify(metaA);

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('unknown_chat_init');
    setupDeferredIdbReload();
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 宿主不提供 chatId 时也无法确认身份
    h.exposeChatId = false;
    _set_currentChatFileIdentifier_ACU('chat-A');
    setupDeferredIdbReload();
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
  });

  it('聊天身份稳定一致时，延迟重载以只读方式恢复当前聊天模板，且不修改消息或 chatMetadata', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {}; // 仅 chat[0] 有配置，meta 为空，可写模式会补写 metaA
    const chatBefore = JSON.stringify(chatA);
    const metaBefore = JSON.stringify(metaA);

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    setupDeferredIdbReload();
    await resolveDeferredIdbReload();

    // 内存已恢复聊天 A 模板，但 metaA 与 chatA 逐字节未变（只读不回写 legacy merge）
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
  });
});
