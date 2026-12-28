/**
 * service/table/storage-frame-v2-root.ts — V2 回放起点、容器读取状态与进度净化共享工具
 *
 * 回放（storage-frame-v2-replay）、生命周期派生（deriveSheetLifecycleFromFramesV2_ACU）、
 * 历史证据扫描（introductionHistoryEvidence_ACU）与恢复诊断（table-v2-recovery-service）
 * 共用此模块，确保回放起点、损坏容器识别与附属摘要净化口径完全一致。
 */
import { readIsolatedDataContainer_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { findLatestTransitionCheckpoint_ACU, type TransitionCheckpointRef_ACU } from './compat-transition-checkpoint';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import type {
  TableCheckpointScheduleSummaryV2_ACU,
  TableStorageFrameV2_ACU,
} from './storage-frame-v2-types';

export interface V2FrameRef_ACU {
  messageIndex: number;
  aiFloor: number;
  frame: TableStorageFrameV2_ACU;
}

export interface V2ReplayRootResolution_ACU {
  frameRefs: V2FrameRef_ACU[];
  checkpointRef: V2FrameRef_ACU | undefined;
  transitionRef: TransitionCheckpointRef_ACU | null;
  /**
   * 当前回放起点楼层下标：
   * - transitionRef 生效时为 transitionRef.checkpoint.cutoff.messageIndex
   * - 否则若存在 full checkpoint，为最后一个 full checkpoint 的 messageIndex
   * - 否则为 0（无基底锚点时全范围均视为起点及之后，与 deriveSheetLifecycleFromFramesV2_ACU 一致）
   */
  rootMessageIndex: number;
}

export type IsolatedDataContainerInspection_ACU =
  | { status: 'empty' }
  | { status: 'valid'; container: Record<string, any> }
  | { status: 'corrupt'; reason: string };

/**
 * 区分「字段不存在/空值（无数据）」与「原始值非空但无法解析为对象容器（损坏）」。
 */
export function inspectIsolatedDataContainer_ACU(message: any): IsolatedDataContainerInspection_ACU {
  const raw = message?.TavernDB_ACU_IsolatedData;
  if (raw === undefined || raw === null) return { status: 'empty' };
  if (typeof raw === 'string') {
    if (raw.trim() === '') return { status: 'empty' };
    const parsed = readIsolatedDataContainer_ACU(message);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { status: 'valid', container: parsed };
    }
    return { status: 'corrupt', reason: 'TavernDB_ACU_IsolatedData JSON 解析失败或非对象容器' };
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { status: 'valid', container: raw };
  }
  return { status: 'corrupt', reason: 'TavernDB_ACU_IsolatedData 不是有效对象容器' };
}

export function isNonNegativeIntegerFloor_ACU(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 净化单表 scheduleSummary：逐键只保留非负整数的合法字段，不修改原对象。
 * - `dropEmpty: true` 时空对象也返回 undefined（用于判断是否存在有效进度）。
 * - `dropEmpty` 未开启时：原对象本为空 `{}` 返回 `{}`（保持合法空摘要兼容），
 *   原对象非空但所有字段均非法时返回 undefined（丢弃纯垃圾项）。
 */
export function sanitizeSheetScheduleSummaryV2_ACU(
  value: unknown,
  options: { maxAiFloor?: number; dropEmpty?: boolean } = {},
): TableCheckpointScheduleSummaryV2_ACU | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const sanitized: TableCheckpointScheduleSummaryV2_ACU = {};
  const maxAiFloor = options.maxAiFloor;
  for (const field of ['lastFilledAiFloor', 'lastChangedAiFloor', 'lastImportBaselineAiFloor', 'introductionFloor'] as const) {
    const raw = record[field];
    if (isNonNegativeIntegerFloor_ACU(raw) && (maxAiFloor === undefined || raw <= maxAiFloor)) {
      sanitized[field] = raw;
    }
  }
  if (Object.keys(sanitized).length > 0) return sanitized;
  if (!options.dropEmpty && Object.keys(record).length === 0) return {};
  return undefined;
}

/**
 * 净化整库 scheduleSummary map：只保留 `sheet_*` 对象项及其合法非负整数字段，忽略非对象与垃圾键。
 */
export function sanitizeScheduleSummaryMapV2_ACU(
  value: unknown,
  options: { maxAiFloor?: number; dropEmptyEntries?: boolean } = {},
): Record<string, TableCheckpointScheduleSummaryV2_ACU> {
  const result: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [sheetKey, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!sheetKey.startsWith('sheet_')) continue;
    const clean = sanitizeSheetScheduleSummaryV2_ACU(entry, {
      maxAiFloor: options.maxAiFloor,
      dropEmpty: options.dropEmptyEntries,
    });
    if (clean !== undefined) result[sheetKey] = clean;
  }
  return result;
}

/** 从可能损坏的 event 字段中安全提取字符串数组，非数组返回空数组，非字符串元素丢弃。 */
export function extractValidEventSheetKeys_ACU(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export function isReplayableV2TagData_ACU(tagData: unknown): tagData is { storageFrame: TableStorageFrameV2_ACU } {
  if (isV2TagData_ACU(tagData)) return true;
  if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) return false;
  const frame = (tagData as { storageFrame?: unknown }).storageFrame;
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return false;
  const rawFrame = frame as Record<string, unknown>;
  // Only the old singleton log encoding is admitted here. Persist/write paths
  // deliberately keep the canonical-array type guard and will reserialize only
  // after their own validation succeeds.
  return rawFrame.version === 2
    && rawFrame.logEntries !== null
    && typeof rawFrame.logEntries === 'object'
    && !Array.isArray(rawFrame.logEntries);
}

export function getV2FrameRefs_ACU(chat: any[], isolationKey: string): V2FrameRef_ACU[] {
  const refs: V2FrameRef_ACU[] = [];
  let aiFloor = 0;

  for (let i = 0; i < chat.length; i += 1) {
    const message = chat[i];
    if (!message || message.is_user) continue;
    aiFloor += 1;

    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (isReplayableV2TagData_ACU(tagData)) {
      refs.push({ messageIndex: i, aiFloor, frame: tagData.storageFrame });
    }
  }

  return refs;
}

export function resolveV2ReplayRoot_ACU(
  chatArg: any[] | null | undefined,
  isolationKey: string,
  maxMessageIndex?: number,
): V2ReplayRootResolution_ACU {
  const chat = Array.isArray(chatArg) ? chatArg : [];
  const frameRefs = getV2FrameRefs_ACU(chat, isolationKey)
    .filter(ref => maxMessageIndex === undefined || ref.messageIndex <= maxMessageIndex);
  const checkpointRef = [...frameRefs].reverse().find(ref => ref.frame.checkpoint?.kind === 'full');
  const transitionCandidate = findLatestTransitionCheckpoint_ACU(chat, isolationKey, maxMessageIndex);
  const transitionRef = transitionCandidate
    && (!checkpointRef || checkpointRef.messageIndex <= transitionCandidate.checkpoint.cutoff.messageIndex)
    ? transitionCandidate
    : null;
  const rootMessageIndex = transitionRef
    ? transitionRef.checkpoint.cutoff.messageIndex
    : (checkpointRef ? checkpointRef.messageIndex : 0);

  return {
    frameRefs,
    checkpointRef,
    transitionRef,
    rootMessageIndex,
  };
}
