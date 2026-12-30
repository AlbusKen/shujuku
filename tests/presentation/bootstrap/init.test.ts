// @vitest-environment jsdom

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostInputWriteFailureReporter_ACU, HostInputWriteOptions_ACU } from '../../../src/shared/host-input';

const m = vi.hoisted(() => ({
  chatChanged: undefined as undefined | ((name: string) => Promise<void>),
  chatMutationHandler: undefined as undefined | ((data: any) => Promise<void>),
  chatMutationHandlers: new Map<string, (data: any) => Promise<void>>(),
  generationStarted: undefined as undefined | ((type: any, params: any, dryRun: any) => void),
  generationEnded: undefined as undefined | ((messageId: any) => void),
  generationStopped: undefined as undefined | (() => void),
  messageSent: undefined as undefined | ((messageId: any) => Promise<void>),
  messageReceived: undefined as undefined | ((messageId?: any, type?: any) => void | Promise<boolean>),
  characterMessageRendered: undefined as undefined | ((messageId?: any, type?: any) => void),
  afterCommands: undefined as undefined | ((type: any, params: any, dryRun: any) => Promise<void>),
  userMessageRendered: undefined as undefined | ((messageId: any) => Promise<void>),
  worldbookLoaded: undefined as undefined | ((lores: Record<string, any[]>) => Promise<void>),
  projectSwipeWorldbook: vi.fn(),
  registerSwipe: vi.fn(),
  restoreSwipe: vi.fn(),
  syncSwipeBody: vi.fn(async () => 'unchanged'),
  messageEdited: undefined as undefined | ((messageId: any) => Promise<void>),
  messageUpdatedListeners: [] as Array<(messageId: any) => Promise<void>>,
  forceSwipeChanged: false,
  currentChatKey: '',
  settings: { plotSettings: {} } as { plotSettings: Record<string, unknown>; independentModules?: { enabled: { worldSimulation: boolean } }; plotSendDisguiseDisabled?: boolean },
  api: { chat: [] as any[], chatId: '', eventTypes: { CHAT_CHANGED: 'chat', MESSAGE_DELETED: 'deleted', MESSAGE_SWIPED: 'swiped', MESSAGE_SENT: 'message_sent', MESSAGE_EDITED: 'message_edited', MESSAGE_UPDATED: 'message_updated', MESSAGE_RECEIVED: 'message_received', CHARACTER_MESSAGE_RENDERED: 'character_message_rendered', GENERATION_AFTER_COMMANDS: 'after_commands', GENERATION_STARTED: 'generation_started', GENERATION_ENDED: 'generation_ended', GENERATION_STOPPED: 'generation_stopped' }, eventSource: { on: vi.fn(), makeFirst: vi.fn(), makeLast: vi.fn(), emit: vi.fn() } } as any,
  gate: { lastUserMessageId: 7 as any, lastUserMessageText: 'stale', lastUserMessageAt: 1, lastUserSendIntentAt: 2, userSendIntentArmed: true, lastGeneration: { stale: true } as any, generationSeq: 0, activeGenerations: [] as any[] },
  resetTakeover: vi.fn(), dispose: vi.fn(), setData: vi.fn(), setTables: vi.fn(), setMessages: vi.fn(), setTotal: vi.fn(), setChat: vi.fn(),
  setChatMutationTimer: vi.fn(),
  notify: vi.fn(), resetScript: vi.fn(), loadPreset: vi.fn(), loadAgentControl: vi.fn(), loadMessages: vi.fn(), refresh: vi.fn(),
  preload: vi.fn(), shouldRebuild: vi.fn(), rebuild: vi.fn(), restoreFlush: vi.fn(),
  // 切聊天向量预热门控：默认启用，保持既有 preload→rebuild/restore 编排语义。
  standalone: vi.fn(),
  agentEnabled: false,
  vectorPipelineEnabled: vi.fn(() => true),
  vectorPlan: null as any,
  hybridAlgoEnabled: false,
  runHybridRecall: vi.fn(),
  syncAgentGreenlights: vi.fn(),
  processBeforeGen: vi.fn(),
  orchestrate: vi.fn(),
  strategy1: vi.fn(), strategy2: vi.fn(), shouldProcessPlot: vi.fn(), evaluatePlot: vi.fn(), clearUserSendIntent: vi.fn(),
  flushPlot: vi.fn(), saveChat: vi.fn(),
  persistedChat: [] as any[],
  ensureSeed: vi.fn(), processingPlot: false,
  isAutoUpdatingCard: false,
  autoFillSchedulingPendingCount: 0,
  hostEmit: vi.fn(), messageUpdated: vi.fn(),
  publicCompletionObserver: vi.fn(),
  getInput: vi.fn(), setInput: vi.fn(),
  beginDisguise: vi.fn(), finishDisguise: vi.fn(), abortPlanning: vi.fn(), generate: vi.fn(),
  markIntercept: vi.fn(), skipIntercept: vi.fn(() => false), stopGeneration: vi.fn(), activateSendButtons: vi.fn(),
  jquery: vi.fn(), clearPendingPlot: vi.fn(),
  input: '',
  shouldProcessSummary: vi.fn(),
  autoUpdate: vi.fn(async () => undefined),
  handleNewMessage: vi.fn(),
  cancelPendingOptimization: vi.fn(),
  optimizationEventEpoch: 0,
  cancelPendingAutoFill: vi.fn(),
  autoFillEventEpoch: 0,
  generationStoppedHandlers: new Set<() => void>(),
  bindInternalGeneration: vi.fn(),
  consumeInternalGeneration: vi.fn(() => null),
  bindSimulationInternalGeneration: vi.fn(),
  consumeSimulationInternalGeneration: vi.fn(() => null),
  createSimulationIntent: vi.fn((eventMessageId: number, chatKey: string, isolationKey: string, generationSeq?: number) => ({ eventMessageId, chatKey, isolationKey, generationSeq })),
  handleSimulationCompletion: vi.fn(async () => null),
  getSimulationRuntime: vi.fn(),
  getContinuationRuntime: vi.fn(),
  continuationRuntimeInitialize: vi.fn(async () => undefined),
  continuationBridge: null as any,
  recordGeneration: vi.fn((type: any, params: any, dryRun: any) => {
    const context = { seq: ++m.gate.generationSeq, type, params, dryRun };
    m.gate.activeGenerations.push(context);
    m.gate.lastGeneration = context;
    return context;
  }),
  consumeGeneration: vi.fn(() => m.gate.activeGenerations.pop() || null),
  isQuiet: vi.fn(() => false),
}));

vi.mock('../../../src/shared/host-api', () => ({ SillyTavern_API_ACU: m.api, jQuery_API_ACU: m.jquery }));
vi.mock('../../../src/shared/env', () => ({ topLevelWindow_ACU: { AutoCardUpdaterAPI: { _notifyTableUpdate: m.notify } } }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: vi.fn() }));
vi.mock('../../../src/service/table/native-swipe-table', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/table/native-swipe-table')>();
  return {
    ...actual,
    registerNativeSwipeTableCandidate_ACU: m.registerSwipe,
    restoreNativeSwipeTableCandidate_ACU: (...args: any[]) => m.restoreSwipe(...args),
    syncNativeSwipeTableAfterBodyEdit_ACU: (...args: any[]) => m.syncSwipeBody(...args),
    hasNativeSwipeCandidateChange_ACU: (...args: Parameters<typeof actual.hasNativeSwipeCandidateChange_ACU>) =>
      m.forceSwipeChanged || actual.hasNativeSwipeCandidateChange_ACU(...args),
  };
});
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-connect', () => ({
  attemptToLoadCoreApis_ACU: vi.fn(() => true),
  handleContentOptimizationEvent_ACU: (...args: any[]) => m.handleNewMessage(...args),
  cancelPendingContentOptimizationEvent_ACU: () => { ++m.optimizationEventEpoch; m.cancelPendingOptimization(); },
  captureContentOptimizationEventScope_ACU: () => {
    const epoch = m.optimizationEventEpoch;
    return () => epoch === m.optimizationEventEpoch;
  },
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger', () => ({
  triggerAutomaticUpdateIfNeeded_ACU: (...args: any[]) => m.autoUpdate(...args),
  cancelPendingAutoFillEvent_ACU: () => { ++m.autoFillEventEpoch; m.cancelPendingAutoFill(); },
  captureAutoFillEventScope_ACU: () => {
    const epoch = m.autoFillEventEpoch;
    return () => epoch === m.autoFillEventEpoch;
  },
}));
vi.mock('../../../src/service/runtime/helpers-remaining', () => ({ ensureInitialSeedCheckpoint_ACU: m.ensureSeed, handleChatCompletionReady_ACU: vi.fn(), loadPresetAndCleanCharacterData_ACU: m.loadPreset }));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  chatMutationDebounceTimer_ACU: null, _set_chatMutationDebounceTimer_ACU: m.setChatMutationTimer, _set_wasStoppedByUser_ACU: vi.fn(), generationGate_ACU: m.gate,
  getGenerationContextForCommands_ACU: () => m.gate.activeGenerations.at(-1),
  isContentGenerationContext_ACU: (context: any) => !context.dryRun && context.type !== 'quiet' && !context.params?.quiet_prompt?.trim() && !context.params?.automatic_trigger,
  hasActiveContentGeneration_ACU: () => m.gate.activeGenerations.some(context => !context.dryRun
    && context.type !== 'quiet' && !context.params?.quiet_prompt?.trim()
    && !context.params?.automatic_trigger),
  get currentChatFileIdentifier_ACU() { return m.currentChatKey; }, currentJsonTableData_ACU: null, getCurrentIsolationKey_ACU: () => 'test-isolation', get isAutoUpdatingCard_ACU() { return m.isAutoUpdatingCard; }, get autoFillSchedulingPendingCount_ACU() { return m.autoFillSchedulingPendingCount; }, discardLatestGenerationContext_ACU: vi.fn(() => m.gate.activeGenerations.pop() || null), discardGenerationContextBySeq_ACU: (seq: number) => { const index = m.gate.activeGenerations.findIndex(context => context.seq === seq); return index < 0 ? null : m.gate.activeGenerations.splice(index, 1)[0]; }, clearUserSendIntent_ACU: (...args: any[]) => m.clearUserSendIntent(...args), markUserSendIntent_ACU: vi.fn(), get isProcessing_Plot_ACU() { return m.processingPlot; }, isQuietLikeGeneration_ACU: (...args: any[]) => m.isQuiet(...args), isRecentUserSendIntent_ACU: vi.fn(() => true), loopState_ACU: { isLooping: false }, recordGenerationContext_ACU: (...args: any[]) => m.recordGeneration(...args), recordLastUserSend_ACU: vi.fn(), settings_ACU: m.settings, consumeGenerationContextForEnded_ACU: () => m.consumeGeneration(), evaluatePlotForGeneration_ACU: (...args: any[]) => m.evaluatePlot(...args), shouldProcessPlotForGeneration_ACU: (...args: any[]) => m.shouldProcessPlot(...args), shouldProcessSummaryVectorIndexForGeneration_ACU: (...args: any[]) => m.shouldProcessSummary(...args),
  _set_allChatMessages_ACU: m.setMessages, _set_currentChatFileIdentifier_ACU: (value: string) => { m.currentChatKey = value; m.setChat(value); }, _set_currentJsonTableData_ACU: m.setData, _set_independentTableStates_ACU: m.setTables, acquirePlotProcessing_ACU: vi.fn(() => null), releasePlotProcessing_ACU: vi.fn(), _set_lastTotalAiMessages_ACU: m.setTotal, _set_tempPlotToSave_ACU: m.clearPendingPlot,
}));
vi.mock('../../../src/service/settings/settings-service', () => ({ applyTemplateScopeForCurrentChat_ACU: vi.fn(), loadSettings_ACU: vi.fn() }));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({ resetScriptStateForNewChat_ACU: m.resetScript }));
vi.mock('../../../src/service/worldbook/request-table-worldbook', () => ({
  projectTableWorldbookForRequest_ACU: m.projectSwipeWorldbook,
}));
vi.mock('../../../src/service/agent/agent-standalone-runtime', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/service/agent/agent-standalone-runtime')>();
  return {
    ...actual,
    isAgentWorldbookModuleEnabled_ACU: () => m.agentEnabled,
    runStandaloneAgentWorldbookDecision_ACU: m.standalone,
    syncStandaloneAgentGreenlightsToLores_ACU: (...args: Parameters<typeof actual.syncStandaloneAgentGreenlightsToLores_ACU>) => {
      m.syncAgentGreenlights(...args);
      return actual.syncStandaloneAgentGreenlightsToLores_ACU(...args);
    },
  };
});
vi.mock('../../../src/service/agent/agent-worldbook-runtime-state', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/service/agent/agent-worldbook-runtime-state')>(),
  isAgentWorldbookRuntimeEnabled_ACU: () => m.agentEnabled,
}));
vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({ resetPlotAgentWorldbookSessionSnapshot_ACU: m.resetTakeover }));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({ loadAgentWorldbookRuntimeControl_ACU: m.loadAgentControl }));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({ reloadStorageProvider: vi.fn(), disposeStorageProvider: m.dispose }));
vi.mock('../../../src/service/table/storage-mode', () => ({ isSqliteMode: vi.fn(() => false) }));
vi.mock('../../../src/service/worldbook/pipeline', () => ({ loadAllChatMessages_ACU: m.loadMessages }));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({ refreshMergedDataAndNotifyWithUI_ACU: m.refresh }));

vi.mock('../../../src/shared/utils', () => ({ cleanChatName_ACU: vi.fn((name: string) => name), logDebug_ACU: vi.fn(), logError_ACU: vi.fn(), logWarn_ACU: vi.fn() }));
vi.mock('../../../src/service/plot/plot-logic', () => ({ markPlotIntercept_ACU: m.markIntercept, shouldSkipPlotIntercept_ACU: m.skipIntercept }));
vi.mock('../../../src/service/plot/plot-orchestrator', () => ({ orchestrateTavernHelperHook_ACU: (...args: any[]) => m.orchestrate(...args), orchestrateAfterCommandsStrategy1_ACU: (...args: any[]) => m.strategy1(...args), orchestrateAfterCommandsStrategy2_ACU: (...args: any[]) => m.strategy2(...args) }));
vi.mock('../../../src/service/runtime/plot-runtime/plot-history-preset', () => ({ flushPlotPendingSave_ACU: (...args: any[]) => m.flushPlot(...args) }));
vi.mock('../../../src/service/runtime/plot-runtime/plot-entry', () => ({ isPlotPlanningInFlight_ACU: () => false }));
vi.mock('../../../src/shared/host-input', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/shared/host-input')>(),
  getSendTextareaValue_ACU: () => m.getInput(),
  setSendTextareaValue_ACU: (text: string, reportFailure?: HostInputWriteFailureReporter_ACU, options?: HostInputWriteOptions_ACU) =>
    m.setInput(text, reportFailure, options),

}));
vi.mock('../../../src/presentation/components/plot-pending-disguise', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/presentation/components/plot-pending-disguise')>(),
  beginPlotSendDisguise_ACU: (...args: any[]) => m.beginDisguise(...args),

}));
vi.mock('../../../src/presentation/components/plot-planning-ui', () => ({ runOptimizationLogicWithUI_ACU: vi.fn(), abortActivePlotPlanning_ACU: () => m.abortPlanning() }));
vi.mock('../../../src/presentation/components/summary-vector-index-ui', () => ({ processSummaryVectorIndexBeforeGenerationWithUI_ACU: (...args: any[]) => m.processBeforeGen(...args), shouldRebuildSummaryVectorIndexWithUI_ACU: (...args: any[]) => m.shouldRebuild(...args), rebuildCurrentSummaryVectorIndexWithUI_ACU: (...args: any[]) => m.rebuild(...args) }));
vi.mock('../../../src/service/vector/summary-vector-index-cache-service', () => ({ preloadSummaryVectorIndexCacheForCurrentChat_ACU: (...args: any[]) => m.preload(...args) }));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({ restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU: (...args: any[]) => m.restoreFlush(...args) }));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => m.vectorPipelineEnabled(),
  getVectorPipelinePlanForCurrentChat_ACU: () => m.vectorPlan,
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => m.hybridAlgoEnabled,
}));
vi.mock('../../../src/service/hybrid-algo-recall/runtime', () => ({
  runHybridAlgoNormalModeRecall_ACU: (...args: any[]) => m.runHybridRecall(...args),
}));
vi.mock('../../../src/service/vector/summary-vector-index-realign-state', () => ({ markSummaryVectorIndexDirtyForRealign_ACU: vi.fn() }));
vi.mock('../../../src/service/continuation/internal-ai-events', () => ({
  bindContinuationInternalAiGenerationStarted_ACU: (...args: any[]) => m.bindInternalGeneration(...args),
  consumeContinuationInternalAiGenerationEnded_ACU: (...args: any[]) => m.consumeInternalGeneration(...args),
}));
vi.mock('../../../src/service/simulation/simulation-internal-ai-events', () => ({
  bindWorldSimulationInternalAiGenerationStarted_ACU: (...args: any[]) => m.bindSimulationInternalGeneration(...args),
  consumeWorldSimulationInternalAiGenerationEnded_ACU: (...args: any[]) => m.consumeSimulationInternalGeneration(...args),
  hasWorldSimulationInternalAiInflight_ACU: () => false,
}));
vi.mock('../../../src/service/simulation/simulation-runtime', () => ({
  createWorldSimulationCompletionIntentForCurrentChat_ACU: (...args: any[]) => m.createSimulationIntent(...args),
  getWorldSimulationRuntime_ACU: () => m.getSimulationRuntime(),
}));
vi.mock('../../../src/service/continuation/continuation-runtime', () => ({ getContinuationRuntime_ACU: () => m.getContinuationRuntime() }));
vi.mock('../../../src/service/continuation/host-generation-bridge-registry', () => ({ getContinuationHostGenerationBridge_ACU: () => m.continuationBridge }));

import { disposePlotPendingDisguise_ACU } from '../../../src/presentation/components/plot-pending-disguise';
import { showToastr_ACU } from '../../../src/presentation/theme/toast';
import { clearLogs, getAllLogs, setDebugLogEnabled } from '../../../src/shared/log-buffer';
import { formatNativeSwipeUnsupportedNotice_ACU } from '../../../src/service/table/native-swipe-table';
import { logWarn_ACU } from '../../../src/shared/utils';

let reinitialize_ACU: (() => void) | null = null;

beforeAll(async () => {
  document.body.innerHTML = '<button id="send_but"></button><textarea id="send_textarea"></textarea><div id="chat"></div><div id="message_template"><div class="mes"><span class="name_text"></span><div class="avatar"><img></div><details class="mes_reasoning_details"><summary class="mes_reasoning_summary flex-container"><div class="mes_reasoning_header_block flex-container"><div class="mes_reasoning_header flex-container"><span class="mes_reasoning_header_title"></span><div class="mes_reasoning_arrow fa-solid fa-chevron-up"></div></div></div></summary><div class="mes_reasoning"></div></details><div class="mes_text"></div></div></div>';
  document.querySelector('#send_but')!.insertAdjacentHTML('afterend', '<button id="mes_stop" style="display: none"></button>');
  vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0 as any);
  // T5：TavernHelper.generate 钩子测试需要宿主 API 在 mainInitialize 前就绪，钩子才会被安装。
  (window as any).TavernHelper = { generate: vi.fn(async (...args: any[]) => ({ handled: true, args })) };
  m.api.eventTypes.USER_MESSAGE_RENDERED = 'user_message_rendered';
  m.api.eventTypes.WORLDINFO_ENTRIES_LOADED = 'worldinfo_entries_loaded';
  m.api.eventTypes.GENERATE_AFTER_DATA = 'generate_after_data';
  // 与宿主一致：原派发器吞掉监听器异常，阻断必须由外层派发返回边界完成。
  m.hostEmit.mockImplementation(async (event: string, ...args: any[]) => {
    if (event === 'after_commands') {
      try { await m.afterCommands!(args[0], args[1], args[2]); } catch { /* 宿主吞监听器异常 */ }
    } else if (event === 'message_sent') {
      await m.messageSent?.(args[0]);
    } else if (event === 'user_message_rendered') {
      try { await m.userMessageRendered?.(args[0]); } catch { /* 宿主吞监听器异常 */ }
    } else if (event === 'message_edited') {
      await m.messageEdited?.(args[0]);
    } else if (event === 'message_updated') {
      await m.messageUpdated(args[0]);
      for (const listener of m.messageUpdatedListeners) await listener(args[0]);
    } else if (event === 'generation_stopped') {
      m.generationStopped?.();
    } else if (event === 'generation_ended') {
      await m.generationEnded?.(args[0]);
      m.publicCompletionObserver(event, ...args);
    } else if (event === 'message_received' || event === 'character_message_rendered') {
      const callback = event === 'message_received' ? m.messageReceived : m.characterMessageRendered;
      await callback?.(args[0], args[1]);
      m.publicCompletionObserver(event, ...args);
    } else if (event === 'chat') {
      await m.chatChanged?.(args[0]);
    } else if (event === 'worldinfo_entries_loaded') {
      try { await m.worldbookLoaded?.(args[0]); } catch { /* 宿主吞监听器异常 */ }
    }
  });
  m.api.eventSource.emit = m.hostEmit;
  m.api.eventSource.on.mockImplementation((event: string, callback: any) => {
    if (event === 'chat') m.chatChanged = callback;
    if (event === 'deleted' || event === 'swiped') {
      m.chatMutationHandler = callback;
      m.chatMutationHandlers.set(event, callback);
    }
    if (event === 'generation_started') m.generationStarted = callback;
    if (event === 'worldinfo_entries_loaded') m.worldbookLoaded = callback;
    if (event === 'message_sent') m.messageSent = callback;
    if (event === 'message_edited') m.messageEdited = callback;
    if (event === 'message_updated') m.messageUpdatedListeners.push(callback);
    if (event === 'message_received') m.messageReceived = callback;
    if (event === 'character_message_rendered') m.characterMessageRendered = callback;
    if (event === 'generation_stopped') {
      m.generationStoppedHandlers.add(callback);
      m.generationStopped = () => {
        for (const handler of m.generationStoppedHandlers) {
          try { handler(); } catch { /* 宿主逐监听器隔离异常 */ }
        }
      };
    }
    if (event === 'after_commands') m.afterCommands = callback;
  });
  m.api.eventSource.makeFirst.mockImplementation((event: string, callback: any) => {
    if (event === 'generation_ended') m.generationEnded = callback;
  });
  m.api.eventSource.makeLast.mockImplementation((event: string, callback: any) => {
    if (event === 'user_message_rendered') m.userMessageRendered = callback;
  });
  const { mainInitialize_ACU } = await import('../../../src/presentation/bootstrap/init');
  reinitialize_ACU = () => {
    m.generationStoppedHandlers.clear();
    m.messageUpdatedListeners.length = 0;
    mainInitialize_ACU();
  };
  reinitialize_ACU();
});

afterAll(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  disposePlotPendingDisguise_ACU();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.clearAllMocks();
  delete document.body.dataset.generating;
  document.querySelector<HTMLElement>('#mes_stop')!.style.display = 'none';
  m.processingPlot = false;
  m.isAutoUpdatingCard = false;
  m.autoFillSchedulingPendingCount = 0;
  m.vectorPlan = null;
  m.hybridAlgoEnabled = false;
  m.runHybridRecall.mockReset().mockResolvedValue({ success: true, blueLightCount: 1 });
  m.syncAgentGreenlights.mockReset();
  m.skipIntercept.mockReturnValue(false);
  m.ensureSeed.mockResolvedValue(false);
  m.isQuiet.mockReturnValue(false);
  m.loadAgentControl.mockResolvedValue(undefined);
  m.autoUpdate.mockResolvedValue(undefined);
  m.registerSwipe.mockResolvedValue('registered');
  m.publicCompletionObserver.mockReset();
  m.handleNewMessage.mockResolvedValue(undefined);
  m.settings.independentModules = { enabled: { worldSimulation: false } };
  delete m.settings.plotSendDisguiseDisabled;
  m.api.chat = [];
  m.currentChatKey = '';
  m.preload.mockResolvedValue({ success: true, skipped: true, reason: 'no_manifest', chunkCount: 0 });
  m.shouldRebuild.mockReturnValue(false);
  m.rebuild.mockResolvedValue(undefined);
  m.restoreFlush.mockResolvedValue(0);
  m.processBeforeGen.mockResolvedValue({ success: true, skipped: true, reason: 'no_index_state' });
  m.orchestrate.mockResolvedValue({ action: 'passthrough' });
  m.strategy1.mockResolvedValue({ action: 'no_match' });
  m.strategy2.mockResolvedValue({ action: 'skip' });

  m.shouldProcessPlot.mockReturnValue(false);
  m.evaluatePlot.mockImplementation((...args: any[]) => {
    const process = m.shouldProcessPlot(...args) === true;
    return { process, reason: process ? 'fresh_user_message' : 'no_user_trigger' };
  });
  m.clearUserSendIntent.mockImplementation((context?: any) => {
    m.gate.lastUserSendIntentAt = 0;
    m.gate.userSendIntentArmed = false;
    if (context) context.userSendIntent = false;
  });
  m.flushPlot.mockResolvedValue(null);
  m.messageUpdated.mockResolvedValue(undefined);
  m.persistedChat = [];
  m.saveChat.mockImplementation(async () => { m.persistedChat = JSON.parse(JSON.stringify(m.api.chat)); });
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200,
    json: async () => JSON.parse(JSON.stringify(m.api.groupId != null ? m.persistedChat : [{ chat_metadata: {} }, ...m.persistedChat])),
  })));
  m.input = '';
  m.api.stopGeneration = m.stopGeneration;
  m.api.activateSendButtons = m.activateSendButtons;
  m.api.name1 = '用户';
  m.api.name2 = '角色';
  m.api.chatId = 'chat-a';
  m.api.characterId = '0';
  m.api.characters = [{ name: '角色', avatar: 'character.png' }];
  delete m.api.groupId;
  m.api.eventTypes.USER_MESSAGE_RENDERED = 'user_message_rendered';
  m.api.humanizedDateTime = () => '2026-01-01';
  m.api.saveChat = m.saveChat;
  m.api.generate = m.generate;
  m.generate.mockImplementation(async (type: string) => {
    await m.api.eventSource.emit('after_commands', type, {}, false);
    // 宿主 regenerate 在构造正文上下文前删除末尾非 user 消息。
    if (type === 'regenerate' && m.api.chat.length && !m.api.chat.at(-1).is_user) {
      const index = m.api.chat.length - 1;
      m.api.chat.pop();
      document.querySelector(`#chat .mes[mesid="${index}"]`)?.remove();
    }
  });
  m.jquery.mockImplementation((selector: string) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    return { ...nodes, length: nodes.length, remove: () => nodes.forEach(node => node.remove()) };
  });
  m.api.addOneMessage = vi.fn((message: any) => {
    const node = document.querySelector('#message_template .mes')!.cloneNode(true) as HTMLElement;
    node.setAttribute('mesid', String(m.api.chat.indexOf(message)));
    node.setAttribute('is_user', String(message.is_user));
    node.querySelector('.name_text')!.textContent = message.name;
    node.querySelector('.mes_text')!.textContent = message.mes;
    document.querySelector('#chat')?.append(node);
  });
  m.api.updateMessageBlock = vi.fn((index: number, message: any) => {
    const content = document.querySelector(`#chat .mes[mesid="${index}"] .mes_text`);
    if (content) content.textContent = message.mes;
  });
  document.querySelector('#chat')?.replaceChildren();
  m.getInput.mockImplementation(() => m.input);
  m.setInput.mockImplementation((text: string) => { m.input = text; return true; });
  m.beginDisguise.mockImplementation(() => ({ deliver: (text: string, reportFailure?: HostInputWriteFailureReporter_ACU) =>
    m.setInput(text, reportFailure, { restoreAfterInput: true }), release: m.finishDisguise }));
  m.shouldProcessSummary.mockReturnValue(false);
  m.continuationRuntimeInitialize.mockResolvedValue(undefined);
  m.consumeInternalGeneration.mockReturnValue(null);
  m.consumeSimulationInternalGeneration.mockReturnValue(null);
  m.handleSimulationCompletion.mockResolvedValue(null);
  m.getSimulationRuntime.mockReturnValue({ handleAssistantCompletion: m.handleSimulationCompletion });
  m.getContinuationRuntime.mockReturnValue({ initialize: m.continuationRuntimeInitialize });
  m.continuationBridge = null;
  Object.assign(m.gate, { lastUserMessageId: 7, lastUserMessageText: 'stale', lastUserMessageAt: 1, lastUserSendIntentAt: 2, userSendIntentArmed: true, lastGeneration: { stale: true }, generationSeq: 3, activeGenerations: [] });
});

describe('用户入楼补写等待上限', () => {
  it('保存未返回时到 8 秒放行，保留 pending 且不触发额外生成', async () => {
    vi.useFakeTimers();
    let release!: (value: any) => void;
    m.flushPlot.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    let finished = false;
    const pending = m.messageSent!(0).then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(7999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(finished).toBe(true);
    expect(m.clearPendingPlot).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    release({ status: 'committed', targetIndex: 0 });
    await Promise.resolve();
    expect(m.flushPlot).toHaveBeenCalledOnce();
  });

  it.each(['resolve', 'reject'])('补写 %s 时清理计时器并返回宿主', async outcome => {
    vi.useFakeTimers();
    if (outcome === 'reject') m.flushPlot.mockRejectedValueOnce(new Error('save failed'));
    else m.flushPlot.mockResolvedValueOnce({ status: 'committed', targetIndex: 0 });
    await expect(m.messageSent!(0)).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(m.clearPendingPlot).not.toHaveBeenCalled();
  });
});

describe('独立 Agent 发送门', () => {
  beforeEach(() => {
    m.agentEnabled = true;
    m.evaluatePlot.mockReturnValue({ process: false, reason: 'fill_mode_no_plot' });
    m.standalone.mockResolvedValue({ status: 'applied', greenlights: [{ bookName: 'book', uid: 1 }] });
  });
  afterEach(async () => {
    m.agentEnabled = false;
    m.standalone.mockReset();
    const state = await import('../../../src/service/runtime/state-manager');
    vi.mocked(state.isRecentUserSendIntent_ACU).mockReset().mockReturnValue(true);
  });

  it.each([false, true])('TavernHelper 仅按既有发送意图运行，失败仍透传：%s', async intent => {
    await m.chatChanged!('chat-a');
    const state = await import('../../../src/service/runtime/state-manager');
    vi.mocked(state.isRecentUserSendIntent_ACU).mockReturnValueOnce(intent);
    if (intent) m.standalone.mockRejectedValueOnce(new Error('Agent failed'));
    await (window as any).TavernHelper.generate({ user_input: '正文' });
    expect(m.standalone).toHaveBeenCalledTimes(Number(intent));
    expect((window as any).original_TavernHelper_generate_ACU).toHaveBeenCalledOnce();
  });

  it('TavernHelper 只在编排器透传时运行独立 Agent，规划已执行和忙碌时都不运行', async () => {
    await m.chatChanged!('chat-a');
    m.evaluatePlot.mockReturnValue({ process: true, reason: 'fresh_send_intent' });
    m.orchestrate.mockResolvedValueOnce({ action: 'planned', finalMessage: '指令', writeBack: { target: 'user_input', value: '指令' } });
    await (window as any).TavernHelper.generate({ user_input: '正文' });
    m.orchestrate.mockResolvedValueOnce({ action: 'busy' });
    await (window as any).TavernHelper.generate({ user_input: '正文' });
    expect(m.standalone).not.toHaveBeenCalled();
    await (window as any).TavernHelper.generate({ user_input: '正文', should_stream: true });
    expect(m.standalone).toHaveBeenCalledOnce();
    expect((window as any).original_TavernHelper_generate_ACU).toHaveBeenCalledTimes(2);
  });

  it('无召回、剧情和 Agent 都开启时，仅执行剧情规划并写回', async () => {
    m.evaluatePlot.mockReturnValue({ process: true, reason: 'fresh_send_intent' });
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage: '剧情指令' });
    m.input = '本轮输入';
    m.generationStarted!('normal', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    expect(m.processBeforeGen).not.toHaveBeenCalled();
    expect(m.strategy2).toHaveBeenCalledOnce();
    expect(m.input).toBe('剧情指令');
    expect(m.standalone).not.toHaveBeenCalled();
  });

  it('无召回、剧情子开关关闭时，真实发送运行独立 Agent', async () => {
    m.evaluatePlot.mockReturnValue({ process: false, reason: 'plot_disabled' });
    m.input = '本轮输入';
    m.generationStarted!('normal', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    m.api.chat.push({ is_user: true, mes: m.input });
    await m.api.eventSource.emit('user_message_rendered', 0);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.processBeforeGen).not.toHaveBeenCalled();
    expect(m.strategy2).not.toHaveBeenCalled();
    expect(m.standalone).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userMessage: '本轮输入' }));
  });

  it.each([false, true])('宿主传入本轮上下文，不把已有用户楼当意图：%s', async intent => {
    const state = await import('../../../src/service/runtime/state-manager');
    m.generationStarted!('normal', {}, false);
    const context = m.gate.activeGenerations.at(-1);
    vi.mocked(state.isRecentUserSendIntent_ACU).mockReturnValueOnce(intent);
    m.api.chat = [{ is_user: true, mes: '本轮输入' }];
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    expect(state.isRecentUserSendIntent_ACU).toHaveBeenCalledWith(context);
    const lores = { entries: [{ world: 'book', uid: 1, disable: true, constant: false }] };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.standalone).toHaveBeenCalledTimes(Number(intent));
    expect(lores.entries[0].constant).toBe(intent);
  });

  it('普通向量发送在用户楼渲染时并行等待两条管线，保护数据库条目', async () => {
    m.vectorPlan = { kind: 'vector' };
    m.shouldProcessSummary.mockReturnValue(true);
    m.input = '向量发送';
    m.api.chat = [{ is_user: false, mes: '历史' }];
    let finish!: () => void;
    m.processBeforeGen.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ success: true }); }));
    m.generationStarted!('normal', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    m.api.chat.push({ is_user: true, mes: m.input });
    const rendered = m.api.eventSource.emit('user_message_rendered', 1);
    try {
      await vi.waitFor(() => expect(m.standalone).toHaveBeenCalledOnce());
      expect(m.processBeforeGen).toHaveBeenCalledOnce();
    } finally {
      finish();
      await rendered;
    }
    const lores = { entries: [{ world: 'book', uid: 1, comment: 'TavernDB-ACU-Summary', constant: false }] };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(lores.entries[0].constant).toBe(false);
  });
});

describe('TavernHelper 已规划请求幂等', () => {
  it('严格 true 标记直接透传且不重复规划', async () => {
    const options = { _qrf_processed_by_hook: true, user_input: '已规划的输入' };
    const output = await (window as any).TavernHelper.generate(options);
    expect(output).toMatchObject({ handled: true, args: [options] });
    expect(m.orchestrate).not.toHaveBeenCalled();
    expect(m.ensureSeed).not.toHaveBeenCalled();
  });
});

describe('普通发送首轮 0 层模板基线初始化', () => {
  it('关闭剧情推进与向量召回时，普通用户首轮发送仍会在生成前建立 0 层初始模板 checkpoint', async () => {
    m.shouldProcessPlot.mockReturnValue(false);
    m.shouldProcessSummary.mockReturnValue(false);
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.input = '玩家第一条发言';

    await m.api.eventSource.emit('after_commands', 'normal', {}, false);

    expect(m.ensureSeed).toHaveBeenCalledWith({
      reason: 'generation_after_commands_before_ai',
      allowPendingFirstUserMessage: true,
    });
  });

  it('quiet、dryRun、regenerate、swipe、impersonate、自动触发与无用户输入时不触发首轮初始化', async () => {
    m.shouldProcessPlot.mockReturnValue(false);
    m.shouldProcessSummary.mockReturnValue(false);
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.input = '玩家发言';

    m.isQuiet.mockReturnValueOnce(true);
    await m.api.eventSource.emit('after_commands', 'quiet', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', {}, true);
    await m.api.eventSource.emit('after_commands', 'regenerate', {}, false);
    await m.api.eventSource.emit('after_commands', 'swipe', {}, false);
    await m.api.eventSource.emit('after_commands', 'impersonate', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', { automatic_trigger: true }, false);
    m.input = '';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);

    expect(m.ensureSeed).not.toHaveBeenCalled();
  });
});


describe('发送意图捕获', () => {
  it('发送控件重建后仍捕获意图，重复安装不重复绑定', async () => {
    const { markUserSendIntent_ACU } = await import('../../../src/service/runtime/state-manager');
    const button = document.getElementById('send_but')!;
    const textarea = document.getElementById('send_textarea')!;
    const replacementButton = button.cloneNode(false) as HTMLElement;
    const replacementTextarea = textarea.cloneNode(false) as HTMLTextAreaElement;
    replacementButton.innerHTML = '<span>发送</span>';
    button.replaceWith(replacementButton);
    textarea.replaceWith(replacementTextarea);
    try {
      replacementButton.firstElementChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(markUserSendIntent_ACU).toHaveBeenCalledOnce();
      for (const type of ['pointerup', 'touchend']) {
        replacementButton.dispatchEvent(new Event(type, { bubbles: true }));
      }
      replacementTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(markUserSendIntent_ACU).toHaveBeenCalledTimes(4);

      replacementTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
      replacementTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(markUserSendIntent_ACU).toHaveBeenCalledTimes(4);

      m.api.chat = [{ is_user: false, mes: '已有正文' }];
      await m.chatChanged!('chat-a');
      await m.chatChanged!('chat-a');
      vi.mocked(markUserSendIntent_ACU).mockClear();
      replacementButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(markUserSendIntent_ACU).toHaveBeenCalledOnce();
      replacementTextarea.dispatchEvent(new KeyboardEvent('keydown', { code: 'NumpadEnter', bubbles: true }));
      expect(markUserSendIntent_ACU).toHaveBeenCalledTimes(2);
    } finally {
      replacementButton.replaceWith(button);
      replacementTextarea.replaceWith(textarea);
    }
  });
});

describe('发送意图生命周期与未识别发送提示 (#85)', () => {
  it('after_commands 传入本次生成上下文判定，并在结束与停止时按上下文清理发送意图', async () => {
    const { isRecentUserSendIntent_ACU } = await import('../../../src/service/runtime/state-manager');
    const debug = { step: vi.fn(), finish: vi.fn() };
    m.continuationBridge = {
      onGenerationStarted: vi.fn(() => false),
      onGenerationStopped: vi.fn(),
      captureGenerationDebug: vi.fn(() => debug),
    };
    m.shouldProcessPlot.mockReturnValue(true);
    m.shouldProcessSummary.mockReturnValue(false);
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.input = '用户发送';
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage: '最终提示词' });

    m.generationStarted!('normal', {}, false);
    const context = m.gate.activeGenerations.at(-1);
    context.userSendIntent = true;

    const params: any = {};
    await m.api.eventSource.emit('after_commands', 'normal', params, false);
    expect(m.evaluatePlot).toHaveBeenCalledWith('normal', params, false, context);
    expect(m.shouldProcessSummary).toHaveBeenCalledWith('normal', params, false, context);
    expect(isRecentUserSendIntent_ACU).toHaveBeenCalledWith(context);
    expect(m.clearUserSendIntent).toHaveBeenCalledExactlyOnceWith(context);
    expect(context.userSendIntent).toBe(false);

    // 停止事件清理未消费的 armed 意图（无参调用）。
    m.clearUserSendIntent.mockClear();
    m.gate.userSendIntentArmed = true;
    m.generationStopped!();
    expect(m.clearUserSendIntent).toHaveBeenCalledExactlyOnceWith();
    expect(m.gate.userSendIntentArmed).toBe(false);
  });

  it('向量模式发送收尾按 send.generationContext 清理意图', async () => {
    m.vectorPlan = { kind: 'vector' };
    m.shouldProcessSummary.mockReturnValue(true);
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '向量发送';
    m.processBeforeGen.mockResolvedValueOnce({ success: true, injectedCount: 1 });

    m.generationStarted!('normal', {}, false);
    const context = m.gate.activeGenerations.at(-1);
    context.userSendIntent = true;

    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    expect(m.shouldProcessSummary).toHaveBeenCalledWith('normal', {}, false, context);
    const message = { is_user: true, mes: '向量发送', name: '用户' };
    m.input = '';
    m.api.chat.push(message);
    await m.api.eventSource.emit('user_message_rendered', 1);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.clearUserSendIntent).toHaveBeenCalledWith(context);
    expect(context.userSendIntent).toBe(false);
  });

  it.each(['no_user_trigger', 'untracked_user_message', 'stale_send_intent'] as const)(
    '可见发送因 %s 未识别到发送操作时提示用户', async reason => {
      m.evaluatePlot.mockReturnValue({ process: false, reason });
      m.shouldProcessSummary.mockReturnValue(false);
      m.api.chat = [{ is_user: false, mes: '开场白' }];
      m.input = '用户待发内容';

      await m.api.eventSource.emit('after_commands', 'normal', {}, false);
      expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
        'warning', '未识别到本次发送操作，本轮未执行剧情推进；如需推进请重新发送。', '剧情推进',
      );
    },
  );

  it('忙碌分支同样传递上下文：有效发送按忙碌延后，未识别的可见发送给出未识别提示', async () => {
    m.processingPlot = true;
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.input = '用户待发内容';

    m.generationStarted!('normal', {}, false);
    const ctx1 = m.gate.activeGenerations.at(-1);
    m.evaluatePlot.mockReturnValueOnce({ process: false, reason: 'stale_send_intent' });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.evaluatePlot).toHaveBeenCalledWith('normal', {}, false, ctx1);
    expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
      'warning', '未识别到本次发送操作，本轮未执行剧情推进；如需推进请重新发送。', '剧情推进',
    );

    vi.mocked(showToastr_ACU).mockClear();
    m.generationStarted!('normal', {}, false);
    const ctx2 = m.gate.activeGenerations.at(-1);
    m.evaluatePlot.mockReturnValueOnce({ process: true, reason: 'fresh_send_intent' });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    expect(m.evaluatePlot).toHaveBeenLastCalledWith('normal', {}, false, ctx2);
    expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
      'warning', '上一次剧情推进仍在进行，本次发送已延后，请稍候或稍后手动重发', '剧情推进',
    );
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  it('程序化生成、非发送类型、自动触发与非触发原因保持静默；stale_user_message 仅提示超时', async () => {
    m.api.chat = [{ is_user: false, mes: '开场白' }];

    // 1) 其他脚本程序化 Generate('normal')（输入框为空或纯空白）保持静默
    m.evaluatePlot.mockReturnValue({ process: false, reason: 'no_user_trigger' });
    m.input = '';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    m.input = '   ';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);

    // 2) 非发送类型与自动触发即使输入框有草稿也保持静默
    m.input = '草稿内容';
    await m.api.eventSource.emit('after_commands', 'swipe', {}, false);
    await m.api.eventSource.emit('after_commands', 'impersonate', {}, false);
    await m.api.eventSource.emit('after_commands', 'quiet', {}, false);
    await m.api.eventSource.emit('after_commands', 'normal', { automatic_trigger: true }, false);

    // 3) 开关关闭/模式不推进/重试/暂停等非触发原因保持静默
    for (const reason of ['plot_disabled', 'fill_mode_no_plot', 'retrying', 'takeover_paused']) {
      m.evaluatePlot.mockReturnValueOnce({ process: false, reason });
      await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    }
    expect(showToastr_ACU).not.toHaveBeenCalled();

    // 4) stale_user_message 只弹 #59 超时提示，不弹未识别发送提示
    m.evaluatePlot.mockReturnValueOnce({ process: false, reason: 'stale_user_message' });
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
      'warning', '距离本次发送已超过触发时间窗，本轮未执行剧情推进。', '剧情推进',
    );
  });
});

describe('mainInitialize_ACU CHAT_CHANGED 无活动聊天早退', () => {
  it('无效聊天名且无消息时清理运行时，并阻止后续聊天加载', async () => {
    expect(m.chatChanged).toBeTypeOf('function');
    await m.chatChanged!('');

    expect(m.resetTakeover).toHaveBeenCalledOnce();
    expect(m.dispose).toHaveBeenCalledOnce();
    expect(m.setData).toHaveBeenCalledWith(null);
    expect(m.setTables).toHaveBeenCalledWith({});
    expect(m.setMessages).toHaveBeenCalledWith([]);
    expect(m.setTotal).toHaveBeenCalledWith(0);
    expect(m.setChat).toHaveBeenCalledWith('');
    expect(m.notify).toHaveBeenCalledOnce();
    expect(m.resetScript).not.toHaveBeenCalled();
    expect(m.loadPreset).not.toHaveBeenCalled();
    expect(m.loadMessages).not.toHaveBeenCalled();
    expect(m.refresh).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.gate).toEqual({ lastUserMessageId: null, lastUserMessageText: '', lastUserMessageAt: 0, lastUserSendIntentAt: 0, userSendIntentArmed: false, lastGeneration: null, generationSeq: 0, activeGenerations: [] });
  });

  it('无效聊天名但仍有消息时不误清理运行时', async () => {
    m.api.chat = [
      { is_user: false, mes: '已有开场白' },
      { is_user: true, mes: '已有用户消息' },
      { is_user: false, mes: '已有回复' },
    ];
    await m.chatChanged!('');

    expect(m.resetTakeover).not.toHaveBeenCalled();
    expect(m.dispose).not.toHaveBeenCalled();
    expect(m.resetScript).toHaveBeenCalledWith('', { reason: 'chat_changed' });
    expect(m.loadPreset).toHaveBeenCalledOnce();
    expect(m.autoUpdate).not.toHaveBeenCalled();
  });
});

describe('mainInitialize_ACU CHAT_CHANGED 向量 flush 恢复编排', () => {
  it('missing-file 指示普通重建时按 preload→rebuild 顺序执行且不恢复旧 flush task', async () => {
    vi.useFakeTimers();
    m.api.chat = [{ mes: 'active' }];
    m.resetScript.mockImplementation(async (chatKey: string) => { m.currentChatKey = chatKey; });
    m.preload.mockResolvedValue({ success: true, skipped: true, reason: 'external_files_missing_state_cleared_rebuild_required', chunkCount: 0, chatStateCleared: true });
    m.shouldRebuild.mockReturnValue(true);
    const order: string[] = [];
    m.preload.mockImplementation(async () => { order.push('preload'); return { success: true, skipped: true, reason: 'external_files_missing_state_cleared_rebuild_required', chunkCount: 0, chatStateCleared: true }; });
    m.rebuild.mockImplementation(async () => { order.push('rebuild'); });
    m.restoreFlush.mockImplementation(async () => { order.push('restore'); return 0; });

    await m.chatChanged!('chat-a');
    await vi.advanceTimersByTimeAsync(1200);

    expect(order).toEqual(['preload', 'rebuild']);
    expect(m.restoreFlush).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('state-clear-failed 时不恢复持久化旧 flush task', async () => {
    vi.useFakeTimers();
    m.api.chat = [{ mes: 'active' }];
    m.resetScript.mockImplementation(async (chatKey: string) => { m.currentChatKey = chatKey; });
    m.preload.mockResolvedValue({ success: false, skipped: true, reason: 'external_files_missing_state_clear_save_failed', chunkCount: 0, chatStateCleared: false });

    await m.chatChanged!('chat-a');
    await vi.advanceTimersByTimeAsync(1200);

    expect(m.rebuild).not.toHaveBeenCalled();
    expect(m.restoreFlush).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('mainInitialize_ACU 聊天变更防抖', () => {
  it('删除或滑动事件仅设置聊天变更 timer，并在 trailing 窗口后执行一轮', async () => {
    vi.useFakeTimers();
    expect(m.chatMutationHandler).toBeTypeOf('function');

    await m.chatMutationHandler!({});

    expect(m.setChatMutationTimer).toHaveBeenCalledOnce();
    expect(m.refresh).not.toHaveBeenCalled();
    // T2 调度器 trailing 窗口为 1200ms（旧行为 500ms）
    await vi.advanceTimersByTimeAsync(1199);
    expect(m.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(m.refresh).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

// T5：TavernHelper.generate 钩子内发送前注入失败不得中断宿主生成（对齐 GENERATION_AFTER_COMMANDS 降级）。

async function dispatchCompletionTasks_ACU(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('mainInitialize_ACU 正文消息事件自动填表接线', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('原生末楼 Swipe 在新正文交付时把候选意图带入原有填表队列', async () => {
    m.currentChatKey = 'chat-a';
    const reply = { is_user: false, mes: 'A', swipe_id: 1, swipes: ['A'] };
    m.api.chat = [{ is_user: true, mes: '用户' }, reply];
    await m.chatMutationHandlers.get('swiped')!(1);
    expect(m.autoUpdate).not.toHaveBeenCalled();
    m.generationStarted!('swipe', {}, false);
    reply.mes = 'B';
    reply.swipes.push('B');
    let finishRegistration!: (result: string) => void;
    m.registerSwipe.mockImplementationOnce(() => new Promise(resolve => { finishRegistration = resolve; }));
    const received = m.messageReceived!(1, 'swipe');
    expect(m.registerSwipe).toHaveBeenCalledOnce();
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    finishRegistration('registered');
    await expect(received).resolves.toBe(true);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledExactlyOnceWith(undefined, expect.objectContaining({
      eventType: 'MESSAGE_RECEIVED', nativeSwipe: { index: 1, message: reply, slot: 1, previousBody: 'A' },
    }));
  });

  it.each(['GENERATION_ENDED', 'MESSAGE_SWIPED'] as const)('非流式候选槽写入后由 %s 完成登记', async event => {
    m.currentChatKey = 'chat-a';
    const reply = { is_user: false, mes: 'A', swipe_id: 1, swipes: ['A'] };
    m.api.chat = [{ is_user: true, mes: '用户' }, reply];
    await m.chatMutationHandlers.get('swiped')!(1);
    m.generationStarted!('swipe', {}, false);
    reply.mes = 'B';
    reply.swipes.push('');
    let finishRegistration!: (result: string) => void;
    m.registerSwipe.mockImplementationOnce(() => new Promise(resolve => { finishRegistration = resolve; }));

    expect(m.messageReceived!(1, 'swipe')).toBeUndefined();
    await dispatchCompletionTasks_ACU();
    expect(m.registerSwipe).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();

    reply.swipes[1] = 'B';
    const next = event === 'GENERATION_ENDED'
      ? m.generationEnded!(m.api.chat.length)
      : m.chatMutationHandlers.get('swiped')!(1);
    expect(m.registerSwipe).toHaveBeenCalledOnce();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    finishRegistration('registered');
    await next;
    await dispatchCompletionTasks_ACU();
    expect(m.registerSwipe).toHaveBeenCalledOnce();
    if (event === 'GENERATION_ENDED') expect(m.autoUpdate).toHaveBeenCalledOnce();
  });

  it.each(['MESSAGE_SWIPED', 'GENERATION_STARTED'] as const)('%s 先结算无正文的旧登记，不会悬挂后续候选', async event => {
    m.currentChatKey = 'chat-a';
    const reply = { is_user: false, mes: 'A', swipe_id: 1, swipes: ['A'] };
    m.api.chat = [{ is_user: true, mes: '用户' }, reply];
    await m.chatMutationHandlers.get('swiped')!(1);
    await m.generationStarted!('swipe', {}, false);
    reply.mes = 'B';
    reply.swipes.push('');
    expect(m.messageReceived!(1, 'swipe')).toBeUndefined();
    await dispatchCompletionTasks_ACU();
    expect(m.registerSwipe).not.toHaveBeenCalled();
    m.registerSwipe.mockResolvedValueOnce('unchanged');
    reply.swipe_id = 2;
    if (event === 'MESSAGE_SWIPED') await m.chatMutationHandlers.get('swiped')!(1);
    else {
      await m.generationStarted!('swipe', {}, false);
      await m.chatMutationHandlers.get('swiped')!(1);
    }
    expect(m.registerSwipe).toHaveBeenCalledOnce();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    reply.swipes[1] = 'B';
    await m.chatMutationHandlers.get('swiped')!(1);
    reply.mes = 'C';
    reply.swipes.push('C');
    await m.messageReceived!(1, 'swipe');
    await dispatchCompletionTasks_ACU();
    expect(m.registerSwipe).toHaveBeenCalledTimes(2);
    expect(m.autoUpdate).toHaveBeenCalledExactlyOnceWith(undefined, expect.objectContaining({
      nativeSwipe: { index: 1, message: reply, slot: 2, previousBody: 'B' },
    }));
  });

  it.each(['unchanged', 'unsupported_archive_stale', 'unsupported_checkpoint_replay'] as const)(
    '登记 %s 记录实际跳过原因，装配层只对不支持状态按原因提示', async result => {
    m.currentChatKey = 'chat-a';
    const reply = { is_user: false, mes: 'A', swipe_id: 1, swipes: ['A'] };
    m.api.chat = [{ is_user: true, mes: '用户' }, reply];
    await m.chatMutationHandlers.get('swiped')!(1);
    await m.generationStarted!('swipe', {}, false);
    reply.mes = '不应写入日志的正文';
    reply.swipes.push(reply.mes);
    m.registerSwipe.mockResolvedValueOnce(result);
    clearLogs();
    setDebugLogEnabled(true);
    await expect(m.messageReceived!(1, 'swipe')).resolves.toBe(false);
    await dispatchCompletionTasks_ACU();
    const logs = getAllLogs().map(entry => entry.message).join('\n');
    expect(logs).toContain('native_swipe_register');
    expect(logs).toContain(`"diagnosticCode":"${result}"`);
    expect(logs).not.toContain(reply.mes);
    expect(m.autoUpdate).not.toHaveBeenCalled();
    if (result === 'unchanged') expect(showToastr_ACU).not.toHaveBeenCalled();
    else expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith('info', formatNativeSwipeUnsupportedNotice_ACU(result), '数据库');
    setDebugLogEnabled(false);
  });

  describe('MESSAGE_SWIPED 切回已有候选时恢复表格版本', () => {
    const swipeBack = async () => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: 'A', swipe_id: 0, swipes: ['A', 'B'] }];
      m.forceSwipeChanged = true;
      try {
        await m.chatMutationHandlers.get('swiped')!(1);
      } finally {
        m.forceSwipeChanged = false;
      }
    };

    it('按拒绝原因提示，并把当前楼层交给恢复', async () => {
      m.restoreSwipe.mockResolvedValueOnce('unsupported_archive_stale');
      await swipeBack();
      expect(m.restoreSwipe).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        chatKey: 'chat-a', isolationKey: 'test-isolation',
      }), 1);
      expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
        'info', formatNativeSwipeUnsupportedNotice_ACU('unsupported_archive_stale'), '数据库');
      expect(vi.mocked(showToastr_ACU).mock.calls[0][1]).toContain('删除最新 AI 楼后重新生成');
    });

    it('普通异常在提示中透传原因并记录错误对象', async () => {
      const error = new Error('请先保存表格改动，再切换 Swipe。');
      m.restoreSwipe.mockRejectedValueOnce(error);
      await swipeBack();
      expect(logWarn_ACU).toHaveBeenCalledWith('[Swipe] 保存候选表格状态失败。', error);
      expect(showToastr_ACU).toHaveBeenCalledExactlyOnceWith(
        'warning', '无法切换当前 Swipe 的表格版本，已保留现有表格。原因：请先保存表格改动，再切换 Swipe。', '数据库');
    });

    it('AbortError 静默', async () => {
      m.restoreSwipe.mockRejectedValueOnce(new DOMException('Swipe 候选已变更。', 'AbortError'));
      await swipeBack();
      expect(m.restoreSwipe).toHaveBeenCalledOnce();
      expect(showToastr_ACU).not.toHaveBeenCalled();
      expect(logWarn_ACU).not.toHaveBeenCalledWith('[Swipe] 保存候选表格状态失败。', expect.anything());
    });
  });

  describe('#90 第二批：正文改写事件同步与删末楼前楼保留提示', () => {
    it('MESSAGE_EDITED 触发显式归档同步，MESSAGE_UPDATED 仅在非生成期触发被动同步', async () => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: 'B 改', swipe_id: 1, swipes: ['A', 'B 改'] }];
      m.syncSwipeBody.mockResolvedValueOnce('synced');

      await m.messageEdited!(1);
      expect(m.syncSwipeBody).toHaveBeenCalledWith(
        expect.objectContaining({ chatKey: 'chat-a', isolationKey: 'test-isolation' }),
        1,
        { trigger: 'explicit_edit' },
      );

      // 正文生成进行中时，MESSAGE_UPDATED 不触发被动同步
      m.syncSwipeBody.mockClear();
      m.gate.activeGenerations.push({ seq: 99, type: 'normal', params: {}, dryRun: false });
      try {
        await m.api.eventSource.emit('message_updated', 1);
        expect(m.syncSwipeBody).not.toHaveBeenCalled();
      } finally {
        m.gate.activeGenerations.pop();
      }

      // 空闲时 MESSAGE_UPDATED 触发被动同步
      await m.api.eventSource.emit('message_updated', 1);
      expect(m.syncSwipeBody).toHaveBeenCalledWith(
        expect.objectContaining({ chatKey: 'chat-a', isolationKey: 'test-isolation' }),
        1,
        { trigger: 'passive_update' },
      );
    });

    it('自动填表在途或排队调度期间抑制被动 MESSAGE_UPDATED，但不拦截显式 MESSAGE_EDITED', async () => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: 'B 改', swipe_id: 1, swipes: ['A', 'B 改'] }];

      // 1) isAutoUpdatingCard_ACU = true：拦截 passive_update，放行 explicit_edit
      m.isAutoUpdatingCard = true;
      await m.api.eventSource.emit('message_updated', 1);
      expect(m.syncSwipeBody).not.toHaveBeenCalled();

      await m.messageEdited!(1);
      expect(m.syncSwipeBody).toHaveBeenCalledTimes(1);
      expect(m.syncSwipeBody).toHaveBeenCalledWith(
        expect.objectContaining({ chatKey: 'chat-a', isolationKey: 'test-isolation' }),
        1,
        { trigger: 'explicit_edit' },
      );

      // 2) autoFillSchedulingPendingCount_ACU > 0：拦截 passive_update，放行 explicit_edit
      m.syncSwipeBody.mockClear();
      m.isAutoUpdatingCard = false;
      m.autoFillSchedulingPendingCount = 1;
      await m.api.eventSource.emit('message_updated', 1);
      expect(m.syncSwipeBody).not.toHaveBeenCalled();

      await m.messageEdited!(1);
      expect(m.syncSwipeBody).toHaveBeenCalledTimes(1);
      expect(m.syncSwipeBody).toHaveBeenCalledWith(
        expect.objectContaining({ chatKey: 'chat-a', isolationKey: 'test-isolation' }),
        1,
        { trigger: 'explicit_edit' },
      );

      // 3) 两个状态均清零后，passive_update 恢复正常触发
      m.syncSwipeBody.mockClear();
      m.autoFillSchedulingPendingCount = 0;
      await m.api.eventSource.emit('message_updated', 1);
      expect(m.syncSwipeBody).toHaveBeenCalledTimes(1);
      expect(m.syncSwipeBody).toHaveBeenCalledWith(
        expect.objectContaining({ chatKey: 'chat-a', isolationKey: 'test-isolation' }),
        1,
        { trigger: 'passive_update' },
      );
    });

    it('MESSAGE_DELETED 跳过已改写的更早楼层回滚时，向用户弹出清晰的 warning 提示', async () => {
      const { captureCheckpointVaultForCurrentChat_ACU, resetCheckpointVault_ACU } = await import('../../../src/service/chat/checkpoint-delete-guard');
      m.currentChatKey = 'chat-a';
      const baseTag0 = {
        _acu_storage_version: 2,
        storageFrame: { version: 2, headRevision: 'cp-0', checkpoint: { kind: 'full', reason: 'init', data: {} }, logEntries: [] },
      };
      const candidateTag0 = {
        _acu_storage_version: 2,
        storageFrame: { version: 2, headRevision: '1:b0', checkpoint: { kind: 'full', reason: 'init', data: {} }, logEntries: [{ seq: 1, operations: [] }] },
      };
      const manualTag0 = {
        _acu_storage_version: 2,
        storageFrame: { version: 2, headRevision: '2:m0', checkpoint: { kind: 'full', reason: 'init', data: {} }, logEntries: [{ seq: 2, operations: [] }] },
      };
      const tagB2 = {
        _acu_storage_version: 2,
        storageFrame: { version: 2, headRevision: '3:b2', logEntries: [{ seq: 3, operations: [] }] },
      };
      const floor0: any = { is_user: false, mes: '开场白', TavernDB_ACU_IsolatedData: { 'test-isolation': manualTag0 } };
      const reply: any = {
        is_user: false,
        mes: 'B',
        swipe_id: 1,
        swipes: ['A', 'B'],
        TavernDB_ACU_IsolatedData: { 'test-isolation': tagB2 },
        TavernDB_ACU_NativeSwipeState: {
          'test-isolation': {
            version: 2,
            activeBody: 'B',
            activeFingerprint: 'stale-fp',
            base: { 0: baseTag0, 2: null },
            entries: [
              { body: 'A', frames: { 2: tagB2 } },
              { body: 'B', frames: { 0: candidateTag0, 2: tagB2 } },
            ],
          },
        },
      };
      m.api.chat = [floor0, { is_user: true, mes: '继续' }, reply];
      captureCheckpointVaultForCurrentChat_ACU(m.api.chat);
      try {
        m.api.chat.pop();
        m.refresh.mockResolvedValueOnce({ ok: true, degraded: false, worldbookRefreshFailed: false });
        await m.chatMutationHandlers.get('deleted')!(m.api.chat.length);

        expect(floor0.TavernDB_ACU_IsolatedData['test-isolation']).toEqual(manualTag0);
        expect(showToastr_ACU).toHaveBeenCalledWith(
          'warning',
          expect.stringContaining('第 0 楼当前表格帧已不再是被删候选写入的版本'),
          '数据库',
        );
      } finally {
        resetCheckpointVault_ACU();
      }
    });
  });

  it('原生 Swipe 读取世界书时等待本轮投影，普通生成仍使用原条目', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: 'A', swipe_id: 1, swipes: ['A'] }];
    const lores = { globalLore: [{ content: 'A 的表格' }] };
    let complete!: () => void;
    m.projectSwipeWorldbook.mockImplementationOnce(async (target, _readData, assertCurrent) => {
      await new Promise<void>(resolve => { complete = resolve; });
      assertCurrent();
      target.globalLore[0] = { content: '回滚后的表格' };
    });
    await m.chatMutationHandlers.get('swiped')!(1);
    m.generationStarted!('swipe', {}, false);

    let loaded = false;
    const event = m.api.eventSource.emit('worldinfo_entries_loaded', lores).then(() => { loaded = true; });
    expect(m.projectSwipeWorldbook).toHaveBeenCalledOnce();
    expect(loaded).toBe(false);
    expect(lores.globalLore[0].content).toBe('A 的表格');
    complete();
    await event;
    expect(lores.globalLore[0].content).toBe('回滚后的表格');
    expect(m.autoUpdate).not.toHaveBeenCalled();
    m.generationStarted!('normal', {}, false);
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    expect(m.projectSwipeWorldbook).toHaveBeenCalledOnce();
  });

  it.each(['MESSAGE_DELETED', 'MESSAGE_SWIPED'] as const)('%s 作废两条自动链的旧通知，仅保留数据刷新', async eventName => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '旧正文' }];
    m.messageReceived!(1, 'normal');
    await m.api.eventSource.emit('character_message_rendered', 1, 'normal');
    m.api.chat.pop();
    await m.chatMutationHandlers.get(m.api.eventTypes[eventName])!(m.api.chat.length);
    expect(m.cancelPendingOptimization).toHaveBeenCalledOnce();
    expect(m.cancelPendingAutoFill).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1200);
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.refresh).toHaveBeenCalledOnce();
  });

  it('已派发到填表队列的通知在删楼后失效，新完成通知仍有效', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '旧正文' }];
    m.messageReceived!(1, 'normal');
    await dispatchCompletionTasks_ACU();
    const oldContext = m.autoUpdate.mock.calls[0][1];
    expect(oldContext.isCurrentEvent()).toBe(true);
    m.api.chat.pop();
    await m.chatMutationHandlers.get('deleted')!(m.api.chat.length);
    expect(oldContext.isCurrentEvent()).toBe(false);
    expect(oldContext.isCurrentChat()).toBe(true);
    m.generationStarted!('normal', {}, false);
    m.api.chat.push({ is_user: false, mes: '新正文' });
    m.messageReceived!(1, 'normal');
    m.generationEnded!(2);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledTimes(2);
    expect(m.autoUpdate.mock.calls[1][1].isCurrentEvent()).toBe(true);
  });

  it('重新生成内部删除旧回复不唤醒填表，最终消息交付后正常处理', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '旧正文' }];
    m.generationStarted!('regenerate', {}, false);
    m.api.chat.pop();
    await m.chatMutationHandlers.get('deleted')!(m.api.chat.length);
    m.api.chat.push({ is_user: false, mes: '尚未完成' });
    await m.api.eventSource.emit('character_message_rendered', 1, 'regenerate');
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    m.handleNewMessage.mockClear();
    m.api.chat[1].mes = '完整新正文';
    m.messageReceived!(1, 'regenerate');
    m.generationEnded!(2);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledOnce();
  });



  it.each(['normal', 'regenerate', 'continue', 'swipe'])('%s 开始时取消旧任务，消息交付后派发填表和优化', async type => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '正文' }];
    m.generationStarted!(type, {}, false);
    expect(m.cancelPendingOptimization).toHaveBeenCalledOnce();
    expect(m.cancelPendingAutoFill).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    m.messageReceived!(1, type);
    m.generationEnded!(2);
    await dispatchCompletionTasks_ACU();
    expect(m.handleNewMessage).toHaveBeenCalledOnce();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
  });

  it.each([
    ['quiet', {}, false], ['normal', { quiet_prompt: '后台提示' }, false],
    ['normal', {}, true], ['normal', { automatic_trigger: true }, false],
  ])('后台生成 %s/%j/dryRun=%s 不取消已完成正文的待优化任务', (type, params, dryRun) => {
    m.isQuiet.mockImplementation((value: string, options: any) => value === 'quiet' || Boolean(options?.quiet_prompt?.trim()));
    m.generationStarted!(type, params, dryRun);
    expect(m.cancelPendingOptimization).not.toHaveBeenCalled();
    expect(m.cancelPendingAutoFill).not.toHaveBeenCalled();
  });

  it('宿主停止生成时取消待执行正文优化', () => {
    m.generationStopped!();
    expect(m.cancelPendingOptimization).toHaveBeenCalledOnce();
    expect(m.cancelPendingAutoFill).toHaveBeenCalledOnce();
  });

  it.each(['GENERATION_ENDED', 'MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED'] as const)(
    '%s 已接收但未派发时重新生成并停止，旧通知不重建优化任务', async eventName => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '旧正文' }];
      if (eventName === 'GENERATION_ENDED') m.generationStarted!('normal', {}, false);
      await m.api.eventSource.emit(m.api.eventTypes[eventName], 1, 'normal');
      m.generationStarted!('regenerate', {}, false);
      m.generationStopped!();
      await dispatchCompletionTasks_ACU();
      expect(m.handleNewMessage).not.toHaveBeenCalled();
      expect(m.autoUpdate).not.toHaveBeenCalled();

      m.generationStarted!('regenerate', {}, false);
      m.messageReceived!(1, 'regenerate');
      m.generationEnded!(2);
      await dispatchCompletionTasks_ACU();
      expect(m.handleNewMessage).toHaveBeenCalledOnce();
      expect(m.autoUpdate).toHaveBeenCalledOnce();
    },
  );

  it.each(['normal', 'swipe', 'continue', 'regenerate'])(
    '%s 正文结束后再停止，晚到及重复交付不自动填表，下一轮恢复', async type => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '半截正文' }];
      m.generationStarted!(type, {}, false);
      m.generationEnded!(1);
      expect(m.gate.activeGenerations).toHaveLength(0);
      m.generationStopped!();
      m.messageReceived!(1, type);
      await dispatchCompletionTasks_ACU();
      m.messageReceived!(1, type);
      await dispatchCompletionTasks_ACU();
      expect(m.autoUpdate).not.toHaveBeenCalled();

      m.generationStarted!(type, {}, false);
      m.messageReceived!(1, type);
      m.generationEnded!(1);
      await dispatchCompletionTasks_ACU();
      expect(m.autoUpdate).toHaveBeenCalledOnce();
      expect(m.autoUpdate.mock.calls[0][1].isCurrentEvent()).toBe(true);
    },
  );

  it.each([
    ['quiet', {}, false],
    ['normal', {}, true],
    ['normal', { automatic_trigger: true }, false],
  ])('停止正文后的 %s/%j/dryRun=%s 不解除停止资格', async (type, params, dryRun) => {
    m.api.chat = [{ is_user: false, mes: '半截正文' }];
    m.generationStarted!('normal', {}, false);
    m.generationStopped!();
    m.isQuiet.mockImplementation((value: string) => value === 'quiet');
    m.generationStarted!(type, params, dryRun);
    m.generationEnded!(0);
    m.messageReceived!(0, 'normal');
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).not.toHaveBeenCalled();
  });

  it('嵌套 quiet 的停止不作废正文资格，正文自己的停止使已捕获资格失效', async () => {
    m.api.chat = [{ is_user: false, mes: '正文' }];
    m.generationStarted!('normal', {}, false);
    m.isQuiet.mockImplementation((value: string) => value === 'quiet');
    m.generationStarted!('quiet', {}, false);
    m.generationStopped!();
    m.generationEnded!(0);
    m.messageReceived!(0, 'normal');
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    const isCurrentEvent = m.autoUpdate.mock.calls[0][1].isCurrentEvent;
    m.generationStopped!();
    expect(isCurrentEvent()).toBe(false);
  });

  it.each(['MESSAGE_RECEIVED'] as const)('%s 独立唤醒检查并传递明确消息下标', async (eventName) => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '正文' }];
    m.autoUpdate.mockResolvedValue(undefined);
    const callback = m.messageReceived;

    expect(callback).toBeTypeOf('function');
    expect(callback!(1, 'normal')).toBeUndefined();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    await dispatchCompletionTasks_ACU();

    expect(m.handleNewMessage).toHaveBeenCalledWith(eventName, expect.objectContaining({
      eventMessageId: 1, eventMessageIdKind: 'index', chatKey: 'chat-a',
      isolationKey: 'test-isolation', capturedChatLength: 2, capturedAiFloorCount: 1,
    }));
    expect(m.autoUpdate).toHaveBeenCalledExactlyOnceWith(undefined, {
      eventType: eventName, messageId: 1, chatKey: 'chat-a', isolationKey: 'test-isolation',
      isCurrentChat: expect.any(Function),
      isCurrentEvent: expect.any(Function),
    });
    expect(m.consumeGeneration).not.toHaveBeenCalled();
    expect(m.consumeInternalGeneration).not.toHaveBeenCalled();
    expect(m.consumeSimulationInternalGeneration).not.toHaveBeenCalled();
    expect(m.handleSimulationCompletion).not.toHaveBeenCalled();
  });

  it.each(['normal', 'swipe', 'appendFinal', 'continue', 'first_message', 'quiet'])('正文事件的 %s 类型对填表和优化一致过滤开场白，保留后续真实回复', async (type) => {
    m.autoUpdate.mockResolvedValue(undefined);
    m.isQuiet.mockReturnValue(true);
    m.generationStarted!('normal', { quiet_prompt: '附加提示', automatic_trigger: true }, false);

    m.messageReceived!(0, type);
    await m.api.eventSource.emit('character_message_rendered', 0, type);
    await dispatchCompletionTasks_ACU();

    expect(m.handleNewMessage).toHaveBeenCalledTimes(type === 'first_message' ? 0 : 1);
    expect(m.autoUpdate).toHaveBeenCalledTimes(type === 'first_message' ? 0 : 1);
    expect(m.consumeGeneration).not.toHaveBeenCalled();

    if (type === 'first_message') {
      // 开场白过滤不建立冷却期，也不按下标永久禁用首条消息的真实续写。
      m.messageReceived!(0, 'continue');
      await m.api.eventSource.emit('character_message_rendered', 0, 'continue');
      await dispatchCompletionTasks_ACU();
      expect(m.autoUpdate).toHaveBeenCalledTimes(1);
      expect(m.handleNewMessage).toHaveBeenCalledTimes(1);
      m.generationEnded!(1);
      await dispatchCompletionTasks_ACU();
      expect(m.autoUpdate).toHaveBeenCalledTimes(1);
      expect(m.handleNewMessage).toHaveBeenCalledTimes(1);
    }
  });

  it('无消息参数仍唤醒已有兼容检查，不增加拒绝条件', async () => {
    m.messageReceived!();
    await m.api.eventSource.emit('character_message_rendered', 'unknown');
    await dispatchCompletionTasks_ACU();

    expect(m.handleNewMessage).toHaveBeenNthCalledWith(1, 'MESSAGE_RECEIVED', undefined);
    expect(m.handleNewMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['GENERATION_ENDED', 'MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED'] as const)(
    '%s 的私有接收不改变公共派发或重放信号', async eventName => {
      m.currentChatKey = 'chat-a';
      const message = Object.freeze({ is_user: false, mes: '正文' });
      m.api.chat = [message];
      const source = m.api.eventSource;
      const emit = source.emit;
      const event = m.api.eventTypes[eventName];
      if (eventName === 'GENERATION_ENDED') m.generationStarted!('normal', {}, false);
      m.autoUpdate.mockImplementationOnce(() => { throw new Error('内部填表失败'); });
      m.handleNewMessage.mockRejectedValueOnce(new Error('内部优化失败'));

      await expect(source.emit(event, 0, 'normal')).resolves.toBeUndefined();
      expect(m.publicCompletionObserver).toHaveBeenCalledExactlyOnceWith(event, 0, 'normal');
      expect(m.autoUpdate).not.toHaveBeenCalled();
      expect(m.handleNewMessage).not.toHaveBeenCalled();
      expect(source.emit).toBe(emit);
      await dispatchCompletionTasks_ACU();

      expect(m.autoUpdate).toHaveBeenCalledTimes(eventName === 'MESSAGE_RECEIVED' ? 1 : 0);
      expect(m.handleNewMessage).toHaveBeenCalledTimes(eventName === 'MESSAGE_RECEIVED' ? 1 : 0);
      expect(m.hostEmit).toHaveBeenCalledExactlyOnceWith(event, 0, 'normal');
      expect(m.publicCompletionObserver).toHaveBeenCalledOnce();
      expect(m.api.chat).toEqual([message]);
      expect(m.generate).not.toHaveBeenCalled();
      expect(m.stopGeneration).not.toHaveBeenCalled();
    },
  );

  it.each(['GENERATION_ENDED', 'MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED'] as const)(
    '%s 的后台任务不跨聊天执行', async eventName => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: false, mes: '原聊天正文' }];
      const event = m.api.eventTypes[eventName];
      await m.api.eventSource.emit(event, 0, 'normal');
      m.currentChatKey = 'chat-b';
      m.api.chat = [{ is_user: false, mes: '另一聊天正文' }];
      await dispatchCompletionTasks_ACU();

      expect(m.publicCompletionObserver).toHaveBeenCalledExactlyOnceWith(event, 0, 'normal');
      expect(m.autoUpdate).not.toHaveBeenCalled();
      expect(m.handleNewMessage).not.toHaveBeenCalled();
      expect(m.flushPlot).not.toHaveBeenCalled();
      expect(m.generate).not.toHaveBeenCalled();
    },
  );

  it('未观察到生成开始时，陈旧上下文和按钮收尾事件不触发填表或正文优化', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: '已有开场白' }];
    m.generationEnded!(1);
    await dispatchCompletionTasks_ACU();

    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
  });

  it('两次开始一次结束及后续 dryRun 不影响已交付正文的单次填表和优化', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: '用户' }, { is_user: false, mes: '完整正文' }];
    m.generationStarted!(undefined, {}, false);
    m.generationStarted!(undefined, {}, false);
    m.messageReceived!(1);
    await m.api.eventSource.emit('character_message_rendered', 1);
    m.generationEnded!(2);
    m.generationStarted!('normal', {}, true);
    await dispatchCompletionTasks_ACU();
    expect(m.gate.activeGenerations).toHaveLength(2);
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledExactlyOnceWith('MESSAGE_RECEIVED', expect.objectContaining({ eventMessageId: 1 }));
  });

  it.each(['normal', 'continue', 'regenerate', 'swipe'])('%s 的消息交付填表，生成和渲染收尾不重复唤醒', async type => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: '正文' }];
    m.generationStarted!(type, {}, false);
    m.messageReceived!(0, type);
    m.generationEnded!(1);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledOnce();

    m.generationEnded!(1);
    await m.api.eventSource.emit('character_message_rendered', 0, type);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledOnce();
  });

  it('扩展重画推演正文的 rendered 事件不触发填表、优化或下一轮推演', async () => {
    m.currentChatKey = 'chat-a';
    m.settings.independentModules!.enabled.worldSimulation = true;
    m.api.chat = [{ is_user: false, mes: '已追加推演投影的正文' }];

    await m.api.eventSource.emit('character_message_rendered', 0, 'extension');
    await dispatchCompletionTasks_ACU();

    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    expect(m.handleSimulationCompletion).not.toHaveBeenCalled();
  });

  it.each(['切换已有聊天', '新建聊天', '同名聊天重载'])('%s 不因旧生成收尾或开场白填表或优化，下一次消息交付正常触发', async action => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: '原聊天正文' }];
    const reusedChat = m.api.chat;
    m.generationStarted!('normal', {}, false);
    m.messageReceived!(0, 'normal');

    // 同名重载保留身份及数组，仍通过 CHAT_CHANGED 作废旧任务。
    if (action !== '同名聊天重载') {
      m.api.chatId = 'chat-b';
      m.api.characterId = '1';
    }
    const messages = action === '新建聊天'
      ? [{ is_user: false, mes: '新开场白' }]
      : [{ is_user: true, mes: '旧用户消息' }, { is_user: false, mes: '旧回复' }];
    reusedChat.splice(0, reusedChat.length, ...messages);
    m.generationEnded!(reusedChat.length);

    m.resetScript.mockImplementation(async (name: string) => { m.currentChatKey = name; });
    await m.chatChanged!(action === '同名聊天重载' ? 'chat-a' : 'chat-b');
    if (action === '新建聊天') {
      m.messageReceived!(0, 'first_message');
      await m.api.eventSource.emit('character_message_rendered', 0, 'first_message');
    }
    m.generationEnded!(reusedChat.length);
    await vi.advanceTimersByTimeAsync(1200);
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    expect(m.api.chat).toBe(reusedChat);

    m.generationStarted!('continue', {}, false);
    m.messageReceived!(reusedChat.length - 1, 'continue');
    m.generationEnded!(reusedChat.length);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledOnce();
  });

  it.each(['GENERATION_ENDED', 'MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED'] as const)(
    '%s 已登记任务在同名聊天重载且复用数组后失效', async eventName => {
      m.currentChatKey = 'chat-a';
      m.api.chat = [{ is_user: false, mes: '正文' }];
      m.resetScript.mockImplementation(async () => {});
      if (eventName === 'GENERATION_ENDED') m.generationStarted!('normal', {}, false);
      await m.api.eventSource.emit(m.api.eventTypes[eventName], 0, 'normal');
      await m.chatChanged!('chat-a');
      await dispatchCompletionTasks_ACU();
      expect(m.autoUpdate).not.toHaveBeenCalled();
      expect(m.handleNewMessage).not.toHaveBeenCalled();
    },
  );

  it.each(['chatId', 'characterId', 'groupId'] as const)('生成开始后宿主 %s 改变，即使数组和插件聊天名未变也不填表', async field => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: '原正文' }];
    m.messageReceived!(0, 'normal');
    m.api[field] = 'another';
    m.generationEnded!(1);
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
  });
});

describe('mainInitialize_ACU continuation internal AI event isolation', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('内部生成结束只处理归属，不创建填表或优化任务', async () => {
    const identity = { source: 'turn_instruction' as const, requestId: 'request-a', chatIdentity: 'chat-a', taskId: 'task-a', stageId: 'stage-a', revision: 1, nodeId: 'node-a', turnId: 'turn-a', attemptId: 'attempt-a' };
    m.consumeInternalGeneration.mockReturnValueOnce(identity);

    expect(m.generationStarted).toBeTypeOf('function');
    expect(m.generationEnded).toBeTypeOf('function');
    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    expect(m.bindInternalGeneration).toHaveBeenCalledWith(m.gate.generationSeq);
    expect(m.bindSimulationInternalGeneration).toHaveBeenCalledWith(m.gate.generationSeq);
    expect(m.consumeInternalGeneration).toHaveBeenCalledWith(m.gate.generationSeq);
    expect(m.consumeSimulationInternalGeneration).not.toHaveBeenCalled();
    expect(m.handleSimulationCompletion).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
  });
});

describe('mainInitialize_ACU world simulation generation isolation', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('simulation 内部生成结束不派发推演、填表或优化', async () => {
    m.consumeSimulationInternalGeneration.mockReturnValueOnce({ requestId: 'simulation-request', runId: 'run-a', role: 'world-director' });

    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    expect(m.bindSimulationInternalGeneration).toHaveBeenCalledWith(m.gate.generationSeq);
    expect(m.consumeSimulationInternalGeneration).toHaveBeenCalledWith(m.gate.generationSeq);
    expect(m.handleSimulationCompletion).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
  });

  it('缺失开关默认不派发；开启后派发，关闭后停止且不影响自动填表', async () => {
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: 'assistant', message_id: 42 }];

    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();
    expect(m.createSimulationIntent).not.toHaveBeenCalled();
    expect(m.getSimulationRuntime).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();

    m.settings.independentModules!.enabled.worldSimulation = true;
    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();
    expect(m.handleSimulationCompletion).toHaveBeenCalledTimes(1);

    m.settings.independentModules!.enabled.worldSimulation = false;
    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();
    expect(m.createSimulationIntent).toHaveBeenCalledTimes(1);
    expect(m.handleSimulationCompletion).toHaveBeenCalledTimes(1);
    expect(m.handleNewMessage).not.toHaveBeenCalled();
  });

  it('普通最终 assistant 正文构造冻结意图并派发一次格林推演', async () => {
    m.settings.independentModules!.enabled.worldSimulation = true;
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: true, mes: 'user' }, { is_user: false, mes: 'assistant', message_id: 42 }];

    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    expect(m.createSimulationIntent).toHaveBeenCalledWith(42, 'chat-a', 'test-isolation', m.gate.generationSeq);
    expect(m.handleSimulationCompletion).toHaveBeenCalledTimes(1);
    expect(m.handleSimulationCompletion).toHaveBeenCalledWith(expect.objectContaining({ eventMessageId: 42, chatKey: 'chat-a' }));
  });

  it('quiet、dryRun 与 automatic_trigger 不派发格林推演', async () => {
    m.settings.independentModules!.enabled.worldSimulation = true;
    m.currentChatKey = 'chat-a';
    m.api.chat = [{ is_user: false, mes: 'assistant', message_id: 42 }];

    m.isQuiet.mockImplementation((type: any) => type === 'quiet');
    m.generationStarted!('quiet', {}, false);
    m.generationEnded!(42);
    m.generationStarted!('normal', {}, true);
    m.generationEnded!(42);
    m.generationStarted!('normal', { automatic_trigger: true }, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    expect(m.createSimulationIntent).not.toHaveBeenCalled();
    expect(m.handleSimulationCompletion).not.toHaveBeenCalled();
    expect(m.autoUpdate).not.toHaveBeenCalled();
  });
});

describe('mainInitialize_ACU continuation host generation isolation', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('续写桥处理宿主收尾，正文消息独立启动填表和优化', async () => {
    const debug = { step: vi.fn(), finish: vi.fn() };
    const bridge = { onGenerationStarted: vi.fn(() => true), claimsGenerationEnded: vi.fn(() => true),
      onGenerationEnded: vi.fn(), captureGenerationDebug: vi.fn(() => debug) };
    m.continuationBridge = bridge;
    expect(reinitialize_ACU).not.toBeNull();
    reinitialize_ACU!();

    expect(m.getContinuationRuntime).toHaveBeenCalled();

    m.generationStarted!('normal', {}, false);
    const sequence = m.gate.generationSeq;
    m.gate.lastGeneration = { seq: sequence + 1000, type: 'normal', dryRun: false };
    await m.afterCommands!('normal', { _qrf_processed_by_hook: true }, false);
    expect(bridge.captureGenerationDebug).toHaveBeenCalledExactlyOnceWith(sequence);
    expect(debug.step).toHaveBeenCalledWith('after_commands', {
      seq: sequence, quietLike: false, dryRun: false, automatic: false,
    });
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    // 第二个参数是宽松认领开关：普通生成（非 quiet、非 dryRun、非自动触发）才允许，
    // 因为宿主的 GENERATION_STARTED 常在发送返回后的微任务里才到，严格同步配对必然错过。
    expect(bridge.onGenerationStarted).toHaveBeenCalledWith(m.gate.generationSeq, { allowOrdinaryLooseClaim: true, automaticTrigger: false, quietLike: false, dryRun: false });
    // 宿主上下文只决定续写桥的归属。
    expect(bridge.claimsGenerationEnded).toHaveBeenCalledWith(m.gate.generationSeq, { allowOrdinaryLooseClaim: true, automaticTrigger: false, quietLike: false, dryRun: false });
    expect(bridge.onGenerationEnded).toHaveBeenCalledWith(42, m.gate.generationSeq, { allowOrdinaryLooseClaim: true, automaticTrigger: false, quietLike: false, dryRun: false });
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    expect(m.flushPlot).toHaveBeenCalledOnce();
    m.api.chat = [{ is_user: false, mes: '正文' }];
    m.messageReceived!(0, 'normal');
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledOnce();
    expect(m.handleNewMessage).toHaveBeenCalledWith('MESSAGE_RECEIVED', expect.objectContaining({ eventMessageId: 0 }));
    bridge.captureGenerationDebug.mockClear();
    debug.step.mockClear();
    await m.afterCommands!('normal', { _qrf_processed_by_hook: true }, false);
    expect(bridge.captureGenerationDebug).not.toHaveBeenCalled();
    expect(debug.step).not.toHaveBeenCalled();
  });

  it('未被续写桥认领的收尾不创建填表任务，消息交付独立处理', async () => {
    const bridge = { onGenerationStarted: vi.fn(() => false), claimsGenerationEnded: vi.fn(() => false),
      onGenerationEnded: vi.fn(), captureGenerationDebug: vi.fn(() => undefined) };
    m.continuationBridge = bridge;

    expect(reinitialize_ACU).not.toBeNull();
    reinitialize_ACU!();
    m.generationStarted!('normal', {}, false);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();

    expect(bridge.onGenerationStarted).toHaveBeenCalledWith(m.gate.generationSeq, { allowOrdinaryLooseClaim: true, automaticTrigger: false, quietLike: false, dryRun: false });
    expect(bridge.claimsGenerationEnded).toHaveBeenCalledWith(m.gate.generationSeq, { allowOrdinaryLooseClaim: true, automaticTrigger: false, quietLike: false, dryRun: false });
    expect(bridge.onGenerationEnded).not.toHaveBeenCalled();
    expect(bridge.captureGenerationDebug).toHaveBeenCalledExactlyOnceWith(m.gate.generationSeq);
    expect(m.autoUpdate).not.toHaveBeenCalled();
    expect(m.handleNewMessage).not.toHaveBeenCalled();
    m.api.chat = [{ is_user: false, mes: '正文' }];
    m.messageReceived!(0, 'normal');
    await dispatchCompletionTasks_ACU();
    expect(m.autoUpdate).toHaveBeenCalledExactlyOnceWith(undefined, {
      eventType: 'MESSAGE_RECEIVED', messageId: 0, chatKey: '', isolationKey: 'test-isolation',
      isCurrentChat: expect.any(Function),
      isCurrentEvent: expect.any(Function),
    });
    expect(m.handleNewMessage).toHaveBeenCalledWith('MESSAGE_RECEIVED', expect.objectContaining({ eventMessageId: 0 }));
  });

  it('quiet、dryRun 与自动触发的生成不开放宽松认领', async () => {
    const bridge = { onGenerationStarted: vi.fn(() => false), claimsGenerationEnded: vi.fn(() => false), onGenerationEnded: vi.fn() };
    m.continuationBridge = bridge;
    reinitialize_ACU!();

    m.isQuiet.mockReturnValueOnce(true);
    m.generationStarted!('quiet', {}, false);
    m.generationStarted!('normal', {}, true);
    m.generationStarted!('normal', { automatic_trigger: true }, false);

    // 这三类生成都不是用户点发送产生的，宽松认领会把别人的生成错认成续写轮。
    for (const call of bridge.onGenerationStarted.mock.calls) expect(call[1].allowOrdinaryLooseClaim).toBe(false);
    expect(bridge.onGenerationStarted).toHaveBeenCalledTimes(3);
    m.generationEnded!(42);
    await dispatchCompletionTasks_ACU();
    expect(bridge.claimsGenerationEnded).toHaveBeenLastCalledWith(m.gate.generationSeq, { allowOrdinaryLooseClaim: false, automaticTrigger: true, quietLike: false, dryRun: false });
    expect(m.flushPlot).not.toHaveBeenCalled();
  });
});

describe('mainInitialize_ACU TavernHelper.generate 独立入口契约', () => {
  it.each([false, true])('召回异常仍可发送，剧情失败或忙碌阻断正文（解除伪装=%s）', async unmasked => {
    m.settings.plotSendDisguiseDisabled = unmasked;
    await m.chatChanged!('chat-a');
    m.shouldProcessSummary.mockReturnValue(true);
    m.processBeforeGen.mockRejectedValueOnce(new Error('召回请求失败'));
    const args = [{ user_input: 'find relic' }];
    const hostGenerate = (window as any).original_TavernHelper_generate_ACU;
    const result = await (window as any).TavernHelper.generate(...args);
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(m.orchestrate).toHaveBeenCalledOnce();
    expect(hostGenerate).toHaveBeenCalledExactlyOnceWith(...args);
    expect(result).toEqual({ handled: true, args });

    let hostCalls = hostGenerate.mock.calls.length;
    for (const action of ['passthrough', 'aborted']) {
      m.orchestrate.mockResolvedValueOnce({ action });
      await (window as any).TavernHelper.generate({ user_input: '继续发送的原文' });
      expect(hostGenerate).toHaveBeenCalledTimes(++hostCalls);
    }
    for (const result of [{ action: 'failed' }, { action: 'skipped' }, { action: 'loop_retry' }, { action: 'busy' },
      { action: 'failed', blocked: true }, { action: 'failed', apiRetriesExhausted: true }, { action: 'aborted', manual: true }]) {
      m.orchestrate.mockResolvedValueOnce(result);
      await (window as any).TavernHelper.generate({ user_input: '取消轮原文' });
      expect(hostGenerate).toHaveBeenCalledTimes(hostCalls);
    }
    m.orchestrate.mockResolvedValueOnce({ action: 'planned', finalMessage: '最终提示词', writeBack: { target: 'user_input', value: '最终提示词' } });
    const options = { user_input: '原文', injects: [{ content: '保留的附加提示' }] };
    await (window as any).TavernHelper.generate(options);
    expect(hostGenerate).toHaveBeenCalledTimes(hostCalls + 1);
    expect(options.user_input).toBe('最终提示词');
    expect(options.injects[0].content).toBe('保留的附加提示');
    expect(m.markIntercept).toHaveBeenCalledWith('最终提示词');
    expect(m.generate).not.toHaveBeenCalled();
  });
});


// 钩子由 mainInitialize_ACU 在 beforeAll 时安装（window.TavernHelper 已就绪）。
describe('发送前处理楼层生命周期', () => {
  it.each([false, true])('同步input改写675→673后宿主保存完整最终指令（解除伪装=%s）', async unmasked => {
    m.shouldProcessPlot.mockReturnValue(true);
    m.settings.plotSendDisguiseDisabled = unmasked;
    const hostInput = await vi.importActual<typeof import('../../../src/shared/host-input')>('../../../src/shared/host-input');
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    const input = document.querySelector<HTMLTextAreaElement>('#send_textarea')!;
    m.input = input.value = '本轮原输入';
    m.getInput.mockImplementation(() => input.value);
    m.setInput.mockImplementation((text: string, reportFailure?: HostInputWriteFailureReporter_ACU, options?: HostInputWriteOptions_ACU) => {
      const written = hostInput.setSendTextareaValue_ACU(text, reportFailure, options);
      m.input = input.value;
      return written;
    });
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    const finalMessage = `<plot>${'x'.repeat(662)}</plot>`;
    const rewrittenLengths: number[] = [];
    const onInput = () => {
      if (input.value === finalMessage) {
        input.value = input.value.slice(0, -2);
        rewrittenLengths.push(input.value.length);
      }
    };
    input.addEventListener('input', onInput);
    const previous = { is_user: false, mes: '历史回复' };
    m.api.chat = [previous];
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage });
    const params: any = {};
    try {
      await m.api.eventSource.emit('after_commands', 'normal', params, false);
      const user = { is_user: true, mes: input.value, name: '用户' };
      m.input = input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      m.api.chat.push(user);
      await m.saveChat();
      await m.api.eventSource.emit('message_sent', 1);
      m.api.addOneMessage(user);
      await m.api.eventSource.emit('user_message_rendered', 1);
      expect(rewrittenLengths).toEqual([673]);
      expect(params.prompt).toBe(finalMessage);
      expect(user.mes).toBe(finalMessage);
      expect(m.persistedChat).toEqual([previous, user]);
      expect(m.generate).not.toHaveBeenCalled();
      expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
      const { logError_ACU } = await import('../../../src/shared/utils');
      expect(logError_ACU).not.toHaveBeenCalled();
    } finally {
      input.removeEventListener('input', onInput);
    }
  });

  it.each([false, true])('发送等待与成功路径遵循伪装开关（解除伪装=%s）', async unmasked => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    m.shouldProcessSummary.mockReturnValue(true);
    m.settings.plotSendDisguiseDisabled = unmasked;
    const bridge = {
      prepareHostGenerationRedirect: vi.fn(),
      onGenerationStarted: vi.fn(() => true),
    };
    m.continuationBridge = bridge;
    m.generationStarted!('normal', {}, false);
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    const previous = { is_user: false, mes: '历史回复' };
    m.api.chat = [previous];
    m.input = '本轮原输入';
    let complete!: (result: any) => void;
    let started!: () => void;
    const planningStarted = new Promise<void>(resolve => { started = resolve; });
    m.strategy2.mockImplementationOnce(() => {
      started();
      return new Promise(resolve => { complete = resolve; });
    });
    const params: any = {};
    const consume = vi.fn();
    const request = (async () => {
      await m.api.eventSource.emit('after_commands', 'normal', params, false);
      const user = { is_user: true, mes: m.input, name: '用户' };
      m.input = '';
      m.api.chat.push(user);
      await m.saveChat();
      await m.api.eventSource.emit('message_sent', 1);
      m.api.addOneMessage(user);
      await m.api.eventSource.emit('user_message_rendered', 1);
      consume(user.mes);
    })();
    await planningStarted;
    expect(consume).not.toHaveBeenCalled();
    expect(m.api.chat).toEqual([previous]);
    expect(m.api.addOneMessage).not.toHaveBeenCalled();
    expect(m.saveChat).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    if (unmasked) {
      expect(m.input).toBe('本轮原输入');
      expect(m.beginDisguise).not.toHaveBeenCalled();
      expect(document.body.dataset.generating).toBeUndefined();
      expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
    } else {
      expect(m.input).toBe('');
      expect(m.beginDisguise).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userInput: '本轮原输入' }));
      expect(document.querySelectorAll('#chat [data-acu-virtual-floor]')).toHaveLength(2);
      expect(document.querySelector('#chat [data-acu-virtual-floor][is_user="true"] .mes_text')?.textContent).toBe('本轮原输入');
      expect(document.querySelectorAll('#chat [mesid]')).toHaveLength(0);
      const ai = document.querySelector<HTMLElement>('#chat [data-acu-virtual-floor][is_user="false"]')!;
      expect(ai.dataset.reasoningState).toBe('thinking');
      expect(ai.querySelector('.mes_reasoning_details')?.getAttribute('data-state')).toBe('thinking');
      expect(ai.querySelector('.mes_reasoning_header_title')?.textContent).toBe('Thinking...');
      expect(document.body.dataset.generating).toBe('true');
      expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('flex');
    }
    complete({ action: 'planned', finalMessage: '最终剧情正文' });
    await request;
    expect(params.prompt).toBe('最终剧情正文');
    expect(consume).toHaveBeenCalledExactlyOnceWith('最终剧情正文');
    expect(m.persistedChat).toEqual([previous, { is_user: true, mes: '最终剧情正文', name: '用户' }]);
    expect(m.api.addOneMessage).toHaveBeenCalledOnce();
    expect(m.strategy1).not.toHaveBeenCalled();
    expect(m.strategy2).toHaveBeenCalledOnce();
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(bridge.prepareHostGenerationRedirect).toHaveBeenCalledOnce();
    expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
    expect(m.hostEmit).not.toHaveBeenCalledWith('generation_ended', expect.anything());
    await vi.advanceTimersByTimeAsync(0);
    expect(m.generate).not.toHaveBeenCalled();
  });

  it.each([false, true])('任务失败按发送契约处理，手动终止与成功通知遵循伪装开关（解除伪装=%s）', async unmasked => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    m.settings.plotSendDisguiseDisabled = unmasked;
    const bridge = { prepareHostGenerationRedirect: vi.fn(), onGenerationStarted: vi.fn(() => true) };
    m.continuationBridge = bridge;
    m.generationStarted!('normal', {}, false);
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    const previous = { is_user: false, mes: '历史回复' };
    m.api.chat = [previous];
    const stopResults = [{ action: 'failed', apiRetriesExhausted: true }, { action: 'failed', blocked: true }, { action: 'aborted', manual: true }];
    for (const result of stopResults) {
      m.input = '失败轮原输入';
      m.strategy2.mockResolvedValueOnce(result);
      const request = m.api.eventSource.emit('after_commands', 'normal', {}, false);
      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(m.stopGeneration).not.toHaveBeenCalled();
      expect(m.api.chat).toEqual([previous]);
      expect(document.querySelector('#chat .mes[mesid="1"]')).toBeNull();
      expect(document.querySelector('#chat .acu-plot-pending-mes')).toBeNull();
      expect(document.body.dataset.generating).toBeUndefined();
      expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
      expect(m.input).toBe('失败轮原输入');
    }
    expect(m.api.addOneMessage).not.toHaveBeenCalled();
    expect(m.saveChat).not.toHaveBeenCalled();
    expect(m.strategy2).toHaveBeenCalledTimes(stopResults.length);
    expect(bridge.prepareHostGenerationRedirect).toHaveBeenCalledTimes(stopResults.length);
    // 已有用户楼沿同一写回路径保存与刷新；保存失败仍允许原请求继续。
    const user = { is_user: true, mes: '任务后保存失败原输入' };
    m.api.chat.push(user);
    m.api.addOneMessage(user);
    m.input = '';
    m.strategy1.mockResolvedValueOnce({ action: 'planned', finalMessage: '任务已完成的提示词', originalMessage: user.mes });
    m.saveChat.mockRejectedValueOnce(new Error('保存失败'));
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.strategy1).toHaveBeenCalledOnce();
    expect(m.api.chat[0]).toBe(previous);
    expect(m.api.chat[1]).toBe(user);
    expect(user.mes).toBe('任务已完成的提示词');
    expect(m.api.chat).toHaveLength(2);
    expect(m.api.updateMessageBlock).toHaveBeenCalledExactlyOnceWith(1, user, { rerenderMessage: true });
    expect(document.querySelector('#chat .mes[mesid="1"] .mes_text')?.textContent).toBe('任务已完成的提示词');
    expect(m.strategy1).toHaveBeenLastCalledWith(user, 1, expect.any(Function));
    expect(m.strategy2).toHaveBeenCalledTimes(stopResults.length);
    expect(m.input).toBe('');
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.generate).not.toHaveBeenCalled();
    if (unmasked) {
      const deleteLastMessage = m.api.deleteLastMessage;
      const remove = vi.fn(async () => { m.api.chat.pop(); });
      m.api.deleteLastMessage = remove;
      delete (user as any)._plot_processed;
      m.strategy1.mockImplementationOnce(async () => {
        m.input = '等待中的草稿';
        return {
          action: 'aborted', manual: true, originalMessage: user.mes, restoreText: '恢复的输入',
        };
      });
      m.input = '';
      try {
        await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
        expect(m.stopGeneration).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(m.api.chat).toEqual([previous, user]);
        expect(m.input).toBe('等待中的草稿');
        expect(m.strategy2).toHaveBeenCalledTimes(stopResults.length);
        expect(m.beginDisguise).not.toHaveBeenCalled();
        expect(m.generate).not.toHaveBeenCalled();
      } finally {
        m.api.deleteLastMessage = deleteLastMessage;
      }
    }
  });

  it('仅交火召回恢复缓存原文，召回失败仍沿原请求继续正文', async () => {
    vi.useFakeTimers();
    m.shouldProcessSummary.mockReturnValue(true);
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    m.input = '召回原输入';
    m.processBeforeGen.mockImplementationOnce(async () => {
      expect(m.input).toBe('');
      expect(m.api.chat).toHaveLength(0);
      expect(document.querySelectorAll('#chat [data-acu-virtual-floor]')).toHaveLength(2);
      return { success: true };
    });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.api.chat).toHaveLength(0);
    expect(document.querySelector('#chat .acu-plot-pending-mes')).toBeNull();
    expect(m.input).toBe('召回原输入');
    expect(m.strategy1).not.toHaveBeenCalled();
    expect(m.strategy2).not.toHaveBeenCalled();
    m.input = '失败召回原输入';
    m.processBeforeGen.mockResolvedValueOnce({ success: false, reason: 'request_failed' });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.api.chat).toHaveLength(0);
    expect(m.input).toBe('失败召回原输入');
    expect(m.api.addOneMessage).not.toHaveBeenCalled();
    expect(m.saveChat).not.toHaveBeenCalled();
    expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.generate).not.toHaveBeenCalled();
  });

  it('召回后返回 busy 清理虚拟展示，保留其他规划与新草稿且不发送', async () => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    m.shouldProcessSummary.mockReturnValue(true);
    m.input = '本轮输入';
    let complete!: (result: any) => void;
    let started!: () => void;
    const recallStarted = new Promise<void>(resolve => { started = resolve; });
    m.processBeforeGen.mockImplementationOnce(() => {
      started();
      return new Promise(resolve => { complete = resolve; });
    });
    const consume = vi.fn();
    const request = (async () => {
      await m.api.eventSource.emit('after_commands', 'normal', {}, false);
      consume();
    })();
    const redirected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await recallStarted;
    expect(m.api.chat).toHaveLength(0);
    m.processingPlot = true;
    m.input = '其他请求的草稿';
    m.strategy2.mockResolvedValueOnce({ action: 'busy' });
    complete({ success: true });
    await redirected;
    expect(consume).not.toHaveBeenCalled();
    expect(m.api.chat).toHaveLength(0);
    expect(m.input).toBe('其他请求的草稿');
    expect(m.stopGeneration).not.toHaveBeenCalled();
    expect(m.processingPlot).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(m.generate).not.toHaveBeenCalled();
  });

  it.each(['existing', 'pending'])('无需规划继续，忙碌与失败阻断且保留既有楼层和新草稿（%s）', async path => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    const layer = { is_user: true, mes: '已有用户正文' };
    m.api.chat = [layer];
    m.input = path === 'pending' ? '待发送输入' : '';
    for (const action of ['busy', 'no_match', 'skipped', 'loop_retry', 'failed']) {
      m.input = path === 'pending' ? '待发送输入' : '';
      (path === 'pending' ? m.strategy2 : m.strategy1).mockImplementationOnce(async () => {
        m.input = '其他请求的草稿';
        return { action };
      });
      const userCount = m.api.chat.length;
      const request = m.api.eventSource.emit('after_commands', 'normal', {}, false);
      if (action === 'no_match') await expect(request).resolves.toBeUndefined();
      else await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(m.api.chat[0]).toBe(layer);
      expect(m.api.chat).toHaveLength(userCount);
      expect(layer.mes).toBe('已有用户正文');
      expect(m.input).toBe('其他请求的草稿');
      expect(m.stopGeneration).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(m.generate).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'rejected'], [false, 'exception'],
    [true, 'rejected'], [true, 'exception'],
  ])('规划成功但交接%s/%s失败时停发、清理等待展示且诊断不含正文', async (unmasked, failure) => {
    m.shouldProcessPlot.mockReturnValue(true);
    m.settings.plotSendDisguiseDisabled = unmasked as boolean;
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    m.input = '本轮原输入';
    const finalMessage = '不可进入日志的最终正文';
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage });
    const inputWriteFailure = {
      reason: 'input_changed_value' as const, phase: 'verify' as const, access: 'native' as const,
      expectedLength: finalMessage.length, assignedLength: finalMessage.length, actualLength: 0,
    };
    m.setInput.mockImplementation((text: string, reportFailure?: HostInputWriteFailureReporter_ACU) => {
      if (text === finalMessage) {
        if (failure === 'exception') throw new TypeError(`敏感载荷：${finalMessage}`);
        reportFailure?.(inputWriteFailure);
        return false;
      }
      m.input = text;
      return true;
    });
    const consume = vi.fn();
    const request = (async () => {
      await m.api.eventSource.emit('after_commands', 'normal', {}, false);
      consume(m.input);
    })();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(consume).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.input).toBe('本轮原输入');
    expect(m.api.chat).toHaveLength(0);
    expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
    expect(document.body.dataset.generating).toBeUndefined();
    const { logError_ACU } = await import('../../../src/shared/utils');
    expect(logError_ACU).toHaveBeenCalledExactlyOnceWith('[剧情推进] 发送前处理失败:', {
      phase: 'input_writeback', inputPath: 'pending_input', needsPlan: true,
      disguised: !unmasked, errorType: failure === 'exception' ? 'TypeError' : 'Error',
      ...(failure === 'rejected' ? { inputWriteFailure } : {}),
    });
    expect(JSON.stringify(vi.mocked(logError_ACU).mock.calls)).not.toContain(finalMessage);
    expect(JSON.stringify(vi.mocked(logError_ACU).mock.calls)).not.toContain('敏感载荷');
    const { showToastr_ACU } = await import('../../../src/presentation/theme/toast');
    expect(showToastr_ACU).toHaveBeenCalledWith('error', '剧情最终指令未能写入输入框，正文发送已停止。', '剧情推进');
  });

  it.each(['textarea', 'floor'])('伪装建不起来（%s）时按解除伪装继续：原文留在输入框，规划照常沿原请求发送', async failure => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    const template = document.querySelector('#message_template .mes')!;
    const brokenTemplate = vi.spyOn(template, 'cloneNode');
    if (failure === 'textarea') {
      m.setInput.mockImplementation((text: string) => {
        if (!text) return false;
        m.input = text;
        return true;
      });
    } else {
      brokenTemplate.mockImplementation(() => { throw new Error('模板损坏'); });
    }
    try {
      m.api.chat = [{ is_user: false, mes: '历史回复' }];
      m.input = '本轮原输入';
      let complete!: (result: any) => void;
      let started!: () => void;
      const planningStarted = new Promise<void>(resolve => { started = resolve; });
      m.strategy2.mockImplementationOnce(() => {
        started();
        return new Promise(resolve => { complete = resolve; });
      });
      const params: any = {};
      const consume = vi.fn();
      const request = (async () => {
        await m.api.eventSource.emit('after_commands', 'normal', params, false);
        consume(m.input);
      })();
      await planningStarted;
      expect(m.beginDisguise).toHaveBeenCalledOnce();
      expect(m.input).toBe('本轮原输入');
      expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
      expect(document.body.dataset.generating).toBeUndefined();
      expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
      complete({ action: 'planned', finalMessage: '最终剧情正文' });
      await request;
      expect(params.prompt).toBe('最终剧情正文');
      expect(consume).toHaveBeenCalledExactlyOnceWith('最终剧情正文');
    } finally {
      brokenTemplate.mockRestore();
    }
  });

  it.each(['recall', 'planning'])('伪装露出的停止键等同「终止」（%s 中点击）：停发、还原原文，迟到的规划结果不发送', async phase => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    m.shouldProcessSummary.mockReturnValue(phase === 'recall');
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '停止轮原输入';
    let complete!: (result: any) => void;
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; });
    const hold = () => {
      started();
      return new Promise(resolve => { complete = resolve; });
    };
    if (phase === 'recall') m.processBeforeGen.mockImplementationOnce(hold);
    else m.strategy2.mockImplementationOnce(hold);
    const params: any = {};
    const consume = vi.fn();
    const request = (async () => {
      await m.api.eventSource.emit('after_commands', 'normal', params, false);
      consume();
    })();
    const stopped = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await waiting;
    expect(m.input).toBe('');
    document.querySelector<HTMLElement>('#mes_stop')!.click();
    expect(m.abortPlanning).toHaveBeenCalledOnce();
    complete(phase === 'recall' ? { success: true } : { action: 'planned', finalMessage: '迟到的提示词' });
    await stopped;
    expect(consume).not.toHaveBeenCalled();
    expect(params.prompt).toBeUndefined();
    expect(m.input).toBe('停止轮原输入');
    expect(m.api.chat).toHaveLength(1);
    expect(m.strategy2).toHaveBeenCalledTimes(phase === 'recall' ? 0 : 1);
    expect(m.clearPendingPlot).toHaveBeenCalledTimes(phase === 'recall' ? 0 : 1);
    expect(document.querySelector('#chat [data-acu-virtual-floor]')).toBeNull();
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
  });

  it('伪装期间写的草稿不顶替本轮消息：无需规划时宿主读到原文，读走后草稿放回', async () => {
    vi.useFakeTimers();
    m.shouldProcessPlot.mockReturnValue(true);
    const pendingUi = await vi.importActual<typeof import('../../../src/presentation/components/plot-pending-disguise')>('../../../src/presentation/components/plot-pending-disguise');
    m.beginDisguise.mockImplementation(pendingUi.beginPlotSendDisguise_ACU);
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '本轮原输入';
    m.strategy2.mockImplementationOnce(async () => {
      expect(m.input).toBe('');
      m.input = '下一轮草稿';
      return { action: 'skip' };
    });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.input).toBe('本轮原输入');
    expect(m.clearPendingPlot).not.toHaveBeenCalled();
    // 宿主读走发送框时清空并派发 input。
    m.input = '';
    document.querySelector('#send_textarea')!.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(m.input).toBe('下一轮草稿');
  });

});

describe('向量模式宿主普通发送', () => {
  beforeEach(() => {
    m.vectorPlan = { kind: 'vector' };
    m.shouldProcessSummary.mockReturnValue(true);
    m.shouldProcessPlot.mockReturnValue(false);
  });

  async function hostSend(consume: () => void, params: any = {}, lores = { globalLore: [] as any[], characterLore: [] as any[], chatLore: [] as any[], personaLore: [] as any[] }) {
    await m.api.eventSource.emit('after_commands', 'normal', params, false);
    const text = m.input;
    m.input = '';
    if (text) {
      const message = { is_user: true, mes: text, name: '用户' };
      m.api.chat.push(message);
      await m.saveChat();
      const index = m.api.chat.length - 1;
      await m.api.eventSource.emit('message_sent', index);
      m.api.addOneMessage(message);
      await m.api.eventSource.emit('user_message_rendered', index);
    }
    // 世界书加载层会吞掉异常，正文请求边界仍必须阻断取消。
    try { await m.api.eventSource.emit('worldinfo_entries_loaded', lores); } catch { /* 宿主返回空世界书 */ }
    await m.api.eventSource.emit('generate_after_data', {}, false);
    consume();
  }

  function holdRecall() {
    let complete!: (result: any) => void;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    m.processBeforeGen.mockImplementationOnce(() => {
      started();
      return new Promise(resolve => { complete = resolve; });
    });
    return { ready, complete: (result: any) => complete(result) };
  }

  it.each([false, true])('宿主保存唯一用户楼后等待召回，不发送等待中新草稿（解除伪装=%s）', async unmasked => {
    m.settings.plotSendDisguiseDisabled = unmasked;
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '本轮输入';
    const recall = holdRecall();
    const consume = vi.fn();
    const request = hostSend(consume);
    await recall.ready;
    expect(m.persistedChat).toEqual([{ is_user: false, mes: '历史回复' }, { is_user: true, mes: '本轮输入', name: '用户' }]);
    expect(m.api.chat).toHaveLength(2);
    expect(m.api.addOneMessage).toHaveBeenCalledOnce();
    expect(m.beginDisguise).not.toHaveBeenCalled();
    expect(m.setInput).not.toHaveBeenCalled();
    expect(m.processBeforeGen.mock.calls[0][0]).toMatchObject({ userInput: '本轮输入', source: 'user_message_rendered' });
    expect(document.body.dataset.generating).toBe('true');
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('flex');
    expect(consume).not.toHaveBeenCalled();
    m.input = '下一轮草稿';
    recall.complete({ success: true, injectedCount: 2 });
    await request;
    expect(consume).toHaveBeenCalledOnce();
    expect(m.input).toBe('下一轮草稿');
    expect(m.api.chat).toHaveLength(2);
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.strategy1).not.toHaveBeenCalled();
    expect(m.strategy2).not.toHaveBeenCalled();
    expect(m.hostEmit).not.toHaveBeenCalledWith('deleted', expect.anything());
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
  });

  it.each([
    ['new', 'failure'], ['new', 'exception'], ['existing', 'failure'], ['existing', 'exception'],
  ])('%s 用户楼召回%s时报错并停止正文，保留楼层与新草稿', async (path, outcome) => {
    const user = { is_user: true, mes: '已有用户正文' };
    m.api.chat = path === 'existing' ? [user] : [];
    m.input = path === 'existing' ? '' : '失败时也保存';
    if (path === 'existing') await m.saveChat();
    m.processBeforeGen.mockImplementationOnce(async () => {
      m.input = '下一轮草稿';
      if (outcome === 'exception') throw new Error('召回失败');
      return { success: false, reason: 'embedding_failed' };
    });
    const consume = vi.fn();
    await expect(hostSend(consume)).rejects.toMatchObject({ name: 'AbortError' });
    expect(consume).not.toHaveBeenCalled();
    expect(m.persistedChat).toEqual(path === 'existing' ? [user] : [{ is_user: true, mes: '失败时也保存', name: '用户' }]);
    expect(m.api.chat).toEqual(m.persistedChat);
    expect(m.input).toBe('下一轮草稿');
    expect(m.processBeforeGen.mock.calls[0][0].signal.aborted).toBe(true);
    const { showToastr_ACU } = await import('../../../src/presentation/theme/toast');
    expect(showToastr_ACU).toHaveBeenCalledWith('error', '纪要召回失败，本次生成已停止。', '向量表格');
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.beginDisguise).not.toHaveBeenCalled();
    expect(m.hostEmit).not.toHaveBeenCalledWith('deleted', expect.anything());
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
    // 宿主 Generate 无 try/finally：取消从 emit 外层传播后由下一任务解锁 is_send_press，且不经 stopGeneration。
    expect(m.activateSendButtons).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(m.activateSendButtons).toHaveBeenCalledTimes(1);
    expect(m.stopGeneration).not.toHaveBeenCalled();
  });

  it('取消后下一任务前已有新生成开始时不解锁宿主', async () => {
    m.api.chat = [];
    m.input = '取消轮';
    m.processBeforeGen.mockImplementationOnce(async () => ({ success: false, reason: 'embedding_failed' }));
    try {
      await m.generationStarted!('normal', {}, false);
      const request = hostSend(vi.fn());
      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      // 抛错时已记下正文身份；宿主随后开始的新正文不能被这次延迟解锁放开。
      await m.generationStarted!('normal', {}, false);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(m.activateSendButtons).not.toHaveBeenCalled();
      expect(m.stopGeneration).not.toHaveBeenCalled();
    } finally {
      m.gate.activeGenerations.length = 0;
    }
  });

  it('取消后解锁时按序号丢弃被取消生成的上下文，不误删其他在途上下文', async () => {
    m.api.chat = [];
    m.input = '取消轮';
    m.processBeforeGen.mockImplementationOnce(async () => ({ success: false, reason: 'embedding_failed' }));
    const background = { seq: -1, type: 'quiet', params: {}, dryRun: false };
    m.gate.activeGenerations.length = 0;
    m.gate.activeGenerations.push(background);
    try {
      // 模拟宿主 GENERATION_STARTED 记录本次正文生成。
      await m.generationStarted!('normal', {}, false);
      const cancelled = m.gate.lastGeneration;
      expect(cancelled.seq).toBe(m.gate.generationSeq);
      await expect(hostSend(vi.fn())).rejects.toMatchObject({ name: 'AbortError' });
      // 宿主不派发 ENDED/STOPPED；解锁前上下文仍在。
      expect(m.gate.activeGenerations).toContain(cancelled);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(m.activateSendButtons).toHaveBeenCalledTimes(1);
      expect(m.gate.activeGenerations.some((context: any) => context.seq === cancelled.seq)).toBe(false);
      expect(m.gate.activeGenerations).toEqual([background]);
    } finally {
      m.gate.activeGenerations.length = 0;
    }
  });

  it.each(['stop', 'signal', 'chat'])('召回等待中%s立即阻断正文，迟到结果不能续发', async cause => {
    m.input = '停止轮';
    const recall = holdRecall();
    const consume = vi.fn();
    const controller = new AbortController();
    const request = hostSend(consume, { signal: controller.signal });
    const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await recall.ready;
    const options = m.processBeforeGen.mock.calls[0][0];
    m.input = '保留草稿';
    if (cause === 'stop') await m.api.eventSource.emit('generation_stopped');
    else if (cause === 'signal') controller.abort();
    else {
      m.api.chat = [{ is_user: false, mes: '新聊天' }];
      await m.api.eventSource.emit('chat', 'chat-b');
    }
    await rejected;
    expect(options.signal.aborted).toBe(true);
    expect(() => options.assertActive()).toThrow();
    recall.complete({ success: true, injectedCount: 4 });
    await Promise.resolve();
    expect(consume).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.input).toBe('保留草稿');
    expect(document.body.dataset.generating).toBeUndefined();
    expect(document.querySelector<HTMLElement>('#mes_stop')!.style.display).toBe('none');
  });

  it('已有用户楼在输入消费后召回，草稿保留且本轮蓝灯按世界书和 uid 同步', async () => {
    const user = { is_user: true, mes: '已有用户正文' };
    m.api.chat = [user];
    const lores = {
      globalLore: [{ world: 'book', uid: 1, constant: false }, { world: 'other', uid: 1, constant: false }],
      characterLore: [{ world: 'book', uid: 2, constant: true }, { world: 'book', uid: 3, constant: true }],
      chatLore: [] as any[], personaLore: [] as any[],
    };
    const recall = holdRecall();
    const consume = vi.fn();
    const request = hostSend(consume, {}, lores);
    await recall.ready;
    const options = m.processBeforeGen.mock.calls[0][0];
    expect(options).toMatchObject({ userInput: '已有用户正文', source: 'worldinfo_entries_loaded' });
    expect(m.input).toBe('');
    m.input = '召回期间的新草稿';
    options.onVectorTableEntriesApplied('book', [{ uid: 1, type: 'constant' }, { uid: 2, type: 'keyword' }]);
    recall.complete({ success: true, injectedCount: 1 });
    await request;
    expect(consume).toHaveBeenCalledOnce();
    expect(m.api.chat).toEqual([user]);
    expect(m.api.addOneMessage).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.setInput).not.toHaveBeenCalled();
    expect(m.input).toBe('召回期间的新草稿');
    expect(lores.globalLore.map(entry => entry.constant)).toEqual([true, false]);
    expect(lores.characterLore.map(entry => entry.constant)).toEqual([false, true]);
  });

  it.each(['stop', 'signal', 'chat'])('召回结束到正文请求之间的 %s 仍阻断正文', async cause => {
    const controller = new AbortController();
    m.api.chat = [{ is_user: true, mes: '已有正文' }];
    await m.api.eventSource.emit('after_commands', 'normal', { signal: controller.signal }, false);
    // 与宿主一致，先读取并清空输入框，再加载世界书。
    m.input = '';
    await m.api.eventSource.emit('worldinfo_entries_loaded', { globalLore: [], characterLore: [], chatLore: [], personaLore: [] });
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    m.input = '正文装配期间草稿';
    if (cause === 'stop') await m.api.eventSource.emit('generation_stopped');
    else if (cause === 'signal') controller.abort();
    else {
      m.api.chat = [{ is_user: false, mes: '新聊天' }];
      await m.api.eventSource.emit('chat', 'chat-b');
    }
    const consume = vi.fn();
    const request = (async () => {
      await m.api.eventSource.emit('generate_after_data', {}, false);
      consume();
    })();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(consume).not.toHaveBeenCalled();
    expect(m.input).toBe('正文装配期间草稿');
    expect(m.generate).not.toHaveBeenCalled();
  });

  it('已有用户楼复用原楼，停止仍在外层阻断', async () => {
    const user = { is_user: true, mes: '已有用户楼' };
    m.api.chat = [user];
    const recall = holdRecall();
    const consume = vi.fn();
    const request = hostSend(consume);
    const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await recall.ready;
    await m.api.eventSource.emit('generation_stopped');
    await rejected;
    recall.complete({ success: true });
    expect(m.api.chat).toEqual([user]);
    expect(m.api.addOneMessage).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });
  it('用户入楼前停止仍阻断迟到入楼，并允许下一次普通发送', async () => {
    m.input = '入楼前停止';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    expect(m.processBeforeGen).not.toHaveBeenCalled();
    await m.api.eventSource.emit('generation_stopped');
    const user = { is_user: true, mes: '入楼前停止' };
    m.api.chat.push(user);
    await expect(m.api.eventSource.emit('user_message_rendered', 0)).rejects.toMatchObject({ name: 'AbortError' });
    expect(m.processBeforeGen).not.toHaveBeenCalled();
    m.input = '重试输入';
    const consume = vi.fn();
    await hostSend(consume);
    expect(consume).toHaveBeenCalledOnce();
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(m.api.chat[0]).toBe(user);
    expect(m.api.chat).toHaveLength(2);
  });

  it('入楼前停止且宿主不再派发入楼事件，下一次发送不被旧租约卡住', async () => {
    m.input = '未入楼';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    await m.api.eventSource.emit('generation_stopped');
    expect(document.body.dataset.generating).toBeUndefined();
    m.input = '新的发送';
    const consume = vi.fn();
    await hostSend(consume);
    expect(consume).toHaveBeenCalledOnce();
    expect(m.persistedChat).toEqual([{ is_user: true, mes: '新的发送', name: '用户' }]);
    expect(m.generate).not.toHaveBeenCalled();
  });

  it('召回结果刚返回时停止仍阻断本轮正文', async () => {
    m.input = '完成交界停止';
    const recall = holdRecall();
    const consume = vi.fn();
    const request = hostSend(consume);
    const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await recall.ready;
    recall.complete({ success: true });
    await m.api.eventSource.emit('generation_stopped');
    await rejected;
    expect(consume).not.toHaveBeenCalled();
    expect(m.api.chat).toHaveLength(1);
  });

  // TT chatSurface 用安装前绑定的 emit 副本派发 USER_MESSAGE_RENDERED，绕过插件的 emit 包裹。
  async function boundCopySend(consume: () => void) {
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    const text = m.input;
    m.input = '';
    const message = { is_user: true, mes: text, name: '用户' };
    m.api.chat.push(message);
    await m.saveChat();
    const index = m.api.chat.length - 1;
    await m.api.eventSource.emit('message_sent', index);
    m.api.addOneMessage(message);
    await m.hostEmit('user_message_rendered', index);
    try { await m.api.eventSource.emit('worldinfo_entries_loaded', { globalLore: [], characterLore: [], chatLore: [], personaLore: [] }); } catch { /* 宿主返回空世界书 */ }
    await m.api.eventSource.emit('generate_after_data', {}, false);
    consume();
  }

  it('经属性派发时包裹与兜底监听器只召回一次', async () => {
    m.input = '属性派发';
    const consume = vi.fn();
    await hostSend(consume);
    expect(m.userMessageRendered).toBeTypeOf('function');
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(m.processBeforeGen.mock.calls[0][0]).toMatchObject({ userInput: '属性派发', source: 'user_message_rendered' });
    expect(consume).toHaveBeenCalledOnce();
  });

  it('宿主以绑定副本派发入楼事件时由兜底监听器召回一次', async () => {
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '绑定副本';
    const recall = holdRecall();
    const consume = vi.fn();
    const request = boundCopySend(consume);
    await recall.ready;
    expect(m.processBeforeGen.mock.calls[0][0]).toMatchObject({ userInput: '绑定副本', source: 'user_message_rendered' });
    expect(consume).not.toHaveBeenCalled();
    recall.complete({ success: true, injectedCount: 1 });
    await request;
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(consume).toHaveBeenCalledOnce();
    expect(m.generate).not.toHaveBeenCalled();
  });

  it('绑定副本派发时召回失败，由正文边界阻断', async () => {
    m.api.chat = [];
    m.input = '绑定副本失败';
    m.processBeforeGen.mockImplementationOnce(async () => ({ success: false, reason: 'embedding_failed' }));
    const consume = vi.fn();
    await expect(boundCopySend(consume)).rejects.toMatchObject({ name: 'AbortError' });
    expect(m.processBeforeGen).toHaveBeenCalledOnce();
    expect(consume).not.toHaveBeenCalled();
    const { showToastr_ACU } = await import('../../../src/presentation/theme/toast');
    expect(showToastr_ACU).toHaveBeenCalledWith('error', '纪要召回失败，本次生成已停止。', '向量表格');
    expect(m.api.chat).toEqual([{ is_user: true, mes: '绑定副本失败', name: '用户' }]);
    expect(document.body.dataset.generating).toBeUndefined();
  });

  it('向量召回在途时，带 _acu_bypass_vector_wait_gate 标记的 GENERATE_AFTER_DATA 放行且不消耗主线租约', async () => {
    m.api.chat = [{ is_user: false, mes: '历史回复' }];
    m.input = '主线输入';
    const recall = holdRecall();
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    const message = { is_user: true, mes: '主线输入', name: '用户' };
    m.api.chat.push(message);
    const index = m.api.chat.length - 1;
    const waitTask = m.api.eventSource.emit('user_message_rendered', index);
    await recall.ready;

    // 1) 第三方客户端（普通属性标记）在向量召回在途时应直接放行
    const thirdPartyEnumerable = { prompt: 'side-task', _acu_bypass_vector_wait_gate: true };
    await expect(m.api.eventSource.emit('generate_after_data', thirdPartyEnumerable, false)).resolves.toBeUndefined();

    // 2) 第三方客户端（不可枚举属性标记，避免污染请求体序列化）也应直接放行
    const thirdPartyNonEnumerable: Record<string, unknown> = { prompt: 'side-task-2' };
    Object.defineProperty(thirdPartyNonEnumerable, '_acu_bypass_vector_wait_gate', { value: true, configurable: true });
    expect(JSON.stringify(thirdPartyNonEnumerable)).toBe('{"prompt":"side-task-2"}');
    await expect(m.api.eventSource.emit('generate_after_data', thirdPartyNonEnumerable, false)).resolves.toBeUndefined();

    // 3) 主线租约未被破坏：未带标记的请求在召回在途时依然会被 AbortError 阻断
    await expect(m.api.eventSource.emit('generate_after_data', { prompt: 'main' }, false)).rejects.toMatchObject({ name: 'AbortError' });

    recall.complete({ success: true, injectedCount: 1 });
    await waitTask;
  });

});

describe('零层真实宿主发送接管', () => {
  it('主窗口接管普通发送并原地替换零层正文，保留游戏 iframe 与 quiet 装配', async () => {
    vi.resetModules();
    const listeners = new Map<string, Array<(...args: any[]) => unknown>>();
    const nativeSource = {
      on: vi.fn((event: string, callback: (...args: any[]) => unknown) => {
        listeners.set(event, [...(listeners.get(event) ?? []), callback]);
      }),
      removeListener: vi.fn((event: string, callback: (...args: any[]) => unknown) => {
        listeners.set(event, (listeners.get(event) ?? []).filter(item => item !== callback));
      }),
      // 对照酒馆 EventEmitter：监听器异常会被吞掉，外层 emit 拒绝才会停止 Generate。
      emit: vi.fn(async (event: string, ...args: any[]) => {
        for (const callback of [...(listeners.get(event) ?? [])]) {
          try { await callback(...args); } catch { /* 宿主监听器隔离 */ }
        }
      }),
    };
    const originalEmit = nativeSource.emit;
    const proxyEmit = m.api.eventSource.emit;
    const envelope = { enabled: true, sessionId: 'session-native', activeBranchId: 'branch-native', revision: 1 };
    const context = { key: 'native-scope', carrierIndex: 0 };
    let snapshot: import('../../../src/service/zero-layer/history-model').ZeroLayerSessionSnapshot_ACU = {
      protocolVersion: 1, sessionId: envelope.sessionId, branchId: envelope.activeBranchId,
      carrierRef: { carrierId: 'carrier-native', swipeId: 0 }, revision: envelope.revision,
      headTurnId: null, currentBody: '开场白',
      currentPublicState: { availability: 'unavailable', value: null },
      status: 'published', snapshotToken: 'snapshot-native-1',
    };
    let historyListener: ((change: import('../../../src/service/zero-layer/history-model').ZeroLayerHistoryChange_ACU) => void) | undefined;
    const historyReader = {
      invalidate: vi.fn(),
      getSnapshot: vi.fn(async () => ({ ok: true, value: structuredClone(snapshot) })),
      subscribe: vi.fn((listener: NonNullable<typeof historyListener>) => {
        historyListener = listener;
        listener({ kind: 'snapshot', sessionId: snapshot.sessionId, branchId: snapshot.branchId,
          revision: snapshot.revision, headTurnId: snapshot.headTurnId });
        return () => { if (historyListener === listener) historyListener = undefined; };
      }),
    };
    const root = document.createElement('div');
    root.className = 'mes';
    root.setAttribute('mesid', '0');
    root.innerHTML = '<div class="mes_block"><div class="mes_text"><iframe title="游戏壳"></iframe></div></div>';
    document.querySelector('#chat')!.append(root);
    const gameFrame = root.querySelector('iframe')!;
    const gameWindow = gameFrame.contentWindow;
    const shell = root.querySelector('.mes_text')!;
    const shellMarkup = shell.innerHTML;
    const scriptFrame = document.createElement('iframe');
    document.body.append(scriptFrame);
    const scriptDocument = scriptFrame.contentDocument!;
    // 模拟脚本 iframe 的 jQuery：相同选择器不能作为宿主文档的定位依据。
    scriptDocument.body.innerHTML = '<div id="chat"><div class="mes" mesid="0"><div class="mes_block"></div></div></div>';
    m.jquery.mockImplementation((selector: string) => {
      const nodes = Array.from(scriptDocument.querySelectorAll(selector));
      return { ...nodes, length: nodes.length };
    });
    const runtime = { install: vi.fn(), invalidate: vi.fn(), dispose: vi.fn(), cancel: vi.fn(),
      session: { hasActiveTurn: () => false, bindPrompt: vi.fn(), bindSettings: vi.fn() },
      submitQueued: vi.fn(async () => {
        envelope.revision += 1;
        snapshot = { ...snapshot, revision: envelope.revision, headTurnId: `turn-${envelope.revision}`,
          currentBody: `本轮正文-${envelope.revision}`, snapshotToken: `snapshot-native-${envelope.revision}` };
        historyListener?.({ kind: 'changed', sessionId: snapshot.sessionId, branchId: snapshot.branchId,
          revision: snapshot.revision, headTurnId: snapshot.headTurnId });
        return envelope;
      }),
    };
    vi.doMock('../../../src/service/zero-layer/carrier-context', () => ({
      hasZeroLayerCarrierField_ACU: () => true,
      captureZeroLayerCarrier_ACU: () => context,
      assertZeroLayerCarrier_ACU: vi.fn(), readZeroLayerCarrier_ACU: () => envelope,
    }));
    vi.doMock('../../../src/service/zero-layer/ordinary-context', () => ({
      bindOrdinaryZeroLayerContext_ACU: vi.fn(), invalidateOrdinaryZeroLayerRequests_ACU: vi.fn(),
      installOrdinaryZeroLayerRequestGate_ACU: vi.fn(() => () => {}),
    }));
    vi.doMock('../../../src/service/zero-layer/history-read', () => ({ zeroLayerHistoryReader_ACU: historyReader }));
    vi.doMock('../../../src/service/zero-layer/notifications', () => ({ subscribeZeroLayerChanges_ACU: () => () => {} }));
    vi.doMock('../../../src/service/zero-layer/runtime', () => ({ getZeroLayerRuntime_ACU: () => runtime }));
    const nativeApi = { eventSource: nativeSource, eventTypes: { ...m.api.eventTypes,
      CHAT_COMPLETION_PROMPT_READY: 'native-prompt', CHAT_COMPLETION_SETTINGS_READY: 'native-settings' } };
    vi.stubGlobal('SillyTavern', { getContext: () => nativeApi });
    const input = document.querySelector<HTMLTextAreaElement>('#send_textarea')!;
    input.value = '零层行动';
    m.input = input.value;
    try {
      const { installZeroLayerBootstrap_ACU, resyncZeroLayerViewForPage_ACU } = await import('../../../src/presentation/bootstrap/zero-layer-bootstrap');
      installZeroLayerBootstrap_ACU();
      expect(nativeSource.emit).not.toBe(originalEmit);
      expect(m.api.eventSource.emit).toBe(proxyEmit);
      await resyncZeroLayerViewForPage_ACU();
      const slot = root.querySelector('.acu-zero-layer-body')!;
      expect(slot).not.toBeNull();
      expect(slot.parentElement).toBe(root.querySelector('.mes_block'));
      expect(scriptDocument.querySelector('.acu-zero-layer-body')).toBeNull();
      const physicalWrite = vi.fn();
      const hostSend = async () => {
        await nativeSource.emit('after_commands', 'normal', {}, false);
        physicalWrite();
      };
      await expect(hostSend()).rejects.toMatchObject({ name: 'AbortError' });
      expect(physicalWrite).not.toHaveBeenCalled();
      expect(input.value).toBe('零层行动');
      await vi.waitFor(() => expect(runtime.submitQueued).toHaveBeenCalledWith('零层行动', ['table']));
      await vi.waitFor(() => expect(slot.textContent).toBe('本轮正文-2'));
      input.value = '第二轮行动';
      m.input = input.value;
      await expect(hostSend()).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(runtime.submitQueued).toHaveBeenCalledWith('第二轮行动', ['table']));
      await vi.waitFor(() => expect(slot.textContent).toBe('本轮正文-3'));
      expect(root.querySelector('.acu-zero-layer-body')).toBe(slot);
      expect(root.querySelectorAll('.acu-zero-layer-body')).toHaveLength(1);
      expect(slot.textContent).not.toContain('本轮正文-2');
      expect(document.querySelectorAll('#chat .mes')).toHaveLength(1);
      expect(physicalWrite).not.toHaveBeenCalled();
      expect(root.querySelector('iframe')).toBe(gameFrame);
      expect(gameFrame.isConnected).toBe(true);
      expect(gameFrame.contentWindow).toBe(gameWindow);
      expect(shell.innerHTML).toBe(shellMarkup);
      expect(m.api.updateMessageBlock).not.toHaveBeenCalled();
      await expect(nativeSource.emit('after_commands', 'quiet', {}, false)).resolves.toBeUndefined();
      expect(originalEmit).toHaveBeenCalledWith('after_commands', 'quiet', {}, false);
    } finally {
      window.dispatchEvent(new Event('pagehide'));
      scriptFrame.remove();
      for (const path of ['service/zero-layer/carrier-context', 'service/zero-layer/ordinary-context',
        'service/zero-layer/history-read',
        'service/zero-layer/notifications', 'service/zero-layer/runtime']) {
        vi.doUnmock(`../../../src/${path}`);
      }
      vi.resetModules();
    }
  });
});

describe('全模式剧情推进单管线串联与自动续写重定向桥', () => {
  it('hybrid_algo + runPlot：发送前单管线先召回点亮蓝灯再进入剧情规划，失败则 fail-safe 继续规划', async () => {
    m.hybridAlgoEnabled = true;
    m.shouldProcessPlot.mockReturnValue(true);
    m.shouldProcessSummary.mockReturnValue(false);
    m.api.chat = [{ is_user: false, mes: '历史' }];
    m.input = '算法模式开启剧情推进';
    const order: string[] = [];
    m.ensureSeed.mockImplementation(async () => { order.push('seed'); return false; });
    m.runHybridRecall.mockImplementationOnce(async (opts: any) => {
      order.push(`hybrid_recall:${opts.userInput}`);
      expect(opts.source).toBe('generation_after_commands');
      expect(opts.signal).toBeInstanceOf(AbortSignal);
      return { success: true, blueLightCount: 2 };
    });
    m.strategy2.mockImplementationOnce(async (text: string) => {
      order.push(`plot:${text}`);
      return { action: 'planned', finalMessage: '融合蓝灯后的最终指令' };
    });
    const params: any = {};
    await expect(m.api.eventSource.emit('after_commands', 'normal', params, false)).resolves.toBeUndefined();
    expect(order).toEqual(['seed', 'hybrid_recall:算法模式开启剧情推进', 'plot:算法模式开启剧情推进']);
    expect(params.prompt).toBe('融合蓝灯后的最终指令');
    expect(m.input).toBe('融合蓝灯后的最终指令');

    // hybrid_algo 召回异常时 fail-safe 放行剧情规划
    m.input = '召回异常轮';
    m.runHybridRecall.mockRejectedValueOnce(new Error('recall boom'));
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage: '异常放行规划结果' });
    const params2: any = {};
    await expect(m.api.eventSource.emit('after_commands', 'normal', params2, false)).resolves.toBeUndefined();
    expect(params2.prompt).toBe('异常放行规划结果');
    expect(m.strategy2).toHaveBeenCalledTimes(2);
  });

  it('hybrid_algo + !runPlot 与 hybrid_algo regenerate：保持无感 pendingVectorSend 快路径，不进剧情规划', async () => {
    m.hybridAlgoEnabled = true;
    m.shouldProcessPlot.mockReturnValue(false);
    m.api.chat = [{ is_user: false, mes: '历史' }];
    m.input = '仅算法无感发送';
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    expect(m.beginDisguise).not.toHaveBeenCalled();
    expect(m.strategy2).not.toHaveBeenCalled();
    m.api.chat.push({ is_user: true, mes: '仅算法无感发送' });
    await m.api.eventSource.emit('user_message_rendered', 1);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.runHybridRecall).toHaveBeenCalledOnce();

    // 即使剧情开关开启，regenerate 仍走无感快路径不触发剧情规划
    m.runHybridRecall.mockClear();
    m.shouldProcessPlot.mockReturnValue(true);
    m.input = '';
    m.api.chat = [{ is_user: true, mes: '编辑后的用户发言' }, { is_user: false, mes: '旧AI回复' }];
    await expect(m.api.eventSource.emit('after_commands', 'regenerate', {}, false)).resolves.toBeUndefined();
    expect(m.strategy1).not.toHaveBeenCalled();
    expect(m.strategy2).not.toHaveBeenCalled();
    const lores = { globalLore: [] as any[] };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.runHybridRecall).toHaveBeenCalledOnce();
  });

  it('vector + runPlot：先向量召回再规划；向量召回失败时 fail-closed 阻断剧情与发送', async () => {
    m.vectorPlan = { kind: 'vector' };
    m.shouldProcessSummary.mockReturnValue(true);
    m.shouldProcessPlot.mockReturnValue(true);
    m.api.chat = [{ is_user: false, mes: '历史' }];

    // 1. 成功路径：先召回后规划
    m.input = '向量开启剧情';
    const order: string[] = [];
    m.processBeforeGen.mockImplementationOnce(async (opts: any) => {
      order.push(`vector_recall:${opts.userInput}`);
      return { success: true, injectedCount: 2 };
    });
    m.strategy2.mockImplementationOnce(async (text: string) => {
      order.push(`plot:${text}`);
      return { action: 'planned', finalMessage: '向量蓝灯剧情指令' };
    });
    const params: any = {};
    await expect(m.api.eventSource.emit('after_commands', 'normal', params, false)).resolves.toBeUndefined();
    expect(order).toEqual(['vector_recall:向量开启剧情', 'plot:向量开启剧情']);
    expect(params.prompt).toBe('向量蓝灯剧情指令');

    // 2. 失败路径：fail-closed 阻断剧情推进与正文发送
    m.input = '向量失败轮';
    m.processBeforeGen.mockResolvedValueOnce({ success: false, reason: 'rerank_failed' });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    expect(m.strategy2).toHaveBeenCalledTimes(1);
    expect(showToastr_ACU).toHaveBeenCalledWith('error', '纪要召回失败，本次生成已停止。', '向量表格');
  });

  it('自动续写重定向桥：规划成功经 redirect.resume 重发并放行二次 after_commands；失败/中止经 redirect.cancel 干净结束', async () => {
    vi.useFakeTimers();
    m.hybridAlgoEnabled = true;
    m.shouldProcessPlot.mockReturnValue(true);
    m.api.chat = [{ is_user: false, mes: '历史回复' }];

    // 1. 成功路径：hybrid_algo + plot + continuation handoff
    const handoffOk = {
      resume: vi.fn(async (generate: () => Promise<unknown>) => { await generate(); }),
      cancel: vi.fn(async () => undefined),
    };
    const bridge = {
      prepareHostGenerationRedirect: vi.fn(async () => handoffOk),
      onGenerationStarted: vi.fn(() => true),
    };
    m.continuationBridge = bridge;
    m.generationStarted!('normal', {}, false);
    const seq1 = m.gate.generationSeq;
    m.input = '续写原始指令';
    m.runHybridRecall.mockResolvedValueOnce({ success: true, blueLightCount: 1 });
    m.strategy2.mockResolvedValueOnce({ action: 'planned', finalMessage: '续写经剧情规划后的指令' });
    m.generate.mockImplementationOnce(async () => {
      // 重定向重发会再次触发 GENERATION_AFTER_COMMANDS，必须被一次性令牌放行而不重跑召回与规划
      await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    });
    const params: any = {};
    await expect(m.api.eventSource.emit('after_commands', 'normal', params, false)).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.prepareHostGenerationRedirect).toHaveBeenCalledExactlyOnceWith(seq1);
    expect(m.input).toBe('续写经剧情规划后的指令');
    expect(handoffOk.cancel).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(handoffOk.resume).toHaveBeenCalledOnce();
    expect(m.generate).toHaveBeenCalledExactlyOnceWith('normal');
    // 二次 after_commands 未重跑召回或规划
    expect(m.runHybridRecall).toHaveBeenCalledOnce();
    expect(m.strategy2).toHaveBeenCalledOnce();

    // 2. 失败/中止路径：调用 redirect.cancel，不重发正文
    const handoffFail = {
      resume: vi.fn(async (generate: () => Promise<unknown>) => { await generate(); }),
      cancel: vi.fn(async () => undefined),
    };
    bridge.prepareHostGenerationRedirect.mockResolvedValueOnce(handoffFail);
    m.generationStarted!('normal', {}, false);
    const seq2 = m.gate.generationSeq;
    m.input = '续写规划失败指令';
    m.runHybridRecall.mockResolvedValueOnce({ success: true, blueLightCount: 1 });
    m.strategy2.mockResolvedValueOnce({ action: 'failed', blocked: true });
    await expect(m.api.eventSource.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.prepareHostGenerationRedirect).toHaveBeenLastCalledWith(seq2);
    expect(handoffFail.cancel).toHaveBeenCalledOnce();
    expect(handoffFail.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.generate).toHaveBeenCalledOnce();
  });

  it('syncAgentLores：独立 Agent 返回空绿灯数组时仍同步给 syncStandaloneAgentGreenlightsToLores_ACU', async () => {
    m.agentEnabled = true;
    m.hybridAlgoEnabled = true;
    m.shouldProcessPlot.mockReturnValue(false);
    m.evaluatePlot.mockReturnValue({ process: false, reason: 'plot_disabled' });
    m.standalone.mockResolvedValueOnce({ status: 'applied', greenlightCount: 0, greenlights: [] });
    m.api.chat = [{ is_user: false, mes: '历史' }];
    m.input = '空绿灯轮次';
    await m.api.eventSource.emit('after_commands', 'normal', {}, false);
    m.api.chat.push({ is_user: true, mes: '空绿灯轮次' });
    await m.api.eventSource.emit('user_message_rendered', 1);
    const lores = { entries: [{ world: 'book', uid: 1, constant: true }] };
    await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
    await m.api.eventSource.emit('generate_after_data', {}, false);
    expect(m.syncAgentGreenlights).toHaveBeenCalledWith(lores.entries, []);
    m.agentEnabled = false;
  });
});
