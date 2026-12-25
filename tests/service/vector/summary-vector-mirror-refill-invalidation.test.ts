import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatId: 'refill-invalid-chat',
  table: null as any,
  isolationKey: '',
  saveStrict: vi.fn(),
  finalize: vi.fn(),
  persistPack: vi.fn(),
  persistManifest: vi.fn(),
  loadManifest: vi.fn(),
  loadPack: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return h.chatId; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
  get currentJsonTableData_ACU() { return { sheet_summary: h.table }; },
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHostStrict_ACU: (...args: any[]) => h.saveStrict(...args),
}));
vi.mock('../../../src/data/gateways/vector-embedding-gateway', () => ({
  createEmbeddings_ACU: vi.fn(),
  isVectorEmbeddingError_ACU: () => false,
}));
vi.mock('../../../src/shared/utils', () => ({
  hashUserInput_ACU: () => 'fingerprint',
  isSummaryOrOutlineTable_ACU: (name: string) => name === '纪要表',
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));
vi.mock('../../../src/service/vector/vector-memory-config', () => ({
  getEffectiveSummaryVectorIndexConfig_ACU: () => ({
    embeddingEndpoint: 'https://embedding.test',
    embeddingApiKey: 'key',
    embeddingModel: 'model',
    embeddingDimension: 2,
    summaryIndexChunkSentenceCount: 1,
    summaryIndexChunkChronicleBySentence: false,
    summaryIndexArchiveMaxConcurrency: 10,
    summaryIndexArchiveMaxInputChars: 24000,
    summaryIndexArchiveEmbeddingConcurrency: 1,
  }),
  validateSummaryVectorIndexConfig_ACU: () => ({ valid: true, errors: [] }),
}));
vi.mock('../../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: () => ({ summaryKey: 'sheet_summary', table: h.table }),
  buildPreparedRows_ACU: () => ({ rows: [], skippedRowCount: 0, error: '' }),
  buildRowChunkTexts_ACU: (text: string) => [text],
}));
vi.mock('../../../src/service/vector/summary-vector-mirror-storage', () => ({
  encodeSummaryVectorMirrorVector_ACU: () => 'encoded',
  finalizeSummaryVectorMirrorFiles_ACU: (...args: any[]) => h.finalize(...args),
  loadSummaryVectorMirrorManifest_ACU: (...args: any[]) => h.loadManifest(...args),
  loadSummaryVectorMirrorPack_ACU: (...args: any[]) => h.loadPack(...args),
  persistSummaryVectorMirrorPackPrepared_ACU: (...args: any[]) => h.persistPack(...args),
  persistSummaryVectorMirrorManifestPrepared_ACU: (...args: any[]) => h.persistManifest(...args),
}));
vi.mock('../../../src/service/vector/summary-vector-index-chat-deletion-gc', () => ({
  runScopedRetentionGcAfterFlush_ACU: async () => undefined,
}));

import { _resetTableWriteTransactionLocksForTest_ACU } from '../../../src/service/table/table-write-transaction';
import { getTableDataFingerprint_ACU } from '../../../src/service/table/table-data-upgrade-audit';
import { resolveSummaryVectorMirrorHead_ACU } from '../../../src/service/vector/summary-vector-mirror-resolver';
import {
  publishSummaryVectorMirrorRowRemovalSnapshot_ACU,
  snapshotSummaryVectorMirrorExcludingRows_ACU,
} from '../../../src/service/vector/summary-vector-mirror-rebuild';

function makeValidMirrorChat() {
  const tableData = {
    mate: { type: 'acu' },
    sheet_summary: {
      name: '纪要表',
      content: [
        ['row_id', '编码索引', '事件'],
        ['1', 'AM0001', '旧事件1'],
        ['2', 'AM0002', '旧事件2'],
      ],
    },
  };
  const fingerprint = getTableDataFingerprint_ACU(tableData);
  const embedding = {
    endpointFingerprint: 'ep',
    model: 'model',
    dimension: 2,
    sourceTextVersion: 2,
  };
  return [
    { is_user: true, mes: '用户0' },
    {
      is_user: false,
      mes: 'AI回复1（范围外基底，含旧向量 checkpoint）',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: tableData },
            logEntries: [],
            summaryVectorIndexFrame: {
              version: 3,
              sourceTableKey: 'sheet_summary',
              checkpoint: {
                kind: 'vector_full',
                createdAt: 1,
                reason: 'initial',
                sourceTableKey: 'sheet_summary',
                tableCheckpointFingerprint: fingerprint,
                embedding,
                rowCount: 2,
                vectorRevision: 'rev-old',
                manifestRef: { manifestHash: 'm1', path: '/m1.json', byteLength: 10 },
                packRefs: [{ packHash: 'p1', path: '/p1.json', chunkCount: 2, byteLength: 20 }],
              },
              logEntries: [],
            },
          },
        },
      },
    },
    { is_user: true, mes: '用户2' },
    {
      is_user: false,
      mes: 'AI回复3（范围内楼层，含增量向量帧）',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            logEntries: [{ entryId: 't-entry-3', seq: 1, operations: [] }],
            summaryVectorIndexFrame: {
              version: 3,
              sourceTableKey: 'sheet_summary',
              logEntries: [{
                seq: 1,
                entryId: 'v-delta-3',
                createdAt: 2,
                sourceTableEntry: { entryId: 't-entry-3', commitRevision: null },
                embedding,
                packRefs: [{ packHash: 'p2', path: '/p2.json', chunkCount: 1, byteLength: 10 }],
                operations: [{
                  kind: 'row_add',
                  rowId: '3',
                  chunks: [{ packHash: 'p2', chunkIndex: 0 }],
                  vectorSourceHash: 'h3',
                }],
              }],
            },
          },
        },
      },
    },
  ];
}

describe('手动重填降级整表重建时的旧向量索引失效', () => {
  beforeEach(() => {
    _resetTableWriteTransactionLocksForTest_ACU();
    h.chatId = 'refill-invalid-chat';
    h.isolationKey = '';
    h.chat.length = 0;
    h.chat.push(...makeValidMirrorChat());
    h.table = h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_summary;
    h.saveStrict.mockReset().mockResolvedValue(undefined);
    h.finalize.mockReset().mockResolvedValue(undefined);
    h.persistPack.mockReset();
    h.persistManifest.mockReset();
    h.loadManifest.mockReset().mockResolvedValue({
      schema: 'summary_vector_mirror_manifest',
      version: 1,
      sourceTableKey: 'sheet_summary',
      rows: [
        { rowId: '1', chunks: [{ packHash: 'p1', chunkIndex: 0 }] },
        { rowId: '2', chunks: [{ packHash: 'p1', chunkIndex: 1 }] },
      ],
    });
    h.loadPack.mockReset();
  });

  it('excludeAllCurrentRows=true 时返回 invalidate 快照，发布后全聊天旧镜像帧被清除且 resolver 不再召回任何旧行', async () => {
    // 失效前 resolver 确实能读出旧行 1、2、3
    const beforeHead = await resolveSummaryVectorMirrorHead_ACU({
      chat: h.chat,
      isolationKey: '',
      sourceTableKey: 'sheet_summary',
      loadManifest: (ref) => h.loadManifest(ref),
    });
    expect(beforeHead.status).toBe('ok');
    expect([...beforeHead.head.keys()].sort()).toEqual(['1', '2', '3']);

    // 即使旧 manifest 不可读，excludeAllCurrentRows 也应生成 invalidate 快照而不是静默 none
    h.loadManifest.mockResolvedValueOnce(null);
    const snapshot = await snapshotSummaryVectorMirrorExcludingRows_ACU({
      excludedRowIds: [],
      sourceTableKey: 'sheet_summary',
      excludeAllCurrentRows: true,
    });
    expect(snapshot).toMatchObject({ kind: 'invalidate', sourceTableKey: 'sheet_summary' });

    const published = await publishSummaryVectorMirrorRowRemovalSnapshot_ACU(snapshot);
    expect(published.success).toBe(true);
    expect(published.skipped).toBe(false);
    expect(h.persistManifest).not.toHaveBeenCalled();
    expect(h.saveStrict).toHaveBeenCalledTimes(1);
    expect(h.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toBeUndefined();
    expect(h.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toBeUndefined();

    // 失效后 resolver 必须返回 no_mirror、0 行，中途失败也不会继续召回已清理的旧行
    const afterHead = await resolveSummaryVectorMirrorHead_ACU({
      chat: h.chat,
      isolationKey: '',
      sourceTableKey: 'sheet_summary',
      loadManifest: (ref) => h.loadManifest(ref),
    });
    expect(afterHead.status).toBe('no_mirror');
    expect(afterHead.head.size).toBe(0);
  });

  it('invalidate 发布时 strict save 失败，必须回滚内存中的旧镜像帧以保持与持久化一致', async () => {
    const beforeFloor1 = JSON.parse(JSON.stringify(h.chat[1].TavernDB_ACU_IsolatedData));
    const beforeFloor3 = JSON.parse(JSON.stringify(h.chat[3].TavernDB_ACU_IsolatedData));
    h.saveStrict.mockRejectedValueOnce(new Error('host save failed'));

    const published = await publishSummaryVectorMirrorRowRemovalSnapshot_ACU({
      kind: 'invalidate',
      sourceTableKey: 'sheet_summary',
    } as any);

    expect(published.success).toBe(false);
    expect(h.chat[1].TavernDB_ACU_IsolatedData).toEqual(beforeFloor1);
    expect(h.chat[3].TavernDB_ACU_IsolatedData).toEqual(beforeFloor3);
  });

  it('审查5：invalidate 发布前已切换聊天时，不删改新聊天索引帧也不保存', async () => {
    const snapshot = await snapshotSummaryVectorMirrorExcludingRows_ACU({
      excludedRowIds: [],
      sourceTableKey: 'sheet_summary',
      excludeAllCurrentRows: true,
    });
    expect(snapshot).toMatchObject({ kind: 'invalidate', sourceTableKey: 'sheet_summary' });

    // 切换到新聊天 B（同样带有自己的镜像帧）
    const chatB = makeValidMirrorChat();
    const chatBOriginal = JSON.parse(JSON.stringify(chatB));
    h.chatId = 'other-chat-B';
    h.chat.length = 0;
    h.chat.push(...chatB);

    const published = await publishSummaryVectorMirrorRowRemovalSnapshot_ACU(snapshot);

    expect(published.success).toBe(false);
    expect(published.reason).toBe('chat_switched');
    expect(h.saveStrict).not.toHaveBeenCalled();
    expect(h.chat).toEqual(chatBOriginal);
  });

  it('审查5：ready 发布在 manifest 异步上传期间切换聊天时，不向新聊天写入索引帧也不保存', async () => {
    const snapshot = await snapshotSummaryVectorMirrorExcludingRows_ACU({
      excludedRowIds: ['3'],
      sourceTableKey: 'sheet_summary',
    });
    expect(snapshot).toMatchObject({ kind: 'ready', sourceTableKey: 'sheet_summary' });

    const chatB = makeValidMirrorChat();
    const chatBOriginal = JSON.parse(JSON.stringify(chatB));
    h.persistManifest.mockImplementationOnce(async () => {
      // 模拟 manifest 上传异步边界期间用户切换到聊天 B
      h.chatId = 'other-chat-B';
      h.chat.length = 0;
      h.chat.push(...chatB);
      return {
        ref: { manifestHash: 'm-new', path: '/m-new.json', byteLength: 12 },
        file: { path: '/m-new.json', byteSize: 12 },
      };
    });

    const published = await publishSummaryVectorMirrorRowRemovalSnapshot_ACU(snapshot);

    expect(published.success).toBe(false);
    expect(published.reason).toBe('chat_switched');
    expect(h.saveStrict).not.toHaveBeenCalled();
    expect(h.chat).toEqual(chatBOriginal);
  });
});
