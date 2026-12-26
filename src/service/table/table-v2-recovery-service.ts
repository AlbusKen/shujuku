import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { applyNativeSwipeStatePatches_ACU, planNativeSwipeStateReconcileForWrite_ACU } from './native-swipe-archive';
import { cloneIsolatedData_ACU, NATIVE_SWIPE_TABLE_FIELD_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { logWarn_ACU } from '../../shared/utils';
import { buildCanonicalFullCheckpoint_ACU, buildCanonicalSheetCheckpoint_ACU } from './canonical-checkpoint-builder';
import { auditTableDataForUpgrade_ACU, getTableDataFingerprint_ACU } from './table-data-upgrade-audit';
import { repairTableDataFromAudit_ACU, type UpgradeIdRemap_ACU } from './table-data-repair';
import { validateCanonicalCheckpoint_ACU } from '../../shared/canonical-checkpoint-validator';
import { detectPhysicalTableNameCollisions_ACU, type PhysicalTableNameCollision_ACU } from '../../shared/sheet-identity';
import { getCurrentStorageMode } from './storage-mode';
import { hasLegacyTopLevelTableData_ACU, hasV2TableHistoryEvidence_ACU, isLegacyV1TagData_ACU, isV2TagData_ACU } from './storage-strategy-resolver';
import {
  extractValidEventSheetKeys_ACU,
  inspectIsolatedDataContainer_ACU,
  isReplayableV2TagData_ACU,
  resolveV2ReplayRoot_ACU,
  sanitizeScheduleSummaryMapV2_ACU,
  sanitizeSheetScheduleSummaryV2_ACU,
} from './storage-frame-v2-root';
import {
  dedupeCompatTransitionRowIdentities_ACU,
  findLatestTransitionCheckpoint_ACU,
  isEntryAfterSpv79TransitionCutoff_ACU,
  isFrameArtifactAfterSpv79TransitionCutoff_ACU,
  transitionSkippedUnknownOperations_ACU,
  type TransitionCheckpointRef_ACU,
} from './compat-transition-checkpoint';
import { didSqliteFallbackAfterReload_ACU, reloadStorageProvider } from './table-storage-strategy';
import {
  applyCompatTransitionPlacementsToChat_ACU,
  buildCompatTransitionFixationPlan_ACU,
  collectCompatTransitionAffectedIndices_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  flushPendingCompatTransitionFixations_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  mergeEarlierHiddenLifecycleEntries_ACU,
  sortHiddenSheetKeysByHideOrder_ACU,
  validateCurrentChatTableRecovery_ACU,
  V2ReplayOperationError_ACU,
  type CompatTransitionPlacement_ACU,
  type TableReplayBaseKindV2_ACU,
  type TableReplayCompatibilityRepairV2_ACU,
} from './storage-frame-v2-replay';
import { assertSingleActiveFullCheckpointV2_ACU, hasAnyV2Checkpoint_ACU } from './storage-frame-v2-persist';
import { resolveTemplateSwitchMode_ACU } from './template-switch-mode-resolver';
import type {
  TableCheckpointScheduleSummaryV2_ACU,
  TableCheckpointV2_ACU,
  TableMutationLogEntryV2_ACU,
  TableMutationOperationV2_ACU,
  TablePatchV2_ACU,
  TableSheetCheckpointV2_ACU,
  TableStorageFrameV2_ACU,
  TableV2RecoveryBackup_ACU,
} from './storage-frame-v2-types';
import { runTableWriteTransaction_ACU } from './table-write-transaction';
import {
  appendFrameSheetTimelineEvents_ACU,
  frameHasSheetTimelineArtifacts_ACU,
  getFrameSheetCheckpointRecords_ACU,
} from './storage-frame-v2-sheet-events';

type RecoveryKind_ACU = 'repaired_full_checkpoint' | 'confirmed_orphan_data_replace' | 'temporary_sheet_anchor_convergence' | 'redundant_full_checkpoint_convergence' | 'restored_from_recovery_backup' | 'compat_tolerant_replay_fixation';
export type V2RecoveryStatus_ACU = 'healthy' | 'recoverable_repaired_checkpoint' | 'recoverable_orphan_data_replace' | 'recoverable_temporary_sheet_anchor' | 'recoverable_compat_tolerant_replay' | 'recoverable_redundant_full_checkpoint' | 'recoverable_from_recovery_backup' | 'unrecoverable_late_checkpoint_artifacts' | 'unrecoverable_no_base' | 'unrecoverable_identity_conflict' | 'unrecoverable';
export type V2RecoveryCommitStatus_ACU = 'committed' | 'committed_postcondition_failed' | 'commit_failed_rolled_back';

export interface CurrentChatRawV2FrameEntry_ACU {
  messageIndex: number;
  aiFloor: number;
  storageFrame?: TableStorageFrameV2_ACU | unknown;
  malformed?: boolean;
  storageVersionMarker?: unknown;
  recoveryBackup?: TableV2RecoveryBackup_ACU;
  recoveryBackupHistory?: TableV2RecoveryBackup_ACU[];
  compatTransitionCheckpoint?: unknown;
  spv79TransitionCheckpoint?: unknown;
  rawIsolatedData?: unknown;
}

export interface CurrentChatRawV2FramesBackup_ACU {
  format: 'acu-v2-raw-frames-backup';
  version: 1;
  exportedAt: number;
  chatIdentifier: string;
  isolationKey: string;
  frameCount: number;
  frames: CurrentChatRawV2FrameEntry_ACU[];
}

/**
 * 提交前无损导出当前聊天指定隔离域的全部原始 V2 数据帧（含畸形帧、仅含 recoveryBackup /
 * recoveryBackupHistory 或过渡根的槽位、以及损坏的隔离容器），供用户在执行恢复或人工核对前先行备份。
 * 纯只读操作：不修改聊天消息，不触发保存，也不依赖提交后才生成的 recoveryBackup。
 */
export function exportCurrentChatRawV2FramesBackup_ACU(
  isolationKey?: string,
  chat: any[] = getChatArray_ACU(),
): CurrentChatRawV2FramesBackup_ACU {
  const resolvedIsolationKey = isolationKey ?? getCurrentIsolationKey_ACU();
  const frames: CurrentChatRawV2FrameEntry_ACU[] = [];
  if (Array.isArray(chat)) {
    for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
      const message = chat[messageIndex];
      if (!message || message.is_user) continue;
      const containerInspection = inspectIsolatedDataContainer_ACU(message);
      // 容器可解析时，数据槽本身仍可能损坏。与空白起点备份一致，只保留该槽原值。
      const tagData = containerInspection.status === 'valid' ? containerInspection.container[resolvedIsolationKey] : undefined;
      if (containerInspection.status === 'corrupt' || (tagData != null && (typeof tagData !== 'object' || Array.isArray(tagData)))) {
        frames.push({
          messageIndex,
          aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
          malformed: true,
          rawIsolatedData: clone_ACU(containerInspection.status === 'corrupt' ? message.TavernDB_ACU_IsolatedData : tagData),
        });
        continue;
      }
      if (tagData == null) continue;
      const hasValidFrame = isV2TagData_ACU(tagData);
      const hasMalformedV2 = !hasValidFrame && (hasV2TableHistoryEvidence_ACU(tagData) || tagData.storageFrame !== undefined);
      const hasRecoveryBackup = tagData.recoveryBackup !== undefined && tagData.recoveryBackup !== null;
      const hasRecoveryBackupHistory = Array.isArray(tagData.recoveryBackupHistory) && tagData.recoveryBackupHistory.length > 0;
      const hasCompatTransition = tagData.compatTransitionCheckpoint !== undefined && tagData.compatTransitionCheckpoint !== null;
      const hasSpv79Transition = tagData.spv79TransitionCheckpoint !== undefined && tagData.spv79TransitionCheckpoint !== null;
      if (!hasValidFrame && !hasMalformedV2 && !hasRecoveryBackup && !hasRecoveryBackupHistory && !hasCompatTransition && !hasSpv79Transition) {
        continue;
      }
      frames.push({
        messageIndex,
        aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
        ...(tagData.storageFrame !== undefined ? { storageFrame: clone_ACU(tagData.storageFrame) } : {}),
        ...(hasMalformedV2 ? { malformed: true } : {}),
        ...(hasMalformedV2 && tagData._acu_storage_version !== undefined ? { storageVersionMarker: clone_ACU(tagData._acu_storage_version) } : {}),
        ...(hasRecoveryBackup ? { recoveryBackup: clone_ACU(tagData.recoveryBackup) } : {}),
        ...(hasRecoveryBackupHistory ? { recoveryBackupHistory: clone_ACU(tagData.recoveryBackupHistory) } : {}),
        ...(hasCompatTransition ? { compatTransitionCheckpoint: clone_ACU(tagData.compatTransitionCheckpoint) } : {}),
        ...(hasSpv79Transition ? { spv79TransitionCheckpoint: clone_ACU(tagData.spv79TransitionCheckpoint) } : {}),
      });
    }
  }
  return {
    format: 'acu-v2-raw-frames-backup',
    version: 1,
    exportedAt: Date.now(),
    chatIdentifier: String(currentChatFileIdentifier_ACU || '').trim(),
    isolationKey: resolvedIsolationKey,
    frameCount: frames.length,
    frames,
  };
}

export type V2RecoveryScopeChangeKind_ACU = 'chat' | 'isolation';

export interface V2RecoveryCommitResult_ACU {
  status: V2RecoveryCommitStatus_ACU;
  planId: string;
  error?: string;
  /** 恢复提交前、保存期间或保存后后置核对/重载期间检测到聊天或隔离标识切换时为 true。 */
  scopeChanged?: boolean;
  /** 作用域变化类型：'chat' 表示聊天已切换，'isolation' 表示仅隔离标识已切换（仍在原聊天）。 */
  scopeChangeKind?: V2RecoveryScopeChangeKind_ACU;
}

export interface CommitPreparedV2RecoveryOptions_ACU {
  confirmOrphanDataReplace?: boolean;
  /**
   * 兼容宽容回放固化计划含 sheetKey 身份归并时必须显式确认：归并结果会成为持久历史的
   * 身份权威（同 row_id 的 loser 行被丢弃、列不做身份转换）。
   */
  confirmCompatTolerantFixation?: boolean;
}

/**
 * 换模板、保存模板、跟随全局与手动追平等受阻操作处共用的弹窗确认判定：
 * - requiresConfirmation 为 true（无锚点整表替换、含身份归并的兼容固化）
 * - 或 status 为 recoverable_from_recovery_backup（从旧备份还原）
 *
 * 注意：不改变 diagnoseV2Recovery_ACU 对 restored_from_recovery_backup 返回的
 * requiresConfirmation=false，确保手动重填的自动重建路径不受影响。
 */
export function requiresUserConfirmationForInPlaceV2Recovery_ACU(
  summary: Pick<V2RecoverySummary_ACU, 'requiresConfirmation' | 'status'> | null | undefined,
): boolean {
  if (!summary) return false;
  return summary.requiresConfirmation === true || summary.status === 'recoverable_from_recovery_backup';
}

/**
 * 按恢复计划类型构造 commitPreparedV2Recovery_ACU 所需的显式确认项。
 */
export function buildV2RecoveryCommitOptions_ACU(
  summary: Pick<V2RecoverySummary_ACU, 'status' | 'requiresConfirmation'> | null | undefined,
  confirmed: boolean,
): CommitPreparedV2RecoveryOptions_ACU {
  if (!confirmed || !summary?.requiresConfirmation) return {};
  if (summary.status === 'recoverable_compat_tolerant_replay') {
    return { confirmCompatTolerantFixation: true };
  }
  if (summary.status === 'recoverable_orphan_data_replace') {
    return { confirmOrphanDataReplace: true };
  }
  return {};
}

export interface V2RecoverySummary_ACU {
  planId?: string;
  status: V2RecoveryStatus_ACU;
  isolationKey: string;
  sourceMessageIndex?: number;
  affectedSheetKeys?: string[];
  compatibilityRepairs?: TableReplayCompatibilityRepairV2_ACU[];
  requiresConfirmation: boolean;
  message: string;
}
interface V2RecoveryDiagnosis_ACU {
  summary: V2RecoverySummary_ACU;
  plan?: Omit<RecoveryPlan_ACU, 'planId'>;
}
interface RecoveryPlan_ACU extends V2RecoverySummary_ACU {
  kind: RecoveryKind_ACU;
  chat: any[];
  chatKey: string;
  scope: ChatOperationScopeSnapshot_ACU;
  sourceFrameFingerprint: string;
  redundantFullIndices?: number[];
  redundantFrameFingerprints?: Array<{ messageIndex: number; fingerprint: string }>;
  /** compat_tolerant_replay_fixation：要写入的过渡根放置（诊断时已通过严格探针）。 */
  compatTransitionPlacements?: CompatTransitionPlacement_ACU[];
  /**
   * compat_tolerant_replay_fixation：放置会改动的楼层 tagData 指纹（含被移除旧过渡根的楼层）。
   * 过渡根不在 storageFrame 内，帧指纹校验覆盖不到，需要单独按 tagData 校验。
   */
  affectedTagDataFingerprints?: Array<{ messageIndex: number; fingerprint: string }>;
  /** restored_from_recovery_backup：选中的旧备份来自 recoveryBackup 还是 recoveryBackupHistory。 */
  recoveryBackupSourceSlot?: { slot: 'recoveryBackup' | 'recoveryBackupHistory'; historyIndex?: number };
  candidateData: TableDataObject_ACU;
}
const plans_ACU = new Map<string, RecoveryPlan_ACU>();
function clone_ACU<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function buildPlanId_ACU(): string { return `v2_recovery_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`; }
function getErrorMessage_ACU(error: unknown): string {
  return error instanceof Error ? error.message : String(error || '未知错误');
}
function getFrameFingerprint_ACU(frame: TableStorageFrameV2_ACU): string {
  return JSON.stringify(frame);
}
function getTagDataFingerprint_ACU(chat: any[], isolationKey: string, messageIndex: number): string {
  const message = chat[messageIndex];
  if (!message || message.is_user) return 'missing';
  return JSON.stringify(readIsolatedTagData_ACU(message, isolationKey) ?? null);
}
function countAiFloorInChat_ACU(chat: any[], messageIndex: number): number {
  let count = 0;
  for (let i = 0; i <= messageIndex && i < chat.length; i += 1) {
    if (chat[i] && !chat[i].is_user) count += 1;
  }
  return count;
}
type ScopedRewritePlan_ACU = { chat: any[]; scope: ChatOperationScopeSnapshot_ACU };
function currentScopeMatches_ACU(plan: ScopedRewritePlan_ACU): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === plan.chat
    && chatOperationScopeMatches_ACU(plan.scope, liveChat, getCurrentIsolationKey_ACU());
}
interface WrittenCloneSignature_ACU {
  messageIndex: number;
  isUser: boolean;
  /** 本次写入后该消息上非空 TavernDB_ACU_IsolatedData 的序列化值（仅非空值参与克隆匹配）。 */
  writtenIsolatedDataSerialized: string;
}

interface PostSaveChatTracker_ACU {
  /** 写入前记录的全部原消息对象集合（来自 baselineMessageRefs）。 */
  baselineMessages: Set<any>;
  /** 本次写入了非空 TavernDB_ACU_IsolatedData 的楼层克隆匹配签名。 */
  writtenCloneSignatures: WrittenCloneSignature_ACU[];
}

function hasRealChatIdentity_ACU(scope: ChatOperationScopeSnapshot_ACU): boolean {
  const id = String(scope.storageIdentity || '').trim();
  return id.length > 0 && id !== '__host_without_chat_id__';
}

function isNonEmptyIsolatedDataForAnchor_ACU(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as Record<string, unknown>).length === 0) {
    return false;
  }
  return true;
}

function captureWrittenCloneSignature_ACU(messageIndex: number, message: any): WrittenCloneSignature_ACU | undefined {
  if (!message || typeof message !== 'object') return undefined;
  const isolated = message.TavernDB_ACU_IsolatedData;
  if (!isNonEmptyIsolatedDataForAnchor_ACU(isolated)) return undefined;
  return {
    messageIndex,
    isUser: Boolean(message.is_user),
    writtenIsolatedDataSerialized: serializeOptionalFieldForCompare_ACU(isolated),
  };
}

/**
 * 克隆消息匹配判断（保存后原聊天判定与保存失败回滚共用）：
 * 仅当 is_user 一致且当前非空 TavernDB_ACU_IsolatedData 与本次写入值完全一致时视为宿主克隆；
 * 不要求正文、name、send_date、下标或聊天长度不变，写入值为 undefined/空对象时不作为依据。
 */
function messageMatchesWrittenCloneSignature_ACU(
  liveMessage: any,
  signature: WrittenCloneSignature_ACU,
): boolean {
  if (!liveMessage || typeof liveMessage !== 'object') return false;
  if (Boolean(liveMessage.is_user) !== signature.isUser) return false;
  if (!isNonEmptyIsolatedDataForAnchor_ACU(liveMessage.TavernDB_ACU_IsolatedData)) return false;
  return serializeOptionalFieldForCompare_ACU(liveMessage.TavernDB_ACU_IsolatedData)
    === signature.writtenIsolatedDataSerialized;
}

/**
 * 在当前聊天中查找与原消息对应的宿主克隆对象：
 * - 若原消息对象仍在当前聊天中，由原对象直接还原，不额外写克隆目标；
 * - 优先核对原下标；移位后须在当前聊天中唯一匹配，不唯一就不写。
 */
function findClonedTargetMessageInLiveChat_ACU(
  liveChat: any[],
  originalMessage: any,
  signature: WrittenCloneSignature_ACU | undefined,
): any | null {
  if (!signature || !Array.isArray(liveChat)) return null;
  const preferred = liveChat[signature.messageIndex];
  if (preferred === originalMessage) return null;
  if (messageMatchesWrittenCloneSignature_ACU(preferred, signature)) {
    return preferred;
  }
  let uniqueMatch: any | null = null;
  for (const msg of liveChat) {
    if (msg === originalMessage) return null;
    if (!messageMatchesWrittenCloneSignature_ACU(msg, signature)) continue;
    if (uniqueMatch !== null) return null;
    uniqueMatch = msg;
  }
  return uniqueMatch;
}

/**
 * 没有真实 chatId 时判断是否仍在原聊天（保存后核对与回滚结果共用）：
 * 1. 当前聊天里还有任意一个写入前的原消息对象，就是原聊天；
 * 2. 一个都没有时，再看是否有消息带着本次写入的非空数据（同克隆判断）；
 * 3. 两者都没有才算已切换。有真实 chatId 时维持现状。
 */
function liveChatMatchesPostSaveTracker_ACU(
  plan: ScopedRewritePlan_ACU,
  liveChat: any[],
  tracker?: PostSaveChatTracker_ACU,
): boolean {
  if (hasRealChatIdentity_ACU(plan.scope)) return true;
  if (!tracker || !Array.isArray(liveChat) || liveChat.length === 0) return false;
  for (const msg of liveChat) {
    if (tracker.baselineMessages.has(msg)) return true;
  }
  for (const sig of tracker.writtenCloneSignatures) {
    for (const msg of liveChat) {
      if (messageMatchesWrittenCloneSignature_ACU(msg, sig)) return true;
    }
  }
  return false;
}

function currentScopeMatchesAfterSave_ACU(
  plan: ScopedRewritePlan_ACU,
  tracker?: PostSaveChatTracker_ACU,
): boolean {
  const liveChat = getChatArray_ACU();
  return chatOperationScopeMatches_ACU(plan.scope, liveChat, getCurrentIsolationKey_ACU())
    && liveChatMatchesPostSaveTracker_ACU(plan, liveChat, tracker);
}
/**
 * 仅核对当前活跃聊天是否仍是计划捕获的原聊天（忽略隔离标识变化）。
 * 用于提交前区分隔离切换与聊天切换。
 */
function currentChatMatchesPlan_ACU(plan: ScopedRewritePlan_ACU): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === plan.chat
    && chatOperationScopeMatches_ACU(plan.scope, liveChat, plan.scope.isolationKey);
}
function currentChatMatchesAfterSave_ACU(
  plan: ScopedRewritePlan_ACU,
  tracker?: PostSaveChatTracker_ACU,
): boolean {
  const liveChat = getChatArray_ACU();
  return chatOperationScopeMatches_ACU(plan.scope, liveChat, plan.scope.isolationKey)
    && liveChatMatchesPostSaveTracker_ACU(plan, liveChat, tracker);
}
function getFrames_ACU(chat: any[], isolationKey: string): Array<{ messageIndex: number; frame: TableStorageFrameV2_ACU }> {
  const frames: Array<{ messageIndex: number; frame: TableStorageFrameV2_ACU }> = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (isV2TagData_ACU(tagData)) frames.push({ messageIndex, frame: tagData.storageFrame });
  }
  return frames;
}

/**
 * 与回放、生命周期派生和历史证据扫描共用同一套回放起点判定：
 * 仅检查当前回放根及之后是否存在带 V2 标记但结构损坏的帧，
 * 避免恢复诊断跳过坏帧而误报「无需恢复」，同时不被根前无关旧坏记录干扰。
 */
function findMalformedV2FrameAtOrAfterRoot_ACU(
  chat: any[],
  isolationKey: string,
): { messageIndex: number; aiFloor: number; reason: string } | null {
  const { transitionRef, rootMessageIndex } = resolveV2ReplayRoot_ACU(chat, isolationKey);
  for (let messageIndex = Math.max(0, rootMessageIndex); messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const containerInspection = inspectIsolatedDataContainer_ACU(message);
    if (containerInspection.status === 'corrupt') {
      return {
        messageIndex,
        aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
        reason: containerInspection.reason,
      };
    }
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!hasV2TableHistoryEvidence_ACU(tagData)) continue;
    if (transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(messageIndex, transitionRef.checkpoint)) continue;

    const frame = tagData?.storageFrame as Record<string, any> | undefined;
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || frame.version !== 2 || !Array.isArray(frame.logEntries)) {
      return {
        messageIndex,
        aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
        reason: 'V2 storage frame 无法解析',
      };
    }
    if (frame.checkpoint !== undefined) {
      const cp = frame.checkpoint;
      if (!cp || typeof cp !== 'object' || Array.isArray(cp) || cp.kind !== 'full' || !cp.data || typeof cp.data !== 'object' || Array.isArray(cp.data)) {
        return {
          messageIndex,
          aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
          reason: 'full checkpoint 表数据无法验证',
        };
      }
    }
    if (frame.perSheetCheckpoints !== undefined
      && (!frame.perSheetCheckpoints || typeof frame.perSheetCheckpoints !== 'object' || Array.isArray(frame.perSheetCheckpoints))) {
      return {
        messageIndex,
        aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
        reason: 'per-sheet checkpoint map 无法解析',
      };
    }
  }
  return null;
}
function hasReplayArtifactsAfterCheckpoint_ACU(frame: TableStorageFrameV2_ACU): boolean {
  return (frame.logEntries?.length || 0) > 0
    || Object.keys(frame.perSheetCheckpoints || {}).length > 0
    || frameHasSheetTimelineArtifacts_ACU(frame)
    || !!frame.manualRefillProgress;
}
function hasAnyReplayArtifacts_ACU(frame: TableStorageFrameV2_ACU): boolean {
  return !!frame.checkpoint || hasReplayArtifactsAfterCheckpoint_ACU(frame);
}
function hasV2ReplayArtifact_ACU(frame: TableStorageFrameV2_ACU): boolean {
  return (frame.logEntries?.length || 0) > 0
    || Object.keys(frame.perSheetCheckpoints || {}).length > 0
    || frameHasSheetTimelineArtifacts_ACU(frame)
    || frame.manualRefillProgress !== undefined
    || (frame.headRevision !== undefined && frame.headRevision !== null);
}
function findLateCheckpointWithSuffixArtifacts_ACU(
  frames: Array<{ messageIndex: number; frame: TableStorageFrameV2_ACU }>,
): { checkpointMessageIndex: number; suffixMessageIndex: number } | null {
  const fullCheckpoints = frames.filter(item => item.frame.checkpoint?.kind === 'full');
  if (fullCheckpoints.length !== 1) return null;
  const checkpoint = fullCheckpoints[0];
  const checkpointData = checkpoint.frame.checkpoint;
  if (!checkpointData
    || !['init', 'migration'].includes(checkpointData.reason)
    || !validateCanonicalCheckpoint_ACU(checkpointData).valid
    || hasV2ReplayArtifact_ACU(checkpoint.frame)) return null;

  // 此类诊断只覆盖“较晚 reset 锚点截断了已有历史”的布局。普通 init 后的
  // 正常增量没有前置 artifact，不能误报为需要人工恢复。
  if (!frames.some(item => item.messageIndex < checkpoint.messageIndex && hasV2ReplayArtifact_ACU(item.frame))) return null;
  const suffix = frames.find(item => item.messageIndex > checkpoint.messageIndex && hasV2ReplayArtifact_ACU(item.frame));
  return suffix ? { checkpointMessageIndex: checkpoint.messageIndex, suffixMessageIndex: suffix.messageIndex } : null;
}
function isIsolatedDataReplaceFrame_ACU(frame: TableStorageFrameV2_ACU): boolean {
  if (Object.keys(frame.perSheetCheckpoints || {}).length > 0 || frameHasSheetTimelineArtifacts_ACU(frame) || frame.manualRefillProgress) return false;
  if ((frame.logEntries?.length || 0) !== 1) return false;
  const entry = frame.logEntries[0];
  return !entry?.patches?.length
    && Array.isArray(entry.operations)
    && entry.operations.length === 1
    && entry.operations[0]?.kind === 'data_replace';
}
function hasLaterReplayArtifacts_ACU(
  frames: Array<{ messageIndex: number; frame: TableStorageFrameV2_ACU }>,
  sourceMessageIndex: number,
): boolean {
  return frames.some(item => item.messageIndex > sourceMessageIndex && hasAnyReplayArtifacts_ACU(item.frame));
}

function canonicalRowId_ACU(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const rowId = String(value).trim();
  return rowId || null;
}
function buildRemappedRowIdKeys_ACU(idRemap: UpgradeIdRemap_ACU[]): Set<string> {
  const keys = new Set<string>();
  for (const remap of idRemap) {
    const rowId = canonicalRowId_ACU(remap.previousRowId);
    if (rowId) keys.add(`${remap.sheetKey}\u0000${rowId}`);
  }
  return keys;
}
function operationReferencesRemappedRowId_ACU(
  operation: TableMutationOperationV2_ACU | TablePatchV2_ACU,
  remappedRowIdKeys: Set<string>,
): string | null {
  if (operation.kind === 'row_upsert' || operation.kind === 'row_delete') {
    const rowId = canonicalRowId_ACU(operation.rowId);
    return rowId && remappedRowIdKeys.has(`${operation.sheetKey}\u0000${rowId}`) ? rowId : null;
  }
  const referencesBoundRemappedRowId = (statements: string[], params: unknown[][] | undefined, sheetKey?: string): string | null => {
    for (let index = 0; index < statements.length; index += 1) {
      if (!/\brow_id\b/i.test(statements[index] || '')) continue;
      for (const value of params?.[index] || []) {
        const rowId = canonicalRowId_ACU(value);
        if (!rowId) continue;
        if (sheetKey) {
          if (remappedRowIdKeys.has(`${sheetKey}\u0000${rowId}`)) return rowId;
        } else if ([...remappedRowIdKeys].some(key => key.endsWith(`\u0000${rowId}`))) {
          return rowId;
        }
      }
    }
    return null;
  };
  if (operation.kind === 'sql_sheet_batch') {
    return referencesBoundRemappedRowId(operation.statements, operation.params, operation.sheetKey);
  }
  if (operation.kind === 'sql_batch') {
    return referencesBoundRemappedRowId(operation.statements, operation.params);
  }
  return null;
}
function findAmbiguousRowIdReference_ACU(
  frames: Array<{ messageIndex: number; frame: TableStorageFrameV2_ACU }>,
  sourceMessageIndex: number,
  idRemap: UpgradeIdRemap_ACU[],
): string | null {
  const remappedRowIdKeys = buildRemappedRowIdKeys_ACU(idRemap);
  if (remappedRowIdKeys.size === 0) return null;
  for (const item of frames) {
    if (item.messageIndex < sourceMessageIndex) continue;
    for (const entry of item.frame.logEntries || []) {
      for (const operation of [...(entry.operations || []), ...(entry.patches || [])]) {
        const rowId = operationReferencesRemappedRowId_ACU(operation, remappedRowIdKeys);
        if (rowId) return `messageIndex=${item.messageIndex}、seq=${entry.seq} 的 ${operation.kind} 引用了重映射前的 row_id=${rowId}`;
      }
    }
  }
  return null;
}

function hasSamePlanScope_ACU(left: RecoveryPlan_ACU, right: RecoveryPlan_ACU): boolean {
  return left.chat === right.chat
    && left.chatKey === right.chatKey
    && left.scope.storageIdentity === right.scope.storageIdentity
    && left.isolationKey === right.isolationKey;
}

function createPlan_ACU(plan: Omit<RecoveryPlan_ACU, 'planId'>): V2RecoverySummary_ACU {
  for (const [existingPlanId, existingPlan] of plans_ACU) {
    if (hasSamePlanScope_ACU(existingPlan, plan as RecoveryPlan_ACU)) plans_ACU.delete(existingPlanId);
  }
  const planId = buildPlanId_ACU();
  plans_ACU.set(planId, { ...plan, planId });
  return {
    planId,
    status: plan.status,
    isolationKey: plan.isolationKey,
    sourceMessageIndex: plan.sourceMessageIndex,
    ...(plan.affectedSheetKeys?.length ? { affectedSheetKeys: clone_ACU(plan.affectedSheetKeys) } : {}),
    ...(plan.compatibilityRepairs?.length ? { compatibilityRepairs: clone_ACU(plan.compatibilityRepairs) } : {}),
    requiresConfirmation: plan.requiresConfirmation,
    message: plan.message,
  };
}
export function hasAnySheetDataRows_ACU(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const record = data as Record<string, any>;
  return Object.keys(record)
    .filter(key => key.startsWith('sheet_'))
    .some(key => Array.isArray(record[key]?.content) && record[key].content.length > 1);
}

export function hasPostCutoffTransitionMutations_ACU(
  chat: any[],
  isolationKey: string,
  transition: TransitionCheckpointRef_ACU,
): boolean {
  for (let idx = transition.messageIndex; idx < chat.length; idx += 1) {
    const message = chat[idx];
    if (!message || message.is_user) continue;
    const tag = readIsolatedTagData_ACU(message, isolationKey);
    if (!isV2TagData_ACU(tag)) continue;
    const frame = tag.storageFrame;
    if (idx > transition.checkpoint.cutoff.messageIndex
      && ((frame.perSheetCheckpoints && Object.keys(frame.perSheetCheckpoints).length > 0)
        || (Array.isArray(frame.sheetTimelineEvents) && frame.sheetTimelineEvents.length > 0))) {
      return true;
    }
    if ((frame.logEntries || []).some(entry => isEntryAfterSpv79TransitionCutoff_ACU(idx, entry.seq, transition.checkpoint))) {
      return true;
    }
  }
  return false;
}

function isEmptyTransitionWithoutPostCutoffMutations_ACU(
  chat: any[],
  isolationKey: string,
  transition: TransitionCheckpointRef_ACU,
): boolean {
  return !hasAnySheetDataRows_ACU(transition.checkpoint.data)
    && !hasPostCutoffTransitionMutations_ACU(chat, isolationKey, transition);
}

function getFrameSubstantiveContentReasons_ACU(frame: Record<string, unknown>): string[] {
  const reasons: string[] = [];
  const rawLogEntries = frame.logEntries;
  const hasLogEntries = Array.isArray(rawLogEntries)
    ? rawLogEntries.length > 0
    : rawLogEntries !== undefined && rawLogEntries !== null;
  if (hasLogEntries) reasons.push('logEntries');
  const perSheet = frame.perSheetCheckpoints;
  const hasPerSheetCheckpoints = perSheet !== undefined
    && (perSheet === null
      || typeof perSheet !== 'object'
      || Array.isArray(perSheet)
      || Object.keys(perSheet).length > 0);
  if (hasPerSheetCheckpoints) reasons.push('perSheetCheckpoints');
  if (frameHasSheetTimelineArtifacts_ACU(frame as unknown as TableStorageFrameV2_ACU)) {
    reasons.push('sheetTimelineEvents');
  }
  return reasons;
}

type RecoveryBackupInspection_ACU =
  | { kind: 'skip_demoted_template' }
  | { kind: 'skip_empty_backup' }
  | { kind: 'block_non_restorable'; reason: string }
  | { kind: 'valid_full_data'; candidateData: TableDataObject_ACU };

/**
 * 统一判定单份 recoveryBackup 是否可安全跳过、必须阻断，或作为干净全量数据备份参与还原：
 * - demoted_template_only_root：主动降级留下的旧模板，排除；
 * - 含 discardedPrefixFrames、或 backup.storageFrame 自带 logEntries/perSheetCheckpoints/sheetTimelineEvents、
 *   或存档点结构不完整（非合法 full checkpoint）：一律阻断，绝不丢弃较新数据，也不静默跳过；
 * - 只有既无上述实质内容、又无数据行（无 checkpoint 或空表头 full checkpoint）的空备份才跳过。
 */
function inspectRecoveryBackupEntry_ACU(backup: TableV2RecoveryBackup_ACU): RecoveryBackupInspection_ACU {
  if (backup.recoveryKind === 'demoted_template_only_root' || backup.recoveryKind === 'blank_start_reset') {
    return { kind: 'skip_demoted_template' };
  }
  const discardedPrefixFrames = (backup as unknown as Record<string, unknown>).discardedPrefixFrames;
  const hasDiscardedPrefix = Array.isArray(discardedPrefixFrames)
    ? discardedPrefixFrames.length > 0
    : discardedPrefixFrames !== undefined && discardedPrefixFrames !== null;
  if (hasDiscardedPrefix) {
    return { kind: 'block_non_restorable', reason: '备份包含未合并的 discardedPrefixFrames 丢弃前缀帧' };
  }
  if (!backup.storageFrame || typeof backup.storageFrame !== 'object' || Array.isArray(backup.storageFrame)) {
    return { kind: 'block_non_restorable', reason: '备份 storageFrame 缺失或结构损坏' };
  }
  const frameRecord = backup.storageFrame as unknown as Record<string, unknown>;
  const substantiveReasons = getFrameSubstantiveContentReasons_ACU(frameRecord);
  if (substantiveReasons.length > 0) {
    return {
      kind: 'block_non_restorable',
      reason: `备份帧自带未合并的实质内容（${substantiveReasons.join('、')}）`,
    };
  }
  const checkpoint = frameRecord.checkpoint as Record<string, unknown> | undefined;
  if (checkpoint === undefined) {
    return { kind: 'skip_empty_backup' };
  }
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)
    || checkpoint.kind !== 'full'
    || !checkpoint.data || typeof checkpoint.data !== 'object' || Array.isArray(checkpoint.data)) {
    return { kind: 'block_non_restorable', reason: '备份存档点结构不完整（非合法 full checkpoint）' };
  }
  const candidateData = checkpoint.data as TableDataObject_ACU;
  if (!hasAnySheetDataRows_ACU(candidateData)) {
    return { kind: 'skip_empty_backup' };
  }
  return { kind: 'valid_full_data', candidateData };
}

function findBlockingBackupRestoreArtifacts_ACU(
  chat: any[],
  isolationKey: string,
): Array<{ messageIndex: number; aiFloor: number; reasons: string[] }> {
  const byMessageIndex = new Map<number, Set<string>>();
  const record = (messageIndex: number, reason: string) => {
    let set = byMessageIndex.get(messageIndex);
    if (!set) {
      set = new Set<string>();
      byMessageIndex.set(messageIndex, set);
    }
    set.add(reason);
  };

  const transition = findLatestTransitionCheckpoint_ACU(chat, isolationKey);
  if (transition && !isEmptyTransitionWithoutPostCutoffMutations_ACU(chat, isolationKey, transition)) {
    record(transition.messageIndex, `存在过渡根（${transition.source}_transition_checkpoint）`);
  }

  const malformed = findMalformedV2FrameAtOrAfterRoot_ACU(chat, isolationKey);
  if (malformed) {
    record(malformed.messageIndex, malformed.reason);
  }

  const isolationConfig = {
    enabled: Boolean(isolationKey),
    code: isolationKey,
  };

  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const containerInspection = inspectIsolatedDataContainer_ACU(message);
    if (containerInspection.status === 'corrupt') {
      record(messageIndex, containerInspection.reason);
    }
    if (hasLegacyTopLevelTableData_ACU(message, isolationConfig)) {
      record(messageIndex, '存在旧版 V1 顶层表格数据');
    }
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (isLegacyV1TagData_ACU(tagData)) {
      record(messageIndex, '存在旧版 V1 表格数据');
    } else if (hasV2TableHistoryEvidence_ACU(tagData) && !isV2TagData_ACU(tagData)) {
      record(messageIndex, '存在 V2 历史痕迹但不是合法 V2 帧');
    } else if (isV2TagData_ACU(tagData)) {
      const reasons = getFrameSubstantiveContentReasons_ACU(tagData.storageFrame as unknown as Record<string, unknown>);
      for (const reason of reasons) record(messageIndex, reason);
    }
  }

  return [...byMessageIndex.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([messageIndex, reasons]) => ({
      messageIndex,
      aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
      reasons: [...reasons],
    }));
}

function formatBackupTimestamp_ACU(createdAt: unknown): string {
  if (typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0) {
    return new Date(createdAt).toISOString();
  }
  return '未知时间';
}

export interface CollectedRecoveryBackupEntry_ACU {
  messageIndex: number;
  aiFloor: number;
  slot: 'recoveryBackup' | 'recoveryBackupHistory';
  historyIndex?: number;
  backup: TableV2RecoveryBackup_ACU;
}

export interface ValidatedRecoveryBackupCandidate_ACU {
  messageIndex: number;
  aiFloor: number;
  slot: 'recoveryBackup' | 'recoveryBackupHistory';
  historyIndex?: number;
  backup: TableV2RecoveryBackup_ACU;
  resolvedCandidateData: TableDataObject_ACU;
  fingerprint: string;
}

export type RecoveryBackupBlockedReasonCode_ACU =
  | 'existing_active_base'
  | 'blocking_artifacts'
  | 'non_restorable_entry'
  | 'unrepairable_entry'
  | 'multiple_distinct_backups';

export type RecoveryBackupEvaluation_ACU =
  | {
    status: 'none';
    hasAnyBackupEvidence: boolean;
    rawBackupCount: number;
    message: string;
  }
  | {
    status: 'blocked';
    hasAnyBackupEvidence: boolean;
    rawBackupCount: number;
    blockedReasonCode: RecoveryBackupBlockedReasonCode_ACU;
    sourceMessageIndex?: number;
    reason: string;
  }
  | {
    status: 'restorable';
    hasAnyBackupEvidence: true;
    rawBackupCount: number;
    chosen: ValidatedRecoveryBackupCandidate_ACU;
    validDataBackups: ValidatedRecoveryBackupCandidate_ACU[];
  };

function collectRecoveryBackupEntries_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
): CollectedRecoveryBackupEntry_ACU[] {
  if (!Array.isArray(chat) || chat.length === 0) return [];
  const entries: CollectedRecoveryBackupEntry_ACU[] = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
    const aiFloor = countAiFloorInChat_ACU(chat, messageIndex);
    const chronological: CollectedRecoveryBackupEntry_ACU[] = [];
    if (tagData.recoveryBackup && typeof tagData.recoveryBackup === 'object' && !Array.isArray(tagData.recoveryBackup)) {
      chronological.push({
        messageIndex,
        aiFloor,
        slot: 'recoveryBackup',
        backup: tagData.recoveryBackup as TableV2RecoveryBackup_ACU,
      });
    }
    if (Array.isArray(tagData.recoveryBackupHistory)) {
      for (let historyIndex = 0; historyIndex < tagData.recoveryBackupHistory.length; historyIndex += 1) {
        const item = tagData.recoveryBackupHistory[historyIndex];
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          chronological.push({
            messageIndex,
            aiFloor,
            slot: 'recoveryBackupHistory',
            historyIndex,
            backup: item as TableV2RecoveryBackup_ACU,
          });
        }
      }
    }
    // 用户明确选择「全部从空白开始」后会在当前楼层追加 blank_start_reset 标记，
    // 该标记及之前的旧备份仍完整留存并可导出，但不再作为未确认的阻断/待还原备份重复拦截。
    let lastBlankResetIndex = -1;
    for (let idx = 0; idx < chronological.length; idx += 1) {
      if (chronological[idx].backup.recoveryKind === 'blank_start_reset') {
        lastBlankResetIndex = idx;
      }
    }
    for (let idx = lastBlankResetIndex + 1; idx < chronological.length; idx += 1) {
      entries.push(chronological[idx]);
    }
  }
  return entries;
}

/**
 * 统一评估当前隔离域下的 recoveryBackup 与 recoveryBackupHistory：
 * diagnoseV2Recovery_ACU、hasAnyRestorableRecoveryBackup_ACU 与只读扫描共用此唯一口径，
 * 保证同一聊天上“是否有可安全还原的旧备份”的结论完全一致。
 */
export function evaluateRecoveryBackupsForIsolation_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
): RecoveryBackupEvaluation_ACU {
  const safeChat = Array.isArray(chat) ? chat : [];
  const rawBackups = collectRecoveryBackupEntries_ACU(safeChat, isolationKey);
  if (rawBackups.length === 0) {
    return {
      status: 'none',
      hasAnyBackupEvidence: false,
      rawBackupCount: 0,
      message: '未找到可用的旧恢复备份。',
    };
  }

  const hasAnyBackupEvidence = rawBackups.some(({ backup }) => {
    const inspection = inspectRecoveryBackupEntry_ACU(backup);
    return inspection.kind === 'valid_full_data' || inspection.kind === 'block_non_restorable';
  });

  // 已有 full checkpoint 或孤立 data_replace 时，diagnoseV2Recovery_ACU 走现存基底分支而不从旧备份覆盖还原。
  const frames = getFrames_ACU(safeChat, isolationKey);
  const existingFull = [...frames].reverse().find(item => item.frame.checkpoint?.kind === 'full');
  if (existingFull) {
    return {
      status: 'blocked',
      hasAnyBackupEvidence,
      rawBackupCount: rawBackups.length,
      blockedReasonCode: 'existing_active_base',
      sourceMessageIndex: existingFull.messageIndex,
      reason: `当前聊天仍存在全量存档点（消息 #${existingFull.messageIndex}），不能直接以旧恢复备份覆盖还原。`,
    };
  }
  const existingIsolatedReplace = [...frames].reverse().find(item => isIsolatedDataReplaceFrame_ACU(item.frame));
  if (existingIsolatedReplace) {
    return {
      status: 'blocked',
      hasAnyBackupEvidence,
      rawBackupCount: rawBackups.length,
      blockedReasonCode: 'existing_active_base',
      sourceMessageIndex: existingIsolatedReplace.messageIndex,
      reason: `当前聊天仍存在全量替换记录（消息 #${existingIsolatedReplace.messageIndex}），不能直接以旧恢复备份覆盖还原。`,
    };
  }

  const blockingArtifacts = findBlockingBackupRestoreArtifacts_ACU(safeChat, isolationKey);
  if (blockingArtifacts.length > 0) {
    const detail = blockingArtifacts
      .map(item => `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}）：${item.reasons.join('、')}`)
      .join('；');
    return {
      status: 'blocked',
      hasAnyBackupEvidence,
      rawBackupCount: rawBackups.length,
      blockedReasonCode: 'blocking_artifacts',
      sourceMessageIndex: blockingArtifacts[0].messageIndex,
      reason: `当前聊天存在未合并/异常的现存历史数据（${detail}），不能直接从旧恢复备份覆盖还原；请先到「数据管理」页导出原始数据帧备份后再排查。`,
    };
  }

  const evaluateBackupTier = (
    tierEntries: CollectedRecoveryBackupEntry_ACU[],
  ): RecoveryBackupEvaluation_ACU => {
    const validDataBackups: ValidatedRecoveryBackupCandidate_ACU[] = [];
    for (const entry of tierEntries) {
      const inspection = inspectRecoveryBackupEntry_ACU(entry.backup);
      if (inspection.kind === 'skip_demoted_template' || inspection.kind === 'skip_empty_backup') continue;
      if (inspection.kind === 'block_non_restorable') {
        const kindLabel = formatRecoveryBackupKindLabel_ACU(entry.backup.recoveryKind);
        return {
          status: 'blocked',
          hasAnyBackupEvidence: true,
          rawBackupCount: rawBackups.length,
          blockedReasonCode: 'non_restorable_entry',
          sourceMessageIndex: entry.messageIndex,
          reason: `恢复备份（第 ${entry.aiFloor} AI楼层，消息 #${entry.messageIndex}，备份类型：${kindLabel}）不可直接还原：${inspection.reason}；已停止自动还原以免丢失较新数据，请先到「数据管理」页导出原始数据帧备份后再排查。`,
        };
      }
      const candidateData = inspection.candidateData;
      const repair = repairCandidate_ACU(candidateData);
      if (repair.status !== 'clean' && !repair.candidateData) {
        return {
          status: 'blocked',
          hasAnyBackupEvidence: true,
          rawBackupCount: rawBackups.length,
          blockedReasonCode: 'unrepairable_entry',
          sourceMessageIndex: entry.messageIndex,
          reason: `恢复备份（消息 #${entry.messageIndex}）内的全量快照数据不满足无损自动修复条件；请先到「数据管理」页导出原始数据帧备份。`,
        };
      }
      const resolvedCandidateData = repair.candidateData || candidateData;
      validDataBackups.push({
        ...entry,
        resolvedCandidateData,
        fingerprint: getTableDataFingerprint_ACU(resolvedCandidateData),
      });
    }

    if (validDataBackups.length === 0) {
      return {
        status: 'none',
        hasAnyBackupEvidence: false,
        rawBackupCount: rawBackups.length,
        message: '未找到含有效数据行的可还原恢复备份（已排除降级模板备份与空表头备份）；无法自动还原，请先到「数据管理」页导出原始数据帧备份。',
      };
    }

    const distinctFingerprints = new Set(validDataBackups.map(item => item.fingerprint));
    if (distinctFingerprints.size > 1) {
      const detail = validDataBackups
        .map(item => `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}，时间 ${formatBackupTimestamp_ACU(item.backup.createdAt)}）`)
        .join('；');
      return {
        status: 'blocked',
        hasAnyBackupEvidence: true,
        rawBackupCount: rawBackups.length,
        blockedReasonCode: 'multiple_distinct_backups',
        sourceMessageIndex: validDataBackups[0].messageIndex,
        reason: `检测到 ${validDataBackups.length} 份内容不同的有效恢复备份（${detail}），拒绝按时间猜测哪份正确；请先到「数据管理」页导出原始数据帧备份核对后再决定。`,
      };
    }

    return {
      status: 'restorable',
      hasAnyBackupEvidence: true,
      rawBackupCount: rawBackups.length,
      chosen: validDataBackups[validDataBackups.length - 1],
      validDataBackups,
    };
  };

  // 分层优先级：主备份（recoveryBackup）有可用数据时以主备份为准（同楼层 recoveryBackupHistory
  // 留存的是更早/多次备份，与主备份内容不同属正常现象，不应使主备份不可还原）；
  // 仅当主备份无可用数据时才退而检查 recoveryBackupHistory。多楼层主备份冲突仍保持拦截。
  const primaryEntries = rawBackups.filter(item => item.slot === 'recoveryBackup');
  const primaryResult = evaluateBackupTier(primaryEntries);
  if (primaryResult.status === 'restorable' || primaryResult.status === 'blocked') {
    return primaryResult;
  }

  const historyEntries = rawBackups.filter(item => item.slot === 'recoveryBackupHistory');
  return evaluateBackupTier(historyEntries);
}

function getPlanSourceFrame_ACU(plan: RecoveryPlan_ACU): TableStorageFrameV2_ACU | null {
  if (!Number.isInteger(plan.sourceMessageIndex)) return null;
  const message = plan.chat[plan.sourceMessageIndex as number];
  const tagData = readIsolatedTagData_ACU(message, plan.isolationKey) as Record<string, any> | null;
  if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) return null;
  if (plan.kind === 'restored_from_recovery_backup') {
    const slot = plan.recoveryBackupSourceSlot;
    const backup = slot?.slot === 'recoveryBackupHistory' && Number.isInteger(slot.historyIndex)
      ? (Array.isArray(tagData.recoveryBackupHistory) ? tagData.recoveryBackupHistory[slot.historyIndex as number] : undefined)
      : tagData.recoveryBackup;
    const backupFrame = backup?.storageFrame;
    return backupFrame && typeof backupFrame === 'object' ? (backupFrame as TableStorageFrameV2_ACU) : null;
  }
  if (!isV2TagData_ACU(tagData)) return null;
  return tagData.storageFrame;
}
function planAffectedFramesUnchanged_ACU(plan: RecoveryPlan_ACU): string | null {
  // 单根收敛会改写多个 full 帧：任一受影响帧在计划创建后变化，计划即失效。
  // 校验全部冗余 full 帧 + 根帧指纹，缺一即拒绝（P4-5）。
  for (const item of plan.redundantFrameFingerprints || []) {
    const message = plan.chat[item.messageIndex as number];
    const tagData = readIsolatedTagData_ACU(message, plan.isolationKey);
    const frame = isV2TagData_ACU(tagData) ? tagData.storageFrame : null;
    if (!frame || getFrameFingerprint_ACU(frame) !== item.fingerprint) {
      return `受影响帧已变化：messageIndex=${item.messageIndex}。`;
    }
  }
  for (const item of plan.affectedTagDataFingerprints || []) {
    if (getTagDataFingerprint_ACU(plan.chat, plan.isolationKey, item.messageIndex) !== item.fingerprint) {
      return `过渡根放置目标楼层已变化：messageIndex=${item.messageIndex}，请重新发起当前操作。`;
    }
  }
  const sourceFrame = getPlanSourceFrame_ACU(plan);
  if (!sourceFrame || getFrameFingerprint_ACU(sourceFrame) !== plan.sourceFrameFingerprint) {
    return '恢复源 frame 已变化，请重新发起当前操作。';
  }
  return null;
}
/** 单条消息上 recoveryBackupHistory 保留的上限：不覆盖首份 recoveryBackup，同时防止重复建档导致历史无限增长。 */
const MAX_RECOVERY_BACKUP_HISTORY_ENTRIES_ACU = 5;

function getRecoveryBackupContentFingerprint_ACU(
  backup: Partial<TableV2RecoveryBackup_ACU> | null | undefined,
): string {
  return JSON.stringify({
    ...(backup?.recoveryKind === 'blank_start_reset' ? { recoveryKind: 'blank_start_reset' } : {}),
    storageFrame: backup?.storageFrame ?? null,
    ...(backup?.rawIsolatedData !== undefined ? { rawIsolatedData: backup.rawIsolatedData } : {}),
    spv79TransitionCheckpoint: backup?.spv79TransitionCheckpoint ?? null,
    compatTransitionCheckpoint: backup?.compatTransitionCheckpoint ?? null,
  });
}

function attachRecoveryBackupPreservingExisting_ACU(
  tagData: Record<string, any>,
  newBackup: TableV2RecoveryBackup_ACU,
): void {
  const existing = tagData.recoveryBackup;
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    const newBackupFingerprint = getRecoveryBackupContentFingerprint_ACU(newBackup);
    if (getRecoveryBackupContentFingerprint_ACU(existing) === newBackupFingerprint) {
      return;
    }
    const history: TableV2RecoveryBackup_ACU[] = Array.isArray(tagData.recoveryBackupHistory)
      ? clone_ACU(tagData.recoveryBackupHistory)
      : [];
    const deduped = history.filter(item => getRecoveryBackupContentFingerprint_ACU(item) !== newBackupFingerprint);
    deduped.push(clone_ACU(newBackup));
    if (deduped.length > MAX_RECOVERY_BACKUP_HISTORY_ENTRIES_ACU) {
      const trimmedCount = deduped.length - MAX_RECOVERY_BACKUP_HISTORY_ENTRIES_ACU;
      deduped.splice(0, trimmedCount);
      logWarn_ACU(
        `[V2 Recovery] recoveryBackupHistory 超过上限（${MAX_RECOVERY_BACKUP_HISTORY_ENTRIES_ACU}），已裁剪最早的 ${trimmedCount} 份历史备份。`,
      );
    }
    tagData.recoveryBackupHistory = deduped;
    return;
  }
  tagData.recoveryBackup = clone_ACU(newBackup);
}

function downgradeFullCheckpointToFallbackOnMessage_ACU(
  chat: any[],
  isolationKey: string,
  messageIndex: number,
  options: {
    createdAt: number;
    recoveryKind: TableV2RecoveryBackup_ACU['recoveryKind'];
    sourceMessageIndex: number;
  },
): boolean {
  const message = chat[messageIndex];
  if (!message || message.is_user) return false;
  const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
  if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) return false;
  const rawFrame = tagData.storageFrame as Record<string, any> | undefined;
  if (!rawFrame || typeof rawFrame !== 'object' || Array.isArray(rawFrame)) return false;
  const originalCheckpoint = rawFrame.checkpoint;
  if (!originalCheckpoint || typeof originalCheckpoint !== 'object' || originalCheckpoint.kind !== 'full') {
    return false;
  }

  const originalFrame = clone_ACU(rawFrame) as TableStorageFrameV2_ACU;
  const rawEntries = rawFrame.logEntries;
  const existingEntries: TableMutationLogEntryV2_ACU[] = Array.isArray(rawEntries)
    ? clone_ACU(rawEntries)
    : (rawEntries && typeof rawEntries === 'object' ? [clone_ACU(rawEntries)] : []);
  const finiteSeqs = existingEntries.map(entry => Number(entry?.seq)).filter(Number.isFinite);
  const minSeq = finiteSeqs.length > 0 ? Math.min(...finiteSeqs) : 1;
  const seq = Math.min(0, minSeq - 1);
  const fallbackData = clone_ACU(originalCheckpoint.data || {}) as Record<string, any>;
  const sheetCheckpoints = rawFrame.perSheetCheckpoints;
  if (sheetCheckpoints && typeof sheetCheckpoints === 'object' && !Array.isArray(sheetCheckpoints)) {
    for (const [sheetKey, sheetCheckpoint] of Object.entries(sheetCheckpoints)) {
      const cp = sheetCheckpoint as Record<string, any> | null | undefined;
      if (
        !sheetKey.startsWith('sheet_')
        || !cp
        || cp.kind !== 'sheet_full'
        || cp.sheetKey !== sheetKey
        || !cp.data
        || typeof cp.data !== 'object'
        || Array.isArray(cp.data)
      ) continue;
      if (cp.timeline !== undefined) continue;
      fallbackData[sheetKey] = clone_ACU(cp.data);
    }
  }
  const messageAiFloor = countAiFloorInChat_ACU(chat, messageIndex);
  const preservedSchedule = sanitizeScheduleSummaryMapV2_ACU(originalCheckpoint.scheduleSummary, {
    maxAiFloor: messageAiFloor,
    dropEmptyEntries: true,
  });
  const originalEvent = originalCheckpoint.event && typeof originalCheckpoint.event === 'object' && !Array.isArray(originalCheckpoint.event)
    ? originalCheckpoint.event as Record<string, unknown>
    : undefined;
  const downgradeEntry: TableMutationLogEntryV2_ACU = {
    seq,
    entryId: `downgraded-checkpoint-${messageIndex}-${originalCheckpoint.createdAt || options.createdAt}`,
    createdAt: originalCheckpoint.createdAt || options.createdAt,
    source: 'system',
    targetMessageIndex: messageIndex,
    aiFloor: messageAiFloor,
    filledSheetKeys: extractValidEventSheetKeys_ACU(originalEvent?.filledSheetKeys),
    changedSheetKeys: extractValidEventSheetKeys_ACU(originalEvent?.changedSheetKeys),
    groupKeys: extractValidEventSheetKeys_ACU(originalEvent?.groupKeys),
    operations: [{ kind: 'data_replace', data: fallbackData as TableDataObject_ACU, reason: 'checkpoint_fallback' }],
    writeSet: [{ kind: 'all' }],
    ...(Object.keys(preservedSchedule).length > 0 ? { checkpointScheduleSummary: preservedSchedule } : {}),
  };
  const downgradedFrame: TableStorageFrameV2_ACU = {
    version: 2,
    ...(rawFrame.headRevision !== undefined ? { headRevision: rawFrame.headRevision } : {}),
    logEntries: [downgradeEntry, ...existingEntries],
    ...(rawFrame.perSheetCheckpoints ? { perSheetCheckpoints: clone_ACU(rawFrame.perSheetCheckpoints) } : {}),
    ...(rawFrame.sheetTimelineEvents !== undefined ? { sheetTimelineEvents: clone_ACU(rawFrame.sheetTimelineEvents) } : {}),
    ...(rawFrame.manualRefillProgress ? { manualRefillProgress: clone_ACU(rawFrame.manualRefillProgress) } : {}),
  };
  const isolatedData = cloneIsolatedData_ACU(message) as Record<string, any>;
  const nextTagData: Record<string, any> = {
    ...isolatedData[isolationKey],
    _acu_storage_version: 2 as const,
    storageFrame: downgradedFrame,
  };
  attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
    version: 1,
    createdAt: options.createdAt,
    recoveryKind: options.recoveryKind,
    sourceMessageIndex: options.sourceMessageIndex,
    failedMessageIndex: messageIndex,
    storageFrame: originalFrame,
  });
  isolatedData[isolationKey] = nextTagData;
  message.TavernDB_ACU_IsolatedData = isolatedData;
  return true;
}

function removeTransitionCheckpointsUpToIndex_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
  backupOptions?: {
    createdAt: number;
    recoveryKind: TableV2RecoveryBackup_ACU['recoveryKind'];
    sourceMessageIndex: number;
  },
): number[] {
  const removedIndices: number[] = [];
  const upperBound = Math.min(chat.length - 1, maxMessageIndex);
  for (let messageIndex = 0; messageIndex <= upperBound; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
    if (!('compatTransitionCheckpoint' in tagData) && !('spv79TransitionCheckpoint' in tagData)) continue;
    const isolatedData = cloneIsolatedData_ACU(message);
    const nextTag = isolatedData[isolationKey] as Record<string, any> | undefined;
    if (nextTag && typeof nextTag === 'object' && !Array.isArray(nextTag)) {
      const prevCompat = nextTag.compatTransitionCheckpoint;
      const prevSpv79 = nextTag.spv79TransitionCheckpoint;
      if (backupOptions && (prevCompat !== undefined || prevSpv79 !== undefined)) {
        const isSameOpBackup = (entry: any): boolean => (
          Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))
          && entry.createdAt === backupOptions.createdAt
          && entry.recoveryKind === backupOptions.recoveryKind
          && entry.sourceMessageIndex === backupOptions.sourceMessageIndex
          && entry.failedMessageIndex === messageIndex
        );
        const mergeTransitionsInto = (entry: Record<string, any>): void => {
          if (prevCompat !== undefined && entry.compatTransitionCheckpoint === undefined) {
            entry.compatTransitionCheckpoint = clone_ACU(prevCompat);
          }
          if (prevSpv79 !== undefined && entry.spv79TransitionCheckpoint === undefined) {
            entry.spv79TransitionCheckpoint = clone_ACU(prevSpv79);
          }
        };
        const historyList = Array.isArray(nextTag.recoveryBackupHistory) ? nextTag.recoveryBackupHistory : null;
        const lastHistory = historyList && historyList.length > 0 ? historyList[historyList.length - 1] : null;
        if (isSameOpBackup(nextTag.recoveryBackup)) {
          mergeTransitionsInto(nextTag.recoveryBackup);
        } else if (isSameOpBackup(lastHistory)) {
          mergeTransitionsInto(lastHistory);
        } else {
          attachRecoveryBackupPreservingExisting_ACU(nextTag, {
            version: 1,
            createdAt: backupOptions.createdAt,
            recoveryKind: backupOptions.recoveryKind,
            sourceMessageIndex: backupOptions.sourceMessageIndex,
            failedMessageIndex: messageIndex,
            ...(prevCompat !== undefined ? { compatTransitionCheckpoint: clone_ACU(prevCompat) } : {}),
            ...(prevSpv79 !== undefined ? { spv79TransitionCheckpoint: clone_ACU(prevSpv79) } : {}),
          });
        }
      }
      delete nextTag.compatTransitionCheckpoint;
      delete nextTag.spv79TransitionCheckpoint;
      message.TavernDB_ACU_IsolatedData = isolatedData;
      removedIndices.push(messageIndex);
    }
  }
  return removedIndices;
}

function buildRecoveredCandidateChat_ACU(plan: RecoveryPlan_ACU): any[] {
  const sourceMessageIndex = plan.sourceMessageIndex;
  if (!Number.isInteger(sourceMessageIndex)) throw new Error('恢复计划缺少 sourceMessageIndex。');
  const candidateChat = clone_ACU(plan.chat);
  if (plan.kind === 'compat_tolerant_replay_fixation') {
    // 过渡根写在 tagData.compatTransitionCheckpoint，不改写任何 storageFrame：原始
    // 历史（含被宽容的坏 entry）原样保留，可随时删除过渡根回到兼容读取。
    const placements = plan.compatTransitionPlacements || [];
    if (placements.length === 0) throw new Error('兼容回放固化计划缺少过渡根放置。');
    applyCompatTransitionPlacementsToChat_ACU(candidateChat, plan.isolationKey, placements);
    return candidateChat;
  }
  if (plan.kind === 'redundant_full_checkpoint_convergence') {
    // 多消息降级：保留末位 full（回放根）不动，其余 full 帧无损降级为
    // data_replace fallback entry，原帧整体入 recoveryBackup。
    // 根帧 data 已含全部累计状态（convergence full 由该根之上的 replay 构造），
    // 降级多余 full 后回放输出必须与降级前完全一致（P4-6 强校验）。
    const redundantIndices = plan.redundantFullIndices || [];
    if (redundantIndices.length === 0) throw new Error('单 full 收敛计划缺少冗余 full 帧索引。');
    for (const messageIndex of redundantIndices) {
      const message = candidateChat[messageIndex as number];
      if (!message) throw new Error(`降级目标消息缺失：messageIndex=${messageIndex}。`);
      const tagData = readIsolatedTagData_ACU(message, plan.isolationKey);
      if (!isV2TagData_ACU(tagData)) throw new Error(`降级目标消息不再包含 V2 storage frame：messageIndex=${messageIndex}。`);
      const originalFrame = clone_ACU(tagData.storageFrame);
      const originalCheckpoint = originalFrame.checkpoint;
      const originalEntries = originalFrame.logEntries || [];
      // data_replace 是完整替换语义，必须排在原日志之后且 seq 大于所有原日志，
      // 否则会被回放当成“替换基底之前的普通日志”而重新应用，破坏替换语义。
      const fallbackSeq = originalEntries.reduce((max, entry) => Math.max(max, entry.seq || 0), 0) + 1;
      const fallbackEntry = {
        seq: fallbackSeq,
        entryId: `redundant-full-fallback-${messageIndex}`,
        createdAt: originalCheckpoint?.createdAt ?? Date.now(),
        source: 'system' as const,
        targetMessageIndex: messageIndex,
        aiFloor: countAiFloorInChat_ACU(plan.chat, messageIndex),
        filledSheetKeys: originalCheckpoint?.event?.filledSheetKeys ?? [],
        changedSheetKeys: originalCheckpoint?.event?.changedSheetKeys ?? [],
        groupKeys: originalCheckpoint?.event?.groupKeys ?? [],
        operations: [{ kind: 'data_replace' as const, data: clone_ACU(originalCheckpoint?.data || {}) as TableDataObject_ACU, reason: 'checkpoint_fallback' as const }],
      };
      const downgradedFrame: TableStorageFrameV2_ACU = {
        version: 2,
        headRevision: 'redundant-full-downgraded',
        logEntries: [...originalEntries, fallbackEntry],
        ...(originalFrame.perSheetCheckpoints ? { perSheetCheckpoints: clone_ACU(originalFrame.perSheetCheckpoints) } : {}),
        ...(originalFrame.sheetTimelineEvents !== undefined ? { sheetTimelineEvents: clone_ACU(originalFrame.sheetTimelineEvents) } : {}),
        ...(originalFrame.manualRefillProgress ? { manualRefillProgress: clone_ACU(originalFrame.manualRefillProgress) } : {}),
      };
      const isolatedData = cloneIsolatedData_ACU(message) as Record<string, any>;
      const nextTagData: Record<string, any> = {
        ...isolatedData[plan.isolationKey],
        _acu_storage_version: 2 as const,
        storageFrame: downgradedFrame,
      };
      attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
        version: 1,
        createdAt: Date.now(),
        recoveryKind: plan.kind,
        sourceMessageIndex,
        failedMessageIndex: messageIndex,
        storageFrame: originalFrame,
      });
      isolatedData[plan.isolationKey] = nextTagData;
      message.TavernDB_ACU_IsolatedData = isolatedData;
    }
    return candidateChat;
  }

  const sourceMessage = candidateChat[sourceMessageIndex as number];
  const sourceTagData = readIsolatedTagData_ACU(sourceMessage, plan.isolationKey) as Record<string, any> | null;
  if (plan.kind !== 'restored_from_recovery_backup' && !isV2TagData_ACU(sourceTagData)) {
    throw new Error('恢复源消息不再包含 V2 storage frame。');
  }
  if (plan.kind === 'restored_from_recovery_backup' && (!sourceTagData || typeof sourceTagData !== 'object' || Array.isArray(sourceTagData))) {
    throw new Error('恢复源消息不再包含有效的隔离数据槽。');
  }

  const now = Date.now();
  const scheduleSummary = plan.kind === 'temporary_sheet_anchor_convergence'
    ? collectScheduleSummaryFromFramesV2_ACU(plan.chat, plan.isolationKey, { maxMessageIndex: sourceMessageIndex })
    : undefined;
  const checkpointBuild = buildCanonicalFullCheckpoint_ACU({
    createdAt: now,
    reason: 'integrity_repair',
    data: plan.candidateData,
    ...(scheduleSummary && Object.keys(scheduleSummary).length > 0 ? { scheduleSummary } : {}),
  });
  if (!checkpointBuild.checkpoint) throw new Error(checkpointBuild.error);

  if (plan.kind === 'temporary_sheet_anchor_convergence') {
    for (const redundantIndex of plan.redundantFullIndices || []) {
      if (redundantIndex === sourceMessageIndex) continue;
      downgradeFullCheckpointToFallbackOnMessage_ACU(candidateChat, plan.isolationKey, redundantIndex, {
        createdAt: now,
        recoveryKind: plan.kind,
        sourceMessageIndex,
      });
    }
    removeTransitionCheckpointsUpToIndex_ACU(candidateChat, plan.isolationKey, sourceMessageIndex - 1, {
      createdAt: now,
      recoveryKind: plan.kind,
      sourceMessageIndex,
    });
  }

  const isolatedData = cloneIsolatedData_ACU(sourceMessage) as Record<string, any>;
  const existingSourceTag = isolatedData[plan.isolationKey] && typeof isolatedData[plan.isolationKey] === 'object' && !Array.isArray(isolatedData[plan.isolationKey])
    ? isolatedData[plan.isolationKey] as Record<string, any>
    : {};
  const previousSourceCompatTransition = plan.kind === 'temporary_sheet_anchor_convergence'
    ? existingSourceTag.compatTransitionCheckpoint
    : undefined;
  const previousSourceSpv79Transition = plan.kind === 'temporary_sheet_anchor_convergence'
    ? existingSourceTag.spv79TransitionCheckpoint
    : undefined;
  // 修复的是已验证的 checkpoint 基底，不是把其后 artifact 一并抹掉。
  // 只有已被诊断为完整可替换的孤立 frame/临时补锚才收敛为纯 checkpoint。
  const recoveredFrame: TableStorageFrameV2_ACU = plan.kind === 'repaired_full_checkpoint'
    ? { ...clone_ACU((sourceTagData as { storageFrame: TableStorageFrameV2_ACU }).storageFrame), checkpoint: checkpointBuild.checkpoint }
    : { version: 2, checkpoint: checkpointBuild.checkpoint, logEntries: [] };
  const nextTagData: Record<string, any> = {
    ...isolatedData[plan.isolationKey],
    _acu_storage_version: 2 as const,
    storageFrame: recoveredFrame,
  };
  if (plan.kind === 'temporary_sheet_anchor_convergence') {
    delete nextTagData.compatTransitionCheckpoint;
    delete nextTagData.spv79TransitionCheckpoint;
  }
  if (plan.kind === 'restored_from_recovery_backup') {
    if (sourceTagData?.recoveryBackup) {
      nextTagData.recoveryBackup = clone_ACU(sourceTagData.recoveryBackup);
    }
    if (Array.isArray(sourceTagData?.recoveryBackupHistory)) {
      nextTagData.recoveryBackupHistory = clone_ACU(sourceTagData.recoveryBackupHistory);
    }
  } else {
    attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
      version: 1,
      createdAt: now,
      recoveryKind: plan.kind,
      sourceMessageIndex,
      failedMessageIndex: sourceMessageIndex,
      storageFrame: clone_ACU((sourceTagData as { storageFrame: TableStorageFrameV2_ACU }).storageFrame),
      ...(previousSourceCompatTransition !== undefined ? { compatTransitionCheckpoint: clone_ACU(previousSourceCompatTransition) } : {}),
      ...(previousSourceSpv79Transition !== undefined ? { spv79TransitionCheckpoint: clone_ACU(previousSourceSpv79Transition) } : {}),
    });
  }
  isolatedData[plan.isolationKey] = nextTagData;
  sourceMessage.TavernDB_ACU_IsolatedData = isolatedData;
  return candidateChat;
}
async function validateRecoveredCandidateReplay_ACU(plan: RecoveryPlan_ACU, candidateChat: any[]): Promise<void> {
  const replay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, plan.isolationKey, {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
  });
  if (!replay) throw new Error('恢复候选未产生可回放表数据。');
  if (replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) throw new Error('恢复候选仍依赖临时 Sheet 补锚。');
  if (plan.kind === 'compat_tolerant_replay_fixation') {
    // 每个放置楼层的 bounded 严格回放都必须以过渡根为基底：追平/写前门闸做的正是
    // bounded 回放，只验证无界回放通过不足以证明它们不再被拒绝。
    for (const placement of plan.compatTransitionPlacements || []) {
      const bounded = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, plan.isolationKey, {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
        maxMessageIndex: placement.messageIndex,
      });
      if (!bounded) throw new Error(`过渡根楼层 #${placement.messageIndex} 的 bounded 回放未产生表数据。`);
      if (bounded.baseKind !== 'compat_transition_checkpoint') {
        throw new Error(`过渡根楼层 #${placement.messageIndex} 的 bounded 回放未以过渡根为基底（baseKind=${bounded.baseKind}）。`);
      }
    }
    if (getTableDataFingerprint_ACU(replay.data) !== getTableDataFingerprint_ACU(plan.candidateData)) {
      throw new Error('固化后严格回放结果与诊断时的探针结果不一致，拒绝提交。');
    }
    return;
  }
  // 单 full 收敛：收敛前（原始 chat）必须可完整回放，且收敛前后 replay 指纹必须完全一致，否则拒绝提交。
  // 在 validate 内重算基线而非依赖诊断期存档，可覆盖 diagnose 与 commit 之间任何帧的外部改动。
  if (plan.kind === 'redundant_full_checkpoint_convergence') {
    const baselineReplay = await loadTableStateFromFramesV2Detailed_ACU(plan.chat, plan.isolationKey, {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    if (!baselineReplay) throw new Error('收敛前原始历史不可回放，拒绝执行单 full 收敛。');
    if (baselineReplay.requiresCheckpointConvergence || baselineReplay.compatibilityRepairs?.length) {
      throw new Error('收敛前原始历史仍依赖临时 Sheet 补锚，拒绝执行单 full 收敛。');
    }
    if (getTableDataFingerprint_ACU(baselineReplay.data) !== getTableDataFingerprint_ACU(replay.data)) {
      throw new Error('单 full 收敛前后 replay 结果不一致，拒绝提交。');
    }
  }
  if (plan.kind === 'temporary_sheet_anchor_convergence' || plan.kind === 'redundant_full_checkpoint_convergence') {
    const singleRootViolation = assertSingleActiveFullCheckpointV2_ACU(
      candidateChat,
      plan.isolationKey,
      `v2_recovery_${plan.kind}`,
    );
    if (singleRootViolation) throw new Error(singleRootViolation);
  }
  // 基底修复后的 suffix 必须被严格回放；其结果不应再与修复时的基底本身相等。
  if (plan.kind !== 'repaired_full_checkpoint'
    && getTableDataFingerprint_ACU(replay.data) !== getTableDataFingerprint_ACU(plan.candidateData)) {
    throw new Error('恢复候选 replay 结果与修复数据不一致。');
  }
}
function repairCandidate_ACU(data: unknown): { candidateData: TableDataObject_ACU | null; idRemap: UpgradeIdRemap_ACU[]; status: 'clean' | 'repairable' | 'requires_confirmation' | 'unrecoverable' } {
  const audit = auditTableDataForUpgrade_ACU(data);
  if (audit.status !== 'repairable') return { candidateData: null, idRemap: [], status: audit.status };
  const repair = repairTableDataFromAudit_ACU(audit);
  return {
    candidateData: repair.requiresConfirmation ? null : repair.candidateData as TableDataObject_ACU,
    idRemap: repair.idRemap,
    status: audit.status,
  };
}
function findOrphanDataReplace_ACU(frame: TableStorageFrameV2_ACU): TableDataObject_ACU | null {
  let candidate: TableDataObject_ACU | null = null;
  for (const entry of frame.logEntries || []) for (const operation of entry?.operations || []) {
    if (operation?.kind === 'data_replace') candidate = operation.data;
  }
  return candidate;
}
type IdentityConflictCategory_ACU = 'empty_shell' | 'duplicate_structure' | 'heterogeneous_with_data' | 'ambiguous_conflict';

function identityConflictRows_ACU(sheet: unknown): unknown[][] {
  if (!sheet || typeof sheet !== 'object' || !Array.isArray((sheet as any).content)) return [];
  return ((sheet as any).content as unknown[][]).slice(1);
}

function identityConflictHeader_ACU(sheet: unknown): string[] {
  if (!sheet || typeof sheet !== 'object' || !Array.isArray((sheet as any).content) || !Array.isArray((sheet as any).content[0])) return [];
  return ((sheet as any).content[0] as unknown[]).map(String);
}

function describeIdentityConflict_ACU(
  collision: PhysicalTableNameCollision_ACU,
  data: unknown,
): { category: IdentityConflictCategory_ACU; detail: string } {
  const dataRecord = (data || {}) as Record<string, unknown>;
  const rowsList = collision.sheetKeys.map(key => identityConflictRows_ACU(dataRecord[key]));
  const headers = collision.sheetKeys.map(key => identityConflictHeader_ACU(dataRecord[key]));
  const nonEmptyRows = rowsList.map(rows => rows.filter(row => row && row.some(cell => cell !== null && cell !== undefined && String(cell).trim() !== '')));
  const allEmpty = nonEmptyRows.every(rows => rows.length === 0);
  const sameHeader = headers.length > 1 && headers.every(header => JSON.stringify(header) === JSON.stringify(headers[0]));
  const sameStructure = sameHeader && rowsList.every(rows => JSON.stringify(rows) === JSON.stringify(rowsList[0]));
  const rowCounts = rowsList.map(rows => rows.length).join(' vs ');

  if (allEmpty) return { category: 'empty_shell', detail: '双方均无数据行（仅表头或空壳）。' };
  if (sameStructure) return { category: 'duplicate_structure', detail: '列结构相同且数据完全一致，是重复 key 而非新数据。' };
  if (sameHeader) {
    const rowIdSets = rowsList.map(rows => new Set(rows.map(row => String((row as unknown[])?.[0] ?? '').trim()).filter(Boolean)));
    const hasSharedRowId = rowIdSets.length === 2 && [...rowIdSets[0]].some(rowId => rowIdSets[1].has(rowId));
    if (hasSharedRowId) {
      return { category: 'ambiguous_conflict', detail: `列结构相同但存在同 row_id 冲突（行数 ${rowCounts}），不能仅凭 row_id 选赢家。` };
    }
    return { category: 'heterogeneous_with_data', detail: `列结构相同但数据行不同（行数 ${rowCounts}），可按 row_id 补并但需要确认旧 key 是否同属一张表。` };
  }
  return {
    category: 'heterogeneous_with_data',
    detail: `列结构不同（${headers.map((header, index) => `${collision.sheetKeys[index]}:[${header.join('、')}]`).join(' vs ')}）且存在数据。`,
  };
}

function formatIdentityConflictCategoryLabel_ACU(category: IdentityConflictCategory_ACU): string {
  switch (category) {
    case 'empty_shell': return '空表结构';
    case 'duplicate_structure': return '重复表结构';
    case 'heterogeneous_with_data': return '含数据的不同结构';
    case 'ambiguous_conflict': return '同编号行冲突';
  }
}

function formatIdentityConflictReasonLabel_ACU(reason: PhysicalTableNameCollision_ACU['reason']): string {
  return reason === 'homophone_distinct_names' ? '不同表名拼音相同' : '同一表名存在多个历史标识';
}

function formatRecoveryBackupKindLabel_ACU(kind: string | undefined): string {
  switch (kind) {
    case 'repaired_full_checkpoint': return '全量快照修复前备份';
    case 'confirmed_orphan_data_replace': return '孤立全量替换提升前备份';
    case 'temporary_sheet_anchor_convergence': return '临时表补锚收敛前备份';
    case 'redundant_full_checkpoint_convergence': return '多余全量快照降级前备份';
    case 'restored_from_recovery_backup': return '备份恢复前留存';
    case 'compat_tolerant_replay_fixation': return '兼容回放固化前备份';
    case 'current_table_archive': return '以当前表格建新存档前备份';
    default: return '历史备份';
  }
}

/**
 * 回放无法自动解决的身份冲突：只保留「不同表拼音同名」（homophone_distinct_names）。
 * 「同一显示名多个 key」（identity_merge_failed）由严格回放按名归并处理，不是恢复阻断项。
 */
function detectUnmergeableIdentityConflicts_ACU(data: unknown): PhysicalTableNameCollision_ACU[] {
  return detectPhysicalTableNameCollisions_ACU((data || {}) as Record<string, unknown>)
    .filter(collision => collision.reason === 'homophone_distinct_names');
}

function buildIdentityConflictSummary_ACU(
  isolationKey: string,
  sourceMessageIndex: number,
  conflicts: PhysicalTableNameCollision_ACU[],
  data: unknown,
): V2RecoverySummary_ACU {
  const detail = conflicts
    .map(collision => {
      const described = describeIdentityConflict_ACU(collision, data);
      return `表名「${collision.physicalTableName}」← ${collision.sheetNames.map((name, index) => `「${name}」(${collision.sheetKeys[index]})`).join(' / ')}；原因：${formatIdentityConflictReasonLabel_ACU(collision.reason)}；类型：${formatIdentityConflictCategoryLabel_ACU(described.category)}；${described.detail}`;
    })
    .join('；');
  return {
    status: 'unrecoverable_identity_conflict',
    isolationKey,
    sourceMessageIndex,
    affectedSheetKeys: [...new Set(conflicts.flatMap(collision => collision.sheetKeys))],
    requiresConfirmation: false,
    message: `检测到 ${conflicts.length} 组表名冲突：${detail}同一表名存在多个历史标识时需先完成身份归并；不同表名拼音相同时需重命名其中一张表。已拒绝自动恢复。`,
  };
}
async function diagnoseV2Recovery_ACU(chat: any[], isolationKey: string): Promise<V2RecoveryDiagnosis_ACU> {
  // 在首次 await 前捕获当前聊天作用域（含同步宿主 storageIdentity、chatKey、isolationKey）：
  // 酒馆切换聊天后 currentChatFileIdentifier_ACU 延迟 ~1200ms 才更新，且可能复用同数组引用。
  const capturedScope = captureChatOperationScope_ACU(chat, isolationKey);
  const capturedChatKey = capturedScope.chatKey;
  const frames = getFrames_ACU(chat, isolationKey);
  if (frames.length === 0) {
    const backupEval = evaluateRecoveryBackupsForIsolation_ACU(chat, isolationKey);
    if (backupEval.rawBackupCount === 0) {
      return { summary: { status: 'unrecoverable_no_base', isolationKey, requiresConfirmation: false, message: '当前聊天不存在 V2 历史数据帧。' } };
    }
    if (backupEval.status === 'blocked') {
      return {
        summary: {
          status: 'unrecoverable',
          isolationKey,
          ...(backupEval.sourceMessageIndex !== undefined ? { sourceMessageIndex: backupEval.sourceMessageIndex } : {}),
          requiresConfirmation: false,
          message: backupEval.reason,
        },
      };
    }
    if (backupEval.status === 'none') {
      return { summary: { status: 'unrecoverable_no_base', isolationKey, requiresConfirmation: false, message: backupEval.message } };
    }
    const { chosen, validDataBackups } = backupEval;
    const uniqueBackupIndices = [...new Set(validDataBackups.map(item => item.messageIndex))];
    const summary: V2RecoverySummary_ACU = {
      status: 'recoverable_from_recovery_backup',
      isolationKey,
      sourceMessageIndex: chosen.messageIndex,
      affectedSheetKeys: Object.keys(chosen.resolvedCandidateData).filter(key => key.startsWith('sheet_')),
      requiresConfirmation: false,
      message: `检测到无锚点空历史记录，且仅存在一致的有效恢复备份（消息 #${chosen.messageIndex}，来源：${formatRecoveryBackupKindLabel_ACU(chosen.backup.recoveryKind)}）；可用备份中的全量快照数据重建修复根，原恢复备份将完整保留。`,
    };
    return {
      summary,
      plan: {
        ...summary,
        kind: 'restored_from_recovery_backup',
        chat,
        chatKey: capturedChatKey, scope: capturedScope,
        sourceFrameFingerprint: getFrameFingerprint_ACU(chosen.backup.storageFrame),
        recoveryBackupSourceSlot: {
          slot: chosen.slot,
          ...(chosen.historyIndex !== undefined ? { historyIndex: chosen.historyIndex } : {}),
        },
        affectedTagDataFingerprints: uniqueBackupIndices.map(messageIndex => ({
          messageIndex,
          fingerprint: getTagDataFingerprint_ACU(chat, isolationKey, messageIndex),
        })),
        candidateData: chosen.resolvedCandidateData,
      },
    };
  }
  const latestFull = [...frames].reverse().find(item => item.frame.checkpoint?.kind === 'full');
  if (latestFull?.frame.checkpoint) {
    // 单根不变量：同一隔离键下同一时刻只能存在一个 full checkpoint。
    // 双 full（如 convergence 旧缺陷在 (0,10) 落盘）会让 findLateCheckpointWithSuffixArtifacts_ACU
    // 因 fullCheckpoints.length !== 1 返回 null，导致下方走到「无需恢复」死锁。
    // 必须在其它判定之前识别并给出可恢复路径：保留末位 full（回放根），其余无损降级。
    const fullCheckpoints = frames.filter(item => item.frame.checkpoint?.kind === 'full');
    if (fullCheckpoints.length >=2) {
      const rootIndex = fullCheckpoints[fullCheckpoints.length - 1].messageIndex;
      const redundantIndices = fullCheckpoints.slice(0, -1).map(item => item.messageIndex);
      // 末位 full 是回放根；其 data 已含之前全部累计状态（convergence full 由该根之上的 replay 构造）。
      // 降级多余 full 在数学上不可能改变回放输出 —— 降级前后指纹必须一致，由 P4-6 强校验。
      const rootReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
        updateRuntimeState: false,
        backgroundFixation: 'skip',
      });
      const rootData = rootReplay?.data || latestFull.frame.checkpoint.data;
      const rootIdentityConflicts = detectUnmergeableIdentityConflicts_ACU(rootData);
      if (rootIdentityConflicts.length > 0) {
        return { summary: buildIdentityConflictSummary_ACU(isolationKey, rootIndex, rootIdentityConflicts, rootData) };
      }
      const summary: V2RecoverySummary_ACU = {
        status: 'recoverable_redundant_full_checkpoint',
        isolationKey,
        sourceMessageIndex: rootIndex,
        affectedSheetKeys: [],
        requiresConfirmation: false,
        message: `检测到 ${fullCheckpoints.length} 个全量快照（#${fullCheckpoints.map(item => item.messageIndex).join('、')}）；将保留末位 #${rootIndex} 为唯一回放根，其余（#${redundantIndices.join('、')}）无损降级为全量替换记录，并各自保留原始数据帧备份。`,
      };
      return { summary, plan: {
        ...summary,
        kind: 'redundant_full_checkpoint_convergence',
        chat,
        chatKey: capturedChatKey, scope: capturedScope,
        sourceFrameFingerprint: getFrameFingerprint_ACU(latestFull.frame),
        redundantFullIndices: redundantIndices,
        redundantFrameFingerprints: fullCheckpoints.slice(0, -1).map(item => ({
          messageIndex: item.messageIndex,
          fingerprint: getFrameFingerprint_ACU(item.frame),
        })),
        candidateData: rootData,
      } };
    }
    const repair = repairCandidate_ACU(latestFull.frame.checkpoint.data);
    if (repair.status === 'clean') {
      // P5：不同表拼音同名的物理表名冲突无法由回放自动解决，是需要用户重命名的硬冲突。
      // 同名不同 key（identity_merge_failed）则由严格回放按名归并（模板演进的正常结果），
      // 不在这里判为不可恢复。
      const identityConflicts = detectUnmergeableIdentityConflicts_ACU(latestFull.frame.checkpoint.data);
      if (identityConflicts.length > 0) {
        return { summary: buildIdentityConflictSummary_ACU(isolationKey, latestFull.messageIndex, identityConflicts, latestFull.frame.checkpoint.data) };
      }
      // 诊断是纯读取：不调度后台固化（读取不得隐式改历史，也避免与下方生成的固化 plan 竞争）。
      let replay;
      try {
        replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, { updateRuntimeState: false, backgroundFixation: 'skip' });
      } catch (error) {
        const failedMessageIndex = error instanceof V2ReplayOperationError_ACU
          ? error.messageIndex
          : latestFull.messageIndex;
        return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: failedMessageIndex, requiresConfirmation: false, message: `最新全量快照虽通过静态审计，但完整回放失败：${getErrorMessage_ACU(error)}` } };
      }
      // F2：Tier-1 宽容回放结果是「兼容只读」诊断，不是 temporary_sheet_anchor 模型
      //（无 compatibilityRepairs，下方 AND 门不会命中，历史会被「已通过完整性审计，
      // 无需恢复」误判）。显式返回 recoverable 诊断：数据当前可经宽容回放读取，但
      // 写入/模板提交/追平已被结果契约拒绝；无身份归并的纯 legacy 容忍项会在加载时
      // 后台固化为兼容过渡根，含身份归并的历史则拒绝自动固化，持久修复连 F3（身份归一化）。
      if (replay?.baseKind === 'compat_tolerant_replay') {
        // 宿主聊天此前的普通加载可能已调度后台固化；等它结束再诊断，避免固化写入与
        // 本次 plan 的指纹/放置竞争。后台固化成功则历史已严格可回放，直接复检。
        if (chat === getChatArray_ACU()) {
          await flushPendingCompatTransitionFixations_ACU();
          const recheck = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, { updateRuntimeState: false, backgroundFixation: 'skip' });
          if (recheck?.baseKind !== 'compat_tolerant_replay') {
            return { summary: { status: 'healthy', isolationKey, sourceMessageIndex: latestFull.messageIndex, requiresConfirmation: false, message: '兼容宽容回放结果已在后台固化为过渡根，当前历史可严格回放，无需恢复。' } };
          }
          replay = recheck;
        }
        const identityRemaps = replay.legacyToleranceDiagnosis?.identityRemaps || [];
        const remapDetail = identityRemaps.length > 0
          ? identityRemaps.map(remap => `${remap.fromKey}→${remap.toKey}「${remap.canonicalName}」（覆盖 ${remap.overriddenRows} 行、并入 ${remap.appendedRows} 行）`).join('；')
          : '无';
        const baseMessage = `V2 严格回放失败，当前数据经兼容宽容模式读出（严格错误：${replay.legacyToleranceDiagnosis?.strictError || '未知错误'}）。兼容数据目前仅可读，写入、模板提交与追平会被阻止，直到历史修复完成。已启用兼容规则：${(replay.legacyToleranceDiagnosis?.tolerances || []).join('、') || '无'}；身份归并=${remapDetail}。${identityRemaps.length > 0 ? '含身份归并的兼容结果不会自动固化为过渡根，需要经人工显式确认后固化（归并结果将成为持久历史的身份权威）。' : '无身份归并的兼容结果会在加载时后台固化为过渡根；也可立即固化。'}`;
        const summaryBase: V2RecoverySummary_ACU = {
          status: 'recoverable_compat_tolerant_replay',
          isolationKey,
          sourceMessageIndex: latestFull.messageIndex,
          affectedSheetKeys: [...new Set(identityRemaps.flatMap(remap => [remap.fromKey, remap.toKey]))],
          requiresConfirmation: identityRemaps.length > 0,
          message: baseMessage,
        };
        // 显式恢复路径允许身份归并（用户确认后提交）；固化候选在这里就通过严格探针，
        // 不可固化的历史只返回诊断（无 plan），并把原因写进 message。
        let fixation: Awaited<ReturnType<typeof buildCompatTransitionFixationPlan_ACU>>;
        try {
          fixation = await buildCompatTransitionFixationPlan_ACU(chat, isolationKey, {
            strictFailure: replay.legacyToleranceDiagnosis?.strictFailure,
            allowIdentityRemaps: true,
          });
        } catch (error) {
          return { summary: { ...summaryBase, message: `${baseMessage}自动固化不可用：${getErrorMessage_ACU(error)}` } };
        }
        if (fixation.ok === false) {
          return { summary: { ...summaryBase, message: `${baseMessage}自动固化不可用：${fixation.reason}` } };
        }
        const placementIndices = fixation.placements.map(placement => placement.messageIndex);
        const affectedIndices = collectCompatTransitionAffectedIndices_ACU(chat, isolationKey, fixation.placements);
        const summary: V2RecoverySummary_ACU = {
          ...summaryBase,
          message: `${baseMessage}固化方案：在楼层 #${placementIndices.join('、#')} 写入兼容过渡根（兼容规则：${fixation.tolerances.join('、') || '无'}；行身份修复 ${fixation.rowIdentityRepairs.length} 处），固化后严格回放已通过验证；原始历史数据帧不会被改写。`,
        };
        return { summary, plan: {
          ...summary,
          kind: 'compat_tolerant_replay_fixation',
          chat,
          chatKey: capturedChatKey, scope: capturedScope,
          sourceFrameFingerprint: getFrameFingerprint_ACU(latestFull.frame),
          compatTransitionPlacements: fixation.placements,
          affectedTagDataFingerprints: affectedIndices.map(messageIndex => ({
            messageIndex,
            fingerprint: getTagDataFingerprint_ACU(chat, isolationKey, messageIndex),
          })),
          candidateData: fixation.strictProbeData,
        } };
      }
      // 根快照干净不代表整条历史干净：回放结果里若仍有拼音同名的不同表（回放归并只处理
      // 同名表），必须在此报出，否则会落到下方「无需恢复」。
      const replayIdentityConflicts = detectUnmergeableIdentityConflicts_ACU(replay?.data || {});
      if (replayIdentityConflicts.length > 0) {
        return { summary: buildIdentityConflictSummary_ACU(isolationKey, latestFull.messageIndex, replayIdentityConflicts, replay?.data) };
      }
      if (replay?.requiresCheckpointConvergence && replay.compatibilityRepairs?.length) {
        const source = frames[frames.length - 1];
        const earlierFullFrames = frames.filter(
          item => item.messageIndex !== source.messageIndex && item.frame.checkpoint?.kind === 'full',
        );
        const repairedSheetKeys = [...new Set(replay.compatibilityRepairs.map(item => item.sheetKey))];
        const repairPositions = replay.compatibilityRepairs.map(item => `#${item.messageIndex}/seq=${item.seq}/op=${item.operationIndex}`).join('、');
        const summary: V2RecoverySummary_ACU = {
          status: 'recoverable_temporary_sheet_anchor', isolationKey, sourceMessageIndex: source.messageIndex,
          affectedSheetKeys: repairedSheetKeys,
          compatibilityRepairs: clone_ACU(replay.compatibilityRepairs),
          requiresConfirmation: false,
          message: `检测到历史回放依赖临时 Sheet 补锚（${repairedSheetKeys.join('、')}，位置 ${repairPositions}）；可通过 integrity_repair full checkpoint 自动收敛。`,
        };
        return { summary, plan: {
          ...summary, kind: 'temporary_sheet_anchor_convergence', chat,
          chatKey: capturedChatKey, scope: capturedScope,
          sourceFrameFingerprint: getFrameFingerprint_ACU(source.frame),
          ...(earlierFullFrames.length > 0 ? {
            redundantFullIndices: earlierFullFrames.map(item => item.messageIndex),
            redundantFrameFingerprints: earlierFullFrames.map(item => ({
              messageIndex: item.messageIndex,
              fingerprint: getFrameFingerprint_ACU(item.frame),
            })),
          } : {}),
          candidateData: replay.data,
        } };
      }
      const lateCheckpoint = findLateCheckpointWithSuffixArtifacts_ACU(frames);
      if (lateCheckpoint) {
        return {
          summary: {
            status: 'unrecoverable_late_checkpoint_artifacts',
            isolationKey,
            sourceMessageIndex: lateCheckpoint.checkpointMessageIndex,
            requiresConfirmation: false,
            message: `检测到较晚的全量快照（#${lateCheckpoint.checkpointMessageIndex}）前后均存在历史变更记录；自动前移会改变后缀回放语义，已拒绝自动恢复。请先导出当前聊天的原始数据帧备份并人工核对后，再决定保留该快照或手动重建数据。`,
          },
        };
      }
      const malformedAtOrAfterRoot = findMalformedV2FrameAtOrAfterRoot_ACU(chat, isolationKey);
      if (malformedAtOrAfterRoot) {
        return {
          summary: {
            status: 'unrecoverable',
            isolationKey,
            sourceMessageIndex: malformedAtOrAfterRoot.messageIndex,
            requiresConfirmation: false,
            message: `检测到当前回放起点及之后（第 ${malformedAtOrAfterRoot.aiFloor} AI楼层，消息 #${malformedAtOrAfterRoot.messageIndex}）存在结构损坏的 V2 历史记录：${malformedAtOrAfterRoot.reason}。无法自动修复，请先导出当前聊天的原始数据帧备份。`,
          },
        };
      }
      const isTemplateFallbackRoot = latestFull.frame.checkpoint.fallbackProvenance?.kind === 'manual_refill_template_root';
      return {
        summary: {
          status: 'healthy',
          isolationKey,
          sourceMessageIndex: latestFull.messageIndex,
          requiresConfirmation: false,
          message: isTemplateFallbackRoot
            ? '最新全量快照是可正常回放的手动重填模板临时根；无需完整性恢复，后续边界整理会将其固化为正式快照。'
            : '最新全量快照已通过完整性审计，无需恢复。',
        },
      };
    }
    if (!repair.candidateData) return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: latestFull.messageIndex, requiresConfirmation: false, message: '最新全量快照不可无损自动修复；请先导出原始数据帧备份。' } };
    const ambiguity = findAmbiguousRowIdReference_ACU(frames, latestFull.messageIndex, repair.idRemap);
    if (ambiguity) {
      const message = `重复 row_id 修复会改变后续引用的语义：${ambiguity}；拒绝猜测。`;
      return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: latestFull.messageIndex, requiresConfirmation: false, message } };
    }
    const suffixCount = frames.filter(item => item.messageIndex > latestFull.messageIndex && hasAnyReplayArtifacts_ACU(item.frame)).length
      + (hasReplayArtifactsAfterCheckpoint_ACU(latestFull.frame) ? 1 : 0);
    const summary: V2RecoverySummary_ACU = { status: 'recoverable_repaired_checkpoint', isolationKey, sourceMessageIndex: latestFull.messageIndex, requiresConfirmation: false, message: suffixCount > 0 ? '已生成全量快照修复候选；将保留并严格回放后续历史变更记录。' : '已生成全量快照修复候选。' };
    return { summary, plan: { ...summary, kind: 'repaired_full_checkpoint', chat, chatKey: capturedChatKey, scope: capturedScope, sourceFrameFingerprint: getFrameFingerprint_ACU(latestFull.frame), candidateData: repair.candidateData } };
  }
  for (const item of [...frames].reverse()) {
    if (!isIsolatedDataReplaceFrame_ACU(item.frame)) continue;
    if (hasLaterReplayArtifacts_ACU(frames, item.messageIndex)) return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: item.messageIndex, requiresConfirmation: false, message: '无锚点全量替换记录之后仍存在后续历史变更记录；无法证明替换不会截断数据，拒绝自动恢复。' } };
    const candidateData = findOrphanDataReplace_ACU(item.frame);
    if (!candidateData) continue;
    const repair = repairCandidate_ACU(candidateData);
    if (repair.status !== 'clean' && !repair.candidateData) return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: item.messageIndex, requiresConfirmation: false, message: '无锚点全量替换记录不满足无损自动修复条件。' } };
    const summary: V2RecoverySummary_ACU = { status: 'recoverable_orphan_data_replace', isolationKey, sourceMessageIndex: item.messageIndex, requiresConfirmation: true, message: '检测到无锚点全量替换记录；必须明确确认后才会提升为正式全量快照。' };
    return { summary, plan: { ...summary, kind: 'confirmed_orphan_data_replace', chat, chatKey: capturedChatKey, scope: capturedScope, sourceFrameFingerprint: getFrameFingerprint_ACU(item.frame), candidateData: repair.candidateData || candidateData } };
  }
  // 空信封无锚点状态（手动重填全范围清理删除唯一 full checkpoint 后遗留）：
  // 复用 evaluateRecoveryBackupsForIsolation_ACU 统一收集 recoveryBackup 与 recoveryBackupHistory，
  // 确保与 hasAnyRestorableRecoveryBackup_ACU 对同一聊天给出完全一致的结论。
  const backupEval = evaluateRecoveryBackupsForIsolation_ACU(chat, isolationKey);
  if (backupEval.rawBackupCount > 0) {
    if (backupEval.status === 'blocked') {
      return {
        summary: {
          status: 'unrecoverable',
          isolationKey,
          ...(backupEval.sourceMessageIndex !== undefined ? { sourceMessageIndex: backupEval.sourceMessageIndex } : {}),
          requiresConfirmation: false,
          message: backupEval.reason,
        },
      };
    }
    if (backupEval.status === 'none') {
      return {
        summary: {
          status: 'unrecoverable_no_base',
          isolationKey,
          requiresConfirmation: false,
          message: backupEval.message,
        },
      };
    }
    const { chosen, validDataBackups } = backupEval;
    const uniqueBackupIndices = [...new Set(validDataBackups.map(item => item.messageIndex))];
    const summary: V2RecoverySummary_ACU = {
      status: 'recoverable_from_recovery_backup',
      isolationKey,
      sourceMessageIndex: chosen.messageIndex,
      affectedSheetKeys: Object.keys(chosen.resolvedCandidateData).filter(key => key.startsWith('sheet_')),
      requiresConfirmation: false,
      message: `检测到无锚点空历史记录，且仅存在一致的有效恢复备份（消息 #${chosen.messageIndex}，来源：${formatRecoveryBackupKindLabel_ACU(chosen.backup.recoveryKind)}）；可用备份中的全量快照数据重建修复根，原恢复备份将完整保留。`,
    };
    return {
      summary,
      plan: {
        ...summary,
        kind: 'restored_from_recovery_backup',
        chat,
        chatKey: capturedChatKey, scope: capturedScope,
        sourceFrameFingerprint: getFrameFingerprint_ACU(chosen.backup.storageFrame),
        recoveryBackupSourceSlot: {
          slot: chosen.slot,
          ...(chosen.historyIndex !== undefined ? { historyIndex: chosen.historyIndex } : {}),
        },
        affectedTagDataFingerprints: uniqueBackupIndices.map(messageIndex => ({
          messageIndex,
          fingerprint: getTagDataFingerprint_ACU(chat, isolationKey, messageIndex),
        })),
        candidateData: chosen.resolvedCandidateData,
      },
    };
  }
  return { summary: { status: 'unrecoverable_no_base', isolationKey, requiresConfirmation: false, message: '仅检测到无基线快照的 V2 历史日志；无法编造恢复数据。' } };
}
export async function prepareV2Recovery_ACU(options: { chat?: any[]; isolationKey?: string } = {}): Promise<V2RecoverySummary_ACU> {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const diagnosis = await diagnoseV2Recovery_ACU(chat, isolationKey);
  return diagnosis.plan ? createPlan_ACU(diagnosis.plan) : diagnosis.summary;
}

interface SafeV2RewriteCommitConfig_ACU<TExtra extends Record<string, unknown>> {
  planId: string;
  plan: ScopedRewritePlan_ACU & { isolationKey: string };
  reason: string;
  baselineMessageRefs: any[];
  candidateChat: any[];
  checkUnchanged: () => string | null;
  deletePlan: () => void;
  scopeChangedBeforeLockError: string;
  scopeChangedInLockError: string;
  postSaveScopeChangedError: (kind: V2RecoveryScopeChangeKind_ACU) => string;
  postSaveStateCheckErrorPrefix: string;
  preReloadScopeChangedError: (kind: V2RecoveryScopeChangeKind_ACU) => string;
  duringReloadScopeChangedError: (kind: V2RecoveryScopeChangeKind_ACU) => string;
  extraFields: TExtra;
}

const SAFE_V2_REWRITE_MUTABLE_FIELDS_ACU = ['TavernDB_ACU_IsolatedData', 'TavernDB_ACU_Identity'] as const;
type SafeV2RewriteMutableField_ACU = (typeof SAFE_V2_REWRITE_MUTABLE_FIELDS_ACU)[number];

function serializeOptionalFieldForCompare_ACU(value: unknown): string {
  return value === undefined ? '__undefined__' : JSON.stringify(value);
}

/**
 * 恢复与「以当前表格建立新存档」共用的安全改写提交链（seq-safe-rewrite.mmd / rewrite-impl-1）：
 * 独占维护锁 -> 作用域与帧指纹复核 -> 前缀消息对象身份核对 -> 按受影响楼层原地写回 ->
 * Swipe 归档作废 -> 严格保存 -> 保存失败仅在原聊天内还原受影响楼层（不抹掉新增消息）->
 * 保存后/重载前/重载后均复核作用域 -> SQLite 运行时重载校验。
 */
async function executeSafeV2RewriteCommit_ACU<TExtra extends Record<string, unknown>>(
  config: SafeV2RewriteCommitConfig_ACU<TExtra>,
): Promise<V2RecoveryCommitResult_ACU & Partial<TExtra>> {
  const { planId, plan, baselineMessageRefs, candidateChat, extraFields } = config;
  const failure = (error: string): V2RecoveryCommitResult_ACU & Partial<TExtra> => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
  } as V2RecoveryCommitResult_ACU & Partial<TExtra>);
  const classifyScopeChangeKind = (): V2RecoveryScopeChangeKind_ACU => (
    currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat'
  );
  const scopeChangedFailure = (
    error: string,
    kind: V2RecoveryScopeChangeKind_ACU = classifyScopeChangeKind(),
  ): V2RecoveryCommitResult_ACU & Partial<TExtra> => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
    scopeChanged: true,
    scopeChangeKind: kind,
  } as V2RecoveryCommitResult_ACU & Partial<TExtra>);

  if (!currentScopeMatches_ACU(plan)) {
    config.deletePlan();
    return scopeChangedFailure(config.scopeChangedBeforeLockError);
  }
  const changedBeforeLock = config.checkUnchanged();
  if (changedBeforeLock) {
    config.deletePlan();
    return failure(changedBeforeLock);
  }

  let postSaveTracker: PostSaveChatTracker_ACU | undefined;

  const commitResult = await runTableWriteTransaction_ACU<V2RecoveryCommitResult_ACU & Partial<TExtra>>({
    source: 'system',
    reason: config.reason,
    isolationKey: plan.isolationKey,
    writeSet: [{ kind: 'all' }],
    maintenanceMode: 'exclusive',
  }, async (ctx) => {
    let hostSaved = false;
    try {
      return await ctx.runCommit(async () => {
        if (!currentScopeMatches_ACU(plan)) {
          config.deletePlan();
          return scopeChangedFailure(config.scopeChangedInLockError);
        }
        const changedInLock = config.checkUnchanged();
        if (changedInLock) {
          config.deletePlan();
          return failure(changedInLock);
        }
        // 核对候选构造时的前缀消息对象身份：允许聊天末尾新增用户消息，
        // 但若原前缀楼层被删改或替换，拒绝写回以免覆盖错误楼层。
        if (plan.chat.length < baselineMessageRefs.length) {
          config.deletePlan();
          return failure('提交期间聊天消息已变化，请重新发起当前操作。');
        }
        for (let i = 0; i < baselineMessageRefs.length; i += 1) {
          if (plan.chat[i] !== baselineMessageRefs[i]) {
            config.deletePlan();
            return failure('提交期间聊天消息已变化，请重新发起当前操作。');
          }
        }

        const affectedFloorSnapshots: Array<{
          messageIndex: number;
          message: any;
          fields: Array<{
            field: SafeV2RewriteMutableField_ACU;
            existed: boolean;
            previous: unknown;
            nextExisted: boolean;
            next: unknown;
          }>;
        }> = [];
        const patchLimit = Math.min(candidateChat.length, baselineMessageRefs.length);
        for (let messageIndex = 0; messageIndex < patchLimit; messageIndex += 1) {
          const liveMessage = plan.chat[messageIndex];
          const candidateMessage = candidateChat[messageIndex];
          if (!liveMessage || typeof liveMessage !== 'object' || !candidateMessage || typeof candidateMessage !== 'object') {
            continue;
          }
          const changedFields: Array<{
            field: SafeV2RewriteMutableField_ACU;
            existed: boolean;
            previous: unknown;
            nextExisted: boolean;
            next: unknown;
          }> = [];
          for (const field of SAFE_V2_REWRITE_MUTABLE_FIELDS_ACU) {
            const existed = Object.prototype.hasOwnProperty.call(liveMessage, field);
            const nextExisted = Object.prototype.hasOwnProperty.call(candidateMessage, field);
            const liveVal = liveMessage[field];
            const nextVal = candidateMessage[field];
            if (existed === nextExisted
              && serializeOptionalFieldForCompare_ACU(liveVal) === serializeOptionalFieldForCompare_ACU(nextVal)) {
              continue;
            }
            changedFields.push({
              field,
              existed,
              previous: liveVal === undefined ? undefined : clone_ACU(liveVal),
              nextExisted,
              next: nextVal === undefined ? undefined : clone_ACU(nextVal),
            });
          }
          if (changedFields.length > 0) {
            affectedFloorSnapshots.push({ messageIndex, message: liveMessage, fields: changedFields });
          }
        }

        const swipeBeforeChat = plan.chat.map(message => (
          message && typeof message === 'object'
            ? {
              ...message,
              ...(message.TavernDB_ACU_IsolatedData !== undefined
                ? { TavernDB_ACU_IsolatedData: clone_ACU(message.TavernDB_ACU_IsolatedData) }
                : {}),
            }
            : message
        ));
        for (const floorSnap of affectedFloorSnapshots) {
          for (const fieldChange of floorSnap.fields) {
            if (fieldChange.nextExisted) floorSnap.message[fieldChange.field] = fieldChange.next;
            else delete floorSnap.message[fieldChange.field];
          }
        }
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
          beforeChat: swipeBeforeChat,
          afterChat: plan.chat,
          isolationKey: plan.isolationKey,
          policy: 'invalidate_only',
          source: 'system',
        });
        const swipeSnapshots = swipePatches.map(patch => ({
          messageIndex: patch.messageIndex,
          message: plan.chat[patch.messageIndex],
          existed: patch.existed,
          previous: patch.previous,
          next: patch.next,
        }));
        if (swipePatches.length > 0) applyNativeSwipeStatePatches_ACU(plan.chat, swipePatches);

        const writtenCloneSigByIndex = new Map<number, WrittenCloneSignature_ACU>();
        for (const floorSnap of affectedFloorSnapshots) {
          const sig = captureWrittenCloneSignature_ACU(floorSnap.messageIndex, floorSnap.message);
          if (sig) writtenCloneSigByIndex.set(floorSnap.messageIndex, sig);
        }
        for (const swipeSnap of swipeSnapshots) {
          if (!writtenCloneSigByIndex.has(swipeSnap.messageIndex)) {
            const sig = captureWrittenCloneSignature_ACU(swipeSnap.messageIndex, swipeSnap.message);
            if (sig) writtenCloneSigByIndex.set(swipeSnap.messageIndex, sig);
          }
        }
        postSaveTracker = {
          baselineMessages: new Set(baselineMessageRefs.filter(msg => msg && typeof msg === 'object')),
          writtenCloneSignatures: [...writtenCloneSigByIndex.values()],
        };
        try {
          await saveChatToHostStrict_ACU();
        } catch (error) {
          // 必须在还原字段前基于写入值完成原聊天与克隆目标判定
          const stillInOriginalChat = currentChatMatchesAfterSave_ACU(plan, postSaveTracker);
          const clonedTargets = new Map<number, any>();
          // 分支聊天也可能包含完全相同的写入值，只有原聊天可以按签名找回宿主替换的消息。
          if (stillInOriginalChat) {
            const liveChat = getChatArray_ACU();
            for (const { messageIndex, message } of [...affectedFloorSnapshots, ...swipeSnapshots]) {
              if (clonedTargets.has(messageIndex)) continue;
              const clonedTarget = findClonedTargetMessageInLiveChat_ACU(
                liveChat,
                message,
                writtenCloneSigByIndex.get(messageIndex),
              );
              if (clonedTarget) clonedTargets.set(messageIndex, clonedTarget);
            }
          }

          const restoreFieldOnTarget = (
            target: any,
            field: SafeV2RewriteMutableField_ACU,
            existed: boolean,
            previous: unknown,
          ): void => {
            if (!target || typeof target !== 'object') return;
            if (existed) target[field] = previous === undefined ? undefined : clone_ACU(previous);
            else delete target[field];
          };
          // 被本次写入改动过的原消息对象一律还原其字段（切换聊天会载入新对象，还原旧对象不影响新聊天）；
          // 原聊天命中唯一克隆签名的新对象同步还原。
          for (const floorSnap of affectedFloorSnapshots) {
            const clonedTarget = clonedTargets.get(floorSnap.messageIndex);
            for (const fieldChange of floorSnap.fields) {
              restoreFieldOnTarget(floorSnap.message, fieldChange.field, fieldChange.existed, fieldChange.previous);
              if (clonedTarget) {
                restoreFieldOnTarget(clonedTarget, fieldChange.field, fieldChange.existed, fieldChange.previous);
              }
            }
          }
          for (const swipeSnap of swipeSnapshots) {
            const clonedTarget = clonedTargets.get(swipeSnap.messageIndex);
            const restoreSwipe = (target: any): void => {
              if (!target || typeof target !== 'object') return;
              if (swipeSnap.existed) target[NATIVE_SWIPE_TABLE_FIELD_ACU] = swipeSnap.previous;
              else delete target[NATIVE_SWIPE_TABLE_FIELD_ACU];
            };
            restoreSwipe(swipeSnap.message);
            if (clonedTarget) {
              restoreSwipe(clonedTarget);
            }
          }

          if (!stillInOriginalChat) {
            config.deletePlan();
            return scopeChangedFailure(
              `宿主保存失败，且期间聊天已切换，未改动当前聊天内存：${getErrorMessage_ACU(error)}`,
              'chat',
            );
          }
          const message = `宿主保存失败，已恢复内存聊天：${getErrorMessage_ACU(error)}`;
          if (getCurrentIsolationKey_ACU() !== plan.scope.isolationKey) {
            config.deletePlan();
            return scopeChangedFailure(message, 'isolation');
          }
          return failure(message);
        }
        hostSaved = true;

        config.deletePlan();
        if (!currentScopeMatchesAfterSave_ACU(plan, postSaveTracker)) {
          const scopeChangeKind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesAfterSave_ACU(plan, postSaveTracker) ? 'isolation' : 'chat';
          return {
            ...extraFields,
            status: 'committed_postcondition_failed',
            planId,
            error: config.postSaveScopeChangedError(scopeChangeKind),
            scopeChanged: true,
            scopeChangeKind,
          };
        }
        return { ...extraFields, status: 'committed', planId };
      });
    } catch (error) {
      if (hostSaved) {
        return {
          ...extraFields,
          status: 'committed_postcondition_failed',
          planId,
          error: `${config.postSaveStateCheckErrorPrefix}${getErrorMessage_ACU(error)}`,
        };
      }
      return failure(getErrorMessage_ACU(error));
    }
  });
  if (commitResult.status !== 'committed') return commitResult;

  const expectedStorageMode = getCurrentStorageMode();
  try {
    if (expectedStorageMode === 'sqlite') {
      if (!currentScopeMatchesAfterSave_ACU(plan, postSaveTracker)) {
        const scopeChangeKind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesAfterSave_ACU(plan, postSaveTracker) ? 'isolation' : 'chat';
        return {
          ...commitResult,
          status: 'committed_postcondition_failed',
          error: config.preReloadScopeChangedError(scopeChangeKind),
          scopeChanged: true,
          scopeChangeKind,
        };
      }
      await reloadStorageProvider();
      if (didSqliteFallbackAfterReload_ACU(expectedStorageMode)) {
        throw new Error('SQLite 运行时重载后已静默回退到 native provider。');
      }
    }
    if (!currentScopeMatchesAfterSave_ACU(plan, postSaveTracker)) {
      const scopeChangeKind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesAfterSave_ACU(plan, postSaveTracker) ? 'isolation' : 'chat';
      return {
        ...commitResult,
        status: 'committed_postcondition_failed',
        error: config.duringReloadScopeChangedError(scopeChangeKind),
        scopeChanged: true,
        scopeChangeKind,
      };
    }
    return commitResult;
  } catch (error) {
    return { ...commitResult, status: 'committed_postcondition_failed', error: getErrorMessage_ACU(error) };
  }
}

export async function commitPreparedV2Recovery_ACU(
  planId: string,
  options: CommitPreparedV2RecoveryOptions_ACU = {},
): Promise<V2RecoveryCommitResult_ACU> {
  const plan = plans_ACU.get(planId);
  const failure = (error: string): V2RecoveryCommitResult_ACU => ({ status: 'commit_failed_rolled_back', planId, error });
  if (!plan) return failure('恢复计划不存在或已失效，请重新发起当前操作。');
  if (plan.requiresConfirmation) {
    if (plan.kind === 'compat_tolerant_replay_fixation') {
      if (options.confirmCompatTolerantFixation !== true) {
        return failure('含 sheetKey 身份归并的兼容回放固化必须显式确认。');
      }
    } else if (options.confirmOrphanDataReplace !== true) {
      return failure('无锚点 data_replace 恢复必须显式确认。');
    }
  }
  if (!currentScopeMatches_ACU(plan)) {
    plans_ACU.delete(planId);
    const kind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat';
    return { status: 'commit_failed_rolled_back', planId, error: '恢复计划作用域已变化，请重新发起当前操作。', scopeChanged: true, scopeChangeKind: kind };
  }
  const affectedChanged = planAffectedFramesUnchanged_ACU(plan);
  if (affectedChanged) {
    plans_ACU.delete(planId);
    return failure(affectedChanged);
  }

  const baselineMessageRefs = [...plan.chat];
  let candidateChat: any[];
  try {
    candidateChat = buildRecoveredCandidateChat_ACU(plan);
  } catch (error) {
    return failure(`恢复候选构造失败：${getErrorMessage_ACU(error)}`);
  }
  try {
    await validateRecoveredCandidateReplay_ACU(plan, candidateChat);
  } catch (error) {
    return failure(`恢复候选 replay 校验失败，未保存任何更改：${getErrorMessage_ACU(error)}`);
  }

  return executeSafeV2RewriteCommit_ACU({
    planId,
    plan,
    reason: 'v2_integrity_recovery',
    baselineMessageRefs,
    candidateChat,
    checkUnchanged: () => planAffectedFramesUnchanged_ACU(plan),
    deletePlan: () => { plans_ACU.delete(planId); },
    scopeChangedBeforeLockError: '恢复计划作用域已变化，请重新发起当前操作。',
    scopeChangedInLockError: '恢复计划作用域已变化，请重新发起当前操作。',
    postSaveScopeChangedError: kind => (kind === 'isolation' ? '宿主保存后隔离标识已切换。' : '宿主保存后聊天已切换。'),
    postSaveStateCheckErrorPrefix: '宿主保存后状态核对失败：',
    preReloadScopeChangedError: kind => (kind === 'isolation' ? '宿主保存后重载前隔离标识已切换。' : '宿主保存后重载前聊天已切换。'),
    duringReloadScopeChangedError: kind => (kind === 'isolation' ? '宿主保存后运行时重载期间隔离标识已切换。' : '宿主保存后运行时重载期间聊天已切换。'),
    extraFields: {},
  });
}

// ─── K1：以当前表格建立新存档 ────────────────────────────────────────────────

export type CurrentTableArchiveStatus_ACU =
  | 'ready'
  | 'requires_confirmation'
  | 'partial_unreadable'
  | 'unreadable_or_empty'
  | 'no_v2_history';

export interface CurrentTableArchiveRuntimeDiff_ACU {
  sheetKey: string;
  sheetName: string;
  reason: 'missing_in_replay' | 'missing_in_runtime' | 'content_mismatch';
  replayRowCount: number;
  runtimeRowCount: number;
}

export interface CurrentTableArchiveUnreadableRecord_ACU {
  messageIndex: number;
  aiFloor: number;
  reason: string;
  sheetKey?: string;
  sheetName?: string;
  attributable: boolean;
}

export interface CurrentTableArchiveConflictMerge_ACU {
  fromKey: string;
  toKey: string;
  canonicalName: string;
  conflictingRowIds: string[];
  overriddenRows: number;
  appendedRows: number;
}

export interface PrepareCurrentTableArchiveOptions_ACU {
  chat?: any[];
  isolationKey?: string;
  /** 可选：界面当前展示的运行时表格，传入后会与回放结果逐表核对。 */
  runtimeTableData?: TableDataObject_ACU | null;
}

export interface CurrentTableArchiveAssessment_ACU {
  status: CurrentTableArchiveStatus_ACU;
  planId?: string;
  isolationKey: string;
  targetMessageIndex?: number;
  targetAiFloor?: number;
  replayBaseKind?: TableReplayBaseKindV2_ACU;
  requiresConfirmation: boolean;
  candidateData?: TableDataObject_ACU;
  migratedHiddenSheetKeys: string[];
  unreadableOldRecords: CurrentTableArchiveUnreadableRecord_ACU[];
  unreadableSheets: CurrentTableArchiveUnreadableRecord_ACU[];
  runtimeDiffs: CurrentTableArchiveRuntimeDiff_ACU[];
  conflictingIdentityMerges: CurrentTableArchiveConflictMerge_ACU[];
  rowIdRepairCount: number;
  hasRestorableRecoveryBackup: boolean;
  /** 存在旧备份但不能安全自动还原时的原因说明（供受阻提示和 K3 选择流使用）。 */
  recoveryBackupBlockedReason?: string;
  message: string;
}

export interface CommitCurrentTableArchiveOptions_ACU {
  /** 当 assessment.requiresConfirmation 为 true 时必须显式传入 true。 */
  confirmProceed?: boolean;
}

export interface CurrentTableArchiveCommitResult_ACU {
  status: V2RecoveryCommitStatus_ACU;
  planId: string;
  targetMessageIndex?: number;
  downgradedFullCheckpointIndices?: number[];
  removedTransitionCheckpointIndices?: number[];
  migratedHiddenSheetKeys?: string[];
  unreadableOldRecordCount?: number;
  notice?: string;
  error?: string;
  scopeChanged?: boolean;
  scopeChangeKind?: V2RecoveryScopeChangeKind_ACU;
}

interface MigratedHiddenSheetSpec_ACU {
  sheetKey: string;
  data: Sheet_ACU;
  scheduleSummary?: TableCheckpointScheduleSummaryV2_ACU;
  hideSourcePresetName?: string;
  createdAt?: number;
}

interface CurrentTableArchivePlan_ACU {
  planId: string;
  status: CurrentTableArchiveStatus_ACU;
  chat: any[];
  chatKey: string;
  scope: ChatOperationScopeSnapshot_ACU;
  isolationKey: string;
  targetMessageIndex: number;
  targetAiFloor: number;
  requiresConfirmation: boolean;
  candidateData: TableDataObject_ACU;
  activeScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU>;
  expectedFullScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU>;
  migratedHiddenSheets: MigratedHiddenSheetSpec_ACU[];
  unreadableOldRecords: CurrentTableArchiveUnreadableRecord_ACU[];
  chatTagFingerprints: Array<{ messageIndex: number; fingerprint: string }>;
}

const currentTableArchivePlans_ACU = new Map<string, CurrentTableArchivePlan_ACU>();
const MAX_CURRENT_TABLE_ARCHIVE_PLANS_ACU = 8;

function pruneStaleCurrentTableArchivePlans_ACU(
  currentChat: any[],
  currentScope: ChatOperationScopeSnapshot_ACU,
): void {
  for (const [existingId, existingPlan] of currentTableArchivePlans_ACU) {
    if (existingPlan.chat !== currentChat
      || existingPlan.chatKey !== currentScope.chatKey
      || existingPlan.scope.storageIdentity !== currentScope.storageIdentity) {
      currentTableArchivePlans_ACU.delete(existingId);
    }
  }
}

function buildArchivePlanId_ACU(): string {
  return `v2_archive_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function hasAnyV2HistoryEvidenceOnTag_ACU(tagData: unknown): boolean {
  if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) return false;
  const record = tagData as Record<string, unknown>;
  return hasV2TableHistoryEvidence_ACU(record)
    || isReplayableV2TagData_ACU(record)
    || record.storageFrame !== undefined
    || (record.compatTransitionCheckpoint !== undefined && record.compatTransitionCheckpoint !== null)
    || (record.spv79TransitionCheckpoint !== undefined && record.spv79TransitionCheckpoint !== null);
}

function findLatestAiMessageIndexWithV2History_ACU(chat: any[], isolationKey: string): number {
  for (let messageIndex = chat.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    if (inspectIsolatedDataContainer_ACU(message).status !== 'valid') continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (hasAnyV2HistoryEvidenceOnTag_ACU(tagData)) return messageIndex;
  }
  return -1;
}

function captureAllAiTagFingerprints_ACU(
  chat: any[],
  isolationKey: string,
): Array<{ messageIndex: number; fingerprint: string }> {
  const fingerprints: Array<{ messageIndex: number; fingerprint: string }> = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const containerInspection = inspectIsolatedDataContainer_ACU(message);
    const fingerprint = containerInspection.status === 'corrupt'
      ? `corrupt:${JSON.stringify(message.TavernDB_ACU_IsolatedData)}`
      : getTagDataFingerprint_ACU(chat, isolationKey, messageIndex);
    fingerprints.push({ messageIndex, fingerprint });
  }
  return fingerprints;
}

function archivePlanChatUnchanged_ACU(plan: CurrentTableArchivePlan_ACU): string | null {
  const current = captureAllAiTagFingerprints_ACU(plan.chat, plan.isolationKey);
  if (current.length !== plan.chatTagFingerprints.length) {
    return '聊天 AI 楼层数量在建立存档期间已变化，请重新发起当前操作。';
  }
  for (let index = 0; index < current.length; index += 1) {
    if (current[index].messageIndex !== plan.chatTagFingerprints[index].messageIndex
      || current[index].fingerprint !== plan.chatTagFingerprints[index].fingerprint) {
      return `楼层 #${plan.chatTagFingerprints[index].messageIndex} 的表格历史已变化，请重新发起当前操作。`;
    }
  }
  return null;
}

function padShortSheetRowsWithoutRenumbering_ACU(data: TableDataObject_ACU): void {
  for (const [sheetKey, value] of Object.entries(data)) {
    if (!sheetKey.startsWith('sheet_') || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const sheet = value as Sheet_ACU;
    if (!Array.isArray(sheet.content) || !Array.isArray(sheet.content[0])) continue;
    const headerLength = sheet.content[0].length;
    for (let rowIndex = 1; rowIndex < sheet.content.length; rowIndex += 1) {
      const row = sheet.content[rowIndex];
      if (!Array.isArray(row)) continue;
      while (row.length < headerLength) row.push(null);
    }
  }
}

function mergeScheduleSummaryEntryMax_ACU(
  left: TableCheckpointScheduleSummaryV2_ACU | undefined,
  right: TableCheckpointScheduleSummaryV2_ACU | undefined,
  maxAiFloor: number,
): TableCheckpointScheduleSummaryV2_ACU | undefined {
  const cleanLeft = sanitizeSheetScheduleSummaryV2_ACU(left, { maxAiFloor, dropEmpty: true });
  const cleanRight = sanitizeSheetScheduleSummaryV2_ACU(right, { maxAiFloor, dropEmpty: true });
  if (!cleanLeft && !cleanRight) return undefined;
  const merged: TableCheckpointScheduleSummaryV2_ACU = {};
  for (const field of ['lastFilledAiFloor', 'lastChangedAiFloor', 'lastImportBaselineAiFloor'] as const) {
    const a = cleanLeft?.[field];
    const b = cleanRight?.[field];
    if (a !== undefined && b !== undefined) merged[field] = Math.max(a, b);
    else if (a !== undefined) merged[field] = a;
    else if (b !== undefined) merged[field] = b;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function collectHiddenSheetScheduleSummary_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  targetAiFloor: number,
  hiddenSheetKey: string,
  collectedSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU>,
  hideMessageIndex?: number,
): TableCheckpointScheduleSummaryV2_ACU | undefined {
  let merged = sanitizeSheetScheduleSummaryV2_ACU(collectedSummary[hiddenSheetKey], {
    maxAiFloor: targetAiFloor,
    dropEmpty: true,
  });

  const absorbCheckpointSummary = (checkpoint: unknown): void => {
    if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return;
    const cp = checkpoint as Record<string, unknown>;
    if (cp.sheetKey !== undefined && cp.sheetKey !== hiddenSheetKey) return;
    merged = mergeScheduleSummaryEntryMax_ACU(merged, cp.scheduleSummary as TableCheckpointScheduleSummaryV2_ACU | undefined, targetAiFloor);
  };

  if (hideMessageIndex !== undefined && hideMessageIndex >= 0 && hideMessageIndex < chat.length) {
    const hideTag = readIsolatedTagData_ACU(chat[hideMessageIndex], isolationKey) as Record<string, any> | null;
    const hideFrame = hideTag?.storageFrame;
    if (hideFrame && typeof hideFrame === 'object' && !Array.isArray(hideFrame)) {
      try {
        const records = getFrameSheetCheckpointRecords_ACU(hideFrame as TableStorageFrameV2_ACU);
        for (let idx = records.length - 1; idx >= 0; idx -= 1) {
          const cp = records[idx]?.checkpoint;
          if (cp?.sheetKey === hiddenSheetKey && cp?.timeline?.kind === 'sheet_hide') {
            absorbCheckpointSummary(cp);
            break;
          }
        }
      } catch {
        // 忽略结构损坏的 timeline 集合，继续从全历史兜底提取
      }
      if (hideFrame.perSheetCheckpoints && typeof hideFrame.perSheetCheckpoints === 'object' && !Array.isArray(hideFrame.perSheetCheckpoints)) {
        absorbCheckpointSummary(hideFrame.perSheetCheckpoints[hiddenSheetKey]);
      }
    }
  }

  const upperBound = Math.min(chat.length - 1, targetMessageIndex);
  let aiFloor = 0;
  for (let messageIndex = 0; messageIndex <= upperBound; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    aiFloor += 1;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    const frame = tagData?.storageFrame;
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) continue;

    if (frame.checkpoint && typeof frame.checkpoint === 'object' && !Array.isArray(frame.checkpoint)) {
      const cpSummary = (frame.checkpoint as Record<string, any>).scheduleSummary;
      if (cpSummary && typeof cpSummary === 'object' && !Array.isArray(cpSummary)) {
        merged = mergeScheduleSummaryEntryMax_ACU(merged, cpSummary[hiddenSheetKey], targetAiFloor);
      }
      const cpEvent = (frame.checkpoint as Record<string, any>).event;
      if (cpEvent && typeof cpEvent === 'object') {
        const filled = [...extractValidEventSheetKeys_ACU(cpEvent.filledSheetKeys), ...extractValidEventSheetKeys_ACU(cpEvent.groupKeys)];
        const changed = extractValidEventSheetKeys_ACU(cpEvent.changedSheetKeys);
        if (filled.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastFilledAiFloor: aiFloor }, targetAiFloor);
        if (changed.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastChangedAiFloor: aiFloor }, targetAiFloor);
      }
    }

    try {
      const records = getFrameSheetCheckpointRecords_ACU(frame as TableStorageFrameV2_ACU);
      for (const record of records) {
        const cp = record.checkpoint;
        if (!cp || cp.sheetKey !== hiddenSheetKey) continue;
        absorbCheckpointSummary(cp);
        if (cp.event && typeof cp.event === 'object') {
          const filled = [...extractValidEventSheetKeys_ACU(cp.event.filledSheetKeys), ...extractValidEventSheetKeys_ACU(cp.event.groupKeys)];
          const changed = extractValidEventSheetKeys_ACU(cp.event.changedSheetKeys);
          if (filled.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastFilledAiFloor: aiFloor }, targetAiFloor);
          if (changed.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastChangedAiFloor: aiFloor }, targetAiFloor);
        }
      }
    } catch {
      if (frame.perSheetCheckpoints && typeof frame.perSheetCheckpoints === 'object' && !Array.isArray(frame.perSheetCheckpoints)) {
        absorbCheckpointSummary(frame.perSheetCheckpoints[hiddenSheetKey]);
      }
    }

    const rawEntries = frame.logEntries;
    const entries = Array.isArray(rawEntries)
      ? rawEntries
      : (rawEntries && typeof rawEntries === 'object' ? [rawEntries] : []);
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const filled = [...extractValidEventSheetKeys_ACU(entry.filledSheetKeys), ...extractValidEventSheetKeys_ACU(entry.groupKeys)];
      const changed = extractValidEventSheetKeys_ACU(entry.changedSheetKeys);
      if (filled.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastFilledAiFloor: aiFloor }, targetAiFloor);
      if (changed.includes(hiddenSheetKey)) merged = mergeScheduleSummaryEntryMax_ACU(merged, { lastChangedAiFloor: aiFloor }, targetAiFloor);
    }
  }

  return merged;
}

function normalizeSheetContentForRuntimeDiff_ACU(sheet: unknown): unknown[][] {
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return [];
  const content = (sheet as { content?: unknown }).content;
  if (!Array.isArray(content)) return [];
  return content.map((row, rowIndex) => {
    if (!Array.isArray(row)) return [];
    return row.map((cell, colIndex) => {
      if (rowIndex > 0 && colIndex === 0 && cell !== null && cell !== undefined) {
        return String(cell).trim();
      }
      return cell ?? null;
    });
  });
}

function compareRuntimeWithReplayData_ACU(
  replayData: TableDataObject_ACU,
  runtimeData: TableDataObject_ACU,
): CurrentTableArchiveRuntimeDiff_ACU[] {
  const diffs: CurrentTableArchiveRuntimeDiff_ACU[] = [];
  const replayRecord = replayData as Record<string, any>;
  const runtimeRecord = runtimeData as Record<string, any>;
  const allKeys = [...new Set([
    ...Object.keys(replayRecord).filter(key => key.startsWith('sheet_')),
    ...Object.keys(runtimeRecord).filter(key => key.startsWith('sheet_')),
  ])].sort();

  for (const sheetKey of allKeys) {
    const replaySheet = replayRecord[sheetKey];
    const runtimeSheet = runtimeRecord[sheetKey];
    const replayRows = normalizeSheetContentForRuntimeDiff_ACU(replaySheet);
    const runtimeRows = normalizeSheetContentForRuntimeDiff_ACU(runtimeSheet);
    const sheetName = String(replaySheet?.name || runtimeSheet?.name || sheetKey);
    const replayRowCount = Math.max(0, replayRows.length - 1);
    const runtimeRowCount = Math.max(0, runtimeRows.length - 1);

    if (!replaySheet) {
      diffs.push({ sheetKey, sheetName, reason: 'missing_in_replay', replayRowCount: 0, runtimeRowCount });
      continue;
    }
    if (!runtimeSheet) {
      diffs.push({ sheetKey, sheetName, reason: 'missing_in_runtime', replayRowCount, runtimeRowCount: 0 });
      continue;
    }
    if (JSON.stringify(replayRows) !== JSON.stringify(runtimeRows)) {
      diffs.push({ sheetKey, sheetName, reason: 'content_mismatch', replayRowCount, runtimeRowCount });
    }
  }
  return diffs;
}

export function hasAnyRestorableRecoveryBackup_ACU(chat: any[], isolationKey: string): boolean {
  return evaluateRecoveryBackupsForIsolation_ACU(chat, isolationKey).status === 'restorable';
}

/**
 * 判断当前隔离域是否存在带有效表格数据或不可安全还原的旧恢复备份
 * （跳过 `demoted_template_only_root` 与无数据行空备份）。
 * 用于零根/空表场景拦截（如手动重填遇到「只剩旧备份」时保持拦截、留给 K3 选择）。
 */
export function hasAnyBlockingRecoveryBackup_ACU(chat: any[] | null | undefined, isolationKey: string): boolean {
  for (const { backup } of collectRecoveryBackupEntries_ACU(chat, isolationKey)) {
    const inspection = inspectRecoveryBackupEntry_ACU(backup);
    if (inspection.kind === 'valid_full_data' || inspection.kind === 'block_non_restorable') {
      return true;
    }
  }
  return false;
}

function scanArchiveUnreadableRecords_ACU(
  chat: any[],
  isolationKey: string,
  scanMaxMessageIndex: number,
  rootMessageIndex: number,
  transitionRef: ReturnType<typeof findLatestTransitionCheckpoint_ACU>,
): {
  unreadableOldRecords: CurrentTableArchiveUnreadableRecord_ACU[];
  atOrAfterRootUnreadable: CurrentTableArchiveUnreadableRecord_ACU[];
} {
  const unreadableOldRecords: CurrentTableArchiveUnreadableRecord_ACU[] = [];
  const atOrAfterRootUnreadable: CurrentTableArchiveUnreadableRecord_ACU[] = [];
  const upperBound = Math.min(chat.length - 1, scanMaxMessageIndex);

  for (let messageIndex = 0; messageIndex <= upperBound; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const aiFloor = countAiFloorInChat_ACU(chat, messageIndex);
    const containerInspection = inspectIsolatedDataContainer_ACU(message);
    if (containerInspection.status === 'corrupt') {
      const record: CurrentTableArchiveUnreadableRecord_ACU = {
        messageIndex,
        aiFloor,
        reason: containerInspection.reason,
        attributable: false,
      };
      unreadableOldRecords.push(record);
      if (messageIndex >= rootMessageIndex) atOrAfterRootUnreadable.push(record);
      continue;
    }
    if (containerInspection.status === 'valid') {
      const rawTagValue = containerInspection.container[isolationKey];
      if (rawTagValue !== undefined && rawTagValue !== null && (typeof rawTagValue !== 'object' || Array.isArray(rawTagValue))) {
        const record: CurrentTableArchiveUnreadableRecord_ACU = {
          messageIndex,
          aiFloor,
          reason: '该楼层的表格数据槽不是有效对象，无法解析',
          attributable: false,
        };
        unreadableOldRecords.push(record);
        if (messageIndex >= rootMessageIndex) atOrAfterRootUnreadable.push(record);
        continue;
      }
    }
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
    const hasV2Trace = hasV2TableHistoryEvidence_ACU(tagData) || tagData.storageFrame !== undefined;
    if (!hasV2Trace) continue;
    if (isReplayableV2TagData_ACU(tagData)) {
      // 帧格式合法不代表操作都读得出。过渡根已吸收的未知操作仅计入旧记录提示，
      // 原日志随过渡根保留在备份中，不把它当作当前表损坏。
      if (transitionRef?.messageIndex === messageIndex && transitionSkippedUnknownOperations_ACU(transitionRef)) {
        unreadableOldRecords.push({
          messageIndex, aiFloor, attributable: false,
          reason: '兼容回放时跳过了无法识别的旧操作',
        });
      }
      continue;
    }

    const absorbedByTransition = Boolean(
      transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(messageIndex, transitionRef.checkpoint),
    );
    const record: CurrentTableArchiveUnreadableRecord_ACU = {
      messageIndex,
      aiFloor,
      reason: '该楼层的 V2 存储帧结构损坏，无法解析',
      attributable: false,
    };
    unreadableOldRecords.push(record);
    if (!absorbedByTransition && messageIndex >= rootMessageIndex) {
      atOrAfterRootUnreadable.push(record);
    }
  }

  return { unreadableOldRecords, atOrAfterRootUnreadable };
}

export function isTemplateOnlyEmptyHistory_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  replayBaseKind: TableReplayBaseKindV2_ACU,
  replayData: TableDataObject_ACU,
  migratedHiddenSheets: ReadonlyArray<{ sheetKey: string; data: Sheet_ACU }>,
): boolean {
  if (replayBaseKind === 'temporary_template_baseline') return true;
  if (hasAnySheetDataRows_ACU(replayData)) return false;
  if (migratedHiddenSheets.some(item => hasAnySheetDataRows_ACU({ [item.sheetKey]: item.data }))) return false;
  if (replayBaseKind === 'replacement_anchor') return false;

  const { frameRefs, checkpointRef, transitionRef } = resolveV2ReplayRoot_ACU(chat, isolationKey, targetMessageIndex);
  if (checkpointRef?.frame.checkpoint?.fallbackProvenance?.kind === 'manual_refill_template_root') {
    return true;
  }
  if (transitionRef) {
    // 无任何数据行的空表头过渡存档：仅当存在带数据/阻断旧备份时视为“模板空根”，
    // 驱动三选一询问而不自动建空存档盖住旧备份；无旧备份时仍允许正常建档完成重填。
    return hasAnyBlockingRecoveryBackup_ACU(chat, isolationKey);
  }
  const checkpoint = checkpointRef?.frame.checkpoint;
  if (!checkpoint) return true;
  // compaction / manual / schema_change / import / periodic / integrity_repair 等已折叠的完整存档
  // 即便所有表已被用户清空，也是合法空表历史，不得误判为模板临时垫底空表。
  if (checkpoint.reason !== 'init' && checkpoint.reason !== 'migration') {
    return false;
  }
  if (migratedHiddenSheets.length > 0) return false;
  if (Object.keys(sanitizeScheduleSummaryMapV2_ACU(checkpoint.scheduleSummary, { dropEmptyEntries: true })).length > 0) {
    return false;
  }
  const cpEvent = checkpoint.event && typeof checkpoint.event === 'object' ? checkpoint.event : undefined;
  if (extractValidEventSheetKeys_ACU(cpEvent?.filledSheetKeys).length > 0
    || extractValidEventSheetKeys_ACU(cpEvent?.groupKeys).length > 0) {
    return false;
  }
  const hasAnyLogs = frameRefs.some(ref => {
    const rawLogs = (ref.frame as { logEntries?: unknown }).logEntries;
    if (Array.isArray(rawLogs)) return rawLogs.length > 0;
    return rawLogs !== undefined && rawLogs !== null && typeof rawLogs === 'object';
  });
  return !hasAnyLogs;
}

function findLatestAiMessageIndexUpTo_ACU(chat: any[], maxMessageIndex: number): number {
  for (let i = Math.min(chat.length - 1, maxMessageIndex); i >= 0; i -= 1) {
    if (chat[i] && !chat[i].is_user) return i;
  }
  return -1;
}

/**
 * 根据当前聊天幸存前缀 [0 .. prefixMaxMessageIndex] 实时重放并构造上一楼的完整基底快照
 * （含活跃表、隐藏表含 restoreSourceData/scheduleSummary/hideSourcePresetName、进度与起算基线）。
 * 供删楼守卫（checkpoint-delete-guard）与末楼重新生成（native-swipe-table）共用；
 * 不持久化任何预计算快照，从根源避免中间删楼、硬删表或修改更早楼层后旧快照覆盖新数据。
 */
export async function buildCurrentTableArchivePreTailBaseFrame_ACU(
  chat: any[],
  isolationKey: string,
  prefixMaxMessageIndex: number,
  options: {
    activateAtMessageIndex: number;
  },
): Promise<
  | { ok: true; fullCheckpoint: TableCheckpointV2_ACU; hiddenCheckpoints: TableSheetCheckpointV2_ACU[] }
  | { ok: false; reason: string }
> {
  if (!Array.isArray(chat) || prefixMaxMessageIndex < 0) {
    return { ok: false, reason: '目标楼层之前没有更早的 AI 楼层' };
  }
  const previousAiMessageIndex = findLatestAiMessageIndexUpTo_ACU(chat, prefixMaxMessageIndex);
  if (previousAiMessageIndex < 0) {
    return { ok: false, reason: '目标楼层之前没有更早的 AI 楼层' };
  }
  const previousAiFloor = countAiFloorInChat_ACU(chat, previousAiMessageIndex);
  const prevRoot = resolveV2ReplayRoot_ACU(chat, isolationKey, previousAiMessageIndex);
  const { atOrAfterRootUnreadable } = scanArchiveUnreadableRecords_ACU(
    chat,
    isolationKey,
    previousAiMessageIndex,
    prevRoot.rootMessageIndex,
    prevRoot.transitionRef,
  );
  if (atOrAfterRootUnreadable.length > 0) {
    return { ok: false, reason: '上一楼回放根及之后存在无法读取的损坏记录' };
  }

  let prevReplay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> = null;
  try {
    prevReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      maxMessageIndex: previousAiMessageIndex,
      updateRuntimeState: false,
      allowTemporaryTemplateBaseline: false,
      backgroundFixation: 'skip',
    });
  } catch {
    prevReplay = null;
  }
  if (!prevReplay || !prevReplay.data || prevReplay.baseKind === 'temporary_template_baseline') {
    return { ok: false, reason: '目标楼层之前没有可独立回放的表格状态' };
  }

  const dedupedPrev = dedupeCompatTransitionRowIdentities_ACU(clone_ACU(prevReplay.data));
  padShortSheetRowsWithoutRenumbering_ACU(dedupedPrev.data);
  const prevData = dedupedPrev.data;
  if (detectUnmergeableIdentityConflicts_ACU(prevData).length > 0) {
    return { ok: false, reason: '上一楼状态存在不可自动归并的表身份冲突' };
  }

  const rawPrevSchedule = sanitizeScheduleSummaryMapV2_ACU(
    collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: previousAiMessageIndex }),
    { maxAiFloor: previousAiFloor, dropEmptyEntries: true },
  );
  const prevIdentityRemaps = [
    ...(prevReplay.identityMerges || []),
    ...(prevReplay.legacyToleranceDiagnosis?.identityRemaps || []),
  ];
  for (const remap of prevIdentityRemaps) {
    if (!remap?.fromKey || !remap?.toKey || remap.fromKey === remap.toKey) continue;
    const mergedEntry = mergeScheduleSummaryEntryMax_ACU(
      rawPrevSchedule[remap.toKey],
      rawPrevSchedule[remap.fromKey],
      previousAiFloor,
    );
    if (mergedEntry) rawPrevSchedule[remap.toKey] = mergedEntry;
  }

  let prevLifecycle = deriveSheetLifecycleFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: previousAiMessageIndex });
  if (prevRoot.transitionRef) {
    const withoutPrevTransitions = clone_ACU(chat.slice(0, previousAiMessageIndex + 1));
    removeTransitionCheckpointsUpToIndex_ACU(withoutPrevTransitions, isolationKey, previousAiMessageIndex);
    const unmaskedPrevLifecycle = deriveSheetLifecycleFromFramesV2_ACU(withoutPrevTransitions, isolationKey, { maxMessageIndex: previousAiMessageIndex });
    prevLifecycle = mergeEarlierHiddenLifecycleEntries_ACU(prevLifecycle, unmaskedPrevLifecycle, prevData);
  }
  if (prevLifecycle.indeterminateSheetKeys.length > 0) {
    return { ok: false, reason: '上一楼存在不可判定的表生命周期状态' };
  }

  const now = Date.now();
  const prevActiveScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
  for (const sheetKey of Object.keys(prevData)) {
    if (!sheetKey.startsWith('sheet_')) continue;
    const entry = sanitizeSheetScheduleSummaryV2_ACU(rawPrevSchedule[sheetKey], {
      maxAiFloor: previousAiFloor,
      dropEmpty: true,
    });
    if (entry) prevActiveScheduleSummary[sheetKey] = entry;
  }

  const prevFullBuild = buildCanonicalFullCheckpoint_ACU({
    createdAt: now,
    reason: 'integrity_repair',
    data: prevData,
    ...(Object.keys(prevActiveScheduleSummary).length > 0 ? { scheduleSummary: prevActiveScheduleSummary } : {}),
    archiveProvenance: {
      version: 1,
      kind: 'current_table_archive',
    },
    context: {
      messageIndex: previousAiMessageIndex,
      aiFloor: previousAiFloor,
      isolationKey,
      reason: 'integrity_repair',
    },
  });
  if (!prevFullBuild.checkpoint) {
    return { ok: false, reason: `上一楼快照格式校验失败：${prevFullBuild.error}` };
  }

  const prevHiddenCheckpoints: TableSheetCheckpointV2_ACU[] = [];
  // 按隐藏先后写入（由事件的 ordinal 承载顺序），避免按表键字典序写回导致先后丢失。
  for (const hiddenSheetKey of sortHiddenSheetKeysByHideOrder_ACU(prevLifecycle.hiddenSheetKeys, prevLifecycle.statusBySheetKey)) {
    if (Object.prototype.hasOwnProperty.call(prevData, hiddenSheetKey)) continue;
    const entry = prevLifecycle.statusBySheetKey[hiddenSheetKey];
    if (!entry?.restoreSourceData) {
      return { ok: false, reason: `上一楼隐藏表 ${hiddenSheetKey} 缺少可信恢复数据` };
    }
    const dedupedHidden = dedupeCompatTransitionRowIdentities_ACU({ [hiddenSheetKey]: clone_ACU(entry.restoreSourceData) } as TableDataObject_ACU);
    padShortSheetRowsWithoutRenumbering_ACU(dedupedHidden.data);
    const hiddenSheetData = dedupedHidden.data[hiddenSheetKey] as Sheet_ACU;
    const hiddenScheduleSummary = collectHiddenSheetScheduleSummary_ACU(
      chat,
      isolationKey,
      previousAiMessageIndex,
      previousAiFloor,
      hiddenSheetKey,
      rawPrevSchedule,
      entry.lastTimelineMessageIndex,
    );
    const hiddenBuild = buildCanonicalSheetCheckpoint_ACU({
      createdAt: entry.lastTimelineCreatedAt ?? now,
      reason: 'integrity_repair',
      sheetKey: hiddenSheetKey,
      data: hiddenSheetData,
      ...(hiddenScheduleSummary ? { scheduleSummary: hiddenScheduleSummary } : {}),
      context: {
        messageIndex: options.activateAtMessageIndex,
        aiFloor: previousAiFloor,
        isolationKey,
        reason: 'integrity_repair',
      },
    });
    if (!hiddenBuild.checkpoint) {
      return { ok: false, reason: `上一楼隐藏表 ${hiddenSheetKey} 格式校验失败：${hiddenBuild.error}` };
    }
    prevHiddenCheckpoints.push({
      ...hiddenBuild.checkpoint,
      ...(entry.hideSourcePresetName ? { hideSourcePresetName: entry.hideSourcePresetName } : {}),
      timeline: {
        kind: 'sheet_hide',
        activateAtMessageIndex: options.activateAtMessageIndex,
        afterSeq: 0,
      },
    });
  }

  return {
    ok: true,
    fullCheckpoint: prevFullBuild.checkpoint,
    hiddenCheckpoints: prevHiddenCheckpoints,
  };
}

function createCurrentTableArchivePlan_ACU(
  plan: Omit<CurrentTableArchivePlan_ACU, 'planId'>,
): string {
  pruneStaleCurrentTableArchivePlans_ACU(plan.chat, plan.scope);
  for (const [existingId, existingPlan] of currentTableArchivePlans_ACU) {
    if (existingPlan.chat === plan.chat
      && existingPlan.chatKey === plan.chatKey
      && existingPlan.scope.storageIdentity === plan.scope.storageIdentity
      && existingPlan.isolationKey === plan.isolationKey) {
      currentTableArchivePlans_ACU.delete(existingId);
    }
  }
  const planId = buildArchivePlanId_ACU();
  currentTableArchivePlans_ACU.set(planId, { ...plan, planId });
  while (currentTableArchivePlans_ACU.size > MAX_CURRENT_TABLE_ARCHIVE_PLANS_ACU) {
    const oldestKey = currentTableArchivePlans_ACU.keys().next().value;
    if (oldestKey === undefined) break;
    currentTableArchivePlans_ACU.delete(oldestKey);
  }
  return planId;
}

function makeArchiveAssessment_ACU(
  base: Pick<CurrentTableArchiveAssessment_ACU, 'status' | 'isolationKey' | 'hasRestorableRecoveryBackup' | 'message'>,
  overrides: Partial<CurrentTableArchiveAssessment_ACU> = {},
): CurrentTableArchiveAssessment_ACU {
  return {
    requiresConfirmation: false,
    migratedHiddenSheetKeys: [],
    unreadableOldRecords: [],
    unreadableSheets: [],
    runtimeDiffs: [],
    conflictingIdentityMerges: [],
    rowIdRepairCount: 0,
    ...base,
    ...overrides,
  };
}

/**
 * 步骤 3B-1（K1）：重新读取聊天记录并评估是否可以「以当前表格建立新存档」。
 *
 * 严格约束：
 * - 纯只读：不修改聊天消息、不触发保存、不调度后台过渡根固化；
 * - 模板临时垫底或纯模板空表不算「能读出」，直接返回 unreadable_or_empty 且不生成计划；
 * - 保留行数据、row_id（仅去重与补空，不重编号）、表键、别名、进度、导入起算基线与隐藏表；
 * - 传入 runtimeTableData 时逐表核对；不一致或存在内容不同的兼容归并覆盖时返回 requires_confirmation；
 * - 存在无法归属的根后坏帧或缺失可信数据的隐藏表时返回 partial_unreadable（不生成提交计划，零写入，由 K3 承接选择），绝不声称其他表完好。
 */
export async function prepareCurrentTableArchive_ACU(
  options: PrepareCurrentTableArchiveOptions_ACU = {},
): Promise<CurrentTableArchiveAssessment_ACU> {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const capturedScope = captureChatOperationScope_ACU(chat, isolationKey);
  pruneStaleCurrentTableArchivePlans_ACU(chat, capturedScope);
  const backupEval = evaluateRecoveryBackupsForIsolation_ACU(chat, isolationKey);
  const hasRestorableRecoveryBackup = backupEval.status === 'restorable';
  const recoveryBackupBlockedReason = backupEval.status === 'blocked' && backupEval.hasAnyBackupEvidence
    ? backupEval.reason
    : undefined;
  const reject = (
    status: CurrentTableArchiveStatus_ACU,
    message: string,
    extra: Partial<CurrentTableArchiveAssessment_ACU> = {},
  ) => makeArchiveAssessment_ACU(
    { status, isolationKey, hasRestorableRecoveryBackup, message },
    {
      ...(recoveryBackupBlockedReason ? { recoveryBackupBlockedReason } : {}),
      ...extra,
    },
  );

  if (!Array.isArray(chat) || chat.length === 0) {
    return reject('no_v2_history', '当前聊天没有可用的表格历史记录。');
  }

  const targetMessageIndex = findLatestAiMessageIndexWithV2History_ACU(chat, isolationKey);
  if (targetMessageIndex < 0) {
    const trailingScan = scanArchiveUnreadableRecords_ACU(chat, isolationKey, chat.length - 1, 0, null);
    if (trailingScan.atOrAfterRootUnreadable.length > 0) {
      const detail = trailingScan.atOrAfterRootUnreadable
        .map(item => `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}）：${item.reason}`)
        .join('；');
      return reject('unreadable_or_empty', `检测到损坏的表格数据容器且没有可读的 V2 历史：${detail}。`, {
        unreadableOldRecords: trailingScan.unreadableOldRecords,
        unreadableSheets: trailingScan.atOrAfterRootUnreadable,
      });
    }
    return reject('no_v2_history', '当前聊天没有带表格历史痕迹的 AI 回复，未生成新存档计划。');
  }

  const targetAiFloor = countAiFloorInChat_ACU(chat, targetMessageIndex);
  const { transitionRef, rootMessageIndex } = resolveV2ReplayRoot_ACU(chat, isolationKey, targetMessageIndex);
  const { unreadableOldRecords, atOrAfterRootUnreadable } = scanArchiveUnreadableRecords_ACU(
    chat,
    isolationKey,
    chat.length - 1,
    rootMessageIndex,
    transitionRef,
  );

  // 必须重新从聊天记录回放，且禁用模板临时垫底与后台隐式固化。
  let replay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> = null;
  let replayError: string | null = null;
  try {
    replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      maxMessageIndex: targetMessageIndex,
      updateRuntimeState: false,
      allowTemporaryTemplateBaseline: false,
      backgroundFixation: 'skip',
    });
  } catch (error) {
    replayError = getErrorMessage_ACU(error);
    replay = null;
  }

  if (!replay || !replay.data || replay.baseKind === 'temporary_template_baseline') {
    const baseReason = replayError
      ? `无法从聊天记录读出当前表格（${replayError}）`
      : '聊天记录中没有可独立回放的表格数据（模板临时垫底或空表不会写成完整存档）';
    return reject('unreadable_or_empty', `${baseReason}。`, {
      targetMessageIndex,
      targetAiFloor,
      ...(replay?.baseKind ? { replayBaseKind: replay.baseKind } : {}),
      unreadableOldRecords,
      unreadableSheets: atOrAfterRootUnreadable,
    });
  }

  const deduped = dedupeCompatTransitionRowIdentities_ACU(clone_ACU(replay.data));
  padShortSheetRowsWithoutRenumbering_ACU(deduped.data);
  const candidateData = deduped.data;

  // 校验规范表结构与非可归并同音表名冲突
  const candidateValidation = buildCanonicalFullCheckpoint_ACU({
    createdAt: Date.now(),
    reason: 'integrity_repair',
    data: candidateData,
  });
  if (!candidateValidation.checkpoint) {
    return reject('unreadable_or_empty', `当前读出的表格无法满足存档格式校验：${candidateValidation.error}`, {
      targetMessageIndex,
      targetAiFloor,
      replayBaseKind: replay.baseKind,
      unreadableOldRecords,
      unreadableSheets: atOrAfterRootUnreadable,
      rowIdRepairCount: deduped.repairs.length,
    });
  }
  const unmergeableConflicts = detectUnmergeableIdentityConflicts_ACU(candidateData);
  if (unmergeableConflicts.length > 0) {
    const conflictSummary = buildIdentityConflictSummary_ACU(isolationKey, targetMessageIndex, unmergeableConflicts, candidateData);
    return reject('unreadable_or_empty', conflictSummary.message, {
      targetMessageIndex,
      targetAiFloor,
      replayBaseKind: replay.baseKind,
      unreadableOldRecords,
      unreadableSheets: atOrAfterRootUnreadable,
      rowIdRepairCount: deduped.repairs.length,
    });
  }

  // 收集进度（含导入起算基线）与隐藏表
  const rawCollectedSchedule = sanitizeScheduleSummaryMapV2_ACU(
    collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: targetMessageIndex }),
    { maxAiFloor: targetAiFloor, dropEmptyEntries: true },
  );
  const identityRemaps = [
    ...(replay.identityMerges || []),
    ...(replay.legacyToleranceDiagnosis?.identityRemaps || []),
  ];
  for (const remap of identityRemaps) {
    if (!remap?.fromKey || !remap?.toKey || remap.fromKey === remap.toKey) continue;
    const mergedEntry = mergeScheduleSummaryEntryMax_ACU(
      rawCollectedSchedule[remap.toKey],
      rawCollectedSchedule[remap.fromKey],
      targetAiFloor,
    );
    if (mergedEntry) rawCollectedSchedule[remap.toKey] = mergedEntry;
  }

  // 建立新存档会移除目标层及之前的旧过渡根，因此派生命周期时若存在旧过渡根，
  // 须同时在剥离旧过渡根的只读副本上识别早于过渡根的隐藏表，防止移除过渡根后隐藏表
  // 未迁移到新存档或与写后生命周期核对口径不一致。
  let lifecycle = deriveSheetLifecycleFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: targetMessageIndex });
  if (transitionRef) {
    const withoutTransitions = clone_ACU(chat.slice(0, targetMessageIndex + 1));
    removeTransitionCheckpointsUpToIndex_ACU(withoutTransitions, isolationKey, targetMessageIndex);
    const unmaskedLifecycle = deriveSheetLifecycleFromFramesV2_ACU(withoutTransitions, isolationKey, { maxMessageIndex: targetMessageIndex });
    lifecycle = mergeEarlierHiddenLifecycleEntries_ACU(lifecycle, unmaskedLifecycle, candidateData);
  }
  const unreadableSheets: CurrentTableArchiveUnreadableRecord_ACU[] = [...atOrAfterRootUnreadable];
  for (const indKey of lifecycle.indeterminateSheetKeys) {
    unreadableSheets.push({
      messageIndex: lifecycle.statusBySheetKey[indKey]?.lastTimelineMessageIndex ?? targetMessageIndex,
      aiFloor: countAiFloorInChat_ACU(chat, lifecycle.statusBySheetKey[indKey]?.lastTimelineMessageIndex ?? targetMessageIndex),
      sheetKey: indKey,
      reason: `表 ${indKey} 的历史可见性或单表快照结构损坏，无法判定状态`,
      attributable: true,
    });
  }

  const migratedHiddenSheets: MigratedHiddenSheetSpec_ACU[] = [];
  // 按隐藏先后收集，后续写回 sheetTimelineEvents 时由 ordinal 承载顺序。
  for (const hiddenSheetKey of sortHiddenSheetKeysByHideOrder_ACU(lifecycle.hiddenSheetKeys, lifecycle.statusBySheetKey)) {
    if (Object.prototype.hasOwnProperty.call(candidateData, hiddenSheetKey)) continue;
    const entry = lifecycle.statusBySheetKey[hiddenSheetKey];
    if (!entry?.restoreSourceData) {
      const msgIdx = entry?.lastTimelineMessageIndex ?? targetMessageIndex;
      unreadableSheets.push({
        messageIndex: msgIdx,
        aiFloor: countAiFloorInChat_ACU(chat, msgIdx),
        sheetKey: hiddenSheetKey,
        reason: `隐藏表 ${hiddenSheetKey} 缺少可信恢复数据，无法迁移到新存档`,
        attributable: true,
      });
      continue;
    }
    const dedupedHidden = dedupeCompatTransitionRowIdentities_ACU({ [hiddenSheetKey]: clone_ACU(entry.restoreSourceData) } as TableDataObject_ACU);
    padShortSheetRowsWithoutRenumbering_ACU(dedupedHidden.data);
    const hiddenSheetData = dedupedHidden.data[hiddenSheetKey] as Sheet_ACU;
    const hiddenCheck = buildCanonicalSheetCheckpoint_ACU({
      createdAt: entry.lastTimelineCreatedAt ?? Date.now(),
      reason: 'integrity_repair',
      sheetKey: hiddenSheetKey,
      data: hiddenSheetData,
    });
    if (!hiddenCheck.checkpoint) {
      const msgIdx = entry.lastTimelineMessageIndex ?? targetMessageIndex;
      unreadableSheets.push({
        messageIndex: msgIdx,
        aiFloor: countAiFloorInChat_ACU(chat, msgIdx),
        sheetKey: hiddenSheetKey,
        sheetName: hiddenSheetData?.name,
        reason: `隐藏表 ${hiddenSheetData?.name || hiddenSheetKey} 数据不合法：${hiddenCheck.error}`,
        attributable: true,
      });
      continue;
    }
    const hiddenScheduleSummary = collectHiddenSheetScheduleSummary_ACU(
      chat,
      isolationKey,
      targetMessageIndex,
      targetAiFloor,
      hiddenSheetKey,
      rawCollectedSchedule,
      entry.lastTimelineMessageIndex,
    );
    migratedHiddenSheets.push({
      sheetKey: hiddenSheetKey,
      data: hiddenSheetData,
      ...(hiddenScheduleSummary ? { scheduleSummary: hiddenScheduleSummary } : {}),
      ...(entry.hideSourcePresetName ? { hideSourcePresetName: entry.hideSourcePresetName } : {}),
      ...(typeof entry.lastTimelineCreatedAt === 'number' && Number.isFinite(entry.lastTimelineCreatedAt) && entry.lastTimelineCreatedAt >= 0
        ? { createdAt: entry.lastTimelineCreatedAt }
        : {}),
    });
  }

  // 模板临时垫底 / 仅模板空表（无真实数据行、无日志、无含数据隐藏表）不得写成完整存档
  if (isTemplateOnlyEmptyHistory_ACU(
    chat,
    isolationKey,
    targetMessageIndex,
    replay.baseKind,
    candidateData,
    migratedHiddenSheets,
  )) {
    return reject('unreadable_or_empty', '当前仅为模板临时垫底或空表起点，不写入完整存档。', {
      targetMessageIndex,
      targetAiFloor,
      replayBaseKind: replay.baseKind,
      migratedHiddenSheetKeys: migratedHiddenSheets.map(item => item.sheetKey),
      unreadableOldRecords,
      unreadableSheets,
      rowIdRepairCount: deduped.repairs.length,
    });
  }

  // 逐表比对界面运行时表格与重新回放结果
  const runtimeDiffs = options.runtimeTableData && typeof options.runtimeTableData === 'object' && !Array.isArray(options.runtimeTableData)
    ? compareRuntimeWithReplayData_ACU(candidateData, options.runtimeTableData)
    : [];

  // 检查兼容归并是否覆盖过内容不同的行
  const conflictingIdentityMerges: CurrentTableArchiveConflictMerge_ACU[] = [];
  const seenMergeKey = new Set<string>();
  for (const remap of identityRemaps) {
    if (!remap || !Array.isArray(remap.conflictingRowIds) || remap.conflictingRowIds.length === 0) continue;
    const mergeId = `${remap.fromKey}->${remap.toKey}`;
    if (seenMergeKey.has(mergeId)) continue;
    seenMergeKey.add(mergeId);
    conflictingIdentityMerges.push({
      fromKey: remap.fromKey,
      toKey: remap.toKey,
      canonicalName: remap.canonicalName,
      conflictingRowIds: [...remap.conflictingRowIds],
      overriddenRows: remap.overriddenRows,
      appendedRows: remap.appendedRows,
    });
  }

  // 构建写入后的期望 scheduleSummary（活跃表写入 full checkpoint，隐藏表写入各自 sheet_hide 事件）
  const activeScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
  for (const sheetKey of Object.keys(candidateData)) {
    if (!sheetKey.startsWith('sheet_')) continue;
    const entry = sanitizeSheetScheduleSummaryV2_ACU(rawCollectedSchedule[sheetKey], {
      maxAiFloor: targetAiFloor,
      dropEmpty: true,
    });
    if (entry) activeScheduleSummary[sheetKey] = entry;
  }
  const expectedFullScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = clone_ACU(activeScheduleSummary);
  for (const hidden of migratedHiddenSheets) {
    if (hidden.scheduleSummary) {
      expectedFullScheduleSummary[hidden.sheetKey] = clone_ACU(hidden.scheduleSummary);
    }
  }

  if (unreadableSheets.length > 0) {
    const hasUnattributable = unreadableSheets.some(item => !item.attributable);
    const detail = unreadableSheets
      .map(item => `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}）${item.sheetName || item.sheetKey ? `「${item.sheetName || item.sheetKey}」` : '（无法判断归属表）'}：${item.reason}`)
      .join('；');
    const partialMessage = hasUnattributable
      ? `检测到无法判断归属表的损坏记录，不能假定受影响范围仅限单表：${detail}。`
      : `部分表或隐藏表存在读不出的记录：${detail}。`;
    // K1 仅识别并报告 partial_unreadable（零写入，不生成可提交计划；选择流程由 K3 承接）。
    return makeArchiveAssessment_ACU({
      status: 'partial_unreadable',
      isolationKey,
      hasRestorableRecoveryBackup,
      message: partialMessage,
    }, {
      targetMessageIndex,
      targetAiFloor,
      replayBaseKind: replay.baseKind,
      requiresConfirmation: true,
      candidateData: clone_ACU(candidateData),
      migratedHiddenSheetKeys: migratedHiddenSheets.map(item => item.sheetKey),
      unreadableOldRecords,
      unreadableSheets,
      runtimeDiffs,
      conflictingIdentityMerges,
      rowIdRepairCount: deduped.repairs.length,
    });
  }

  let status: CurrentTableArchiveStatus_ACU = 'ready';
  let requiresConfirmation = false;
  let message = `已准备好在第 ${targetAiFloor} AI楼层（消息 #${targetMessageIndex}）以当前表格建立新的完整存档。`;

  if (runtimeDiffs.length > 0 || conflictingIdentityMerges.length > 0) {
    status = 'requires_confirmation';
    requiresConfirmation = true;
    const reasons: string[] = [];
    if (runtimeDiffs.length > 0) {
      reasons.push(`重新读取的表格与界面显示存在差异（${runtimeDiffs.map(diff => `「${diff.sheetName}」`).join('、')}）`);
    }
    if (conflictingIdentityMerges.length > 0) {
      reasons.push(`兼容归并曾覆盖过内容不同的行（${conflictingIdentityMerges.map(item => `「${item.canonicalName}」${item.conflictingRowIds.length} 行`).join('、')}）`);
    }
    message = `${reasons.join('；')}，需确认后再建立新存档。`;
  } else if (unreadableOldRecords.length > 0) {
    message = `已准备好以当前表格建立新存档；同时检测到 ${unreadableOldRecords.length} 条旧记录读不出，将在备份原记录后继续。`;
  }

  const planId = createCurrentTableArchivePlan_ACU({
    status,
    chat,
    chatKey: capturedScope.chatKey,
    scope: capturedScope,
    isolationKey,
    targetMessageIndex,
    targetAiFloor,
    requiresConfirmation,
    candidateData,
    activeScheduleSummary,
    expectedFullScheduleSummary,
    migratedHiddenSheets,
    unreadableOldRecords,
    chatTagFingerprints: captureAllAiTagFingerprints_ACU(chat, isolationKey),
  });

  return makeArchiveAssessment_ACU({
    status,
    isolationKey,
    hasRestorableRecoveryBackup,
    message,
  }, {
    planId,
    targetMessageIndex,
    targetAiFloor,
    replayBaseKind: replay.baseKind,
    requiresConfirmation,
    candidateData: clone_ACU(candidateData),
    migratedHiddenSheetKeys: migratedHiddenSheets.map(item => item.sheetKey),
    unreadableOldRecords,
    unreadableSheets,
    runtimeDiffs,
    conflictingIdentityMerges,
    rowIdRepairCount: deduped.repairs.length,
  });
}

function buildCurrentTableArchiveCandidateChat_ACU(plan: CurrentTableArchivePlan_ACU): {
  candidateChat: any[];
  downgradedFullCheckpointIndices: number[];
  removedTransitionCheckpointIndices: number[];
} {
  const candidateChat = clone_ACU(plan.chat);
  const now = Date.now();
  const targetMessageIndex = plan.targetMessageIndex;
  const targetMessage = candidateChat[targetMessageIndex];
  if (!targetMessage || targetMessage.is_user) {
    throw new Error(`新存档目标 AI 楼层不存在或已变化：messageIndex=${targetMessageIndex}。`);
  }

  // 1. 更早的 full checkpoint 全部降级为 seq<=0 的 data_replace(checkpoint_fallback)，
  //    原帧留备份，且绝不覆盖已有非空 recoveryBackup。
  const downgradedFullCheckpointIndices: number[] = [];
  for (let messageIndex = 0; messageIndex < targetMessageIndex; messageIndex += 1) {
    const downgraded = downgradeFullCheckpointToFallbackOnMessage_ACU(
      candidateChat,
      plan.isolationKey,
      messageIndex,
      {
        createdAt: now,
        recoveryKind: 'current_table_archive',
        sourceMessageIndex: targetMessageIndex,
      },
    );
    if (downgraded) downgradedFullCheckpointIndices.push(messageIndex);
  }

  // 2. 移除目标层之前的旧过渡根（spv79TransitionCheckpoint / compatTransitionCheckpoint），移除前写入对应楼层恢复备份；
  //    目标层自身的旧过渡根与原 storageFrame 在步骤 3 中合并入同一份恢复备份。
  const removedTransitionCheckpointIndices = removeTransitionCheckpointsUpToIndex_ACU(
    candidateChat,
    plan.isolationKey,
    targetMessageIndex - 1,
    {
      createdAt: now,
      recoveryKind: 'current_table_archive',
      sourceMessageIndex: targetMessageIndex,
    },
  );

  // 3. 在目标层写入新的 full checkpoint（reason=integrity_repair）与迁移的 sheet_hide 事件。
  const fullBuild = buildCanonicalFullCheckpoint_ACU({
    createdAt: now,
    reason: 'integrity_repair',
    data: plan.candidateData,
    ...(Object.keys(plan.activeScheduleSummary).length > 0 ? { scheduleSummary: plan.activeScheduleSummary } : {}),
    archiveProvenance: { version: 1, kind: 'current_table_archive' },
    context: {
      messageIndex: targetMessageIndex,
      aiFloor: plan.targetAiFloor,
      isolationKey: plan.isolationKey,
      reason: 'integrity_repair',
    },
  });
  if (!fullBuild.checkpoint) {
    throw new Error(`新存档 full checkpoint 校验失败：${fullBuild.error}`);
  }

  const migratedHiddenCheckpoints: TableSheetCheckpointV2_ACU[] = [];
  for (const hidden of plan.migratedHiddenSheets) {
    const hiddenBuild = buildCanonicalSheetCheckpoint_ACU({
      createdAt: hidden.createdAt ?? now,
      reason: 'integrity_repair',
      sheetKey: hidden.sheetKey,
      data: hidden.data,
      ...(hidden.scheduleSummary ? { scheduleSummary: hidden.scheduleSummary } : {}),
      context: {
        messageIndex: targetMessageIndex,
        aiFloor: plan.targetAiFloor,
        isolationKey: plan.isolationKey,
        reason: 'integrity_repair',
      },
    });
    if (!hiddenBuild.checkpoint) {
      throw new Error(`隐藏表 ${hidden.sheetKey} 迁移 checkpoint 校验失败：${hiddenBuild.error}`);
    }
    migratedHiddenCheckpoints.push({
      ...hiddenBuild.checkpoint,
      ...(hidden.hideSourcePresetName ? { hideSourcePresetName: hidden.hideSourcePresetName } : {}),
      timeline: {
        kind: 'sheet_hide',
        activateAtMessageIndex: targetMessageIndex,
        afterSeq: 0,
      },
    });
  }

  const targetFrame: TableStorageFrameV2_ACU = {
    version: 2,
    checkpoint: fullBuild.checkpoint,
    logEntries: [],
  };
  appendFrameSheetTimelineEvents_ACU(targetFrame, migratedHiddenCheckpoints);

  const targetContainerInspection = inspectIsolatedDataContainer_ACU(targetMessage);
  const previousRawIsolatedData = targetContainerInspection.status === 'corrupt'
    ? clone_ACU(targetMessage.TavernDB_ACU_IsolatedData)
    : undefined;
  const isolatedData: Record<string, any> = targetContainerInspection.status === 'corrupt'
    ? {}
    : cloneIsolatedData_ACU(targetMessage) as Record<string, any>;
  const existingTag: Record<string, any> = isolatedData[plan.isolationKey] && typeof isolatedData[plan.isolationKey] === 'object' && !Array.isArray(isolatedData[plan.isolationKey])
    ? clone_ACU(isolatedData[plan.isolationKey])
    : {};
  const previousRawFrame = existingTag.storageFrame;
  const previousCompatTransition = existingTag.compatTransitionCheckpoint;
  const previousSpv79Transition = existingTag.spv79TransitionCheckpoint;
  const targetHadTransition = ('compatTransitionCheckpoint' in existingTag) || ('spv79TransitionCheckpoint' in existingTag);
  if (targetHadTransition) {
    removedTransitionCheckpointIndices.push(targetMessageIndex);
  }
  const nextTagData: Record<string, any> = {
    ...existingTag,
    _acu_storage_version: 2 as const,
    storageFrame: targetFrame,
  };
  delete nextTagData.compatTransitionCheckpoint;
  delete nextTagData.spv79TransitionCheckpoint;
  if (
    previousRawFrame !== undefined
    || previousCompatTransition !== undefined
    || previousSpv79Transition !== undefined
    || previousRawIsolatedData !== undefined
  ) {
    attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
      version: 1,
      createdAt: now,
      recoveryKind: 'current_table_archive',
      sourceMessageIndex: targetMessageIndex,
      failedMessageIndex: targetMessageIndex,
      ...(previousRawFrame !== undefined ? { storageFrame: clone_ACU(previousRawFrame) as TableStorageFrameV2_ACU } : {}),
      ...(previousRawIsolatedData !== undefined ? { rawIsolatedData: previousRawIsolatedData } : {}),
      ...(previousCompatTransition !== undefined ? { compatTransitionCheckpoint: clone_ACU(previousCompatTransition) } : {}),
      ...(previousSpv79Transition !== undefined ? { spv79TransitionCheckpoint: clone_ACU(previousSpv79Transition) } : {}),
    });
  }
  isolatedData[plan.isolationKey] = nextTagData;
  targetMessage.TavernDB_ACU_IsolatedData = isolatedData;

  return {
    candidateChat,
    downgradedFullCheckpointIndices,
    removedTransitionCheckpointIndices,
  };
}

async function validateCurrentTableArchiveCandidate_ACU(
  plan: CurrentTableArchivePlan_ACU,
  candidateChat: any[],
): Promise<void> {
  // 1. 单根不变量校验
  const singleRootViolation = assertSingleActiveFullCheckpointV2_ACU(
    candidateChat,
    plan.isolationKey,
    'current_table_archive',
  );
  if (singleRootViolation) {
    throw new Error(singleRootViolation);
  }

  // 2. 严格回放校验：必须从新 full checkpoint 起算，无兼容修补、无过渡根，数据指纹逐字一致
  const strictReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, plan.isolationKey, {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
    allowTemporaryTemplateBaseline: false,
    backgroundFixation: 'skip',
  });
  if (!strictReplay || strictReplay.baseKind !== 'full_checkpoint') {
    throw new Error(`新存档候选严格回放未以完整存档点为基底（baseKind=${strictReplay?.baseKind || 'none'}）。`);
  }
  if (strictReplay.requiresCheckpointConvergence || strictReplay.compatibilityRepairs?.length) {
    throw new Error('新存档候选严格回放仍依赖兼容补锚，拒绝提交。');
  }
  if (getTableDataFingerprint_ACU(strictReplay.data) !== getTableDataFingerprint_ACU(plan.candidateData)) {
    throw new Error('新存档候选严格回放得到的表格数据与写入前不一致，拒绝提交。');
  }

  // 3. 隐藏表一致性校验（数量、键、数据与来源模板名）
  const postLifecycle = deriveSheetLifecycleFromFramesV2_ACU(candidateChat, plan.isolationKey);
  if (postLifecycle.indeterminateSheetKeys.length > 0) {
    throw new Error(`新存档候选存在不可判定的表生命周期状态：${postLifecycle.indeterminateSheetKeys.join('、')}。`);
  }
  const expectedHiddenKeys = plan.migratedHiddenSheets.map(item => item.sheetKey).sort();
  if (JSON.stringify(postLifecycle.hiddenSheetKeys) !== JSON.stringify(expectedHiddenKeys)) {
    throw new Error(`新存档候选隐藏表列表不一致：期望 ${expectedHiddenKeys.join('、') || '无'}，实际 ${postLifecycle.hiddenSheetKeys.join('、') || '无'}。`);
  }
  for (const hidden of plan.migratedHiddenSheets) {
    const entry = postLifecycle.statusBySheetKey[hidden.sheetKey];
    if (!entry?.restoreSourceData) {
      throw new Error(`新存档候选缺少隐藏表 ${hidden.sheetKey} 的恢复数据。`);
    }
    if (getTableDataFingerprint_ACU({ [hidden.sheetKey]: entry.restoreSourceData })
      !== getTableDataFingerprint_ACU({ [hidden.sheetKey]: hidden.data })) {
      throw new Error(`新存档候选隐藏表 ${hidden.sheetKey} 的数据与写入前不一致。`);
    }
    if ((entry.hideSourcePresetName || undefined) !== (hidden.hideSourcePresetName || undefined)) {
      throw new Error(`新存档候选隐藏表 ${hidden.sheetKey} 的来源模板名与写入前不一致。`);
    }
  }

  // 4. 进度与起算基线一致性校验
  const postSchedule = sanitizeScheduleSummaryMapV2_ACU(
    collectScheduleSummaryFromFramesV2_ACU(candidateChat, plan.isolationKey),
    { maxAiFloor: plan.targetAiFloor, dropEmptyEntries: true },
  );
  for (const [sheetKey, expectedEntry] of Object.entries(plan.expectedFullScheduleSummary)) {
    const actualEntry = postSchedule[sheetKey];
    if (JSON.stringify(actualEntry || {}) !== JSON.stringify(expectedEntry)) {
      throw new Error(`新存档候选的表进度与起算基线不一致：sheetKey=${sheetKey}。`);
    }
  }

  // 5. 模板切换模式判定校验：新存档后不得再被判 blocked
  const switchMode = resolveTemplateSwitchMode_ACU(candidateChat, plan.isolationKey);
  if (switchMode.mode === 'blocked') {
    throw new Error(`新存档候选仍被模板切换模式判定拦截：${switchMode.reason}`);
  }
}

/**
 * 步骤 3B-1（K1）：提交由 prepareCurrentTableArchive_ACU 生成的新存档计划。
 *
 * 复用现有独占写事务、Swipe 归档作废、严格保存、失败回滚与 SQLite 重载链；
 * 写入前、保存失败回滚前、保存后与重载后均核对仍在原聊天（seq-safe-rewrite.mmd / rewrite-impl-1）。
 */
export async function commitPreparedCurrentTableArchive_ACU(
  planId: string,
  options: CommitCurrentTableArchiveOptions_ACU = {},
): Promise<CurrentTableArchiveCommitResult_ACU> {
  const plan = currentTableArchivePlans_ACU.get(planId);
  const failure = (error: string): CurrentTableArchiveCommitResult_ACU => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
  });
  if (!plan) return failure('新存档计划不存在或已失效，请重新发起当前操作。');
  if (plan.requiresConfirmation && options.confirmProceed !== true) {
    return failure('当前新存档计划包含差异或待确认项，必须显式确认后才能提交。');
  }
  if (!currentScopeMatches_ACU(plan)) {
    currentTableArchivePlans_ACU.delete(planId);
    const kind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat';
    return {
      status: 'commit_failed_rolled_back',
      planId,
      error: '建立新存档前已切换聊天，已取消写入。',
      scopeChanged: true,
      scopeChangeKind: kind,
    };
  }
  const changedBeforeBuild = archivePlanChatUnchanged_ACU(plan);
  if (changedBeforeBuild) {
    currentTableArchivePlans_ACU.delete(planId);
    return failure(changedBeforeBuild);
  }

  const baselineMessageRefs = [...plan.chat];
  let built: ReturnType<typeof buildCurrentTableArchiveCandidateChat_ACU>;
  try {
    built = buildCurrentTableArchiveCandidateChat_ACU(plan);
  } catch (error) {
    return failure(`新存档候选构造失败：${getErrorMessage_ACU(error)}`);
  }
  try {
    await validateCurrentTableArchiveCandidate_ACU(plan, built.candidateChat);
  } catch (error) {
    return failure(`新存档候选核对失败，未保存任何更改：${getErrorMessage_ACU(error)}`);
  }

  const unreadableOldRecordCount = plan.unreadableOldRecords.length;
  const notice = unreadableOldRecordCount > 0
    ? `有 ${unreadableOldRecordCount} 条旧记录读不出，已留备份。`
    : undefined;
  const migratedHiddenSheetKeys = plan.migratedHiddenSheets.map(item => item.sheetKey);

  return executeSafeV2RewriteCommit_ACU({
    planId,
    plan,
    reason: 'v2_current_table_archive',
    baselineMessageRefs,
    candidateChat: built.candidateChat,
    checkUnchanged: () => archivePlanChatUnchanged_ACU(plan),
    deletePlan: () => { currentTableArchivePlans_ACU.delete(planId); },
    scopeChangedBeforeLockError: '建立新存档前已切换聊天，已取消写入。',
    scopeChangedInLockError: '等待写入锁期间已切换聊天，已取消写入。',
    postSaveScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天新存档已保存，但期间隔离标识已切换，未改动当前视图。'
      : '原聊天新存档已保存，但期间聊天已切换，未改动当前聊天状态。'),
    postSaveStateCheckErrorPrefix: '原聊天新存档已保存，但保存后状态核对失败：',
    preReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天新存档已保存，但重载前隔离标识已切换，未执行运行时重载。'
      : '原聊天新存档已保存，但重载前聊天已切换，未执行运行时重载。'),
    duringReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天新存档已保存，但运行时重载期间隔离标识已切换。'
      : '原聊天新存档已保存，但运行时重载期间聊天已切换。'),
    extraFields: {
      targetMessageIndex: plan.targetMessageIndex,
      downgradedFullCheckpointIndices: built.downgradedFullCheckpointIndices,
      removedTransitionCheckpointIndices: built.removedTransitionCheckpointIndices,
      migratedHiddenSheetKeys,
      unreadableOldRecordCount,
      ...(notice ? { notice } : {}),
    },
  });
}

/**
 * 便捷入口：供 K2 免确认直通路径使用。
 * - 当评估结果为 `ready`（或需确认且显式传入 `confirmProceed: true`）时立即提交；
 * - 否则零写入并返回评估结果供上层处理（如弹窗确认或进入 K3 选择流程）。
 */
export async function establishCurrentTableArchive_ACU(
  options: PrepareCurrentTableArchiveOptions_ACU & CommitCurrentTableArchiveOptions_ACU = {},
): Promise<{
  assessment: CurrentTableArchiveAssessment_ACU;
  commit: CurrentTableArchiveCommitResult_ACU | null;
}> {
  const assessment = await prepareCurrentTableArchive_ACU(options);
  if (!assessment.planId) {
    return { assessment, commit: null };
  }
  if (assessment.requiresConfirmation && options.confirmProceed !== true) {
    return { assessment, commit: null };
  }
  const commit = await commitPreparedCurrentTableArchive_ACU(assessment.planId, {
    confirmProceed: options.confirmProceed,
  });
  return { assessment, commit };
}

// ─── K2：显式操作级改写预算与受阻自动建档辅助 ─────────────────────────────────

/**
 * 显式操作级改写状态：在单次用户操作（换模板、可视化保存、手动追平、手动填表）的
 * 多道检查之间显式传递，禁止使用模块级全局标记。
 * 保证整个用户操作最多改写一次历史，且只在原操作成功后展示一次旧坏记录轻提示。
 */
export interface V2HistoryRewriteState_ACU {
  rewriteUsed: boolean;
  rewriteKind?: 'v2_recovery' | 'current_table_archive' | 'selective_table_archive' | 'blank_start_reset' | 'backup_restore';
  unreadableOldRecordCount?: number;
  unreadableNotice?: string;
  noticeShown?: boolean;
}

export function createV2HistoryRewriteState_ACU(): V2HistoryRewriteState_ACU {
  return { rewriteUsed: false };
}

export function flushCurrentTableArchiveSuccessNotice_ACU(
  rewriteState: V2HistoryRewriteState_ACU | null | undefined,
  showNotice: (notice: string) => void,
): boolean {
  if (
    !rewriteState
    || (rewriteState.rewriteKind !== 'current_table_archive' && rewriteState.rewriteKind !== 'selective_table_archive')
  ) {
    return false;
  }
  if (!rewriteState.unreadableNotice || rewriteState.noticeShown) return false;
  rewriteState.noticeShown = true;
  showNotice(rewriteState.unreadableNotice);
  return true;
}

export function decoratePostRewriteFailureError_ACU(
  rewriteState: V2HistoryRewriteState_ACU | null | undefined,
  errorText: string,
  actionLabel = '本次操作',
): string {
  const clean = String(errorText || '操作未完成。').trim();
  if (!rewriteState?.rewriteUsed) return clean;
  if (
    clean.includes('历史已改写')
    || clean.includes('新存档已保存')
    || clean.includes('历史修复已保存')
    || clean.includes('历史已以当前表格建立新存档')
    || clean.includes('已回到空白起点')
    || clean.includes('已从旧备份还原')
  ) {
    return clean;
  }
  const kindText = rewriteState.rewriteKind === 'current_table_archive' || rewriteState.rewriteKind === 'selective_table_archive'
    ? '历史已以当前表格建立新存档并留有备份'
    : rewriteState.rewriteKind === 'blank_start_reset'
      ? '历史已回到空白起点并留有原备份'
      : rewriteState.rewriteKind === 'backup_restore'
        ? '历史已从旧备份还原并留有原备份'
        : '历史已改写并留有备份';
  return `${kindText}，但${actionLabel}未完成：${clean}`;
}

export function formatCurrentTableArchiveBlockedMessage_ACU(
  assessment: CurrentTableArchiveAssessment_ACU,
  options: {
    actionText: string;
    priorSummary?: V2RecoverySummary_ACU | null;
    fallbackError?: string;
    extraTableData?: Record<string, any> | null;
  },
): string {
  const tableLabels = new Set<string>();
  const addSheetLabel = (sheetKey?: string, sheetName?: string): void => {
    const cleanKey = typeof sheetKey === 'string' ? sheetKey.trim() : '';
    const cleanName = typeof sheetName === 'string' ? sheetName.trim() : '';
    const extraName = !cleanName && cleanKey && options.extraTableData?.[cleanKey]?.name
      ? String(options.extraTableData[cleanKey].name).trim()
      : '';
    const name = cleanName || extraName;
    if (name && cleanKey) tableLabels.add(`「${name}」（${cleanKey}）`);
    else if (name) tableLabels.add(`「${name}」`);
    else if (cleanKey) tableLabels.add(cleanKey);
  };
  for (const diff of assessment.runtimeDiffs) addSheetLabel(diff.sheetKey, diff.sheetName);
  for (const merge of assessment.conflictingIdentityMerges) addSheetLabel(merge.toKey, merge.canonicalName);
  for (const item of assessment.unreadableSheets) addSheetLabel(item.sheetKey, item.sheetName);
  for (const key of options.priorSummary?.affectedSheetKeys || []) addSheetLabel(key);

  const floorLabelByIndex = new Map<number, string>();
  const addFloor = (messageIndex?: number, aiFloor?: number): void => {
    if (typeof messageIndex !== 'number' || !Number.isInteger(messageIndex) || messageIndex < 0) return;
    const hasAiFloor = typeof aiFloor === 'number' && Number.isInteger(aiFloor) && aiFloor > 0;
    if (hasAiFloor) {
      floorLabelByIndex.set(messageIndex, `第 ${aiFloor} AI楼层（消息 #${messageIndex}）`);
    } else if (!floorLabelByIndex.has(messageIndex)) {
      floorLabelByIndex.set(messageIndex, `消息 #${messageIndex}`);
    }
  };
  for (const item of assessment.unreadableSheets) addFloor(item.messageIndex, item.aiFloor);
  if (floorLabelByIndex.size === 0 && typeof assessment.targetMessageIndex === 'number') {
    addFloor(assessment.targetMessageIndex, assessment.targetAiFloor);
  }
  if (typeof options.priorSummary?.sourceMessageIndex === 'number') {
    addFloor(options.priorSummary.sourceMessageIndex);
  }
  const floorLabels = [...floorLabelByIndex.values()];

  const reasons: string[] = [];
  if (assessment.runtimeDiffs.length > 0) {
    const diffDetails = assessment.runtimeDiffs.map(diff => {
      if (diff.reason === 'missing_in_replay') return `「${diff.sheetName}」在界面存在但历史回放缺失`;
      if (diff.reason === 'missing_in_runtime') return `「${diff.sheetName}」在历史回放存在但界面未显示`;
      return `「${diff.sheetName}」界面 ${diff.runtimeRowCount} 行与历史回放 ${diff.replayRowCount} 行不一致`;
    });
    reasons.push(`重新读取的表格与界面显示不一致：${diffDetails.join('；')}`);
  }
  if (assessment.conflictingIdentityMerges.length > 0) {
    const mergeDetails = assessment.conflictingIdentityMerges.map(
      item => `「${item.canonicalName}」归并覆盖了 ${item.conflictingRowIds.length} 行不同内容`,
    );
    reasons.push(`兼容归并存在内容不同的行覆盖：${mergeDetails.join('；')}`);
  }
  if (assessment.unreadableSheets.length > 0) {
    const sheetDetails = assessment.unreadableSheets.map(item => {
      const cleanKey = typeof item.sheetKey === 'string' ? item.sheetKey.trim() : '';
      const cleanName = typeof item.sheetName === 'string' ? item.sheetName.trim() : '';
      const extraName = !cleanName && cleanKey && options.extraTableData?.[cleanKey]?.name
        ? String(options.extraTableData[cleanKey].name).trim()
        : '';
      const resolvedName = cleanName || extraName;
      const target = resolvedName && cleanKey
        ? `「${resolvedName}」（${cleanKey}）`
        : (resolvedName || cleanKey ? `「${resolvedName || cleanKey}」` : '（无法判断归属表）');
      return `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}）${target}：${item.reason}`;
    });
    const hasUnattributable = assessment.unreadableSheets.some(item => !item.attributable);
    reasons.push(hasUnattributable
      ? `检测到无法判断归属表的损坏记录，不能假定其他表不受影响：${sheetDetails.join('；')}`
      : `部分表或隐藏表读不出：${sheetDetails.join('；')}`);
  }
  if (assessment.status === 'unreadable_or_empty' && assessment.hasRestorableRecoveryBackup) {
    reasons.push('当前表格不可读出或为空，但检测到聊天中保留了可还原的旧备份（需用户选择处理方式，当前未自动写入）');
  } else if (assessment.status === 'unreadable_or_empty' && assessment.recoveryBackupBlockedReason) {
    reasons.push(`当前表格不可读出或为空；检测到聊天中留有旧备份但不能安全自动还原：${assessment.recoveryBackupBlockedReason}`);
  }
  if (reasons.length === 0 && assessment.message) {
    reasons.push(assessment.message);
  }
  if (options.priorSummary?.message && !reasons.some(item => item.includes(options.priorSummary!.message))) {
    reasons.push(options.priorSummary.message);
  }
  if (options.fallbackError && !reasons.some(item => item.includes(options.fallbackError!))) {
    reasons.push(options.fallbackError);
  }

  const reasonText = reasons.join('；') || '当前聊天历史需要人工核对处理。';
  const lines = [
    `无法自动以当前表格继续，已停止「${options.actionText}」且未写入任何数据。`,
    `涉及表格：${tableLabels.size > 0 ? [...tableLabels].join('、') : '未定位到具体单表（全历史检查受阻）'}`,
    ...(floorLabels.length > 0 ? [`定位楼层：${floorLabels.join('、')}`] : []),
    `原因：${reasonText}`,
    ...(reasonText.includes('导出原始数据帧备份')
      ? []
      : ['建议：请先到「数据管理」页点击「导出原始数据帧备份」保留现场，再排查或处理问题。']),
  ];
  return lines.join('\n');
}

export type TryAutoEstablishCurrentTableArchiveResult_ACU =
  | {
    outcome: 'committed';
    assessment: CurrentTableArchiveAssessment_ACU;
    commit: CurrentTableArchiveCommitResult_ACU;
  }
  | {
    outcome: 'blocked';
    assessment: CurrentTableArchiveAssessment_ACU;
  }
  | {
    outcome: 'commit_failed';
    assessment: CurrentTableArchiveAssessment_ACU;
    commit: CurrentTableArchiveCommitResult_ACU;
  }
  | {
    outcome: 'committed_postcondition_failed';
    assessment: CurrentTableArchiveAssessment_ACU;
    commit: CurrentTableArchiveCommitResult_ACU;
  }
  | {
    outcome: 'scope_switched';
    committedToOriginalChat: boolean;
    assessment?: CurrentTableArchiveAssessment_ACU;
    commit?: CurrentTableArchiveCommitResult_ACU;
  }
  | {
    outcome: 'rewrite_budget_exhausted';
  };

/**
 * K2 共用入口：在单次操作内最多尝试一次「以当前表格建立新存档」。
 * 仅当评估状态为 `ready` 且不需要确认时才执行写入；其余情况（与界面不一致、归并覆盖冲突、
 * 部分读不出、全部读不出、只剩旧备份）一律零写入返回 `blocked`（留给 K3）。
 */
export async function tryAutoEstablishCurrentTableArchive_ACU(options: {
  chat?: any[];
  isolationKey?: string;
  runtimeTableData?: TableDataObject_ACU | null;
  scopeBefore?: ChatOperationScopeSnapshot_ACU;
  rewriteState: V2HistoryRewriteState_ACU;
}): Promise<TryAutoEstablishCurrentTableArchiveResult_ACU> {
  if (options.rewriteState.rewriteUsed) {
    return { outcome: 'rewrite_budget_exhausted' };
  }
  const scopeBefore = options.scopeBefore ?? captureChatOperationScope_ACU(options.chat, options.isolationKey);
  if (!chatOperationScopeMatches_ACU(scopeBefore)) {
    return { outcome: 'scope_switched', committedToOriginalChat: false };
  }

  const assessment = await prepareCurrentTableArchive_ACU({
    chat: options.chat ?? getChatArray_ACU(),
    isolationKey: options.isolationKey ?? scopeBefore.isolationKey,
    runtimeTableData: options.runtimeTableData,
  });

  if (!chatOperationScopeMatches_ACU(scopeBefore)) {
    return { outcome: 'scope_switched', committedToOriginalChat: false, assessment };
  }

  if (assessment.status !== 'ready' || assessment.requiresConfirmation || !assessment.planId) {
    return { outcome: 'blocked', assessment };
  }

  const commit = await commitPreparedCurrentTableArchive_ACU(assessment.planId);
  const savedToOriginal = commit.status === 'committed' || commit.status === 'committed_postcondition_failed';

  if (savedToOriginal) {
    options.rewriteState.rewriteUsed = true;
    options.rewriteState.rewriteKind = 'current_table_archive';
    if (typeof commit.unreadableOldRecordCount === 'number' && commit.unreadableOldRecordCount > 0) {
      options.rewriteState.unreadableOldRecordCount = commit.unreadableOldRecordCount;
      options.rewriteState.unreadableNotice = commit.notice
        || `有 ${commit.unreadableOldRecordCount} 条旧记录读不出，已留备份。`;
    }
  }

  if (commit.scopeChanged || !chatOperationScopeMatches_ACU(scopeBefore)) {
    return {
      outcome: 'scope_switched',
      committedToOriginalChat: savedToOriginal,
      assessment,
      commit,
    };
  }

  if (commit.status === 'committed_postcondition_failed') {
    return { outcome: 'committed_postcondition_failed', assessment, commit };
  }
  if (commit.status !== 'committed') {
    return { outcome: 'commit_failed', assessment, commit };
  }
  return { outcome: 'committed', assessment, commit };
}

// ─── K3B 底层安全写入原语（不反向依赖 v2-partial-recovery-scan）──────────────────

export interface PrepareCustomCurrentTableArchiveOptions_ACU {
  chat?: any[];
  isolationKey?: string;
  targetMessageIndex?: number;
  candidateData: TableDataObject_ACU;
  migratedHiddenSheets: Array<{
    sheetKey: string;
    data: Sheet_ACU;
    scheduleSummary?: TableCheckpointScheduleSummaryV2_ACU;
    hideSourcePresetName?: string;
    createdAt?: number;
  }>;
  activeScheduleSummary?: Record<string, TableCheckpointScheduleSummaryV2_ACU>;
  unreadableOldRecords?: CurrentTableArchiveUnreadableRecord_ACU[];
}

export function findLatestAiMessageIndexWithAnyV2OrCorruptTrace_ACU(chat: any[], isolationKey: string): number {
  for (let messageIndex = chat.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    if (inspectIsolatedDataContainer_ACU(message).status === 'corrupt') return messageIndex;
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (hasAnyV2HistoryEvidenceOnTag_ACU(tagData)) return messageIndex;
  }
  for (let messageIndex = chat.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = chat[messageIndex];
    if (message && !message.is_user) return messageIndex;
  }
  return -1;
}

/**
 * K3B 底层原语 1：按用户已选定的活跃表、隐藏表（含「从空表开始」的空结构 / 空隐藏事件）与进度
 * 构造可提交的新存档计划，复用 commitPreparedCurrentTableArchive_ACU 的校验、备份、回滚与切聊保护。
 */
export function prepareCustomCurrentTableArchive_ACU(
  options: PrepareCustomCurrentTableArchiveOptions_ACU,
): { ok: true; planId: string; targetMessageIndex: number; targetAiFloor: number } | { ok: false; error: string } {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const capturedScope = captureChatOperationScope_ACU(chat, isolationKey);
  pruneStaleCurrentTableArchivePlans_ACU(chat, capturedScope);

  if (!Array.isArray(chat) || chat.length === 0) {
    return { ok: false, error: '当前聊天没有可用的 AI 回复楼层，无法写入新存档。' };
  }

  const resolvedTargetIndex = typeof options.targetMessageIndex === 'number'
    && Number.isInteger(options.targetMessageIndex)
    && options.targetMessageIndex >= 0
    && options.targetMessageIndex < chat.length
    && chat[options.targetMessageIndex]
    && !chat[options.targetMessageIndex].is_user
    ? options.targetMessageIndex
    : findLatestAiMessageIndexWithAnyV2OrCorruptTrace_ACU(chat, isolationKey);
  if (resolvedTargetIndex < 0) {
    return { ok: false, error: '当前聊天找不到可用于落盘新存档的 AI 回复楼层。' };
  }

  const targetAiFloor = countAiFloorInChat_ACU(chat, resolvedTargetIndex);
  const deduped = dedupeCompatTransitionRowIdentities_ACU(clone_ACU(options.candidateData));
  padShortSheetRowsWithoutRenumbering_ACU(deduped.data);
  const candidateData = deduped.data;

  const candidateCheck = buildCanonicalFullCheckpoint_ACU({
    createdAt: Date.now(),
    reason: 'integrity_repair',
    data: candidateData,
  });
  if (!candidateCheck.checkpoint) {
    return { ok: false, error: `新存档表结构校验失败：${candidateCheck.error}` };
  }

  const migratedHiddenSheets: MigratedHiddenSheetSpec_ACU[] = [];
  for (const hidden of options.migratedHiddenSheets || []) {
    if (Object.prototype.hasOwnProperty.call(candidateData, hidden.sheetKey)) continue;
    const dedupedHidden = dedupeCompatTransitionRowIdentities_ACU({
      [hidden.sheetKey]: clone_ACU(hidden.data),
    } as TableDataObject_ACU);
    padShortSheetRowsWithoutRenumbering_ACU(dedupedHidden.data);
    const hiddenSheetData = dedupedHidden.data[hidden.sheetKey] as Sheet_ACU;
    const hiddenCheck = buildCanonicalSheetCheckpoint_ACU({
      createdAt: hidden.createdAt ?? Date.now(),
      reason: 'integrity_repair',
      sheetKey: hidden.sheetKey,
      data: hiddenSheetData,
    });
    if (!hiddenCheck.checkpoint) {
      return { ok: false, error: `隐藏表 ${hidden.sheetKey} 结构校验失败：${hiddenCheck.error}` };
    }
    const sanitizedHiddenSchedule = sanitizeSheetScheduleSummaryV2_ACU(hidden.scheduleSummary, {
      maxAiFloor: targetAiFloor,
      dropEmpty: true,
    });
    migratedHiddenSheets.push({
      sheetKey: hidden.sheetKey,
      data: hiddenSheetData,
      ...(sanitizedHiddenSchedule ? { scheduleSummary: sanitizedHiddenSchedule } : {}),
      ...(hidden.hideSourcePresetName ? { hideSourcePresetName: hidden.hideSourcePresetName } : {}),
      ...(typeof hidden.createdAt === 'number' && Number.isFinite(hidden.createdAt) && hidden.createdAt >= 0
        ? { createdAt: hidden.createdAt }
        : {}),
    });
  }

  const activeScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
  const rawActiveSchedule = options.activeScheduleSummary || {};
  for (const sheetKey of Object.keys(candidateData)) {
    if (!sheetKey.startsWith('sheet_')) continue;
    const entry = sanitizeSheetScheduleSummaryV2_ACU(rawActiveSchedule[sheetKey], {
      maxAiFloor: targetAiFloor,
      dropEmpty: true,
    });
    if (entry) activeScheduleSummary[sheetKey] = entry;
  }
  const expectedFullScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = clone_ACU(activeScheduleSummary);
  for (const hidden of migratedHiddenSheets) {
    if (hidden.scheduleSummary) {
      expectedFullScheduleSummary[hidden.sheetKey] = clone_ACU(hidden.scheduleSummary);
    }
  }

  const planId = createCurrentTableArchivePlan_ACU({
    status: 'ready',
    chat,
    chatKey: capturedScope.chatKey,
    scope: capturedScope,
    isolationKey,
    targetMessageIndex: resolvedTargetIndex,
    targetAiFloor,
    requiresConfirmation: false,
    candidateData,
    activeScheduleSummary,
    expectedFullScheduleSummary,
    migratedHiddenSheets,
    unreadableOldRecords: clone_ACU(options.unreadableOldRecords || []),
    chatTagFingerprints: captureAllAiTagFingerprints_ACU(chat, isolationKey),
  });

  return { ok: true, planId, targetMessageIndex: resolvedTargetIndex, targetAiFloor };
}

/**
 * 判定当前隔离域中存在的唯一全量存档点是否严格属于「可降级的模板空根」
 * （无数据行、无日志、无隐藏表/时间线事件、无填表进度、无过渡根、无损坏帧）。
 * 含真实数据的起点一律返回 null，绝不允许降级。
 */
function findDemotableTemplateOnlyRootForBackupRestore_ACU(
  chat: any[],
  isolationKey: string,
): { messageIndex: number; aiFloor: number } | null {
  if (!Array.isArray(chat) || chat.length === 0) return null;
  if (findLatestTransitionCheckpoint_ACU(chat, isolationKey) !== null) return null;
  if (findMalformedV2FrameAtOrAfterRoot_ACU(chat, isolationKey) !== null) return null;

  const isolationConfig = { enabled: Boolean(isolationKey), code: isolationKey };
  const fullIndices: number[] = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    if (inspectIsolatedDataContainer_ACU(message).status === 'corrupt') return null;
    if (hasLegacyTopLevelTableData_ACU(message, isolationConfig)) return null;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
    if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
    if (isLegacyV1TagData_ACU(tagData)) return null;
    if (!isV2TagData_ACU(tagData)) {
      if (hasV2TableHistoryEvidence_ACU(tagData)) return null;
      continue;
    }
    const frame = tagData.storageFrame as TableStorageFrameV2_ACU;
    if (Array.isArray(frame.logEntries) && frame.logEntries.length > 0) return null;
    if (frameHasSheetTimelineArtifacts_ACU(frame)) return null;
    if (frame.manualRefillProgress !== undefined) return null;
    if (frame.checkpoint?.kind === 'full') {
      fullIndices.push(messageIndex);
    } else if (frame.perSheetCheckpoints && Object.keys(frame.perSheetCheckpoints).length > 0) {
      return null;
    }
  }
  if (fullIndices.length !== 1) return null;

  const rootIndex = fullIndices[0];
  const rootTag = readIsolatedTagData_ACU(chat[rootIndex], isolationKey) as Record<string, any> | null;
  const rootFrame = rootTag?.storageFrame as TableStorageFrameV2_ACU | undefined;
  const rootCp = rootFrame?.checkpoint;
  if (!rootFrame || !rootCp || rootCp.kind !== 'full') return null;
  const isInitOrMigration = rootCp.reason === 'init' || rootCp.reason === 'migration';
  const isManualRefillTemplateRoot = rootCp.fallbackProvenance?.kind === 'manual_refill_template_root';
  if (!isInitOrMigration && !isManualRefillTemplateRoot) return null;
  if (!validateCanonicalCheckpoint_ACU(rootCp).valid) return null;
  if (hasAnySheetDataRows_ACU(rootCp.data)) return null;
  if (Object.keys(sanitizeScheduleSummaryMapV2_ACU(rootCp.scheduleSummary, { dropEmptyEntries: true })).length > 0) {
    return null;
  }
  const cpEvent = rootCp.event && typeof rootCp.event === 'object' ? rootCp.event : undefined;
  if (extractValidEventSheetKeys_ACU(cpEvent?.filledSheetKeys).length > 0
    || extractValidEventSheetKeys_ACU(cpEvent?.groupKeys).length > 0) {
    return null;
  }
  for (const sheetCp of Object.values(rootFrame.perSheetCheckpoints || {})) {
    if (!sheetCp || typeof sheetCp !== 'object') return null;
    if ((sheetCp as TableSheetCheckpointV2_ACU).timeline !== undefined) return null;
    if (hasAnySheetDataRows_ACU({ [(sheetCp as TableSheetCheckpointV2_ACU).sheetKey || 'sheet_0']: (sheetCp as TableSheetCheckpointV2_ACU).data })) {
      return null;
    }
  }
  return { messageIndex: rootIndex, aiFloor: countAiFloorInChat_ACU(chat, rootIndex) };
}

function demoteTemplateOnlyRootInChatClone_ACU(
  candidateChat: any[],
  isolationKey: string,
  rootIndex: number,
  createdAt: number,
): void {
  const rootMessage = candidateChat[rootIndex];
  const isolatedData = cloneIsolatedData_ACU(rootMessage) as Record<string, any>;
  const existingTag = isolatedData[isolationKey] && typeof isolatedData[isolationKey] === 'object' && !Array.isArray(isolatedData[isolationKey])
    ? clone_ACU(isolatedData[isolationKey])
    : {};
  const previousFrame = existingTag.storageFrame as TableStorageFrameV2_ACU;
  const nextFrame: TableStorageFrameV2_ACU = {
    version: 2,
    logEntries: [],
  };
  const nextTagData: Record<string, any> = {
    ...existingTag,
    _acu_storage_version: 2 as const,
    storageFrame: nextFrame,
  };
  if (previousFrame && typeof previousFrame === 'object') {
    attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
      version: 1,
      createdAt,
      recoveryKind: 'demoted_template_only_root',
      sourceMessageIndex: rootIndex,
      storageFrame: clone_ACU(previousFrame),
    });
  }
  isolatedData[isolationKey] = nextTagData;
  rootMessage.TavernDB_ACU_IsolatedData = isolatedData;
}

export interface RecoveryBackupRestoreEligibility_ACU {
  status: 'none' | 'restorable' | 'blocked';
  canRestore: boolean;
  hasAnyBackupEvidence: boolean;
  requiresTemplateRootDemotion: boolean;
  templateRootMessageIndex?: number;
  templateRootAiFloor?: number;
  chosen?: ValidatedRecoveryBackupCandidate_ACU;
  blockedReasonCode?: RecoveryBackupBlockedReasonCode_ACU;
  blockedReason?: string;
}

/**
 * 统一评估「还原旧备份」可行性（供 K3B 选项生成与提交共用）：
 * - 原生 restorable 直接放行；
 * - 若因 existing_active_base 受阻且现存唯一全量存档严格仅为模板空根，则先模拟降级该空根再复检备份，
 *   通过时标记 requiresTemplateRootDemotion=true，提交阶段在同一次保存内原子完成「降级空根 + 还原备份」；
 * - 现存起点含真实数据或存在其他冲突备份/脏帧时，严格保持 blocked 并返回原因。
 */
export function evaluateRecoveryBackupRestoreEligibility_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
): RecoveryBackupRestoreEligibility_ACU {
  const safeChat = Array.isArray(chat) ? chat : [];
  const baseEval = evaluateRecoveryBackupsForIsolation_ACU(safeChat, isolationKey);
  if (baseEval.status === 'none') {
    return {
      status: 'none',
      canRestore: false,
      hasAnyBackupEvidence: baseEval.hasAnyBackupEvidence,
      requiresTemplateRootDemotion: false,
    };
  }
  if (baseEval.status === 'restorable') {
    return {
      status: 'restorable',
      canRestore: true,
      hasAnyBackupEvidence: true,
      requiresTemplateRootDemotion: false,
      chosen: baseEval.chosen,
    };
  }
  if (baseEval.blockedReasonCode === 'existing_active_base') {
    const demotableRoot = findDemotableTemplateOnlyRootForBackupRestore_ACU(safeChat, isolationKey);
    if (demotableRoot) {
      const simulatedChat = clone_ACU(safeChat);
      demoteTemplateOnlyRootInChatClone_ACU(simulatedChat, isolationKey, demotableRoot.messageIndex, Date.now());
      const afterDemoteEval = evaluateRecoveryBackupsForIsolation_ACU(simulatedChat, isolationKey);
      if (afterDemoteEval.status === 'restorable') {
        return {
          status: 'restorable',
          canRestore: true,
          hasAnyBackupEvidence: true,
          requiresTemplateRootDemotion: true,
          templateRootMessageIndex: demotableRoot.messageIndex,
          templateRootAiFloor: demotableRoot.aiFloor,
          chosen: afterDemoteEval.chosen,
        };
      }
      if (afterDemoteEval.status === 'blocked') {
        return {
          status: 'blocked',
          canRestore: false,
          hasAnyBackupEvidence: afterDemoteEval.hasAnyBackupEvidence,
          requiresTemplateRootDemotion: false,
          blockedReasonCode: afterDemoteEval.blockedReasonCode,
          blockedReason: afterDemoteEval.reason,
        };
      }
      return {
        status: 'none',
        canRestore: false,
        hasAnyBackupEvidence: afterDemoteEval.hasAnyBackupEvidence,
        requiresTemplateRootDemotion: false,
      };
    }
  }
  return {
    status: 'blocked',
    canRestore: false,
    hasAnyBackupEvidence: baseEval.hasAnyBackupEvidence,
    requiresTemplateRootDemotion: false,
    blockedReasonCode: baseEval.blockedReasonCode,
    blockedReason: baseEval.reason,
  };
}

interface RecoveryBackupRestorePlan_ACU {
  planId: string;
  chat: any[];
  chatKey: string;
  scope: ChatOperationScopeSnapshot_ACU;
  isolationKey: string;
  chosen: ValidatedRecoveryBackupCandidate_ACU;
  requiresTemplateRootDemotion: boolean;
  templateRootMessageIndex?: number;
  chatTagFingerprints: Array<{ messageIndex: number; fingerprint: string }>;
}

const recoveryBackupRestorePlans_ACU = new Map<string, RecoveryBackupRestorePlan_ACU>();

function planChatTagsUnchanged_ACU(
  chat: any[],
  isolationKey: string,
  expected: Array<{ messageIndex: number; fingerprint: string }>,
): string | null {
  const current = captureAllAiTagFingerprints_ACU(chat, isolationKey);
  if (current.length !== expected.length) {
    return '聊天 AI 楼层数量在等待确认期间已变化，请重新发起当前操作。';
  }
  for (let index = 0; index < current.length; index += 1) {
    if (current[index].messageIndex !== expected[index].messageIndex
      || current[index].fingerprint !== expected[index].fingerprint) {
      return `楼层 #${expected[index].messageIndex} 的表格历史已变化，请重新发起当前操作。`;
    }
  }
  return null;
}

/**
 * K3B 底层原语 2：准备「还原旧备份」计划（支持普通还原与模板空根同次降级再还原）。
 */
export function prepareRecoveryBackupRestore_ACU(options: {
  chat?: any[];
  isolationKey?: string;
} = {}): { ok: true; planId: string; eligibility: RecoveryBackupRestoreEligibility_ACU } | { ok: false; error: string; eligibility: RecoveryBackupRestoreEligibility_ACU } {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const scope = captureChatOperationScope_ACU(chat, isolationKey);
  const eligibility = evaluateRecoveryBackupRestoreEligibility_ACU(chat, isolationKey);
  if (!eligibility.canRestore || !eligibility.chosen) {
    return {
      ok: false,
      error: eligibility.blockedReason || '当前没有可安全还原的旧备份。',
      eligibility,
    };
  }
  const planId = `v2_backup_restore_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  recoveryBackupRestorePlans_ACU.set(planId, {
    planId,
    chat,
    chatKey: scope.chatKey,
    scope,
    isolationKey,
    chosen: clone_ACU(eligibility.chosen),
    requiresTemplateRootDemotion: eligibility.requiresTemplateRootDemotion,
    templateRootMessageIndex: eligibility.templateRootMessageIndex,
    chatTagFingerprints: captureAllAiTagFingerprints_ACU(chat, isolationKey),
  });
  return { ok: true, planId, eligibility };
}

export async function commitPreparedRecoveryBackupRestore_ACU(
  planId: string,
): Promise<V2RecoveryCommitResult_ACU> {
  const plan = recoveryBackupRestorePlans_ACU.get(planId);
  const failure = (error: string): V2RecoveryCommitResult_ACU => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
  });
  if (!plan) return failure('旧备份还原计划不存在或已失效，请重新发起当前操作。');
  if (!currentScopeMatches_ACU(plan)) {
    recoveryBackupRestorePlans_ACU.delete(planId);
    const kind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat';
    return {
      status: 'commit_failed_rolled_back',
      planId,
      error: '还原旧备份前已切换聊天，已取消写入。',
      scopeChanged: true,
      scopeChangeKind: kind,
    };
  }
  const changedBeforeBuild = planChatTagsUnchanged_ACU(plan.chat, plan.isolationKey, plan.chatTagFingerprints);
  if (changedBeforeBuild) {
    recoveryBackupRestorePlans_ACU.delete(planId);
    return failure(changedBeforeBuild);
  }

  const baselineMessageRefs = [...plan.chat];
  const candidateChat = clone_ACU(plan.chat);
  const now = Date.now();
  try {
    if (plan.requiresTemplateRootDemotion) {
      const demotable = findDemotableTemplateOnlyRootForBackupRestore_ACU(candidateChat, plan.isolationKey);
      if (!demotable || demotable.messageIndex !== plan.templateRootMessageIndex) {
        throw new Error('现有起点已不是可安全降级的模板空根，拒绝覆盖还原。');
      }
      demoteTemplateOnlyRootInChatClone_ACU(candidateChat, plan.isolationKey, demotable.messageIndex, now);
    }

    // 还原旧备份前，先将任意楼层上残留的空过渡存档归入可导出备份并从原位移除，
    // 避免较晚楼层的过渡根在冷回放时继续作为起点盖住刚还原的完整存档。
    for (let msgIdx = 0; msgIdx < candidateChat.length; msgIdx += 1) {
      const msg = candidateChat[msgIdx];
      if (!msg || msg.is_user) continue;
      const msgIsolated = cloneIsolatedData_ACU(msg) as Record<string, any>;
      const msgTag = msgIsolated[plan.isolationKey];
      if (!msgTag || typeof msgTag !== 'object' || Array.isArray(msgTag)) continue;
      const prevCompat = msgTag.compatTransitionCheckpoint;
      const prevSpv79 = msgTag.spv79TransitionCheckpoint;
      if (prevCompat === undefined && prevSpv79 === undefined) continue;
      const nextMsgTag = clone_ACU(msgTag);
      attachRecoveryBackupPreservingExisting_ACU(nextMsgTag, {
        version: 1,
        createdAt: now,
        recoveryKind: 'demoted_template_only_root',
        sourceMessageIndex: msgIdx,
        ...(prevCompat !== undefined ? { compatTransitionCheckpoint: clone_ACU(prevCompat) } : {}),
        ...(prevSpv79 !== undefined ? { spv79TransitionCheckpoint: clone_ACU(prevSpv79) } : {}),
      });
      delete nextMsgTag.compatTransitionCheckpoint;
      delete nextMsgTag.spv79TransitionCheckpoint;
      msgIsolated[plan.isolationKey] = nextMsgTag;
      msg.TavernDB_ACU_IsolatedData = msgIsolated;
    }

    const targetIndex = plan.chosen.messageIndex;
    const targetMessage = candidateChat[targetIndex];
    if (!targetMessage || targetMessage.is_user) {
      throw new Error(`备份还原目标楼层不存在：messageIndex=${targetIndex}。`);
    }
    const checkpointBuild = buildCanonicalFullCheckpoint_ACU({
      createdAt: now,
      reason: 'integrity_repair',
      data: plan.chosen.resolvedCandidateData,
      context: {
        messageIndex: targetIndex,
        aiFloor: countAiFloorInChat_ACU(candidateChat, targetIndex),
        isolationKey: plan.isolationKey,
        reason: 'integrity_repair',
      },
    });
    if (!checkpointBuild.checkpoint) {
      throw new Error(`备份还原 full checkpoint 校验失败：${checkpointBuild.error}`);
    }

    const isolatedData = cloneIsolatedData_ACU(targetMessage) as Record<string, any>;
    const existingTag = isolatedData[plan.isolationKey] && typeof isolatedData[plan.isolationKey] === 'object' && !Array.isArray(isolatedData[plan.isolationKey])
      ? clone_ACU(isolatedData[plan.isolationKey])
      : {};
    const nextTagData: Record<string, any> = {
      ...existingTag,
      _acu_storage_version: 2 as const,
      storageFrame: {
        version: 2,
        checkpoint: checkpointBuild.checkpoint,
        logEntries: [],
      } satisfies TableStorageFrameV2_ACU,
    };
    delete nextTagData.compatTransitionCheckpoint;
    delete nextTagData.spv79TransitionCheckpoint;
    isolatedData[plan.isolationKey] = nextTagData;
    targetMessage.TavernDB_ACU_IsolatedData = isolatedData;

    const singleRootViolation = assertSingleActiveFullCheckpointV2_ACU(
      candidateChat,
      plan.isolationKey,
      'k3b_backup_restore',
    );
    if (singleRootViolation) throw new Error(singleRootViolation);

    const strictReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, plan.isolationKey, {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
      allowTemporaryTemplateBaseline: false,
      backgroundFixation: 'skip',
    });
    if (!strictReplay || strictReplay.baseKind !== 'full_checkpoint') {
      throw new Error('旧备份还原后严格回放未以完整存档点为基底，拒绝提交。');
    }
    if (getTableDataFingerprint_ACU(strictReplay.data) !== getTableDataFingerprint_ACU(plan.chosen.resolvedCandidateData)) {
      throw new Error('旧备份还原后严格回放数据与原备份不一致，拒绝提交。');
    }
  } catch (error) {
    return failure(`旧备份还原候选构造或核对失败，未保存任何更改：${getErrorMessage_ACU(error)}`);
  }

  return executeSafeV2RewriteCommit_ACU({
    planId,
    plan,
    reason: 'v2_backup_restore',
    baselineMessageRefs,
    candidateChat,
    checkUnchanged: () => planChatTagsUnchanged_ACU(plan.chat, plan.isolationKey, plan.chatTagFingerprints),
    deletePlan: () => { recoveryBackupRestorePlans_ACU.delete(planId); },
    scopeChangedBeforeLockError: '还原旧备份前已切换聊天，已取消写入。',
    scopeChangedInLockError: '等待写入锁期间已切换聊天，已取消写入。',
    postSaveScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天的旧备份还原已保存，但期间隔离标识已切换，未改动当前视图。'
      : '原聊天的旧备份还原已保存，但期间聊天已切换，未改动当前聊天状态。'),
    postSaveStateCheckErrorPrefix: '原聊天的旧备份还原已保存，但保存后状态核对失败：',
    preReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天的旧备份还原已保存，但重载前隔离标识已切换，未执行运行时重载。'
      : '原聊天的旧备份还原已保存，但重载前聊天已切换，未执行运行时重载。'),
    duringReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天的旧备份还原已保存，但运行时重载期间隔离标识已切换。'
      : '原聊天的旧备份还原已保存，但运行时重载期间聊天已切换。'),
    extraFields: {},
  });
}

interface BlankStartResetPlan_ACU {
  planId: string;
  chat: any[];
  chatKey: string;
  scope: ChatOperationScopeSnapshot_ACU;
  isolationKey: string;
  chatTagFingerprints: Array<{ messageIndex: number; fingerprint: string }>;
}

const blankStartResetPlans_ACU = new Map<string, BlankStartResetPlan_ACU>();

/**
 * K3B 底层原语 3（独立空白起点出口）：
 * 归档所有原坏记录与现存帧/过渡根，完整保留已有 recoveryBackup / recoveryBackupHistory 且仍可导出，
 * 回到空白起点（绝不写空表完整存档）。
 */
export function prepareBlankStartReset_ACU(options: {
  chat?: any[];
  isolationKey?: string;
} = {}): { ok: true; planId: string } | { ok: false; error: string } {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const scope = captureChatOperationScope_ACU(chat, isolationKey);
  if (!Array.isArray(chat) || chat.length === 0) {
    return { ok: false, error: '当前聊天记录为空，无法执行空白起点重置。' };
  }
  const planId = `v2_blank_reset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  blankStartResetPlans_ACU.set(planId, {
    planId,
    chat,
    chatKey: scope.chatKey,
    scope,
    isolationKey,
    chatTagFingerprints: captureAllAiTagFingerprints_ACU(chat, isolationKey),
  });
  return { ok: true, planId };
}

export async function commitPreparedBlankStartReset_ACU(
  planId: string,
): Promise<V2RecoveryCommitResult_ACU> {
  const plan = blankStartResetPlans_ACU.get(planId);
  const failure = (error: string): V2RecoveryCommitResult_ACU => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
  });
  if (!plan) return failure('空白起点重置计划不存在或已失效，请重新发起当前操作。');
  if (!currentScopeMatches_ACU(plan)) {
    blankStartResetPlans_ACU.delete(planId);
    const kind: V2RecoveryScopeChangeKind_ACU = currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat';
    return {
      status: 'commit_failed_rolled_back',
      planId,
      error: '回到空白起点前已切换聊天，已取消写入。',
      scopeChanged: true,
      scopeChangeKind: kind,
    };
  }
  const changedBeforeBuild = planChatTagsUnchanged_ACU(plan.chat, plan.isolationKey, plan.chatTagFingerprints);
  if (changedBeforeBuild) {
    blankStartResetPlans_ACU.delete(planId);
    return failure(changedBeforeBuild);
  }

  const baselineMessageRefs = [...plan.chat];
  const candidateChat = clone_ACU(plan.chat);
  const now = Date.now();
  try {
    for (let messageIndex = 0; messageIndex < candidateChat.length; messageIndex += 1) {
      const message = candidateChat[messageIndex];
      if (!message || message.is_user) continue;
      const containerInspection = inspectIsolatedDataContainer_ACU(message);
      if (containerInspection.status === 'corrupt') {
        const rawIsolatedData = clone_ACU(message.TavernDB_ACU_IsolatedData);
        message.TavernDB_ACU_IsolatedData = {
          [plan.isolationKey]: {
            recoveryBackup: {
              version: 1,
              createdAt: now,
              recoveryKind: 'blank_start_reset',
              sourceMessageIndex: messageIndex,
              failedMessageIndex: messageIndex,
              rawIsolatedData,
            } satisfies TableV2RecoveryBackup_ACU,
          },
        };
        continue;
      }
      const existingRawTag = containerInspection.status === 'valid'
        ? containerInspection.container[plan.isolationKey]
        : undefined;
      if (existingRawTag !== undefined && existingRawTag !== null && (typeof existingRawTag !== 'object' || Array.isArray(existingRawTag))) {
        const isolatedData = cloneIsolatedData_ACU(message) as Record<string, any>;
        isolatedData[plan.isolationKey] = {
          recoveryBackup: {
            version: 1,
            createdAt: now,
            recoveryKind: 'blank_start_reset',
            sourceMessageIndex: messageIndex,
            failedMessageIndex: messageIndex,
            rawIsolatedData: clone_ACU(existingRawTag),
          } satisfies TableV2RecoveryBackup_ACU,
        };
        message.TavernDB_ACU_IsolatedData = isolatedData;
        continue;
      }
      const tagData = readIsolatedTagData_ACU(message, plan.isolationKey) as Record<string, any> | null;
      if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
      const hasV2Trace = hasAnyV2HistoryEvidenceOnTag_ACU(tagData);
      const hasBackup = Boolean(
        (tagData.recoveryBackup && typeof tagData.recoveryBackup === 'object')
        || (Array.isArray(tagData.recoveryBackupHistory) && tagData.recoveryBackupHistory.length > 0),
      );
      if (!hasV2Trace && !hasBackup) continue;

      const isolatedData = cloneIsolatedData_ACU(message) as Record<string, any>;
      const nextTagData = clone_ACU(tagData);
      const previousRawFrame = nextTagData.storageFrame;
      const previousCompatTransition = nextTagData.compatTransitionCheckpoint;
      const previousSpv79Transition = nextTagData.spv79TransitionCheckpoint;

      attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
        version: 1,
        createdAt: now,
        recoveryKind: 'blank_start_reset',
        sourceMessageIndex: messageIndex,
        failedMessageIndex: messageIndex,
        ...(previousRawFrame !== undefined ? { storageFrame: clone_ACU(previousRawFrame) as TableStorageFrameV2_ACU } : {}),
        ...(previousCompatTransition !== undefined ? { compatTransitionCheckpoint: clone_ACU(previousCompatTransition) } : {}),
        ...(previousSpv79Transition !== undefined ? { spv79TransitionCheckpoint: clone_ACU(previousSpv79Transition) } : {}),
      });

      delete nextTagData.storageFrame;
      delete nextTagData.compatTransitionCheckpoint;
      delete nextTagData.spv79TransitionCheckpoint;
      delete nextTagData._acu_storage_version;
      isolatedData[plan.isolationKey] = nextTagData;
      message.TavernDB_ACU_IsolatedData = isolatedData;
    }

    if (hasAnyV2Checkpoint_ACU(candidateChat, plan.isolationKey)) {
      throw new Error('回到空白起点后仍残留完整存档点，拒绝提交。');
    }
    if (hasAnyBlockingRecoveryBackup_ACU(candidateChat, plan.isolationKey)) {
      throw new Error('回到空白起点后仍存在未确认的阻断旧备份，拒绝提交。');
    }
    const switchMode = resolveTemplateSwitchMode_ACU(candidateChat, plan.isolationKey);
    if (switchMode.mode !== 'pristine') {
      throw new Error(`回到空白起点后会话状态未回到空白（mode=${switchMode.mode}），拒绝提交。`);
    }
    const postValidation = await validateCurrentChatTableRecovery_ACU({ chat: candidateChat, isolationKey: plan.isolationKey });
    if (!postValidation.success) {
      throw new Error(`回到空白起点后严格校验未通过：${'error' in postValidation ? postValidation.error : '未知错误'}`);
    }
  } catch (error) {
    return failure(`空白起点候选构造或核对失败，未保存任何更改：${getErrorMessage_ACU(error)}`);
  }

  return executeSafeV2RewriteCommit_ACU({
    planId,
    plan,
    reason: 'v2_blank_start_reset',
    baselineMessageRefs,
    candidateChat,
    checkUnchanged: () => planChatTagsUnchanged_ACU(plan.chat, plan.isolationKey, plan.chatTagFingerprints),
    deletePlan: () => { blankStartResetPlans_ACU.delete(planId); },
    scopeChangedBeforeLockError: '回到空白起点前已切换聊天，已取消写入。',
    scopeChangedInLockError: '等待写入锁期间已切换聊天，已取消写入。',
    postSaveScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天已回到空白起点并留存原备份，但期间隔离标识已切换，未改动当前视图。'
      : '原聊天已回到空白起点并留存原备份，但期间聊天已切换，未改动当前聊天状态。'),
    postSaveStateCheckErrorPrefix: '原聊天已回到空白起点，但保存后状态核对失败：',
    preReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天已回到空白起点，但重载前隔离标识已切换，未执行运行时重载。'
      : '原聊天已回到空白起点，但重载前聊天已切换，未执行运行时重载。'),
    duringReloadScopeChangedError: kind => (kind === 'isolation'
      ? '原聊天已回到空白起点，但运行时重载期间隔离标识已切换。'
      : '原聊天已回到空白起点，但运行时重载期间聊天已切换。'),
    extraFields: {},
  });
}
