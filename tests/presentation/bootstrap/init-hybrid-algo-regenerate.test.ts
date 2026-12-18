// @vitest-environment jsdom
/**
 * Issue #101 补充场景回归：
 * 混合算法召回（含决策模型）在「删 AI 楼回滚 -> 编辑最新 User 发言 -> regenerate」以及
 * 「直接 regenerate」时，等待数据库回滚完成后重新基于最新有效纪要与用户输入执行召回并同步世界书蓝灯。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const listeners = new Map<string, Array<(...args: any[]) => any>>();
  const eventSource = {
    on: vi.fn((event: string, fn: (...args: any[]) => any) => {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    }),
    makeFirst: vi.fn((event: string, fn: (...args: any[]) => any) => {
      const list = listeners.get(event) || [];
      list.unshift(fn);
      listeners.set(event, list);
    }),
    makeLast: vi.fn((event: string, fn: (...args: any[]) => any) => {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    }),
    emit: vi.fn(async (event: string, ...args: any[]) => {
      const list = [...(listeners.get(event) || [])];
      for (const fn of list) {
        await fn(...args);
      }
    }),
  };
  return {
    listeners,
    api: {
      chat: [] as any[],
      chatId: 'chat-regen-1',
      eventTypes: {
        CHAT_CHANGED: 'chat_changed',
        MESSAGE_DELETED: 'message_deleted',
        MESSAGE_SWIPED: 'message_swiped',
        MESSAGE_SENT: 'message_sent',
        MESSAGE_RECEIVED: 'message_received',
        CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
        GENERATION_AFTER_COMMANDS: 'generation_after_commands',
        GENERATION_STARTED: 'generation_started',
        GENERATION_ENDED: 'generation_ended',
        GENERATION_STOPPED: 'generation_stopped',
        WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded',
        GENERATE_AFTER_DATA: 'generate_after_data',
      },
      eventSource,
    } as any,
    gate: {
      lastUserMessageId: null as any,
      lastUserMessageText: '',
      lastUserMessageAt: 0,
      lastUserSendIntentAt: 0,
      userSendIntentArmed: false,
      lastGeneration: null as any,
      generationSeq: 0,
      activeGenerations: [] as any[],
    },
    hybridEnabled: true,
    waitForPendingRefresh: vi.fn(async () => {}),
    flushChatMutationRefresh: vi.fn(async () => ({ ok: true, degraded: false, worldbookFailed: false })),
    runHybridRecall: vi.fn(),
    ensureSeed: vi.fn(async () => {}),
    orderLog: [] as string[],
  };
});

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: m.api,
  jQuery_API_ACU: vi.fn(() => ({ length: 0, on: vi.fn(), off: vi.fn(), val: vi.fn(() => ''), prop: vi.fn() })),
}));
vi.mock('../../../src/shared/env', () => ({ topLevelWindow_ACU: {} }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: vi.fn() }));
vi.mock('../../../src/presentation/bootstrap/chat-mutation-scheduler', () => ({
  cancelPendingChatMutationRefresh_ACU: vi.fn(),
  scheduleChatMutationRefresh_ACU: vi.fn(),
  flushChatMutationRefresh_ACU: (...args: any[]) => m.flushChatMutationRefresh(...args),
  waitForPendingChatMutationRefresh_ACU: (...args: any[]) => m.waitForPendingRefresh(...args),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => m.hybridEnabled,
  getVectorPipelinePlanForCurrentChat_ACU: () => null,
  isVectorPipelineEnabledForCurrentChat_ACU: () => false,
}));
vi.mock('../../../src/service/hybrid-algo-recall/runtime', () => ({
  runHybridAlgoNormalModeRecall_ACU: (...args: any[]) => m.runHybridRecall(...args),
}));
vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  ensureInitialSeedCheckpoint_ACU: (...args: any[]) => m.ensureSeed(...args),
  handleChatCompletionReady_ACU: vi.fn(),
  loadPresetAndCleanCharacterData_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  chatMutationDebounceTimer_ACU: null,
  _set_chatMutationDebounceTimer_ACU: vi.fn(),
  _set_wasStoppedByUser_ACU: vi.fn(),
  generationGate_ACU: m.gate,
  hasActiveContentGeneration_ACU: () => false,
  autoFillSchedulingPendingCount_ACU: 0,
  consumeGenerationContextForEnded_ACU: vi.fn(() => null),
  currentChatFileIdentifier_ACU: 'chat-regen-1',
  currentJsonTableData_ACU: {},
  discardGenerationContextBySeq_ACU: vi.fn(),
  discardLatestGenerationContext_ACU: vi.fn(),
  getCurrentIsolationKey_ACU: () => '',
  isAutoUpdatingCard_ACU: false,
  clearUserSendIntent_ACU: vi.fn(),
  markUserSendIntent_ACU: vi.fn(),
  isProcessing_Plot_ACU: false,
  isQuietLikeGeneration_ACU: (type: any, params: any) => type === 'quiet' || Boolean(params?.quiet_prompt),
  isRecentUserSendIntent_ACU: () => false,
  loopState_ACU: { isLooping: false },
  recordGenerationContext_ACU: vi.fn((type: any, params: any, dryRun: any) => {
    const context = { seq: ++m.gate.generationSeq, type, params, dryRun };
    m.gate.activeGenerations.push(context);
    m.gate.lastGeneration = context;
    return context;
  }),
  recordLastUserSend_ACU: vi.fn(),
  settings_ACU: { plotSettings: {} },
  evaluatePlotForGeneration_ACU: () => ({ process: false, reason: 'disabled' }),
  shouldProcessSummaryVectorIndexForGeneration_ACU: () => false,
  _set_allChatMessages_ACU: vi.fn(),
  _set_currentChatFileIdentifier_ACU: vi.fn(),
  _set_currentJsonTableData_ACU: vi.fn(),
  _set_independentTableStates_ACU: vi.fn(),
  _set_lastTotalAiMessages_ACU: vi.fn(),
  _set_tempPlotToSave_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({ isSqliteMode: () => false }));
vi.mock('../../../src/service/zero-layer/ordinary-context', () => ({
  readOrdinaryZeroLayerState_ACU: () => null,
}));
vi.mock('../../../src/shared/takeover-control', () => ({
  isTakeoverEnabled_ACU: () => true,
  captureTakeoverLease_ACU: () => ({ assertActive: () => {} }),
  subscribeTakeoverControl_ACU: () => () => {},
  resetTakeoverControlForTests_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/plot-pending-disguise', () => ({
  beginPlotSendDisguise_ACU: vi.fn(),
  isPendingDisguiseGenerationType_ACU: (type: any) => type === 'normal' || !type,
}));
vi.mock('../../../src/presentation/bootstrap/api-groups', () => ({
  initPublicApi_ACU: vi.fn(),
  registerLegacyWindowBridge_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/bootstrap/zero-layer-bootstrap', () => ({
  installZeroLayerBootstrap_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/bootstrap/startup', () => ({
  registerEventListeners_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: vi.fn(async () => ({ ok: true, degraded: false })),
}));
vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  loadSettings_ACU: vi.fn(),
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  resetScriptStateForNewChat_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
  reconcileCurrentChatFillModeOnOpen_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-connect', () => ({
  attemptToLoadCoreApis_ACU: vi.fn(() => true),
  handleContentOptimizationEvent_ACU: vi.fn(),
  cancelPendingContentOptimizationEvent_ACU: vi.fn(),
  captureContentOptimizationEventScope_ACU: () => () => true,
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger', () => ({
  triggerAutomaticUpdateIfNeeded_ACU: vi.fn(),
  cancelPendingAutoFillEvent_ACU: vi.fn(),
  captureAutoFillEventScope_ACU: () => () => true,
}));
vi.mock('../../../src/shared/host-input', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/host-input')>();
  return {
    ...actual,
    getSendTextareaValue_ACU: () => '',
    setSendTextareaValue_ACU: vi.fn(),
    beginHostGenerationUi_ACU: () => () => {},
    releaseHostSendLock_ACU: vi.fn(),
  };
});
vi.mock('../../../src/presentation/components/plot-planning-ui', () => ({
  abortActivePlotPlanning_ACU: vi.fn(),
  isPlotPlanningInFlight_ACU: () => false,
  runOptimizationLogicWithUI_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/summary-vector-index-ui', () => ({
  processSummaryVectorIndexBeforeGenerationWithUI_ACU: vi.fn(async () => ({ success: true })),
  rebuildCurrentSummaryVectorIndexWithUI_ACU: vi.fn(),
  rebuildOutdatedSummaryVectorIndexInBackground_ACU: vi.fn(),
  shouldRebuildSummaryVectorIndexWithUI_ACU: vi.fn(() => false),
}));
vi.mock('../../../src/service/vector/summary-vector-index-cache-service', () => ({
  preloadSummaryVectorIndexCacheForCurrentChat_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/native-swipe-table', () => ({
  captureNativeSwipeTableIntent_ACU: vi.fn(() => null),
  hasNativeSwipeCandidateChange_ACU: vi.fn(() => false),
  isNativeSwipeUnsupportedResult_ACU: vi.fn(() => false),
  formatNativeSwipeUnsupportedNotice_ACU: vi.fn(() => ''),
  registerNativeSwipeTableCandidate_ACU: vi.fn(async () => 'unchanged'),
  restoreNativeSwipeTableCandidate_ACU: vi.fn(async () => 'unchanged'),
  syncNativeSwipeTableAfterBodyEdit_ACU: vi.fn(async () => 'unchanged'),
}));

import { mainInitialize_ACU } from '../../../src/presentation/bootstrap/init';

describe('混合算法召回（含决策模型）在删楼回滚与编辑后 regenerate 场景的触发', () => {
  let initialized = false;

  beforeEach(async () => {
    m.api.chat = [];
    m.gate.activeGenerations = [];
    m.gate.generationSeq = 0;
    m.hybridEnabled = true;
    m.orderLog = [];
    m.waitForPendingRefresh.mockReset().mockImplementation(async () => {
      m.orderLog.push('wait_rollback_settled');
    });
    m.flushChatMutationRefresh.mockReset().mockResolvedValue({ ok: true, degraded: false, worldbookFailed: false });
    m.ensureSeed.mockReset().mockResolvedValue(undefined);
    m.runHybridRecall.mockReset().mockImplementation(async (opts: any) => {
      m.orderLog.push(`recall:${opts.userInput}`);
      opts.onEntriesApplied?.('book-1', [
        { uid: 'u-old', type: 'selective' },
        { uid: 'u-new', type: 'constant' },
      ]);
      return { success: true, blueLightCount: 1, scoringEngine: 'decision_model' };
    });

    if (!initialized) {
      await mainInitialize_ACU();
      initialized = true;
    }
  });

  it('删除最新 AI 回复回滚后编辑 User 发言并 regenerate：等待回滚完成、按最新 User 发言重算并同步世界书蓝灯', async () => {
    // 1. 原始对话：开场白 + User「前往城镇」+ AI 回复
    m.api.chat = [
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '前往城镇' },
      { is_user: false, mes: 'AI 旧回复' },
    ];

    // 2. 删除最新 AI 回复，触发 MESSAGE_DELETED 回滚
    m.api.chat.pop();
    await m.api.eventSource.emit('message_deleted', 2);
    expect(m.flushChatMutationRefresh).toHaveBeenCalledWith('chat_modified_deleted');

    // 3. 用户编辑最后一楼 User 发言为「返回宗门」
    m.api.chat[1].mes = '返回宗门';

    // 4. 发起 regenerate：先 GENERATION_STARTED -> GENERATION_AFTER_COMMANDS -> WORLDINFO_ENTRIES_LOADED -> GENERATE_AFTER_DATA
    await m.api.eventSource.emit('generation_started', 'regenerate', {}, false);
    await m.api.eventSource.emit('generation_after_commands', 'regenerate', {}, false);

    const lores = {
      'book-1': [
        { world: 'book-1', uid: 'u-old', constant: true },
        { world: 'book-1', uid: 'u-new', constant: false },
      ],
    };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);

    expect(m.runHybridRecall).toHaveBeenCalledTimes(1);
    const recallCall = m.runHybridRecall.mock.calls[0][0];
    expect(recallCall.userInput).toBe('返回宗门');
    expect(recallCall.signal).toBeInstanceOf(AbortSignal);
    // 必须先等待回滚刷新结算再执行召回
    expect(m.orderLog).toEqual(['wait_rollback_settled', 'recall:返回宗门']);
    // 本轮蓝灯已同步写入 lores，旧蓝灯已撤回
    expect(lores['book-1'][0].constant).toBe(false);
    expect(lores['book-1'][1].constant).toBe(true);
  });

  it('直接点击 regenerate（宿主在 after_commands 后才 pop 末尾 AI 楼）：删楼回滚后仍基于对应 User 发言重新执行召回', async () => {
    m.api.chat = [
      { is_user: false, mes: '开场白' },
      { is_user: true, mes: '追查失踪的药箱' },
      { is_user: false, mes: '待替换的 AI 回复' },
    ];

    await m.api.eventSource.emit('generation_started', 'regenerate', {}, false);
    await m.api.eventSource.emit('generation_after_commands', 'regenerate', {}, false);

    // 模拟酒馆宿主在 after_commands 之后 pop 末尾 AI 楼并派发 MESSAGE_DELETED
    m.api.chat.pop();
    await m.api.eventSource.emit('message_deleted', 2);

    const lores = {
      'book-1': [
        { world: 'book-1', uid: 'u-old', constant: true },
        { world: 'book-1', uid: 'u-new', constant: false },
      ],
    };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);

    expect(m.runHybridRecall).toHaveBeenCalledTimes(1);
    expect(m.runHybridRecall.mock.calls[0][0].userInput).toBe('追查失踪的药箱');
    expect(lores['book-1'][0].constant).toBe(false);
    expect(lores['book-1'][1].constant).toBe(true);
  });
});
