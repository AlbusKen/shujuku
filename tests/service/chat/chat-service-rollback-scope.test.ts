/**
 * tests/service/chat/chat-service-rollback-scope.test.ts
 *
 * 复现并验证 chat-service.ts 8 处保存失败回滚与异步写入前的跨聊天保护：
 * 1. ensureV2BoundaryCheckpointForRetainedBuffer_ACU (717-724)
 * 2. purgeOldLayerData_ACU (2238-2253)
 * 3. commitManualRefillSheetSnapshotInRangeAtomic_ACU (3672-3677)
 * 4. establishManualRefillTemplateRoot_ACU (3800-3809)
 * 5. clearManualRefillSessionAtomic_ACU (3970-3974)
 * 6. rebuildFullCheckpointAtomic_ACU (4286-4297)
 * 7. replaceManualRefillSheetBaselineInRangeAtomic_ACU (4395-4401)
 * 8. clearManualRefillSheetDataInRange_ACU (4442-4450)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import { NATIVE_SWIPE_TABLE_FIELD_ACU } from '../../../src/data/repositories/chat-message-data-repo';

const state = vi.hoisted(() => ({
  sharedChat: [] as any[],
  chatKey: 'chat-A',
  isolationKey: 'iso-a',
  saveCount: 0,
  saveStrictHook: null as null | (() => Promise<void>),
  foldVectorMirrorHook: null as null | (() => Promise<void>),
  cleanupUnreachableCount: 0,
  settings: {
    retainRecentLayers: 1,
    dataIsolationEnabled: true,
    dataIsolationCode: 'iso-a',
  } as any,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => state.sharedChat,
  getChatLength_ACU: () => state.sharedChat.length,
  getLastMessageIndex_ACU: () => state.sharedChat.length - 1,
  saveChatToHost_ACU: vi.fn(async () => {
    state.saveCount += 1;
  }),
  saveChatToHostCoalesced_ACU: vi.fn(async () => {
    state.saveCount += 1;
  }),
  openChatSaveCoalescing_ACU: vi.fn(),
  closeChatSaveCoalescing_ACU: vi.fn(),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: vi.fn(async () => {
    state.saveCount += 1;
    if (state.saveStrictHook) await state.saveStrictHook();
  }),
  stopGeneration_ACU: vi.fn(),
  deleteLastMessage_ACU: vi.fn(),
  setChatMessages_ACU: vi.fn(async () => true),
  emitMessageUpdated_ACU: vi.fn(),
  refreshMessageBlock_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../../src/service/runtime/state-manager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    settings_ACU: state.settings,
    get currentChatFileIdentifier_ACU() { return state.chatKey; },
    getCurrentIsolationKey_ACU: () => state.isolationKey,
    currentJsonTableData_ACU: null,
  };
});

vi.mock('../../../src/service/vector/summary-vector-index-storage-service', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/vector/summary-vector-index-storage-service')>();
  return {
    ...actual,
    deleteSummaryVectorIndexExternal_ACU: vi.fn(async () => {}),
    cleanupUnreachableSummaryVectorIndexFiles_ACU: vi.fn(async () => {
      state.cleanupUnreachableCount += 1;
      return { deletedPaths: [], retainedPaths: [], failedDeletes: [], blockedByReachability: [] };
    }),
  };
});

vi.mock('../../../src/service/vector/summary-vector-mirror-fold', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/vector/summary-vector-mirror-fold')>();
  return {
    ...actual,
    foldSummaryVectorMirrorAtBoundary_ACU: vi.fn(async (...args: Parameters<typeof actual.foldSummaryVectorMirrorAtBoundary_ACU>) => {
      if (state.foldVectorMirrorHook) {
        await state.foldVectorMirrorHook();
        return { folded: false, files: [] };
      }
      return actual.foldSummaryVectorMirrorAtBoundary_ACU(...args);
    }),
  };
});

import {
  RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU,
  ensureV2BoundaryCheckpointForRetainedBuffer_ACU,
  purgeOldLayerData_ACU,
  commitManualRefillSheetSnapshotInRangeAtomic_ACU,
  establishManualRefillTemplateRoot_ACU,
  clearManualRefillSessionAtomic_ACU,
  rebuildFullCheckpointAtomic_ACU,
  replaceManualRefillSheetBaselineInRangeAtomic_ACU,
  clearManualRefillSheetDataInRange_ACU,
} from '../../../src/service/chat/chat-service';
import { registerMaterialCheckpointFloorSync_ACU } from '../../../src/service/chat/material-checkpoint-sync';
import { buildCanonicalFullCheckpoint_ACU } from '../../../src/service/table/canonical-checkpoint-builder';
import {
  _resetTableWriteTransactionLocksForTest_ACU,
  runTableWriteTransaction_ACU,
} from '../../../src/service/table/table-write-transaction';

function setHostChatId(chatId: string | undefined): void {
  _set_SillyTavern_API_ACU(chatId === undefined ? ({} as any) : ({ chatId } as any));
}

function makeSheet(uid: string, name: string, rows: string[][]) {
  return {
    uid,
    name,
    content: [['row_id', '物品'], ...rows],
    sourceData: {},
    updateConfig: {},
    exportConfig: {},
    orderNo: 0,
  } as any;
}

function makeFullCheckpointTag(
  isolationKey: string,
  messageIndex: number,
  aiFloor: number,
  sheet: any,
  reason: 'init' | 'manual' = 'init',
) {
  const data = { mate: { type: 'chatSheets', version: 1 }, [sheet.uid]: sheet } as any;
  const built = buildCanonicalFullCheckpoint_ACU({
    createdAt: 1000,
    reason,
    data,
    event: { filledSheetKeys: [sheet.uid], changedSheetKeys: [sheet.uid], groupKeys: [] },
    context: { messageIndex, aiFloor, isolationKey, reason },
  });
  if (!built.checkpoint) throw new Error(built.error);
  return {
    _acu_storage_version: 2,
    storageFrame: {
      version: 2,
      checkpoint: built.checkpoint,
      headRevision: `cp-${messageIndex}`,
      logEntries: [],
    },
  };
}

function buildCompactableChatA(isolationKey = 'iso-a') {
  // 需要 aiCount >= retainCount(1) + buffer(20) + 1 = 22 个 AI 楼层
  const aiCount = RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU + 3;
  const sheetA = makeSheet('sheet_a', 'A表', [['1', 'A旧数据']]);
  const chat: any[] = [];
  for (let i = 0; i < aiCount; i += 1) {
    const msg: any = {
      is_user: false,
      name: '艾莉丝',
      send_date: `2026-12-25 10:${String(i).padStart(2, '0')}`,
      mes: `聊天 A AI #${i}`,
    };
    if (i === 0) {
      msg.TavernDB_ACU_IsolatedData = {
        [isolationKey]: makeFullCheckpointTag(isolationKey, 0, 1, sheetA, 'init'),
      };
    } else if (i === 1) {
      msg.TavernDB_ACU_IsolatedData = {
        [isolationKey]: { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
      };
    }
    chat.push(msg);
  }
  return chat;
}

function buildSimpleChatA(isolationKey = 'iso-a', withFullCheckpoint = true) {
  const sheetA = makeSheet('sheet_a', 'A表', [['1', 'A物品']]);
  const msg0: any = {
    is_user: false,
    name: '艾莉丝',
    send_date: '2026-12-25 10:00',
    mes: '聊天 A 首楼',
    TavernDB_ACU_IsolatedData: {
      [isolationKey]: withFullCheckpoint
        ? makeFullCheckpointTag(isolationKey, 0, 1, sheetA, 'init')
        : { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
    },
    [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
      [isolationKey]: { version: 2, activeBody: 'A-swipe' },
    },
  };
  const msg1: any = {
    is_user: true,
    name: '玩家',
    send_date: '2026-12-25 10:01',
    mes: '继续',
  };
  const msg2: any = {
    is_user: false,
    name: '艾莉丝',
    send_date: '2026-12-25 10:02',
    mes: '聊天 A 二楼',
    TavernDB_ACU_IsolatedData: {
      [isolationKey]: {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        manualRefillSessionV1: { runId: 'run-a', startedAt: 1000 },
      },
    },
  };
  return [msg0, msg1, msg2];
}

function buildChatB(length = 3, isolationKey = 'iso-a') {
  const sheetB = makeSheet('sheet_b', 'B表', [['1', 'B专属圣剑']]);
  const chat: any[] = [];
  for (let i = 0; i < length; i += 1) {
    const msg: any = {
      is_user: false,
      name: '鲍勃',
      send_date: `2026-12-25 11:${String(i).padStart(2, '0')}`,
      mes: `聊天 B AI #${i}`,
    };
    if (i === 0) {
      msg.TavernDB_ACU_IsolatedData = {
        [isolationKey]: makeFullCheckpointTag(isolationKey, 0, 1, sheetB, 'init'),
      };
      msg[NATIVE_SWIPE_TABLE_FIELD_ACU] = {
        [isolationKey]: { version: 2, activeBody: 'B-swipe-keep' },
      };
    }
    chat.push(msg);
  }
  return chat;
}

function switchInPlaceToChatB(length = 3) {
  state.sharedChat.splice(0, state.sharedChat.length, ...buildChatB(length, 'iso-a'));
  setHostChatId('chat-B');
  state.chatKey = 'chat-B';
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetTableWriteTransactionLocksForTest_ACU();
  state.chatKey = 'chat-A';
  state.isolationKey = 'iso-a';
  state.saveCount = 0;
  state.saveStrictHook = null;
  state.foldVectorMirrorHook = null;
  state.cleanupUnreachableCount = 0;
  state.settings.retainRecentLayers = 1;
  state.settings.dataIsolationEnabled = true;
  state.settings.dataIsolationCode = 'iso-a';
  setHostChatId('chat-A');
});

afterEach(() => {
  _set_SillyTavern_API_ACU(null);
});

describe('chat-service.ts 8 处跨聊天回滚与写入前核对', () => {
  it('1. ensureV2BoundaryCheckpointForRetainedBuffer_ACU：保存失败期间切到 B，不得把 A 的快照写回 B', async () => {
    const chatA = buildCompactableChatA('iso-a');
    state.sharedChat.splice(0, state.sharedChat.length, ...chatA);

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(chatA.length);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('boundary checkpoint save failed');
    };

    const res = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ reason: 'auto_update', save: true });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0].mes).toBe('聊天 B AI #0');
  });

  it('2. purgeOldLayerData_ACU：清理保存失败期间切到 B，不得把 A 的旧楼字段回滚写进 B', async () => {
    const chatA = buildCompactableChatA('iso-a');
    state.sharedChat.splice(0, state.sharedChat.length, ...chatA);

    let snapshotB: any[] = [];
    let call = 0;
    state.saveStrictHook = async () => {
      call += 1;
      if (call === 1) return; // 第 1 次是边界 checkpoint 保存成功
      // 第 2 次是清理旧楼后的严格保存：期间切到 B 并失败
      switchInPlaceToChatB(chatA.length);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('purge strict save failed');
    };

    await purgeOldLayerData_ACU();

    expect(state.saveCount).toBe(2);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0].mes).toBe('聊天 B AI #0');
    expect(state.sharedChat[0].TavernDB_ACU_IsolatedData['iso-a'].storageFrame.checkpoint.data.sheet_b.name).toBe('B表');
  });

  it('3. commitManualRefillSheetSnapshotInRangeAtomic_ACU：保存失败期间切到 B，不得把 A 的快照写回 B', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));
    const nextSheetA = makeSheet('sheet_a', 'A表', [['1', 'A新快照']]);

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('commit snapshot save failed');
    };

    const res = await commitManualRefillSheetSnapshotInRangeAtomic_ACU({
      isolationKey: 'iso-a',
      targetSheetKeys: ['sheet_a'],
      targetMessageIndices: [0, 2],
      snapshotData: { mate: { type: 'chatSheets', version: 1 }, sheet_a: nextSheetA } as any,
    });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('4. establishManualRefillTemplateRoot_ACU：保存失败期间切到 B，快照与 swipe 回滚均不得污染 B', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', false));
    const templateData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_a: makeSheet('sheet_a', 'A表', []),
    };

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('template root save failed');
    };

    const res = await establishManualRefillTemplateRoot_ACU({
      isolationKey: 'iso-a',
      targetSheetKeys: ['sheet_a'],
      targetMessageIndices: [0, 2],
      templateData,
    });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
    expect(state.sharedChat[0][NATIVE_SWIPE_TABLE_FIELD_ACU]).toEqual({
      'iso-a': { version: 2, activeBody: 'B-swipe-keep' },
    });
  });

  it('5. clearManualRefillSessionAtomic_ACU：保存失败期间切到 B，不得把 A 的会话元数据回滚进 B', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('clear session save failed');
    };

    const res = await clearManualRefillSessionAtomic_ACU('iso-a', { expectedRunId: 'run-a' });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('6. rebuildFullCheckpointAtomic_ACU：保存失败期间切到 B，不得把 A 的快照写回 B', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));
    const nextSheetA = makeSheet('sheet_a', 'A表', [['1', 'A重建']]);

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('rebuild full save failed');
    };

    const res = await rebuildFullCheckpointAtomic_ACU({
      isolationKey: 'iso-a',
      targetMessageIndex: 2,
      snapshotData: { mate: { type: 'chatSheets', version: 1 }, sheet_a: nextSheetA } as any,
    });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('7. replaceManualRefillSheetBaselineInRangeAtomic_ACU：保存失败期间切到 B，不得把 A 的快照写回 B', async () => {
    const chatA = buildSimpleChatA('iso-a', true);
    // 保留另一张表让清理 sheet_a 后仍维持整库 full checkpoint，真实走到 saveChatToHostStrict_ACU
    chatA[0].TavernDB_ACU_IsolatedData['iso-a'].storageFrame.checkpoint.data.sheet_other = makeSheet('sheet_other', '其他表', [['1', '保留']]);
    state.sharedChat.splice(0, state.sharedChat.length, ...chatA);
    const baseSheetA = makeSheet('sheet_a', 'A表', [['1', 'A新基底']]);

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('replace baseline save failed');
    };

    const res = await replaceManualRefillSheetBaselineInRangeAtomic_ACU({
      isolationKey: 'iso-a',
      targetSheetKeys: ['sheet_a'],
      targetMessageIndices: [0, 2],
      baselineData: { mate: { type: 'chatSheets', version: 1 }, sheet_a: baseSheetA } as any,
    });

    expect(res.success).toBe(false);
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('8. clearManualRefillSheetDataInRange_ACU：保存失败期间切到 B，不得把 A 的快照写回 B', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));

    let snapshotB: any[] = [];
    state.saveStrictHook = async () => {
      switchInPlaceToChatB(3);
      snapshotB = structuredClone(state.sharedChat);
      throw new Error('clear range save failed');
    };

    await expect(clearManualRefillSheetDataInRange_ACU([0, 2], ['sheet_a'])).rejects.toThrow('clear range save failed');
    expect(state.saveCount).toBe(1);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('等写锁期间原地切到 B 时，获锁后不得写入或保存到 B（以 clearManualRefillSessionAtomic_ACU 与 clearManualRefillSheetDataInRange_ACU 验证）', async () => {
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));

    let releaseLock!: () => void;
    const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
    let enteredLock!: () => void;
    const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

    const blocker = runTableWriteTransaction_ACU({
      source: 'system',
      reason: 'hold_chat_lock',
      isolationKey: 'iso-a',
      writeSet: [{ kind: 'all' }],
      maintenanceMode: 'exclusive',
    }, async () => {
      enteredLock();
      await lockHeld;
    });
    await lockEntered;

    const pSession = clearManualRefillSessionAtomic_ACU('iso-a', { expectedRunId: 'run-a' });
    const pClear = clearManualRefillSheetDataInRange_ACU([0, 2], ['sheet_a']);

    switchInPlaceToChatB(3);
    const snapshotB = structuredClone(state.sharedChat);
    releaseLock();
    await blocker;

    const sessionRes = await pSession;
    expect(sessionRes.success).toBe(false);
    await expect(pClear).rejects.toThrow(/聊天已切换/);
    expect(state.saveCount).toBe(0);
    expect(state.sharedChat).toEqual(snapshotB);
  });

  it('仍在原聊天 A（仅切隔离标识或首次获得 chatId）时，保存失败回滚行为保持不变', async () => {
    // 场景 1：仅切隔离标识
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));
    const beforeIso = structuredClone(state.sharedChat);
    state.saveStrictHook = async () => {
      state.isolationKey = 'iso-other';
      throw new Error('save fail iso');
    };
    const resIso = await clearManualRefillSessionAtomic_ACU('iso-a', { expectedRunId: 'run-a' });
    expect(resIso.success).toBe(false);
    expect(state.sharedChat).toEqual(beforeIso);

    // 场景 2：首次获得 chatId
    state.sharedChat.splice(0, state.sharedChat.length, ...buildSimpleChatA('iso-a', true));
    state.isolationKey = 'iso-a';
    state.chatKey = '';
    setHostChatId('');
    const beforeFirstId = structuredClone(state.sharedChat);
    state.saveStrictHook = async () => {
      setHostChatId('chat-A-first');
      state.chatKey = 'chat-A-first';
      throw new Error('save fail first id');
    };
    const resFirstId = await clearManualRefillSessionAtomic_ACU('iso-a', { expectedRunId: 'run-a' });
    expect(resFirstId.success).toBe(false);
    expect(state.sharedChat).toEqual(beforeFirstId);
  });

  it('R2B 复核顺手项4：边界 checkpoint 折叠镜像等待期间原地切到聊天 B 时，不调用 notifyMaterialCheckpointFloor_ACU 通知 B', async () => {
    const chatA = buildCompactableChatA('iso-a');
    state.sharedChat.splice(0, state.sharedChat.length, ...chatA);

    const notifiedChats: any[] = [];
    let listening = true;
    registerMaterialCheckpointFloorSync_ACU((chatArg, anchorIdx) => {
      if (!listening) return;
      notifiedChats.push({ firstMes: (chatArg as any[])[0]?.mes, anchorIdx });
    });

    let snapshotB: any[] = [];
    state.foldVectorMirrorHook = async () => {
      // 模拟折叠镜像异步等待期间原地复用数组切到聊天 B
      switchInPlaceToChatB(chatA.length);
      snapshotB = structuredClone(state.sharedChat);
    };

    try {
      const res = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ reason: 'auto_update', save: true });
      expect(res.success).toBe(false);
      expect(state.saveCount).toBe(0);
      expect(notifiedChats).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    } finally {
      listening = false;
    }
  });
});
