/**
 * 手动填表 / 手动重填 / 一键追平前置填表模式对账回归测试
 *
 * 验证：
 * 1. 空表且当前对话填表模式 recordStatus === 'absent' 时，orchestrateManualUpdate_ACU 在构建/读取填表模板与
 *    执行 processBatch 之前先调用对账，使本次重填立即使用补齐「召回标签」列后的表结构；
 * 2. 空表且 recordStatus === 'absent' 时，orchestrateManualCatchUp_ACU 在真正调用模型前完成对账；
 * 3. 已记录模式（recordStatus === 'recorded'）时，orchestrateManualUpdate_ACU 与 orchestrateManualCatchUp_ACU
 *    均不重复触发对账。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'manual-reconcile-chat-1',
    hostChatId: 'manual-reconcile-chat-1',
    isolationKey: '',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
    wasStoppedByUser: false,
    settings: {
      storageMode: 'native',
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      skipUpdateFloors: 0,
      manualUpdateContextDepth: 5,
      manualUpdateBatchSize: 5,
      autoUpdateThreshold: 1,
      autoUpdateBatchSize: 5,
      autoUpdateEnabled: true,
      vectorMemoryEnabled: false,
      apiMode: 'custom',
      apiConfig: { useMainApi: true, url: '', model: '' },
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const enableHybridAlgo = vi.fn();
  const callCustomOpenAI = vi.fn();
  return { state, saveChatToHostStrict, enableHybridAlgo, callCustomOpenAI };
});

vi.mock('../../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
    },
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    saveChatToHost_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    saveChatToHostStrict_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    getCurrentChatId_ACU: () => h.state.chatKey,
  };
});

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.state.settings; },
    get currentJsonTableData_ACU() { return h.state.currentJsonTableData; },
    _set_currentJsonTableData_ACU: vi.fn((next: any) => { h.state.currentJsonTableData = next; }),
    get currentChatFileIdentifier_ACU() { return h.state.chatKey; },
    getCurrentIsolationKey_ACU: () => h.state.isolationKey,
    get TABLE_TEMPLATE_ACU() { return h.state.tableTemplate; },
    _set_TABLE_TEMPLATE_ACU: vi.fn((next: string) => { h.state.tableTemplate = next; }),
    get allChatMessages_ACU() { return h.state.chat; },
    get coreApisAreReady_ACU() { return true; },
    get isAutoUpdatingCard_ACU() { return false; },
    _set_isAutoUpdatingCard_ACU: vi.fn(),
    get wasStoppedByUser_ACU() { return h.state.wasStoppedByUser; },
    _set_wasStoppedByUser_ACU: vi.fn((v: boolean) => { h.state.wasStoppedByUser = Boolean(v); }),
    _set_manualExtraHint_ACU: vi.fn(),
  };
});

vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => 'native',
  isSqliteMode: () => false,
}));

vi.mock('../../../src/service/table/table-storage-strategy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/table-storage-strategy')>();
  return {
    ...actual,
    reloadStorageProvider: vi.fn(async () => ({ ok: true, degraded: false })),
    didSqliteFallbackAfterReload_ACU: () => false,
    getActiveStorageProvider: () => null,
    ensureStorageProviderReady_ACU: vi.fn(async () => undefined),
  };
});

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: vi.fn(async () => ({ degraded: false })),
}));

vi.mock('../../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition', () => ({
  enableHybridAlgoMode_ACU: h.enableHybridAlgo,
  disableHybridAlgoMode_ACU: vi.fn(),
  hasPendingHybridAlgoModeEnable_ACU: () => false,
}));

vi.mock('../../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate,
  };
});

vi.mock('../../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
    prepareAIInput_ACU: async (chat: any[]) => ({
      floors: chat.map((_, idx) => idx + 1),
      messages: [{ role: 'user', content: '填表' }],
    }),
  };
});

import { normalizeChatScopedConfigContainer_ACU, peekChatScopedConfigContainer_ACU, setChatScopedConfigContainer_ACU } from '../../../src/data/storage/chat-history';
import { HYBRID_ALGO_MODE_SCOPED_FIELD_ACU } from '../../../src/shared/models/hybrid-algo-mode-model';
import { __resetFillModeReconcileForTests_ACU } from '../../../src/service/fill-mode/fill-mode-reconcile';
import { resolveCurrentChatFillMode_ACU } from '../../../src/service/fill-mode/fill-mode-chat-record';
import { clearLiveReplayCache_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU } from '../../../src/service/table/update-orchestrator';
import { setSettingsDeferredLoadPending_ACU } from '../../../src/shared/settings-load-readiness';
import { globalMeta_ACU } from '../../../src/data/repositories/profile-repo';
import { _set_TABLE_TEMPLATE_ACU } from '../../../src/shared/defaults-json.js';

function makeEmptyChronicleData(withRecallColumn = false) {
  const headers = withRecallColumn ? ['row_id', '纪要', '召回标签'] : ['row_id', '纪要'];
  const ddl = withRecallColumn
    ? 'CREATE TABLE sheet_ji_yao_biao (\n  row_id INTEGER PRIMARY KEY,\n  summary TEXT, -- 纪要\n  recall_tags TEXT -- 召回标签\n);'
    : 'CREATE TABLE sheet_ji_yao_biao (\n  row_id INTEGER PRIMARY KEY,\n  summary TEXT -- 纪要\n);';
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_ji_yao_biao: {
      uid: 'sheet_ji_yao_biao',
      name: '纪要表',
      content: [headers],
      sourceData: { ddl },
      updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
      exportConfig: {},
      orderNo: 0,
    },
  };
}

function simulateHybridAlgoColumnAdd() {
  const updated = makeEmptyChronicleData(true);
  h.state.currentJsonTableData = updated;
  h.state.tableTemplate = JSON.stringify(updated);
  _set_TABLE_TEMPLATE_ACU(h.state.tableTemplate);
  const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(h.state.chat));
  container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU] = {
    '': { enabled: true, enabledAt: Date.now(), chronicleSheetKey: 'sheet_ji_yao_biao', recallColumnAdded: true },
  };
  container.fillModeByIsolationKey = { '': { mode: 'hybrid_algo', recordedAt: Date.now() } };
  setChatScopedConfigContainer_ACU(h.state.chat, container);
  return { ok: true, chronicleRowCount: 0 };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.callCustomOpenAI.mockReset();
  h.enableHybridAlgo.mockReset();
  h.saveChatToHostStrict.mockReset().mockResolvedValue(undefined);
  __resetFillModeReconcileForTests_ACU();
  clearLiveReplayCache_ACU();
  setSettingsDeferredLoadPending_ACU(false);
  h.state.wasStoppedByUser = false;
  h.state.chat = [
    { is_user: true, mes: '开场用户消息' },
    { is_user: false, mes: 'AI 第一轮回复' },
  ];
  const emptyWithoutTag = makeEmptyChronicleData(false);
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyWithoutTag));
  h.state.tableTemplate = JSON.stringify(emptyWithoutTag);
  _set_TABLE_TEMPLATE_ACU(h.state.tableTemplate);
  globalMeta_ACU.formFillPreferencesGlobal = {
    schemaVersion: 1,
    selectedMode: 'hybrid_algo',
    classic: { recentChronicleRows: 15 },
    vector: { resultCount: 30, minScore: 0.35, candidateLimit: 200 },
    hybridAlgo: { resultCount: 30, recentFixedCount: 2, minRelevance: 0.18, mmrPenalty: 0.78, recencyHalfLifeRows: 25 },
  };
  h.enableHybridAlgo.mockImplementation(async () => simulateHybridAlgoColumnAdd());
});

afterEach(() => {
  __resetFillModeReconcileForTests_ACU();
  delete globalMeta_ACU.formFillPreferencesGlobal;
});

describe('手动填表与一键追平前置填表模式对账', () => {
  it('orchestrateManualUpdate_ACU：空表且 recordStatus=absent 时在首次 AI 填表前先完成对账并补齐「召回标签」列', async () => {
    let headersSeenBeforeAi: string[] = [];
    h.callCustomOpenAI.mockImplementationOnce(async () => {
      headersSeenBeforeAi = [...(h.state.currentJsonTableData?.sheet_ji_yao_biao?.content?.[0] || [])];
      return '<tableEdit><!--\n--></tableEdit>';
    });

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_ji_yao_biao'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      { clearBeforeUpdate: true },
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(h.enableHybridAlgo).toHaveBeenCalledTimes(1);
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
    expect(h.enableHybridAlgo.mock.invocationCallOrder[0]).toBeLessThan(h.callCustomOpenAI.mock.invocationCallOrder[0]);
    expect(headersSeenBeforeAi).toEqual(['row_id', '纪要', '召回标签']);
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', recordStatus: 'recorded' });
  });

  it('orchestrateManualUpdate_ACU：已记录模式（recordStatus=recorded）时不重复对账', async () => {
    const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(h.state.chat));
    container.fillModeByIsolationKey = { '': { mode: 'llm', recordedAt: 100 } };
    setChatScopedConfigContainer_ACU(h.state.chat, container);

    h.callCustomOpenAI.mockResolvedValueOnce('<tableEdit><!--\n--></tableEdit>');
    const result = await orchestrateManualUpdate_ACU(
      ['sheet_ji_yao_biao'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      { clearBeforeUpdate: false },
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(h.enableHybridAlgo).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
  });

  it('orchestrateManualCatchUp_ACU：空表且 recordStatus=absent 时在首次 AI 调用前完成对账并补齐「召回标签」列', async () => {
    let headersSeenBeforeAi: string[] = [];
    h.callCustomOpenAI.mockImplementationOnce(async () => {
      headersSeenBeforeAi = [...(h.state.currentJsonTableData?.sheet_ji_yao_biao?.content?.[0] || [])];
      return '<tableEdit><!--\n--></tableEdit>';
    });

    const result = await orchestrateManualCatchUp_ACU(
      ['sheet_ji_yao_biao'],
      async () => ({ degraded: false }),
      { executionSnapshot: { sheetKeys: ['sheet_ji_yao_biao'] } },
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(h.enableHybridAlgo).toHaveBeenCalledTimes(1);
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
    expect(h.enableHybridAlgo.mock.invocationCallOrder[0]).toBeLessThan(h.callCustomOpenAI.mock.invocationCallOrder[0]);
    expect(headersSeenBeforeAi).toEqual(['row_id', '纪要', '召回标签']);
    expect(resolveCurrentChatFillMode_ACU()).toMatchObject({ mode: 'hybrid_algo', recordStatus: 'recorded' });
  });

  it('orchestrateManualCatchUp_ACU：已记录模式（recordStatus=recorded）时不重复对账', async () => {
    const container = normalizeChatScopedConfigContainer_ACU(peekChatScopedConfigContainer_ACU(h.state.chat));
    container.fillModeByIsolationKey = { '': { mode: 'llm', recordedAt: 100 } };
    setChatScopedConfigContainer_ACU(h.state.chat, container);

    h.callCustomOpenAI.mockResolvedValueOnce('<tableEdit><!--\n--></tableEdit>');

    const result = await orchestrateManualCatchUp_ACU(
      ['sheet_ji_yao_biao'],
      async () => ({ degraded: false }),
      { executionSnapshot: { sheetKeys: ['sheet_ji_yao_biao'] } },
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(h.enableHybridAlgo).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
  });
});
