import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [
    { is_user: true, mes: '绝密用户输入_NEVER_LEAK_USER_INPUT' },
    { is_user: false, mes: '绝密聊天上下文_NEVER_LEAK_CHAT_CONTEXT', swipe_id: 0 },
  ] as any[],
  container: null as any,
  tableData: null as any,
  template: null as any,
  scopeState: null as any,
  isolationKey: '',
  storageMode: 'native' as 'native' | 'sqlite',
  settings: {
    storageMode: 'native',
    apiMode: 'custom',
    apiConfig: { url: 'https://default.test', apiKey: 'k0', model: 'default-model', max_tokens: 4096, temperature: 0.2 },
    tavernProfile: '',
    tableApiPreset: 'db-preset',
    tableApiPresetOverridesByName: {} as Record<string, string>,
    apiPresets: [
      {
        name: 'db-preset',
        apiMode: 'custom',
        apiConfig: { url: 'https://db.test', apiKey: 'k1', model: 'db-model', max_tokens: 4096, temperature: 0.2 },
        tavernProfile: '',
      },
      {
        name: 'summary-override-preset',
        apiMode: 'custom',
        apiConfig: { url: 'https://summary.test', apiKey: 'k2', model: 'summary-model', max_tokens: 4096, temperature: 0.2 },
        tavernProfile: '',
      },
    ],
    plotSettings: { enabled: true },
  } as any,
  recentLimit: 15,
  zeroLayerActive: false,
  strictSave: vi.fn().mockResolvedValue(undefined),
  templateCommit: vi.fn(),
  tableCommit: vi.fn(),
  reloadStorage: vi.fn().mockResolvedValue({ ok: true, degraded: false }),
  updateLorebook: vi.fn().mockResolvedValue(undefined),
  callAi: vi.fn(),
  setLock: vi.fn(),
  deleteLock: vi.fn(),
  noticeUpdates: [] as string[],
  noticeEnded: [] as any[],
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  getLastMessageIndex_ACU: () => h.chat.length - 1,
  saveChatToHost_ACU: h.strictSave,
  saveChatToHostCoalesced_ACU: h.strictSave,
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: h.strictSave,
}));

vi.mock('../../src/data/storage/chat-history', () => ({
  getChatScopedConfigContainer_ACU: () => h.container,
  getChatScopedConfigField_ACU: (_chat: unknown[], field: string) => h.container?.[field],
  peekChatScopedConfigContainer_ACU: () => h.container,
  peekChatScopedConfigField_ACU: (_chat: unknown[], field: string) => h.container?.[field],
  getActiveChatStorageIdentity_ACU: () => (h.chat.length > 0 ? 'chat-backfill-test' : ''),
  normalizeChatScopedConfigContainer_ACU: (value: any) => JSON.parse(JSON.stringify(value || { version: 1 })),
  setChatScopedConfigContainer_ACU: (_chat: any[], value: any) => {
    h.container = value;
  },
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() {
    return h.tableData;
  },
  _set_currentJsonTableData_ACU: (next: any) => {
    h.tableData = next;
  },
  get settings_ACU() {
    return h.settings;
  },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
  currentChatFileIdentifier_ACU: 'chat-backfill-test',
}));

vi.mock('../../src/service/runtime/helpers-table-lock', () => ({
  setSpecialIndexLockEnabled_ACU: h.setLock,
  deleteTableLocksForSheet_ACU: h.deleteLock,
}));

vi.mock('../../src/service/template/template-preset-service', () => ({
  applyChatTemplateSnapshotWithReconciliation_ACU: h.templateCommit,
}));

vi.mock('../../src/service/template/chat-scope/chat-scope-template', () => ({
  getCurrentChatTemplateScopeState_ACU: () => h.scopeState,
  getGlobalTemplateSnapshotForCurrentProfile_ACU: () => h.template,
}));

vi.mock('../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => {
    if (h.zeroLayerActive) throw new Error('零层单楼已激活');
    return null;
  },
}));

vi.mock('../../src/data/repositories/chat-message-data-repo', () => ({
  readIsolatedTagData_ACU: () => null,
}));

vi.mock('../../src/service/ai/api-call', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/api-call')>();
  return {
    ...actual,
    callAIWithResolvedPreset_ACU: h.callAi,
  };
});

vi.mock('../../src/service/table/table-update-commit', () => ({
  runTableUpdateCommit_ACU: h.tableCommit,
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: h.reloadStorage,
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  updateReadableLorebookEntry_ACU: h.updateLorebook,
}));

vi.mock('../../src/shared/notice-hub', () => ({
  beginNoticeTask_ACU: (_feature: string, options?: any) => {
    if (options?.detail) h.noticeUpdates.push(options.detail);
    return {
      id: 'task-test',
      ended: false,
      update: (detail: string) => {
        h.noticeUpdates.push(detail);
      },
      setAction: vi.fn(),
      end: (outcome?: any) => {
        h.noticeEnded.push(outcome);
      },
    };
  },
}));

vi.mock('../../src/service/fill-mode/fill-mode-preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/fill-mode/fill-mode-preferences')>();
  return {
    ...actual,
    getClassicRecentChronicleRows_ACU: () => h.recentLimit,
  };
});

import type { Sheet_ACU, TableDataObject_ACU } from '../../src/shared/models/table-data';
import { HYBRID_ALGO_MODE_SCOPED_FIELD_ACU } from '../../src/shared/models/hybrid-algo-mode-model';
import { reconcileChatTemplate_ACU } from '../../src/service/template/chat-template-reconciler';
import { countVisibleChronicleRows_ACU, getCurrentFlightModeState_ACU } from '../../src/service/flight-mode/flight-mode-state';
import {
  buildClassicBigSummaryMessages_ACU,
  buildRecallTagBackfillMessages_ACU,
  generateClassicBigSummaryBackfill_ACU,
  generateHybridAlgoRecallTagsBackfill_ACU,
  inspectClassicBackfillNeed_ACU,
  inspectHybridAlgoBackfillNeed_ACU,
  isValidRecallTagValue_ACU,
  planClassicBigSummaryBatches_ACU,
  planRecallTagBackfillBatches_ACU,
  resolveBackfillApiPreset_ACU,
  resolveBackfillStreamingEnabled_ACU,
  runWithBoundedConcurrency_ACU,
  type CompactChronicleBackfillRow_ACU,
} from '../../src/service/fill-mode/fill-mode-backfill';
import { setCurrentChatFillMode_ACU } from '../../src/service/fill-mode/fill-mode-chat-switch';

function makeChronicleRow(i: number, recallTag?: string | null, textOverride?: string): Array<string | null> {
  const base: Array<string | null> = [
    String(i),
    `第${i}天`,
    `地点${i}`,
    textOverride ?? `纪要正文第${i}条：主角林建国在地点${i}发现线索。`,
    `事件概览${i}`,
    `AM${String(i).padStart(4, '0')}`,
  ];
  if (recallTag !== undefined) base.push(recallTag);
  return base;
}

function buildBaseTemplate(withDDL = true): TableDataObject_ACU {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_ji_yao_biao: {
      uid: 'sheet_ji_yao_biao',
      name: '纪要表',
      content: [['row_id', '时间跨度', '地点', '纪要', '概览', '编码索引']],
      sourceData: {
        note: '轮次日志。',
        initNode: '初始化记录。',
        deleteNode: '禁止删除。',
        updateNode: '禁止操作。',
        insertNode: '每轮插入一条纪要记录。',
        ...(withDDL
          ? {
            ddl: `CREATE TABLE sheet_ji_yao_biao ( -- 纪要表
  row_id INTEGER PRIMARY KEY, -- 行号
  time_span TEXT NOT NULL, -- 时间跨度
  location TEXT NOT NULL, -- 地点
  chronicle_text TEXT NOT NULL, -- 纪要
  summary TEXT, -- 概览
  code_index TEXT NOT NULL UNIQUE -- 编码索引
);`,
          }
          : {}),
      },
      updateConfig: { uiSentinel: -1, contextDepth: 3, updateFrequency: 1, batchSize: 1, skipFloors: 0 },
      exportConfig: {
        enabled: true,
        splitByRow: false,
        entryName: '纪要',
        entryType: 'keyword',
        keywords: '编码索引',
        preventRecursion: true,
        injectionTemplate: '<记忆回溯>\n$1\n</记忆回溯>',
        extraIndexEnabled: true,
        extraIndexEntryName: '纪要索引',
        extraIndexColumns: ['概览', '编码索引'],
        extraIndexColumnModes: { 概览: 'index_only', 编码索引: 'both' },
        extraIndexInjectionTemplate: '<概览>\n$1\n</概览>',
        entryPlacement: { position: 'at_depth_as_system', depth: 999, order: 10000 },
        extraIndexPlacement: { position: 'at_depth_as_system', depth: 1000, order: 10010 },
        fixedEntryPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99987 },
        fixedIndexPlacement: { position: 'at_depth_as_system', depth: 9999, order: 99988 },
      },
      orderNo: 1,
    } as Sheet_ACU,
    sheet_jue_se_biao: {
      uid: 'sheet_jue_se_biao',
      name: '角色表',
      content: [
        ['row_id', '姓名', '秘密'],
        ['1', '其他表角色_NEVER_LEAK_OTHER_SHEET', '世界书机密_NEVER_LEAK_WORLDBOOK'],
      ],
      sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '', insertNode: '' },
      updateConfig: { uiSentinel: -1, contextDepth: 3, updateFrequency: 1, batchSize: 1, skipFloors: 0 },
      exportConfig: { enabled: true } as any,
      orderNo: 2,
    } as Sheet_ACU,
  };
}

function setupRuntime(options: { storageMode?: 'native' | 'sqlite'; recentLimit?: number } = {}) {
  h.storageMode = options.storageMode ?? 'sqlite';
  h.settings.storageMode = h.storageMode;
  h.settings.tableApiPreset = 'db-preset';
  h.settings.tableApiPresetOverridesByName = {};
  h.recentLimit = options.recentLimit ?? 15;
  h.zeroLayerActive = false;
  h.container = null;
  h.scopeState = null;
  h.isolationKey = '';
  h.noticeUpdates = [];
  h.noticeEnded = [];

  const tpl = buildBaseTemplate(h.storageMode === 'sqlite');
  h.template = { templateStr: JSON.stringify(tpl), presetName: '默认预设' };
  h.tableData = JSON.parse(JSON.stringify(tpl));

  h.strictSave.mockReset().mockResolvedValue(undefined);
  h.reloadStorage.mockReset().mockResolvedValue({ ok: true, degraded: false });
  h.updateLorebook.mockReset().mockResolvedValue(undefined);
  h.callAi.mockReset();
  h.setLock.mockReset();
  h.deleteLock.mockReset();

  h.templateCommit.mockReset().mockImplementation(async (nextTemplate: any, opts?: any) => {
    h.scopeState = { templateStr: JSON.stringify(nextTemplate), presetName: opts?.presetName || '默认预设' };
    const plan = await reconcileChatTemplate_ACU({
      baselineData: h.tableData,
      templateData: nextTemplate,
      destructiveChangeConfirmed: opts?.destructiveChangeConfirmed === true,
      hardDeleteMissingSheets: opts?.hardDeleteMissingSheets === true,
      storageMode: h.storageMode,
    });
    if (plan.blockers.length > 0) return { saved: false, blockers: plan.blockers };
    h.tableData = plan.candidateData;
    return { saved: true, mode: 'v2_commit' };
  });

  h.tableCommit.mockReset().mockImplementation(async (_opts: any, apply: any) => {
    const workingData = JSON.parse(JSON.stringify(h.tableData));
    const applied = await apply({ workingData, transactionContext: {} });
    if (!applied?.success || !applied?.tableData) {
      return { success: false, error: applied?.error || 'apply failed' };
    }
    const staged = applied.persist?.beforePersist ? await applied.persist.beforePersist(applied.tableData) : undefined;
    try {
      h.tableData = JSON.parse(JSON.stringify(applied.tableData));
      return { success: true, saved: true, value: applied.value, tableData: h.tableData };
    } catch (error: any) {
      if (staged?.rollback) await staged.rollback();
      return { success: false, error: String(error?.message || error) };
    }
  });
}

beforeEach(() => {
  setupRuntime({ storageMode: 'sqlite', recentLimit: 15 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fill-mode-backfill 纯逻辑：分批、并发池、预设解析与零上下文约束', () => {
  it('planRecallTagBackfillBatches_ACU 遵循最多 10 行、4500 字符上限，且单行超长单独成批', () => {
    const rows: CompactChronicleBackfillRow_ACU[] = [
      ...Array.from({ length: 12 }, (_, idx) => ({
        rowIndex: idx + 1,
        rowId: String(idx + 1),
        timeSpan: '第1天',
        location: '营地',
        summary: '短概要',
        chronicleText: 'A'.repeat(200),
        keyDialogue: '',
        rawRecallTags: '',
      })),
      {
        rowIndex: 13,
        rowId: '13',
        timeSpan: '第13天',
        location: '废墟',
        summary: '超长单行',
        chronicleText: 'B'.repeat(5000),
        keyDialogue: '',
        rawRecallTags: '',
      },
      {
        rowIndex: 14,
        rowId: '14',
        timeSpan: '第14天',
        location: '北门',
        summary: '后续行',
        chronicleText: 'C'.repeat(200),
        keyDialogue: '',
        rawRecallTags: '',
      },
    ];

    const batches = planRecallTagBackfillBatches_ACU(rows);
    expect(batches.map((b) => b.map((r) => r.rowId))).toEqual([
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
      ['11', '12'],
      ['13'],
      ['14'],
    ]);
  });

  it('planClassicBigSummaryBatches_ACU 按 clamp(recentLimit, 5, 25) 顺序分块', () => {
    const overflow = Array.from({ length: 22 }, (_, i) => ({
      rowIndex: i + 1,
      rowId: String(i + 1),
      timeSpan: `第${i + 1}天`,
      location: '城镇',
      summary: `概览${i + 1}`,
      chronicleText: `内容${i + 1}`,
      keyDialogue: '',
      rawRecallTags: '',
    }));

    expect(planClassicBigSummaryBatches_ACU(overflow, 10).map((b) => b.length)).toEqual([10, 10, 2]);
    expect(planClassicBigSummaryBatches_ACU(overflow, 2).map((b) => b.length)).toEqual([5, 5, 5, 5, 2]);
    expect(planClassicBigSummaryBatches_ACU(overflow, 50).map((b) => b.length)).toEqual([22]);
  });

  it('runWithBoundedConcurrency_ACU 严格限制最大并发、保持输入顺序，并在致命失败时阻止派发后续未开始任务', async () => {
    let active = 0;
    let peak = 0;
    const delays = [40, 10, 30, 5, 20];
    const ordered = await runWithBoundedConcurrency_ACU(delays, 3, async (ms, idx) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, ms));
      active -= 1;
      return `batch-${idx}`;
    });

    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(ordered).toEqual(['batch-0', 'batch-1', 'batch-2', 'batch-3', 'batch-4']);

    // 失败时立即停止派发后续未开始任务
    const started: number[] = [];
    await expect(
      runWithBoundedConcurrency_ACU([0, 1, 2, 3, 4], 2, async (item) => {
        started.push(item);
        if (item === 0) throw new Error('boom');
        await new Promise((r) => setTimeout(r, 25));
        return item;
      }),
    ).rejects.toThrow('boom');
    expect(started.length).toBeLessThan(5);
  });

  it('resolveBackfillApiPreset_ACU 优先使用按表名覆盖预设，否则回退 tableApiPreset', () => {
    expect(resolveBackfillApiPreset_ACU(['大总结', '纪要表']).apiConfig.model).toBe('db-model');

    h.settings.tableApiPresetOverridesByName = { 大总结: 'summary-override-preset' };
    expect(resolveBackfillApiPreset_ACU(['大总结', '纪要表']).apiConfig.model).toBe('summary-model');
    expect(resolveBackfillApiPreset_ACU(['纪要表']).apiConfig.model).toBe('db-model');
  });

  it('resolveBackfillApiPreset_ACU 指定不存在的预设时 fail-closed 明确报错', () => {
    h.settings.tableApiPreset = 'deleted-db-preset';
    expect(() => resolveBackfillApiPreset_ACU(['纪要表'])).toThrow(/deleted-db-preset/);

    h.settings.tableApiPreset = 'db-preset';
    h.settings.tableApiPresetOverridesByName = { 大总结: 'missing-override-preset' };
    expect(() => resolveBackfillApiPreset_ACU(['大总结', '纪要表'])).toThrow(/missing-override-preset/);
  });

  it('补充填表提示词严格仅包含纪要表紧凑行数据，绝不携带聊天上下文、用户输入、世界书或其他业务表', () => {
    h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(1));
    const hybridInspect = inspectHybridAlgoBackfillNeed_ACU(h.tableData)!;
    const recallMessages = buildRecallTagBackfillMessages_ACU(hybridInspect.batches[0]);
    const recallJoined = JSON.stringify(recallMessages);

    expect(recallJoined).toContain('林建国');
    expect(recallJoined).not.toContain('NEVER_LEAK_USER_INPUT');
    expect(recallJoined).not.toContain('NEVER_LEAK_CHAT_CONTEXT');
    expect(recallJoined).not.toContain('NEVER_LEAK_OTHER_SHEET');
    expect(recallJoined).not.toContain('NEVER_LEAK_WORLDBOOK');

    // 系统提示词显式强调 recall_tags 为必填项，严禁留空/省略/占位符
    const recallSystemPrompt = recallMessages[0].content;
    expect(recallSystemPrompt).toContain('【必填】');
    expect(recallSystemPrompt).toContain('严禁留空、省略、写 null 或整栏只填「无」「-」「暂无」等占位符');
    expect(recallSystemPrompt).toContain('仅当本行确实无伏笔时该段填「伏笔:无」');

    const classicMessages = buildClassicBigSummaryMessages_ACU(hybridInspect.batches[0], 0, 1);
    const classicJoined = JSON.stringify(classicMessages);
    expect(classicJoined).toContain('林建国');
    expect(classicJoined).not.toContain('NEVER_LEAK_USER_INPUT');
    expect(classicJoined).not.toContain('NEVER_LEAK_CHAT_CONTEXT');
    expect(classicJoined).not.toContain('NEVER_LEAK_OTHER_SHEET');
    expect(classicJoined).not.toContain('NEVER_LEAK_WORLDBOOK');
  });

  it('召回标签局部重试：首次漏行/格式非法时仅针对缺失行缩小批量重试，并记录进度通知', async () => {
    for (let i = 1; i <= 6; i += 1) {
      h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(i));
    }
    const inspection = inspectHybridAlgoBackfillNeed_ACU(h.tableData)!;
    expect(inspection.missingRows).toHaveLength(6);

    const requestedRowIdBatches: string[][] = [];
    let attempt = 0;
    const result = await generateHybridAlgoRecallTagsBackfill_ACU(inspection, {
      callAi: async (messages) => {
        attempt += 1;
        const payload = JSON.parse(messages[1].content);
        const ids = payload.rows.map((r: any) => String(r.row_id));
        requestedRowIdBatches.push(ids);

        // 第 1 次仅返回 row 1 的合法标签，row 2 返回非法自由文本，row 3..6 缺失
        if (attempt === 1) {
          return JSON.stringify({
            items: [
              { row_id: '1', recall_tags: '实体:林建国[主],地点1 | 概念:探索线索 | 重要度:high | 伏笔:无' },
              { row_id: '2', recall_tags: '这是一段没有结构化的废话' },
            ],
          });
        }
        // 后续重试针对缺失的 5 行被自动拆半（3 + 2），全部返回合法结构化标签
        return JSON.stringify({
          items: ids.map((id: string) => ({
            row_id: id,
            recall_tags: `实体:林建国[主],地点${id} | 概念:线索追踪 | 重要度:normal | 伏笔:无`,
          })),
        });
      },
    });

    expect(requestedRowIdBatches).toEqual([
      ['1', '2', '3', '4', '5', '6'],
      ['2', '3', '4'],
      ['5', '6'],
    ]);
    expect(result.filledCount).toBe(6);
    for (let i = 1; i <= 6; i += 1) {
      expect(isValidRecallTagValue_ACU(result.tagsByRowId.get(String(i)))).toBe(true);
    }
    expect(h.noticeUpdates.some((msg) => msg.includes('已完成 1/1 批'))).toBe(true);
    expect(h.noticeEnded).toHaveLength(1);
    expect(h.noticeEnded[0].kind).toBe('success');
  });

  it('默认补充填表 AI 调用器跟随 settings_ACU.streamingEnabled，不再硬编码 streaming: false', async () => {
    h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(1));
    const inspection = inspectHybridAlgoBackfillNeed_ACU(h.tableData)!;

    h.settings.streamingEnabled = true;
    expect(resolveBackfillStreamingEnabled_ACU()).toBe(true);
    h.callAi.mockResolvedValueOnce(JSON.stringify({
      items: [{ row_id: '1', recall_tags: '实体:林建国[主],地点1 | 概念:线索追踪 | 重要度:high | 伏笔:无' }],
    }));

    const resStream = await generateHybridAlgoRecallTagsBackfill_ACU(inspection);
    expect(resStream.filledCount).toBe(1);
    expect(h.callAi).toHaveBeenCalledTimes(1);
    expect(h.callAi.mock.calls[0][4]).toEqual({ streaming: true });

    h.callAi.mockClear();
    h.settings.streamingEnabled = false;
    expect(resolveBackfillStreamingEnabled_ACU()).toBe(false);
    h.callAi.mockResolvedValueOnce(JSON.stringify({
      items: [{ row_id: '1', recall_tags: '实体:林建国[主],地点1 | 概念:线索追踪 | 重要度:high | 伏笔:无' }],
    }));

    const resNonStream = await generateHybridAlgoRecallTagsBackfill_ACU(inspection);
    expect(resNonStream.filledCount).toBe(1);
    expect(h.callAi).toHaveBeenCalledTimes(1);
    expect(h.callAi.mock.calls[0][4]).toEqual({ streaming: false });
  });

  it('经典大总结并发生成严格按 batchIndex 升序组装，且单批失败自动重试', async () => {
    h.recentLimit = 5;
    for (let i = 1; i <= 15; i += 1) {
      h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(i));
    }
    const inspection = inspectClassicBackfillNeed_ACU(h.tableData, 5)!;
    expect(inspection.overflowRows).toHaveLength(10);
    expect(inspection.batches).toHaveLength(2);

    let batch1Attempts = 0;
    const result = await generateClassicBigSummaryBackfill_ACU(inspection, {
      concurrency: 2,
      callAi: async (messages) => {
        const payload = JSON.parse(messages[1].content);
        if (payload.stage === '1/2') {
          await new Promise((r) => setTimeout(r, 35));
          return '第一阶段大总结（行1~5）';
        }
        batch1Attempts += 1;
        if (batch1Attempts === 1) throw new Error('临时网络抖动');
        return '第二阶段大总结（行6~10）';
      },
    });

    expect(batch1Attempts).toBe(2);
    expect(result.summaries).toEqual(['第一阶段大总结（行1~5）', '第二阶段大总结（行6~10）']);
    expect(result.overflowRowIds).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(h.noticeEnded[0].kind).toBe('success');
  });
});

describe('五模式互切确认门控、失败零污染与完整持久化', () => {
  it('vector -> hybrid_algo：无确认拦截、LLM 失败零污染、确认成功后落盘 + SQLite 重载 + 世界书同步', async () => {
    await expect(setCurrentChatFillMode_ACU('vector')).resolves.toEqual({ ok: true, mode: 'vector', changed: true });
    h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(1), makeChronicleRow(2));

    // 1) 未确认：返回 backfill_confirmation_required，零变更
    const needConfirm = await setCurrentChatFillMode_ACU('hybrid_algo');
    expect(needConfirm).toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode: 'vector',
      targetMode: 'hybrid_algo',
      backfillInfo: {
        kind: 'hybrid_algo_recall_tags',
        missingCount: 2,
        totalChronicleRows: 2,
        batchCount: 1,
        concurrency: 1,
      },
    });
    expect(h.templateCommit).not.toHaveBeenCalled();
    expect(h.tableCommit).not.toHaveBeenCalled();

    // 2) 确认后但 LLM 连续失败：返回 backfill_failed，模式/模板/表格零污染
    const snapshotBeforeFail = JSON.stringify(h.tableData);
    const failed = await setCurrentChatFillMode_ACU('hybrid_algo', {
      confirmBackfill: true,
      backfillCallAi: async () => {
        throw new Error('上游 API 502');
      },
    });
    expect(failed).toMatchObject({
      ok: false,
      reason: 'backfill_failed',
      currentMode: 'vector',
      targetMode: 'hybrid_algo',
      error: expect.stringContaining('上游 API 502'),
    });
    expect(h.templateCommit).not.toHaveBeenCalled();
    expect(h.tableCommit).not.toHaveBeenCalled();
    expect(h.container.fillModeByIsolationKey[''].mode).toBe('vector');
    expect(JSON.stringify(h.tableData)).toBe(snapshotBeforeFail);

    // 3) 确认后 LLM 成功：执行模板加列 + 召回标签落盘 + SQLite 重载 + 世界书刷新
    const succeeded = await setCurrentChatFillMode_ACU('hybrid_algo', {
      confirmBackfill: true,
      backfillCallAi: async (messages) => {
        const { rows } = JSON.parse(messages[1].content);
        return JSON.stringify({
          items: rows.map((r: any) => ({
            row_id: r.row_id,
            recall_tags: `实体:林建国[主],地点${r.row_id} | 概念:线索探索 | 重要度:high | 伏笔:无`,
          })),
        });
      },
    });

    expect(succeeded).toEqual({ ok: true, mode: 'hybrid_algo', changed: true });
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(true);
    expect(h.tableCommit).toHaveBeenCalledTimes(1);
    expect(h.reloadStorage).toHaveBeenCalledTimes(1);
    expect(h.updateLorebook).toHaveBeenCalledWith(true);

    const sheet = h.tableData.sheet_ji_yao_biao as Sheet_ACU;
    const tagCol = sheet.content[0].indexOf('召回标签');
    expect(tagCol).toBeGreaterThan(0);
    expect(sheet.content[1][tagCol]).toContain('地点1');
    expect(sheet.content[2][tagCol]).toContain('地点2');
  });

  it('hybrid_algo -> llm -> 新增 1 条无标签纪要 -> hybrid_algo：只对新增缺失行调用 LLM，历史隐藏列标签完整复用', async () => {
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toEqual({ ok: true, mode: 'hybrid_algo', changed: true });
    h.tableData.sheet_ji_yao_biao.content.push(
      makeChronicleRow(1, '实体:林建国[主],地点1 | 概念:开局线索 | 重要度:high | 伏笔:密室钥匙'),
      makeChronicleRow(2, '实体:林建国[主],地点2 | 概念:探索推进 | 重要度:normal | 伏笔:无'),
    );

    // 切出到 llm：召回标签列被隐藏但历史值完整保留在 sheet.content 中
    await expect(setCurrentChatFillMode_ACU('llm', { confirmIrreversibleChange: true })).resolves.toEqual({
      ok: true,
      mode: 'llm',
      changed: true,
    });
    expect(h.tableData.sheet_ji_yao_biao.sourceData.hiddenPhysicalColumns).toContain('recall_tags');

    // 在 llm 模式下新增第 3 条没有召回标签的纪要
    const tagColIdx = h.tableData.sheet_ji_yao_biao.content[0].indexOf('召回标签');
    const row3 = makeChronicleRow(3);
    while (row3.length <= tagColIdx) row3.push(null);
    h.tableData.sheet_ji_yao_biao.content.push(row3);

    // 切回 hybrid_algo：仅检测到 1 条缺失行（row 3）
    const check = await setCurrentChatFillMode_ACU('hybrid_algo');
    expect(check).toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      backfillInfo: {
        kind: 'hybrid_algo_recall_tags',
        missingCount: 1,
        totalChronicleRows: 3,
      },
    });

    const sentRowIds: string[] = [];
    const switched = await setCurrentChatFillMode_ACU('hybrid_algo', {
      confirmBackfill: true,
      backfillCallAi: async (messages) => {
        const { rows } = JSON.parse(messages[1].content);
        sentRowIds.push(...rows.map((r: any) => String(r.row_id)));
        return JSON.stringify({
          items: [{ row_id: '3', recall_tags: '实体:林建国[主],地点3 | 概念:新线索 | 重要度:high | 伏笔:无' }],
        });
      },
    });
    expect(switched).toEqual({ ok: true, mode: 'hybrid_algo', changed: true });
    expect(sentRowIds).toEqual(['3']);
    const restoredTagCol = h.tableData.sheet_ji_yao_biao.content[0].indexOf('召回标签');
    expect(h.tableData.sheet_ji_yao_biao.content[1][restoredTagCol]).toContain('密室钥匙');
    expect(h.tableData.sheet_ji_yao_biao.content[3][restoredTagCol]).toContain('新线索');
  });

  it('llm -> classic：纪要未超限直接切换；超限时弹窗确认、生成大总结并隐藏较早旧纪要使可见行 <= recentLimit', async () => {
    h.recentLimit = 5;
    await expect(setCurrentChatFillMode_ACU('llm')).resolves.toMatchObject({ ok: true, mode: 'llm' });

    // 1) 恰好 5 条（<= recentLimit）：无需 LLM 直接切换
    for (let i = 1; i <= 5; i += 1) h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(i));
    const aiSpy = vi.fn();
    await expect(setCurrentChatFillMode_ACU('classic', { backfillCallAi: aiSpy })).resolves.toEqual({
      ok: true,
      mode: 'classic',
      changed: true,
    });
    expect(aiSpy).not.toHaveBeenCalled();

    // 切回 llm 并追加到 12 条（超出 recentLimit=5，较早 7 条需要大总结，分 2 批：5 + 2）
    await expect(setCurrentChatFillMode_ACU('llm', { confirmIrreversibleChange: true })).resolves.toEqual({
      ok: true,
      mode: 'llm',
      changed: true,
    });
    for (let i = 6; i <= 12; i += 1) h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(i));

    // 2) 未确认：返回 backfill_confirmation_required
    const gated = await setCurrentChatFillMode_ACU('classic');
    expect(gated).toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode: 'llm',
      targetMode: 'classic',
      backfillInfo: {
        kind: 'classic_big_summary',
        missingCount: 7,
        totalChronicleRows: 12,
        recentLimit: 5,
        batchCount: 2,
        concurrency: 2,
      },
    });

    // 3) 确认后 LLM 失败：零污染（classic 仍关闭、大总结表未创建）
    const failed = await setCurrentChatFillMode_ACU('classic', {
      confirmBackfill: true,
      backfillCallAi: async () => {
        throw new Error('模型额度不足');
      },
    });
    expect(failed).toMatchObject({
      ok: false,
      reason: 'backfill_failed',
      currentMode: 'llm',
      targetMode: 'classic',
    });
    expect(getCurrentFlightModeState_ACU().enabled).toBe(false);
    expect(Object.values(h.tableData).some((s: any) => s?.name === '大总结')).toBe(false);

    // 4) 确认后 LLM 成功：按时间顺序写入 2 行大总结，hiddenRowIds 包含 1..7，可见纪要恰好 5 条
    const ok = await setCurrentChatFillMode_ACU('classic', {
      confirmBackfill: true,
      backfillCallAi: async (messages) => {
        const { stage } = JSON.parse(messages[1].content);
        return `阶段${stage}大总结正文`;
      },
    });
    expect(ok).toEqual({ ok: true, mode: 'classic', changed: true });

    const flightState = getCurrentFlightModeState_ACU();
    expect(flightState.enabled).toBe(true);
    expect(flightState.hiddenRowIds).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(countVisibleChronicleRows_ACU(h.tableData)).toBe(5);

    const bigSummarySheet = h.tableData[flightState.bigSummarySheetKey] as Sheet_ACU;
    expect(bigSummarySheet).toBeDefined();
    expect(bigSummarySheet.content).toEqual([
      ['row_id', '总结'],
      ['1', '阶段1/2大总结正文'],
      ['2', '阶段2/2大总结正文'],
    ]);
    expect(h.reloadStorage).toHaveBeenCalled();
    expect(h.updateLorebook).toHaveBeenCalledWith(true);
  });

  it('classic <-> hybrid_algo 互切：含 hiddenRowIds 全量检测、template_scope_changed 前置拦截不浪费 LLM、失败零污染', async () => {
    h.recentLimit = 5;
    // 先进入 classic 并设置 6 条纪要（其中 1..2 被 hiddenRowIds 隐藏）
    await expect(setCurrentChatFillMode_ACU('classic')).resolves.toMatchObject({ ok: true, mode: 'classic' });
    for (let i = 1; i <= 6; i += 1) h.tableData.sheet_ji_yao_biao.content.push(makeChronicleRow(i));
    h.container.flightModeByIsolationKey[''].hiddenRowIds = ['1', '2'];

    // 1) classic -> hybrid_algo 先触发切出确认
    await expect(setCurrentChatFillMode_ACU('hybrid_algo')).resolves.toMatchObject({
      ok: false,
      reason: 'irreversible_confirmation_required',
      currentMode: 'classic',
    });

    // 2) 确认切出后触发补充确认：注意 missingCount 必须为 6（包含被 hiddenRowIds 隐藏的 1、2 行！）
    await expect(
      setCurrentChatFillMode_ACU('hybrid_algo', { confirmIrreversibleChange: true }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      targetMode: 'hybrid_algo',
      backfillInfo: {
        kind: 'hybrid_algo_recall_tags',
        missingCount: 6,
        totalChronicleRows: 6,
      },
    });

    // 3) 若模板已修改且未确认 template_scope_changed，在跑 LLM 前就应拦截，绝不浪费 token
    const editedScope = JSON.parse(h.scopeState.templateStr);
    editedScope.sheet_ji_yao_biao.sourceData.note += '\n手动修改';
    h.scopeState = { templateStr: JSON.stringify(editedScope), presetName: '已修改' };
    const wastedAiSpy = vi.fn();
    await expect(
      setCurrentChatFillMode_ACU('hybrid_algo', {
        confirmIrreversibleChange: true,
        confirmBackfill: true,
        backfillCallAi: wastedAiSpy,
      }),
    ).resolves.toMatchObject({ ok: false, reason: 'template_scope_changed', currentMode: 'classic' });
    expect(wastedAiSpy).not.toHaveBeenCalled();

    // 4) 全部确认但 LLM 失败：classic 仍保持启用且 hiddenRowIds 完整无损
    const classicFail = await setCurrentChatFillMode_ACU('hybrid_algo', {
      confirmIrreversibleChange: true,
      confirmBackfill: true,
      confirmTemplateScopeChange: true,
      backfillCallAi: async () => {
        throw new Error('补充失败测试');
      },
    });
    expect(classicFail).toMatchObject({ ok: false, reason: 'backfill_failed', currentMode: 'classic' });
    expect(getCurrentFlightModeState_ACU().enabled).toBe(true);
    expect(getCurrentFlightModeState_ACU().hiddenRowIds).toEqual(['1', '2']);

    // 5) 全部确认且 LLM 成功：完成 classic -> hybrid_algo 切换，6 行全部写入召回标签
    const switchedToHybrid = await setCurrentChatFillMode_ACU('hybrid_algo', {
      confirmIrreversibleChange: true,
      confirmBackfill: true,
      confirmTemplateScopeChange: true,
      backfillCallAi: async (messages) => {
        const { rows } = JSON.parse(messages[1].content);
        return JSON.stringify({
          items: rows.map((r: any) => ({
            row_id: r.row_id,
            recall_tags: `实体:林建国[主],地点${r.row_id} | 概念:剧情推进 | 重要度:normal | 伏笔:无`,
          })),
        });
      },
    });
    expect(switchedToHybrid).toEqual({ ok: true, mode: 'hybrid_algo', changed: true });
    expect(getCurrentFlightModeState_ACU().enabled).toBe(false);
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(true);

    // 6) hybrid_algo -> classic（6 行 > recentLimit=5）：确认后完成大总结补充并隐藏第 1 行
    await expect(
      setCurrentChatFillMode_ACU('classic', { confirmIrreversibleChange: true }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode: 'hybrid_algo',
      targetMode: 'classic',
      backfillInfo: {
        kind: 'classic_big_summary',
        missingCount: 1,
        totalChronicleRows: 6,
        recentLimit: 5,
      },
    });

    const switchedBackToClassic = await setCurrentChatFillMode_ACU('classic', {
      confirmIrreversibleChange: true,
      confirmBackfill: true,
      backfillCallAi: async () => '首条历史纪要的大总结',
    });
    expect(switchedBackToClassic).toEqual({ ok: true, mode: 'classic', changed: true });
    expect(h.container[HYBRID_ALGO_MODE_SCOPED_FIELD_ACU][''].enabled).toBe(false);
    expect(getCurrentFlightModeState_ACU().enabled).toBe(true);
    expect(getCurrentFlightModeState_ACU().hiddenRowIds).toEqual(['1']);
    expect(countVisibleChronicleRows_ACU(h.tableData)).toBe(5);
  });
});
