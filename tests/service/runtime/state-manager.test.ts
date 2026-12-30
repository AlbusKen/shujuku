import { setTakeoverRuntimeEnabled_ACU } from '../../../src/shared/takeover-control';
import { shouldProcessSummaryVectorIndexForGeneration_ACU } from '../../../src/service/runtime/state-manager';
/**
 * tests/service/runtime/state-manager.test.ts
 * 运行时状态管理器 单元测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetFillModeSeed_ACU, seedFillModeForTest_ACU } from '../../helpers/fill-mode-seed';
import { globalMeta_ACU } from '../../../src/data/repositories/profile-repo';
import { OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU } from '../../../src/service/fill-mode/fill-mode-gate';

const {
  mockGetChatArray,
} = vi.hoisted(() => ({
  mockGetChatArray: vi.fn(() => []),
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mockGetChatArray,
}));

vi.mock('../../../src/shared/defaults-json.js', () => ({
  DEFAULT_CHAR_CARD_PROMPT_ACU: '',
  DEFAULT_PLOT_SETTINGS_ACU: {},
}));

vi.mock('../../../src/shared/defaults', () => ({
  DEFAULT_AUTO_UPDATE_FREQUENCY_ACU: 3,
  DEFAULT_AUTO_UPDATE_THRESHOLD_ACU: 5,
  DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU: 1000,
  defaultVectorMemoryConfig_ACU: {},
}));

import {
  NEW_MESSAGE_DEBOUNCE_DELAY_ACU,
  USER_SEND_TRIGGER_TTL_MS_ACU,
  generationGate_ACU,
  loopState_ACU,
  planningGuard_ACU,
  markUserSendIntent_ACU,
  isRecentUserSendIntent_ACU,
  clearUserSendIntent_ACU,
  recordLastUserSend_ACU,
  recordGenerationContext_ACU,
  discardGenerationContextBySeq_ACU,
  isQuietLikeGeneration_ACU,
  isContentGenerationContext_ACU,
  hasActiveContentGeneration_ACU,
  isRecentUserSend_ACU,
  shouldProcessPlotForGeneration_ACU,
  evaluatePlotForGeneration_ACU,
  consumeGenerationContextForEnded_ACU,
  discardLatestGenerationContext_ACU,
  getCurrentIsolationKey_ACU,
  settings_ACU,
  _set_settings_ACU,
  _set_currentJsonTableData_ACU,
  _set_currentChatFileIdentifier_ACU,
  _set_coreApisAreReady_ACU,
  _set_allChatMessages_ACU,
  _set_lastTotalAiMessages_ACU,
  acquirePlotProcessing_ACU,
  releasePlotProcessing_ACU,
  _set_abortController_ACU,
  _set_tempPlotToSave_ACU,
  _set_pendingBaseStatePlacement_ACU,
  _set_suppressWorldbookInjectionInGreeting_ACU,
  _set_independentTableStates_ACU,
  _set_currentAbortController_ACU,
  _set_isAutoUpdatingCard_ACU,
  _set_manualExtraHint_ACU,
  _set_wasStoppedByUser_ACU,
  _set_contentOptimizationDebounceTimer_ACU,
  _set_chatMutationDebounceTimer_ACU,
  trackAbortController_ACU,
  untrackAbortController_ACU,
  abortAllActiveRequests_ACU,
  activeAbortControllers_ACU,
} from '../../../src/service/runtime/state-manager';

beforeEach(() => {
  vi.clearAllMocks();
  // 默认按 LLM 模式（允许剧情推进）运行，模式相关用例单独播种。
  seedFillModeForTest_ACU({ preferred: 'llm' });
  // 重置 generationGate
  generationGate_ACU.lastUserMessageId = null;
  generationGate_ACU.lastUserMessageText = '';
  generationGate_ACU.lastUserMessageAt = 0;
  clearUserSendIntent_ACU();
  generationGate_ACU.lastGeneration = null;
  generationGate_ACU.generationSeq = 0;
  generationGate_ACU.activeGenerations = [];
  // 重置 loopState
  loopState_ACU.isLooping = false;
  loopState_ACU.isRetrying = false;
  loopState_ACU.timerId = null;
  loopState_ACU.retryCount = 0;
  loopState_ACU.startTime = 0;
  loopState_ACU.totalDuration = 0;
  loopState_ACU.tickInterval = null;
  loopState_ACU.awaitingReply = false;
  // 重置 planningGuard
  planningGuard_ACU.inProgress = false;
  planningGuard_ACU.ignoreNextGenerationEndedCount = 0;
  // 重置 activeAbortControllers
  activeAbortControllers_ACU.clear();
});

// ═══ 常量验证 ═══
describe('常量导出', () => {
  it('NEW_MESSAGE_DEBOUNCE_DELAY_ACU 为 500', () => {
    expect(NEW_MESSAGE_DEBOUNCE_DELAY_ACU).toBe(500);
  });

  it('USER_SEND_TRIGGER_TTL_MS_ACU 为 12000', () => {
    expect(USER_SEND_TRIGGER_TTL_MS_ACU).toBe(12000);
  });
});

// ═══ markUserSendIntent_ACU ═══
describe('markUserSendIntent_ACU', () => {
  it('空闲时记录时间并置位 userSendIntentArmed', () => {
    const before = Date.now();
    markUserSendIntent_ACU();
    const after = Date.now();
    expect(generationGate_ACU.lastUserSendIntentAt).toBeGreaterThanOrEqual(before);
    expect(generationGate_ACU.lastUserSendIntentAt).toBeLessThanOrEqual(after);
    expect(generationGate_ACU.userSendIntentArmed).toBe(true);
  });

  it('在途正文生成期间忽略发送意图，不置位 userSendIntentArmed；后台请求不阻挡置位', () => {
    recordGenerationContext_ACU('quiet', {}, false);
    recordGenerationContext_ACU('normal', {}, true);
    recordGenerationContext_ACU('normal', { automatic_trigger: true }, false);
    markUserSendIntent_ACU();
    expect(generationGate_ACU.userSendIntentArmed).toBe(true);

    clearUserSendIntent_ACU();
    recordGenerationContext_ACU('normal', {}, false);
    markUserSendIntent_ACU();
    expect(generationGate_ACU.userSendIntentArmed).toBe(false);
    expect(generationGate_ACU.lastUserSendIntentAt).toBeGreaterThan(0);
  });

  it('#109 待恢复发送仅在紧接的正文 STARTED 兑现一次，插队的后台生成不消费、不被清理', () => {
    recordGenerationContext_ACU('normal', {}, false);
    markUserSendIntent_ACU();
    expect(isRecentUserSendIntent_ACU()).toBe(false);
    recordGenerationContext_ACU('normal', {}, true);
    const quiet = recordGenerationContext_ACU('quiet', {}, false);
    const auto = recordGenerationContext_ACU('normal', { automatic_trigger: true }, false);
    const next = recordGenerationContext_ACU('normal', {}, false);
    expect(next.userSendIntent).toBe(true);
    expect(generationGate_ACU.activeGenerations).toEqual([quiet, auto, next]);
    expect(recordGenerationContext_ACU('normal', {}, false).userSendIntent).toBe(false);
  });

  it('#109 待恢复发送超时不清理仍在途的正文，也不绑定无关生成', () => {
    vi.useFakeTimers();
    try {
      const body = recordGenerationContext_ACU('normal', {}, false);
      markUserSendIntent_ACU();
      vi.advanceTimersByTime(1000);
      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(next.userSendIntent).toBe(false);
      expect(generationGate_ACU.activeGenerations).toEqual([body, next]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['stop', 'cancel'])('#109 待恢复发送在 %s 后不绑定程序化生成', reason => {
    const body = recordGenerationContext_ACU('normal', {}, false);
    markUserSendIntent_ACU();
    if (reason === 'stop') discardLatestGenerationContext_ACU();
    else discardGenerationContextBySeq_ACU(body.seq);
    expect(recordGenerationContext_ACU('normal', {}, false).userSendIntent).toBe(false);
  });
});

// ═══ isRecentUserSendIntent_ACU / clearUserSendIntent_ACU ═══
describe('isRecentUserSendIntent_ACU', () => {
  it('未设置 intent 时返回 false', () => {
    clearUserSendIntent_ACU();
    expect(isRecentUserSendIntent_ACU()).toBe(false);
  });

  it('刚设置的 intent 返回 true，且不因超过 12s 墙钟 TTL 失效', () => {
    markUserSendIntent_ACU();
    generationGate_ACU.lastUserSendIntentAt = Date.now() - USER_SEND_TRIGGER_TTL_MS_ACU - 60_000;
    expect(isRecentUserSendIntent_ACU()).toBe(true);
  });

  it('仅设置 lastUserSendIntentAt 不视为有效意图；clearUserSendIntent_ACU 同时清除 armed 与上下文绑定', () => {
    generationGate_ACU.lastUserSendIntentAt = Date.now();
    expect(isRecentUserSendIntent_ACU()).toBe(false);

    markUserSendIntent_ACU();
    const context = recordGenerationContext_ACU('normal', {}, false);
    expect(generationGate_ACU.userSendIntentArmed).toBe(false);
    expect(isRecentUserSendIntent_ACU(context)).toBe(true);
    expect(isRecentUserSendIntent_ACU()).toBe(false);

    clearUserSendIntent_ACU(context);
    expect(generationGate_ACU.lastUserSendIntentAt).toBe(0);
    expect(generationGate_ACU.userSendIntentArmed).toBe(false);
    expect(context.userSendIntent).toBe(false);
    expect(isRecentUserSendIntent_ACU(context)).toBe(false);
  });
});

// ═══ recordLastUserSend_ACU ═══
describe('recordLastUserSend_ACU', () => {
  it('chat 为空时不记录', () => {
    mockGetChatArray.mockReturnValue([]);
    recordLastUserSend_ACU(0);
    expect(generationGate_ACU.lastUserMessageId).toBeNull();
  });

  it('messageId 不是数字时不记录', () => {
    mockGetChatArray.mockReturnValue([{ is_user: true, mes: 'hello' }]);
    recordLastUserSend_ACU('abc' as any);
    expect(generationGate_ACU.lastUserMessageId).toBeNull();
  });

  it('消息不是用户消息时不记录', () => {
    mockGetChatArray.mockReturnValue([{ is_user: false, mes: 'AI回复' }]);
    recordLastUserSend_ACU(0);
    expect(generationGate_ACU.lastUserMessageId).toBeNull();
  });

  it('有效用户消息时记录', () => {
    const chat = [{ is_user: true, mes: '你好' }];
    mockGetChatArray.mockReturnValue(chat);
    const before = Date.now();
    recordLastUserSend_ACU(0);
    const after = Date.now();
    expect(generationGate_ACU.lastUserMessageId).toBe(0);
    expect(generationGate_ACU.lastUserMessageText).toBe('你好');
    expect(generationGate_ACU.lastUserMessageAt).toBeGreaterThanOrEqual(before);
    expect(generationGate_ACU.lastUserMessageAt).toBeLessThanOrEqual(after);
  });

  it('mes 为 undefined 时记录空字符串', () => {
    const chat = [{ is_user: true }];
    mockGetChatArray.mockReturnValue(chat);
    recordLastUserSend_ACU(0);
    expect(generationGate_ACU.lastUserMessageText).toBe('');
  });
});

// ═══ recordGenerationContext_ACU ═══
describe('recordGenerationContext_ACU', () => {
  it('记录生成上下文', () => {
    const before = Date.now();
    recordGenerationContext_ACU('normal', { prompt: 'test' }, false);
    const after = Date.now();
    expect(generationGate_ACU.lastGeneration).toBeDefined();
    expect(generationGate_ACU.lastGeneration.type).toBe('normal');
    expect(generationGate_ACU.lastGeneration.params).toEqual({ prompt: 'test' });
    expect(generationGate_ACU.lastGeneration.dryRun).toBe(false);
    expect(generationGate_ACU.lastGeneration.at).toBeGreaterThanOrEqual(before);
    expect(generationGate_ACU.lastGeneration.at).toBeLessThanOrEqual(after);
  });

  it.each(['ended', 'stopped'])('#109 正文期间的 dryRun 没有配对事件，%s 后下一次真实发送仍能推进', end => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    mockGetChatArray.mockReturnValue([{ is_user: false, mes: 'AI 回复' }]);
    markUserSendIntent_ACU();
    const body = recordGenerationContext_ACU('normal', {}, false);
    recordGenerationContext_ACU('normal', {}, true);
    const closed = end === 'ended' ? consumeGenerationContextForEnded_ACU() : discardLatestGenerationContext_ACU();
    markUserSendIntent_ACU();
    const next = recordGenerationContext_ACU('normal', {}, false);

    expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({
      process: true, reason: 'fresh_send_intent',
    });
    expect(closed).toBe(body);
    expect(generationGate_ACU.activeGenerations).toEqual([next]);
  });

  it('生成结束逐次消费上下文，普通与 quiet 生成保持各自类型', () => {
    recordGenerationContext_ACU('normal', {}, false);
    expect(consumeGenerationContextForEnded_ACU()).toEqual(expect.objectContaining({ type: 'normal' }));

    recordGenerationContext_ACU('quiet', { quiet_prompt: '第三方插件后台任务' }, false);
    expect(consumeGenerationContextForEnded_ACU()).toEqual(expect.objectContaining({ type: 'quiet' }));
  });

  it.each([60001, 300000, 3600000])('生成耗时 %dms 后仍准确消费一次，不复用历史上下文', elapsed => {
    const context = recordGenerationContext_ACU('normal', {}, false);
    context.at -= elapsed;
    expect(consumeGenerationContextForEnded_ACU()).toBe(context);
    expect(hasActiveContentGeneration_ACU()).toBe(false);
    expect(consumeGenerationContextForEnded_ACU()).toBeNull();
  });

  it('慢正文生成中新开后台任务不删除正文上下文，后台完成不解除正文门控', () => {
    const content = recordGenerationContext_ACU('regenerate', {}, false);
    content.at -= 300000;
    const background = recordGenerationContext_ACU('quiet', {}, false);
    expect(generationGate_ACU.activeGenerations).toEqual([content, background]);
    expect(consumeGenerationContextForEnded_ACU()).toBe(background);
    expect(hasActiveContentGeneration_ACU()).toBe(true);
    expect(consumeGenerationContextForEnded_ACU()).toBe(content);
    expect(hasActiveContentGeneration_ACU()).toBe(false);
  });

  it('停止慢生成准确丢弃其身份，迟到完成不能重用已停止上下文', () => {
    const content = recordGenerationContext_ACU('normal', {}, false);
    content.at -= 300000;
    expect(discardLatestGenerationContext_ACU()).toBe(content);
    expect(hasActiveContentGeneration_ACU()).toBe(false);
    expect(consumeGenerationContextForEnded_ACU()).toBeNull();
    expect(discardLatestGenerationContext_ACU()).toBeNull();
  });

  it('isContentGenerationContext_ACU 统一区分正文生成与后台生成', () => {
    const content = recordGenerationContext_ACU('normal', {}, false);
    const quiet = recordGenerationContext_ACU('quiet', {}, false);
    const quietPrompt = recordGenerationContext_ACU('normal', { quiet_prompt: '后台提示' }, false);
    const dryRun = recordGenerationContext_ACU('normal', {}, true);
    const automatic = recordGenerationContext_ACU('normal', { automatic_trigger: true }, false);

    expect(isContentGenerationContext_ACU(content)).toBe(true);
    expect(isContentGenerationContext_ACU(quiet)).toBe(false);
    expect(isContentGenerationContext_ACU(quietPrompt)).toBe(false);
    expect(isContentGenerationContext_ACU(dryRun)).toBe(false);
    expect(isContentGenerationContext_ACU(automatic)).toBe(false);
  });

  describe('工具调用递归重入与正文上下文残留清理', () => {
    it.each([2, 3])('递归重入 %d 次正文生成仅配对 1 次结束时清空残留正文，且下一条发送正常触发剧情推进', count => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const contexts = Array.from({ length: count }, () => recordGenerationContext_ACU('normal', {}, false));
      expect(contexts[0].userSendIntent).toBe(true);
      for (const reentrant of contexts.slice(1)) {
        expect(reentrant.userSendIntent).toBe(false);
      }
      expect(hasActiveContentGeneration_ACU()).toBe(true);

      const latest = contexts[contexts.length - 1];
      expect(consumeGenerationContextForEnded_ACU()).toBe(latest);
      expect(generationGate_ACU.activeGenerations).toEqual([]);
      expect(hasActiveContentGeneration_ACU()).toBe(false);

      markUserSendIntent_ACU();
      expect(generationGate_ACU.userSendIntentArmed).toBe(true);
      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(next.userSendIntent).toBe(true);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({
        process: true,
        reason: 'fresh_send_intent',
      });
    });

    it('混合嵌套 [content#1, quiet#1, content#2] 正文结束 1 次清除残留正文并保留后台上下文', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const content1 = recordGenerationContext_ACU('normal', {}, false);
      const quiet1 = recordGenerationContext_ACU('quiet', {}, false);
      recordGenerationContext_ACU('normal', {}, true);
      const auto1 = recordGenerationContext_ACU('normal', { automatic_trigger: true }, false);
      const content2 = recordGenerationContext_ACU('normal', {}, false);

      expect(content1.userSendIntent).toBe(true);
      expect(content2.userSendIntent).toBe(false);
      expect(consumeGenerationContextForEnded_ACU()).toBe(content2);
      expect(generationGate_ACU.activeGenerations).toEqual([quiet1, auto1]);
      expect(hasActiveContentGeneration_ACU()).toBe(false);

      markUserSendIntent_ACU();
      expect(generationGate_ACU.userSendIntentArmed).toBe(true);
      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({
        process: true,
        reason: 'fresh_send_intent',
      });
    });

    it('混合嵌套 [content#1, content#2, quiet#1] 先结束 quiet 不解除正文门控，再结束正文 1 次即清空所有正文上下文', () => {
      markUserSendIntent_ACU();
      const content1 = recordGenerationContext_ACU('normal', {}, false);
      const content2 = recordGenerationContext_ACU('normal', {}, false);
      const quiet1 = recordGenerationContext_ACU('quiet', {}, false);

      expect(consumeGenerationContextForEnded_ACU()).toBe(quiet1);
      expect(generationGate_ACU.activeGenerations).toEqual([content1, content2]);
      expect(hasActiveContentGeneration_ACU()).toBe(true);

      // 真实在途正文未结束前，新发送意图仍被拒绝（保留 #85 保护）。
      markUserSendIntent_ACU();
      expect(generationGate_ACU.userSendIntentArmed).toBe(false);

      expect(consumeGenerationContextForEnded_ACU()).toBe(content2);
      expect(generationGate_ACU.activeGenerations).toEqual([]);
      expect(hasActiveContentGeneration_ACU()).toBe(false);
    });

    it('停止路径 [content#1, content#2] 调用 1 次 discardLatestGenerationContext_ACU 清空残留正文且后续发送恢复', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const content1 = recordGenerationContext_ACU('normal', {}, false);
      const content2 = recordGenerationContext_ACU('normal', {}, false);
      expect(content1.userSendIntent).toBe(true);
      expect(content2.userSendIntent).toBe(false);

      expect(discardLatestGenerationContext_ACU()).toBe(content2);
      expect(generationGate_ACU.activeGenerations).toEqual([]);
      expect(hasActiveContentGeneration_ACU()).toBe(false);

      markUserSendIntent_ACU();
      expect(generationGate_ACU.userSendIntentArmed).toBe(true);
      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({
        process: true,
        reason: 'fresh_send_intent',
      });
    });

    it('停止路径 [content#1, quiet#1, content#2] 清空残留正文并保留后台上下文，停止后台不解除在途正文', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const content1 = recordGenerationContext_ACU('normal', {}, false);
      const quiet1 = recordGenerationContext_ACU('quiet', {}, false);
      const content2 = recordGenerationContext_ACU('normal', {}, false);
      expect(content1.userSendIntent).toBe(true);

      expect(discardLatestGenerationContext_ACU()).toBe(content2);
      expect(generationGate_ACU.activeGenerations).toEqual([quiet1]);
      expect(hasActiveContentGeneration_ACU()).toBe(false);

      markUserSendIntent_ACU();
      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({
        process: true,
        reason: 'fresh_send_intent',
      });

      // 补充校验：若栈顶是后台生成，停止它不误清更早的正文上下文。
      const quiet2 = recordGenerationContext_ACU('quiet', {}, false);
      expect(discardLatestGenerationContext_ACU()).toBe(quiet2);
      expect(generationGate_ACU.activeGenerations).toEqual([quiet1, next]);
      expect(hasActiveContentGeneration_ACU()).toBe(true);
    });
  });

});

describe('hasActiveContentGeneration_ACU', () => {
  it.each(['normal', 'regenerate', 'continue', 'swipe'])('%s 未结束时阻止自动完成任务，结束后解除', type => {
    recordGenerationContext_ACU(type, {}, false);
    expect(hasActiveContentGeneration_ACU()).toBe(true);
    consumeGenerationContextForEnded_ACU();
    expect(hasActiveContentGeneration_ACU()).toBe(false);
  });

  it.each([
    ['quiet', {}, false], ['normal', { quiet_prompt: '后台提示' }, false],
    ['normal', {}, true], ['normal', { automatic_trigger: true }, false],
  ])('后台生成 %s/%j/dryRun=%s 不占用正文完成门控', (type, params, dryRun) => {
    recordGenerationContext_ACU(type, params, dryRun);
    expect(hasActiveContentGeneration_ACU()).toBe(false);
  });

  it('并行后台请求结束不解除仍在生成的正文门控', () => {
    recordGenerationContext_ACU('regenerate', {}, false);
    recordGenerationContext_ACU('quiet', {}, false);
    consumeGenerationContextForEnded_ACU();
    expect(hasActiveContentGeneration_ACU()).toBe(true);
    consumeGenerationContextForEnded_ACU();
    expect(hasActiveContentGeneration_ACU()).toBe(false);
  });
});


// ═══ isQuietLikeGeneration_ACU ═══
describe('isQuietLikeGeneration_ACU', () => {
  it('type 为 quiet 时返回 true', () => {
    expect(isQuietLikeGeneration_ACU('quiet', {})).toBe(true);
  });

  it('params.quiet_prompt 有内容时返回 true', () => {
    expect(isQuietLikeGeneration_ACU('normal', { quiet_prompt: '静默提示' })).toBe(true);
  });

  it('params.quiet_prompt 为空字符串时返回 false', () => {
    expect(isQuietLikeGeneration_ACU('normal', { quiet_prompt: '' })).toBe(false);
  });

  it('params.quiet_prompt 为纯空白时返回 false', () => {
    expect(isQuietLikeGeneration_ACU('normal', { quiet_prompt: '   ' })).toBe(false);
  });

  it('普通生成返回 false', () => {
    expect(isQuietLikeGeneration_ACU('normal', {})).toBe(false);
  });

  it('params 为 null 时返回 false', () => {
    expect(isQuietLikeGeneration_ACU('normal', null)).toBe(false);
  });
});

// ═══ isRecentUserSend_ACU ═══
describe('isRecentUserSend_ACU', () => {
  it('未记录用户消息时返回 false', () => {
    generationGate_ACU.lastUserMessageAt = 0;
    expect(isRecentUserSend_ACU()).toBe(false);
  });

  it('刚记录的用户消息返回 true', () => {
    generationGate_ACU.lastUserMessageAt = Date.now();
    expect(isRecentUserSend_ACU()).toBe(true);
  });

  it('超过 TTL 后返回 false', () => {
    generationGate_ACU.lastUserMessageAt = Date.now() - USER_SEND_TRIGGER_TTL_MS_ACU - 1;
    expect(isRecentUserSend_ACU()).toBe(false);
  });
});

// ═══ shouldProcessPlotForGeneration_ACU ═══
describe('shouldProcessPlotForGeneration_ACU', () => {
  it('dryRun 时返回 false', () => {
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, true)).toBe(false);
  });

  it('plotSettings 未启用时返回 false', () => {
    // settings_ACU.plotSettings.enabled 默认可能为 undefined
    _set_settings_ACU({ plotSettings: { enabled: false } });
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(false);
  });

  it('quiet 类型生成时返回 false', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    expect(shouldProcessPlotForGeneration_ACU('quiet', {}, false)).toBe(false);
  });

  it('automatic_trigger 时返回 false', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    expect(shouldProcessPlotForGeneration_ACU('normal', { automatic_trigger: true }, false)).toBe(false);
  });

  it('有新鲜用户消息时返回 true', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    const chat = [{ is_user: true, mes: '你好' }];
    mockGetChatArray.mockReturnValue(chat);
    generationGate_ACU.lastUserMessageId = 0;
    generationGate_ACU.lastUserMessageAt = Date.now();
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(true);
  });

  it('有新鲜 intent 时返回 true', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    mockGetChatArray.mockReturnValue([]);
    markUserSendIntent_ACU();
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(true);
    loopState_ACU.isRetrying = true;
    expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'retrying' });
    loopState_ACU.isRetrying = false;
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(true);
  });

  describe('只按当前对话的填表模式判定', () => {
    function seedChat(seed: Parameters<typeof seedFillModeForTest_ACU>[0]) {
      const chat = seedFillModeForTest_ACU(seed);
      mockGetChatArray.mockReturnValue(chat);
      _set_settings_ACU({ plotSettings: { enabled: true } });
      markUserSendIntent_ACU();
    }
    afterEach(() => {
      delete globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
      resetFillModeSeed_ACU();
    });

    it('记录 classic 且飞行开关未启用：默认 plot_disabled，开启独立开关后放行', () => {
      seedChat({ record: 'classic', preferred: 'llm', flightEnabled: false });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
      globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = { classic: true };
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: true, reason: 'fresh_send_intent' });
    });
    it('记录 vector：默认 plot_disabled，开启独立开关后放行', () => {
      seedChat({ record: 'vector', preferred: 'llm' });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
      globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = { vector: true };
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: true, reason: 'fresh_send_intent' });
    });
    it('记录 hybrid_algo：默认 plot_disabled，开启独立开关后放行', () => {
      seedChat({ record: 'hybrid_algo', preferred: 'llm' });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
      globalMeta_ACU[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = { hybrid_algo: true };
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: true, reason: 'fresh_send_intent' });
    });
    it('记录 llm 且子开关开：处理', () => {
      seedChat({ record: 'llm', preferred: 'classic' });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: true, reason: 'fresh_send_intent' });
    });
    it('记录 llm 且子开关关：plot_disabled', () => {
      seedChat({ record: 'llm' });
      _set_settings_ACU({ plotSettings: { enabled: false } });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
    });
    it('无记录新对话、偏好 classic：首条发送窗口内默认跳过（plot_disabled）', () => {
      seedChat({ preferred: 'classic' });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
    });
    it('半完成启用状态（记录 classic、飞行开关未落盘）：默认跳过（plot_disabled）', () => {
      seedChat({ record: 'classic', preferred: 'crossfire', flightEnabled: false });
      expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'plot_disabled' });
    });
  });

  it('无新鲜消息也无新鲜 intent 时返回 false', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    mockGetChatArray.mockReturnValue([]);
    generationGate_ACU.lastUserMessageAt = 0;
    clearUserSendIntent_ACU();
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(false);
  });

  it('跳过时给出可区分的原因码，触发时间窗过期单独标识', () => {
    _set_settings_ACU({ plotSettings: { enabled: true } });
    mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }, { is_user: true, mes: '你好' }]);
    clearUserSendIntent_ACU();
    generationGate_ACU.lastUserMessageId = 1;
    generationGate_ACU.lastUserMessageAt = Date.now() - USER_SEND_TRIGGER_TTL_MS_ACU - 1;
    expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'stale_user_message' });
    generationGate_ACU.lastUserMessageId = 0;
    expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'untracked_user_message' });
    mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);
    expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: false, reason: 'no_user_trigger' });
    expect(evaluatePlotForGeneration_ACU('normal', {}, true)).toEqual({ process: false, reason: 'dry_run' });
    expect(evaluatePlotForGeneration_ACU('quiet', {}, false)).toEqual({ process: false, reason: 'quiet_generation' });
    expect(evaluatePlotForGeneration_ACU('normal', { automatic_trigger: true }, false)).toEqual({ process: false, reason: 'automatic_trigger' });
    markUserSendIntent_ACU();
    expect(evaluatePlotForGeneration_ACU('normal', {}, false)).toEqual({ process: true, reason: 'fresh_send_intent' });
  });

  describe('发送意图绑定生成上下文 (#85)', () => {
    afterEach(() => resetFillModeSeed_ACU());

    it('正文生成一次性消费 armed 并绑定到本次上下文，主线程冻结超过 12s 仍生效，后续无关生成不继承', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const body = recordGenerationContext_ACU('normal', {}, false);
      expect(body.userSendIntent).toBe(true);
      expect(generationGate_ACU.userSendIntentArmed).toBe(false);

      // 模拟主线程阻塞超过原 12s 墙钟窗口：绑定到本次生成的意图不应过期。
      body.at -= USER_SEND_TRIGGER_TTL_MS_ACU + 60_000;
      generationGate_ACU.lastUserSendIntentAt -= USER_SEND_TRIGGER_TTL_MS_ACU + 60_000;
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, body)).toEqual({ process: true, reason: 'fresh_send_intent' });

      // 结束后，其他脚本发起的普通生成未重新点击发送，不得误触发。
      consumeGenerationContextForEnded_ACU();
      const unrelated = recordGenerationContext_ACU('normal', {}, false);
      expect(unrelated.userSendIntent).toBe(false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, unrelated)).toEqual({ process: false, reason: 'no_user_trigger' });
    });

    it('quiet、dryRun、automatic_trigger 不消费 armed，保留给随后的正文生成', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([]);

      markUserSendIntent_ACU();
      const quiet = recordGenerationContext_ACU('quiet', {}, false);
      const quietPrompt = recordGenerationContext_ACU('normal', { quiet_prompt: '后台提示' }, false);
      const dryRun = recordGenerationContext_ACU('normal', {}, true);
      const automatic = recordGenerationContext_ACU('normal', { automatic_trigger: true }, false);
      expect(quiet.userSendIntent).toBeUndefined();
      expect(quietPrompt.userSendIntent).toBeUndefined();
      expect(dryRun.userSendIntent).toBeUndefined();
      expect(automatic.userSendIntent).toBeUndefined();
      expect(generationGate_ACU.userSendIntentArmed).toBe(true);

      const body = recordGenerationContext_ACU('normal', {}, false);
      expect(body.userSendIntent).toBe(true);
      expect(generationGate_ACU.userSendIntentArmed).toBe(false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, body)).toEqual({ process: true, reason: 'fresh_send_intent' });
    });

    it('意图被另一仍在途正文生成占用而未绑定到本次生成时返回 stale_send_intent，移除后回到 no_user_trigger', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      markUserSendIntent_ACU();
      const first = recordGenerationContext_ACU('normal', {}, false);
      const second = recordGenerationContext_ACU('normal', {}, false);
      expect(second.userSendIntent).toBe(false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, second)).toEqual({ process: false, reason: 'stale_send_intent' });

      // 原生成上下文移除后，不再把无关生成误判为 stale_send_intent。
      discardGenerationContextBySeq_ACU(first.seq);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, second)).toEqual({ process: false, reason: 'no_user_trigger' });
    });

    it('在途正文生成期间点击发送被忽略，结束后下一次无关生成不误触发', () => {
      _set_settings_ACU({ plotSettings: { enabled: true } });
      mockGetChatArray.mockReturnValue([{ is_user: false, mes: '开场' }]);

      recordGenerationContext_ACU('normal', {}, false);
      markUserSendIntent_ACU();
      expect(generationGate_ACU.userSendIntentArmed).toBe(false);
      consumeGenerationContextForEnded_ACU();

      const next = recordGenerationContext_ACU('normal', {}, false);
      expect(next.userSendIntent).toBe(false);
      expect(evaluatePlotForGeneration_ACU('normal', {}, false, next)).toEqual({ process: false, reason: 'no_user_trigger' });
    });

    it('向量召回门控同步按上下文绑定判定发送意图，清理后失效', () => {
      const chat = seedFillModeForTest_ACU({ record: 'vector' });
      mockGetChatArray.mockReturnValue(chat);

      markUserSendIntent_ACU();
      const body = recordGenerationContext_ACU('normal', {}, false);
      expect(generationGate_ACU.userSendIntentArmed).toBe(false);
      expect(shouldProcessSummaryVectorIndexForGeneration_ACU('normal', {}, false, body)).toBe(true);

      clearUserSendIntent_ACU(body);
      expect(shouldProcessSummaryVectorIndexForGeneration_ACU('normal', {}, false, body)).toBe(false);

      consumeGenerationContextForEnded_ACU();
      const unrelated = recordGenerationContext_ACU('normal', {}, false);
      expect(shouldProcessSummaryVectorIndexForGeneration_ACU('normal', {}, false, unrelated)).toBe(false);
    });
  });
});


// ═══ getCurrentIsolationKey_ACU ═══
describe('getCurrentIsolationKey_ACU', () => {
  it('无论设置中是否残留隔离标识字段，均恒返回空字符串', () => {
    _set_settings_ACU({ dataIsolationEnabled: false, dataIsolationCode: 'abc' });
    expect(getCurrentIsolationKey_ACU()).toBe('');

    _set_settings_ACU({ dataIsolationEnabled: true, dataIsolationCode: 'test_code' });
    expect(getCurrentIsolationKey_ACU()).toBe('');

    _set_settings_ACU({ dataIsolationEnabled: true, dataIsolationCode: '' });
    expect(getCurrentIsolationKey_ACU()).toBe('');
  });
});

// ═══ Setter 函数 ═══
describe('剧情处理租约', () => {
  it('按序号精确丢弃上下文，丢弃后不再视为在途正文生成', async () => {
    const mod = await import('../../../src/service/runtime/state-manager');
    generationGate_ACU.activeGenerations = [];
    const body = recordGenerationContext_ACU('normal', {}, false);
    const quiet = recordGenerationContext_ACU('quiet', {}, false);
    expect(hasActiveContentGeneration_ACU()).toBe(true);
    expect(mod.discardGenerationContextBySeq_ACU(body.seq)).toBe(body);
    expect(generationGate_ACU.activeGenerations).toEqual([quiet]);
    expect(hasActiveContentGeneration_ACU()).toBe(false);
    expect(mod.discardGenerationContextBySeq_ACU(body.seq)).toBeNull();
    generationGate_ACU.activeGenerations = [];
  });

  it('只有持有者能释放；B 的释放不会清掉 A 持有的租约', async () => {
    const mod = await import('../../../src/service/runtime/state-manager');
    const a = acquirePlotProcessing_ACU();
    expect(a).not.toBeNull();
    expect(mod.isProcessing_Plot_ACU).toBe(true);
    // 已被占用时 B 拿不到租约，伪造的旧租约也不能释放 A。
    const b = acquirePlotProcessing_ACU();
    expect(b).toBeNull();
    releasePlotProcessing_ACU(b);
    releasePlotProcessing_ACU(Symbol('stale'));
    expect(mod.isProcessing_Plot_ACU).toBe(true);
    releasePlotProcessing_ACU(a);
    expect(mod.isProcessing_Plot_ACU).toBe(false);
    // 重复释放幂等，且释放后可重新取得。
    releasePlotProcessing_ACU(a);
    const c = acquirePlotProcessing_ACU();
    expect(c).not.toBeNull();
    releasePlotProcessing_ACU(a);
    expect(mod.isProcessing_Plot_ACU).toBe(true);
    releasePlotProcessing_ACU(c);
    expect(mod.isProcessing_Plot_ACU).toBe(false);
  });
});

describe('Setter 函数', () => {
  it('_set_settings_ACU 更新 settings', () => {
    const newSettings = { apiConfig: { url: 'http://test' } };
    _set_settings_ACU(newSettings);
    // 通过 getCurrentIsolationKey_ACU 间接验证 settings 已更新
    expect(getCurrentIsolationKey_ACU()).toBe('');
  });

  it('_set_pendingBaseStatePlacement_ACU 更新状态', async () => {
    const { pendingBaseStatePlacement_ACU: before } = await import('../../../src/service/runtime/state-manager');
    _set_pendingBaseStatePlacement_ACU(true);
    const mod = await import('../../../src/service/runtime/state-manager');
    expect(mod.pendingBaseStatePlacement_ACU).toBe(true);
    _set_pendingBaseStatePlacement_ACU(false);
  });

  it('自动填表与聊天变更防抖 timer 独立保存', async () => {
    const autoFillTimer = { kind: 'auto-fill' };
    const chatMutationTimer = { kind: 'chat-mutation' };

    _set_contentOptimizationDebounceTimer_ACU(autoFillTimer);
    _set_chatMutationDebounceTimer_ACU(chatMutationTimer);

    const mod = await import('../../../src/service/runtime/state-manager');
    expect(mod.contentOptimizationDebounceTimer_ACU).toBe(autoFillTimer);
    expect(mod.chatMutationDebounceTimer_ACU).toBe(chatMutationTimer);

    _set_contentOptimizationDebounceTimer_ACU(null);
    _set_chatMutationDebounceTimer_ACU(null);
  });
});

// ═══ AbortController 管理 ═══
describe('AbortController 管理', () => {
  it('trackAbortController_ACU 添加到集合', () => {
    const controller = { abort: vi.fn() };
    trackAbortController_ACU(controller);
    expect(activeAbortControllers_ACU.has(controller)).toBe(true);
  });

  it('trackAbortController_ACU null 不添加', () => {
    trackAbortController_ACU(null);
    expect(activeAbortControllers_ACU.size).toBe(0);
  });

  it('untrackAbortController_ACU 从集合移除', () => {
    const controller = { abort: vi.fn() };
    trackAbortController_ACU(controller);
    untrackAbortController_ACU(controller);
    expect(activeAbortControllers_ACU.has(controller)).toBe(false);
  });

  it('untrackAbortController_ACU null 不报错', () => {
    expect(() => untrackAbortController_ACU(null)).not.toThrow();
  });

  it('abortAllActiveRequests_ACU 中止所有并清空', () => {
    const c1 = { abort: vi.fn() };
    const c2 = { abort: vi.fn() };
    trackAbortController_ACU(c1);
    trackAbortController_ACU(c2);
    abortAllActiveRequests_ACU();
    expect(c1.abort).toHaveBeenCalled();
    expect(c2.abort).toHaveBeenCalled();
    expect(activeAbortControllers_ACU.size).toBe(0);
  });

  it('abortAllActiveRequests_ACU 中止失败不影响其他', () => {
    const c1 = { abort: vi.fn(() => { throw new Error('abort error'); }) };
    const c2 = { abort: vi.fn() };
    trackAbortController_ACU(c1);
    trackAbortController_ACU(c2);
    expect(() => abortAllActiveRequests_ACU()).not.toThrow();
    expect(c2.abort).toHaveBeenCalled();
    expect(activeAbortControllers_ACU.size).toBe(0);
  });
});

// ═══ loopState_ACU ═══
describe('loopState_ACU', () => {
  it('初始状态正确', () => {
    expect(loopState_ACU.isLooping).toBe(false);
    expect(loopState_ACU.isRetrying).toBe(false);
    expect(loopState_ACU.retryCount).toBe(0);
    expect(loopState_ACU.awaitingReply).toBe(false);
  });

  it('可以修改状态', () => {
    loopState_ACU.isLooping = true;
    loopState_ACU.retryCount = 3;
    expect(loopState_ACU.isLooping).toBe(true);
    expect(loopState_ACU.retryCount).toBe(3);
  });
});

// ═══ planningGuard_ACU ═══
describe('planningGuard_ACU', () => {
  it('初始状态正确', () => {
    expect(planningGuard_ACU.inProgress).toBe(false);
    expect(planningGuard_ACU.ignoreNextGenerationEndedCount).toBe(0);
  });

  it('可以修改状态', () => {
    planningGuard_ACU.inProgress = true;
    planningGuard_ACU.ignoreNextGenerationEndedCount = 2;
    expect(planningGuard_ACU.inProgress).toBe(true);
    expect(planningGuard_ACU.ignoreNextGenerationEndedCount).toBe(2);
  });
});


it('暂停时剧情与召回门控均放弃接管，恢复不改原配置', () => {
  settings_ACU.plotSettings = { enabled: true };
  markUserSendIntent_ACU();
  const original = structuredClone(settings_ACU.plotSettings);
  setTakeoverRuntimeEnabled_ACU(false);
  try {
    expect(shouldProcessPlotForGeneration_ACU('normal', {}, false)).toBe(false);
    expect(shouldProcessSummaryVectorIndexForGeneration_ACU('normal', {}, false)).toBe(false);
    expect(settings_ACU.plotSettings).toEqual(original);
  } finally { setTakeoverRuntimeEnabled_ACU(true); }
});
