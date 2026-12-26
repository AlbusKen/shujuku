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

describe('R12/R15：延迟重载设置只读套用模板与宿主真实切聊天顺序安全（真实 chat-scope & chat-history）', () => {
  it('按宿主真实顺序 A -> B 切换（阶段 1 清空、阶段 2 B 填充未发 CHAT_CHANGED）：延迟重载不改写任一聊天消息或 chatMetadata，切换完成后各自使用正确模板', async () => {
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

    // 停留在 A 时安排延迟重载
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chat = sharedChat;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    setupDeferredIdbReload();

    // 真实顺序阶段 1：chatId 变为 B、chat 原地清空、chatMetadata 换空对象
    h.chatId = 'chat-B';
    sharedChat.length = 0;
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatAMessages)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 真实顺序阶段 2：chat 原地填入 B 的消息（CHAT_CHANGED 尚未到达，runtime 仍是 chat-A）
    setupDeferredIdbReload();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatBMessages));
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');

    await resolveDeferredIdbReload();

    expect(JSON.stringify(sharedChat)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_0');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 切换完成到 B：B 必须使用自己的全局模板
    _set_currentChatFileIdentifier_ACU('chat-B');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_0');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');

    // 再切回 A：A 必须仍使用自己的 A 模板
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
  });

  it('按宿主真实顺序 B -> A 切换与残留旧 owner metadata：两聊天逐字节不变且切换后模板正确', async () => {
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
    setupDeferredIdbReload();

    h.chatId = 'chat-A';
    sharedChat.length = 0;
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-B');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(chatAMessages)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatBMessages)).toBe(chatBBefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 真实顺序阶段 2：B -> A，chat 原地填入 A（CHAT_CHANGED 未到）
    setupDeferredIdbReload();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-B');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(sharedChat)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 残留旧 owner='chat-B' 的 metaB 时：chat-history 校验 owner 与 readOnly 零写入均生效
    setupDeferredIdbReload();
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatAMessages));
    h.chatId = 'chat-A';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');
    await resolveDeferredIdbReload();

    expect(JSON.stringify(sharedChat)).toBe(chatABefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 切换完成到 A：使用全局模板
    h.chatMetadata = metaA;
    _set_currentChatFileIdentifier_ACU('chat-A');
    applyTemplateScopeForCurrentChat_ACU();
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_b_only');

    // 切换完成到 B：使用 B 模板
    sharedChat.splice(0, sharedChat.length, ...structuredClone(chatBMessages));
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

  it.each([
    { label: '双后缀 backup.jsonl.jsonl', hostChatId: 'backup.jsonl.jsonl', runtimeId: 'backup.jsonl', exposeChatId: true },
    { label: '双后缀 save.json.json', hostChatId: 'save.json.json', runtimeId: 'save.json', exposeChatId: true },
    { label: '双后缀 archive.jsonl.json', hostChatId: 'archive.jsonl.json', runtimeId: 'archive.jsonl', exposeChatId: true },
    { label: '尾随空格 chat-A.jsonl ', hostChatId: 'chat-A.jsonl ', runtimeId: 'chat-A.jsonl ', exposeChatId: true },
    { label: '单聊改名后 CHAT_CHANGED 到达前', hostChatId: 'chat-A-renamed', runtimeId: 'chat-A', exposeChatId: true },
    { label: '启动期 runtime 尚为 unknown_chat_init', hostChatId: 'chat-A', runtimeId: 'unknown_chat_init', exposeChatId: true },
    { label: '宿主不提供 chatId', hostChatId: undefined, runtimeId: 'chat-A', exposeChatId: false },
  ])('延迟重载在 $label 时仍以只读方式套用当前聊天模板，且零写入消息与 chatMetadata', async ({ hostChatId, runtimeId, exposeChatId }) => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {};
    const chatBefore = JSON.stringify(chatA);
    const metaBefore = JSON.stringify(metaA);

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.exposeChatId = exposeChatId;
    h.chatId = hostChatId;
    _set_currentChatFileIdentifier_ACU(runtimeId);
    setupDeferredIdbReload();
    await resolveDeferredIdbReload();

    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(chatA)).toBe(chatBefore);
    expect(JSON.stringify(metaA)).toBe(metaBefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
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
