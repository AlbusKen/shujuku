import { captureTakeoverLease_ACU, isTakeoverEnabled_ACU } from '../../../shared/takeover-control';
/**
 * presentation/triggers/settings-ui-sync/settings-ui-trigger.ts
 */
import { syncManualUpdateButtonAvailability_ACU } from '../../components/status-display';
import { beginNoticeTask_ACU, type NoticeTaskHandle_ACU } from '../../../shared/notice-hub';
import { updateCardUpdateStatusDisplay_ACU } from '../../components/update-status-display';
import { isAutoUpdatingCard_ACU, _set_isAutoUpdatingCard_ACU } from '../../components/plot-editors';
import { showToastr_ACU } from '../../theme/toast';
import { getChatArray_ACU } from '../../../service/chat/chat-service';
import { abortAllActiveRequests_ACU, currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU, settings_ACU, _begin_autoFillScheduling_ACU, _end_autoFillScheduling_ACU, _set_manualExtraHint_ACU, _set_wasStoppedByUser_ACU } from '../../../service/runtime/state-manager';
import { $manualExtraHintCheckbox_ACU } from '../../state/ui-refs';
import { processUpdates_ACU } from '../update-process';
import { getSortedSheetKeys_ACU } from '../../../service/template/chat-scope';
import {
    hasActiveChatTemplateReconciliation_ACU,
    waitForActiveChatTemplateReconciliation_ACU,
} from '../../../service/template/template-preset-service';
import { loadAllChatMessages_ACU } from '../../../service/worldbook/pipeline';
import {
    ensureStorageProviderReady_ACU,
    getStorageProvider,
    isStorageRuntimeBusyOrUnready_ACU,
} from '../../../service/table/table-storage-strategy';
import {
    isJsonTableLoadInFlight_ACU,
    waitForJsonTableLoadIdle_ACU,
} from '../../../service/table/table-service';
import { topLevelWindow_ACU } from '../../../shared/env';
import { notifyTableDataUpdated_ACU } from '../../../shared/table-data-update-signal';
import { logDebug_ACU, logWarn_ACU } from '../../../shared/utils';
import { resolveCurrentChatFillMode_ACU } from '../../../service/fill-mode/fill-mode-chat-record';
import { reconcileCurrentChatFillModeOnOpen_ACU } from '../../../service/fill-mode/fill-mode-reconcile';
import { isSettingsDeferredLoadPending_ACU } from '../../../shared/settings-load-readiness';
import { purgeOldLayerData_ACU } from './settings-ui-config';
import { buildAutoUpdatePlan_ACU, checkAutoUpdatePreConditions_ACU, executeAutoUpdatePlan_ACU } from '../../../service/table/update-scheduler';
import { buildBatchMergeBase_ACU, executeAutoFillStagingGroups_ACU, processGroupedRuntimeChunk_ACU, refreshCommittedWorldbook_ACU, type CardUpdateProgressEvent, type TableUpdatePostCommitWarning_ACU } from '../../../service/table/update-orchestrator';
import type { TableFillChatView_ACU } from '../../../service/table/table-fill-request-guard';
import { isSqliteMode } from '../../../service/table/storage-mode';
import { startRuntimePerformanceSpan_ACU } from '../../../shared/runtime-performance';
import { extractAutoFillErrorDetails_ACU, logAutoFillSkip_ACU, logAutoFillStage_ACU, type AutoFillSkipContext_ACU } from '../../../shared/trigger-diagnostics';
import { isFillEligibleAiMessage_ACU } from '../../../service/runtime/message-handler';
import { flushChatMutationRefresh_ACU } from '../../bootstrap/chat-mutation-scheduler';
import {
    formatNativeSwipeErrorNotice_ACU,
    formatNativeSwipeUnsupportedNotice_ACU,
    isNativeSwipeUnsupportedResult_ACU,
    refillNativeSwipeTableCandidate_ACU,
    type NativeSwipeTableIntent_ACU,
} from '../../../service/table/native-swipe-table';

function buildAutoUpdateProgressLabel_ACU(event: Partial<CardUpdateProgressEvent>): string {
    if (Number.isFinite(event.currentBatch) && Number.isFinite(event.totalBatches)) {
        return `第 ${event.currentBatch}/${event.totalBatches} 批`;
    }
    return '当前批次';
}

function buildAutoUpdateProgressMessage_ACU(event: CardUpdateProgressEvent): string {
    const batchLabel = buildAutoUpdateProgressLabel_ACU(event);
    switch (event.phase) {
        case 'preparing':
            return `${batchLabel}：准备AI输入...`;
        case 'calling_ai':
            return `${batchLabel}：第 ${event.attempt || 1}/${event.maxRetries || 1} 次调用AI进行增量更新...`;
        case 'parsing':
            return `${batchLabel}：解析并应用AI返回的更新...`;
        case 'saving':
            return `${batchLabel}：正在将更新后的数据库保存到聊天记录...`;
        case 'chunk_done':
            return `${batchLabel}：分块处理成功...`;
        case 'complete':
            return `${batchLabel}：数据库增量更新成功！`;
        case 'retry':
            return `${batchLabel}：第 ${event.attempt || 1}/${event.maxRetries || 1} 次尝试失败，5秒后重试...${event.message ? ` (${event.message})` : ''}`;
        case 'error':
            return `${batchLabel}：错误：更新失败。`;
        default:
            return `${batchLabel}：正在处理...`;
    }
}

async function refreshRuntimeDataAndNotifyAfterAutoUpdate_ACU(): Promise<{ postCommitWarnings?: TableUpdatePostCommitWarning_ACU[] }> {
    const data = getStorageProvider().getCurrentData() || currentJsonTableData_ACU;
    const postCommitWarnings = data ? await refreshCommittedWorldbook_ACU(data) : [];
    try {
        (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
    } catch (_) {}
    notifyTableDataUpdated_ACU({ reason: 'auto_update_refresh', persisted: true });
    return postCommitWarnings.length ? { postCommitWarnings } : {};
}

function handleAutoGroupedProgressEvent_ACU(event: CardUpdateProgressEvent, progressTask?: NoticeTaskHandle_ACU | null) {
    const message = buildAutoUpdateProgressMessage_ACU(event);
    progressTask?.update(message);

    switch (event.phase) {
        case 'complete':
            if (typeof updateCardUpdateStatusDisplay_ACU === 'function') updateCardUpdateStatusDisplay_ACU();
            notifyTableDataUpdated_ACU({ reason: 'auto_update_batch_complete', persisted: true });
            break;
        case 'retry':
            showToastr_ACU('warning', message, { timeOut: 5000 });
            break;
        default:
            break;
    }
}

let autoUpdateQueueTail_ACU: Promise<void> = Promise.resolve();
let autoUpdateQueueId_ACU = 0;
let autoFillEventEpoch_ACU = 0;

/** 接收时绑定消息任务代次，并独立校验聊天作用域。 */
export function captureAutoFillEventScope_ACU(): () => boolean {
    const epoch = autoFillEventEpoch_ACU;
    const lease = captureTakeoverLease_ACU();
    return () => epoch === autoFillEventEpoch_ACU && lease.isCurrent();
}

/** 作废旧通知和排队任务；不调用全局取消，也不撤销已经发出的请求。 */
export function cancelPendingAutoFillEvent_ACU(): void {
    ++autoFillEventEpoch_ACU;
}

  // 每次调用独立排队；失败只回报当前调用，不中断后续信号。
  export function triggerAutomaticUpdateIfNeeded_ACU(
    performanceContext?: { runId?: string; parentSpanId?: string },
    triggerContext: AutoFillSkipContext_ACU & {
      /** 捕获事件时的宿主身份与聊天代次，在排队等待后再次验证。 */
      isCurrentChat?: () => boolean;
      /** 捕获事件时的任务代次，重生成、停止或删楼后失效。 */
      isCurrentEvent?: () => boolean;
      nativeSwipe?: NativeSwipeTableIntent_ACU;
    } = {},
  ): Promise<void> {
    const queueId = ++autoUpdateQueueId_ACU;
    const runId = performanceContext?.runId || `autofill-${queueId}`;
    const { isCurrentChat, isCurrentEvent, nativeSwipe, ...diagnosticContext } = triggerContext;
    const context = { ...diagnosticContext, runId, queueId };
    const scoped = context.chatKey !== undefined || context.isolationKey !== undefined;
    const chatAtEnqueue = scoped ? getChatArray_ACU() : undefined;
    const isEnqueuedEventCurrent = captureAutoFillEventScope_ACU();
    const canProcessEvent = (stage: string): boolean => {
      if (!isTakeoverEnabled_ACU() || !isEnqueuedEventCurrent() || (isCurrentEvent && !isCurrentEvent())) {
        logAutoFillSkip_ACU('generation_changed', { ...context, stage });
        return false;
      }
      if ((isCurrentChat && !isCurrentChat()) || scoped && (getChatArray_ACU() !== chatAtEnqueue
        || context.chatKey !== undefined && context.chatKey !== currentChatFileIdentifier_ACU
        || context.isolationKey !== undefined && context.isolationKey !== getCurrentIsolationKey_ACU())) {
        logAutoFillSkip_ACU('chat_changed', { ...context, stage });
        return false;
      }
      return true;
    };
    if (!canProcessEvent('enqueue')) return Promise.resolve();
    logAutoFillStage_ACU('queued', context);
    // 入队即标记自动填表调度占位，覆盖前置准备、fill-mode 严格保存与计划构建窗口，
    // 让外部扩展（如 IGS）在 isTableFillInProgress() 中立即可见，避免在落盘前夕撞窗导入模板。
    if (typeof _begin_autoFillScheduling_ACU === 'function') _begin_autoFillScheduling_ACU();
    const request = autoUpdateQueueTail_ACU.then(async () => {
      logAutoFillStage_ACU('dequeued', context);
      try {
        if (!canProcessEvent('dequeue')) return;
        if (nativeSwipe) {
          const scope = {
            chatKey: currentChatFileIdentifier_ACU,
            isolationKey: getCurrentIsolationKey_ACU(),
            isCurrent: () => canProcessEvent('swipe'),
          };
          try {
            const result = await refillNativeSwipeTableCandidate_ACU(scope, nativeSwipe, view =>
              runAutomaticUpdateIfNeeded_ACU({ ...performanceContext, runId }, context, canProcessEvent, view));
            logAutoFillStage_ACU('native_swipe_result', { ...context, diagnosticCode: result });
            if (result === 'updated' && canProcessEvent('swipe_refresh')) {
              await flushChatMutationRefresh_ACU('chat_modified_swiped');
            }
            if (isNativeSwipeUnsupportedResult_ACU(result) && canProcessEvent('swipe_notice')) {
              showToastr_ACU('info', formatNativeSwipeUnsupportedNotice_ACU(result), '数据库');
            }
            return;
          } catch (error) {
            if (canProcessEvent('swipe_error') && !(error instanceof DOMException && error.name === 'AbortError')) {
              logAutoFillSkip_ACU('execution_failed', {
                ...context,
                stage: 'native_swipe',
                ...extractAutoFillErrorDetails_ACU(error),
              });
              logWarn_ACU('[Swipe] 本次 Swipe 填表未完成。', error);
              showToastr_ACU('warning', formatNativeSwipeErrorNotice_ACU('本次 Swipe 填表未完成，请确认当前候选和表格。', error), '数据库');
            }
            return;
          }
        }
        await runAutomaticUpdateIfNeeded_ACU({ ...performanceContext, runId }, context, canProcessEvent);
        logAutoFillStage_ACU('queue_completed', context);
      } catch (error) {
        logAutoFillSkip_ACU('execution_failed', {
          ...context,
          stage: 'dispatch',
          ...extractAutoFillErrorDetails_ACU(error),
        });
        throw error;
      } finally {
        if (typeof _end_autoFillScheduling_ACU === 'function') _end_autoFillScheduling_ACU();
      }
    });
    autoUpdateQueueTail_ACU = request.catch(() => {});
    return request;
  }

  function needsAutoFillSchedulingReadinessWait_ACU(): boolean {
    return hasActiveChatTemplateReconciliation_ACU()
      || isJsonTableLoadInFlight_ACU()
      || isStorageRuntimeBusyOrUnready_ACU()
      || !currentJsonTableData_ACU;
  }

  async function waitForAutoFillSchedulingReady_ACU(
    canProcessEvent: (stage: string) => boolean,
  ): Promise<boolean> {
    // 外部扩展（如 IGS 首次建档）可能在正文交付窗口内并发执行模板协调（ChatSheetGuide 切新 key）
    // 与 SQLite/表格运行时重载（currentJsonTableData_ACU 临时置空）；先等其收敛再构建更新计划，
    // 避免 getSortedSheetKeys_ACU 返回空数组而把首轮自动填表静默判成 no_tables_due。
    for (let round = 0; round < 3; round += 1) {
      if (hasActiveChatTemplateReconciliation_ACU()) {
        await waitForActiveChatTemplateReconciliation_ACU();
        if (!canProcessEvent('template_reconcile_wait')) return false;
      }

      if (isStorageRuntimeBusyOrUnready_ACU() || isJsonTableLoadInFlight_ACU() || !currentJsonTableData_ACU) {
        if (isStorageRuntimeBusyOrUnready_ACU() || !currentJsonTableData_ACU) {
          await ensureStorageProviderReady_ACU().catch((): undefined => undefined);
        }
        if (isJsonTableLoadInFlight_ACU()) {
          await waitForJsonTableLoadIdle_ACU();
        }
        if (!canProcessEvent('runtime_ready_wait')) return false;
      }

      if (!needsAutoFillSchedulingReadinessWait_ACU()) break;
    }
    return true;
  }

  async function runAutomaticUpdateIfNeeded_ACU(
    performanceContext?: { runId?: string; parentSpanId?: string },
    context: AutoFillSkipContext_ACU = {},
    canProcessEvent: (stage: string) => boolean = () => true,
    chatView?: TableFillChatView_ACU,
  ): Promise<boolean> {
    logDebug_ACU('ACU Auto-Trigger: Starting independent check...');
    // 新一轮自动填表开跑前清掉上一轮「终止」残留，避免 isStopped() 立刻把新任务掐死。
    _set_wasStoppedByUser_ACU(false);
    const performanceSpan = startRuntimePerformanceSpan_ACU('auto-update-trigger', {
      ...performanceContext,
      settings: settings_ACU,
    });

    try {
    // 前置检查与更新计划使用同一宿主聊天，不依赖世界书消息投影的加载状态。
    const preCheckChat = chatView?.chat ?? getChatArray_ACU();
    const preCheck = checkAutoUpdatePreConditions_ACU(settings_ACU);
    logAutoFillStage_ACU('preconditions', { ...context, success: preCheck.canProceed });
    if (!preCheck.canProceed) {
      logDebug_ACU(`ACU Auto-Trigger: ${preCheck.reason} Skipping.`);
      logAutoFillSkip_ACU('preconditions_failed', {
        ...context,
        aiFloorCount: preCheckChat?.filter((message: any) => isFillEligibleAiMessage_ACU(message)).length || 0,
        inFlight: isAutoUpdatingCard_ACU,
        preconditionReason: preCheck.code,
      });
      return preCheck.code === 'auto_update_disabled';
    }

    if (!chatView && needsAutoFillSchedulingReadinessWait_ACU()) {
      const runtimeReady = await waitForAutoFillSchedulingReady_ACU(canProcessEvent);
      if (!runtimeReady) return false;
    }

    const liveChat = chatView?.chat ?? getChatArray_ACU();
    // 诊断日志与调度同口径：只计可填表的 AI 回复（排除工具楼与旁白）。
    const totalAiMessages = liveChat.filter(m => isFillEligibleAiMessage_ACU(m)).length;

    // 若新对话在首轮自动填表前仍未落盘填表模式记录（如首轮在 CHAT_CHANGED 延迟前触发或初始加载），
    // 先于首次写表补记偏好模式并补完经典模式，避免写入数据行后被误判为旧会话。
    if (!chatView && currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
      && !isSettingsDeferredLoadPending_ACU() && resolveCurrentChatFillMode_ACU().recordStatus === 'absent') {
      try {
        await reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
      } catch (reconcileError) {
        logWarn_ACU('[填表模式] 自动填表前补记填表模式异常:', reconcileError);
      }
      if (!canProcessEvent('fill_mode_reconcile')) return false;
      if (needsAutoFillSchedulingReadinessWait_ACU()) {
        const runtimeReadyAfterFillMode = await waitForAutoFillSchedulingReady_ACU(canProcessEvent);
        if (!runtimeReadyAfterFillMode) return false;
      }
    }

    // [重构] 调用 service 层构建更新计划
    const triggerIsolationKey = getCurrentIsolationKey_ACU();
    const schedulingData = chatView ? (await buildBatchMergeBase_ACU(1, { chatView })).data : currentJsonTableData_ACU;
    if (chatView && !schedulingData) throw new Error('无法读取当前 Swipe 的填表基底。');
    const plan = buildAutoUpdatePlan_ACU(
      liveChat,
      schedulingData,
      settings_ACU,
      triggerIsolationKey,
      { runId: performanceContext?.runId || performanceSpan.id, parentSpanId: performanceSpan.id },
    );
    logAutoFillStage_ACU('plan', {
      ...context, aiFloorCount: totalAiMessages, sheetCount: plan.tablesToUpdate.length,
      groupCount: Object.keys(plan.updateGroups).length,
    });
    if (plan.tablesToUpdate.length === 0) {
      logAutoFillSkip_ACU('no_tables_due', { ...context, aiFloorCount: totalAiMessages });
      return true;
    }

    const useGroupedAutoUpdates = !isSqliteMode();
    const autoGroupedAbortController = new AbortController();
    const takeoverSignal = captureTakeoverLease_ACU().signal;
    const pauseAutoFill = () => autoGroupedAbortController.abort();
    takeoverSignal.addEventListener('abort', pauseAutoFill, { once: true });
    if (takeoverSignal.aborted || !isTakeoverEnabled_ACU()) pauseAutoFill();
    const canExecuteAutoFill = (stage: string): boolean => {
      if (autoGroupedAbortController.signal.aborted) return false;
      if (canProcessEvent(stage)) return true;
      // 只停止当前调度的后续执行委托，不影响其他功能或已经发出的请求。
      autoGroupedAbortController.abort();
      return false;
    };
    if (!canExecuteAutoFill('execute')) {
        takeoverSignal.removeEventListener('abort', pauseAutoFill);
        return false;
    }
    // 实际开始填表请求后才登记任务；同一调度的分组与批次共用一个进度框。
    let autoProgressTask: NoticeTaskHandle_ACU | null = null;
    let fillStartNotified = false;
    const notifyAutoFillStartOnce = (): void => {
      if (chatView || fillStartNotified) return;
      fillStartNotified = true;
      try { (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableFillStart?.(); } catch (_) {}
    };
    const onAutoGroupedProgress = (event: CardUpdateProgressEvent): void => {
      if (autoGroupedAbortController.signal.aborted) return;
      logAutoFillStage_ACU(event.phase, {
        ...context, batchNumber: event.currentBatch, attempt: event.attempt,
      });
      if (event.phase === 'retry' || event.phase === 'error') {
        logAutoFillSkip_ACU('execution_failed', {
          ...context, stage: event.phase, batchNumber: event.currentBatch, attempt: event.attempt,
          ...(event.message ? extractAutoFillErrorDetails_ACU(event.message) : {}),
        });
      }
      if (!autoProgressTask && event.phase === 'calling_ai') {
        notifyAutoFillStartOnce();
        autoProgressTask = beginNoticeTask_ACU('自动填表', {
            detail: buildAutoUpdateProgressMessage_ACU(event),
            action: {
                label: '终止',
                variant: 'danger',
                run: () => {
                    syncManualUpdateButtonAvailability_ACU();
                    _set_wasStoppedByUser_ACU(true);
                    autoGroupedAbortController.abort();
                    abortAllActiveRequests_ACU();
                    autoProgressTask?.update('填表任务已终止，正在停止当前任务与后续批次...', { action: null });
                    showToastr_ACU('warning', '填表任务已由用户终止，当前任务与后续批次将立即停止。');
                },
            },
        });
      }
      handleAutoGroupedProgressEvent_ACU(event, autoProgressTask);
    };

    // 调用 service 层执行更新计划，传入纯业务操作委托（不含 UI 操作）
    let result: Awaited<ReturnType<typeof executeAutoUpdatePlan_ACU>>;
    try {
        result = await executeAutoUpdatePlan_ACU(
            plan,
            settings_ACU,
            (updating) => {
                _set_isAutoUpdatingCard_ACU(updating);
                if (updating) notifyAutoFillStartOnce();
            },
            {
                processUpdates: (indices, mode, options) => {
                    if (!canExecuteAutoFill('process_updates')) return Promise.resolve(false);
                    return processUpdates_ACU(indices, mode, {
                       ...options, abortController: autoGroupedAbortController, onProgress: onAutoGroupedProgress, planManaged: true,
                       ...(chatView ? { chatView } : {}),
                    });
                },
                ...(useGroupedAutoUpdates
                    ? {
                        processGroupedUpdates: (groups, mode, options) => {
                            if (!canExecuteAutoFill('process_grouped_updates')) {
                                return Promise.resolve({ success: false, aborted: true, failedGroups: [] });
                            }
                            const upstreamProgress = options?.onProgress;
                            return processGroupedRuntimeChunk_ACU(groups, mode, {
                                ...options,
                                abortController: autoGroupedAbortController,
                                ...(chatView ? { chatView } : {}),
                                onProgress: event => {
                                    upstreamProgress?.(event);
                                    onAutoGroupedProgress(event);
                                },
                            });
                        },
                    }
                    : {}),
                // spv8.9：跨 replay 根（requiresBoundaryStaging）的组必须走 staging runner，
                // 与 SQLite/non-SQLite 的 normal 组选择无关。SQLite 下 normal 组继续走
                // legacy processUpdates_ACU，但跨根 staging 组必须有可用的 staging runner，
                // 否则 scheduler 会以 staging_runner_unavailable 稳定失败（不再降级到
                // processUpdates —— 那会让写目标早于 full checkpoint 的 bucket 在 AI 消耗
                // token 后才被 persist 层 fail-fast）。
                processStagingGroupedUpdates: (groups, mode, options) => {
                    if (!canExecuteAutoFill('process_staging_updates')) {
                        return Promise.resolve({ success: false, aborted: true, failedGroups: [] });
                    }
                    // 跨 full checkpoint 边界组：共享 staging runner（pre 段 stage_only、
                    // 边界原子汇合、post 段普通持久化）。boundary 元数据来自计划构建层。
                    const upstreamProgress = options?.onProgress;
                    return executeAutoFillStagingGroups_ACU(groups, mode, {
                        ...options,
                        ...(chatView ? { chatView } : {}),
                        boundary: {
                            fullCheckpointIndices: plan.boundary?.fullCheckpointIndices || [],
                            requiresBoundaryStaging: plan.boundary?.requiresBoundaryStaging || false,
                        },
                        abortController: autoGroupedAbortController,
                        onProgress: event => {
                            upstreamProgress?.(event);
                            onAutoGroupedProgress(event);
                        },
                    });
                },
                refreshData: async () => chatView ? {} : refreshRuntimeDataAndNotifyAfterAutoUpdate_ACU(),
                loadAllChatMessages: async () => { if (!chatView) await loadAllChatMessages_ACU(); },
                purgeOldLayerData: async () => { if (!chatView) await purgeOldLayerData_ACU(); },
            },
            { runId: performanceContext?.runId || performanceSpan.id, parentSpanId: performanceSpan.id },
            autoGroupedAbortController,
        );
    } finally {
        takeoverSignal.removeEventListener('abort', pauseAutoFill);
        autoProgressTask?.end();
        _set_wasStoppedByUser_ACU(false);
        syncManualUpdateButtonAvailability_ACU();
    }

    // UI：根据返回值显示结果
    logAutoFillStage_ACU('execution_result', {
      ...context, success: result.success, groupCount: result.totalGroups,
      failedGroupCount: result.failedGroups, diagnosticCode: result.diagnosticCode,
    });
    if (result.success === false || result.failedGroups > 0) {
      const firstResultError = Array.isArray(result.errors) && result.errors.length > 0 ? result.errors[0] : '';
      logAutoFillSkip_ACU(result.diagnosticCode === 'staging_runner_unavailable'
        ? 'staging_runner_unavailable' : 'execution_failed', {
        ...context, stage: 'execute', groupCount: result.totalGroups,
        failedGroupCount: result.failedGroups, diagnosticCode: result.diagnosticCode,
        ...(firstResultError ? extractAutoFillErrorDetails_ACU(firstResultError) : {}),
      });
    }
    if (!result.aborted && (result.failedGroups > 0 || result.success === false)) {
        const firstError = Array.isArray(result.errors) && result.errors.length > 0 ? result.errors[0] : '';
        const errorCode = typeof result.diagnosticCode === 'string' && result.diagnosticCode.trim()
            ? result.diagnosticCode.trim()
            : undefined;
        const message = result.failedGroups > 0
            ? (firstError
                ? `并发分组更新有 ${result.failedGroups} 组失败：${firstError}`
                : `并发分组更新有 ${result.failedGroups} 组失败，请查看「高级工具 → 运行日志」。`)
            : (firstError || '自动填表未完成，请查看「高级工具 → 运行日志」。');
        showToastr_ACU('error', message, errorCode ? { code: errorCode } : {});
    }
    if (result.postCommitWarnings?.length) {
        showToastr_ACU('warning', [...new Set(result.postCommitWarnings.map(warning => warning.message))].join('\n'));
    }
    if (result.autoMergeTriggered && result.autoMergeSuccess) {
        showToastr_ACU('success', '自动合并纪要完成！');
        try { (topLevelWindow_ACU as any).AutoCardUpdaterAPI._notifyTableUpdate(); } catch (_) {}
    }
    if (typeof updateCardUpdateStatusDisplay_ACU === 'function') updateCardUpdateStatusDisplay_ACU();
    if (result.totalGroups > result.failedGroups || result.autoMergeSuccess) {
        notifyTableDataUpdated_ACU({ reason: 'auto_update_complete', persisted: true });
    }
    return result.success && !result.aborted && result.failedGroups === 0;
    } finally {
      performanceSpan.end({
        messageCount: getChatArray_ACU()?.length || 0,
        sheetCount: currentJsonTableData_ACU ? getSortedSheetKeys_ACU(currentJsonTableData_ACU).length : 0,
        sqlite: isSqliteMode(),
      });
    }
  }

  export function collectManualExtraHint_ACU() {
      _set_manualExtraHint_ACU('');
      if (!$manualExtraHintCheckbox_ACU || !$manualExtraHintCheckbox_ACU.length) return;
      if (!$manualExtraHintCheckbox_ACU.is(':checked')) return;

      const userInput = prompt('请输入本次手动填表的额外提示词（可留空）：', '');
      const trimmed = (userInput || '').trim();
      if (!trimmed) return;

      _set_manualExtraHint_ACU(`以下为用户的额外填表要求，请严格遵守：${trimmed}`);
  }

  // [新增] 获取当前选中的手动更新表格列表（无效或为空则回退为全部表）
  export function getSelectedManualSheetKeys_ACU() {
      if (!currentJsonTableData_ACU) return [];
      const availableKeys = getSortedSheetKeys_ACU(currentJsonTableData_ACU);
      const saved = Array.isArray(settings_ACU.manualSelectedTables) ? settings_ACU.manualSelectedTables : [];

      // 未曾手动选择过：默认全选
      if (!settings_ACU.hasManualSelection) return availableKeys;

      const validSaved = saved.filter((k: string) => availableKeys.includes(k));

      // 已手动选择过：严格按保存的交集，不再自动补全新表，防止回退全选
      return validSaved;
  }

