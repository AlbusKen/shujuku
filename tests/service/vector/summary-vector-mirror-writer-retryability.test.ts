import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VectorEmbeddingError_ACU } from '../../../src/data/gateways/vector-embedding-gateway';

const h = vi.hoisted(() => ({
  createEmbeddings: vi.fn(),
  chat: [{ is_user: false, mes: 'ai' } as any],
}));

vi.mock('../../../src/data/gateways/vector-embedding-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/vector-embedding-gateway')>();
  return {
    ...actual,
    createEmbeddings_ACU: (...args: any[]) => h.createEmbeddings(...args),
  };
});
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHostStrict_ACU: vi.fn(),
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  currentChatFileIdentifier_ACU: 'chat-a',
  currentJsonTableData_ACU: {
    sheet_summary: { name: '纪要表', content: [['row_id', '概要'], ['r1', '事件一'], ['r2', '事件二']] },
  },
  getCurrentIsolationKey_ACU: () => 'iso-a',
}));
vi.mock('../../../src/service/vector/vector-memory-config', () => ({
  getEffectiveSummaryVectorIndexConfig_ACU: () => ({
    embeddingEndpoint: 'https://embed.example/v1/embeddings',
    embeddingApiKey: 'secret-key',
    embeddingModel: 'text-embedding-3-small',
    summaryIndexArchiveEmbeddingConcurrency: 1,
  }),
  validateSummaryVectorIndexConfig_ACU: () => ({ valid: true, errors: [] }),
}));
vi.mock('../../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: () => ({
    summaryKey: 'sheet_summary',
    table: { name: '纪要表', content: [['row_id', '概要'], ['r1', '事件一'], ['r2', '事件二']] },
  }),
  buildPreparedRows_ACU: () => ({
    rows: [
      { rowId: 'r1', rowKey: 'r1', rowOrder: 0, summary: '事件一', chronicleText: '正文一', indexCode: 'AM0001', vectorSourceText: '事件一 正文一', vectorSourceHash: 'h1' },
      { rowId: 'r2', rowKey: 'r2', rowOrder: 1, summary: '事件二', chronicleText: '正文二', indexCode: 'AM0002', vectorSourceText: '事件二 正文二', vectorSourceHash: 'h2' },
    ],
  }),
  buildRowChunkTexts_ACU: (text: string) => [text || 'chunk'],
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-resolver', () => ({
  resolveSummaryVectorMirrorHead_ACU: async () => ({
    status: 'ok',
    vectorRevision: 'v1',
    checkpoint: { messageIndex: 0, rowIds: ['r1'] },
    deltas: [],
    appliedTableEntryIds: [],
    head: new Map([['r1', []]]),
  }),
  summaryVectorEmbeddingIdentityEquals_ACU: () => true,
}));
vi.mock('../../../src/service/table/summary-sheet-rowid-timeline', () => ({
  collectSummarySheetRowIdTimelineV2_ACU: async () => ({
    status: 'ok',
    rowIdsAtCheckpoint: ['r1'],
    entries: [
      { messageIndex: 0, entryId: 'e1', commitRevision: 'c1', seq: 1, rowIdsAfter: ['r1', 'r2'] },
    ],
  }),
  tableEntryTouchesSheetV2_ACU: () => true,
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-storage', () => ({
  encodeSummaryVectorMirrorVector_ACU: () => 'b64',
  finalizeSummaryVectorMirrorFiles_ACU: vi.fn(),
  loadSummaryVectorMirrorManifest_ACU: vi.fn(),
  persistSummaryVectorMirrorPackPrepared_ACU: vi.fn(),
}));

import { flushSummaryVectorMirrorNow_ACU } from '../../../src/service/vector/summary-vector-mirror-writer';

describe('summary-vector-mirror-writer retryability by VectorEmbeddingError kind', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    { kind: 'credential' as const, httpStatus: 401, expectedReason: 'embedding_unauthorized', expectedRetryability: 'terminal' as const, expectFingerprint: true },
    { kind: 'credential' as const, httpStatus: 403, expectedReason: 'embedding_unauthorized', expectedRetryability: 'terminal' as const, expectFingerprint: true },
    { kind: 'request' as const, httpStatus: 400, expectedReason: 'embedding_failed', expectedRetryability: 'terminal' as const, expectFingerprint: false },
    { kind: 'provider-contract' as const, httpStatus: 200, expectedReason: 'embedding_failed', expectedRetryability: 'terminal' as const, expectFingerprint: false },
    { kind: 'retryable' as const, httpStatus: 503, expectedReason: 'embedding_failed', expectedRetryability: 'retryable' as const, expectFingerprint: false },
  ])('VectorEmbeddingError kind=$kind (HTTP $httpStatus) -> retryability=$expectedRetryability', async ({
    kind, httpStatus, expectedReason, expectedRetryability, expectFingerprint,
  }) => {
    h.createEmbeddings.mockRejectedValueOnce(new VectorEmbeddingError_ACU({
      kind,
      message: `fail-${kind}`,
      httpStatus,
      endpoint: 'https://embed.example/v1/embeddings',
      model: 'text-embedding-3-small',
    }));
    const res = await flushSummaryVectorMirrorNow_ACU();
    expect(res.success).toBe(false);
    expect(res.reason).toBe(expectedReason);
    expect(res.retryability).toBe(expectedRetryability);
    if (expectFingerprint) {
      expect(typeof res.credentialFingerprint).toBe('string');
      expect(res.credentialFingerprint!.length).toBeGreaterThan(0);
    } else {
      expect(res.credentialFingerprint).toBeUndefined();
    }
  });
});
