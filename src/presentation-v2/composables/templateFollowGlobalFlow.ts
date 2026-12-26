/**
 * templateFollowGlobalFlow — "跟随全局（清除聊天覆盖）"的共享 UI 流程（S1-2）。
 *
 * 三个消费口复用同一流程，避免破坏性确认/stale 重试逻辑出现第三份复制：
 * 1. 模板面板的"跟随全局"按钮（useTableTemplatePresets.followGlobalTemplate）
 * 2. 下拉星标设全局默认后的清覆盖确认（useTableTemplatePresets.selectGlobalPreset）
 * 3. 抽屉星标设全局默认后的清覆盖确认（useTablePresetManagement.setAsDefault）
 *
 * 流程：数据恢复守卫 → followGlobalTemplateForCurrentChat_ACU（单次 stale 重试）
 * → 破坏性 blockers 二次确认 → toast 反馈。模块级函数、不持 Vue 状态，
 * dialogStore/toast/signal 由调用方注入。
 */
import {
  followGlobalTemplateForCurrentChat_ACU,
} from '../../service/template/template-preset-service';
import {
  buildChatSheetGuideDataFromTemplateObj_ACU,
  getGlobalTemplateSnapshotForCurrentProfile_ACU,
} from '../../service/template/chat-scope';
import {
  createV2HistoryRewriteState_ACU,
  decoratePostRewriteFailureError_ACU,
  flushCurrentTableArchiveSuccessNotice_ACU,
} from '../../service/table/table-v2-recovery-service';
import {
  captureCurrentRecoveryScope_ACU,
  currentRecoveryScopeMatches_ACU,
  ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
  resolveTemplateCommitUnreadableChoice_ACU,
} from './useTemplateRecoveryGuard';
import { formatTemplateOperationError_ACU } from './template-operation-error';
import type { useDialogStore } from '../stores/dialog-store';
import type { useToastStore } from '../stores/toast-store';

type DialogStore = ReturnType<typeof useDialogStore>;
type ToastStore = ReturnType<typeof useToastStore>;

function isStaleRevisionConflict(result: unknown): boolean {
  return !!result
    && typeof result === 'object'
    && (result as { saved?: unknown }).saved === false
    && /^V2 stale_revision_conflict(?:\b|:)/.test(String((result as { error?: unknown }).error || ''));
}

/**
 * 执行"跟随全局"完整流程。返回 true 表示已成功跟随全局（或本就在跟随），
 * false 表示用户取消、守卫失败或提交失败（失败已 toast）。
 */
export async function runFollowGlobalTemplateFlow_ACU({
  dialogStore,
  toast,
  signal,
}: {
  dialogStore: DialogStore;
  toast: ToastStore;
  signal?: AbortSignal;
}): Promise<boolean> {
  const scopeBefore = captureCurrentRecoveryScope_ACU();
  const rewriteState = createV2HistoryRewriteState_ACU();
  const isScopeCurrent = (): boolean => currentRecoveryScopeMatches_ACU(scopeBefore);
  const globalSnapshot = getGlobalTemplateSnapshotForCurrentProfile_ACU();
  const guideData = globalSnapshot?.templateObj
    ? buildChatSheetGuideDataFromTemplateObj_ACU(globalSnapshot.templateObj, { stripSeedRows: false })
    : null;
  const recoveryGuard = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(
    guideData,
    'switch-template',
    { rewriteState },
  );
  if (!recoveryGuard.success) return false;
  if (!isScopeCurrent()) {
    toast.warning(
      rewriteState.rewriteUsed
        ? '原聊天的历史改写已保存，但期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。'
        : '操作期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。',
    );
    return false;
  }

  const applyWithSingleStaleRetry = async (destructiveChangeConfirmed: boolean): Promise<any> => {
    if (!isScopeCurrent()) {
      return {
        saved: false,
        error: rewriteState.rewriteUsed
          ? '原聊天的历史改写已保存，但期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。'
          : '操作期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。',
      };
    }
    const firstAttempt = await followGlobalTemplateForCurrentChat_ACU({ destructiveChangeConfirmed, signal, rewriteState });
    if (!isStaleRevisionConflict(firstAttempt)) return firstAttempt;
    if (signal?.aborted || !isScopeCurrent()) return firstAttempt;
    return followGlobalTemplateForCurrentChat_ACU({ destructiveChangeConfirmed, signal, rewriteState });
  };

  const runWithUnreadableChoiceRetry = async (destructiveChangeConfirmed: boolean): Promise<any> => {
    const attempt = await applyWithSingleStaleRetry(destructiveChangeConfirmed);
    if (!attempt || attempt.saved !== false) return attempt;
    const choiceOutcome = await resolveTemplateCommitUnreadableChoice_ACU({
      result: attempt,
      actionText: '跟随全局模板',
      scopeBefore,
      rewriteState,
      guideData,
      dialogStore,
      toastStore: toast,
    });
    if (choiceOutcome.retry) {
      return applyWithSingleStaleRetry(destructiveChangeConfirmed);
    }
    if (choiceOutcome.handled) {
      return { saved: false, handledByRecoveryChoiceFlow: true };
    }
    return attempt;
  };

  let result = await runWithUnreadableChoiceRetry(false);
  if (result?.handledByRecoveryChoiceFlow) return false;
  if (result && result.saved === false && Array.isArray(result.blockers) && result.blockers.length > 0) {
    const destructiveBlockers = result.blockers.filter((blocker: unknown) => (
      typeof blocker === 'string' && /删除(?:表|列).+需要显式确认/.test(blocker)
    ));
    if (destructiveBlockers.length > 0) {
      const confirmed = await dialogStore.confirm({
        title: '确认破坏性模板变更',
        message: `跟随全局模板会删除现有表或列：\n${destructiveBlockers.join('\n')}`,
        dangerMessage: '确认后将按 V2 原子提交执行。删除的数据只能通过聊天备份或 checkpoint 恢复。',
        confirmLabel: '确认删除并继续',
        cancelLabel: '取消',
        confirmVariant: 'danger',
      });
      if (!confirmed) {
        if (rewriteState.rewriteUsed) {
          toast.warning('历史已改写并留有备份，但已取消破坏性模板变更，当前聊天未跟随全局模板。', { muteable: false, durationMs: 6000 });
        }
        return false;
      }
      if (!isScopeCurrent()) {
        toast.warning(
          rewriteState.rewriteUsed
            ? '原聊天的历史改写已保存，但确认期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。'
            : '确认期间已切换聊天，已取消跟随全局模板（未写入当前聊天）。',
        );
        return false;
      }
      result = await runWithUnreadableChoiceRetry(true);
      if (result?.handledByRecoveryChoiceFlow) return false;
    }
  }

  if (!result || result.saved !== true) {
    const formatted = formatTemplateOperationError_ACU(result, '跟随全局模板失败。');
    toast.error(decoratePostRewriteFailureError_ACU(rewriteState, formatted, '跟随全局模板'));
    return false;
  }
  if (result.alreadyFollowing) {
    toast.info('当前聊天已跟随全局模板，无需清除覆盖。');
    flushCurrentTableArchiveSuccessNotice_ACU(rewriteState, notice => {
      toast.info(notice, { muteable: false, durationMs: 6000, alwaysShowContent: true });
    });
    return true;
  }
  const warning = typeof result.postCommitWarning === 'string' ? result.postCommitWarning : '';
  if (warning) {
    toast.warning(warning, { muteable: false, durationMs: 6000 });
  } else {
    toast.success('已清除聊天模板覆盖，当前聊天跟随全局模板。', { muteable: false });
  }
  flushCurrentTableArchiveSuccessNotice_ACU(rewriteState, notice => {
    toast.info(notice, { muteable: false, durationMs: 6000, alwaysShowContent: true });
  });
  return true;
}

/**
 * 星标设全局默认成功后的清覆盖确认（S1-2 成因 c）：
 * 当前聊天存在 chat_override 时询问是否清除；拒绝则保持覆盖（合法状态）。
 * 返回 true 表示已清除覆盖。
 */
export async function promptFollowGlobalAfterSetDefault_ACU({
  dialogStore,
  toast,
  signal,
  newDefaultName,
}: {
  dialogStore: DialogStore;
  toast: ToastStore;
  signal?: AbortSignal;
  newDefaultName: string;
}): Promise<boolean> {
  const scopeBefore = captureCurrentRecoveryScope_ACU();
  const confirmed = await dialogStore.confirm({
    title: '清除当前聊天的模板覆盖？',
    message: `「${newDefaultName || '默认预设'}」已设为全局默认，但当前聊天正在使用聊天级模板覆盖，新的全局默认不会在本聊天生效。\n是否清除覆盖，让当前聊天跟随全局模板？`,
    confirmLabel: '清除覆盖并跟随全局',
    cancelLabel: '保留聊天覆盖',
  });
  if (!confirmed) return false;
  if (!currentRecoveryScopeMatches_ACU(scopeBefore)) {
    toast.warning('确认期间已切换聊天，已取消清除模板覆盖。');
    return false;
  }
  return runFollowGlobalTemplateFlow_ACU({ dialogStore, toast, signal });
}
