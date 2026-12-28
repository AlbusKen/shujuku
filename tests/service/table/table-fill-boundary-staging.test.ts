import { describe, expect, it } from 'vitest';
import {
  assembleBucketWorkingView_ACU,
  createEmptyTargetOverlay_ACU,
  extractTargetOverlaySheets_ACU,
  mergeTargetOverlayFromBucket_ACU,
} from '../../../src/service/table/table-fill-boundary-staging';
import { collectV2SchemaBoundaryIndices_ACU, splitMessageIndicesAtSchemaBoundaries_ACU } from '../../../src/service/table/table-fill-boundary-staging';
import { hasV2StateMutationsAfterMessageIndex_ACU } from '../../../src/service/table/storage-frame-v2-replay';

describe('splitMessageIndicesAtSchemaBoundaries_ACU', () => {
  it('无 full 根时整段作为普通单段，基底取首楼前一层', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU([3, 4, 5], null);
    expect(segments).toEqual([{
      indices: [3, 4, 5],
      saveTargetIndex: 5,
      mergeBaseMaxMessageIndex: 2,
    }]);
  });

  it('单 batch 跨边界时拆为 pre/post 两段并各自重算 save target 与基底', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU([10, 20, 30, 40, 50], 30);
    expect(segments).toEqual([
      { indices: [10, 20], saveTargetIndex: 20, mergeBaseMaxMessageIndex: 9 },
      { indices: [30, 40, 50], saveTargetIndex: 50, mergeBaseMaxMessageIndex: 29 },
    ]);
  });

  it('边界楼层在待填集合内时，post 段基底至少覆盖原根', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU([30, 40, 50], 30, [], new Set([30]));
    expect(segments).toEqual([{
      indices: [30, 40, 50],
      saveTargetIndex: 50,
      mergeBaseMaxMessageIndex: 30,
    }]);
  });

  it('post 段段首不是原根时基底不人为抬高到原根', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU([35, 40], 30);
    expect(segments).toEqual([{
      indices: [35, 40],
      saveTargetIndex: 40,
      mergeBaseMaxMessageIndex: 34,
    }]);
  });

  it('空索引返回空段', () => {
    expect(splitMessageIndicesAtSchemaBoundaries_ACU([], 30)).toEqual([]);
  });

  it('非法索引输入抛出规划错误', () => {
    expect(() => splitMessageIndicesAtSchemaBoundaries_ACU([2, 1], 30)).toThrow(/严格递增/);
  });

  it('schema 边界切段：full 根与 schema rebase 边界同时存在时，按边界拆出第三段并携带 boundaryKind', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU(
      [10, 20, 30, 40, 50],
      30,
      [{ index: 40, kind: 'sheet_rebase' }],
      new Set([30]),
    );
    expect(segments).toEqual([
      { indices: [10, 20], saveTargetIndex: 20, mergeBaseMaxMessageIndex: 9 },
      { indices: [30], saveTargetIndex: 30, mergeBaseMaxMessageIndex: 30 },
      // 后段从 schema rebase 生效帧开始，基底必须回放到 40 才能带出新结构。
      { indices: [40, 50], saveTargetIndex: 50, mergeBaseMaxMessageIndex: 40, boundaryKind: 'sheet_rebase' },
    ]);
  });

  it('schema 边界与 full 根同楼层时合并为一个切点，post 段带边界类型且基底覆盖原根', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU(
      [30, 40, 50],
      30,
      [{ index: 30, kind: 'sheet_introduction' }],
      new Set([30]),
    );
    expect(segments).toEqual([
      { indices: [30, 40, 50], saveTargetIndex: 50, mergeBaseMaxMessageIndex: 30, boundaryKind: 'sheet_introduction' },
    ]);
  });

  it('无 full 根但存在 schema 边界时按 schema 边界拆段', () => {
    const segments = splitMessageIndicesAtSchemaBoundaries_ACU(
      [3, 4, 5],
      null,
      [{ index: 4, kind: 'sheet_hide' }],
    );
    expect(segments).toEqual([
      { indices: [3], saveTargetIndex: 3, mergeBaseMaxMessageIndex: 2 },
      // hide 生效帧同样进入该段基底，使回放能看到 hide 后的 active 投影。
      { indices: [4, 5], saveTargetIndex: 5, mergeBaseMaxMessageIndex: 4, boundaryKind: 'sheet_hide' },
    ]);
  });

  it('无 schema 边界时与旧 split 行为一致', () => {
    expect(splitMessageIndicesAtSchemaBoundaries_ACU([10, 20, 30, 40, 50], 30, [], new Set([30])))
      .toEqual([
        { indices: [10, 20], saveTargetIndex: 20, mergeBaseMaxMessageIndex: 9 },
        { indices: [30, 40, 50], saveTargetIndex: 50, mergeBaseMaxMessageIndex: 30 },
      ]);
  });

  it('collectV2SchemaBoundaryIndices_ACU 同步识别 logEntries 中的 sheet_schema_migrate 与 sheet_replace 并按此拆段', () => {
    const mkFrame = (storageFrame: any) => ({
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': { _acu_storage_version: 2, storageFrame },
      },
    });
    const chat = [
      mkFrame({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: {} }, logEntries: [] }),
      { is_user: false, mes: 'plain' },
      mkFrame({ version: 2, logEntries: [{ seq: 1, operations: [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_a', statements: [] }] }] }),
      mkFrame({ version: 2, logEntries: [{ seq: 1, operations: [{ kind: 'sheet_schema_migrate', sheetKey: 'sheet_a' }] }] }),
      mkFrame({ version: 2, logEntries: [{ seq: 1, operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_b' }] }] }),
    ];

    const boundaries = collectV2SchemaBoundaryIndices_ACU(chat, '');
    expect(boundaries).toEqual([
      { index: 3, kind: 'sheet_schema_migrate' },
      { index: 4, kind: 'sheet_replace' },
    ]);

    const segments = splitMessageIndicesAtSchemaBoundaries_ACU([1, 2, 3, 4], 0, boundaries, new Set([0]));
    expect(segments).toEqual([
      { indices: [1, 2], saveTargetIndex: 2, mergeBaseMaxMessageIndex: 0 },
      { indices: [3], saveTargetIndex: 3, mergeBaseMaxMessageIndex: 3, boundaryKind: 'sheet_schema_migrate' },
      { indices: [4], saveTargetIndex: 4, mergeBaseMaxMessageIndex: 4, boundaryKind: 'sheet_replace' },
    ]);
  });

  it('hasV2StateMutationsAfterMessageIndex_ACU 区分实质状态变更与纯进度 metadata 帧', () => {
    const mkFrame = (storageFrame: any) => ({
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': { _acu_storage_version: 2, storageFrame },
      },
    });
    const chatWithProgressOnly = [
      mkFrame({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: {} }, logEntries: [] }),
      mkFrame({ version: 2, logEntries: [{ seq: 1, operations: [], manualRefillProgress: { status: 'committed' } }] }),
    ];
    expect(hasV2StateMutationsAfterMessageIndex_ACU(chatWithProgressOnly, '', 0)).toBe(false);

    const chatWithSchemaMigrate = [
      ...chatWithProgressOnly,
      mkFrame({ version: 2, logEntries: [{ seq: 1, operations: [{ kind: 'sheet_schema_migrate', sheetKey: 'sheet_a' }] }] }),
    ];
    expect(hasV2StateMutationsAfterMessageIndex_ACU(chatWithSchemaMigrate, '', 0)).toBe(true);
    expect(hasV2StateMutationsAfterMessageIndex_ACU(chatWithSchemaMigrate, '', 1)).toBe(true);
    expect(hasV2StateMutationsAfterMessageIndex_ACU(chatWithSchemaMigrate, '', 2)).toBe(false);
  });
});

describe('target overlay 连续装配', () => {
  it('后续 pre bucket 看见前一 bucket 的目标表结果，且不带入未来非目标数据', () => {
    const overlay = createEmptyTargetOverlay_ACU(['sheet_b']);
    const afterBucket1 = mergeTargetOverlayFromBucket_ACU(overlay, {
      mate: { type: 'acu' },
      sheet_a: { uid: 'sheet_a', name: 'A', content: [['row_id', '值'], ['1', 'future-a']] },
      sheet_b: { uid: 'sheet_b', name: 'B', content: [['row_id', '值'], ['1', 'b1']] },
    }, 80);
    expect(Object.keys(afterBucket1.sheets)).toEqual(['sheet_b']);
    expect(afterBucket1.sheets.sheet_b.content).toEqual([['row_id', '值'], ['1', 'b1']]);

    const historicalAt80 = {
      mate: { type: 'acu' },
      sheet_a: { uid: 'sheet_a', name: 'A', content: [['row_id', '值']] },
      sheet_b: { uid: 'sheet_b', name: 'B', content: [['row_id', '值']] },
    };
    const working = assembleBucketWorkingView_ACU(historicalAt80, afterBucket1);
    expect(working.sheet_b.content).toEqual([['row_id', '值'], ['1', 'b1']]);
    expect(working.sheet_a.content).toEqual([['row_id', '值']]);

    const afterBucket2 = mergeTargetOverlayFromBucket_ACU(afterBucket1, {
      sheet_b: { uid: 'sheet_b', name: 'B', content: [['row_id', '值'], ['1', 'b1-edited']] },
    }, 90);
    expect(afterBucket2.sheets.sheet_b.content).toEqual([['row_id', '值'], ['1', 'b1-edited']]);
    expect(afterBucket2.stagedBucketCount).toBe(2);
    expect(extractTargetOverlaySheets_ACU({ sheet_a: { uid: 'a' }, sheet_b: afterBucket2.sheets.sheet_b }, ['sheet_b'])).toEqual({
      sheet_b: afterBucket2.sheets.sheet_b,
    });
  });
});
