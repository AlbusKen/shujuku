/**
 * tests/service/chat/content-replace-revisions.test.ts
 * 消息内独立版本存储、原稿切换与手动重写编排单元测试
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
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
  performOptimization: vi.fn(),
  isRunning: false,
  abortRequested: false,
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
  emitMessageUpdated_ACU: vi.fn(async () => undefined),
  refreshMessageBlock_ACU: h.refreshBlock,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: h.settings,
  currentChatFileIdentifier_ACU: 'test-chat',
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: () => '',
}));

vi.mock('../../../src/service/optimization/content-optimization', () => ({
  getLastOptimizationBase_ACU: vi.fn(() => null),
  setLastOptimizationBase_ACU: vi.fn(),
  isContentOptimizationRunning_ACU: () => h.isRunning,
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

describe('正文替换消息内版本记录与原稿无损切换', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.isRunning = false;
    h.abortRequested = false;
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

    // 未手改时，再次重写仍以「初稿正文 A」为输入基底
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

    // 模拟用户在酒馆手动编辑了该楼层正文
    h.chat[1].mes = '用户亲手精修的定稿';
    h.chat[1].swipes[0] = '用户亲手精修的定稿';

    const switchBlocked = await switchContentReplaceVersion_ACU('original');
    expect(switchBlocked.success).toBe(false);
    expect(switchBlocked.error).toContain('手动编辑');
    expect(h.chat[1].mes).toBe('用户亲手精修的定稿');

    // 手改后再次触发重写，应以「用户亲手精修的定稿」作为新的原稿基准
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
});
