/**
 * tests/service/template/template-seed-pollution-migration-scope.test.ts
 *
 * 复现并验证 template-seed-pollution-migration.ts 的跨聊天保护：
 * - 原地复用 chat 数组切换聊天后，commitSeedMigration_ACU 不得直接提交到 B；
 * - 等写事务锁期间切聊天后，不得写入或保存到 B；
 * - 保存失败期间切聊天，commit/rollback 均不得把 A 的 beforeChat 写回 B；
 * - 保存成功期间切聊天，如实说明原聊天已保存并跳过后续 SQLite reload；
 * - 仍在原聊天（含仅切隔离标识、首次获得 chatId）时，失败回滚行为不变。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { CHAT_SHEET_GUIDE_FIELD_ACU } from '../../../src/data/storage/chat-history';

const state = vi.hoisted(() => ({
  sharedChat: [] as any[],
  chatKey: 'chat-A',
  isolationKey: 'iso-a',
  storageMode: 'native' as 'native' | 'sqlite',
  saveCount: 0,
  saveStrictHook: null as null | (() => Promise<void>),
  reloadCount: 0,
  settings: {
    seedMigrationEnabled: true,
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

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: state.settings,
  get currentChatFileIdentifier_ACU() { return state.chatKey; },
  getCurrentIsolationKey_ACU: () => state.isolationKey,
  get currentJsonTableData_ACU() { return null; },
}));

vi.mock('../../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => state.storageMode,
}));

vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: vi.fn(async () => {
    state.reloadCount += 1;
    return { ok: true, degraded: false };
  }),
  didSqliteFallbackAfterReload_ACU: vi.fn(() => false),
}));

import {
  prepareSeedMigration_ACU,
  commitSeedMigration_ACU,
  rollbackSeedMigration_ACU,
  hasSeedMigrationPlan_ACU,
} from '../../../src/service/template/template-seed-pollution-migration';
import {
  _resetTableWriteTransactionLocksForTest_ACU,
  runTableWriteTransaction_ACU,
} from '../../../src/service/table/table-write-transaction';

function setHostChatId(chatId: string | undefined): void {
  _set_SillyTavern_API_ACU(chatId === undefined
    ? ({ chatMetadata: {} } as any)
    : ({ chatId, chatMetadata: {} } as any));
}

function makePollutedGuideSheet(name: string, seedValue: string) {
  return {
    uid: 'sheet_x',
    name,
    content: [['row_id', 'code', 'name'], ['1', 'C1', seedValue]],
    seedRows: [['1', 'C1', seedValue], ['2', 'C2', '保留项']],
    sourceData: {
      ddl: `CREATE TABLE t ( -- ${name}\n  row_id INTEGER PRIMARY KEY, -- 行号\n  code TEXT UNIQUE, -- 编码\n  name TEXT -- 名称\n);`,
    },
    updateConfig: {},
    exportConfig: {},
    orderNo: 0,
  };
}

function makeChatA(isolationKey = 'iso-a') {
  return [
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:00',
      mes: '聊天 A 首楼',
      [CHAT_SHEET_GUIDE_FIELD_ACU]: {
        version: 2,
        tags: {
          [isolationKey]: {
            data: {
              mate: { type: 'chatSheets', version: 1 },
              sheet_x: makePollutedGuideSheet('A表', 'A铁剑'),
            },
          },
        },
      },
    },
    { is_user: true, name: '玩家', send_date: '2026-12-25 10:01', mes: '聊天 A 二楼' },
  ];
}

function makeChatB(isolationKey = 'iso-a') {
  return [
    {
      is_user: false,
      name: '鲍勃',
      send_date: '2026-12-25 11:00',
      mes: '聊天 B 首楼',
      [CHAT_SHEET_GUIDE_FIELD_ACU]: {
        version: 2,
        tags: {
          [isolationKey]: {
            data: {
              mate: { type: 'chatSheets', version: 1 },
              sheet_b: {
                uid: 'sheet_b',
                name: 'B表',
                content: [['row_id', 'code', 'name'], ['1', 'B1', 'B圣剑']],
                seedRows: [['1', 'B1', 'B圣剑']],
              },
            },
          },
        },
      },
    },
  ];
}

function switchInPlaceToChatB(nextChatId = 'chat-B', nextChatKey = 'chat-B', nextIso = 'iso-a') {
  state.sharedChat.splice(0, state.sharedChat.length, ...makeChatB(nextIso));
  setHostChatId(nextChatId);
  state.chatKey = nextChatKey;
  state.isolationKey = nextIso;
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetTableWriteTransactionLocksForTest_ACU();
  state.sharedChat.splice(0, state.sharedChat.length, ...makeChatA('iso-a'));
  state.chatKey = 'chat-A';
  state.isolationKey = 'iso-a';
  state.storageMode = 'native';
  state.saveCount = 0;
  state.saveStrictHook = null;
  state.reloadCount = 0;
  state.settings.seedMigrationEnabled = true;
  (globalThis as any).currentJsonTableData_ACU = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_x: {
      uid: 'sheet_x',
      name: 'A表',
      content: [['row_id', 'code', 'name'], ['1', 'C1', 'A铁剑']],
    },
  };
  setHostChatId('chat-A');
});

afterEach(() => {
  delete (globalThis as any).currentJsonTableData_ACU;
  _set_SillyTavern_API_ACU(null);
});

describe('template-seed-pollution-migration 跨聊天保护', () => {
  it('prepare 后原地复用数组切换到聊天 B，commit 不得写入或保存到 B', async () => {
    const prep = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep.status).toBe('plan_ready');
    if (prep.status !== 'plan_ready') return;

    switchInPlaceToChatB();
    const snapshotB = structuredClone(state.sharedChat);

    const res = await commitSeedMigration_ACU(prep.plan.planId, { confirm: true });

    expect(res.status).toBe('commit_failed_rolled_back');
    expect(state.saveCount).toBe(0);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(hasSeedMigrationPlan_ACU(prep.plan.planId)).toBe(false);
  });

  it('等写事务锁期间原地切换到聊天 B，commit 获锁后不得写入或保存到 B', async () => {
    const prep = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep.status).toBe('plan_ready');
    if (prep.status !== 'plan_ready') return;

    let releaseLock!: () => void;
    const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
    let enteredLock!: () => void;
    const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

    const blocker = runTableWriteTransaction_ACU({
      source: 'system',
      reason: 'hold_lock',
      isolationKey: 'iso-a',
      writeSet: [{ kind: 'all' }],
      maintenanceMode: 'exclusive',
    }, async () => {
      enteredLock();
      await lockHeld;
    });
    await lockEntered;

    const commitPromise = commitSeedMigration_ACU(prep.plan.planId, { confirm: true });
    // 等锁期间切换到 B
    switchInPlaceToChatB();
    const snapshotB = structuredClone(state.sharedChat);
    releaseLock();
    await blocker;

    const res = await commitPromise;
    expect(res.status).toBe('commit_failed_rolled_back');
    expect(state.saveCount).toBe(0);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('commit 保存失败期间原地切换到聊天 B，不得把 A 的 beforeChat 回滚覆盖进 B', async () => {
    const prep = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep.status).toBe('plan_ready');
    if (prep.status !== 'plan_ready') return;

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB();
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('host save failed');
    };

    const res = await commitSeedMigration_ACU(prep.plan.planId, { confirm: true });

    expect(res.status).toBe('commit_failed_rolled_back');
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0].mes).toBe('聊天 B 首楼');
    expect(hasSeedMigrationPlan_ACU(prep.plan.planId)).toBe(false);
  });

  it('commit 保存成功期间切换到聊天 B，应如实说明原聊天已保存并跳过 SQLite reload', async () => {
    state.storageMode = 'sqlite';
    const prep = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep.status).toBe('plan_ready');
    if (prep.status !== 'plan_ready') return;

    state.saveStrictHook = async () => {
      switchInPlaceToChatB();
    };

    const res = await commitSeedMigration_ACU(prep.plan.planId, { confirm: true });

    expect(res.status).toBe('committed_postcondition_failed');
    expect(res.error).toContain('已保存');
    expect(state.saveCount).toBe(1);
    expect(state.reloadCount).toBe(0);
  });

  it('rollback 保存失败期间原地切换到聊天 B，不得把 A 的 beforeChat 覆盖进 B', async () => {
    const prep = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep.status).toBe('plan_ready');
    if (prep.status !== 'plan_ready') return;

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB();
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('rollback save failed');
    };

    const res = await rollbackSeedMigration_ACU(prep.plan.planId);

    expect(res.status).toBe('commit_failed_rolled_back');
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0].mes).toBe('聊天 B 首楼');
  });

  it('仍在原聊天 A 但保存失败期间仅切换隔离标识或首次获得 chatId 时，仍正常回滚 A 的内存', async () => {
    // 场景 1：仅切换隔离标识
    const prep1 = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep1.status).toBe('plan_ready');
    if (prep1.status !== 'plan_ready') return;
    const beforeA1 = structuredClone(state.sharedChat);

    state.saveStrictHook = async () => {
      state.isolationKey = 'iso-other';
      throw new Error('save fail iso');
    };
    const res1 = await commitSeedMigration_ACU(prep1.plan.planId, { confirm: true });
    expect(res1.status).toBe('commit_failed_rolled_back');
    expect(state.sharedChat).toEqual(beforeA1);

    // 场景 2：同一聊天首次获得 chatKey（chatId 存在、chatKey 从空变为实际值）
    state.sharedChat.splice(0, state.sharedChat.length, ...makeChatA('iso-a'));
    state.isolationKey = 'iso-a';
    setHostChatId('chat-A-first');
    state.chatKey = '';
    const prep2 = prepareSeedMigration_ACU({ isolationKey: 'iso-a' });
    expect(prep2.status).toBe('plan_ready');
    if (prep2.status !== 'plan_ready') return;
    const beforeA2 = structuredClone(state.sharedChat);

    state.saveStrictHook = async () => {
      state.chatKey = 'chat-A-first';
      throw new Error('save fail first id');
    };
    const res2 = await commitSeedMigration_ACU(prep2.plan.planId, { confirm: true });
    expect(res2.status).toBe('commit_failed_rolled_back');
    expect(state.sharedChat).toEqual(beforeA2);
  });
});
