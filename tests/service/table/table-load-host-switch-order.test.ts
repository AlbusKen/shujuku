/**
 * tests/service/table/table-load-host-switch-order.test.ts
 *
 * R15：按 SillyTavern 1.13.5 真实切换顺序编写的真实模块集成测试
 * （不 mock table-service、chat-operation-scope、settings-service、chat-scope、
 * chat-history、reset-defaults-service、merge-executor；chat 始终使用同一个数组原地修改）。
 *
 * 覆盖场景：
 * 1. A→B 切换三阶段（原地清空；B 已填充但 CHAT_CHANGED 未到；CHAT_CHANGED 已到）：
 *    B 的 chatMetadata 始终不含 A 的模板，切走前留存的 A 消息与 metadata 副本逐字节不变；
 *    后两个阶段均能正常加载出 B 的表格与模板。
 * 2. 单聊改名后 CHAT_CHANGED 到达前、/ask 期间，仍能正常加载原聊天的表格。
 * 3. 双后缀聊天名（backup.jsonl.jsonl、save.json.json、archive.jsonl.json）正常加载。
 * 4. 空标识、占位标识、无 chatId 宿主、后缀、路径、空格、空聊天的正常加载。
 * 5. 加载等待期间切换聊天而返回 scopeChanged 时：
 *    prepareMergeSummary_ACU 停止准备返回 { valid: false, error }；
 *    resetAllDefaults_ACU 已完成步骤不报失败且不继续 refreshMerged。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  // 真实 SillyTavern 中 chat 是全局单例数组，切换聊天时原地 length=0 / splice 填充
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  chatId: 'chat-A' as string | undefined,
  exposeChatId: true,
  ns: {} as Record<string, unknown>,
  onSaveChat: null as null | (() => void | Promise<void>),
  onLoadAllChatMessages: null as null | (() => void | Promise<void>),
  onMergeTables: null as null | (() => any | Promise<any>),
  mergeDataByChatId: new Map<string, any>(),
  updateChatMetadataCalls: [] as Array<Record<string, unknown>>,
  refreshMergedCalls: 0,
  saveChatCalls: 0,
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
      if (prop === 'saveChat') {
        return vi.fn(async () => {
          h.saveChatCalls += 1;
          await h.onSaveChat?.();
        });
      }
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

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHost_ACU: async () => {
    h.saveChatCalls += 1;
    await h.onSaveChat?.();
  },
  saveChatToHostStrict_ACU: async () => {
    h.saveChatCalls += 1;
    await h.onSaveChat?.();
  },
}));

vi.mock('../../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: () => false,
}));

vi.mock('../../../src/data/storage/tavern-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/tavern-storage')>();
  const mod: Record<string, any> = {
    ...actual,
    isConfigIdbCacheLoadFailed_ACU: () => false,
    isTavernBridgeInitSettled_ACU: () => true,
    getConfigStorage_ACU: () => ({
      _isTavern: true,
      getItem: (key: string) => (Object.prototype.hasOwnProperty.call(h.ns, key) ? h.ns[key] : null),
      setItem: (key: string, val: unknown) => { h.ns[key] = val; },
      removeItem: (key: string) => { delete h.ns[key]; },
      keys: () => Object.keys(h.ns),
    }),
    getTavernSettingsNamespace_ACU: () => h.ns,
    getLoadedTavernSettingsWrittenAt_ACU: () => null,
    persistTavernSettings_ACU: vi.fn(),
    setConfigBackendStaleHandler_ACU: vi.fn(),
    markConfigLoadBackend_ACU: vi.fn(),
    migrateKeyToTavernStorageIfNeeded_ACU: vi.fn(),
    _set_pendingSettingsReloadFromIdb_ACU: vi.fn((val: boolean) => { pendingIdbRef.value = val; }),
  };
  Object.defineProperty(mod, 'configIdbCacheLoaded_ACU', {
    enumerable: true,
    configurable: true,
    get: () => true,
  });
  Object.defineProperty(mod, 'pendingSettingsReloadFromIdb_ACU', {
    enumerable: true,
    configurable: true,
    get: () => pendingIdbRef.value,
  });
  return mod;
});

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => {
    await h.onLoadAllChatMessages?.();
  }),
  refreshMergedDataAndNotify_ACU: vi.fn(async () => {
    h.refreshMergedCalls += 1;
    return { mergedData: null, scopeChanged: false };
  }),
  deleteAllGeneratedEntries_ACU: vi.fn(async () => undefined),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  mergeAllIndependentTablesDetailed_ACU: vi.fn(async () => {
    if (h.onMergeTables) {
      return await h.onMergeTables();
    }
    const key = h.exposeChatId ? String(h.chatId ?? '') : '__host_without_chat_id__';
    return {
      data: h.mergeDataByChatId.get(key) ?? null,
      scopeChanged: false,
    };
  }),
  mergeAllIndependentTablesLegacyV1_ACU: vi.fn(async () => null),
  consumeLastMergeSourceInventory_ACU: vi.fn(() => null),
}));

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
import { CHAT_SCOPED_CONFIG_FIELD_ACU } from '../../../src/data/storage/chat-history';
import {
  currentJsonTableData_ACU,
  _set_currentChatFileIdentifier_ACU,
  _set_currentJsonTableData_ACU,
  _set_isAutoUpdatingCard_ACU,
} from '../../../src/service/runtime/state-manager';
import { cleanChatName_ACU } from '../../../src/shared/utils';
import { loadSettings_ACU } from '../../../src/service/settings/settings-service';
import { loadOrCreateJsonTableFromChatHistory_ACU } from '../../../src/service/table/table-service';
import { resetAllDefaults_ACU } from '../../../src/service/table/reset-defaults-service';
import { prepareMergeSummary_ACU } from '../../../src/service/summary/merge-executor';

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

function makeChatMessagesWithOverride(mes: string, templateStr: string, presetName: string) {
  return [
    {
      is_user: false,
      name: '角色',
      send_date: '2026-12-26 10:00',
      mes,
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(templateStr, presetName),
    },
  ];
}

function makeSummaryTableData(label: string) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_summary: {
      name: '纪要表',
      content: [
        ['row_id', '事件'],
        ['r1', `${label}-事件1`],
        ['r2', `${label}-事件2`],
        ['r3', `${label}-事件3`],
      ],
      orderNo: 0,
    },
  };
}

function seedSettingsStorage() {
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
      apiMode: 'custom',
      apiConfig: { useMainApi: true, url: '', model: '' },
      mergeTargetCount: 1,
      mergeBatchSize: 5,
      mergeStartIndex: 1,
      mergeEndIndex: null,
      mergeSummaryPrompt: '合并提示词模板',
      tableKeyOrder: ['sheet_0'],
      tableTemplateDefaultsRefreshVersion: TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
    }),
    [getProfileTemplateKey_ACU('')]: GLOBAL_TEMPLATE_STR,
  };
  loadSettings_ACU();
}

beforeEach(() => {
  vi.clearAllMocks();
  h.chat.length = 0;
  h.chatMetadata = {};
  h.chatId = 'chat-A';
  h.exposeChatId = true;
  h.ns = {};
  h.onSaveChat = null;
  h.onLoadAllChatMessages = null;
  h.onMergeTables = null;
  h.mergeDataByChatId.clear();
  h.updateChatMetadataCalls = [];
  h.refreshMergedCalls = 0;
  h.saveChatCalls = 0;
  pendingIdbRef.value = false;
  _set_isAutoUpdatingCard_ACU(false);
  _set_currentJsonTableData_ACU(null);
  _set_TABLE_TEMPLATE_ACU(GLOBAL_TEMPLATE_STR);
  _set_currentChatFileIdentifier_ACU('chat-A');
  seedSettingsStorage();
});

describe('R15：按 SillyTavern 1.13.5 真实切换顺序验证表格加载与调用方行为', () => {
  it('A→B 真实三阶段（原地清空 → B 已填充但 CHAT_CHANGED 未到 → CHAT_CHANGED 已到）：B 的 chatMetadata 始终不含 A 模板，A 留存副本不变，后两阶段正常加载出 B 的表格', async () => {
    const sharedChatRef = h.chat;
    const chatAMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const chatBMessages = makeChatMessagesWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_B_TEMPLATE_STR, '聊天B模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-B',
    };
    const tableB = makeSummaryTableData('聊天B');
    h.mergeDataByChatId.set('chat-B', tableB);

    // 初始停留在聊天 A
    h.chat.splice(0, h.chat.length, ...structuredClone(chatAMessages));
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');

    // 切走前留存的 A 消息与 metadata 副本
    const savedChatASnapshot = structuredClone(h.chat);
    const savedChatAStr = JSON.stringify(savedChatASnapshot);
    const savedMetaAStr = JSON.stringify(metaA);

    // 阶段 1（openCharacterChat/selectCharacterById 同步段，16.3ms）：chatId 变为 B、chat 原地清空、chatMetadata 换空对象
    h.chatId = 'chat-B';
    h.chat.length = 0;
    const metaBCleared: Record<string, any> = {};
    h.chatMetadata = metaBCleared;
    expect(h.chat).toBe(sharedChatRef);

    await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(JSON.stringify(metaBCleared)).not.toContain('sheet_chat_a_only');
    expect(JSON.stringify(metaB)).not.toContain('sheet_chat_a_only');
    expect(JSON.stringify(savedChatASnapshot)).toBe(savedChatAStr);
    expect(JSON.stringify(metaA)).toBe(savedMetaAStr);

    // 阶段 2（getChat 35.1ms）：chat 原地填入 B 的消息、chatMetadata 换为 B 的 metadata，但 CHAT_CHANGED 尚未到达（runtime 仍是 chat-A）
    h.chat.splice(0, h.chat.length, ...structuredClone(chatBMessages));
    h.chatMetadata = metaB;
    expect(h.chat).toBe(sharedChatRef);

    const phase2Result = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(phase2Result.scopeChanged).not.toBe(true);
    expect(phase2Result.loaded).toBe(true);
    expect(phase2Result.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableB));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_b_only');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(metaB)).not.toContain('sheet_chat_a_only');
    expect(JSON.stringify(savedChatASnapshot)).toBe(savedChatAStr);
    expect(JSON.stringify(metaA)).toBe(savedMetaAStr);

    // 阶段 3（73.3ms CHAT_CHANGED 已到）：runtime 更新为 chat-B
    _set_currentChatFileIdentifier_ACU('chat-B');
    const phase3Result = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(phase3Result.scopeChanged).not.toBe(true);
    expect(phase3Result.loaded).toBe(true);
    expect(phase3Result.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableB));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_b_only');
    expect(JSON.stringify(metaB)).not.toContain('sheet_chat_a_only');
    expect(JSON.stringify(savedChatASnapshot)).toBe(savedChatAStr);
    expect(JSON.stringify(metaA)).toBe(savedMetaAStr);
  });

  it('A（聊天模板覆盖）→ B（跟随全局模板）真实三阶段：B 的 chatMetadata 始终为空且不含 A 的模板，后两阶段正确加载 B 的表格并使用全局模板', async () => {
    const chatAMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const chatBInherit = [{ is_user: false, name: '鲍勃', send_date: '2026-12-26 11:00', mes: '聊天B开场白' }];
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {};
    const tableB = makeSummaryTableData('聊天B全局');
    h.mergeDataByChatId.set('chat-B', tableB);

    h.chat.splice(0, h.chat.length, ...structuredClone(chatAMessages));
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    const savedChatASnapshot = structuredClone(h.chat);
    const savedChatAStr = JSON.stringify(savedChatASnapshot);
    const savedMetaAStr = JSON.stringify(metaA);

    // 阶段 1：清空
    h.chatId = 'chat-B';
    h.chat.length = 0;
    h.chatMetadata = metaB;
    await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(JSON.stringify(metaB)).toBe('{}');

    // 阶段 2：B 已填充但 CHAT_CHANGED 未到
    h.chat.splice(0, h.chat.length, ...structuredClone(chatBInherit));
    const phase2Result = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(phase2Result.scopeChanged).not.toBe(true);
    expect(phase2Result.loaded).toBe(true);
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableB));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(metaB)).toBe('{}');

    // 阶段 3：CHAT_CHANGED 已到
    _set_currentChatFileIdentifier_ACU('chat-B');
    const phase3Result = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(phase3Result.scopeChanged).not.toBe(true);
    expect(phase3Result.loaded).toBe(true);
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableB));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
    expect(JSON.stringify(metaB)).toBe('{}');
    expect(JSON.stringify(savedChatASnapshot)).toBe(savedChatAStr);
    expect(JSON.stringify(metaA)).toBe(savedMetaAStr);
  });

  it('单聊改名后 CHAT_CHANGED 到达前，以及 /ask 期间，仍能正常加载原聊天的表格', async () => {
    const chatAMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const tableA = makeSummaryTableData('原聊天A');

    // 场景 1：单聊改名（chatId 先变为新名，chat 仍是原聊天内容，CHAT_CHANGED 尚未到达）
    h.chat.splice(0, h.chat.length, ...structuredClone(chatAMessages));
    h.chatMetadata = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    h.chatId = 'chat-A-renamed';
    _set_currentChatFileIdentifier_ACU('chat-A');
    h.mergeDataByChatId.set('chat-A-renamed', tableA);

    const renameResult = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(renameResult.scopeChanged).not.toBe(true);
    expect(renameResult.loaded).toBe(true);
    expect(renameResult.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableA));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');

    // 场景 2：/ask 生成期间（chatId 暂时指向另一个角色聊天，chat 仍是原聊天内容）
    _set_currentJsonTableData_ACU(null);
    h.chatId = 'char-other-temp-chat';
    _set_currentChatFileIdentifier_ACU('chat-A');
    h.mergeDataByChatId.set('char-other-temp-chat', tableA);

    const askResult = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(askResult.scopeChanged).not.toBe(true);
    expect(askResult.loaded).toBe(true);
    expect(askResult.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableA));
  });

  it.each([
    'backup.jsonl.jsonl',
    'save.json.json',
    'archive.jsonl.json',
  ])('双后缀聊天名（%s）能正常加载表格与聊天模板', async (hostChatId) => {
    const runtimeId = cleanChatName_ACU(hostChatId);
    const chatMessages = makeChatMessagesWithOverride(`${hostChatId} 开场白`, CHAT_A_TEMPLATE_STR, '双后缀模板');
    const table = makeSummaryTableData(hostChatId);

    h.chat.splice(0, h.chat.length, ...structuredClone(chatMessages));
    h.chatMetadata = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '双后缀模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: hostChatId,
    };
    h.chatId = hostChatId;
    _set_currentChatFileIdentifier_ACU(runtimeId);
    h.mergeDataByChatId.set(hostChatId, table);

    const res = await loadOrCreateJsonTableFromChatHistory_ACU();

    expect(res.scopeChanged).not.toBe(true);
    expect(res.loaded).toBe(true);
    expect(res.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(table));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_a_only');
  });

  it.each([
    { label: '宿主 chatId 为空', hostChatId: '', runtimeId: 'chat-A', exposeChatId: true },
    { label: '运行时标识为空', hostChatId: 'chat-A', runtimeId: '', exposeChatId: true },
    { label: '宿主 chatId 为 null 占位', hostChatId: 'null', runtimeId: 'chat-A', exposeChatId: true },
    { label: '运行时标识为 unknown_chat_init', hostChatId: 'chat-A', runtimeId: 'unknown_chat_init', exposeChatId: true },
    { label: '运行时标识为 unknown_chat_source', hostChatId: 'chat-A', runtimeId: 'unknown_chat_source', exposeChatId: true },
    { label: '宿主不提供 chatId', hostChatId: undefined, runtimeId: 'chat-A', exposeChatId: false },
    { label: '.jsonl 后缀差异', hostChatId: 'chat-A.jsonl', runtimeId: 'chat-A', exposeChatId: true },
    { label: '.json 后缀差异', hostChatId: 'chat-A.json', runtimeId: 'chat-A', exposeChatId: true },
    { label: '正斜杠路径前缀差异', hostChatId: 'Characters/Alice/chat-A.jsonl', runtimeId: 'chat-A', exposeChatId: true },
    { label: '反斜杠路径前缀差异', hostChatId: 'Characters\\Alice\\chat-A.jsonl', runtimeId: 'chat-A', exposeChatId: true },
    { label: '首尾空格差异', hostChatId: '  chat-A.jsonl  ', runtimeId: ' chat-A ', exposeChatId: true },
    { label: '尾随空格聊天名', hostChatId: 'chat-A.jsonl ', runtimeId: 'chat-A.jsonl ', exposeChatId: true },
  ])('正常加载保护：$label 时照旧正常加载', async ({ hostChatId, runtimeId, exposeChatId }) => {
    const chatMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const tableA = makeSummaryTableData('聊天A');
    h.chat.splice(0, h.chat.length, ...structuredClone(chatMessages));
    h.chatMetadata = {};
    h.exposeChatId = exposeChatId;
    h.chatId = hostChatId;
    _set_currentChatFileIdentifier_ACU(runtimeId);
    const key = exposeChatId ? String(hostChatId ?? '') : '__host_without_chat_id__';
    h.mergeDataByChatId.set(key, tableA);

    const res = await loadOrCreateJsonTableFromChatHistory_ACU();

    expect(res.scopeChanged).not.toBe(true);
    expect(res.loaded).toBe(true);
    expect(res.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableA));
  });

  it('正常加载保护：空聊天照旧正常初始化', async () => {
    h.chat.length = 0;
    h.chatMetadata = {};
    h.exposeChatId = true;
    h.chatId = 'chat-B';
    _set_currentChatFileIdentifier_ACU('chat-A');

    const res = await loadOrCreateJsonTableFromChatHistory_ACU();

    expect(res.scopeChanged).not.toBe(true);
    expect(res.loaded).toBe(true);
    expect(res.source).toBe('initialized');
  });

  it('加载等待期间按宿主真实顺序切到聊天 B 返回 scopeChanged 时：prepareMergeSummary_ACU 停止准备，且零跨聊天写入', async () => {
    const chatAMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const chatBMessages = makeChatMessagesWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {};
    const tableA = makeSummaryTableData('聊天A');

    h.chat.splice(0, h.chat.length, ...structuredClone(chatAMessages));
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    _set_currentJsonTableData_ACU(tableA);

    const savedChatASnapshot = structuredClone(h.chat);
    const savedChatAStr = JSON.stringify(savedChatASnapshot);
    const metaABefore = JSON.stringify(metaA);
    const metaBBefore = JSON.stringify(metaB);

    // 在 loadOrCreate 内部 mergeAllIndependentTablesDetailed_ACU 等待期间，宿主按真实顺序切到 B
    h.onMergeTables = async () => {
      await Promise.resolve();
      h.chatId = 'chat-B';
      h.chat.length = 0;
      h.chatMetadata = metaB;
      h.chat.splice(0, h.chat.length, ...structuredClone(chatBMessages));
      return { data: tableA, scopeChanged: false };
    };

    const prep = await prepareMergeSummary_ACU('默认合并提示词');

    expect(prep.valid).toBe(false);
    expect(prep.error).toContain('切换聊天');
    expect(prep.validation).toBeUndefined();
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(savedChatASnapshot)).toBe(savedChatAStr);
    expect(h.saveChatCalls).toBe(0);
  });

  it('加载等待期间按宿主真实顺序切到聊天 B 返回 scopeChanged 时：resetAllDefaults_ACU 已完成步骤不报失败且跳过后续刷新', async () => {
    const chatAMessages = makeChatMessagesWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const chatBMessages = makeChatMessagesWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {};
    const tableA = makeSummaryTableData('聊天A');

    h.chat.splice(0, h.chat.length, ...structuredClone(chatAMessages));
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    _set_currentJsonTableData_ACU(tableA);

    const metaBBefore = JSON.stringify(metaB);

    // 在 resetAllDefaults_ACU 末尾派生刷新调用 loadOrCreate 的异步等待期间，宿主按真实顺序切到 B
    h.onMergeTables = async () => {
      await Promise.resolve();
      h.chatId = 'chat-B';
      h.chat.length = 0;
      h.chatMetadata = metaB;
      h.chat.splice(0, h.chat.length, ...structuredClone(chatBMessages));
      return { data: tableA, scopeChanged: false };
    };

    const outcome = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: false,
      clearTemplateSnapshots: false,
      clearPlotSnapshots: true,
      clearTableLocks: false,
      clearTableOrder: true,
    });

    expect(outcome.success).toBe(true);
    expect(outcome.completedSteps).toEqual(expect.arrayContaining(['table_order', 'plot_snapshots', 'settings_persist', 'chat_persist']));
    expect(outcome.completedSteps).not.toContain('derived_refresh');
    expect(outcome.warnings.length).toBeGreaterThan(0);
    expect(h.refreshMergedCalls).toBe(0);
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(h.updateChatMetadataCalls.filter(call => call[`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`] === 'chat-B')).toEqual([]);
  });
});
