/**
 * tests/service/chat/content-replace-revisions.test.ts
 * 消息内独立版本存储、原稿切换、手动重写编排以及 P0/P1 数据一致性边界单元测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatId: 'chat-A',
  chatFileId: 'test-chat-A',
  settings: {
    contentOptimizationSettings: {
      enabled: false,
      autoOptimize: false,
      rewriteMode: 'replace',
      loopCount: 1,
      retryCount: 2,
    },
  } as any,
  setChatMessages: vi.fn(async (updates: any[]) => {
    for (const u of updates) {
      const target = h.chat.find(m => m.message_id === u.message_id) ?? h.chat[u.message_id];
      if (target) {
        target.mes = u.mes;
        target.extra = u.extra;
      }
    }
    return true;
  }),
  saveChat: vi.fn(async () => undefined),
  refreshBlock: vi.fn(async () => undefined),
  emitUpdated: vi.fn(async () => undefined),
  performOptimization: vi.fn(),
  runningCount: 0,
  abortRequested: false,
}));

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: {
    getCurrentChatId: () => h.chatId,
    chatMetadata: {},
  },
  jQuery_API_ACU: null,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
  getChatLength_ACU: () => h.chat.length,
  getLastMessageIndex_ACU: () => Math.max(0, h.chat.length - 1),
  saveChatToHost_ACU: h.saveChat,
  saveChatToHostStrict_ACU: h.saveChat,
  forceFlushChatSave_ACU: vi.fn(async () => undefined),
  stopGeneration_ACU: vi.fn(),
  deleteLastMessage_ACU: vi.fn(async () => undefined),
  setChatMessages_ACU: h.setChatMessages,
  emitMessageUpdated_ACU: h.emitUpdated,
  refreshMessageBlock_ACU: h.refreshBlock,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: h.settings,
  get currentChatFileIdentifier_ACU() { return h.chatFileId; },
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: () => '',
}));

vi.mock('../../../src/service/optimization/content-optimization', () => ({
  getLastOptimizationBase_ACU: vi.fn(() => null),
  setLastOptimizationBase_ACU: vi.fn(),
  _beginContentOptimizationRun_ACU: () => { h.runningCount += 1; },
  _endContentOptimizationRun_ACU: () => { h.runningCount = Math.max(0, h.runningCount - 1); },
  isContentOptimizationRunning_ACU: () => h.runningCount > 0,
  performContentOptimization_ACU: (...args: any[]) => h.performOptimization(...args),
  _set_contentOptimizationAbortRequested_ACU: (v: boolean) => { h.abortRequested = v; },
  get contentOptimizationAbortRequested_ACU() { return h.abortRequested; },
}));

import {
  CONTENT_REPLACE_REVISIONS_FIELD_ACU,
  getContentReplaceMessageState_ACU,
  getOriginalContent_ACU,
  replaceChatMessage_ACU,
  runManualContentReplace_ACU,
  switchContentReplaceVersion_ACU,
} from '../../../src/service/chat/chat-service';
import { NATIVE_SWIPE_TABLE_FIELD_ACU } from '../../../src/data/repositories/chat-message-data-repo';
import { getTableDataFingerprint_ACU } from '../../../src/service/table/table-data-upgrade-audit';

describe('正文替换消息内版本记录、原稿无损切换与 P0/P1 边界保护', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.runningCount = 0;
    h.abortRequested = false;
    h.chatId = 'chat-A';
    h.chatFileId = 'test-chat-A';
    h.saveChat.mockResolvedValue(undefined);
    h.setChatMessages.mockImplementation(async (updates: any[]) => {
      for (const u of updates) {
        const target = h.chat.find(m => m.message_id === u.message_id) ?? h.chat[u.message_id];
        if (target) {
          target.mes = u.mes;
          target.extra = u.extra;
        }
      }
      return true;
    });
    h.settings.contentOptimizationSettings = {
      enabled: false,
      autoOptimize: false,
      rewriteMode: 'rewrite',
      loopCount: 1,
      retryCount: 2,
    };
    h.chat = [
      { message_id: 0, is_user: true, mes: '用户输入' },
      {
        message_id: 1,
        is_user: false,
        mes: '初稿正文 A',
        swipe_id: 0,
        swipes: ['初稿正文 A', '另一抽卡初稿 B'],
        extra: {},
      },
    ];
  });

  it('即使 enabled=false 且 autoOptimize=false，runManualContentReplace_ACU 仍可手动重写最新 AI 回复并写回独立版本字段', async () => {
    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '初稿正文 A', plan: '重写', optimized: '重写后正文 A1' }],
      summary: '已按修改意见完成全文重写',
      optimizedContent: '重写后正文 A1',
    });

    const res = await runManualContentReplace_ACU({
      feedback: '台词更自然一些',
      mode: 'rewrite',
    });

    expect(res.success).toBe(true);
    expect(res.applied).toBe(true);
    expect(res.messageIndex).toBe(1);
    expect(res.activeVersion).toBe('optimized');
    expect(h.performOptimization).toHaveBeenCalledWith('初稿正文 A', {
      currentLoop: 1,
      userMessage: '用户输入',
      feedback: '台词更自然一些',
      mode: 'rewrite',
      apiPreset: undefined,
    });
    expect(h.chat[1].mes).toBe('重写后正文 A1');
    expect(h.chat[1].swipes[0]).toBe('重写后正文 A1');
    expect(h.chat[1].swipes[1]).toBe('另一抽卡初稿 B');

    const slot = h.chat[1].extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU]['0'];
    expect(slot).toMatchObject({
      originalContent: '初稿正文 A',
      optimizedContent: '重写后正文 A1',
      activeVersion: 'optimized',
      mode: 'rewrite',
      feedback: '台词更自然一些',
    });

    const state = getContentReplaceMessageState_ACU();
    expect(state.hasRevision).toBe(true);
    expect(state.activeVersion).toBe('optimized');
    expect(state.canSwitchOriginal).toBe(true);
    expect(state.canSwitchOptimized).toBe(false);
  });

  it('switchContentReplaceVersion_ACU 在原稿与重写版之间无损来回切换并同步当前 swipe 槽位', async () => {
    await replaceChatMessage_ACU(1, '重写后正文 A1', {
      originalContent: '初稿正文 A',
      mode: 'rewrite',
      feedback: '精简动作',
    });

    const toOrig = await switchContentReplaceVersion_ACU('toggle');
    expect(toOrig).toEqual({ success: true, messageIndex: 1, activeVersion: 'original' });
    expect(h.chat[1].mes).toBe('初稿正文 A');
    expect(h.chat[1].swipes[0]).toBe('初稿正文 A');
    expect(getContentReplaceMessageState_ACU().canSwitchOptimized).toBe(true);

    const toOpt = await switchContentReplaceVersion_ACU('toggle');
    expect(toOpt).toEqual({ success: true, messageIndex: 1, activeVersion: 'optimized' });
    expect(h.chat[1].mes).toBe('重写后正文 A1');
    expect(h.chat[1].swipes[0]).toBe('重写后正文 A1');
  });

  it('再次手动重写时默认始终基于最初原稿重跑；若用户手动编辑了消息，则阻止旧版本覆盖并以手改文本为新原稿', async () => {
    await replaceChatMessage_ACU(1, '第一版重写稿', { mode: 'rewrite' });

    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '初稿正文 A', optimized: '第二版重写稿' }],
      summary: '重写',
      optimizedContent: '第二版重写稿',
    });
    await runManualContentReplace_ACU({ mode: 'rewrite', feedback: '再改一版' });
    expect(h.performOptimization).toHaveBeenLastCalledWith('初稿正文 A', expect.objectContaining({ feedback: '再改一版' }));
    expect(h.chat[1].mes).toBe('第二版重写稿');
    expect(getOriginalContent_ACU(1)).toBe('初稿正文 A');

    h.chat[1].mes = '用户亲手精修的定稿';
    h.chat[1].swipes[0] = '用户亲手精修的定稿';

    const switchBlocked = await switchContentReplaceVersion_ACU('original');
    expect(switchBlocked.success).toBe(false);
    expect(switchBlocked.error).toContain('手动编辑');
    expect(h.chat[1].mes).toBe('用户亲手精修的定稿');

    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '用户亲手精修的定稿', optimized: '基于手改稿的新重写' }],
      summary: '重写',
      optimizedContent: '基于手改稿的新重写',
    });
    await runManualContentReplace_ACU({ mode: 'rewrite' });
    expect(h.performOptimization).toHaveBeenLastCalledWith('用户亲手精修的定稿', expect.anything());
    expect(h.chat[1].extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU]['0'].originalContent).toBe('用户亲手精修的定稿');
  });

  it('[P0-1] LLM 等待期间切换聊天、切换 Swipe 或消息被替换时，立即中止写回且绝不写脏目标聊天', async () => {
    // 场景 A：LLM 等待期间聊天切换
    const otherChat = [
      { message_id: 0, is_user: true, mes: '聊天B输入' },
      { message_id: 1, is_user: false, mes: '聊天B正文', swipe_id: 0, swipes: ['聊天B正文'], extra: {} },
    ];
    const onConfirm = vi.fn(async () => true);
    h.performOptimization.mockImplementationOnce(async () => {
      h.chatId = 'chat-B';
      h.chatFileId = 'test-chat-B';
      h.chat = otherChat;
      return {
        success: true,
        mode: 'rewrite',
        optimizations: [{ type: 'rewrite', original: '初稿正文 A', optimized: '迟到的聊天A重写稿' }],
        summary: '重写',
        optimizedContent: '迟到的聊天A重写稿',
      };
    });

    const chatChangedRes = await runManualContentReplace_ACU({ mode: 'rewrite', onConfirm });
    expect(chatChangedRes.success).toBe(false);
    expect(chatChangedRes.applied).toBe(false);
    expect(chatChangedRes.code).toBe('chat_changed');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(otherChat[1].mes).toBe('聊天B正文');
    expect(h.setChatMessages).not.toHaveBeenCalled();

    // 场景 B：LLM 等待期间切换 Swipe
    h.chatId = 'chat-A';
    h.chatFileId = 'test-chat-A';
    h.chat = [
      { message_id: 0, is_user: true, mes: '用户输入' },
      { message_id: 1, is_user: false, mes: '初稿正文 A', swipe_id: 0, swipes: ['初稿正文 A', '另一抽卡初稿 B'], extra: {} },
    ];
    h.performOptimization.mockImplementationOnce(async () => {
      h.chat[1].swipe_id = 1;
      h.chat[1].mes = '另一抽卡初稿 B';
      return {
        success: true,
        mode: 'rewrite',
        optimizations: [{ type: 'rewrite', original: '初稿正文 A', optimized: '重写A' }],
        summary: '重写',
        optimizedContent: '重写A',
      };
    });

    const swipeChangedRes = await runManualContentReplace_ACU({ mode: 'rewrite' });
    expect(swipeChangedRes.success).toBe(false);
    expect(swipeChangedRes.code).toBe('swipe_changed');
    expect(h.chat[1].mes).toBe('另一抽卡初稿 B');
    expect(h.setChatMessages).not.toHaveBeenCalled();
  });

  it('[P0-1] onConfirm 弹窗等待期间用户手改正文时，中止写回并完整保留用户手改内容', async () => {
    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '初稿正文 A', optimized: '模型重写稿' }],
      summary: '重写',
      optimizedContent: '模型重写稿',
    });

    const res = await runManualContentReplace_ACU({
      mode: 'rewrite',
      onConfirm: async () => {
        // 模拟用户在确认弹窗打开期间手动修改了消息正文
        h.chat[1].mes = '用户弹窗期间手改的定稿';
        h.chat[1].swipes[0] = '用户弹窗期间手改的定稿';
        return true;
      },
    });

    expect(res.success).toBe(false);
    expect(res.applied).toBe(false);
    expect(res.code).toBe('body_modified');
    expect(h.chat[1].mes).toBe('用户弹窗期间手改的定稿');
    expect(h.setChatMessages).not.toHaveBeenCalled();
  });

  it('[P0-2] switchContentReplaceVersion_ACU 透传 previousBody，原稿↔重写版来回切换同步更新原生 Swipe 表格归档而不破坏归档', async () => {
    // 准备带单候选原生 Swipe 绑定的尾楼（V2 帧 + NativeSwipeState）
    const headRevision = 'rev-1';
    h.chat[1].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision,
          logEntries: [{
            seq: 1,
            entryId: 'e1',
            createdAt: 1,
            source: 'auto',
            targetMessageIndex: 1,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [],
            writeSet: [{ kind: 'all' }],
          }],
        },
      },
    };
    h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU] = {
      '': {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: getTableDataFingerprint_ACU('初稿正文 A'),
        head: headRevision,
      },
    };

    // 先写入重写版，归档指纹应同步更新到重写版
    expect(await replaceChatMessage_ACU(1, '重写后正文 A1', {
      originalContent: '初稿正文 A',
      mode: 'rewrite',
    })).toBe(true);
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint)
      .toBe(getTableDataFingerprint_ACU('重写后正文 A1'));

    // 切回原稿：previousBody='重写后正文 A1' 透传后，归档指纹同步回到原稿而非被删除或滞留旧指纹
    const toOrig = await switchContentReplaceVersion_ACU('original');
    expect(toOrig).toEqual({ success: true, messageIndex: 1, activeVersion: 'original' });
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint)
      .toBe(getTableDataFingerprint_ACU('初稿正文 A'));

    // 再切回重写版：归档指纹再次同步回到重写版
    const toOpt = await switchContentReplaceVersion_ACU('optimized');
    expect(toOpt).toEqual({ success: true, messageIndex: 1, activeVersion: 'optimized' });
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint)
      .toBe(getTableDataFingerprint_ACU('重写后正文 A1'));
  });

  it('[P0-3] 降级保存或同步保存失败抛错时，完整回滚 msg.mes、msg.extra、msg.swipes 与原生 Swipe 归档', async () => {
    const headRevision = 'rev-1';
    const initialFp = getTableDataFingerprint_ACU('初稿正文 A');
    h.chat[1].extra = { preserved: 'keep-me' };
    h.chat[1].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision,
          logEntries: [{
            seq: 1,
            entryId: 'e1',
            createdAt: 1,
            source: 'auto',
            targetMessageIndex: 1,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [],
            writeSet: [{ kind: 'all' }],
          }],
        },
      },
    };
    h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU] = {
      '': {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: initialFp,
        head: headRevision,
      },
    };

    // 路径 1：降级方案（setChatMessages 返回 false）且 saveChatToHost 失败
    h.setChatMessages.mockResolvedValueOnce(false);
    h.saveChat.mockRejectedValueOnce(new Error('disk full'));
    const fallbackOk = await replaceChatMessage_ACU(1, '失败的新稿', { mode: 'rewrite' });
    expect(fallbackOk).toBe(false);
    expect(h.chat[1].mes).toBe('初稿正文 A');
    expect(h.chat[1].swipes[0]).toBe('初稿正文 A');
    expect(h.chat[1].extra).toEqual({ preserved: 'keep-me' });
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint).toBe(initialFp);

    // 路径 2：setChatMessages 返回 true，但后续同步 swipes/归档 saveChatToHost 失败
    h.saveChat.mockRejectedValueOnce(new Error('swipe save failed'));
    const syncFailOk = await replaceChatMessage_ACU(1, '同步失败的新稿', { mode: 'rewrite' });
    expect(syncFailOk).toBe(false);
    expect(h.chat[1].mes).toBe('初稿正文 A');
    expect(h.chat[1].swipes[0]).toBe('初稿正文 A');
    expect(h.chat[1].extra).toEqual({ preserved: 'keep-me' });
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint).toBe(initialFp);

    // 路径 3：setChatMessages 自身抛错时，swipes 未被提前破坏
    h.setChatMessages.mockRejectedValueOnce(new Error('host api error'));
    const apiThrowOk = await replaceChatMessage_ACU(1, '接口抛错的新稿', { mode: 'rewrite' });
    expect(apiThrowOk).toBe(false);
    expect(h.chat[1].mes).toBe('初稿正文 A');
    expect(h.chat[1].swipes[0]).toBe('初稿正文 A');
    expect(h.chat[1].extra).toEqual({ preserved: 'keep-me' });
  });

  it('[P0-3] 真实宿主 setChatMessages 同步改写 swipes[0] 且后续 saveChatToHost 抛错时，swipes[0] 恢复为写前旧值且回退调用携带 mes 与 message', async () => {
    const headRevision = 'rev-1';
    const initialFp = getTableDataFingerprint_ACU('初稿正文 A');
    h.chat[1].extra = { preserved: 'keep-me' };
    h.chat[1].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision,
          logEntries: [{
            seq: 1,
            entryId: 'e1',
            createdAt: 1,
            source: 'auto',
            targetMessageIndex: 1,
            aiFloor: 1,
            filledSheetKeys: ['sheet_0'],
            changedSheetKeys: ['sheet_0'],
            groupKeys: [],
            operations: [],
            writeSet: [{ kind: 'all' }],
          }],
        },
      },
    };
    h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU] = {
      '': {
        version: 2,
        kind: 'single_candidate',
        slot: 0,
        bodyFingerprint: initialFp,
        head: headRevision,
      },
    };

    // 模拟真实宿主：正向 setChatMessages 同步改写 mes、extra 与 swipes[0]；best-effort 回退调用即使失败也不影响内存完整回滚
    h.setChatMessages
      .mockImplementationOnce(async (updates: any[]) => {
        for (const u of updates) {
          const target = h.chat.find(m => m.message_id === u.message_id) ?? h.chat[u.message_id];
          if (target) {
            target.mes = u.mes;
            target.extra = u.extra;
            target.swipes[0] = u.mes;
          }
        }
        return true;
      })
      .mockRejectedValueOnce(new Error('best-effort revert failed'));
    h.saveChat.mockRejectedValueOnce(new Error('archive save failed'));

    const ok = await replaceChatMessage_ACU(1, '会被回滚的新稿', { mode: 'rewrite' });
    expect(ok).toBe(false);
    expect(h.chat[1].mes).toBe('初稿正文 A');
    expect(h.chat[1].swipes[0]).toBe('初稿正文 A');
    expect(h.chat[1].extra).toEqual({ preserved: 'keep-me' });
    expect(h.chat[1][NATIVE_SWIPE_TABLE_FIELD_ACU][''].bodyFingerprint).toBe(initialFp);

    // 验证 best-effort 宿主回退调用同时传入 mes 与 message（旧正文），兼容无 .message 属性的原生 ST 消息
    expect(h.setChatMessages).toHaveBeenCalledTimes(2);
    expect(h.setChatMessages.mock.calls[1][0]).toEqual([
      expect.objectContaining({
        message_id: 1,
        mes: '初稿正文 A',
        message: '初稿正文 A',
        extra: { preserved: 'keep-me' },
      }),
    ]);
  });

  it('[P0-3] 冷 swipe 或越界 swipe_id 场景下不会破坏未加载槽位或越界扩写 swipes', async () => {
    h.chat[1] = {
      message_id: 1,
      is_user: false,
      mes: '冷槽当前正文',
      swipe_id: 1,
      swipes: [null, null],
      tt_swipe_cold: true,
      extra: {},
    };

    expect(await replaceChatMessage_ACU(1, '冷槽重写正文', { mode: 'rewrite' })).toBe(true);
    expect(h.chat[1].mes).toBe('冷槽重写正文');
    // 冷 swipe 的未加载 null 槽位不被改写
    expect(h.chat[1].swipes).toEqual([null, null]);
  });

  it('[P1-3] 并发锁覆盖 runManualContentReplace_ACU 完整生命周期（含 onConfirm 弹窗等待期间），阻止重入和并发切版本', async () => {
    await replaceChatMessage_ACU(1, '旧重写版', { originalContent: '初稿正文 A', mode: 'rewrite' });

    h.performOptimization.mockResolvedValueOnce({
      success: true,
      mode: 'rewrite',
      optimizations: [{ type: 'rewrite', original: '初稿正文 A', optimized: '新重写版' }],
      summary: '重写',
      optimizedContent: '新重写版',
    });

    let resolveConfirm!: (value: boolean) => void;
    const confirmPending = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });

    const runPromise = runManualContentReplace_ACU({
      mode: 'rewrite',
      onConfirm: () => confirmPending,
    });

    // 等待进入 onConfirm 阶段
    await new Promise(resolve => setTimeout(resolve, 10));

    // onConfirm 等待期间，isRunning 仍必须为 true，且并发重写和切换版本均被阻断
    expect(getContentReplaceMessageState_ACU().isRunning).toBe(true);
    const reentrantRun = await runManualContentReplace_ACU({ mode: 'rewrite' });
    expect(reentrantRun.success).toBe(false);
    expect(reentrantRun.code).toBe('already_running');

    const concurrentSwitch = await switchContentReplaceVersion_ACU('toggle');
    expect(concurrentSwitch.success).toBe(false);
    expect(concurrentSwitch.error).toContain('正在执行');

    resolveConfirm(true);
    const finalRes = await runPromise;
    expect(finalRes.success).toBe(true);
    expect(finalRes.applied).toBe(true);
    expect(getContentReplaceMessageState_ACU().isRunning).toBe(false);
  });
});
