import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { applyNativeSwipeStatePatches_ACU, planNativeSwipeStateReconcileForWrite_ACU } from './native-swipe-archive';
import { cloneIsolatedData_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import type { TableDataObject_ACU } from '../../shared/models/table-data';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from './canonical-checkpoint-builder';
import { auditTableDataForUpgrade_ACU, getTableDataFingerprint_ACU } from './table-data-upgrade-audit';
import { repairTableDataFromAudit_ACU, type UpgradeIdRemap_ACU } from './table-data-repair';
import { validateCanonicalCheckpoint_ACU } from '../../shared/canonical-checkpoint-validator';
import { detectPhysicalTableNameCollisions_ACU, type PhysicalTableNameCollision_ACU } from '../../shared/sheet-identity';
import { getCurrentStorageMode } from './storage-mode';
import { hasLegacyTopLevelTableData_ACU, hasV2TableHistoryEvidence_ACU, isLegacyV1TagData_ACU, isV2TagData_ACU } from './storage-strategy-resolver';
import { inspectIsolatedDataContainer_ACU, resolveV2ReplayRoot_ACU } from './storage-frame-v2-root';
import { findLatestTransitionCheckpoint_ACU, isFrameArtifactAfterSpv79TransitionCutoff_ACU } from './compat-transition-checkpoint';
import { didSqliteFallbackAfterReload_ACU, reloadStorageProvider } from './table-storage-strategy';
import {
  applyCompatTransitionPlacementsToChat_ACU,
  buildCompatTransitionFixationPlan_ACU,
  collectCompatTransitionAffectedIndices_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  flushPendingCompatTransitionFixations_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  type CompatTransitionPlacement_ACU,
  type TableReplayCompatibilityRepairV2_ACU,
} from './storage-frame-v2-replay';
import { assertSingleActiveFullCheckpointV2_ACU } from './storage-frame-v2-persist';
import type { TableMutationLogEntryV2_ACU, TableMutationOperationV2_ACU, TablePatchV2_ACU, TableStorageFrameV2_ACU, TableV2RecoveryBackup_ACU } from './storage-frame-v2-types';
import { runTableWriteTransaction_ACU } from './table-write-transaction';
import { frameHasSheetTimelineArtifacts_ACU } from './storage-frame-v2-sheet-events';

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
      if (containerInspection.status === 'corrupt') {
        frames.push({
          messageIndex,
          aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
          malformed: true,
          rawIsolatedData: clone_ACU(message.TavernDB_ACU_IsolatedData),
        });
        continue;
      }
      const tagData = readIsolatedTagData_ACU(message, resolvedIsolationKey) as Record<string, any> | null;
      if (!tagData || typeof tagData !== 'object' || Array.isArray(tagData)) continue;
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
function currentScopeMatches_ACU(plan: RecoveryPlan_ACU): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === plan.chat
    && chatOperationScopeMatches_ACU(plan.scope, liveChat, getCurrentIsolationKey_ACU());
}
/**
 * 仅核对当前活跃聊天是否仍是计划捕获的原聊天（忽略隔离标识变化）。
 * 用于保存失败后的内存回滚判断：切换聊天且宿主原地复用数组时不得把原聊天内容写进新聊天；
 * 仅切换隔离标识而聊天未变时仍须回滚原聊天内存。
 */
function currentChatMatchesPlan_ACU(plan: RecoveryPlan_ACU): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === plan.chat
    && chatOperationScopeMatches_ACU(plan.scope, liveChat, plan.scope.isolationKey);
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
function hasAnySheetDataRows_ACU(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const record = data as Record<string, any>;
  return Object.keys(record)
    .filter(key => key.startsWith('sheet_'))
    .some(key => Array.isArray(record[key]?.content) && record[key].content.length > 1);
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
  if (backup.recoveryKind === 'demoted_template_only_root') {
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
  if (transition) {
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
      record(messageIndex, '存在旧版 V1 隔离域表格数据');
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

function getPlanSourceFrame_ACU(plan: RecoveryPlan_ACU): TableStorageFrameV2_ACU | null {
  if (!Number.isInteger(plan.sourceMessageIndex)) return null;
  const message = plan.chat[plan.sourceMessageIndex as number];
  const tagData = readIsolatedTagData_ACU(message, plan.isolationKey);
  if (!isV2TagData_ACU(tagData)) return null;
  if (plan.kind === 'restored_from_recovery_backup') {
    const backupFrame = (tagData as Record<string, any>).recoveryBackup?.storageFrame;
    return backupFrame && typeof backupFrame === 'object' ? (backupFrame as TableStorageFrameV2_ACU) : null;
  }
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
function attachRecoveryBackupPreservingExisting_ACU(
  tagData: Record<string, any>,
  newBackup: TableV2RecoveryBackup_ACU,
): void {
  const existing = tagData.recoveryBackup;
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    const history = Array.isArray(tagData.recoveryBackupHistory)
      ? clone_ACU(tagData.recoveryBackupHistory)
      : [];
    history.push(clone_ACU(newBackup));
    tagData.recoveryBackupHistory = history;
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
  const sheetKeys = Object.keys(fallbackData).filter(key => key.startsWith('sheet_'));
  const downgradeEntry: TableMutationLogEntryV2_ACU = {
    seq,
    entryId: `downgraded-checkpoint-${messageIndex}-${originalCheckpoint.createdAt || options.createdAt}`,
    createdAt: originalCheckpoint.createdAt || options.createdAt,
    source: 'system',
    targetMessageIndex: messageIndex,
    aiFloor: countAiFloorInChat_ACU(chat, messageIndex),
    filledSheetKeys: sheetKeys,
    changedSheetKeys: sheetKeys,
    groupKeys: [],
    operations: [{ kind: 'data_replace', data: fallbackData as TableDataObject_ACU, reason: 'checkpoint_fallback' }],
    writeSet: [{ kind: 'all' }],
  };
  const downgradedFrame: TableStorageFrameV2_ACU = {
    version: 2,
    ...(rawFrame.headRevision !== undefined ? { headRevision: rawFrame.headRevision } : {}),
    logEntries: [downgradeEntry, ...existingEntries],
    ...(rawFrame.perSheetCheckpoints ? { perSheetCheckpoints: clone_ACU(rawFrame.perSheetCheckpoints) } : {}),
    ...(rawFrame.sheetTimelineEvents !== undefined ? { sheetTimelineEvents: clone_ACU(rawFrame.sheetTimelineEvents) } : {}),
    ...(rawFrame.manualRefillProgress ? { manualRefillProgress: clone_ACU(rawFrame.manualRefillProgress) } : {}),
  };
  const isolatedData = cloneIsolatedData_ACU(message);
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
    const nextTag = isolatedData[isolationKey];
    if (nextTag && typeof nextTag === 'object' && !Array.isArray(nextTag)) {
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
      const isolatedData = cloneIsolatedData_ACU(message);
      const recoveryBackup: TableV2RecoveryBackup_ACU = {
        version: 1,
        createdAt: Date.now(),
        recoveryKind: plan.kind,
        sourceMessageIndex,
        failedMessageIndex: messageIndex,
        storageFrame: originalFrame,
      };
      isolatedData[plan.isolationKey] = {
        ...isolatedData[plan.isolationKey],
        _acu_storage_version: 2 as const,
        storageFrame: downgradedFrame,
        recoveryBackup,
      };
      message.TavernDB_ACU_IsolatedData = isolatedData;
    }
    return candidateChat;
  }

  const sourceMessage = candidateChat[sourceMessageIndex as number];
  const sourceTagData = readIsolatedTagData_ACU(sourceMessage, plan.isolationKey);
  if (!isV2TagData_ACU(sourceTagData)) throw new Error('恢复源消息不再包含 V2 storage frame。');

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
    removeTransitionCheckpointsUpToIndex_ACU(candidateChat, plan.isolationKey, sourceMessageIndex);
  }

  const isolatedData = cloneIsolatedData_ACU(sourceMessage);
  // 修复的是已验证的 checkpoint 基底，不是把其后 artifact 一并抹掉。
  // 只有已被诊断为完整可替换的孤立 frame/临时补锚才收敛为纯 checkpoint。
  const recoveredFrame: TableStorageFrameV2_ACU = plan.kind === 'repaired_full_checkpoint'
    ? { ...clone_ACU(sourceTagData.storageFrame), checkpoint: checkpointBuild.checkpoint }
    : { version: 2, checkpoint: checkpointBuild.checkpoint, logEntries: [] };
  const nextTagData: Record<string, any> = {
    ...isolatedData[plan.isolationKey],
    _acu_storage_version: 2 as const,
    storageFrame: recoveredFrame,
  };
  if (plan.kind === 'restored_from_recovery_backup' && sourceTagData.recoveryBackup) {
    nextTagData.recoveryBackup = clone_ACU(sourceTagData.recoveryBackup);
  } else {
    attachRecoveryBackupPreservingExisting_ACU(nextTagData, {
      version: 1,
      createdAt: now,
      recoveryKind: plan.kind,
      sourceMessageIndex,
      failedMessageIndex: sourceMessageIndex,
      storageFrame: clone_ACU(sourceTagData.storageFrame),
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
  if (frames.length === 0) return { summary: { status: 'unrecoverable_no_base', isolationKey, requiresConfirmation: false, message: '当前隔离标识下不存在 V2 历史数据帧。' } };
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
        return { summary: { status: 'unrecoverable', isolationKey, sourceMessageIndex: latestFull.messageIndex, requiresConfirmation: false, message: `最新全量快照虽通过静态审计，但完整回放失败：${getErrorMessage_ACU(error)}` } };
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
  // 收集当前隔离域下全部恢复备份后再统一判断，绝不按楼层正序盲取第一份：
  // 1) 当前隔离域任一楼层存在 logEntries / perSheetCheckpoints / sheetTimelineEvents 时拒绝覆盖还原（仅剩 headRevision 可还原）；
  // 2) 排除 demoted_template_only_root（主动降级的旧模板）以及不含任何数据行的空表头备份；
  // 3) 剩余候选必须表数据完全相同才生成计划；内容不同则停止并列出各备份楼层与时间，不按时间猜测。
  const rawBackups: Array<{ messageIndex: number; backup: TableV2RecoveryBackup_ACU }> = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (!tagData || typeof tagData !== 'object') continue;
    const backup = tagData.recoveryBackup as TableV2RecoveryBackup_ACU | undefined;
    if (!backup || typeof backup !== 'object') continue;
    rawBackups.push({ messageIndex, backup });
  }
  if (rawBackups.length > 0) {
    const blockingArtifacts = findBlockingBackupRestoreArtifacts_ACU(chat, isolationKey);
    if (blockingArtifacts.length > 0) {
      const detail = blockingArtifacts
        .map(item => `第 ${item.aiFloor} AI楼层（消息 #${item.messageIndex}）：${item.reasons.join('、')}`)
        .join('；');
      return {
        summary: {
          status: 'unrecoverable',
          isolationKey,
          sourceMessageIndex: blockingArtifacts[0].messageIndex,
          requiresConfirmation: false,
          message: `当前隔离域存在未合并/异常的现存历史数据（${detail}），不能直接从旧恢复备份覆盖还原；请先到「数据管理」页导出原始数据帧备份后再排查。`,
        },
      };
    }

    const validDataBackups: Array<{
      messageIndex: number;
      backup: TableV2RecoveryBackup_ACU;
      resolvedCandidateData: TableDataObject_ACU;
      fingerprint: string;
    }> = [];
    for (const { messageIndex, backup } of rawBackups) {
      const inspection = inspectRecoveryBackupEntry_ACU(backup);
      if (inspection.kind === 'skip_demoted_template' || inspection.kind === 'skip_empty_backup') continue;
      if (inspection.kind === 'block_non_restorable') {
        const aiFloor = countAiFloorInChat_ACU(chat, messageIndex);
        const kindLabel = formatRecoveryBackupKindLabel_ACU(backup.recoveryKind);
        return {
          summary: {
            status: 'unrecoverable',
            isolationKey,
            sourceMessageIndex: messageIndex,
            requiresConfirmation: false,
            message: `恢复备份（第 ${aiFloor} AI楼层，消息 #${messageIndex}，备份类型：${kindLabel}）不可直接还原：${inspection.reason}；已停止自动还原以免丢失较新数据，请先到「数据管理」页导出原始数据帧备份后再排查。`,
          },
        };
      }
      const candidateData = inspection.candidateData;
      const repair = repairCandidate_ACU(candidateData);
      if (repair.status !== 'clean' && !repair.candidateData) {
        return {
          summary: {
            status: 'unrecoverable',
            isolationKey,
            sourceMessageIndex: messageIndex,
            requiresConfirmation: false,
            message: `恢复备份（消息 #${messageIndex}）内的全量快照数据不满足无损自动修复条件；请先到「数据管理」页导出原始数据帧备份。`,
          },
        };
      }
      const resolvedCandidateData = repair.candidateData || candidateData;
      validDataBackups.push({
        messageIndex,
        backup,
        resolvedCandidateData,
        fingerprint: getTableDataFingerprint_ACU(resolvedCandidateData),
      });
    }

    if (validDataBackups.length === 0) {
      return {
        summary: {
          status: 'unrecoverable_no_base',
          isolationKey,
          requiresConfirmation: false,
          message: '未找到含有效数据行的可还原恢复备份（已排除降级模板备份与空表头备份）；无法自动还原，请先到「数据管理」页导出原始数据帧备份。',
        },
      };
    }

    const distinctFingerprints = new Set(validDataBackups.map(item => item.fingerprint));
    if (distinctFingerprints.size > 1) {
      const detail = validDataBackups
        .map(item => `第 ${countAiFloorInChat_ACU(chat, item.messageIndex)} AI楼层（消息 #${item.messageIndex}，时间 ${formatBackupTimestamp_ACU(item.backup.createdAt)}）`)
        .join('；');
      return {
        summary: {
          status: 'unrecoverable',
          isolationKey,
          sourceMessageIndex: validDataBackups[0].messageIndex,
          requiresConfirmation: false,
          message: `检测到 ${validDataBackups.length} 份内容不同的有效恢复备份（${detail}），拒绝按时间猜测哪份正确；请先到「数据管理」页导出原始数据帧备份核对后再决定。`,
        },
      };
    }

    const chosen = validDataBackups[validDataBackups.length - 1];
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
        affectedTagDataFingerprints: validDataBackups.map(item => ({
          messageIndex: item.messageIndex,
          fingerprint: getTagDataFingerprint_ACU(chat, isolationKey, item.messageIndex),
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

export async function commitPreparedV2Recovery_ACU(
  planId: string,
  options: CommitPreparedV2RecoveryOptions_ACU = {},
): Promise<V2RecoveryCommitResult_ACU> {
  const plan = plans_ACU.get(planId);
  const failure = (error: string): V2RecoveryCommitResult_ACU => ({ status: 'commit_failed_rolled_back', planId, error });
  if (!plan) return failure('恢复计划不存在或已失效，请重新发起当前操作。');
  const classifyScopeChangeKind = (): V2RecoveryScopeChangeKind_ACU => (
    currentChatMatchesPlan_ACU(plan) ? 'isolation' : 'chat'
  );
  const scopeChangedFailure = (
    error: string,
    kind: V2RecoveryScopeChangeKind_ACU = classifyScopeChangeKind(),
  ): V2RecoveryCommitResult_ACU => ({
    status: 'commit_failed_rolled_back',
    planId,
    error,
    scopeChanged: true,
    scopeChangeKind: kind,
  });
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
    return scopeChangedFailure('恢复计划作用域已变化，请重新发起当前操作。');
  }
  const affectedChanged = planAffectedFramesUnchanged_ACU(plan);
  if (affectedChanged) {
    plans_ACU.delete(planId);
    return failure(affectedChanged);
  }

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

  const commitResult = await runTableWriteTransaction_ACU<V2RecoveryCommitResult_ACU>({
    source: 'system',
    reason: 'v2_integrity_recovery',
    isolationKey: plan.isolationKey,
    writeSet: [{ kind: 'all' }],
    maintenanceMode: 'exclusive',
  }, async (ctx) => {
    let hostSaved = false;
    try {
      return await ctx.runCommit(async () => {
        if (!currentScopeMatches_ACU(plan)) {
          plans_ACU.delete(planId);
          return scopeChangedFailure('恢复计划作用域已变化，请重新发起当前操作。');
        }
        const affectedChanged = planAffectedFramesUnchanged_ACU(plan);
        if (affectedChanged) {
          plans_ACU.delete(planId);
          return failure(affectedChanged);
        }

        const beforeChat = clone_ACU(plan.chat);
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
          beforeChat,
          afterChat: candidateChat,
          isolationKey: plan.isolationKey,
          policy: 'invalidate_only',
          source: 'system',
        });
        plan.chat.splice(0, plan.chat.length, ...candidateChat);
        if (swipePatches.length > 0) applyNativeSwipeStatePatches_ACU(plan.chat, swipePatches);
        try {
          await saveChatToHostStrict_ACU();
        } catch (error) {
          if (currentChatMatchesPlan_ACU(plan)) {
            plan.chat.splice(0, plan.chat.length, ...beforeChat);
            const message = `宿主保存失败，已恢复内存聊天：${getErrorMessage_ACU(error)}`;
            if (!currentScopeMatches_ACU(plan)) {
              plans_ACU.delete(planId);
              return scopeChangedFailure(message, 'isolation');
            }
            return failure(message);
          }
          plans_ACU.delete(planId);
          return scopeChangedFailure(`宿主保存失败，且期间聊天已切换，未改动当前聊天内存：${getErrorMessage_ACU(error)}`, 'chat');
        }
        hostSaved = true;

        plans_ACU.delete(planId);
        if (!currentScopeMatches_ACU(plan)) {
          const scopeChangeKind = classifyScopeChangeKind();
          return {
            status: 'committed_postcondition_failed',
            planId,
            error: scopeChangeKind === 'isolation'
              ? '宿主保存后隔离标识已切换。'
              : '宿主保存后聊天已切换。',
            scopeChanged: true,
            scopeChangeKind,
          };
        }
        return { status: 'committed', planId };
      });
    } catch (error) {
      if (hostSaved) {
        return {
          status: 'committed_postcondition_failed',
          planId,
          error: `宿主保存后状态核对失败：${getErrorMessage_ACU(error)}`,
        };
      }
      return failure(getErrorMessage_ACU(error));
    }
  });
  if (commitResult.status !== 'committed') return commitResult;

  const expectedStorageMode = getCurrentStorageMode();
  try {
    if (expectedStorageMode === 'sqlite') {
      await reloadStorageProvider();
      if (didSqliteFallbackAfterReload_ACU(expectedStorageMode)) {
        throw new Error('SQLite 运行时重载后已静默回退到 native provider。');
      }
    }
    if (!currentScopeMatches_ACU(plan)) {
      const scopeChangeKind = classifyScopeChangeKind();
      return {
        status: 'committed_postcondition_failed',
        planId,
        error: scopeChangeKind === 'isolation'
          ? '宿主保存后运行时重载期间隔离标识已切换。'
          : '宿主保存后运行时重载期间聊天已切换。',
        scopeChanged: true,
        scopeChangeKind,
      };
    }
    return commitResult;
  } catch (error) {
    return { status: 'committed_postcondition_failed', planId, error: getErrorMessage_ACU(error) };
  }
}
