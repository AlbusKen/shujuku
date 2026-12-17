import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildIncrementalOperationsForSheetDiff_ACU,
  buildIncrementalSheetOperationsFromDiff_ACU,
} from '../../../src/service/table/sheet-diff-operations';
import { persistTableMutationLogV2_ACU } from '../../../src/service/table/storage-frame-v2-persist';
import { loadTableStateFromFramesV2Detailed_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { applyZeroLayerCommand_ACU } from '../../../src/service/zero-layer/store-command';
import { ZERO_LAYER_SCHEMA_VERSION_ACU, type ZeroLayerEnvelope_ACU } from '../../../src/service/zero-layer/model';

const gatewayMocks = vi.hoisted(() => ({
  chat: [] as any[],
}));

vi.mock('../../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => gatewayMocks.chat,
    saveChatToHost_ACU: vi.fn(async () => {}),
    saveChatToHostCoalesced_ACU: vi.fn(async () => {}),
    saveChatToHostStrict_ACU: vi.fn(async () => {}),
  };
});

function makeRichSheet(sheetKey: string, name: string, rowCount: number, extraPayload = 'x'.repeat(200)) {
  const rows: Array<Array<string | null>> = [['row_id', '编码索引', '概要', '详情']];
  for (let i = 1; i <= rowCount; i += 1) {
    rows.push([String(i), `AM${String(i).padStart(4, '0')}`, `事件${i}`, `${extraPayload}-${i}`]);
  }
  return {
    uid: sheetKey,
    name,
    orderNo: 0,
    sourceData: {
      note: '长说明'.repeat(100),
      initNode: '初始化提示'.repeat(50),
      insertNode: '新增提示'.repeat(50),
      updateNode: '更新提示'.repeat(50),
      deleteNode: '删除提示'.repeat(50),
      ddl: `CREATE TABLE ${name} (row_id INTEGER PRIMARY KEY, code_index TEXT, summary TEXT, detail TEXT);`,
    },
    updateConfig: { uiSentinel: 1, contextDepth: 4, updateFrequency: 1, batchSize: 1, skipFloors: 0, sendLatestRows: -1, groupId: 1 },
    exportConfig: { enabled: true, splitByRow: false, entryName: name, entryType: 'constant', keywords: '', preventRecursion: true, injectionTemplate: '', extraIndexEnabled: false, extraIndexEntryName: '', extraIndexColumns: [], extraIndexColumnModes: {}, extraIndexInjectionTemplate: '' },
    content: rows,
  };
}

describe('sheet-diff-operations 无损行级增量差分', () => {
  beforeEach(() => {
    gatewayMocks.chat.length = 0;
  });

  it('仅对新增、修改、删除行输出最小化 row_delete / row_upsert，未变更表返回空数组', () => {
    const before = makeRichSheet('sheet_0', 'chronicle', 5);
    const after = JSON.parse(JSON.stringify(before));
    // 删除第 2 行，修改第 4 行，末尾新增第 6 行
    after.content.splice(2, 1);
    after.content[3][2] = '事件4-已修改';
    after.content.push(['6', 'AM0006', '事件6', '新增详情']);

    const ops = buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, after, 'system');
    expect(ops).toEqual([
      { kind: 'row_delete', sheetKey: 'sheet_0', rowId: '2' },
      { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '4', cells: after.content[3] },
      { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '6', cells: ['6', 'AM0006', '事件6', '新增详情'] },
    ]);

    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, JSON.parse(JSON.stringify(before)), 'system')).toEqual([]);
  });

  it('新表、元数据变更、表头变更、行重排、中段插行、非法 row_id 均自动无损回退 sheet_replace', () => {
    const before = makeRichSheet('sheet_0', 'chronicle', 3);

    // 1. 新表（beforeSheet 缺失）
    const newSheetOps = buildIncrementalOperationsForSheetDiff_ACU('sheet_0', undefined, before, 'system');
    expect(newSheetOps.map(op => op.kind)).toEqual(['sheet_replace']);

    // 2. 元数据变更
    const metaChanged = JSON.parse(JSON.stringify(before));
    metaChanged.name = 'chronicle_renamed';
    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, metaChanged, 'system').map(op => op.kind)).toEqual(['sheet_replace']);

    // 3. 表头变更
    const headerChanged = JSON.parse(JSON.stringify(before));
    headerChanged.content[0].push('新列');
    headerChanged.content.slice(1).forEach((r: any[]) => r.push(null));
    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, headerChanged, 'system').map(op => op.kind)).toEqual(['sheet_replace']);

    // 4. 既有行重排
    const reordered = JSON.parse(JSON.stringify(before));
    [reordered.content[1], reordered.content[2]] = [reordered.content[2], reordered.content[1]];
    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, reordered, 'system').map(op => op.kind)).toEqual(['sheet_replace']);

    // 5. 中段插入新行（applyTablePatchV2_ACU 会把新行 push 到表尾，顺序会漂移）
    const midInserted = JSON.parse(JSON.stringify(before));
    midInserted.content.splice(2, 0, ['99', 'AM0099', '中段插行', 'detail']);
    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', before, midInserted, 'system').map(op => op.kind)).toEqual(['sheet_replace']);

    // 6. 无 row_id 首列表头
    const nonCanonicalHeader = JSON.parse(JSON.stringify(before));
    nonCanonicalHeader.content[0][0] = 'id';
    const nonCanonicalAfter = JSON.parse(JSON.stringify(nonCanonicalHeader));
    nonCanonicalAfter.content.push(['4', 'AM0004', '事件4', 'detail']);
    expect(buildIncrementalOperationsForSheetDiff_ACU('sheet_0', nonCanonicalHeader, nonCanonicalAfter, 'system').map(op => op.kind)).toEqual(['sheet_replace']);
  });

  it('严格 V2 持久化与回放闭环：大表连续 5 次填表后字节完全一致，单次增量体积缩减 95% 以上', async () => {
    const initialData: Record<string, any> = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: makeRichSheet('sheet_0', 'chronicle', 150, '纪要正文'.repeat(120)),
      sheet_1: makeRichSheet('sheet_1', 'characters', 60, '人物设定'.repeat(100)),
      sheet_2: makeRichSheet('sheet_2', 'inventory', 80, '物品描述'.repeat(80)),
    };

    gatewayMocks.chat.push({ is_user: false, mes: 'AI-0' });
    const txCtx = { assertFresh: () => {}, runCommit: async (fn: () => any) => fn() } as any;
    const initSave = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 0,
      source: 'group_fill',
      afterData: initialData as any,
      operations: [],
      filledSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
      candidateChangedSheetKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
      groupKeys: ['sheet_0', 'sheet_1', 'sheet_2'],
      forceCheckpoint: true,
      checkpointReason: 'init',
      isolationKey: '',
      assumeCommitLock: true,
      transactionContext: txCtx,
    });
    expect(initSave.error).toBeUndefined();
    expect(initSave.saved).toBe(true);

    let working = JSON.parse(JSON.stringify(initialData));
    const fullSheetReplaceBaselineBytes = JSON.stringify([
      { kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: working.sheet_0, reason: 'system' },
      { kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: working.sheet_1, reason: 'system' },
    ]).length;

    const incrementalPayloadBytes: number[] = [];
    for (let turn = 1; turn <= 5; turn += 1) {
      const msgIndex = gatewayMocks.chat.length;
      gatewayMocks.chat.push({ is_user: false, mes: `AI-${turn}` });
      const before = JSON.parse(JSON.stringify(working));
      const nextChronicleRowId = String(150 + turn);
      working.sheet_0.content.push([
        nextChronicleRowId,
        `AM${String(150 + turn).padStart(4, '0')}`,
        `第${turn}轮新事件`,
        `第${turn}轮新增纪要详情`,
      ]);
      working.sheet_1.content[1][2] = `主角状态-第${turn}轮`;

      const ops = buildIncrementalSheetOperationsFromDiff_ACU(before, working, ['sheet_0', 'sheet_1'], 'system');
      expect(ops.every(op => op.kind === 'row_upsert')).toBe(true);
      expect(ops).toHaveLength(2);

      const res = await persistTableMutationLogV2_ACU({
        targetMessageIndex: msgIndex,
        source: 'group_fill',
        afterData: working as any,
        operations: ops,
        filledSheetKeys: ['sheet_0', 'sheet_1'],
        candidateChangedSheetKeys: ['sheet_0', 'sheet_1'],
        groupKeys: ['sheet_0', 'sheet_1'],
        isolationKey: '',
        assumeCommitLock: true,
        transactionContext: txCtx,
      });
      expect(res.error).toBeUndefined();
      expect(res.saved).toBe(true);
      incrementalPayloadBytes.push(JSON.stringify(gatewayMocks.chat[msgIndex].TavernDB_ACU_IsolatedData).length);
    }

    const avgIncrementalBytes = incrementalPayloadBytes.reduce((a, b) => a + b, 0) / incrementalPayloadBytes.length;
    expect(fullSheetReplaceBaselineBytes).toBeGreaterThan(100_000);
    expect(avgIncrementalBytes).toBeLessThan(fullSheetReplaceBaselineBytes * 0.05);

    // 严格 V2 回放（关闭兼容模式）必须逐字节还原全部表与行，零修复
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(gatewayMocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed).not.toBeNull();
    expect(replayed?.compatibilityRepairs || []).toHaveLength(0);
    expect(replayed?.data.sheet_0.content).toEqual(working.sheet_0.content);
    expect(replayed?.data.sheet_1.content).toEqual(working.sheet_1.content);
    expect(replayed?.data.sheet_2.content).toEqual(working.sheet_2.content);
  });

  it('新引入带模板种子行的表用行级差分提交时，persist 兜底补齐种子行保证严格回放零丢失', async () => {
    const initialData: Record<string, any> = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: makeRichSheet('sheet_0', 'chronicle', 2, '基础'),
    };
    gatewayMocks.chat.push({ is_user: false, mes: 'AI-0' }, { is_user: false, mes: 'AI-1' });
    const txCtx = { assertFresh: () => {}, runCommit: async (fn: () => any) => fn() } as any;
    const initSave = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 0,
      source: 'group_fill',
      afterData: initialData as any,
      operations: [],
      filledSheetKeys: ['sheet_0'],
      candidateChangedSheetKeys: ['sheet_0'],
      groupKeys: ['sheet_0'],
      forceCheckpoint: true,
      checkpointReason: 'init',
      isolationKey: '',
      assumeCommitLock: true,
      transactionContext: txCtx,
    });
    expect(initSave.error).toBeUndefined();
    expect(initSave.saved).toBe(true);

    // 模拟内存基底里已有来自模板的新表 sheet_new（含 2 条种子行），但聊天 V2 帧尚未持久化过它
    const inMemoryBefore = {
      ...JSON.parse(JSON.stringify(initialData)),
      sheet_new: makeRichSheet('sheet_new', 'new_table', 2, '种子行'),
    };
    const after = JSON.parse(JSON.stringify(inMemoryBefore));
    after.sheet_new.content.push(['3', 'AM0003', '新填行', 'AI 填表新增']);

    // 仅基于内存基底做行级差分，此时 ops 只含 rowId='3'
    const ops = buildIncrementalSheetOperationsFromDiff_ACU(inMemoryBefore, after, ['sheet_new'], 'system');
    expect(ops).toEqual([
      { kind: 'row_upsert', sheetKey: 'sheet_new', rowId: '3', cells: ['3', 'AM0003', '新填行', 'AI 填表新增'] },
    ]);

    const saveNew = await persistTableMutationLogV2_ACU({
      targetMessageIndex: 1,
      source: 'group_fill',
      afterData: after as any,
      operations: ops,
      filledSheetKeys: ['sheet_new'],
      candidateChangedSheetKeys: ['sheet_new'],
      groupKeys: ['sheet_new'],
      isolationKey: '',
      assumeCommitLock: true,
      transactionContext: txCtx,
    });
    expect(saveNew.error).toBeUndefined();
    expect(saveNew.saved).toBe(true);

    const replayed = await loadTableStateFromFramesV2Detailed_ACU(gatewayMocks.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_new.content).toEqual(after.sheet_new.content);
  });

  it('零层模式在表格效果落盘与回合发布后自动清理暂存的 tableCandidate，避免多保留整库副本', () => {
    const tableData = { mate: { type: 'acu' }, sheet_0: makeRichSheet('sheet_0', 'chronicle', 3, '零层') };
    const scope = { chatId: 'chat-zl', characterKey: 'char-1' };
    const carrierContext = {
      chat: [{ is_user: false, mes: 'seed' }],
      carrierIndex: 0,
      carrier: { is_user: false, mes: 'seed' },
      swipeId: 0,
      scope,
    };
    let envelope: ZeroLayerEnvelope_ACU = {
      schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
      sessionId: 'sess-1',
      carrierId: 'carrier-1',
      scope,
      carrierSwipeId: 0,
      seedBody: 'seed',
      activationFingerprint: 'fp-1',
      activationMessageCount: 1,
      enabled: true,
      apiPresetName: 'preset-a',
      revision: 1,
      activeBranchId: 'branch-1',
      branches: [{ branchId: 'branch-1', headTurnId: null }],
      turns: [{
        turnId: 'turn-1',
        branchId: 'branch-1',
        parentTurnId: null,
        attemptId: 'attempt-1',
        phase: 'response-durable',
        createdAt: 1,
        updatedAt: 2,
        input: 'hi',
        body: 'hello',
        errorCode: null,
        userFloor: { floorId: 'u-1', role: 'user', data: {} },
        assistantFloor: { floorId: 'a-1', role: 'assistant', data: {} },
        requiredEffects: ['table'],
        effectReceipts: [],
        tableCandidate: {
          floorId: 'a-1',
          tableData,
          completedAiFloorBySheetKey: { sheet_0: 1 },
          filledSheetKeys: ['sheet_0'],
          completedBucketIds: ['b1'],
        },
      }],
    };

    envelope = applyZeroLayerCommand_ACU(envelope, {
      type: 'record-effect',
      turnId: 'turn-1',
      attemptId: 'attempt-1',
      receipt: { effectId: 'eff-table-1', kind: 'table', status: 'durable', fingerprint: 'fp-table-1' },
      assistantData: {
        table: {
          floorId: 'a-1',
          tableData,
          completedAiFloorBySheetKey: { sheet_0: 1 },
          filledSheetKeys: ['sheet_0'],
        },
      },
      tableBackfillStatus: 'settled',
    }, carrierContext as any, 'fp-1');

    expect(envelope.turns[0].tableCandidate).toBeUndefined();
    expect(envelope.turns[0].assistantFloor.data.table).toBeDefined();
  });
});
