/**
 * tests/service/chat/checkpoint-delete-guard.test.ts
 * S0-4 删楼 checkpoint 保管库与前移恢复 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetChatArray,
  mockSaveChatToHostStrict,
  mockRegisterPostChatSaveListener,
  mockAssertSingleFull,
  mockRunTableWriteTransaction,
  mockReadDeletedReplyRollback,
  mockState,
} = vi.hoisted(() => ({
  mockGetChatArray: vi.fn(),
  mockSaveChatToHostStrict: vi.fn(),
  mockRegisterPostChatSaveListener: vi.fn(),
  mockAssertSingleFull: vi.fn(() => null as string | null),
  mockRunTableWriteTransaction: vi.fn(),
  mockReadDeletedReplyRollback: vi.fn(),
  mockState: { chatKey: 'chat-a', storageId: 'a' },
}));

vi.mock('../../../src/data/storage/chat-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: () => mockState.storageId,
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mockGetChatArray,
  saveChatToHostStrict_ACU: mockSaveChatToHostStrict,
  registerPostChatSaveListener_ACU: mockRegisterPostChatSaveListener,
}));

vi.mock('../../../src/data/repositories/chat-message-data-repo', () => ({
  cloneIsolatedData_ACU: (msg: any) => structuredClone(msg?.TavernDB_ACU_IsolatedData ?? {}),
  readIsolatedDataContainer_ACU: (msg: any) => {
    const container = msg?.TavernDB_ACU_IsolatedData;
    return container && typeof container === 'object' && !Array.isArray(container) ? container : null;
  },
  readIsolatedTagData_ACU: (msg: any, isolationKey: string) => {
    const tagData = msg?.TavernDB_ACU_IsolatedData?.[isolationKey];
    return tagData && typeof tagData === 'object' ? tagData : null;
  },
}));
vi.mock('../../../src/service/table/native-swipe-table', () => ({
  readDeletedReplyRollback_ACU: mockReadDeletedReplyRollback,
}));

vi.mock('../../../src/service/table/storage-strategy-resolver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/storage-strategy-resolver')>();
  return {
    ...actual,
    isV2TagData_ACU: (tagData: any) => !!tagData
      && typeof tagData === 'object'
      && tagData.storageFrame?.version === 2
      && Array.isArray(tagData.storageFrame.logEntries),
  };
});

vi.mock('../../../src/service/table/storage-frame-v2-persist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/storage-frame-v2-persist')>();
  return {
    ...actual,
    assertSingleActiveFullCheckpointV2_ACU: mockAssertSingleFull,
  };
});

vi.mock('../../../src/service/table/table-write-transaction', () => ({
  runTableWriteTransaction_ACU: mockRunTableWriteTransaction,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentChatFileIdentifier_ACU() { return mockState.chatKey; },
  getCurrentIsolationKey_ACU: vi.fn(() => ''),
  independentTableStates_ACU: {},
  settings_ACU: { storageMode: 'native', dataIsolationEnabled: false, dataIsolationCode: '' },
}));

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
  };
});

import {
  captureCheckpointVaultForCurrentChat_ACU,
  recoverLostCheckpointsAfterMessageDeletion_ACU,
  installCheckpointDeleteGuard_ACU,
  __getCheckpointVaultForTests_ACU,
  __resetCheckpointDeleteGuardForTests_ACU,
} from '../../../src/service/chat/checkpoint-delete-guard';
import { registerMaterialCheckpointRecoveryAdapter_ACU } from '../../../src/service/chat/material-checkpoint-sync';
import { loadTableStateFromFramesV2_ACU } from '../../../src/service/table/storage-frame-v2-replay';

function fullCheckpoint(data: Record<string, any> = { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '剑']] } }) {
  return { kind: 'full' as const, createdAt: 1000, reason: 'compaction' as const, data };
}

function hideCheckpoint(sheetKey: string, activateAt: number) {
  return {
    kind: 'sheet_full' as const,
    createdAt: 2000,
    reason: 'compaction' as const,
    sheetKey,
    data: { name: '休眠表', content: [['row_id', '备注'], ['1', '尘封']] },
    timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: activateAt, afterSeq: 3 },
  };
}

function aiMsg(mes: string, frame?: any, tagExtras?: Record<string, any>): any {
  const msg: any = { is_user: false, mes };
  if (frame || tagExtras) {
    msg.TavernDB_ACU_IsolatedData = { '': { ...(frame ? { storageFrame: frame, _acu_storage_version: 2 } : {}), ...(tagExtras || {}) } };
  }
  return msg;
}

function userMsg(mes: string): any {
  return { is_user: true, mes };
}

function logFrame(entries: any[] = [{ seq: 1, operations: [] }]) {
  return { version: 2, logEntries: entries };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetCheckpointDeleteGuardForTests_ACU();
  registerMaterialCheckpointRecoveryAdapter_ACU({
    capture: () => null,
    graftContinuation: () => false,
    graftSimulation: () => false,
    assertContinuation: () => null,
    assertSimulation: () => null,
  });
  mockState.chatKey = 'chat-a';
  mockState.storageId = 'a';
  mockSaveChatToHostStrict.mockResolvedValue(undefined);
  mockAssertSingleFull.mockReturnValue(null);
  mockRunTableWriteTransaction.mockImplementation(async (_options: any, task: any) => task());
  mockReadDeletedReplyRollback.mockReturnValue(null);
});

it('重生成删楼保留幸存楼层的补填，并且不嫁接被删回复自己的整库结果', async () => {
  const earlier = aiMsg('早期楼层', logFrame([{ seq: 2, operations: [] }]));
  const reply = aiMsg('B', { ...logFrame(), checkpoint: fullCheckpoint() });
  const chat = [earlier, userMsg('继续'), reply];
  mockGetChatArray.mockReturnValue(chat);
  const earlierData = earlier.TavernDB_ACU_IsolatedData;
  mockReadDeletedReplyRollback.mockReturnValue({ tailTag: null, isCurrent: () => true });
  captureCheckpointVaultForCurrentChat_ACU();
  chat.pop();
  expect(await recoverLostCheckpointsAfterMessageDeletion_ACU()).toMatchObject({ recovered: false, graftedCount: 0 });
  expect(mockReadDeletedReplyRollback).toHaveBeenCalledWith(chat, reply, 'chat-a', '');
  expect(earlier.TavernDB_ACU_IsolatedData).toBe(earlierData);
  expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
});

describe('captureCheckpointVaultForCurrentChat_ACU', () => {
  it('捕获全部隔离键的产物帧与 log-only 信标', () => {
    const chat = [
      userMsg('u'),
      aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] }),
      aiMsg('inc', logFrame()),
    ];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    const vault = __getCheckpointVaultForTests_ACU();
    expect(vault?.chatKey).toBe('chat-a');
    expect(vault?.entryCounts['']).toBe(2);
  });

  it('无 frame 的聊天捕获为空 vault', () => {
    mockGetChatArray.mockReturnValue([userMsg('u'), aiMsg('plain')]);
    captureCheckpointVaultForCurrentChat_ACU();
    expect(__getCheckpointVaultForTests_ACU()?.isolationKeys).toEqual([]);
  });
});

describe('recoverLostCheckpointsAfterMessageDeletion_ACU', () => {
  it('删掉唯一 full 根楼层后嫁接到后继增量帧的 checkpoint 槽位', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const incMsg = aiMsg('inc', logFrame([{ seq: 5, operations: [] }]));
    const chat = [userMsg('u'), rootMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1); // 宿主删根楼层
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(result.graftedCount).toBe(1);
    const frame = incMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(fullCheckpoint());
    // 后继帧自身的增量日志保持不变（帧内 checkpoint 先于 logs 回放）
    expect(frame.logEntries).toEqual([{ seq: 5, operations: [] }]);
    expect(mockSaveChatToHostStrict).toHaveBeenCalledTimes(1);
    expect(mockAssertSingleFull).toHaveBeenCalledWith(chat, '', 'delete_recovery');
  });

  it('删掉携带 hide checkpoint 的楼层后 per-sheet 嫁接且 timeline 重写为目标楼层', async () => {
    const hideMsg = aiMsg('hide', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: hideCheckpoint('sheet_9', 2) } });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [userMsg('u'), aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] }), hideMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(2, 1); // 删 hide 楼层
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(result.graftedCount).toBe(1);
    const frame = incMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.perSheetCheckpoints).toBeUndefined();
    const grafted = frame.sheetTimelineEvents[0].checkpoint;
    expect(grafted.data).toEqual(hideCheckpoint('sheet_9', 2).data);
    expect(grafted.timeline).toEqual({
      kind: 'sheet_hide',
      activateAtMessageIndex: chat.indexOf(incMsg),
      afterSeq: 0,
    });
  });

  it('删 log-only 楼层零操作零保存', async () => {
    const chat = [
      aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] }),
      aiMsg('inc', logFrame()),
    ];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1); // 删增量楼层
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(false);
    expect(result.graftedCount).toBe(0);
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
    expect(mockRunTableWriteTransaction).not.toHaveBeenCalled();
  });

  it('批量删除多个产物楼层时各自嫁接到同一后继帧', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const hideMsg = aiMsg('hide', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: hideCheckpoint('sheet_9', 2) } });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [rootMsg, hideMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 2); // 一次删掉 root + hide 两楼
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(result.graftedCount).toBe(2);
    const frame = incMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint?.kind).toBe('full');
    expect(frame.sheetTimelineEvents[0].checkpoint.timeline.activateAtMessageIndex).toBe(0);
  });

  it('后继帧已有同 sheetKey 的无时间快照时以幸存者为准跳过', async () => {
    const { timeline: _timeline, ...untimedCheckpoint } = hideCheckpoint('sheet_9', 1);
    const survivorCheckpoint = { ...untimedCheckpoint, createdAt: 9999 };
    const hideMsg = aiMsg('old', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: untimedCheckpoint } });
    const newerMsg = aiMsg('new', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: survivorCheckpoint } });
    const chat = [hideMsg, newerMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(false);
    expect(result.graftedCount).toBe(0);
    expect(newerMsg.TavernDB_ACU_IsolatedData[''].storageFrame.perSheetCheckpoints.sheet_9.createdAt).toBe(9999);
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('旧 map 的 timed hide 不因后继同 key reveal 被丢弃，非 timeline shard 留在 map', async () => {
    const hide = hideCheckpoint('sheet_9', 0);
    const reveal = { ...hide, createdAt: 3000, timeline: { ...hide.timeline, kind: 'sheet_reveal', afterSeq: 0 } };
    const { timeline: _timeline, ...untimed } = hideCheckpoint('sheet_other', 0);
    const lost = aiMsg('旧 hide', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: hide } });
    const survivor = aiMsg('后继 reveal', {
      version: 2, logEntries: [{ seq: 5, operations: [] }],
      perSheetCheckpoints: { sheet_9: reveal, sheet_other: untimed },
    });
    const chat = [lost, survivor];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(0, 1);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: true, graftedCount: 1 });
    const frame = survivor.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.perSheetCheckpoints).toEqual({ sheet_other: untimed });
    expect(frame.sheetTimelineEvents.map((event: any) => event.ordinal)).toEqual([0, 1]);
    expect(frame.sheetTimelineEvents.map((event: any) => event.checkpoint.timeline.kind)).toEqual(['sheet_hide', 'sheet_reveal']);
    expect(frame.sheetTimelineEvents.every((event: any) => event.checkpoint.timeline.afterSeq === 0)).toBe(true);
    expect(frame.logEntries).toEqual([{ seq: 5, operations: [] }]);
  });

  it('同 key 多次事件前移到幸存 reveal 之前，保留间隔 ordinal 与后继日志屏障', async () => {
    const hide = hideCheckpoint('sheet_9', 0);
    const reveal = { ...hide, timeline: { ...hide.timeline, kind: 'sheet_reveal', afterSeq: 3 } };
    const lost = aiMsg('往返', { version: 2, logEntries: [], sheetTimelineEvents: [
      { ordinal: 2, checkpoint: hide },
      { ordinal: 8, checkpoint: reveal },
      { ordinal: 11, checkpoint: hide },
    ] });
    const survivor = aiMsg('后继', { version: 2, logEntries: [{ seq: 5, operations: [] }], sheetTimelineEvents: [
      { ordinal: 2, checkpoint: { ...reveal, timeline: { ...reveal.timeline, afterSeq: 0 } } },
    ] });
    const chat = [lost, survivor];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(0, 1);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: true, graftedCount: 3 });
    const frame = survivor.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.sheetTimelineEvents.map((event: any) => event.ordinal)).toEqual([0, 1, 2, 3]);
    expect(frame.sheetTimelineEvents.map((event: any) => event.checkpoint.timeline.kind)).toEqual([
      'sheet_hide', 'sheet_reveal', 'sheet_hide', 'sheet_reveal',
    ]);
    expect(frame.sheetTimelineEvents.every((event: any) => event.checkpoint.timeline.afterSeq === 0)).toBe(true);
    expect(frame.logEntries).toEqual([{ seq: 5, operations: [] }]);
  });

  it('批量删楼保留各帧同 key 事件的物理顺序，并将幸存 legacy timeline 放在最后', async () => {
    const hide = hideCheckpoint('sheet_9', 0);
    const reveal = { ...hide, timeline: { ...hide.timeline, kind: 'sheet_reveal' } };
    const first = aiMsg('早', { version: 2, logEntries: [], sheetTimelineEvents: [{ ordinal: 6, checkpoint: hide }] });
    const second = aiMsg('晚', { version: 2, logEntries: [], sheetTimelineEvents: [{ ordinal: 0, checkpoint: reveal }] });
    const survivor = aiMsg('幸存', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: hide } });
    const chat = [first, second, survivor];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(0, 2);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: true, graftedCount: 2 });
    const frame = survivor.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.perSheetCheckpoints?.sheet_9).toBeUndefined();
    expect(frame.sheetTimelineEvents.map((event: any) => event.checkpoint.timeline.kind)).toEqual([
      'sheet_hide', 'sheet_reveal', 'sheet_hide',
    ]);
  });

  it('无后继时事件追加在更早幸存帧的真实日志尾，不回到帧首', async () => {
    const survivor = aiMsg('早', logFrame([{ seq: 7, operations: [] }]));
    const lost = aiMsg('末', { version: 2, logEntries: [], sheetTimelineEvents: [
      { ordinal: 4, checkpoint: hideCheckpoint('sheet_9', 1) },
    ] });
    const chat = [survivor, lost];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(1, 1);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: true, graftedCount: 1 });
    const frame = survivor.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.sheetTimelineEvents[0].checkpoint.timeline).toMatchObject({ afterSeq: 7, activateAtMessageIndex: 0 });
    expect(frame.logEntries).toEqual([{ seq: 7, operations: [] }]);
  });

  it('批量删除末尾多楼时按原物理顺序追加混合 map 与新事件，且不撤销幸存 SQL', async () => {
    const hide = hideCheckpoint('sheet_9', 1);
    const reveal = { ...hide, timeline: { ...hide.timeline, kind: 'sheet_reveal' } };
    const survivor = aiMsg('根', {
      version: 2, checkpoint: fullCheckpoint(), logEntries: [{ seq: 7, operations: [] }],
      sheetTimelineEvents: [{ ordinal: 8, checkpoint: { ...reveal, timeline: { ...reveal.timeline, afterSeq: 7 } } }],
    });
    const first = aiMsg('较早 hide', { version: 2, logEntries: [], perSheetCheckpoints: { sheet_9: hide } });
    const second = aiMsg('较晚 reveal', {
      version: 2, logEntries: [], sheetTimelineEvents: [{ ordinal: 0, checkpoint: reveal }],
    });
    const chat = [survivor, first, second];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(1, 2);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: true, graftedCount: 2 });
    const frame = survivor.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.sheetTimelineEvents.map((event: any) => event.ordinal)).toEqual([0, 1, 2]);
    expect(frame.sheetTimelineEvents.map((event: any) => event.checkpoint.timeline.kind)).toEqual([
      'sheet_reveal', 'sheet_hide', 'sheet_reveal',
    ]);
    expect(frame.sheetTimelineEvents.slice(1).map((event: any) => event.checkpoint.timeline)).toEqual([
      { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 7 },
      { kind: 'sheet_reveal', activateAtMessageIndex: 0, afterSeq: 7 },
    ]);
    expect(frame.logEntries).toEqual([{ seq: 7, operations: [] }]);
  });

  it('无后继帧时落到最后 AI 楼层并新建 frame', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const tailMsg = aiMsg('tail'); // 无 frame
    const chat = [rootMsg, tailMsg, userMsg('u-tail')];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const tagData = tailMsg.TavernDB_ACU_IsolatedData[''];
    expect(tagData._acu_storage_version).toBe(2);
    expect(tagData.storageFrame.checkpoint).toEqual(fullCheckpoint());
    expect(tagData.storageFrame.logEntries).toEqual([]);
  });

  it('无后继帧且最后 AI 楼层携带更早增量帧时清空其 logs（已被恢复的 full 吸收）', async () => {
    const earlierMsg = aiMsg('earlier', logFrame([{ seq: 2, operations: [] }]));
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const chat = [earlierMsg, rootMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1); // 删最后的 full 根楼层
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const frame = earlierMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(fullCheckpoint());
    expect(frame.logEntries).toEqual([]);
  });

  it('聊天中已无 AI 楼层时放弃且不保存', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const chat = [userMsg('u'), rootMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1); // 只剩用户楼层
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(false);
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('单根断言违规时回滚目标楼层字段且返回错误', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [rootMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    const before = JSON.stringify(incMsg.TavernDB_ACU_IsolatedData);
    mockAssertSingleFull.mockReturnValue('违反单根不变量');

    chat.splice(0, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(false);
    expect(result.error).toContain('违反单根不变量');
    expect(JSON.stringify(incMsg.TavernDB_ACU_IsolatedData)).toBe(before);
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  function prepareMaterialGraft() {
    const root = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const survivor = aiMsg('inc', logFrame());
    survivor.TavernDB_ACU_NativeSwipeState = { '': { version: 2, slot: 1 } };
    registerMaterialCheckpointRecoveryAdapter_ACU({
      capture: msg => msg === root ? {
        continuation: { swipeId: '0', snapshot: 'A' }, simulation: { anchor: 'A', ledger: {} },
      } : null,
      graftContinuation(msg, artifact) { (msg as any)._qrf_continuation_agent = artifact; return true; },
      graftSimulation(_, msg, artifact) { (msg as any)._qrf_world_simulation_state = artifact; return true; },
      assertContinuation: () => null,
      assertSimulation: () => null,
    });
    const chat = [root, survivor];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.shift();
    return { chat, survivor, before: structuredClone(survivor) };
  }

  it.each(['原地复用', '新数组', '同聊天克隆', '原聊天'])('R6：删楼嫁接保存失败，回滚材料、表格和候选回复（%s）', async mode => {
    const { chat, survivor, before } = prepareMaterialGraft();
    let written: any;
    let switched: string | undefined;
    mockSaveChatToHostStrict.mockImplementationOnce(async () => {
      written = structuredClone(survivor);
      if (mode === '同聊天克隆') chat.splice(0, chat.length, structuredClone(survivor));
      if (mode === '原地复用' || mode === '新数组') {
        mockState.storageId = 'b';
        const next = [{ ...aiMsg('inc', logFrame()), _qrf_continuation_agent: { owner: 'B' },
          _qrf_world_simulation_state: { owner: 'B' }, TavernDB_ACU_NativeSwipeState: { owner: 'B' } }];
        switched = JSON.stringify(next);
        if (mode === '原地复用') chat.splice(0, chat.length, ...next);
        else mockGetChatArray.mockReturnValue(next);
      }
      throw new Error('host save failed');
    });
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result).toMatchObject({ recovered: false, graftedCount: 0, error: 'host save failed' });
    expect(written._qrf_continuation_agent).toBeDefined();
    expect(written._qrf_world_simulation_state).toBeDefined();
    expect(written.TavernDB_ACU_NativeSwipeState).toBeUndefined();
    if (switched) expect.soft(JSON.stringify(mockGetChatArray())).toBe(switched);
    expect(survivor).toEqual(before);
    if (mode === '同聊天克隆') {
      expect(chat[0]._qrf_continuation_agent).toBeUndefined();
      expect(chat[0]._qrf_world_simulation_state).toBeUndefined();
    }
  });

  it.each(['原地替换消息对象', '替换整个消息数组'] as const)('R9-3：同聊天%s后删楼前移嫁接保存失败，当前消息数组与冷回放不残留未保存存档', async (replaceMode) => {
    const { chat, survivor, before } = prepareMaterialGraft();
    let liveChat = chat;
    mockGetChatArray.mockImplementation(() => liveChat);
    let attemptedSaveCopy: any[] | null = null;
    mockSaveChatToHostStrict.mockImplementationOnce(async () => {
      attemptedSaveCopy = structuredClone(liveChat);
      const replaced = structuredClone(liveChat);
      if (replaceMode === '原地替换消息对象') {
        liveChat.splice(0, liveChat.length, ...replaced);
      } else {
        liveChat = replaced;
      }
      throw new Error('host save failed');
    });

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: false, graftedCount: 0, error: 'host save failed' });
    // 保存失败前确实向宿主提交了嫁接后的存档
    expect(attemptedSaveCopy![0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toEqual(fullCheckpoint());
    // 当前消息数组与原对象均完整还原：不残留未保存成功的存档、swipe 与材料均恢复
    const currentChat = mockGetChatArray();
    expect(currentChat[0]).toEqual(before);
    expect(survivor).toEqual(before);
    expect(currentChat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toBeUndefined();
    expect(currentChat[0].TavernDB_ACU_NativeSwipeState).toEqual({ '': { version: 2, slot: 1 } });
    // 对当前消息数组冷回放：不能读出未保存成功的 full checkpoint
    const replayed = await loadTableStateFromFramesV2_ACU(currentChat, '');
    expect(replayed).toBeNull();
  });

  it.each(['原地替换消息对象', '替换整个消息数组'] as const)('R9-3：同聊天%s后删楼回退嫁接保存失败，当前消息数组与冷回放保持原有存档', async (replaceMode) => {
    const originalTable = {
      mate: { type: 'acu', version: 1 },
      sheet_0: { uid: 'sheet_0', name: '物品表', content: [['row_id', '物品名'], ['1', '原古剑']] },
    };
    const deletedArchiveTable = {
      mate: { type: 'acu', version: 1 },
      sheet_0: { uid: 'sheet_0', name: '物品表', content: [['row_id', '物品名'], ['1', '未保存的新存档剑']] },
    };
    const earlier = aiMsg('更早楼原表', {
      version: 2,
      logEntries: [{ seq: 2, operations: [] }],
      perSheetCheckpoints: {
        sheet_0: {
          kind: 'sheet_full',
          createdAt: 1000,
          reason: 'manual',
          sheetKey: 'sheet_0',
          data: originalTable.sheet_0,
        },
      },
    });
    const baseRoot = aiMsg('首楼原根', {
      version: 2,
      checkpoint: { kind: 'full', createdAt: 900, reason: 'init', data: originalTable },
      logEntries: [],
    });
    const tailCompaction = aiMsg('末楼压缩根', {
      version: 2,
      checkpoint: { kind: 'full', createdAt: 3000, reason: 'compaction', data: deletedArchiveTable },
      logEntries: [],
    });
    let liveChat = [baseRoot, earlier, tailCompaction];
    mockGetChatArray.mockImplementation(() => liveChat);
    captureCheckpointVaultForCurrentChat_ACU();
    liveChat.splice(2, 1); // 删除末楼压缩根，触发向 earlier 回退嫁接
    const earlierBefore = structuredClone(earlier);

    mockSaveChatToHostStrict.mockImplementationOnce(async () => {
      const replaced = structuredClone(liveChat);
      if (replaceMode === '原地替换消息对象') {
        liveChat.splice(0, liveChat.length, ...replaced);
      } else {
        liveChat = replaced;
      }
      throw new Error('host save failed');
    });

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toMatchObject({ recovered: false, graftedCount: 0, error: 'host save failed' });
    const currentChat = mockGetChatArray();
    expect(currentChat[1]).toEqual(earlierBefore);
    expect(currentChat[1].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toBeUndefined();
    // 对当前消息数组冷回放：仍是原表「原古剑」，而非未保存的「未保存的新存档剑」
    const replayed = await loadTableStateFromFramesV2_ACU(currentChat, '');
    expect(replayed?.sheet_0?.content).toEqual([['row_id', '物品名'], ['1', '原古剑']]);
  });

  it('R6：同聊天保存等待期间插入楼层，只回滚原消息，不按旧下标删除新增楼层材料', async () => {
    const { chat, survivor, before } = prepareMaterialGraft();
    const inserted = {
      ...aiMsg('插入楼层'),
      _qrf_continuation_agent: { owner: 'inserted' },
      _qrf_world_simulation_state: { owner: 'inserted' },
    };
    const expected = JSON.stringify(inserted);
    mockSaveChatToHostStrict.mockImplementationOnce(async () => {
      chat.unshift(inserted);
      throw new Error('host save failed');
    });
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result.recovered).toBe(false);
    expect(JSON.stringify(chat[0])).toBe(expected);
    expect(survivor).toEqual(before);
  });

  it.each([false, true])('R6：删楼保存成功但切换聊天，不使用新消息重建保管库（网关监听=%s）', async withListener => {
    if (withListener) installCheckpointDeleteGuard_ACU();
    const { chat } = prepareMaterialGraft();
    const vault = __getCheckpointVaultForTests_ACU();
    mockSaveChatToHostStrict.mockImplementationOnce(async () => {
      mockState.storageId = 'b';
      chat.splice(0, chat.length, aiMsg('B'));
      if (withListener) mockRegisterPostChatSaveListener.mock.calls[0][0]();
    });
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result.recovered).toBe(true);
    expect(__getCheckpointVaultForTests_ACU()).toEqual(vault);
  });

  it('R6：等待删楼写锁期间已切换聊天，不执行嫁接或保存', async () => {
    const { chat } = prepareMaterialGraft();
    mockRunTableWriteTransaction.mockImplementationOnce(async (_, task) => {
      mockState.storageId = 'b';
      chat.splice(0, chat.length, aiMsg('B'));
      return task();
    });
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
    expect(result.recovered).toBe(false);
    expect(chat).toEqual([aiMsg('B')]);
  });

  it('宿主保存失败时回滚改动、保留保管库、下轮可重试成功', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [rootMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    const before = JSON.stringify(incMsg.TavernDB_ACU_IsolatedData);

    chat.splice(0, 1);
    mockSaveChatToHostStrict.mockRejectedValueOnce(new Error('host save failed'));
    const failed = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(failed.recovered).toBe(false);
    expect(failed.error).toContain('host save failed');
    expect(JSON.stringify(incMsg.TavernDB_ACU_IsolatedData)).toBe(before);

    const retried = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(retried.recovered).toBe(true);
    expect(incMsg.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toEqual(fullCheckpoint());
  });

  it('插件保存后 post-save 同步以当前聊天为权威，purge 掉的产物不复活', async () => {
    installCheckpointDeleteGuard_ACU();
    expect(mockRegisterPostChatSaveListener).toHaveBeenCalledTimes(1);
    const postSaveListener = mockRegisterPostChatSaveListener.mock.calls[0][0] as () => void;

    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [rootMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1); // 插件自身 purge 删掉根楼层
    postSaveListener(); // purge 以插件保存收尾 → vault 权威同步

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result.recovered).toBe(false);
    expect(incMsg.TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toBeUndefined();
  });

  it('chatKey 不匹配（切聊后残留事件）时跳过', async () => {
    const rootMsg = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    const chat = [rootMsg, aiMsg('inc', logFrame())];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1);
    mockState.chatKey = 'chat-b';
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(result.recovered).toBe(false);
    expect(mockRunTableWriteTransaction).not.toHaveBeenCalled();
  });

  it('删掉向量 checkpoint 楼层后嫁接到同一后继 frame，且不覆盖已有向量 checkpoint', async () => {
    const vectorCheckpoint = {
      kind: 'vector_full',
      createdAt: 1111,
      reason: 'initial',
      sourceTableKey: 'sheet_summary',
      tableCheckpointFingerprint: 'fp',
      embedding: { provider: 'x', model: 'm', dimension: 2 },
      rowCount: 1,
      vectorRevision: 'rev-1',
      manifestRef: { manifestHash: 'h', path: 'TavernDB_ACU_vector_v2vcp_x_h', byteLength: 1 },
      packRefs: [],
    };
    const rootMsg = aiMsg('root', {
      version: 2,
      checkpoint: fullCheckpoint(),
      logEntries: [],
      summaryVectorIndexFrame: {
        version: 3,
        sourceTableKey: 'sheet_summary',
        checkpoint: vectorCheckpoint,
        logEntries: [],
      },
    });
    const incMsg = aiMsg('inc', logFrame([{ seq: 5, operations: [] }]));
    const chat = [userMsg('u'), rootMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(result.graftedCount).toBeGreaterThanOrEqual(2);
    const frame = incMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(fullCheckpoint());
    expect(frame.summaryVectorIndexFrame.checkpoint).toEqual(vectorCheckpoint);
    expect(frame.logEntries).toEqual([{ seq: 5, operations: [] }]);
  });

  it('过渡根丢失时原样嫁接到后继楼层 tagData', async () => {
    const transition = { kind: 'spv79_duplicate_row_id_transition', cutoff: { messageIndex: 0 }, data: { sheet_0: {} } };
    const transitionMsg = aiMsg('transition', logFrame([]), { spv79TransitionCheckpoint: transition });
    const incMsg = aiMsg('inc', logFrame());
    const chat = [transitionMsg, incMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(incMsg.TavernDB_ACU_IsolatedData[''].spv79TransitionCheckpoint).toEqual(transition);
  });

  it('删掉带续写基线的楼层后，基线嫁到后继楼，断言失败则回滚且不保存', async () => {
    const captureContinuation = (message: unknown) => {
      const marker = (message as { _qrf_continuation_agent?: { swipeId: string; snapshot: unknown } })._qrf_continuation_agent;
      return marker ? { continuation: marker, simulation: null } : null;
    };
    registerMaterialCheckpointRecoveryAdapter_ACU({
      capture: captureContinuation,
      graftContinuation(message, artifact) {
        const target = message as { _qrf_continuation_agent?: unknown };
        if (target._qrf_continuation_agent) return false;
        target._qrf_continuation_agent = artifact;
        return true;
      },
      graftSimulation() { return false; },
      assertContinuation() { return null; },
      assertSimulation() { return null; },
    });
    const root = aiMsg('root', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    root._qrf_continuation_agent = { swipeId: '0', snapshot: { hooks: ['H1'] } };
    const survivor = aiMsg('survivor', logFrame());
    const chat = [root, survivor];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();
    chat.splice(0, 1);

    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    expect(survivor._qrf_continuation_agent).toEqual({ swipeId: '0', snapshot: { hooks: ['H1'] } });
    expect(mockSaveChatToHostStrict).toHaveBeenCalled();

    delete survivor._qrf_continuation_agent;
    captureCheckpointVaultForCurrentChat_ACU();
    const pluginDelete = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(pluginDelete.recovered).toBe(false);
    expect(survivor._qrf_continuation_agent).toBeUndefined();

    registerMaterialCheckpointRecoveryAdapter_ACU({
      capture: captureContinuation,
      graftContinuation(message, artifact) {
        (message as { _qrf_continuation_agent?: unknown })._qrf_continuation_agent = artifact;
        return true;
      },
      graftSimulation() { return false; },
      assertContinuation() { return '续写资料存在多个活跃基线'; },
      assertSimulation() { return null; },
    });
    const again = aiMsg('root2', { version: 2, checkpoint: fullCheckpoint(), logEntries: [] });
    again._qrf_continuation_agent = { swipeId: '0', snapshot: { hooks: ['H2'] } };
    const keep = aiMsg('keep', logFrame());
    const second = [again, keep];
    mockGetChatArray.mockReturnValue(second);
    captureCheckpointVaultForCurrentChat_ACU();
    second.splice(0, 1);
    mockSaveChatToHostStrict.mockClear();

    const rolled = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(rolled.recovered).toBe(false);
    expect(rolled.error).toContain('多个活跃基线');
    expect(keep._qrf_continuation_agent).toBeUndefined();
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('删末尾楼层时，不把带填表数据的 init full checkpoint 回退嫁接到开场白且同步保管库', async () => {
    const greeting = aiMsg('开场白');
    const user = userMsg('用户消息');
    const firstReply = aiMsg('一楼回复', {
      version: 2,
      checkpoint: {
        kind: 'full',
        createdAt: 2000,
        reason: 'init',
        data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '一楼获得的剑']] } },
        event: { filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: ['sheet_0'] },
      },
      logEntries: [],
    });
    const chat = [greeting, user, firstReply];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(2, 1); // 删除一楼回复
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toEqual({ recovered: false, graftedCount: 0 });
    expect(greeting.TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
    // 保管库已同步为幸存聊天，旧楼层产物不会在后续操作中复活
    expect(__getCheckpointVaultForTests_ACU()?.isolationKeys).toEqual([]);
  });

  it('删末尾楼层时，不把手动填表的 sheet_rebase 与未来 lastFilledAiFloor 回退嫁接到更早楼层', async () => {
    const cleanInit = {
      kind: 'full' as const,
      createdAt: 1000,
      reason: 'init' as const,
      data: { sheet_0: { name: '物品表', content: [['row_id', '物品名']] } },
      event: { filledSheetKeys: [], changedSheetKeys: [], groupKeys: [] },
    };
    const greeting = aiMsg('开场白', { version: 2, checkpoint: cleanInit, logEntries: [] });
    const user = userMsg('用户消息');
    const filledReply = aiMsg('一楼回复', {
      version: 2,
      logEntries: [{ seq: 1, operations: [] }],
      sheetTimelineEvents: [{
        ordinal: 0,
        checkpoint: {
          kind: 'sheet_full',
          createdAt: 3000,
          reason: 'manual',
          sheetKey: 'sheet_0',
          data: { name: '物品表', content: [['row_id', '物品名'], ['1', '手动填写的剑']] },
          scheduleSummary: { lastFilledAiFloor: 2 },
          timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 1 },
        },
      }],
    });
    const chat = [greeting, user, filledReply];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(2, 1); // 删除手动填表后的一楼回复
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toEqual({ recovered: false, graftedCount: 0 });
    const greetingFrame = greeting.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(greetingFrame.checkpoint).toEqual(cleanInit);
    expect(greetingFrame.sheetTimelineEvents).toBeUndefined();
    expect(greetingFrame.perSheetCheckpoints).toBeUndefined();
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('删末尾楼层时，不把 manual_refill_template_root 与 manual sheet_rebase 回退嫁接到无帧开场白', async () => {
    const greeting = aiMsg('开场白');
    const user = userMsg('用户消息');
    const manualReply = aiMsg('一楼回复', {
      version: 2,
      checkpoint: {
        kind: 'full',
        createdAt: 2500,
        reason: 'manual',
        data: { sheet_0: { name: '物品表', content: [['row_id', '物品名']] } },
        fallbackProvenance: {
          version: 1,
          kind: 'manual_refill_template_root',
          runId: 'manual-refill::2:fp',
          isolationKey: '',
          targetSheetKeys: ['sheet_0'],
          rangeStartMessageIndex: 2,
          rangeEndMessageIndex: 2,
          templateFingerprint: 'fp',
          createdAt: 2500,
        },
      },
      logEntries: [],
      sheetTimelineEvents: [{
        ordinal: 0,
        checkpoint: {
          kind: 'sheet_full',
          createdAt: 2600,
          reason: 'manual',
          sheetKey: 'sheet_0',
          data: { name: '物品表', content: [['row_id', '物品名'], ['1', '手填内容']] },
          scheduleSummary: { lastFilledAiFloor: 2 },
          timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 2, afterSeq: 0 },
        },
      }],
    });
    const chat = [greeting, user, manualReply];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(2, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toEqual({ recovered: false, graftedCount: 0 });
    expect(greeting.TavernDB_ACU_IsolatedData).toBeUndefined();
    expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('删末尾楼层时，跳过 schema_change sheet_rebase 但保留同楼层 sheet_hide 并截断未来 scheduleSummary', async () => {
    const greeting = aiMsg('开场白', { version: 2, checkpoint: fullCheckpoint(), logEntries: [{ seq: 3, operations: [] }] });
    const tailReply = aiMsg('末尾楼层', {
      version: 2,
      logEntries: [],
      sheetTimelineEvents: [
        {
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full',
            createdAt: 3000,
            reason: 'schema_change',
            sheetKey: 'sheet_0',
            data: { name: '物品表', content: [['row_id', '物品名'], ['1', '末尾楼填表内容']] },
            scheduleSummary: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
            timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 1, afterSeq: 0 },
          },
        },
        {
          ordinal: 1,
          checkpoint: {
            ...hideCheckpoint('sheet_9', 1),
            scheduleSummary: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
          },
        },
      ],
    });
    const chat = [greeting, tailReply];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toEqual({ recovered: true, graftedCount: 1 });
    const frame = greeting.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.sheetTimelineEvents).toHaveLength(1);
    expect(frame.sheetTimelineEvents[0].checkpoint.sheetKey).toBe('sheet_9');
    expect(frame.sheetTimelineEvents[0].checkpoint.timeline).toEqual({
      kind: 'sheet_hide',
      activateAtMessageIndex: 0,
      afterSeq: 3,
    });
    expect(frame.sheetTimelineEvents[0].checkpoint.scheduleSummary).toEqual({
      lastFilledAiFloor: 1,
      lastChangedAiFloor: 1,
    });
  });

  it('删末尾压缩根回退嫁接到更早增量帧时，截断超出幸存楼层数的 scheduleSummary', async () => {
    const earlierMsg = aiMsg('更早楼', logFrame([{ seq: 2, operations: [] }]));
    const compactionRoot = {
      ...fullCheckpoint(),
      scheduleSummary: {
        sheet_0: { lastFilledAiFloor: 3, lastChangedAiFloor: 3 },
      },
    };
    const rootMsg = aiMsg('末尾压缩根', { version: 2, checkpoint: compactionRoot, logEntries: [] });
    const chat = [earlierMsg, rootMsg];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const frame = earlierMsg.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.logEntries).toEqual([]);
    expect(frame.checkpoint.scheduleSummary).toEqual({
      sheet_0: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
    });
  });

  it('删掉聊天里唯一 AI 楼层后同步保管库，新生成的 AI 楼层不会被旧已删 checkpoint 复活污染', async () => {
    const user = userMsg('用户消息');
    const filledOnlyAi = aiMsg('唯一AI', {
      version: 2,
      checkpoint: {
        kind: 'full',
        createdAt: 2000,
        reason: 'init',
        data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '旧数据']] } },
        event: { filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: ['sheet_0'] },
      },
      logEntries: [],
    });
    const chat = [user, filledOnlyAi];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1); // 删掉唯一 AI，只剩用户消息
    const first = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(first).toEqual({ recovered: false, graftedCount: 0 });
    expect(__getCheckpointVaultForTests_ACU()?.isolationKeys).toEqual([]);

    // 重生成新的 AI 楼层后再发生一次删楼，旧 checkpoint 绝不能复活到新 AI 楼层上
    const regeneratedAi = aiMsg('新AI');
    const extraUser = userMsg('再发一条');
    chat.push(regeneratedAi, extraUser);
    chat.splice(2, 1);
    const second = await recoverLostCheckpointsAfterMessageDeletion_ACU();
    expect(second).toEqual({ recovered: false, graftedCount: 0 });
    expect(regeneratedAi.TavernDB_ACU_IsolatedData).toBeUndefined();
  });

  it('删中间/更早楼层（存在后继 AI 楼层）时，init full 与 manual sheet_rebase 仍按前移语义嫁接', async () => {
    const initRoot = {
      kind: 'full' as const,
      createdAt: 1000,
      reason: 'init' as const,
      data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '初始剑']] } },
    };
    const manualRebase = {
      kind: 'sheet_full' as const,
      createdAt: 1500,
      reason: 'manual' as const,
      sheetKey: 'sheet_0',
      data: { name: '物品表', content: [['row_id', '物品名'], ['1', '重填剑']] },
      scheduleSummary: { lastFilledAiFloor: 1 },
      timeline: { kind: 'sheet_rebase' as const, activateAtMessageIndex: 0, afterSeq: 0 },
    };
    const earlier = aiMsg('早楼', {
      version: 2,
      checkpoint: initRoot,
      logEntries: [],
      sheetTimelineEvents: [{ ordinal: 0, checkpoint: manualRebase }],
    });
    const later = aiMsg('后继楼', logFrame([{ seq: 5, operations: [] }]));
    const chat = [earlier, later];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(0, 1); // 删早楼，后继楼幸存 → 前移嫁接
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result).toEqual({ recovered: true, graftedCount: 2 });
    const laterFrame = later.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(laterFrame.checkpoint).toEqual(initRoot);
    expect(laterFrame.sheetTimelineEvents).toHaveLength(1);
    expect(laterFrame.sheetTimelineEvents[0].checkpoint.timeline).toEqual({
      kind: 'sheet_rebase',
      activateAtMessageIndex: 0,
      afterSeq: 0,
    });
    expect(laterFrame.logEntries).toEqual([{ seq: 5, operations: [] }]);
  });

  describe('#90 第二批：删末楼按条件回滚更早楼层', () => {
    it('更早楼层当前帧仍匹配被删候选写入帧时回滚至基底（支持非空基底与清空为 null）并保存', async () => {
      const baseTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [] } };
      const bTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [{ seq: 9, operations: [] }] } };
      const floor0 = aiMsg('开场白', bTag0.storageFrame);
      floor0.TavernDB_ACU_NativeSwipeState = { '': { version: 2, activeBody: 'old' } };
      const floor1 = aiMsg('中楼', logFrame([{ seq: 10, operations: [] }]));
      const tailReply = aiMsg('末楼', logFrame([{ seq: 11, operations: [] }]));
      const chat = [floor0, floor1, tailReply];
      mockGetChatArray.mockReturnValue(chat);
      captureCheckpointVaultForCurrentChat_ACU();

      chat.pop();
      mockReadDeletedReplyRollback.mockReturnValue({
        hasTailRollback: true,
        tailTag: null,
        earlierFloorRollbacks: [
          { messageIndex: 0, expectedTag: bTag0, baseTag: baseTag0 },
          { messageIndex: 1, expectedTag: floor1.TavernDB_ACU_IsolatedData[''], baseTag: null },
        ],
        skippedEarlierFloors: [],
        isCurrent: () => true,
      });

      const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

      expect(result).toEqual({
        recovered: true,
        graftedCount: 0,
        rolledBackEarlierFloorIndices: [0, 1],
      });
      expect(floor0.TavernDB_ACU_IsolatedData['']).toEqual(baseTag0);
      expect(floor0.TavernDB_ACU_NativeSwipeState).toBeUndefined();
      expect(floor1.TavernDB_ACU_IsolatedData).toBeUndefined();
      expect(mockSaveChatToHostStrict).toHaveBeenCalledOnce();
    });

    it('更早楼层当前帧已不再是被删候选写入帧时保留当前帧、不保存并返回可操作提示', async () => {
      const manualFrame = logFrame([{ seq: 99, operations: [] }]);
      const floor0 = aiMsg('开场白', manualFrame);
      const tailReply = aiMsg('末楼', logFrame([{ seq: 11, operations: [] }]));
      const chat = [floor0, tailReply];
      mockGetChatArray.mockReturnValue(chat);
      captureCheckpointVaultForCurrentChat_ACU();

      chat.pop();
      const notice = '删除最新楼层时，第 0 楼当前表格帧已不再是被删候选写入的版本，已保留当前表格未自动回滚。';
      mockReadDeletedReplyRollback.mockReturnValue({
        hasTailRollback: true,
        tailTag: null,
        earlierFloorRollbacks: [],
        skippedEarlierFloors: [{ messageIndex: 0, reason: 'frame_changed' }],
        notice,
        isCurrent: () => true,
      });

      const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

      expect(result).toEqual({
        recovered: false,
        graftedCount: 0,
        skippedEarlierFloorRollbacks: [{ messageIndex: 0, reason: 'frame_changed' }],
        notice,
      });
      expect(floor0.TavernDB_ACU_IsolatedData[''].storageFrame).toEqual(manualFrame);
      expect(mockSaveChatToHostStrict).not.toHaveBeenCalled();
    });

    it('部分更早楼层匹配、部分已改写时，仅回滚匹配楼层、保留已改写楼层并透传提示', async () => {
      const baseTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [] } };
      const bTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [{ seq: 2, operations: [] }] } };
      const manualMid = logFrame([{ seq: 88, operations: [] }]);
      const floor0 = aiMsg('开场白', bTag0.storageFrame);
      const floor1 = aiMsg('中楼', manualMid);
      const tailReply = aiMsg('末楼', logFrame([{ seq: 3, operations: [] }]));
      const chat = [floor0, floor1, tailReply];
      mockGetChatArray.mockReturnValue(chat);
      captureCheckpointVaultForCurrentChat_ACU();

      chat.pop();
      const notice = '删除最新楼层时，第 1 楼当前表格帧已不再是被删候选写入的版本，已保留当前表格未自动回滚。';
      mockReadDeletedReplyRollback.mockReturnValue({
        hasTailRollback: true,
        tailTag: null,
        earlierFloorRollbacks: [{ messageIndex: 0, expectedTag: bTag0, baseTag: baseTag0 }],
        skippedEarlierFloors: [{ messageIndex: 1, reason: 'frame_changed' }],
        notice,
        isCurrent: () => true,
      });

      const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

      expect(result).toEqual({
        recovered: true,
        graftedCount: 0,
        rolledBackEarlierFloorIndices: [0],
        skippedEarlierFloorRollbacks: [{ messageIndex: 1, reason: 'frame_changed' }],
        notice,
      });
      expect(floor0.TavernDB_ACU_IsolatedData['']).toEqual(baseTag0);
      expect(floor1.TavernDB_ACU_IsolatedData[''].storageFrame).toEqual(manualMid);
      expect(mockSaveChatToHostStrict).toHaveBeenCalledOnce();
    });

    it('更早楼层回滚保存失败时原子还原楼层帧与归档字段', async () => {
      const baseTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [] } };
      const bTag0 = { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: fullCheckpoint(), logEntries: [{ seq: 2, operations: [] }] } };
      const floor0 = aiMsg('开场白', bTag0.storageFrame);
      const origSwipe = { '': { version: 2, activeBody: 'old' } };
      floor0.TavernDB_ACU_NativeSwipeState = origSwipe;
      const tailReply = aiMsg('末楼', logFrame([{ seq: 3, operations: [] }]));
      const chat = [floor0, tailReply];
      mockGetChatArray.mockReturnValue(chat);
      captureCheckpointVaultForCurrentChat_ACU();

      chat.pop();
      mockReadDeletedReplyRollback.mockReturnValue({
        hasTailRollback: true,
        tailTag: null,
        earlierFloorRollbacks: [{ messageIndex: 0, expectedTag: bTag0, baseTag: baseTag0 }],
        skippedEarlierFloors: [],
        isCurrent: () => true,
      });
      mockSaveChatToHostStrict.mockRejectedValueOnce(new Error('host save failed'));

      const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

      expect(result.recovered).toBe(false);
      expect(result.error).toContain('host save failed');
      expect(floor0.TavernDB_ACU_IsolatedData[''].storageFrame).toEqual(bTag0.storageFrame);
      expect(floor0.TavernDB_ACU_NativeSwipeState).toBe(origSwipe);
    });
  });

  it('缺口 1：删末尾 full checkpoint 回退嫁接到更早楼层时，应清除更早楼层被吸收的旧 perSheetCheckpoints 与 sheetTimelineEvents', async () => {
    const staleUntimed = {
      kind: 'sheet_full' as const,
      createdAt: 1000,
      reason: 'manual' as const,
      sheetKey: 'sheet_0',
      data: { name: '物品表', content: [['row_id', '物品名'], ['1', '陈旧旧剑']] },
    };
    const staleTimeline = {
      ordinal: 0,
      checkpoint: {
        kind: 'sheet_full' as const,
        createdAt: 1100,
        reason: 'schema_change' as const,
        sheetKey: 'sheet_0',
        data: { name: '物品表', content: [['row_id', '物品名'], ['1', '陈旧重设']] },
        timeline: { kind: 'sheet_rebase' as const, activateAtMessageIndex: 0, afterSeq: 0 },
      },
    };
    const earlier = aiMsg('更早楼', {
      version: 2,
      logEntries: [{ seq: 1, operations: [] }],
      perSheetCheckpoints: { sheet_0: staleUntimed },
      sheetTimelineEvents: [staleTimeline],
    });
    const repairedRoot = {
      kind: 'full' as const,
      createdAt: 3000,
      reason: 'integrity_repair' as const,
      data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '新存档剑']] } },
    };
    const migratedHide = {
      ordinal: 0,
      checkpoint: hideCheckpoint('sheet_hidden', 1),
    };
    const tailArchive = aiMsg('末楼新存档', {
      version: 2,
      checkpoint: repairedRoot,
      logEntries: [],
      sheetTimelineEvents: [migratedHide],
    });
    const chat = [earlier, tailArchive];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const frame = earlier.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(repairedRoot);
    expect(frame.logEntries).toEqual([]);
    expect(frame.perSheetCheckpoints).toBeUndefined();
    expect(frame.sheetTimelineEvents).toHaveLength(1);
    expect(frame.sheetTimelineEvents[0].checkpoint.sheetKey).toBe('sheet_hidden');
    expect(frame.sheetTimelineEvents[0].checkpoint.timeline).toEqual({
      kind: 'sheet_hide',
      activateAtMessageIndex: 0,
      afterSeq: 0,
    });
  });

  it('缺口 1：更早楼层回退嫁接 full 时，清除被吸收的旧快照但保留仍有效的隐藏表（含 perSheetCheckpoints 与 sheetTimelineEvents，保留数据/进度/来源预设且顺序合法）', async () => {
    const legacyHidden = {
      ...hideCheckpoint('sheet_legacy_hidden', 0),
      data: { name: '旧格式隐藏表', content: [['row_id', '备注'], ['1', '旧隐藏内容']] },
      scheduleSummary: { lastFilledAiFloor: 1, lastImportBaselineAiFloor: 1 },
      hideSourcePresetName: '旧预设',
      timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 2 },
    };
    const timelineHidden = {
      ...hideCheckpoint('sheet_old_hidden', 0),
      data: { name: '时间线隐藏表', content: [['row_id', '备注'], ['1', '秘密内容']] },
      scheduleSummary: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
      hideSourcePresetName: '测试预设',
      timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 1 },
    };
    const absorbedHide = {
      ...hideCheckpoint('sheet_0', 0),
      data: { name: '物品表', content: [['row_id', '物品名'], ['1', '已被吸收的隐藏']] },
      timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
    };
    const supersededHide = {
      ...hideCheckpoint('sheet_revealed', 0),
      timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
    };
    const revealAfterHide = {
      kind: 'sheet_full' as const,
      createdAt: 1500,
      reason: 'schema_change' as const,
      sheetKey: 'sheet_revealed',
      data: { name: '已恢复表', content: [['row_id', '内容']] },
      timeline: { kind: 'sheet_reveal' as const, activateAtMessageIndex: 0, afterSeq: 1 },
    };
    const earlierCarriedHide = {
      ...hideCheckpoint('sheet_carried', 0),
      data: { name: '已迁移隐藏表', content: [['row_id', '备注'], ['1', '旧版隐藏']] },
      timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
    };
    const earlier = aiMsg('更早楼含旧隐藏表与被吸收快照', {
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_0: {
          kind: 'sheet_full' as const,
          createdAt: 1000,
          reason: 'manual' as const,
          sheetKey: 'sheet_0',
          data: { name: '物品表', content: [['row_id', '物品名'], ['1', '陈旧旧剑']] },
        },
        sheet_legacy_hidden: legacyHidden,
      },
      sheetTimelineEvents: [
        { ordinal: 0, checkpoint: absorbedHide },
        { ordinal: 1, checkpoint: supersededHide },
        { ordinal: 2, checkpoint: revealAfterHide },
        { ordinal: 3, checkpoint: earlierCarriedHide },
        { ordinal: 4, checkpoint: timelineHidden },
      ],
    });
    const compactedRoot = {
      kind: 'full' as const,
      createdAt: 3000,
      reason: 'compaction' as const,
      data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '新存档剑']] } },
    };
    const tailCarriedHide = {
      ...hideCheckpoint('sheet_carried', 1),
      createdAt: 2900,
      data: { name: '已迁移隐藏表', content: [['row_id', '备注'], ['1', '新版隐藏']] },
      hideSourcePresetName: '末楼预设',
    };
    const tailArchive = aiMsg('末楼压缩存档', {
      version: 2,
      checkpoint: compactedRoot,
      logEntries: [],
      sheetTimelineEvents: [{ ordinal: 0, checkpoint: tailCarriedHide }],
    });
    const chat = [earlier, tailArchive];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const frame = earlier.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(compactedRoot);
    expect(frame.logEntries).toEqual([]);
    expect(frame.perSheetCheckpoints).toBeUndefined();
    expect(frame.sheetTimelineEvents).toHaveLength(3);
    expect(frame.sheetTimelineEvents.map((e: any) => e.ordinal)).toEqual([0, 1, 2]);

    const byKey = new Map<string, any>(
      frame.sheetTimelineEvents.map((e: any) => [e.checkpoint.sheetKey, e.checkpoint]),
    );
    expect([...byKey.keys()].sort()).toEqual(['sheet_carried', 'sheet_legacy_hidden', 'sheet_old_hidden']);
    expect(byKey.get('sheet_old_hidden')).toMatchObject({
      sheetKey: 'sheet_old_hidden',
      data: { name: '时间线隐藏表', content: [['row_id', '备注'], ['1', '秘密内容']] },
      scheduleSummary: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
      hideSourcePresetName: '测试预设',
      timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
    });
    expect(byKey.get('sheet_legacy_hidden')).toMatchObject({
      sheetKey: 'sheet_legacy_hidden',
      data: { name: '旧格式隐藏表', content: [['row_id', '备注'], ['1', '旧隐藏内容']] },
      scheduleSummary: { lastFilledAiFloor: 1, lastImportBaselineAiFloor: 1 },
      hideSourcePresetName: '旧预设',
      timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
    });
    expect(byKey.get('sheet_carried')).toMatchObject({
      sheetKey: 'sheet_carried',
      data: { name: '已迁移隐藏表', content: [['row_id', '备注'], ['1', '新版隐藏']] },
      hideSourcePresetName: '末楼预设',
      timeline: { kind: 'sheet_hide', activateAtMessageIndex: 0, afterSeq: 0 },
    });
  });

  it('缺口 1：更早楼层仅有已被吸收的旧 perSheetCheckpoints 且无有效隐藏表时，回退嫁接后清空残留', async () => {
    const earlier = aiMsg('更早楼无隐藏表', {
      version: 2,
      logEntries: [],
      perSheetCheckpoints: {
        sheet_0: {
          kind: 'sheet_full' as const,
          createdAt: 1000,
          reason: 'manual' as const,
          sheetKey: 'sheet_0',
          data: { name: '物品表', content: [['row_id', '物品名'], ['1', '陈旧旧剑']] },
        },
      },
    });
    const compactedRoot = {
      kind: 'full' as const,
      createdAt: 3000,
      reason: 'compaction' as const,
      data: { sheet_0: { name: '物品表', content: [['row_id', '物品名'], ['1', '新存档剑']] } },
    };
    const tailArchive = aiMsg('末楼压缩存档', {
      version: 2,
      checkpoint: compactedRoot,
      logEntries: [],
    });
    const chat = [earlier, tailArchive];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const frame = earlier.TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(frame.checkpoint).toEqual(compactedRoot);
    expect(frame.perSheetCheckpoints).toBeUndefined();
    expect(frame.sheetTimelineEvents).toBeUndefined();
  });

  it('K5：更早被吸收帧内同一隐藏表恢复后再次隐藏时，回退嫁接后仍保持最终隐藏先后顺序', async () => {
    const earlier = aiMsg('更早楼含多次隐藏与重隐', {
      version: 2,
      logEntries: [],
      sheetTimelineEvents: [
        {
          ordinal: 0,
          checkpoint: {
            kind: 'sheet_full' as const,
            createdAt: 1001,
            reason: 'schema_change' as const,
            sheetKey: 'sheet_a',
            data: { name: '角色表', content: [['row_id', '名称'], ['1', 'A_初版']] },
            timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
        {
          ordinal: 1,
          checkpoint: {
            kind: 'sheet_full' as const,
            createdAt: 1002,
            reason: 'schema_change' as const,
            sheetKey: 'sheet_b',
            data: { name: '角色表', content: [['row_id', '名称'], ['1', 'B_中间隐藏']] },
            timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
        {
          ordinal: 2,
          checkpoint: {
            kind: 'sheet_full' as const,
            createdAt: 1003,
            reason: 'schema_change' as const,
            sheetKey: 'sheet_a',
            data: { name: '角色表', content: [['row_id', '名称'], ['1', 'A_恢复']] },
            timeline: { kind: 'sheet_reveal' as const, activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
        {
          ordinal: 3,
          checkpoint: {
            kind: 'sheet_full' as const,
            createdAt: 1004,
            reason: 'schema_change' as const,
            sheetKey: 'sheet_a',
            data: { name: '角色表', content: [['row_id', '名称'], ['1', 'A_最终隐藏']] },
            timeline: { kind: 'sheet_hide' as const, activateAtMessageIndex: 0, afterSeq: 0 },
          },
        },
      ],
    });
    const compactedRoot = {
      kind: 'full' as const,
      createdAt: 3000,
      reason: 'compaction' as const,
      data: { sheet_0: { name: '背包', content: [['row_id', '物品名'], ['1', '新存档剑']] } },
    };
    const tailArchive = aiMsg('末楼压缩存档', {
      version: 2,
      checkpoint: compactedRoot,
      logEntries: [],
    });
    const chat = [earlier, tailArchive];
    mockGetChatArray.mockReturnValue(chat);
    captureCheckpointVaultForCurrentChat_ACU();

    chat.splice(1, 1);
    const result = await recoverLostCheckpointsAfterMessageDeletion_ACU();

    expect(result.recovered).toBe(true);
    const events = earlier.TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents;
    expect(events.map((e: any) => e.checkpoint.sheetKey)).toEqual(['sheet_b', 'sheet_a']);
    expect(events[1].ordinal).toBeGreaterThan(events[0].ordinal);
    expect(events[1].checkpoint.data.content).toEqual([['row_id', '名称'], ['1', 'A_最终隐藏']]);
  });
});
