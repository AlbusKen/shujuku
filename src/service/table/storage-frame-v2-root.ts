/**
 * service/table/storage-frame-v2-root.ts — V2 回放起点的唯一判定来源
 *
 * 回放（storage-frame-v2-replay）、生命周期派生（deriveSheetLifecycleFromFramesV2_ACU）、
 * 历史证据扫描（introductionHistoryEvidence_ACU）与恢复诊断（table-v2-recovery-service）
 * 共用此模块判定当前回放根，确保不另立一套起点规则。
 */
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { findLatestTransitionCheckpoint_ACU, type TransitionCheckpointRef_ACU } from './compat-transition-checkpoint';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import type { TableStorageFrameV2_ACU } from './storage-frame-v2-types';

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
