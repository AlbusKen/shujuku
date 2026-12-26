// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  reload: vi.fn(),
  isSqlite: vi.fn(),
  refreshUI: vi.fn(),
  findTable: vi.fn(),
  buildScope: vi.fn(),
  markDirty: vi.fn(),
  enqueueFlush: vi.fn(),
  recoverDeleted: vi.fn(),
  latestState: null as any,
  timer: { value: null as any },
  chat: [] as any[],
  storageId: '',
  chatKey: 'chat-1',
  isolationKey: 'iso-1',
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  get chatMutationDebounceTimer_ACU() { return h.timer.value; },
  _set_chatMutationDebounceTimer_ACU: (v: any) => { h.timer.value = v; },
  get currentChatFileIdentifier_ACU() { return h.chatKey; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
  independentTableStates_ACU: {},
  settings_ACU: { storageMode: 'native', dataIsolationEnabled: false, dataIsolationCode: '' },
}));
vi.mock('../../src/data/storage/chat-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: () => h.storageId,
  };
});
vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  saveChatToHostStrict_ACU: vi.fn(),
}));
vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: h.reload,
}));
vi.mock('../../src/service/chat/checkpoint-delete-guard', () => ({
  recoverLostCheckpointsAfterMessageDeletion_ACU: h.recoverDeleted,
}));
vi.mock('../../src/service/table/storage-mode', () => ({
  isSqliteMode: h.isSqlite,
}));
vi.mock('../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: h.refreshUI,
}));
vi.mock('../../src/service/vector/summary-vector-index-archive-service', () => ({
  findSummaryTable_ACU: h.findTable,
  buildSummaryVectorIndexArchiveScopeKey_ACU: h.buildScope,
}));
vi.mock('../../src/service/vector/summary-vector-index-realign-state', () => ({
  markSummaryVectorIndexDirtyForRealign_ACU: h.markDirty,
}));
vi.mock('../../src/service/vector/summary-vector-index-flush-queue', () => ({
  enqueueSummaryVectorIndexFlush_ACU: (...args: any[]) => h.enqueueFlush(...args),
}));
vi.mock('../../src/service/vector/summary-vector-index-state-service', () => ({
  getLatestSummaryVectorIndexSnapshotState_ACU: () => h.latestState,
}));
vi.mock('../../src/service/vector/summary-vector-mirror-rebuild', () => ({
  chatHasSummaryVectorMirror_ACU: () => !!h.latestState?.summaryVectorIndexState,
}));
vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: () => h.chat,
  getActiveChatStorageIdentity_ACU: () => h.storageId,
}));
vi.mock('../../src/service/vector/summary-vector-index-chat-deletion-gc', () => ({
  runScopedRetentionGcAfterFlush_ACU: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    globalMeta_ACU: { summaryVectorIndexModeGlobal: true },
  };
});
vi.mock('../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => true,
}));
vi.mock('../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logError_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
  };
});

import {
  scheduleChatMutationRefresh_ACU,
  cancelPendingChatMutationRefresh_ACU,
  flushChatMutationRefresh_ACU,
  __resetChatMutationSchedulerForTests_ACU,
} from '../../src/presentation/bootstrap/chat-mutation-scheduler';
import { loadTableStateFromFramesV2_ACU } from '../../src/service/table/storage-frame-v2-replay';

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  __resetChatMutationSchedulerForTests_ACU();
  h.timer.value = null;
  h.isSqlite.mockReturnValue(false);
  h.reload.mockResolvedValue(undefined);
  h.refreshUI.mockResolvedValue({ ok: true });
  h.findTable.mockReturnValue({ summaryKey: 'summary-1' });
  h.buildScope.mockReturnValue('scope-1');
  h.markDirty.mockResolvedValue(undefined);
  h.enqueueFlush.mockResolvedValue({ queued: true, scopeKey: 'scope-1' });
  h.recoverDeleted.mockResolvedValue({ recovered: false, graftedCount: 0 });
  h.latestState = null;
  h.chat = [];
  h.storageId = '';
  h.chatKey = 'chat-1';
  h.isolationKey = 'iso-1';
});

afterEach(() => {
  vi.useRealTimers();
});

async function flushAll() {
  await vi.runAllTicks();
  await vi.advanceTimersByTimeAsync(5000);
  await vi.runAllTicks();
}

describe('chat mutation scheduler', () => {
  it('连续 5 次事件在 1200ms 内只执行 1 轮', async () => {
    for (let i = 0; i < 5; i++) {
      scheduleChatMutationRefresh_ACU('chat_modified_swiped');
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(h.refreshUI).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
  });

  it('每 1000ms 触发一次共 4 次，第 3000ms 处必须已强制执行', async () => {
    for (let i = 0; i < 4; i++) {
      scheduleChatMutationRefresh_ACU('chat_modified_swiped');
      await vi.advanceTimersByTimeAsync(1000);
    }
    // 第 3 次触发时（now=3000）应满足 MAX_WAIT_MS 强制立即执行
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
  });

  it('执行中再次触发 → 结束后再跑 1 轮且不重叠', async () => {
    let resolveRefresh!: (v: any) => void;
    h.refreshUI.mockImplementationOnce(() => new Promise(res => { resolveRefresh = res; }));
    h.refreshUI.mockResolvedValue({ ok: true });

    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    // 第一轮开始执行（refreshUI 挂起中）
    expect(h.refreshUI).toHaveBeenCalledTimes(1);

    // 执行中触发新事件
    scheduleChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.advanceTimersByTimeAsync(1200);
    // 第二轮还在排队（running 为 true，不并发）
    expect(h.refreshUI).toHaveBeenCalledTimes(1);

    resolveRefresh!({ ok: true });
    await vi.advanceTimersByTimeAsync(1300);
    // 第一轮结束后再跑第二轮
    expect(h.refreshUI).toHaveBeenCalledTimes(2);
  });

  it('refreshUI 抛错时 markDirty 仍被调用', async () => {
    h.refreshUI.mockRejectedValue(new Error('ui boom'));
    scheduleChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.markDirty).toHaveBeenCalledTimes(1);
    expect(h.markDirty).toHaveBeenCalledWith('scope-1', 'chat_modified_deleted');
  });

  it('P2：已有索引时 mark dirty 后立即入队重新归档', async () => {
    h.latestState = { summaryVectorIndexState: { manifest: { indexId: 'idx' } } };
    scheduleChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.markDirty).toHaveBeenCalledWith('scope-1', 'chat_modified_deleted');
    expect(h.enqueueFlush).toHaveBeenCalledWith(expect.objectContaining({ reason: 'chat_modified_deleted' }));
  });

  it('P2：尚无索引的聊天只标记 dirty，不入队（避免凭空首次建索引扣费）', async () => {
    h.latestState = null;
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.markDirty).toHaveBeenCalledTimes(1);
    expect(h.enqueueFlush).not.toHaveBeenCalled();
  });

  it('聊天切换取消待执行调度', async () => {
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    cancelPendingChatMutationRefresh_ACU();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.refreshUI).not.toHaveBeenCalled();
  });

  it('SQLite 模式重建内存数据库后再刷新', async () => {
    h.isSqlite.mockReturnValue(true);
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
  });

  it('S0-4：删楼轮次在冷回放之前先执行 checkpoint 前移恢复', async () => {
    h.isSqlite.mockReturnValue(true);
    const order: string[] = [];
    h.recoverDeleted.mockImplementation(async () => { order.push('recover'); return { recovered: true, graftedCount: 1 }; });
    h.reload.mockImplementation(async () => { order.push('reload'); });
    h.refreshUI.mockImplementation(async () => { order.push('refresh'); return { ok: true }; });

    scheduleChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();

    expect(h.recoverDeleted).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['recover', 'reload', 'refresh']);
  });

  it('S0-4：滑动轮次不执行删楼恢复；恢复失败不阻断冷回放', async () => {
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.recoverDeleted).not.toHaveBeenCalled();

    h.recoverDeleted.mockRejectedValueOnce(new Error('recover boom'));
    scheduleChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.recoverDeleted).toHaveBeenCalledTimes(1);
    expect(h.refreshUI).toHaveBeenCalledTimes(2);
  });

describe('#56 删楼刷新可等待', () => {
  it('flush 不等防抖立即执行删楼轮次，并清除已排队的定时器', async () => {
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    const result = await flushChatMutationRefresh_ACU('chat_modified_deleted');
    expect(result).toEqual({ ok: true, degraded: false, worldbookFailed: false });
    expect(h.recoverDeleted).toHaveBeenCalledTimes(1);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
  });

  it('已有轮次在途时先等它结束，再补跑一轮删楼刷新', async () => {
    let resolveFirst!: (v: any) => void;
    h.refreshUI.mockImplementationOnce(() => new Promise(res => { resolveFirst = res; }));
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);

    let settled = false;
    const flushed = flushChatMutationRefresh_ACU('chat_modified_deleted').finally(() => { settled = true; });
    await vi.runAllTicks();
    expect(settled).toBe(false);

    resolveFirst({ ok: true });
    await expect(flushed).resolves.toEqual({ ok: true, degraded: false, worldbookFailed: false });
    expect(h.refreshUI).toHaveBeenCalledTimes(2);
    expect(h.recoverDeleted).toHaveBeenCalledTimes(1);
  });

  it('世界书刷新失败与合并抛错都回报给调用方', async () => {
    h.refreshUI.mockResolvedValueOnce({ degraded: true, worldbookRefreshFailed: true });
    await expect(flushChatMutationRefresh_ACU('chat_modified_deleted'))
      .resolves.toEqual({ ok: true, degraded: true, worldbookFailed: true });

    h.refreshUI.mockRejectedValueOnce(new Error('merge boom'));
    await expect(flushChatMutationRefresh_ACU('chat_modified_deleted'))
      .resolves.toEqual({ ok: false, degraded: true, worldbookFailed: true });
    // 合并抛错仍保留向量索引 dirty 标记
    expect(h.markDirty).toHaveBeenCalledTimes(2);
  });

  it('数据降级但世界书已更新时不报告世界书失败', async () => {
    h.refreshUI.mockResolvedValueOnce({ degraded: true });
    await expect(flushChatMutationRefresh_ACU('chat_modified_deleted'))
      .resolves.toEqual({ ok: true, degraded: true, worldbookFailed: false });
  });

  it('flush 轮不等待前端回读窗口，防抖轮保持默认等待', async () => {
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    await vi.runAllTicks();
    expect(h.refreshUI).toHaveBeenNthCalledWith(1);

    await flushChatMutationRefresh_ACU('chat_modified_deleted');
    expect(h.refreshUI).toHaveBeenNthCalledWith(2, { awaitFrontendReadback: false });
  });

  it('删楼刷新完成后发出 chatMutationReloaded 信号通知新 UI 同步状态', async () => {
    const { subscribeChatMutationReloaded_ACU } = await import('../../src/shared/chat-runtime-reload-signal');
    const listener = vi.fn();
    const unsubscribe = subscribeChatMutationReloaded_ACU(listener);
    try {
      await flushChatMutationRefresh_ACU('chat_modified_deleted');
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it('删楼守卫返回更早楼层保留提示时透传 deleteRecoveryNotice', async () => {
    const notice = '删除最新楼层时，第 0 楼当前表格帧已不再是被删候选写入的版本，已保留当前表格未自动回滚。';
    h.recoverDeleted.mockResolvedValueOnce({
      recovered: false,
      graftedCount: 0,
      skippedEarlierFloorRollbacks: [{ messageIndex: 0, reason: 'frame_changed' }],
      notice,
    });
    await expect(flushChatMutationRefresh_ACU('chat_modified_deleted')).resolves.toEqual({
      ok: true,
      degraded: false,
      worldbookFailed: false,
      deleteRecoveryNotice: notice,
    });
  });

  function makeV2AiChat(owner: string, itemName: string) {
    const tableData = {
      mate: { type: 'acu', version: 1 },
      sheet_0: { uid: 'sheet_0', name: `${owner}物品表`, content: [['row_id', '物品'], ['1', itemName]] },
    };
    return [
      { is_user: true, mes: `${owner}-用户开场` },
      {
        is_user: false,
        mes: `${owner}-AI一楼`,
        TavernDB_ACU_IsolatedData: {
          'iso-1': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              checkpoint: { kind: 'full', createdAt: 1000, reason: 'init', data: tableData },
              logEntries: [],
            },
          },
        },
      },
    ];
  }

  it.each([true, false])('R9-B5：删楼恢复保存期间切换聊天（原地复用数组=%s），不刷新新聊天运行时、世界书与向量索引', async (reuseArray) => {
    const { subscribeChatMutationReloaded_ACU } = await import('../../src/shared/chat-runtime-reload-signal');
    h.isSqlite.mockReturnValue(true);
    h.latestState = { summaryVectorIndexState: { manifest: { indexId: 'idx' } } };
    h.storageId = 'chat-a';
    h.chat = makeV2AiChat('A', '旧剑A');
    const chatB = makeV2AiChat('B', '新盾B');
    const chatBSnapshot = JSON.stringify(chatB);
    let activeRuntimeOwner = 'B';
    let activeWorldbookOwner = 'B';
    h.reload.mockImplementation(async () => { activeRuntimeOwner = 'overwritten-by-A'; });
    h.refreshUI.mockImplementation(async () => { activeWorldbookOwner = 'overwritten-by-A'; return { ok: true }; });
    h.recoverDeleted.mockImplementationOnce(async () => {
      // 模拟删楼恢复等待保存期间宿主切换到了聊天 B（chatKey 尚未更新，仅同步标识改变）
      h.storageId = 'chat-b';
      if (reuseArray) h.chat.splice(0, h.chat.length, ...structuredClone(chatB));
      else h.chat = structuredClone(chatB);
      return { recovered: true, graftedCount: 1, notice: '原聊天A的提示不应带到B' };
    });

    const reloadedListener = vi.fn();
    const unsubscribe = subscribeChatMutationReloaded_ACU(reloadedListener);
    try {
      const result = await flushChatMutationRefresh_ACU('chat_modified_deleted');
      expect(result).toEqual({ ok: true, degraded: false, worldbookFailed: false });
      expect(h.reload).not.toHaveBeenCalled();
      expect(h.refreshUI).not.toHaveBeenCalled();
      expect(reloadedListener).not.toHaveBeenCalled();
      expect(h.markDirty).not.toHaveBeenCalled();
      expect(h.enqueueFlush).not.toHaveBeenCalled();
      expect(activeRuntimeOwner).toBe('B');
      expect(activeWorldbookOwner).toBe('B');
      expect(JSON.stringify(h.chat)).toBe(chatBSnapshot);
      const replayedB = await loadTableStateFromFramesV2_ACU(h.chat, 'iso-1');
      expect(replayedB?.sheet_0?.content).toEqual([['row_id', '物品'], ['1', '新盾B']]);
    } finally {
      unsubscribe();
    }
  });

  it('R9-B5：删楼后 SQLite 重载期间切换聊天，跳过新聊天世界书刷新与向量标记', async () => {
    const { subscribeChatMutationReloaded_ACU } = await import('../../src/shared/chat-runtime-reload-signal');
    h.isSqlite.mockReturnValue(true);
    h.latestState = { summaryVectorIndexState: { manifest: { indexId: 'idx' } } };
    h.storageId = 'chat-a';
    h.chat = makeV2AiChat('A', '旧剑A');
    const chatB = makeV2AiChat('B', '新盾B');
    h.reload.mockImplementationOnce(async () => {
      h.storageId = 'chat-b';
      h.chat = structuredClone(chatB);
    });

    const reloadedListener = vi.fn();
    const unsubscribe = subscribeChatMutationReloaded_ACU(reloadedListener);
    try {
      const result = await flushChatMutationRefresh_ACU('chat_modified_deleted');
      expect(result).toEqual({ ok: true, degraded: false, worldbookFailed: false });
      expect(h.reload).toHaveBeenCalledTimes(1);
      expect(h.refreshUI).not.toHaveBeenCalled();
      expect(reloadedListener).not.toHaveBeenCalled();
      expect(h.markDirty).not.toHaveBeenCalled();
      expect(h.enqueueFlush).not.toHaveBeenCalled();
      const replayedB = await loadTableStateFromFramesV2_ACU(h.chat, 'iso-1');
      expect(replayedB?.sheet_0?.content).toEqual([['row_id', '物品'], ['1', '新盾B']]);
    } finally {
      unsubscribe();
    }
  });

  it('R9-B5：同聊天未切换（即使数组引用被替换为克隆新数组），删楼后的运行时与世界书刷新照常执行', async () => {
    h.isSqlite.mockReturnValue(true);
    h.storageId = 'chat-a';
    h.chat = makeV2AiChat('A', '原剑A');
    h.recoverDeleted.mockImplementationOnce(async () => {
      h.chat = structuredClone(h.chat);
      return { recovered: true, graftedCount: 1 };
    });

    const result = await flushChatMutationRefresh_ACU('chat_modified_deleted');
    expect(result).toEqual({ ok: true, degraded: false, worldbookFailed: false });
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
    expect(h.markDirty).toHaveBeenCalledTimes(1);
    const replayedA = await loadTableStateFromFramesV2_ACU(h.chat, 'iso-1');
    expect(replayedA?.sheet_0?.content).toEqual([['row_id', '物品'], ['1', '原剑A']]);
  });

  it('R9-B5：等待在途轮次期间切换聊天，flush 不再在新聊天补跑删楼恢复和刷新', async () => {
    let resolveFirst!: (v: any) => void;
    h.storageId = 'chat-a';
    h.chat = makeV2AiChat('A', '旧剑A');
    h.refreshUI.mockImplementationOnce(() => new Promise(res => { resolveFirst = res; }));
    scheduleChatMutationRefresh_ACU('chat_modified_swiped');
    await vi.advanceTimersByTimeAsync(1200);
    expect(h.refreshUI).toHaveBeenCalledTimes(1);

    const flushed = flushChatMutationRefresh_ACU('chat_modified_deleted');
    await vi.runAllTicks();
    h.storageId = 'chat-b';
    h.chat = makeV2AiChat('B', '新盾B');
    resolveFirst({ ok: true });

    await expect(flushed).resolves.toEqual({ ok: true, degraded: false, worldbookFailed: false });
    expect(h.recoverDeleted).not.toHaveBeenCalled();
    expect(h.refreshUI).toHaveBeenCalledTimes(1);
  });

});

});
