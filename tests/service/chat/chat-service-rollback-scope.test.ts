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
  saveHostHook: null as null | (() => Promise<void>),
  saveStrictHook: null as null | (() => Promise<void>),
  setChatMessagesHook: null as null | ((updates: any[], options?: any) => Promise<boolean>),
  setChatMessagesCalls: [] as Array<{ updates: any[]; options?: any }>,
  refreshMessageBlockCalls: [] as number[],
  emitMessageUpdatedCalls: [] as number[],
  deleteVectorExternalHook: null as null | ((manifest: any) => Promise<void>),
  deleteVectorExternalCalls: [] as any[],
  onGetIsolationKey: null as null | (() => void),
  replayV2Hook: null as null | ((chat: any[], isolationKey: string, options?: any) => Promise<void>),
  foldVectorMirrorHook: null as null | (() => Promise<void>),
  cleanupUnreachableCount: 0,
  currentJsonTableData: null as any,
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
    if (state.saveHostHook) await state.saveHostHook();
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
  setChatMessages_ACU: vi.fn(async (updates: any[], options?: any) => {
    state.setChatMessagesCalls.push({ updates, options });
    if (state.setChatMessagesHook) return state.setChatMessagesHook(updates, options);
    return true;
  }),
  emitMessageUpdated_ACU: vi.fn(async (index: number) => {
    state.emitMessageUpdatedCalls.push(index);
  }),
  refreshMessageBlock_ACU: vi.fn(async (index: number) => {
    state.refreshMessageBlockCalls.push(index);
    return undefined;
  }),
}));

vi.mock('../../../src/service/runtime/state-manager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    settings_ACU: state.settings,
    get currentChatFileIdentifier_ACU() { return state.chatKey; },
    getCurrentIsolationKey_ACU: () => {
      state.onGetIsolationKey?.();
      return state.isolationKey;
    },
    get currentJsonTableData_ACU() { return state.currentJsonTableData; },
  };
});

vi.mock('../../../src/service/vector/summary-vector-index-storage-service', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/vector/summary-vector-index-storage-service')>();
  return {
    ...actual,
    deleteSummaryVectorIndexExternal_ACU: vi.fn(async (manifest: any) => {
      state.deleteVectorExternalCalls.push(manifest);
      if (state.deleteVectorExternalHook) await state.deleteVectorExternalHook(manifest);
    }),
    cleanupUnreachableSummaryVectorIndexFiles_ACU: vi.fn(async () => {
      state.cleanupUnreachableCount += 1;
      return { deletedPaths: [], retainedPaths: [], failedDeletes: [], blockedByReachability: [] };
    }),
  };
});

vi.mock('../../../src/service/table/storage-frame-v2-replay', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/table/storage-frame-v2-replay')>();
  return {
    ...actual,
    loadTableStateFromFramesV2Detailed_ACU: vi.fn(async (...args: Parameters<typeof actual.loadTableStateFromFramesV2Detailed_ACU>) => {
      const result = await actual.loadTableStateFromFramesV2Detailed_ACU(...args);
      if (state.replayV2Hook) {
        await state.replayV2Hook(args[0], args[1], args[2]);
      }
      return result;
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
  replaceChatMessage_ACU,
  switchContentReplaceVersion_ACU,
  ensureManualCatchUpAnchorBeforeTarget_ACU,
  clearTableDataAtFloors_ACU,
  clearManualRefillIncrementalDataInRange_ACU,
} from '../../../src/service/chat/chat-service';
import { getTableDataFingerprint_ACU } from '../../../src/service/table/table-data-upgrade-audit';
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
  state.saveHostHook = null;
  state.saveStrictHook = null;
  state.setChatMessagesHook = null;
  state.setChatMessagesCalls = [];
  state.refreshMessageBlockCalls = [];
  state.emitMessageUpdatedCalls = [];
  state.deleteVectorExternalHook = null;
  state.deleteVectorExternalCalls = [];
  state.onGetIsolationKey = null;
  state.replayV2Hook = null;
  state.foldVectorMirrorHook = null;
  state.cleanupUnreachableCount = 0;
  state.currentJsonTableData = null;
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

function buildEditableChatA(isolationKey = 'iso-a') {
  const headRevision = 'rev-a-1';
  const bodyA = '聊天 A 原稿正文';
  const fpA = getTableDataFingerprint_ACU(bodyA);
  return [
    {
      message_id: 0,
      is_user: true,
      name: '玩家',
      send_date: '2026-12-25 10:00',
      mes: '聊天 A 用户输入',
    },
    {
      message_id: 1,
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:01',
      mes: bodyA,
      swipe_id: 0,
      swipes: [bodyA],
      extra: { preserved: 'keep-a' },
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision,
            logEntries: [{
              seq: 1,
              entryId: 'e-a-1',
              createdAt: 1000,
              source: 'auto',
              targetMessageIndex: 1,
              aiFloor: 1,
              filledSheetKeys: ['sheet_a'],
              changedSheetKeys: ['sheet_a'],
              groupKeys: [],
              operations: [],
              writeSet: [{ kind: 'all' }],
            }],
          },
        },
      },
      [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
        [isolationKey]: {
          version: 2,
          kind: 'single_candidate',
          slot: 0,
          bodyFingerprint: fpA,
          head: headRevision,
        },
      },
    },
  ];
}

function buildEditableChatB(isolationKey = 'iso-a') {
  const headRevision = 'rev-b-1';
  const bodyB = '聊天 B 专属正文';
  const fpB = getTableDataFingerprint_ACU(bodyB);
  return [
    {
      message_id: 0,
      is_user: true,
      name: '玩家B',
      send_date: '2026-12-25 11:00',
      mes: '聊天 B 用户输入',
    },
    {
      message_id: 1,
      is_user: false,
      name: '鲍勃',
      send_date: '2026-12-25 11:01',
      mes: bodyB,
      swipe_id: 0,
      swipes: [bodyB],
      extra: { preserved: 'keep-b' },
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision,
            logEntries: [{
              seq: 1,
              entryId: 'e-b-1',
              createdAt: 2000,
              source: 'auto',
              targetMessageIndex: 1,
              aiFloor: 1,
              filledSheetKeys: ['sheet_b'],
              changedSheetKeys: ['sheet_b'],
              groupKeys: [],
              operations: [],
              writeSet: [{ kind: 'all' }],
            }],
          },
        },
      },
      [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
        [isolationKey]: {
          version: 2,
          kind: 'single_candidate',
          slot: 0,
          bodyFingerprint: fpB,
          head: headRevision,
        },
      },
    },
  ];
}

function buildRelocatableAnchorChatA(isolationKey = 'iso-a') {
  const emptySheet = makeSheet('sheet_a', 'A表', []);
  const resetTag = makeFullCheckpointTag(isolationKey, 2, 2, emptySheet, 'init');
  const headRev = resetTag.storageFrame.headRevision;
  return [
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:00',
      mes: '聊天 A AI #0',
    },
    {
      is_user: true,
      name: '玩家',
      send_date: '2026-12-25 10:01',
      mes: '继续',
    },
    {
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:02',
      mes: '聊天 A AI #2',
      TavernDB_ACU_IsolatedData: {
        [isolationKey]: resetTag,
      },
      [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
        [isolationKey]: {
          version: 2,
          kind: 'single_candidate',
          slot: 0,
          bodyFingerprint: getTableDataFingerprint_ACU('聊天 A AI #2'),
          head: headRev,
        },
      },
    },
  ];
}

function buildSummaryClearableChatA(isolationKey = 'iso-a') {
  const summarySheet = makeSheet('sheet_summary', '总结表', [['1', 'A总结']]);
  const otherSheet = makeSheet('sheet_other', '物品表', [['1', 'A保留物品']]);
  const makeFrameMsg = (idx: number, mes: string, manifestPath: string) => ({
    is_user: false,
    name: '艾莉丝',
    send_date: `2026-12-25 10:0${idx}`,
    mes,
    TavernDB_ACU_IsolatedData: {
      [isolationKey]: {
        _acu_storage_version: 2,
        summaryVectorIndexManifest: { path: manifestPath, version: 1 },
        storageFrame: {
          version: 2,
          headRevision: `rev-a-${idx}`,
          checkpoint: {
            kind: 'full',
            createdAt: 1000,
            reason: 'manual',
            data: {
              mate: { type: 'chatSheets', version: 1 },
              sheet_summary: structuredClone(summarySheet),
              sheet_other: structuredClone(otherSheet),
            },
            event: {
              filledSheetKeys: ['sheet_summary', 'sheet_other'],
              changedSheetKeys: ['sheet_summary', 'sheet_other'],
              groupKeys: [],
            },
          },
          logEntries: [{
            seq: 1,
            entryId: `e-a-${idx}`,
            createdAt: 1000,
            source: 'auto',
            targetMessageIndex: idx,
            aiFloor: idx === 0 ? 1 : 2,
            filledSheetKeys: ['sheet_summary'],
            changedSheetKeys: ['sheet_summary'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_summary', rowId: '1', cells: ['1', 'A增量'] }],
            writeSet: [{ kind: 'sheet', sheetKey: 'sheet_summary' }],
          }],
        },
      },
    },
    [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
      [isolationKey]: {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: getTableDataFingerprint_ACU(mes),
        head: `rev-a-${idx}`,
      },
    },
  });

  return [
    makeFrameMsg(0, '聊天 A 总结楼 0', 'vec/chat-a-0.json'),
    { is_user: true, name: '玩家', send_date: '2026-12-25 10:01', mes: '继续' },
    makeFrameMsg(2, '聊天 A 总结楼 2', 'vec/chat-a-2.json'),
  ];
}

function buildSummaryChatB(isolationKey = 'iso-a') {
  const summarySheet = makeSheet('sheet_summary', '总结表', [['1', 'B专属总结']]);
  const makeFrameMsg = (idx: number, mes: string, manifestPath: string) => ({
    is_user: false,
    name: '鲍勃',
    send_date: `2026-12-25 11:0${idx}`,
    mes,
    TavernDB_ACU_IsolatedData: {
      [isolationKey]: {
        _acu_storage_version: 2,
        summaryVectorIndexManifest: { path: manifestPath, version: 1 },
        storageFrame: {
          version: 2,
          headRevision: `rev-b-${idx}`,
          checkpoint: {
            kind: 'full',
            createdAt: 2000,
            reason: 'manual',
            data: {
              mate: { type: 'chatSheets', version: 1 },
              sheet_summary: structuredClone(summarySheet),
            },
            event: {
              filledSheetKeys: ['sheet_summary'],
              changedSheetKeys: ['sheet_summary'],
              groupKeys: [],
            },
          },
          logEntries: [{
            seq: 1,
            entryId: `e-b-${idx}`,
            createdAt: 2000,
            source: 'auto',
            targetMessageIndex: idx,
            aiFloor: idx === 0 ? 1 : 2,
            filledSheetKeys: ['sheet_summary'],
            changedSheetKeys: ['sheet_summary'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_summary', rowId: '1', cells: ['1', 'B增量'] }],
            writeSet: [{ kind: 'sheet', sheetKey: 'sheet_summary' }],
          }],
        },
      },
    },
    [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
      [isolationKey]: {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: getTableDataFingerprint_ACU(mes),
        head: `rev-b-${idx}`,
      },
    },
  });

  return [
    makeFrameMsg(0, '聊天 B 总结楼 0', 'vec/chat-b-0.json'),
    { is_user: true, name: '玩家B', send_date: '2026-12-25 11:01', mes: '继续B' },
    makeFrameMsg(2, '聊天 B 总结楼 2', 'vec/chat-b-2.json'),
  ];
}

function switchInPlaceToCustomChatB(chatB: any[]) {
  state.sharedChat.splice(0, state.sharedChat.length, ...chatB);
  setHostChatId('chat-B');
  state.chatKey = 'chat-B';
}

describe('chat-service.ts 四处切聊天/切隔离标识保护 (R2C)', () => {
  describe('1. applyMessageTextAndExtraToHost_ACU', () => {
    it('setChatMessages 返回 true 期间原地切到聊天 B：不得改写 B 的 swipes/归档、不得保存 B，且返回 false', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.setChatMessagesHook = async () => {
        switchInPlaceToCustomChatB(buildEditableChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
        return true;
      };

      const ok = await replaceChatMessage_ACU(1, '聊天 A 优化后正文', { mode: 'rewrite' });

      expect(ok).toBe(false);
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('setChatMessages 返回 false（降级路径）期间原地切到聊天 B：不得降级写入/保存/刷新 B，且返回 false', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.setChatMessagesHook = async () => {
        switchInPlaceToCustomChatB(buildEditableChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
        return false;
      };

      const ok = await replaceChatMessage_ACU(1, '聊天 A 降级优化正文', { mode: 'rewrite' });

      expect(ok).toBe(false);
      expect(state.saveCount).toBe(0);
      expect(state.refreshMessageBlockCalls).toEqual([]);
      expect(state.emitMessageUpdatedCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('setChatMessages 返回 true 后 saveChatToHost 失败期间原地切到聊天 B：不得回滚 B 也不得对 B 发二次 setChatMessages', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.setChatMessagesHook = async (updates: any[]) => {
        for (const u of updates) {
          const target = state.sharedChat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
          }
        }
        return true;
      };
      state.saveHostHook = async () => {
        switchInPlaceToCustomChatB(buildEditableChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
        throw new Error('save failed after switch');
      };

      const ok = await replaceChatMessage_ACU(1, '聊天 A 会保存失败的新稿', { mode: 'rewrite' });

      expect(ok).toBe(false);
      expect(state.saveCount).toBe(1);
      expect(state.setChatMessagesCalls).toHaveLength(1);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('等待 setChatMessages（返回 true 与降级 false）期间仅切换隔离标识：仍在原聊天时照常完成同步与保存，mes/swipes/extra 与全部隔离归档保持一致', async () => {
      // 路径 A：setChatMessages 返回 true 期间只切隔离标识，验证多隔离槽归档一并同步且返回 true
      const chatA = buildEditableChatA('iso-a');
      const bodyA = chatA[1].mes;
      chatA[1].TavernDB_ACU_IsolatedData['iso-other'] = {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-other-1',
          logEntries: [{
            seq: 1,
            entryId: 'e-other-1',
            createdAt: 1000,
            source: 'auto',
            targetMessageIndex: 1,
            aiFloor: 1,
            filledSheetKeys: ['sheet_other'],
            changedSheetKeys: ['sheet_other'],
            groupKeys: [],
            operations: [],
            writeSet: [{ kind: 'all' }],
          }],
        },
      };
      chatA[1][NATIVE_SWIPE_TABLE_FIELD_ACU]['iso-other'] = {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: getTableDataFingerprint_ACU(bodyA),
        head: 'rev-other-1',
      };
      state.sharedChat.splice(0, state.sharedChat.length, ...chatA);

      state.setChatMessagesHook = async (updates: any[]) => {
        for (const u of updates) {
          const target = state.sharedChat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
          }
        }
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
        return true;
      };

      const okTrue = await replaceChatMessage_ACU(1, '聊天 A 切隔离新稿-A', { mode: 'rewrite' });

      expect(okTrue).toBe(true);
      expect(state.saveCount).toBe(1);
      expect(state.sharedChat[1].mes).toBe('聊天 A 切隔离新稿-A');
      expect(state.sharedChat[1].swipes[0]).toBe('聊天 A 切隔离新稿-A');
      expect(state.sharedChat[1].extra._acu_original_content).toBe(bodyA);
      const expectedFpA = getTableDataFingerprint_ACU('聊天 A 切隔离新稿-A');
      expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]['iso-a'].bodyFingerprint).toBe(expectedFpA);
      expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]['iso-other'].bodyFingerprint).toBe(expectedFpA);

      // 路径 B：降级路径（setChatMessages 返回 false）期间只切隔离标识，同样在原聊天一致写回并保存
      state.isolationKey = 'iso-a';
      state.settings.dataIsolationCode = 'iso-a';
      state.saveCount = 0;
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));
      state.setChatMessagesHook = async () => {
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
        return false;
      };

      const okFalse = await replaceChatMessage_ACU(1, '聊天 A 切隔离降级新稿', { mode: 'rewrite' });

      expect(okFalse).toBe(true);
      expect(state.saveCount).toBe(1);
      expect(state.sharedChat[1].mes).toBe('聊天 A 切隔离降级新稿');
      expect(state.sharedChat[1].swipes[0]).toBe('聊天 A 切隔离降级新稿');
      expect(state.sharedChat[1].extra._acu_original_content).toBe(bodyA);
      expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]['iso-a'].bodyFingerprint).toBe(
        getTableDataFingerprint_ACU('聊天 A 切隔离降级新稿'),
      );
    });

    it('switchContentReplaceVersion_ACU 在 setChatMessages 返回 true 期间仅切隔离标识：仍在原聊天时照常同步 swipes 并返回成功', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));
      const originalBody = state.sharedChat[1].mes;
      state.setChatMessagesHook = async (updates: any[]) => {
        for (const u of updates) {
          const target = state.sharedChat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
          }
        }
        return true;
      };
      expect(await replaceChatMessage_ACU(1, '聊天 A 重写版', { mode: 'rewrite' })).toBe(true);
      const saveCountBeforeSwitch = state.saveCount;

      state.setChatMessagesHook = async (updates: any[]) => {
        for (const u of updates) {
          const target = state.sharedChat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
          }
        }
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
        return true;
      };

      const switchRes = await switchContentReplaceVersion_ACU('original', 1);
      expect(switchRes.success).toBe(true);
      expect(switchRes.activeVersion).toBe('original');
      expect(state.saveCount).toBe(saveCountBeforeSwitch + 1);
      expect(state.sharedChat[1].mes).toBe(originalBody);
      expect(state.sharedChat[1].swipes[0]).toBe(originalBody);
      expect(state.sharedChat[1][NATIVE_SWIPE_TABLE_FIELD_ACU]['iso-a'].bodyFingerprint).toBe(
        getTableDataFingerprint_ACU(originalBody),
      );
    });

    it('首楼（messageIndex = 0）无 chatId 宿主下：修改成功、保存失败回滚与等待期间切到聊天 B 均按预期处理', async () => {
      const buildFirstFloorChat = (name: string, body: string, head: string) => ([{
        message_id: 0,
        is_user: false,
        name,
        send_date: '2026-12-25 10:00',
        mes: body,
        swipe_id: 0,
        swipes: [body],
        extra: { preserved: `keep-${name}` },
        TavernDB_ACU_IsolatedData: {
          'iso-a': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: head,
              logEntries: [{
                seq: 1,
                entryId: `e-${head}`,
                createdAt: 1000,
                source: 'auto',
                targetMessageIndex: 0,
                aiFloor: 1,
                filledSheetKeys: ['sheet_a'],
                changedSheetKeys: ['sheet_a'],
                groupKeys: [],
                operations: [],
                writeSet: [{ kind: 'all' }],
              }],
            },
          },
        },
        [NATIVE_SWIPE_TABLE_FIELD_ACU]: {
          'iso-a': {
            version: 2,
            kind: 'single_candidate',
            slot: 0,
            bodyFingerprint: getTableDataFingerprint_ACU(body),
            head,
          },
        },
      }]);

      // 无 chatId 宿主（storageIdentity = '__host_without_chat_id__'，chatKey = ''）
      setHostChatId(undefined);
      state.chatKey = '';

      // 情况 1：修改首楼成功（setChatMessages 返回 true + 降级返回 false 均应成功且字段一致）
      state.sharedChat.splice(0, state.sharedChat.length, ...buildFirstFloorChat('艾莉丝', '首楼初稿 A', 'rev-f0-a'));
      state.setChatMessagesHook = async (updates: any[]) => {
        const target = state.sharedChat[0];
        target.mes = updates[0].mes;
        target.extra = updates[0].extra;
        return true;
      };
      expect(await replaceChatMessage_ACU(0, '首楼优化稿 A1', { mode: 'rewrite' })).toBe(true);
      expect(state.sharedChat[0].mes).toBe('首楼优化稿 A1');
      expect(state.sharedChat[0].swipes[0]).toBe('首楼优化稿 A1');
      expect(state.saveCount).toBe(1);

      state.setChatMessagesHook = async () => false;
      expect(await replaceChatMessage_ACU(0, '首楼降级稿 A2', { mode: 'rewrite' })).toBe(true);
      expect(state.sharedChat[0].mes).toBe('首楼降级稿 A2');
      expect(state.sharedChat[0].swipes[0]).toBe('首楼降级稿 A2');
      expect(state.saveCount).toBe(2);

      // 情况 2：无 chatId 首楼保存失败回滚
      state.sharedChat.splice(0, state.sharedChat.length, ...buildFirstFloorChat('艾莉丝', '首楼初稿 A', 'rev-f0-a'));
      const beforeFail = structuredClone(state.sharedChat);
      state.setChatMessagesCalls = [];
      state.setChatMessagesHook = async (updates: any[]) => {
        const target = state.sharedChat[0];
        target.mes = updates[0].mes;
        target.extra = updates[0].extra;
        return true;
      };
      state.saveHostHook = async () => {
        throw new Error('first floor save failed');
      };
      expect(await replaceChatMessage_ACU(0, '首楼失败新稿', { mode: 'rewrite' })).toBe(false);
      expect(state.setChatMessagesCalls).toHaveLength(2);
      expect(state.sharedChat).toEqual(beforeFail);

      // 情况 3：无 chatId 首楼等待期间原地切到聊天 B（仅靠首楼指纹区分）
      state.saveHostHook = null;
      state.saveCount = 0;
      state.sharedChat.splice(0, state.sharedChat.length, ...buildFirstFloorChat('艾莉丝', '首楼初稿 A', 'rev-f0-a'));
      let snapshotB: any[] = [];
      state.setChatMessagesHook = async () => {
        state.sharedChat.splice(0, state.sharedChat.length, ...buildFirstFloorChat('鲍勃', '聊天 B 首楼专属正文', 'rev-f0-b'));
        snapshotB = structuredClone(state.sharedChat);
        return true;
      };
      expect(await replaceChatMessage_ACU(0, '首楼切走新稿', { mode: 'rewrite' })).toBe(false);
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('降级路径 saveChatToHost 成功期间原地切到聊天 B：不得刷新或通知 B，且返回 false', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.setChatMessagesHook = async () => false;
      state.saveHostHook = async () => {
        switchInPlaceToCustomChatB(buildEditableChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
      };

      const ok = await replaceChatMessage_ACU(1, '聊天 A 降级保存中切走', { mode: 'rewrite' });

      expect(ok).toBe(false);
      expect(state.refreshMessageBlockCalls).toEqual([]);
      expect(state.emitMessageUpdatedCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('仍在原聊天 A 时保存失败，mes/extra/swipes/归档回滚与 best-effort 宿主回退行为保持不变', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildEditableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      state.setChatMessagesHook = async (updates: any[]) => {
        for (const u of updates) {
          const target = state.sharedChat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
          }
        }
        return true;
      };
      state.saveHostHook = async () => {
        throw new Error('local save failed');
      };

      const ok = await replaceChatMessage_ACU(1, '会被回滚的新稿', { mode: 'rewrite' });

      expect(ok).toBe(false);
      expect(state.setChatMessagesCalls).toHaveLength(2);
      expect(state.sharedChat).toEqual(beforeChat);
    });
  });

  describe('2. ensureManualCatchUpAnchorBeforeTarget_ACU', () => {
    it('replayAfter 异步校验期间原地切到聊天 B：不得写入或保存 B，且返回 blocked', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));

      let replayCalls = 0;
      let snapshotB: any[] = [];
      state.replayV2Hook = async () => {
        replayCalls += 1;
        if (replayCalls === 2) {
          switchInPlaceToCustomChatB(buildChatB(3, 'iso-a'));
          snapshotB = structuredClone(state.sharedChat);
        }
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.error).not.toContain('终止');
      }
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('saveChatToHostStrict 失败期间原地切到聊天 B：不得把 A 的 swipe 归档回滚写进 B', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));

      let snapshotB: any[] = [];
      state.saveStrictHook = async () => {
        const chatB = buildChatB(3, 'iso-a');
        chatB[2][NATIVE_SWIPE_TABLE_FIELD_ACU] = {
          'iso-a': { version: 2, activeBody: 'B-floor-2-keep' },
        };
        switchInPlaceToCustomChatB(chatB);
        snapshotB = structuredClone(state.sharedChat);
        throw new Error('anchor strict save failed');
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.error).not.toContain('终止');
      }
      expect(state.saveCount).toBe(1);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('replayAfter 等待期间仅切换隔离标识：不得前移写入、不得写入新隔离标识且不保存', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      let replayCalls = 0;
      state.replayV2Hook = async () => {
        replayCalls += 1;
        if (replayCalls === 2) {
          state.isolationKey = 'iso-b';
          state.settings.dataIsolationCode = 'iso-b';
        }
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('等独占写锁期间原地切到聊天 B：获锁后不得检查/写入或保存 B，且返回 blocked', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));

      let releaseLock!: () => void;
      const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
      let enteredLock!: () => void;
      const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

      const blocker = runTableWriteTransaction_ACU({
        source: 'system',
        reason: 'hold_for_anchor_preflight',
        isolationKey: 'iso-a',
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
      }, async () => {
        enteredLock();
        await lockHeld;
      });
      await lockEntered;

      const preflightPromise = ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');
      switchInPlaceToCustomChatB(buildRelocatableAnchorChatA('iso-a'));
      state.sharedChat[0].mes = '聊天 B AI #0';
      const snapshotB = structuredClone(state.sharedChat);
      releaseLock();
      await blocker;

      const res = await preflightPromise;
      expect(res.status).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.error).not.toContain('终止');
      }
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('saveChatToHostStrict 成功返回期间仅切换隔离标识：返回 blocked + savedBeforeSwitch=true 且文案如实说明已保存到原聊天', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));

      state.saveStrictHook = async () => {
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.savedBeforeSwitch).toBe(true);
        expect(res.checkpointMessageIndex).toBe(0);
        expect(res.error).toContain('已保存到原聊天');
        expect(res.error).not.toContain('终止');
      }
      expect(state.saveCount).toBe(1);
    });

    it('saveChatToHostStrict 成功返回期间原地切到聊天 B：返回 blocked + savedBeforeSwitch=false 且不得断言原聊天一定已保存', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));

      let snapshotB: any[] = [];
      state.saveStrictHook = async () => {
        switchInPlaceToCustomChatB(buildChatB(3, 'iso-a'));
        snapshotB = structuredClone(state.sharedChat);
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.savedBeforeSwitch).toBe(false);
        expect(res.checkpointMessageIndex).toBe(0);
        expect(res.error).toContain('无法确认原聊天是否已完成落盘');
        expect(res.error).not.toContain('已保存到原聊天');
        expect(res.error).not.toContain('终止');
      }
      expect(state.saveCount).toBe(1);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('仍在原聊天 A 时严格保存失败，受影响楼层数据、Identity 与 swipe 归档完整回滚', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildRelocatableAnchorChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      state.saveStrictHook = async () => {
        throw new Error('anchor save error');
      };

      const res = await ensureManualCatchUpAnchorBeforeTarget_ACU(0, 'iso-a');

      expect(res.status).toBe('blocked');
      expect(state.saveCount).toBe(1);
      expect(state.sharedChat).toEqual(beforeChat);
    });
  });

  describe('3. clearTableDataAtFloorsCore_ACU', () => {
    it('循环中途等待期间原地切到聊天 B：不得清理 B、不得提前删除外置向量、不得保存 B，且抛错', async () => {
      state.currentJsonTableData = {
        sheet_summary: { name: '总结表' },
        sheet_other: { name: '物品表' },
      };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let isoReads = 0;
      let snapshotB: any[] = [];
      state.onGetIsolationKey = () => {
        isoReads += 1;
        // 第 6 次对应循环首楼（idx=0）await 后的作用域核对
        if (isoReads === 6) {
          switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
          snapshotB = structuredClone(state.sharedChat);
        }
      };

      await expect(clearTableDataAtFloors_ACU([0, 2], ['sheet_summary'])).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('循环中途仅切换隔离标识：完整保留原聊天消息与归档（无半清状态），且外置向量未被删除', async () => {
      state.currentJsonTableData = {
        sheet_summary: { name: '总结表' },
        sheet_other: { name: '物品表' },
      };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      let isoReads = 0;
      state.onGetIsolationKey = () => {
        isoReads += 1;
        if (isoReads === 6) {
          state.isolationKey = 'iso-b';
          state.settings.dataIsolationCode = 'iso-b';
        }
      };

      await expect(clearTableDataAtFloors_ACU([0, 2], ['sheet_summary'])).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('等独占写锁期间仅切换隔离标识：获锁后不得清理也不得保存', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      let releaseLock!: () => void;
      const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
      let enteredLock!: () => void;
      const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

      const blocker = runTableWriteTransaction_ACU({
        source: 'system',
        reason: 'hold_for_clear_floors',
        isolationKey: 'iso-a',
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
      }, async () => {
        enteredLock();
        await lockHeld;
      });
      await lockEntered;

      const clearPromise = clearTableDataAtFloors_ACU([0, 2], ['sheet_summary']);
      state.isolationKey = 'iso-b';
      state.settings.dataIsolationCode = 'iso-b';
      releaseLock();
      await blocker;

      await expect(clearPromise).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('saveChatToHost 失败期间原地切到聊天 B：不得把 A 的字段或 swipe 归档回滚进 B', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.saveHostHook = async () => {
        switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
        throw new Error('clear floors save failed');
      };

      await expect(clearTableDataAtFloors_ACU([0], ['sheet_summary'])).rejects.toThrow('clear floors save failed');
      expect(state.saveCount).toBe(1);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('等独占写锁期间原地切到聊天 B：获锁后不得清理 B 也不得保存', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let releaseLock!: () => void;
      const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
      let enteredLock!: () => void;
      const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

      const blocker = runTableWriteTransaction_ACU({
        source: 'system',
        reason: 'hold_for_clear_floors_chat_b',
        isolationKey: 'iso-a',
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
      }, async () => {
        enteredLock();
        await lockHeld;
      });
      await lockEntered;

      const clearPromise = clearTableDataAtFloors_ACU([0, 2], ['sheet_summary']);
      switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
      const snapshotB = structuredClone(state.sharedChat);
      releaseLock();
      await blocker;

      await expect(clearPromise).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('仍在原聊天 A（含保存期间仅切隔离标识）保存失败：完整恢复全部消息字段与候选归档，且外置向量未被删除', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      state.saveHostHook = async () => {
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
        throw new Error('clear floors local fail');
      };

      await expect(clearTableDataAtFloors_ACU([0], ['sheet_summary'])).rejects.toThrow('clear floors local fail');
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('保存成功后才回收外置向量，且向量回收失败只告警不把清理报成失败', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const callOrder: string[] = [];

      state.saveHostHook = async () => {
        callOrder.push('save');
      };
      state.deleteVectorExternalHook = async (manifest: any) => {
        callOrder.push(`delete:${manifest.path}`);
        throw new Error('external delete failed');
      };

      const cleared = await clearTableDataAtFloors_ACU([0, 2], ['sheet_summary']);
      expect(cleared).toBe(2);
      expect(state.saveCount).toBe(1);
      expect(callOrder).toEqual(['save', 'delete:vec/chat-a-0.json', 'delete:vec/chat-a-2.json']);
    });
  });

  describe('4. clearManualRefillIncrementalDataInRangeCore_ACU', () => {
    it('循环中途等待期间原地切到聊天 B：不得清理 B、不得提前删除外置向量、不得保存 B，且抛错', async () => {
      state.currentJsonTableData = {
        sheet_summary: { name: '总结表' },
        sheet_other: { name: '物品表' },
      };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let isoReads = 0;
      let snapshotB: any[] = [];
      state.onGetIsolationKey = () => {
        isoReads += 1;
        if (isoReads === 6) {
          switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
          snapshotB = structuredClone(state.sharedChat);
        }
      };

      await expect(clearManualRefillIncrementalDataInRange_ACU([0, 2], ['sheet_summary'])).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('循环中途仅切换隔离标识：完整保留原聊天消息与归档（无半清状态），且外置向量未被删除', async () => {
      state.currentJsonTableData = {
        sheet_summary: { name: '总结表' },
        sheet_other: { name: '物品表' },
      };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      let isoReads = 0;
      state.onGetIsolationKey = () => {
        isoReads += 1;
        if (isoReads === 6) {
          state.isolationKey = 'iso-b';
          state.settings.dataIsolationCode = 'iso-b';
        }
      };

      await expect(clearManualRefillIncrementalDataInRange_ACU([0, 2], ['sheet_summary'])).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('等独占写锁期间仅切换隔离标识：获锁后不得清理也不得保存', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      let releaseLock!: () => void;
      const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
      let enteredLock!: () => void;
      const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

      const blocker = runTableWriteTransaction_ACU({
        source: 'system',
        reason: 'hold_for_clear_incremental',
        isolationKey: 'iso-a',
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
      }, async () => {
        enteredLock();
        await lockHeld;
      });
      await lockEntered;

      const clearPromise = clearManualRefillIncrementalDataInRange_ACU([0, 2], ['sheet_summary']);
      state.isolationKey = 'iso-b';
      state.settings.dataIsolationCode = 'iso-b';
      releaseLock();
      await blocker;

      await expect(clearPromise).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('saveChatToHost 失败期间原地切到聊天 B：不得把 A 的字段或 swipe 归档回滚进 B', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let snapshotB: any[] = [];
      state.saveHostHook = async () => {
        switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
        snapshotB = structuredClone(state.sharedChat);
        throw new Error('clear inc save failed');
      };

      await expect(clearManualRefillIncrementalDataInRange_ACU([0], ['sheet_summary'])).rejects.toThrow('clear inc save failed');
      expect(state.saveCount).toBe(1);
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('等独占写锁期间原地切到聊天 B：获锁后不得清理 B 也不得保存', async () => {
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));

      let releaseLock!: () => void;
      const lockHeld = new Promise<void>(resolve => { releaseLock = resolve; });
      let enteredLock!: () => void;
      const lockEntered = new Promise<void>(resolve => { enteredLock = resolve; });

      const blocker = runTableWriteTransaction_ACU({
        source: 'system',
        reason: 'hold_for_clear_inc_chat_b',
        isolationKey: 'iso-a',
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
      }, async () => {
        enteredLock();
        await lockHeld;
      });
      await lockEntered;

      const clearPromise = clearManualRefillIncrementalDataInRange_ACU([0, 2], ['sheet_summary']);
      switchInPlaceToCustomChatB(buildSummaryChatB('iso-a'));
      const snapshotB = structuredClone(state.sharedChat);
      releaseLock();
      await blocker;

      await expect(clearPromise).rejects.toThrow(/切换/);
      expect(state.saveCount).toBe(0);
      expect(state.sharedChat).toEqual(snapshotB);
    });

    it('仍在原聊天 A（含保存期间仅切隔离标识）保存失败：完整恢复全部消息字段与候选归档，且外置向量未被删除', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const beforeChat = structuredClone(state.sharedChat);

      state.saveHostHook = async () => {
        state.isolationKey = 'iso-b';
        state.settings.dataIsolationCode = 'iso-b';
        throw new Error('clear inc local fail');
      };

      await expect(clearManualRefillIncrementalDataInRange_ACU([0], ['sheet_summary'])).rejects.toThrow('clear inc local fail');
      expect(state.deleteVectorExternalCalls).toEqual([]);
      expect(state.sharedChat).toEqual(beforeChat);
    });

    it('保存成功后才回收外置向量，且向量回收失败只告警不把清理报成失败', async () => {
      state.currentJsonTableData = { sheet_summary: { name: '总结表' } };
      state.sharedChat.splice(0, state.sharedChat.length, ...buildSummaryClearableChatA('iso-a'));
      const callOrder: string[] = [];

      state.saveHostHook = async () => {
        callOrder.push('save');
      };
      state.deleteVectorExternalHook = async (manifest: any) => {
        callOrder.push(`delete:${manifest.path}`);
        throw new Error('external inc delete failed');
      };

      const cleared = await clearManualRefillIncrementalDataInRange_ACU([0, 2], ['sheet_summary']);
      expect(cleared).toBe(2);
      expect(state.saveCount).toBe(1);
      expect(callOrder).toEqual(['save', 'delete:vec/chat-a-0.json', 'delete:vec/chat-a-2.json']);
    });
  });
});
