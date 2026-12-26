/**
 * K3B / K3C 共用「读不出时的选择」界面流程（仅界面层弹窗，服务层只返回结构化结果）。
 *
 * 复用范围：
 * - 换模板、跟随全局、保存模板、恢复归档、可视化编辑器保存（操作前守卫 + 提交时 historyBlock）
 * - 手动填表、增量重填、手动追平（通过服务层回调注入）
 * - K3C 加载聊天全部读不出提示处直接调用 `runUnreadableRecoveryChoiceFlow_ACU`
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import {
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../../service/runtime/chat-operation-scope';
import {
  currentJsonTableData_ACU,
  getCurrentIsolationKey_ACU,
} from '../../service/runtime/state-manager';
import type { V2HistoryRewriteState_ACU } from '../../service/table/table-v2-recovery-service';
import type { V2HistoryBlockDetail_ACU } from '../../service/table/storage-frame-v2-persist';
import type {
  V2UnreadableRecoveryChoicePlan_ACU,
  V2UnreadableRecoverySelection_ACU,
  V2UnreadableSheetChoiceItem_ACU,
} from '../../service/table/v2-partial-recovery-scan';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { logError_ACU } from '../../shared/utils';
import { useDialogStore, type ChoiceDialogOptions } from '../stores/dialog-store';
import { useToastStore } from '../stores/toast-store';

type ChoiceDialogAction<T extends string> = ChoiceDialogOptions<T>['actions'][number];

export interface RunUnreadableRecoveryChoiceFlowOptions_ACU {
  actionText: string;
  isolationKey?: string;
  scopeBefore: ChatOperationScopeSnapshot_ACU;
  rewriteState: V2HistoryRewriteState_ACU;
  runtimeTableData?: TableDataObject_ACU | null;
  extraTableData?: Record<string, any> | null;
  templateSheetDefinitions?: Record<string, Sheet_ACU> | null;
  historyBlock?: V2HistoryBlockDetail_ACU | null;
  /** 可选：调用方预先算好的选择计划。 */
  precomputedPlan?: V2UnreadableRecoveryChoicePlan_ACU | null;
  /** 是否直接通过 dialog/toast 反馈结果（默认 true）。 */
  showOutcomeFeedback?: boolean;
  /** 可选：任务手动停止信号；已停止时不得再弹窗或提交尚未提交的历史改写。 */
  abortSignal?: AbortSignal;
  /** 可选：附加停止判据（如手动填表的全局停止标志）；返回 true 时不得再提交历史改写。 */
  shouldAbortBeforeCommit?: () => boolean;
  dialogStore?: ReturnType<typeof useDialogStore>;
  toastStore?: ReturnType<typeof useToastStore>;
}

export type UnreadableRecoveryChoiceFlowStoppedOutcome_ACU =
  | 'aborted'
  | 'stale_changed'
  | 'scope_switched'
  | 'rewrite_budget_exhausted'
  | 'invalid_selection'
  | 'commit_failed'
  | 'committed_postcondition_failed'
  | 'post_recheck_failed';

export type RunUnreadableRecoveryChoiceFlowResult_ACU =
  | { status: 'not_needed' }
  | {
    status: 'committed';
    rewriteKind: NonNullable<V2HistoryRewriteState_ACU['rewriteKind']>;
    dataWasReset: boolean;
    notice?: string;
  }
  | { status: 'cancelled' }
  | {
    status: 'stopped';
    outcome: UnreadableRecoveryChoiceFlowStoppedOutcome_ACU;
    committedToOriginalChat: boolean;
    error: string;
  }
  | { status: 'error_fallback'; error: string };

export function extractTemplateSheetDefinitionsForChoice_ACU(
  ...sources: Array<Record<string, any> | null | undefined>
): Record<string, Sheet_ACU> | undefined {
  const merged: Record<string, Sheet_ACU> = {};
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (!key.startsWith('sheet_') || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      if (Array.isArray((value as Sheet_ACU).content) && Array.isArray((value as Sheet_ACU).content[0]) && (value as Sheet_ACU).content[0].length > 0) {
        merged[key] = value as Sheet_ACU;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function isEvidenceOnlyHistoryBlockLike_ACU(
  detail: V2HistoryBlockDetail_ACU | null | undefined,
): boolean {
  if (!detail) return false;
  if (detail.code === 'reveal_source_missing' || detail.code === 'reveal_source_indeterminate') {
    return true;
  }
  return detail.code === 'history_indeterminate' && detail.indeterminateScope === 'before_root_target_corrupt';
}

function buildPerSheetChoiceDialogPayload_ACU(
  plan: V2UnreadableRecoveryChoicePlan_ACU,
  item: V2UnreadableSheetChoiceItem_ACU,
  index: number,
  total: number,
): {
  title: string;
  message: string;
  badge?: string;
  actions: ChoiceDialogAction<'use_last_usable' | 'start_empty' | 'blank_start_all'>[];
} {
  const hiddenTag = item.isHidden ? '（隐藏表）' : '';
  const isEvidenceItem = plan.evidenceSheet?.sheetKey === item.sheetKey;
  const title = isEvidenceItem
    ? `历史记录表明「${item.sheetName}」曾经存在`
    : `部分表格读不出：处理「${item.sheetName}」`;
  const lines: string[] = [];

  if (!plan.canGuaranteeOtherSheetsIntact) {
    lines.push(`执行「${plan.actionText}」时检测到无法判断归属表的损坏记录，无法判断影响哪些表，不能保证其他未列出的表不受影响。`);
    for (const detail of plan.unattributableDetails) {
      lines.push(`- ${detail.floorLabel}：${detail.reason}`);
    }
  } else {
    lines.push(`执行「${plan.actionText}」时，其余可读出的表、填表进度和隐藏表都会照常保留到新存档，原记录会留存备份。`);
  }

  lines.push(`当前处理表格：「${item.sheetName}」${hiddenTag}`);
  if (item.damagedFloors.length > 0) {
    for (const floor of item.damagedFloors) {
      lines.push(`损坏位置：${floor.floorLabel}（${floor.reason}）`);
    }
  } else {
    lines.push('损坏位置：无法定位楼层');
  }

  if (item.hasTrustedData) {
    if (typeof item.missingFromAiFloor === 'number' && item.missingFromAiFloor > 0) {
      lines.push(`选择「使用最后可用内容」会保留该表最后可读出的数据，从第 ${item.missingFromAiFloor} 条 AI 回复起会缺内容。`);
    } else {
      lines.push('选择「使用最后可用内容」会保留该表最后可读出的数据，损坏之后的内容会缺失。');
    }
  } else if (isEvidenceItem) {
    lines.push('历史记录表明这张表曾经存在，但找不到可信旧数据，系统不会自动把它当成新空表。');
  } else {
    lines.push('这张表没有可用的历史内容。');
  }

  if (item.cannotStartEmptyReason) {
    lines.push(`说明：${item.cannotStartEmptyReason}（不会编造列结构）。`);
  }
  if (total > 1) {
    lines.push(`共有 ${total} 张受影响表需要逐一选择，任一步点「取消」都不会写入任何数据。`);
  } else {
    lines.push('取消本次操作不会写入任何数据。');
  }

  const actions: ChoiceDialogAction<'use_last_usable' | 'start_empty' | 'blank_start_all'>[] = [];
  if (item.availableChoices.includes('use_last_usable')) {
    actions.push({ value: 'use_last_usable', label: '使用最后可用内容', variant: 'primary' });
  }
  if (item.availableChoices.includes('start_empty')) {
    actions.push({
      value: 'start_empty',
      label: '该表从空表开始',
      ...(actions.length === 0 ? { variant: 'primary' as const } : {}),
    });
  }
  if (plan.availableActions.includes('blank_start_all')) {
    actions.push({ value: 'blank_start_all', label: '全部从空白开始', variant: 'danger' });
  }

  return {
    title,
    message: lines.join('\n'),
    ...(total > 1 ? { badge: `第 ${index + 1}/${total} 张受影响表` } : {}),
    actions,
  };
}

async function promptSelectionForPlan_ACU(
  plan: V2UnreadableRecoveryChoicePlan_ACU,
  dialogStore: ReturnType<typeof useDialogStore>,
  scopeBefore: ChatOperationScopeSnapshot_ACU,
): Promise<V2UnreadableRecoverySelection_ACU | 'scope_switched'> {
  // 情形 2：与界面不一致或兼容归并覆盖过不同内容
  if (plan.scenario === 'runtime_or_merge_mismatch') {
    const picked = await dialogStore.choose<'adopt_readable'>({
      title: '聊天记录与当前界面表格不一致',
      message: plan.summaryMessage,
      actions: [
        { value: 'adopt_readable', label: '采用聊天记录中可读的内容', variant: 'primary' },
      ],
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    return picked === 'adopt_readable' ? { kind: 'adopt_readable' } : { kind: 'cancel' };
  }

  // 情形 3：只剩带数据的旧备份
  if (plan.scenario === 'only_recovery_backup') {
    const actions: ChoiceDialogAction<'restore_backup' | 'blank_start_all'>[] = [];
    if (plan.availableActions.includes('restore_backup')) {
      actions.push({ value: 'restore_backup', label: '还原旧备份', variant: 'primary' });
    }
    if (plan.availableActions.includes('blank_start_all')) {
      actions.push({
        value: 'blank_start_all',
        label: '全部从空白开始',
        ...(actions.length === 0 ? { variant: 'danger' as const } : {}),
      });
    }
    const picked = await dialogStore.choose<'restore_backup' | 'blank_start_all'>({
      title: '当前表格为空，检测到旧备份',
      message: plan.summaryMessage,
      actions,
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    if (picked === 'restore_backup') return { kind: 'restore_backup' };
    if (picked === 'blank_start_all') return { kind: 'blank_start_all' };
    return { kind: 'cancel' };
  }

  // 情形 4：全部读不出且无可用旧备份
  if (plan.scenario === 'none_readable') {
    const picked = await dialogStore.choose<'blank_start_all'>({
      title: '无法从聊天记录读出当前表格',
      message: plan.summaryMessage,
      actions: [
        { value: 'blank_start_all', label: '全部从空白开始', variant: 'danger' },
      ],
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    return picked === 'blank_start_all' ? { kind: 'blank_start_all' } : { kind: 'cancel' };
  }

  // 情形 5（单张曾存在表且无其他读不出表且有真实表头）
  if (
    plan.scenario === 'evidence_only_sheet'
    && plan.evidenceSheet
    && plan.unreadableSheets.length === 1
    && plan.availableActions.includes('start_empty')
  ) {
    const picked = await dialogStore.choose<'start_empty'>({
      title: `历史记录表明「${plan.evidenceSheet.sheetName}」曾经存在`,
      message: plan.summaryMessage,
      actions: [
        { value: 'start_empty', label: '该表从空表开始', variant: 'primary' },
      ],
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    return picked === 'start_empty' ? { kind: 'start_empty_evidence_sheet' } : { kind: 'cancel' };
  }

  // 情形 1（部分表读不出）或情形 5（与其它读不出表共存 / 缺少真实表头）
  if (plan.unreadableSheets.length === 0) {
    const actions: ChoiceDialogAction<'blank_start_all'>[] = plan.availableActions.includes('blank_start_all')
      ? [{ value: 'blank_start_all', label: '全部从空白开始', variant: 'danger' }]
      : [];
    const picked = await dialogStore.choose<'blank_start_all'>({
      title: '检测到无法归属的损坏记录',
      message: plan.summaryMessage,
      actions,
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    return picked === 'blank_start_all' ? { kind: 'blank_start_all' } : { kind: 'cancel' };
  }

  const sheetDecisions: Record<string, 'use_last_usable' | 'start_empty'> = {};
  for (let i = 0; i < plan.unreadableSheets.length; i += 1) {
    const item = plan.unreadableSheets[i];
    const payload = buildPerSheetChoiceDialogPayload_ACU(plan, item, i, plan.unreadableSheets.length);
    const picked = await dialogStore.choose<'use_last_usable' | 'start_empty' | 'blank_start_all'>({
      title: payload.title,
      message: payload.message,
      ...(payload.badge ? { badge: { label: payload.badge, variant: 'warning' as const } } : {}),
      actions: payload.actions,
      cancelLabel: '取消',
    });
    if (!chatOperationScopeMatches_ACU(scopeBefore)) return 'scope_switched';
    if (!picked) {
      return { kind: 'cancel' };
    }
    if (picked === 'blank_start_all') {
      return { kind: 'blank_start_all' };
    }
    sheetDecisions[item.sheetKey] = picked;
  }
  return { kind: 'resolve_sheets', sheetDecisions };
}

async function presentStoppedOutcomeFeedback_ACU(options: {
  outcome: UnreadableRecoveryChoiceFlowStoppedOutcome_ACU;
  committedToOriginalChat: boolean;
  error: string;
  actionText: string;
  dialogStore: ReturnType<typeof useDialogStore>;
  toastStore: ReturnType<typeof useToastStore>;
}): Promise<void> {
  const { outcome, committedToOriginalChat, error, actionText, dialogStore, toastStore } = options;
  if (outcome === 'scope_switched') {
    toastStore.warning(error, { muteable: false, durationMs: 6000 });
    return;
  }
  if (outcome === 'stale_changed') {
    await dialogStore.alert({
      title: '聊天记录已变化，未写入数据',
      message: `${error}\n本次未写入任何数据，请重新发起「${actionText}」。`,
      confirmLabel: '知道了',
    });
    return;
  }
  if (outcome === 'committed_postcondition_failed') {
    await dialogStore.alert({
      title: '处理结果已保存，但运行时重载失败',
      message: `${error}\n已停止继续「${actionText}」，请重新加载当前聊天核对数据后再试。`,
      dangerMessage: '注意：选择结果已写入聊天记录并留有备份（并非未改动状态），请先重新加载当前聊天。',
      confirmLabel: '知道了',
    });
    return;
  }
  if (outcome === 'post_recheck_failed') {
    await dialogStore.alert({
      title: '处理结果已保存，但写后检查未通过',
      message: `${error}\n已停止继续「${actionText}」，不再重复改写。`,
      dangerMessage: '注意：选择结果已写入聊天记录并留有备份（并非未改动状态），建议先到「数据管理」页导出原始数据帧备份。',
      confirmLabel: '知道了',
    });
    return;
  }
  if (outcome === 'commit_failed') {
    await dialogStore.alert({
      title: '保存失败，已恢复原聊天记录',
      message: `${error}\n未写入改动，已停止「${actionText}」。`,
      dangerMessage: '原记录已完整保留；建议先到「数据管理」页导出原始数据帧备份。',
      confirmLabel: '知道了',
    });
    return;
  }
  await dialogStore.alert({
    title: committedToOriginalChat ? '历史已改写，无法继续重复改写' : `无法继续「${actionText}」`,
    message: error,
    confirmLabel: '知道了',
  });
}

/**
 * K3B / K3C 共用「读不出时的选择」完整界面执行器：
 * 1. 只读扫描并生成当前情形可用选项（返回 null 时返回 not_needed）；
 * 2. 使用 dialogStore.choose 展示普通用户可读文案，多表逐张选择，任一步取消则零写入；
 * 3. 调用 executeUnreadableRecoveryChoice_ACU 安全写入并按共享 rewriteState 计数；
 * 4. 对 stale_changed / scope_switched / commit_failed / committed_postcondition_failed / post_recheck_failed 分别如实提示是否已写入；
 * 5. 选择流程自身抛错时记录日志并返回 error_fallback，由调用方退回既有受阻提示，绝不当作成功。
 */
export async function runUnreadableRecoveryChoiceFlow_ACU(
  options: RunUnreadableRecoveryChoiceFlowOptions_ACU,
): Promise<RunUnreadableRecoveryChoiceFlowResult_ACU> {
  const dialogStore = options.dialogStore ?? useDialogStore();
  const toastStore = options.toastStore ?? useToastStore();
  const showFeedback = options.showOutcomeFeedback !== false;
  const isolationKey = options.isolationKey ?? options.scopeBefore.isolationKey ?? getCurrentIsolationKey_ACU();
  const runtimeTableData = options.runtimeTableData !== undefined
    ? options.runtimeTableData
    : ((currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object' && !Array.isArray(currentJsonTableData_ACU))
      ? (currentJsonTableData_ACU as TableDataObject_ACU)
      : null);

  const isAborted = (): boolean => Boolean(options.abortSignal?.aborted || options.shouldAbortBeforeCommit?.());

  if (isAborted()) {
    return {
      status: 'stopped',
      outcome: 'aborted',
      committedToOriginalChat: false,
      error: `已停止「${options.actionText}」，未写入任何数据。`,
    };
  }

  if (options.rewriteState.rewriteUsed) {
    const error = '本次操作已改写过一次历史，不再重复改写。';
    if (showFeedback) {
      await presentStoppedOutcomeFeedback_ACU({
        outcome: 'rewrite_budget_exhausted',
        committedToOriginalChat: true,
        error,
        actionText: options.actionText,
        dialogStore,
        toastStore,
      });
    }
    return { status: 'stopped', outcome: 'rewrite_budget_exhausted', committedToOriginalChat: true, error };
  }

  let feedbackAttempted = false;
  try {
    // 动态导入：既遵循界面层 -> 服务层单向依赖，又确保局部 mock replay 的单测不会被未用到的导出阻断，异常走 error_fallback。
    const scanMod = await import('../../service/table/v2-partial-recovery-scan');
    if (typeof scanMod.prepareUnreadableRecoveryChoices_ACU !== 'function'
      || typeof scanMod.executeUnreadableRecoveryChoice_ACU !== 'function') {
      throw new Error('读不出恢复选择服务不可用');
    }

    const plan = options.precomputedPlan !== undefined
      ? options.precomputedPlan
      : await scanMod.prepareUnreadableRecoveryChoices_ACU({
        chat: getChatArray_ACU(),
        isolationKey,
        actionText: options.actionText,
        runtimeTableData,
        extraTableData: options.extraTableData,
        templateSheetDefinitions: options.templateSheetDefinitions,
        historyBlock: options.historyBlock,
      });

    if (!chatOperationScopeMatches_ACU(options.scopeBefore)) {
      const error = `操作期间已切换聊天，已取消「${options.actionText}」（未写入当前聊天）。`;
      if (showFeedback) {
        toastStore.warning(error, { muteable: false, durationMs: 6000 });
      }
      return { status: 'stopped', outcome: 'scope_switched', committedToOriginalChat: false, error };
    }

    if (!plan) {
      return { status: 'not_needed' };
    }

    if (isAborted()) {
      return {
        status: 'stopped',
        outcome: 'aborted',
        committedToOriginalChat: false,
        error: `已停止「${options.actionText}」，未写入任何数据。`,
      };
    }

    const selection = await promptSelectionForPlan_ACU(plan, dialogStore, options.scopeBefore);
    if (isAborted()) {
      return {
        status: 'stopped',
        outcome: 'aborted',
        committedToOriginalChat: false,
        error: `已停止「${options.actionText}」，未写入任何数据。`,
      };
    }
    if (selection === 'scope_switched') {
      const error = `等待选择期间已切换聊天，已取消「${options.actionText}」（未写入当前聊天）。`;
      if (showFeedback) {
        toastStore.warning(error, { muteable: false, durationMs: 6000 });
      }
      return { status: 'stopped', outcome: 'scope_switched', committedToOriginalChat: false, error };
    }
    if (selection.kind === 'cancel') {
      return { status: 'cancelled' };
    }

    if (isAborted()) {
      return {
        status: 'stopped',
        outcome: 'aborted',
        committedToOriginalChat: false,
        error: `已停止「${options.actionText}」，未写入任何数据。`,
      };
    }

    const execResult = await scanMod.executeUnreadableRecoveryChoice_ACU(plan, selection, {
      rewriteState: options.rewriteState,
      extraTableData: options.extraTableData,
    });

    if (execResult.outcome === 'cancelled') {
      return { status: 'cancelled' };
    }
    if (execResult.outcome === 'committed') {
      return {
        status: 'committed',
        rewriteKind: execResult.rewriteKind,
        dataWasReset: execResult.dataWasReset,
        ...(execResult.notice ? { notice: execResult.notice } : {}),
      };
    }

    const committedToOriginalChat = execResult.outcome === 'scope_switched'
      ? execResult.committedToOriginalChat
      : (execResult.outcome === 'committed_postcondition_failed'
        || execResult.outcome === 'post_recheck_failed'
        || execResult.outcome === 'rewrite_budget_exhausted');
    if (showFeedback) {
      feedbackAttempted = true;
      await presentStoppedOutcomeFeedback_ACU({
        outcome: execResult.outcome,
        committedToOriginalChat,
        error: execResult.error,
        actionText: options.actionText,
        dialogStore,
        toastStore,
      });
    }
    return {
      status: 'stopped',
      outcome: execResult.outcome,
      committedToOriginalChat,
      error: execResult.error,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || '未知错误');
    if (options.rewriteState.rewriteUsed) {
      logError_ACU('[K3B] 读不出恢复选择在历史已保存后发生异常:', error);
      const committedError = `选择结果已保存到聊天记录并留有备份，但后续处理发生异常（${message}）。已停止「${options.actionText}」，请重新加载当前聊天核对数据后再试。`;
      if (showFeedback) {
        try {
          if (!chatOperationScopeMatches_ACU(options.scopeBefore)) {
            toastStore.warning(
              `原聊天的处理结果已保存，但期间已切换聊天或发生异常，已停止「${options.actionText}」（未写入当前聊天）。`,
              { muteable: false, durationMs: 6000 },
            );
          } else if (feedbackAttempted) {
            toastStore.error(committedError, { muteable: false, durationMs: 6000 });
          } else {
            await presentStoppedOutcomeFeedback_ACU({
              outcome: 'committed_postcondition_failed',
              committedToOriginalChat: true,
              error: committedError,
              actionText: options.actionText,
              dialogStore,
              toastStore,
            });
          }
        } catch (feedbackError) {
          logError_ACU('[K3B] 已保存后异常反馈展示失败:', feedbackError);
        }
      }
      return {
        status: 'stopped',
        outcome: 'committed_postcondition_failed',
        committedToOriginalChat: true,
        error: committedError,
      };
    }
    logError_ACU('[K3B] 读不出恢复选择流程异常，退回既有受阻提示:', error);
    return { status: 'error_fallback', error: message };
  }
}

/**
 * 换模板 / 保存模板 / 跟随全局提交受阻（第二道检查）共用处理：
 * 服务层只返回结构化受阻信息（historyBlock / currentTableArchiveAssessment / unreadableChoiceNeeded），
 * 界面层通过本函数弹出同一套选择流程并共用同一个 rewriteState 预算。
 */
export async function resolveTemplateCommitUnreadableChoice_ACU(options: {
  result: any;
  actionText: string;
  scopeBefore: ChatOperationScopeSnapshot_ACU;
  rewriteState: V2HistoryRewriteState_ACU;
  guideData?: Record<string, any> | null;
  runtimeTableData?: TableDataObject_ACU | null;
  dialogStore?: ReturnType<typeof useDialogStore>;
  toastStore?: ReturnType<typeof useToastStore>;
}): Promise<{ retry: true; handled: false } | { retry: false; handled: boolean }> {
  const { result, actionText, scopeBefore, rewriteState } = options;
  if (!result || typeof result !== 'object' || result.saved !== false) {
    return { retry: false, handled: false };
  }
  if (rewriteState.rewriteUsed) {
    return { retry: false, handled: false };
  }
  if (!chatOperationScopeMatches_ACU(scopeBefore)) {
    return { retry: false, handled: false };
  }
  const historyBlock = (result as { historyBlock?: V2HistoryBlockDetail_ACU }).historyBlock ?? null;
  const hasBlockedArchive = Boolean(
    (result as { currentTableArchiveAssessment?: unknown }).currentTableArchiveAssessment
    || (result as { unreadableChoiceNeeded?: unknown }).unreadableChoiceNeeded === true,
  );
  const needsChoice = Boolean(
    isEvidenceOnlyHistoryBlockLike_ACU(historyBlock)
    || hasBlockedArchive
    || (historyBlock && historyBlock.code === 'history_indeterminate'),
  );
  if (!needsChoice) {
    return { retry: false, handled: false };
  }

  const templateSheetDefinitions = extractTemplateSheetDefinitionsForChoice_ACU(
    options.guideData,
    (result as { templateSheetDefinitions?: Record<string, any> }).templateSheetDefinitions,
  );

  const flowResult = await runUnreadableRecoveryChoiceFlow_ACU({
    actionText,
    isolationKey: scopeBefore.isolationKey,
    scopeBefore,
    rewriteState,
    runtimeTableData: options.runtimeTableData,
    extraTableData: options.guideData,
    templateSheetDefinitions,
    historyBlock,
    showOutcomeFeedback: true,
    dialogStore: options.dialogStore,
    toastStore: options.toastStore,
  });

  if (flowResult.status === 'committed') {
    return { retry: true, handled: false };
  }
  if (flowResult.status === 'cancelled' || flowResult.status === 'stopped') {
    return { retry: false, handled: true };
  }
  return { retry: false, handled: false };
}
