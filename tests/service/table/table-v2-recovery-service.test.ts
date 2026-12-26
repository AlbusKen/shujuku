import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[], save: vi.fn().mockResolvedValue(undefined),
  scope: { chatKey: 'recovery-test', isolationKey: '' },
  storageMode: 'native' as 'native' | 'sqlite',
  reload: vi.fn().mockResolvedValue(undefined),
  didFallback: vi.fn(() => false),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.storageMode,
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: h.reload,
  didSqliteFallbackAfterReload_ACU: h.didFallback,
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHostStrict_ACU: h.save,
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: { dataIsolationEnabled: false, dataIsolationCode: '', storageMode: 'native' },
  get currentChatFileIdentifier_ACU() { return h.scope.chatKey; },
  getCurrentIsolationKey_ACU: () => h.scope.isolationKey,
}));
vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: async (_options: any, task: any) => task({ runCommit: async (commit: any) => commit() }),
}));

import { commitPreparedV2Recovery_ACU, exportCurrentChatRawV2FramesBackup_ACU, prepareV2Recovery_ACU } from '../../../src/service/table/table-v2-recovery-service';
import { loadTableStateFromFramesV2_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import * as storageFrameV2Replay from '../../../src/service/table/storage-frame-v2-replay';
import { getTableDataFingerprint_ACU } from '../../../src/service/table/table-data-upgrade-audit';


function data(rows: any[][] = [['1', '铁剑']]) {
  return { mate: { type: 'acu', version: 1 }, sheet_0: { uid: 'inventory', name: '背包', content: [['row_id', '名称'], ...rows], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 } } as any;
}
function frame(checkpoint: any, logEntries: any[] = []) {
  return { version: 2, checkpoint, logEntries };
}
function chatWithFrame(storageFrame: any) {
  return [{ is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame } } }];
}

describe('table-v2-recovery-service', () => {
  beforeEach(() => {
    h.chat = [];
    h.save.mockReset();
    h.save.mockResolvedValue(undefined);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    h.storageMode = 'native';
    h.reload.mockReset();
    h.reload.mockResolvedValue(undefined);
    h.didFallback.mockReset();
    h.didFallback.mockReturnValue(false);
  });

  it('修复重复 row_id checkpoint，持久化原 frame 备份并生成 integrity_repair anchor', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const prepared = await prepareV2Recovery_ACU();

    expect(prepared).toMatchObject({ status: 'recoverable_repaired_checkpoint', requiresConfirmation: false });
    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);
    const tag = h.chat[0].TavernDB_ACU_IsolatedData[''];

    expect(result).toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(tag.storageFrame.checkpoint.reason).toBe('integrity_repair');
    expect(tag.recoveryBackup.storageFrame).toEqual(source);
    expect(h.reload).not.toHaveBeenCalled();
    await expect(loadTableStateFromFramesV2_ACU(h.chat, '', { updateRuntimeState: false })).resolves.toBeTruthy();
  });

  it('重复 row_id 与可尾部补齐短行共存时可生成恢复候选，短行不引入身份引用歧义', async () => {
    const checkpointData = {
      mate: { type: 'acu', version: 1 },
      sheet_0: {
        uid: 'inventory', name: '背包',
        content: [['row_id', '名称', '备注'], ['1', '铁剑', '完整'], [' 1 ', '副本']],
        sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0,
      },
    } as any;
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: checkpointData });
    h.chat = chatWithFrame(source);

    const prepared = await prepareV2Recovery_ACU();

    expect(prepared).toMatchObject({ status: 'recoverable_repaired_checkpoint', requiresConfirmation: false });
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    const repaired = h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_0.content;
    expect(repaired).toEqual([
      ['row_id', '名称', '备注'],
      ['1', '铁剑', '完整'],
      ['2', '副本', null],
    ]);
  });

  it('健康 full checkpoint 的历史 SQL 依赖临时 Sheet 补锚时，生成并提交严格可回放的收敛 checkpoint', async () => {
    const template = {
      mate: { type: 'acu', version: 1 },
      sheet_global: {
        uid: 'global_state', name: '全局数据表',
        content: [['row_id', 'prev_scene_time', 'elapsed_time', 'cur_time'], ['99', '模板示例', '0分', '模板时间']],
        sourceData: { ddl: 'CREATE TABLE global_state (row_id INTEGER PRIMARY KEY, prev_scene_time TEXT, elapsed_time TEXT, cur_time TEXT);' },
        updateConfig: {}, exportConfig: {}, orderNo: 1,
      },
    } as any;
    const source = frame(
      { kind: 'full', createdAt: 1, reason: 'init', data: data() },
      [{
        seq: 1, entryId: 'missing-global-sheet', createdAt: 2, source: 'manual_crud', targetMessageIndex: 0, aiFloor: 1,
        filledSheetKeys: ['sheet_global'], changedSheetKeys: ['sheet_global'], groupKeys: [],
        operations: [{
          kind: 'sql_sheet_batch', sheetKey: 'sheet_global', tableName: 'quanjushujubiao',
          statements: ["INSERT INTO quanjushujubiao (row_id, prev_scene_time, elapsed_time, cur_time) VALUES (1, '2026-08-07 00:15', '5分', '2026-08-07 00:20')"],
          reason: 'system',
        }],
      }],
    );
    h.chat = [{
      is_user: false,
      TavernDB_ACU_ScopedConfig: {
        version: 1,
        template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(template) } },
      },
      TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: source } },
    }];

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared).toMatchObject({
      status: 'recoverable_temporary_sheet_anchor',
      requiresConfirmation: false,
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_global'],
      compatibilityRepairs: [expect.objectContaining({
        kind: 'temporary_sheet_anchor', sheetKey: 'sheet_global', messageIndex: 0, seq: 1, operationIndex: 0,
      })],
    });
    expect(prepared.message).toContain('sheet_global');
    expect(prepared.message).toContain('#0/seq=1/op=0');
    expect(prepared.message).toContain('自动收敛');

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    const tag = h.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(tag.storageFrame.checkpoint).toMatchObject({ kind: 'full', reason: 'integrity_repair' });
    expect(tag.storageFrame.logEntries).toEqual([]);
    expect(tag.storageFrame.checkpoint.data.sheet_global.content).toEqual([
      ['row_id', 'prev_scene_time', 'elapsed_time', 'cur_time'],
      ['1', '2026-08-07 00:15', '5分', '2026-08-07 00:20'],
    ]);
    expect(tag.storageFrame.checkpoint.data.sheet_global.content).not.toContainEqual(['99', '模板示例', '0分', '模板时间']);
    expect(tag.recoveryBackup).toMatchObject({ recoveryKind: 'temporary_sheet_anchor_convergence', storageFrame: source });
    const strictReplay = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(strictReplay?.requiresCheckpointConvergence).toBeUndefined();
    expect(strictReplay?.compatibilityRepairs).toBeUndefined();
  });

  it('模板临时根数据完整时仅作为可升级根诊断，不创建修复计划或写入', async () => {
    const templateRoot = frame({
      kind: 'full', createdAt: 1, reason: 'manual', data: data(),
      fallbackProvenance: {
        version: 1, kind: 'manual_refill_template_root', runId: 'manual-refill:test',
        isolationKey: '', targetSheetKeys: ['sheet_0'], rangeStartMessageIndex: 0,
        rangeEndMessageIndex: 0, templateFingerprint: 'fnv1a:test', createdAt: 1,
      },
    });
    h.chat = chatWithFrame(templateRoot);

    const summary = await prepareV2Recovery_ACU();

    expect(summary).toMatchObject({
      status: 'healthy',
      requiresConfirmation: false,
      message: expect.stringContaining('模板临时根'),
    });
    expect(summary.planId).toBeUndefined();
    expect(h.save).not.toHaveBeenCalled();
  });


  it('较晚 canonical checkpoint 两侧均有 replay artifact 时给出人工恢复引导且零写入', async () => {
    const logEntry = (entryId: string, targetMessageIndex: number) => ({
      seq: 1, entryId, createdAt: 1, source: 'system', targetMessageIndex, aiFloor: targetMessageIndex + 1,
      filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [],
      operations: [{ kind: 'data_replace', data: data([[String(targetMessageIndex + 1), entryId]]), reason: 'system' }],
    });
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, [logEntry('discarded-prefix', 0)]) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame({ kind: 'full', createdAt: 2, reason: 'init', data: data() }) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, [logEntry('unsafe-suffix', 2)]) } } },
    ];

    const summary = await prepareV2Recovery_ACU();

    expect(summary).toMatchObject({
      status: 'unrecoverable_late_checkpoint_artifacts',
      sourceMessageIndex: 1,
      requiresConfirmation: false,
      message: expect.stringContaining('自动前移会改变后缀回放语义'),
    });
    expect(summary.planId).toBeUndefined();
    expect(h.save).not.toHaveBeenCalled();
  });


  it('后续 operation 引用被重复身份修复重映射的 row_id 时拒绝猜测', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.chat.push({
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: frame(undefined, [{
            seq: 1, entryId: 'ambiguous-row-id', createdAt: 2, source: 'system', targetMessageIndex: 1, aiFloor: 1,
            filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [],
            operations: [{ kind: 'row_delete', sheetKey: 'sheet_0', rowId: '1' }],
          }]),
        },
      },
    });

    expect(await prepareV2Recovery_ACU()).toMatchObject({
      status: 'unrecoverable',
      message: expect.stringContaining('重复 row_id 修复会改变后续引用的语义'),
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it('后续 SQL operation 绑定被重映射的 row_id 时拒绝猜测', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.chat.push({
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: frame(undefined, [{
            seq: 1, entryId: 'ambiguous-sql-row-id', createdAt: 2, source: 'system', targetMessageIndex: 1, aiFloor: 1,
            filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [],
            operations: [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_0', statements: ['DELETE FROM inventory WHERE row_id = ?'], params: [['1']] }],
          }]),
        },
      },
    });

    expect(await prepareV2Recovery_ACU()).toMatchObject({
      status: 'unrecoverable',
      message: expect.stringContaining('重复 row_id 修复会改变后续引用的语义'),
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it('孤立 data_replace 需要明确确认，未确认时零写入零保存', async () => {
    const source = frame(undefined, [{ seq: 1, entryId: 'replace', createdAt: 1, source: 'import', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'data_replace', data: data(), reason: 'import' }] }]);
    h.chat = chatWithFrame(source);
    const before = structuredClone(h.chat);
    const prepared = await prepareV2Recovery_ACU();

    expect(prepared).toMatchObject({ status: 'recoverable_orphan_data_replace', requiresConfirmation: true });
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({ status: 'commit_failed_rolled_back', error: expect.stringContaining('必须显式确认') });
    expect(h.chat).toEqual(before);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('兼容宽容回放历史：诊断产出经严格探针验证的固化 plan，提交后写入过渡根且原 storageFrame 不变', async () => {
    // 历史 sheet_replace 带重复 row_id：严格回放在 canonical 校验处失败，只能宽容读出。
    const duplicateSheet = { ...data().sheet_0, content: [['row_id', '名称'], ['1', '铁剑'], ['1', '副本']] };
    const source = frame(
      { kind: 'full', createdAt: 1, reason: 'init', data: data() },
      [{ seq: 1, entryId: 'legacy-duplicate', createdAt: 2, source: 'system', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: duplicateSheet, reason: 'system' }] }],
    );
    h.chat = chatWithFrame(source);
    const storageFrameBefore = structuredClone(source);

    const prepared = await prepareV2Recovery_ACU();

    // 诊断是纯读取：不触发后台固化，不保存。
    expect(h.save).not.toHaveBeenCalled();
    expect(h.chat[0].TavernDB_ACU_IsolatedData[''].compatTransitionCheckpoint).toBeUndefined();
    expect(prepared).toMatchObject({ status: 'recoverable_compat_tolerant_replay', requiresConfirmation: false, sourceMessageIndex: 0 });
    expect(prepared.planId).toBeTruthy();
    expect(prepared.message).toContain('身份归并=无');
    expect(prepared.message).toContain('固化方案：在楼层 #0');

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
    const tag = h.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(tag.storageFrame).toEqual(storageFrameBefore);
    expect(tag.compatTransitionCheckpoint).toEqual(expect.objectContaining({
      kind: 'compat_replay_transition',
      cutoff: { messageIndex: 0, seq: 1, operationIndex: 0 },
    }));
    // 保留既有 row_id，只给重复行分配新 id。
    expect(tag.compatTransitionCheckpoint.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '副本']]);

    // 固化后严格回放（写路径探针模式）通过，且结果等于固化数据。
    const strict = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(strict?.baseKind).toBe('compat_transition_checkpoint');
    expect(strict?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '副本']]);
    // 再次诊断：历史已严格可回放，无需恢复，状态为 healthy。
    await expect(prepareV2Recovery_ACU()).resolves.toMatchObject({ status: 'healthy', message: expect.stringContaining('无需恢复') });
  });

  it('兼容宽容回放固化 plan：过渡根目标楼层 tagData 在诊断后变化时计划失效且零保存', async () => {
    const duplicateSheet = { ...data().sheet_0, content: [['row_id', '名称'], ['1', '铁剑'], ['1', '副本']] };
    h.chat = chatWithFrame(frame(
      { kind: 'full', createdAt: 1, reason: 'init', data: data() },
      [{ seq: 1, entryId: 'legacy-duplicate', createdAt: 2, source: 'system', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [{ kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: duplicateSheet, reason: 'system' }] }],
    ));
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();
    // 模拟其它路径（如后台固化）已在同一楼层写入过渡根：storageFrame 指纹不变，但 tagData 变了。
    h.chat[0].TavernDB_ACU_IsolatedData[''].compatTransitionCheckpoint = { version: 1, kind: 'compat_replay_transition', createdAt: 3, data: data(), cutoff: { messageIndex: 0, seq: 1, operationIndex: 0 }, tolerances: [] };

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('过渡根放置目标楼层已变化'),
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it('兼容宽容回放固化 plan 含 sheetKey 身份归并时必须显式确认 confirmCompatTolerantFixation', async () => {
    // 未知 operation kind 迫使严格回放失败；sheet_replace 引入与根表同名的新 key → 宽容回放做身份归并。
    const sameNameNewKey = { uid: 'inventory_v2', name: '背包', content: [['row_id', '名称'], ['2', '木盾']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 };
    h.chat = chatWithFrame(frame(
      { kind: 'full', createdAt: 1, reason: 'init', data: data() },
      [{ seq: 1, entryId: 'legacy-remap', createdAt: 2, source: 'system', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: ['sheet_1'], groupKeys: [], operations: [
        { kind: 'future_unknown_operation_v99' },
        { kind: 'sheet_replace', sheetKey: 'sheet_1', sheet: sameNameNewKey, reason: 'system' },
      ] }],
    ));
    const before = structuredClone(h.chat);

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared).toMatchObject({ status: 'recoverable_compat_tolerant_replay', requiresConfirmation: true });
    expect(prepared.message).toContain('身份归并=');
    expect(prepared.message).not.toContain('身份归并=无');
    expect(prepared.planId).toBeTruthy();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('身份归并的兼容回放固化必须显式确认'),
    });
    // 错误的确认位（孤立 data_replace 的确认）不能替代。
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!, { confirmOrphanDataReplace: true })).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('身份归并'),
    });
    expect(h.chat).toEqual(before);
    expect(h.save).not.toHaveBeenCalled();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!, { confirmCompatTolerantFixation: true })).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
    const strict = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(strict?.baseKind).toBe('compat_transition_checkpoint');
  });

  it('宿主严格保存失败时恢复 live chat', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const before = structuredClone(h.chat);
    const prepared = await prepareV2Recovery_ACU();
    h.save.mockRejectedValueOnce(new Error('host write failed'));

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('host write failed'),
    });
    expect(h.chat).toEqual(before);
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.reload).not.toHaveBeenCalled();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(2);
  });

  it('恢复候选 replay 校验失败时不保存且不改写 live chat', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const before = structuredClone(h.chat);
    const prepared = await prepareV2Recovery_ACU();
    const replaySpy = vi.spyOn(storageFrameV2Replay, 'loadTableStateFromFramesV2Detailed_ACU').mockRejectedValueOnce(new Error('candidate replay failed'));

    try {
      await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
        status: 'commit_failed_rolled_back', error: expect.stringContaining('候选 replay 校验失败'),
      });
      expect(h.chat).toEqual(before);
      expect(h.save).not.toHaveBeenCalled();
      expect(h.reload).not.toHaveBeenCalled();
    } finally {
      replaySpy.mockRestore();
    }
  });

  it('SQLite 恢复保存后重载 provider', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    const prepared = await prepareV2Recovery_ACU();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.didFallback).toHaveBeenCalledWith('sqlite');
  });

  it('SQLite provider 重载失败时保留已保存恢复结果并报告后置条件失败', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    const prepared = await prepareV2Recovery_ACU();
    h.reload.mockRejectedValueOnce(new Error('sqlite reload failed'));

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'committed_postcondition_failed', planId: prepared.planId, error: expect.stringContaining('sqlite reload failed'),
    });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.reason).toBe('integrity_repair');
  });

  it('SQLite reload 静默 fallback 时保留已保存恢复结果并报告后置条件失败', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    h.didFallback.mockReturnValueOnce(true);
    const prepared = await prepareV2Recovery_ACU();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'committed_postcondition_failed', planId: prepared.planId, error: expect.stringContaining('静默回退'),
    });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.didFallback).toHaveBeenCalledWith('sqlite');
    expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.reason).toBe('integrity_repair');
  });

  it('SQLite reload 执行期间设置切换为 native 时不误报 fallback', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    h.reload.mockImplementationOnce(async () => { h.storageMode = 'native'; });
    h.didFallback.mockImplementationOnce(expectedMode => expectedMode === 'sqlite' && h.storageMode === 'sqlite');
    const prepared = await prepareV2Recovery_ACU();

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.didFallback).toHaveBeenCalledWith('sqlite');
    expect(h.storageMode).toBe('native');
  });

  it('计划生成后 chat identifier 或 isolation key 漂移时拒绝提交且零保存', async () => {
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) }));
    const before = structuredClone(h.chat);
    const prepared = await prepareV2Recovery_ACU();
    h.scope.chatKey = 'other-chat';

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({ status: 'commit_failed_rolled_back' });
    expect(h.chat).toEqual(before);
    expect(h.save).not.toHaveBeenCalled();
    h.scope.chatKey = 'recovery-test';
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('不存在或已失效'),
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it('同一作用域重新诊断会淘汰旧计划，仅最新计划可提交', async () => {
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) }));
    const first = await prepareV2Recovery_ACU();
    const second = await prepareV2Recovery_ACU();

    expect(first.planId).not.toBe(second.planId);
    await expect(commitPreparedV2Recovery_ACU(first.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('不存在或已失效'),
    });
    await expect(commitPreparedV2Recovery_ACU(second.planId!)).resolves.toEqual({ status: 'committed', planId: second.planId });
    expect(h.save).toHaveBeenCalledTimes(1);
  });

  it('恢复源 frame 漂移后使计划失效，旧计划不能覆盖新 frame', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const prepared = await prepareV2Recovery_ACU();
    h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame = frame({ kind: 'full', createdAt: 2, reason: 'init', data: data([['2', '新源']]) });

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('恢复源 frame 已变化'),
    });
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toMatchObject({
      status: 'commit_failed_rolled_back', error: expect.stringContaining('不存在或已失效'),
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it('可验证的坏 checkpoint 基底修复后保留并严格回放后缀 artifact', async () => {
    const invalidWithLog = frame(
      { kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) },
      [{ seq: 1, entryId: 'later', createdAt: 2, source: 'system', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [], operations: [{ kind: 'data_replace', data: data([['2', '后续']]), reason: 'system' }] }],
    );
    h.chat = chatWithFrame(invalidWithLog);
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared).toMatchObject({
      status: 'recoverable_repaired_checkpoint',
      message: expect.stringContaining('保留并严格回放后续历史变更记录'),
    });
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });
    const tag = h.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(tag.recoveryBackup).toMatchObject({ recoveryKind: 'repaired_full_checkpoint', storageFrame: invalidWithLog });
    expect(tag.storageFrame.logEntries).toEqual(invalidWithLog.logEntries);
    await expect(loadTableStateFromFramesV2_ACU(h.chat, '', { updateRuntimeState: false })).resolves.toEqual(data([['2', '后续']]));

    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: data() }));
    expect(await prepareV2Recovery_ACU()).toMatchObject({ status: 'healthy', message: expect.stringContaining('无需恢复') });
    expect(h.save).toHaveBeenCalledTimes(1);
  });

  it('纯无 base 日志保持不可恢复且零保存', async () => {
    h.chat = chatWithFrame(frame(undefined, [{ seq: 1, entryId: 'log-only', createdAt: 1, source: 'system', targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [], operations: [{ kind: 'row_delete', sheetKey: 'sheet_0', rowId: '1' }] }]));
    expect(await prepareV2Recovery_ACU()).toMatchObject({ status: 'unrecoverable_no_base' });
    expect(h.save).not.toHaveBeenCalled();
  });



  it('P4-8 双 full (0,10) 收敛：仅保留末位 full，冗余帧降级为 data_replace fallback 且回放结果不变', async () => {
    const rootData = data([['1', '根层数据']]);
    const convergedData = data([['1', '根层数据'], ['2', '10 层累积']]);
    const rootFrame = frame({ kind: 'full', createdAt: 1, reason: 'init', data: rootData }, []);
    const lateFrame = frame({ kind: 'full', createdAt: 2, reason: 'integrity_repair', data: convergedData }, []);
    const beforeFingerprint = getTableDataFingerprint_ACU(await loadTableStateFromFramesV2_ACU([
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: rootFrame } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: lateFrame } } },
    ], '', { updateRuntimeState: false }));
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: rootFrame } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, []) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: lateFrame } } },
    ];

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('recoverable_redundant_full_checkpoint');
    expect(prepared.planId).toBeDefined();
    expect(prepared.message).toContain('保留末位');
    expect(prepared.message).toContain('无损降级');

    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });

    const rootTag = h.chat[0].TavernDB_ACU_IsolatedData[''];
    expect(rootTag.storageFrame.checkpoint).toBeUndefined();
    expect(rootTag.storageFrame.logEntries[0].operations[0]).toMatchObject({ kind: 'data_replace', data: rootData });
    expect(rootTag.recoveryBackup).toMatchObject({ recoveryKind: 'redundant_full_checkpoint_convergence', storageFrame: rootFrame });

    const lateTag = h.chat[10].TavernDB_ACU_IsolatedData[''];
    expect(lateTag.storageFrame.checkpoint).toMatchObject({ kind: 'full', data: convergedData });

    const afterFingerprint = getTableDataFingerprint_ACU(await loadTableStateFromFramesV2_ACU(h.chat, '', { updateRuntimeState: false }));
    expect(afterFingerprint).toBe(beforeFingerprint);
  });

  it('冗余 full 降级保留原 logEntries/perSheetCheckpoints/手动重填进度与真实 aiFloor，回放指纹不变', async () => {
    const redundantData = data([['1', '第二根']]);
    const lateData = data([['1', '第二根'], ['3', '末位累积']]);
    const originalLog = {
      seq: 1,
      entryId: 'before-root',
      createdAt: 2,
      source: 'system' as const,
      targetMessageIndex: 2,
      aiFloor: 3,
      filledSheetKeys: ['sheet_0'],
      changedSheetKeys: [],
      groupKeys: [],
      operations: [],
    };
    const redundantFrame = {
      ...frame({ kind: 'full', createdAt: 1, reason: 'init', data: redundantData, event: { filledSheetKeys: ['sheet_0'], changedSheetKeys: [], groupKeys: [] } }, [originalLog]),
      perSheetCheckpoints: {
        sheet_0: {
          kind: 'sheet_full' as const,
          createdAt: 2,
          reason: 'schema_change' as const,
          sheetKey: 'sheet_0',
          data: redundantData.sheet_0,
          timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 1 } as const,
        },
      },
      manualRefillProgress: {
        kind: 'manual_refill' as const,
        status: 'in_progress' as const,
        selectedSheetKeys: ['sheet_0'],
        contextMessageIndices: [0, 1, 2],
        originalStartMessageIndex: 0,
        targetMessageIndex: 2,
        batchSize: 10,
        completedUntilMessageIndex: 2,
      },
    } as any;
    const lateFrame = frame({ kind: 'full', createdAt: 2, reason: 'integrity_repair', data: lateData }, []);
    const buildChat = () => Array.from({ length: 11 }, (_, messageIndex) => ({
      is_user: false,
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2 as const,
          storageFrame: messageIndex === 2
            ? redundantFrame
            : messageIndex === 10 ? lateFrame : frame(undefined, []),
        },
      },
    }));

    const beforeFingerprint = getTableDataFingerprint_ACU(await loadTableStateFromFramesV2_ACU(buildChat(), '', { updateRuntimeState: false }));
    h.chat = buildChat();

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('recoverable_redundant_full_checkpoint');
    await expect(commitPreparedV2Recovery_ACU(prepared.planId!)).resolves.toEqual({ status: 'committed', planId: prepared.planId });

    const degradedTag = h.chat[2].TavernDB_ACU_IsolatedData[''];
    expect(degradedTag.storageFrame.checkpoint).toBeUndefined();
    expect(degradedTag.storageFrame.logEntries.map((entry: any) => entry.entryId)).toEqual(['before-root', 'redundant-full-fallback-2']);
    expect(degradedTag.storageFrame.logEntries[1]).toMatchObject({
      seq: 2,
      aiFloor: 3,
      filledSheetKeys: ['sheet_0'],
      changedSheetKeys: [],
      groupKeys: [],
    });
    expect(degradedTag.storageFrame.perSheetCheckpoints.sheet_0.timeline.kind).toBe('sheet_rebase');
    expect(degradedTag.storageFrame.manualRefillProgress).toMatchObject({ status: 'in_progress', targetMessageIndex: 2 });
    expect(degradedTag.recoveryBackup).toMatchObject({ recoveryKind: 'redundant_full_checkpoint_convergence', storageFrame: { checkpoint: { kind: 'full', data: redundantData } } });

    const afterFingerprint = getTableDataFingerprint_ACU(await loadTableStateFromFramesV2_ACU(h.chat, '', { updateRuntimeState: false }));
    expect(afterFingerprint).toBe(beforeFingerprint);
  });

  it('根内同名不同 key（模板演进）由严格回放按名归并：诊断不报身份冲突且零保存', async () => {
    const sameNameData = {
      mate: { type: 'acu', version: 1 },
      sheet_legacy: { uid: 'bag', name: '背包', content: [['row_id', '名称'], ['1', '旧剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
      sheet_beibao: { uid: 'bag2', name: '背包', content: [['row_id', '名称'], ['2', '新盾']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 1 },
    } as any;
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: sameNameData }, []));

    // 回放结果：单 key，两侧独有行都保留（无模板时稳定 key sheet_bei_bao 不在候选内，字典序 sheet_beibao 胜出）。
    const replayed = await loadTableStateFromFramesV2_ACU(h.chat, '', { updateRuntimeState: false });
    const keys = Object.keys(replayed || {}).filter(key => key.startsWith('sheet_'));
    expect(keys).toHaveLength(1);
    expect((replayed as any)[keys[0]].content.slice(1).sort()).toEqual([['1', '旧剑'], ['2', '新盾']]);

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).not.toBe('unrecoverable_identity_conflict');
    expect(prepared.status).toBe('healthy');
    expect(prepared.message).toContain('无需恢复');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('同名双身份：两侧均为空壳时归并为单个 header-only 表，诊断无需恢复', async () => {
    const conflictData = {
      mate: { type: 'acu', version: 1 },
      sheet_legacy: { uid: 'bag', name: '背包', content: [['row_id', '名称']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
      sheet_beibao: { uid: 'bag2', name: '背包', content: [['row_id', '名称']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 1 },
    } as any;
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: conflictData }, []));

    const detailed = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false });
    const keys = Object.keys(detailed?.data || {}).filter(key => key.startsWith('sheet_'));
    expect(keys).toHaveLength(1);
    expect(detailed?.data[keys[0]].content).toEqual([['row_id', '名称']]);
    expect(detailed?.identityMerges).toEqual([expect.objectContaining({ appendedRows: 0, overriddenRows: 0, conflictingRowIds: [] })]);

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('healthy');
    expect(prepared.message).toContain('无需恢复');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('同名双身份：等结构且同 row_id 同值时去重归并，诊断无需恢复', async () => {
    const conflictData = {
      mate: { type: 'acu', version: 1 },
      sheet_legacy: { uid: 'bag', name: '背包', content: [['row_id', '名称'], ['1', '铁剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
      sheet_beibao: { uid: 'bag2', name: '背包', content: [['row_id', '名称'], ['1', '铁剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 1 },
    } as any;
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: conflictData }, []));

    const detailed = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false });
    const keys = Object.keys(detailed?.data || {}).filter(key => key.startsWith('sheet_'));
    expect(keys).toHaveLength(1);
    expect(detailed?.data[keys[0]].content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
    // 同 id 同值：计入 overriddenRows 但不是冲突。
    expect(detailed?.identityMerges).toEqual([expect.objectContaining({ overriddenRows: 1, appendedRows: 0, conflictingRowIds: [] })]);

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('healthy');
    expect(prepared.message).toContain('无需恢复');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('同名双身份：无数据先后证据时不按引用 key 选值，并保留冲突诊断', async () => {
    const conflictData = {
      mate: { type: 'acu', version: 1 },
      sheet_legacy: { uid: 'bag', name: '背包', content: [['row_id', '名称'], ['1', '旧剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
      sheet_beibao: { uid: 'bag2', name: '背包', content: [['row_id', '名称'], ['1', '新剑']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 1 },
    } as any;
    const original = JSON.stringify(conflictData);
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: conflictData }, []));

    const detailed = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(h.chat, '', { updateRuntimeState: false });
    const keys = Object.keys(detailed?.data || {}).filter(key => key.startsWith('sheet_'));
    expect(keys).toHaveLength(1);
    const winnerKey = keys[0];
    const resolvedContent = detailed!.data[winnerKey].content;
    expect(['旧剑', '新剑']).toContain(resolvedContent[1][1]);
    expect(detailed?.identityMerges).toEqual([expect.objectContaining({ toKey: winnerKey, conflictingRowIds: ['1'] })]);

    for (const alternate of [
      { mate: conflictData.mate, sheet_beibao: conflictData.sheet_legacy, sheet_legacy: conflictData.sheet_beibao },
      { mate: conflictData.mate, sheet_beibao: conflictData.sheet_beibao, sheet_legacy: conflictData.sheet_legacy },
    ]) {
      const alternateChat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: alternate }, []));
      const replayed = await storageFrameV2Replay.loadTableStateFromFramesV2Detailed_ACU(alternateChat, '', { updateRuntimeState: false });
      const replayedKey = Object.keys(replayed!.data).find(key => key.startsWith('sheet_'))!;
      expect(replayed!.data[replayedKey].content).toEqual(resolvedContent);
      expect(replayed?.identityMerges).toEqual([expect.objectContaining({ conflictingRowIds: ['1'] })]);
    }
    expect(JSON.stringify(conflictData)).toBe(original);

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('healthy');
    expect(prepared.message).toContain('无需恢复');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('双身份分类：同音不同表名给出清晰中文表名冲突提示且零保存', async () => {
    const conflictData = {
      mate: { type: 'acu', version: 1 },
      sheet_beibao: { uid: 'bag', name: '背包', content: [['row_id', '名称'], ['1', '背包物品']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 0 },
      sheet_beibao2: { uid: 'bag2', name: '被包', content: [['row_id', '名称'], ['2', '被包物品']], sourceData: {}, updateConfig: {}, exportConfig: {}, orderNo: 1 },
    } as any;
    h.chat = chatWithFrame(frame({ kind: 'full', createdAt: 1, reason: 'init', data: conflictData }, []));

    const prepared = await prepareV2Recovery_ACU();

    expect(prepared.status).toBe('unrecoverable_identity_conflict');
    expect(prepared.message).toContain('不同表名拼音相同');
    expect(prepared.message).not.toContain('identity_merge_failed');
    expect(prepared.message).toContain('被包');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('提交前可直接无损导出当前聊天指定隔离域的全部原始 V2 storage frames', () => {
    const frame0 = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑']]) });
    const frame2 = frame(undefined, [{ seq: 1, entryId: 'e2', createdAt: 2, source: 'system', targetMessageIndex: 2, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [], operations: [] }]);
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame0 }, other: { _acu_storage_version: 2, storageFrame: frame0 } } },
      { is_user: true, mes: 'user message' },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame2 } } },
    ];

    const exported = exportCurrentChatRawV2FramesBackup_ACU();
    expect(exported.format).toBe('acu-v2-raw-frames-backup');
    expect(exported.version).toBe(1);
    expect(exported.chatIdentifier).toBe('recovery-test');
    expect(exported.isolationKey).toBe('');
    expect(exported.frameCount).toBe(2);
    expect(exported.frames.map(item => ({ messageIndex: item.messageIndex, aiFloor: item.aiFloor }))).toEqual([
      { messageIndex: 0, aiFloor: 1 },
      { messageIndex: 2, aiFloor: 2 },
    ]);
    expect(exported.frames[0].storageFrame).toEqual(frame0);
    expect(exported.frames[0].storageFrame).not.toBe(frame0);
    expect(exported.frames[1].storageFrame).toEqual(frame2);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('较晚 checkpoint 两侧均有变更时不再出现循环诊断文案，且不包含裸露开发者术语', async () => {
    const logEntry = (entryId: string, targetMessageIndex: number) => ({
      seq: 1, entryId, createdAt: 1, source: 'system', targetMessageIndex, aiFloor: targetMessageIndex + 1,
      filledSheetKeys: [], changedSheetKeys: ['sheet_0'], groupKeys: [],
      operations: [{ kind: 'data_replace', data: data([[String(targetMessageIndex + 1), entryId]]), reason: 'system' }],
    });
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, [logEntry('prefix', 0)]) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame({ kind: 'full', createdAt: 2, reason: 'init', data: data() }) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame(undefined, [logEntry('suffix', 2)]) } } },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.status).toBe('unrecoverable_late_checkpoint_artifacts');
    expect(summary.message).not.toContain('执行 V2 恢复诊断');
    expect(summary.message).not.toContain('V2 replay artifact');
    expect(summary.message).not.toContain('recovery backup');
    expect(summary.message).toContain('导出当前聊天的原始数据帧备份');
  });

  it('步骤 2A：当前回放根之后存在畸形 V2 帧时，诊断不得误报为无需恢复', async () => {
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame({ kind: 'full', createdAt: 1, reason: 'init', data: data() }) } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: null } } } },
    ];

    const summary = await prepareV2Recovery_ACU();

    expect(summary.status).toBe('unrecoverable');
    expect(summary.sourceMessageIndex).toBe(1);
    expect(summary.message).toContain('#1');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('步骤 2A：当前回放根之前的畸形 V2 帧不影响健康回放根的诊断结果', async () => {
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: null } } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame({ kind: 'full', createdAt: 2, reason: 'init', data: data() }) } } },
    ];

    const summary = await prepareV2Recovery_ACU();

    expect(summary.status).toBe('healthy');
    expect(summary.sourceMessageIndex).toBe(1);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('步骤 4C：宿主保存等待期间切换聊天且保存成功时，返回 committed_postcondition_failed、保留落盘内容且不触发运行时重载', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    let savedSnapshot: any[] | null = null;
    h.save.mockImplementationOnce(async () => {
      savedSnapshot = JSON.parse(JSON.stringify(h.chat));
      h.scope.chatKey = 'chat-switched-during-save';
      h.chat.splice(0, h.chat.length, { is_user: false, mes: '新聊天首楼' });
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);

    expect(result.status).toBe('committed_postcondition_failed');
    expect(result.planId).toBe(prepared.planId);
    expect(result.error).toContain('切换');
    expect(result.error).not.toContain('终止');
    expect(savedSnapshot?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(savedSnapshot?.[0]?.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup?.storageFrame).toEqual(source);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('步骤 4C：宿主保存等待期间切换隔离标识且保存成功时，返回 committed_postcondition_failed、保留落盘内容且不触发运行时重载', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    let savedSnapshot: any[] | null = null;
    h.save.mockImplementationOnce(async () => {
      savedSnapshot = JSON.parse(JSON.stringify(h.chat));
      h.scope.isolationKey = 'iso-switched-during-save';
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);

    expect(result.status).toBe('committed_postcondition_failed');
    expect(result.planId).toBe(prepared.planId);
    expect(result.error).toContain('切换');
    expect(result.error).not.toContain('终止');
    expect(savedSnapshot?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.chat[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('步骤 4C：宿主保存成功后状态核对抛出异常时，外层 catch 也返回 committed_postcondition_failed 而非 commit_failed_rolled_back', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    h.storageMode = 'sqlite';
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    const originalIsolationDesc = Object.getOwnPropertyDescriptor(h.scope, 'isolationKey');
    h.save.mockImplementationOnce(async () => {
      Object.defineProperty(h.scope, 'isolationKey', {
        configurable: true,
        get() { throw new Error('宿主隔离状态读取异常'); },
      });
    });

    try {
      const result = await commitPreparedV2Recovery_ACU(prepared.planId!);
      expect(result.status).toBe('committed_postcondition_failed');
      expect(result.error).toContain('宿主隔离状态读取异常');
      expect(h.reload).not.toHaveBeenCalled();
    } finally {
      if (originalIsolationDesc) {
        Object.defineProperty(h.scope, 'isolationKey', originalIsolationDesc);
      } else {
        h.scope.isolationKey = '';
      }
    }
  });

  it('步骤 4C-2：宿主保存失败且期间原地复用数组切换聊天时，不回滚污染新聊天内存并如实说明', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    const switchedChatMessages = [{ is_user: false, mes: '新聊天 B 的首楼消息', send_date: '2026-12-25 12:00' }];
    h.save.mockImplementationOnce(async () => {
      // 模拟 SillyTavern 原地清空并复用同一 chat 数组加载新聊天
      h.chat.splice(0, h.chat.length, ...JSON.parse(JSON.stringify(switchedChatMessages)));
      h.scope.chatKey = 'chat-switched-on-save-error';
      throw new Error('网络中断导致保存失败');
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);

    expect(result.status).toBe('commit_failed_rolled_back');
    expect(result.error).toContain('宿主保存失败');
    expect(result.error).toContain('聊天已切换');
    expect(result.error).toContain('网络中断导致保存失败');
    expect(h.chat).toEqual(switchedChatMessages);
  });

  it.each([
    { switched: true, reuseArray: true },
    { switched: true, reuseArray: false },
    { switched: false, reuseArray: true },
    { switched: false, reuseArray: false },
  ])('R6：宿主保存失败，写入后消息全部克隆，切换聊天=$switched，原地复用数组=$reuseArray', async ({ switched, reuseArray }) => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const original = h.chat[0];
    original.TavernDB_ACU_NativeSwipeState = { '': { version: 2, slot: 0 } };
    const before = structuredClone(original);
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();
    let written = '';
    h.save.mockImplementationOnce(async () => {
      written = JSON.stringify(h.chat);
      if (reuseArray) h.chat.splice(0, h.chat.length, ...JSON.parse(written));
      else h.chat = JSON.parse(written);
      if (switched) h.scope.chatKey = 'branch';
      throw new Error('保存中断');
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);
    expect(result.status).toBe('commit_failed_rolled_back');
    expect(result.error).toContain(switched ? '聊天已切换' : '已恢复内存聊天');
    expect(written).toContain('recoveryBackup');
    expect(written).not.toContain('TavernDB_ACU_NativeSwipeState');
    expect(original).toEqual(before);
    if (switched) expect(JSON.stringify(h.chat)).toBe(written);
    else expect(h.chat).toEqual([before]);
  });

  it('步骤 4C-2：宿主保存失败且期间仅切换隔离标识（聊天未变）时，仍须回滚原聊天内存', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = chatWithFrame(source);
    const beforeSnapshot = JSON.parse(JSON.stringify(h.chat));
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    h.save.mockImplementationOnce(async () => {
      h.scope.isolationKey = 'iso-other-on-save-error';
      throw new Error('磁盘已满');
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);

    expect(result.status).toBe('commit_failed_rolled_back');
    expect(result.error).toContain('已恢复内存聊天');
    expect(result.error).toContain('磁盘已满');
    expect(h.chat).toEqual(beforeSnapshot);
  });

  it('步骤 4C 复核修复：提交前、保存后与重载期间作用域变化均返回结构化 scopeChanged 与 scopeChangeKind，重载普通错误不置位', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });

    // (1) 提交前切聊天
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p1 = await prepareV2Recovery_ACU();
    h.scope.chatKey = 'chat-other';
    const r1 = await commitPreparedV2Recovery_ACU(p1.planId!);
    expect(r1).toMatchObject({ status: 'commit_failed_rolled_back', scopeChanged: true, scopeChangeKind: 'chat' });

    // (2) 提交前仅切隔离标识
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p2 = await prepareV2Recovery_ACU();
    h.scope.isolationKey = 'iso-2';
    const r2 = await commitPreparedV2Recovery_ACU(p2.planId!);
    expect(r2).toMatchObject({ status: 'commit_failed_rolled_back', scopeChanged: true, scopeChangeKind: 'isolation' });

    // (3) 保存后切聊天
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p3 = await prepareV2Recovery_ACU();
    h.save.mockImplementationOnce(async () => {
      h.scope.chatKey = 'chat-after-save';
      h.chat.splice(0, h.chat.length, { is_user: false, mes: '新聊天首楼' });
    });
    const r3 = await commitPreparedV2Recovery_ACU(p3.planId!);
    expect(r3).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'chat' });

    // (4) 保存后仅切隔离标识
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p4 = await prepareV2Recovery_ACU();
    h.save.mockImplementationOnce(async () => {
      h.scope.isolationKey = 'iso-after-save';
    });
    const r4 = await commitPreparedV2Recovery_ACU(p4.planId!);
    expect(r4).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'isolation' });

    // (5) SQLite 重载期间切聊天
    h.storageMode = 'sqlite';
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p5 = await prepareV2Recovery_ACU();
    h.reload.mockImplementationOnce(async () => {
      h.scope.chatKey = 'chat-during-reload';
      h.chat.splice(0, h.chat.length, { is_user: false, mes: '重载期间切到的新聊天' });
    });
    const r5 = await commitPreparedV2Recovery_ACU(p5.planId!);
    expect(r5).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'chat' });

    // (6) SQLite 重载期间仅切隔离标识
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p6 = await prepareV2Recovery_ACU();
    h.reload.mockImplementationOnce(async () => {
      h.scope.isolationKey = 'iso-during-reload';
    });
    const r6 = await commitPreparedV2Recovery_ACU(p6.planId!);
    expect(r6).toMatchObject({ status: 'committed_postcondition_failed', scopeChanged: true, scopeChangeKind: 'isolation' });

    // (7) SQLite 重载抛出包含「已切换」字样的普通错误且作用域未变 -> 不置位 scopeChanged
    h.chat = chatWithFrame(source);
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const p7 = await prepareV2Recovery_ACU();
    h.reload.mockRejectedValueOnce(new Error('存储驱动已切换到降级状态'));
    const r7 = await commitPreparedV2Recovery_ACU(p7.planId!);
    expect(r7.status).toBe('committed_postcondition_failed');
    expect(r7.scopeChanged).toBeUndefined();
    expect(r7.scopeChangeKind).toBeUndefined();
  });

  it('步骤 4C 复核修复：无 chatId 宿主（__host_without_chat_id__）下 chatKey 未更新但原地复用数组切到不同首楼聊天且保存失败时，补比首楼指纹不回滚污染新聊天', async () => {
    const source = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑'], [' 1 ', '副本']]) });
    h.chat = [{ is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '原聊天首楼', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: source } } }];
    h.scope.chatKey = 'recovery-test';
    h.scope.isolationKey = '';
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();

    const otherChat = [{ is_user: false, name: '鲍勃', send_date: '2026-12-25 11:00', mes: '另一个聊天的首楼' }];
    h.save.mockImplementationOnce(async () => {
      // 无 chatId 宿主且 chatKey 尚未更新（仍为 'recovery-test'），仅原地清空并加载新聊天首楼
      h.chat.splice(0, h.chat.length, ...JSON.parse(JSON.stringify(otherChat)));
      throw new Error('保存连接断开');
    });

    const result = await commitPreparedV2Recovery_ACU(prepared.planId!);

    expect(result).toMatchObject({
      status: 'commit_failed_rolled_back',
      scopeChanged: true,
      scopeChangeKind: 'chat',
    });
    expect(result.error).toContain('聊天已切换');
    expect(h.chat).toEqual(otherChat);

    // 同一聊天仅替换 chat[0] 对象引用（固有首楼指纹相同）且保存失败 -> 仍正常回滚，不误判切换
    h.chat = [{ is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '原聊天首楼', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: source } } }];
    const beforeSame = JSON.parse(JSON.stringify(h.chat));
    const preparedSame = await prepareV2Recovery_ACU();
    h.save.mockImplementationOnce(async () => {
      h.chat[0] = JSON.parse(JSON.stringify(h.chat[0]));
      throw new Error('临时写入失败');
    });
    const sameResult = await commitPreparedV2Recovery_ACU(preparedSame.planId!);
    expect(sameResult.status).toBe('commit_failed_rolled_back');
    expect(sameResult.scopeChanged).toBeUndefined();
    expect(sameResult.error).toContain('已恢复内存聊天');
    expect(h.chat).toEqual(beforeSame);
  });

  it('K3C：处理前原始备份保留有效容器中损坏的数据槽，不导出其他槽位，不改动聊天', () => {
    const chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': 'bad-slot', other: 'unrelated' } },
      { is_user: false, TavernDB_ACU_IsolatedData: JSON.stringify({ '': ['bad-array'] }) },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': false } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': null } },
      { is_user: false, TavernDB_ACU_IsolatedData: { other: 'unrelated' } },
    ];
    const before = JSON.stringify(chat);
    const exported = exportCurrentChatRawV2FramesBackup_ACU('', chat);
    expect(exported.frameCount).toBe(3);
    expect(exported.frames).toEqual([
      { messageIndex: 0, aiFloor: 1, malformed: true, rawIsolatedData: 'bad-slot' },
      { messageIndex: 1, aiFloor: 2, malformed: true, rawIsolatedData: ['bad-array'] },
      { messageIndex: 2, aiFloor: 3, malformed: true, rawIsolatedData: false },
    ]);
    expect(JSON.stringify(chat)).toBe(before);
    expect(h.save).not.toHaveBeenCalled();
  });

  it('缺口 5：exportCurrentChatRawV2FramesBackup_ACU 导出畸形帧、损坏隔离容器、仅含 recoveryBackup 的槽位及 recoveryBackupHistory', () => {
    const existingBackup = {
      version: 1 as const,
      createdAt: 100,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 1,
      storageFrame: frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '旧剑']]) }),
    };
    const historyBackup = {
      version: 1 as const,
      createdAt: 200,
      recoveryKind: 'current_table_archive' as const,
      sourceMessageIndex: 1,
      storageFrame: frame({ kind: 'full', createdAt: 2, reason: 'manual', data: data([['1', '次旧剑']]) }),
    };
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: { seq: 1, operations: [] } } } } },
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { recoveryBackup: existingBackup, recoveryBackupHistory: [historyBackup] } } },
      { is_user: false, TavernDB_ACU_IsolatedData: '{corrupt-json' },
    ];

    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.chat);

    expect(exported.frameCount).toBe(3);
    expect(exported.frames[0]).toMatchObject({
      messageIndex: 0,
      aiFloor: 1,
      malformed: true,
      storageVersionMarker: 2,
      storageFrame: { version: 2, logEntries: { seq: 1, operations: [] } },
    });
    expect(exported.frames[1]).toMatchObject({
      messageIndex: 1,
      aiFloor: 2,
      recoveryBackup: existingBackup,
      recoveryBackupHistory: [historyBackup],
    });
    expect(exported.frames[1].storageFrame).toBeUndefined();
    expect(exported.frames[2]).toMatchObject({
      messageIndex: 2,
      aiFloor: 3,
      malformed: true,
      rawIsolatedData: '{corrupt-json',
    });
  });

  it('缺口 6：temporary_sheet_anchor_convergence 在多帧聊天收敛时会把更早 full checkpoint 降级为 seq<=0 的 checkpoint_fallback，避免造成双根且不覆盖已有非空 recoveryBackup', async () => {
    const template = {
      mate: { type: 'acu', version: 1 },
      sheet_global: {
        uid: 'global_state',
        name: '全局数据表',
        content: [['row_id', 'cur_time']],
        sourceData: { ddl: 'CREATE TABLE global_state (row_id INTEGER PRIMARY KEY, cur_time TEXT);' },
        updateConfig: {},
        exportConfig: {},
        orderNo: 1,
      },
    } as any;
    const preExistingBackup = {
      version: 1 as const,
      createdAt: 50,
      recoveryKind: 'repaired_full_checkpoint' as const,
      sourceMessageIndex: 0,
      storageFrame: frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '更早备份']]) }),
    };
    const rootFrame = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '铁剑']]) });
    const laterFrame = frame(undefined, [{
      seq: 1,
      entryId: 'temp-anchor-floor-1',
      createdAt: 2,
      source: 'manual_crud',
      targetMessageIndex: 1,
      aiFloor: 2,
      filledSheetKeys: ['sheet_global'],
      changedSheetKeys: ['sheet_global'],
      groupKeys: [],
      operations: [{
        kind: 'sql_sheet_batch',
        sheetKey: 'sheet_global',
        tableName: 'quanjushujubiao',
        statements: ["INSERT INTO quanjushujubiao (row_id, cur_time) VALUES (1, '2026-08-07 00:20')"],
        reason: 'system',
      }],
    }]);
    h.chat = [
      {
        is_user: false,
        TavernDB_ACU_ScopedConfig: {
          version: 1,
          template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(template) } },
        },
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: rootFrame,
            recoveryBackup: preExistingBackup,
          },
        },
      },
      {
        is_user: false,
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: laterFrame,
          },
        },
      },
    ];

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('recoverable_temporary_sheet_anchor');
    expect(prepared.sourceMessageIndex).toBe(1);

    const committed = await commitPreparedV2Recovery_ACU(prepared.planId!);
    expect(committed.status).toBe('committed');

    // 只有一个 full checkpoint，位于楼层 1
    const tag0 = h.chat[0].TavernDB_ACU_IsolatedData[''];
    const tag1 = h.chat[1].TavernDB_ACU_IsolatedData[''];
    expect(tag0.storageFrame.checkpoint).toBeUndefined();
    expect(tag0.storageFrame.logEntries[0].seq).toBeLessThanOrEqual(0);
    expect(tag0.storageFrame.logEntries[0].operations[0]).toMatchObject({
      kind: 'data_replace',
      reason: 'checkpoint_fallback',
    });
    // 原有非空 recoveryBackup 不被覆盖，新备份追加到 recoveryBackupHistory
    expect(tag0.recoveryBackup).toEqual(preExistingBackup);
    expect(tag0.recoveryBackupHistory).toHaveLength(1);
    expect(tag0.recoveryBackupHistory[0].storageFrame).toEqual(rootFrame);

    expect(tag1.storageFrame.checkpoint).toMatchObject({ kind: 'full', reason: 'integrity_repair' });
    expect(tag1.recoveryBackup.storageFrame).toEqual(laterFrame);

    // 再次诊断必须健康（非 redundant_full_checkpoint）
    const afterDiagnosis = await prepareV2Recovery_ACU();
    expect(afterDiagnosis.status).toBe('healthy');
  });

  it('阻断 3：temporary_sheet_anchor_convergence 移除旧过渡根前备份到对应楼层 recoveryBackup（含无 storageFrame 楼层）且可导出', async () => {
    const template = {
      mate: { type: 'acu', version: 1 },
      sheet_global: {
        uid: 'global_state',
        name: '全局数据表',
        content: [['row_id', 'cur_time']],
        sourceData: { ddl: 'CREATE TABLE global_state (row_id INTEGER PRIMARY KEY, cur_time TEXT);' },
        updateConfig: {},
        exportConfig: {},
        orderNo: 1,
      },
    } as any;
    const rootFrame = frame({ kind: 'full', createdAt: 1, reason: 'init', data: data([['1', '旧铁剑']]) });
    const compatOnFloor1NoFrame = {
      version: 1 as const,
      kind: 'compat_replay_transition' as const,
      createdAt: 10,
      data: data([['1', '旧铁剑']]),
      cutoff: { messageIndex: 1, seq: 0, operationIndex: 0 },
      tolerances: ['legacy_meta_update_ddl'],
    };
    const spv79OnSource = {
      version: 1 as const,
      kind: 'spv79_duplicate_row_id_transition' as const,
      createdAt: 15,
      data: data([['1', '旧铁剑']]),
      cutoff: { messageIndex: 2, seq: 0, operationIndex: 0 },
    };
    const laterFrame = frame(undefined, [{
      seq: 1,
      entryId: 'temp-anchor-floor-2-transition',
      createdAt: 20,
      source: 'manual_crud',
      targetMessageIndex: 2,
      aiFloor: 3,
      filledSheetKeys: ['sheet_global'],
      changedSheetKeys: ['sheet_global'],
      groupKeys: [],
      operations: [{
        kind: 'sql_sheet_batch',
        sheetKey: 'sheet_global',
        tableName: 'quanjushujubiao',
        statements: ["INSERT INTO quanjushujubiao (row_id, cur_time) VALUES (1, '2026-08-07 00:20')"],
        reason: 'system',
      }],
    }]);
    h.chat = [
      {
        is_user: false,
        TavernDB_ACU_ScopedConfig: {
          version: 1,
          template: { '': { mode: 'chat_override', isolationKey: '', templateStr: JSON.stringify(template) } },
        },
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: rootFrame,
          },
        },
      },
      {
        is_user: false,
        TavernDB_ACU_IsolatedData: {
          '': {
            compatTransitionCheckpoint: compatOnFloor1NoFrame,
          },
        },
      },
      {
        is_user: false,
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: laterFrame,
            spv79TransitionCheckpoint: spv79OnSource,
          },
        },
      },
    ];

    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.status).toBe('recoverable_temporary_sheet_anchor');
    const committed = await commitPreparedV2Recovery_ACU(prepared.planId!);
    expect(committed.status).toBe('committed');

    const tag1 = h.chat[1].TavernDB_ACU_IsolatedData[''];
    const tag2 = h.chat[2].TavernDB_ACU_IsolatedData[''];
    expect(tag1.compatTransitionCheckpoint).toBeUndefined();
    expect(tag2.spv79TransitionCheckpoint).toBeUndefined();
    expect(tag1.recoveryBackup).toMatchObject({
      version: 1,
      recoveryKind: 'temporary_sheet_anchor_convergence',
      failedMessageIndex: 1,
      compatTransitionCheckpoint: compatOnFloor1NoFrame,
    });
    expect(tag2.recoveryBackup).toMatchObject({
      version: 1,
      recoveryKind: 'temporary_sheet_anchor_convergence',
      failedMessageIndex: 2,
      storageFrame: JSON.parse(JSON.stringify(laterFrame)),
      spv79TransitionCheckpoint: spv79OnSource,
    });

    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.chat);
    expect(exported.frames.find(f => f.messageIndex === 1)?.recoveryBackup?.compatTransitionCheckpoint).toEqual(compatOnFloor1NoFrame);
    expect(exported.frames.find(f => f.messageIndex === 2)?.recoveryBackup?.spv79TransitionCheckpoint).toEqual(spv79OnSource);
  });

  it('阻断 5：commitPreparedV2Recovery_ACU 公共提交链仅写回/回滚受影响楼层，不抹掉提交前或保存 await 期间新增的用户消息', async () => {
    const dupSource = frame({
      kind: 'full',
      createdAt: 1,
      reason: 'init',
      data: data([['1', '铁剑'], ['1', '重复铁剑']]),
    });

    // (1) prepare 后、commit 前末尾新增用户消息 -> 提交成功且不抹掉该用户消息
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: dupSource } } },
    ];
    const prepared1 = await prepareV2Recovery_ACU();
    expect(prepared1.status).toBe('recoverable_repaired_checkpoint');
    const userMsg1 = { is_user: true, mes: '等锁期间用户发言' };
    h.chat.push(userMsg1);

    const committed1 = await commitPreparedV2Recovery_ACU(prepared1.planId!);
    expect(committed1.status).toBe('committed');
    expect(h.chat).toHaveLength(2);
    expect(h.chat[1]).toBe(userMsg1);

    // (2) 保存 await 期间末尾新增用户消息且保存失败 -> 受影响楼层回滚，新增用户消息保留
    h.chat = [
      { is_user: false, TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: JSON.parse(JSON.stringify(dupSource)) } } },
    ];
    const beforeFloor0 = JSON.parse(JSON.stringify(h.chat[0]));
    const prepared2 = await prepareV2Recovery_ACU();
    expect(prepared2.status).toBe('recoverable_repaired_checkpoint');
    const userMsg2 = { is_user: true, mes: '保存 await 期间用户发言' };
    h.save.mockImplementationOnce(async () => {
      h.chat.push(userMsg2);
      throw new Error('保存失败');
    });

    const failed2 = await commitPreparedV2Recovery_ACU(prepared2.planId!);
    expect(failed2.status).toBe('commit_failed_rolled_back');
    expect(failed2.error).toContain('宿主保存失败，已恢复内存聊天');
    expect(h.chat).toHaveLength(2);
    expect(h.chat[0]).toEqual(beforeFloor0);
    expect(h.chat[1]).toBe(userMsg2);
  });

});

