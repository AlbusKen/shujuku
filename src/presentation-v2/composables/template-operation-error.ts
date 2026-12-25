import type { V2HistoryBlockDetail_ACU } from '../../service/table/storage-frame-v2-persist';

export type TemplateOperationErrorWithBlock = Error & {
  historyBlock?: V2HistoryBlockDetail_ACU;
};

export function createTemplateOperationError_ACU(
  result: unknown,
  fallbackMessage: string,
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
  return err;
}

export function formatHistoryBlockError_ACU(detail: V2HistoryBlockDetail_ACU): string {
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
  return `切换模板受阻，已停止且未写入：${segments.join('，')}。`;
}

/**
 * 统一格式化模板操作失败结果或异常：
 * 仅消费已透传的结构化 `historyBlock`，不做英文错误串正则解析；
 * 同时保留 `V2 stale_revision_conflict` 的刷新重试提示。
 */
export function formatTemplateOperationError_ACU(
  errorOrResult: unknown,
  fallbackMessage = '操作失败。',
): string {
  const structuredBlock = errorOrResult && typeof errorOrResult === 'object' && 'historyBlock' in errorOrResult
    ? (errorOrResult as { historyBlock?: unknown }).historyBlock
    : undefined;
  if (structuredBlock && typeof structuredBlock === 'object') {
    return formatHistoryBlockError_ACU(structuredBlock as V2HistoryBlockDetail_ACU);
  }
  const text = errorOrResult instanceof Error
    ? errorOrResult.message
    : (errorOrResult && typeof errorOrResult === 'object' && typeof (errorOrResult as { error?: unknown }).error === 'string' && (errorOrResult as { error: string }).error
      ? (errorOrResult as { error: string }).error
      : (typeof errorOrResult === 'string' && errorOrResult ? errorOrResult : fallbackMessage));
  if (/^V2 stale_revision_conflict(?:\b|:)/.test(text)) {
    return '表格状态在提交时已更新；系统重新读取后仍无法完成切换。请刷新当前聊天后重试。';
  }
  return text;
}
