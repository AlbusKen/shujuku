/**
 * K2F2（步骤 3B 续 2）：手动填表与手动追平历史改写后的失败说明回归测试
 *
 * 覆盖：
 * 1. orchestrateManualUpdate_ACU 预检返回 healed 后，所有失败出口（无可用楼层、续跑校验失败、
 *    运行时表集合变化、分批执行失败、清理开始前抛出异常、预检后切聊）均统一说明历史已改写并留有备份，
 *    不重复包裹、不含「终止」。
 * 2. orchestrateManualCatchUp_ACU 历史改写后，所有失败/停止/切聊出口（anchorPreflight 受阻、
 *    旧版临时桥恢复失败、跨存档规划失败、AI 调用前运行时变化、用户停止、AI 执行失败、切聊）均统一说明
 *    历史已改写并留有备份，不重复包裹、不含「终止」。
 * 3. 未改写历史时，既有失败文案与清理前异常抛出契约保持一字不变。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k2f2-chat-a',
    hostChatId: 'k2f2-chat-a',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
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
      apiConfig: { useMainApi: false, url: 'http://localhost', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: 'prompt' }],
      currentTemplatePresetName: '',
      templatePresets: {} as Record<string, any>,
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const callCustomOpenAI = vi.fn(async () => '<tableEdit>\ninsertRow(0, {"0": "AI新物品"})\n</tableEdit>');
  const refreshMergedDataAndNotify = vi.fn(async () => ({ degraded: false }));

  return {
    state,
    saveChatToHostStrict,
    reloadStorageProvider,
    callCustomOpenAI,
    refreshMergedDataAndNotify,
  };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
    },
  };
});

vi.mock('../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    saveChatToHost_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    saveChatToHostStrict_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    getCurrentChatId_ACU: () => h.state.chatKey,
  };
});

vi.mock('../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/state-manager')>();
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
    get isManualUpdatingCard_ACU() { return false; },
    _set_isManualUpdatingCard_ACU: vi.fn(),
    get wasStoppedByUser_ACU() { return false; },
    _set_wasStoppedByUser_ACU: vi.fn(),
    get lastUserMessageId_ACU() { return -1; },
    _set_lastUserMessageId_ACU: vi.fn(),
    get activeManualRefillAbortController_ACU() { return null; },
    _set_activeManualRefillAbortController_ACU: vi.fn(),
  };
});

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.state.storageMode,
  isSqliteMode: () => h.state.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
  didSqliteFallbackAfterReload_ACU: () => false,
  getActiveStorageProvider: () => null,
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: (...args: any[]) => h.refreshMergedDataAndNotify(...args),
}));

vi.mock('../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
    prepareAIInput_ACU: vi.fn(async () => ({ messages: [{ role: 'user', content: 'test' }] })),
  };
});

vi.mock('../../src/service/ai/ai-service', () => ({
  callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
  callCustomOpenAIWithAbort_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
}));

vi.mock('../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  rebuildCurrentSummaryVectorIndexNow_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  ensureSummaryVectorMirrorAfterTableFill_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  snapshotSummaryVectorMirrorExcludingRowsNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
  publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
}));

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate || null,
  };
});

vi.mock('../../src/service/settings/settings-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/settings/settings-service')>();
  return {
    ...actual,
    applyTemplateScopeForCurrentChat_ACU: vi.fn(() => ({ mode: 'chat_override' })),
    saveSettings_ACU: vi.fn(),
  };
});

import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
} from '../../src/service/table/update-orchestrator';
import {
  decoratePostRewriteFailureError_ACU,
} from '../../src/service/table/table-v2-recovery-service';
import * as provisionalBridgeMod from '../../src/service/table/manual-catch-up-provisional-bridge';
import * as planner from '../../src/service/table/manual-fill-planner';
import * as pipeline from '../../src/service/worldbook/pipeline';

function makeSheet(name = '背包', rows: any[][] = [['1', '铁剑']], extras: Record<string, any> = {}) {
  return {
    uid: extras.uid || 'inv',
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: { ...(extras.sourceData || {}) },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: extras.orderNo ?? 0,
    ...extras,
    ...(extras.sourceData ? { sourceData: { ...extras.sourceData } } : {}),
  };
}

function makeTableData(rows: any[][] = [['1', '铁剑']], extraSheets: Record<string, any> = {}) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: makeSheet('背包', rows),
    ...extraSheets,
  } as any;
}

function aiMsg(storageFrame: any, tagExtras: Record<string, any> = {}, msgExtras: Record<string, any> = {}) {
  return {
    is_user: false,
    mes: 'AI reply',
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        ...(storageFrame !== undefined ? { storageFrame } : {}),
        ...tagExtras,
      },
    },
    ...msgExtras,
  };
}

/** 构造触发 K2 current_table_archive（无旧恢复计划但表格可读）的 9 层兼容聊天 */
function buildNineLayerCompatChat(extraSheets: Record<string, any> = {}) {
  const messages: any[] = [];
  messages.push(aiMsg({
    version: 2,
    checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']], extraSheets) },
    logEntries: [],
  }));
  for (let i = 1; i <= 9; i += 1) {
    messages.push(aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: `legacy-meta-ddl-${i}`,
        createdAt: i + 1,
        source: 'manual_fill',
        targetMessageIndex: i,
        aiFloor: i + 1,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [
          { kind: 'meta_update', sheetKey: 'sheet_0', meta: { sourceData: { ddl: 'CREATE TABLE inv (row_id INTEGER PRIMARY KEY, name TEXT);' } } },
          { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: String(i + 1), cells: [String(i + 1), `道具${i}`] },
        ],
      }],
    }));
  }
  return messages;
}

/** 构造触发免确认 v2_recovery（重复完整存档收敛）的聊天 */
function buildRedundantFullCheckpointChat() {
  return [
    aiMsg({
      version: 2,
      headRevision: 'rev-1',
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    }),
    aiMsg({
      version: 2,
      headRevision: 'rev-2',
      checkpoint: { kind: 'full', createdAt: 2, reason: 'manual_refill', data: makeTableData([['1', '龙牙剑']]) },
      logEntries: [],
    }),
  ];
}

/** 构造健康单根聊天（不触发任何历史改写） */
function buildHealthySingleRootChat() {
  return [
    aiMsg({
      version: 2,
      headRevision: 'rev-1',
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    }),
    { is_user: false, mes: 'AI reply 2' },
  ];
}

async function syncRuntimeFromChat() {
  clearLiveReplayCache_ACU();
  const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
  });
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
}

function resetHarness() {
  vi.clearAllMocks();
  h.saveChatToHostStrict.mockReset().mockImplementation(async () => undefined);
  h.reloadStorageProvider.mockReset().mockImplementation(async () => ({ ok: true, degraded: false }));
  h.callCustomOpenAI.mockReset().mockImplementation(async () => '<tableEdit>\ninsertRow(0, {"0": "AI新物品"})\n</tableEdit>');
  h.refreshMergedDataAndNotify.mockReset().mockImplementation(async () => ({ degraded: false }));
  clearLiveReplayCache_ACU();
  h.state.chatKey = 'k2f2-chat-a';
  h.state.hostChatId = 'k2f2-chat-a';
  h.state.isolationKey = '';
  h.state.storageMode = 'native';
  h.state.settings.storageMode = 'native';
  h.state.settings.dataIsolationEnabled = false;
  h.state.settings.dataIsolationCode = '';
  h.state.settings.skipUpdateFloors = 0;
  h.state.settings.manualUpdateContextDepth = 5;
  h.state.settings.manualUpdateBatchSize = 5;
  h.state.settings.vectorMemoryEnabled = false;
  const baseTemplate = makeTableData([]);
  h.state.tableTemplate = JSON.stringify(baseTemplate);
  h.state.currentJsonTableData = makeTableData();
  h.state.chat = [];
}

beforeEach(() => {
  resetHarness();
});

describe('K2F2：orchestrateManualUpdate_ACU 历史改写后的失败说明', () => {
  it('预检以当前表格建档后无可用楼层：说明历史已以当前表格建立新存档并留有备份，不含「终止」', async () => {
    h.state.chat = buildNineLayerCompatChat();
    await syncRuntimeFromChat();
    h.state.settings.skipUpdateFloors = 999;

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: false },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(result.error).toContain('手动填表未完成');
    expect(result.error).toContain('未找到可用的上下文');
    expect(result.error).not.toContain('终止');
    expect((result.error?.match(/历史已以当前表格建立新存档并留有备份/g) || []).length).toBe(1);
  });

  it('预检免确认恢复收敛（v2_recovery）后无可用楼层：说明历史已改写并留有备份，不含「终止」', async () => {
    h.state.chat = buildRedundantFullCheckpointChat();
    await syncRuntimeFromChat();
    h.state.settings.skipUpdateFloors = 999;

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: false },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已改写并留有备份');
    expect(result.error).toContain('手动填表未完成');
    expect(result.error).toContain('未找到可用的上下文');
    expect(result.error).not.toContain('终止');
  });

  it('预检建档后续跑校验失败（无可用续跑会话）：说明历史已以当前表格建立新存档并留有备份', async () => {
    h.state.chat = buildNineLayerCompatChat();
    await syncRuntimeFromChat();

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: true, resumeSession: true },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(result.error).toContain('手动重填续跑失败');
    expect(result.error).not.toContain('终止');
  });

  it('预检建档后运行时表集合变化（executionSnapshot 不匹配）：普通与重填路径均说明已改写并留有备份', async () => {
    // 1) 普通路径（clearBeforeUpdate=false）：第 2 次 refreshData 在 anchorHealth.healed 后触发运行时表集合变化
    h.state.chat = buildNineLayerCompatChat();
    await syncRuntimeFromChat();
    let refreshCountNormal = 0;

    const normalRes = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      async () => {
        refreshCountNormal += 1;
        if (refreshCountNormal === 2) {
          h.state.currentJsonTableData = {
            mate: { type: 'chatSheets', version: 1 },
            sheet_0: makeSheet('背包'),
            sheet_extra: makeSheet('新表', [], { uid: 'extra', orderNo: 1 }),
          };
        }
      },
      { clearBeforeUpdate: false, executionSnapshot: { sheetKeys: ['sheet_0'] } },
    );

    expect(normalRes.success).toBe(false);
    expect(normalRes.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(normalRes.error).toContain('表格运行时在确认期间发生变化');
    expect(normalRes.error).not.toContain('终止');

    // 2) 重填路径（clearBeforeUpdate=true）
    resetHarness();
    h.state.chat = buildNineLayerCompatChat();
    await syncRuntimeFromChat();
    let refreshCountRefill = 0;

    const refillRes = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      async () => {
        refreshCountRefill += 1;
        if (refreshCountRefill === 2) {
          h.state.currentJsonTableData = {
            mate: { type: 'chatSheets', version: 1 },
            sheet_0: makeSheet('背包'),
            sheet_extra: makeSheet('新表', [], { uid: 'extra', orderNo: 1 }),
          };
        }
      },
      { clearBeforeUpdate: true, executionSnapshot: { sheetKeys: ['sheet_0'] } },
    );

    expect(refillRes.success).toBe(false);
    expect(refillRes.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(refillRes.error).toContain('表格运行时在确认期间发生变化');
    expect(refillRes.error).not.toContain('终止');
  });

  it('预检建档后分批执行失败：说明历史已以当前表格建立新存档并留有备份且不重复包裹', async () => {
    h.state.chat = buildNineLayerCompatChat();
    h.state.chat.push({ is_user: false, mes: '最新待填 AI 回复' });
    await syncRuntimeFromChat();
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    h.callCustomOpenAI.mockRejectedValueOnce(new Error('模型接口超时'));

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: false },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect((result.error?.match(/历史已以当前表格建立新存档并留有备份/g) || []).length).toBe(1);
    expect(result.error).not.toContain('终止');
  });

  it('预检建档后、清理开始前抛出异常：返回结构化失败并说明已改写并留有备份；未改写历史时保持原样抛出', async () => {
    // (a) 历史已改写 + 清理前 onProgress 抛错
    h.state.chat = buildNineLayerCompatChat();
    h.state.chat.push({ is_user: false, mes: '最新待填 AI 回复' });
    await syncRuntimeFromChat();
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      {
        clearBeforeUpdate: false,
        onProgress: () => {
          throw new Error('进度回调在清理前异常');
        },
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(result.error).toContain('手动填表未完成');
    expect(result.error).toContain('进度回调在清理前异常');
    expect(result.error).not.toContain('终止');

    // (b) 历史未改写 + 清理前 onProgress 抛错 -> 保持既有 rejection 契约不变
    resetHarness();
    h.state.chat = buildHealthySingleRootChat();
    await syncRuntimeFromChat();

    await expect(
      orchestrateManualUpdate_ACU(
        ['sheet_0'],
        vi.fn(async () => ({ success: true })),
        vi.fn(async () => undefined),
        {
          clearBeforeUpdate: false,
          onProgress: () => {
            throw new Error('未改写时的普通进度异常');
          },
        },
      ),
    ).rejects.toThrow('未改写时的普通进度异常');
  });

  it('预检建档后 refreshData 期间切聊：说明历史已以当前表格建立新存档并留有备份且未写入当前聊天，不重复包裹', async () => {
    h.state.chat = buildNineLayerCompatChat();
    await syncRuntimeFromChat();
    let refreshCount = 0;

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      async () => {
        refreshCount += 1;
        if (refreshCount === 2) {
          h.state.chatKey = 'k2f2-chat-b';
          h.state.hostChatId = 'k2f2-chat-b';
        }
      },
      { clearBeforeUpdate: false },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(result.error).toContain('已切换聊天');
    expect(result.error).toContain('未写入当前聊天');
    expect((result.error?.match(/历史已以当前表格建立新存档并留有备份/g) || []).length).toBe(1);
    expect(result.error).not.toContain('终止');
  });

  it('未改写历史时：既有失败文案保持一字不变', async () => {
    // 1) 无可用楼层
    h.state.chat = buildHealthySingleRootChat();
    await syncRuntimeFromChat();
    h.state.settings.skipUpdateFloors = 999;

    const noFloorRes = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: false },
    );
    expect(noFloorRes.success).toBe(false);
    expect(noFloorRes.error).toBe('未找到可用的上下文进行手动更新，请检查阈值或跳过楼层设置。');

    // 2) 运行时表集合变化
    resetHarness();
    h.state.chat = buildHealthySingleRootChat();
    await syncRuntimeFromChat();

    const runtimeChangedRes = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn(async () => ({ success: true })),
      vi.fn(async () => undefined),
      { clearBeforeUpdate: false, executionSnapshot: { sheetKeys: ['sheet_other'] } },
    );
    expect(runtimeChangedRes.success).toBe(false);
    expect(runtimeChangedRes.error).toBe('表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。');
  });
});

describe('K2F2：orchestrateManualCatchUp_ACU 历史改写后的失败、停止与切聊说明', () => {
  it('追平预检不移动只有表头的重置存档，也不触发保存', async () => {
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        // 已记录填表模式，隔离前置模式补记写入，专注验证追平历史预检本身零保存
        TavernDB_ACU_ScopedConfig: { version: 1, fillModeByIsolationKey: { '': { mode: 'llm', recordedAt: 1 } } },
      },
      { is_user: false, mes: 'AI 2' },
      aiMsg({
        version: 2, logEntries: [],
        checkpoint: {
          kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([]),
          event: { filledSheetKeys: [], changedSheetKeys: [], groupKeys: [] },
        },
      }),
    ];
    await syncRuntimeFromChat();
    const before = structuredClone(h.state.chat);
    // 请求失败另有终态进度保存，只在首次请求时核对预检结果。
    let atRequest: unknown;
    h.callCustomOpenAI.mockImplementation(async () => {
      atRequest ??= { saves: h.saveChatToHostStrict.mock.calls.length, chat: structuredClone(h.state.chat) };
      throw new Error('预检后停止');
    });
    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], h.refreshMergedDataAndNotify, {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });
    expect(result.success).toBe(false);
    expect(h.callCustomOpenAI).toHaveBeenCalled();
    expect(atRequest).toEqual({ saves: 0, chat: before });
    await syncRuntimeFromChat();
    expect(h.state.currentJsonTableData.sheet_0.content).toEqual(makeTableData([]).sheet_0.content);
  });

  it('预检建档后运行时重载受阻：说明历史已以当前表格建立新存档并留有备份', async () => {
    const messages = buildNineLayerCompatChat();
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    await syncRuntimeFromChat();

    const reloadSpy = h.reloadStorageProvider.mockImplementation(async () => ({
      ok: false, degraded: true, error: '重载时检测到异常布局，无法安全继续。',
    }));

    try {
      const result = await orchestrateManualCatchUp_ACU(
        ['sheet_0'],
        h.refreshMergedDataAndNotify,
        { executionSnapshot: { sheetKeys: ['sheet_0'] } },
      );

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('blocked');
      expect(result.diagnosticCode).toBe('catch_up_migration_reload_failed');
      expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
      expect(result.error).toContain('手动追平未完成');
      expect(result.error).toContain('重载时检测到异常布局');
      expect(result.error).not.toContain('终止');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      await syncRuntimeFromChat();
      expect(h.state.currentJsonTableData.sheet_0.content[1]).toEqual(['1', '铁剑']);
    } finally {
      reloadSpy.mockRestore();
    }
  });

  it('预检建档后旧版临时桥恢复失败（provisional_recovery_required）：说明历史已以当前表格建立新存档并留有备份', async () => {
    const extraSheet = { sheet_1: makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 }) };
    h.state.tableTemplate = JSON.stringify(makeTableData([], extraSheet));
    const messages = buildNineLayerCompatChat(extraSheet);
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    await syncRuntimeFromChat();

    const hasBridgeSpy = vi.spyOn(provisionalBridgeMod, 'hasActiveProvisionalBridgeAnywhere_ACU').mockReturnValue(true);
    const recoverSpy = vi.spyOn(provisionalBridgeMod, 'recoverProvisionalBridgeSession_ACU').mockResolvedValue({
      ok: false,
      error: '旧版临时桥元数据损坏',
    } as any);

    try {
      const result = await orchestrateManualCatchUp_ACU(
        ['sheet_1'],
        h.refreshMergedDataAndNotify,
        { executionSnapshot: { sheetKeys: ['sheet_0', 'sheet_1'] } },
      );

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('blocked');
      expect(result.diagnosticCode).toBe('provisional_recovery_required');
      expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
      expect(result.error).toContain('旧版临时桥元数据损坏');
      expect(result.error).not.toContain('终止');
    } finally {
      hasBridgeSpy.mockRestore();
      recoverSpy.mockRestore();
    }
  });

  it('预检建档后普通追平重新规划失败：说明历史已以当前表格建立新存档并留有备份', async () => {
    const extraSheet = { sheet_1: makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 }) };
    h.state.tableTemplate = JSON.stringify(makeTableData([], extraSheet));
    const messages = buildNineLayerCompatChat(extraSheet);
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    await syncRuntimeFromChat();

    const planSpy = vi.spyOn(pipeline, 'loadAllChatMessages_ACU').mockImplementation(async () => {
      if (h.saveChatToHostStrict.mock.calls.length) h.state.currentJsonTableData = makeTableData();
      return h.state.chat;
    });

    try {
      const result = await orchestrateManualCatchUp_ACU(
        ['sheet_1'],
        h.refreshMergedDataAndNotify,
        { executionSnapshot: { sheetKeys: ['sheet_0', 'sheet_1'] } },
      );

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('blocked');
      expect(result.diagnosticCode).toBe('catch_up_runtime_changed_after_confirmation');
      expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
      expect(result.error).toContain('重新规划追平失败');
      expect(result.error).not.toContain('终止');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      await syncRuntimeFromChat();
      expect(h.state.currentJsonTableData.sheet_1.content[1]).toEqual(['1', '初始任务']);
    } finally {
      planSpy.mockRestore();
    }
  });

  it('预检建档后 AI 调用前运行时表集合变化：说明历史已以当前表格建立新存档并留有备份', async () => {
    const extraSheet = { sheet_1: makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 }) };
    h.state.tableTemplate = JSON.stringify(makeTableData([], extraSheet));
    const messages = buildNineLayerCompatChat(extraSheet);
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    await syncRuntimeFromChat();

    const origPlan = planner.planManualCatchUpWaves_ACU;
    const planSpy = vi.spyOn(planner, 'planManualCatchUpWaves_ACU').mockImplementation((...args) => {
      const plan = origPlan(...args);
      if (h.saveChatToHostStrict.mock.calls.length) h.state.currentJsonTableData = makeTableData();
      return plan;
    });

    try {
      const result = await orchestrateManualCatchUp_ACU(
        ['sheet_1'],
        h.refreshMergedDataAndNotify,
        { executionSnapshot: { sheetKeys: ['sheet_0', 'sheet_1'] } },
      );

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('blocked');
      expect(result.diagnosticCode).toBe('catch_up_runtime_changed_after_confirmation');
      expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
      expect(result.error).toContain('表格运行时在确认期间发生变化');
      expect(result.error).not.toContain('终止');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      await syncRuntimeFromChat();
      expect(h.state.currentJsonTableData.sheet_1.content[1]).toEqual(['1', '初始任务']);
    } finally {
      planSpy.mockRestore();
    }
  });

  it('预检建档后用户停止（abortController）与 AI 执行失败：均说明历史已以当前表格建立新存档并留有备份且不含「终止」', async () => {
    // (a) 预检建档后用户停止
    const messagesA = buildNineLayerCompatChat();
    messagesA.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messagesA;
    await syncRuntimeFromChat();

    const abortController = new AbortController();
    const stoppedRes = await orchestrateManualCatchUp_ACU(
      ['sheet_0'],
      async () => {
        abortController.abort();
        return { degraded: false };
      },
      { executionSnapshot: { sheetKeys: ['sheet_0'] }, abortController },
    );

    expect(stoppedRes.success).toBe(false);
    expect(stoppedRes.outcome).toBe('stopped');
    expect(stoppedRes.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(stoppedRes.error).not.toContain('终止');

    // (b) 预检建档后 AI 调用失败
    resetHarness();
    const messagesB = buildNineLayerCompatChat();
    messagesB.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messagesB;
    await syncRuntimeFromChat();
    h.callCustomOpenAI.mockRejectedValueOnce(new Error('追平模型请求失败'));

    const failedRes = await orchestrateManualCatchUp_ACU(
      ['sheet_0'],
      h.refreshMergedDataAndNotify,
      { executionSnapshot: { sheetKeys: ['sheet_0'] } },
    );

    expect(failedRes.success).toBe(false);
    expect(failedRes.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(failedRes.error).not.toContain('终止');
  });

  it('预检建档后切聊：说明原聊天的新存档已保存并留有备份且未写入当前聊天', async () => {
    const messages = buildNineLayerCompatChat();
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    await syncRuntimeFromChat();

    const switchedRes = await orchestrateManualCatchUp_ACU(
      ['sheet_0'],
      async () => {
        h.state.chatKey = 'k2f2-chat-b';
        h.state.hostChatId = 'k2f2-chat-b';
        return { degraded: false };
      },
      { executionSnapshot: { sheetKeys: ['sheet_0'] } },
    );

    expect(switchedRes.success).toBe(false);
    expect(switchedRes.outcome).toBe('blocked');
    expect(switchedRes.error).toContain('原聊天的新存档已保存并留有备份');
    expect(switchedRes.error).toContain('未写入当前聊天');
    expect(switchedRes.error).not.toContain('终止');
  });

  it('未改写历史时：既有失败文案保持一字不变', async () => {
    h.state.chat = buildHealthySingleRootChat();
    await syncRuntimeFromChat();

    const result = await orchestrateManualCatchUp_ACU(
      ['sheet_0'],
      h.refreshMergedDataAndNotify,
      { executionSnapshot: { sheetKeys: ['sheet_other'] } },
    );

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.error).toBe('表格运行时在确认期间发生变化，已取消追平，请重新确认目标。');
  });

  it('防重复包裹：decoratePostRewriteFailureError_ACU 对已说明过的文案不重复添加前缀', () => {
    const state = { rewriteUsed: true, rewriteKind: 'current_table_archive' as const };
    const alreadyArchive = '历史已以当前表格建立新存档并留有备份，但手动追平未完成：原因A';
    const alreadySavedArchive = '原聊天的新存档已保存并留有备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。';
    const alreadySavedRepair = '原聊天的历史修复已保存并留有备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。';

    expect(decoratePostRewriteFailureError_ACU(state, alreadyArchive, '手动追平')).toBe(alreadyArchive);
    expect(decoratePostRewriteFailureError_ACU(state, alreadySavedArchive, '手动追平')).toBe(alreadySavedArchive);
    expect(decoratePostRewriteFailureError_ACU(state, alreadySavedRepair, '手动追平')).toBe(alreadySavedRepair);
  });
});
