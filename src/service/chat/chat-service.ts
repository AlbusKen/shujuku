/**
 * service/chat/chat-service.ts — 聊天数据服务
 *
 * 中转 data/gateways/chat-gateway 的所有方法。
 * presentation 层通过本模块访问聊天数据，不再直接调用 gateway。
 * 后续可在此层统一添加日志、埋点、缓存等增值逻辑。
 */

export {
    getChatArray_ACU,
    getChatLength_ACU,
    getLastMessageIndex_ACU,
    saveChatToHost_ACU,
    saveChatToHostStrict_ACU,
    forceFlushChatSave_ACU,
    stopGeneration_ACU,
    deleteLastMessage_ACU,
    setChatMessages_ACU,
    emitMessageUpdated_ACU,
    refreshMessageBlock_ACU,
} from '../../data/gateways/chat-gateway';
export { purgeCurrentChatDatabaseState_ACU, type ChatDatabasePurgeResult_ACU } from './chat-database-purge';
export { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';

import { getChatArray_ACU, saveChatToHost_ACU, saveChatToHostStrict_ACU, setChatMessages_ACU, emitMessageUpdated_ACU, refreshMessageBlock_ACU } from '../../data/gateways/chat-gateway';
import { hasUnloadedHostSwipes_ACU } from '../../data/gateways/chat-message-snapshot';
import { logDebug_ACU, logError_ACU, logWarn_ACU, isSummaryOrOutlineTable_ACU } from '../../shared/utils';
import { getLastOptimizationBase_ACU, isContentOptimizationRunning_ACU, performContentOptimization_ACU, setLastOptimizationBase_ACU, _beginContentOptimizationRun_ACU, _endContentOptimizationRun_ACU, _set_contentOptimizationAbortRequested_ACU, contentOptimizationAbortRequested_ACU, type ContentReplaceMode_ACU } from '../optimization/content-optimization';
import { settings_ACU, currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import {
    captureChatOperationScope_ACU,
    chatOperationScopeMatches_ACU,
    type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { clearChatSheetGuideDataForIsolationKey_ACU, sanitizeSheetForStorage_ACU, setChatSheetGuideDataForIsolationKey_ACU } from '../template/chat-scope';
import { MESSAGE_TABLE_FIELDS_ACU, NATIVE_SWIPE_TABLE_FIELD_ACU, clearTableFieldsForIsolation_ACU, collectSheetIdentityAliasesForPurge_ACU, isEmptyV2StorageFrameShell_ACU, isPrunableEmptyTagDataAfterV2FrameRemoval_ACU, purgeManualRefillIncrementalSheetKeysFromMessage_ACU, purgeSheetKeysFromMessage_ACU, purgeSheetKeysFromMessageForIsolation_ACU, readIsolatedDataContainer_ACU, readIsolatedTagData_ACU, writeMessageIdentity_ACU } from '../../data/repositories/chat-message-data-repo';
import { MAX_CHECKPOINT_RISK_DETAILS_ACU, scanTargetKeysResidue_ACU } from '../../data/repositories/target-keys-diagnostics';
import { LEGACY_CHAT_TABLE_HEADER_GUIDE_FIELD_ACU, getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { peekChatScopedConfigContainer_ACU, peekChatSheetGuideContainer_ACU, setChatScopedConfigContainer_ACU, setChatSheetGuideContainer_ACU } from '../../data/storage/chat-history';
import { normalizeSummaryVectorIsolationKey_ACU } from '../../shared/summary-vector-index-scope';
import { runTableUpdateCommit_ACU } from '../table/table-update-commit';
import { getLatestAiMessageIndexFromChat_ACU, resolveTableHistoryStateFromChat_ACU } from '../table/table-history';
import { cleanupUnreachableSummaryVectorIndexFiles_ACU, deleteSummaryVectorIndexExternal_ACU } from '../vector/summary-vector-index-storage-service';
import { assignSummaryVectorIndexStateToTagData_ACU, readSummaryVectorIndexStateFromTagData_ACU } from '../vector/summary-vector-index-state-service';
import type { ChatSummaryVectorIndexManifest_ACU, SummaryVectorIndexExternalFileRef_ACU, SummaryVectorIndexSafeGcScopeHint_ACU } from '../vector/summary-vector-index-types';
import { finalizeFoldedSummaryVectorMirrorFiles_ACU, foldSummaryVectorMirrorAtBoundary_ACU } from '../vector/summary-vector-mirror-fold';
import { runScopedRetentionGcAfterFlush_ACU } from '../vector/summary-vector-index-chat-deletion-gc';
import { hasLegacyTopLevelTableData_ACU, hasV2TableHistoryEvidence_ACU, isLegacyV1TagData_ACU, isV2TagData_ACU, resolveTableStorageStrategy_ACU } from '../table/storage-strategy-resolver';
import { inspectIsolatedDataContainer_ACU } from '../table/storage-frame-v2-root';
import { collectReplayRootSchedule_ACU, collectScheduleSummaryFromFramesV2_ACU, deriveSheetLifecycleFromFramesV2_ACU, loadTableStateFromFramesV2Detailed_ACU, resolveHeaderOnlyTemplateSnapshot_ACU, sortHiddenSheetKeysByHideOrder_ACU } from '../table/storage-frame-v2-replay';
import { appendFrameSheetTimelineEvents_ACU, getFrameSheetCheckpointRecords_ACU, getLatestFrameSheetCheckpoint_ACU, getOrderedFrameSheetCheckpointRecords_ACU } from '../table/storage-frame-v2-sheet-events';
import { getCurrentStorageMode } from '../table/storage-mode';
import { reconcileRevealedSheetWithTemplate_ACU } from '../template/chat-template-reconciler';
import { assertSingleActiveFullCheckpointV2_ACU, collectCurrentTableArchiveBackups_ACU, frameHasSuffixReplayArtifact_ACU, validateManualRefillSessionStateV1_ACU } from '../table/storage-frame-v2-persist';
import {
    applyNativeSwipeStatePatches_ACU,
    planNativeSwipeStateReconcileForBodyEdit_ACU,
    planNativeSwipeStateReconcileForWrite_ACU,
} from '../table/native-swipe-archive';
import { runTableWriteTransaction_ACU } from '../table/table-write-transaction';
import { findLatestTransitionCheckpoint_ACU } from '../table/compat-transition-checkpoint';
import { getOriginalFullFrameFingerprint_ACU, hasActiveProvisionalBridgeAnywhere_ACU, recoverProvisionalBridgeSession_ACU } from '../table/manual-catch-up-provisional-bridge';
import type { ManualRefillSessionStateV1_ACU, TableCheckpointV2_ACU, TableMutationLogEntryV2_ACU, TableMutationOperationV2_ACU, TableSheetCheckpointV2_ACU, TableStorageFrameV2_ACU, TableV2RecoveryBackup_ACU } from '../table/storage-frame-v2-types';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { validateCanonicalCheckpoint_ACU } from '../../shared/canonical-checkpoint-validator';
import { collectSheetIdentityCanonicals_ACU, mergeLegacySheetIdentities_ACU } from '../../shared/sheet-identity-merge';
import { buildCanonicalFullCheckpoint_ACU, buildCanonicalSheetCheckpoint_ACU } from '../table/canonical-checkpoint-builder';
import { getTableDataFingerprint_ACU } from '../table/table-data-upgrade-audit';
import { purgeCurrentChatDatabaseState_ACU, type ChatDatabasePurgeResult_ACU } from './chat-database-purge';
import { notifyMaterialCheckpointFloor_ACU, restoreMaterialCheckpointFields_ACU, snapshotMaterialCheckpointFields_ACU } from './material-checkpoint-sync';

// ─── 业务逻辑函数（从 presentation 层搬迁） ───

export const RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU = 20;

interface RetainedCheckpointBoundary_ACU {
    shouldCompact: boolean;
    shouldRotateCheckpoint: boolean;
    aiMessageIndices: number[];
    dataMessageIndices: number[];
    effectiveRetainCount: number;
    bufferLayers: number;
    cutoffIndex: number;
    indicesToPurge: number[];
    retainedDataIndices: number[];
    retainedAiStartOrdinal?: number;
    retainedAiEndOrdinal?: number;
    bufferAiStartOrdinal?: number;
    bufferAiEndOrdinal?: number;
    checkpointBufferIndices: number[];
    retainedStartIndex?: number;
    retainedEndIndex?: number;
    checkpointBufferStartIndex?: number;
    checkpointBufferEndIndex?: number;
    anchorIndex?: number;
}

export interface BoundaryCheckpointEnsureResult_ACU {
    success: boolean;
    changed: boolean;
    failedIsolationKey?: string;
    skipped?: boolean;
    error?: string;
    anchorIndex?: number;
}

export interface BoundaryCheckpointEnsureOptions_ACU {
    reason?: 'purge' | 'manual_refill' | 'auto_update';
    save?: boolean;
}

export interface ManualRefillSheetBaselineReplaceOptions_ACU {
    isolationKey: string;
    targetMessageIndices: number[];
    targetSheetKeys: string[];
    targetMessageIndex?: number;
    baselineData: Record<string, any>;
}

export interface ManualRefillSheetSnapshotCommitOptions_ACU {
    isolationKey: string;
    targetMessageIndices: number[];
    targetSheetKeys: string[];
    snapshotData: Record<string, any>;
    /** 仅供已有正式根的调用方显式指定；缺根 fallback 不依赖它。 */
    targetMessageIndex?: number;
    /** 当前聊天作用域已冻结的完整模板；只在全局缺少 full checkpoint 时使用。 */
    templateData?: Record<string, any>;
    /** 终态提交成功时，在同一次原子保存中移除匹配的手动重填会话元数据。 */
    clearManualRefillSessionRunId?: string;
}

export type ManualRefillSessionReadResult_ACU =
    | { status: 'none' }
    | { status: 'found'; session: ManualRefillSessionStateV1_ACU; messageIndex: number; allMessageIndices: number[] }
    | { status: 'corrupted'; error: string; messageIndex: number };

export interface ClearManualRefillSessionResult_ACU {
    success: boolean;
    changed: boolean;
    clearedCount: number;
    error?: string;
}

export interface RebuildFullCheckpointAtomicOptions_ACU {
    isolationKey: string;
    targetMessageIndex: number;
    snapshotData: TableDataObject_ACU;
    /** 显式校验旧 full checkpoint 所在楼层；传入时必须精确匹配。 */
    expectedOldFullIndex?: number;
    /** 显式校验旧 full frame 指纹；传入时必须精确匹配。 */
    expectedOldFullFingerprint?: string;
    /** 一并清理的旧增量楼层索引；每项必须 <= targetMessageIndex，否则 fail-closed。 */
    pruneLogMessageIndices?: number[];
    /** 新 full checkpoint 的 reason，默认 'manual'。 */
    reason?: TableCheckpointV2_ACU['reason'];
    /** 重建成功时在同一原子保存中清除匹配的手动重填会话元数据。 */
    clearManualRefillSessionRunId?: string;
}

export interface RebuildFullCheckpointAtomicResult_ACU {
    success: boolean;
    changed: boolean;
    oldFullMessageIndex?: number;
    newFullMessageIndex?: number;
    prunedMessageCount: number;
    error?: string;
}


export interface ManualRefillSheetBaselineReplaceResult_ACU {
    success: boolean;
    changed: boolean;
    clearedCount: number;
    checkpointCount: number;
    targetMessageIndex?: number;
    cleanupWarnings?: string[];
    error?: string;
}

async function deleteVectorIndexManifestFromTagData_ACU(
    tagData: any,
    options: { deleteExternal?: boolean; onManifest?: (manifest: any) => void } = {},
): Promise<boolean> {
    if (!tagData || typeof tagData !== 'object') return false;
    const deleteExternal = options.deleteExternal !== false;
    const manifest = tagData.summaryVectorIndexManifest || tagData.summaryVectorIndexState?.manifest || null;
    if (manifest) {
        options.onManifest?.(manifest);
        if (deleteExternal) {
            await deleteSummaryVectorIndexExternal_ACU(manifest);
        }
    }
    const hadState = !!tagData.summaryVectorIndexState || !!tagData.summaryVectorIndexManifest;
    if (hadState) {
        assignSummaryVectorIndexStateToTagData_ACU(tagData, null);
    }
    return hadState || !!manifest;
}

async function cleanupVectorIndexManifestsAfterCommit_ACU(manifests: any[], logScope = '手动重填基底替换'): Promise<string[]> {
    const warnings: string[] = [];
    for (const manifest of manifests) {
        try {
            await deleteSummaryVectorIndexExternal_ACU(manifest);
        } catch (error: any) {
            const warning = `外置向量索引资源清理失败：${error?.message || String(error || '未知错误')}`;
            warnings.push(warning);
            logWarn_ACU(`[${logScope}] ${warning}`, error);
        }
    }
    return warnings;
}

/**
 * 仅供已持有独占表写事务的复合恢复流程使用。
 * 调用方必须在一次严格聊天保存成功后，再调用 cleanupCheckpointVectorIndexManifestsAfterCommit_ACU。
 */
export async function clearAllAiTableDataForCheckpointRestore_ACU(): Promise<{
    clearedCount: number;
    vectorManifestsToDeleteAfterCommit: any[];
}> {
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
        return { clearedCount: 0, vectorManifestsToDeleteAfterCommit: [] };
    }

    let clearedCount = 0;
    const vectorManifestsToDeleteAfterCommit: any[] = [];
    for (const msg of chat) {
        if (!msg || msg.is_user) continue;
        let changed = false;
        if (msg.TavernDB_ACU_Data) { delete msg.TavernDB_ACU_Data; changed = true; }
        if (msg.TavernDB_ACU_SummaryData) { delete msg.TavernDB_ACU_SummaryData; changed = true; }
        if (msg.TavernDB_ACU_IndependentData) { delete msg.TavernDB_ACU_IndependentData; changed = true; }
        if (msg.TavernDB_ACU_Identity !== undefined) { delete msg.TavernDB_ACU_Identity; changed = true; }
        if (msg.TavernDB_ACU_IsolatedData) {
            const isolatedData = msg.TavernDB_ACU_IsolatedData;
            if (isolatedData && typeof isolatedData === 'object' && !Array.isArray(isolatedData)) {
                for (const key of Object.keys(isolatedData)) {
                    await deleteVectorIndexManifestFromTagData_ACU(isolatedData[key], {
                        deleteExternal: false,
                        onManifest: manifest => vectorManifestsToDeleteAfterCommit.push(manifest),
                    });
                }
            }
            delete msg.TavernDB_ACU_IsolatedData;
            changed = true;
        }
        if (msg.TavernDB_ACU_ModifiedKeys) { delete msg.TavernDB_ACU_ModifiedKeys; changed = true; }
        if (msg.TavernDB_ACU_UpdateGroupKeys) { delete msg.TavernDB_ACU_UpdateGroupKeys; changed = true; }
        if (changed) clearedCount += 1;
    }
    return { clearedCount, vectorManifestsToDeleteAfterCommit };
}

/** 仅供 Checkpoint 严格保存成功后的资源回收调用；失败只返回警告，不撤销已提交聊天数据。 */
export async function cleanupCheckpointVectorIndexManifestsAfterCommit_ACU(manifests: any[]): Promise<string[]> {
    return cleanupVectorIndexManifestsAfterCommit_ACU(manifests);
}

function messageHasLocalLayerData_ACU(msg: any): boolean {
    if (!msg || typeof msg !== 'object') return false;
    return !!(
        msg.TavernDB_ACU_Data ||
        msg.TavernDB_ACU_SummaryData ||
        msg.TavernDB_ACU_IndependentData ||
        msg.TavernDB_ACU_ModifiedKeys ||
        msg.TavernDB_ACU_UpdateGroupKeys ||
        msg.TavernDB_ACU_IsolatedData ||
        msg.TavernDB_ACU_Identity ||
        msg.qrf_plot ||
        msg._qrf_plot_round_id ||
        msg.qrf_plot_preset ||
        msg.qrf_plot_tasks
    );
}

function collectVectorIndexGcScopesFromMessage_ACU(
    msg: any,
    scopeHints: Map<string, SummaryVectorIndexSafeGcScopeHint_ACU>,
): number {
    if (!msg || typeof msg !== 'object') return 0;
    const isolatedData = readIsolatedDataContainer_ACU(msg);
    if (!isolatedData) return 0;

    let manifestCount = 0;
    for (const [tagSlotIsolationKey, tagData] of Object.entries(isolatedData)) {
        const state = readSummaryVectorIndexStateFromTagData_ACU(tagData);
        const manifest = state?.manifest || null;
        if (!manifest) continue;
        const isolationKey = normalizeSummaryVectorIsolationKey_ACU(manifest.isolationKey || tagSlotIsolationKey);
        const sourceTableKey = String(manifest.sourceTableKey || state?.sourceTableKey || '').trim();
        if (!sourceTableKey) {
            logWarn_ACU(`[数据清理] 交火向量 manifest 缺少 sourceTableKey，已跳过自动物理清理：indexId=${manifest.indexId || ''}`);
            continue;
        }
        const hint = {
            chatKey: String(manifest.chatKey || currentChatFileIdentifier_ACU || '').trim(),
            isolationKey,
            sourceTableKey,
        };
        scopeHints.set(`${hint.chatKey}\n${hint.isolationKey}\n${hint.sourceTableKey}`, hint);
        manifestCount += 1;
    }
    return manifestCount;
}

function tableListContainsSummaryOrOutline_ACU(targetSheetKeys: string[]): boolean {
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) return false;
    return targetSheetKeys.some((sheetKey) => {
        const table = currentJsonTableData_ACU?.[sheetKey];
        return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name || ''));
    });
}

function collectIsolationKeysWithV2Frames_ACU(chat: any[], options: { maxMessageIndex?: number } = {}): string[] {
    const keys = new Set<string>();
    const maxMessageIndex = Number.isInteger(options.maxMessageIndex) ? options.maxMessageIndex as number : Number.POSITIVE_INFINITY;
    for (let i = 0; i < chat.length && i <= maxMessageIndex; i++) {
        const msg = chat[i];
        if (!msg || msg.is_user) continue;
        const isolatedData = msg.TavernDB_ACU_IsolatedData;
        if (!isolatedData || typeof isolatedData !== 'object' || Array.isArray(isolatedData)) continue;
        for (const [isolationKey, tagData] of Object.entries(isolatedData)) {
            if (isV2TagData_ACU(tagData)) {
                keys.add(isolationKey);
            }
        }
    }
    return [...keys];
}

/** 边界 full 判定：compaction（保留层清理前滚）与 periodic（S3-2 距离触发前滚）共享同一套单根滚动语义。 */
function isV2BoundaryCheckpointReason_ACU(reason: unknown): reason is 'compaction' | 'periodic' {
    return reason === 'compaction' || reason === 'periodic';
}

function hasV2CompactionCheckpointAtIndex_ACU(chat: any[], isolationKey: string, messageIndex: number): boolean {
    if (!Array.isArray(chat) || messageIndex < 0 || messageIndex >= chat.length) return false;
    const msg = chat[messageIndex];
    if (!msg || msg.is_user) return false;
    const tagData = readIsolatedTagData_ACU(msg, isolationKey);
    return isV2TagData_ACU(tagData)
        && tagData.storageFrame.checkpoint?.kind === 'full'
        && isV2BoundaryCheckpointReason_ACU(tagData.storageFrame.checkpoint.reason);
}

function resolveLatestCompactionTrigger_ACU(
    chat: any[],
    aiMessageIndices: number[],
    retainCount: number,
    maxAnchorIndex: number | undefined,
): { anchorIndex: number; triggeredAtAiCount: number; usedLegacyFallback: boolean } | null {
    let latest: { anchorIndex: number; checkpoint: any } | null = null;
    for (const messageIndex of aiMessageIndices) {
        if (maxAnchorIndex !== undefined && messageIndex > maxAnchorIndex) continue;
        const isolatedData = chat[messageIndex]?.TavernDB_ACU_IsolatedData;
        if (!isolatedData || typeof isolatedData !== 'object' || Array.isArray(isolatedData)) continue;
        for (const tagData of Object.values(isolatedData)) {
            if (!isV2TagData_ACU(tagData)) continue;
            const checkpoint = tagData.storageFrame.checkpoint;
            if (checkpoint?.kind !== 'full' || !isV2BoundaryCheckpointReason_ACU(checkpoint.reason)) continue;
            if (!latest || messageIndex > latest.anchorIndex) latest = { anchorIndex: messageIndex, checkpoint };
        }
    }
    if (!latest) return null;
    const provenanceCount = Number(latest.checkpoint.compactionProvenance?.triggeredAtAiCount);
    if (Number.isInteger(provenanceCount) && provenanceCount > 0) {
        return { anchorIndex: latest.anchorIndex, triggeredAtAiCount: provenanceCount, usedLegacyFallback: false };
    }
    const anchorAiOrdinal = aiMessageIndices.indexOf(latest.anchorIndex) + 1;
    // 旧 checkpoint 没有 provenance：当前锚点是触发时第
    // (aiCount - retainCount + 1) 个 AI 楼层，因此反推当时 aiCount。
    return {
        anchorIndex: latest.anchorIndex,
        triggeredAtAiCount: anchorAiOrdinal + retainCount - 1,
        usedLegacyFallback: true,
    };
}

function resolveRetainedCheckpointBoundary_ACU(chat: any[], retainCount: number): RetainedCheckpointBoundary_ACU {
    const aiMessageIndices: number[] = [];
    const dataMessageIndices: number[] = [];
    for (let i = 0; i < chat.length; i++) {
        const msg = chat[i];
        if (msg && !msg.is_user) {
            aiMessageIndices.push(i);
        }
        if (messageHasLocalLayerData_ACU(msg)) {
            dataMessageIndices.push(i);
        }
    }

    const bufferLayers = RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU;
    const effectiveRetainCount = retainCount + bufferLayers;
    const meetsInitialThreshold = retainCount > 0 && aiMessageIndices.length >= effectiveRetainCount;
    const candidateRetainedAiStartOrdinal = meetsInitialThreshold
        ? Math.max(0, aiMessageIndices.length - retainCount)
        : undefined;
    const candidateAnchorIndex = candidateRetainedAiStartOrdinal !== undefined
        ? aiMessageIndices[candidateRetainedAiStartOrdinal]
        : undefined;
    // 仅能以前移到当前候选边界及之前的 compaction 为节流基准。位于候选边界之后的
    // checkpoint 无法证明保留区之前的数据已折叠，不能阻止本轮建立安全边界。
    const latestCompaction = resolveLatestCompactionTrigger_ACU(chat, aiMessageIndices, retainCount, candidateAnchorIndex);
    const elapsedSinceLastTrigger = latestCompaction
        ? aiMessageIndices.length - latestCompaction.triggeredAtAiCount
        : undefined;
    const hasAdvancedAnchor = candidateAnchorIndex !== undefined
        && (!latestCompaction || candidateAnchorIndex >= latestCompaction.anchorIndex);
    const mustRevisitLegacyCurrentBoundary = latestCompaction?.usedLegacyFallback === true
        && latestCompaction.anchorIndex === candidateAnchorIndex;
    const shouldRotateCheckpoint = meetsInitialThreshold
        && hasAdvancedAnchor
        && (!latestCompaction || mustRevisitLegacyCurrentBoundary || (elapsedSinceLastTrigger as number) >= bufferLayers);
    if (latestCompaction?.usedLegacyFallback) {
        logDebug_ACU(`[V2 Compaction] 旧 compaction checkpoint 缺少 provenance，已按 anchor 反推上次触发 AI 楼层=${latestCompaction.triggeredAtAiCount}。`);
    }
    const shouldCompact = shouldRotateCheckpoint;
    const retainedAiStartOrdinal = shouldRotateCheckpoint ? Math.max(0, aiMessageIndices.length - retainCount) : undefined;
    const retainedAiEndOrdinal = shouldRotateCheckpoint ? aiMessageIndices.length - 1 : undefined;
    const bufferAiStartOrdinal = shouldRotateCheckpoint ? Math.max(0, (retainedAiStartOrdinal as number) - bufferLayers) : undefined;
    const bufferAiEndOrdinal = shouldRotateCheckpoint ? (retainedAiStartOrdinal as number) - 1 : undefined;
    const retainedStartIndex = retainedAiStartOrdinal !== undefined ? aiMessageIndices[retainedAiStartOrdinal] : undefined;
    const retainedEndIndex = retainedAiEndOrdinal !== undefined ? aiMessageIndices[retainedAiEndOrdinal] : undefined;
    const anchorIndex = retainedStartIndex;
    const checkpointBufferIndices = shouldRotateCheckpoint && bufferAiStartOrdinal !== undefined && bufferAiEndOrdinal !== undefined
        ? aiMessageIndices.slice(bufferAiStartOrdinal, bufferAiEndOrdinal + 1)
        : [];
    const checkpointBufferStartIndex = checkpointBufferIndices[0];
    const checkpointBufferEndIndex = checkpointBufferIndices[checkpointBufferIndices.length - 1];
    const indicesToPurge = shouldCompact && anchorIndex !== undefined
        ? dataMessageIndices.filter(index => index < anchorIndex)
        : [];
    const cutoffIndex = indicesToPurge.length;
    const retainedDataIndices = shouldCompact && anchorIndex !== undefined
        ? dataMessageIndices.filter(index => index >= anchorIndex)
        : dataMessageIndices.slice();

    return {
        shouldCompact,
        shouldRotateCheckpoint,
        aiMessageIndices,
        dataMessageIndices,
        effectiveRetainCount,
        bufferLayers,
        cutoffIndex,
        indicesToPurge,
        retainedDataIndices,
        retainedAiStartOrdinal,
        retainedAiEndOrdinal,
        bufferAiStartOrdinal,
        bufferAiEndOrdinal,
        checkpointBufferIndices,
        retainedStartIndex,
        retainedEndIndex,
        checkpointBufferStartIndex,
        checkpointBufferEndIndex,
        anchorIndex,
    };
}

/**
 * periodic 前滚步长（S3-2）：根滚动到尾部缓冲线后，每再累积这么多 AI 楼层就触发下一次前滚。
 * 与 cleanup compaction 的缓冲节流（RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU）保持同一节奏。
 */
export const PERIODIC_V2_FULL_CHECKPOINT_ROLL_STEP_AI_LAYERS_ACU = 20;

/**
 * S3-2 periodic full checkpoint 冗余：当最陈旧隔离键的 replay 根距聊天尾部过远时，
 * 把单根前滚到尾部缓冲线（reason:'periodic'），消除"根远离尾部 + 超长增量链"的单点。
 *
 * 与 cleanup compaction 的关系：
 * - 复用同一套 core（写锚点 full → 无损降级其余 full → 单根断言），不引入第二基线；
 * - 尾部缓冲取 max(20, retainCount)，保证 periodic 锚点永不越过 cleanup 的未来锚点线
 *   （tail − retainCount），否则 hasAdvancedAnchor 会永久阻塞清理滚动；
 * - 本解析器不清除任何楼层：indicesToPurge 仅表示"锚点前已被新根覆盖的数据帧"，
 *   供 core 准入与诊断，购物式清理仍由 cleanup 流程独立负责。
 */
function resolvePeriodicCheckpointBoundary_ACU(chat: any[], retainCount: number): RetainedCheckpointBoundary_ACU {
    const aiMessageIndices: number[] = [];
    const dataMessageIndices: number[] = [];
    for (let i = 0; i < chat.length; i++) {
        const msg = chat[i];
        if (msg && !msg.is_user) {
            aiMessageIndices.push(i);
        }
        if (messageHasLocalLayerData_ACU(msg)) {
            dataMessageIndices.push(i);
        }
    }

    const bufferLayers = Math.max(RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU, Math.max(0, retainCount));
    const stepLayers = PERIODIC_V2_FULL_CHECKPOINT_ROLL_STEP_AI_LAYERS_ACU;
    const noRotate: RetainedCheckpointBoundary_ACU = {
        shouldCompact: false,
        shouldRotateCheckpoint: false,
        aiMessageIndices,
        dataMessageIndices,
        effectiveRetainCount: bufferLayers + stepLayers,
        bufferLayers,
        cutoffIndex: 0,
        indicesToPurge: [],
        retainedDataIndices: dataMessageIndices.slice(),
        checkpointBufferIndices: [],
    };

    // 最陈旧根：每个 V2 隔离键取最后一个 full checkpoint 的位置；退化历史（有帧无 full）
    // 取该键首个 V2 帧位置——此时 periodic 写入同时修复该键的根缺失。
    let stalestRootIndex: number | undefined;
    for (const isolationKey of collectIsolationKeysWithV2Frames_ACU(chat)) {
        const fullRefs = collectV2FullCheckpointRefsForIsolation_ACU(chat, isolationKey);
        let rootIndex: number | undefined = fullRefs.length > 0
            ? fullRefs[fullRefs.length - 1].messageIndex
            : undefined;
        if (rootIndex === undefined) {
            for (let i = 0; i < chat.length; i++) {
                const tagData = readIsolatedTagData_ACU(chat[i], isolationKey);
                if (isV2TagData_ACU(tagData)) {
                    rootIndex = i;
                    break;
                }
            }
        }
        if (rootIndex === undefined) continue;
        if (stalestRootIndex === undefined || rootIndex < stalestRootIndex) {
            stalestRootIndex = rootIndex;
        }
    }
    if (stalestRootIndex === undefined) return noRotate;

    const aiTotal = aiMessageIndices.length;
    const rootAiOrdinal = countAiFloorAtMessage_ACU(chat, stalestRootIndex);
    const distanceLayers = aiTotal - rootAiOrdinal;
    const anchorAiOrdinal = aiTotal - bufferLayers;
    if (distanceLayers < bufferLayers + stepLayers || anchorAiOrdinal < 1) return noRotate;

    const anchorIndex = aiMessageIndices[anchorAiOrdinal - 1];
    // 只进不退：锚点必须严格晚于最陈旧根，否则前滚没有意义。
    if (anchorIndex === undefined || anchorIndex <= stalestRootIndex) return noRotate;

    const indicesToPurge = dataMessageIndices.filter(index => index < anchorIndex);
    if (indicesToPurge.length === 0) return noRotate;

    return {
        ...noRotate,
        shouldRotateCheckpoint: true,
        indicesToPurge,
        retainedDataIndices: dataMessageIndices.filter(index => index >= anchorIndex),
        anchorIndex,
    };
}

function countAiFloorAtMessage_ACU(chat: any[], messageIndex: number): number {
    let count = 0;
    for (let i = 0; i <= messageIndex && i < chat.length; i += 1) {
        if (chat[i] && !chat[i].is_user) count += 1;
    }
    return count;
}

/** 只试放被挪走的存档帧。与填到存档层时一样，已生效的日志和单表快照不再重放。 */
export async function foldCheckpointCorrections_ACU(
    chat: any[], isolationKey: string, messageIndex: number, aiFloor: number, frame: TableStorageFrameV2_ACU,
): Promise<void> {
    if (!frame.checkpoint || !frame.logEntries.some(entry => entry.ownerMessageIndex !== undefined)) return;
    const isolated = [{ is_user: false, TavernDB_ACU_IsolatedData: { [isolationKey]: { _acu_storage_version: 2, storageFrame: frame } } }];
    const replay = await loadTableStateFromFramesV2Detailed_ACU(isolated, isolationKey, {
        updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip', skipSnapshotCache: true,
        templateSnapshotOverride: resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey),
    });
    if (!replay) throw new Error(`无法回放楼层 #${messageIndex} 的存档更正。`);
    const ref = { frame, messageIndex, aiFloor };
    const scheduleSummary = collectReplayRootSchedule_ACU(chat, isolationKey, {
        frameRefs: [ref], checkpointRef: ref, rootMessageIndex: messageIndex, transitionRef: null,
    });
    const hidden = getOrderedFrameSheetCheckpointRecords_ACU(frame).map(record => record.checkpoint)
        .filter(cp => cp.timeline?.kind === 'sheet_hide' && !replay.data[cp.sheetKey]);
    frame.checkpoint = { ...frame.checkpoint, data: replay.data, scheduleSummary };
    delete frame.checkpoint.event;
    frame.logEntries = [];
    delete frame.perSheetCheckpoints;
    delete frame.sheetTimelineEvents;
    appendFrameSheetTimelineEvents_ACU(frame, hidden);
}

async function downgradeV2FullCheckpointAtIndex_ACU(chat: any[], isolationKey: string, messageIndex: number): Promise<boolean> {
    const msg = chat?.[messageIndex];
    if (!msg || msg.is_user) return false;
    const tagData = readIsolatedTagData_ACU(msg, isolationKey);
    if (!isV2TagData_ACU(tagData)) return false;

    const frame = tagData.storageFrame;
    if (frame.checkpoint?.kind !== 'full') return false;
    const aiFloor = countAiFloorAtMessage_ACU(chat, messageIndex);
    await foldCheckpointCorrections_ACU(chat, isolationKey, messageIndex, aiFloor, frame);
    const checkpoint = frame.checkpoint;

    const existingEntries = Array.isArray(frame.logEntries) ? frame.logEntries : [];
    const finiteSeqs = existingEntries.map(entry => Number(entry.seq)).filter(Number.isFinite);
    const minSeq = finiteSeqs.length > 0 ? Math.min(...finiteSeqs) : 1;
    const seq = Math.min(0, minSeq - 1);
    const fallbackData = JSON.parse(JSON.stringify(checkpoint.data || {}));
    const sheetCheckpoints = frame.perSheetCheckpoints;
    if (sheetCheckpoints && typeof sheetCheckpoints === 'object' && !Array.isArray(sheetCheckpoints)) {
        for (const [sheetKey, sheetCheckpoint] of Object.entries(sheetCheckpoints)) {
            if (
                !sheetKey.startsWith('sheet_')
                || !sheetCheckpoint
                || sheetCheckpoint.kind !== 'sheet_full'
                || sheetCheckpoint.sheetKey !== sheetKey
                || !sheetCheckpoint.data
                || typeof sheetCheckpoint.data !== 'object'
                || Array.isArray(sheetCheckpoint.data)
            ) continue;
            // P5：timed 单表 checkpoint（sheet_rebase / sheet_hide / sheet_reveal /
            // sheet_introduction）必须保留在原事件集合里由回放按
            // activateAtMessageIndex + afterSeq 调度，不能并入 data_replace 基底，
            // 否则事件会被提前到帧首生效（例如 hide 的表出现在替换状态、rebase
            // 的新结构覆盖了该帧更早的操作）。untimed checkpoint 才是帧首事实。
            if (sheetCheckpoint.timeline !== undefined) continue;
            fallbackData[sheetKey] = JSON.parse(JSON.stringify(sheetCheckpoint.data));
        }
    }
    const downgradeEntry: TableMutationLogEntryV2_ACU = {
        seq,
        entryId: `downgraded-checkpoint-${messageIndex}-${checkpoint.createdAt || Date.now()}`,
        createdAt: checkpoint.createdAt || Date.now(),
        source: 'system',
        targetMessageIndex: messageIndex,
        aiFloor,
        // 降级不是一次全表填表；否则旧层会把已合并的更正进度抬到存档层。
        filledSheetKeys: checkpoint.event?.filledSheetKeys ?? [],
        changedSheetKeys: checkpoint.event?.changedSheetKeys ?? [],
        groupKeys: checkpoint.event?.groupKeys ?? [],
        checkpointScheduleSummary: checkpoint.scheduleSummary,
        operations: [{ kind: 'data_replace', data: fallbackData, reason: 'checkpoint_fallback' }],
        writeSet: [{ kind: 'all' }],
    };
    frame.logEntries = [downgradeEntry, ...existingEntries];
    delete frame.checkpoint;
    return true;
}


async function downgradeCoveredV2FullCheckpointsAfterAnchor_ACU(chat: any[], anchorIndex: number): Promise<number> {
    if (!Array.isArray(chat) || anchorIndex < 0 || anchorIndex >= chat.length) return 0;

    let downgradedCount = 0;
    const isolationKeys = collectIsolationKeysWithV2Frames_ACU(chat);
    for (const isolationKey of isolationKeys) {
        if (!hasV2CompactionCheckpointAtIndex_ACU(chat, isolationKey, anchorIndex)) continue;

        for (let i = anchorIndex + 1; i < chat.length; i += 1) {
            const msg = chat[i];
            if (!msg || msg.is_user) continue;
            const tagData = readIsolatedTagData_ACU(msg, isolationKey);
            if (!isV2TagData_ACU(tagData) || tagData.storageFrame.checkpoint?.kind !== 'full') continue;
            if (await downgradeV2FullCheckpointAtIndex_ACU(chat, isolationKey, i)) downgradedCount += 1;
        }
    }

    return downgradedCount;
}

async function downgradeObsoleteInitialV2FullCheckpointsBeforeCompaction_ACU(chat: any[], anchorIndex: number): Promise<number> {
    if (!Array.isArray(chat) || anchorIndex < 0 || anchorIndex >= chat.length) return 0;

    let downgradedCount = 0;
    const isolationKeys = collectIsolationKeysWithV2Frames_ACU(chat);
    for (const isolationKey of isolationKeys) {
        if (!hasV2CompactionCheckpointAtIndex_ACU(chat, isolationKey, anchorIndex)) continue;
        for (let i = 0; i < anchorIndex; i += 1) {
            const tagData = readIsolatedTagData_ACU(chat[i], isolationKey);
            if (!isV2TagData_ACU(tagData)) continue;
            const checkpoint = tagData.storageFrame.checkpoint;
            // compaction 已在新边界固化真实 replay 结果。anchor 前的任何旧 full
            // （init / periodic / manual / schema_change / compaction / import /
            // migration / integrity_repair / 模板临时根）都必须随之降级，否则同一
            // isolationKey 会遗留两个 full checkpoint：回放只认最后一个 full，
            // 之前增量全部失效，后续手动重填也会 fail closed。
            // 降级是无损的（checkpoint.data → seq ≤ 0 的 data_replace fallback entry），
            // 数学上不改变回放输出，P5-3 用指纹比对实测举证。
            if (checkpoint?.kind !== 'full') continue;
            if (await downgradeV2FullCheckpointAtIndex_ACU(chat, isolationKey, i)) downgradedCount += 1;
        }
    }
    return downgradedCount;
}

function collectV2FullCheckpointRefsForIsolation_ACU(chat: any[], isolationKey: string): Array<{ messageIndex: number; checkpoint: any }> {
    const refs: Array<{ messageIndex: number; checkpoint: any }> = [];
    if (!Array.isArray(chat)) return refs;
    for (let i = 0; i < chat.length; i += 1) {
        const tagData = readIsolatedTagData_ACU(chat[i], isolationKey);
        if (!isV2TagData_ACU(tagData)) continue;
        const checkpoint = tagData.storageFrame.checkpoint;
        if (checkpoint?.kind === 'full') refs.push({ messageIndex: i, checkpoint });
    }
    return refs;
}

function isChatServiceOperationChatCurrent_ACU(
    expectedChat: unknown[],
    operationScope: ChatOperationScopeSnapshot_ACU,
): boolean {
    const liveChat = getChatArray_ACU();
    return liveChat === expectedChat
        && chatOperationScopeMatches_ACU(operationScope, liveChat, operationScope.isolationKey);
}

function isChatServiceOperationScopeCurrent_ACU(
    expectedChat: unknown[],
    operationScope: ChatOperationScopeSnapshot_ACU,
): boolean {
    const liveChat = getChatArray_ACU();
    return liveChat === expectedChat
        && chatOperationScopeMatches_ACU(operationScope, liveChat);
}

async function ensureV2BoundaryCheckpointForRetainedBufferCore_ACU(
    chat: any[],
    boundary: RetainedCheckpointBoundary_ACU,
    options: BoundaryCheckpointEnsureOptions_ACU = {},
    checkpointReason: 'compaction' | 'periodic' = 'compaction',
    operationScope?: ChatOperationScopeSnapshot_ACU,
): Promise<BoundaryCheckpointEnsureResult_ACU> {
    if (!boundary.shouldRotateCheckpoint || boundary.indicesToPurge.length === 0) {
        return { success: true, changed: false, skipped: true };
    }
    const effectiveScope = operationScope ?? captureChatOperationScope_ACU(chat, getCurrentIsolationKey_ACU());
    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
        return { success: false, changed: false, error: '边界 checkpoint 执行前聊天已切换，已取消写入。' };
    }

    const anchorIndex = boundary.anchorIndex;
    if (anchorIndex !== undefined && anchorIndex >= 0 && chat[anchorIndex]) {
        const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
        chat.forEach((message, messageIndex) => {
            const isolatedData = message?.TavernDB_ACU_IsolatedData;
            const hasV2Frame = isolatedData
                && typeof isolatedData === 'object'
                && !Array.isArray(isolatedData)
                && Object.values(isolatedData).some(tagData => isV2TagData_ACU(tagData));
            const hasTransitionCheckpoint = isolatedData
                && typeof isolatedData === 'object'
                && !Array.isArray(isolatedData)
                && Object.values(isolatedData).some(tagData => (
                    !!tagData && typeof tagData === 'object'
                    && ((tagData as any).spv79TransitionCheckpoint?.kind === 'spv79_duplicate_row_id_transition'
                        || (tagData as any).compatTransitionCheckpoint?.kind === 'compat_replay_transition')
                ));
            if (messageIndex === anchorIndex || hasV2Frame || hasTransitionCheckpoint) {
                snapshots.set(messageIndex, messageFieldSnapshot_ACU(message));
            }
        });
        let changed = false;
        let downgradedCount = 0;
        let obsoleteInitDowngradedCount = 0;
        let foldFiles: SummaryVectorIndexExternalFileRef_ACU[] = [];
        const materialSnapshots = snapshotMaterialCheckpointFields_ACU(chat);
        try {
            const boundaryWrite = await writeV2BoundaryCheckpointBeforePurge_ACU(chat, anchorIndex, checkpointReason, effectiveScope);
            if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                throw new Error('边界 checkpoint 准备完成后聊天已切换，已取消写入。');
            }
            changed = boundaryWrite.changed;
            foldFiles = boundaryWrite.foldFiles;
            downgradedCount = await downgradeCoveredV2FullCheckpointsAfterAnchor_ACU(chat, anchorIndex);
            obsoleteInitDowngradedCount = await downgradeObsoleteInitialV2FullCheckpointsBeforeCompaction_ACU(chat, anchorIndex);
            if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                throw new Error('边界 checkpoint 降级期间聊天已切换，已取消写入。');
            }
            // 单根不变量：降级后同一隔离键必须至多一个 full checkpoint，
            // 否则写新边界基线前就把历史搞成多根，回放只认最后一个，之前增量全部失效。
            for (const isolationKey of collectIsolationKeysWithV2Frames_ACU(chat)) {
                const invariantViolation = assertSingleActiveFullCheckpointV2_ACU(chat, isolationKey, `${checkpointReason}_boundary`);
                if (invariantViolation) {
                    throw new Error(invariantViolation);
                }
            }
            if ((changed || downgradedCount > 0 || obsoleteInitDowngradedCount > 0) && options.save !== false) {
                if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                    throw new Error('边界 checkpoint 保存前聊天已切换，已取消保存。');
                }
                // 边界 full checkpoint 是删除旧楼数据前唯一的恢复基线；仅降级其他楼时锚点同样成为唯一根，均回读锚点楼确认。
                await saveChatToHostStrict_ACU({ verifyFields: [{ messageIndex: anchorIndex, field: 'TavernDB_ACU_IsolatedData' }] });
            }
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(chat, effectiveScope);
            if (stillCurrentChat) {
                snapshots.forEach((snapshot, messageIndex) => restoreMessageFieldSnapshot_ACU(chat[messageIndex], snapshot));
                restoreMaterialCheckpointFields_ACU(chat, materialSnapshots);
            }
            const baseMessage = error?.message || String(error || '边界 checkpoint 写入失败。');
            return {
                success: false,
                changed: false,
                error: stillCurrentChat
                    ? baseMessage
                    : `边界 checkpoint 写入失败，且期间聊天已切换，未改动当前聊天内存：${baseMessage}`,
                ...(typeof error?.failedIsolationKey === 'string' ? { failedIsolationKey: error.failedIsolationKey } : {}),
                anchorIndex,
            };
        }
        if (foldFiles.length > 0) {
            try {
                await finalizeFoldedSummaryVectorMirrorFiles_ACU(foldFiles);
            } catch (error) {
                logWarn_ACU('[V2 Compaction] 聊天边界 checkpoint 已严格保存，但折叠镜像文件转 published 失败；保留 prepared 供后续 GC/重试:', error);
            }
            const foldScope = foldFiles[0]?.scope;
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(chat, effectiveScope);
            if (foldScope?.chatKey || stillCurrentChat) {
                void runScopedRetentionGcAfterFlush_ACU({
                    chatKey: String(foldScope?.chatKey || (stillCurrentChat ? currentChatFileIdentifier_ACU : '') || ''),
                    isolationKey: String(foldScope?.isolationKey || (stillCurrentChat ? getCurrentIsolationKey_ACU() : effectiveScope.isolationKey)),
                    sourceTableKey: String(foldScope?.sourceTableKey || ''),
                }).catch((): void => undefined);
            }
        }
        return { success: true, changed: changed || downgradedCount > 0 || obsoleteInitDowngradedCount > 0, anchorIndex };
    }

    const purgeEndIndex = boundary.indicesToPurge[boundary.indicesToPurge.length - 1];
    if (collectIsolationKeysWithV2Frames_ACU(chat, { maxMessageIndex: purgeEndIndex }).length > 0) {
        return {
            success: false,
            changed: false,
            error: `最新保留 AI 楼层窗口的边界处找不到可写入 checkpoint 的 AI 楼层（保留 ${boundary.effectiveRetainCount - boundary.bufferLayers} 个 AI 楼层，缓冲 ${boundary.bufferLayers} 个 AI 楼层）。`,
        };
    }

    return { success: true, changed: false, skipped: true };
}

export function shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU(): boolean {
    const retainCount = settings_ACU.retainRecentLayers || 0;

    const chat = getChatArray_ACU();
    if (!chat || !Array.isArray(chat) || chat.length === 0) return false;

    if (retainCount > 0) {
        const boundary = resolveRetainedCheckpointBoundary_ACU(chat, retainCount);
        if (boundary.shouldRotateCheckpoint && boundary.indicesToPurge.length > 0 && boundary.anchorIndex !== undefined) {
            return true;
        }
    }

    // S3-2：cleanup 边界不滚动时，检查 periodic 前滚是否到期（含 retain=0 清理禁用场景）。
    const periodicBoundary = resolvePeriodicCheckpointBoundary_ACU(chat, retainCount);
    return periodicBoundary.shouldRotateCheckpoint && periodicBoundary.anchorIndex !== undefined;
}

export async function ensureV2BoundaryCheckpointForRetainedBuffer_ACU(
    options: BoundaryCheckpointEnsureOptions_ACU = {},
): Promise<BoundaryCheckpointEnsureResult_ACU> {
    // provisional bridge 活跃期间禁止 compaction：compaction 会直接改写帧、绕过
    // persistTableMutationLogV2_ACU 的 bridge 准入，可能把原 full 降级或在新位置写
    // full checkpoint，破坏"原 full 边界前不得推进锚点"的拓扑冻结约束。
    // 崩溃残留 bridge（应用重启后触发 auto_update/manual_refill 的 compaction）必须先
    // 自动恢复（零提交回滚 / 有提交 finalize）；恢复失败则 fail-closed，不进入 compaction。
    // 注意：recover 自身会开启 exclusive write transaction，必须在 compaction 的
    // transaction 之外调用，避免嵌套事务死锁。
    const preflightChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(preflightChat, getCurrentIsolationKey_ACU());
    if (hasActiveProvisionalBridgeAnywhere_ACU(preflightChat)) {
        const recovery = await recoverProvisionalBridgeSession_ACU({ isolationKey: getCurrentIsolationKey_ACU() });
        if (!recovery.ok) {
            return { success: false, changed: false, error: `检测到 active provisional bridge 且自动恢复失败，已阻止边界 compaction：${(recovery as { ok: false; error: string }).error}` };
        }
    }
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: options.reason === 'manual_refill'
            ? 'manual_refill_boundary_checkpoint'
            : (options.reason === 'auto_update' ? 'auto_update_boundary_checkpoint' : 'ensureRetainedBoundaryCheckpoint'),
        isolationKey: getCurrentIsolationKey_ACU(),
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationChatCurrent_ACU(preflightChat, operationScope)) {
            logDebug_ACU('[V2 Compaction] 等待锁或恢复期间聊天已切换，跳过边界 checkpoint 建立。');
            return { success: false, changed: false, error: '边界 checkpoint 执行前聊天已切换，已取消写入。' };
        }
        const retainCount = settings_ACU.retainRecentLayers || 0;

        const chat = getChatArray_ACU();
        if (!chat || !Array.isArray(chat) || chat.length === 0) {
            logDebug_ACU('[V2 Compaction] 聊天记录为空，跳过边界 checkpoint 建立。');
            return { success: true, changed: false, skipped: true };
        }

        // 保留层清理边界优先：cleanup 可滚动时按原语义写 reason:'compaction'。
        if (retainCount > 0) {
            const boundary = resolveRetainedCheckpointBoundary_ACU(chat, retainCount);
            if (boundary.shouldRotateCheckpoint) {
                return ensureV2BoundaryCheckpointForRetainedBufferCore_ACU(chat, boundary, options, 'compaction', operationScope);
            }
            logDebug_ACU(`[V2 Compaction] AI 楼层总数(${boundary.aiMessageIndices.length}) < 滚动触发层数(${boundary.effectiveRetainCount}=保留${retainCount}+缓冲${RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU})，检查 periodic 前滚。`);
        }

        // S3-2 periodic 前滚：cleanup 不滚动（含 retain=0 清理禁用）时，若 replay 根距
        // 尾部超过缓冲+步长阈值，则把单根前滚到尾部缓冲线并写 reason:'periodic' full。
        const periodicBoundary = resolvePeriodicCheckpointBoundary_ACU(chat, retainCount);
        if (periodicBoundary.shouldRotateCheckpoint) {
            logDebug_ACU(`[V2 Compaction] periodic 前滚触发：锚点楼层 #${periodicBoundary.anchorIndex}，尾部缓冲 ${periodicBoundary.bufferLayers} 层。`);
            return ensureV2BoundaryCheckpointForRetainedBufferCore_ACU(chat, periodicBoundary, options, 'periodic', operationScope);
        }

        return { success: true, changed: false, skipped: true };
    });
}


async function foldVectorMirrorAfterBoundaryWrite_ACU(
    chat: any[],
    isolationKey: string,
    boundaryAnchorIndex: number,
    foldFiles: SummaryVectorIndexExternalFileRef_ACU[],
): Promise<void> {
    const tagData = chat[boundaryAnchorIndex]?.TavernDB_ACU_IsolatedData?.[isolationKey];
    const frame = isV2TagData_ACU(tagData) ? tagData.storageFrame : null;
    if (!frame?.checkpoint || frame.checkpoint.kind !== 'full') return;
    const result = await foldSummaryVectorMirrorAtBoundary_ACU({
        chat,
        isolationKey,
        boundaryAnchorIndex,
        tableCheckpointFingerprint: getTableDataFingerprint_ACU(frame.checkpoint.data),
    });
    foldFiles.push(...result.files);
}

async function writeV2BoundaryCheckpointBeforePurge_ACU(
    chat: any[],
    boundaryAnchorIndex: number,
    checkpointReason: 'compaction' | 'periodic' = 'compaction',
    operationScope?: ChatOperationScopeSnapshot_ACU,
): Promise<{ changed: boolean; foldFiles: SummaryVectorIndexExternalFileRef_ACU[] }> {
    if (boundaryAnchorIndex < 0 || !chat[boundaryAnchorIndex] || chat[boundaryAnchorIndex].is_user) {
        throw new Error(`边界 checkpoint 写入失败：boundaryAnchorIndex=${boundaryAnchorIndex} 不是有效 AI 楼层。`);
    }

    let changed = false;
    const foldFiles: SummaryVectorIndexExternalFileRef_ACU[] = [];
    const isolationConfig = {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
    };
    const aiCountAtTrigger = chat.reduce((count, message) => count + (message && !message.is_user ? 1 : 0), 0);
    const retainCount = settings_ACU.retainRecentLayers || 0;
    const compactionProvenance = {
        version: 1 as const,
        triggeredAtAiCount: aiCountAtTrigger,
        retainCount,
        bufferLayers: RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU,
    };

    // 普通 V2 frame 只需在边界及之前收集；但 SPv7.9 私有过渡根即使位于边界之后，
    // 也必须纳入检查，否则本轮会在完全不知道该根存在的情况下 purge 它之前的历史。
    const isolationKeys = new Set(collectIsolationKeysWithV2Frames_ACU(chat, { maxMessageIndex: boundaryAnchorIndex }));
    for (const message of chat) {
        if (!message || message.is_user) continue;
        const isolatedData = message.TavernDB_ACU_IsolatedData;
        if (!isolatedData || typeof isolatedData !== 'object' || Array.isArray(isolatedData)) continue;
        for (const [isolationKey, tagData] of Object.entries(isolatedData)) {
            if (tagData && typeof tagData === 'object'
                && ((tagData as any).spv79TransitionCheckpoint?.kind === 'spv79_duplicate_row_id_transition'
                    || (tagData as any).compatTransitionCheckpoint?.kind === 'compat_replay_transition')) {
                isolationKeys.add(isolationKey);
            }
        }
    }
    for (const isolationKey of isolationKeys) {
        const strategy = resolveTableStorageStrategy_ACU(chat, isolationKey, isolationConfig);
        if (strategy.mode !== 'v2') continue;

        const transitionRef = findLatestTransitionCheckpoint_ACU(chat, isolationKey);
        if (transitionRef && boundaryAnchorIndex < transitionRef.messageIndex) {
            // 私有根已经是完整 canonical 状态，且位于本轮保留边界之后；旧历史即使被
            // purge 也不能再反向决定该根是否有效。此轮无需为该隔离域另写更早的 full，
            // 直接保留私有根，避免把原本可读取的旧聊天挡在 compaction 准入之外。
            logDebug_ACU(`[V2 Compaction] isolationKey=[${isolationKey || '无标签'}] 的 SPv7.9 过渡根位于保留边界之后，跳过本轮边界 full。`);
            continue;
        }

        const hasExistingBoundaryCheckpoint = hasV2CompactionCheckpointAtIndex_ACU(chat, isolationKey, boundaryAnchorIndex);
        if (hasExistingBoundaryCheckpoint && !transitionRef) {
            logDebug_ACU(`[V2 Compaction] AI 保留边界楼层 #${boundaryAnchorIndex} 已存在 isolationKey=[${isolationKey || '无标签'}] 的 compaction full checkpoint，跳过 frame 重建。`);
            await foldVectorMirrorAfterBoundaryWrite_ACU(chat, isolationKey, boundaryAnchorIndex, foldFiles);
            continue;
        }

        // 已有边界 full 不能让 active transition 直接短路：同一楼层时 transition
        // 仍优先于 full 作为 replay root；不同楼层时陈旧私有根也可能在后续拓扑变化后复活。
        // 只有证明现存 full 严格等价于 transition replay，才能在同一次提交中移除私有根。
        if (hasExistingBoundaryCheckpoint && transitionRef) {
            const transitionReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                maxMessageIndex: boundaryAnchorIndex,
                updateRuntimeState: false,
            });
            if (!transitionReplay) {
                const error = new Error(`边界 checkpoint 收敛失败：无法读取 isolationKey=[${isolationKey || '无标签'}] 的过渡根状态。`) as Error & { failedIsolationKey?: string };
                error.failedIsolationKey = isolationKey;
                throw error;
            }
            const candidateChat = structuredClone(chat);
            const candidateTransitionTagData = candidateChat[transitionRef.messageIndex]
                ?.TavernDB_ACU_IsolatedData?.[isolationKey];
            if (candidateTransitionTagData && typeof candidateTransitionTagData === 'object') {
                delete candidateTransitionTagData.spv79TransitionCheckpoint;
                delete candidateTransitionTagData.compatTransitionCheckpoint;
            }
            const strictReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
                maxMessageIndex: boundaryAnchorIndex,
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
            if (!strictReplay
                || strictReplay.requiresCheckpointConvergence
                || strictReplay.compatibilityRepairs?.length
                || getTableDataFingerprint_ACU(strictReplay.data) !== getTableDataFingerprint_ACU(transitionReplay.data)) {
                const error = new Error(`边界 checkpoint 收敛失败：已有 compaction full 无法严格替代过渡根（isolationKey=[${isolationKey || '无标签'}]）。`) as Error & { failedIsolationKey?: string };
                error.failedIsolationKey = isolationKey;
                throw error;
            }
            if (operationScope && !isChatServiceOperationChatCurrent_ACU(chat, operationScope)) {
                throw new Error('边界 checkpoint 收敛前聊天已切换，已取消写入。');
            }
            const transitionMessage = chat[transitionRef.messageIndex];
            const transitionTagData = transitionMessage?.TavernDB_ACU_IsolatedData?.[isolationKey];
            if (transitionTagData && typeof transitionTagData === 'object') {
                delete transitionTagData.spv79TransitionCheckpoint;
                delete transitionTagData.compatTransitionCheckpoint;
            }
            changed = true;
            logDebug_ACU(`[V2 Compaction] 已验证既有边界 full 并移除 isolationKey=[${isolationKey || '无标签'}] 的过渡根。`);
            await foldVectorMirrorAfterBoundaryWrite_ACU(chat, isolationKey, boundaryAnchorIndex, foldFiles);
            continue;
        }

        let replay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>>;
        try {
            replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, { maxMessageIndex: boundaryAnchorIndex });
        } catch (error: unknown) {
            const replayError = new Error(error instanceof Error ? error.message : String(error ?? '未知 replay 错误。')) as Error & { cause?: unknown; failedIsolationKey?: string };
            replayError.cause = error;
            replayError.failedIsolationKey = isolationKey;
            throw replayError;
        }
        if (!replay) {
            const error = new Error(`边界 checkpoint 写入失败：无法在 boundaryAnchorIndex=${boundaryAnchorIndex} 前恢复 isolationKey=[${isolationKey || '无标签'}] 的 V2 数据。`) as Error & { failedIsolationKey?: string };
            error.failedIsolationKey = isolationKey;
            throw error;
        }
        if (operationScope && !isChatServiceOperationChatCurrent_ACU(chat, operationScope)) {
            throw new Error('边界 checkpoint 写入前聊天已切换，已取消写入。');
        }
        const data = replay.data;

        const anchorMsg = chat[boundaryAnchorIndex];
        if (!anchorMsg.TavernDB_ACU_IsolatedData || typeof anchorMsg.TavernDB_ACU_IsolatedData !== 'object' || Array.isArray(anchorMsg.TavernDB_ACU_IsolatedData)) {
            anchorMsg.TavernDB_ACU_IsolatedData = {};
        }

        const existingTagData = anchorMsg.TavernDB_ACU_IsolatedData[isolationKey];
        const checkpoint = {
            kind: 'full' as const,
            createdAt: Date.now(),
            reason: checkpointReason,
            data,
            scheduleSummary: collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: boundaryAnchorIndex }),
            compactionProvenance,
        };
        const validation = validateCanonicalCheckpoint_ACU(checkpoint, {
            messageIndex: boundaryAnchorIndex,
            isolationKey,
            reason: checkpointReason,
        });
        if (!validation.valid) {
            const issueSummary = validation.issues
                .slice(0, MAX_CHECKPOINT_RISK_DETAILS_ACU)
                .map(issue => `${issue.sheetKey || 'root'}:${issue.rowIndex ?? '-'}:${issue.type}`)
                .join(', ');
            const error = new Error(`边界 checkpoint 写入失败：replay 结果未满足 canonical 契约（${issueSummary}）。`) as Error & { failedIsolationKey?: string };
            error.failedIsolationKey = isolationKey;
            throw error;
        }

        // 隐藏表不在 replay state 中（replay 遇 hide checkpoint 会 delete 该表），
        // 因此 full checkpoint.data 不含它们。若边界 frame 不带上这些 hide checkpoint，
        // 旧楼层被 purge 后隐藏表数据将永久丢失，后续 reveal 必然 not_found。
        const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(chat, isolationKey, {
            maxMessageIndex: boundaryAnchorIndex,
        });
        const migratedHiddenCheckpoints: TableSheetCheckpointV2_ACU[] = [];
        // 按隐藏先后写入（由事件的 ordinal 承载先后顺序），避免按表键字典序写回导致压缩后先后丢失。
        for (const hiddenSheetKey of sortHiddenSheetKeysByHideOrder_ACU(lifecycle.hiddenSheetKeys, lifecycle.statusBySheetKey)) {
            const entry = lifecycle.statusBySheetKey[hiddenSheetKey];
            const restoreData = entry?.restoreSourceData;
            if (!restoreData) {
                const error = new Error(
                    `边界 checkpoint 写入失败：隐藏表 ${hiddenSheetKey} 缺少可迁移的 hide checkpoint 数据`
                    + `（isolationKey=[${isolationKey || '无标签'}]）。`,
                ) as Error & { failedIsolationKey?: string };
                error.failedIsolationKey = isolationKey;
                throw error;
            }
            const built = buildCanonicalSheetCheckpoint_ACU({
                createdAt: Date.now(),
                reason: checkpointReason,
                sheetKey: hiddenSheetKey,
                data: JSON.parse(JSON.stringify(restoreData)),
                context: { messageIndex: boundaryAnchorIndex, isolationKey, reason: checkpointReason },
            });
            if (!built.checkpoint) {
                const error = new Error(
                    `边界 checkpoint 写入失败：隐藏表 ${hiddenSheetKey} 的迁移 checkpoint 不合法：${built.error}`,
                ) as Error & { failedIsolationKey?: string };
                error.failedIsolationKey = isolationKey;
                throw error;
            }
            migratedHiddenCheckpoints.push({
                ...built.checkpoint,
                timeline: {
                    kind: 'sheet_hide',
                    activateAtMessageIndex: boundaryAnchorIndex,
                    afterSeq: 0,
                },
            });
        }

        const frame: TableStorageFrameV2_ACU = {
            version: 2,
            checkpoint,
            logEntries: [],
        };
        appendFrameSheetTimelineEvents_ACU(frame, migratedHiddenCheckpoints);

        if (transitionRef || replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) {
            const candidateChat = structuredClone(chat);
            const candidateAnchor = candidateChat[boundaryAnchorIndex];
            const candidateExistingTagData = candidateAnchor?.TavernDB_ACU_IsolatedData?.[isolationKey];
            candidateAnchor.TavernDB_ACU_IsolatedData = {
                ...(candidateAnchor.TavernDB_ACU_IsolatedData || {}),
                [isolationKey]: {
                    ...(candidateExistingTagData || {}),
                    storageFrame: frame,
                    _acu_storage_version: 2,
                },
            };
            if (transitionRef) {
                const candidateTransitionTagData = candidateChat[transitionRef.messageIndex]
                    ?.TavernDB_ACU_IsolatedData?.[isolationKey];
                if (candidateTransitionTagData && typeof candidateTransitionTagData === 'object') {
                    delete candidateTransitionTagData.spv79TransitionCheckpoint;
                    delete candidateTransitionTagData.compatTransitionCheckpoint;
                }
            }
            const strictReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
                maxMessageIndex: boundaryAnchorIndex,
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
            if (!strictReplay
                || strictReplay.requiresCheckpointConvergence
                || strictReplay.compatibilityRepairs?.length
                || getTableDataFingerprint_ACU(strictReplay.data) !== getTableDataFingerprint_ACU(data)) {
                const error = new Error(`边界 checkpoint 写入失败：兼容回放结果无法收敛为严格可回放 checkpoint（isolationKey=[${isolationKey || '无标签'}]）。`) as Error & { failedIsolationKey?: string };
                error.failedIsolationKey = isolationKey;
                throw error;
            }
        }

        if (operationScope && !isChatServiceOperationChatCurrent_ACU(chat, operationScope)) {
            throw new Error('边界 checkpoint 收敛前聊天已切换，已取消写入。');
        }
        anchorMsg.TavernDB_ACU_IsolatedData[isolationKey] = {
            ...(existingTagData || {}),
            storageFrame: frame,
            _acu_storage_version: 2,
        };
        if (transitionRef) {
            const transitionMessage = chat[transitionRef.messageIndex];
            const transitionTagData = transitionMessage?.TavernDB_ACU_IsolatedData?.[isolationKey];
            if (transitionTagData && typeof transitionTagData === 'object') {
                delete transitionTagData.spv79TransitionCheckpoint;
                delete transitionTagData.compatTransitionCheckpoint;
            }
        }
        changed = true;
        logDebug_ACU(`[V2 Compaction] 已在 AI 保留边界楼层 #${boundaryAnchorIndex} 写入 isolationKey=[${isolationKey || '无标签'}] 的 full checkpoint（reason=${checkpointReason}）。`);
        await foldVectorMirrorAfterBoundaryWrite_ACU(chat, isolationKey, boundaryAnchorIndex, foldFiles);
    }

    if (changed && (!operationScope || isChatServiceOperationChatCurrent_ACU(chat, operationScope))) {
        notifyMaterialCheckpointFloor_ACU(chat, boundaryAnchorIndex);
    }
    return { changed, foldFiles };
}

export const CONTENT_REPLACE_REVISIONS_FIELD_ACU = '_acu_content_replace_revisions';

export interface ContentReplaceRevisionSlot_ACU {
    version: 1;
    originalContent: string;
    optimizedContent: string;
    activeVersion: 'original' | 'optimized';
    mode: ContentReplaceMode_ACU;
    feedback?: string;
    summary?: string;
    updatedAt: number;
}

export interface ContentReplaceMessageState_ACU {
    hasTarget: boolean;
    messageIndex: number;
    messageId: number | string | null;
    swipeId: number;
    isRunning: boolean;
    hasRevision: boolean;
    isManuallyEdited: boolean;
    activeVersion: 'original' | 'optimized' | null;
    canSwitchOriginal: boolean;
    canSwitchOptimized: boolean;
    mode: ContentReplaceMode_ACU | null;
    lastFeedback: string;
    summary: string;
    updatedAt: number | null;
}

export interface RunManualContentReplaceOptions_ACU {
    messageIndex?: number;
    feedback?: string;
    mode?: ContentReplaceMode_ACU;
    apiPreset?: string;
    onProgress?: (stage: 'start' | 'end', detail?: string) => void;
    onConfirm?: (payload: {
        messageIndex: number;
        mode: ContentReplaceMode_ACU;
        originalContent: string;
        optimizedContent: string;
        optimizations: any[];
        summary: string;
    }) => Promise<boolean>;
}

export interface RunManualContentReplaceResult_ACU {
    success: boolean;
    applied: boolean;
    cancelled?: boolean;
    stale?: boolean;
    code?: string;
    messageIndex: number;
    mode: ContentReplaceMode_ACU;
    activeVersion: 'original' | 'optimized' | null;
    originalContent?: string;
    optimizedContent?: string;
    optimizations?: any[];
    summary?: string;
    changeCount?: number;
    error?: string;
}

interface ManualContentReplaceTargetSnapshot_ACU {
    chatIdentity: string;
    chatFileIdentifier: string;
    messageIndex: number;
    messageRef: any;
    messageId: any;
    swipeId: number;
    initialBody: string;
    initialBodyFingerprint: string;
}

function getMessageSwipeIndex_ACU(msg: any): number {
    const raw = msg?.swipe_id;
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

function getMessageBodyText_ACU(msg: any): string {
    return String(msg?.mes ?? msg?.message ?? '');
}

function isPlainRecord_ACU(val: unknown): val is Record<string, any> {
    return !!val && typeof val === 'object' && !Array.isArray(val);
}

function cloneExtraForWrite_ACU(extra: unknown): Record<string, any> {
    if (!isPlainRecord_ACU(extra)) return {};
    try {
        return structuredClone(extra);
    } catch {
        return JSON.parse(JSON.stringify(extra));
    }
}

function readRevisionSlotForMessage_ACU(msg: any): ContentReplaceRevisionSlot_ACU | null {
    if (!msg || typeof msg !== 'object') return null;
    const extra = isPlainRecord_ACU(msg.extra) ? msg.extra : null;
    if (!extra) return null;

    const swipeKey = String(getMessageSwipeIndex_ACU(msg));
    const revisions = isPlainRecord_ACU(extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU])
        ? extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU]
        : null;
    const rawSlot = revisions ? revisions[swipeKey] : null;
    if (
        isPlainRecord_ACU(rawSlot)
        && typeof rawSlot.originalContent === 'string'
        && typeof rawSlot.optimizedContent === 'string'
    ) {
        return {
            version: 1,
            originalContent: rawSlot.originalContent,
            optimizedContent: rawSlot.optimizedContent,
            activeVersion: rawSlot.activeVersion === 'original' ? 'original' : 'optimized',
            mode: rawSlot.mode === 'rewrite' ? 'rewrite' : 'replace',
            ...(typeof rawSlot.feedback === 'string' && rawSlot.feedback ? { feedback: rawSlot.feedback } : {}),
            ...(typeof rawSlot.summary === 'string' && rawSlot.summary ? { summary: rawSlot.summary } : {}),
            updatedAt: Number(rawSlot.updatedAt || 0),
        };
    }

    // 兼容历史仅写入 extra._acu_original_content 的旧消息（仅默认槽位生效，避免多 Swipe 串台）
    if (swipeKey === '0' && typeof extra._acu_original_content === 'string' && extra._acu_original_content) {
        const currentMes = getMessageBodyText_ACU(msg);
        if (currentMes && currentMes !== extra._acu_original_content) {
            return {
                version: 1,
                originalContent: extra._acu_original_content,
                optimizedContent: currentMes,
                activeVersion: 'optimized',
                mode: 'replace',
                updatedAt: Number(extra._acu_last_optimized_at || 0),
            };
        }
    }

    return null;
}

function isEligibleAiTargetMessage_ACU(msg: any): boolean {
    return !!msg && !msg.is_user && !msg.is_system && msg?.extra?.type !== 'narrator';
}

function captureManualReplaceTargetSnapshot_ACU(
    chat: any[],
    messageIndex: number,
    msg: any,
): ManualContentReplaceTargetSnapshot_ACU {
    const initialBody = getMessageBodyText_ACU(msg);
    return {
        chatIdentity: getActiveChatStorageIdentity_ACU(chat),
        chatFileIdentifier: currentChatFileIdentifier_ACU,
        messageIndex,
        messageRef: msg,
        messageId: msg?.message_id,
        swipeId: getMessageSwipeIndex_ACU(msg),
        initialBody,
        initialBodyFingerprint: getTableDataFingerprint_ACU(initialBody),
    };
}

interface ManualReplaceTargetVerifyResult_ACU {
    valid: boolean;
    chat?: any[];
    msg?: any;
    code?: string;
    error?: string;
}

function verifyManualReplaceTargetSnapshot_ACU(
    snapshot: ManualContentReplaceTargetSnapshot_ACU,
): ManualReplaceTargetVerifyResult_ACU {
    const liveChat = getChatArray_ACU();
    const liveChatIdentity = getActiveChatStorageIdentity_ACU(liveChat);
    if (liveChatIdentity !== snapshot.chatIdentity || currentChatFileIdentifier_ACU !== snapshot.chatFileIdentifier) {
        return {
            valid: false,
            code: 'chat_changed',
            error: '当前聊天已切换，已中止写回正文替换结果，避免跨聊天写入。',
        };
    }
    const liveMsg = liveChat?.[snapshot.messageIndex];
    if (!liveMsg || !isEligibleAiTargetMessage_ACU(liveMsg)) {
        return {
            valid: false,
            code: 'target_missing',
            error: '目标 AI 回复已不存在或已被删除，已中止写回正文替换结果。',
        };
    }
    if (
        liveMsg !== snapshot.messageRef
        || (snapshot.messageId !== undefined && liveMsg.message_id !== snapshot.messageId)
    ) {
        return {
            valid: false,
            code: 'target_changed',
            error: '目标消息对象或身份已发生变化，已中止写回正文替换结果。',
        };
    }
    if (getMessageSwipeIndex_ACU(liveMsg) !== snapshot.swipeId) {
        return {
            valid: false,
            code: 'swipe_changed',
            error: '目标回复已切换 Swipe，已中止写回正文替换结果。',
        };
    }
    const liveBody = getMessageBodyText_ACU(liveMsg);
    if (liveBody !== snapshot.initialBody || getTableDataFingerprint_ACU(liveBody) !== snapshot.initialBodyFingerprint) {
        return {
            valid: false,
            code: 'body_modified',
            error: '目标回复正文在执行期间已被修改，已中止写回以避免覆盖最新内容。',
        };
    }
    return { valid: true, chat: liveChat, msg: liveMsg };
}

/**
 * 解析目标 AI 消息索引；未指定时默认取当前聊天最后一条有效 AI 回复。
 */
export function resolveTargetContentReplaceMessageIndex_ACU(requestedIndex?: number): number {
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) return -1;

    if (typeof requestedIndex === 'number' && Number.isInteger(requestedIndex)) {
        if (requestedIndex < 0 || requestedIndex >= chat.length) return -1;
        return isEligibleAiTargetMessage_ACU(chat[requestedIndex]) ? requestedIndex : -1;
    }

    for (let i = chat.length - 1; i >= 0; i--) {
        if (isEligibleAiTargetMessage_ACU(chat[i])) {
            return i;
        }
    }
    return -1;
}

/**
 * 解析指定消息用于本次替换/重写的基准原稿：
 * - 若该 Swipe 已有版本记录且当前正文未被用户手动改写，始终返回最初的 originalContent；
 * - 若用户已手动编辑过正文（既不等于 originalContent 也不等于 optimizedContent），以手改后的当前正文为新原稿。
 */
export function resolveContentReplaceBase_ACU(messageIndex: number): string | null {
    const chat = getChatArray_ACU();
    const msg = chat?.[messageIndex];
    if (!msg) return null;
    const currentText = getMessageBodyText_ACU(msg);
    const slot = readRevisionSlotForMessage_ACU(msg);
    if (!slot) return currentText;
    if (currentText === slot.optimizedContent || currentText === slot.originalContent) {
        return slot.originalContent;
    }
    return currentText;
}

async function applyMessageTextAndExtraToHost_ACU(
    messageIndex: number,
    newContent: string,
    nextExtra: Record<string, any>,
    previousBody?: string,
): Promise<boolean> {
    const chat = getChatArray_ACU();
    const msg = chat?.[messageIndex];
    if (!msg) return false;

    const operationScope = captureChatOperationScope_ACU(chat, getCurrentIsolationKey_ACU());
    const postWriteOperationScope: ChatOperationScopeSnapshot_ACU | null = messageIndex === 0 && operationScope.hadFirstMessage
        ? {
            ...operationScope,
            firstMessageFingerprint: [
                msg.is_user ? 'u' : 'a',
                String(msg.name ?? ''),
                String(msg.send_date ?? ''),
                String(newContent ?? ''),
            ].join('\u0000'),
        }
        : null;
    const isOperationChatCurrent = (allowPostWriteFirstMessage = false): boolean => (
        isChatServiceOperationChatCurrent_ACU(chat, operationScope)
        || (allowPostWriteFirstMessage
            && postWriteOperationScope !== null
            && isChatServiceOperationChatCurrent_ACU(chat, postWriteOperationScope))
    );

    // 写前完整快照：保证宿主保存或同步失败时可完整回滚 mes / message / extra / swipes / 表格归档
    const hadMes = Object.prototype.hasOwnProperty.call(msg, 'mes');
    const prevMes = msg.mes;
    const hadMessage = Object.prototype.hasOwnProperty.call(msg, 'message');
    const prevMessage = msg.message;
    const hadExtra = Object.prototype.hasOwnProperty.call(msg, 'extra');
    const prevExtraSnapshot = isPlainRecord_ACU(msg.extra) ? cloneExtraForWrite_ACU(msg.extra) : msg.extra;

    const swipeId = getMessageSwipeIndex_ACU(msg);
    const canTouchSwipeSlot = (targetMsg: any): boolean => {
        if (!targetMsg || !Array.isArray(targetMsg.swipes)) return false;
        if (swipeId < 0 || swipeId >= targetMsg.swipes.length) return false;
        // 遵循 chat-message-snapshot 冷 swipe 语义：不触碰未加载的 null/非字符串槽位，也不越界扩写
        if (hasUnloadedHostSwipes_ACU(targetMsg) && typeof targetMsg.swipes[swipeId] !== 'string') return false;
        return true;
    };
    const hasSwipeSlot = canTouchSwipeSlot(msg);
    const prevSwipeSlotValue = hasSwipeSlot ? msg.swipes[swipeId] : undefined;

    const restoreMessageFields = (targetMsg: any) => {
        if (!targetMsg || typeof targetMsg !== 'object') return;
        if (hadMes) targetMsg.mes = prevMes;
        else delete targetMsg.mes;
        if (hadMessage) targetMsg.message = prevMessage;
        else delete targetMsg.message;
        if (hadExtra) targetMsg.extra = isPlainRecord_ACU(prevExtraSnapshot) ? cloneExtraForWrite_ACU(prevExtraSnapshot) : prevExtraSnapshot;
        else delete targetMsg.extra;
        if (hasSwipeSlot && Array.isArray(targetMsg.swipes) && swipeId >= 0 && swipeId < targetMsg.swipes.length) {
            targetMsg.swipes[swipeId] = prevSwipeSlotValue;
        }
    };

    const reconcileBodyEditSwipeState = (targetChat: any[]) => {
        if (typeof previousBody !== 'string') return null;
        const rawContainer = targetChat?.[messageIndex]?.[NATIVE_SWIPE_TABLE_FIELD_ACU];
        if (!rawContainer || typeof rawContainer !== 'object' || Array.isArray(rawContainer)) return null;
        const keys = Object.keys(rawContainer);
        const rollbacks: Array<() => void> = [];
        for (const key of keys) {
            const patch = planNativeSwipeStateReconcileForBodyEdit_ACU({
                chat: targetChat,
                index: messageIndex,
                isolationKey: key,
                previousBody,
                trigger: 'explicit_edit',
            });
            if (patch) rollbacks.push(applyNativeSwipeStatePatches_ACU(targetChat, [patch]));
        }
        if (!rollbacks.length) return null;
        return () => {
            for (let i = rollbacks.length - 1; i >= 0; i -= 1) rollbacks[i]();
        };
    };

    let success = false;
    try {
        success = await setChatMessages_ACU(
            [{ message_id: msg.message_id ?? messageIndex, mes: newContent, message: newContent, extra: nextExtra }],
            { refresh: 'affected' },
        );
    } catch (setError) {
        if (isOperationChatCurrent(true)) {
            restoreMessageFields(msg);
        } else {
            logWarn_ACU('[正文优化] setChatMessages 抛错，且期间聊天已切换，跳过回滚以保护当前聊天内存:', setError);
        }
        throw setError;
    }

    if (success) {
        if (!isOperationChatCurrent(true)) {
            logWarn_ACU('[正文优化] setChatMessages 返回后聊天已切换，已取消后续同步与保存。');
            return false;
        }
        const liveChat = getChatArray_ACU();
        const liveMsg = liveChat?.[messageIndex];
        if (!liveMsg) return false;
        let needSave = false;
        const liveHasSwipeSlot = canTouchSwipeSlot(liveMsg);
        const prevLiveSwipeSlotValue = liveHasSwipeSlot ? liveMsg.swipes[swipeId] : undefined;
        if (liveHasSwipeSlot && liveMsg.swipes[swipeId] !== newContent) {
            liveMsg.swipes[swipeId] = newContent;
            needSave = true;
        }
        const rollbackSwipe = reconcileBodyEditSwipeState(liveChat);
        if (needSave || rollbackSwipe) {
            try {
                await saveChatToHost_ACU();
            } catch (swipeSaveError) {
                const stillCurrentChat = isOperationChatCurrent(true);
                if (stillCurrentChat) {
                    rollbackSwipe?.();
                    restoreMessageFields(liveMsg);
                    if (!hasSwipeSlot && liveHasSwipeSlot && Array.isArray(liveMsg.swipes) && swipeId >= 0 && swipeId < liveMsg.swipes.length) {
                        liveMsg.swipes[swipeId] = prevLiveSwipeSlotValue;
                    }
                    if (liveMsg !== msg) restoreMessageFields(msg);
                    try {
                        await setChatMessages_ACU(
                            [{
                                message_id: msg.message_id ?? messageIndex,
                                mes: prevMes,
                                message: hadMessage ? prevMessage : prevMes,
                                extra: prevExtraSnapshot,
                            }],
                            { refresh: 'affected' },
                        );
                    } catch {
                        // best-effort host revert; in-memory rollback already completed
                    }
                    logWarn_ACU('[正文优化] 同步 Swipe/归档状态保存失败，已完整回滚消息与归档改动:', swipeSaveError);
                } else {
                    logWarn_ACU('[正文优化] 同步 Swipe/归档状态保存失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', swipeSaveError);
                }
                throw swipeSaveError;
            }
            if (!isOperationChatCurrent(true)) {
                logWarn_ACU('[正文优化] 同步 Swipe/归档状态保存期间聊天已切换，操作未在原聊天完成。');
                return false;
            }
        }
        return true;
    }

    if (!isOperationChatCurrent(false)) {
        logWarn_ACU('[正文优化] 降级写回前聊天已切换，已取消写入与保存。');
        return false;
    }

    // 降级方案：直接更新聊天数组并同步 swipes 与归档，保存失败则完整回滚
    msg.mes = newContent;
    if (hadMessage) msg.message = newContent;
    msg.extra = nextExtra;
    if (hasSwipeSlot) {
        msg.swipes[swipeId] = newContent;
    }
    const rollbackSwipe = reconcileBodyEditSwipeState(chat);
    try {
        await saveChatToHost_ACU();
    } catch (saveError) {
        if (isOperationChatCurrent(true)) {
            rollbackSwipe?.();
            restoreMessageFields(msg);
        } else {
            logWarn_ACU('[正文优化] 降级写回保存失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', saveError);
        }
        throw saveError;
    }
    if (!isOperationChatCurrent(true)) {
        logWarn_ACU('[正文优化] 降级写回保存期间聊天已切换，已跳过刷新当前聊天消息块。');
        return false;
    }
    if (typeof refreshMessageBlock_ACU === 'function') {
        await refreshMessageBlock_ACU(messageIndex);
    } else {
        await emitMessageUpdated_ACU(messageIndex);
    }
    if (!isOperationChatCurrent(true)) {
        return false;
    }
    return true;
}

/**
 * 替换聊天消息内容（正文优化/重写核心写回逻辑）
 * 从 presentation/components/optimization-ui/optimization-ui-exec.ts 搬迁并扩展多版本原地切换支持
 */
export async function replaceChatMessage_ACU(messageIndex: number, newContent: string, options: any = {}) {
    try {
        logDebug_ACU(`[正文优化] replaceChatMessage_ACU 开始执行, messageIndex=${messageIndex}, newContent长度=${newContent?.length || 0}`);

        if (options?.expectedTarget) {
            const check = verifyManualReplaceTargetSnapshot_ACU(options.expectedTarget);
            if (!check.valid) {
                logWarn_ACU(`[正文优化] 写回前身份校验失败 (${check.code}): ${check.error}`);
                return false;
            }
        }

        const chat = getChatArray_ACU();
        if (!chat || !chat[messageIndex]) {
            logError_ACU('[正文优化] 消息不存在, chat存在=', !!chat, 'messageIndex=', messageIndex);
            throw new Error('消息不存在');
        }

        const msg = chat[messageIndex];
        const oldContent = getMessageBodyText_ACU(msg);
        logDebug_ACU(`[正文优化] 原内容长度: ${oldContent.length}, 新内容长度: ${newContent?.length || 0}`);

        const baseOriginal = typeof options.originalContent === 'string' && options.originalContent.length > 0
            ? options.originalContent
            : (resolveContentReplaceBase_ACU(messageIndex) ?? oldContent);

        const now = Date.now();
        const swipeKey = String(getMessageSwipeIndex_ACU(msg));
        const extra = cloneExtraForWrite_ACU(msg.extra);

        // 兼容旧字段：未手改时保留最初原稿，手改重置基准时同步更新
        if (!extra._acu_original_content || baseOriginal !== extra._acu_original_content) {
            extra._acu_original_content = baseOriginal;
            logDebug_ACU(`[正文优化] 保存原始内容到 extra._acu_original_content，长度: ${baseOriginal.length}`);
        }
        extra._acu_last_optimized_at = now;
        extra._acu_last_optimized_message_id = msg.message_id;

        const existingRevisions = isPlainRecord_ACU(extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU])
            ? { ...extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU] }
            : {};
        const mode: ContentReplaceMode_ACU = options.mode === 'rewrite' ? 'rewrite' : 'replace';
        const feedback = typeof options.feedback === 'string' ? options.feedback.trim() : '';
        const summary = typeof options.summary === 'string' ? options.summary.trim() : '';

        existingRevisions[swipeKey] = {
            version: 1,
            originalContent: baseOriginal,
            optimizedContent: newContent,
            activeVersion: 'optimized',
            mode,
            ...(feedback ? { feedback } : {}),
            ...(summary ? { summary } : {}),
            updatedAt: now,
        } satisfies ContentReplaceRevisionSlot_ACU;
        extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU] = existingRevisions;

        const applied = await applyMessageTextAndExtraToHost_ACU(messageIndex, newContent, extra, oldContent);
        if (!applied) {
            return false;
        }

        setLastOptimizationBase_ACU({
            messageIndex,
            messageId: msg.message_id,
            baseContent: baseOriginal || oldContent || '',
        });

        logDebug_ACU(`[正文优化] 消息 ${messageIndex} 已更新完成`);
        return true;

    } catch (error) {
        logError_ACU('[正文优化] 替换消息失败:', error);
        return false;
    }
}

/**
 * 获取消息的原始内容（用于重新优化）
 * 从 presentation/components/optimization-ui/optimization-ui-exec.ts 搬迁
 */
export function getOriginalContent_ACU(messageIndex: number) {
    const chat = getChatArray_ACU();
    const msg = chat?.[messageIndex];
    if (msg) {
        const slot = readRevisionSlotForMessage_ACU(msg);
        if (slot) {
            const currentText = getMessageBodyText_ACU(msg);
            if (currentText === slot.optimizedContent || currentText === slot.originalContent) {
                return slot.originalContent;
            }
            return currentText;
        }
    }

    const cachedBase = getLastOptimizationBase_ACU();
    if (cachedBase?.baseContent) {
        if (cachedBase.messageId != null && Array.isArray(chat)) {
            const matchedIndex = chat.findIndex(item => item && !item.is_user && item.message_id === cachedBase.messageId);
            if (matchedIndex === messageIndex) {
                return cachedBase.baseContent;
            }
        }
        if (cachedBase.messageIndex === messageIndex) {
            return cachedBase.baseContent;
        }
    }

    if (!msg) {
        return null;
    }
    const extra = msg.extra || {};
    return extra._acu_original_content || null;
}

/**
 * 查询目标楼层（默认最新 AI 楼层）的正文替换与原稿版本状态
 */
export function getContentReplaceMessageState_ACU(requestedIndex?: number): ContentReplaceMessageState_ACU {
    const isRunning = isContentOptimizationRunning_ACU();
    const messageIndex = resolveTargetContentReplaceMessageIndex_ACU(requestedIndex);
    const chat = getChatArray_ACU();
    const msg = messageIndex >= 0 ? chat?.[messageIndex] : null;

    if (!msg) {
        return {
            hasTarget: false,
            messageIndex: -1,
            messageId: null,
            swipeId: 0,
            isRunning,
            hasRevision: false,
            isManuallyEdited: false,
            activeVersion: null,
            canSwitchOriginal: false,
            canSwitchOptimized: false,
            mode: null,
            lastFeedback: '',
            summary: '',
            updatedAt: null,
        };
    }

    const swipeId = getMessageSwipeIndex_ACU(msg);
    const currentText = getMessageBodyText_ACU(msg);
    const slot = readRevisionSlotForMessage_ACU(msg);

    if (!slot || slot.originalContent === slot.optimizedContent) {
        return {
            hasTarget: Boolean(currentText.trim()),
            messageIndex,
            messageId: msg.message_id ?? null,
            swipeId,
            isRunning,
            hasRevision: false,
            isManuallyEdited: false,
            activeVersion: null,
            canSwitchOriginal: false,
            canSwitchOptimized: false,
            mode: null,
            lastFeedback: '',
            summary: '',
            updatedAt: null,
        };
    }

    const matchesOriginal = currentText === slot.originalContent;
    const matchesOptimized = currentText === slot.optimizedContent;
    const isManuallyEdited = !matchesOriginal && !matchesOptimized;
    const activeVersion: 'original' | 'optimized' | null = isManuallyEdited
        ? null
        : (matchesOriginal ? 'original' : 'optimized');

    return {
        hasTarget: Boolean(currentText.trim()),
        messageIndex,
        messageId: msg.message_id ?? null,
        swipeId,
        isRunning,
        hasRevision: !isManuallyEdited,
        isManuallyEdited,
        activeVersion,
        canSwitchOriginal: !isRunning && !isManuallyEdited && activeVersion === 'optimized',
        canSwitchOptimized: !isRunning && !isManuallyEdited && activeVersion === 'original',
        mode: slot.mode,
        lastFeedback: slot.feedback || '',
        summary: slot.summary || '',
        updatedAt: slot.updatedAt || null,
    };
}

/**
 * 在消息内部无损切换「原稿」与「替换/重写版」（不新增原生 Swipe，透传 previousBody 同步原生 Swipe 表格归档）
 */
export async function switchContentReplaceVersion_ACU(
    target: 'toggle' | 'original' | 'optimized' = 'toggle',
    requestedIndex?: number,
): Promise<{
    success: boolean;
    messageIndex: number;
    activeVersion: 'original' | 'optimized' | null;
    error?: string;
}> {
    if (isContentOptimizationRunning_ACU()) {
        return { success: false, messageIndex: -1, activeVersion: null, error: '正在执行正文替换，请等待完成后再切换版本。' };
    }

    const messageIndex = resolveTargetContentReplaceMessageIndex_ACU(requestedIndex);
    const chat = getChatArray_ACU();
    const msg = messageIndex >= 0 ? chat?.[messageIndex] : null;
    if (!msg) {
        return { success: false, messageIndex: -1, activeVersion: null, error: '未找到可切换版本的 AI 回复。' };
    }

    const slot = readRevisionSlotForMessage_ACU(msg);
    if (!slot || slot.originalContent === slot.optimizedContent) {
        return { success: false, messageIndex, activeVersion: null, error: '当前回复尚未生成可切换的替换版本。' };
    }

    const currentText = getMessageBodyText_ACU(msg);
    if (currentText !== slot.originalContent && currentText !== slot.optimizedContent) {
        return {
            success: false,
            messageIndex,
            activeVersion: null,
            error: '当前回复已被手动编辑，为防止覆盖手改内容已停止自动切换版本。',
        };
    }

    const currentVersion: 'original' | 'optimized' = currentText === slot.originalContent ? 'original' : 'optimized';
    const nextVersion: 'original' | 'optimized' = target === 'toggle'
        ? (currentVersion === 'original' ? 'optimized' : 'original')
        : (target === 'original' ? 'original' : 'optimized');

    const nextContent = nextVersion === 'original' ? slot.originalContent : slot.optimizedContent;
    if (currentVersion === nextVersion && currentText === nextContent) {
        return { success: true, messageIndex, activeVersion: nextVersion };
    }

    const swipeKey = String(getMessageSwipeIndex_ACU(msg));
    const extra = cloneExtraForWrite_ACU(msg.extra);
    const existingRevisions = isPlainRecord_ACU(extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU])
        ? { ...extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU] }
        : {};
    existingRevisions[swipeKey] = {
        ...slot,
        activeVersion: nextVersion,
    };
    extra[CONTENT_REPLACE_REVISIONS_FIELD_ACU] = existingRevisions;

    try {
        // 必须透传 previousBody（currentText），触发 planNativeSwipeStateReconcileForBodyEdit_ACU 同步原生 Swipe 表格归档
        const ok = await applyMessageTextAndExtraToHost_ACU(messageIndex, nextContent, extra, currentText);
        if (!ok) {
            return { success: false, messageIndex, activeVersion: currentVersion, error: '写回聊天消息失败。' };
        }
        return { success: true, messageIndex, activeVersion: nextVersion };
    } catch (error: any) {
        logError_ACU('[正文优化] 切换原稿/替换版本保存失败:', error);
        return {
            success: false,
            messageIndex,
            activeVersion: currentVersion,
            error: error?.message || '写回聊天消息失败。',
        };
    }
}

/**
 * 手动对指定（默认最新）AI 回复执行正文替换或全文重写（不依赖 autoOptimize / enabled 自动门控）
 */
export async function runManualContentReplace_ACU(
    options: RunManualContentReplaceOptions_ACU = {},
): Promise<RunManualContentReplaceResult_ACU> {
    const config = settings_ACU.contentOptimizationSettings || {};
    const mode: ContentReplaceMode_ACU = options.mode === 'rewrite' || (options.mode !== 'replace' && config.rewriteMode === 'rewrite')
        ? 'rewrite'
        : 'replace';

    if (isContentOptimizationRunning_ACU()) {
        return {
            success: false,
            applied: false,
            code: 'already_running',
            messageIndex: -1,
            mode,
            activeVersion: null,
            error: '当前已有正文替换任务正在运行，请稍候或先取消当前任务。',
        };
    }

    const messageIndex = resolveTargetContentReplaceMessageIndex_ACU(options.messageIndex);
    const chat = getChatArray_ACU();
    const msg = messageIndex >= 0 ? chat?.[messageIndex] : null;
    if (!msg) {
        return {
            success: false,
            applied: false,
            code: 'target_missing',
            messageIndex: -1,
            mode,
            activeVersion: null,
            error: '未找到可处理的 AI 回复。',
        };
    }

    // 入口捕获三重异步校验身份快照（聊天身份、目标消息对象/ID、swipe_id、初始正文与指纹）
    const targetSnapshot = captureManualReplaceTargetSnapshot_ACU(chat, messageIndex, msg);

    const resolvedBase = resolveContentReplaceBase_ACU(messageIndex) ?? targetSnapshot.initialBody;
    const baseContent = resolvedBase.trim() ? resolvedBase : '';
    if (!baseContent.trim() || baseContent.trim() === '...') {
        return {
            success: false,
            applied: false,
            code: 'empty_body',
            messageIndex,
            mode,
            activeVersion: null,
            error: '目标回复正文为空，无法执行替换或重写。',
        };
    }

    let userMessage = '';
    for (let i = messageIndex - 1; i >= 0; i--) {
        if (chat[i] && chat[i].is_user) {
            userMessage = String(chat[i].mes ?? '');
            break;
        }
    }

    const feedback = typeof options.feedback === 'string' ? options.feedback.trim() : '';
    const apiPreset = typeof options.apiPreset === 'string' ? options.apiPreset : undefined;
    const totalLoops = mode === 'rewrite' ? 1 : Math.max(1, Number(config.loopCount || 1));

    const readSafeActiveVersion = (): 'original' | 'optimized' | null => {
        const check = verifyManualReplaceTargetSnapshot_ACU(targetSnapshot);
        return check.valid ? getContentReplaceMessageState_ACU(messageIndex).activeVersion : null;
    };

    const makeStaleResult = (code: string, error: string): RunManualContentReplaceResult_ACU => ({
        success: false,
        applied: false,
        stale: true,
        code,
        messageIndex,
        mode,
        activeVersion: null,
        error,
    });

    // 并发锁覆盖 runManualContentReplace_ACU 完整生命周期（含 LLM 等待、onConfirm 弹窗确认与最终写回）
    _beginContentOptimizationRun_ACU?.();
    _set_contentOptimizationAbortRequested_ACU(false);
    options.onProgress?.('start', mode === 'rewrite' ? '正在重写正文...' : '正在优化正文...');
    try {
        let workingContent = baseContent;
        let finalOptimizedContent = baseContent;
        let totalOptimizations: any[] = [];
        let lastSummary = '';

        for (let loop = 1; loop <= totalLoops; loop++) {
            const result = await performContentOptimization_ACU(workingContent, {
                currentLoop: loop,
                userMessage,
                feedback,
                mode,
                apiPreset,
            });

            if (contentOptimizationAbortRequested_ACU || (result as any)?.cancelled) {
                return {
                    success: false,
                    applied: false,
                    cancelled: true,
                    code: 'cancelled',
                    messageIndex,
                    mode,
                    activeVersion: readSafeActiveVersion(),
                    error: (result as any)?.error || '用户已终止正文替换。',
                };
            }

            // 校验点 1：LLM 返回后校验聊天身份、目标消息、swipe_id 与正文未被修改
            const afterLlmCheck = verifyManualReplaceTargetSnapshot_ACU(targetSnapshot);
            if (!afterLlmCheck.valid) {
                logWarn_ACU(`[正文优化] LLM 返回后身份校验失败 (${afterLlmCheck.code}): ${afterLlmCheck.error}`);
                return makeStaleResult(afterLlmCheck.code || 'target_stale', afterLlmCheck.error || '目标状态已变化，已中止写回。');
            }

            if (!result.success) {
                if (loop === 1) {
                    return {
                        success: false,
                        applied: false,
                        messageIndex,
                        mode,
                        activeVersion: readSafeActiveVersion(),
                        error: result.error || '正文替换失败。',
                    };
                }
                break;
            }

            if (!Array.isArray(result.optimizations) || result.optimizations.length === 0) {
                break;
            }

            totalOptimizations = totalOptimizations.concat(result.optimizations);
            finalOptimizedContent = String(result.optimizedContent ?? workingContent);
            workingContent = finalOptimizedContent;
            if (result.summary) lastSummary = result.summary;
        }

        if (totalOptimizations.length === 0 || finalOptimizedContent === baseContent) {
            return {
                success: true,
                applied: false,
                messageIndex,
                mode,
                activeVersion: readSafeActiveVersion(),
                originalContent: baseContent,
                optimizedContent: baseContent,
                summary: lastSummary || '原文无需修改',
                changeCount: 0,
            };
        }

        const summary = lastSummary || (mode === 'rewrite' ? '已完成全文重写' : `共 ${totalOptimizations.length} 处替换改进`);
        if (typeof options.onConfirm === 'function') {
            const accepted = await options.onConfirm({
                messageIndex,
                mode,
                originalContent: baseContent,
                optimizedContent: finalOptimizedContent,
                optimizations: totalOptimizations,
                summary,
            });
            if (contentOptimizationAbortRequested_ACU) {
                return {
                    success: false,
                    applied: false,
                    cancelled: true,
                    code: 'cancelled',
                    messageIndex,
                    mode,
                    activeVersion: readSafeActiveVersion(),
                    error: '用户已终止正文替换。',
                };
            }
            if (!accepted) {
                return {
                    success: true,
                    applied: false,
                    messageIndex,
                    mode,
                    activeVersion: readSafeActiveVersion(),
                    originalContent: baseContent,
                    optimizedContent: finalOptimizedContent,
                    summary,
                    changeCount: totalOptimizations.length,
                };
            }
            // 校验点 2：onConfirm 弹窗返回后校验聊天身份、目标消息、swipe_id 与正文未被修改
            const afterConfirmCheck = verifyManualReplaceTargetSnapshot_ACU(targetSnapshot);
            if (!afterConfirmCheck.valid) {
                logWarn_ACU(`[正文优化] onConfirm 返回后身份校验失败 (${afterConfirmCheck.code}): ${afterConfirmCheck.error}`);
                return makeStaleResult(afterConfirmCheck.code || 'target_stale', afterConfirmCheck.error || '目标状态已变化，已中止写回。');
            }
        }

        // 校验点 3：最终写回前再次校验身份，同时透传 expectedTarget 供 replaceChatMessage_ACU 写前复核
        const beforeWriteCheck = verifyManualReplaceTargetSnapshot_ACU(targetSnapshot);
        if (!beforeWriteCheck.valid) {
            logWarn_ACU(`[正文优化] 写回前身份校验失败 (${beforeWriteCheck.code}): ${beforeWriteCheck.error}`);
            return makeStaleResult(beforeWriteCheck.code || 'target_stale', beforeWriteCheck.error || '目标状态已变化，已中止写回。');
        }

        const saved = await replaceChatMessage_ACU(messageIndex, finalOptimizedContent, {
            originalContent: baseContent,
            mode,
            feedback,
            summary,
            expectedTarget: targetSnapshot,
        });
        if (!saved) {
            const postFailCheck = verifyManualReplaceTargetSnapshot_ACU(targetSnapshot);
            if (!postFailCheck.valid) {
                return makeStaleResult(postFailCheck.code || 'target_stale', postFailCheck.error || '目标状态已变化，已中止写回。');
            }
            return {
                success: false,
                applied: false,
                code: 'write_failed',
                messageIndex,
                mode,
                activeVersion: readSafeActiveVersion(),
                error: '写回聊天消息失败。',
            };
        }

        return {
            success: true,
            applied: true,
            messageIndex,
            mode,
            activeVersion: 'optimized',
            originalContent: baseContent,
            optimizedContent: finalOptimizedContent,
            optimizations: totalOptimizations,
            summary,
            changeCount: totalOptimizations.length,
        };
    } catch (error: any) {
        const aborted = contentOptimizationAbortRequested_ACU || error?.name === 'AbortError' || error?.message === '用户终止正文优化';
        return {
            success: false,
            applied: false,
            ...(aborted ? { cancelled: true, code: 'cancelled' } : {}),
            messageIndex,
            mode,
            activeVersion: readSafeActiveVersion(),
            error: aborted ? '用户已终止正文替换。' : (error?.message || '正文替换执行异常。'),
        };
    } finally {
        try {
            options.onProgress?.('end');
        } finally {
            _set_contentOptimizationAbortRequested_ACU(false);
            _endContentOptimizationRun_ACU?.();
        }
    }
}

/**
 * 保存当前表格数据到聊天记录
 * 从 presentation/triggers/update-process.ts 搬迁
 */
export async function saveCurrentDataForTable_ACU(sheetKey: string) {
    try {
        if (!currentJsonTableData_ACU || !currentJsonTableData_ACU[sheetKey]) {
            logWarn_ACU('saveCurrentDataForTable_ACU: No data to save.');
            return;
        }

        const chat = getChatArray_ACU();
        if (!chat || chat.length === 0) {
            logWarn_ACU('saveCurrentDataForTable_ACU: No chat history.');
            return;
        }

        const sheet = currentJsonTableData_ACU[sheetKey];
        const history = resolveTableHistoryStateFromChat_ACU(chat, {
            sheetKey,
            isSummaryTable: isSummaryOrOutlineTable_ACU(sheet.name),
            isolationKey: getCurrentIsolationKey_ACU(),
            settings: settings_ACU,
        });
        const fallbackLatestAiIndex = getLatestAiMessageIndexFromChat_ACU(chat);
        const targetMessageIndex = history.latestDataMessageIndex !== -1
            ? history.latestDataMessageIndex
            : fallbackLatestAiIndex;

        if (targetMessageIndex === -1) {
            logWarn_ACU('saveCurrentDataForTable_ACU: No AI message available for persistence.');
            return;
        }

        const commitResult = await runTableUpdateCommit_ACU<void>({
            source: 'system',
            reason: 'saveCurrentDataForTable',
            isolationKey: getCurrentIsolationKey_ACU(),
            writeSet: [{ kind: 'sheet', sheetKey }],
            revisionWriteSet: [{ kind: 'sheet', sheetKey }],
            initialData: currentJsonTableData_ACU,
            targetMessageIndex,
            targetSheetKeys: [sheetKey],
            updateGroupKeys: null,
            trackingSheetKeys: [sheetKey],
            trackAsUpdate: history.latestDataMessageIndex === -1,
            operations: [{ kind: 'sheet_replace', sheetKey, sheet: (currentJsonTableData_ACU as any)[sheetKey], reason: 'system' }],
        }, () => ({
            success: true,
            tableData: currentJsonTableData_ACU as any,
        }));
        if (!commitResult.success) {
            logError_ACU(`saveCurrentDataForTable_ACU: commit failed: ${commitResult.error || 'unknown error'}`);
        }
    } catch (e) {
        logError_ACU('saveCurrentDataForTable_ACU failed:', e);
    }
}

/**
 * 清理超出保留层数的旧本地数据（表格数据 + 剧情推进数据）
 * 从 presentation/triggers/settings-ui-sync/settings-ui-config.ts 搬迁
 * 
 * 按 AI 楼层计数，用户可见语义保留最近 N 个 AI 楼层；额外等待 20 个 AI 楼层缓冲后滚动边界 checkpoint。
 * 仅保护聊天第一层的"空白指导表"（TavernDB_ACU_InternalSheetGuide），不保护整层本地数据。
 */
async function purgeOldLayerDataCore_ACU(operationScope?: ChatOperationScopeSnapshot_ACU) {
    const retainCount = settings_ACU.retainRecentLayers || 0;
    if (retainCount <= 0) {
        logDebug_ACU('[数据清理] retainRecentLayers 为 0 或未设置，跳过清理。');
        return;
    }

    const chat = getChatArray_ACU();
    if (!chat || !Array.isArray(chat) || chat.length === 0) {
        logDebug_ACU('[数据清理] 聊天记录为空，跳过清理。');
        return;
    }
    const effectiveScope = operationScope ?? captureChatOperationScope_ACU(chat, getCurrentIsolationKey_ACU());
    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
        logDebug_ACU('[数据清理] 等待事务锁期间聊天已切换，跳过清理。');
        return;
    }

    const boundary = resolveRetainedCheckpointBoundary_ACU(chat, retainCount);
    if (!boundary.shouldCompact) {
        logDebug_ACU(`[数据清理] AI 楼层总数(${boundary.aiMessageIndices.length}) < 滚动触发层数(${boundary.effectiveRetainCount}=保留${retainCount}+缓冲${RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU})，无需清理。`);
        return;
    }

    const { indicesToPurge, retainedDataIndices, anchorIndex } = boundary;

    if (indicesToPurge.length === 0) {
        logDebug_ACU('[数据清理] 无需清理的楼层。');
        return;
    }

    logDebug_ACU(`[数据清理] 将清理 ${indicesToPurge.length} 层旧消息的本地数据（保留最近 ${retainCount} 个 AI 楼层，缓冲 ${RETAIN_RECENT_CHECKPOINT_BUFFER_LAYERS_ACU} 个 AI 楼层后滚动 checkpoint）...`);

    // ── [V2 边界 checkpoint] 删除旧 frame 前，确保最新保留 AI 窗口首个 AI 楼层有 full checkpoint ──
    const checkpointResult = await ensureV2BoundaryCheckpointForRetainedBufferCore_ACU(chat, boundary, { reason: 'purge', save: true }, 'compaction', effectiveScope);
    if (!checkpointResult.success) {
        logError_ACU('[V2 Compaction] 写入边界 checkpoint 失败，已中止本次清理以避免恢复链断裂:', checkpointResult.error);
        return;
    }
    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
        logWarn_ACU('[数据清理] 边界 checkpoint 保存后聊天已切换，跳过旧楼层清理以避免改动当前聊天。');
        return;
    }

    // ── [兜底快照] 在删除旧楼层之前，迁移冷表数据到边界保留楼层 ──
    const retainedSet = new Set<number>(retainedDataIndices);

    // 确认边界楼层有效。chat[0] 只保护指导表字段，不再整层保护普通本地数据。
    if (anchorIndex !== undefined && anchorIndex >= 0 && chat[anchorIndex]) {
        const dataIsolationEnabled = settings_ACU.dataIsolationEnabled || false;
        const dataIsolationCode = settings_ACU.dataIsolationCode || null;

        // orphanedData: Map<isolationKey, Map<sheetKey, SheetData>>
        const orphanedData = new Map<string, Map<string, any>>();

        // 按索引从小到大遍历待清理楼层（从旧到新，后面的覆盖前面的 → 取最新版本）
        for (const idx of indicesToPurge) {
            const msg = chat[idx];
            if (!msg || msg.is_user) continue;

            const sheetDataMap = collectAllSheetDataFromMessage_ACU(msg, dataIsolationEnabled, dataIsolationCode);
            if (sheetDataMap.size === 0) continue;

            for (const [isoKey, sheetMap] of sheetDataMap) {
                for (const [sheetKey, sheetData] of sheetMap) {
                    // 检查该表是否在任何保留楼层中已有数据
                    if (isSheetRetainedInAnyFloor_ACU(sheetKey, isoKey, retainedSet, chat, dataIsolationEnabled, dataIsolationCode)) {
                        continue; // 已有保留数据，无需兜底
                    }

                    // 记录到 orphanedData（后面的覆盖前面的，实现取最新版本）
                    if (!orphanedData.has(isoKey)) {
                        orphanedData.set(isoKey, new Map<string, any>());
                    }
                    orphanedData.get(isoKey)!.set(sheetKey, sheetData);
                }
            }
        }

        // ── [兜底快照] 不再把 orphaned 数据复制到边界楼层 ──
        // Legacy-V1 表数据不得复制到新消息/边界层（禁止新增/复制 V1 payload）。
        // 任一 isoKey 存在 orphaned Legacy-V1 数据时，fail-closed 中止清理，保留原楼层。
        if (orphanedData.size > 0) {
            for (const [isoKey, sheetMap] of orphanedData) {
                const strategy = resolveTableStorageStrategy_ACU(chat, isoKey, {
                    enabled: settings_ACU.dataIsolationEnabled,
                    code: settings_ACU.dataIsolationCode,
                });
                if (strategy.mode === 'legacy-v1') {
                    logWarn_ACU(`[数据清理] isolationKey=[${isoKey || '无标签'}] 存在 orphaned Legacy-V1 表数据（${sheetMap.size} 张表），`
                        + `不得复制到边界楼层；迁移完成前中止清理，保留原楼层数据。reason=${strategy.reason}`);
                    return;
                }
            }
            logDebug_ACU(`[数据清理] orphaned 表数据（${orphanedData.size} 个隔离标签）均为非 legacy-v1，已跳过 V1 兜底复制，继续清理。`);
        }
    } else {
        logWarn_ACU(`[数据清理] 边界保留楼层索引无效（anchorIndex=${anchorIndex}），跳过兜底快照。`);
    }

    let purgedCount = 0;
    const keysToDelete = [
        'TavernDB_ACU_Data',
        'TavernDB_ACU_SummaryData',
        'TavernDB_ACU_IndependentData',
        'TavernDB_ACU_ModifiedKeys',
        'TavernDB_ACU_UpdateGroupKeys',
        'TavernDB_ACU_IsolatedData',
        'TavernDB_ACU_Identity',
        'qrf_plot',
        '_qrf_plot_round_id',
        'qrf_plot_preset',
        'qrf_plot_tasks'
    ];

    const purgeSnapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
    const purgedFieldDescriptors = new Map<number, Map<string, PropertyDescriptor | undefined>>();
    const vectorGcScopes = new Map<string, SummaryVectorIndexSafeGcScopeHint_ACU>();
    let purgedVectorManifestCount = 0;
    for (const idx of indicesToPurge) {
        const msg = chat[idx];
        if (!msg) continue;
        purgeSnapshots.set(idx, messageFieldSnapshot_ACU(msg));
        purgedFieldDescriptors.set(idx, new Map(keysToDelete.map((key) => [
            key,
            Object.getOwnPropertyDescriptor(msg, key),
        ])));
        purgedVectorManifestCount += collectVectorIndexGcScopesFromMessage_ACU(msg, vectorGcScopes);

        let modified = false;
        for (const key of keysToDelete) {
            if (Object.prototype.hasOwnProperty.call(msg, key)) {
                delete msg[key];
                modified = true;
            }
        }

        if (modified) {
            purgedCount++;
        }
    }

    if (purgedCount > 0) {
        try {
            await saveChatToHostStrict_ACU();
            logDebug_ACU(`[数据清理] 已严格保存 ${purgedCount} 层消息的本地数据清理，已移除 ${purgedVectorManifestCount} 组交火向量索引引用。`);
        } catch (e) {
            if (isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                purgeSnapshots.forEach((snapshot, messageIndex) => {
                    restoreMessageFieldSnapshot_ACU(chat[messageIndex], snapshot);
                    purgedFieldDescriptors.get(messageIndex)?.forEach((descriptor, key) => {
                        if (descriptor) {
                            Object.defineProperty(chat[messageIndex], key, descriptor);
                        } else {
                            delete chat[messageIndex][key];
                        }
                    });
                });
                logError_ACU('[数据清理] 清理后的严格保存失败，已回滚且不执行外置向量 GC:', e);
            } else {
                logError_ACU('[数据清理] 清理后的严格保存失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', e);
            }
            return;
        }
        if (vectorGcScopes.size > 0) {
            if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                logWarn_ACU('[数据清理] 聊天引用已提交，但保存后聊天已切换，延后外置向量 GC 以避免误扫当前聊天。');
                return;
            }
            try {
                const gcResult = await cleanupUnreachableSummaryVectorIndexFiles_ACU({
                    scopeHints: Array.from(vectorGcScopes.values()),
                });
                if (gcResult.failedDeletes.length > 0) {
                    logWarn_ACU(`[数据清理] 交火向量 GC 有 ${gcResult.failedDeletes.length} 个删除失败；聊天引用已提交，将在后续清理重试。`);
                }
                logDebug_ACU(`[数据清理] 交火向量 GC 完成：deleted=${gcResult.deletedPaths.length}, retained=${gcResult.retainedPaths.length}, manifests=${purgedVectorManifestCount}`);
            } catch (error) {
                // 聊天引用已经 durable，不能为 best-effort GC 回滚已提交的删除。
                logWarn_ACU('[数据清理] 交火向量 GC 执行异常；聊天引用已提交，将在后续清理重试:', error);
            }
        }
    } else {
        logDebug_ACU('[数据清理] 目标楼层中未发现需要清理的数据字段。');
    }
}

export async function purgeOldLayerData_ACU() {
    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, getCurrentIsolationKey_ACU());
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'purgeOldLayerData',
        isolationKey: getCurrentIsolationKey_ACU(),
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            logDebug_ACU('[数据清理] 等待事务锁期间聊天已切换，跳过清理。');
            return;
        }
        return purgeOldLayerDataCore_ACU(operationScope);
    });
}

/**
 * 检查指定表是否在任何保留楼层中存在数据。
 * 同时检查新版 IsolatedData 路径和旧版兼容路径。
 */
function isSheetRetainedInAnyFloor_ACU(
    sheetKey: string,
    isolationKey: string,
    retainedSet: Set<number>,
    chat: any[],
    dataIsolationEnabled: boolean,
    dataIsolationCode: string | null,
): boolean {
    for (const idx of retainedSet) {
        const msg = chat[idx];
        if (!msg || msg.is_user) continue;

        // 新版 IsolatedData 路径
        const tagData = readIsolatedTagData_ACU(msg, isolationKey);
        if (tagData?.independentData?.[sheetKey]) {
            return true;
        }

        // 旧版兼容路径：仅当 isolationKey 与当前隔离配置匹配时检查
        if (!dataIsolationEnabled) {
            // 无隔离模式：检查旧版字段中是否存在
            const legacyIdentity = msg?.TavernDB_ACU_Identity;
            if (!legacyIdentity && (msg?.TavernDB_ACU_IndependentData?.[sheetKey] || msg?.TavernDB_ACU_Data?.[sheetKey] || msg?.TavernDB_ACU_SummaryData?.[sheetKey])) {
                return true;
            }
        } else {
            // 隔离模式：检查 identity 是否匹配
            if (msg?.TavernDB_ACU_Identity === dataIsolationCode) {
                if (msg?.TavernDB_ACU_IndependentData?.[sheetKey] || msg?.TavernDB_ACU_Data?.[sheetKey] || msg?.TavernDB_ACU_SummaryData?.[sheetKey]) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * 从消息中收集所有表数据（新版 IsolatedData + 旧版兼容路径）。
 * 返回按 isolationKey 分组的 Map。
 *
 * @param msg 聊天消息对象
 * @param dataIsolationEnabled 当前隔离配置
 * @param dataIsolationCode 当前隔离码
 * @returns Map<isolationKey, Map<sheetKey, Sheet_ACU>>
 */
function collectAllSheetDataFromMessage_ACU(
    msg: any,
    dataIsolationEnabled: boolean,
    dataIsolationCode: string | null,
): Map<string, Map<string, any>> {
    const result = new Map<string, Map<string, any>>();

    // 新版 IsolatedData 路径：遍历所有 isolationKey
    const isolatedData = msg?.TavernDB_ACU_IsolatedData;
    if (isolatedData && typeof isolatedData === 'object' && !Array.isArray(isolatedData)) {
        for (const [isoKey, tagData] of Object.entries(isolatedData) as [string, any][]) {
            const independentData = tagData?.independentData;
            if (!independentData || typeof independentData !== 'object') continue;
            const sheetMap = new Map<string, any>();
            for (const [sheetKey, sheetData] of Object.entries(independentData)) {
                if (sheetKey.startsWith('sheet_') && sheetData && typeof sheetData === 'object') {
                    sheetMap.set(sheetKey, sheetData);
                }
            }
            if (sheetMap.size > 0) {
                result.set(isoKey, sheetMap);
            }
        }
    }

    // 旧版兼容路径：归入对应的 isolationKey
    const legacyIsoKey = dataIsolationEnabled ? (dataIsolationCode || '') : '';
    // 判断该消息的旧版数据是否属于当前隔离上下文
    const msgLegacyIdentity = msg?.TavernDB_ACU_Identity;
    let legacyBelongsHere = false;
    if (!dataIsolationEnabled) {
        legacyBelongsHere = !msgLegacyIdentity;
    } else {
        legacyBelongsHere = msgLegacyIdentity === dataIsolationCode;
    }

    if (legacyBelongsHere) {
        const legacySheets = new Map<string, any>();

        const legacyIndependent = msg?.TavernDB_ACU_IndependentData;
        if (legacyIndependent && typeof legacyIndependent === 'object') {
            for (const [sheetKey, sheetData] of Object.entries(legacyIndependent)) {
                if (sheetKey.startsWith('sheet_') && sheetData && typeof sheetData === 'object') {
                    legacySheets.set(sheetKey, sheetData);
                }
            }
        }

        const legacyStandard = msg?.TavernDB_ACU_Data;
        if (legacyStandard && typeof legacyStandard === 'object') {
            for (const [sheetKey, sheetData] of Object.entries(legacyStandard)) {
                if (sheetKey.startsWith('sheet_') && sheetData && typeof sheetData === 'object' && !legacySheets.has(sheetKey)) {
                    legacySheets.set(sheetKey, sheetData);
                }
            }
        }

        const legacySummary = msg?.TavernDB_ACU_SummaryData;
        if (legacySummary && typeof legacySummary === 'object') {
            for (const [sheetKey, sheetData] of Object.entries(legacySummary)) {
                if (sheetKey.startsWith('sheet_') && sheetData && typeof sheetData === 'object' && !legacySheets.has(sheetKey)) {
                    legacySheets.set(sheetKey, sheetData);
                }
            }
        }

        if (legacySheets.size > 0) {
            const existing = result.get(legacyIsoKey);
            if (existing) {
                for (const [k, v] of legacySheets) {
                    existing.set(k, v);
                }
            } else {
                result.set(legacyIsoKey, legacySheets);
            }
        }
    }

    return result;
}

/**
 * 清理旧版“表头清单”（TavernDB_ACU_TableHeaderGuide）。
 *
 * 该字段固定挂在 chat[0]，按隔离键分组存储，与 AI 楼层无关，
 * 因此不会被“按楼层遍历 AI 消息”的删除逻辑覆盖到。
 *
 * mode='all' 整个字段删除；mode='current' 只删当前隔离键，
 * 所有隔离键都清空后再删整个字段。
 */
function clearLegacyTableHeaderGuide_ACU(chat: any[], mode: 'current' | 'all', isolationKey: string): boolean {
    const first = Array.isArray(chat) && chat.length > 0 ? chat[0] : null;
    if (!first) return false;
    const raw = first[LEGACY_CHAT_TABLE_HEADER_GUIDE_FIELD_ACU];
    if (raw === undefined || raw === null || raw === '') return false;

    if (mode === 'all') {
        delete first[LEGACY_CHAT_TABLE_HEADER_GUIDE_FIELD_ACU];
        logDebug_ACU('[数据删除] 已清理旧版表头清单（全部隔离标识）。');
        return true;
    }

    let legacyObj: any = null;
    if (typeof raw === 'string') {
        try { legacyObj = JSON.parse(raw); } catch { legacyObj = null; }
    } else {
        legacyObj = raw;
    }
    // 无法解析或不含 tags 分组时不做部分删除，避免误删其他隔离标识的数据。
    if (!legacyObj || typeof legacyObj !== 'object' || Array.isArray(legacyObj)) return false;
    const tags = legacyObj.tags;
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return false;
    if (!Object.prototype.hasOwnProperty.call(tags, isolationKey)) return false;

    delete tags[isolationKey];
    if (Object.keys(tags).length === 0) {
        delete first[LEGACY_CHAT_TABLE_HEADER_GUIDE_FIELD_ACU];
    } else {
        legacyObj.tags = tags;
        first[LEGACY_CHAT_TABLE_HEADER_GUIDE_FIELD_ACU] = typeof raw === 'string'
            ? JSON.stringify(legacyObj)
            : legacyObj;
    }
    logDebug_ACU(`[数据删除] 已清理旧版表头清单（隔离标识: ${isolationKey || '无标签'}）。`);
    return true;
}


export type ManualCatchUpAnchorPreflightResult_ACU =
    | { status: 'ready'; checkpointMessageIndex: number | null }
    | { status: 'repaired'; checkpointMessageIndex: number }
    | { status: 'provisional_bridge_required'; checkpointMessageIndex: number }
    | {
        status: 'blocked';
        error: string;
        /** 保存返回后检测到聊天或隔离标识切换：true 表示仅切隔离标识且前移已保存到原聊天；false 表示保存期间已切聊天、无法确认原聊天是否落盘。 */
        savedBeforeSwitch?: boolean;
        checkpointMessageIndex?: number;
    };

function isSafeHeaderOnlyResetCheckpoint_ACU(frame: any): boolean {
    const checkpoint = frame?.checkpoint;
    if (checkpoint?.kind !== 'full' || !['init', 'migration'].includes(checkpoint.reason)) return false;
    if (!validateCanonicalCheckpoint_ACU(checkpoint).valid) return false;
    // 只允许 header-only：checkpoint 数据不能携带任何真实行数据（除 header 外的数据行）。
    const data = checkpoint.data;
    if (!data || typeof data !== 'object') return false;
    for (const [key, sheetValue] of Object.entries(data)) {
        if (key === 'mate') continue;
        if (!sheetValue || typeof sheetValue !== 'object') return false;
        const content = (sheetValue as any).content;
        if (!Array.isArray(content)) return false;
        // header-only：最多 1 行（header），不允许 seedRows/data 行。
        if (content.length > 1) return false;
    }
    return true;
}

/**
 * 判定 frame 是否携带「不属于自身 checkpoint」的 replay artifact。
 *
 * 判定标准直接复用 persist 层的 frameHasSuffixReplayArtifact_ACU，不在本文件另写
 * 一份：两层若各自实现，会漂移出「persist 认为该 root 可降级、本 preflight 认为
 * blocked」的夹缝，正是本次要修的 F7 同类问题。
 *
 * 与旧实现的差异：旧版把「随根写入、无 timeline 的 per-sheet checkpoint」和
 * 「自有 full checkpoint 下的 headRevision」也算作 artifact。这会让一个仅含
 * header-only init root 的正常 frame 被误判为「携带后缀 artifact」而 blocked
 * （1518），即使它没有任何后续增量。新语义只认真实后缀。
 *
 * 对 1526 / 1551 两个调用点结论不变：那两处只检查非 root 帧，而 1503 已保证
 * 全聊天仅存在一个 full checkpoint，故这些帧必然无自有 full checkpoint，其
 * per-sheet checkpoint 与 headRevision 仍被判为真实后缀。
 */
function hasV2ReplayArtifact_ACU(frame: any): boolean {
    if (!frame || typeof frame !== 'object') return false;
    return frameHasSuffixReplayArtifact_ACU(frame as TableStorageFrameV2_ACU);
}

/**
 * 兼容旧版“全范围删除后仍把 reset checkpoint 留在较晚楼层”的聊天。
 *
 * 只移动通过 canonical 校验的唯一 init/migration checkpoint。checkpoint 之前的 V2
 * artifacts 已被该 checkpoint 忽略；移动时将其完整备份后清空。checkpoint 本身及其后的
 * artifacts 保持原位语义，且移动前后都做严格 replay 指纹比对。任何未知布局、多 checkpoint
 * 或指纹不一致都 fail-closed。调用方必须在发起 AI 请求前调用，避免付出请求成本后才因
 * checkpoint 位于追平范围之后而失败。
 */
export async function ensureManualCatchUpAnchorBeforeTarget_ACU(
    targetMessageIndex: number,
    isolationKey = getCurrentIsolationKey_ACU(),
): Promise<ManualCatchUpAnchorPreflightResult_ACU> {
    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'ensureManualCatchUpAnchorBeforeTarget',
        isolationKey,
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            logDebug_ACU(`[追平锚点预检] blocked：执行前聊天或隔离标识已切换（target=${targetMessageIndex}, isolationKey=[${isolationKey || '无标签'}]）。`);
            return { status: 'blocked', error: '手动追平锚点预检执行前聊天已切换，已取消写入。' };
        }
        const chat = getChatArray_ACU();
        if (!Array.isArray(chat) || chat.length === 0) {
            logDebug_ACU(`[追平锚点预检] blocked：聊天记录为空（target=${targetMessageIndex}, isolationKey=[${isolationKey || '无标签'}]）。`);
            return { status: 'blocked', error: '聊天记录为空，无法验证手动追平锚点。' };
        }
        const aiMessageIndices = chat.map((message, index) => !message?.is_user ? index : -1).filter(index => index >= 0);
        if (!Number.isInteger(targetMessageIndex) || targetMessageIndex < 0 || !chat[targetMessageIndex] || chat[targetMessageIndex].is_user) {
            logDebug_ACU(`[追平锚点预检] blocked：目标楼层无效（target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平目标楼层无效，无法验证 V2 锚点。' };
        }
        const checkpoints = aiMessageIndices.filter(index => {
            const tagData = readIsolatedTagData_ACU(chat[index], isolationKey) as any;
            return isV2TagData_ACU(tagData) && tagData.storageFrame.checkpoint?.kind === 'full';
        });
        if (checkpoints.length === 0) {
            logDebug_ACU(`[追平锚点预检] ready：无 full checkpoint（target=${targetMessageIndex}, aiMessageIndices=${aiMessageIndices.length}）。`);
            return { status: 'ready', checkpointMessageIndex: null };
        }
        const checkpointMessageIndex = checkpoints[checkpoints.length - 1];
        if (checkpointMessageIndex <= targetMessageIndex) {
            logDebug_ACU(`[追平锚点预检] ready：checkpoint 在目标之前（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'ready', checkpointMessageIndex };
        }
        if (checkpoints.length !== 1) {
            logDebug_ACU(`[追平锚点预检] blocked：多 full checkpoint（${checkpoints.length} 个：${checkpoints.join('、')}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平目标早于多个 V2 full checkpoint；无法安全自动重排历史，请先到「数据管理」页导出原始数据帧备份后再排查。' };
        }

        const sourceMessage = chat[checkpointMessageIndex];
        const sourceTagData = readIsolatedTagData_ACU(sourceMessage, isolationKey) as any;
        if (!isV2TagData_ACU(sourceTagData)) {
            logDebug_ACU(`[追平锚点预检] blocked：checkpoint 帧不满足 canonical 契约（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平目标早于不满足 canonical 契约的 V2 checkpoint；已在调用 AI 前阻止写入，请先到「数据管理」页导出原始数据帧备份后再排查。' };
        }
        if (!isSafeHeaderOnlyResetCheckpoint_ACU(sourceTagData.storageFrame)) {
            // 含真实行数据 / migration / compaction / fallback provenance 的正式 full checkpoint
            // 不能前移（bounded replay 语义可能被污染）；需要 provisional bridge 在不动原根的
            //前提下从更早楼层建立临时根，追平后再原子汇合回原根。
            logDebug_ACU(`[追平锚点预检] provisional_bridge_required：checkpoint 非 header-only reset（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'provisional_bridge_required', checkpointMessageIndex };
        }
        if (hasV2ReplayArtifact_ACU(sourceTagData.storageFrame)) {
            logDebug_ACU(`[追平锚点预检] blocked：checkpoint 帧携带后缀 artifact（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平目标早于携带后缀 replay artifact 的 V2 checkpoint；请先到「数据管理」页导出原始数据帧备份后再排查。' };
        }

        const unsafeArtifactIndex = aiMessageIndices.find(index => {
            if (index <= checkpointMessageIndex) return false;
            const tagData = readIsolatedTagData_ACU(chat[index], isolationKey) as any;
            if (!isV2TagData_ACU(tagData)) return false;
            return hasV2ReplayArtifact_ACU(tagData.storageFrame);
        });
        if (unsafeArtifactIndex !== undefined) {
            logDebug_ACU(`[追平锚点预检] blocked：checkpoint 之后存在后缀 artifact（artifact=${unsafeArtifactIndex}, checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: `手动追平目标之后存在无法安全重排的 V2 增量 artifact（messageIndex=${unsafeArtifactIndex}）；请先到「数据管理」页导出原始数据帧备份后再排查。` };
        }

        let replayBefore;
        try {
            replayBefore = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
        } catch (error: any) {
            logDebug_ACU(`[追平锚点预检] blocked：移动前 replay 校验异常（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}, error=${error?.message || String(error)}）。`);
            return { status: 'blocked', error: `手动追平锚点移动前 replay 校验失败：${error?.message || String(error)}` };
        }
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            logDebug_ACU(`[追平锚点预检] blocked：移动前 replay 校验期间聊天或隔离标识已切换（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平锚点移动前校验期间聊天已切换，已取消写入。' };
        }
        if (!replayBefore || replayBefore.requiresCheckpointConvergence || replayBefore.compatibilityRepairs?.length) {
            logDebug_ACU(`[追平锚点预检] blocked：移动前 replay 依赖兼容修复（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}, convergence=${replayBefore?.requiresCheckpointConvergence}, repairs=${replayBefore?.compatibilityRepairs?.length || 0}）。`);
            return { status: 'blocked', error: '手动追平锚点移动前 V2 replay 仍依赖兼容修复；请先到「数据管理」页导出原始数据帧备份后再排查。' };
        }

        const anchorMessageIndex = aiMessageIndices[0];
        const anchorMessage = chat[anchorMessageIndex];
        const discardedPrefixFrames = aiMessageIndices
            .filter(index => index < checkpointMessageIndex)
            .flatMap(index => {
                const tagData = readIsolatedTagData_ACU(chat[index], isolationKey) as any;
                return isV2TagData_ACU(tagData) && hasV2ReplayArtifact_ACU(tagData.storageFrame)
                    ? [{ messageIndex: index, storageFrame: JSON.parse(JSON.stringify(tagData.storageFrame)) }]
                    : [];
            });
        const candidateChat = JSON.parse(JSON.stringify(chat));
        const candidateSource = candidateChat[checkpointMessageIndex];
        const candidateAnchor = candidateChat[anchorMessageIndex];
        const candidateSourceContainer = readIsolatedDataContainer_ACU(candidateSource) || {};
        delete candidateSourceContainer[isolationKey];
        if (Object.keys(candidateSourceContainer).length === 0) delete candidateSource.TavernDB_ACU_IsolatedData;
        else candidateSource.TavernDB_ACU_IsolatedData = candidateSourceContainer;
        for (const prefix of discardedPrefixFrames) {
            const candidateTagData = readIsolatedTagData_ACU(candidateChat[prefix.messageIndex], isolationKey) as any;
            if (isV2TagData_ACU(candidateTagData)) {
                candidateTagData.storageFrame = { version: 2, logEntries: [] };
            }
        }
        const candidateAnchorContainer = readIsolatedDataContainer_ACU(candidateAnchor) || {};
        const recoveryBackup: TableV2RecoveryBackup_ACU = {
            version: 1,
            createdAt: Date.now(),
            recoveryKind: 'relocated_checkpoint_discarded_prefix',
            sourceMessageIndex: checkpointMessageIndex,
            storageFrame: JSON.parse(JSON.stringify(sourceTagData.storageFrame)),
            ...(discardedPrefixFrames.length > 0 ? { discardedPrefixFrames } : {}),
        };
        candidateAnchorContainer[isolationKey] = {
            ...JSON.parse(JSON.stringify(sourceTagData)),
            recoveryBackup,
        };
        candidateAnchor.TavernDB_ACU_IsolatedData = candidateAnchorContainer;

        let replayAfter;
        try {
            replayAfter = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
        } catch (error: any) {
            logDebug_ACU(`[追平锚点预检] blocked：移动后候选 replay 校验异常（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}, error=${error?.message || String(error)}）。`);
            return { status: 'blocked', error: `手动追平锚点移动候选 replay 校验失败：${error?.message || String(error)}` };
        }
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            logDebug_ACU(`[追平锚点预检] blocked：锚点前移写入前聊天或隔离标识已切换（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}）。`);
            return { status: 'blocked', error: '手动追平锚点前移写入前聊天已切换，已取消写入。' };
        }
        if (!replayAfter || replayAfter.requiresCheckpointConvergence || replayAfter.compatibilityRepairs?.length
            || getTableDataFingerprint_ACU(replayBefore.data) !== getTableDataFingerprint_ACU(replayAfter.data)) {
            logDebug_ACU(`[追平锚点预检] blocked：锚点移动会改变可见表格状态（checkpoint=${checkpointMessageIndex}, target=${targetMessageIndex}, convergence=${replayAfter?.requiresCheckpointConvergence}, repairs=${replayAfter?.compatibilityRepairs?.length || 0}, fingerprintSame=${replayBefore && replayAfter ? getTableDataFingerprint_ACU(replayBefore.data) === getTableDataFingerprint_ACU(replayAfter.data) : 'n/a'}）。`);
            return { status: 'blocked', error: '手动追平锚点移动会改变当前可见表格状态，已拒绝写入；请先到「数据管理」页导出原始数据帧备份后再排查。' };
        }
        logDebug_ACU(`[追平锚点预检] repaired：锚点前移 checkpoint=${checkpointMessageIndex} → ${anchorMessageIndex}（target=${targetMessageIndex}, discardedPrefix=${discardedPrefixFrames.length}）。`);

        const affectedMessages = [...new Set([anchorMessageIndex, checkpointMessageIndex, ...discardedPrefixFrames.map(item => item.messageIndex)])].map(index => ({
            messageIndex: index,
            message: chat[index],
            hadIsolatedData: Object.prototype.hasOwnProperty.call(chat[index], 'TavernDB_ACU_IsolatedData'),
            isolatedData: chat[index].TavernDB_ACU_IsolatedData,
            hadIdentity: Object.prototype.hasOwnProperty.call(chat[index], 'TavernDB_ACU_Identity'),
            identity: chat[index].TavernDB_ACU_Identity,
        }));
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
            beforeChat: chat,
            afterChat: candidateChat,
            isolationKey,
            policy: 'invalidate_only',
            targetIndex: anchorMessageIndex,
        });
        let rollbackSwipePatches: (() => void) | null = null;
        try {
            if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
                return { status: 'blocked', error: '手动追平锚点前移保存前聊天已切换，已取消保存。' };
            }
            for (const { messageIndex } of affectedMessages) {
                chat[messageIndex].TavernDB_ACU_IsolatedData = candidateChat[messageIndex].TavernDB_ACU_IsolatedData;
            }
            rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
            writeMessageIdentity_ACU(anchorMessage, { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode });
            await saveChatToHostStrict_ACU();
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(initialChat, operationScope);
            if (stillCurrentChat) {
                rollbackSwipePatches?.();
                for (const state of affectedMessages) {
                    if (state.hadIsolatedData) state.message.TavernDB_ACU_IsolatedData = state.isolatedData;
                    else delete state.message.TavernDB_ACU_IsolatedData;
                    if (state.hadIdentity) state.message.TavernDB_ACU_Identity = state.identity;
                    else delete state.message.TavernDB_ACU_Identity;
                }
            }
            return {
                status: 'blocked',
                error: stillCurrentChat
                    ? `手动追平 reset checkpoint 前移保存失败：${error?.message || String(error)}`
                    : `手动追平 reset checkpoint 前移保存失败，且期间聊天已切换，未改动当前聊天内存：${error?.message || String(error)}`,
            };
        }
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            if (isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
                return {
                    status: 'blocked',
                    savedBeforeSwitch: true,
                    checkpointMessageIndex: anchorMessageIndex,
                    error: `手动追平 reset checkpoint 前移（#${checkpointMessageIndex} → #${anchorMessageIndex}）已保存到原聊天，但保存期间仅切换了隔离标识，已停止后续追平。`,
                };
            }
            return {
                status: 'blocked',
                savedBeforeSwitch: false,
                checkpointMessageIndex: anchorMessageIndex,
                error: '手动追平 reset checkpoint 前移保存期间聊天已切换，无法确认原聊天是否已完成落盘，已停止后续追平且未继续改动当前聊天。',
            };
        }
        logDebug_ACU(`[手动追平] 已将 canonical ${sourceTagData.storageFrame.checkpoint.reason} checkpoint 从 #${checkpointMessageIndex} 前移到 #${anchorMessageIndex}，并备份了 ${discardedPrefixFrames.length} 个已忽略前缀 artifact。`);
        return { status: 'repaired', checkpointMessageIndex: anchorMessageIndex };
    });
}


/**
 * 判定一次删除请求是否覆盖全部 AI 楼层。
 *
 * 这是「是否触发硬清空」的唯一判定真源：服务层编排入口、v2 UI 预判文案、
 * legacy UI 预判文案三处共用，避免各自实现导致语义漂移。
 *
 * 与 deleteLocalDataInChatCoreInner_ACU 内部原有的 isFullRangeDeletion 表达式
 * 完全等价（该处已改为调用本函数），保证「是否清 guide/scope」与
 * 「是否走 purge」永远基于同一判定。
 *
 * @param startFloor 起始 AI 楼层（1-based）；null 表示从第一层开始
 * @param endFloor   终止 AI 楼层（1-based，含）；null 表示到最后一层
 * @param aiMessageCount 当前聊天的 AI 楼层总数
 */
export function isFullRangeDeletionRequest_ACU(
    startFloor: number | null,
    endFloor: number | null,
    aiMessageCount: number
): boolean {
    return (startFloor === null || startFloor <= 1)
        && (endFloor === null || endFloor >= aiMessageCount);
}

/** 统计当前聊天的 AI 楼层总数（与 deleteLocalDataInChatCoreInner_ACU 的口径一致）。 */
export function countAiMessages_ACU(chat: any[] | null | undefined): number {
    return Array.isArray(chat) ? chat.filter((msg: any) => !msg?.is_user).length : 0;
}

/**
 * 把 1-based AI 楼层范围换算为聊天数组中的物理消息索引（只含 AI 消息）。
 * startFloor/endFloor 为 null 分别表示从第一层 / 到最后一层；越界自动 clamp。
 * 整楼层删除与按表删除共用此口径，避免两条路径对「第 N 层」的解释漂移。
 */
export function resolveAiMessageIndicesInFloorRange_ACU(
    chat: any[] | null | undefined,
    startFloor: number | null,
    endFloor: number | null,
): number[] {
    if (!Array.isArray(chat) || chat.length === 0) return [];
    const aiMessageIndices = chat
        .map((msg: any, index: number) => (!msg?.is_user) ? index : -1)
        .filter((index: number) => index !== -1);
    if (aiMessageIndices.length === 0) return [];
    const startAiIndex = startFloor ? Math.max(0, startFloor - 1) : 0;
    const endAiIndex = endFloor ? Math.min(aiMessageIndices.length - 1, endFloor - 1) : aiMessageIndices.length - 1;
    return aiMessageIndices.slice(startAiIndex, endAiIndex + 1);
}

/**
 * 删除聊天记录中的本地数据（核心业务逻辑）
 * 从 presentation/triggers/data-admin-ui.ts 的 deleteLocalDataInChat_ACU 中提取
 * 
 * 只负责数据操作（遍历 chat 删除字段 + saveChatToHost），不涉及 UI（toast/status display）。
 * @returns 删除的消息数量
 */
/**
 * 删除聊天记录中的本地数据（核心业务逻辑）
 * 从 presentation/triggers/data-admin-ui.ts 的 deleteLocalDataInChat_ACU 中提取
 * 
 * 只负责数据操作（遍历 chat 删除字段 + saveChatToHost），不涉及 UI（toast/status display）。
 * @returns 删除的消息数量
 */
async function deleteLocalDataInChatCoreInner_ACU(
    mode: 'current' | 'all' = 'current',
    startFloor: number | null = null,
    endFloor: number | null = null
): Promise<number> {
    const chat = getChatArray_ACU();
    if (!chat || chat.length === 0) {
        return 0;
    }

    let deletedCount = 0;
    const targetIdentity = settings_ACU.dataIsolationEnabled ? settings_ACU.dataIsolationCode : null;
    const currentIsolationKey = getCurrentIsolationKey_ACU();

    const aiMessageCount = countAiMessages_ACU(chat);
    if (aiMessageCount === 0) {
        return 0;
    }

    // 要处理的 AI 消息的物理索引（1-based 楼层 → 物理索引）
    const targetIndices = resolveAiMessageIndicesInFloorRange_ACU(chat, startFloor, endFloor);
    const isFullRangeDeletion = isFullRangeDeletionRequest_ACU(startFloor, endFloor, aiMessageCount);

    for (const physicalIndex of targetIndices) {
        const msg = chat[physicalIndex];
        let shouldDelete = false;

        if (mode === 'all') {
            shouldDelete = true;
        } else {
            const isolatedData = readIsolatedDataContainer_ACU(msg);
            if (isolatedData && isolatedData[currentIsolationKey]) {
                shouldDelete = true;
            } else if (settings_ACU.dataIsolationEnabled) {
                if (msg.TavernDB_ACU_Identity === targetIdentity) {
                    shouldDelete = true;
                }
            } else {
                if (msg.TavernDB_ACU_Data || msg.TavernDB_ACU_SummaryData || msg.TavernDB_ACU_IndependentData || isolatedData) {
                    shouldDelete = true;
                }
            }
        }

        if (shouldDelete) {
            let modified = false;

            if (msg.TavernDB_ACU_Data) {
                delete msg.TavernDB_ACU_Data;
                modified = true;
            }
            if (msg.TavernDB_ACU_SummaryData) {
                delete msg.TavernDB_ACU_SummaryData;
                modified = true;
            }
            if (msg.TavernDB_ACU_IndependentData) {
                delete msg.TavernDB_ACU_IndependentData;
                modified = true;
            }
            if (msg.TavernDB_ACU_Identity !== undefined) {
                delete msg.TavernDB_ACU_Identity;
                modified = true;
            }
            // 漏删修复（C 方案步骤 1）：这两个字段在 MESSAGE_TABLE_FIELDS_ACU 权威清单中，
            // 旧路径此前未删。删除后必须回到「从未填表」状态（与 helpers-data-merge.ts:709
            // 的幂等闸门语义一致），因此与 Identity 同级置 modified=true 保证落盘。
            if (msg.TavernDB_ACU_LocalMessageAnchor !== undefined) {
                delete msg.TavernDB_ACU_LocalMessageAnchor;
                modified = true;
            }
            if (msg._acu_local_template_base_state_seeded !== undefined) {
                delete msg._acu_local_template_base_state_seeded;
                modified = true;
            }
            if (msg.TavernDB_ACU_IsolatedData) {
                const isolatedData = readIsolatedDataContainer_ACU(msg);
                if (mode === 'all') {
                    if (isolatedData) {
                        for (const key of Object.keys(isolatedData)) {
                            await deleteVectorIndexManifestFromTagData_ACU(isolatedData[key]);
                        }
                    }
                    delete msg.TavernDB_ACU_IsolatedData;
                    modified = true;
                } else if (isolatedData && isolatedData[currentIsolationKey]) {
                    await deleteVectorIndexManifestFromTagData_ACU(isolatedData[currentIsolationKey]);
                    const nextIsolated = { ...isolatedData };
                    delete nextIsolated[currentIsolationKey];
                    if (Object.keys(nextIsolated).length === 0) {
                        delete msg.TavernDB_ACU_IsolatedData;
                    } else {
                        msg.TavernDB_ACU_IsolatedData = nextIsolated;
                    }
                    modified = true;
                }
            }
            // Swipe 候选归档携带各候选的表格帧，删除本地数据后不得再被切换候选恢复。
            const swipeArchive = msg[NATIVE_SWIPE_TABLE_FIELD_ACU];
            if (swipeArchive !== undefined) {
                if (mode === 'all' || !swipeArchive || typeof swipeArchive !== 'object') {
                    delete msg[NATIVE_SWIPE_TABLE_FIELD_ACU];
                    modified = true;
                } else if (Object.prototype.hasOwnProperty.call(swipeArchive, currentIsolationKey)) {
                    const remaining = { ...swipeArchive };
                    delete remaining[currentIsolationKey];
                    if (Object.keys(remaining).length) msg[NATIVE_SWIPE_TABLE_FIELD_ACU] = remaining;
                    else delete msg[NATIVE_SWIPE_TABLE_FIELD_ACU];
                    modified = true;
                }
            }
            if (msg.TavernDB_ACU_ModifiedKeys) {
                delete msg.TavernDB_ACU_ModifiedKeys;
            }
            if (msg.TavernDB_ACU_UpdateGroupKeys) {
                delete msg.TavernDB_ACU_UpdateGroupKeys;
            }

            if (modified) {
                deletedCount++;
            }
        }
    }

    // 删除本地数据后必须回到「从未填表」状态：不再保留 init header-only 锚点，
    // 也不再向最新楼层写空 frame。保留它们会让 hasV2TableHistoryEvidence_ACU 判定
    // 该会话仍是 V2（storage-strategy-resolver.ts:33），从而走继承路线并读取残留 guide，
    // 这正是「删光数据后切模板报 guideData 写入失败」的成因。
    // sheetKey 由表名拼音确定性派生，重新分配不会造成身份漂移（已与助手确认）。
    //
    // 旧版“表头清单”固定挂在 chat[0]，与楼层范围无关，因此只在删除覆盖完整范围时清理，
    // 避免局部删除误删仍被其他楼层依赖的兼容指导数据。
    if (isFullRangeDeletion && clearLegacyTableHeaderGuide_ACU(chat, mode, currentIsolationKey)) {
        deletedCount++;
    }

    // 4.2 新版 guide 容器 + scope 容器（聊天级配置）随删除一并清空：
    // - guide 容器是图 2 的污染源，必须清；
    // - scope 容器（模板来源/presetName）也清（D-A 决策选 A）：删光后与全新会话完全等价，
    //   模板选择回到 inherit_global（继承全局模板）。
    if (isFullRangeDeletion) {
        const guideBefore = peekChatSheetGuideContainer_ACU(chat);
        const scopeBefore = peekChatScopedConfigContainer_ACU(chat);
        setChatSheetGuideContainer_ACU(chat, null);
        setChatScopedConfigContainer_ACU(chat, null);
        if (guideBefore !== null || scopeBefore !== null) {
            deletedCount++;
        }
    }

    if (deletedCount > 0) {
        await saveChatToHost_ACU();
    }

    return deletedCount;
}

export async function deleteLocalDataInChatCore_ACU(
    mode: 'current' | 'all' = 'current',
    startFloor: number | null = null,
    endFloor: number | null = null
): Promise<number> {
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'deleteLocalDataInChat',
        isolationKey: getCurrentIsolationKey_ACU(),
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, () => deleteLocalDataInChatCoreInner_ACU(mode, startFloor, endFloor));
}

/** 范围感知删除的分派结果。path 决定调用方必须执行哪套收尾。 */
export type ScopedDeletionOutcome_ACU =
    | { path: 'purge'; result: ChatDatabasePurgeResult_ACU }
    /** sheetKeys 存在 = 本次只删了这些表（按表删除），其它表与聊天级 guide/scope 未动。 */
    | { path: 'range'; deletedCount: number; sheetKeys?: string[] }
    | { path: 'aborted'; reason: string };

/**
 * 范围感知的本地数据删除编排入口。
 *
 * 判定规则（唯一真源，见 isFullRangeDeletionRequest_ACU）：
 *   mode === 'all' 且删除范围覆盖全部 AI 楼层 → 硬清空 purgeCurrentChatDatabaseState_ACU；
 *   其余一切情况                              → 范围删除 deleteLocalDataInChatCore_ACU。
 *
 * 【绝不在此包裹事务】purgeCurrentChatDatabaseState_ACU 与
 * deleteLocalDataInChatCore_ACU 各自已用 runTableWriteTransaction_ACU 包裹且
 * maintenanceMode='exclusive'；此处再包一层会造成独占事务嵌套（死锁或断言失败）。
 * 本函数只做「读 chat 算判定 + 分派」，自身不写任何数据。
 *
 * @param expectedPath 可选安全闸门。调用方在弹确认框时已按当时的 AI 楼层数预判过路径；
 *   用户停留期间若聊天新增 AI 楼层，实际判定可能翻转（例如原本只删 1-5 层，
 *   新增第 6 层后仍是 range，但原本 end=5 覆盖全部的场景会变成局部）。
 *   传入预判值后，一旦实际判定与预判不一致即返回 aborted，由调用方提示用户重新确认，
 *   避免「用户以为只删部分，实际被硬清空」这类破坏性误判。
 * @param sheetKeys 可选按表删除：只清除这些表在范围内楼层的数据（full checkpoint /
 *   单表 checkpoint / 过渡根 / 日志增量中属于这些表的部分），其它表、聊天级 guide 与
 *   scope 容器一律不动，且永不触发硬清空（即便范围覆盖全部楼层）。作用于当前隔离键。
 */
export async function deleteLocalDataWithScope_ACU(
    mode: 'current' | 'all' = 'current',
    startFloor: number | null = null,
    endFloor: number | null = null,
    expectedPath?: 'purge' | 'range',
    sheetKeys: string[] | null = null,
): Promise<ScopedDeletionOutcome_ACU> {
    const chat = getChatArray_ACU();
    const normalizedSheetKeys = Array.isArray(sheetKeys)
        ? [...new Set(sheetKeys.filter(key => typeof key === 'string' && key.startsWith('sheet_')))]
        : [];
    if (normalizedSheetKeys.length > 0) {
        if (expectedPath === 'purge') {
            return {
                path: 'aborted',
                reason: '按表删除只会清除所选表的数据，不会执行完全清空；预判路径与实际不一致，已中止，请重新确认。',
            };
        }
        const targetMessageIndices = resolveAiMessageIndicesInFloorRange_ACU(chat, startFloor, endFloor);
        if (targetMessageIndices.length === 0) return { path: 'range', deletedCount: 0, sheetKeys: normalizedSheetKeys };
        // 复用手动重填的按表范围清理：候选克隆上裁剪 → strict save 成功才落地，失败原位回滚。
        const deletedCount = await clearManualRefillSheetDataInRange_ACU(targetMessageIndices, normalizedSheetKeys);
        return { path: 'range', deletedCount, sheetKeys: normalizedSheetKeys };
    }
    const aiMessageCount = countAiMessages_ACU(chat);
    const isFullRange = isFullRangeDeletionRequest_ACU(startFloor, endFloor, aiMessageCount);
    const path: 'purge' | 'range' = (mode === 'all' && isFullRange) ? 'purge' : 'range';

    if (expectedPath && expectedPath !== path) {
        return {
            path: 'aborted',
            reason: `删除范围在确认期间发生变化（预期${expectedPath === 'purge' ? '完全清空' : '按范围删除'}，`
                + `实际为${path === 'purge' ? '完全清空' : '按范围删除'}）。为避免误删已中止，请重新确认。`,
        };
    }

    if (path === 'purge') {
        return { path: 'purge', result: await purgeCurrentChatDatabaseState_ACU() };
    }
    return { path: 'range', deletedCount: await deleteLocalDataInChatCore_ACU(mode, startFloor, endFloor) };
}


/**
 * 使用模板覆盖最新层的表格数据（核心业务逻辑）
 * 从 presentation/triggers/data-admin-ui.ts 的 overrideLatestLayerWithTemplate_ACU 中提取
 * 
 * 只负责数据操作（遍历 chat 用模板覆盖 + saveChatToHost），不涉及 UI（confirm/toast）。
 * @param templateData 解析后的模板数据
 * @returns 覆盖的表格数量，0 表示没有修改
 */
export async function overrideLatestLayerWithTemplateCore_ACU(templateData: any): Promise<number> {
    const chat = getChatArray_ACU();
    if (!chat || chat.length === 0) {
        return 0;
    }

    const currentIsolationKey = getCurrentIsolationKey_ACU();

    // 找到最新的一条AI消息
    let latestAiIndex = -1;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i].is_user) {
            latestAiIndex = i;
            break;
        }
    }

    if (latestAiIndex === -1) {
        return 0;
    }

    const overrideSheets: Record<string, any> = {};

    // 遍历模板中的所有表格，使用模板数据覆盖本地数据
    Object.keys(templateData).forEach(sheetKey => {
        if (!sheetKey.startsWith('sheet_')) return;

        const templateTable = templateData[sheetKey];
        if (!templateTable || !templateTable.name) return;

        // 创建覆盖数据：保留表头，清空数据行
        const overrideTable = JSON.parse(JSON.stringify(templateTable));
        if (overrideTable.content && overrideTable.content.length > 1) {
            overrideTable.content = [overrideTable.content[0]]; // 只保留表头
        }

        overrideSheets[sheetKey] = sanitizeSheetForStorage_ACU(overrideTable);
        logDebug_ACU(`Overrode table "${templateTable.name}" (${sheetKey}) in latest layer with template data.`);
    });

    const modifiedSheetKeys = Object.keys(overrideSheets);
    if (modifiedSheetKeys.length === 0) {
        return 0;
    }

    const nextTableData = JSON.parse(JSON.stringify(currentJsonTableData_ACU || {}));
    if (!nextTableData.mate && templateData?.mate) {
        nextTableData.mate = JSON.parse(JSON.stringify(templateData.mate));
    }
    for (const sheetKey of modifiedSheetKeys) {
        nextTableData[sheetKey] = overrideSheets[sheetKey];
    }

    const operations: TableMutationOperationV2_ACU[] = modifiedSheetKeys.map(sheetKey => ({
        kind: 'sheet_replace',
        sheetKey,
        sheet: overrideSheets[sheetKey],
        reason: 'system',
    }));
    const commitResult = await runTableUpdateCommit_ACU<number>({
        source: 'system',
        reason: 'overrideLatestLayerWithTemplate',
        isolationKey: currentIsolationKey,
        writeSet: modifiedSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey })),
        revisionWriteSet: modifiedSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey })),
        initialData: currentJsonTableData_ACU,
        targetMessageIndex: latestAiIndex,
        targetSheetKeys: modifiedSheetKeys,
        updateGroupKeys: modifiedSheetKeys,
        trackingSheetKeys: modifiedSheetKeys,
        trackAsUpdate: true,
        operations,
    }, () => ({
        success: true,
        value: modifiedSheetKeys.length,
        tableData: nextTableData as any,
    }));
    if (!commitResult.success) {
        logError_ACU(`[模板覆盖] 公共提交失败：${commitResult.error || 'unknown error'}`);
        return 0;
    }

    return commitResult.value || 0;
}

/**
 * 按消息索引列表清空指定 AI 楼层上的当前隔离标签表格数据，并保存聊天。
 *
 * 用于手动填表前的"预清空"步骤：先清除目标楼层上的旧表格数据，
 * 再执行新的手动填表，防止 SQL 严格填表逻辑因旧数据残留导致写入失败。
 *
 * 清理范围：当前隔离标签下的新版 IsolatedData 槽 + 旧版兼容字段。
 * 不影响同一消息上其他隔离标签的数据。
 * 不删除消息正文或非表格业务字段。
 *
 * @param targetMessageIndices 需要清空的目标 AI 消息物理索引列表（已去重）
 * @returns 实际被清空的消息数量
 */
const CLEAR_FLOOR_EXTRA_TABLE_FIELDS_ACU = [
    'TavernDB_ACU_Data',
    'TavernDB_ACU_SummaryData',
    'TavernDB_ACU_IndependentData',
    'TavernDB_ACU_ModifiedKeys',
    'TavernDB_ACU_UpdateGroupKeys',
    NATIVE_SWIPE_TABLE_FIELD_ACU,
] as const;

type ClearFloorMessageSnapshot_ACU = {
    core: ReturnType<typeof messageFieldSnapshot_ACU>;
    extras: Array<{
        field: (typeof CLEAR_FLOOR_EXTRA_TABLE_FIELDS_ACU)[number];
        existed: boolean;
        value: any;
    }>;
};

function captureClearFloorMessageSnapshot_ACU(msg: any): ClearFloorMessageSnapshot_ACU {
    return {
        core: messageFieldSnapshot_ACU(msg),
        extras: CLEAR_FLOOR_EXTRA_TABLE_FIELDS_ACU.map(field => ({
            field,
            existed: !!msg && Object.prototype.hasOwnProperty.call(msg, field),
            value: msg && Object.prototype.hasOwnProperty.call(msg, field)
                ? cloneMessageFieldValue_ACU(msg[field])
                : undefined,
        })),
    };
}

function applyClearFloorCandidateMessage_ACU(liveMessage: any, candidateMessage: any): void {
    applyCandidateMessageFields_ACU(liveMessage, candidateMessage);
    for (const field of CLEAR_FLOOR_EXTRA_TABLE_FIELDS_ACU) {
        if (Object.prototype.hasOwnProperty.call(candidateMessage, field)) {
            liveMessage[field] = candidateMessage[field];
        } else {
            delete liveMessage[field];
        }
    }
}

function restoreClearFloorMessageSnapshot_ACU(msg: any, snapshot: ClearFloorMessageSnapshot_ACU): void {
    if (!msg || typeof msg !== 'object') return;
    restoreMessageFieldSnapshot_ACU(msg, snapshot.core);
    for (const entry of snapshot.extras) {
        if (entry.existed) msg[entry.field] = entry.value;
        else delete msg[entry.field];
    }
}

async function clearTableDataAtFloorsCore_ACU(
    targetMessageIndices: number[],
    targetSheetKeys: string[] | null = null,
    operationScope?: ChatOperationScopeSnapshot_ACU,
): Promise<number> {
    if (!targetMessageIndices || targetMessageIndices.length === 0) return 0;

    const chat = getChatArray_ACU();
    if (!chat || chat.length === 0) return 0;

    const isolationKey = getCurrentIsolationKey_ACU();
    const effectiveScope = operationScope ?? captureChatOperationScope_ACU(chat, isolationKey);
    if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
        throw new Error('清空楼层执行前聊天已切换，已取消清理。');
    }
    const isolationConfig = {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
    };
    const hasTargetSheetKeys = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0;
    // 按表清空要覆盖该表在历史里的全部 key 代（同名扩展），否则旧 key 的数据会留下。
    const targetAliases = hasTargetSheetKeys
        ? resolveSheetIdentityAliasesForClear_ACU(chat, isolationKey, targetSheetKeys!, '清空楼层')
        : null;
    const clearsSummaryOrOutline = targetAliases
        ? tableListContainsSummaryOrOutline_ACU(targetAliases.sheetKeys)
        : true;

    let clearedCount = 0;
    const normalizedIndices = [...new Set(
        targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length),
    )];
    const snapshots = new Map<number, ClearFloorMessageSnapshot_ACU>();
    normalizedIndices.forEach(idx => snapshots.set(idx, captureClearFloorMessageSnapshot_ACU(chat[idx])));
    const beforeSwipeChat = chat.map(message => (message && typeof message === 'object'
        ? { ...message, TavernDB_ACU_IsolatedData: message.TavernDB_ACU_IsolatedData === undefined ? undefined : JSON.parse(JSON.stringify(message.TavernDB_ACU_IsolatedData)) }
        : message));
    const candidateChat = cloneCandidateChat_ACU(chat);
    const vectorManifestsToDeleteAfterCommit: any[] = [];

    for (const idx of targetMessageIndices) {
        if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
            throw new Error('清空楼层期间聊天已切换，已取消清理。');
        }
        if (idx < 0 || idx >= candidateChat.length) continue;
        const msg = candidateChat[idx];
        // 只处理 AI 消息（跳过用户消息）
        if (!msg || msg.is_user) continue;

        const changed = targetAliases
            ? purgeSheetKeysFromMessage_ACU(msg, targetAliases.sheetKeys, targetAliases.independentSheetKeys)
            : clearTableFieldsForIsolation_ACU(msg, isolationKey, isolationConfig);
        if (clearsSummaryOrOutline) {
            const tagData = readIsolatedTagData_ACU(msg, isolationKey);
            const vectorCollected = await deleteVectorIndexManifestFromTagData_ACU(tagData, {
                deleteExternal: false,
                onManifest: manifest => vectorManifestsToDeleteAfterCommit.push(manifest),
            });
            if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
                throw new Error('清空楼层收集外置向量引用期间聊天已切换，已取消清理。');
            }
            if (vectorCollected) {
                logDebug_ACU(`[清空楼层] 已记录消息索引 ${idx} 上的交火向量索引外置文件引用，待保存成功后回收。`);
            }
        }
        if (changed) {
            clearedCount++;
            logDebug_ACU(`[清空楼层] 已清空消息索引 ${idx} 上的表格数据 (标签: ${isolationKey || '无'})`);
        }
    }

    if (clearedCount > 0) {
        if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
            throw new Error('清空楼层保存前聊天已切换，已取消保存。');
        }
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
            beforeChat: beforeSwipeChat,
            afterChat: candidateChat,
            isolationKey,
            policy: 'invalidate_only',
        });
        let rollbackSwipePatches: (() => void) | null = null;
        try {
            normalizedIndices.forEach(idx => applyClearFloorCandidateMessage_ACU(chat[idx], candidateChat[idx]));
            rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
            await saveChatToHost_ACU();
        } catch (error) {
            if (isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                rollbackSwipePatches?.();
                snapshots.forEach((snapshot, idx) => restoreClearFloorMessageSnapshot_ACU(chat[idx], snapshot));
            } else {
                logError_ACU('[清空楼层] 保存失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', error);
            }
            throw error;
        }
        logDebug_ACU(`[清空楼层] 共清空 ${clearedCount} 条消息的表格数据，聊天已保存。`);
        if (vectorManifestsToDeleteAfterCommit.length > 0) {
            await cleanupVectorIndexManifestsAfterCommit_ACU(vectorManifestsToDeleteAfterCommit, '清空楼层');
        }
    }

    return clearedCount;
}

export async function clearTableDataAtFloors_ACU(targetMessageIndices: number[], targetSheetKeys: string[] | null = null): Promise<number> {
    const initialChat = getChatArray_ACU();
    const isolationKey = getCurrentIsolationKey_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
    const writeSet = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0
        ? targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }))
        : [{ kind: 'all' as const }];
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'clearTableDataAtFloors',
        isolationKey,
        writeSet,
        maintenanceMode: 'exclusive',
    }, () => {
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            throw new Error('清空楼层执行前聊天已切换，已取消清理。');
        }
        return clearTableDataAtFloorsCore_ACU(targetMessageIndices, targetSheetKeys, operationScope);
    });
}

async function clearManualRefillIncrementalDataInRangeCore_ACU(
    targetMessageIndices: number[],
    targetSheetKeys: string[] | null = null,
    operationScope?: ChatOperationScopeSnapshot_ACU,
): Promise<number> {
    if (!targetMessageIndices || targetMessageIndices.length === 0) return 0;
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) {
        throw new Error('手动重填增量清理必须指定目标表。');
    }

    const chat = getChatArray_ACU();
    if (!chat || chat.length === 0) return 0;

    const isolationKey = getCurrentIsolationKey_ACU();
    const effectiveScope = operationScope ?? captureChatOperationScope_ACU(chat, isolationKey);
    if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
        throw new Error('手动重填预清理执行前聊天已切换，已取消清理。');
    }
    const targetAliases = resolveSheetIdentityAliasesForClear_ACU(chat, isolationKey, targetSheetKeys, '手动重填预清理');
    const purgeSheetKeys = targetAliases.sheetKeys;
    const knownSqlTableNames = new Set(targetAliases.sqlTableNames);
    const clearsSummaryOrOutline = tableListContainsSummaryOrOutline_ACU(purgeSheetKeys);
    let clearedCount = 0;
    const normalizedIndices = [...new Set(
        targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length),
    )];
    const snapshots = new Map<number, ClearFloorMessageSnapshot_ACU>();
    normalizedIndices.forEach(idx => snapshots.set(idx, captureClearFloorMessageSnapshot_ACU(chat[idx])));
    const beforeSwipeChat = chat.map(message => (message && typeof message === 'object'
        ? { ...message, TavernDB_ACU_IsolatedData: message.TavernDB_ACU_IsolatedData === undefined ? undefined : JSON.parse(JSON.stringify(message.TavernDB_ACU_IsolatedData)) }
        : message));
    const candidateChat = cloneCandidateChat_ACU(chat);
    const vectorManifestsToDeleteAfterCommit: any[] = [];

    for (const idx of targetMessageIndices) {
        if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
            throw new Error('手动重填预清理期间聊天已切换，已取消清理。');
        }
        if (idx < 0 || idx >= candidateChat.length) continue;
        const msg = candidateChat[idx];
        if (!msg || msg.is_user) continue;

        const changed = purgeManualRefillIncrementalSheetKeysFromMessage_ACU(msg, isolationKey, purgeSheetKeys, knownSqlTableNames, targetAliases.independentSheetKeys);
        if (clearsSummaryOrOutline) {
            const isolatedData = msg?.TavernDB_ACU_IsolatedData;
            const tagData = isolatedData && typeof isolatedData === 'object' && !Array.isArray(isolatedData)
                ? isolatedData[isolationKey]
                : null;
            const vectorCollected = await deleteVectorIndexManifestFromTagData_ACU(tagData, {
                deleteExternal: false,
                onManifest: manifest => vectorManifestsToDeleteAfterCommit.push(manifest),
            });
            if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
                throw new Error('手动重填预清理收集外置向量引用期间聊天已切换，已取消清理。');
            }
            if (vectorCollected) {
                logDebug_ACU(`[手动重填预清理] 已记录消息索引 ${idx} 上的交火向量索引外置文件引用，待保存成功后回收。`);
            }
        }
        if (changed) {
            clearedCount++;
            logDebug_ACU(`[手动重填预清理] 已清理消息索引 ${idx} 上选中表的增量数据 (标签: ${isolationKey || '无'})`);
        }
    }

    if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
        throw new Error('手动重填预清理完成前聊天已切换，已取消保存。');
    }

    const residueSummary = {
        exactHits: 0,
        runtimeV1Hits: 0,
        substringOnlyPathCount: 0,
        checkpointDataRiskCount: 0,
        scheduleSummaryRiskCount: 0,
        checkpointDataRiskDetailCount: 0,
        checkpointDataRiskDetails: [] as Array<{
            messageIndex: number;
            tagKey: string;
            targetKey: string;
            reason?: string;
            createdAt?: number;
        }>,
    };
    for (const idx of targetMessageIndices) {
        if (idx < 0 || idx >= candidateChat.length) continue;
        const msg = candidateChat[idx];
        if (!msg || msg.is_user) continue;
        const report = scanTargetKeysResidue_ACU(msg, isolationKey, purgeSheetKeys, idx);
        residueSummary.exactHits += report.exactHits;
        residueSummary.runtimeV1Hits += report.runtimeV1Hits;
        residueSummary.substringOnlyPathCount += report.substringOnlyPaths.length;
        if (report.checkpointDataRisk) residueSummary.checkpointDataRiskCount++;
        if (report.scheduleSummaryRisk) residueSummary.scheduleSummaryRiskCount++;
        residueSummary.checkpointDataRiskDetailCount += report.checkpointDataRisks.length;
        const remainingDetailSlots = MAX_CHECKPOINT_RISK_DETAILS_ACU - residueSummary.checkpointDataRiskDetails.length;
        if (remainingDetailSlots > 0) {
            residueSummary.checkpointDataRiskDetails.push(...report.checkpointDataRisks.slice(0, remainingDetailSlots));
        }
    }
    const hasResidue = residueSummary.exactHits > 0
        || residueSummary.runtimeV1Hits > 0
        || residueSummary.substringOnlyPathCount > 0
        || residueSummary.checkpointDataRiskCount > 0
        || residueSummary.scheduleSummaryRiskCount > 0;
    if (hasResidue) {
        logDebug_ACU('[手动重填诊断] 选中表清理后残留摘要', {
            clearedCount,
            targetKeys: targetSheetKeys,
            fields: ['event', 'operations', 'patches', 'writeSet', 'revision', 'progress'],
            residue: residueSummary,
        });
    }
    if (clearedCount > 0) {
        if (!isChatServiceOperationScopeCurrent_ACU(chat, effectiveScope)) {
            throw new Error('手动重填预清理保存前聊天已切换，已取消保存。');
        }
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
            beforeChat: beforeSwipeChat,
            afterChat: candidateChat,
            isolationKey,
            policy: 'invalidate_only',
        });
        let rollbackSwipePatches: (() => void) | null = null;
        try {
            normalizedIndices.forEach(idx => applyClearFloorCandidateMessage_ACU(chat[idx], candidateChat[idx]));
            rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
            await saveChatToHost_ACU();
        } catch (error) {
            if (isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                rollbackSwipePatches?.();
                snapshots.forEach((snapshot, idx) => restoreClearFloorMessageSnapshot_ACU(chat[idx], snapshot));
            } else {
                logError_ACU('[手动重填预清理] 保存失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', error);
            }
            throw error;
        }
        logDebug_ACU(`[手动重填预清理] 共清理 ${clearedCount} 条消息的选中表增量数据，聊天已保存。`);
        if (vectorManifestsToDeleteAfterCommit.length > 0) {
            await cleanupVectorIndexManifestsAfterCommit_ACU(vectorManifestsToDeleteAfterCommit, '手动重填预清理');
        }
    }

    return clearedCount;
}

export async function clearManualRefillIncrementalDataInRange_ACU(targetMessageIndices: number[], targetSheetKeys: string[] | null = null): Promise<number> {
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) {
        throw new Error('手动重填增量清理必须指定目标表。');
    }
    const initialChat = getChatArray_ACU();
    const isolationKey = getCurrentIsolationKey_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
    const writeSet = targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'clearIncrementalOnly',
        isolationKey,
        writeSet,
        maintenanceMode: 'exclusive',
    }, () => {
        if (!isChatServiceOperationScopeCurrent_ACU(initialChat, operationScope)) {
            throw new Error('手动重填预清理执行前聊天已切换，已取消清理。');
        }
        return clearManualRefillIncrementalDataInRangeCore_ACU(targetMessageIndices, targetSheetKeys, operationScope);
    });
}

function cloneMessageFieldValue_ACU<T>(value: T, seen = new WeakMap<object, any>(), originals = new WeakMap<object, any>()): T {
    if (value === null || typeof value !== 'object') return value;
    const existing = seen.get(value);
    if (existing) return existing;
    if (value instanceof Date) {
        const clone = new Date(value.getTime());
        seen.set(value, clone);
        originals.set(clone, value);
        return clone as T;
    }
    if (value instanceof RegExp) {
        const clone = new RegExp(value.source, value.flags);
        seen.set(value, clone);
        originals.set(clone, value);
        return clone as T;
    }

    if (value instanceof Map) {
        const clone = new Map();
        seen.set(value, clone);
        originals.set(clone, value);
        value.forEach((mapValue, mapKey) => clone.set(cloneMessageFieldValue_ACU(mapKey, seen, originals), cloneMessageFieldValue_ACU(mapValue, seen, originals)));
        return clone as T;
    }
    if (value instanceof Set) {
        const clone = new Set();
        seen.set(value, clone);
        originals.set(clone, value);
        value.forEach(setValue => clone.add(cloneMessageFieldValue_ACU(setValue, seen, originals)));
        return clone as T;
    }
    const clone: any = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
    seen.set(value, clone);
    originals.set(clone, value);
    for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor) continue;
        if ('value' in descriptor) descriptor.value = cloneMessageFieldValue_ACU(descriptor.value, seen, originals);
        Object.defineProperty(clone, key, descriptor);
    }
    return clone;
}

function getV2FrameForIsolation_ACU(msg: any, isolationKey: string): TableStorageFrameV2_ACU | null {
    const tagData = readIsolatedTagData_ACU(msg, isolationKey);
    return isV2TagData_ACU(tagData) ? tagData.storageFrame : null;
}

interface ManualRefillReplayAnchor_ACU {
    fullCheckpointIndices: number[];
    fallbackRootIndex: number;
}

function resolveManualRefillReplayAnchor_ACU(chat: any[], isolationKey: string, targetMessageIndices: number[]): ManualRefillReplayAnchor_ACU {
    const fullCheckpointIndices: number[] = [];
    let earliestV2FrameIndex = -1;
    for (let index = 0; index < chat.length; index += 1) {
        const message = chat[index];
        if (!message || message.is_user) continue;
        const frame = getV2FrameForIsolation_ACU(message, isolationKey);
        if (!frame) continue;
        if (frame.checkpoint?.kind === 'full') fullCheckpointIndices.push(index);
        if (earliestV2FrameIndex < 0 && !isEmptyV2StorageFrameShell_ACU(frame)) {
            earliestV2FrameIndex = index;
        }
    }

    const firstTargetAiIndex = [...new Set(targetMessageIndices)]
        .filter((index): index is number => Number.isInteger(index) && index >= 0 && index < chat.length && !chat[index]?.is_user)
        .sort((left, right) => left - right)[0] ?? -1;
    return { fullCheckpointIndices, fallbackRootIndex: earliestV2FrameIndex >= 0 ? earliestV2FrameIndex : firstTargetAiIndex };
}

function findManualRefillSheetBaselineTargetIndex_ACU(chat: any[], isolationKey: string, targetMessageIndices: number[], requestedTargetMessageIndex?: number): number {
    const anchor = resolveManualRefillReplayAnchor_ACU(chat, isolationKey, targetMessageIndices);
    if (anchor.fullCheckpointIndices.length !== 1) return -1;
    const targetMessageIndex = anchor.fullCheckpointIndices[0];
    if (requestedTargetMessageIndex !== undefined && requestedTargetMessageIndex !== targetMessageIndex) return -1;
    return targetMessageIndex;
}

function getMaxFrameSequence_ACU(frame: TableStorageFrameV2_ACU): number {
    let maxSeq = Array.isArray(frame.logEntries)
        ? frame.logEntries.reduce((max, entry: any) => Number.isInteger(entry?.seq) && entry.seq >= 0 ? Math.max(max, entry.seq) : max, 0)
        : 0;
    try {
        for (const record of getFrameSheetCheckpointRecords_ACU(frame)) {
            const afterSeq = record.checkpoint?.timeline?.afterSeq;
            if (Number.isInteger(afterSeq) && (afterSeq as number) > maxSeq) {
                maxSeq = afterSeq as number;
            }
        }
    } catch {
        // 损坏的 timeline 结构交给后续校验拦截，此处保持已计算的日志序号基线。
    }
    return maxSeq;
}

function cloneCandidateChat_ACU(chat: any[]): any[] {
    return JSON.parse(JSON.stringify(chat));
}

function prepareManualRefillDataContainer_ACU(message: any): void {
    const container = readIsolatedDataContainer_ACU(message);
    if (!container && message.TavernDB_ACU_IsolatedData != null) {
        throw new Error('手动重填失败：存档容器无法解析，已保留原始数据。');
    }
    // 与存档枚举共用 string/object 解析契约，保留既有 checkpoint 及其他隔离槽。
    // 调用方负责候选克隆或消息快照回滚，不在读取时改写宿主数据。
    message.TavernDB_ACU_IsolatedData = container || {};
}

function applyCandidateMessageFields_ACU(liveMessage: any, candidateMessage: any): void {
    if (Object.prototype.hasOwnProperty.call(candidateMessage, 'TavernDB_ACU_IsolatedData')) {
        liveMessage.TavernDB_ACU_IsolatedData = candidateMessage.TavernDB_ACU_IsolatedData;
    } else {
        delete liveMessage.TavernDB_ACU_IsolatedData;
    }
    if (Object.prototype.hasOwnProperty.call(candidateMessage, 'TavernDB_ACU_Identity')) {
        liveMessage.TavernDB_ACU_Identity = candidateMessage.TavernDB_ACU_Identity;
    } else {
        delete liveMessage.TavernDB_ACU_Identity;
    }
}

function messageFieldSnapshot_ACU(msg: any): {
    hadIsolatedData: boolean;
    originalIsolatedData: any;
    isolatedData: any;
    hadIdentity: boolean;
    originalIdentity: any;
    identity: any;
    originals: WeakMap<object, any>;
} {
    const originals = new WeakMap<object, any>();
    return {
        hadIsolatedData: Object.prototype.hasOwnProperty.call(msg, 'TavernDB_ACU_IsolatedData'),
        originalIsolatedData: msg?.TavernDB_ACU_IsolatedData,
        isolatedData: cloneMessageFieldValue_ACU(msg?.TavernDB_ACU_IsolatedData, new WeakMap<object, any>(), originals),
        hadIdentity: Object.prototype.hasOwnProperty.call(msg, 'TavernDB_ACU_Identity'),
        originalIdentity: msg?.TavernDB_ACU_Identity,
        identity: cloneMessageFieldValue_ACU(msg?.TavernDB_ACU_Identity, new WeakMap<object, any>(), originals),
        originals,
    };
}

function restoreMessageFieldValueInPlace_ACU(target: any, snapshot: any, originals: WeakMap<object, any>, seen = new WeakMap<object, any>()): any {
    if (target === null || snapshot === null || typeof target !== 'object' || typeof snapshot !== 'object') return snapshot;
    const restored = seen.get(snapshot);
    if (restored) return restored;
    const original = originals.get(snapshot);
    const restoreTarget = original && typeof original === 'object' ? original : target;
    seen.set(snapshot, restoreTarget);

    const snapshotKeys = Reflect.ownKeys(snapshot);
    const snapshotKeySet = new Set(snapshotKeys);
    for (const key of Reflect.ownKeys(restoreTarget)) {
        if (key !== 'length' && !snapshotKeySet.has(key)) delete restoreTarget[key];
    }

    const restoreKey = (key: PropertyKey): void => {
        const snapshotDescriptor = Object.getOwnPropertyDescriptor(snapshot, key);
        if (!snapshotDescriptor) return;
        const targetDescriptor = Object.getOwnPropertyDescriptor(restoreTarget, key);
        if (
            'value' in snapshotDescriptor
            && snapshotDescriptor.value !== null
            && typeof snapshotDescriptor.value === 'object'
        ) {
            const originalValue = originals.get(snapshotDescriptor.value);
            const currentValue = 'value' in (targetDescriptor || {}) ? targetDescriptor.value : undefined;
            if (originalValue && typeof originalValue === 'object') {
                snapshotDescriptor.value = restoreMessageFieldValueInPlace_ACU(originalValue, snapshotDescriptor.value, originals, seen);
            } else if (currentValue !== null && typeof currentValue === 'object') {
                snapshotDescriptor.value = restoreMessageFieldValueInPlace_ACU(currentValue, snapshotDescriptor.value, originals, seen);
            }
        }
        Object.defineProperty(restoreTarget, key, snapshotDescriptor);
    };

    snapshotKeys.filter(key => key !== 'length').forEach(restoreKey);
    if (Array.isArray(snapshot)) Object.defineProperty(restoreTarget, 'length', Object.getOwnPropertyDescriptor(snapshot, 'length')!);
    return restoreTarget;
}

function restoreMessageFieldSnapshot_ACU(msg: any, snapshot: ReturnType<typeof messageFieldSnapshot_ACU>): void {
    if (!msg) return;
    if (snapshot.hadIsolatedData) {
        msg.TavernDB_ACU_IsolatedData = snapshot.originalIsolatedData;
        restoreMessageFieldValueInPlace_ACU(snapshot.originalIsolatedData, snapshot.isolatedData, snapshot.originals);
    } else {
        delete msg.TavernDB_ACU_IsolatedData;
    }
    if (snapshot.hadIdentity) {
        msg.TavernDB_ACU_Identity = snapshot.originalIdentity;
        restoreMessageFieldValueInPlace_ACU(snapshot.originalIdentity, snapshot.identity, snapshot.originals);
    } else {
        delete msg.TavernDB_ACU_Identity;
    }
}

/**
 * 在手动重填全部成功后，用完整目标表快照替换范围内的旧数据。
 *
 * 该提交不裁剪历史操作；data_replace 与混合 SQL 均保持其整库语义，目标表以范围末端
 * sheet_rebase 覆盖。全局缺失 full checkpoint 时，在最早 V2 frame 补模板临时根。
 */
export async function commitManualRefillSheetSnapshotInRangeAtomic_ACU(
    options: ManualRefillSheetSnapshotCommitOptions_ACU,
): Promise<ManualRefillSheetBaselineReplaceResult_ACU> {
    if (!Array.isArray(options.targetSheetKeys) || options.targetSheetKeys.length === 0) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填最终快照提交必须指定目标表。' };
    }
    if (!Array.isArray(options.targetMessageIndices) || options.targetMessageIndices.length === 0) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填最终快照提交必须指定目标消息范围。' };
    }
    const invalidSnapshotSheet = options.targetSheetKeys.find(sheetKey => {
        const sheet = options.snapshotData?.[sheetKey];
        return !sheet || typeof sheet !== 'object' || !Array.isArray(sheet.content);
    });
    if (invalidSnapshotSheet) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: `手动重填最终快照提交失败：目标表 ${invalidSnapshotSheet} 不是可恢复的完整 Sheet。` };
    }

    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, options.isolationKey);
    const writeSet = options.targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'commitManualRefillSheetSnapshotInRange',
        isolationKey: options.isolationKey,
        writeSet,
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填最终快照提交前聊天已切换，已取消写入。' };
        }
        const chat = getChatArray_ACU();
        if (!Array.isArray(chat) || chat.length === 0) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '聊天记录为空，无法提交手动重填最终快照。' };
        }

        const normalizedIndices = [...new Set(options.targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length))].sort((a, b) => a - b);
        const completedMessageIndex = [...normalizedIndices].reverse().find(idx => !chat[idx]?.is_user);
        if (completedMessageIndex === undefined) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填最终快照提交失败：目标消息范围不含 AI 回复楼层。' };
        }
        const completedAiFloor = chat.slice(0, completedMessageIndex + 1).filter(msg => msg && !msg.is_user).length;
        const anchor = resolveManualRefillReplayAnchor_ACU(chat, options.isolationKey, normalizedIndices);
        if (anchor.fullCheckpointIndices.length > 1) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: `手动重填最终快照提交失败：isolationKey ${options.isolationKey} 存在多个整库 full checkpoint（${anchor.fullCheckpointIndices.join(', ')}），必须先完成完整性修复。` };
        }
        const fallbackRequired = anchor.fullCheckpointIndices.length === 0;
        const rootMessageIndex = fallbackRequired ? anchor.fallbackRootIndex : anchor.fullCheckpointIndices[0];
        if (rootMessageIndex < 0 || chat[rootMessageIndex]?.is_user) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填最终快照提交失败：找不到可承载回放根的 AI 楼层。' };
        }
        if (options.targetMessageIndex !== undefined && options.targetMessageIndex !== rootMessageIndex) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, targetMessageIndex: rootMessageIndex, error: `手动重填最终快照提交失败：指定 anchor #${options.targetMessageIndex} 不等于唯一回放根 #${rootMessageIndex}。` };
        }
        if (fallbackRequired && (!options.templateData || typeof options.templateData !== 'object' || Array.isArray(options.templateData))) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, targetMessageIndex: rootMessageIndex, error: '手动重填最终快照提交失败：全局缺少整库 full checkpoint，且未提供有效的冻结模板。' };
        }
        const templateFingerprint = options.templateData && typeof options.templateData === 'object' && !Array.isArray(options.templateData)
            ? getTableDataFingerprint_ACU(options.templateData)
            : null;
        const fallbackRunId = templateFingerprint
            ? `manual-refill:${options.isolationKey}:${normalizedIndices.join(',')}:${templateFingerprint}`
            : null;
        if (fallbackRequired) {
            const missingTemplateSheet = options.targetSheetKeys.find(sheetKey => !options.templateData?.[sheetKey] || typeof options.templateData[sheetKey] !== 'object');
            if (!options.templateData?.mate || typeof options.templateData.mate !== 'object' || missingTemplateSheet) {
                return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, targetMessageIndex: rootMessageIndex, error: missingTemplateSheet
                    ? `手动重填最终快照提交失败：冻结模板缺少目标表 ${missingTemplateSheet}。`
                    : '手动重填最终快照提交失败：冻结模板缺少有效 mate 根元数据。' };
            }
        }

        const sessionClearIndices = options.clearManualRefillSessionRunId
            ? collectManualRefillSessionIndices_ACU(chat, options.isolationKey, options.clearManualRefillSessionRunId)
            : [];

        // strict save 的结果不确定时，宿主可能已经落盘而调用方会重试。相同 runId 与
        // 相同末端快照（且无残留会话需要清理）必须成为幂等 no-op，不能仅因 createdAt 改变就再次改写根或 rebase。
        const existingRootFrame = getV2FrameForIsolation_ACU(chat[rootMessageIndex], options.isolationKey);
        const existingFinalFrame = getV2FrameForIsolation_ACU(chat[completedMessageIndex], options.isolationKey);
        const existingFallbackRunId = existingRootFrame?.checkpoint?.fallbackProvenance?.runId;
        const hasEquivalentTerminalRebases = options.targetSheetKeys.every(sheetKey => {
            const checkpoint = getLatestFrameSheetCheckpoint_ACU(existingFinalFrame ?? undefined, sheetKey);
            return checkpoint?.kind === 'sheet_full'
                && checkpoint?.timeline?.kind === 'sheet_rebase'
                && checkpoint.timeline.activateAtMessageIndex === completedMessageIndex
                && checkpoint.timeline.afterSeq === getMaxFrameSequence_ACU(existingFinalFrame!)
                && getTableDataFingerprint_ACU(checkpoint.data) === getTableDataFingerprint_ACU(options.snapshotData[sheetKey]);
        });
        if (fallbackRunId && existingFallbackRunId === fallbackRunId && hasEquivalentTerminalRebases && sessionClearIndices.length === 0) {
            return {
                success: true,
                changed: false,
                clearedCount: 0,
                checkpointCount: options.targetSheetKeys.length,
                targetMessageIndex: rootMessageIndex,
            };
        }

        const snapshotIndices = [...new Set([rootMessageIndex, completedMessageIndex, ...sessionClearIndices])];
        const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
        snapshotIndices.forEach(idx => snapshots.set(idx, messageFieldSnapshot_ACU(chat[idx])));

        let liveChatMutated = false;
        try {
            const candidateChat = cloneCandidateChat_ACU(chat);
            const createdAt = Date.now();
            const rootMessage = candidateChat[rootMessageIndex];
            prepareManualRefillDataContainer_ACU(rootMessage);
            const rootTagData = rootMessage.TavernDB_ACU_IsolatedData[options.isolationKey];
            const rootFrame: TableStorageFrameV2_ACU = isV2TagData_ACU(rootTagData)
                ? rootTagData.storageFrame
                : { version: 2, logEntries: [] };
            if (!isV2TagData_ACU(rootTagData)) {
                rootMessage.TavernDB_ACU_IsolatedData[options.isolationKey] = { ...(rootTagData && typeof rootTagData === 'object' ? rootTagData : {}), _acu_storage_version: 2, storageFrame: rootFrame };
            }
            if (fallbackRequired) {
                const checkpointBuild = buildCanonicalFullCheckpoint_ACU({
                    createdAt,
                    reason: 'manual',
                    data: options.templateData as TableDataObject_ACU,
                    fallbackProvenance: {
                        version: 1,
                        kind: 'manual_refill_template_root',
                        runId: fallbackRunId!,
                        isolationKey: options.isolationKey,
                        targetSheetKeys: [...new Set(options.targetSheetKeys)].sort(),
                        rangeStartMessageIndex: normalizedIndices[0],
                        rangeEndMessageIndex: normalizedIndices[normalizedIndices.length - 1],
                        templateFingerprint,
                        createdAt,
                    },
                    context: { messageIndex: rootMessageIndex, isolationKey: options.isolationKey, reason: 'manual' },
                });
                if (!checkpointBuild.checkpoint) throw new Error(`手动重填最终快照提交失败：${checkpointBuild.error}`);
                rootFrame.checkpoint = checkpointBuild.checkpoint;
            }

            const finalMessage = candidateChat[completedMessageIndex];
            prepareManualRefillDataContainer_ACU(finalMessage);
            const finalTagData = finalMessage.TavernDB_ACU_IsolatedData[options.isolationKey];
            const finalFrame: TableStorageFrameV2_ACU = isV2TagData_ACU(finalTagData)
                ? finalTagData.storageFrame
                : { version: 2, logEntries: [] };
            if (!isV2TagData_ACU(finalTagData)) {
                finalMessage.TavernDB_ACU_IsolatedData[options.isolationKey] = { ...(finalTagData && typeof finalTagData === 'object' ? finalTagData : {}), _acu_storage_version: 2, storageFrame: finalFrame };
            }
            const afterSeq = getMaxFrameSequence_ACU(finalFrame);
            for (const sheetKey of options.targetSheetKeys) {
                const checkpointBuild = buildCanonicalSheetCheckpoint_ACU({
                    createdAt,
                    reason: 'manual',
                    sheetKey,
                    data: cloneMessageFieldValue_ACU(options.snapshotData[sheetKey]) as Sheet_ACU,
                    scheduleSummary: { lastFilledAiFloor: completedAiFloor },
                    context: { messageIndex: completedMessageIndex, aiFloor: completedAiFloor, isolationKey: options.isolationKey, reason: 'manual' },
                });
                if (!checkpointBuild.checkpoint) {
                    throw new Error(`手动重填最终快照提交失败：${checkpointBuild.error}`);
                }
                appendFrameSheetTimelineEvents_ACU(finalFrame, [{
                    ...checkpointBuild.checkpoint,
                    timeline: { kind: 'sheet_rebase', activateAtMessageIndex: completedMessageIndex, afterSeq },
                }]);
            }
            for (const sessionIdx of sessionClearIndices) {
                removeManualRefillSessionFromCandidateMessage_ACU(candidateChat[sessionIdx], options.isolationKey);
            }
            writeMessageIdentity_ACU(rootMessage, { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode });
            writeMessageIdentity_ACU(finalMessage, { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode });

            const replayed = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, options.isolationKey, {
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
            if (!replayed || replayed.baseKind !== 'full_checkpoint') throw new Error('手动重填最终快照提交失败：候选聊天未能建立持久化 full checkpoint 回放基底。');
            if (replayed.requiresCheckpointConvergence || replayed.compatibilityRepairs?.length) {
                throw new Error('手动重填最终快照提交失败：候选聊天仍依赖临时 Sheet 补锚，历史仍需修复，请先到「数据管理」页导出原始数据帧备份后再排查。');
            }
            for (const sheetKey of options.targetSheetKeys) {
                if (getTableDataFingerprint_ACU(replayed.data[sheetKey]) !== getTableDataFingerprint_ACU(options.snapshotData[sheetKey])) {
                    throw new Error(`手动重填最终快照提交失败：候选回放后的目标表 ${sheetKey} 与最终快照不一致。`);
                }
            }
            if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
                return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, targetMessageIndex: rootMessageIndex, error: '手动重填最终快照写入前聊天已切换，已取消写入。' };
            }
            liveChatMutated = true;
            snapshotIndices.forEach(index => applyCandidateMessageFields_ACU(chat[index], candidateChat[index]));
            await saveChatToHostStrict_ACU();
            logDebug_ACU(`[手动重填最终快照] 已在 AI 楼层 #${completedMessageIndex} 为 ${options.targetSheetKeys.join(', ')} 写入末端 rebase${fallbackRequired ? '，并建立模板临时根' : ''}。`);
            return { success: true, changed: true, clearedCount: 0, checkpointCount: options.targetSheetKeys.length, targetMessageIndex: rootMessageIndex };
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(initialChat, operationScope);
            if (liveChatMutated && stillCurrentChat) {
                snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
            }
            const baseMessage = error?.message || String(error || '手动重填最终快照提交失败。');
            return {
                success: false,
                changed: false,
                clearedCount: 0,
                checkpointCount: 0,
                targetMessageIndex: rootMessageIndex,
                error: stillCurrentChat
                    ? baseMessage
                    : `手动重填最终快照保存失败，且期间聊天已切换，未改动当前聊天内存：${baseMessage}`,
            };
        }
    });
}

/**
 * 手动重填清理删除唯一 full checkpoint 后，立即用冻结模板重建模板临时根。
 *
 * 背景：全范围 + 全选表重填会删除范围内唯一整库 full checkpoint（见
 * purgeSheetKeysFromStorageFrameV2_ACU 的删锚逻辑）。此后任何 bucket 写入都会命中
 * persist 层 usesImplicitMigrationCheckpoint 守卫（storage-frame-v2-persist.ts），
 * 因为状态是「有 V2 空信封、无任何 full checkpoint、无 artifact」——清理方承诺的
 * 「由后续写入按初始 checkpoint 重建」与守卫语义直接冲突。
 *
 * 本函数在清理完成后、第一个 bucket 写入前，把末尾 commit 阶段的
 * fallbackRequired 建根动作提前执行：用冻结模板在同一 run 的起始楼层写入
 * reason='manual' + fallbackProvenance 的模板临时根，让后续 bucket 写入有合法锚点。
 * 末尾 commitManualRefillSheetSnapshotInRangeAtomic_ACU 检测到已有唯一根后，
 * fallbackRequired 为 false，走既有 perSheetCheckpoints rebase 路径，不再重复建根。
 *
 * 与 establishProvisionalBridge_ACU（manual-catch-up-provisional-bridge.ts）不同：
 * 该函数要求原 full checkpoint 存在（fail-closed），本场景恰好是它已被删除，
 * 因此不复用其状态机，只复用其「临时根 → 边界折叠」的设计思想。
 */
export async function establishManualRefillTemplateRoot_ACU(options: {
    isolationKey: string;
    targetSheetKeys: string[];
    targetMessageIndices: number[];
    templateData: Record<string, any> | null;
}): Promise<{ success: boolean; changed: boolean; targetMessageIndex: number; error?: string }> {
    const { isolationKey, targetSheetKeys, targetMessageIndices, templateData } = options;
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) {
        return { success: false, changed: false, targetMessageIndex: -1, error: '手动重填临时根建立必须指定目标表。' };
    }
    if (!templateData || typeof templateData !== 'object' || Array.isArray(templateData)) {
        return { success: false, changed: false, targetMessageIndex: -1, error: '手动重填临时根建立失败：缺少有效的冻结模板。' };
    }
    if (!templateData.mate || typeof templateData.mate !== 'object') {
        return { success: false, changed: false, targetMessageIndex: -1, error: '手动重填临时根建立失败：冻结模板缺少有效 mate 根元数据。' };
    }
    const missingTemplateSheet = targetSheetKeys.find(sheetKey => !templateData[sheetKey] || typeof templateData[sheetKey] !== 'object');
    if (missingTemplateSheet) {
        return { success: false, changed: false, targetMessageIndex: -1, error: `手动重填临时根建立失败：冻结模板缺少目标表 ${missingTemplateSheet}。` };
    }

    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
        return { success: false, changed: false, targetMessageIndex: -1, error: '聊天记录为空，无法建立手动重填临时根。' };
    }
    const operationScope = captureChatOperationScope_ACU(chat, isolationKey);

    const normalizedIndices = [...new Set(targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length))].sort((a, b) => a - b);
    if (normalizedIndices.length === 0) {
        return { success: false, changed: false, targetMessageIndex: -1, error: '手动重填临时根建立失败：目标消息范围不含有效楼层。' };
    }

    // 与末尾 commitManualRefillSheetSnapshotInRangeAtomic_ACU 同一口径：
    // resolveManualRefillReplayAnchor_ACU 的 fullCheckpointIndices（全局唯一 full 根判定）
    // 与 earliestV2FrameIndex（fallback 根落点）必须在此处复用，避免提前建根与末尾
    // 校验对「根在哪」产生分歧。
    const anchor = resolveManualRefillReplayAnchor_ACU(chat, isolationKey, normalizedIndices);
    if (anchor.fullCheckpointIndices.length > 0) {
        // 清理后仍有 full checkpoint（部分选表/范围未覆盖 checkpoint 楼层）：
        // 不需要建根，直接返回 no-op。
        return { success: true, changed: false, targetMessageIndex: -1 };
    }
    const rootMessageIndex = anchor.fallbackRootIndex;
    if (rootMessageIndex < 0 || chat[rootMessageIndex]?.is_user) {
        return { success: false, changed: false, targetMessageIndex: -1, error: `手动重填临时根建立失败：找不到可承载临时根的 AI 楼层（fallbackRootIndex=${rootMessageIndex}）。` };
    }

    // 与末尾 commit 相同的 runId 公式：isolationKey + 范围 + 模板指纹。
    // 提前建根与末尾核对必须命中同一个 runId，否则幂等判定失效。
    const templateFingerprint = getTableDataFingerprint_ACU(templateData);
    const fallbackRunId = `manual-refill:${isolationKey}:${normalizedIndices.join(',')}:${templateFingerprint}`;
    const createdAt = Date.now();
    const checkpointBuild = buildCanonicalFullCheckpoint_ACU({
        createdAt,
        reason: 'manual',
        data: templateData as TableDataObject_ACU,
        fallbackProvenance: {
            version: 1,
            kind: 'manual_refill_template_root',
            runId: fallbackRunId,
            isolationKey,
            targetSheetKeys: [...new Set(targetSheetKeys)].sort(),
            rangeStartMessageIndex: normalizedIndices[0],
            rangeEndMessageIndex: normalizedIndices[normalizedIndices.length - 1],
            templateFingerprint,
            createdAt,
        },
        context: { messageIndex: rootMessageIndex, isolationKey, reason: 'manual' },
    });
    if (!checkpointBuild.checkpoint) {
        return { success: false, changed: false, targetMessageIndex: -1, error: `手动重填临时根建立失败：${checkpointBuild.error}` };
    }

    // 候选克隆上写入临时根，strict save 成功后才 apply 到 live chat（与清理同款原子性）。
    const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
    snapshots.set(rootMessageIndex, messageFieldSnapshot_ACU(chat[rootMessageIndex]));
    try {
        const candidateChat = cloneCandidateChat_ACU(chat);
        const rootMessage = candidateChat[rootMessageIndex];
        prepareManualRefillDataContainer_ACU(rootMessage);
        const rootTagData = rootMessage.TavernDB_ACU_IsolatedData[isolationKey];
        const rootFrame: TableStorageFrameV2_ACU = isV2TagData_ACU(rootTagData)
            ? rootTagData.storageFrame
            : { version: 2, logEntries: [] };
        if (!isV2TagData_ACU(rootTagData)) {
            rootMessage.TavernDB_ACU_IsolatedData[isolationKey] = { ...(rootTagData && typeof rootTagData === 'object' ? rootTagData : {}), _acu_storage_version: 2, storageFrame: rootFrame };
        }
        rootFrame.checkpoint = checkpointBuild.checkpoint;
        writeMessageIdentity_ACU(rootMessage, { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode });

        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
            beforeChat: chat,
            afterChat: candidateChat,
            isolationKey,
            policy: 'invalidate_only',
            targetIndex: rootMessageIndex,
        });
        const rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches, operationScope);
        applyCandidateMessageFields_ACU(chat[rootMessageIndex], candidateChat[rootMessageIndex]);
        try {
            await saveChatToHostStrict_ACU();
        } catch (saveError) {
            rollbackSwipePatches();
            throw saveError;
        }
        logDebug_ACU(`[手动重填临时根] 已在 AI 楼层 #${rootMessageIndex} 为 ${targetSheetKeys.join(', ')} 建立模板临时根（runId=${fallbackRunId}）。`);
        return { success: true, changed: true, targetMessageIndex: rootMessageIndex };
    } catch (error: any) {
        const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(chat, operationScope);
        if (stillCurrentChat) {
            snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
        }
        const failureError = error?.message || String(error || '手动重填临时根建立异常。');
        if (stillCurrentChat) {
            logError_ACU('[手动重填临时根] 建立 strict save 失败，已原位恢复聊天内存状态:', error);
            return { success: false, changed: false, targetMessageIndex: -1, error: `手动重填临时根建立失败：${failureError}` };
        }
        logError_ACU('[手动重填临时根] 建立 strict save 失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', error);
        return { success: false, changed: false, targetMessageIndex: -1, error: `手动重填临时根建立失败，且期间聊天已切换，未改动当前聊天内存：${failureError}` };
    }
}

function collectManualRefillSessionIndices_ACU(
    chat: any[],
    isolationKey: string,
    expectedRunId?: string,
): number[] {
    const indices: number[] = [];
    if (!Array.isArray(chat)) return indices;
    for (let index = 0; index < chat.length; index += 1) {
        const message = chat[index];
        if (!message || message.is_user) continue;
        const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
        if (!tagData || typeof tagData !== 'object' || !Object.prototype.hasOwnProperty.call(tagData, 'manualRefillSessionV1')) continue;
        if (tagData.manualRefillSessionV1 === undefined) continue;
        if (expectedRunId !== undefined && tagData.manualRefillSessionV1?.runId !== expectedRunId) continue;
        indices.push(index);
    }
    return indices;
}

function removeManualRefillSessionFromCandidateMessage_ACU(
    candidateMessage: any,
    isolationKey: string,
): boolean {
    if (!candidateMessage || typeof candidateMessage !== 'object') return false;
    const container = readIsolatedDataContainer_ACU(candidateMessage);
    if (!container) return false;
    const tagData = container[isolationKey];
    if (!tagData || typeof tagData !== 'object' || !Object.prototype.hasOwnProperty.call(tagData, 'manualRefillSessionV1')) {
        return false;
    }
    prepareManualRefillDataContainer_ACU(candidateMessage);
    const liveContainer = candidateMessage.TavernDB_ACU_IsolatedData;
    const liveTag = liveContainer[isolationKey];
    delete liveTag.manualRefillSessionV1;
    if (isPrunableEmptyTagDataAfterV2FrameRemoval_ACU(liveTag)) {
        delete liveContainer[isolationKey];
        if (Object.keys(liveContainer).length === 0) {
            delete candidateMessage.TavernDB_ACU_IsolatedData;
        }
    }
    return true;
}

function pruneEmptyV2FrameShellInCandidateMessage_ACU(
    candidateMessage: any,
    isolationKey: string,
): void {
    const container = candidateMessage?.TavernDB_ACU_IsolatedData;
    if (!container || typeof container !== 'object') return;
    const tagData = container[isolationKey];
    if (!tagData || typeof tagData !== 'object') return;
    if (isEmptyV2StorageFrameShell_ACU(tagData.storageFrame)) {
        delete tagData.storageFrame;
        if (tagData._acu_storage_version === 2) {
            delete tagData._acu_storage_version;
        }
    }
    if (isPrunableEmptyTagDataAfterV2FrameRemoval_ACU(tagData)) {
        delete container[isolationKey];
        if (Object.keys(container).length === 0) {
            delete candidateMessage.TavernDB_ACU_IsolatedData;
        }
    }
}

/**
 * 读取指定隔离槽中最新的手动重填按表逐批进度元数据。
 * 绝不在读取时静默改写或丢弃损坏记录：任何非法结构立即返回 status='corrupted'。
 */
export function readManualRefillSession_ACU(
    chat: any[],
    isolationKey: string,
): ManualRefillSessionReadResult_ACU {
    if (!Array.isArray(chat) || chat.length === 0) {
        return { status: 'none' };
    }
    const found: Array<{ session: ManualRefillSessionStateV1_ACU; messageIndex: number }> = [];
    for (let index = 0; index < chat.length; index += 1) {
        const message = chat[index];
        if (!message || message.is_user) continue;
        const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
        if (!tagData || typeof tagData !== 'object' || !Object.prototype.hasOwnProperty.call(tagData, 'manualRefillSessionV1')) continue;
        if (tagData.manualRefillSessionV1 === undefined) continue;
        const validation = validateManualRefillSessionStateV1_ACU(tagData.manualRefillSessionV1);
        if (validation.valid === false) {
            return {
                status: 'corrupted',
                error: validation.error,
                messageIndex: index,
            };
        }
        if (validation.session.isolationKey !== isolationKey) {
            return {
                status: 'corrupted',
                error: `manualRefillSessionV1 isolationKey 不匹配（期望 "${isolationKey}"，实际 "${validation.session.isolationKey}"）。`,
                messageIndex: index,
            };
        }
        found.push({ session: validation.session, messageIndex: index });
    }
    if (found.length === 0) {
        return { status: 'none' };
    }
    found.sort((left, right) => {
        if (right.session.updatedAt !== left.session.updatedAt) {
            return right.session.updatedAt - left.session.updatedAt;
        }
        return right.messageIndex - left.messageIndex;
    });
    const latest = found[0];
    return {
        status: 'found',
        session: cloneMessageFieldValue_ACU(latest.session),
        messageIndex: latest.messageIndex,
        allMessageIndices: found.map(item => item.messageIndex).sort((a, b) => a - b),
    };
}

/**
 * 在单一独占事务与严格保存中清除指定隔离槽的 manualRefillSessionV1 元数据；
 * 严格保存失败时原位回滚所有消息字段。
 */
export async function clearManualRefillSessionAtomic_ACU(
    isolationKey: string,
    options: { expectedRunId?: string } = {},
): Promise<ClearManualRefillSessionResult_ACU> {
    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'clearManualRefillSession',
        isolationKey,
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            return { success: false, changed: false, clearedCount: 0, error: '清除手动重填会话元数据前聊天已切换，已取消写入。' };
        }
        const chat = getChatArray_ACU();
        if (!Array.isArray(chat) || chat.length === 0) {
            return { success: true, changed: false, clearedCount: 0 };
        }
        const affectedIndices = collectManualRefillSessionIndices_ACU(chat, isolationKey, options.expectedRunId);
        if (affectedIndices.length === 0) {
            return { success: true, changed: false, clearedCount: 0 };
        }
        const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
        affectedIndices.forEach(idx => snapshots.set(idx, messageFieldSnapshot_ACU(chat[idx])));
        let liveChatMutated = false;
        try {
            const candidateChat = cloneCandidateChat_ACU(chat);
            let clearedCount = 0;
            for (const idx of affectedIndices) {
                if (removeManualRefillSessionFromCandidateMessage_ACU(candidateChat[idx], isolationKey)) {
                    clearedCount += 1;
                }
            }
            if (clearedCount === 0) {
                return { success: true, changed: false, clearedCount: 0 };
            }
            liveChatMutated = true;
            affectedIndices.forEach(idx => applyCandidateMessageFields_ACU(chat[idx], candidateChat[idx]));
            await saveChatToHostStrict_ACU();
            return { success: true, changed: true, clearedCount };
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(initialChat, operationScope);
            if (liveChatMutated && stillCurrentChat) {
                snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
            }
            const baseMessage = error?.message || String(error || '清除手动重填会话元数据失败。');
            return {
                success: false,
                changed: false,
                clearedCount: 0,
                error: stillCurrentChat
                    ? baseMessage
                    : `清除手动重填会话元数据保存失败，且期间聊天已切换，未改动当前聊天内存：${baseMessage}`,
            };
        }
    });
}

/**
 * 显式原子原语（Issue #83B）：移除旧整库完整存档点（full checkpoint）并在目标楼层重建新完整存档点。
 *
 * 不变量：
 * 1. 仅允许单正式 full checkpoint 聊天执行（多根或零根一律 fail-closed）；
 * 2. 旧 full frame 必须完整深拷贝留存到目标楼层 tagData.recoveryBackup
 *    （recoveryKind='rebuilt_full_checkpoint_from_manual_refill'）；
 * 3. 不允许裁剪晚于 targetMessageIndex 的后续楼层增量；
 * 4. 在改动 live chat 前，候选聊天必须在 targetMessageIndex 边界与完整 head
 *    两个点位都通过严格（compatibilityMode='disabled'）回放校验且数据指纹一致；
 * 5. 严格保存失败时按原位快照完整回滚所有受影响楼层。
 */
export async function rebuildFullCheckpointAtomic_ACU(
    options: RebuildFullCheckpointAtomicOptions_ACU,
): Promise<RebuildFullCheckpointAtomicResult_ACU> {
    if (!Number.isInteger(options.targetMessageIndex) || options.targetMessageIndex < 0) {
        return { success: false, changed: false, prunedMessageCount: 0, error: '重建完整存档点失败：targetMessageIndex 无效。' };
    }
    if (!options.snapshotData || typeof options.snapshotData !== 'object' || Array.isArray(options.snapshotData)) {
        return { success: false, changed: false, prunedMessageCount: 0, error: '重建完整存档点失败：snapshotData 必须是有效表格对象。' };
    }
    const snapshotSheetKeys = Object.keys(options.snapshotData).filter(key => key.startsWith('sheet_'));
    if (snapshotSheetKeys.length === 0) {
        return { success: false, changed: false, prunedMessageCount: 0, error: '重建完整存档点失败：snapshotData 不包含任何有效表格。' };
    }
    const invalidSheetKey = snapshotSheetKeys.find(sheetKey => {
        const sheet = (options.snapshotData as any)[sheetKey];
        return !sheet || typeof sheet !== 'object' || !Array.isArray(sheet.content);
    });
    if (invalidSheetKey) {
        return { success: false, changed: false, prunedMessageCount: 0, error: `重建完整存档点失败：表 ${invalidSheetKey} 不是可恢复的完整 Sheet。` };
    }
    const normalizedPruneIndices: number[] = [];
    if (options.pruneLogMessageIndices !== undefined) {
        if (!Array.isArray(options.pruneLogMessageIndices)) {
            return { success: false, changed: false, prunedMessageCount: 0, error: '重建完整存档点失败：pruneLogMessageIndices 必须是索引数组。' };
        }
        for (const idx of options.pruneLogMessageIndices) {
            if (!Number.isInteger(idx) || idx < 0) {
                return { success: false, changed: false, prunedMessageCount: 0, error: `重建完整存档点失败：pruneLogMessageIndices 包含非法楼层索引 ${String(idx)}。` };
            }
            if (idx > options.targetMessageIndex) {
                return {
                    success: false,
                    changed: false,
                    prunedMessageCount: 0,
                    error: `重建完整存档点失败：不允许裁剪晚于目标楼层 #${options.targetMessageIndex} 的后续增量（#${idx}）。`,
                };
            }
            if (!normalizedPruneIndices.includes(idx)) {
                normalizedPruneIndices.push(idx);
            }
        }
        normalizedPruneIndices.sort((a, b) => a - b);
    }

    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, options.isolationKey);
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'rebuildFullCheckpointAtomic',
        isolationKey: options.isolationKey,
        writeSet: [{ kind: 'all' }],
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            return { success: false, changed: false, prunedMessageCount: 0, error: '重建完整存档点前聊天已切换，已取消写入。' };
        }
        const chat = getChatArray_ACU();
        if (!Array.isArray(chat) || chat.length === 0) {
            return { success: false, changed: false, prunedMessageCount: 0, error: '聊天记录为空，无法重建完整存档点。' };
        }
        if (options.targetMessageIndex >= chat.length || !chat[options.targetMessageIndex] || chat[options.targetMessageIndex].is_user) {
            return {
                success: false,
                changed: false,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：目标楼层 #${options.targetMessageIndex} 不是有效 AI 楼层。`,
            };
        }
        const outOfBoundsPrune = normalizedPruneIndices.find(idx => idx >= chat.length);
        if (outOfBoundsPrune !== undefined) {
            return {
                success: false,
                changed: false,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：待清理楼层 #${outOfBoundsPrune} 超出聊天范围。`,
            };
        }

        const fullCheckpointIndices: number[] = [];
        for (let index = 0; index < chat.length; index += 1) {
            const message = chat[index];
            if (!message || message.is_user) continue;
            const frame = getV2FrameForIsolation_ACU(message, options.isolationKey);
            if (frame?.checkpoint?.kind === 'full') {
                fullCheckpointIndices.push(index);
            }
        }
        if (fullCheckpointIndices.length === 0) {
            return {
                success: false,
                changed: false,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：isolationKey ${options.isolationKey} 缺少现有整库 full checkpoint。`,
            };
        }
        if (fullCheckpointIndices.length > 1) {
            return {
                success: false,
                changed: false,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：isolationKey ${options.isolationKey} 存在多个整库 full checkpoint（${fullCheckpointIndices.join(', ')}），必须先完成完整性修复。`,
            };
        }

        const oldFullIndex = fullCheckpointIndices[0];
        if (options.expectedOldFullIndex !== undefined && options.expectedOldFullIndex !== oldFullIndex) {
            return {
                success: false,
                changed: false,
                oldFullMessageIndex: oldFullIndex,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：旧完整存档点楼层不匹配（期望 #${options.expectedOldFullIndex}，实际 #${oldFullIndex}）。`,
            };
        }
        const oldFullFrame = getV2FrameForIsolation_ACU(chat[oldFullIndex], options.isolationKey);
        if (!oldFullFrame) {
            return {
                success: false,
                changed: false,
                oldFullMessageIndex: oldFullIndex,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：无法读取旧完整存档点 #${oldFullIndex} 的 V2 storageFrame。`,
            };
        }
        const oldFullFingerprint = getOriginalFullFrameFingerprint_ACU(oldFullFrame);
        if (options.expectedOldFullFingerprint !== undefined && options.expectedOldFullFingerprint !== oldFullFingerprint) {
            return {
                success: false,
                changed: false,
                oldFullMessageIndex: oldFullIndex,
                prunedMessageCount: 0,
                error: `重建完整存档点失败：旧完整存档点 #${oldFullIndex} 指纹不匹配（可能已被并发改写）。`,
            };
        }

        const sessionClearIndices = options.clearManualRefillSessionRunId
            ? collectManualRefillSessionIndices_ACU(chat, options.isolationKey, options.clearManualRefillSessionRunId)
            : [];
        const affectedIndices = [...new Set([
            options.targetMessageIndex,
            oldFullIndex,
            ...normalizedPruneIndices,
            ...sessionClearIndices,
        ])].sort((a, b) => a - b);

        const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
        affectedIndices.forEach(idx => snapshots.set(idx, messageFieldSnapshot_ACU(chat[idx])));
        let liveChatMutated = false;

        try {
            const candidateChat = cloneCandidateChat_ACU(chat);
            const createdAt = Date.now();
            const targetAiFloor = candidateChat.slice(0, options.targetMessageIndex + 1).filter(msg => msg && !msg.is_user).length;
            let prunedMessageCount = 0;

            // 1. 移除旧 full checkpoint（若旧根位于目标楼层之前，一并清除其已被新 full 覆盖的旧增量与单表锚点；
            //    若旧根晚于目标楼层，仅移除旧 full checkpoint 本身并保留后续日志，由严格 head 回放验证其可回放性）。
            if (oldFullIndex !== options.targetMessageIndex) {
                const oldMessage = candidateChat[oldFullIndex];
                prepareManualRefillDataContainer_ACU(oldMessage);
                const oldTagData = oldMessage.TavernDB_ACU_IsolatedData[options.isolationKey];
                if (isV2TagData_ACU(oldTagData)) {
                    const oldFrame = oldTagData.storageFrame;
                    delete oldFrame.checkpoint;
                    if (oldFrame.summaryVectorIndexFrame && typeof oldFrame.summaryVectorIndexFrame === 'object') {
                        delete oldFrame.summaryVectorIndexFrame.checkpoint;
                        const hasVectorLogs = Array.isArray(oldFrame.summaryVectorIndexFrame.logEntries)
                            && oldFrame.summaryVectorIndexFrame.logEntries.length > 0;
                        if (!hasVectorLogs) {
                            delete oldFrame.summaryVectorIndexFrame;
                        }
                    }
                    if (oldFullIndex < options.targetMessageIndex) {
                        oldFrame.logEntries = [];
                        delete oldFrame.perSheetCheckpoints;
                        delete oldFrame.sheetTimelineEvents;
                        delete oldFrame.headRevision;
                        delete oldFrame.summaryVectorIndexFrame;
                    }
                    pruneEmptyV2FrameShellInCandidateMessage_ACU(oldMessage, options.isolationKey);
                    prunedMessageCount += 1;
                }
            }

            // 2. 清理显式指定的旧前置增量楼层（全部 <= targetMessageIndex，不含 targetMessageIndex）。
            for (const idx of normalizedPruneIndices) {
                if (idx === options.targetMessageIndex || idx === oldFullIndex) continue;
                const pruneMessage = candidateChat[idx];
                if (!pruneMessage || pruneMessage.is_user) continue;
                const existingFrame = getV2FrameForIsolation_ACU(pruneMessage, options.isolationKey);
                if (!existingFrame) continue;
                prepareManualRefillDataContainer_ACU(pruneMessage);
                const pruneTagData = pruneMessage.TavernDB_ACU_IsolatedData[options.isolationKey];
                if (isV2TagData_ACU(pruneTagData)) {
                    const pruneFrame = pruneTagData.storageFrame;
                    pruneFrame.logEntries = [];
                    delete pruneFrame.perSheetCheckpoints;
                    delete pruneFrame.sheetTimelineEvents;
                    delete pruneFrame.headRevision;
                    delete pruneFrame.summaryVectorIndexFrame;
                    pruneEmptyV2FrameShellInCandidateMessage_ACU(pruneMessage, options.isolationKey);
                    prunedMessageCount += 1;
                }
            }

            // 3. 在目标楼层写入新的 canonical full checkpoint，并将旧 full frame 原样备份到 recoveryBackup。
            const reason = options.reason || 'manual';
            const scheduleSummary = collectScheduleSummaryFromFramesV2_ACU(chat, options.isolationKey, {
                maxMessageIndex: options.targetMessageIndex,
            }) || undefined;
            const checkpointBuild = buildCanonicalFullCheckpoint_ACU({
                createdAt,
                reason,
                data: cloneMessageFieldValue_ACU(options.snapshotData) as TableDataObject_ACU,
                ...(scheduleSummary ? { scheduleSummary } : {}),
                context: {
                    messageIndex: options.targetMessageIndex,
                    aiFloor: targetAiFloor,
                    isolationKey: options.isolationKey,
                    reason,
                },
            });
            if (!checkpointBuild.checkpoint) {
                throw new Error(`重建完整存档点失败：${checkpointBuild.error || '无法构建 canonical full checkpoint。'}`);
            }

            const recoveryBackup: TableV2RecoveryBackup_ACU = {
                version: 1,
                createdAt,
                recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
                sourceMessageIndex: oldFullIndex,
                storageFrame: cloneMessageFieldValue_ACU(oldFullFrame),
            };

            const targetMessage = candidateChat[options.targetMessageIndex];
            prepareManualRefillDataContainer_ACU(targetMessage);
            const existingTargetTag = targetMessage.TavernDB_ACU_IsolatedData[options.isolationKey];
            const nextTargetTag: Record<string, any> = existingTargetTag && typeof existingTargetTag === 'object'
                ? { ...existingTargetTag }
                : {};
            nextTargetTag._acu_storage_version = 2;
            nextTargetTag.storageFrame = {
                version: 2,
                checkpoint: checkpointBuild.checkpoint,
                logEntries: [],
            };
            nextTargetTag.recoveryBackup = recoveryBackup;
            targetMessage.TavernDB_ACU_IsolatedData[options.isolationKey] = nextTargetTag;
            writeMessageIdentity_ACU(targetMessage, {
                enabled: settings_ACU.dataIsolationEnabled,
                code: settings_ACU.dataIsolationCode,
            });

            // 4. 若指定 clearManualRefillSessionRunId，在同一候选提交中移除匹配会话元数据。
            for (const sessionIdx of sessionClearIndices) {
                removeManualRefillSessionFromCandidateMessage_ACU(candidateChat[sessionIdx], options.isolationKey);
            }

            // 5. 严格校验单根不变量与目标边界 + head 双点位严格回放，任何不匹配一律在写 live chat 前失败。
            const singleRootError = assertSingleActiveFullCheckpointV2_ACU(
                candidateChat,
                options.isolationKey,
                'rebuildFullCheckpointAtomic',
            );
            if (singleRootError) {
                throw new Error(`重建完整存档点失败：${singleRootError}`);
            }

            const boundedReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, options.isolationKey, {
                maxMessageIndex: options.targetMessageIndex,
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
            if (!boundedReplay || boundedReplay.baseKind !== 'full_checkpoint') {
                throw new Error('重建完整存档点失败：目标边界严格回放未能从新 full checkpoint 建立基底。');
            }
            if (boundedReplay.requiresCheckpointConvergence || boundedReplay.compatibilityRepairs?.length) {
                throw new Error('重建完整存档点失败：目标边界严格回放仍存在未收敛的兼容补锚。');
            }
            if (getTableDataFingerprint_ACU(boundedReplay.data) !== getTableDataFingerprint_ACU(options.snapshotData)) {
                throw new Error('重建完整存档点失败：目标边界严格回放结果与目标快照指纹不一致。');
            }

            const headReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, options.isolationKey, {
                updateRuntimeState: false,
                compatibilityMode: 'disabled',
            });
            if (!headReplay || headReplay.baseKind !== 'full_checkpoint') {
                throw new Error('重建完整存档点失败：重建后完整聊天严格回放未能建立有效基底。');
            }
            if (headReplay.requiresCheckpointConvergence || headReplay.compatibilityRepairs?.length) {
                throw new Error('重建完整存档点失败：重建后完整聊天严格回放仍存在未收敛的兼容补锚。');
            }

            // 6. 所有校验通过后才一次性写回 live chat 并执行严格保存；保存失败原位回滚全部受影响楼层。
            if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
                return {
                    success: false,
                    changed: false,
                    oldFullMessageIndex: oldFullIndex,
                    prunedMessageCount: 0,
                    error: '重建完整存档点写入前聊天已切换，已取消写入。',
                };
            }
            liveChatMutated = true;
            affectedIndices.forEach(idx => applyCandidateMessageFields_ACU(chat[idx], candidateChat[idx]));
            await saveChatToHostStrict_ACU();
            logDebug_ACU(`[重建完整存档点] 已移除旧 full checkpoint #${oldFullIndex} 并在 #${options.targetMessageIndex} 重建完整存档点（pruned=${prunedMessageCount}）。`);
            return {
                success: true,
                changed: true,
                oldFullMessageIndex: oldFullIndex,
                newFullMessageIndex: options.targetMessageIndex,
                prunedMessageCount,
            };
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(initialChat, operationScope);
            if (liveChatMutated && stillCurrentChat) {
                snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
            }
            const baseMessage = error?.message || String(error || '重建完整存档点失败。');
            return {
                success: false,
                changed: false,
                oldFullMessageIndex: oldFullIndex,
                prunedMessageCount: 0,
                error: stillCurrentChat
                    ? baseMessage
                    : `重建完整存档点保存失败，且期间聊天已切换，未改动当前聊天内存：${baseMessage}`,
            };
        }
    });
}


export async function replaceManualRefillSheetBaselineInRangeAtomic_ACU(
    options: ManualRefillSheetBaselineReplaceOptions_ACU,
): Promise<ManualRefillSheetBaselineReplaceResult_ACU> {
    if (!Array.isArray(options.targetSheetKeys) || options.targetSheetKeys.length === 0) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填基底替换必须指定目标表。' };
    }
    if (!Array.isArray(options.targetMessageIndices) || options.targetMessageIndices.length === 0) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填基底替换必须指定目标消息范围。' };
    }
    const missingBaselineSheet = options.targetSheetKeys.find(sheetKey => !options.baselineData || !options.baselineData[sheetKey] || typeof options.baselineData[sheetKey] !== 'object');
    if (missingBaselineSheet) {
        return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: `手动重填基底替换失败：缺少目标表 ${missingBaselineSheet} 的重建基底。` };
    }



    const initialChat = getChatArray_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, options.isolationKey);
    const writeSet = options.targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'replaceManualRefillSheetBaselineInRange',
        isolationKey: options.isolationKey,
        writeSet,
        maintenanceMode: 'exclusive',
    }, async () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填基底替换前聊天已切换，已取消写入。' };
        }
        const chat = getChatArray_ACU();
        if (!Array.isArray(chat) || chat.length === 0) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '聊天记录为空，无法替换手动重填基底。' };
        }

        const normalizedIndices = [...new Set(options.targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length))].sort((a, b) => a - b);
        const targetMessageIndex = findManualRefillSheetBaselineTargetIndex_ACU(chat, options.isolationKey, normalizedIndices, options.targetMessageIndex);
        if (targetMessageIndex < 0) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, error: '手动重填基底替换失败：本次范围内找不到可承载单表 checkpoint 的整库 full checkpoint。' };
        }

        const targetMsg = chat[targetMessageIndex];
        if (!targetMsg || targetMsg.is_user) {
            return { success: false, changed: false, clearedCount: 0, checkpointCount: 0, targetMessageIndex, error: `手动重填基底替换失败：targetMessageIndex=${targetMessageIndex} 不是有效 AI 楼层。` };
        }

        const snapshotIndices = [...new Set([...normalizedIndices, targetMessageIndex])];
        const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
        snapshotIndices.forEach(idx => snapshots.set(idx, messageFieldSnapshot_ACU(chat[idx])));

        try {
            const targetAliases = resolveSheetIdentityAliasesForClear_ACU(chat, options.isolationKey, options.targetSheetKeys, '手动重填基底替换');
            const clearsSummaryOrOutline = tableListContainsSummaryOrOutline_ACU(targetAliases.sheetKeys);
            const vectorManifestsToDeleteAfterCommit: any[] = [];
            let clearedCount = 0;
            for (const idx of normalizedIndices) {
                const msg = chat[idx];
                if (!msg || msg.is_user) continue;
                const removedBaseline = purgeSheetKeysFromMessageForIsolation_ACU(msg, options.isolationKey, targetAliases.sheetKeys, targetAliases.sqlTableNames, targetAliases.independentSheetKeys);
                const removedIncremental = purgeManualRefillIncrementalSheetKeysFromMessage_ACU(msg, options.isolationKey, targetAliases.sheetKeys, targetAliases.sqlTableNames, targetAliases.independentSheetKeys);
                if (clearsSummaryOrOutline) {
                    const tagData = readIsolatedTagData_ACU(msg, options.isolationKey);
                    await deleteVectorIndexManifestFromTagData_ACU(tagData, { deleteExternal: false, onManifest: manifest => vectorManifestsToDeleteAfterCommit.push(manifest) });
                }
                if (removedBaseline || removedIncremental) clearedCount += 1;
            }

            prepareManualRefillDataContainer_ACU(targetMsg);
            const existingTagData = targetMsg.TavernDB_ACU_IsolatedData[options.isolationKey];
            const existingFrame = isV2TagData_ACU(existingTagData) ? existingTagData.storageFrame : null;
            if (!existingFrame?.checkpoint || existingFrame.checkpoint.kind !== 'full') {
                throw new Error('手动重填基底替换失败：清理后目标楼层不再包含整库 full checkpoint。');
            }

            const createdAt = Date.now();
            const collectedScheduleSummary = collectScheduleSummaryFromFramesV2_ACU(chat, options.isolationKey, { maxMessageIndex: targetMessageIndex });
            const scheduleSummary = collectedScheduleSummary && typeof collectedScheduleSummary === 'object' && !Array.isArray(collectedScheduleSummary) ? collectedScheduleSummary : {};
            const perSheetCheckpoints = { ...(existingFrame.perSheetCheckpoints || {}) };
            for (const sheetKey of options.targetSheetKeys) {
                const sheetData = cloneMessageFieldValue_ACU(options.baselineData[sheetKey]) as Sheet_ACU;
                perSheetCheckpoints[sheetKey] = {
                    kind: 'sheet_full',
                    createdAt,
                    reason: 'manual',
                    sheetKey,
                    data: sheetData,
                    ...(scheduleSummary[sheetKey] ? { scheduleSummary: cloneMessageFieldValue_ACU(scheduleSummary[sheetKey]) } : {}),
                };
            }
            existingFrame.perSheetCheckpoints = perSheetCheckpoints;
            writeMessageIdentity_ACU(targetMsg, { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode });

            if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
                throw new Error('手动重填基底替换保存前聊天已切换，已取消保存。');
            }
            await saveChatToHostStrict_ACU();
            const cleanupWarnings = await cleanupVectorIndexManifestsAfterCommit_ACU(vectorManifestsToDeleteAfterCommit);
            logDebug_ACU(`[手动重填基底替换] 已在 AI 楼层 #${targetMessageIndex} 为 ${options.targetSheetKeys.join(', ')} 写入单表 checkpoint，并原子清理范围旧数据。`);
            return { success: true, changed: clearedCount > 0 || options.targetSheetKeys.length > 0, clearedCount, checkpointCount: options.targetSheetKeys.length, targetMessageIndex, ...(cleanupWarnings.length ? { cleanupWarnings } : {}) };
        } catch (error: any) {
            const stillCurrentChat = isChatServiceOperationChatCurrent_ACU(initialChat, operationScope);
            if (stillCurrentChat) {
                snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
            }
            const baseMessage = error?.message || String(error || '手动重填基底替换失败。');
            return {
                success: false,
                changed: false,
                clearedCount: 0,
                checkpointCount: 0,
                targetMessageIndex,
                error: stillCurrentChat
                    ? baseMessage
                    : `手动重填基底替换保存失败，且期间聊天已切换，未改动当前聊天内存：${baseMessage}`,
            };
        }
    });
}

export function hasPluginTableRecordsBeforeIndex_ACU(
    chat: any[],
    isolationKey: string,
    maxExclusiveIndex: number,
): boolean {
    const isolationConfig = {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
    };
    const limit = Math.min(chat.length, Math.max(0, maxExclusiveIndex));
    for (let i = 0; i < limit; i += 1) {
        const msg = chat[i];
        if (!msg || msg.is_user) continue;
        if (hasLegacyTopLevelTableData_ACU(msg, isolationConfig)) return true;
        const container = inspectIsolatedDataContainer_ACU(msg);
        if (container.status === 'corrupt') return true;
        if (container.status !== 'valid') continue;
        const tagData = container.container[isolationKey];
        if (tagData === undefined || tagData === null) continue;
        if (typeof tagData !== 'object' || Array.isArray(tagData)) return true;
        if (isV2TagData_ACU(tagData)
            || hasV2TableHistoryEvidence_ACU(tagData)
            || tagData.storageFrame !== undefined
            || isLegacyV1TagData_ACU(tagData)
            || tagData.compatTransitionCheckpoint !== undefined
            || tagData.spv79TransitionCheckpoint !== undefined) {
            return true;
        }
    }
    return false;
}

export interface ManualRefillCleanup_ACU {
    retainedArchiveRows?: boolean;
    candidateChat?: any[];
    apply?: () => () => void;
}

async function clearManualRefillSheetDataInRangeCore_ACU(
    targetMessageIndices: number[],
    targetSheetKeys: string[] | null = null,
    operationScope?: ChatOperationScopeSnapshot_ACU,
    outResult?: ManualRefillCleanup_ACU,
    refillGuide?: Record<string, any> | null,
    session?: ManualRefillSessionStateV1_ACU | null,
): Promise<number> {
    if (!targetMessageIndices || targetMessageIndices.length === 0) return 0;
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) {
        throw new Error('手动重填范围清理必须指定目标表。');
    }

    const chat = getChatArray_ACU();
    if (!chat || chat.length === 0) return 0;

    const isolationKey = getCurrentIsolationKey_ACU();
    const effectiveScope = operationScope ?? captureChatOperationScope_ACU(chat, isolationKey);
    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
        throw new Error('手动重填预清理执行前聊天已切换，已取消清理。');
    }
    const targetAliases = resolveSheetIdentityAliasesForClear_ACU(chat, isolationKey, targetSheetKeys, '手动重填预清理');
    let clearedCount = 0;
    let retainedArchiveRows = false;

    const normalizedIndices = [...new Set(
        targetMessageIndices.filter((idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < chat.length && Boolean(chat[idx]) && !chat[idx].is_user),
    )].sort((a, b) => a - b);
    const rangeStart = normalizedIndices.length > 0 ? normalizedIndices[0] : -1;
    const snapshots = new Map<number, ReturnType<typeof messageFieldSnapshot_ACU>>();
    normalizedIndices.forEach(idx => snapshots.set(idx, messageFieldSnapshot_ACU(chat[idx])));
    // 候选克隆上执行清理：strict save 失败时 live chat 保持原位，不产生半写清理。
    // 计划 §5.5：清理自身失败不半写；只有 strict save 成功才把候选改动 apply 到 live。

    let liveChatMutated = false;
    try {
        const candidateChat = cloneCandidateChat_ACU(chat);
        const retainedSheets = new Map<string, Sheet_ACU>();
        const restoredStructures = new Map<string, Sheet_ACU>();
        // 清理范围内的模板快照含有待重填行，只借结构。范围之前的数据只读一次，兼容历史沿用正常读取。
        let prior: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> | undefined;
        let lifecycle: ReturnType<typeof deriveSheetLifecycleFromFramesV2_ACU> | undefined;
        const beforeRange = async () => {
            if (prior === undefined && rangeStart > 0) {
                prior = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                    maxMessageIndex: rangeStart - 1, updateRuntimeState: false,
                    allowTemporaryTemplateBaseline: false, backgroundFixation: 'skip',
                });
            }
            return prior;
        };
        for (const idx of normalizedIndices) {
            const msg = candidateChat[idx];
            if (!msg || msg.is_user) continue;

            // 过渡根转成的当前表格存档包含建档时的全表数据（含本楼旧值），而旧 full 已降为 fallback。
            // 重填同楼必须把选中表回退到范围之前（rangeStart - 1）的旧行，绝不能把包含本楼旧值的原 root 原样塞回；
            // 但若范围之前存在本插件表格记录却无法回放（空壳帧/无锚点增量/损坏容器），宁可保留存档旧行也不丢行。
            const tag = readIsolatedTagData_ACU(msg, isolationKey);
            const root = isV2TagData_ACU(tag) ? tag.storageFrame.checkpoint : undefined;
            const archive = root?.archiveProvenance?.kind === 'current_table_archive';
            const isTransitionArchiveRoot = archive
                && collectCurrentTableArchiveBackups_ACU(tag).some(backup => backup.compatTransitionCheckpoint || backup.spv79TransitionCheckpoint);
            const frame = isV2TagData_ACU(tag) ? tag.storageFrame : undefined;
            // 同键改名后旧名可被新表占用。保留已落盘的改名，不把旧行带入重填。
            if (retainedSheets.size && frame?.sheetTimelineEvents) {
                for (const { checkpoint: cp } of frame.sheetTimelineEvents) {
                    const sheet = retainedSheets.get(cp.sheetKey);
                    if (!sheet || cp.timeline?.kind !== 'sheet_rebase' || cp.reason !== 'schema_change') continue;
                    sheet.name = cp.data.name;
                    if (sheet.sourceData) sheet.sourceData.tableAliases = cp.data.sourceData?.tableAliases;
                }
            }
            const changed = purgeSheetKeysFromMessageForIsolation_ACU(msg, isolationKey, targetAliases.sheetKeys, targetAliases.sqlTableNames, targetAliases.independentSheetKeys);
            if (archive && changed && root) {
                let preRangeReplay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> | null = null;
                let preRangeReplayFailed = false;
                if (rangeStart > 0) {
                    try {
                        preRangeReplay = await beforeRange() ?? null;
                    } catch (replayError) {
                        preRangeReplayFailed = true;
                        logWarn_ACU('[手动重填预清理] 范围前回放失败，将检查是否存在不可读表格记录:', replayError);
                    }
                }
                const preRangeHasSheets = Boolean(
                    !preRangeReplayFailed
                    && preRangeReplay?.data
                    && typeof preRangeReplay.data === 'object'
                    && Object.keys(preRangeReplay.data).some(key => key.startsWith('sheet_')),
                );
                const shouldRetainArchiveRows = !preRangeHasSheets
                    && rangeStart > 0
                    && hasPluginTableRecordsBeforeIndex_ACU(chat, isolationKey, rangeStart);
                if (shouldRetainArchiveRows && !isTransitionArchiveRoot) throw new Error('手动重填无法确认存档之前的行，已停止。');

                if (idx === rangeStart || shouldRetainArchiveRows || preRangeHasSheets) {
                    const rawRestoredSheets: Record<string, any> = {};
                    let sourceSchedule: Record<string, any> | null = null;
                    if (preRangeHasSheets && preRangeReplay?.data) {
                        for (const sheetKey of targetAliases.sheetKeys) {
                            const sheet = preRangeReplay.data[sheetKey];
                            if (sheet && typeof sheet === 'object' && 'content' in sheet && Array.isArray(sheet.content)) {
                                // 建档可能规范化了 DDL，或者吸收了范围内的加列记录。只取存档结构，不能带回本层旧行。
                                const archived = root.data[sheetKey] as Sheet_ACU | undefined;
                                const structure = restoredStructures.get(sheetKey) ?? archived;
                                const restored = structure ? reconcileRevealedSheetWithTemplate_ACU(
                                    sheet as Sheet_ACU, { ...structure, content: [structure.content[0]] }, sheetKey, getCurrentStorageMode(),
                                ).sheet : sheet;
                                if (structure && JSON.stringify(restored.content[0]) === JSON.stringify(structure.content[0])) {
                                    restored.sourceData = structure.sourceData;
                                }
                                rawRestoredSheets[sheetKey] = cloneMessageFieldValue_ACU(restored);
                            }
                        }
                        sourceSchedule = rangeStart > 0
                            ? collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: rangeStart - 1 })
                            : null;
                    } else if (shouldRetainArchiveRows && root.data && typeof root.data === 'object') {
                        for (const sheetKey of targetAliases.sheetKeys) {
                            const sheet = (root.data as Record<string, any>)[sheetKey];
                            if (sheet && typeof sheet === 'object' && 'content' in sheet && Array.isArray(sheet.content)) {
                                rawRestoredSheets[sheetKey] = cloneMessageFieldValue_ACU(sheet);
                            }
                        }
                        sourceSchedule = root.scheduleSummary && typeof root.scheduleSummary === 'object'
                            ? root.scheduleSummary
                            : null;
                        if (Object.keys(rawRestoredSheets).length > 0) {
                            retainedArchiveRows = true;
                        }
                    }
                    const restoredTargetSheets: Record<string, any> = { ...rawRestoredSheets };
                    if (Object.keys(restoredTargetSheets).length > 0) {
                        const rawIdentities = new Set<string>();
                        for (const sheet of Object.values(rawRestoredSheets)) {
                            for (const id of collectSheetIdentityCanonicals_ACU(sheet as Sheet_ACU)) rawIdentities.add(id);
                        }
                        for (const targetKey of targetSheetKeys) {
                            if (restoredTargetSheets[targetKey]) continue;
                            const targetShell = (root.data as Record<string, any> | undefined)?.[targetKey]
                                ?? (currentJsonTableData_ACU as Record<string, any> | null)?.[targetKey];
                            if (!targetShell || typeof targetShell !== 'object' || !Array.isArray(targetShell.content) || targetShell.content.length === 0) {
                                continue;
                            }
                            const matchesRaw = collectSheetIdentityCanonicals_ACU(targetShell as Sheet_ACU).some(id => rawIdentities.has(id));
                            if (matchesRaw) {
                                const headerOnly = cloneMessageFieldValue_ACU(targetShell);
                                headerOnly.uid = targetKey;
                                headerOnly.content = [cloneMessageFieldValue_ACU(targetShell.content[0])];
                                restoredTargetSheets[targetKey] = headerOnly;
                            }
                        }
                        const identityMerge = mergeLegacySheetIdentities_ACU(restoredTargetSheets as TableDataObject_ACU, targetSheetKeys);
                        const remappedFromByTarget = new Map<string, string[]>();
                        for (const remap of identityMerge.remaps) {
                            const list = remappedFromByTarget.get(remap.toKey) || [];
                            list.push(remap.fromKey);
                            remappedFromByTarget.set(remap.toKey, list);
                        }
                        for (const [sheetKey, sheet] of Object.entries(restoredTargetSheets)) {
                            if (sheetKey.startsWith('sheet_') && sheet && typeof sheet === 'object') {
                                sheet.uid = sheetKey;
                            }
                        }
                        const restoredKeys = Object.keys(restoredTargetSheets).filter(key => key.startsWith('sheet_'));
                        if (restoredKeys.length > 0) {
                            prepareManualRefillDataContainer_ACU(msg);
                            const cleaned = msg.TavernDB_ACU_IsolatedData[isolationKey] ??= {};
                            cleaned._acu_storage_version = 2;
                            cleaned.storageFrame ??= { version: 2, logEntries: [] };
                            const existingCleanedCheckpoint = cleaned.storageFrame.checkpoint;
                            const nextCheckpoint: TableCheckpointV2_ACU = existingCleanedCheckpoint?.kind === 'full'
                                ? existingCleanedCheckpoint
                                : {
                                    kind: 'full',
                                    createdAt: root.createdAt,
                                    reason: root.reason,
                                    ...(root.archiveProvenance ? { archiveProvenance: cloneMessageFieldValue_ACU(root.archiveProvenance) } : {}),
                                    data: {
                                        ...(root.data?.mate ? { mate: cloneMessageFieldValue_ACU(root.data.mate) } : {}),
                                    } as TableDataObject_ACU,
                                };
                            Object.assign(nextCheckpoint.data, restoredTargetSheets);
                            if (sourceSchedule) {
                                for (const sheetKey of restoredKeys) {
                                    const candidateKeys = [sheetKey, ...(remappedFromByTarget.get(sheetKey) || [])];
                                    const mergedSummary: Record<string, number> = {};
                                    for (const candidateKey of candidateKeys) {
                                        const entry = sourceSchedule[candidateKey];
                                        if (!entry || typeof entry !== 'object') continue;
                                        for (const field of ['lastFilledAiFloor', 'lastChangedAiFloor', 'lastImportBaselineAiFloor'] as const) {
                                            const value = entry[field];
                                            if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
                                                mergedSummary[field] = mergedSummary[field] === undefined
                                                    ? value
                                                    : Math.max(mergedSummary[field], value);
                                            }
                                        }
                                    }
                                    if (Object.keys(mergedSummary).length > 0) {
                                        nextCheckpoint.scheduleSummary ??= {};
                                        nextCheckpoint.scheduleSummary[sheetKey] = mergedSummary;
                                    }
                                }
                            }
                            if (nextCheckpoint.scheduleSummary) {
                                for (const remap of identityMerge.remaps) {
                                    delete nextCheckpoint.scheduleSummary[remap.fromKey];
                                }
                            }
                            cleaned.storageFrame.checkpoint = nextCheckpoint;
                        }
                    }
                }
            }
            if (changed && frame && (session || (rangeStart > 0 && (!root || archive)))) {
                // 编辑器的列映射必须原样执行，不能把改名当作删列再加列。只保留结构操作，不复制同层行操作。
                const migrations = frame.logEntries.flatMap((entry): TableMutationLogEntryV2_ACU[] => {
                    const operations = entry.operations?.filter(op => op.kind === 'sheet_schema_migrate' && targetSheetKeys.includes(op.sheetKey));
                    return operations?.length ? [{ ...entry, operations, filledSheetKeys: [], groupKeys: [] }] : [];
                });
                const structures = getOrderedFrameSheetCheckpointRecords_ACU(frame).filter(({ checkpoint: cp }) =>
                    cp?.reason === 'schema_change' && targetSheetKeys.includes(cp.sheetKey)
                    && (cp.timeline?.kind === 'sheet_reveal' || cp.timeline?.kind === 'sheet_rebase' || cp.timeline?.kind === 'sheet_introduction'));
                if (structures.length || migrations.length) {
                    prepareManualRefillDataContainer_ACU(msg);
                    const slot = msg.TavernDB_ACU_IsolatedData[isolationKey] ??= {};
                    slot._acu_storage_version = 2;
                    const cleaned: TableStorageFrameV2_ACU = slot.storageFrame ??= { version: 2, logEntries: [] };
                    for (const entry of migrations) {
                        const existing = cleaned.logEntries.find(log => log.seq === entry.seq);
                        if (existing) existing.operations.push(...entry.operations);
                        else cleaned.logEntries.push(entry);
                    }
                    if (migrations.length) cleaned.logEntries.sort((a, b) => a.seq - b.seq);
                    for (const { checkpoint: cp } of structures) {
                        const key = cp.sheetKey;
                        const structure = { ...cp.data, content: [cp.data.content[0]] };
                        const introduced = cp.timeline?.kind === 'sheet_introduction';
                        const stored = root?.data[key] as Sheet_ACU | undefined;
                        let base = introduced ? structure : restoredStructures.get(key) ?? retainedSheets.get(key)
                            ?? (cleaned.checkpoint?.data[key] as Sheet_ACU | undefined)
                            ?? (stored ? { ...stored, content: [stored.content[0]] } : undefined);
                        if (!base) base = (await beforeRange())?.data[key] as Sheet_ACU | undefined;
                        const hiddenAtStart = !base && cp.timeline?.kind === 'sheet_reveal';
                        if (hiddenAtStart) {
                            lifecycle ??= deriveSheetLifecycleFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: rangeStart - 1 });
                            const hidden = lifecycle.statusBySheetKey[key];
                            if (hidden?.status === 'hidden') base = hidden.restoreSourceData;
                            if (!base || (base.content.length === 1 && cp.data.content.length > 1)) {
                                throw new Error(`手动重填找不到表 ${key} 隐藏前的可信数据。`);
                            }
                        }
                        if (!base) throw new Error(`手动重填找不到表 ${key} 变更前的可信数据。`);
                        const sheet = introduced ? structure : reconcileRevealedSheetWithTemplate_ACU(base, structure, key, getCurrentStorageMode()).sheet;
                        restoredStructures.set(key, sheet);
                        if (introduced && getLatestFrameSheetCheckpoint_ACU(cleaned, key)?.commitBatchId === cp.commitBatchId
                            && cp.commitBatchId) continue;
                        // 起点仍隐藏时，首批就需要可写的恢复基底；后面的快照不能覆盖新写入的行。
                        if (hiddenAtStart && session && rangeStart < idx) {
                            const start = candidateChat[rangeStart];
                            prepareManualRefillDataContainer_ACU(start);
                            const startSlot = start.TavernDB_ACU_IsolatedData[isolationKey] ??= {};
                            startSlot._acu_storage_version = 2;
                            const first = startSlot.storageFrame ??= { version: 2, logEntries: [] };
                            appendFrameSheetTimelineEvents_ACU(first, [{ ...cp, data: sheet,
                                timeline: { ...cp.timeline!, activateAtMessageIndex: rangeStart, afterSeq: getMaxFrameSequence_ACU(first) } }]);
                        } else {
                            appendFrameSheetTimelineEvents_ACU(cleaned, [{
                                ...cp, data: sheet, timeline: { ...cp.timeline!, activateAtMessageIndex: idx },
                            }]);
                        }
                    }
                }
            }
            // 跨存档重填：清除所选表的行、旧更正和进度，保留原存档的位置与列身份。
            // 过渡存档已恢复的表优先；存档里没有的表交由普通写入的引入逻辑处理。
            if (session && changed && root?.kind === 'full') {
                for (const key of session.targetSheetKeys) {
                    const sheet = root.data[key] as Sheet_ACU | undefined;
                    if (!sheet?.content?.length) continue;
                    prepareManualRefillDataContainer_ACU(msg);
                    const cleaned = msg.TavernDB_ACU_IsolatedData[isolationKey] ??= {};
                    cleaned._acu_storage_version = 2;
                    cleaned.storageFrame ??= { version: 2, logEntries: [] };
                    const checkpoint = cleaned.storageFrame.checkpoint ??= {
                        kind: 'full', reason: root.reason, createdAt: root.createdAt,
                        data: { mate: root.data.mate },
                    };
                    if (checkpoint.data[key]) continue;
                    checkpoint.data[key] = cloneMessageFieldValue_ACU({ ...sheet, content: [sheet.content[0]] });
                    retainedSheets.set(key, checkpoint.data[key]);
                }
            }
            if (changed) {
                clearedCount++;
                logDebug_ACU(`[手动重填预清理] 已清理消息索引 ${idx} 上选中表的范围内旧数据 (标签: ${isolationKey || '无'})`);
            }
        }

        if (clearedCount > 0) {
            if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
                throw new Error('手动重填预清理写入前聊天已切换，已取消清理。');
            }
            // 旧聊天缺指导表时先保存指导，仍保留原行和索引。指导保存失败不得请求模型。
            if (refillGuide) {
                if (!setChatSheetGuideDataForIsolationKey_ACU(isolationKey, refillGuide, { reason: 'first_fill' })) {
                    throw new Error('手动重填预清理无法保存聊天指导表。');
                }
                if (session && outResult) {
                    liveChatMutated = true;
                    await saveChatToHostStrict_ACU();
                    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) throw new Error('手动重填保存指导表后聊天已切换。');
                }
            }
            // 重填的候选仅供首批建模；直到统一提交复核作用域后才安装，随首批严格保存。
            if (session && outResult) {
                outResult.retainedArchiveRows = retainedArchiveRows;
                outResult.candidateChat = candidateChat;
                outResult.apply = () => {
                    if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) throw new Error('手动重填提交前聊天已切换。');
                    for (const idx of normalizedIndices) {
                        const snapshot = snapshots.get(idx)!;
                        if (JSON.stringify(chat[idx]?.TavernDB_ACU_IsolatedData) !== JSON.stringify(snapshot.isolatedData)) {
                            throw new Error('手动重填范围内的表格已变化，请重新确认。');
                        }
                    }
                    normalizedIndices.forEach(idx => applyCandidateMessageFields_ACU(chat[idx], candidateChat[idx]));
                    return () => {
                        if (!isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) return;
                        normalizedIndices.forEach(idx => restoreMessageFieldSnapshot_ACU(chat[idx], snapshots.get(idx)!));
                    };
                };
                return clearedCount;
            }
            liveChatMutated = true;
            normalizedIndices.forEach(idx => applyCandidateMessageFields_ACU(chat[idx], candidateChat[idx]));
            await saveChatToHostStrict_ACU();
            if (outResult) {
                outResult.retainedArchiveRows = retainedArchiveRows;
            }
            logDebug_ACU(`[手动重填预清理] 共清理 ${clearedCount} 条消息的选中表范围内旧数据，聊天已严格保存。`);
        }
        return clearedCount;
    } catch (error: any) {
        // strict save 失败：仅在仍在原聊天时原位恢复 live chat；
        // 外置向量文件保持未删除。清理失败由调用方按失败语义处理（不恢复已删业务数据）。
        if (liveChatMutated && isChatServiceOperationChatCurrent_ACU(chat, effectiveScope)) {
            snapshots.forEach((snapshot, idx) => restoreMessageFieldSnapshot_ACU(chat[idx], snapshot));
            if (refillGuide) clearChatSheetGuideDataForIsolationKey_ACU({ chat, isolationKey });
            logError_ACU('[手动重填预清理] 清理 strict save 失败，已原位恢复聊天内存状态:', error);
        } else if (liveChatMutated) {
            logError_ACU('[手动重填预清理] 清理 strict save 失败，且期间聊天已切换，跳过回滚以保护当前聊天内存:', error);
        }
        throw error;
    }
}

export async function clearManualRefillSheetDataInRange_ACU(
    targetMessageIndices: number[],
    targetSheetKeys: string[] | null = null,
    outResult?: ManualRefillCleanup_ACU,
    refillGuide?: Record<string, any> | null,
    session?: ManualRefillSessionStateV1_ACU | null,
): Promise<number> {
    if (!Array.isArray(targetSheetKeys) || targetSheetKeys.length === 0) {
        throw new Error('手动重填范围清理必须指定目标表。');
    }
    const initialChat = getChatArray_ACU();
    const isolationKey = getCurrentIsolationKey_ACU();
    const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
    const writeSet = targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
    return runTableWriteTransaction_ACU({
        source: 'system_cleanup',
        reason: 'clearManualRefillSheetDataInRange',
        isolationKey,
        writeSet,
        maintenanceMode: 'exclusive',
    }, () => {
        if (!isChatServiceOperationChatCurrent_ACU(initialChat, operationScope)) {
            throw new Error('手动重填预清理执行前聊天已切换，已取消清理。');
        }
        return clearManualRefillSheetDataInRangeCore_ACU(targetMessageIndices, targetSheetKeys, operationScope, outResult, refillGuide, session);
    });
}

/**
 * 按表清理前把目标 key 扩展为「同一显示名的全部 key 代 + 全部 SQL 物理表名」。
 * 扩展出别名时写日志，方便排查"删了 A 表为什么 B key 的数据也没了"。
 */
function resolveSheetIdentityAliasesForClear_ACU(
    chat: any[],
    isolationKey: string,
    targetSheetKeys: string[],
    logScope: string,
): ReturnType<typeof collectSheetIdentityAliasesForPurge_ACU> {
    const aliases = collectSheetIdentityAliasesForPurge_ACU(chat, isolationKey, targetSheetKeys, currentJsonTableData_ACU as Record<string, any> | null);
    const requested = new Set(targetSheetKeys);
    const expandedKeys = aliases.sheetKeys.filter(sheetKey => !requested.has(sheetKey));
    if (expandedKeys.length > 0) {
        logDebug_ACU(`[${logScope}] 目标表 ${targetSheetKeys.join(', ')} 在历史中存在同名的其它 key 代，一并清理：${expandedKeys.join(', ')}；SQL 表名候选：${aliases.sqlTableNames.join(', ')}`);
    }
    return aliases;
}
