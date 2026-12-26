/**
 * tests/service/table/table-load-half-switch-safety.test.ts
 *
 * R14 续修：真实模块集成测试（不 mock table-service、chat-operation-scope、settings-service、
 * chat-scope、chat-history、reset-defaults-service、merge-executor）。
 * 验证 loadOrCreateJsonTableFromChatHistoryCore_ACU 入口半切换拦截与调用方收敛：
 * 1. resetAllDefaults_ACU 在 await saveChatToHost_ACU() 期间 A->B 半切换时，
 *    B 的 chatMetadata 与 A 的首条消息逐字节不变，内存表不被清空，已完成步骤不报失败。
 * 2. prepareMergeSummary_ACU 在 await loadAllChatMessages_ACU() 期间 A->B 半切换时，
 *    停止准备并返回 { valid: false, error }，且零写入。
 * 3. 反向保护：空标识、占位标识、无 chatId 宿主、空聊天、后缀/路径/空格差异均照旧正常加载。
 * 4. 半切换被拦后，新聊天的 CHAT_CHANGED 到达时能正常加载 B 的表格。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  chatId: 'chat-A' as string | undefined,
  exposeChatId: true,
  ns: {} as Record<string, unknown>,
  onSaveChat: null as null | (() => void | Promise<void>),
  onLoadAllChatMessages: null as null | (() => void | Promise<void>),
  mergeDataByChat: new Map<any[], any>(),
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
  mergeAllIndependentTablesDetailed_ACU: vi.fn(async () => ({
    data: h.mergeDataByChat.get(h.chat) ?? null,
    scopeChanged: false,
  })),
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
  settings_ACU,
  _set_currentChatFileIdentifier_ACU,
  _set_currentJsonTableData_ACU,
  _set_isAutoUpdatingCard_ACU,
  _set_settings_ACU,
} from '../../../src/service/runtime/state-manager';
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

function makeChatWithOverride(mes: string, templateStr: string, presetName: string) {
  return [
    {
      is_user: false,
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
  h.chat = [];
  h.chatMetadata = {};
  h.chatId = 'chat-A';
  h.exposeChatId = true;
  h.ns = {};
  h.onSaveChat = null;
  h.onLoadAllChatMessages = null;
  h.mergeDataByChat.clear();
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

describe('R14 续修：loadOrCreateJsonTableFromChatHistoryCore_ACU 入口半切换拦截与调用方收敛', () => {
  it('恢复默认在 saveChatToHost_ACU 等待期间 A->B 半切换：B chatMetadata 与 A 首条消息逐字节不变，内存表不被清空，已完成步骤不报失败', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {};
    const tableA = makeSummaryTableData('聊天A');

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    _set_currentJsonTableData_ACU(tableA);
    // 刻意不配置 mergeDataByChat[chatA]，确保若误入 loadOrCreate 会清空内存表并被断言捕获

    const chatAFirstBefore = JSON.stringify(chatA[0]);
    const metaBBefore = JSON.stringify(metaB);
    const tableABefore = JSON.stringify(tableA);

    // 模拟 saveChatToHost_ACU 等待期间进入 A->B 半切换：chat 仍是 A，chatId 与 chatMetadata 已切到 B，runtime 仍是 A
    h.onSaveChat = async () => {
      await Promise.resolve();
      h.chatId = 'chat-B';
      h.chatMetadata = metaB;
    };

    // 清理 plot + tableOrder（触发 saveChatToHost 与后续 loadOrCreate 派生刷新，同时保留 A 的聊天模板快照）
    const outcome = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: false,
      clearTemplateSnapshots: false,
      clearPlotSnapshots: true,
      clearTableLocks: false,
      clearTableOrder: true,
    });

    // 已完成步骤不报成失败
    expect(outcome.success).toBe(true);
    expect(outcome.completedSteps).toEqual(expect.arrayContaining(['table_order', 'plot_snapshots', 'settings_persist', 'chat_persist']));
    expect(outcome.completedSteps).not.toContain('derived_refresh');
    expect(outcome.warnings.length).toBeGreaterThan(0);

    // B 的 chatMetadata 与 A 的首条消息逐字节不变，内存表不被清空，也不继续 refreshMerged
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(JSON.stringify(chatA[0])).toBe(chatAFirstBefore);
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(tableABefore);
    expect(h.refreshMergedCalls).toBe(0);
    expect(h.updateChatMetadataCalls.filter(call => call[`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`] === 'chat-B')).toEqual([]);
  });

  it('merge-executor 的 loadAllChatMessages_ACU 等待期间 A->B 半切换：停止准备并返回 valid:false，零写入且不清空内存表', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const metaA: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_A_TEMPLATE_STR, '聊天A模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-A',
    };
    const metaB: Record<string, any> = {};
    const tableA = makeSummaryTableData('聊天A');

    h.chat = chatA;
    h.chatMetadata = metaA;
    h.chatId = 'chat-A';
    _set_currentChatFileIdentifier_ACU('chat-A');
    _set_currentJsonTableData_ACU(tableA);
    // 刻意不配置 mergeDataByChat[chatA]，确保若误入 loadOrCreate 会清空内存表并被断言捕获

    const chatAFirstBefore = JSON.stringify(chatA[0]);
    const metaABefore = JSON.stringify(metaA);
    const metaBBefore = JSON.stringify(metaB);
    const tableABefore = JSON.stringify(tableA);

    h.onLoadAllChatMessages = async () => {
      await Promise.resolve();
      h.chatId = 'chat-B';
      h.chatMetadata = metaB;
    };

    const prep = await prepareMergeSummary_ACU('默认合并提示词');

    expect(prep.valid).toBe(false);
    expect(prep.error).toBeTruthy();
    expect(prep.validation).toBeUndefined();
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(JSON.stringify(metaA)).toBe(metaABefore);
    expect(JSON.stringify(chatA[0])).toBe(chatAFirstBefore);
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(tableABefore);
    expect(h.updateChatMetadataCalls).toEqual([]);
    expect(h.saveChatCalls).toBe(0);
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
  ])('反向保护：$label 时照旧正常加载', async ({ hostChatId, runtimeId, exposeChatId }) => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const tableA = makeSummaryTableData('聊天A');
    h.chat = chatA;
    h.chatMetadata = {};
    h.exposeChatId = exposeChatId;
    h.chatId = hostChatId;
    _set_currentChatFileIdentifier_ACU(runtimeId);
    h.mergeDataByChat.set(chatA, tableA);

    const res = await loadOrCreateJsonTableFromChatHistory_ACU();

    expect(res.scopeChanged).not.toBe(true);
    expect(res.loaded).toBe(true);
    expect(res.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableA));
  });

  it('反向保护：空聊天即使宿主与运行时标识不同也照旧正常初始化', async () => {
    h.chat = [];
    h.chatMetadata = {};
    h.exposeChatId = true;
    h.chatId = 'chat-B';
    _set_currentChatFileIdentifier_ACU('chat-A');

    const res = await loadOrCreateJsonTableFromChatHistory_ACU();

    expect(res.scopeChanged).not.toBe(true);
    expect(res.loaded).toBe(true);
    expect(res.source).toBe('initialized');
  });

  it('半切换被拦后，新聊天的 CHAT_CHANGED 到达时能正常加载 B 的表格与模板', async () => {
    const chatA = makeChatWithOverride('聊天A开场白', CHAT_A_TEMPLATE_STR, '聊天A模板');
    const chatB = makeChatWithOverride('聊天B开场白', CHAT_B_TEMPLATE_STR, '聊天B模板');
    const metaB: Record<string, any> = {
      [CHAT_SCOPED_CONFIG_FIELD_ACU]: buildScopedConfig(CHAT_B_TEMPLATE_STR, '聊天B模板'),
      [`${CHAT_SCOPED_CONFIG_FIELD_ACU}__chatId`]: 'chat-B',
    };
    const tableA = makeSummaryTableData('聊天A');
    const tableB = makeSummaryTableData('聊天B');
    h.mergeDataByChat.set(chatA, tableA);
    h.mergeDataByChat.set(chatB, tableB);

    // 1. A->B 半切换触发加载：被拦截，不清空 A 内存表、不改 metaB
    h.chat = chatA;
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-A');
    _set_currentJsonTableData_ACU(tableA);
    const metaBBefore = JSON.stringify(metaB);
    const chatABefore = JSON.stringify(chatA);

    const blocked = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(blocked).toEqual({ loaded: false, source: 'empty', scopeChanged: true });
    expect(JSON.stringify(metaB)).toBe(metaBBefore);
    expect(JSON.stringify(chatA)).toBe(chatABefore);
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableA));

    // 2. 新聊天的 CHAT_CHANGED 到达：聊天数组与运行时标识均收敛为 B
    h.chat = chatB;
    h.chatId = 'chat-B';
    h.chatMetadata = metaB;
    _set_currentChatFileIdentifier_ACU('chat-B');

    const loadedB = await loadOrCreateJsonTableFromChatHistory_ACU();
    expect(loadedB.scopeChanged).not.toBe(true);
    expect(loadedB.loaded).toBe(true);
    expect(loadedB.source).toBe('merged');
    expect(JSON.stringify(currentJsonTableData_ACU)).toBe(JSON.stringify(tableB));
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).toHaveProperty('sheet_chat_b_only');
    expect(JSON.parse(TABLE_TEMPLATE_ACU)).not.toHaveProperty('sheet_chat_a_only');
  });
});
