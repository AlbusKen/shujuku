import { isIndependentModuleEnabled_ACU } from '../../service/settings/independent-modules-service';
import { captureTakeoverLease_ACU, isTakeoverEnabled_ACU, subscribeTakeoverControl_ACU } from '../../shared/takeover-control';
import { abortAllActiveRequests_ACU } from '../../service/runtime/state-manager';
import { stopLoopState_ACU } from '../../service/loop/loop-controller';
// init.ts — 初始化编排（presentation 层：负责事件绑定、UI 初始化、模块串联）
// 从 05_core_tail.js 迁入

import { cancelPendingChatMutationRefresh_ACU, flushChatMutationRefresh_ACU, scheduleChatMutationRefresh_ACU, waitForPendingChatMutationRefresh_ACU } from './chat-mutation-scheduler';
import { installHostEventWaitGate_ACU, installPlotSendEventGate_ACU, redirectPlotSendEvent_ACU, shouldBypassGenerateAfterDataWaitGate_ACU, type HostReleaseFactory_ACU } from './plot-send-event-gate';
import { PassiveCompletionReceiver_ACU } from './passive-completion-receiver';
import { abortWithReason_ACU, runWithAbortSignal_ACU, throwIfAborted_ACU } from '../../shared/abort-signal';
import { installZeroLayerBootstrap_ACU } from './zero-layer-bootstrap';
import { readOrdinaryZeroLayerState_ACU } from '../../service/zero-layer/ordinary-state';
import { showToastr_ACU } from '../theme/toast';
import { attemptToLoadCoreApis_ACU } from '../triggers/settings-ui-sync/settings-ui-connect';
import { formatHostCapabilities_ACU, getLastHostCapabilities_ACU } from '../../shared/host-compat/tavern-helper-compat';
import { ensureInitialSeedCheckpoint_ACU, handleChatCompletionReady_ACU, loadPresetAndCleanCharacterData_ACU } from '../../service/runtime/helpers-remaining';
import { SillyTavern_API_ACU, type ACUMessage } from '../../shared/host-api';
import { autoFillSchedulingPendingCount_ACU, consumeGenerationContextForEnded_ACU, currentChatFileIdentifier_ACU, currentJsonTableData_ACU, discardGenerationContextBySeq_ACU, discardLatestGenerationContext_ACU, generationGate_ACU, getCurrentIsolationKey_ACU, getGenerationContextForCommands_ACU, hasActiveContentGeneration_ACU, isAutoUpdatingCard_ACU, isContentGenerationContext_ACU, clearUserSendIntent_ACU, markUserSendIntent_ACU, isProcessing_Plot_ACU, isQuietLikeGeneration_ACU, isRecentUserSendIntent_ACU, loopState_ACU, recordGenerationContext_ACU, recordLastUserSend_ACU, settings_ACU, evaluatePlotForGeneration_ACU, shouldProcessSummaryVectorIndexForGeneration_ACU, type GenerationContext_ACU, _set_allChatMessages_ACU, _set_currentChatFileIdentifier_ACU, _set_currentJsonTableData_ACU, _set_independentTableStates_ACU, _set_lastTotalAiMessages_ACU, _set_tempPlotToSave_ACU, _set_wasStoppedByUser_ACU} from '../../service/runtime/state-manager';
import { applyTemplateScopeForCurrentChat_ACU, loadSettings_ACU } from '../../service/settings/settings-service';
import { resetScriptStateForNewChat_ACU } from '../../service/worldbook/injection-engine';
import { resetPlotAgentWorldbookSessionSnapshot_ACU } from '../../service/agent/agent-worldbook-takeover';
import { loadAgentWorldbookRuntimeControl_ACU } from '../../service/agent/agent-worldbook-config-meta';
import { getAgentWorldbookRuntimeRevision_ACU, isAgentWorldbookRuntimeEnabled_ACU } from '../../service/agent/agent-worldbook-runtime-state';
import {
  planPreGenerationStages_ACU,
  runStandaloneAgentWorldbookDecision_ACU, syncStandaloneAgentGreenlightsToLores_ACU,
  type StandaloneAgentDecisionResult_ACU,
} from '../../service/agent/agent-standalone-runtime';
import { captureCheckpointVaultForCurrentChat_ACU, installCheckpointDeleteGuard_ACU } from '../../service/chat/checkpoint-delete-guard';
import { installMaterialCheckpointScheduler_ACU } from '../../service/continuation/agent/agent-checkpoint-scheduler';
import { reloadStorageProvider, disposeStorageProvider, getRuntimeLifecycleEpoch_ACU, hydrateStorageProviderFromSnapshot_ACU } from '../../service/table/table-storage-strategy';
import { createCanonicalSnapshotEnvelope_ACU } from '../../service/table/canonical-snapshot-envelope';
import { isSqliteMode } from '../../service/table/storage-mode';
import { flushRuntimeOnlyPendingChanges_ACU } from '../../service/table/runtime-only-pending-flush';
import { ensureNoActiveProvisionalBridgeForCurrentScope_ACU } from '../../service/table/manual-catch-up-provisional-bridge';
import { notifyChatRuntimeReloaded_ACU } from '../../shared/chat-runtime-reload-signal';
import { bumpTableReplayGeneration_ACU } from '../../shared/table-replay-generation';
import { refreshMergedDataAndNotifyWithUI_ACU } from '../components/pipeline-ui-helpers';
import { cleanChatName_ACU, logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { logAutoFillSkip_ACU, logContentOptimizationSkip_ACU } from '../../shared/trigger-diagnostics';
import { markPlotIntercept_ACU, shouldSkipPlotIntercept_ACU } from '../../service/plot/plot-logic';
import { orchestrateTavernHelperHook_ACU, orchestrateAfterCommandsStrategy1_ACU, orchestrateAfterCommandsStrategy2_ACU } from '../../service/plot/plot-orchestrator';
import { flushPlotPendingSave_ACU } from '../../service/runtime/plot-runtime/plot-history-preset';
import { isPlotPlanningInFlight_ACU } from '../../service/runtime/plot-runtime/plot-entry';
import { forceFlushChatSave_ACU, refreshMessageBlock_ACU, saveChatToHostStrict_ACU } from '../../service/chat/chat-service';
import { beginHostGenerationUi_ACU, getSendTextareaValue_ACU, releaseHostSendLock_ACU, setSendTextareaValue_ACU, type HostInputWriteFailure_ACU } from '../../shared/host-input';
import { cancelPendingContentOptimizationEvent_ACU, captureContentOptimizationEventScope_ACU, handleContentOptimizationEvent_ACU } from '../triggers/settings-ui-sync/settings-ui-connect';
import { cancelPendingAutoFillEvent_ACU, captureAutoFillEventScope_ACU, triggerAutomaticUpdateIfNeeded_ACU } from '../triggers/settings-ui-sync/settings-ui-trigger';
import {
  captureNativeSwipeTableIntent_ACU, formatNativeSwipeErrorNotice_ACU, formatNativeSwipeUnsupportedNotice_ACU,
  hasNativeSwipeCandidateChange_ACU, isNativeSwipeUnsupportedResult_ACU, readNativeSwipeWorldbookProjection_ACU,
  registerNativeSwipeTableCandidate_ACU, restoreNativeSwipeTableCandidate_ACU, syncNativeSwipeTableAfterBodyEdit_ACU,
  type NativeSwipeTableIntent_ACU, type NativeSwipeTableResult_ACU,
} from '../../service/table/native-swipe-table';
import { projectTableWorldbookForRequest_ACU } from '../../service/worldbook/request-table-worldbook';
import { abortActivePlotPlanning_ACU, runOptimizationLogicWithUI_ACU } from '../components/plot-planning-ui';
import { beginPlotSendDisguise_ACU, isPendingDisguiseGenerationType_ACU, type PlotSendDisguiseHandle_ACU } from '../components/plot-pending-disguise';
import { processSummaryVectorIndexBeforeGenerationWithUI_ACU, rebuildCurrentSummaryVectorIndexWithUI_ACU, rebuildOutdatedSummaryVectorIndexInBackground_ACU, shouldRebuildSummaryVectorIndexWithUI_ACU } from '../components/summary-vector-index-ui';
import { preloadSummaryVectorIndexCacheForCurrentChat_ACU } from '../../service/vector/summary-vector-index-cache-service';
import { restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU } from '../../service/vector/summary-vector-index-flush-queue';
import {
  cleanupSummaryVectorIndexForDeletedChat_ACU,
  sweepOrphanSummaryVectorIndexFiles_ACU,
} from '../../service/vector/summary-vector-index-chat-deletion-gc';
import { topLevelWindow_ACU } from '../../shared/env';
import { getHostWindow } from '../../shared/runtime-env';
import { notify_ACU } from '../../shared/notice-hub';
import { captureChatOperationScope_ACU, chatOperationScopeMatches_ACU } from '../../service/runtime/chat-operation-scope';
import { createV2HistoryRewriteState_ACU } from '../../service/table/table-v2-recovery-service';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { useDataManagement } from '../../presentation-v2/composables/useDataManagement';

import { bindContinuationInternalAiGenerationStarted_ACU, consumeContinuationInternalAiGenerationEnded_ACU } from '../../service/continuation/internal-ai-events';
import { getContinuationHostGenerationBridge_ACU } from '../../service/continuation/host-generation-bridge-registry';
import type { ContinuationHostGenerationRedirect_ACU } from '../../service/continuation/host-generation-bridge';
import { getContinuationRuntime_ACU } from '../../service/continuation/continuation-runtime';
import { continuationDebugErrorType_ACU } from '../../service/continuation/generation-debug';
import { bindWorldSimulationInternalAiGenerationStarted_ACU, consumeWorldSimulationInternalAiGenerationEnded_ACU, hasWorldSimulationInternalAiInflight_ACU } from '../../service/simulation/simulation-internal-ai-events';
import { createWorldSimulationCompletionIntentForCurrentChat_ACU, getWorldSimulationRuntime_ACU } from '../../service/simulation/simulation-runtime';
import { reconcileCurrentChatFillModeOnOpen_ACU } from '../../service/fill-mode/fill-mode-reconcile';
import * as fillModeGate_ACU from '../../service/fill-mode/fill-mode-gate';
import { getVectorPipelinePlanForCurrentChat_ACU, isVectorPipelineEnabledForCurrentChat_ACU } from '../../service/fill-mode/fill-mode-gate';
import { runHybridAlgoNormalModeRecall_ACU } from '../../service/hybrid-algo-recall/runtime';
import { subscribeSettingsDeferredLoadSettled_ACU } from '../../shared/settings-load-readiness';

/** 零层占用（未完成退出桥接或保存未知）的聊天：物理前缀已冻结为桥接基线，普通自动填表不能写入。 */
function isZeroLayerOwnedChat_ACU(): boolean {
  try { readOrdinaryZeroLayerState_ACU(); return false; }
  catch { return true; }
}

/** 安全读取混合算法召回门控（兼容仅部分 mock fill-mode-gate 的旧单测）。 */
function isHybridAlgoRecallEnabledSafe_ACU(): boolean {
  try {
    const fn = (fillModeGate_ACU as Record<string, unknown>).isHybridAlgoRecallEnabledForCurrentChat_ACU;
    return typeof fn === 'function' ? Boolean((fn as () => boolean)()) : false;
  } catch (error) {
    logWarn_ACU('[填表模式] 混合算法召回门控读取失败，本轮不执行本地算法召回:', error);
    return false;
  }
}


async function runStandaloneAgent_ACU(userMessage: string, signal?: AbortSignal) {
  try {
    const result = await runStandaloneAgentWorldbookDecision_ACU({
      userMessage, signal, reportWarning: text => showToastr_ACU('warning', text, 'Agent 世界书'),
    });
    return result.greenlights;
  } catch (error) {
    logWarn_ACU('[Agent 世界书] 独立决策异常，继续原始生成:', error);
    return [];
  }
}

async function ensureInitialSeedCheckpointBeforeGeneration_ACU(reason: string, { allowPendingFirstUserMessage = true } = {}) {
  try {
    // 开局脚本可能只把行写进了运行时（skipChatSave/isImportMode）。seed checkpoint 建立后会
    // 从聊天重载运行时，这些行会被直接丢弃；先写回聊天，聊天有数据时 seed 自然跳过。
    try {
      await flushRuntimeOnlyPendingChanges_ACU(reason);
    } catch (flushError) {
      logWarn_ACU(`[InitialSeed] ${reason} 写回运行时未落盘变更失败，继续初始化 checkpoint:`, flushError);
    }
    const result = await ensureInitialSeedCheckpoint_ACU({ reason, allowPendingFirstUserMessage });
    if ((result as any)?.success && isSqliteMode()) {
      await reloadStorageProvider();
    }
    return result;
  } catch (error) {
    logWarn_ACU(`[InitialSeed] ${reason} 初始化 checkpoint 失败，继续生成流程:`, error);
    return false;
  }
}



function isValidChatFileName_ACU(chatFileName: unknown): boolean {
  return typeof chatFileName === 'string' && chatFileName.trim() !== '' && chatFileName.trim() !== 'null';
}

function hasActiveChatMessages_ACU(): boolean {
  return Array.isArray((SillyTavern_API_ACU as any)?.chat) && ((SillyTavern_API_ACU as any).chat as any[]).length > 0;
}

function notifyRuntimeTableCleared_ACU(): void {
  try {
    (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
  } catch (_) {}
}

function clearDerivedRuntimeState_ACU(): void {
  disposeStorageProvider();
  _set_currentJsonTableData_ACU(null);
  _set_independentTableStates_ACU({});
  _set_allChatMessages_ACU([]);
  _set_lastTotalAiMessages_ACU(0);
}

function clearRuntimeForNoActiveChat_ACU(chatFileName: unknown): void {
  resetPlotAgentWorldbookSessionSnapshot_ACU();
  clearDerivedRuntimeState_ACU();
  _set_currentChatFileIdentifier_ACU('');
  generationGate_ACU.lastUserMessageId = null;
  generationGate_ACU.lastUserMessageText = '';
  generationGate_ACU.lastUserMessageAt = 0;
  generationGate_ACU.lastGeneration = null;
  generationGate_ACU.generationSeq = 0;
  generationGate_ACU.activeGenerations = [];
  notifyRuntimeTableCleared_ACU();
  logDebug_ACU(`ACU: No active chat after CHAT_CHANGED (${String(chatFileName)}), runtime table state cleared.`);
}

const sendIntentDocuments_ACU = new WeakSet<Document>();

// MESSAGE_SENT 监听器里用户楼层补写的等待上限：补写经宿主串行保存队列提交，
// 队列挂起时永不返回；宿主 eventSource.emit 对监听器逐个 await，监听器不返回
// 会让其后的 addOneMessage 渲染与正文请求整条链冻结。超时只放行宿主，不清 pending。
const PLOT_PENDING_FLUSH_TIMEOUT_MS_ACU = 8000;

function installSendIntentCaptureHooks_ACU() {
  try {
    const doc = getHostWindow().document;
    if (!doc || sendIntentDocuments_ACU.has(doc)) return;
    // 文档级捕获不依赖发送控件的节点身份，宿主重建控件后仍然有效。
    const onSend = (event: Event): void => {
      const target = event.target as Element | null;
      if (target?.closest?.('#send_but')) markUserSendIntent_ACU();
    };
    for (const eventType of ['click', 'pointerup', 'touchend']) {
      doc.addEventListener(eventType, onSend, true);
    }
    doc.addEventListener('keydown', (event: KeyboardEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.('#send_textarea') || event.isComposing || event.shiftKey) return;
      const key = event.key || event.code;
      if (key === 'Enter' || key === 'NumpadEnter') markUserSendIntent_ACU();
    }, true);
    sendIntentDocuments_ACU.add(doc);
  } catch (e) {
    // ignore
  }
}

export   function mainInitialize_ACU() {

    console.log('ACU_INIT_DEBUG: mainInitialize_ACU called.');
    if (attemptToLoadCoreApis_ACU()) {
      logDebug_ACU('AutoCardUpdater Initialization successful! Core APIs loaded.');
      showToastr_ACU('success', '数据库自动更新脚本已加载！', '脚本启动');

      loadSettings_ACU();
      // S0-4：注册插件保存后的 checkpoint 保管库同步（删楼恢复的影子基线）。
      installCheckpointDeleteGuard_ACU();
      installMaterialCheckpointScheduler_ACU();
      // 存盘合并兜底：页面卸载时尽力把延迟脏改动补存一次（forceFlush 永不抛；
      // 异步补存在卸载窗口内未必能送达服务器，尽力而为）。
      window.addEventListener('pagehide', () => { void forceFlushChatSave_ACU(); });
      // Register the bridge before generation events are subscribed. Runtime
      // migration remains page-owned so no chat persistence is touched at startup.
      getContinuationRuntime_ACU();
      // 新开对话时若角色卡无开场白（chat 为空），CHAT_CHANGED / 初始加载阶段无法补记填表模式；
      // 记录此标识，待首条消息入楼后补跑填表模式对账，避免首轮填表后被误判为旧会话。
      let pendingEmptyChatFillModeReconcileId = '';
      let hasHandledChatChanged = false;
      let startupFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let startupPollTimer: ReturnType<typeof setInterval> | null = null;
      // 复用聊天切换代次，避免 A → B → A 后旧提示仍可操作。
      let autoFillChatEpoch = 0;
      const showTableLoadFailure = (chatId: string, chatEpoch: number, error: unknown) => {
          if (chatEpoch !== autoFillChatEpoch) return;
          const scopeBefore = captureChatOperationScope_ACU();
          const message = error instanceof Error ? error.message : String(error);
          const chatChanged = () => chatEpoch !== autoFillChatEpoch;
          const inOriginalChat = () => {
              if (!chatChanged() && chatOperationScopeMatches_ACU(scopeBefore)) return true;
              notify_ACU('warning', '已切换聊天，请在原聊天重新加载表格后再操作。');
              return false;
          };

          // 单按钮 toast 也走通知汇流口；此处直接使用同一通道的多按钮提示。
          notify_ACU('error', `表格数据加载失败：${message}`, {
              bypassDedupe: true,
              actions: [
                  { label: '处理', run: async () => {
                      if (!inOriginalChat()) return;
                      try {
                          const result = await runUnreadableRecoveryChoiceFlow_ACU({
                              actionText: '处理表格加载失败', scopeBefore,
                              rewriteState: createV2HistoryRewriteState_ACU(),
                              shouldAbortBeforeCommit: chatChanged,
                          });
                          if (result.status === 'error_fallback') {
                              notify_ACU('error', `表格处理失败：${result.error}`);
                          } else if (result.status === 'not_needed') {
                              notify_ACU('error', `没有可用的处理方案，请先导出备份。加载失败原因：${message}`);
                          } else if (result.status === 'committed' && inOriginalChat()) {
                              // 提交已负责 SQLite 重载。这里只重建合并数据、世界书和界面。
                              const refreshed = await refreshMergedDataAndNotifyWithUI_ACU();
                              if (!refreshed?.scopeChanged && !chatChanged()) notifyChatRuntimeReloaded_ACU(chatId);
                          }
                      } catch (failure) {
                          notify_ACU('error', `处理或重新加载表格失败：${failure instanceof Error ? failure.message : String(failure)}`);
                      }
                  } },
                  { label: '导出原始数据帧备份', run: () => {
                      if (inOriginalChat()) useDataManagement().exportV2RecoveryBackups();
                  } },
              ],
          });
      };
      const reportUnreadableHistory = (chatId: string, chatEpoch: number, refresh: Awaited<ReturnType<typeof refreshMergedDataAndNotifyWithUI_ACU>>) => {
          if (refresh?.isUnreadableHistoryCurrent?.()) {
              showTableLoadFailure(chatId, chatEpoch, '表格记录损坏，无法读取。');
          }
      };

      if (
        SillyTavern_API_ACU &&
        SillyTavern_API_ACU.eventSource &&
        typeof SillyTavern_API_ACU.eventSource.on === 'function' &&
        SillyTavern_API_ACU.eventTypes
      ) {
        const captureAutoFillChatScope = (): (() => boolean) => {
          const api = SillyTavern_API_ACU;
          const chat = api.chat;
          const chatId = api.chatId;
          const characterId = api.characterId;
          const groupId = api.groupId;
          const chatKey = currentChatFileIdentifier_ACU;
          const isolationKey = getCurrentIsolationKey_ACU();
          const epoch = autoFillChatEpoch;
          return () => autoFillChatEpoch === epoch
            && SillyTavern_API_ACU === api && api.chat === chat
            && api.chatId === chatId && api.characterId === characterId && api.groupId === groupId
            && currentChatFileIdentifier_ACU === chatKey && getCurrentIsolationKey_ACU() === isolationKey;
        };

        // 正文结束上下文可能先于停止信号被消费；独立保留本轮资格直到新正文或聊天重载。
        type AutoFillBodyGeneration = {
          seq: number;
          stopped: boolean;
          isCurrentChat: () => boolean;
        };
        let autoFillBodyGeneration: AutoFillBodyGeneration | null = null;
        let nativeSwipeTableIntent: NativeSwipeTableIntent_ACU | null = null;
        type SwipeRegistration = {
          hasStoredBody(): boolean;
          complete(): Promise<boolean>;
          ready: Promise<boolean>;
          cancel(): void;
        };
        let pendingSwipeRegistration: SwipeRegistration | null = null;
        const cancelSwipeRegistration = () => {
          pendingSwipeRegistration?.cancel();
          pendingSwipeRegistration = null;
        };
        let swipeWorldbookRequest: {
          intent: NativeSwipeTableIntent_ACU; chatKey: string; isolationKey: string; isCurrentChat: () => boolean;
        } | null = null;
        const applySwipeTableView = async (
          operation: () => Promise<NativeSwipeTableResult_ACU | 'registered'>, isCurrent: () => boolean,
        ): Promise<boolean> => {
          try {
            const result = await operation();
            if (!isCurrent()) return false;
            if (result === 'updated') await flushChatMutationRefresh_ACU('chat_modified_swiped');
            if (result === 'updated' || result === 'registered') return isCurrent();
            if (isNativeSwipeUnsupportedResult_ACU(result)) {
              logDebug_ACU(`[Swipe] 表格版本切换被拒绝：${result}`);
              showToastr_ACU('info', formatNativeSwipeUnsupportedNotice_ACU(result), '数据库');
            }
          } catch (error) {
            if (isCurrent() && !(error instanceof DOMException && error.name === 'AbortError')) {
              logWarn_ACU('[Swipe] 保存候选表格状态失败。', error);
              showToastr_ACU('warning', formatNativeSwipeErrorNotice_ACU('无法切换当前 Swipe 的表格版本，已保留现有表格。', error), '数据库');
            }
          }
          return false;
        };
        // 最近一次开始/结束的生命周期身份，用于区分嵌套 quiet 的停止与正文停止。
        let autoFillStopCandidateSeq: number | undefined;
        subscribeSettingsDeferredLoadSettled_ACU(() => {
          if (!hasActiveChatMessages_ACU() || !currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object') return;
          void reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true }).catch((reconcileError) => {
            logWarn_ACU('[填表模式] 设置延迟加载完成后补记填表模式异常:', reconcileError);
          });
        });

        // [调试] 检查可用的事件类型
        logDebug_ACU('[提示词模板] 可用的事件类型:', Object.keys(SillyTavern_API_ACU.eventTypes));
        installZeroLayerBootstrap_ACU();
        // [提示词模板] 监听 CHAT_COMPLETION_SETTINGS_READY 事件，使用 makeLast 确保在 st-prompt-template 之后执行
        if (SillyTavern_API_ACU.eventTypes.CHAT_COMPLETION_SETTINGS_READY) {
          // 检查是否有 makeLast 方法
          if (typeof SillyTavern_API_ACU.eventSource.makeLast === 'function') {
            SillyTavern_API_ACU.eventSource.makeLast(
              SillyTavern_API_ACU.eventTypes.CHAT_COMPLETION_SETTINGS_READY,
              handleChatCompletionReady_ACU
            );
            logDebug_ACU('[提示词模板] 已注册 CHAT_COMPLETION_SETTINGS_READY 事件监听（makeLast）');
          } else {
            // 如果没有 makeLast，使用普通 on
            SillyTavern_API_ACU.eventSource.on(
              SillyTavern_API_ACU.eventTypes.CHAT_COMPLETION_SETTINGS_READY,
              handleChatCompletionReady_ACU
            );
            logDebug_ACU('[提示词模板] 已注册 CHAT_COMPLETION_SETTINGS_READY 事件监听（on）');
          }
        }
        // P7：聊天被删除时清理其向量外置存档 / IDB 缓存 / flush 任务。
        // 延迟 5s 执行：等宿主完成删除后的状态收敛（characters[].chats、当前聊天切换）再枚举校验。
        const handleChatDeletedForVectorCleanup_ACU = (deletedChatName: unknown): void => {
          const name = String(deletedChatName || '').trim();
          if (!name) return;
          setTimeout(() => {
            void cleanupSummaryVectorIndexForDeletedChat_ACU(name).catch((error: any) => {
              logWarn_ACU('[交火向量索引] 聊天删除清理失败（将由孤儿清扫兜底）:', error?.message || error);
            });
          }, 5000);
        };
        if (SillyTavern_API_ACU.eventTypes.CHAT_DELETED) {
          SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.CHAT_DELETED, handleChatDeletedForVectorCleanup_ACU);
          logDebug_ACU('[交火向量索引] 已注册 CHAT_DELETED 向量清理监听');
        }
        // GROUP_CHAT_DELETED 在本地 eventTypes 类型声明快照中缺失（运行时存在），用索引访问。
        const groupChatDeletedEventType = (SillyTavern_API_ACU.eventTypes as Record<string, string>)['GROUP_CHAT_DELETED'];
        if (groupChatDeletedEventType) {
          SillyTavern_API_ACU.eventSource.on(groupChatDeletedEventType, handleChatDeletedForVectorCleanup_ACU);
          logDebug_ACU('[交火向量索引] 已注册 GROUP_CHAT_DELETED 向量清理监听');
        }
        // P7：启动 60s 后执行孤儿清扫（内部 localStorage 节流 24h），
        // 兜住插件未加载期间被删除的聊天遗留的向量存档。
        setTimeout(() => {
          void sweepOrphanSummaryVectorIndexFiles_ACU().catch((error: any) => {
            logWarn_ACU('[交火向量索引] 孤儿清扫失败:', error?.message || error);
          });
        }, 60_000);

        SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.CHAT_CHANGED, async (chatFileName: string) => {
          clearUserSendIntent_ACU();
          hasHandledChatChanged = true;
          if (startupFallbackTimer !== null) {
            clearTimeout(startupFallbackTimer);
            startupFallbackTimer = null;
          }
          if (startupPollTimer !== null) {
            clearInterval(startupPollTimer);
            startupPollTimer = null;
          }
          // 存盘合并兜底冲洗：必须在任何旧聊天引用被替换前跑，尽力而为，不 await、不抛。
          // ①填表运行中途切聊天时，运行窗口 finally 的冲洗会落在新聊天之后、或还没跑，
          //   旧聊天未冲洗的脏只有换底前这一次机会；②宿主切聊天是否先保存旧聊天未经验证，
          //   不依赖该假设；③forceFlush 无脏=同步 no-op，常态切聊天成本为零，不造成每次切换多存一遍。
          void forceFlushChatSave_ACU();
          // 换聊天：最新回放快照立即失效（帧对象身份校验之外的显式代次边界）。
          bumpTableReplayGeneration_ACU();
          const chatEpoch = ++autoFillChatEpoch;
          autoFillBodyGeneration = null;
          nativeSwipeTableIntent = null;
          cancelSwipeRegistration();
          swipeWorldbookRequest = null;
          autoFillStopCandidateSeq = undefined;
          pendingEmptyChatFillModeReconcileId = '';
          cancelPendingAutoFillEvent_ACU();
          cancelPendingContentOptimizationEvent_ACU();
          logDebug_ACU(`ACU CHAT_CHANGED event: ${chatFileName}`);

          const hasValidChatFileName_ACU = isValidChatFileName_ACU(chatFileName);
          if (!hasValidChatFileName_ACU && !hasActiveChatMessages_ACU()) {
            clearRuntimeForNoActiveChat_ACU(chatFileName);
            // 同步返回路径：推迟到本次事件分发之后，确保新 UI 已收到 CHAT_CHANGED。
            setTimeout(() => notifyChatRuntimeReloaded_ACU(chatFileName), 0);
            return;
          }

          // [修复] 换卡/换聊天时立即丢弃所有派生缓存。
          // 后续延迟阶段只从当前聊天持久化 metadata / 消息日志重建，避免旧表和旧模板在窗口期继续显示。
          if (hasValidChatFileName_ACU) {
            clearDerivedRuntimeState_ACU();
            notifyRuntimeTableCleared_ACU();
            cancelPendingChatMutationRefresh_ACU();
            if (isSqliteMode()) logDebug_ACU('[SQLite] CHAT_CHANGED: 立即销毁旧数据库实例');
          }

          await resetScriptStateForNewChat_ACU(chatFileName, { reason: 'chat_changed' });
          const agentRuntimeRevision = getAgentWorldbookRuntimeRevision_ACU();

          // [触发门控] generationGate 重置已搬到 service 层的 resetScriptStateForNewChat_ACU 中

          // [触发门控] 每次切换聊天都尝试安装一次 capture 钩子（防止 DOM 重新渲染导致丢失）
          installSendIntentCaptureHooks_ACU();

          await loadPresetAndCleanCharacterData_ACU();
          if (chatEpoch === autoFillChatEpoch) {
            void loadAgentWorldbookRuntimeControl_ACU(agentRuntimeRevision);
          }

          // [剧情推进] TavernHelper钩子：拦截直接的JS调用
          if (!(window as any).original_TavernHelper_generate_ACU) {
            if ((window as any).TavernHelper && typeof (window as any).TavernHelper.generate === 'function') {
              (window as any).original_TavernHelper_generate_ACU = (window as any).TavernHelper.generate;
              (window as any).TavernHelper.generate = async function (...args: any[]) {
                const options = args[0] || {};
                // [幂等闸] 同一 options 被二次 generate 时（如卡片脚本回灌），带标记的已规划请求
                // 直接透传原始 generate，不再进规划；与 GENERATION_AFTER_COMMANDS 的
                // _qrf_processed_by_hook 早退同口径，防止每调用一次多包一层。
                if (options && options._qrf_processed_by_hook === true) {
                  return (window as any).original_TavernHelper_generate_ACU.apply(this, args);
                }
                if (!isTakeoverEnabled_ACU()) return (window as any).original_TavernHelper_generate_ACU.apply(this, args);
                const takeoverLease = captureTakeoverLease_ACU();

                // quiet/automatic_trigger 直接透传
                if (isQuietLikeGeneration_ACU('tavernhelper', { quiet_prompt: options.quiet_prompt }) || options.automatic_trigger) {
                  return (window as any).original_TavernHelper_generate_ACU.apply(this, args);
                }

                // 零层聊天的正文只经输入分流或 submitZeroLayerInput；不先做普通规划/召回再被请求门禁拒绝。
                try {
                  readOrdinaryZeroLayerState_ACU();
                } catch (error) {
                  showToastr_ACU('warning', '当前聊天由零层接管，卡片的 TavernHelper.generate 正文调用未执行；请改用 AutoCardUpdaterAPI.submitZeroLayerInput。', '零层');
                  throw error;
                }

                const userInputForInitialSeed = String(options.user_input || options.prompt || getSendTextareaValue_ACU() || '').trim();
                if (userInputForInitialSeed) {
                  await ensureInitialSeedCheckpointBeforeGeneration_ACU('tavernhelper_generate_before_ai', { allowPendingFirstUserMessage: true });
                }

                const vectorRecall = shouldProcessSummaryVectorIndexForGeneration_ACU('tavernhelper', options, false);
                const hybridAlgoRecall = !vectorRecall && isHybridAlgoRecallEnabledSafe_ACU();
                if (vectorRecall) {
                  const userInput = String(options.user_input || options.prompt || getSendTextareaValue_ACU() || '').trim();
                  try {
                    const summaryVectorResult = await processSummaryVectorIndexBeforeGenerationWithUI_ACU({ userInput, source: 'tavernhelper' });
                    logDebug_ACU(`[交火模式纪要索引] TavernHelper.generate 发送前处理完成：success=${summaryVectorResult.success}, skipped=${summaryVectorResult.skipped === true}, reason=${summaryVectorResult.reason || 'none'}, keywords=${summaryVectorResult.keywordCount ?? 0}, injected=${summaryVectorResult.injectedCount ?? 0}`);
                  } catch (error) {
                    // T5：发送前注入失败不得中断宿主生成（与 GENERATION_AFTER_COMMANDS 的降级一致）。
                    logWarn_ACU('[交火模式纪要索引] TavernHelper.generate 发送前注入失败，继续原始生成:', error);
                  }
                } else if (hybridAlgoRecall) {
                  const userInput = String(options.user_input || options.prompt || getSendTextareaValue_ACU() || '').trim();
                  try {
                    const hybridResult = await runHybridAlgoNormalModeRecall_ACU({
                      userInput,
                      chat: Array.isArray(SillyTavern_API_ACU?.chat) ? SillyTavern_API_ACU.chat : undefined,
                      source: 'tavernhelper',
                      assertActive: () => takeoverLease.assertActive(),
                    });
                    logDebug_ACU(`[混合算法召回] TavernHelper.generate 发送前处理完成：success=${hybridResult.success}, skipped=${hybridResult.skipped === true}, belowThreshold=${hybridResult.belowThreshold === true}, blueLights=${hybridResult.blueLightCount ?? 0}, elapsedMs=${hybridResult.elapsedMs ?? 0}`);
                  } catch (error) {
                    logWarn_ACU('[混合算法召回] TavernHelper.generate 发送前召回失败，继续原始生成:', error);
                  }
                }

                // [重构] 调用 service 层编排函数，传入 UI 规划回调
                takeoverLease.assertActive();
                const result = await orchestrateTavernHelperHook_ACU(options, runOptimizationLogicWithUI_ACU);
                takeoverLease.assertActive();

                switch (result.action) {
                  case 'planned': {
                    // 只有最终提示词实际写入宿主消费字段后，才放行原始 generate。
                    try {
                      if (!result.writeBack || !result.finalMessage?.trim()) throw new Error('missing_final_prompt');
                      if (result.writeBack.target === 'injects') {
                        options.injects[0].content = result.writeBack.value;
                      } else if (result.writeBack.target === 'prompt') {
                        options.prompt = result.writeBack.value;
                      } else {
                        options.user_input = result.writeBack.value;
                      }
                      const written = result.writeBack.target === 'injects'
                        ? options.injects[0].content : options[result.writeBack.target];
                      if (written !== result.finalMessage) throw new Error('final_prompt_write_mismatch');
                      markPlotIntercept_ACU(result.finalMessage);
                      options._qrf_processed_by_hook = true;
                    } catch {
                      showToastr_ACU('error', '推进提示词写回未完成，正文发送已停止。', '剧情推进');
                      return;
                    }
                    break;
                  }
                  case 'busy':
                    return;
                  case 'failed':
                  case 'skipped':
                  case 'loop_retry':
                    showToastr_ACU('error', '本次推进未取得有效提示词，正文发送已停止。', '剧情推进');
                    return;
                  case 'aborted': {
                    if (result.manual === true) {
                      options._qrf_processed_by_hook = true;
                      return Promise.resolve();
                    }
                    break;
                  }
                  case 'passthrough': {
                    // 流式、忙碌和剧情权限均以编排器实际结果为准，不能抢在规划之前另做决策。
                    if (!userInputForInitialSeed || !isAgentWorldbookRuntimeEnabled_ACU()) break;
                    const stages = planPreGenerationStages_ACU({
                      plotGate: evaluatePlotForGeneration_ACU('tavernhelper', options, false),
                      plotEligible: false, vectorRecall, hybridAlgoRecall,
                      agentEnabled: true, freshIntent: isRecentUserSendIntent_ACU(),
                      generationType: options.generation_type ?? options.type ?? 'normal',
                      background: !!loopState_ACU.isRetrying, zeroLayer: false,
                    });
                    if (stages.runStandaloneAgent) {
                      await runStandaloneAgent_ACU(userInputForInitialSeed, options.signal);
                      takeoverLease.assertActive();
                    }
                    break;
                  }
                }

                return await (window as any).original_TavernHelper_generate_ACU.apply(this, args);
              };
              logDebug_ACU('[剧情推进] TavernHelper.generate hook registered.');
            }
          }
          // [新增] 切换角色卡（聊天）时，强制从新聊天记录的本地数据读取最新的表格并刷新UI
          logDebug_ACU('ACU: Chat changed, forcing reload of table data from new chat history.');
          const scheduledChatIdentifier_ACU = cleanChatName_ACU(chatFileName);

          // 稍作延迟以确保SillyTavern已完全加载新聊天的消息列表
          setTimeout(async () => {
           // C5 加载失败可见化：三层兼容读取全部失败的真损坏数据才会走到这里的
           // catch——不再静默空表，弹可操作的错误提示。
           try {
             if (chatEpoch !== autoFillChatEpoch || (scheduledChatIdentifier_ACU && currentChatFileIdentifier_ACU !== scheduledChatIdentifier_ACU)) {
                 logDebug_ACU(`ACU: Skip delayed chat refresh because active chat already changed to "${currentChatFileIdentifier_ACU || '未知'}".`);
                 return;
             }

             if (!hasActiveChatMessages_ACU()) {
                 clearRuntimeForNoActiveChat_ACU(chatFileName);
                 if (hasValidChatFileName_ACU && scheduledChatIdentifier_ACU) {
                     pendingEmptyChatFillModeReconcileId = scheduledChatIdentifier_ACU;
                 }
                 notifyChatRuntimeReloaded_ACU(chatFileName);
                 return;
             }

             // 先重新读取当前聊天持久化消息，再应用 chat_metadata 中的聊天模板快照。
             // 此处是“持久化 → 派生缓存”的唯一重建入口，不能依赖切换前遗留的 TABLE_TEMPLATE/currentJsonTableData。
             // 聊天消息投影由下方 refreshMergedDataAndNotifyWithUI_ACU 内部统一加载（pipeline.ts），
             // 模板作用域只读 chat_metadata，不依赖消息投影，这里不再重复全量拉取。
             applyTemplateScopeForCurrentChat_ACU();

            // 阶段 D：合并刷新（一轮 V2 replay，产出 canonical）与 provider hydrate 收敛。
            // 先执行 merged refresh 拿到最终 canonical 数据，SQLite 模式下用 envelope
            // hydrate provider（零 replay）；refresh 失败/degraded/身份漂移时回退冷
            // reloadStorageProvider（保持既有两轮链路的完整语义与 fallback 状态机）。
            // UI 通知由 refreshMergedDataAndNotifyWithUI_ACU 内部完成。
            const refreshResult = await refreshMergedDataAndNotifyWithUI_ACU();
            if (refreshResult?.scopeChanged || chatEpoch !== autoFillChatEpoch) {
                logDebug_ACU('ACU: CHAT_CHANGED 延迟刷新期间聊天或隔离标识已切换，跳过冷 reload、填表模式协调与向量预热。');
                return;
            }
            if (isSqliteMode()) {
                const envelope = refreshResult
                    && !refreshResult.degraded
                    && refreshResult.mergedData
                    ? createCanonicalSnapshotEnvelope_ACU({
                        data: refreshResult.mergedData,
                        chatIdentity: String(currentChatFileIdentifier_ACU || ''),
                        isolationKey: getCurrentIsolationKey_ACU(),
                        storageMode: 'sqlite',
                        lifecycleEpoch: getRuntimeLifecycleEpoch_ACU(),
                        source: 'merged_refresh',
                        fromTemplateFallback: refreshResult.fromTemplateFallback === true,
                    })
                    : null;
                if (envelope) {
                    logDebug_ACU('[SQLite] CHAT_CHANGED: 用 canonical snapshot hydrate 内存数据库...');
                    const hydrated = await hydrateStorageProviderFromSnapshot_ACU(envelope);
                    if (hydrated.ok) {
                        logDebug_ACU('[SQLite] CHAT_CHANGED: snapshot hydrate 完成');
                    } else if (hydrated.failureCode === 'stale_load_discarded') {
                        logDebug_ACU(`[SQLite] CHAT_CHANGED: snapshot 身份漂移（${hydrated.failureCode}），回退冷 reload。`);
                        try {
                            await reloadStorageProvider();
                        } catch (e: any) {
                            logError_ACU(`[SQLite] CHAT_CHANGED: 冷 reload 失败: ${e?.message}`);
                        }
                    } else {
                        // provider_fallback（SQLite hydrate 失败已自动回退 native）或
                        // provider_load_failed：保持 hydrate 返回的 fallback 状态机。
                        logError_ACU(`[SQLite] CHAT_CHANGED: snapshot hydrate 失败: ${hydrated.failureCode || 'unknown'}${hydrated.error ? `: ${hydrated.error}` : ''}`);
                    }
                } else {
                    logDebug_ACU('[SQLite] CHAT_CHANGED: merged refresh 未产出可用 canonical（degraded/空数据），回退冷 reload。');
                    try {
                        await reloadStorageProvider();
                    } catch (e: any) {
                        logError_ACU(`[SQLite] CHAT_CHANGED: 数据库重建失败: ${e?.message}`);
                    }
                }
            }

            // 打开对话的填表模式协调：补记模式、经典模式补完飞行开关、登记就绪状态。
            // 刷新降级时不补记也不补完，就绪状态登记为 pending(table_not_loaded)；失败只在填表模式页常驻显示。
            if (!scheduledChatIdentifier_ACU || currentChatFileIdentifier_ACU === scheduledChatIdentifier_ACU) {
                try {
                    const reconciled = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: !!refreshResult && !refreshResult.degraded });
                    if (reconciled.record && 'reason' in reconciled.record && reconciled.record.reason === 'save_failed') {
                        logWarn_ACU(`[填表模式] 对话填表模式记录保存失败，下次打开对话重试: ${reconciled.record.error || 'unknown'}`);
                    }
                } catch (reconcileError) {
                    logWarn_ACU('[填表模式] 打开对话的填表模式协调异常:', reconcileError);
                }
            }

            // [交火向量索引] 聊天数据刷新完成后，预热当前聊天对应的外置分片缓存。
            // 注意：必须放在 refreshMergedDataAndNotifyWithUI_ACU 之后，否则可能读取到旧聊天的 manifest。
            // 预热只是热缓存：未启用向量管线的聊天跳过整段聊天逆序扫描与外置分片加载；
            // 检索路径会按需加载分片。门控推导异常时保持原行为（照常预热）。
            let vectorPipelineEnabled = true;
            try {
                vectorPipelineEnabled = isVectorPipelineEnabledForCurrentChat_ACU();
            } catch (gateError) {
                logWarn_ACU('[交火向量索引] 向量管线门控推导失败，按原行为预热缓存:', gateError);
            }
            const vectorCacheResult: Awaited<ReturnType<typeof preloadSummaryVectorIndexCacheForCurrentChat_ACU>> = vectorPipelineEnabled
                ? await preloadSummaryVectorIndexCacheForCurrentChat_ACU()
                : { success: true, skipped: true, reason: 'vector_pipeline_disabled', chunkCount: 0 };
            logDebug_ACU(`[交火向量索引] CHAT_CHANGED 缓存预热结果：success=${vectorCacheResult.success}, skipped=${vectorCacheResult.skipped === true}, reason=${vectorCacheResult.reason || 'none'}, chunks=${vectorCacheResult.chunkCount}, indexId=${vectorCacheResult.indexId || 'none'}`);
            if (shouldRebuildSummaryVectorIndexWithUI_ACU(vectorCacheResult.reason)) {
                try {
                    await rebuildCurrentSummaryVectorIndexWithUI_ACU();
                } catch (rebuildError) {
                    logWarn_ACU('[交火向量索引] 失效索引已删除，但普通重建路径执行失败:', rebuildError);
                }
            } else if (vectorCacheResult.success && !vectorCacheResult.skipped) {
                // spv9.2 源文本升级：旧格式索引在后台静默重建，不阻塞 CHAT_CHANGED 后续步骤。
                void rebuildOutdatedSummaryVectorIndexInBackground_ACU().catch((error: any) => {
                    logWarn_ACU('[交火向量索引] 旧源文本索引后台重建异常:', error);
                });
            }
            const shouldRestoreFlushQueue = !String(vectorCacheResult.reason || '').startsWith('external_files_missing_state_clear');
            if (!shouldRestoreFlushQueue) {
                logWarn_ACU(
                    `[交火向量索引] CHAT_CHANGED 跳过 flush 队列恢复：missing-file 状态清理未完成或已进入重建恢复，reason=${vectorCacheResult.reason || 'unknown'}`,
                );
            }
            if (shouldRestoreFlushQueue) try {
                const restoredFlushCount = await restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU();
                if (restoredFlushCount > 0) {
                    logDebug_ACU(`[交火向量索引] CHAT_CHANGED 已恢复防抖归档队列：count=${restoredFlushCount}`);
                }
            } catch (restoreFlushError) {
                logWarn_ACU('[交火向量索引] CHAT_CHANGED 恢复防抖归档队列失败:', restoreFlushError);
            }
            // S0-4：聊天切换加载完成后捕获 checkpoint 保管库（删楼恢复的影子基线）。
            try {
                captureCheckpointVaultForCurrentChat_ACU();
            } catch (vaultError: any) {
                logWarn_ACU(`[删楼守卫] CHAT_CHANGED 保管库捕获失败: ${vaultError?.message}`);
            }

            logDebug_ACU('ACU: Chat data reload and UI refresh triggered after chat change (Delayed).');
            // 显式完成信号：新 UI 据此刷新 store，替代按固定延迟猜测旧链路已完成。
            notifyChatRuntimeReloaded_ACU(chatFileName);
            reportUnreadableHistory(chatFileName, chatEpoch, refreshResult);
           } catch (chatChangedError) {
             logError_ACU('ACU: CHAT_CHANGED 延迟刷新失败（已尝试全部兼容读取层）:', chatChangedError);
             showTableLoadFailure(chatFileName, chatEpoch, chatChangedError);
             notifyChatRuntimeReloaded_ACU(chatFileName);
           }
         }, 1200); // 增加延迟到1200ms，给SillyTavern更多的DOM渲染和上下文切换时间
        });

        // [触发门控] 记录“用户真实发送”的消息ID，用于剧情推进触发判定
        if (SillyTavern_API_ACU.eventTypes.MESSAGE_SENT) {
          SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.MESSAGE_SENT, async (messageId: any) => {
            try {
              recordLastUserSend_ACU(messageId);
            } catch (e) {}
            if (pendingEmptyChatFillModeReconcileId && hasActiveChatMessages_ACU()) {
              const targetEmptyChatId = pendingEmptyChatFillModeReconcileId;
              pendingEmptyChatFillModeReconcileId = '';
              void (async () => {
                try {
                  const activeHostChatId = cleanChatName_ACU(String(SillyTavern_API_ACU?.chatId || ''));
                  if (activeHostChatId && activeHostChatId !== targetEmptyChatId) return;
                  if (!currentChatFileIdentifier_ACU && (activeHostChatId || targetEmptyChatId)) {
                    _set_currentChatFileIdentifier_ACU(activeHostChatId || targetEmptyChatId);
                  }
                  const hasTableData = !!currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object';
                  let tableLoaded = hasTableData;
                  if (!hasTableData) {
                    const refreshed = await refreshMergedDataAndNotifyWithUI_ACU();
                    if (refreshed?.scopeChanged) return;
                    tableLoaded = !!refreshed && !refreshed.degraded;
                  }
                  await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded });
                } catch (reconcileError) {
                  logWarn_ACU('[填表模式] 空开场白新对话首楼补记填表模式异常:', reconcileError);
                }
              })();
            }
            // 宿主真实入楼后补写；不依赖伪装期间启动的短轮询是否已耗尽。
            // 宿主 eventSource.emit 对监听器逐个 await，addOneMessage 在其后：本监听器不返回，
            // 用户楼渲染与正文请求整条链冻结。补写经宿主串行保存队列提交，队列挂起时永不返回，
            // 故加超时上限——超时只放行宿主渲染，不清 pending，由正文结束/下一轮发送的既有
            // 补写入口接手（roundRef 复检保证多入口补写幂等，不双写）。
            try {
              let flushTimer: ReturnType<typeof setTimeout> | undefined;
              try {
                const flushOutcome = await Promise.race([
                  flushPlotPendingSave_ACU(),
                  new Promise<'timeout'>((resolve) => {
                    flushTimer = setTimeout(() => resolve('timeout'), PLOT_PENDING_FLUSH_TIMEOUT_MS_ACU);
                  }),
                ]);
                if (flushOutcome === 'timeout') {
                  logWarn_ACU(`[剧情推进] 用户楼层补写超${PLOT_PENDING_FLUSH_TIMEOUT_MS_ACU / 1000}秒未返回，已放行宿主渲染，pending 保留待后续补写`);
                }
              } finally {
                clearTimeout(flushTimer);
              }
            } catch (error) {
              logWarn_ACU('[剧情推进] 用户楼层创建后补写失败，保留待保存数据:', error);
            }
          });
        }

        // [触发门控] 捕捉“用户发送意图”：使用 capture 钩子，确保先于酒馆自身发送逻辑执行
        installSendIntentCaptureHooks_ACU();

        // [触发门控] 记录最近一次生成的上下文（用于过滤 quiet/后台生成导致的误触发）
        if (SillyTavern_API_ACU.eventTypes.GENERATION_STARTED) {
          SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.GENERATION_STARTED, async (type: any, params: any, dryRun: any) => {
            try {
              // 终止只作用于当次填表。新一轮宿主生成必须清掉残留，否则评估闸永久 user_aborted。
              _set_wasStoppedByUser_ACU(false);
              const quietLike = isQuietLikeGeneration_ACU(type, params);
              if (!dryRun && !quietLike && pendingSwipeRegistration) await pendingSwipeRegistration.complete();
              swipeWorldbookRequest = type === 'swipe' && !dryRun && nativeSwipeTableIntent
                && isTakeoverEnabled_ACU() && !isZeroLayerOwnedChat_ACU()
                ? {
                    intent: nativeSwipeTableIntent, chatKey: currentChatFileIdentifier_ACU,
                    isolationKey: getCurrentIsolationKey_ACU(), isCurrentChat: captureAutoFillChatScope(),
                  }
                : null;
              const context = recordGenerationContext_ACU(type, params, dryRun);
              const content = isContentGenerationContext_ACU(context);
              if (!dryRun) autoFillStopCandidateSeq = context.seq;
              // 正文将被重写，上一轮的防抖和物化等待不能继续使用旧楼层。
              // quiet/dryRun/后台请求不会重写正文，不取消普通回复的优化。
              if (content) {
                if (type !== 'swipe') nativeSwipeTableIntent = null;
                cancelPendingContentOptimizationEvent_ACU();
                cancelPendingAutoFillEvent_ACU();
                autoFillBodyGeneration = {
                  seq: context.seq,
                  stopped: false,
                  isCurrentChat: captureAutoFillChatScope(),
                };
              }
              bindContinuationInternalAiGenerationStarted_ACU(context.seq);
              bindWorldSimulationInternalAiGenerationStarted_ACU(context.seq);
              // 宿主的 GENERATION_STARTED 通常在发送点击返回后的微任务里才送达，同步配对必然错过；
              // 对非 quiet/非 dryRun/非自动触发的生成开放宽松认领（spv8.9.2 状态法），桥内部只在
              // 存在未绑定序列号的等待轮时才会认领。
              getContinuationHostGenerationBridge_ACU()?.onGenerationStarted(context.seq, {
                allowOrdinaryLooseClaim: content,
                automaticTrigger: Boolean(params?.automatic_trigger),
                quietLike,
                dryRun: Boolean(dryRun),
              });
            } catch (e) {}
          });
        }
        if (SillyTavern_API_ACU.eventTypes.GENERATION_STOPPED) {
          SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.GENERATION_STOPPED, () => {
            try {
              nativeSwipeTableIntent = null;
              cancelSwipeRegistration();
              swipeWorldbookRequest = null;
              cancelPendingContentOptimizationEvent_ACU();
              cancelPendingAutoFillEvent_ACU();
              if (autoFillBodyGeneration?.isCurrentChat()
                && autoFillStopCandidateSeq === autoFillBodyGeneration.seq) {
                autoFillBodyGeneration.stopped = true;
              }
              // 停止后宿主不会再消费本次点击；未绑定的意图不得留给之后无关的生成。
              clearUserSendIntent_ACU();
              const discarded = discardLatestGenerationContext_ACU();
              // ENDED 可能已先到；仍通知桥把等待中的续写轮转为可重试。
              void getContinuationHostGenerationBridge_ACU()?.onGenerationStopped(discarded?.seq);
            } catch (e) {}
          });
        }
        if (SillyTavern_API_ACU.eventTypes.GENERATION_ENDED) {
            const receiver = new PassiveCompletionReceiver_ACU();
            const onGenerationEnded = (message_id: any) => {
              swipeWorldbookRequest = null;
              // 非流式回复在正文交付事件返回后才写入候选槽。
              if (pendingSwipeRegistration?.hasStoredBody()) void pendingSwipeRegistration.complete();
              receiver.receive('GENERATION_ENDED', dispatch => {
                const chatAtCapture = SillyTavern_API_ACU.chat;
                const chatKey = currentChatFileIdentifier_ACU;
                const isolationKey = getCurrentIsolationKey_ACU();
                const isCurrent = () => SillyTavern_API_ACU?.chat === chatAtCapture
                  && currentChatFileIdentifier_ACU === chatKey && getCurrentIsolationKey_ACU() === isolationKey;
                const generationContext = consumeGenerationContextForEnded_ACU();
                if (generationContext) autoFillStopCandidateSeq = generationContext.seq;
                const internalRequest = consumeContinuationInternalAiGenerationEnded_ACU(generationContext?.seq);
                if (internalRequest) {
                  return;
                }
                const simulationInternalRequest = consumeWorldSimulationInternalAiGenerationEnded_ACU(generationContext?.seq);
                if (simulationInternalRequest) {
                  return;
                }
                const continuationBridge = getContinuationHostGenerationBridge_ACU();
                // 宽松认领只对"会产生正文楼层"的生成开放：quiet/dryRun/自动触发生成不许认领，
                // 否则会误认等待中的续写轮；此判定只用于续写归属。
                const quietLike = generationContext ? isQuietLikeGeneration_ACU(generationContext.type, generationContext.params) : false;
                const automaticTrigger = Boolean(generationContext?.params?.automatic_trigger);
                const continuationEventContext = {
                  allowOrdinaryLooseClaim: !generationContext || (!generationContext.dryRun && !quietLike && !automaticTrigger),
                  automaticTrigger,
                  quietLike,
                  dryRun: Boolean(generationContext?.dryRun),
                };
                if (continuationBridge?.claimsGenerationEnded(generationContext?.seq, continuationEventContext)) {
                  // 桥只认领自己的轮次；后续处理不进入公共事件派发链。
                  dispatch('continuation', () => {
                    if (!isCurrent()) return;
                    return continuationBridge.onGenerationEnded(message_id, generationContext?.seq, continuationEventContext);
                  });
                } else {
                  continuationBridge?.captureGenerationDebug?.(generationContext?.seq)?.step('generation_ignored', {
                    seq: generationContext?.seq, claimed: false, reason: 'event_filtered',
                    quietLike, automatic: automaticTrigger, dryRun: Boolean(generationContext?.dryRun),
                  });
                }
                // 收尾参数仅作为推演锚点；正文处理由 MESSAGE_RECEIVED 独立接收。
                const eventMessageId = typeof message_id === 'number' && Number.isInteger(message_id)
                  ? message_id
                  : undefined;

                // 格林推演独立判断生成上下文与内部请求归属；缺失上下文不直接跳过。

                const simulationInternalInFlight = hasWorldSimulationInternalAiInflight_ACU();
                const simulationContextBlocked = !!generationContext && (generationContext.dryRun || quietLike || automaticTrigger);
                // 仪表盘开关同时门控后台自动触发；缺失配置按关闭处理，不影响其他正文完成管线。
                if (isIndependentModuleEnabled_ACU('worldSimulation') && !simulationContextBlocked && !simulationInternalInFlight && eventMessageId !== undefined) {
                  const simulationIntent = createWorldSimulationCompletionIntentForCurrentChat_ACU(
                    eventMessageId,
                    chatKey,
                    isolationKey,
                    generationContext?.seq,
                  );
                  dispatch('simulation', () => {
                    if (!isCurrent() || !isIndependentModuleEnabled_ACU('worldSimulation')) return;
                    return getWorldSimulationRuntime_ACU().handleAssistantCompletion(simulationIntent);
                  });
                }
                // 未提供 MESSAGE_SENT 或入楼事件早于物化的宿主，在正文结束时再补写一次。
                if (!isProcessing_Plot_ACU && !generationContext?.dryRun && !quietLike && !automaticTrigger) {
                  dispatch('plot-save', () => {
                    if (!isCurrent()) return;
                    return flushPlotPendingSave_ACU();
                  });
                }

              });
            };
            if (typeof SillyTavern_API_ACU.eventSource.makeFirst === 'function') {
              SillyTavern_API_ACU.eventSource.makeFirst(SillyTavern_API_ACU.eventTypes.GENERATION_ENDED, onGenerationEnded);
            } else {
              SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes.GENERATION_ENDED, onGenerationEnded);
            }
        }

        // 正文交付是填表与优化的唯一唤醒入口；渲染刷新不创建任务。
        const autoFillMessageEvents = ['MESSAGE_RECEIVED'] as const;
        autoFillMessageEvents.forEach(evName => {
          const receiver = new PassiveCompletionReceiver_ACU();
          const eventType = SillyTavern_API_ACU.eventTypes[evName];
          if (!eventType) return;
          SillyTavern_API_ACU.eventSource.on(eventType, (messageId: any, messageType?: string) => {
            const swipe = messageType === 'swipe' && nativeSwipeTableIntent?.index === messageId ? nativeSwipeTableIntent : null;
            if (swipe) {
              nativeSwipeTableIntent = null;
              swipeWorldbookRequest = null;
            }
            const chatKey = currentChatFileIdentifier_ACU;
            const isolationKey = getCurrentIsolationKey_ACU();
            const isAutoFillCurrent = captureAutoFillChatScope();
            const isAutoFillEpochCurrent = captureAutoFillEventScope_ACU();
            const bodyGeneration = autoFillBodyGeneration?.isCurrentChat() ? autoFillBodyGeneration : null;
            // 同一闭包也用于候选登记，停止、切卡或换楼后便不再适用。
            const isAutoFillEventCurrent = () => isAutoFillEpochCurrent() && bodyGeneration?.stopped !== true;
            let registration: SwipeRegistration | undefined;
            if (swipe && isTakeoverEnabled_ACU() && !isZeroLayerOwnedChat_ACU() && isAutoFillEventCurrent()) {
              const isCurrent = () => isAutoFillCurrent() && isAutoFillEventCurrent();
              let settle!: (ready: boolean) => void;
              const ready = new Promise<boolean>(resolve => { settle = resolve; });
              let completion: Promise<boolean> | undefined;
              registration = {
                hasStoredBody: () => {
                  const body = swipe.message.swipes?.[swipe.slot];
                  return typeof body === 'string' && body.trim().length > 0;
                },
                complete: () => completion ??= applySwipeTableView(
                  async () => {
                    const result = await registerNativeSwipeTableCandidate_ACU({ chatKey, isolationKey, isCurrent }, swipe);
                    if (result !== 'updated' && result !== 'registered') {
                      logAutoFillSkip_ACU('message_evaluation_skipped', {
                        eventType: evName, messageId, chatKey, isolationKey,
                        stage: 'native_swipe_register', diagnosticCode: result,
                      });
                    }
                    return result;
                  }, isCurrent,
                ).then(result => {
                  if (pendingSwipeRegistration === registration) pendingSwipeRegistration = null;
                  settle(result);
                  return result;
                }),
                ready,
                cancel: () => settle(false),
              };
              pendingSwipeRegistration = registration;
            }
            const immediateRegistration = registration?.hasStoredBody() ? registration.complete() : undefined;
            receiver.receive(evName, dispatch => {
              const isOptimizationCurrent = captureContentOptimizationEventScope_ACU();
              const chatAtCapture = SillyTavern_API_ACU.chat;
              // 开场白不是一次新生成，不安排自动填表或正文优化。
              dispatch('auto-fill', async () => {
                if (swipe) {
                  if (!registration) return;
                  if (registration.hasStoredBody()) void registration.complete();
                  if (!await registration.ready) return;
                }
                if (bodyGeneration?.stopped === true) {
                  logAutoFillSkip_ACU('generation_stopped', { eventType: evName, messageId });
                  return;
                }
                if (!isAutoFillCurrent() || !isAutoFillEventCurrent()) return;
                if (messageType === 'first_message') {
                  logAutoFillSkip_ACU('initial_chat_message', { eventType: evName, messageId });
                  return;
                }
                if (isZeroLayerOwnedChat_ACU()) {
                  logAutoFillSkip_ACU('zero_layer_owned_chat', { eventType: evName, messageId });
                  return;
                }
                return triggerAutomaticUpdateIfNeeded_ACU(undefined, {
                  eventType: evName, messageId, chatKey, isolationKey,
                  isCurrentChat: isAutoFillCurrent,
                  isCurrentEvent: isAutoFillEventCurrent,
                  ...(swipe ? { nativeSwipe: swipe } : {}),
                });
              });
              const eventMessageId = typeof messageId === 'number' && Number.isInteger(messageId)
                ? messageId
                : undefined;
              const intent = eventMessageId !== undefined
                ? {
                    eventMessageId,
                    eventMessageIdKind: 'index' as const,
                    chatKey,
                    isolationKey,
                    capturedAt: Date.now(),
                    capturedChatLength: chatAtCapture.length,
                    capturedAiFloorCount: chatAtCapture.filter((m: any) => m && !m.is_user && m?.extra?.type !== 'narrator').length,
                    generationSeq: generationGate_ACU.generationSeq > 0 ? generationGate_ACU.generationSeq : undefined,
                  }
                : undefined;
              dispatch('content-optimization', () => {
                if (!isAutoFillCurrent() || !isOptimizationCurrent()) return;
                if (messageType === 'first_message') {
                  logContentOptimizationSkip_ACU('initial_chat_message', { eventType: evName, messageId });
                  return;
                }
                if (isZeroLayerOwnedChat_ACU()) {
                  logContentOptimizationSkip_ACU('zero_layer_owned_chat', { eventType: evName, messageId });
                  return;
                }
                return handleContentOptimizationEvent_ACU(evName, intent);
              });
            });
            // 槽位未写入时先让宿主收尾，下一次切换或生成也会完成登记。
            return immediateRegistration;
          });
        });

        // 向量模式与混合算法召回模式沿宿主普通发送；剧情模式保留既有伪装与续发链路。
        if (SillyTavern_API_ACU.eventTypes.GENERATION_AFTER_COMMANDS) {
          const source = SillyTavern_API_ACU.eventSource;
          const eventType = SillyTavern_API_ACU.eventTypes.GENERATION_AFTER_COMMANDS;
          type VectorSend = {
            kind: 'vector' | 'hybrid_algo' | 'agent';
            standaloneAgent: boolean;
            greenlights?: StandaloneAgentDecisionResult_ACU['greenlights'];
            chat: any[]; chatKey: string; isolationKey: string; messageIndex: number;
            awaitUserMessage: boolean;
            generationContext: GenerationContext_ACU | undefined;
            controller: AbortController; restoreUi: () => void; disposeSignal: () => void;
            appliedLorebookEntries?: { book: string; entries: Array<{ uid: unknown; type: string }> };
          };
          let pendingVectorSend: VectorSend | null = null;
          let activeVectorWait: VectorSend | null = null;
          // 保留到正文请求边界，世界书加载层可能吞掉等待取消异常。
          let vectorGenerationSend: VectorSend | null = null;
          // 续写重定向重发的一次性放行令牌：避免已完成召回/规划的重发正文再次触发发送前管线。
          let pendingRedirectedSend: {
            chat: any[];
            chatKey: string;
            isolationKey: string;
            expiresAt: number;
          } | null = null;
          const invokeHostGenerateForRedirect = async (generateType: 'normal' | 'regenerate') => {
            const fromApi = (SillyTavern_API_ACU as unknown as { generate?: (...args: any[]) => any } | undefined)?.generate;
            const fromWindow = (globalThis as { Generate?: (...args: any[]) => any }).Generate;
            if (typeof fromApi === 'function') return await fromApi.call(SillyTavern_API_ACU, generateType);
            if (typeof fromWindow === 'function') return await fromWindow.call(globalThis, generateType);
            throw new Error('宿主 generate 入口不可用');
          };
          const assertVectorSend = (send: VectorSend) => {
            if (!isTakeoverEnabled_ACU()) send.controller.abort();
            if (send.chat !== SillyTavern_API_ACU.chat || send.chatKey !== currentChatFileIdentifier_ACU
              || send.isolationKey !== getCurrentIsolationKey_ACU()) send.controller.abort();
            throwIfAborted_ACU(send.controller.signal);
          };
          const releaseVectorSend = (send: VectorSend) => {
            send.restoreUi();
            if (pendingVectorSend === send) pendingVectorSend = null;
            if (activeVectorWait === send) activeVectorWait = null;
            clearUserSendIntent_ACU(send.generationContext);
          };
          const finishVectorGeneration = (send: VectorSend) => {
            releaseVectorSend(send);
            send.disposeSignal();
            if (vectorGenerationSend === send) vectorGenerationSend = null;
          };
          const cancelVectorSend = () => {
            for (const send of new Set([pendingVectorSend, activeVectorWait, vectorGenerationSend])) {
              if (!send) continue;
              send.restoreUi();
              send.controller.abort();
            }
          };
          subscribeTakeoverControl_ACU(enabled => { if (!enabled) cancelVectorSend(); });
          const syncBlueLightsToLores = (
            lores: Record<string, any[]>,
            book: string,
            entries: Array<{ uid: unknown; type: string }>,
          ) => {
            const types = new Map(entries.map(entry => [String(entry.uid), entry.type]));
            for (const list of Object.values(lores)) {
              if (!Array.isArray(list)) continue;
              for (const entry of list) {
                if (entry?.world !== book || !types.has(String(entry.uid))) continue;
                entry.constant = types.get(String(entry.uid)) === 'constant';
              }
            }
          };
          const syncAgentLores = (send: VectorSend, lores?: Record<string, any[]>) => {
            if (!lores || !Array.isArray(send.greenlights)) return;
            assertVectorSend(send);
            for (const list of Object.values(lores)) syncStandaloneAgentGreenlightsToLores_ACU(list, send.greenlights);
          };
          const waitForVectorRecall = async (send: VectorSend, userInput: string, lores?: Record<string, any[]>) => {
            activeVectorWait = send;
            const withAgent = async <T>(recall: Promise<T>) => {
              if (!send.standaloneAgent) return recall;
              const [result, greenlights] = await Promise.all([recall, runStandaloneAgent_ACU(userInput, send.controller.signal)]);
              send.greenlights = greenlights;
              syncAgentLores(send, lores);
              return result;
            };
            if (send.kind === 'agent') {
              try {
                assertVectorSend(send);
                await runWithAbortSignal_ACU(send.controller.signal, () => withAgent(Promise.resolve()));
                assertVectorSend(send);
              } finally { releaseVectorSend(send); }
              return;
            }
            if (send.kind === 'hybrid_algo') {
              try {
                assertVectorSend(send);
                await runWithAbortSignal_ACU(send.controller.signal, async () => {
                  // 若刚刚发生删楼/滑动回滚，先等回滚与数据重载完成，确保基于当前有效纪要执行召回。
                  await waitForPendingChatMutationRefresh_ACU();
                  assertVectorSend(send);
                  await ensureInitialSeedCheckpointBeforeGeneration_ACU('hybrid_algo_after_user_message');
                  assertVectorSend(send);
                  const result = await withAgent(runHybridAlgoNormalModeRecall_ACU({
                    userInput,
                    chat: send.chat,
                    source: lores ? 'worldinfo_entries_loaded' : 'user_message_rendered',
                    signal: send.controller.signal,
                    assertActive: () => assertVectorSend(send),
                    onEntriesApplied: (book, entries) => {
                      assertVectorSend(send);
                      send.appliedLorebookEntries = { book, entries };
                      if (lores) syncBlueLightsToLores(lores, book, entries);
                    },
                  }));
                  assertVectorSend(send);
                  if (!result.success && !result.skipped) {
                    logWarn_ACU('[混合算法召回] 发送前召回未完成（fail-safe 放行本次发送）:', result.reason || 'unknown');
                  }
                });
              } catch (error) {
                assertVectorSend(send);
                if ((error instanceof DOMException || error instanceof Error) && error.name === 'AbortError') {
                  throw error;
                }
                logWarn_ACU('[混合算法召回] 发送前召回异常（fail-safe 放行本次发送）:', error);
              } finally {
                releaseVectorSend(send);
              }
              return;
            }
            try {
              assertVectorSend(send);
              const result = await runWithAbortSignal_ACU(send.controller.signal, async () => {
                await ensureInitialSeedCheckpointBeforeGeneration_ACU('vector_after_user_message');
                assertVectorSend(send);
                const result = await withAgent(processSummaryVectorIndexBeforeGenerationWithUI_ACU({
                  userInput, source: lores ? 'worldinfo_entries_loaded' : 'user_message_rendered', signal: send.controller.signal,
                  assertActive: () => assertVectorSend(send),
                  onVectorTableEntriesApplied: lores ? (book, entries) => {
                    assertVectorSend(send);
                    syncBlueLightsToLores(lores, book, entries);
                  } : undefined,
                }));
                assertVectorSend(send);
                return result;
              });
              if (!result.success && !result.skipped) {
                throw new Error('纪要召回未完成。');
              }
            } catch (error) {
              assertVectorSend(send);
              logWarn_ACU('[向量表格] 发送前召回失败，本次生成已停止:', error);
              showToastr_ACU('error', '纪要召回失败，本次生成已停止。', '向量表格');
              try {
                const failedRedirect = await getContinuationHostGenerationBridge_ACU()?.prepareHostGenerationRedirect?.(send.generationContext?.seq) ?? null;
                await failedRedirect?.cancel();
              } catch { /* 续写取消失败不得掩盖向量召回中止 */ }
              abortWithReason_ACU(send.controller, new DOMException('纪要召回失败，本次生成已停止。', 'AbortError'));
              throwIfAborted_ACU(send.controller.signal);
            } finally {
              releaseVectorSend(send);
            }
          };
          if (SillyTavern_API_ACU.eventTypes.GENERATION_STOPPED) {
            source.on(SillyTavern_API_ACU.eventTypes.GENERATION_STOPPED, cancelVectorSend);
          }
          // 切聊天在原监听器执行前作废租约，不等异步重载结束。
          const originalEmit = source.emit;
          source.emit = function (this: unknown, event: string, ...args: any[]) {
            if (event === SillyTavern_API_ACU.eventTypes.CHAT_CHANGED) {
              pendingRedirectedSend = null;
              cancelVectorSend();
            }
            return originalEmit.call(this, event, ...args);
          };
          // 取消从 emit 外层传播时宿主 Generate 不会解锁 is_send_press。复用最近的正文身份，
          // 只在没有更新的正文开始时解锁；后台请求不持有正文发送锁。
          // 该路径宿主也不派发 ENDED/STOPPED：解锁后按身份丢弃被取消生成的上下文，
          // 否则 hasActiveContentGeneration 永久为真。先解锁再丢弃：hideStopButton 若补发 ENDED 会先消费它。
          const releaseHost: HostReleaseFactory_ACU = () => {
            const body = autoFillBodyGeneration;
            return () => {
              if (autoFillBodyGeneration !== body) return;
              releaseHostSendLock_ACU();
              if (body) discardGenerationContextBySeq_ACU(body.seq);
            };
          };
          if (SillyTavern_API_ACU.eventTypes.USER_MESSAGE_RENDERED) {
            installHostEventWaitGate_ACU(source, SillyTavern_API_ACU.eventTypes.USER_MESSAGE_RENDERED, async (messageId: any) => {
              const pending = pendingVectorSend;
              if (!pending || !Number.isInteger(messageId)) return;
              const expectedIndex = pending.awaitUserMessage ? pending.messageIndex : pending.messageIndex + 1;
              if (messageId !== expectedIndex) return;
              const message = pending.chat[messageId];
              if (!message?.is_user) return;
              pendingVectorSend = null;
              // 宿主已保存并渲染用户楼层；外层 emit 传播取消，不会被监听器 catch 吞掉。
              // TT 以绑定副本派发时由兜底监听器等待，取消由 GENERATE_AFTER_DATA 门阻断。
              await waitForVectorRecall(pending, String(message.mes || ''));
            }, { listenerFallback: true, releaseHost });
          }
          if (SillyTavern_API_ACU.eventTypes.WORLDINFO_ENTRIES_LOADED) {
            installHostEventWaitGate_ACU(source, SillyTavern_API_ACU.eventTypes.WORLDINFO_ENTRIES_LOADED, async (lores: Record<string, any[]>) => {
              const pending = pendingVectorSend;
              if (pending && !pending.awaitUserMessage) {
                pendingVectorSend = null;
                // 普通生成或重生成已消费输入框；只复用目标用户楼最新内容，不再读等待中新写的草稿。
                // 不注入 releaseHost：宿主 getSortedEntries 吞掉此异常并继续 Generate，
                // 此时解锁会在本次生成仍在途时放开 is_send_press；取消由 GENERATE_AFTER_DATA 门传播并解锁。
                let targetUserMessage = pending.chat[pending.messageIndex];
                if (!targetUserMessage?.is_user) {
                  for (let idx = pending.chat.length - 1; idx >= 0; idx -= 1) {
                    if (pending.chat[idx]?.is_user) {
                      targetUserMessage = pending.chat[idx];
                      break;
                    }
                  }
                }
                await waitForVectorRecall(pending, String(targetUserMessage?.mes || ''), lores);
                return;
              }
              const currentSend = vectorGenerationSend;
              if (currentSend) syncAgentLores(currentSend, lores);
              if (currentSend?.kind === 'hybrid_algo' && currentSend.appliedLorebookEntries && lores) {
                assertVectorSend(currentSend);
                syncBlueLightsToLores(
                  lores,
                  currentSend.appliedLorebookEntries.book,
                  currentSend.appliedLorebookEntries.entries,
                );
              }
            });
          }
          if (SillyTavern_API_ACU.eventTypes.GENERATE_AFTER_DATA) {
            installHostEventWaitGate_ACU(source, SillyTavern_API_ACU.eventTypes.GENERATE_AFTER_DATA, async (data: unknown, dryRun: boolean) => {
              const send = vectorGenerationSend;
              if (!send || dryRun || shouldBypassGenerateAfterDataWaitGate_ACU(data)) return;
              try {
                assertVectorSend(send);
                if (pendingVectorSend === send || activeVectorWait === send) {
                  throw new DOMException('本轮向量召回尚未完成。', 'AbortError');
                }
              } finally { finishVectorGeneration(send); }
            }, { releaseHost });
          }
          installPlotSendEventGate_ACU(source, eventType, { releaseHost });
          installHostEventWaitGate_ACU(source, eventType, async () => {
            const pending = pendingVectorSend;
            if (!pending) return;
            try { assertVectorSend(pending); }
            catch (error) { releaseVectorSend(pending); throw error; }
          }, { releaseHost });
          source.on(eventType, async (type: any, params: any, dryRun: any) => {
            if (!isTakeoverEnabled_ACU()) return;
            const takeoverLease = captureTakeoverLease_ACU();
            // 固定本次事件的观察器，规划期间的内部生成不得把后续结果串到别轮。
            const generationContext = getGenerationContextForCommands_ACU(type, params, dryRun);
            const debug = generationContext
              ? getContinuationHostGenerationBridge_ACU()?.captureGenerationDebug?.(generationContext.seq)
              : undefined;
            debug?.step('after_commands', { seq: generationContext?.seq,
              quietLike: isQuietLikeGeneration_ACU(type, params), dryRun: Boolean(dryRun), automatic: Boolean(params?.automatic_trigger) });
            if (
              pendingRedirectedSend
              && !dryRun
              && !isQuietLikeGeneration_ACU(type, params)
              && !params?.automatic_trigger
              && type !== 'regenerate'
              && type !== 'swipe'
              && type !== 'impersonate'
            ) {
              const matched = pendingRedirectedSend.chat === SillyTavern_API_ACU.chat
                && pendingRedirectedSend.chatKey === currentChatFileIdentifier_ACU
                && pendingRedirectedSend.isolationKey === getCurrentIsolationKey_ACU()
                && Date.now() <= pendingRedirectedSend.expiresAt;
              pendingRedirectedSend = null;
              if (matched) {
                debug?.step('plot_skip', { reason: 'already_processed' });
                return;
              }
            }
            const hybridAlgoOnly = isHybridAlgoRecallEnabledSafe_ACU();
            // 内部生成继续自己的请求；普通用户发送不能借忙碌早退绕过规划。
            // 混合算法召回（含决策模型）需要在删楼/编辑后 regenerate 时基于最新有效纪要与用户输入重算蓝灯。
            if (dryRun || params?._qrf_processed_by_hook || (type === 'regenerate' && !hybridAlgoOnly)) {
              debug?.step('plot_skip', { reason: params?._qrf_processed_by_hook ? 'already_processed' : 'event_filtered' });
              return;
            }
            // 只在用户可见的发送（输入框有待发内容、非自动触发）未识别到发送操作时提示；
            // 其他脚本程序化 Generate('normal') 保持静默。
            const warnUnrecognizedSend = (reason: string | undefined) => {
              if (reason !== 'no_user_trigger' && reason !== 'untracked_user_message' && reason !== 'stale_send_intent') return;
              if (params?.automatic_trigger || !isPendingDisguiseGenerationType_ACU(type) || !getSendTextareaValue_ACU().trim()) return;
              showToastr_ACU('warning', '未识别到本次发送操作，本轮未执行剧情推进；如需推进请重新发送。', '剧情推进');
            };
            // 外部规划在途时不持有剧情处理租约，仍按忙碌拒绝新发送。
            if (isProcessing_Plot_ACU || isPlotPlanningInFlight_ACU()) {
              debug?.step('plot_skip', { reason: 'busy' });
              const busyGate = evaluatePlotForGeneration_ACU(type, params, dryRun, generationContext);
              if (busyGate.process) {
                debug?.finish('plot_blocked', { reason: 'busy' }, false);
                // 静默让路用户不可见，至少给出可感知的延后原因。
                showToastr_ACU('warning', '上一次剧情推进仍在进行，本次发送已延后，请稍候或稍后手动重发', '剧情推进');
                try {
                  const busyRedirect = await getContinuationHostGenerationBridge_ACU()?.prepareHostGenerationRedirect?.(generationContext?.seq) ?? null;
                  await busyRedirect?.cancel();
                } catch { /* 续写取消失败不得阻断忙碌延后 */ }
                redirectPlotSendEvent_ACU(params);
              } else {
                warnUnrecognizedSend(busyGate.reason);
              }
              return;
            }
            const isRegenerate = type === 'regenerate';
            const recall = hybridAlgoOnly
              ? false
              : shouldProcessSummaryVectorIndexForGeneration_ACU(type, params, dryRun, generationContext);
            const vectorTableMode = !hybridAlgoOnly && getVectorPipelinePlanForCurrentChat_ACU()?.kind === 'vector';
            const agentEnabled = isAgentWorldbookRuntimeEnabled_ACU();
            const background = isQuietLikeGeneration_ACU(type, params) || !!params?.automatic_trigger;
            const zeroLayer = (agentEnabled || hybridAlgoOnly) && isZeroLayerOwnedChat_ACU();
            const planGate = isRegenerate
              ? null
              : evaluatePlotForGeneration_ACU(type, params, dryRun, generationContext);
            const freshIntent = isRecentUserSendIntent_ACU(generationContext);
            const { runPlot: plan, runHybridAlgoRecall: hybridAlgoRecall, runStandaloneAgent: standaloneAgent } = planPreGenerationStages_ACU({
              plotGate: planGate, plotEligible: !isRegenerate, vectorRecall: recall,
              hybridAlgoRecall: hybridAlgoOnly && !background && !zeroLayer && type !== 'swipe' && type !== 'impersonate',
              agentEnabled, freshIntent, generationType: type ?? '', background: background || !!loopState_ACU.isRetrying, zeroLayer,
            });
            debug?.step('plot_start', { plan, recall: recall || hybridAlgoRecall, freshIntent, ...(planGate ? { reason: planGate.reason } : {}) });
            // 程序化普通生成不会创建用户楼；没有发送意图时不能把输入框草稿挂到召回等待门。
            const input = freshIntent && isPendingDisguiseGenerationType_ACU(type) ? getSendTextareaValue_ACU() : '';
            const pendingInput = !!input.trim();
            // #59：最后一楼是本次记录的用户发送但已超出触发时间窗时，提示本轮未执行剧情推进。
            if (planGate?.reason === 'stale_user_message') showToastr_ACU('warning', '距离本次发送已超过触发时间窗，本轮未执行剧情推进。', '剧情推进');
            else warnUnrecognizedSend(planGate?.reason);
            const chat = SillyTavern_API_ACU.chat;
            const existing = Array.isArray(chat) ? chat[chat.length - 1] : undefined;
            // regenerate 场景：用户可能先删 AI 楼再改 User 楼后重生成（末尾已是 User），
            // 也可能直接点重生成（宿主稍后 pop 末尾 AI 楼，倒数第二楼为目标 User）。
            let existingUserIndex = existing?.is_user ? chat.length - 1 : -1;
            if (existingUserIndex < 0 && type === 'regenerate' && hybridAlgoRecall && Array.isArray(chat) && chat.length >= 2) {
              if (chat[chat.length - 2]?.is_user) {
                existingUserIndex = chat.length - 2;
              }
            }
            const existingUserMessage = existingUserIndex >= 0 ? chat[existingUserIndex] : undefined;
            if (!recall && !plan && !hybridAlgoRecall) {
              // 剧情推进和向量召回都关闭时，普通用户首轮发送同样需要把初始模板 checkpoint 落在 0 层开场白，
              // 让首个 AI 回复的填表增量写入新回复楼层而不是把带填表数据的 init full checkpoint 直接写在新回复上。
              if ((pendingInput || existing?.is_user)
                && !isQuietLikeGeneration_ACU(type, params)
                && !params?.automatic_trigger
                && type !== 'regenerate'
                && type !== 'swipe'
                && type !== 'impersonate'
                && !isZeroLayerOwnedChat_ACU()) {
                await ensureInitialSeedCheckpointBeforeGeneration_ACU('generation_after_commands_before_ai', { allowPendingFirstUserMessage: true });
              }
              debug?.step('plot_skip', { reason: hybridAlgoOnly ? 'hybrid_algo_only' : (vectorTableMode ? 'vector_only' : (planGate?.reason ?? 'disabled_or_ineligible')) });
              if (!standaloneAgent) return;
            }
            if (!pendingInput && !existingUserMessage) { debug?.step('plot_skip', { reason: 'no_input' }); return; }
            const originalText = pendingInput ? input : String(existingUserMessage.mes || '');
            const needsPlan = plan && !shouldSkipPlotIntercept_ACU(originalText)
              && (pendingInput || !(existing as ACUMessage)._plot_processed);
            if (!needsPlan && (vectorTableMode || hybridAlgoOnly || (standaloneAgent && !recall))) {
              const sendKind: VectorSend['kind'] = hybridAlgoRecall ? 'hybrid_algo' : recall ? 'vector' : 'agent';
              debug?.step('plot_skip', { reason: hybridAlgoOnly ? 'hybrid_algo_only' : 'vector_only' });
              // 让原普通发送创建用户楼层，不清空输入框、不建立 AI 占位或重生成。
              // 宿主在入楼前终止时可能不再派发渲染事件；新发送释放已取消的旧租约。
              if (vectorGenerationSend?.controller.signal.aborted) {
                finishVectorGeneration(vectorGenerationSend);
              }
              if (pendingVectorSend || activeVectorWait) {
                // 静默让路用户不可见，至少给出可感知的延后原因。
                showToastr_ACU(
                  'warning',
                  hybridAlgoOnly
                    ? '上一次混合算法召回仍在进行，本次发送已延后，请稍候或稍后手动重发'
                    : '上一次剧情向量索引仍在进行，本次发送已延后，请稍候或稍后手动重发',
                  hybridAlgoOnly ? '混合算法召回' : '剧情推进',
                );
                try {
                  const busyRedirect = await getContinuationHostGenerationBridge_ACU()?.prepareHostGenerationRedirect?.(generationContext?.seq) ?? null;
                  await busyRedirect?.cancel();
                } catch { /* 续写取消失败不得阻断忙碌延后 */ }
                redirectPlotSendEvent_ACU(params);
                return;
              }
              const controller = new AbortController();
              const signal: AbortSignal | undefined = params?.signal;
              const abort = () => controller.abort();
              signal?.addEventListener('abort', abort, { once: true });
              if (signal?.aborted) abort();
              const restore = beginHostGenerationUi_ACU();
              let restored = false;
              const send: VectorSend = {
                kind: sendKind, standaloneAgent,
                chat, chatKey: currentChatFileIdentifier_ACU, isolationKey: getCurrentIsolationKey_ACU(),
                messageIndex: pendingInput ? chat.length : existingUserIndex, controller,
                awaitUserMessage: pendingInput,
                generationContext,
                restoreUi: () => { if (!restored) { restored = true; restore(); } },
                disposeSignal: () => signal?.removeEventListener('abort', abort),
              };
              if (!pendingInput && !SillyTavern_API_ACU.eventTypes.WORLDINFO_ENTRIES_LOADED) {
                if (sendKind !== 'vector') {
                  try {
                    await waitForVectorRecall(send, originalText);
                  } finally {
                    finishVectorGeneration(send);
                  }
                  return;
                }
                finishVectorGeneration(send);
                // 静默放弃用户不可见，至少给出可感知的原因；本轮按普通发送继续。
                showToastr_ACU('warning', '世界书条目尚未就绪，本轮剧情向量索引未处理，本次发送已按普通发送继续', '剧情推进');
                redirectPlotSendEvent_ACU(params);
                return;
              }
              pendingVectorSend = send;
              vectorGenerationSend = send;
              return;
            }
            const disguised = settings_ACU.plotSendDisguiseDisabled !== true;
            if (!needsPlan) debug?.step('plot_skip', { reason: 'already_processed' });
            const userFloor = pendingInput ? null : { chat, message: existing, index: chat.length - 1 };
            // 伪装只换等待动画，其余步骤与解除伪装相同；建不起来时没有句柄，中途失效时句柄自行撤回，都按解除伪装继续。
            let disguise: PlotSendDisguiseHandle_ACU | undefined;
            // 伪装露出的酒馆停止键与规划任务的「终止」等效，同时取消单管线内前置召回。
            let stopRequested = false;
            let hostReads = true;
            const preSendController = new AbortController();
            const hostSignal: AbortSignal | undefined = params?.signal;
            const forwardHostAbort = () => preSendController.abort();
            hostSignal?.addEventListener('abort', forwardHostAbort, { once: true });
            if (hostSignal?.aborted) forwardHostAbort();
            let continuationRedirect: ContinuationHostGenerationRedirect_ACU | null = null;
            let continuationRedirectSettled = false;
            const cancelContinuationRedirect = async () => {
              if (!continuationRedirect || continuationRedirectSettled) return;
              continuationRedirectSettled = true;
              try {
                await continuationRedirect.cancel();
              } catch (cancelError) {
                logWarn_ACU('[剧情推进] 取消自动续写重定向交接异常:', cancelError);
              }
            };
            const stopSend = async () => {
              debug?.finish('plot_blocked', { reason: stopRequested ? 'user_stopped' : 'failed' }, false);
              hostReads = false;
              redirectPlotSendEvent_ACU(params);
              await cancelContinuationRedirect();
            };
            const warn = (text: string) => showToastr_ACU('warning', text, '剧情推进');
            let preSendPhase = 'initial_seed';
            let inputWriteFailure: HostInputWriteFailure_ACU | undefined;
            let plannedFinalMessage: string | null = null;
            try {
              if (needsPlan) {
                preSendPhase = 'continuation_redirect';
                continuationRedirect = await getContinuationHostGenerationBridge_ACU()?.prepareHostGenerationRedirect?.(generationContext?.seq) ?? null;
              }
              if (hybridAlgoRecall) {
                preSendPhase = 'chat_mutation_wait';
                await waitForPendingChatMutationRefresh_ACU();
                takeoverLease.assertActive();
                throwIfAborted_ACU(preSendController.signal);
              }
              preSendPhase = 'initial_seed';
              await ensureInitialSeedCheckpointBeforeGeneration_ACU('generation_after_commands_before_ai', { allowPendingFirstUserMessage: true });
              if (disguised) {
                preSendPhase = 'disguise_setup';
                disguise = beginPlotSendDisguise_ACU({
                  userInput: pendingInput ? originalText : undefined,
                  onStop: () => {
                    stopRequested = true;
                    preSendController.abort();
                    abortActivePlotPlanning_ACU();
                  },
                });
              }
              if (hybridAlgoRecall) {
                preSendPhase = 'hybrid_algo_recall';
                try {
                  await runWithAbortSignal_ACU(preSendController.signal, async () => {
                    takeoverLease.assertActive();
                    throwIfAborted_ACU(preSendController.signal);
                    const result = await runHybridAlgoNormalModeRecall_ACU({
                      userInput: originalText,
                      chat,
                      source: 'generation_after_commands',
                      signal: preSendController.signal,
                      assertActive: () => {
                        takeoverLease.assertActive();
                        throwIfAborted_ACU(preSendController.signal);
                      },
                    });
                    if (!result.success && !result.skipped) {
                      logWarn_ACU('[混合算法召回] 发送前召回未完成（fail-safe 继续剧情任务与发送）:', result.reason || 'unknown');
                      warn('混合算法召回未完成，继续剧情任务与发送。');
                    }
                  });
                } catch (error) {
                  if (stopRequested || preSendController.signal.aborted
                    || ((error instanceof DOMException || error instanceof Error) && error.name === 'AbortError')) {
                    await stopSend();
                    return;
                  }
                  logWarn_ACU('[混合算法召回] 发送前召回异常（fail-safe 继续剧情任务与发送）:', error);
                  warn('混合算法召回异常，继续剧情任务与发送。');
                }
              } else if (recall) {
                preSendPhase = 'summary_recall';
                const agent = standaloneAgent ? runStandaloneAgent_ACU(originalText, preSendController.signal) : null;
                if (vectorTableMode) {
                  // 向量表格模式：rerank / 向量召回严格 fail-closed，失败必须阻断剧情推进与正文发送。
                  try {
                    const result = await runWithAbortSignal_ACU(preSendController.signal, () =>
                      processSummaryVectorIndexBeforeGenerationWithUI_ACU({
                        userInput: originalText,
                        source: 'generation_after_commands',
                        signal: preSendController.signal,
                        assertActive: () => {
                          takeoverLease.assertActive();
                          throwIfAborted_ACU(preSendController.signal);
                        },
                      }),
                    );
                    if (!result.success && !result.skipped) {
                      throw new Error('纪要召回未完成。');
                    }
                  } catch (error) {
                    if (stopRequested || preSendController.signal.aborted) {
                      await stopSend();
                      return;
                    }
                    logWarn_ACU('[向量表格] 发送前召回失败，本次剧情推进与生成已停止:', error);
                    showToastr_ACU('error', '纪要召回失败，本次生成已停止。', '向量表格');
                    abortWithReason_ACU(preSendController, new DOMException('纪要召回失败，本次生成已停止。', 'AbortError'));
                    await stopSend();
                    return;
                  }
                  if (agent) await agent;
                } else {
                  try {
                    const result = await runWithAbortSignal_ACU(preSendController.signal, () =>
                      processSummaryVectorIndexBeforeGenerationWithUI_ACU({
                        userInput: originalText,
                        source: 'generation_after_commands',
                        signal: preSendController.signal,
                        assertActive: () => {
                          takeoverLease.assertActive();
                          throwIfAborted_ACU(preSendController.signal);
                        },
                      }),
                    );
                    if (!result.success && !result.skipped) warn('纪要召回未完成，继续剧情任务与发送。');
                  } catch (error) {
                    if (stopRequested || preSendController.signal.aborted) {
                      await stopSend();
                      return;
                    }
                    warn('纪要召回异常，继续剧情任务与发送。');
                  }
                  if (agent) await agent;
                }
              }
              takeoverLease.assertActive();
              if (stopRequested || preSendController.signal.aborted) {
                await stopSend();
                return;
              }
              if (needsPlan) {
                preSendPhase = 'planning';
                const result = userFloor
                  ? await orchestrateAfterCommandsStrategy1_ACU(userFloor.message, userFloor.index, runOptimizationLogicWithUI_ACU)
                  : await orchestrateAfterCommandsStrategy2_ACU(originalText, runOptimizationLogicWithUI_ACU);
                takeoverLease.assertActive();
                debug?.step('plot_result', { reason: result.action });
                if (result.action === 'busy') {
                  await stopSend();
                  return;
                }
                if (stopRequested || result.blocked === true || result.apiRetriesExhausted === true
                  || result.action === 'failed' || result.action === 'skipped' || result.action === 'loop_retry'
                  || (result.action === 'aborted' && result.manual === true)) {
                  await stopSend();
                  _set_tempPlotToSave_ACU(null);
                  return;
                }
                if (result.action === 'planned' && result.finalMessage?.trim()) {
                  preSendPhase = 'message_writeback';
                  plannedFinalMessage = result.finalMessage;
                  params.prompt = result.finalMessage;
                  if (userFloor) {
                    userFloor.message.mes = result.finalMessage;
                    (userFloor.message as ACUMessage)._plot_processed = true;
                  } else {
                    preSendPhase = 'input_writeback';
                    const reportFailure = (failure: HostInputWriteFailure_ACU) => { inputWriteFailure = failure; };
                    const written = disguise ? disguise.deliver(result.finalMessage, reportFailure)
                      : setSendTextareaValue_ACU(result.finalMessage, reportFailure, { restoreAfterInput: true });
                    if (!written) {
                      throw new Error('最终指令无法写入酒馆输入框');
                    }
                  }
                }
              }
              if (userFloor) {
                preSendPhase = 'plot_save';
                try {
                  const saved = await flushPlotPendingSave_ACU();
                  if (saved?.status === 'failed') warn('剧情反馈保存未完成，保留结果并继续发送。');
                  if (saved?.status !== 'committed') await saveChatToHostStrict_ACU();
                } catch {
                  warn('聊天保存异常，保留楼层并继续发送。');
                }
                preSendPhase = 'message_refresh';
                await refreshMessageBlock_ACU(userFloor.index);
              }
              if (continuationRedirect && !continuationRedirectSettled) {
                continuationRedirectSettled = true;
                const redirect = continuationRedirect;
                const resendChat = chat;
                const resendChatKey = currentChatFileIdentifier_ACU;
                const resendIsolationKey = getCurrentIsolationKey_ACU();
                if (plannedFinalMessage) {
                  markPlotIntercept_ACU(plannedFinalMessage);
                }
                redirectPlotSendEvent_ACU(params, () => {
                  const generate = async () => {
                    const guard = {
                      chat: resendChat,
                      chatKey: resendChatKey,
                      isolationKey: resendIsolationKey,
                      expiresAt: Date.now() + 10_000,
                    };
                    pendingRedirectedSend = guard;
                    try {
                      return await invokeHostGenerateForRedirect('normal');
                    } finally {
                      if (pendingRedirectedSend === guard) pendingRedirectedSend = null;
                    }
                  };
                  void redirect.resume(generate).catch((error) => {
                    logWarn_ACU('[剧情推进] 自动续写重定向正文生成失败:', error);
                    showToastr_ACU('error', '宿主正文生成失败，请检查聊天记录后重试。', '剧情推进');
                  });
                });
              }
            } catch (error) {
              debug?.step('failed', { reason: 'exception', errorType: continuationDebugErrorType_ACU(error) });
              // 异常消息可能夹带用户输入或第三方载荷，只记录固定阶段与白名单错误类别。
              const errorType = error instanceof Error
                && ['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'AbortError'].includes(error.name)
                ? error.name : 'unknown';
              logError_ACU('[剧情推进] 发送前处理失败:', {
                phase: preSendPhase,
                inputPath: userFloor ? 'existing_message' : 'pending_input',
                needsPlan,
                disguised: !!disguise,
                errorType,
                ...(inputWriteFailure ? { inputWriteFailure } : {}),
              });
              if (needsPlan) {
                await stopSend();
                showToastr_ACU(
                  'error',
                  preSendPhase === 'input_writeback'
                    ? '剧情最终指令未能写入输入框，正文发送已停止。'
                    : '剧情发送前处理异常，正文发送已停止。',
                  '剧情推进',
                );
                return;
              }
              await cancelContinuationRedirect();
              warn('发送前处理异常，保留当前内容并继续发送。');
            } finally {
              hostSignal?.removeEventListener('abort', forwardHostAbort);
              // 没交付最终指令时伪装把原文还给发送框，与解除伪装时原文一直留在输入框相同。
              disguise?.release(hostReads);
              clearUserSendIntent_ACU(generationContext);
            }
          });
        }


        const worldbookLoaded = SillyTavern_API_ACU.eventTypes.WORLDINFO_ENTRIES_LOADED;
        if (worldbookLoaded) {
          // SillyTavern awaits this event before sorting and scanning the loaded entries.
          SillyTavern_API_ACU.eventSource.on(worldbookLoaded, async (lores: Record<string, any[]>) => {
            const request = swipeWorldbookRequest;
            if (!request) return;
            const assertCurrent = () => {
              if (swipeWorldbookRequest !== request || nativeSwipeTableIntent !== request.intent
                || !request.isCurrentChat() || !isTakeoverEnabled_ACU()) {
                throw new DOMException('Swipe 正文请求已变更。', 'AbortError');
              }
            };
            try {
              await projectTableWorldbookForRequest_ACU(lores, () =>
                readNativeSwipeWorldbookProjection_ACU(request.intent, request.chatKey, request.isolationKey, assertCurrent), assertCurrent);
            } catch (error) {
              if (swipeWorldbookRequest === request && !(error instanceof DOMException && error.name === 'AbortError')) {
                logWarn_ACU('[Swipe] 正文请求的数据库世界书投影失败。', error);
                showToastr_ACU('warning', formatNativeSwipeErrorNotice_ACU(
                  'Swipe 正文请求的数据库世界书未能回滚，本轮可能仍使用旧候选的表格内容。', error), '数据库');
              }
            }
          });
        }

        const chatModificationEvents = ['MESSAGE_DELETED', 'MESSAGE_SWIPED'] as const;
        chatModificationEvents.forEach(evName => {
            if (SillyTavern_API_ACU.eventTypes[evName as keyof typeof SillyTavern_API_ACU.eventTypes]) {
                SillyTavern_API_ACU.eventSource.on(SillyTavern_API_ACU.eventTypes[evName as keyof typeof SillyTavern_API_ACU.eventTypes], async (data: any) => {
                    if (pendingSwipeRegistration) await pendingSwipeRegistration.complete();
                    // 楼层删除或切换版本使旧任务的楼层锚点失效；不清除当前生成资格。
                    cancelPendingContentOptimizationEvent_ACU();
                    cancelPendingAutoFillEvent_ACU();
                    swipeWorldbookRequest = null;
                    logDebug_ACU(`ACU ${evName} event detected. Triggering data reload and merge from chat history.`);
                    if (evName !== 'MESSAGE_DELETED') {
                        const chat = SillyTavern_API_ACU.chat;
                        const isolationKey = getCurrentIsolationKey_ACU();
                        nativeSwipeTableIntent = captureNativeSwipeTableIntent_ACU(chat, data);
                        scheduleChatMutationRefresh_ACU('chat_modified_swiped');
                        if (!nativeSwipeTableIntent && hasNativeSwipeCandidateChange_ACU(chat, data, isolationKey)
                          && isTakeoverEnabled_ACU() && !isZeroLayerOwnedChat_ACU()) {
                            const isCurrentChat = captureAutoFillChatScope();
                            const isCurrentEvent = captureAutoFillEventScope_ACU();
                            const isCurrent = () => isCurrentChat() && isCurrentEvent();
                            await applySwipeTableView(() => restoreNativeSwipeTableCandidate_ACU({
                              chatKey: currentChatFileIdentifier_ACU, isolationKey, isCurrent,
                            }, data), isCurrent);
                        }
                        return;
                    }
                    nativeSwipeTableIntent = null;
                    // #56：宿主重生成删除旧回复后 await 本事件，随后才读取世界书组装正文；
                    // 这里等回滚与世界书刷新完成，避免新请求携带被替换回复派生的表格条目。
                    const refreshed = await flushChatMutationRefresh_ACU('chat_modified_deleted');
                    if (refreshed.deleteRecoveryNotice) {
                        showToastr_ACU('warning', refreshed.deleteRecoveryNotice, '数据库');
                    }
                    if (!refreshed.ok || refreshed.worldbookFailed) {
                        showToastr_ACU('warning', '楼层删除后数据库世界书未能刷新，接下来的生成可能仍携带旧的表格内容。', '数据库');
                    }
                });
            }
        });

        const editEventTypes = SillyTavern_API_ACU.eventTypes as unknown as Record<string, string | undefined>;
        const attachSwipeBodySyncListener = (eventName: string | undefined, trigger: 'explicit_edit' | 'passive_update') => {
            if (!eventName) return;
            SillyTavern_API_ACU.eventSource.on(eventName, async (data: any) => {
                const index = typeof data === 'number'
                    ? data
                    : (typeof data === 'string' && /^\d+$/.test(data) ? Number(data) : -1);
                if (!Number.isInteger(index) || index < 0) return;
                if (trigger === 'explicit_edit' && pendingSwipeRegistration) {
                    await pendingSwipeRegistration.complete();
                }
                if (trigger === 'passive_update' && (
                    nativeSwipeTableIntent
                    || pendingSwipeRegistration
                    || hasActiveContentGeneration_ACU()
                    || isAutoUpdatingCard_ACU
                    || autoFillSchedulingPendingCount_ACU > 0
                )) {
                    return;
                }
                if (!isTakeoverEnabled_ACU() || isZeroLayerOwnedChat_ACU()) return;
                const chatKey = currentChatFileIdentifier_ACU;
                const isolationKey = getCurrentIsolationKey_ACU();
                const isCurrentChat = captureAutoFillChatScope();
                try {
                    const result = await syncNativeSwipeTableAfterBodyEdit_ACU(
                        { chatKey, isolationKey, isCurrent: isCurrentChat },
                        index,
                        { trigger },
                    );
                    if (result !== 'unchanged') {
                        logDebug_ACU(`[Swipe] 第 ${index} 楼正文改写后已自动${result === 'synced' ? '同步' : '作废'} Swipe 表格归档。`, { index, trigger, result });
                    }
                } catch (error) {
                    if (isCurrentChat() && !(error instanceof DOMException && error.name === 'AbortError')) {
                        logWarn_ACU('[Swipe] 正文改写后同步 Swipe 表格归档失败。', error);
                    }
                }
            });
        };
        attachSwipeBodySyncListener(editEventTypes.MESSAGE_EDITED, 'explicit_edit');
        attachSwipeBodySyncListener(editEventTypes.MESSAGE_UPDATED, 'passive_update');
        logDebug_ACU('ACU: All event listeners attached using eventSource.');
      } else {
        logWarn_ACU('ACU: Could not attach event listeners because eventSource or eventTypes are missing.');
      }
      // [新增] 移除公用的手动更新按钮，改为两个独立的手动更新按钮
      // if (typeof eventOnButton === 'function') {
      //     eventOnButton('更新数据库', handleManualUpdateCard_ACU);
      //     logDebug_ACU(
      //         "ACU: '更新数据库' button event registered with global eventOnButton.",
      //     );
      // } else {
      //     logWarn_ACU("ACU: Global eventOnButton function is not available.");
      // }
      // 修复：移除启动时的状态重置调用。现在完全依赖于SillyTavern加载后触发的第一个CHAT_CHANGED事件来初始化，避免了竞态条件。
      // [新增修复]：为了解决作为角色脚本加载时可能错过初始CHAT_CHANGED事件的问题，
      // 我们在初始化时主动获取一次当前聊天信息并进行设置。
      // 这确保了无论脚本何时加载，都能正确初始化。
      // [修复] 添加轮询重试机制：如果 chatId 暂时不可用，持续轮询直到可用
      const initWithChatId = async (chatId: string) => {
          const initChatEpoch = autoFillChatEpoch;
          const expectedInitChatId = cleanChatName_ACU(chatId);
          logDebug_ACU(`ACU: Initializing with current chat on load: ${chatId}`);
          await resetScriptStateForNewChat_ACU(chatId, { reason: 'startup_restore' });
          const agentRuntimeRevision = getAgentWorldbookRuntimeRevision_ACU();
          await loadPresetAndCleanCharacterData_ACU();
          if (agentRuntimeRevision === getAgentWorldbookRuntimeRevision_ACU()) {
            void loadAgentWorldbookRuntimeControl_ACU(agentRuntimeRevision);
          }
          // 聊天消息投影由下方 refreshMergedDataAndNotifyWithUI_ACU 内部统一加载；
          // provisional bridge 恢复门直接读取宿主聊天，不依赖消息投影，这里不再重复全量拉取。
          // 与 CHAT_CHANGED 对齐：resetScriptStateForNewChat_ACU 内部 loadSettings_ACU()
          // 会把 TABLE_TEMPLATE_ACU 重置为全局模板；此处在有活跃聊天消息且未收到新 CHAT_CHANGED 时恢复当前聊天模板作用域。
          if (hasActiveChatMessages_ACU() && initChatEpoch === autoFillChatEpoch) {
            applyTemplateScopeForCurrentChat_ACU();
          }

          // [provisional bridge] 启动加载当前聊天后统一恢复门：
          // 若上次运行崩溃留下 active provisional bridge（原 full 被暂存、临时根在链上），
          // 在首次读写前自动 finalize（有已提交 bucket）或 rollback（零提交）；
          // 无法证明安全时记录错误并 fail-closed，避免在残留拓扑上继续写入。
          const bridgeGate = await ensureNoActiveProvisionalBridgeForCurrentScope_ACU();
          if (!bridgeGate.ok) {
            logError_ACU(`[ManualCatchUpBridge] 启动恢复残留 provisional bridge 失败：${(bridgeGate as { ok: false; error: string }).error}`);
          }

          // 阶段 D：启动补偿同样收敛为“一轮 merged refresh → snapshot hydrate”。
          // 老卡（有聊天历史）从聊天记录合并数据建表；新卡（无数据）由 refresh
          // 走 guide/模板基底，hydrate 失败或 degraded 时回退冷 reload。
          const refreshResult = await refreshMergedDataAndNotifyWithUI_ACU();
          const refreshScopeChanged = Boolean(refreshResult?.scopeChanged);
          if (!refreshScopeChanged && isSqliteMode()) {
              const envelope = refreshResult
                  && !refreshResult.degraded
                  && refreshResult.mergedData
                  ? createCanonicalSnapshotEnvelope_ACU({
                      data: refreshResult.mergedData,
                      chatIdentity: String(currentChatFileIdentifier_ACU || ''),
                      isolationKey: getCurrentIsolationKey_ACU(),
                      storageMode: 'sqlite',
                      lifecycleEpoch: getRuntimeLifecycleEpoch_ACU(),
                      source: 'merged_refresh',
                      fromTemplateFallback: refreshResult.fromTemplateFallback === true,
                  })
                  : null;
              if (envelope) {
                  logDebug_ACU('[SQLite] initWithChatId: 用 canonical snapshot hydrate 内存数据库...');
                  const hydrated = await hydrateStorageProviderFromSnapshot_ACU(envelope);
                  if (hydrated.ok) {
                      logDebug_ACU('[SQLite] initWithChatId: snapshot hydrate 完成');
                  } else if (hydrated.failureCode === 'stale_load_discarded') {
                      logDebug_ACU('[SQLite] initWithChatId: snapshot 身份漂移，回退冷 reload。');
                      try {
                          await reloadStorageProvider();
                      } catch (e: any) {
                          logError_ACU(`[SQLite] initWithChatId: 冷 reload 失败: ${e?.message}`);
                      }
                  } else {
                      logError_ACU(`[SQLite] initWithChatId: snapshot hydrate 失败: ${hydrated.failureCode || 'unknown'}${hydrated.error ? `: ${hydrated.error}` : ''}`);
                  }
              } else {
                  logDebug_ACU('[SQLite] initWithChatId: merged refresh 未产出可用 canonical（degraded/空数据），回退冷 reload。');
                  try {
                      await reloadStorageProvider();
                  } catch (e: any) {
                      logError_ACU(`[SQLite] initWithChatId: 数据库初始化失败: ${e?.message}`);
                  }
              }
          }

          // 初始加载（未走 CHAT_CHANGED）同样须执行填表模式对账，避免新对话首轮写表后被误判为旧会话。
          // 遇到 scopeChanged 时跳过本次加载依赖的对账，但继续执行下方与本次加载结果无关的收尾初始化。
          if (!refreshScopeChanged && hasActiveChatMessages_ACU() && (!expectedInitChatId || currentChatFileIdentifier_ACU === expectedInitChatId)) {
              try {
                  const reconciled = await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: !!refreshResult && !refreshResult.degraded });
                  if (reconciled.record && 'reason' in reconciled.record && reconciled.record.reason === 'save_failed') {
                      logWarn_ACU(`[填表模式] 初始加载对话填表模式记录保存失败，下次打开对话重试: ${reconciled.record.error || 'unknown'}`);
                  }
              } catch (reconcileError) {
                  logWarn_ACU('[填表模式] 初始加载的填表模式协调异常:', reconcileError);
              }
          } else if (!refreshScopeChanged && !hasActiveChatMessages_ACU() && expectedInitChatId) {
              pendingEmptyChatFillModeReconcileId = expectedInitChatId;
          }

          // S0-4：初始加载完成后捕获 checkpoint 保管库（删楼恢复的影子基线）。
          try {
              captureCheckpointVaultForCurrentChat_ACU();
          } catch (e: any) {
              logWarn_ACU(`[删楼守卫] initWithChatId 保管库捕获失败: ${e?.message}`);
          }
          notifyChatRuntimeReloaded_ACU(chatId);
          return refreshResult;
      };

      // C5 加载失败可见化：初始加载与 CHAT_CHANGED 同级兜底，不允许静默空表。
      const initWithChatIdSafely = async (chatId: string) => {
          const chatEpoch = autoFillChatEpoch;
          try {
              const refreshResult = await initWithChatId(chatId);
              reportUnreadableHistory(chatId, chatEpoch, refreshResult);
          } catch (initError) {
              logError_ACU('ACU: 初始加载表格数据失败（已尝试全部兼容读取层）:', initError);
              showTableLoadFailure(chatId, chatEpoch, initError);
          }
      };

      if (SillyTavern_API_ACU && SillyTavern_API_ACU.chatId) {
          // chatId 已可用，延迟初始化（若期间已收到 CHAT_CHANGED 则不再重复加载）
          startupFallbackTimer = setTimeout(async () => {
              startupFallbackTimer = null;
              if (hasHandledChatChanged) return;
              await initWithChatIdSafely(SillyTavern_API_ACU!.chatId);
          }, 1000);
      } else {
          // chatId 暂时不可用，启动轮询重试（每200ms检查一次，最多等15秒）
          logWarn_ACU('ACU: chatId not available on initial load. Starting polling...');
          let pollCount = 0;
          const maxPolls = 75; // 200ms × 75 = 15秒
          startupPollTimer = setInterval(async () => {
              if (hasHandledChatChanged) {
                  if (startupPollTimer !== null) {
                      clearInterval(startupPollTimer);
                      startupPollTimer = null;
                  }
                  return;
              }
              pollCount++;
              const chatId = SillyTavern_API_ACU?.chatId;
              if (chatId) {
                  if (startupPollTimer !== null) {
                      clearInterval(startupPollTimer);
                      startupPollTimer = null;
                  }
                  logDebug_ACU(`ACU: chatId became available after ${pollCount * 200}ms polling: ${chatId}`);
                  await initWithChatIdSafely(chatId);
              } else if (pollCount >= maxPolls) {
                  if (startupPollTimer !== null) {
                      clearInterval(startupPollTimer);
                      startupPollTimer = null;
                  }
                  logWarn_ACU(`ACU: chatId still not available after ${maxPolls * 200}ms polling. Waiting for CHAT_CHANGED event.`);
              }
          }, 200);
      }
    } else {
      const capabilityDiagnostics = formatHostCapabilities_ACU(getLastHostCapabilities_ACU());
      logError_ACU(`ACU: Failed to initialize. Core APIs not available on DOM ready. 宿主能力: ${capabilityDiagnostics}`);
      console.error(`数据库自动更新脚本初始化失败：核心API加载失败。宿主能力: ${capabilityDiagnostics}`);
    }
  }

// Pause only this plugin's tasks, never call the host's stop-generation command.
subscribeTakeoverControl_ACU(enabled => {
  if (enabled) return;
  cancelPendingAutoFillEvent_ACU();
  cancelPendingContentOptimizationEvent_ACU();
  abortActivePlotPlanning_ACU('takeover_paused');
  abortAllActiveRequests_ACU();
  stopLoopState_ACU();
});
