import type { V2HistoryBlockDetail_ACU } from '../../service/table/storage-frame-v2-persist';
import {
  decoratePostRewriteFailureError_ACU,
  type V2HistoryRewriteState_ACU,
} from '../../service/table/table-v2-recovery-service';

export type TemplateOperationErrorWithBlock = Error & {
  historyBlock?: V2HistoryBlockDetail_ACU;
  rewriteState?: V2HistoryRewriteState_ACU;
  actionLabel?: string;
};

export function createTemplateOperationError_ACU(
  result: unknown,
  fallbackMessage: string,
  options?: {
    rewriteState?: V2HistoryRewriteState_ACU | null;
    actionLabel?: string;
  },
): TemplateOperationErrorWithBlock {
  const errorText = result && typeof result === 'object'
    && typeof (result as { error?: unknown }).error === 'string'
    && (result as { error: string }).error
    ? (result as { error: string }).error
    : fallbackMessage;
  const err: TemplateOperationErrorWithBlock = new Error(errorText);
  if (result && typeof result === 'object') {
    const block = (result as { historyBlock?: unknown }).historyBlock;
    if (block && typeof block === 'object') {
      err.historyBlock = block as V2HistoryBlockDetail_ACU;
    }
  }
  if (options?.rewriteState) {
    err.rewriteState = { ...options.rewriteState };
  }
  if (options?.actionLabel) {
    err.actionLabel = options.actionLabel;
  }
  return err;
}

function formatHistoryBlockSegments_ACU(detail: V2HistoryBlockDetail_ACU): string {
  const tableLabel = detail.sheetName && detail.sheetKey
    ? `表「${detail.sheetName}」（${detail.sheetKey}）`
    : (detail.sheetName ? `表「${detail.sheetName}」` : (detail.sheetKey ? `表 ${detail.sheetKey}` : ''));
  const floorLabel = detail.aiFloor !== undefined && detail.messageIndex !== undefined
    ? `第 ${detail.aiFloor} AI楼层（消息 #${detail.messageIndex}）`
    : (detail.messageIndex !== undefined
      ? `消息 #${detail.messageIndex}`
      : (detail.aiFloor !== undefined ? `第 ${detail.aiFloor} AI楼层` : ''));
  const defaultReason = detail.code === 'reveal_source_missing'
    ? '历史记录表明该表曾存在，但无法定位可信恢复来源'
    : (detail.code === 'reveal_source_indeterminate'
      ? '历史表的可信恢复来源不可用'
      : '历史记录状态不完整或无法验证');
  const reason = (detail.reason || defaultReason).replace(/[。.]$/, '');
  const segments = [tableLabel, floorLabel, `原因：${reason}`].filter(Boolean);
  return segments.join('，');
}

export function formatHistoryBlockError_ACU(detail: V2HistoryBlockDetail_ACU): string {
  return `切换模板受阻，已停止且未写入：${formatHistoryBlockSegments_ACU(detail)}。`;
}

function resolvePostRewriteState_ACU(
  errorOrResult: unknown,
  text: string,
): V2HistoryRewriteState_ACU | null {
  if (errorOrResult && typeof errorOrResult === 'object' && 'rewriteState' in errorOrResult) {
    const candidate = (errorOrResult as { rewriteState?: unknown }).rewriteState;
    if (candidate && typeof candidate === 'object' && (candidate as { rewriteUsed?: unknown }).rewriteUsed === true) {
      return candidate as V2HistoryRewriteState_ACU;
    }
  }
  if (text.includes('历史已以当前表格建立新存档')) {
    return { rewriteUsed: true, rewriteKind: 'current_table_archive' };
  }
  if (text.includes('历史已改写') || text.includes('新存档已保存') || text.includes('历史修复已保存')) {
    return { rewriteUsed: true, rewriteKind: 'v2_recovery' };
  }
  return null;
}

/**
 * 统一格式化模板操作失败结果或异常：
 * 仅消费已透传的结构化 `historyBlock`，不做英文错误串正则解析；
 * 若换模板前已改写历史，则复用 `decoratePostRewriteFailureError_ACU` 如实说明已改写并留有备份，
 * 保留表名、楼层和原因，不再声称“未写入”；未改写时保持既有文案不变；
 * 同时保留 `V2 stale_revision_conflict` 的刷新重试提示。
 */
export function formatTemplateOperationError_ACU(
  errorOrResult: unknown,
  fallbackMessage = '操作失败。',
): string {
  const text = errorOrResult instanceof Error
    ? errorOrResult.message
    : (errorOrResult && typeof errorOrResult === 'object' && typeof (errorOrResult as { error?: unknown }).error === 'string' && (errorOrResult as { error: string }).error
      ? (errorOrResult as { error: string }).error
      : (typeof errorOrResult === 'string' && errorOrResult ? errorOrResult : fallbackMessage));
  const structuredBlock = errorOrResult && typeof errorOrResult === 'object' && 'historyBlock' in errorOrResult
    ? (errorOrResult as { historyBlock?: unknown }).historyBlock
    : undefined;
  if (structuredBlock && typeof structuredBlock === 'object') {
    const postRewriteState = resolvePostRewriteState_ACU(errorOrResult, text);
    if (postRewriteState?.rewriteUsed) {
      const actionLabel = errorOrResult && typeof errorOrResult === 'object'
        && typeof (errorOrResult as { actionLabel?: unknown }).actionLabel === 'string'
        && (errorOrResult as { actionLabel: string }).actionLabel
        ? (errorOrResult as { actionLabel: string }).actionLabel
        : '模板切换';
      const detailText = `切换模板受阻：${formatHistoryBlockSegments_ACU(structuredBlock as V2HistoryBlockDetail_ACU)}。`;
      return decoratePostRewriteFailureError_ACU(postRewriteState, detailText, actionLabel);
    }
    return formatHistoryBlockError_ACU(structuredBlock as V2HistoryBlockDetail_ACU);
  }
  if (/^V2 stale_revision_conflict(?:\b|:)/.test(text)) {
    return '表格状态在提交时已更新；系统重新读取后仍无法完成切换。请刷新当前聊天后重试。';
  }
  return text;
}
