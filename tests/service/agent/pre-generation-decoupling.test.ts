// @vitest-environment jsdom
/**
 * pre-generation-decoupling.test — 任务 7：生成前管线分层解耦与跨角色卡失配发现测试
 *
 * 覆盖：
 * 1. 纯决策函数 planPreGenerationStages_ACU 的全组合矩阵与互斥不变式；
 * 2. classic + Agent 启用（GENERATION_AFTER_COMMANDS / TavernHelper.generate）；
 * 3. vector / hybrid_algo + Agent 启用（并行启动 + 同一屏障点等待 + DB 纪要蓝灯不被覆盖）；
 * 4. llm / crossfire + 剧情推进开启 + Agent 启用（严格 0 次调用独立 Agent）；
 * 5. llm / crossfire + 剧情推进关闭 + Agent 启用（独立 Agent 正常工作）；
 * 6. 生成类型门控（regenerate 触发并就地同步 lores；swipe/continue/impersonate/quiet/automatic/零层跳过）；
 * 7. 独立 Agent 回退/异常 fail-safe（不阻断记忆召回与宿主生成）；
 * 8. CHAT_CHANGED 跨角色卡失配发现（写入 store、非阻断提示、防重与竞态隔离）。
 */
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h } from 'vue';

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
    removeListener: vi.fn((event: string, fn: (...args: any[]) => any) => {
      const list = listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }),
    emit: vi.fn(async (event: string, ...args: any[]) => {
      const list = [...(listeners.get(event) || [])];
      for (const fn of list) {
        try {
          await fn(...args);
        } catch {
          // 模拟宿主吞掉监听器异常（外层 wait gate 仍向外传播）
        }
      }
    }),
  };

  return {
    listeners,
    api: {
      chat: [] as any[],
      chatId: 'chat-decouple-1',
      eventTypes: {
        CHAT_CHANGED: 'chat_changed',
        MESSAGE_DELETED: 'message_deleted',
        MESSAGE_SWIPED: 'message_swiped',
        MESSAGE_SENT: 'message_sent',
        MESSAGE_RECEIVED: 'message_received',
        USER_MESSAGE_RENDERED: 'user_message_rendered',
        GENERATION_AFTER_COMMANDS: 'generation_after_commands',
        GENERATION_STARTED: 'generation_started',
        GENERATION_ENDED: 'generation_ended',
        GENERATION_STOPPED: 'generation_stopped',
        WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded',
        GENERATE_AFTER_DATA: 'generate_after_data',
      },
      eventSource,
      addOneMessage: vi.fn(),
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
    settings: {
      plotSettings: { enabled: false },
    } as Record<string, any>,
    fillMode: 'classic' as 'classic' | 'vector' | 'hybrid_algo' | 'llm' | 'crossfire',
    agentModuleEnabled: true,
    agentRuntimeEnabled: true,
    zeroLayerOwned: false,
    sendInput: '',
    currentChatKey: 'chat-decouple-1',
    evaluatePlot: vi.fn(() => ({ process: false, reason: 'fill_mode_no_plot' })),
    shouldProcessSummary: vi.fn(() => false),
    processVectorRecall: vi.fn(),
    runHybridRecall: vi.fn(),
    runStandaloneAgent: vi.fn(),
    inspectMismatch: vi.fn(),
    orchestrateTavernHelper: vi.fn(async () => ({ action: 'passthrough' })),
    strategy1: vi.fn(async () => ({ action: 'passthrough' })),
    strategy2: vi.fn(async () => ({ action: 'passthrough' })),
    ensureSeed: vi.fn(async () => {}),
    waitForPendingRefresh: vi.fn(async () => {}),
    showToastr: vi.fn(),
    notify: vi.fn(),
    hostGenerate: vi.fn(async (...args: any[]) => ({ ok: true, args })),
    refreshPlotPreset: vi.fn(),
    refreshApiPreset: vi.fn(),
    refreshImportFlow: vi.fn(),
    refreshFormFillMode: vi.fn(),
    setIndependentModulesState: {
      agent: false,
    },
  };
});

vi.mock('../../../src/shared/host-api', () => ({
  SillyTavern_API_ACU: m.api,
  jQuery_API_ACU: vi.fn(() => ({ length: 0, on: vi.fn(), off: vi.fn(), val: vi.fn(() => ''), prop: vi.fn() })),
}));
vi.mock('../../../src/shared/env', () => ({ topLevelWindow_ACU: {} }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: (...args: any[]) => m.showToastr(...args) }));
vi.mock('../../../src/shared/notice-hub', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/notice-hub')>();
  return {
    ...actual,
    notify_ACU: (...args: any[]) => m.notify(...args),
  };
});
vi.mock('../../../src/presentation/bootstrap/chat-mutation-scheduler', () => ({
  cancelPendingChatMutationRefresh_ACU: vi.fn(),
  scheduleChatMutationRefresh_ACU: vi.fn(),
  flushChatMutationRefresh_ACU: vi.fn(async () => ({ ok: true, degraded: false, worldbookFailed: false })),
  waitForPendingChatMutationRefresh_ACU: (...args: any[]) => m.waitForPendingRefresh(...args),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  getCurrentChatFillModeBehavior_ACU: () => {
    const mode = m.fillMode;
    return {
      mode,
      source: 'chat_record',
      recordStatus: 'valid',
      plotAllowed: mode === 'llm' || mode === 'crossfire',
      vectorPipeline: mode === 'vector' || mode === 'crossfire' ? { kind: mode, overrides: null, rerankRequired: mode === 'vector' } : null,
      localAlgoRecall: mode === 'hybrid_algo',
    };
  },
  isHybridAlgoRecallEnabledForCurrentChat_ACU: () => m.fillMode === 'hybrid_algo',
  getVectorPipelinePlanForCurrentChat_ACU: () =>
    m.fillMode === 'vector' || m.fillMode === 'crossfire' ? { kind: m.fillMode, overrides: null, rerankRequired: m.fillMode === 'vector' } : null,
  isVectorPipelineEnabledForCurrentChat_ACU: () => m.fillMode === 'vector' || m.fillMode === 'crossfire',
  isPlotAllowedForCurrentChat_ACU: () =>
    (m.fillMode === 'llm' || m.fillMode === 'crossfire') && m.settings.plotSettings?.enabled === true,
}));
vi.mock('../../../src/service/agent/agent-worldbook-runtime-state', () => ({
  getAgentWorldbookRuntimeRevision_ACU: () => 1,
  isAgentWorldbookRuntimeEnabled_ACU: () => m.agentRuntimeEnabled,
  resetAgentWorldbookRuntime_ACU: vi.fn(),
  setAgentWorldbookNativeFallback_ACU: vi.fn(),
}));
vi.mock('../../../src/service/agent/agent-standalone-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/agent/agent-standalone-runtime')>();
  return {
    ...actual,
    isAgentWorldbookModuleEnabled_ACU: () => m.agentModuleEnabled,
    runStandaloneAgentWorldbookDecision_ACU: (...args: any[]) => m.runStandaloneAgent(...args),
    inspectCurrentChatAgentTakeoverMismatch_ACU: (...args: any[]) => m.inspectMismatch(...args),
    // 使用真实的 syncStandaloneAgentGreenlightsToLores_ACU 以验证 DB 生成条目绝不被改写
    syncStandaloneAgentGreenlightsToLores_ACU: actual.syncStandaloneAgentGreenlightsToLores_ACU,
  };
});
vi.mock('../../../src/service/hybrid-algo-recall/runtime', () => ({
  runHybridAlgoNormalModeRecall_ACU: (...args: any[]) => m.runHybridRecall(...args),
}));
vi.mock('../../../src/presentation/components/summary-vector-index-ui', () => ({
  processSummaryVectorIndexBeforeGenerationWithUI_ACU: (...args: any[]) => m.processVectorRecall(...args),
  rebuildCurrentSummaryVectorIndexWithUI_ACU: vi.fn(),
  rebuildOutdatedSummaryVectorIndexInBackground_ACU: vi.fn(),
  shouldRebuildSummaryVectorIndexWithUI_ACU: vi.fn(() => false),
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
  get currentChatFileIdentifier_ACU() { return m.currentChatKey; },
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
  settings_ACU: m.settings,
  evaluatePlotForGeneration_ACU: (...args: any[]) => m.evaluatePlot(...args),
  shouldProcessSummaryVectorIndexForGeneration_ACU: (...args: any[]) => m.shouldProcessSummary(...args),
  _set_allChatMessages_ACU: vi.fn(),
  _set_currentChatFileIdentifier_ACU: (v: string) => { m.currentChatKey = v; },
  _set_currentJsonTableData_ACU: vi.fn(),
  _set_independentTableStates_ACU: vi.fn(),
  _set_lastTotalAiMessages_ACU: vi.fn(),
  _set_tempPlotToSave_ACU: vi.fn(),
  _set_pendingFinalGenerationGreenlights_ACU: vi.fn(),
}));
vi.mock('../../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => {
    if (m.zeroLayerOwned) throw new Error('ZeroLayerOwnedChat');
    return null;
  },
}));
vi.mock('../../../src/service/table/storage-mode', () => ({ isSqliteMode: () => false }));
vi.mock('../../../src/shared/takeover-control', () => ({
  isTakeoverEnabled_ACU: () => true,
  captureTakeoverLease_ACU: () => ({ assertActive: () => {} }),
  subscribeTakeoverControl_ACU: () => () => {},
}));
vi.mock('../../../src/service/plot/plot-logic', () => ({
  markPlotIntercept_ACU: vi.fn(),
  shouldSkipPlotIntercept_ACU: () => false,
}));
vi.mock('../../../src/service/plot/plot-orchestrator', () => ({
  orchestrateTavernHelperHook_ACU: (...args: any[]) => m.orchestrateTavernHelper(...args),
  orchestrateAfterCommandsStrategy1_ACU: (...args: any[]) => m.strategy1(...args),
  orchestrateAfterCommandsStrategy2_ACU: (...args: any[]) => m.strategy2(...args),
}));
vi.mock('../../../src/service/runtime/plot-runtime/plot-history-preset', () => ({
  flushPlotPendingSave_ACU: vi.fn(async () => ({ status: 'committed' })),
}));
vi.mock('../../../src/service/runtime/plot-runtime/plot-entry', () => ({
  isPlotPlanningInFlight_ACU: () => false,
}));
vi.mock('../../../src/service/chat/chat-service', () => ({
  forceFlushChatSave_ACU: vi.fn(async () => {}),
  refreshMessageBlock_ACU: vi.fn(async () => {}),
  saveChatToHostStrict_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/presentation/components/plot-pending-disguise', () => ({
  beginPlotSendDisguise_ACU: vi.fn(),
  isPendingDisguiseGenerationType_ACU: (type: any) => type === 'normal' || !type,
}));
vi.mock('../../../src/presentation/components/plot-planning-ui', () => ({
  abortActivePlotPlanning_ACU: vi.fn(),
  runOptimizationLogicWithUI_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: vi.fn(async () => ({ ok: true, degraded: false })),
}));
vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  loadSettings_ACU: vi.fn(),
  saveSettings_ACU: vi.fn(() => ({ saved: true })),
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: vi.fn(async () => {}),
  disposeStorageProvider: vi.fn(),
  getRuntimeLifecycleEpoch_ACU: vi.fn(() => 0),
  hydrateStorageProviderFromSnapshot_ACU: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  resetScriptStateForNewChat_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({
  resetPlotAgentWorldbookSessionSnapshot_ACU: vi.fn(),
}));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({
  loadAgentWorldbookRuntimeControl_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  captureCheckpointVaultForCurrentChat_ACU: vi.fn(),
  installCheckpointDeleteGuard_ACU: vi.fn(),
}));
vi.mock('../../../src/service/continuation/agent/agent-checkpoint-scheduler', () => ({
  installMaterialCheckpointScheduler_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
  reconcileCurrentChatFillModeOnOpen_ACU: vi.fn(async () => ({})),
}));
vi.mock('../../../src/service/vector/summary-vector-index-cache-service', () => ({
  preloadSummaryVectorIndexCacheForCurrentChat_ACU: vi.fn(async () => ({ success: true, skipped: true, reason: 'disabled', chunkCount: 0 })),
}));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU: vi.fn(async () => 0),
}));
vi.mock('../../../src/service/vector/summary-vector-index-chat-deletion-gc', () => ({
  cleanupSummaryVectorIndexForDeletedChat_ACU: vi.fn(async () => {}),
  sweepOrphanSummaryVectorIndexFiles_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/presentation/bootstrap/zero-layer-bootstrap', () => ({
  installZeroLayerBootstrap_ACU: vi.fn(),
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
    getSendTextareaValue_ACU: () => m.sendInput,
    setSendTextareaValue_ACU: vi.fn((text: string) => { m.sendInput = text; return true; }),
    beginHostGenerationUi_ACU: () => () => {},
    releaseHostSendLock_ACU: vi.fn(),
  };
});
vi.mock('../../../src/service/table/native-swipe-table', () => ({
  captureNativeSwipeTableIntent_ACU: vi.fn(() => null),
  hasNativeSwipeCandidateChange_ACU: vi.fn(() => false),
  isNativeSwipeUnsupportedResult_ACU: vi.fn(() => false),
  formatNativeSwipeUnsupportedNotice_ACU: vi.fn(() => ''),
  formatNativeSwipeErrorNotice_ACU: vi.fn(() => ''),
  readNativeSwipeWorldbookProjection_ACU: vi.fn(),
  registerNativeSwipeTableCandidate_ACU: vi.fn(async () => 'unchanged'),
  restoreNativeSwipeTableCandidate_ACU: vi.fn(async () => 'unchanged'),
  syncNativeSwipeTableAfterBodyEdit_ACU: vi.fn(async () => 'unchanged'),
}));
vi.mock('../../../src/service/continuation/continuation-runtime', () => ({
  getContinuationRuntime_ACU: vi.fn(),
}));
vi.mock('../../../src/service/continuation/internal-ai-events', () => ({
  bindContinuationInternalAiGenerationStarted_ACU: vi.fn(),
  consumeContinuationInternalAiGenerationEnded_ACU: vi.fn(() => null),
}));
vi.mock('../../../src/service/continuation/host-generation-bridge-registry', () => ({
  getContinuationHostGenerationBridge_ACU: () => null,
}));
vi.mock('../../../src/service/simulation/simulation-internal-ai-events', () => ({
  bindWorldSimulationInternalAiGenerationStarted_ACU: vi.fn(),
  consumeWorldSimulationInternalAiGenerationEnded_ACU: vi.fn(() => null),
  hasWorldSimulationInternalAiInflight_ACU: () => false,
}));
vi.mock('../../../src/service/simulation/simulation-runtime', () => ({
  createWorldSimulationCompletionIntentForCurrentChat_ACU: vi.fn(),
  getWorldSimulationRuntime_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation-v2/stores/plot-preset-store', () => ({
  usePlotPresetStore: () => ({ refreshFromSettings: m.refreshPlotPreset }),
}));
vi.mock('../../../src/presentation-v2/stores/api-preset-store', () => ({
  useApiPresetStore: () => ({ refreshFromSettings: m.refreshApiPreset }),
}));
vi.mock('../../../src/presentation-v2/stores/import-flow-store', () => ({
  useImportFlowStore: () => ({ refreshFromSettings: m.refreshImportFlow }),
}));
vi.mock('../../../src/presentation-v2/stores/form-fill-mode-store', () => ({
  useFormFillModeStore: () => ({ refresh: m.refreshFormFillMode }),
}));

import { mainInitialize_ACU, planPreGenerationStages_ACU } from '../../../src/presentation/bootstrap/init';
import { useChatChangedListener } from '../../../src/presentation-v2/composables/useChatChangedListener';
import { useIndependentModulesStore } from '../../../src/presentation-v2/stores/independent-modules-store';
import { notifyChatRuntimeReloaded_ACU } from '../../../src/shared/chat-runtime-reload-signal';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

async function runNormalHostSend(userText: string, lores: Record<string, any[]>) {
  m.sendInput = userText;
  await m.api.eventSource.emit('generation_started', 'normal', {}, false);
  await m.api.eventSource.emit('generation_after_commands', 'normal', {}, false);
  m.sendInput = '';
  const userMessage = { is_user: true, mes: userText };
  m.api.chat.push(userMessage);
  const index = m.api.chat.length - 1;
  await m.api.eventSource.emit('user_message_rendered', index);
  await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
  await m.api.eventSource.emit('generate_after_data', {}, false);
}

describe('pre-generation-decoupling', () => {
  beforeAll(async () => {
    (window as any).TavernHelper = { generate: m.hostGenerate };
    mainInitialize_ACU();
    // 触发一次 CHAT_CHANGED 以安装 window.TavernHelper.generate 拦截钩子
    vi.useFakeTimers();
    await m.api.eventSource.emit('chat_changed', 'chat-decouple-1');
    await vi.advanceTimersByTimeAsync(1300);
    vi.useRealTimers();
  });

  beforeEach(() => {
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.api.chatId = 'chat-decouple-1';
    m.currentChatKey = 'chat-decouple-1';
    m.gate.activeGenerations = [];
    m.gate.generationSeq = 0;
    m.fillMode = 'classic';
    m.settings.plotSettings = { enabled: false };
    m.agentModuleEnabled = true;
    m.agentRuntimeEnabled = true;
    m.zeroLayerOwned = false;
    m.sendInput = '';

    m.evaluatePlot.mockReset().mockReturnValue({ process: false, reason: 'fill_mode_no_plot' });
    m.shouldProcessSummary.mockReset().mockReturnValue(false);
    m.processVectorRecall.mockReset().mockResolvedValue({ success: true, skipped: false, injectedCount: 1 });
    m.runHybridRecall.mockReset().mockResolvedValue({ success: true, skipped: false, blueLightCount: 1 });
    m.runStandaloneAgent.mockReset().mockResolvedValue({
      status: 'applied',
      greenlightCount: 1,
      greenlights: [{ bookName: 'CharBook', uid: 101 }],
    });
    m.inspectMismatch.mockReset().mockResolvedValue({ mismatch: false, bookNames: [] });
    m.orchestrateTavernHelper.mockReset().mockResolvedValue({ action: 'passthrough' });
    m.strategy1.mockReset().mockResolvedValue({ action: 'passthrough' });
    m.strategy2.mockReset().mockResolvedValue({ action: 'passthrough' });
    m.ensureSeed.mockReset().mockResolvedValue(undefined);
    m.waitForPendingRefresh.mockReset().mockResolvedValue(undefined);
    m.showToastr.mockReset();
    m.notify.mockReset();
    m.hostGenerate.mockReset().mockImplementation(async (...args: any[]) => ({ ok: true, args }));
    m.refreshPlotPreset.mockReset();
    m.refreshApiPreset.mockReset();
    m.refreshImportFlow.mockReset();
    m.refreshFormFillMode.mockReset();
  });

  afterEach(async () => {
    await m.api.eventSource.emit('generation_stopped');
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('planPreGenerationStages_ACU 纯决策矩阵与互斥不变式', () => {
    it('全组合下严格保证 runPlot && runStandaloneAgent 永不同时为 true', () => {
      const fillModes = ['classic', 'vector', 'hybrid_algo', 'llm', 'crossfire'] as const;
      const types = ['', 'normal', 'regenerate', 'swipe', 'continue', 'impersonate', 'quiet'] as const;
      for (const fillMode of fillModes) {
        for (const plotAllowed of [false, true]) {
          for (const agentModuleEnabled of [false, true]) {
            for (const agentRuntimeEnabled of [false, true]) {
              for (const generationType of types) {
                for (const isQuiet of [false, true]) {
                  for (const isAutomatic of [false, true]) {
                    for (const isZeroLayer of [false, true]) {
                      const plan = planPreGenerationStages_ACU({
                        fillMode,
                        plotAllowed,
                        agentModuleEnabled,
                        agentRuntimeEnabled,
                        generationType,
                        isQuiet,
                        isAutomatic,
                        isZeroLayer,
                      });
                      expect(plan.runPlot && plan.runStandaloneAgent).toBe(false);
                      if (isQuiet || isAutomatic || isZeroLayer) {
                        expect(plan).toEqual({
                          runPlot: false,
                          runVectorRecall: false,
                          runHybridAlgoRecall: false,
                          runStandaloneAgent: false,
                        });
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    it('按 5 种填表模式与生成类型正确拆分阶段开关', () => {
      expect(planPreGenerationStages_ACU({
        fillMode: 'classic', plotAllowed: false, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'normal', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: false, runVectorRecall: false, runHybridAlgoRecall: false, runStandaloneAgent: true });

      expect(planPreGenerationStages_ACU({
        fillMode: 'vector', plotAllowed: false, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'normal', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: false, runVectorRecall: true, runHybridAlgoRecall: false, runStandaloneAgent: true });

      expect(planPreGenerationStages_ACU({
        fillMode: 'hybrid_algo', plotAllowed: false, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'normal', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: false, runVectorRecall: false, runHybridAlgoRecall: true, runStandaloneAgent: true });

      expect(planPreGenerationStages_ACU({
        fillMode: 'llm', plotAllowed: true, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'normal', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: true, runVectorRecall: false, runHybridAlgoRecall: false, runStandaloneAgent: false });

      expect(planPreGenerationStages_ACU({
        fillMode: 'crossfire', plotAllowed: true, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'normal', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: true, runVectorRecall: true, runHybridAlgoRecall: false, runStandaloneAgent: false });

      expect(planPreGenerationStages_ACU({
        fillMode: 'llm', plotAllowed: false, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: '', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: false, runVectorRecall: false, runHybridAlgoRecall: false, runStandaloneAgent: true });

      expect(planPreGenerationStages_ACU({
        fillMode: 'llm', plotAllowed: true, agentModuleEnabled: true, agentRuntimeEnabled: true,
        generationType: 'regenerate', isQuiet: false, isAutomatic: false, isZeroLayer: false,
      })).toEqual({ runPlot: false, runVectorRecall: false, runHybridAlgoRecall: false, runStandaloneAgent: true });

      for (const skippedType of ['swipe', 'continue', 'impersonate', 'quiet']) {
        expect(planPreGenerationStages_ACU({
          fillMode: 'classic', plotAllowed: false, agentModuleEnabled: true, agentRuntimeEnabled: true,
          generationType: skippedType, isQuiet: false, isAutomatic: false, isZeroLayer: false,
        }).runStandaloneAgent).toBe(false);
      }
    });
  });

  describe('1. classic + Agent 启用（双入口）', () => {
    it('GENERATION_AFTER_COMMANDS 在宿主读取世界书前等待独立 Agent 完成并同步绿灯', async () => {
      m.fillMode = 'classic';
      const agentDeferred = createDeferred<any>();
      m.runStandaloneAgent.mockImplementationOnce(() => agentDeferred.promise);

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 101, comment: '角色设定', disable: true, constant: false },
          { world: 'CharBook', uid: 202, comment: 'TavernDB-ACU-Summary-1', disable: false, constant: true },
        ],
      };

      m.sendInput = '查看酒馆公告栏';
      await m.api.eventSource.emit('generation_started', 'normal', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'normal', {}, false);
      m.sendInput = '';
      m.api.chat.push({ is_user: true, mes: '查看酒馆公告栏' });

      let renderedSettled = false;
      const renderedPromise = m.api.eventSource.emit('user_message_rendered', 1).then(() => {
        renderedSettled = true;
      });
      await flushMicrotasks();

      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.runStandaloneAgent.mock.calls[0][0].userMessage).toBe('查看酒馆公告栏');
      expect(m.runStandaloneAgent.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
      expect(renderedSettled).toBe(false);

      agentDeferred.resolve({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });
      await renderedPromise;
      await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
      await m.api.eventSource.emit('generate_after_data', {}, false);

      expect(lores.CharBook[0].disable).toBe(false);
      expect(lores.CharBook[0].constant).toBe(true);
      expect(lores.CharBook[1].constant).toBe(true);
    });

    it('TavernHelper.generate 在调用原始 generate 前等待独立 Agent 完成', async () => {
      m.fillMode = 'classic';
      const order: string[] = [];
      const agentDeferred = createDeferred<any>();
      m.runStandaloneAgent.mockImplementationOnce(() => {
        order.push('agent_start');
        return agentDeferred.promise.then((res) => {
          order.push('agent_end');
          return res;
        });
      });
      m.hostGenerate.mockImplementationOnce(async () => {
        order.push('host_generate');
        return { ok: true };
      });

      const genPromise = (window as any).TavernHelper.generate({ user_input: '推开木门' });
      await flushMicrotasks();
      expect(order).toEqual(['agent_start']);
      expect(m.hostGenerate).not.toHaveBeenCalled();

      agentDeferred.resolve({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });
      await genPromise;
      expect(order).toEqual(['agent_start', 'agent_end', 'host_generate']);
    });
  });

  describe('2. vector / hybrid_algo + Agent 启用（并行屏障与正交保护）', () => {
    it('vector 模式：纪要召回与独立 Agent 并行启动并在同一屏障点等待，DB 纪要蓝灯不被 Agent 覆盖', async () => {
      m.fillMode = 'vector';
      m.shouldProcessSummary.mockReturnValue(true);

      const vectorDeferred = createDeferred<any>();
      const agentDeferred = createDeferred<any>();
      const started: string[] = [];

      m.processVectorRecall.mockImplementationOnce((opts: any) => {
        started.push('vector');
        return vectorDeferred.promise.then((res) => {
          opts.onVectorTableEntriesApplied?.('CharBook', [
            { uid: 'db-1', type: 'constant' },
          ]);
          return res;
        });
      });
      m.runStandaloneAgent.mockImplementationOnce(() => {
        started.push('agent');
        return agentDeferred.promise;
      });

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 'db-1', comment: 'TavernDB-ACU-Summary-1', disable: false, constant: false },
          { world: 'CharBook', uid: 'lore-1', comment: '世界设定', disable: true, constant: false },
        ],
      };

      m.sendInput = '询问旧案线索';
      await m.api.eventSource.emit('generation_started', 'normal', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'normal', {}, false);
      m.sendInput = '';
      m.api.chat.push({ is_user: true, mes: '询问旧案线索' });

      let waitDone = false;
      const waitPromise = m.api.eventSource.emit('user_message_rendered', 1).then(() => { waitDone = true; });
      await flushMicrotasks();

      // 两个任务在任何一方完成前已同时启动（并行）
      expect(started).toEqual(['vector', 'agent']);
      expect(waitDone).toBe(false);

      // 只完成向量召回时，屏障仍等待独立 Agent
      vectorDeferred.resolve({ success: true, skipped: false, injectedCount: 1 });
      await flushMicrotasks();
      expect(waitDone).toBe(false);

      // Agent 试图绿灯放行 db-1（DB 生成条目）与 lore-1（普通条目）
      agentDeferred.resolve({
        status: 'applied',
        greenlightCount: 2,
        greenlights: [
          { bookName: 'CharBook', uid: 'db-1' },
          { bookName: 'CharBook', uid: 'lore-1' },
        ],
      });
      await waitPromise;

      // 在 lores 中手动预设 db-1 为关闭蓝灯状态，校验 syncStandaloneAgentGreenlightsToLores_ACU 绝不触碰 db-1
      lores.CharBook[0].constant = false;
      lores.CharBook[0].disable = true;
      await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
      await m.api.eventSource.emit('generate_after_data', {}, false);

      expect(lores.CharBook[0].constant).toBe(false);
      expect(lores.CharBook[0].disable).toBe(true);
      expect(lores.CharBook[1].constant).toBe(true);
      expect(lores.CharBook[1].disable).toBe(false);
    });

    it('hybrid_algo 模式：混合算法召回与独立 Agent 并行启动并在同一屏障点等待，DB 纪要蓝灯不被覆盖', async () => {
      m.fillMode = 'hybrid_algo';
      const hybridDeferred = createDeferred<any>();
      const agentDeferred = createDeferred<any>();
      const started: string[] = [];

      m.runHybridRecall.mockImplementationOnce((opts: any) => {
        started.push('hybrid');
        return hybridDeferred.promise.then((res) => {
          opts.onEntriesApplied?.('CharBook', [
            { uid: 'db-keep', type: 'constant' },
            { uid: 'db-drop', type: 'selective' },
          ]);
          return res;
        });
      });
      m.runStandaloneAgent.mockImplementationOnce(() => {
        started.push('agent');
        return agentDeferred.promise;
      });

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 'db-keep', comment: '总结条目-1', disable: false, constant: false },
          { world: 'CharBook', uid: 'db-drop', comment: '总结条目-2', disable: false, constant: true },
          { world: 'CharBook', uid: 'lore-2', comment: '阵营资料', disable: true, constant: false },
        ],
      };

      m.sendInput = '核对账本';
      await m.api.eventSource.emit('generation_started', 'normal', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'normal', {}, false);
      m.sendInput = '';
      m.api.chat.push({ is_user: true, mes: '核对账本' });

      let waitDone = false;
      const waitPromise = m.api.eventSource.emit('user_message_rendered', 1).then(() => { waitDone = true; });
      await flushMicrotasks();

      expect(started).toEqual(['hybrid', 'agent']);
      expect(waitDone).toBe(false);

      // Agent 尝试点亮被混合算法撤回的 db-drop（DB 条目）以及普通条目 lore-2
      agentDeferred.resolve({
        status: 'applied',
        greenlightCount: 2,
        greenlights: [
          { bookName: 'CharBook', uid: 'db-drop' },
          { bookName: 'CharBook', uid: 'lore-2' },
        ],
      });
      await flushMicrotasks();
      expect(waitDone).toBe(false);

      hybridDeferred.resolve({ success: true, skipped: false, blueLightCount: 1 });
      await waitPromise;

      await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
      await m.api.eventSource.emit('generate_after_data', {}, false);

      expect(lores.CharBook[0].constant).toBe(true);
      expect(lores.CharBook[1].constant).toBe(false);
      expect(lores.CharBook[2].constant).toBe(true);
      expect(lores.CharBook[2].disable).toBe(false);
    });
  });

  describe('3 & 4. llm / crossfire 剧情推进协同与关闭回退', () => {
    it.each(['llm', 'crossfire'] as const)('%s + 剧情推进开启 + Agent 启用：双入口均只走协同路径，runStandaloneAgent 调用次数严格为 0', async (mode) => {
      m.fillMode = mode;
      m.settings.plotSettings = { enabled: true };
      m.evaluatePlot.mockReturnValue({ process: true, reason: 'fresh_send_intent' });
      m.shouldProcessSummary.mockReturnValue(mode === 'crossfire');
      m.strategy2.mockResolvedValue({ action: 'passthrough' });
      m.orchestrateTavernHelper.mockResolvedValue({ action: 'passthrough' });

      await runNormalHostSend('推进剧情', { CharBook: [] });
      await (window as any).TavernHelper.generate({ user_input: '脚本推进剧情' });

      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(0);
    });

    it.each(['llm', 'crossfire'] as const)('%s + 剧情推进关闭 + Agent 启用：双入口均触发独立 Agent', async (mode) => {
      m.fillMode = mode;
      m.settings.plotSettings = { enabled: false };
      m.evaluatePlot.mockReturnValue({ process: false, reason: 'plot_disabled' });
      m.shouldProcessSummary.mockReturnValue(mode === 'crossfire');

      const lores = {
        CharBook: [{ world: 'CharBook', uid: 101, comment: '角色设定', disable: true, constant: false }],
      };
      await runNormalHostSend('仅运行独立 Agent', lores);
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(lores.CharBook[0].constant).toBe(true);
      if (mode === 'crossfire') {
        expect(m.processVectorRecall).toHaveBeenCalledTimes(1);
      }

      await (window as any).TavernHelper.generate({ user_input: '脚本直调独立 Agent' });
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(2);
    });

    it('TavernHelper.generate({ should_stream: true }) 在 llm + 剧情开启模式下触发独立 Agent 且不双触发', async () => {
      m.fillMode = 'llm';
      m.settings.plotSettings = { enabled: true };
      m.evaluatePlot.mockReturnValue({ process: true, reason: 'fresh_send_intent' });
      m.orchestrateTavernHelper.mockResolvedValue({ action: 'passthrough' });
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });

      const res = await (window as any).TavernHelper.generate({
        user_input: '流式调用',
        should_stream: true,
      });

      expect(res.ok).toBe(true);
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.orchestrateTavernHelper).toHaveBeenCalledTimes(1);
      expect(m.strategy2).not.toHaveBeenCalled();
    });

    it('GENERATION_AFTER_COMMANDS 在 llm + 剧情开启但 planGate.process=false 时触发独立 Agent', async () => {
      m.fillMode = 'llm';
      m.settings.plotSettings = { enabled: true };
      m.evaluatePlot.mockReturnValue({ process: false, reason: 'stale_user_message' });
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });

      const lores = {
        CharBook: [{ world: 'CharBook', uid: 101, comment: '角色设定', disable: true, constant: false }],
      };
      await runNormalHostSend('剧情跳过但 Agent 仍需决策', lores);

      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.strategy2).not.toHaveBeenCalled();
      expect(lores.CharBook[0].disable).toBe(false);
      expect(lores.CharBook[0].constant).toBe(true);
    });
  });

  describe('5. 生成类型过滤与 regenerate 就地同步 lores', () => {
    it.each(['classic', 'llm', 'hybrid_algo'] as const)('%s 模式 regenerate 触发独立 Agent 并在 WORLDINFO_ENTRIES_LOADED 就地同步 lores', async (mode) => {
      m.fillMode = mode;
      m.settings.plotSettings = { enabled: mode === 'llm' };
      m.api.chat = [
        { is_user: false, mes: '开场白' },
        { is_user: true, mes: '重新追问秘密' },
        { is_user: false, mes: '待替换旧回复' },
      ];
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 2,
        greenlights: [
          { bookName: 'CharBook', uid: 101 },
          { bookName: 'CharBook', uid: 999 },
        ],
      });

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 101, comment: '秘密档案', disable: true, constant: false },
          { world: 'CharBook', uid: 999, comment: 'TavernDB-ACU-Outline', disable: false, constant: false },
        ],
      };

      await m.api.eventSource.emit('generation_started', 'regenerate', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'regenerate', {}, false);
      await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
      await m.api.eventSource.emit('generate_after_data', {}, false);

      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.runStandaloneAgent.mock.calls[0][0].userMessage).toBe('重新追问秘密');
      expect(lores.CharBook[0].disable).toBe(false);
      expect(lores.CharBook[0].constant).toBe(true);
      // DB 生成条目绝不被独立 Agent 改写
      expect(lores.CharBook[1].constant).toBe(false);
    });

    it.each(['vector', 'crossfire'] as const)('%s 模式 regenerate（双入口）仅运行独立 Agent 并同步 lores，严禁调用向量召回与 seed checkpoint', async (mode) => {
      m.fillMode = mode;
      m.settings.plotSettings = { enabled: mode === 'crossfire' };
      // 即便 shouldProcessSummary 返回 true，regenerate 下也不得触发向量召回
      m.shouldProcessSummary.mockReturnValue(true);
      m.api.chat = [
        { is_user: false, mes: '开场白' },
        { is_user: true, mes: '重算当前回合' },
        { is_user: false, mes: '待替换旧回复' },
      ];
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 2,
        greenlights: [
          { bookName: 'CharBook', uid: 101 },
          { bookName: 'CharBook', uid: 999 },
        ],
      });

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 101, comment: '角色档案', disable: true, constant: false },
          { world: 'CharBook', uid: 999, comment: 'TavernDB-ACU-Summary-1', disable: false, constant: false },
        ],
      };

      await m.api.eventSource.emit('generation_started', 'regenerate', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'regenerate', {}, false);
      await m.api.eventSource.emit('worldinfo_entries_loaded', lores);
      await m.api.eventSource.emit('generate_after_data', {}, false);

      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.processVectorRecall).not.toHaveBeenCalled();
      expect(m.ensureSeed).not.toHaveBeenCalled();
      expect(lores.CharBook[0].disable).toBe(false);
      expect(lores.CharBook[0].constant).toBe(true);
      expect(lores.CharBook[1].constant).toBe(false);

      m.ensureSeed.mockClear();
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });
      await (window as any).TavernHelper.generate({ user_input: '脚本重生成', generation_type: 'regenerate' });
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(2);
      expect(m.processVectorRecall).not.toHaveBeenCalled();

      // TavernHelper.generate 在 swipe / impersonate 下也不得误跑向量召回
      await (window as any).TavernHelper.generate({ user_input: '跳过 swipe', generation_type: 'swipe' });
      await (window as any).TavernHelper.generate({ user_input: '跳过 impersonate', generation_type: 'impersonate' });
      expect(m.processVectorRecall).not.toHaveBeenCalled();
    });

    it('swipe / continue / impersonate / quiet / automatic_trigger / 零层 跳过独立 Agent', async () => {
      m.fillMode = 'classic';
      m.api.chat = [
        { is_user: false, mes: '开场白' },
        { is_user: true, mes: '用户发言' },
      ];

      for (const [type, params] of [
        ['swipe', {}],
        ['continue', {}],
        ['impersonate', {}],
        ['quiet', {}],
        ['normal', { automatic_trigger: true }],
      ] as const) {
        await m.api.eventSource.emit('generation_started', type, params, false);
        await m.api.eventSource.emit('generation_after_commands', type, params, false);
      }

      await (window as any).TavernHelper.generate({ user_input: '跳过', generation_type: 'swipe' });
      await (window as any).TavernHelper.generate({ user_input: '跳过', generation_type: 'continue' });
      await (window as any).TavernHelper.generate({ user_input: '跳过', generation_type: 'impersonate' });
      await (window as any).TavernHelper.generate({ user_input: '跳过', quiet_prompt: 'internal' });
      await (window as any).TavernHelper.generate({ user_input: '跳过', automatic_trigger: true });

      m.zeroLayerOwned = true;
      await m.api.eventSource.emit('generation_started', 'normal', {}, false);
      await m.api.eventSource.emit('generation_after_commands', 'normal', {}, false);

      expect(m.runStandaloneAgent).not.toHaveBeenCalled();
    });
  });

  describe('6. 独立 Agent 失败不阻断（fail-safe）', () => {
    it.each(['fallback', 'throw'] as const)('hybrid_algo 模式独立 Agent %s 时保留召回结果并放行正文发送', async (failureMode) => {
      m.fillMode = 'hybrid_algo';
      m.runHybridRecall.mockImplementationOnce(async (opts: any) => {
        opts.onEntriesApplied?.('CharBook', [{ uid: 'db-1', type: 'constant' }]);
        return { success: true, skipped: false, blueLightCount: 1 };
      });
      if (failureMode === 'fallback') {
        m.runStandaloneAgent.mockResolvedValueOnce({
          status: 'fallback',
          greenlightCount: 0,
          greenlights: [],
          reason: 'timeout',
          error: 'Agent 超时',
        });
      } else {
        m.runStandaloneAgent.mockRejectedValueOnce(new Error('Agent unexpected error'));
      }

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 'db-1', comment: '总结条目-1', disable: false, constant: false },
          { world: 'CharBook', uid: 'lore-1', comment: '普通设定', disable: true, constant: false },
        ],
      };

      await expect(runNormalHostSend('继续冒险', lores)).resolves.toBeUndefined();
      expect(m.runHybridRecall).toHaveBeenCalledTimes(1);
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(lores.CharBook[0].constant).toBe(true);
      expect(lores.CharBook[1].constant).toBe(false);
    });

    it('TavernHelper.generate 中独立 Agent 失败或抛错仍放行原始 generate', async () => {
      m.fillMode = 'vector';
      m.shouldProcessSummary.mockReturnValue(true);
      m.runStandaloneAgent.mockRejectedValueOnce(new Error('Agent crash'));

      const res = await (window as any).TavernHelper.generate({ user_input: '照常发送' });
      expect(res).toEqual({ ok: true, args: [{ user_input: '照常发送' }] });
      expect(m.processVectorRecall).toHaveBeenCalledTimes(1);
      expect(m.hostGenerate).toHaveBeenCalledTimes(1);
    });

    it.each(['failure', 'throw'] as const)('crossfire + 剧情推进关闭 + Agent 启用：向量召回 %s 时仅告警不阻断，独立 Agent 仍同步绿灯', async (vectorFailure) => {
      m.fillMode = 'crossfire';
      m.settings.plotSettings = { enabled: false };
      m.evaluatePlot.mockReturnValue({ process: false, reason: 'plot_disabled' });
      m.shouldProcessSummary.mockReturnValue(true);
      if (vectorFailure === 'failure') {
        m.processVectorRecall.mockResolvedValueOnce({ success: false, skipped: false, reason: 'rerank_error' });
      } else {
        m.processVectorRecall.mockRejectedValueOnce(new Error('向量服务异常'));
      }
      m.runStandaloneAgent.mockResolvedValueOnce({
        status: 'applied',
        greenlightCount: 1,
        greenlights: [{ bookName: 'CharBook', uid: 101 }],
      });

      const lores = {
        CharBook: [
          { world: 'CharBook', uid: 101, comment: '角色设定', disable: true, constant: false },
          { world: 'CharBook', uid: 202, comment: 'TavernDB-ACU-Summary-1', disable: false, constant: false },
        ],
      };

      await expect(runNormalHostSend('继续推进', lores)).resolves.toBeUndefined();
      expect(m.processVectorRecall).toHaveBeenCalledTimes(1);
      expect(m.runStandaloneAgent).toHaveBeenCalledTimes(1);
      expect(m.showToastr).toHaveBeenCalledWith(
        'warning',
        vectorFailure === 'failure' ? '纪要召回未完成，继续发送。' : '纪要召回异常，继续发送。',
        '剧情推进',
      );
      expect(lores.CharBook[0].disable).toBe(false);
      expect(lores.CharBook[0].constant).toBe(true);
      expect(lores.CharBook[1].constant).toBe(false);
    });
  });

  describe('7. CHAT_CHANGED 跨角色卡失配发现', () => {
    function mountChatChangedHost() {
      const pinia = createPinia();
      setActivePinia(pinia);
      const modulesStore = useIndependentModulesStore();
      const host = defineComponent({
        setup() {
          useChatChangedListener();
          return () => h('div');
        },
      });
      const el = document.createElement('div');
      document.body.appendChild(el);
      const app = createApp(host);
      app.use(pinia);
      app.mount(el);
      return { app, modulesStore };
    }

    it('发现失配时写入 store 并发送防重非阻断提示；切到干净卡后清空并重置防重', async () => {
      const { app, modulesStore } = mountChatChangedHost();
      try {
        m.inspectMismatch.mockResolvedValueOnce({
          mismatch: true,
          bookNames: ['CardBookA'],
          reason: 'config_agent_mode',
        });

        await m.api.eventSource.emit('chat_changed', 'card-a-chat');
        notifyChatRuntimeReloaded_ACU('card-a-chat');
        await flushMicrotasks();

        expect(m.inspectMismatch).toHaveBeenCalledTimes(1);
        expect(modulesStore.agentMismatch).toEqual({
          mismatch: true,
          bookNames: ['CardBookA'],
          reason: 'config_agent_mode',
        });
        expect(m.notify).toHaveBeenCalledTimes(1);
        expect(m.notify.mock.calls[0][0]).toBe('warning');
        expect(String(m.notify.mock.calls[0][1])).toContain('CardBookA');

        // 同卡同原因同书名重复触发时防重，不重复刷屏
        m.inspectMismatch.mockResolvedValueOnce({
          mismatch: true,
          bookNames: ['CardBookA'],
          reason: 'config_agent_mode',
        });
        await m.api.eventSource.emit('chat_changed', 'card-a-chat');
        notifyChatRuntimeReloaded_ACU('card-a-chat');
        await flushMicrotasks();

        expect(m.inspectMismatch).toHaveBeenCalledTimes(2);
        expect(modulesStore.agentMismatch?.mismatch).toBe(true);
        expect(m.notify).toHaveBeenCalledTimes(1);

        // 切到无失配角色卡后清空 store 并重置防重签名
        m.inspectMismatch.mockResolvedValueOnce({ mismatch: false, bookNames: [] });
        await m.api.eventSource.emit('chat_changed', 'card-b-chat');
        notifyChatRuntimeReloaded_ACU('card-b-chat');
        await flushMicrotasks();

        expect(modulesStore.agentMismatch).toBeNull();

        // 再次切回 card-a-chat 会重新提示一次
        m.inspectMismatch.mockResolvedValueOnce({
          mismatch: true,
          bookNames: ['CardBookA'],
          reason: 'config_agent_mode',
        });
        await m.api.eventSource.emit('chat_changed', 'card-a-chat');
        notifyChatRuntimeReloaded_ACU('card-a-chat');
        await flushMicrotasks();

        expect(m.notify).toHaveBeenCalledTimes(2);
      } finally {
        app.unmount();
      }
    });

    it('过期聊天失配检测结果晚返回时不得覆盖新聊天状态', async () => {
      const { app, modulesStore } = mountChatChangedHost();
      try {
        const staleCheck = createDeferred<any>();
        m.inspectMismatch
          .mockImplementationOnce(() => staleCheck.promise)
          .mockResolvedValueOnce({ mismatch: false, bookNames: [] });

        await m.api.eventSource.emit('chat_changed', 'card-old');
        notifyChatRuntimeReloaded_ACU('card-old');
        await flushMicrotasks();

        await m.api.eventSource.emit('chat_changed', 'card-new');
        notifyChatRuntimeReloaded_ACU('card-new');
        await flushMicrotasks();

        staleCheck.resolve({
          mismatch: true,
          bookNames: ['OldBook'],
          reason: 'active_snapshot',
        });
        await flushMicrotasks();

        expect(modulesStore.agentMismatch).toBeNull();
        expect(m.notify).not.toHaveBeenCalled();
      } finally {
        app.unmount();
      }
    });
  });
});
