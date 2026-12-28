import { captureChatOperationScope_ACU } from '../../../src/service/runtime/chat-operation-scope';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chat: [] as any[],
  migration: vi.fn(),
  reload: vi.fn(),
  transaction: vi.fn(),
  persist: vi.fn(),
  ensureProvider: vi.fn(),
  getActiveProvider: vi.fn(),
  setCurrentData: vi.fn(),
  currentChatKey: 'chat-a',
  currentIsolationKey: 'scope-a',
}));

vi.mock('../../../src/shared/utils', () => ({
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({ getChatArray_ACU: () => mocks.chat }));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return mocks.currentChatKey; },
  currentJsonTableData_ACU: null,
  isAutoUpdatingCard_ACU: false,
  getCurrentIsolationKey_ACU: () => mocks.currentIsolationKey,
  _set_currentJsonTableData_ACU: mocks.setCurrentData,
}));
vi.mock('../../../src/service/table/table-service', () => ({
  ensureLegacyStorageMigratedBeforeWrite_ACU: mocks.migration,
  persistTablesToChatMessage_ACU: mocks.persist,
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  ensureStorageProviderReady_ACU: mocks.ensureProvider,
  getActiveStorageProvider: mocks.getActiveProvider,
  reloadStorageProvider: mocks.reload,
}));
vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: mocks.transaction,
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn(async () => ({ ok: true, action: 'none' })),
}));

import { classifyPersistRejection_ACU, runSqliteRuntimeMutationCommit_ACU, runTableUpdateCommit_ACU } from '../../../src/service/table/table-update-commit';
import { captureAiMessageSnapshot_ACU } from '../../../src/data/gateways/chat-message-snapshot';
import {
  clearRuntimeOnlyPendingSheets_ACU,
  markRuntimeOnlyPendingSheets_ACU,
  readRuntimeOnlyPendingSheets_ACU,
  registerRuntimeOnlyPendingFlusher_ACU,
} from '../../../src/service/table/runtime-only-pending-state';

function options(reason: string) {
  return {
    source: 'system' as const,
    reason,
    writeSet: [{ kind: 'all' as const }],
    targetMessageIndex: -1,
    targetSheetKeys: null,
  };
}

describe('runTableUpdateCommit_ACU migration gate', () => {
  beforeEach(() => {
    mocks.currentChatKey = 'chat-a';
    mocks.currentIsolationKey = 'scope-a';
    mocks.migration.mockReset().mockResolvedValue({ success: false, error: 'mixed storage evidence insufficient' });
    mocks.reload.mockReset();
    mocks.transaction.mockReset();
    mocks.persist.mockReset();
    mocks.ensureProvider.mockReset();
    mocks.getActiveProvider.mockReset().mockReturnValue(null);
    mocks.setCurrentData.mockReset();
    clearRuntimeOnlyPendingSheets_ACU();
    registerRuntimeOnlyPendingFlusher_ACU(null);
  });

  it('mixed/legacy 迁移失败时不执行 apply、事务或持久化', async () => {
    const apply = vi.fn();

    const result = await runTableUpdateCommit_ACU(options('test_mixed_gate'), apply);

    expect(result).toEqual({
      success: false,
      error: 'mixed storage evidence insufficient',
      errorCategory: 'infrastructure',
    });
    expect(apply).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });

  it('SQLite mutation 同样在 provider 写入前被 migration gate 拦截', async () => {
    const result = await runSqliteRuntimeMutationCommit_ACU({
      ...options('test_sqlite_mixed_gate'),
      sql: 'UPDATE sheet_0 SET value = ?',
      params: ['changed'],
      mapValue: () => 'unreachable',
    });

    expect(result).toEqual({
      success: false,
      error: 'mixed storage evidence insufficient',
      errorCategory: 'infrastructure',
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.ensureProvider).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it('AI 等待期间切换聊天后 fail-loud，禁止进入事务与 apply', async () => {
    const apply = vi.fn();
    mocks.migration.mockImplementation(async () => {
      mocks.currentChatKey = 'chat-b';
      mocks.currentIsolationKey = 'scope-b';
      return { success: true, migrated: false };
    });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_scope_switch_guard'),
      chatKey: 'chat-a',
      isolationKey: 'scope-a',
    }, apply);

    expect(result).toMatchObject({
      success: false,
      errorCategory: 'precondition',
      error: expect.stringContaining('聊天已切换'),
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });

  it('RuntimeRevision 错误不再分类为 conflict，未知提交错误统一归为 infrastructure', async () => {
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockRejectedValueOnce(Object.assign(new Error('[RuntimeRevision] 表 sheet_0 已变化'), {
      name: 'TableRuntimeRevisionConflictError',
    }));

    const result = await runTableUpdateCommit_ACU(options('test_runtime_conflict'), vi.fn());

    expect(result).toEqual({
      success: false,
      error: '[RuntimeRevision] 表 sheet_0 已变化',
      errorCategory: 'infrastructure',
    });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });

  it('persist 前只读拒绝空 row_id，且不会调用持久化或修复数据', async () => {
    const invalidData: any = {
      mate: { type: 'acu', version: 1 },
      sheet_0: {
        uid: 'sheet_0',
        name: '损坏表',
        content: [['row_id', '名称'], ['', '未分配身份']],
      },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));

    const result = await runTableUpdateCommit_ACU(options('test_row_identity_guard'), async () => ({
      success: true,
      tableData: invalidData,
      value: 'unreachable',
    }));

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('sheetKey=sheet_0, rowIndex=1 的 row_id 为空') });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(invalidData.sheet_0.content[1][0]).toBe('');
  });

  it('persist 前拒绝重复 row_id，并提供可定位的行号', async () => {
    const invalidData: any = {
      mate: { type: 'acu', version: 1 },
      sheet_0: {
        uid: 'sheet_0',
        name: '损坏表',
        content: [['row_id', '名称'], ['stable', '第一行'], ['stable', '第二行']],
      },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));

    const result = await runTableUpdateCommit_ACU(options('test_duplicate_row_identity_guard'), async () => ({
      success: true,
      tableData: invalidData,
    }));

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('sheetKey=sheet_0, rowIndex=2 的 row_id 重复：stable') });
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it('将 workingDataMode=none 透传给事务层，并允许 apply 使用预计算结果', async () => {
    const precomputedData: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: { uid: 'sheet_target', name: '目标表', content: [['row_id'], ['r1']] },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (transactionOptions: any, task: any) => {
      expect(transactionOptions.workingDataMode).toBe('none');
      return task({ runCommit: async (commitTask: any) => commitTask() }, null);
    });
    mocks.persist.mockResolvedValue({ saved: true, messageIndex: 1 });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_precomputed_commit'),
      workingDataMode: 'none',
      targetSheetKeys: ['sheet_target'],
    }, async ({ workingData }) => ({ success: true, tableData: precomputedData, value: workingData }));

    expect(result).toMatchObject({ success: true, value: null, tableData: precomputedData });
  });

  it('表格持久化失败时回滚同提交暂存的附属状态', async () => {
    const data: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: { uid: 'sheet_target', name: '目标表', content: [['row_id'], ['r1']] },
    };
    const rollback = vi.fn();
    const beforePersist = vi.fn(() => ({ rollback }));
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));
    mocks.persist.mockResolvedValue({ saved: false, error: 'host save failed' });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_before_persist_rollback'),
      targetSheetKeys: ['sheet_target'],
    }, async () => ({
      success: true,
      tableData: data,
      persist: { beforePersist },
    }));

    expect(result).toMatchObject({ success: false, error: 'host save failed', errorCategory: 'infrastructure' });
    expect(beforePersist).toHaveBeenCalledWith(data);
    expect(rollback).toHaveBeenCalledOnce();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });

  it('回放宽容、写入严格：persist 拒绝按成因分类——写时探针拒绝可重试(model)，兼容只读门闸不可重试(precondition)', async () => {
    const data: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: { uid: 'sheet_target', name: '目标表', content: [['row_id'], ['r1']] },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));
    const apply = async () => ({ success: true, tableData: data });

    // 写时严格探针：本次增量叠加到目标楼层历史上撞 UNIQUE——是这份 AI 结果的问题，
    // 历史没被写坏，chunk 级重试应把错误反馈给模型重新生成。
    mocks.persist.mockResolvedValueOnce({
      saved: false,
      error: 'V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：第 1 条语句失败: INSERT INTO t (row_id) VALUES (1) → UNIQUE constraint failed: t.row_id',
    });
    const guarded = await runTableUpdateCommit_ACU({ ...options('test_write_guard'), targetSheetKeys: ['sheet_target'] }, apply);
    expect(guarded).toMatchObject({ success: false, errorCategory: 'model', error: expect.stringContaining('写入时基底与回放基底不一致') });
    expect(mocks.reload).not.toHaveBeenCalled();

    // 兼容只读门闸：聊天历史本身只能宽容回放，重试 AI 修不好历史——不重试，指向显式恢复。
    mocks.persist.mockResolvedValueOnce({
      saved: false,
      error: 'V2 写入前检测到聊天历史仅可经兼容宽容回放读出（严格回放失败：x），不能继续写入；请在数据管理 → 「诊断 V2 数据恢复」中把兼容回放结果固化为过渡根后重试。',
    });
    const readonly = await runTableUpdateCommit_ACU({ ...options('test_compat_readonly'), targetSheetKeys: ['sheet_target'] }, apply);
    expect(readonly).toMatchObject({ success: false, errorCategory: 'precondition', error: expect.stringContaining('兼容宽容回放读出') });
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });

  it('表格持久化成功后保留同提交暂存的附属状态', async () => {
    const data: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: { uid: 'sheet_target', name: '目标表', content: [['row_id'], ['r1']] },
    };
    const rollback = vi.fn();
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));
    mocks.persist.mockResolvedValue({ saved: true, messageIndex: 1 });

    const result = await runTableUpdateCommit_ACU({ ...options('test_before_persist_success'), targetSheetKeys: ['sheet_target'] }, async () => ({
      success: true,
      tableData: data,
      persist: { beforePersist: () => ({ rollback }) },
    }));

    expect(result.success).toBe(true);
    expect(rollback).not.toHaveBeenCalled();
  });

  it('增量提交只校验目标表，不因未写入表的既有坏行重复扫描并阻断', async () => {
    const data: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: {
        uid: 'sheet_target',
        name: '目标表',
        content: [['row_id', '名称'], ['target-1', '正常']],
      },
      sheet_untouched: {
        uid: 'sheet_untouched',
        name: '未修改表',
        content: [['row_id', '名称'], ['', '历史坏行']],
      },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));
    mocks.persist.mockResolvedValue({ saved: true, messageIndex: 1 });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_scoped_row_identity_guard'),
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_target' }],
      targetSheetKeys: ['sheet_target'],
    }, async () => ({
      success: true,
      tableData: data,
      value: 'saved',
    }));

    expect(result).toMatchObject({ success: true, value: 'saved', saved: true });
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({
      targetSheetKeys: ['sheet_target'],
      tableData: data,
    }));
  });

  it('全量提交仍校验全部表，不能借范围收窄绕过坏行', async () => {
    const data: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: {
        uid: 'sheet_target',
        name: '目标表',
        content: [['row_id', '名称'], ['target-1', '正常']],
      },
      sheet_broken: {
        uid: 'sheet_broken',
        name: '损坏表',
        content: [['row_id', '名称'], ['', '坏行']],
      },
    };
    mocks.migration.mockResolvedValue({ success: true, migrated: false });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));

    const result = await runTableUpdateCommit_ACU({
      ...options('test_full_row_identity_guard'),
      targetSheetKeys: null,
    }, async () => ({ success: true, tableData: data }));

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('sheetKey=sheet_broken, rowIndex=1 的 row_id 为空'),
    });
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});


describe('runTableUpdateCommit_ACU runtime-only 未落盘登记与写回', () => {
  const scope = { chatKey: 'chat-a', isolationKey: 'scope-a' };
  const data: any = {
    mate: { type: 'acu', version: 1 },
    sheet_a: { uid: 'sheet_a', name: '表A', content: [['row_id'], ['1']] },
    sheet_b: { uid: 'sheet_b', name: '表B', content: [['row_id'], ['1']] },
  };

  beforeEach(() => {
    mocks.currentChatKey = 'chat-a';
    mocks.currentIsolationKey = 'scope-a';
    mocks.migration.mockReset().mockResolvedValue({ success: true, migrated: false });
    mocks.reload.mockReset();
    mocks.transaction.mockReset().mockImplementation(async (_options: any, task: any) => task({
      runCommit: async (commitTask: any) => commitTask(),
    }, null));
    mocks.persist.mockReset().mockResolvedValue({ saved: true, messageIndex: 1 });
    mocks.setCurrentData.mockReset();
    clearRuntimeOnlyPendingSheets_ACU();
    registerRuntimeOnlyPendingFlusher_ACU(null);
  });

  it('外部来源 skipChatSave 提交按写集登记待落盘表，不写聊天', async () => {
    const result = await runTableUpdateCommit_ACU({
      source: 'manual_crud',
      reason: 'insertRow:sqlite',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      revisionWriteSet: [{ kind: 'row', sheetKey: 'sheet_a', rowId: '1' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data, value: 1 }));

    expect(result).toMatchObject({ success: true, saved: true });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(readRuntimeOnlyPendingSheets_ACU(scope)).toEqual({ scope: captureChatOperationScope_ACU(), all: false, sheetKeys: ['sheet_a'] });
  });

  it('kind:all 的外部 skipChatSave 写集按当前全部表登记', async () => {
    await runTableUpdateCommit_ACU({
      source: 'raw_sql_batch',
      reason: 'raw_sql_batch',
      writeSet: [{ kind: 'all' }],
      targetMessageIndex: -1,
      targetSheetKeys: null,
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data }));

    expect(readRuntimeOnlyPendingSheets_ACU(scope)).toEqual({ scope: captureChatOperationScope_ACU(), all: false, sheetKeys: ['sheet_a', 'sheet_b'] });
  });

  it('非外部来源（填表 import 候选 / 运行时恢复）的 skipChatSave 不登记', async () => {
    await runTableUpdateCommit_ACU({
      source: 'group_fill',
      reason: 'executeCardUpdateCore',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: -1,
      targetSheetKeys: null,
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data }));
    await runTableUpdateCommit_ACU({
      source: 'import',
      reason: 'importTableAsJson',
      writeSet: [{ kind: 'all' }],
      targetMessageIndex: -1,
      targetSheetKeys: null,
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data }));

    expect(readRuntimeOnlyPendingSheets_ACU(scope)).toBeNull();
  });

  it('普通持久化提交在开启事务前先触发已注册的写回；flush 自身提交不再触发', async () => {
    const flusher = vi.fn(async () => ({ flushed: true, sheetKeys: ['sheet_a'] }));
    registerRuntimeOnlyPendingFlusher_ACU(flusher);
    await runTableUpdateCommit_ACU({
      source: 'manual_crud',
      reason: 'insertRow:sqlite',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data }));
    expect(flusher).not.toHaveBeenCalled();

    const order: string[] = [];
    flusher.mockImplementation(async (reason: string) => { order.push(`flush:${reason}`); return { flushed: true, sheetKeys: ['sheet_a'] }; });
    mocks.transaction.mockImplementation(async (_options: any, task: any) => {
      order.push('transaction');
      return task({ runCommit: async (commitTask: any) => commitTask() }, null);
    });

    await runTableUpdateCommit_ACU({
      source: 'group_fill',
      reason: 'executeCardUpdateCore',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
    }, async () => ({ success: true, tableData: data }));
    expect(order).toEqual(['flush:executeCardUpdateCore', 'transaction']);

    flusher.mockClear();
    await runTableUpdateCommit_ACU({
      source: 'system',
      reason: 'runtime_only_flush:test',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
      pendingScope: captureChatOperationScope_ACU(),
    }, async () => ({ success: true, tableData: data }));
    expect(flusher).not.toHaveBeenCalled();
  });

  it('写回失败不阻断本次提交', async () => {
    registerRuntimeOnlyPendingFlusher_ACU(vi.fn(async () => { throw new Error('flush exploded'); }));
    await runTableUpdateCommit_ACU({
      source: 'manual_crud',
      reason: 'insertRow:sqlite',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
      skipChatSave: true,
    }, async () => ({ success: true, tableData: data }));

    const result = await runTableUpdateCommit_ACU({
      source: 'manual_crud',
      reason: 'updateRow:sqlite',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }],
      targetMessageIndex: 0,
      targetSheetKeys: ['sheet_a'],
    }, async () => ({ success: true, tableData: data, value: true }));
    expect(result.success).toBe(true);
    expect(mocks.persist).toHaveBeenCalledTimes(1);
  });
});

describe('runTableUpdateCommit_ACU stage_only 判别联合（计划 5.3）', () => {
  beforeEach(() => {
    mocks.currentChatKey = 'chat-a';
    mocks.currentIsolationKey = 'scope-a';
    mocks.migration.mockReset().mockResolvedValue({ success: true, migrated: false });
    mocks.reload.mockReset();
    mocks.transaction.mockReset();
    mocks.persist.mockReset();
    mocks.ensureProvider.mockReset();
    mocks.getActiveProvider.mockReset().mockReturnValue(null);
    mocks.setCurrentData.mockReset();
    clearRuntimeOnlyPendingSheets_ACU();
    registerRuntimeOnlyPendingFlusher_ACU(null);
  });

  it('stage_only 不调用 migration、bridge gate、persist，只更新运行时快照', async () => {
    const stagedData: any = {
      mate: { type: 'acu', version: 1 },
      sheet_target: { uid: 'sheet_target', name: '目标表', content: [['row_id'], ['r1']] },
    };
    mocks.transaction.mockImplementation(async (transactionOptions: any, task: any) => {
      expect(transactionOptions.workingDataMode).toBe('none');
      return task({ runCommit: async (commitTask: any) => commitTask() }, null);
    });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_stage_only_commit'),
      commitMode: 'stage_only',
      workingDataMode: 'none',
      targetSheetKeys: ['sheet_target'],
    }, async () => ({ success: true, tableData: stagedData, value: 'staged' }));

    expect(result).toMatchObject({ success: true, value: 'staged', saved: false });
    expect(mocks.migration).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).toHaveBeenCalledTimes(1);
  });

  it('stage_only 在应用阶段检测到聊天切换时 fail-closed', async () => {
    mocks.transaction.mockImplementation(async (_options: any, task: any) => {
      mocks.currentChatKey = 'chat-b';
      mocks.currentIsolationKey = 'scope-b';
      return task({ runCommit: async (commitTask: any) => commitTask() }, null);
    });

    const result = await runTableUpdateCommit_ACU({
      ...options('test_stage_only_scope_guard'),
      commitMode: 'stage_only',
      chatKey: 'chat-a',
      isolationKey: 'scope-a',
    }, async () => ({ success: true, tableData: { mate: { type: 'acu', version: 1 } } }));

    expect(result).toMatchObject({
      success: false,
      errorCategory: 'precondition',
      error: expect.stringContaining('聊天已切换'),
    });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
  });
});


describe('填表请求提交边界', () => {
  const data: any = { sheet_a: { content: [['row_id'], ['1']] } };
  beforeEach(() => {
    mocks.chat.splice(0, mocks.chat.length, { is_user: false, mes: '原回复', swipe_id: 0 });
    mocks.currentChatKey = 'chat-a';
    mocks.currentIsolationKey = 'scope-a';
    mocks.migration.mockReset().mockResolvedValue({ success: true, migrated: false });
    mocks.reload.mockReset();
    mocks.setCurrentData.mockReset();
    mocks.persist.mockReset().mockResolvedValue({ saved: true, messageIndex: 0 });
    mocks.transaction.mockReset().mockImplementation(async (_opts, task) => task({ runCommit: async (commit: any) => commit() }, null));
    clearRuntimeOnlyPendingSheets_ACU();
    registerRuntimeOnlyPendingFlusher_ACU(null);
  });
  it.each(['before', 'lock', 'apply', 'staged'] as const)('取消发生于 %s 时不保存、不发布结果', async phase => {
    const controller = new AbortController();
    const apply = vi.fn(async () => {
      if (phase === 'apply') controller.abort();
      return { success: true, tableData: data, persist: { beforePersist: () => {
        if (phase === 'staged') controller.abort();
        return { rollback };
      } } };
    });
    const rollback = vi.fn();
    if (phase === 'before') controller.abort();
    if (phase === 'lock') mocks.transaction.mockImplementationOnce(async (_opts, task) => {
      controller.abort();
      return task({ runCommit: async (commit: any) => commit() }, null);
    });
    const result = await runTableUpdateCommit_ACU({ ...options('cancel'), signal: controller.signal }, apply);
    expect(result).toMatchObject({ success: false, aborted: true });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.setCurrentData).not.toHaveBeenCalled();
    if (phase === 'before' || phase === 'lock') expect(apply).not.toHaveBeenCalled();
    if (phase === 'staged') expect(rollback).toHaveBeenCalledOnce();
  });
  it('等待提交锁期间同楼层对象和正文被改写仍提交，启动正文快照不变', async () => {
    const targetSnapshot = captureAiMessageSnapshot_ACU(mocks.chat, 0);
    mocks.transaction.mockImplementationOnce(async (_opts, task) => {
      mocks.chat[0] = { ...mocks.chat[0], mes: '第三方修改后的正文', swipe_id: 1 };
      return task({ runCommit: async (commit: any) => commit() }, null);
    });
    const apply = vi.fn(async () => ({ success: true, tableData: data }));
    const result = await runTableUpdateCommit_ACU({ ...options('floor'), targetMessageIndex: 0, targetSnapshot }, apply);
    expect(result).toMatchObject({ success: true });
    expect(apply).toHaveBeenCalledOnce();
    expect(mocks.persist).toHaveBeenCalledOnce();
    expect(targetSnapshot.body).toBe('原回复');
    expect(mocks.chat[0].mes).toBe('第三方修改后的正文');
  });
  it.each(['missing', 'user'] as const)('等待提交锁期间目标楼层 %s 时仍拒绝', async changed => {
    const targetSnapshot = captureAiMessageSnapshot_ACU(mocks.chat, 0);
    mocks.transaction.mockImplementationOnce(async (_opts, task) => {
      if (changed === 'missing') mocks.chat.splice(0);
      else mocks.chat[0].is_user = true;
      return task({ runCommit: async (commit: any) => commit() }, null);
    });
    const apply = vi.fn();
    const result = await runTableUpdateCommit_ACU({ ...options('stale'), targetMessageIndex: 0, targetSnapshot }, apply);
    expect(result).toMatchObject({ success: false, diagnosticCode: 'table_fill_target_stale', errorCategory: 'precondition' });
    expect(apply).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it('classifyPersistRejection_ACU 将结构性 repair/缺锚点/聊天切换/目标楼层变更及 write-guard 结构/后缀冲突归类为 precondition', () => {
    expect(classifyPersistRejection_ACU('V2 写入前检测到结构性 replay repair，不能自动收敛或继续写入。')).toBe('precondition');
    expect(classifyPersistRejection_ACU('V2 storage contains frames but no full checkpoint anchor; refusing to create')).toBe('precondition');
    expect(classifyPersistRejection_ACU('目标聊天已切换，已拒绝旧的表格保存。')).toBe('precondition');
    expect(classifyPersistRejection_ACU('target AI message changed before persist; abort stale table write.')).toBe('precondition');
    expect(classifyPersistRejection_ACU('V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致）')).toBe('model');
    expect(classifyPersistRejection_ACU('V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：table zhujuexinxibiao has no column named location_name')).toBe('precondition');
    expect(classifyPersistRejection_ACU('V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：no such table: missing_tbl')).toBe('precondition');
    expect(classifyPersistRejection_ACU('V2 写入被拒绝：本次增量与聊天历史回放状态不一致（写入时基底与回放基底不一致），已阻止写出不可严格回放的历史：早期楼层增量导致后续楼层 #8 无法严格回放：UNIQUE constraint failed')).toBe('precondition');
    expect(classifyPersistRejection_ACU('host disk full')).toBe('infrastructure');
  });

  it('旧存储迁移后 reloadStorageProvider 降级时中止提交并透传原因', async () => {
    mocks.migration.mockResolvedValueOnce({ success: true, migrated: true });
    mocks.reload.mockResolvedValueOnce({ ok: false, degraded: true, failureCode: 'sqlite_hydrate_failed', error: 'schema mismatch' });
    const apply = vi.fn();

    const result = await runTableUpdateCommit_ACU(options('migration_reload_degraded'), apply);

    expect(result).toMatchObject({
      success: false,
      errorCategory: 'infrastructure',
      error: expect.stringContaining('schema mismatch'),
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it('旧同步 SQL provider 已发布但不支持原地恢复，重载降级时保留 reloadResult.error', async () => {
    const validData: any = {
      mate: { type: 'acu', version: 1 },
      sheet_0: { uid: 'sheet_0', name: '测试表', content: [['row_id', '名称'], ['1', '值']] },
    };
    mocks.migration.mockResolvedValueOnce({ success: true, migrated: false });
    mocks.transaction.mockImplementationOnce(async (_opts, task) => task({ runCommit: async (commit: any) => commit() }, null));
    mocks.persist.mockResolvedValueOnce({ saved: false, error: 'host save failed' });
    mocks.reload.mockResolvedValueOnce({ ok: false, degraded: true, failureCode: 'sqlite_fallback', error: 'reload degraded reason' });

    const result = await runTableUpdateCommit_ACU(options('rollback_reload_degraded'), async () => ({
      success: true,
      tableData: validData,
      mutationResult: { changes: 1, errors: [] },
    }));

    expect(result.success).toBe(false);
    expect(result.error).toContain('host save failed');
    expect(result.error).toContain('reload degraded reason');
  });

  it('当前域有未落盘登记且活跃 SQLite provider 处于 wasm 崩溃待恢复态时跳过冷重载并归 infrastructure', async () => {
    mocks.currentChatKey = '';
    mocks.currentIsolationKey = 'scope-a';
    mocks.migration.mockResolvedValueOnce({ success: true, migrated: false });
    mocks.transaction.mockImplementationOnce(async (_opts, task) => task({ runCommit: async (commit: any) => commit() }, null));
    mocks.getActiveProvider.mockReturnValue({
      mode: 'sqlite',
      hasPendingWasmCrashRecovery_ACU: () => true,
    });
    markRuntimeOnlyPendingSheets_ACU(
      { chatKey: 'current-chat', isolationKey: 'scope-a' },
      { all: false, sheetKeys: ['sheet_0'] },
    );

    const result = await runTableUpdateCommit_ACU({
      ...options('pending_wasm_crash_skip_reload'),
      chatKey: 'current-chat',
      isolationKey: 'scope-a',
      signal: new AbortController().signal,
    }, async () => ({
      success: false,
      error: 'SQLite wasm runtime crash',
      errorCategory: 'infrastructure',
    }));

    expect(result.success).toBe(false);
    expect(result.errorCategory).toBe('infrastructure');
    expect(result.error).toContain('存在未写入聊天的改动，已停止重新载入以免覆盖');
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(readRuntimeOnlyPendingSheets_ACU({ chatKey: '', isolationKey: 'scope-a' })).toEqual({
      scope: captureChatOperationScope_ACU(),
      all: false,
      sheetKeys: ['sheet_0'],
    });
  });

  it('连续崩溃无登记时重载损坏实例；普通 SQL 未发布失败不重载', async () => {
    // 1. 无未落盘登记
    mocks.migration.mockResolvedValueOnce({ success: true, migrated: false });
    mocks.transaction.mockImplementationOnce(async (_opts, task) => task({ runCommit: async (commit: any) => commit() }, null));
    mocks.getActiveProvider.mockReturnValue({
      mode: 'sqlite',
      hasPendingWasmCrashRecovery_ACU: () => true,
    });
    mocks.reload.mockResolvedValueOnce({ ok: true, degraded: false });

    const resNoPending = await runTableUpdateCommit_ACU({
      ...options('no_pending_still_reload'),
      signal: new AbortController().signal,
    }, async () => ({
      success: false,
      error: 'SQLite wasm runtime crash',
      errorCategory: 'infrastructure',
    }));
    expect(resNoPending.success).toBe(false);
    expect(mocks.reload).toHaveBeenCalledTimes(1);

    // 2. 有未落盘登记但非 wasm 崩溃待恢复态
    mocks.reload.mockClear();
    mocks.migration.mockResolvedValueOnce({ success: true, migrated: false });
    mocks.transaction.mockImplementationOnce(async (_opts, task) => task({ runCommit: async (commit: any) => commit() }, null));
    mocks.getActiveProvider.mockReturnValue({
      mode: 'sqlite',
      hasPendingWasmCrashRecovery_ACU: () => false,
    });
    mocks.reload.mockResolvedValueOnce({ ok: true, degraded: false });
    markRuntimeOnlyPendingSheets_ACU(
      { chatKey: 'chat-a', isolationKey: 'scope-a' },
      { all: false, sheetKeys: ['sheet_0'] },
    );

    const resNonWasmFail = await runTableUpdateCommit_ACU({
      ...options('non_wasm_unpublished'),
      signal: new AbortController().signal,
    }, async () => ({
      success: false,
      error: 'regular sql failure',
      errorCategory: 'model',
    }));
    expect(resNonWasmFail.success).toBe(false);
    expect(resNonWasmFail.error).not.toContain('已停止重新载入以免覆盖');
    expect(mocks.reload).not.toHaveBeenCalled();
  });
});
