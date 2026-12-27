import type { TableCheckpointScheduleSummaryV2_ACU, TableStorageFrameV2_ACU } from './storage-frame-v2-types';
import { getLatestFrameSheetCheckpoint_ACU } from './storage-frame-v2-sheet-events';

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
  const sheetCheckpoint = getLatestFrameSheetCheckpoint_ACU(frame, sheetKey);
  const persistedFloor = Math.max(
    validBaselineFloor_ACU(checkpoint?.scheduleSummary?.[sheetKey]?.lastImportBaselineAiFloor, messageAiFloor),
    // 引入事件需结合此前的身份及填写记录判定；手动重填可能已越过这条结构记录。
    sheetCheckpoint?.timeline?.kind === 'sheet_introduction' ? 0
      : validBaselineFloor_ACU(sheetCheckpoint?.scheduleSummary?.lastImportBaselineAiFloor, messageAiFloor),
  );
  const isLegacyRestore = checkpoint?.kind === 'full' && checkpoint.reason === 'import'
    && Boolean(checkpoint.data?.[sheetKey])
    && (frame.logEntries || []).some(entry => entry.source === 'import'
      && entry.operations?.some(operation => operation.kind === 'data_replace'
        && operation.reason === 'checkpoint_fallback' && Boolean(operation.data?.[sheetKey])));
  return Math.max(persistedFloor, isLegacyRestore ? messageAiFloor : 0);
}
