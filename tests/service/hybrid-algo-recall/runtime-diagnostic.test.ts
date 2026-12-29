import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableDataObject_ACU } from '../../../src/shared/models/table-data';
import type { HybridAlgoRecallPlan_ACU } from '../../../src/service/fill-mode/fill-mode-resolver';

const h = vi.hoisted(() => ({
  enabled: true,
  plan: {
    resultCount: 2,
    recentFixedCount: 1,
    minRelevance: 0.05,
    mmrPenalty: 0.78,
    recencyHalfLifeRows: 25,
  } as HybridAlgoRecallPlan_ACU | null,
  chatFileIdentifier: 'chat-diag-1',
  isolationKey: 'iso-alpha',
  currentJsonTableData: null as TableDataObject_ACU | null,
  applyBlueLights: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: {
    chat: [],
  },
}));

vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => h.enabled,
  getHybridAlgoRecallPlanForCurrentChat_ACU: () => h.plan,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: { plotSettings: { contextTurnCount: 1 } },
  get currentChatFileIdentifier_ACU() {
    return h.chatFileIdentifier;
  },
  get currentJsonTableData_ACU() {
    return h.currentJsonTableData;
  },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));

vi.mock('../../../src/service/worldbook/chronicle-blue-light', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/worldbook/chronicle-blue-light')>();
  return {
    ...actual,
    applyChronicleTableBlueLights_ACU: (...args: any[]) => h.applyBlueLights(...args),
  };
});

import {
  buildZeroLayerHybridAlgoRecallInjection_ACU,
  clearLastHybridAlgoRecallDiagnostic_ACU,
  getLastHybridAlgoRecallDiagnostic_ACU,
  runHybridAlgoNormalModeRecall_ACU,
  setLastHybridAlgoRecallDiagnostic_ACU,
  subscribeHybridAlgoRecallDiagnostic_ACU,
} from '../../../src/service/hybrid-algo-recall/runtime';

function makeChronicleTable(rows: Array<[string, string, string, string, string, string, string]>): TableDataObject_ACU {
  return {
    sheet_chronicle: {
      uid: 'sheet_chronicle',
      name: '纪要表',
      content: [
        ['row_id', '时间跨度', '地点', '概览', '编码索引', '纪要正文', '召回标签'],
        ...rows,
      ],
      exportConfig: {
        enabled: true,
        entryName: '纪要',
        entryType: 'keyword',
      },
    },
  } as unknown as TableDataObject_ACU;
}

const SAMPLE_ROWS: Array<[string, string, string, string, string, string, string]> = [
  ['r1', 'Day 1', '旧仓库', '旧仓库发现篡改货单', 'AM0001', '主角在旧仓库发现林默留下的篡改货单与铜钥匙。', '旧仓库 货单 铜钥匙 林默'],
  ['r2', 'Day 2', '城北驿站', '驿站遇雨借宿', 'AM0002', '主角在城北驿站躲雨并与掌柜闲谈天气。', '驿站 躲雨 掌柜'],
  ['r3', 'Day 3', '青石茶馆', '茶馆约定午后核对账册', 'AM0003', '林默与主角在茶馆约定午后核对账册细节。', '茶馆 账册 林默'],
];

beforeEach(() => {
  vi.clearAllMocks();
  h.enabled = true;
  h.plan = {
    resultCount: 2,
    recentFixedCount: 1,
    minRelevance: 0.05,
    mmrPenalty: 0.78,
    recencyHalfLifeRows: 25,
  };
  h.chatFileIdentifier = 'chat-diag-1';
  h.isolationKey = 'iso-alpha';
  h.currentJsonTableData = makeChronicleTable(SAMPLE_ROWS);
  h.applyBlueLights.mockResolvedValue(2);
  clearLastHybridAlgoRecallDiagnostic_ACU();
});

describe('hybrid-algo-recall runtime diagnostics & subscriptions', () => {
  it('普通模式写入完整诊断快照：含 queryText、作用域、近期保底与算法排序顺序', async () => {
    const notifications: number[] = [];
    const unsubscribe = subscribeHybridAlgoRecallDiagnostic_ACU(() => {
      notifications.push(notifications.length + 1);
    });

    const result = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '去旧仓库核对货单和铜钥匙',
      source: 'test-normal',
    });

    unsubscribe();

    expect(result.success).toBe(true);
    expect(notifications).toEqual([1]);

    const snapshot = getLastHybridAlgoRecallDiagnostic_ACU();
    expect(snapshot).not.toBeNull();
    expect(snapshot).toMatchObject({
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 3,
      selectedCount: 2,
      blueLightCount: 2,
      queryText: '去旧仓库核对货单和铜钥匙',
      chatFileIdentifier: 'chat-diag-1',
      isolationKey: 'iso-alpha',
    });
    expect(snapshot!.selectedItems).toHaveLength(2);
    // recent_fixed 排在 ranked 前面，便于桌宠面板分组阅读（默认 recentSkipLatestCount=1，跳过最新行 r3 后保底 r2）
    expect(snapshot!.selectedItems![0]).toMatchObject({
      rowId: 'r2',
      indexCode: 'AM0002',
      selectionReason: 'recent_fixed',
      location: '城北驿站',
    });
    expect(snapshot!.selectedItems![1]).toMatchObject({
      rowId: 'r1',
      indexCode: 'AM0001',
      selectionReason: 'ranked',
      location: '旧仓库',
    });
    expect(snapshot!.selectedItems![1].chronicleText).toContain('篡改货单');

    // 返回值为深拷贝，外部修改不污染内部快照
    snapshot!.selectedItems![0].summary = 'MUTATED';
    expect(getLastHybridAlgoRecallDiagnostic_ACU()!.selectedItems![0].summary).toBe('驿站遇雨借宿');
  });

  it('普通模式行数不超过阈值时标记 belowThreshold 与 below_threshold_all', async () => {
    h.currentJsonTableData = makeChronicleTable(SAMPLE_ROWS.slice(0, 2));
    h.applyBlueLights.mockResolvedValue(2);

    await runHybridAlgoNormalModeRecall_ACU({
      userInput: '随便聊聊',
      plan: { resultCount: 4, recentFixedCount: 1 },
    });

    const snapshot = getLastHybridAlgoRecallDiagnostic_ACU();
    expect(snapshot).toMatchObject({
      mode: 'normal',
      belowThreshold: true,
      totalRowCount: 2,
      selectedCount: 2,
      blueLightCount: 2,
    });
    expect(snapshot!.selectedItems?.map((item) => item.selectionReason)).toEqual([
      'below_threshold_all',
      'below_threshold_all',
    ]);
  });

  it('零层模式纯同步写入 mode=zero-layer 诊断快照', () => {
    const injection = buildZeroLayerHybridAlgoRecallInjection_ACU({
      tableData: makeChronicleTable(SAMPLE_ROWS),
      history: [{ role: 'user', content: '上一轮聊到铜钥匙' }],
      currentInput: '旧仓库的货单在哪里',
      plan: { resultCount: 2, recentFixedCount: 1, minRelevance: 0.05 },
    });

    expect(injection.selectedCount).toBe(2);
    const snapshot = getLastHybridAlgoRecallDiagnostic_ACU();
    expect(snapshot).toMatchObject({
      mode: 'zero-layer',
      belowThreshold: false,
      totalRowCount: 3,
      selectedCount: 2,
      queryText: '旧仓库的货单在哪里',
      chatFileIdentifier: 'chat-diag-1',
      isolationKey: 'iso-alpha',
    });
    expect(snapshot!.blueLightCount).toBeUndefined();
    expect(snapshot!.selectedItems).toHaveLength(2);
  });

  it('no_table_data 早退覆盖上一轮诊断快照，不残留旧记录', async () => {
    await runHybridAlgoNormalModeRecall_ACU({ userInput: '旧仓库货单' });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()?.selectedCount).toBe(2);

    h.currentJsonTableData = null;
    const res = await runHybridAlgoNormalModeRecall_ACU({ userInput: '新消息但没有表' });

    expect(res).toEqual({ success: true, skipped: true, reason: 'no_table_data' });
    const snapshot = getLastHybridAlgoRecallDiagnostic_ACU();
    expect(snapshot).toMatchObject({
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 0,
      selectedCount: 0,
      blueLightCount: 0,
      queryText: '新消息但没有表',
      chatFileIdentifier: 'chat-diag-1',
      isolationKey: 'iso-alpha',
      selectedItems: [],
      selectedIndexCodes: [],
    });
    expect(snapshot?.error).toBeUndefined();
  });

  it('切蓝灯非 Abort 异常覆盖诊断为 error；AbortError 透传且不覆写上一轮有效诊断', async () => {
    await runHybridAlgoNormalModeRecall_ACU({ userInput: '旧仓库货单' });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()?.selectedCount).toBe(2);

    h.applyBlueLights.mockRejectedValueOnce(new Error('worldbook_write_failed'));
    const failed = await runHybridAlgoNormalModeRecall_ACU({ userInput: '触发写入异常' });
    expect(failed).toEqual({ success: false, reason: 'worldbook_write_failed' });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()).toMatchObject({
      mode: 'normal',
      selectedCount: 0,
      queryText: '触发写入异常',
      chatFileIdentifier: 'chat-diag-1',
      isolationKey: 'iso-alpha',
      error: 'worldbook_write_failed',
      selectedItems: [],
    });

    // 再写回一次有效快照，验证 AbortError 不覆盖
    h.applyBlueLights.mockResolvedValueOnce(2);
    await runHybridAlgoNormalModeRecall_ACU({ userInput: '旧仓库货单恢复成功' });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()?.selectedCount).toBe(2);

    const abortError = new DOMException('aborted', 'AbortError');
    h.applyBlueLights.mockRejectedValueOnce(abortError);
    await expect(runHybridAlgoNormalModeRecall_ACU({ userInput: '中途取消' })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getLastHybridAlgoRecallDiagnostic_ACU()?.queryText).toBe('旧仓库货单恢复成功');
  });

  it('订阅观察者抛错互相隔离，且取消订阅与清空均正常工作', () => {
    const calls: string[] = [];
    const unsubBad = subscribeHybridAlgoRecallDiagnostic_ACU(() => {
      calls.push('bad');
      throw new Error('listener boom');
    });
    const unsubGood = subscribeHybridAlgoRecallDiagnostic_ACU(() => {
      calls.push('good');
    });

    setLastHybridAlgoRecallDiagnostic_ACU({
      timestamp: Date.now(),
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 1,
      selectedCount: 1,
      elapsedMs: 1,
      queryText: 'ping',
      chatFileIdentifier: 'chat-diag-1',
      isolationKey: '',
      selectedIndexCodes: ['AM0001'],
      selectedRowIds: ['r1'],
      recentFixedRowIds: [],
      rankedRowIds: ['r1'],
      selectedItems: [],
      topCandidates: [],
    });
    expect(calls).toEqual(['bad', 'good']);

    unsubBad();
    clearLastHybridAlgoRecallDiagnostic_ACU();
    expect(getLastHybridAlgoRecallDiagnostic_ACU()).toBeNull();
    expect(calls).toEqual(['bad', 'good', 'good']);

    unsubGood();
    clearLastHybridAlgoRecallDiagnostic_ACU();
    expect(calls).toEqual(['bad', 'good', 'good']);
  });
});
