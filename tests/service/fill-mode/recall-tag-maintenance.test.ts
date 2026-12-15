import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockRunTableUpdateCommit,
  mockReloadStorageProvider,
  mockUpdateReadableLorebookEntry,
  mockNotify,
  mockBeginNoticeTask,
  mockIsHybridAlgoActive,
  mockResolveApiConfigByPreset,
  mockRequireResolvedApiPreset,
  state,
} = vi.hoisted(() => {
  const state = {
    tableData: null as any,
    chatId: 'chat-maintenance-1',
    isolationKey: '',
    backfillMaxRetries: 2,
    commitCalls: [] as Array<{ tags: Record<string, string> }>,
  };
  return {
    state,
    mockRunTableUpdateCommit: vi.fn(async (_options: any, apply: any) => {
      const result = await apply({ workingData: state.tableData });
      if (result.success) {
        state.tableData = result.tableData;
      }
      return { success: result.success, value: result.value, tableData: result.tableData, error: result.error };
    }),
    mockReloadStorageProvider: vi.fn(async () => ({ ok: true, degraded: false })),
    mockUpdateReadableLorebookEntry: vi.fn(async () => undefined),
    mockNotify: vi.fn(),
    mockBeginNoticeTask: vi.fn(() => ({ update: vi.fn(), end: vi.fn() })),
    mockIsHybridAlgoActive: vi.fn(() => true),
    mockResolveApiConfigByPreset: vi.fn(() => ({
      apiMode: 'custom',
      apiConfig: { url: 'https://test.api/v1', model: 'test-model', useMainApi: false },
      tavernProfile: '',
    })),
    mockRequireResolvedApiPreset: vi.fn(),
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => [{ is_user: false, mes: 'hi' }],
  getLastMessageIndex_ACU: () => 0,
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return state.tableData; },
  get currentChatFileIdentifier_ACU() { return state.chatId; },
  getCurrentIsolationKey_ACU: () => state.isolationKey,
  settings_ACU: { tableApiPreset: '', tableApiPresetOverridesByName: {}, streamingEnabled: false },
}));
vi.mock('../../../src/service/table/table-update-commit', () => ({
  runTableUpdateCommit_ACU: mockRunTableUpdateCommit,
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: mockReloadStorageProvider,
}));
vi.mock('../../../src/service/table/storage-mode', () => ({
  isSqliteMode: () => true,
}));
vi.mock('../../../src/service/worldbook/pipeline', () => ({
  updateReadableLorebookEntry_ACU: mockUpdateReadableLorebookEntry,
}));
vi.mock('../../../src/service/table/table-history', () => ({
  getLatestAiMessageIndexFromChat_ACU: () => 0,
}));
vi.mock('../../../src/service/ai/api-call', () => ({
  callAIWithResolvedPreset_ACU: vi.fn(),
  requireResolvedApiPreset_ACU: mockRequireResolvedApiPreset,
}));
vi.mock('../../../src/service/settings/api-preset-service', () => ({
  resolveApiConfigByPreset_ACU: mockResolveApiConfigByPreset,
}));
vi.mock('../../../src/service/fill-mode/fill-mode-chat-record', () => ({
  isHybridAlgoModeActiveForCurrentChat_ACU: mockIsHybridAlgoActive,
}));
vi.mock('../../../src/service/fill-mode/fill-mode-preferences', () => ({
  getClassicRecentChronicleRows_ACU: () => 15,
  getHybridAlgoBackfillMaxRetries_ACU: () => state.backfillMaxRetries,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU: 0,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU: 10,
}));
vi.mock('../../../src/shared/notice-hub', () => ({
  notify_ACU: mockNotify,
  beginNoticeTask_ACU: mockBeginNoticeTask,
}));

import {
  inspectHybridAlgoRecallTagHealth_ACU,
  notifyHybridAlgoRecallTagCompletenessAfterFill_ACU,
} from '../../../src/service/fill-mode/recall-tag-health';
import { runHybridAlgoRecallTagMaintenanceBackfill_ACU } from '../../../src/service/fill-mode/fill-mode-backfill';

function makeChronicleTableData(rows: Array<[string, string, string]>) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_chronicle: {
      uid: 'sheet_chronicle',
      name: '纪要表',
      content: [
        ['row_id', '概要', '召回标签'],
        ...rows,
      ],
      sourceData: {},
      updateConfig: {},
      exportConfig: {},
    },
  };
}

describe('Issue #93: 混合算法召回标签检查、一键补齐、重试与断点续传', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.chatId = 'chat-maintenance-1';
    state.isolationKey = '';
    state.backfillMaxRetries = 2;
    mockIsHybridAlgoActive.mockReturnValue(true);
  });

  it('inspectHybridAlgoRecallTagHealth_ACU 准确统计纪要总数、有效标签数与缺失/无效数', () => {
    state.tableData = makeChronicleTableData([
      ['1', '进城', '实体:主角[主],王城 | 概念:入城,探索 | 重要度:normal | 伏笔:无'],
      ['2', '遇袭', ''],
      ['3', '脱险', '无效占位符'],
    ]);

    const health = inspectHybridAlgoRecallTagHealth_ACU(state.tableData);
    expect(health).toEqual({
      available: true,
      chronicleSheetKey: 'sheet_chronicle',
      chronicleSheetName: '纪要表',
      hasRecallTagColumn: true,
      totalRows: 3,
      validCount: 1,
      missingCount: 2,
      missingRowIds: ['2', '3'],
    });
  });

  it('分批保存与断点续传：中途批次失败仍保留已成功批次，再次运行仅补齐剩余行且不改已有有效标签', async () => {
    const existingValidTag = '实体:主角[主] | 概念:开端 | 重要度:milestone | 伏笔:旧约';
    // 构造 12 条缺失行（每批最多 10 行 → 拆为 2 批：第 1 批 10 行，第 2 批 2 行）
    const rows: Array<[string, string, string]> = [['1', '已有有效行', existingValidTag]];
    for (let i = 2; i <= 13; i += 1) {
      rows.push([String(i), `剧情第 ${i} 段`, '']);
    }
    state.tableData = makeChronicleTableData(rows);

    let batchCalls = 0;
    const firstRunCaller = vi.fn(async (messages: any[]) => {
      batchCalls += 1;
      const payload = JSON.parse(messages[1].content);
      const rowIds: string[] = payload.rows.map((r: any) => String(r.row_id));
      // 第 1 批（包含 row_id 2）成功；第 2 批（包含 row_id 12）持续报错
      if (rowIds.includes('12')) {
        throw new Error('模拟上游 502 超时');
      }
      return JSON.stringify({
        items: rowIds.map((id) => ({
          row_id: id,
          recall_tags: `实体:角色${id} | 概念:事件${id} | 重要度:normal | 伏笔:无`,
        })),
      });
    });

    const firstResult = await runHybridAlgoRecallTagMaintenanceBackfill_ACU({
      concurrency: 1,
      maxRetries: 1,
      saveEveryBatches: 1,
      callAi: firstRunCaller,
    });

    expect(firstResult.ok).toBe(false);
    expect(firstResult.partialSaved).toBe(true);
    expect(firstResult.savedCount).toBe(10);
    expect(firstResult.remainingMissingCount).toBe(2);
    expect(firstResult.health.validCount).toBe(11);
    expect(firstResult.health.missingRowIds).toEqual(['12', '13']);
    // 已有有效标签绝不被覆盖
    expect(state.tableData.sheet_chronicle.content[1][2]).toBe(existingValidTag);
    // 第 2 批执行了 1 次初始 + 1 次重试 = 2 次，加上第 1 批 1 次 = 3 次
    expect(batchCalls).toBe(3);

    // 第二次点击「继续补齐」：只请求剩余 2 行 ['12', '13']
    const secondRunCaller = vi.fn(async (messages: any[]) => {
      const payload = JSON.parse(messages[1].content);
      const rowIds: string[] = payload.rows.map((r: any) => String(r.row_id));
      expect(rowIds).toEqual(['12', '13']);
      return JSON.stringify({
        items: rowIds.map((id) => ({
          row_id: id,
          recall_tags: `实体:角色${id} | 概念:收尾${id} | 重要度:high | 伏笔:无`,
        })),
      });
    });

    const secondResult = await runHybridAlgoRecallTagMaintenanceBackfill_ACU({
      concurrency: 1,
      callAi: secondRunCaller,
    });

    expect(secondResult.ok).toBe(true);
    expect(secondResult.savedCount).toBe(2);
    expect(secondResult.remainingMissingCount).toBe(0);
    expect(secondResult.health.validCount).toBe(13);
    expect(state.tableData.sheet_chronicle.content[1][2]).toBe(existingValidTag);
  });

  it('自定义自动重试次数生效（读取全局偏好 backfillMaxRetries）', async () => {
    state.backfillMaxRetries = 4;
    state.tableData = makeChronicleTableData([['1', '缺失行', '']]);

    let attempts = 0;
    const flakyCaller = vi.fn(async (messages: any[]) => {
      attempts += 1;
      if (attempts < 4) throw new Error(`临时失败 #${attempts}`);
      const payload = JSON.parse(messages[1].content);
      return JSON.stringify({
        items: payload.rows.map((r: any) => ({
          row_id: String(r.row_id),
          recall_tags: '实体:主角 | 概念:重试成功 | 重要度:normal | 伏笔:无',
        })),
      });
    });

    const result = await runHybridAlgoRecallTagMaintenanceBackfill_ACU({
      callAi: flakyCaller,
    });

    expect(result.ok).toBe(true);
    expect(attempts).toBe(4);
    expect(result.savedCount).toBe(1);
  });

  it('日常填表落盘后检测召回标签漏填并发出非阻塞提醒；非日常来源或全部有效时不打扰', () => {
    const missingData = makeChronicleTableData([
      ['1', '第一幕', '实体:主角 | 概念:开篇 | 重要度:normal | 伏笔:无'],
      ['2', '第二幕', ''],
    ]);

    // 日常填表涉及纪要表且存在漏填 → 发出 warning 提醒
    notifyHybridAlgoRecallTagCompletenessAfterFill_ACU({
      source: 'auto_fill',
      tableData: missingData,
      targetSheetKeys: ['sheet_chronicle'],
    });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify.mock.calls[0][0]).toBe('warning');
    expect(mockNotify.mock.calls[0][1]).toContain('1/2');
    expect(mockNotify.mock.calls[0][1]).toContain('row_id: 2');
    expect(mockNotify.mock.calls[0][2]).toMatchObject({ title: '召回标签完整性检查' });

    // 非日常填表来源（system）不触发
    mockNotify.mockClear();
    notifyHybridAlgoRecallTagCompletenessAfterFill_ACU({
      source: 'system',
      tableData: missingData,
      targetSheetKeys: ['sheet_chronicle'],
    });
    expect(mockNotify).not.toHaveBeenCalled();

    // 更新无关表不触发
    notifyHybridAlgoRecallTagCompletenessAfterFill_ACU({
      source: 'auto_fill',
      tableData: missingData,
      targetSheetKeys: ['sheet_inventory'],
    });
    expect(mockNotify).not.toHaveBeenCalled();

    // 全部有效不触发
    const fullData = makeChronicleTableData([
      ['1', '第一幕', '实体:主角 | 概念:开篇 | 重要度:normal | 伏笔:无'],
    ]);
    notifyHybridAlgoRecallTagCompletenessAfterFill_ACU({
      source: 'manual_fill',
      tableData: fullData,
      targetSheetKeys: ['sheet_chronicle'],
    });
    expect(mockNotify).not.toHaveBeenCalled();
  });
});
