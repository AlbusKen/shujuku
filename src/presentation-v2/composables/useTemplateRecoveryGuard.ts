import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../../service/runtime/chat-operation-scope';
import {
  currentJsonTableData_ACU,
} from '../../service/runtime/state-manager';
import { validateCurrentChatTableRecovery_ACU } from '../../service/table/storage-frame-v2-replay';
import {
  buildV2RecoveryCommitOptions_ACU,
  commitPreparedV2Recovery_ACU,
  createV2HistoryRewriteState_ACU,
  decoratePostRewriteFailureError_ACU,
  evaluateRecoveryBackupRestoreEligibility_ACU,
  flushCurrentTableArchiveSuccessNotice_ACU,
  formatCurrentTableArchiveBlockedMessage_ACU,
  hasAnyBlockingRecoveryBackup_ACU,
  prepareV2Recovery_ACU,
  requiresUserConfirmationForInPlaceV2Recovery_ACU,
  tryAutoEstablishCurrentTableArchive_ACU,
  type V2HistoryRewriteState_ACU,
  type V2RecoverySummary_ACU,
} from '../../service/table/table-v2-recovery-service';
import type { TableDataObject_ACU } from '../../shared/models/table-data';
import { useDialogStore } from '../stores/dialog-store';
import { useToastStore } from '../stores/toast-store';
import {
  extractTemplateSheetDefinitionsForChoice_ACU,
  resolveTemplateCommitUnreadableChoice_ACU,
  runUnreadableRecoveryChoiceFlow_ACU,
  type RunUnreadableRecoveryChoiceFlowOptions_ACU,
  type RunUnreadableRecoveryChoiceFlowResult_ACU,
} from './useUnreadableRecoveryChoiceFlow';

export {
  createV2HistoryRewriteState_ACU,
  decoratePostRewriteFailureError_ACU,
  flushCurrentTableArchiveSuccessNotice_ACU,
  resolveTemplateCommitUnreadableChoice_ACU,
  runUnreadableRecoveryChoiceFlow_ACU,
  type RunUnreadableRecoveryChoiceFlowOptions_ACU,
  type RunUnreadableRecoveryChoiceFlowResult_ACU,
  type V2HistoryRewriteState_ACU,
};

export type TemplateRecoveryGuardAction_ACU = 'save-template' | 'switch-template' | 'manual-catch-up' | 'manual-update';

export interface TemplateRecoveryGuardResult_ACU {
  success: boolean;
  dataWasReset: boolean;
}

export interface InPlaceV2RecoveryConfirmPayload_ACU {
  title: string;
  message: string;
  dangerMessage: string;
  confirmLabel: string;
  cancelLabel: string;
  confirmVariant: 'danger' | 'primary';
}

function getActionDisplayName_ACU(action: TemplateRecoveryGuardAction_ACU): string {
  if (action === 'save-template') return '保存当前聊天模板';
  if (action === 'manual-catch-up') return '手动追平';
  if (action === 'manual-update') return '手动填表';
  return '切换当前聊天模板';
}

function countAiFloorForMessageIndex_ACU(messageIndex: number | undefined): number | undefined {
  if (typeof messageIndex !== 'number' || !Number.isInteger(messageIndex) || messageIndex < 0) return undefined;
  const chat = getChatArray_ACU();
  if (!Array.isArray(chat) || messageIndex >= chat.length) return undefined;
  let floor = 0;
  for (let i = 0; i <= messageIndex; i += 1) {
    if (chat[i] && !chat[i].is_user) floor += 1;
  }
  return floor > 0 ? floor : undefined;
}

export function resolveV2RecoverySheetLabels_ACU(
  sheetKeys?: readonly string[] | null,
  extraTableData?: Record<string, any> | null,
): string[] {
  const uniqueKeys = [...new Set((sheetKeys || []).filter((key): key is string => typeof key === 'string' && key.trim().length > 0))];
  if (uniqueKeys.length === 0) return [];
  const runtimeData = (currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object')
    ? (currentJsonTableData_ACU as Record<string, any>)
    : null;
  return uniqueKeys.map(key => {
    const name = String(runtimeData?.[key]?.name || extraTableData?.[key]?.name || '').trim();
    return name ? `「${name}」（${key}）` : key;
  });
}

function formatFloorSummary_ACU(messageIndex: number | undefined): string {
  if (typeof messageIndex !== 'number' || !Number.isInteger(messageIndex) || messageIndex < 0) return '';
  const aiFloor = countAiFloorForMessageIndex_ACU(messageIndex);
  return aiFloor !== undefined
    ? `第 ${aiFloor} AI楼层（消息 #${messageIndex}）`
    : `消息 #${messageIndex}`;
}

function describeInPlaceRecoveryImpact_ACU(summary: V2RecoverySummary_ACU): { title: string; impactText: string; dangerMessage: string; confirmLabel: string } {
  if (summary.status === 'recoverable_from_recovery_backup') {
    return {
      title: '确认从旧备份还原表格历史',
      impactText: '将使用聊天中保留的历史恢复备份重建完整检查点；原始备份记录会保留，不会删除。',
      dangerMessage: '还原会把历史基线切回该备份对应的表格状态；取消则不会写入任何数据。',
      confirmLabel: '确认还原并继续',
    };
  }
  if (summary.status === 'recoverable_orphan_data_replace') {
    return {
      title: '确认提升无锚点全量替换记录',
      impactText: '将把聊天中检测到的无锚点整表替换记录提升为正式完整检查点，原记录会保留为隔离备份。',
      dangerMessage: '确认后该替换记录将成为正式历史基线；取消则不会写入任何数据。',
      confirmLabel: '确认修复并继续',
    };
  }
  if (summary.status === 'recoverable_compat_tolerant_replay') {
    return {
      title: '确认归并同名表格身份并修复历史',
      impactText: '将把当前兼容宽容回放结果写入过渡检查点（不改写原始历史数据帧），其中包含同名表格的身份归并。',
      dangerMessage: '归并结果将成为持久历史的身份权威，同 row_id 冲突行按优先级保留；取消则不会写入任何数据。',
      confirmLabel: '确认归并并继续',
    };
  }
  return {
    title: '确认修复当前聊天表格历史',
    impactText: '将按系统校验锁定的修复计划安全写入检查点，并保留原始历史数据帧备份。',
    dangerMessage: '取消则不会写入任何数据。',
    confirmLabel: '确认修复并继续',
  };
}

export function buildInPlaceV2RecoveryConfirmDialogOptions_ACU(
  summary: V2RecoverySummary_ACU,
  action: TemplateRecoveryGuardAction_ACU,
  extraTableData?: Record<string, any> | null,
): InPlaceV2RecoveryConfirmPayload_ACU {
  const actionText = getActionDisplayName_ACU(action);
  const impact = describeInPlaceRecoveryImpact_ACU(summary);
  const tableLabels = resolveV2RecoverySheetLabels_ACU(summary.affectedSheetKeys, extraTableData);
  const floorLabel = formatFloorSummary_ACU(summary.sourceMessageIndex);
  const detailLines = [
    `执行「${actionText}」前检测到当前聊天表格历史需要先修复。`,
    `修复操作：${impact.impactText}`,
    `涉及表格：${tableLabels.length > 0 ? tableLabels.join('、') : '当前聊天中的历史表格'}`,
    ...(floorLabel ? [`定位楼层：${floorLabel}`] : []),
    `诊断说明：${summary.message || '需要确认后提交修复计划。'}`,
  ];
  return {
    title: impact.title,
    message: detailLines.join('\n'),
    dangerMessage: impact.dangerMessage,
    confirmLabel: impact.confirmLabel,
    cancelLabel: '取消',
    confirmVariant: 'danger',
  };
}

export function formatV2RecoveryNoPlanStopMessage_ACU(options: {
  action: TemplateRecoveryGuardAction_ACU;
  summary?: V2RecoverySummary_ACU | null;
  validationError?: string;
  affectedSheetKeys?: readonly string[];
  extraTableData?: Record<string, any> | null;
  recheckFailed?: boolean;
}): string {
  const actionText = getActionDisplayName_ACU(options.action);
  const mergedKeys = [
    ...(options.summary?.affectedSheetKeys || []),
    ...(options.affectedSheetKeys || []),
  ];
  const tableLabels = resolveV2RecoverySheetLabels_ACU(mergedKeys, options.extraTableData);
  const floorLabel = formatFloorSummary_ACU(options.summary?.sourceMessageIndex);
  const reasonParts = [
    options.recheckFailed ? options.validationError : (options.summary?.message || options.validationError),
    !options.recheckFailed && options.validationError && options.summary?.message && !options.summary.message.includes(options.validationError)
      ? options.validationError
      : '',
  ].filter(Boolean);
  const reasonText = reasonParts.join('；') || '历史记录结构异常，无法自动生成安全修复计划。';
  const header = options.recheckFailed
    ? `已完成一次历史修复，但重新检查仍未通过，已停止「${actionText}」（不再重复修复）。`
    : `无法确认当前聊天历史可以安全写入，已停止「${actionText}」且未改动原记录。`;
  const lines = [
    header,
    `涉及表格：${tableLabels.length > 0 ? tableLabels.join('、') : '未定位到具体单表（全历史检查失败）'}`,
    ...(floorLabel ? [`定位楼层：${floorLabel}`] : []),
    `原因：${reasonText}`,
    '建议：请先到「数据管理」页点击「导出原始数据帧备份」保留现场，再排查问题。',
  ];
  return lines.join('\n');
}

export type TemplateRecoveryScopeSnapshot_ACU = ChatOperationScopeSnapshot_ACU;

export function captureCurrentRecoveryScope_ACU(): TemplateRecoveryScopeSnapshot_ACU {
  return captureChatOperationScope_ACU();
}

export function currentRecoveryScopeMatches_ACU(scopeBefore: TemplateRecoveryScopeSnapshot_ACU): boolean {
  return chatOperationScopeMatches_ACU(scopeBefore);
}

export interface TemplateRecoveryGuardOptions_ACU {
  /** 显式操作级改写预算，在同一用户操作的多道检查间共享，确保最多改写一次历史。 */
  rewriteState?: V2HistoryRewriteState_ACU;
  /** 可选覆盖界面当前展示的表格快照；缺省读取 currentJsonTableData_ACU。 */
  runtimeTableData?: TableDataObject_ACU | null;
}

function resolveRuntimeTableDataForArchiveGuard_ACU(
  explicit?: TableDataObject_ACU | null,
): TableDataObject_ACU {
  const source = explicit !== undefined ? explicit : currentJsonTableData_ACU;
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    return source as TableDataObject_ACU;
  }
  return { mate: { type: 'chatSheets', version: 1 } } as TableDataObject_ACU;
}

export async function ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(
  guideData: Record<string, any> | null,
  action: TemplateRecoveryGuardAction_ACU,
  options?: TemplateRecoveryGuardOptions_ACU,
): Promise<TemplateRecoveryGuardResult_ACU> {
  const scopeBefore = captureCurrentRecoveryScope_ACU();
  const rewriteState = options?.rewriteState ?? createV2HistoryRewriteState_ACU();
  const dialogStore = useDialogStore();
  const toast = useToastStore();
  const actionText = getActionDisplayName_ACU(action);

  const notifyScopeSwitched = (committedToOriginalChat: boolean): TemplateRecoveryGuardResult_ACU => {
    if (committedToOriginalChat) {
      toast.warning(
        `原聊天的历史修复已保存，但期间已切换聊天，已停止继续「${actionText}」（未写入当前聊天）。`,
        { muteable: false, durationMs: 6000 },
      );
    } else {
      toast.warning(`操作期间已切换聊天，已停止「${actionText}」（未写入当前聊天）。`);
    }
    return { success: false, dataWasReset: false };
  };

  const validation = await validateCurrentChatTableRecovery_ACU();
  if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
    return notifyScopeSwitched(false);
  }
  if (validation.success) {
    // 正常聊天不触发扫描、不弹新弹窗；仅当当前表格为空且留有带数据/不可安全还原的旧备份时，
    // 才经由 K3B 选择流程询问（还原旧备份 / 全部从空白开始 / 取消）。
    const liveChat = getChatArray_ACU();
    if (!rewriteState.rewriteUsed && hasAnyBlockingRecoveryBackup_ACU(liveChat, scopeBefore.isolationKey)) {
      const backupEligibility = evaluateRecoveryBackupRestoreEligibility_ACU(liveChat, scopeBefore.isolationKey);
      if (backupEligibility.hasAnyBackupEvidence && backupEligibility.blockedReasonCode !== 'existing_active_base') {
        const choiceResult = await runUnreadableRecoveryChoiceFlow_ACU({
          actionText,
          isolationKey: scopeBefore.isolationKey,
          scopeBefore,
          rewriteState,
          runtimeTableData: resolveRuntimeTableDataForArchiveGuard_ACU(options?.runtimeTableData),
          extraTableData: guideData,
          templateSheetDefinitions: extractTemplateSheetDefinitionsForChoice_ACU(guideData),
          showOutcomeFeedback: true,
          dialogStore,
          toastStore: toast,
        });
        if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
          return notifyScopeSwitched(choiceResult.status === 'committed' || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat));
        }
        if (choiceResult.status === 'committed') {
          return { success: true, dataWasReset: choiceResult.dataWasReset };
        }
        if (choiceResult.status === 'cancelled' || choiceResult.status === 'stopped') {
          return { success: false, dataWasReset: false };
        }
        if (choiceResult.status === 'error_fallback') {
          await dialogStore.confirm({
            title: `无法安全执行${actionText}`,
            message: `检测到当前表格为空且留有旧备份，但选择流程发生异常（${choiceResult.error}），已停止「${actionText}」且未改动原记录。\n建议：请先到「数据管理」页点击「导出原始数据帧备份」保留现场。`,
            dangerMessage: '原记录已完整保留，未执行写入。',
            confirmLabel: '知道了',
            cancelLabel: '关闭',
            confirmVariant: 'primary',
          });
          return { success: false, dataWasReset: false };
        }
      }
    }
    return { success: true, dataWasReset: false };
  }

  const validationError = 'error' in validation ? validation.error : undefined;
  const validationAffectedKeys = 'affectedSheetKeys' in validation ? validation.affectedSheetKeys : undefined;

  if (rewriteState.rewriteUsed) {
    await dialogStore.confirm({
      title: `无法安全执行${actionText}`,
      message: formatV2RecoveryNoPlanStopMessage_ACU({
        action,
        validationError,
        affectedSheetKeys: validationAffectedKeys,
        extraTableData: guideData,
        recheckFailed: true,
      }),
      dangerMessage: '本次操作已改写过一次历史并留有备份，不再重复改写；请先到「数据管理」页导出原始数据帧备份。',
      confirmLabel: '知道了',
      cancelLabel: '关闭',
      confirmVariant: 'primary',
    });
    return { success: false, dataWasReset: false };
  }

  const tryCurrentTableArchiveFallback = async (fallbackContext: {
    priorSummary?: V2RecoverySummary_ACU | null;
    fallbackError?: string;
    affectedSheetKeys?: readonly string[];
  }): Promise<TemplateRecoveryGuardResult_ACU> => {
    const archiveAttempt = await tryAutoEstablishCurrentTableArchive_ACU({
      chat: getChatArray_ACU(),
      isolationKey: scopeBefore.isolationKey,
      runtimeTableData: resolveRuntimeTableDataForArchiveGuard_ACU(options?.runtimeTableData),
      scopeBefore,
      rewriteState,
    });

    if (archiveAttempt.outcome === 'scope_switched') {
      return notifyScopeSwitched(archiveAttempt.committedToOriginalChat);
    }
    if (archiveAttempt.outcome === 'rewrite_budget_exhausted') {
      await dialogStore.confirm({
        title: `无法安全执行${actionText}`,
        message: formatV2RecoveryNoPlanStopMessage_ACU({
          action,
          summary: fallbackContext.priorSummary,
          validationError: fallbackContext.fallbackError || validationError,
          affectedSheetKeys: fallbackContext.affectedSheetKeys || validationAffectedKeys,
          extraTableData: guideData,
          recheckFailed: true,
        }),
        dangerMessage: '本次操作已改写过一次历史并留有备份，不再重复改写。',
        confirmLabel: '知道了',
        cancelLabel: '关闭',
        confirmVariant: 'primary',
      });
      return { success: false, dataWasReset: false };
    }
    if (archiveAttempt.outcome === 'blocked') {
      const runtimeForLabel = resolveRuntimeTableDataForArchiveGuard_ACU(options?.runtimeTableData);
      const mergedExtraData = {
        ...runtimeForLabel,
        ...(guideData && typeof guideData === 'object' ? guideData : {}),
      };
      const choiceResult = await runUnreadableRecoveryChoiceFlow_ACU({
        actionText,
        isolationKey: scopeBefore.isolationKey,
        scopeBefore,
        rewriteState,
        runtimeTableData: runtimeForLabel,
        extraTableData: mergedExtraData,
        templateSheetDefinitions: extractTemplateSheetDefinitionsForChoice_ACU(guideData, runtimeForLabel),
        showOutcomeFeedback: true,
        dialogStore,
        toastStore: toast,
      });
      if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
        return notifyScopeSwitched(choiceResult.status === 'committed' || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat));
      }
      if (choiceResult.status === 'committed') {
        return { success: true, dataWasReset: choiceResult.dataWasReset };
      }
      if (choiceResult.status === 'cancelled' || choiceResult.status === 'stopped') {
        return { success: false, dataWasReset: false };
      }
      // choiceResult 为 not_needed 或 error_fallback（选择流程自身抛错已记日志）：退回既有受阻提示，绝不当作成功。
      await dialogStore.confirm({
        title: `无法安全执行${actionText}`,
        message: formatCurrentTableArchiveBlockedMessage_ACU(archiveAttempt.assessment, {
          actionText,
          priorSummary: fallbackContext.priorSummary,
          fallbackError: fallbackContext.fallbackError || validationError,
          extraTableData: mergedExtraData,
        }),
        dangerMessage: '原记录已完整保留，未执行写入。',
        confirmLabel: '知道了',
        cancelLabel: '关闭',
        confirmVariant: 'primary',
      });
      return { success: false, dataWasReset: false };
    }
    if (archiveAttempt.outcome === 'committed_postcondition_failed') {
      await dialogStore.confirm({
        title: '新存档已保存，但运行时重载失败',
        message: `已以当前表格建立新存档并留有备份，但运行时重载失败：${archiveAttempt.commit.error || '未知错误'}。\n已停止「${actionText}」，请重新加载当前聊天核对数据后再试。`,
        dangerMessage: '注意：新存档已写入聊天记录并留有备份（不是未改动状态），请先重新加载聊天。',
        confirmLabel: '知道了',
        cancelLabel: '关闭',
        confirmVariant: 'primary',
      });
      return { success: false, dataWasReset: false };
    }
    if (archiveAttempt.outcome === 'commit_failed') {
      await dialogStore.confirm({
        title: '建立新存档失败',
        message: `尝试以当前表格建立新存档时保存失败：${archiveAttempt.commit.error || '未知错误'}。\n已保留当前聊天原记录且未继续「${actionText}」。`,
        dangerMessage: '原记录已完整保留，未写入损坏改动；建议先到「数据管理」页导出原始数据帧备份。',
        confirmLabel: '知道了',
        cancelLabel: '关闭',
        confirmVariant: 'primary',
      });
      return { success: false, dataWasReset: false };
    }

    // 建档成功：不弹「损坏」提示，写后重新检查；仍不通过就停止并说明，不循环重试。
    const recheck = await validateCurrentChatTableRecovery_ACU();
    if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
      return notifyScopeSwitched(true);
    }
    if (recheck.success) {
      return { success: true, dataWasReset: false };
    }
    await dialogStore.confirm({
      title: '建立新存档后重新检查未通过',
      message: formatV2RecoveryNoPlanStopMessage_ACU({
        action,
        summary: fallbackContext.priorSummary,
        validationError: 'error' in recheck ? recheck.error : undefined,
        affectedSheetKeys: 'affectedSheetKeys' in recheck ? recheck.affectedSheetKeys : undefined,
        extraTableData: guideData,
        recheckFailed: true,
      }),
      dangerMessage: '已以当前表格建立新存档并留有备份，但重新检查仍未通过，已停止重试。',
      confirmLabel: '知道了',
      cancelLabel: '关闭',
      confirmVariant: 'primary',
    });
    return { success: false, dataWasReset: false };
  };

  let summary: V2RecoverySummary_ACU | null = null;
  let prepareErrorText: string | undefined;
  try {
    summary = await prepareV2Recovery_ACU();
  } catch (error) {
    if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
      return notifyScopeSwitched(false);
    }
    prepareErrorText = error instanceof Error ? error.message : String(error || '未知错误');
  }

  if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
    return notifyScopeSwitched(false);
  }

  if (prepareErrorText !== undefined || !summary) {
    return tryCurrentTableArchiveFallback({
      fallbackError: prepareErrorText || validationError,
      affectedSheetKeys: validationAffectedKeys,
    });
  }

  if (summary.status === 'healthy') {
    const recheck = await validateCurrentChatTableRecovery_ACU();
    if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
      return notifyScopeSwitched(false);
    }
    if (recheck.success) return { success: true, dataWasReset: false };
    return tryCurrentTableArchiveFallback({
      priorSummary: summary,
      fallbackError: 'error' in recheck ? recheck.error : validationError,
      affectedSheetKeys: 'affectedSheetKeys' in recheck ? recheck.affectedSheetKeys : validationAffectedKeys,
    });
  }

  if (!summary.planId || !summary.status.startsWith('recoverable_')) {
    return tryCurrentTableArchiveFallback({
      priorSummary: summary,
      fallbackError: validationError,
      affectedSheetKeys: validationAffectedKeys,
    });
  }

  // 只剩旧备份时必须经由统一三选一流程（还原旧备份 / 全部从空白开始 / 取消），不得退化为二选一 confirm。
  if (summary.status === 'recoverable_from_recovery_backup') {
    const runtimeForLabel = resolveRuntimeTableDataForArchiveGuard_ACU(options?.runtimeTableData);
    const mergedExtraData = {
      ...runtimeForLabel,
      ...(guideData && typeof guideData === 'object' ? guideData : {}),
    };
    const choiceResult = await runUnreadableRecoveryChoiceFlow_ACU({
      actionText,
      isolationKey: scopeBefore.isolationKey,
      scopeBefore,
      rewriteState,
      runtimeTableData: runtimeForLabel,
      extraTableData: mergedExtraData,
      templateSheetDefinitions: extractTemplateSheetDefinitionsForChoice_ACU(guideData, runtimeForLabel),
      showOutcomeFeedback: true,
      dialogStore,
      toastStore: toast,
    });
    if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
      return notifyScopeSwitched(
        choiceResult.status === 'committed'
        || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat),
      );
    }
    if (choiceResult.status === 'committed') {
      return { success: true, dataWasReset: choiceResult.dataWasReset };
    }
    if (choiceResult.status === 'cancelled' || choiceResult.status === 'stopped') {
      return { success: false, dataWasReset: false };
    }
    await dialogStore.confirm({
      title: `无法安全执行${actionText}`,
      message: `检测到当前表格为空且留有旧备份，但选择流程未能继续（${choiceResult.status === 'error_fallback' ? choiceResult.error : (summary.message || '状态已变化')}），已停止「${actionText}」且未改动原记录。\n建议：请先到「数据管理」页点击「导出原始数据帧备份」保留现场。`,
      dangerMessage: '原记录已完整保留，未执行写入。',
      confirmLabel: '知道了',
      cancelLabel: '关闭',
      confirmVariant: 'primary',
    });
    return { success: false, dataWasReset: false };
  }

  const needsConfirmation = requiresUserConfirmationForInPlaceV2Recovery_ACU(summary);
  if (needsConfirmation) {
    const confirmOptions = buildInPlaceV2RecoveryConfirmDialogOptions_ACU(summary, action, guideData);
    const confirmed = await dialogStore.confirm(confirmOptions);
    if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
      return notifyScopeSwitched(false);
    }
    if (!confirmed) {
      return { success: false, dataWasReset: false };
    }
  }

  const commitOptions = buildV2RecoveryCommitOptions_ACU(summary, needsConfirmation);
  const commitResult = await commitPreparedV2Recovery_ACU(summary.planId, commitOptions);
  const savedToOriginal = commitResult.status === 'committed'
    || commitResult.status === 'committed_postcondition_failed';
  if (savedToOriginal) {
    rewriteState.rewriteUsed = true;
    rewriteState.rewriteKind = 'v2_recovery';
  }

  if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
    return notifyScopeSwitched(savedToOriginal);
  }

  if (commitResult.status === 'committed_postcondition_failed') {
    await dialogStore.confirm({
      title: '历史修复已保存，但运行时重载失败',
      message: `表格历史修复已保存到当前聊天记录，但运行时重载失败：${commitResult.error || '未知错误'}。\n已停止「${actionText}」，请重新加载当前聊天核对数据后再试。`,
      dangerMessage: '注意：修复结果已写入聊天记录（不是未改动状态），请先重新加载聊天。',
      confirmLabel: '知道了',
      cancelLabel: '关闭',
      confirmVariant: 'primary',
    });
    return { success: false, dataWasReset: false };
  }

  if (commitResult.status !== 'committed') {
    await dialogStore.confirm({
      title: '历史修复保存失败',
      message: `尝试安全修复历史时保存失败：${commitResult.error || '未知错误'}。\n已保留当前聊天原记录且未继续「${actionText}」。`,
      dangerMessage: '原记录已完整保留，未写入损坏改动；建议先到「数据管理」页导出原始数据帧备份。',
      confirmLabel: '知道了',
      cancelLabel: '关闭',
      confirmVariant: 'primary',
    });
    return { success: false, dataWasReset: false };
  }

  // 每个操作最多修复一次：修复后重新检查，仍不通过就停止，不循环。
  const recheck = await validateCurrentChatTableRecovery_ACU();
  if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
    return notifyScopeSwitched(true);
  }
  if (recheck.success) {
    return { success: true, dataWasReset: false };
  }

  await dialogStore.confirm({
    title: `修复后重新检查未通过`,
    message: formatV2RecoveryNoPlanStopMessage_ACU({
      action,
      summary,
      validationError: 'error' in recheck ? recheck.error : undefined,
      affectedSheetKeys: 'affectedSheetKeys' in recheck ? recheck.affectedSheetKeys : undefined,
      extraTableData: guideData,
      recheckFailed: true,
    }),
    dangerMessage: '已停止重试，不再重复修复；请先到「数据管理」页导出原始数据帧备份。',
    confirmLabel: '知道了',
    cancelLabel: '关闭',
    confirmVariant: 'primary',
  });
  return { success: false, dataWasReset: false };
}
