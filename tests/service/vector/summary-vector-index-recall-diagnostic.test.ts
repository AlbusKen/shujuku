import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [{ is_user: true, mes: 'latest user' } as any],
  chatFileIdentifier: 'chat-vec-1',
  isolationKey: 'iso-vec',
  config: {} as any,
  configValidation: { valid: true, errors: [] as string[] },
  vectorPlan: {
    kind: 'vector',
    overrides: { topK: 2, minScore: 0.1, candidateLimit: 10 },
    rerankRequired: false,
  } as any,
  rows: [] as any[],
  chunks: [] as any[],
  preparedRows: [] as any[],
  summaryTable: { summaryKey: 'sheet_summary', table: { name: '纪要', exportConfig: { entryType: 'keyword' } } } as any,
  mirrorStatus: 'ok' as string,
  hasLegacy: false,
  createEmbeddings: vi.fn(),
  createRerankScores: vi.fn(),
  applyBlueLights: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));
vi.mock('../../../src/shared/takeover-control', () => ({
  isTakeoverEnabled_ACU: () => true,
  captureTakeoverLease_ACU: () => ({ assertActive: () => undefined }),
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHostStrict_ACU: vi.fn(),
}));
vi.mock('../../../src/data/gateways/vector-embedding-gateway', () => ({
  createEmbeddings_ACU: (...args: any[]) => h.createEmbeddings(...args),
}));
vi.mock('../../../src/data/gateways/vector-rerank-gateway', () => ({
  createRerankScores_ACU: (...args: any[]) => h.createRerankScores(...args),
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() {
    return h.chatFileIdentifier;
  },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));
vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentWorldbookConfig_ACU: () => ({ zeroTkOccupyMode: false, summaryVectorMirrorEnabled: true }),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => true,
  getVectorPipelinePlanForCurrentChat_ACU: () => h.vectorPlan,
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  getInjectionTargetLorebook_ACU: async () => 'book',
  getIsolationPrefix_ACU: () => '',
}));
vi.mock('../../../src/service/worldbook/chronicle-blue-light', () => ({
  applyChronicleTableBlueLights_ACU: (...args: any[]) => h.applyBlueLights(...args),
}));
vi.mock('../../../src/service/worldbook/worldbook-service', () => ({
  isWorldbookApiAvailable_ACU: () => true,
  getLorebookEntries_ACU: async () => [],
  setLorebookEntries_ACU: vi.fn(),
  createLorebookEntries_ACU: vi.fn(),
}));
vi.mock('../../../src/service/vector/vector-memory-config', () => ({
  getEffectiveSummaryVectorIndexConfig_ACU: () => h.config,
  validateSummaryVectorIndexConfig_ACU: () => h.configValidation,
}));
vi.mock('../../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: () => h.summaryTable,
  buildPreparedRows_ACU: () => ({ rows: h.preparedRows, skippedRowCount: 0, error: '' }),
  resolveColumnIndexByAliases_ACU: () => -1,
  SUMMARY_TIME_SPAN_COLUMN_ALIASES_ACU: ['时间跨度'],
  SUMMARY_LOCATION_COLUMN_ALIASES_ACU: ['地点'],
  SUMMARY_SUMMARY_COLUMN_ALIASES_ACU: ['概要'],
  SUMMARY_INDEX_CODE_COLUMN_ALIASES_ACU: ['编码索引'],
  SUMMARY_CHRONICLE_COLUMN_ALIASES_ACU: ['纪要正文'],
}));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  enqueueSummaryVectorIndexFlush_ACU: vi.fn(async () => undefined),
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-rebuild', () => ({
  chatHasLegacySummaryVectorFields_ACU: () => h.hasLegacy,
  rebuildSummaryVectorMirror_ACU: vi.fn(async () => ({ success: false, skipped: true })),
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-resolver', () => ({
  resolveSummaryVectorMirrorHead_ACU: async () => ({
    status: h.mirrorStatus,
    sourceTableKey: 'sheet_summary',
    checkpointMessageIndex: 0,
    checkpoint: { embedding: { model: 'embed-m', dimension: 2 } },
    head: new Map((h.rows || []).map((row: any) => [row.rowId, [{ packHash: `p-${row.rowKey}`, chunkIndex: 0 }]])),
    vectorRevision: 'rev-diag-1',
    packRefs: (h.rows || []).map((row: any) => ({
      packHash: `p-${row.rowKey}`,
      path: `path-${row.rowKey}`,
      chunkCount: 1,
      byteLength: 1,
    })),
    appliedDeltaEntryIds: [],
    appliedTableEntryIds: [],
    stale: false,
    chainConflict: false,
    diagnostics: [],
  }),
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-storage', () => ({
  loadSummaryVectorMirrorManifest_ACU: async () => ({
    schema: 'summary_vector_mirror_manifest',
    version: 1,
    sourceTableKey: 'sheet_summary',
    rows: [],
  }),
  loadSummaryVectorMirrorPack_ACU: async (ref: any) => {
    const chunk = (h.chunks || []).find((item: any) => `p-${item.rowKey}` === ref.packHash);
    if (!chunk) return null;
    return {
      schema: 'content_addressed_vector_pack',
      chunks: [{ text: chunk.text, vector: JSON.stringify(Array.from(chunk.vector || [])), textHash: chunk.textHash }],
    };
  },
  decodeSummaryVectorMirrorVector_ACU: (raw: string) => new Float32Array(JSON.parse(raw)),
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-writer', () => ({
  buildCurrentSummaryVectorEmbeddingIdentity_ACU: () => ({ model: 'embed-m', dimension: 2 }),
}));

import {
  clearLastVectorTableRecallDiagnostic_ACU,
  getLastVectorTableRecallDiagnostic_ACU,
  processSummaryVectorIndexBeforeGeneration_ACU,
  setLastVectorTableRecallDiagnostic_ACU,
  subscribeVectorTableRecallDiagnostic_ACU,
} from '../../../src/service/vector/summary-vector-index-runtime';

function seedThreeRowsFixture(): void {
  const prepared = [
    {
      rowKey: 'rk-1',
      rowId: 'r-1',
      rowOrder: 1,
      timeSpan: 'Day 1',
      location: '码头',
      summary: '码头拾获铜钥匙',
      indexCode: 'AM0001',
      chronicleText: '主角在旧码头拾获刻字铜钥匙。',
      vectorSourceText: '旧码头 铜钥匙',
    },
    {
      rowKey: 'rk-2',
      rowId: 'r-2',
      rowOrder: 2,
      timeSpan: 'Day 2',
      location: '诊所',
      summary: '诊所核对药箱',
      indexCode: 'AM0002',
      chronicleText: '林默在诊所核对备用药箱。',
      vectorSourceText: '诊所 药箱',
    },
    {
      rowKey: 'rk-3',
      rowId: 'r-3',
      rowOrder: 3,
      timeSpan: 'Day 3',
      location: '茶馆',
      summary: '茶馆会面',
      indexCode: 'AM0003',
      chronicleText: '二人在茶馆碰头。',
      vectorSourceText: '茶馆 会面',
    },
  ];
  h.preparedRows = prepared;
  h.rows = prepared.map((row) => ({ ...row, chunkIds: [`${row.rowId}:0`] }));
  h.chunks = [
    { chunkId: 'r-1:0', rowKey: 'rk-1', rowOrder: 1, text: '旧码头 铜钥匙', vector: [1, 0], sequence: 0, textHash: 'h1' },
    { chunkId: 'r-2:0', rowKey: 'rk-2', rowOrder: 2, text: '诊所 药箱', vector: [0.8, 0.2], sequence: 0, textHash: 'h2' },
    { chunkId: 'r-3:0', rowKey: 'rk-3', rowOrder: 3, text: '茶馆 会面', vector: [0, 1], sequence: 0, textHash: 'h3' },
  ];
}

function seedPreviousGreenDiagnostic(): void {
  setLastVectorTableRecallDiagnostic_ACU({
    timestamp: Date.now() - 1000,
    belowThreshold: false,
    totalRowCount: 3,
    selectedCount: 1,
    blueLightCount: 1,
    elapsedMs: 120,
    queryText: '上一轮成功查询',
    chatFileIdentifier: 'chat-vec-1',
    isolationKey: 'iso-vec',
    selectedItems: [
      {
        rowId: 'r-1',
        indexCode: 'AM0001',
        timeSpan: 'Day 1',
        location: '码头',
        summary: '旧记录',
        chronicleText: '旧正文',
        score: 0.99,
        selectionReason: 'ranked',
      },
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.chatFileIdentifier = 'chat-vec-1';
  h.isolationKey = 'iso-vec';
  h.configValidation = { valid: true, errors: [] };
  h.config = {
    embeddingEndpoint: 'https://embed.example/v1/embeddings',
    embeddingApiKey: 'k',
    embeddingModel: 'embed-m',
    rerankEndpoint: '',
    rerankModel: '',
    topK: 2,
    summaryIndexKeywordMinRows: 2,
    summaryIndexMinScore: 0.1,
    summaryIndexCandidateLimit: 10,
    summaryIndexRecentFixedInjectCount: 0,
    summaryIndexHybridRetrievalEnabled: false,
    keywordGenerationEnabled: false,
  };
  h.vectorPlan = {
    kind: 'vector',
    overrides: { topK: 2, minScore: 0.1, candidateLimit: 10 },
    rerankRequired: false,
  };
  h.summaryTable = { summaryKey: 'sheet_summary', table: { name: '纪要', exportConfig: { entryType: 'keyword' } } };
  h.mirrorStatus = 'ok';
  h.hasLegacy = false;
  seedThreeRowsFixture();
  h.createEmbeddings.mockResolvedValue([{ index: 0, embedding: [1, 0] }]);
  h.applyBlueLights.mockResolvedValue(2);
  clearLastVectorTableRecallDiagnostic_ACU();
});

describe('summary-vector-index-runtime diagnostics & subscriptions', () => {
  it('命中排序写入向量诊断快照（含实时正文、分数与作用域），deduped 不覆写已有快照', async () => {
    const res = await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: '寻找铜钥匙线索',
      bypassDedupe: true,
    });

    expect(res).toMatchObject({ success: true, mode: 'vector', injectedCount: 2 });
    const snapshot = getLastVectorTableRecallDiagnostic_ACU();
    expect(snapshot).toMatchObject({
      belowThreshold: false,
      totalRowCount: 3,
      selectedCount: 2,
      blueLightCount: 2,
      queryText: '寻找铜钥匙线索',
      chatFileIdentifier: 'chat-vec-1',
      isolationKey: 'iso-vec',
    });
    expect(snapshot!.selectedItems.map((item) => item.indexCode)).toEqual(['AM0001', 'AM0002']);
    expect(snapshot!.selectedItems[0].chronicleText).toBe('主角在旧码头拾获刻字铜钥匙。');
    expect(snapshot!.selectedItems[0].score).toBeGreaterThan(0.9);
    expect(snapshot!.selectedItems[0].selectionReason).toBe('ranked');

    // 窗口内重复触发 deduped 不得覆写已有诊断快照
    const deduped = await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: '寻找铜钥匙线索',
    });
    expect(deduped).toEqual({ success: true, skipped: true, reason: 'deduped' });
    expect(getLastVectorTableRecallDiagnostic_ACU()?.selectedCount).toBe(2);
  });

  it('below_min_rows 成功全蓝灯写入 belowThreshold 快照；切蓝灯异常写入 error 快照且不残留旧项', async () => {
    h.preparedRows = h.preparedRows.slice(0, 1);
    h.applyBlueLights.mockResolvedValueOnce(1);

    const ok = await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: '行数不足全量保底',
      bypassDedupe: true,
    });
    expect(ok).toMatchObject({ skipped: true, reason: 'below_min_rows', injectedCount: 1 });
    expect(getLastVectorTableRecallDiagnostic_ACU()).toMatchObject({
      belowThreshold: true,
      totalRowCount: 1,
      selectedCount: 1,
      blueLightCount: 1,
      queryText: '行数不足全量保底',
    });
    expect(getLastVectorTableRecallDiagnostic_ACU()?.selectedItems[0].selectionReason).toBe('below_threshold_all');

    h.applyBlueLights.mockRejectedValueOnce(new Error('blue_light_permission_denied'));
    await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: '行数不足但切灯失败',
      bypassDedupe: true,
    });
    expect(getLastVectorTableRecallDiagnostic_ACU()).toMatchObject({
      belowThreshold: true,
      selectedCount: 0,
      blueLightCount: 0,
      queryText: '行数不足但切灯失败',
      error: 'blue_light_permission_denied',
      selectedItems: [],
    });
  });

  it.each([
    {
      name: 'invalid_config',
      setup: () => { h.configValidation = { valid: false, errors: ['缺少 embeddingEndpoint'] }; },
      expectedReason: 'invalid_config',
      expectedErrorSubstring: 'embeddingEndpoint',
    },
    {
      name: 'summary_table_not_found',
      setup: () => { h.summaryTable = null; },
      expectedReason: 'summary_table_not_found',
      expectedErrorSubstring: '未找到纪要表',
    },
    {
      name: 'no_mirror',
      setup: () => { h.mirrorStatus = 'no_mirror'; h.hasLegacy = false; },
      expectedReason: 'no_mirror',
      expectedErrorSubstring: '尚未建立向量索引',
    },
    {
      name: 'legacy_vector_scheme_rebuild_required',
      setup: () => { h.mirrorStatus = 'no_mirror'; h.hasLegacy = true; },
      expectedReason: 'legacy_vector_scheme_rebuild_required',
      expectedErrorSubstring: '旧版向量索引',
    },
    {
      name: 'embedding_identity_changed_rebuild_required',
      setup: () => { h.mirrorStatus = 'embedding_identity_changed'; },
      expectedReason: 'embedding_identity_changed_rebuild_required',
      expectedErrorSubstring: 'Embedding 模型或维度已变更',
    },
    {
      name: 'mirror_corrupt',
      setup: () => { h.mirrorStatus = 'corrupt'; },
      expectedReason: 'mirror_corrupt',
      expectedErrorSubstring: 'corrupt',
    },
  ])('向量表格早退分支 $name 覆写上一轮成功诊断为 error 快照', async ({ setup, expectedReason, expectedErrorSubstring }) => {
    seedPreviousGreenDiagnostic();
    expect(getLastVectorTableRecallDiagnostic_ACU()?.selectedCount).toBe(1);

    setup();
    const res = await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: `触发-${expectedReason}`,
      bypassDedupe: true,
    });

    expect(res).toMatchObject({ success: false, skipped: true, reason: expectedReason, mode: 'vector' });
    const snapshot = getLastVectorTableRecallDiagnostic_ACU();
    expect(snapshot).toMatchObject({
      belowThreshold: false,
      selectedCount: 0,
      blueLightCount: 0,
      queryText: `触发-${expectedReason}`,
      chatFileIdentifier: 'chat-vec-1',
      isolationKey: 'iso-vec',
      selectedItems: [],
    });
    expect(snapshot?.error).toContain(expectedErrorSubstring);
  });

  it('主成功路径切蓝灯抛出非 Abort 异常时写入 error 诊断并透传异常；AbortError 不覆写旧诊断', async () => {
    seedPreviousGreenDiagnostic();

    h.applyBlueLights.mockRejectedValueOnce(new Error('lorebook_locked'));
    await expect(
      processSummaryVectorIndexBeforeGeneration_ACU({
        userInput: '切蓝灯抛错',
        bypassDedupe: true,
      }),
    ).rejects.toThrow('lorebook_locked');

    expect(getLastVectorTableRecallDiagnostic_ACU()).toMatchObject({
      belowThreshold: false,
      totalRowCount: 3,
      selectedCount: 0,
      blueLightCount: 0,
      queryText: '切蓝灯抛错',
      chatFileIdentifier: 'chat-vec-1',
      isolationKey: 'iso-vec',
      error: 'lorebook_locked',
      selectedItems: [],
    });

    // AbortError 不得覆盖已有诊断
    seedPreviousGreenDiagnostic();
    h.applyBlueLights.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
    await expect(
      processSummaryVectorIndexBeforeGeneration_ACU({
        userInput: '切蓝灯中途取消',
        bypassDedupe: true,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(getLastVectorTableRecallDiagnostic_ACU()?.queryText).toBe('上一轮成功查询');
  });

  it('缺省 rowId 时按 rowKey / indexCode / 序号兜底为非空唯一标识，避免 key 碰撞', async () => {
    h.preparedRows = [
      {
        rowKey: '',
        rowId: '',
        rowOrder: 1,
        timeSpan: 'Day 1',
        location: '旧巷',
        summary: '第一条缺省行',
        indexCode: '',
        chronicleText: '正文一',
        vectorSourceText: '正文一',
      },
      {
        rowKey: '',
        rowId: '   ',
        rowOrder: 2,
        timeSpan: 'Day 2',
        location: '河畔',
        summary: '第二条缺省行',
        indexCode: 'AM0099',
        chronicleText: '正文二',
        vectorSourceText: '正文二',
      },
    ];
    h.vectorPlan = {
      kind: 'vector',
      overrides: { topK: 5, minScore: 0.1, candidateLimit: 10 },
      rerankRequired: false,
    };
    h.applyBlueLights.mockResolvedValueOnce(2);

    await processSummaryVectorIndexBeforeGeneration_ACU({
      userInput: '测试缺省 rowId 兜底',
      bypassDedupe: true,
    });

    const items = getLastVectorTableRecallDiagnostic_ACU()?.selectedItems ?? [];
    expect(items).toHaveLength(2);
    expect(items[0].rowId).toBe('row-1');
    expect(items[1].rowId).toBe('AM0099');
    expect(new Set(items.map((item) => item.rowId)).size).toBe(2);
  });

  it('订阅观察者异常隔离、深拷贝保护与清空通知', () => {
    const events: string[] = [];
    const unsubBad = subscribeVectorTableRecallDiagnostic_ACU(() => {
      events.push('bad');
      throw new Error('observer crash');
    });
    const unsubGood = subscribeVectorTableRecallDiagnostic_ACU(() => {
      events.push('good');
    });

    seedPreviousGreenDiagnostic();
    expect(events).toEqual(['bad', 'good']);

    const snap = getLastVectorTableRecallDiagnostic_ACU()!;
    snap.selectedItems[0].summary = 'MUTATED';
    expect(getLastVectorTableRecallDiagnostic_ACU()!.selectedItems[0].summary).toBe('旧记录');

    unsubBad();
    clearLastVectorTableRecallDiagnostic_ACU();
    expect(getLastVectorTableRecallDiagnostic_ACU()).toBeNull();
    expect(events).toEqual(['bad', 'good', 'good']);

    unsubGood();
  });
});
