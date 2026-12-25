/**
 * tests/service/table/table-fill-boundary-staging-rollback-scope.test.ts
 *
 * 复现并验证 table-fill-boundary-staging.ts 的跨聊天保护：
 * - 严格保存失败期间宿主原地复用数组切换到聊天 B，不得把原聊天 A 的 beforeRefs 写回 B；
 * - 等写锁期间宿主原地切换到聊天 B（chatKey 尚未更新），获锁后不得写入或保存到 B；
 * - 仍在原聊天 A（含仅切隔离标识、首次获得 chatId）时，保存失败仍正常回滚原聊天 A。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';

const state = vi.hoisted(() => ({
  sharedChat: [] as any[],
  chatKey: 'chat-A',
  isolationKey: 'iso-a',
  saveCount: 0,
  saveStrictHook: null as null | (() => Promise<void>),
  settings: {
    storageMode: 'native',
    dataIsolationEnabled: true,
    dataIsolationCode: 'iso-a',
  } as any,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => state.sharedChat,
  saveChatToHostStrict_ACU: vi.fn(async () => {
    state.saveCount += 1;
    if (state.saveStrictHook) await state.saveStrictHook();
  }),
}));

vi.mock('../../../src/service/runtime/state-manager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    settings_ACU: state.settings,
    get currentChatFileIdentifier_ACU() { return state.chatKey; },
    getCurrentIsolationKey_ACU: () => state.isolationKey,
  };
});

import { buildCanonicalFullCheckpoint_ACU } from '../../../src/service/table/canonical-checkpoint-builder';
import { commitStagedSheetsAtFullBoundaryAtomic_ACU } from '../../../src/service/table/table-fill-boundary-staging';
import {
  _resetTableWriteTransactionLocksForTest_ACU,
  runTableWriteTransaction_ACU,
} from '../../../src/service/table/table-write-transaction';

function setHostChatId(chatId: string | undefined): void {
  _set_SillyTavern_API_ACU(chatId === undefined ? ({} as any) : ({ chatId } as any));
}

function makeSheet(name: string, rows: any[][]) {
  return {
    uid: 'sheet_a',
    name,
    content: rows,
    updateConfig: {},
    exportConfig: {},
    sourceData: {},
    orderNo: 0,
  } as any;
}

function buildChatA(isolationKey = 'iso-a') {
  const mate = { type: 'acu' };
  const fullSheet = makeSheet('A表', [['row_id', '值'], ['1', '旧值']]);
  const cp = buildCanonicalFullCheckpoint_ACU({
    createdAt: 1000,
    reason: 'manual',
    data: { mate, sheet_a: fullSheet },
    event: { filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [] },
    context: { messageIndex: 2, aiFloor: 2, isolationKey, reason: 'manual' },
  });
  if (!cp.checkpoint) throw new Error(cp.error);
  return [
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:00',
      mes: '聊天 A 首楼',
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
      },
    },
    { is_user: true, name: '玩家', send_date: '2026-12-25 10:01', mes: '继续' },
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:02',
      mes: '聊天 A 二楼',
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: {
          _acu_storage_version: 2,
          storageFrame: { version: 2, checkpoint: cp.checkpoint, headRevision: 'root-a', logEntries: [] },
        },
      },
    },
  ];
}

function buildChatB(isolationKey = 'iso-a') {
  const mate = { type: 'acu' };
  const fullSheetB = makeSheet('B表', [['row_id', '值'], ['1', 'B保留值']]);
  const cp = buildCanonicalFullCheckpoint_ACU({
    createdAt: 2000,
    reason: 'manual',
    data: { mate, sheet_a: fullSheetB },
    event: { filledSheetKeys: ['sheet_a'], changedSheetKeys: ['sheet_a'], groupKeys: [] },
    context: { messageIndex: 2, aiFloor: 2, isolationKey, reason: 'manual' },
  });
  if (!cp.checkpoint) throw new Error(cp.error);
  return [
    {
      is_user: false,
      name: '鲍勃',
      send_date: '2026-12-25 11:00',
      mes: '聊天 B 首楼',
    },
    { is_user: true, name: '玩家', send_date: '2026-12-25 11:01', mes: 'B提问' },
    {
      is_user: false,
      name: '鲍勃',
      send_date: '2026-12-25 11:02',
      mes: '聊天 B 回复',
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: {
          _acu_storage_version: 2,
          storageFrame: { version: 2, checkpoint: cp.checkpoint, headRevision: 'root-b', logEntries: [] },
        },
      },
    },
  ];
}

function stagedSnapshotA() {
  return {
    mate: { type: 'acu' },
    sheet_a: makeSheet('A表', [['row_id', '值'], ['1', 'A新暂存值']]),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetTableWriteTransactionLocksForTest_ACU();
  state.sharedChat.splice(0, state.sharedChat.length, ...buildChatA('iso-a'));
  state.chatKey = 'chat-A';
  state.isolationKey = 'iso-a';
  state.saveCount = 0;
  state.saveStrictHook = null;
  setHostChatId('chat-A');
});

afterEach(() => {
  _set_SillyTavern_API_ACU(null);
});

describe('table-fill-boundary-staging 跨聊天回滚与写入保护', () => {
  it('严格保存失败期间原地切换到聊天 B，不得把原聊天 A 的 beforeRefs 覆盖进 B', async () => {
    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildChatB('iso-a'));
      setHostChatId('chat-B');
      state.chatKey = 'chat-B';
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('strict save rejected');
    };

    const res = await commitStagedSheetsAtFullBoundaryAtomic_ACU('run-1', {
      chatKey: 'chat-A',
      isolationKey: 'iso-a',
      originalFullIndex: 2,
      stagedSnapshot: stagedSnapshotA(),
      targetSheetKeys: ['sheet_a'],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.diagnosticCode).toBe('boundary_strict_save_failed');
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0].mes).toBe('聊天 B 首楼');
  });

  it('等写事务锁期间原地切换到聊天 B 且 chatKey 尚未更新时，获锁后不得把 A 的暂存数据提交到 B', async () => {
    let releaseLock!: () => void;
    const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
    let enteredLock!: () => void;
    const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

    const blocker = runTableWriteTransaction_ACU({
      source: 'system',
      reason: 'hold_boundary_lock',
      isolationKey: 'iso-a',
      writeSet: [{ kind: 'all' }],
      maintenanceMode: 'exclusive',
    }, async () => {
      enteredLock();
      await lockHeld;
    });
    await lockEntered;

    const commitPromise = commitStagedSheetsAtFullBoundaryAtomic_ACU('run-2', {
      chatKey: 'chat-A',
      isolationKey: 'iso-a',
      originalFullIndex: 2,
      stagedSnapshot: stagedSnapshotA(),
      targetSheetKeys: ['sheet_a'],
    });

    // 模拟 1200ms 延迟窗口：chat 数组和宿主 chatId 已切到 B，但 currentChatFileIdentifier_ACU 仍为 chat-A
    state.sharedChat.splice(0, state.sharedChat.length, ...buildChatB('iso-a'));
    setHostChatId('chat-B');
    const snapshotB = structuredClone(state.sharedChat);
    releaseLock();
    await blocker;

    const res = await commitPromise;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.diagnosticCode).toBe('staging_scope_changed');
    expect(state.saveCount).toBe(0);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('仍在原聊天 A（含仅切隔离标识和首次获得 chatId）时，保存失败仍正常回滚 A 的内存', async () => {
    // 场景 1：仅切隔离标识
    const beforeA1 = structuredClone(state.sharedChat);
    state.saveStrictHook = async () => {
      state.isolationKey = 'iso-other';
      throw new Error('save failed iso');
    };
    const res1 = await commitStagedSheetsAtFullBoundaryAtomic_ACU('run-3', {
      chatKey: 'chat-A',
      isolationKey: 'iso-a',
      originalFullIndex: 2,
      stagedSnapshot: stagedSnapshotA(),
      targetSheetKeys: ['sheet_a'],
    });
    expect(res1.ok).toBe(false);
    expect(state.sharedChat).toEqual(beforeA1);

    // 场景 2：首次获得 chatId
    state.sharedChat.splice(0, state.sharedChat.length, ...buildChatA('iso-a'));
    state.isolationKey = 'iso-a';
    state.chatKey = '';
    setHostChatId('');
    const beforeA2 = structuredClone(state.sharedChat);
    state.saveStrictHook = async () => {
      setHostChatId('chat-A-first');
      state.chatKey = 'chat-A-first';
      throw new Error('save failed first id');
    };
    const res2 = await commitStagedSheetsAtFullBoundaryAtomic_ACU('run-4', {
      chatKey: '',
      isolationKey: 'iso-a',
      originalFullIndex: 2,
      stagedSnapshot: stagedSnapshotA(),
      targetSheetKeys: ['sheet_a'],
    });
    expect(res2.ok).toBe(false);
    expect(state.sharedChat).toEqual(beforeA2);
  });
});
