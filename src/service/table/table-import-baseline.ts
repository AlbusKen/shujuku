import type {
  TableCheckpointScheduleSummaryV2_ACU, TableDataReplaceOperationV2_ACU, TableMutationSourceV2_ACU, TableStorageFrameV2_ACU,
} from './storage-frame-v2-types';
import { getLatestFrameSheetCheckpoint_ACU } from './storage-frame-v2-sheet-events';

export function isJsonImportReplacement_ACU(source: TableMutationSourceV2_ACU, operation: TableDataReplaceOperationV2_ACU): boolean {
  return source === 'import' && operation.reason === 'import';
}

function validBaselineFloor_ACU(value: unknown, messageAiFloor: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= messageAiFloor ? value : 0;
}

/** 只对确认为 introduction 的新键调用。首次建表、已有进度、从更早楼层重填的表不再起算。 */
export function introductionBaselineAiFloor_ACU(
  aiFloor: number,
  messageIndex: number,
  rootMessageIndex: number | undefined,
  progress?: TableCheckpointScheduleSummaryV2_ACU,
): number {
  const existing = validBaselineFloor_ACU(progress?.lastImportBaselineAiFloor, aiFloor);
  if (existing || progress?.lastFilledAiFloor) return existing;
  // 首批表已在完整存档中，不走新键引入。时间线在存档之后生效，即使两者在同一条消息。
  return rootMessageIndex !== undefined && messageIndex >= rootMessageIndex ? aiFloor : 0;
}

/** 导入、加入基线都不是填表完成事件；旧恢复帧仅凭明确的 checkpoint_fallback 记录识别。 */
export function getV2ImportBaselineAiFloor_ACU(
  frame: TableStorageFrameV2_ACU | undefined,
  sheetKey: string,
  messageAiFloor: number,
): number {
  if (!frame || !sheetKey.startsWith('sheet_')) return 0;
  const checkpoint = frame.checkpoint;
  const summary = checkpoint?.scheduleSummary?.[sheetKey];
  const sheetCheckpoint = getLatestFrameSheetCheckpoint_ACU(frame, sheetKey);
  const persistedFloor = Math.max(
    // 完整存档同值时由回放身份提供加入层；旧存档没有标记，仍按导入起点处理。
    summary?.introductionFloor === summary?.lastImportBaselineAiFloor ? 0
      : validBaselineFloor_ACU(summary?.lastImportBaselineAiFloor, messageAiFloor),
    // 单表结构快照可能沿用旧加入层，不能据此认定导入；加入层由回放按表身份和填写记录判定。
    sheetCheckpoint?.reason === 'import'
      ? validBaselineFloor_ACU(sheetCheckpoint.scheduleSummary?.lastImportBaselineAiFloor, messageAiFloor)
      : 0,
  );
  const hasImportCheckpoint = checkpoint?.kind === 'full' && checkpoint.reason === 'import'
    && Boolean(checkpoint.data?.[sheetKey]);
  const imported = frame.logEntries?.some(entry => entry.operations?.some(operation =>
    operation.kind === 'data_replace' && Boolean(operation.data?.[sheetKey])
    && (isJsonImportReplacement_ACU(entry.source, operation)
      || (hasImportCheckpoint && entry.source === 'import' && operation.reason === 'checkpoint_fallback'))));
  return Math.max(persistedFloor, imported ? messageAiFloor : 0);
}
