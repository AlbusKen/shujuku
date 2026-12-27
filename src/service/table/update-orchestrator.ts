import { activeNewColumns_ACU, copyNewColumnValues_ACU, type NewColumnBatch_ACU, type NewColumnProgress_ACU } from './new-column-fill';
/**
 * service/table/update-orchestrator.ts — 表格更新编排（service 层：纯业务逻辑）
 * 从 presentation/triggers/update-process.ts 提取。
 * service 层不驱动 UI，只返回结果/状态，presentation 层根据返回值自行决定 UI 操作。
 */

import { currentChatFileIdentifier_ACU, isAutoUpdatingCard_ACU, pendingFinalGenerationGreenlights_ACU, wasStoppedByUser_ACU, _set_isAutoUpdatingCard_ACU, _set_manualExtraHint_ACU, _set_wasStoppedByUser_ACU } from '../runtime/state-manager';
import { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { callCustomOpenAI_ACU, RetryableAiResponseError_ACU } from '../ai/prompt-builder';
import type { TableFillRetryTurn_ACU } from '../ai/prompt-builder/table-fill-retry';
import { clearManualRefillSheetDataInRange_ACU, commitManualRefillSheetSnapshotInRangeAtomic_ACU, ensureManualCatchUpAnchorBeforeTarget_ACU, ensureV2BoundaryCheckpointForRetainedBuffer_ACU, establishManualRefillTemplateRoot_ACU, getChatArray_ACU, readManualRefillSession_ACU, shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU } from '../chat/chat-service';
import { coreApisAreReady_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU, settings_ACU, _set_currentJsonTableData_ACU } from '../runtime/state-manager';
import { captureChatOperationScope_ACU, chatOperationScopeMatches_ACU } from '../runtime/chat-operation-scope';
import { resolveManualUpdateBatchSize_ACU, resolveManualUpdateContextDepth_ACU } from './manual-update-settings';
import { checkAutoMergeTrigger_ACU, prepareAutoMergeBatches_ACU, executeAutoMergeBatch_ACU, finalizeAutoMerge_ACU } from '../summary/merge-logic';
import { ensureStableRowIdsForSheetContent_ACU, filterSheetKeysByTemplateScope_ACU, getChatSheetGuideDataForIsolationKey_ACU, getCurrentChatTemplateScopeState_ACU, getEffectiveSeedRowsForSheet_ACU, getGlobalTemplateSnapshotForCurrentProfile_ACU, resolveTemplateScope_ACU, sanitizeTemplateSnapshotForChat_ACU, shouldUseInitialSeedRows_ACU } from '../template/chat-scope';
import { getEffectiveGlobalTemplateForChat_ACU } from '../template/chat-scope/chat-scope-global-template';
import type { TemplateScope_ACU } from '../template/chat-scope';
import { closeChatSaveCoalescing_ACU, forceFlushChatSave_ACU, openChatSaveCoalescing_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { captureAiMessageSnapshot_ACU, TableFillTargetStaleError_ACU, type AiMessageSnapshot_ACU } from '../../data/gateways/chat-message-snapshot';
import { assertTableFillRequestCurrent_ACU, type TableFillChatView_ACU } from './table-fill-request-guard';
import { loadAllChatMessages_ACU, updateReadableLorebookEntry_ACU } from '../worldbook/pipeline';
import {
    enqueueSummaryVectorIndexFlush_ACU,
} from '../vector/summary-vector-index-flush-queue';
import {
    ensureSummaryVectorMirrorAfterTableFill_ACU,
    publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU,
    rebuildCurrentSummaryVectorIndexNow_ACU,
    snapshotSummaryVectorMirrorExcludingRowsNow_ACU,
    type SummaryVectorMirrorRowRemovalSnapshot_ACU,
} from '../vector/summary-vector-index-rebuild-service';
import { getAggregatedSummaryVectorIndexSnapshot_ACU } from '../vector/summary-vector-index-state-service';
import { getCurrentWorldbookConfig_ACU } from '../settings/settings-readers';
import { isVectorPipelineEnabledForCurrentChat_ACU } from '../fill-mode/fill-mode-gate';

import { countAiMessagesUpToIndex_ACU, getLatestV2FullCheckpointMessageIndex_ACU, resolveTableHistoryStateFromChat_ACU, getLatestAiMessageIndexFromChat_ACU } from './table-history';
import { planManualCatchUpWaves_ACU, type ManualCatchUpPlan_ACU, type ManualCatchUpWave_ACU } from './manual-fill-planner';
import { getFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';
import { allocateStableRowId_ACU, createStableRowIdReservation_ACU } from '../../shared/stable-row-id-allocator';
import { isNonFillAiFloor_ACU, selectFillEligibleIndices_ACU } from '../runtime/message-handler';
import type { ManualRefillProgressV2_ACU, ManualRefillSessionStateV1_ACU } from './storage-frame-v2-types';
import type { ITableStorageProvider, SqlTableApplyScope_ACU, SqlWasmRecoveryOptions_ACU } from '../../shared/table-storage-provider';
import type { TableDataObject_ACU } from '../../shared/models/table-data';
import { createSheetInsertPlan, type EffectiveDDLColumnMap_ACU } from '../../shared/effective-ddl';
import { formatSheetIdentityFailure_ACU, rebindSheetKeysThroughTableAliasesDetailed_ACU, SheetTableAliasResolutionError_ACU, type UnmatchedSheetTableAliasEntry_ACU } from '../../shared/sql-read-resolver';
import { canonicalizeDisplayName_ACU, PhysicalTableNameCollisionError_ACU } from '../../shared/sheet-identity';
import { notifyTableDataUpdated_ACU } from '../../shared/table-data-update-signal';
import { recoverProvisionalBridgeSession_ACU, hasActiveProvisionalBridgeAnywhere_ACU } from './manual-catch-up-provisional-bridge';
import {
  assembleBucketWorkingView_ACU,
  collectV2SchemaBoundaryIndices_ACU,
  commitStagedSheetsAtFullBoundaryAtomic_ACU,
  createTableFillStagingRunContext_ACU,
  detectPreBoundaryCheckpointConflicts_ACU,
  planTableFillBoundaryStaging_ACU,
  publishVerifiedBoundaryHead_ACU,
  readOriginalFullFrameFingerprint_ACU,
  splitMessageIndicesAtBoundary_ACU,
  splitMessageIndicesAtSchemaBoundaries_ACU,
  type BoundarySegment_ACU,
  type TableFillBoundaryDiagnosticCode_ACU,
  type TableFillBoundaryStagingPlan_ACU,
  type TableFillStagingRunContext_ACU,
} from './table-fill-boundary-staging';
import { createTableFillStagingSession_ACU, type TableFillStagingSession_ACU } from './table-fill-staging-session';
import { getTableDataFingerprint_ACU } from './table-data-upgrade-audit';

import { isSummaryOrOutlineTable_ACU, logDebug_ACU, logError_ACU, logWarn_ACU, parseTableTemplateJson_ACU } from '../../shared/utils';
import { startRuntimePerformanceSpan_ACU } from '../../shared/runtime-performance';
import { extractAutoFillErrorDetails_ACU, logAutoFillSkip_ACU, logAutoFillStage_ACU } from '../../shared/trigger-diagnostics';
import { showUiSurfaceToast_ACU } from '../../shared/ui-surface-registry';
import { createLorebookReadContext_ACU, type LorebookReadContext_ACU } from '../worldbook/read-context';
import { abortableDelay } from '../../shared/abortable-delay';

import { applyTableDelta_ACU, isDeltaTagData_ACU } from './table-delta';
import { buildIncrementalSheetOperationsFromDiff_ACU } from './sheet-diff-operations';
/**
 * 表名标准化：trim 后空串视为无效键
 */
function normalizeTableNameForPresetLookup_ACU(name: any): string {
    const trimmed = String(name ?? '').trim();
    return trimmed;
}

/**
 * 根据起始表的名称，查找表级 API 预设覆盖
 * @returns 预设名称，空字符串表示使用全局 tableApiPreset
 */
export function resolveTableApiPresetOverride_ACU(tableName: any): string {
    const normalizedName = normalizeTableNameForPresetLookup_ACU(tableName);
    if (!normalizedName) return '';
    const overrides = settings_ACU.tableApiPresetOverridesByName;
    if (!overrides || typeof overrides !== 'object') return '';
    const preset = overrides[normalizedName];
    return (typeof preset === 'string' && preset.trim()) ? preset.trim() : '';
}
import { checkIfFirstTimeInit_ACU, ensureLegacyStorageMigratedBeforeWrite_ACU } from './table-service';
import { resolveV2ReplayRoot_ACU } from './storage-frame-v2-root';
import { findLatestTransitionCheckpoint_ACU, transitionSkippedUnknownOperations_ACU } from './compat-transition-checkpoint';
import { assertSingleActiveFullCheckpointV2_ACU, assertWriteTargetNotBeforeReplayRoot_ACU, buildReplacementPurgedCandidateChat_ACU, buildUnreadableOnlyPurgedCandidateChat_ACU, collectV2FullCheckpointIndices_ACU, hasAnyV2Checkpoint_ACU, isDemotedTemplateOnlyEmptyShellChatV2_ACU } from './storage-frame-v2-persist';
import { parseAndApplyTableEditsToData_ACU, prepareAIInput_ACU } from '../ai/prompt-builder';
import {
    extractTableEditTagContent_ACU,
    isEmptyOrSqlCommentOnlyTableEdit_ACU,
    isSqlContent,
    normalizeTableEditContent_ACU,
} from '../ai/prompt-builder/table-edit-parser';
import { buildGuidedBaseDataFromSheetGuide_ACU, clearChatSheetGuideDataForIsolationKey_ACU, getSortedSheetKeys_ACU } from '../template/chat-scope';
import { isSqliteMode } from './storage-mode';
import type { TableMutationOperationV2_ACU } from './storage-frame-v2-types';
import { applySqlEditsToTableDataSnapshot_ACU, assertNoHiddenPhysicalColumnMutations_ACU, attachSqlScopeReservedRowIdsBySheetKey_ACU, buildSqlSheetBatchOperations_ACU, captureSqlTableApplyScope_ACU, extractRowIdsFromSqlSheetBatch_ACU, extractTableNamesFromStatements, mapSqlTableNamesToSheetKeys_ACU, normalizeSqlStatementsForRuntimeLog_ACU, rebindSqlMutationIdentifiers_ACU, splitSqlStatements, SqliteWasmRecoveryAbortedError_ACU, SqliteWasmRecoveryBlockedError_ACU, SqlRowIdMaterializationError_ACU, SqlRuntimeSchemaInvalidError_ACU, SqlRuntimeSnapshotError_ACU } from './sql-table-service';
import { isSqliteWasmCrashError_ACU } from '../../data/sqlite/sqlite-engine';
import { hasMalformedV2FrameInChat_ACU, hasStructuralReplayCompatibilityRepairs_ACU, hasUnanchoredReplayArtifactsForChatV2_ACU, hasV2StateMutationsAfterMessageIndex_ACU, loadTableStateFromFramesV2Detailed_ACU, validateCurrentChatTableRecovery_ACU } from './storage-frame-v2-replay';
import * as storageStrategyModule_ACU from './table-storage-strategy';
import { createDetachedSqlTableService_ACU, ensureStorageProviderReady_ACU, getStorageProvider, reloadStorageProvider } from './table-storage-strategy';
import { applySpecialIndexSequenceToSummaryTables_ACU } from '../runtime/helpers-remaining';
import { isSameSheetHeader_ACU } from '../template/guide-metadata-overlay';
import { captureTableRuntimeRevisionForWriteSet_ACU } from './table-write-transaction';
import { runTableUpdateCommit_ACU, type TableUpdateCommitApplyResult_ACU, type TableUpdateCommitErrorCategory_ACU } from './table-update-commit';
import { flushRuntimeOnlyPendingChanges_ACU } from './runtime-only-pending-flush';
import {
    buildV2RecoveryCommitOptions_ACU,
    commitPreparedV2Recovery_ACU,
    createV2HistoryRewriteState_ACU,
    decoratePostRewriteFailureError_ACU,
    evaluateRecoveryBackupRestoreEligibility_ACU,
    formatCurrentTableArchiveBlockedMessage_ACU,
    hasAnyBlockingRecoveryBackup_ACU,
    hasAnySheetDataRows_ACU,
    hasPostCutoffTransitionMutations_ACU,
    prepareV2Recovery_ACU,
    requiresUserConfirmationForInPlaceV2Recovery_ACU,
    tryAutoEstablishCurrentTableArchive_ACU,
    type V2HistoryRewriteState_ACU,
    type V2RecoverySummary_ACU,
} from './table-v2-recovery-service';
import type { ChatOperationScopeSnapshot_ACU } from '../runtime/chat-operation-scope';
import { isV2TagData_ACU, resolveTableStorageStrategy_ACU } from './storage-strategy-resolver';
import { getHiddenChronicleRowIdsAfterBigSummaryInsert_ACU } from '../flight-mode/flight-mode-hidden-rows';
import { getCurrentFlightModeState_ACU, stageFlightModeHiddenRowIds_ACU } from '../flight-mode/flight-mode-state';

interface ManualRefillSummaryVectorCleanup_ACU {
    sourceTableKey: string;
    removedRowIds: string[];
    replaceAll?: boolean;
}

function collectSheetContentRowIds_ACU(sheet: any): string[] {
    const content = Array.isArray(sheet?.content) ? sheet.content : [];
    if (content.length < 2) return [];
    const header = Array.isArray(content[0]) ? content[0] : [];
    let rowIdIndex = header.findIndex((cell: any) => String(cell || '').trim().toLowerCase() === 'row_id');
    if (rowIdIndex < 0) rowIdIndex = 0;
    const ids: string[] = [];
    for (let i = 1; i < content.length; i += 1) {
        const row = content[i];
        const rowId = String(Array.isArray(row) ? row[rowIdIndex] : '').trim();
        if (rowId) ids.push(rowId);
    }
    return ids;
}

function collectCurrentIndexedSummaryRowIds_ACU(sourceTableKey: string): string[] {
    const ids = new Set<string>(collectSheetContentRowIds_ACU((currentJsonTableData_ACU as any)?.[sourceTableKey]));
    const currentIndex = getAggregatedSummaryVectorIndexSnapshot_ACU()?.summaryVectorIndexState || null;
    if (
        currentIndex
        && (!currentIndex.sourceTableKey || currentIndex.sourceTableKey === sourceTableKey)
        && Array.isArray(currentIndex.rows)
    ) {
        for (const row of currentIndex.rows) {
            if (row?.status === 'removed') continue;
            const rowId = String((row as any).rowId || row.rowKey || '').trim();
            if (rowId) ids.add(rowId);
        }
    }
    return Array.from(ids);
}

function isManualRefillSummaryVectorEnabled_ACU(): boolean {
    if (!isVectorPipelineEnabledForCurrentChat_ACU()) return false;
    const worldbook = getCurrentWorldbookConfig_ACU();
    if (worldbook.summaryVectorMirrorEnabled === false) return false;
    return true;
}

function collectManualRefillSummarySourceTableKeys_ACU(targetSheetKeys: string[]): string[] {
    const tableData = currentJsonTableData_ACU || {};
    return [...new Set(targetSheetKeys)].filter((sheetKey) => {
        const table = (tableData as any)[sheetKey];
        return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name));
    });
}

function chatHasSummaryVectorMirrorFrameInIsolation_ACU(
    chat: any[] | null | undefined,
    isolationKey: string,
    sourceTableKey?: string,
): boolean {
    if (!Array.isArray(chat)) return false;
    for (const message of chat) {
        if (!message || message.is_user) continue;
        const tagData = readIsolatedTagData_ACU(message, isolationKey);
        if (!isV2TagData_ACU(tagData)) continue;
        const mirror = tagData.storageFrame?.summaryVectorIndexFrame;
        if (!mirror || typeof mirror !== 'object') continue;
        if (!sourceTableKey || !mirror.sourceTableKey || mirror.sourceTableKey === sourceTableKey) {
            return true;
        }
    }
    return false;
}

function collectManualRefillSummaryVectorCleanup_ACU(targetMessageIndices: number[], targetSheetKeys: string[]): ManualRefillSummaryVectorCleanup_ACU[] {
    const summarySourceTableKeys = collectManualRefillSummarySourceTableKeys_ACU(targetSheetKeys);
    if (summarySourceTableKeys.length === 0) return [];

    const sourceTableKeySet = new Set(summarySourceTableKeys);
    const removedRowIdsBySourceTable = new Map(summarySourceTableKeys.map((sheetKey) => [sheetKey, new Set<string>()]));
    const replaceAllBySourceTable = new Set<string>();
    const markReplaceAll = (sheetKeys: Iterable<string>, reason: string): void => {
        for (const key of sheetKeys) {
            if (!replaceAllBySourceTable.has(key)) {
                replaceAllBySourceTable.add(key);
                logWarn_ACU(`[Manual Refill] ${reason}`);
            }
        }
    };
    const chat = getChatArray_ACU();
    const isolationKey = getCurrentIsolationKey_ACU();
    for (const messageIndex of targetMessageIndices) {
        const message = chat?.[messageIndex];
        const frame = readIsolatedTagData_ACU(message, isolationKey)?.storageFrame;
        for (const entry of Array.isArray(frame?.logEntries) ? frame.logEntries : []) {
            for (const operation of Array.isArray(entry?.operations) ? entry.operations : []) {
                const rowOperation = operation as { kind?: string; sheetKey?: string; rowId?: string };
                const kind = String(rowOperation.kind || '');
                const sheetKey = String(rowOperation.sheetKey || '');
                if (kind === 'row_upsert' || kind === 'row_delete') {
                    if (!sourceTableKeySet.has(sheetKey)) continue;
                    const rowId = String(rowOperation.rowId || '').trim();
                    if (!rowId) {
                        markReplaceAll([sheetKey], `纪要表 ${sheetKey} 的 ${kind} 缺少历史 row_id，降级为使旧索引失效并整表重建。`);
                        continue;
                    }
                    removedRowIdsBySourceTable.get(sheetKey)!.add(rowId);
                    continue;
                }
                if (kind === 'meta_update') continue;
                if (kind === 'sql_sheet_batch') {
                    if (!sourceTableKeySet.has(sheetKey)) continue;
                    const extracted = extractRowIdsFromSqlSheetBatch_ACU(operation);
                    if (!extracted.ok) {
                        const extractedError = 'error' in extracted ? extracted.error : '无法提取 row_id';
                        markReplaceAll([sheetKey], `纪要表 ${sheetKey} 的 sql_sheet_batch 无法精确提取历史 row_id（${extractedError}），降级为使旧索引失效并整表重建。`);
                        continue;
                    }
                    extracted.rowIds.forEach((rowId) => removedRowIdsBySourceTable.get(sheetKey)!.add(rowId));
                    continue;
                }
                if (kind === 'sheet_replace') {
                    if (!sourceTableKeySet.has(sheetKey)) continue;
                    replaceAllBySourceTable.add(sheetKey);
                    collectCurrentIndexedSummaryRowIds_ACU(sheetKey).forEach((rowId) => {
                        removedRowIdsBySourceTable.get(sheetKey)!.add(rowId);
                    });
                    continue;
                }
                if (kind === 'data_replace' || kind === 'sql_batch' || kind === 'table_edit_dsl') {
                    markReplaceAll(summarySourceTableKeys, `重填范围内存在 ${kind} 操作，无法按行归属纪要表历史 row_id，降级为使旧索引失效并整表重建。`);
                    continue;
                }
                if (sourceTableKeySet.has(sheetKey)) {
                    markReplaceAll([sheetKey], `纪要表 ${sheetKey} 包含 ${kind || 'unknown'} 操作，无法精确提取历史 row_id，降级为使旧索引失效并整表重建。`);
                    continue;
                }
                if (!kind || !sheetKey) {
                    markReplaceAll(summarySourceTableKeys, `重填范围内存在缺少类型或表键的操作（${kind || 'unknown'}），降级为使旧索引失效并整表重建。`);
                    continue;
                }
            }
        }
    }

    const currentIndex = getAggregatedSummaryVectorIndexSnapshot_ACU()?.summaryVectorIndexState || null;
    return summarySourceTableKeys.flatMap((sourceTableKey) => {
        let replaceAll = replaceAllBySourceTable.has(sourceTableKey);
        const hasLegacyIndex = currentIndex?.sourceTableKey === sourceTableKey
            && Array.isArray(currentIndex.rows)
            && currentIndex.rows.some((row) => row.status !== 'removed');
        const hasV2Mirror = chatHasSummaryVectorMirrorFrameInIsolation_ACU(chat, isolationKey, sourceTableKey);
        const hasCurrentIndex = hasLegacyIndex || hasV2Mirror;
        const extractedBeforeReplaceAll = removedRowIdsBySourceTable.get(sourceTableKey)?.size || 0;
        if (hasCurrentIndex && extractedBeforeReplaceAll === 0 && !replaceAll) {
            replaceAll = true;
            logWarn_ACU(`[Manual Refill] 纪要表 ${sourceTableKey} 存在旧向量索引但重填范围内未提取到纪要行变更，降级为使旧索引失效并整表重建。`);
        }
        if (replaceAll) {
            collectCurrentIndexedSummaryRowIds_ACU(sourceTableKey).forEach((rowId) => {
                removedRowIdsBySourceTable.get(sourceTableKey)!.add(rowId);
            });
        }
        const removedRowIds = Array.from(removedRowIdsBySourceTable.get(sourceTableKey) || []).sort();
        return [{ sourceTableKey, removedRowIds, replaceAll }];
    });
}

function collectManualRefillExcludedSummaryRowIds_ACU(cleanups: ManualRefillSummaryVectorCleanup_ACU[]): string[] {
    return [...new Set(cleanups.flatMap((cleanup) => cleanup.removedRowIds.map((rowId) => String(rowId || '').trim()).filter(Boolean)))].sort();
}

async function snapshotManualRefillSummaryVectors_ACU(
    cleanups: ManualRefillSummaryVectorCleanup_ACU[],
    chatIdentity?: ManualRefillChatIdentity_ACU,
): Promise<{ snapshot: SummaryVectorMirrorRowRemovalSnapshot_ACU | null; warning?: TableUpdatePostCommitWarning_ACU }> {
    if (!isManualRefillSummaryVectorEnabled_ACU()) return { snapshot: null };
    const excludedRowIds = collectManualRefillExcludedSummaryRowIds_ACU(cleanups);
    const replaceAll = cleanups.some((cleanup) => cleanup.replaceAll === true);
    if (excludedRowIds.length === 0 && !replaceAll) return { snapshot: null };
    const sourceTableKey = cleanups[0]?.sourceTableKey;
    const identityFields = chatIdentity
        ? { chatIdentity: chatIdentity.storageIdentity, chatFileIdentifier: chatIdentity.chatFileIdentifier }
        : {};
    try {
        const snapshot = await snapshotSummaryVectorMirrorExcludingRowsNow_ACU({
            excludedRowIds,
            sourceTableKey,
            ...(replaceAll ? { excludeAllCurrentRows: true } : {}),
        });
        if (
            replaceAll
            && snapshot.kind === 'none'
            && sourceTableKey
            && chatHasSummaryVectorMirrorFrameInIsolation_ACU(getChatArray_ACU(), getCurrentIsolationKey_ACU(), sourceTableKey)
        ) {
            return { snapshot: { kind: 'invalidate', sourceTableKey, ...identityFields } };
        }
        if (snapshot.kind !== 'none' && chatIdentity) {
            return {
                snapshot: {
                    ...snapshot,
                    chatIdentity: snapshot.chatIdentity || chatIdentity.storageIdentity,
                    chatFileIdentifier: snapshot.chatFileIdentifier || chatIdentity.chatFileIdentifier,
                },
            };
        }
        return { snapshot };
    } catch (error: any) {
        const reason = sanitizeRetryFeedback_ACU(error?.message || String(error || 'unknown'), MAX_WARN_ERROR_LENGTH_ACU);
        const message = `纪要向量索引清理前拍摄快照失败（${reason}），已降级为使旧索引失效并在重填完成后整表重建。`;
        logWarn_ACU(`[Manual Refill] ${message}`);
        return {
            snapshot: sourceTableKey ? { kind: 'invalidate', sourceTableKey, ...identityFields } : null,
            warning: { code: 'summary_vector_index_failed', message },
        };
    }
}

async function publishManualRefillSummaryVectors_ACU(
    snapshot: SummaryVectorMirrorRowRemovalSnapshot_ACU | null,
    isolationKey: string,
    expectedChatIdentity?: ManualRefillChatIdentity_ACU,
): Promise<{ ok: true; warning?: TableUpdatePostCommitWarning_ACU } | { ok: false; error: string }> {
    if (!snapshot) return { ok: true };
    if (expectedChatIdentity && !checkManualRefillChatIdentity_ACU(getChatArray_ACU(), expectedChatIdentity).sameChat) {
        return {
            ok: false,
            error: '手动重填清理后检测到聊天已切换，已停止发布纪要向量索引。',
        };
    }
    let firstFailureReason = '';
    let firstFailureCode = '';
    try {
        const result = await publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU(snapshot);
        if (result.success) return { ok: true };
        firstFailureCode = String(result.reason || '');
        firstFailureReason = result.errors.join('; ') || result.reason || '纪要表清理后交火索引发布失败。';
    } catch (error: any) {
        firstFailureReason = error?.message || String(error || '纪要表清理后交火索引发布异常。');
    }

    if (
        firstFailureCode === 'chat_switched'
        || (expectedChatIdentity && !checkManualRefillChatIdentity_ACU(getChatArray_ACU(), expectedChatIdentity).sameChat)
    ) {
        return {
            ok: false,
            error: '发布纪要向量索引期间检测到聊天已切换，已停止索引操作。',
        };
    }

    if (snapshot.kind === 'none') {
        const reason = sanitizeRetryFeedback_ACU(firstFailureReason, MAX_WARN_ERROR_LENGTH_ACU);
        const message = `纪要向量索引清理未完成（${reason}），将在重填完成后重试重建。`;
        logWarn_ACU(`[Manual Refill] ${message}`);
        return { ok: true, warning: { code: 'summary_vector_index_failed', message } };
    }

    let invalidateFailureReason = firstFailureReason;
    let invalidateFailureCode = firstFailureCode;
    if (snapshot.kind === 'ready') {
        try {
            const fallbackResult = await publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU({
                kind: 'invalidate',
                sourceTableKey: snapshot.sourceTableKey,
                ...(expectedChatIdentity ? {
                    chatIdentity: expectedChatIdentity.storageIdentity,
                    chatFileIdentifier: expectedChatIdentity.chatFileIdentifier,
                } : {}),
            });
            if (fallbackResult.success) {
                const reason = sanitizeRetryFeedback_ACU(firstFailureReason, MAX_WARN_ERROR_LENGTH_ACU);
                const message = `纪要向量索引按行清理失败（${reason}），已使旧索引失效，将在重填完成后整表重建。`;
                logWarn_ACU(`[Manual Refill] ${message}`);
                return { ok: true, warning: { code: 'summary_vector_index_failed', message } };
            }
            invalidateFailureCode = String(fallbackResult.reason || '');
            invalidateFailureReason = fallbackResult.errors.join('; ') || fallbackResult.reason || '使旧交火索引失效失败。';
        } catch (fallbackError: any) {
            invalidateFailureReason = fallbackError?.message || String(fallbackError || '使旧交火索引失效异常。');
        }
    }

    if (
        invalidateFailureCode === 'chat_switched'
        || (expectedChatIdentity && !checkManualRefillChatIdentity_ACU(getChatArray_ACU(), expectedChatIdentity).sameChat)
    ) {
        return {
            ok: false,
            error: '使旧纪要向量索引失效期间检测到聊天已切换，已停止索引操作。',
        };
    }

    const hasRemainingOldMirror = chatHasSummaryVectorMirrorFrameInIsolation_ACU(
        getChatArray_ACU(),
        isolationKey,
        snapshot.sourceTableKey,
    );
    if (!hasRemainingOldMirror) {
        const reason = sanitizeRetryFeedback_ACU(invalidateFailureReason, MAX_WARN_ERROR_LENGTH_ACU);
        const message = `纪要向量索引清理未完成（${reason}），当前聊天无残留旧索引帧，将在重填完成后重试重建。`;
        logWarn_ACU(`[Manual Refill] ${message}`);
        return { ok: true, warning: { code: 'summary_vector_index_failed', message } };
    }

    return {
        ok: false,
        error: `手动重填清理后无法使旧纪要向量索引失效（${invalidateFailureReason}），为防止召回已清理的旧行，已停止本次重填。`,
    };
}

function findModifiedSummaryTableKey_ACU(tableData: Record<string, any>, modifiedKeys: string[]): string | undefined {
    return modifiedKeys.find((sheetKey) => {
        const table = tableData?.[sheetKey];
        return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name));
    });
}

/**
 * 填表完成后的向量收尾：
 * - 手动重填完成必须按当前纪要表 rebuild_repair。清楼层后 head 仍可能带着旧 rowId，
 *   ensure 会因 vector_data_present 跳过，flush 又把这些 id 当成 alreadyMirrored，快照不会更新。
 * - 自动填表：当前环境没有任何交火向量镜像时直接 initial 重建；已有镜像时再按改动过的纪要表入队增量 flush。
 */
export async function runSummaryVectorFollowupAfterTableFill_ACU(options: {
    tableData: Record<string, any>;
    modifiedKeys: string[];
    sourceTableKeys?: string[];
    targetMessageIndex?: number;
    reason: string;
}): Promise<TableUpdatePostCommitWarning_ACU[]> {
    if (options.reason === 'manual_refill_complete') {
        const worldbook = getCurrentWorldbookConfig_ACU();
        if (!isVectorPipelineEnabledForCurrentChat_ACU()) return [];
        if (worldbook.summaryVectorMirrorEnabled === false) return [];
        try {
            const result = await rebuildCurrentSummaryVectorIndexNow_ACU({ reason: 'rebuild_repair' });
            if (!result.success) {
                const reason = sanitizeRetryFeedback_ACU(
                    result.errors.join('; ') || result.reason || 'unknown',
                    MAX_WARN_ERROR_LENGTH_ACU,
                );
                const message = `手动重填已完成，但纪要向量索引重建失败：${reason}。请稍后手动重建向量索引，无需重新填表。`;
                logWarn_ACU(`[交火模式纪要索引] ${message}`);
                return [{ code: 'summary_vector_index_failed', message }];
            }
        } catch (error: any) {
            const reason = sanitizeRetryFeedback_ACU(error?.message || String(error || 'unknown'), MAX_WARN_ERROR_LENGTH_ACU);
            const message = `手动重填已完成，但纪要向量索引重建异常：${reason}。请稍后手动重建向量索引，无需重新填表。`;
            logWarn_ACU('[交火模式纪要索引] 手动重填完成后交火索引重建异常:', error?.message || error);
            return [{ code: 'summary_vector_index_failed', message }];
        }
        return [];
    }

    const ensured = await ensureSummaryVectorMirrorAfterTableFill_ACU();
    if (ensured.attempted) return [];
    if (!isVectorPipelineEnabledForCurrentChat_ACU()) return [];

    const sourceTableKeys = options.sourceTableKeys?.length
        ? [...new Set(options.sourceTableKeys.filter(Boolean))]
        : [findModifiedSummaryTableKey_ACU(options.tableData, options.modifiedKeys)].filter((key): key is string => !!key);

    for (const sourceTableKey of sourceTableKeys) {
        const result = await enqueueSummaryVectorIndexFlush_ACU({
            sourceTableKey,
            reason: options.reason,
        });
        if (result.skipped) {
            logWarn_ACU(`[交火模式纪要索引] 填表完成后防抖归档被跳过：${result.reason || 'unknown'}, scopeKey=${result.scopeKey || ''}`);
            continue;
        }
        if (result.queued) {
            logDebug_ACU(`[交火模式纪要索引] 填表完成后已入队防抖归档, scopeKey=${result.scopeKey}, debounceUntil=${result.debounceUntil}`);
        }
    }
    return [];
}

// ============================================================
// 类型定义：返回值 + 进度事件（service 层不驱动 UI）
// ============================================================

/** 卡片更新进度事件阶段 */
export type CardUpdatePhase =
    | 'preparing'        // 准备 AI 输入
    | 'calling_ai'       // 调用 AI（含重试信息）
    | 'parsing'          // 解析 AI 返回
    | 'saving'           // 保存到聊天记录
    | 'chunk_done'       // 分块处理成功（import 模式）
    | 'complete'         // 完成
    | 'retry'            // 重试中
    | 'error';           // 出错

/** 卡片更新进度事件 */
export interface CardUpdateProgressEvent {
    phase: CardUpdatePhase;
    attempt?: number;
    maxRetries?: number;
    message?: string;
    currentBatch?: number;
    totalBatches?: number;
}

/** 批处理进度上下文 */
export interface BatchUpdateProgressContext {
    currentBatch: number;
    totalBatches: number;
    batchBaseSnapshot?: Record<string, any>;
    /** 自动计划统一在所有组完成后执行 purge，批次不得提前消费清理的滚动阈值。 */
    planManaged?: boolean;
    chatView?: TableFillChatView_ACU;
    /** 本批写入目标早于后续 V2 状态/结构变更帧：使用历史楼层基底与 detached SQLite 执行。 */
    historicalBoundedSql?: boolean;
}

/** 表格提交后的派生刷新告警；不得作为重新执行表格变更的依据。 */
export interface TableUpdatePostCommitWarning_ACU {
    code: 'worldbook_sync_failed' | 'summary_vector_index_failed';
    message: string;
}

/** 只隔离已完成表格提交之后的刷新错误，不参与模型或表格提交重试。 */
export async function refreshCommittedWorldbook_ACU(tableData: Record<string, any>): Promise<TableUpdatePostCommitWarning_ACU[]> {
    try {
        await updateReadableLorebookEntry_ACU(true, false, null, tableData);
        return [];
    } catch (error: any) {
        const reason = sanitizeRetryFeedback_ACU(error?.message || String(error), MAX_WARN_ERROR_LENGTH_ACU);
        const message = `表格已保存，但世界书刷新失败：${reason}。请仅重试世界书同步，无需重新填表。`;
        logWarn_ACU(`[TableUpdate] ${message}`);
        return [{ code: 'worldbook_sync_failed', message }];
    }
}

/** executeCardUpdateCore 的返回值 */
export interface CardUpdateResult {
    success: boolean;
    modifiedKeys: string[];
    /** 仅在提交后刷新失败时出现；success 与 modifiedKeys 仍表示表格变更结果。 */
    postCommitWarnings?: TableUpdatePostCommitWarning_ACU[];
    tableData?: Record<string, any>;
    error?: string;
    errorCategory?: TableUpdateCommitErrorCategory_ACU;
    aborted?: boolean;
    /** 本次提交是否把 manualRefillSessionV1 随表格事务一起严格持久化到聊天。 */
    sessionPersisted?: boolean;
    /**
     * 面向 UI/恢复诊断的稳定失败分类；不得解析 error 文案。
     * 与 ManualUpdateResult.diagnosticCode 同一套治理约定。
     */
    diagnosticCode?: WriteTargetAdmissionDiagnosticCode_ACU;
    /** 稳定结构化诊断上下文（与 diagnosticCode 成对出现）。 */
    diagnostic?: WriteTargetAdmissionDiagnostic_ACU;
}

/** processUpdatesBatch 的返回值 */
export interface BatchUpdateResult {
    success: boolean;
    aborted?: boolean;
    postCommitWarnings?: TableUpdatePostCommitWarning_ACU[];
    failedBatch?: number;
    error?: string;
    /** 稳定失败分类，供 UI 与日志按 code 判断，不解析 error 文案。 */
    diagnosticCode?: WriteTargetAdmissionDiagnosticCode_ACU;
    /** 稳定结构化诊断上下文（与 diagnosticCode 成对出现）。 */
    diagnostic?: WriteTargetAdmissionDiagnostic_ACU;
}

/** 写目标回放根准入诊断码（稳定契约，禁止改字符串值）。 */
export type WriteTargetAdmissionDiagnosticCode_ACU =
    | 'table_fill_target_stale'
    | 'write_target_before_replay_root'
    | 'staging_runner_unavailable';

/** 写目标回放根准入的稳定结构化诊断字段。 */
export interface WriteTargetAdmissionDiagnostic_ACU {
    /** 准入发生时所在的执行路径。 */
    executionPath: 'legacy_auto' | 'grouped_auto' | 'manual' | 'import';
    /** 本次写目标楼层。 */
    targetMessageIndex: number;
    /** 最新 V2 full checkpoint（replay 根）楼层；无根时为 -1。 */
    latestReplayRootIndex: number;
    /** 分组 id（自动 grouped/staging 路径），非分组路径为 0。 */
    groupId?: number;
    /** 是否需要边界 staging（跨 replay 根）。 */
    requiresBoundaryStaging?: boolean;
}

/** 手动填表 / 追平读不出时的选择回调请求（服务层不引用界面层，由界面层注入）。 */
export interface ManualV2UnreadableChoiceRequest_ACU {
    actionText: string;
    isolationKey: string;
    scopeBefore: ChatOperationScopeSnapshot_ACU;
    rewriteState: V2HistoryRewriteState_ACU;
    runtimeTableData: TableDataObject_ACU | null;
}

/** 手动填表 / 追平读不出时的选择回调结果。 */
export type ManualV2UnreadableChoiceResult_ACU =
    | { status: 'not_needed' }
    | {
        status: 'committed';
        rewriteKind: NonNullable<V2HistoryRewriteState_ACU['rewriteKind']>;
        dataWasReset: boolean;
        notice?: string;
    }
    | { status: 'cancelled' }
    | {
        status: 'stopped';
        outcome: string;
        committedToOriginalChat: boolean;
        error: string;
    }
    | { status: 'error_fallback'; error: string };

/** orchestrateManualUpdate 的返回值 */
export interface ManualUpdateResult {
    success: boolean;
    error?: string;
    /** 用户在恢复确认或读不出选择中主动取消（零写入、不按失败报错）。 */
    cancelled?: boolean;
    postCommitWarnings?: TableUpdatePostCommitWarning_ACU[];
    /** 是否触发了自动合并 */
    autoMergeTriggered?: boolean;
    autoMergeSuccess?: boolean;
    checkpointWarning?: string;
    outcome?: 'complete' | 'no_work' | 'stopped' | 'sync_pending' | 'blocked' | 'integrity_failed' | 'progress_metadata_failed';
    committedBucketCount?: number;
    /** 是否至少有一个 bucket 已严格提交到聊天记录。 */
    dataCommitted?: boolean;
    /** 至少一次终态 bounded replay 已确认可读取已提交状态。 */
    replayVerified?: boolean;
    /** terminal manualRefillProgress 是否已严格保存。 */
    terminalProgressSaved?: boolean;
    /** 面向 UI/恢复诊断的稳定失败分类；不得依赖错误文案解析。 */
    diagnosticCode?: 'anchor_preflight_blocked' | 'replay_anchor_missing' | 'replay_missing_selected_sheet' | 'replay_requires_checkpoint_convergence' | 'replay_data_mismatch' | 'replay_failed' | 'catch_up_migration_failed' | 'catch_up_migration_reload_failed' | 'catch_up_migration_changed_topology' | 'catch_up_runtime_changed_after_confirmation' | 'provisional_bridge_required' | 'provisional_baseline_unreconstructable' | 'provisional_bridge_conflict' | 'bridge_finalize_failed' | 'bridge_replay_mismatch' | 'provisional_recovery_required' | 'stale_bucket_after_boundary_checkpoint' | 'staging_plan_failed' | 'boundary_commit_failed' | TableFillBoundaryDiagnosticCode_ACU;
    catchUpPlan?: ManualCatchUpPlan_ACU;
    /** 本次手动重填会话的 runId（fresh 或 resume 均返回，便于断点续跑与清理）。 */
    manualRefillSessionRunId?: string;
    /** 本次执行是否从已落盘的 manualRefillSessionV1 断点续跑。 */
    resumedFromSession?: boolean;
    /** 锚点前移保存返回后检测到切换时的落盘确认态：true=仅切隔离标识且已保存到原聊天；false=保存期间已切聊天无法确认。 */
    anchorPreflightSavedBeforeSwitch?: boolean;
    /** 锚点前移目标消息索引（与 anchorPreflightSavedBeforeSwitch 配对透传）。 */
    anchorPreflightCheckpointMessageIndex?: number;
    /** 建档备份或过渡根保留旧记录的轻提示（仅原操作成功后由 UI 展示一次）。 */
    currentTableArchiveNotice?: string;
    /** K2：以当前表格建立新存档时检测到的根前不可读旧记录条数。 */
    unreadableOldRecordCount?: number;
    /** R3B：跨完整存档追平时因存档已有新内容而跳过存档前楼层的表及跳过的 AI 楼层。 */
    skippedPreBoundaryFloors?: Array<{
        sheetKey: string;
        sheetName: string;
        skippedAiFloors: number[];
        resumeFromAiFloor: number;
    }>;
    /** R3B：跳过存档前楼层的轻提示文案（已并入 currentTableArchiveNotice 供现有界面提示展示）。 */
    skippedPreBoundaryNotice?: string;
}

export interface ManualCatchUpPlanningResult_ACU {
    success: boolean;
    error?: string;
    plan?: ManualCatchUpPlan_ACU;
}

type SettleStagedBoundaryResult_ACU =
    | { ok: true }
    | {
        ok: false;
        /** 汇合是否已原子写入并严格保存到聊天；为 true 时表示仅运行时发布失败，聊天已落盘。 */
        persistedToChat: boolean;
        error: string;
        diagnosticCode?: ManualUpdateResult['diagnosticCode'];
    };

async function settleStagedBoundaryAndPublish_ACU(
    stagingRun: TableFillStagingRunContext_ACU,
    originalFullIndex: number,
    session: TableFillStagingSession_ACU | null,
    signal?: AbortSignal,
    chatView?: TableFillChatView_ACU,
    manualRefillSessionV1?: ManualRefillSessionStateV1_ACU,
): Promise<SettleStagedBoundaryResult_ACU> {
    const actuallyStagedSheetKeys = stagingRun.targetSheetKeys.filter(
        sheetKey => Boolean(stagingRun.overlay.sheets[sheetKey]),
    );
    if (actuallyStagedSheetKeys.length === 0 && !manualRefillSessionV1) {
        await session?.discard();
        return { ok: true };
    }
    const commitResult = await commitStagedSheetsAtFullBoundaryAtomic_ACU(stagingRun.runId, {
        chatKey: stagingRun.chatKey,
        isolationKey: stagingRun.isolationKey,
        originalFullIndex,
        originalFullFingerprint: stagingRun.originalFullFingerprint,
        templateFingerprint: stagingRun.templateFingerprint,
        stagedSnapshot: stagingRun.overlay.sheets,
        targetSheetKeys: actuallyStagedSheetKeys,
        ...(manualRefillSessionV1 ? { manualRefillSessionV1 } : {}),
        ...(stagingRun.overlay.preBoundaryBaseBySheet ? { preBoundaryBaseBySheet: stagingRun.overlay.preBoundaryBaseBySheet } : {}),
        signal,
        ...(chatView ? { chatView } : {}),
    });
    if (commitResult.ok === false) {
        await session?.discard();
        return {
            ok: false,
            persistedToChat: false,
            error: commitResult.error,
            diagnosticCode: commitResult.diagnosticCode ?? 'boundary_commit_failed',
        };
    }
    if (chatView) {
        await session?.discard();
        return { ok: true };
    }
    const published = await publishVerifiedBoundaryHead_ACU({
        verifiedHeadSnapshot: commitResult.verifiedHeadSnapshot,
        chatKey: stagingRun.chatKey,
        isolationKey: stagingRun.isolationKey,
    });
    await session?.discard();
    if (!published.ok) {
        const publishErr = published as { ok: false; error: string; diagnosticCode: 'runtime_publish_failed' };
        return {
            ok: false,
            persistedToChat: true,
            error: publishErr.error,
            diagnosticCode: publishErr.diagnosticCode,
        };
    }
    notifyTableDataUpdated_ACU({ reason: 'boundary_staging_published', persisted: true });
    return { ok: true };
}

export interface GroupFillJob_ACU {
    newColumnBatch?: NewColumnBatch_ACU;
    /** 只消费显式快照，不初始化物理聊天 Sheet Guide。 */
    isolatedSnapshot?: boolean;
    /** 仅用于只读填表收集；逻辑目标不经过物理写入口。 */
    logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
    groupKey: string;
    groupId: number;
    batchNumber: number;
    targetSheetKeys: string[] | null;
    messagesForContext: any[];
    saveTargetIndex?: number;
    updateMode: string;
    requestOptions: Record<string, any> | null;
    baseSnapshot: Record<string, any>;
    baseRevision?: string | null;
    isImportMode?: boolean;
    /** AI 请求发起前锁定的提交作用域；后续不得重新读取全局当前聊天。 */
    chatKey?: string;
    /** 与 SqlTableService._captureChatScope_ACU 同口径的原始聊天标识（空串不兜底为 'current-chat'）。 */
    sqlChatKey?: string;
    isolationKey?: string;
    /** detached Swipe 候选视图的聊天数组，用于隔离飞行模式 hiddenRowIds 投影。 */
    chatOverride?: any[];
    templateScope?: TemplateScope_ACU;
    sqlApplyScope?: SqlTableApplyScope_ACU;
    performanceRunId?: string;
    performanceParentSpanId?: string;
}

export interface GroupFillResponse_ACU {
    success: boolean;
    attempt: number;
    job: GroupFillJob_ACU;
    aiResponse?: string;
    rawAiResponse?: string;
    retryHistory?: TableFillRetryTurn_ACU[];
    tableEditText?: string;
    error?: string;
    rawError?: string;
    errorCategory?: TableUpdateCommitErrorCategory_ACU;
    aborted?: boolean;
}

export interface UnifiedApplyAttempt_ACU {
    saveTargetIndex: number;
    responseCount: number;
    attempt: number;
    error?: string;
}

interface FillExecutionScope_ACU {
    chatKey: string;
    sqlChatKey: string;
    isolationKey: string;
    promptMessages: any[];
    templateScope: TemplateScope_ACU;
    sqlApplyScope?: SqlTableApplyScope_ACU;
}

/** 与 SqlTableService.captureCurrentSqlTableChatScope_ACU 保持完全一致的原始 chatKey 口径。 */
function captureRawSqlChatKey_ACU(): string {
    return typeof currentChatFileIdentifier_ACU === 'string'
        ? currentChatFileIdentifier_ACU
        : String(currentChatFileIdentifier_ACU ?? '');
}

function isCapturedSqlScopeCurrent_ACU(expectedChatKey: string, expectedIsolationKey: string): boolean {
    const currentChatKey = captureRawSqlChatKey_ACU();
    const currentIsolationKey = typeof getCurrentIsolationKey_ACU === 'function'
        ? String(getCurrentIsolationKey_ACU() ?? '')
        : '';
    return currentChatKey === expectedChatKey && currentIsolationKey === expectedIsolationKey;
}

function classifySqlApplyCatchError_ACU(error: unknown): TableUpdateCommitErrorCategory_ACU {
    if (error instanceof SqliteWasmRecoveryAbortedError_ACU || error instanceof SqliteWasmRecoveryBlockedError_ACU) {
        return 'precondition';
    }
    if (
        error instanceof SqlRuntimeSnapshotError_ACU
        || error instanceof SqlRuntimeSchemaInvalidError_ACU
        || isSqliteWasmCrashError_ACU(error)
    ) {
        return 'infrastructure';
    }
    return 'model';
}

function buildTemplateScopeFromData_ACU(data: Record<string, any> | null | undefined): TemplateScope_ACU {
    if (!data || typeof data !== 'object') return null;
    const sheetKeys = new Set<string>();
    const sheets: Record<string, any> = {};
    Object.keys(data).forEach(sheetKey => {
        if (!sheetKey.startsWith('sheet_') || !data[sheetKey] || typeof data[sheetKey] !== 'object') return;
        sheetKeys.add(sheetKey);
        sheets[sheetKey] = data[sheetKey];
    });
    // 空集合表示“已确认无活动表”（SQL 活动模板投影后全部被过滤），绝不能折叠成 null：
    // null 在契约中表示“范围未知、不过滤”，会把所有运行时表重新放进来。
    return { sheetKeys, sheets };
}

function resolveManualRefillTemplateData_ACU(chat: any[], isolationKey: string) {
    const scopedState = getCurrentChatTemplateScopeState_ACU({ chat, isolationKey, readOnly: 'lenient' });
    const global = scopedState ? null : getGlobalTemplateSnapshotForCurrentProfile_ACU();
    const globalSnapshot = scopedState ? null : getEffectiveGlobalTemplateForChat_ACU(global, { chat, isolationKey });
    // 未保存指导表的旧聊天只能在清理前从存档解析表定义。已保存的模板仍保留原种子行。
    const guide = !scopedState && globalSnapshot === global ? getChatSheetGuideDataForIsolationKey_ACU(isolationKey) : null;
    const effectiveTemplate = scopedState?.templateObj || scopedState?.templateStr
        || guide || globalSnapshot?.templateObj || globalSnapshot?.templateStr;
    const snapshot = sanitizeTemplateSnapshotForChat_ACU(effectiveTemplate || null);
    if (!snapshot?.templateObj || typeof snapshot.templateObj !== 'object' || Array.isArray(snapshot.templateObj)) {
        return null;
    }
    return { templateData: snapshot.templateObj as Record<string, any>, guide };
}

function capturePromptMessageSnapshot_ACU(messages: any[]): any[] {
    return messages.map(message => {
        if (!message || typeof message !== 'object') return {};
        return {
            is_user: message.is_user === true,
            ...(typeof message.name === 'string' ? { name: message.name } : {}),
            ...(typeof message.mes === 'string' ? { mes: message.mes } : {}),
            ...(typeof message.message === 'string' ? { message: message.message } : {}),
        };
    });
}

/**
 * AI 请求前捕获请求级执行作用域：
 * - 模板上下文（stripped / with rows / active sheet keys）
 * - live SQLite provider 的 runtime schema 冻结视图（窄 schema + digest + 完整 runtimeData）
 *
 * schema 冻结失败（provider 未 ready / 导出失败 / 解析失败）时，不在捕获阶段抛错冒泡
 * （调用点控制流复杂），而是把结构化失败标记写入 scope.runtimeSchemaFailure；所有
 * 消费方必须在使用 scope 前检查并 fail-closed。绝不回退 baseSnapshot 冒充 live schema。
 */
async function captureFillExecutionScope_ACU(
    performanceContext?: { runId?: string; parentSpanId?: string },
    chatView?: TableFillChatView_ACU,
): Promise<FillExecutionScope_ACU> {
    const performanceSpan = startRuntimePerformanceSpan_ACU('fill-execution-scope-capture', {
        ...performanceContext,
        settings: settings_ACU,
        metrics: { sqlite: isSqliteMode() },
    });
    const sqlChatKey = captureRawSqlChatKey_ACU();
    const chatKey = sqlChatKey || 'current-chat';
    const isolationKey = getCurrentIsolationKey_ACU();
    const liveChat = chatView?.chat ?? getChatArray_ACU();
    const promptMessages = capturePromptMessageSnapshot_ACU(liveChat);
    let sqlApplyScope: SqlTableApplyScope_ACU | undefined;
    if (isSqliteMode()) {
        let runtimeData: TableDataObject_ACU | null = null;
        let runtimeSchemaFailure: SqlTableApplyScope_ACU['runtimeSchemaFailure'] | undefined;
        try {
            if (chatView) {
                const base = await buildBatchMergeBase_ACU(1, { chatView });
                if (!base.data) throw new Error(base.error || '无法建立 Swipe 的 SQLite 基底。');
                runtimeData = base.data as TableDataObject_ACU;
            } else {
                const provider = await ensureStorageProviderReady_ACU();
                if (provider.mode !== 'sqlite') {
                    runtimeSchemaFailure = { code: 'provider_unavailable', message: 'SQLite 模式需要 SQLite provider，当前未就绪。' };
                } else {
                    runtimeData = provider.getCurrentData();
                    if (!runtimeData) {
                        runtimeSchemaFailure = { code: 'SQL_RUNTIME_SCHEMA_INVALID_ACU', message: 'SQLite runtime 未导出表格数据，无法冻结 schema。' };
                    }
                }
            }
        } catch (e: any) {
            runtimeSchemaFailure = { code: 'provider_unavailable', message: `SQLite 运行时未就绪，已阻止本轮填表：${String(e?.message || e)}` };
        }
        sqlApplyScope = captureSqlTableApplyScope_ACU({ chat: liveChat, isolationKey, runtimeData });
        if (runtimeSchemaFailure) {
            sqlApplyScope = { ...sqlApplyScope, runtimeSchemaFailure };
        }
    }
    const templateScope = sqlApplyScope
        ? buildTemplateScopeFromData_ACU(sqlApplyScope.templateData)
        : resolveTemplateScope_ACU(isolationKey);
    const result = { chatKey, sqlChatKey, isolationKey, promptMessages, templateScope, sqlApplyScope };
    performanceSpan.end({ messageCount: liveChat.length });
    return result;
}

/**
 * 为「写入目标早于后续 V2 状态/结构变更帧」的 SQLite 历史楼层 bucket 冻结专属 schema 作用域：
 * 通过 detached SQLite 实例加载该楼层回放出的 historicalBaseData，导出携带真实
 * `_acu_runtimeEffectiveSchema` 描述符的运行时快照并捕获 `SqlTableApplyScope_ACU`，
 * 使 Prompt、表/列别名重绑定、列白名单校验与 detached SQLite 执行严格使用该历史楼层当时的结构，
 * 避免最新楼层（head）新增/改名列泄漏到早期楼层增量并触发 V2 写前探针 schema 不匹配。
 */
async function captureHistoricalSqlApplyScope_ACU(
    chat: any[],
    isolationKey: string,
    historicalBaseData: TableDataObject_ACU,
): Promise<SqlTableApplyScope_ACU> {
    const detached = createDetachedSqlTableService_ACU();
    let hydratedRuntimeData: TableDataObject_ACU | null = null;
    let runtimeSchemaFailure: SqlTableApplyScope_ACU['runtimeSchemaFailure'] | undefined;
    try {
        const loaded = await detached.loadFromData(historicalBaseData);
        if (loaded.error || !detached.isReady()) {
            runtimeSchemaFailure = {
                code: 'SQL_RUNTIME_SCHEMA_INVALID_ACU',
                message: loaded.error || '历史楼层 SQLite 基底未能就绪，无法冻结历史 schema。',
            };
        } else {
            hydratedRuntimeData = detached.getCurrentData();
            if (!hydratedRuntimeData) {
                runtimeSchemaFailure = {
                    code: 'SQL_RUNTIME_SCHEMA_INVALID_ACU',
                    message: '历史楼层 SQLite 基底未导出表格数据，无法冻结历史 schema。',
                };
            }
        }
    } catch (error: any) {
        runtimeSchemaFailure = {
            code: 'provider_unavailable',
            message: `历史楼层 SQLite 基底初始化失败：${String(error?.message || error)}`,
        };
    } finally {
        detached.dispose();
    }
    let scope = captureSqlTableApplyScope_ACU({
        chat,
        isolationKey,
        runtimeData: hydratedRuntimeData,
        templateData: historicalBaseData,
    });
    if (runtimeSchemaFailure) {
        scope = { ...scope, runtimeSchemaFailure };
    }
    return scope;
}

/**
 * 历史楼层填表的模板范围投影：表级白名单沿用当前模板范围（不写范围外休眠表），
 * 列级结构使用该历史楼层实际存在的表定义（不把后续改名/删除的历史列误隐藏，也不把未来新增列泄漏进历史楼层）。
 */
function intersectTemplateScopeWithHistoricalData_ACU(
    baseTemplateScope: TemplateScope_ACU,
    historicalTemplateData: TableDataObject_ACU,
): TemplateScope_ACU {
    const historicalScope = buildTemplateScopeFromData_ACU(historicalTemplateData);
    if (!historicalScope) return baseTemplateScope;
    if (!baseTemplateScope) return historicalScope;
    const sheetKeys = new Set<string>();
    const sheets: Record<string, any> = {};
    for (const sheetKey of historicalScope.sheetKeys) {
        if (!baseTemplateScope.sheetKeys.has(sheetKey)) continue;
        sheetKeys.add(sheetKey);
        sheets[sheetKey] = historicalScope.sheets[sheetKey];
    }
    return { sheetKeys, sheets };
}

type ManualRuntimeUpdateGroup_ACU = Omit<GroupedRuntimeUpdateGroup_ACU, 'key'>;

export interface GroupedRuntimeUpdateGroup_ACU {
    newColumnBatch?: NewColumnBatch_ACU;
    key: string;
    groupId: number;
    indices: number[];
    batchSize: number;
    sheetKeys: string[];
    requestOptions: Record<string, any> | null;
    /**
     * 追平、分段填表和跨存档重填续跑使用的基底边界下界。
     * 实际边界取 max(本值, bucketFirstMessageIndex - 1)，因此同一 wave 内的
     * 后续 bucket 仍能看到前一 bucket 刚提交的增量。
     */
    mergeBaseMaxMessageIndex?: number;
}

interface PlannedGroupedRuntimeJob_ACU {
    group: GroupedRuntimeUpdateGroup_ACU;
    batchNumber: number;
    firstMessageIndexOfBatch: number;
    lastMessageIndexOfBatch: number;
    messageIndices: number[];
    saveTargetIndex: number;
    updateMode: string;
}

const MAX_RETRY_FEEDBACK_LENGTH_ACU = 500;
const MAX_WARN_ERROR_LENGTH_ACU = 800;

class ModelOutputRetryError_ACU extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ModelOutputRetryError';
    }
}

class UpdateAttemptError_ACU extends Error {
    constructor(message: string, readonly category: TableUpdateCommitErrorCategory_ACU) {
        super(message);
        this.name = 'UpdateAttemptError';
    }
}

function sanitizeRetryFeedback_ACU(value: unknown, maxLength = MAX_RETRY_FEEDBACK_LENGTH_ACU): string {
    return String(value || '')
        .replace(/<!--\s*(?:SQL_ERROR_FEEDBACK|UNIFIED_GROUP_ERROR_FEEDBACK)\s*-->/gi, '')
        .replace(/\b(?:authorization\s*:\s*)?bearer\s+[a-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
        .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|cookie)\b(\s*[:=]\s*)([^\s,;}&]+)/gi, '$1$2[REDACTED]')
        .replace(/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd)=)[^&#\s]*/gi, '$1[REDACTED]')
        .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
        .replace(/https?:\/\/[^\s]+/gi, '[REDACTED_URL]')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLength);
}

// 当前键在历史中缺失、同名历史表又已有自己的当前键时，不能按旧名将新表绑到原表。
function rebindBatchSheetKeys_ACU(
    keys: string[], source: Record<string, any> | null | undefined, target: Record<string, any>,
    options: { collectUnmatchedTarget: boolean },
) {
    const missing: UnmatchedSheetTableAliasEntry_ACU[] = [];
    if (options.collectUnmatchedTarget && source && keys.some(key => source[key] && !target[key])) {
        const claimedNames = new Set(Object.keys(target)
            .filter(key => key.startsWith('sheet_') && source[key])
            .map(key => canonicalizeDisplayName_ACU(target[key]?.name)).filter(Boolean));
        keys = keys.filter(key => {
            if (target[key] || !claimedNames.has(canonicalizeDisplayName_ACU(source[key]?.name))) return true;
            missing.push({ selector: key, sourceSheetKey: key, sourceSheetName: source[key].name, reason: 'no_target_candidate' });
            return false;
        });
    }
    const result = rebindSheetKeysThroughTableAliasesDetailed_ACU(keys, source, target, options);
    result.unmatchedSourceSheets.push(...missing);
    return result;
}

function historicalSkipMessage_ACU(entries: UnmatchedSheetTableAliasEntry_ACU[]): string {
    return entries.map(entry =>
        formatSheetIdentityFailure_ACU(entry.reason, entry.sourceSheetName || entry.sourceSheetKey, [], '该楼层'),
    ).join('') + '本批跳过这些表。';
}

function sheetFailureMessage_ACU(error: unknown, location: '当前模板' | '该楼层' | '当前表格数据'): string {
    if (error instanceof SheetTableAliasResolutionError_ACU && error.reason === 'no_target_candidate') {
        return formatSheetIdentityFailure_ACU(
            error.reason, error.sourceSheetName || error.sourceSheetKey || error.selector || '', [], location,
        );
    }
    return error instanceof Error ? error.message : String(error);
}

function formatGroupAttemptLabel_ACU(job: GroupFillJob_ACU): string {
    return `groupId=${job.groupId},batch=${job.batchNumber},targets=${job.targetSheetKeys?.length || 0}`;
}

function formatGroupReference_ACU(group: Pick<GroupedRuntimeUpdateGroup_ACU, 'groupId' | 'sheetKeys'>): string {
    return `groupId=${group.groupId},targets=${group.sheetKeys?.length || 0}`;
}

function formatResponseGroupReference_ACU(response: GroupFillResponse_ACU): string {
    return formatGroupAttemptLabel_ACU(response.job);
}

// ============================================================
// 核心业务函数
// ============================================================

/**
 * 加载批次基础数据：从聊天记录中为每个表格查找最新数据
 * 纯业务逻辑，不涉及任何 UI 操作
 */
/**
 * [辅助] 从聊天记录加载旧数据覆盖 sheet 后，恢复指导表基底中的关键结构字段。
 *
 * 背景：loadBatchBaseData_ACU 从聊天记录中加载旧数据时，会整体覆盖 mergedBatchData[sheetKey]。
 * 基底（guideSnapshots）中可能包含用户在可视化编辑器中修改过的 sourceData.ddl 和表头（content[0]），
 * 这些结构信息不应该被聊天记录中的旧数据覆盖；而 name/uid/updateConfig/exportConfig 保留聊天记录中的值，
 * 因为它们可能在聊天过程中被合法修改。
 *
 * 结构权归属：运行时/回放数据持结构权。表头（content[0]）是数据形状定义，不是元数据；
 * 无校验地用基底表头覆盖运行时会产出「表头 N 列 + 数据行 M 列」的错位填表基底。
 * 仅当表头与权威数据完全一致时才继承基底的 sourceData.ddl；不一致时保留权威 ddl 并记录 warning。
 */
function restoreGuideStructure(mergedSheet: any, guideSheet: any): void {
    if (!guideSheet || typeof guideSheet !== 'object') return;
    if (!mergedSheet || typeof mergedSheet !== 'object') return;

    // 基底表头若存在，必须校验首列为 row_id
    const guideHeader = Array.isArray(guideSheet.content) ? guideSheet.content[0] : null;
    if (guideHeader && (!Array.isArray(guideHeader) || String(guideHeader[0] ?? '') !== 'row_id')) {
        throw new Error(`Sheet Guide 表头缺少 row_id 首列：${String(guideSheet.uid || guideSheet.name || 'unknown')}`);
    }

    const mergedHeader = Array.isArray(mergedSheet.content) ? mergedSheet.content[0] : null;
    const headerMatches = !!guideHeader && !!mergedHeader && isSameSheetHeader_ACU(guideHeader, mergedHeader);

    // 表头不一致时：保留权威结构，不覆盖、不 padding、不截断，仅记录 warning。
    if (guideHeader && mergedHeader && !headerMatches) {
        logWarn_ACU(
            `[MergeBase] 表「${String(mergedSheet.name || guideSheet.name || mergedSheet.uid)}」的基底表头`
            + `与权威数据不一致，已保留权威结构：guide=${guideHeader.length} 列, data=${mergedHeader.length} 列。`,
        );
    }
    // 仅当合并数据完全没有表头时，才用基底表头补位（无权威结构可循）。
    if (!mergedHeader && Array.isArray(guideHeader) && Array.isArray(mergedSheet.content)) {
        mergedSheet.content[0] = JSON.parse(JSON.stringify(guideHeader));
    }

    // 只恢复结构字段 sourceData.ddl：表头一致时继承基底 ddl，否则保留权威 ddl。
    // 不触碰 name/uid/updateConfig/exportConfig/orderNo（保留聊天记录中的值）。
    if (guideSheet.sourceData && typeof guideSheet.sourceData === 'object') {
        const targetSourceData = (mergedSheet.sourceData && typeof mergedSheet.sourceData === 'object')
            ? mergedSheet.sourceData
            : (mergedSheet.sourceData = {});
        if (headerMatches && guideSheet.sourceData.ddl !== undefined) {
            targetSourceData.ddl = JSON.parse(JSON.stringify(guideSheet.sourceData.ddl));
        }
    }
}

export function loadBatchBaseData_ACU(
    chatHistory: any[],
    firstMessageIndexOfBatch: number,
    batchIsolationKey: string,
    batchSheetKeys: string[],
    mergedBatchData: Record<string, any>
): { foundCount: number; totalCount: number } {
    const batchFoundSheets: Record<string, boolean> = {};
    batchSheetKeys.forEach(k => batchFoundSheets[k] = false);

    // 收集 delta 楼层的增量数据（逆序收集，后续正序叠加）
    const pendingDeltas: { msgIndex: number; incrementalData: Record<string, any> }[] = [];

    // [修复] 保存指导表基底中每个 sheet 的结构快照（sourceData/DDL/表头/表名等），
    // 以便从聊天记录加载旧数据覆盖后恢复。防止旧数据中的旧 DDL/旧表头覆盖用户在可视化编辑器中的修改。
    const guideSnapshots: Record<string, any> = {};
    batchSheetKeys.forEach(k => {
        if (mergedBatchData[k] && typeof mergedBatchData[k] === 'object') {
            guideSnapshots[k] = mergedBatchData[k];
        }
    });

    for (let j = firstMessageIndexOfBatch - 1; j >= 0; j--) {
        const msg = chatHistory[j];
        if (msg.is_user) continue;

        // [优先级1] 新版按标签分组存储
        if (msg.TavernDB_ACU_IsolatedData && msg.TavernDB_ACU_IsolatedData[batchIsolationKey]) {
            const tagData = msg.TavernDB_ACU_IsolatedData[batchIsolationKey];

            // delta 楼层：收集增量，不做整表覆盖
            if (isDeltaTagData_ACU(tagData)) {
                if (tagData.incrementalData) {
                    pendingDeltas.push({ msgIndex: j, incrementalData: tagData.incrementalData });
                }
                continue;
            }

            // checkpoint / legacy 楼层：原 first-write-wins 逻辑
            const independentData = tagData.independentData || {};
            Object.keys(independentData).forEach(storedSheetKey => {
                if (batchFoundSheets[storedSheetKey] === false && mergedBatchData[storedSheetKey]) {
                    mergedBatchData[storedSheetKey] = JSON.parse(JSON.stringify(independentData[storedSheetKey]));
                    restoreGuideStructure(mergedBatchData[storedSheetKey], guideSnapshots[storedSheetKey]);
                    batchFoundSheets[storedSheetKey] = true;
                }
            });
        }

        // [优先级2] 兼容旧版存储格式
        const msgIdentity = msg.TavernDB_ACU_Identity;
        let isLegacyMatch = false;
        if (settings_ACU.dataIsolationEnabled) {
            isLegacyMatch = (msgIdentity === settings_ACU.dataIsolationCode);
        } else {
            isLegacyMatch = !msgIdentity;
        }

        if (isLegacyMatch) {
            if (msg.TavernDB_ACU_IndependentData) {
                const independentData = msg.TavernDB_ACU_IndependentData;
                Object.keys(independentData).forEach(storedSheetKey => {
                    if (batchFoundSheets[storedSheetKey] === false && mergedBatchData[storedSheetKey]) {
                        mergedBatchData[storedSheetKey] = JSON.parse(JSON.stringify(independentData[storedSheetKey]));
                        restoreGuideStructure(mergedBatchData[storedSheetKey], guideSnapshots[storedSheetKey]);
                        batchFoundSheets[storedSheetKey] = true;
                    }
                });
            }

            if (msg.TavernDB_ACU_Data) {
                const standardData = msg.TavernDB_ACU_Data;
                Object.keys(standardData).forEach(k => {
                    if (k.startsWith('sheet_') && batchFoundSheets[k] === false && mergedBatchData[k]) {
                        mergedBatchData[k] = JSON.parse(JSON.stringify(standardData[k]));
                        restoreGuideStructure(mergedBatchData[k], guideSnapshots[k]);
                        batchFoundSheets[k] = true;
                    }
                });
            }

            if (msg.TavernDB_ACU_SummaryData) {
                const summaryData = msg.TavernDB_ACU_SummaryData;
                Object.keys(summaryData).forEach(k => {
                    if (k.startsWith('sheet_') && batchFoundSheets[k] === false && mergedBatchData[k]) {
                        mergedBatchData[k] = JSON.parse(JSON.stringify(summaryData[k]));
                        restoreGuideStructure(mergedBatchData[k], guideSnapshots[k]);
                        batchFoundSheets[k] = true;
                    }
                });
            }
        }

        if (Object.values(batchFoundSheets).every(v => v === true)) {
            break;
        }
    }

    // 正序叠加 delta 增量到已找到的 base 数据上
    if (pendingDeltas.length > 0) {
        pendingDeltas.reverse(); // 逆序收集 → 正序叠加
        for (const { incrementalData } of pendingDeltas) {
            for (const sheetKey of Object.keys(incrementalData)) {
                if (!mergedBatchData[sheetKey] || batchFoundSheets[sheetKey] === undefined) continue;
                try {
                    mergedBatchData[sheetKey] = applyTableDelta_ACU(mergedBatchData[sheetKey], incrementalData[sheetKey], sheetKey);
                    restoreGuideStructure(mergedBatchData[sheetKey], guideSnapshots[sheetKey]);
                    if (Array.isArray(mergedBatchData[sheetKey]?.content)) {
                        mergedBatchData[sheetKey].content = ensureStableRowIdsForSheetContent_ACU(mergedBatchData[sheetKey].content);
                    }
                    batchFoundSheets[sheetKey] = true;
                } catch (e: any) {
                    logWarn_ACU(`[表格增量] loadBatchBaseData: 叠加 delta 失败 (sheet=${sheetKey}): ${e?.message || e}`);
                }
            }
        }
    }

    const foundCount = Object.values(batchFoundSheets).filter(v => v === true).length;
    const totalCount = batchSheetKeys.length;
    return { foundCount, totalCount };
}

/**
 * 构建批次合并基底数据
 * 纯业务逻辑，不涉及任何 UI 操作
 */
function cloneTableDataSnapshot_ACU(data: Record<string, any> | null | undefined): Record<string, any> | null {
    if (!data || typeof data !== 'object') return null;
    return JSON.parse(JSON.stringify(data));
}

function hasUsableRuntimeTableData_ACU(data: Record<string, any> | null): boolean {
    if (!data || typeof data !== 'object') return false;
    return Object.keys(data).some(k => k.startsWith('sheet_') && Array.isArray(data[k]?.content));
}

function buildWriteSetForSheetKeys_ACU(sheetKeys: string[] | null | undefined, fallbackData?: Record<string, any> | null) {
    const keys = Array.isArray(sheetKeys) && sheetKeys.length > 0
        ? sheetKeys
        : getSortedSheetKeys_ACU(fallbackData || currentJsonTableData_ACU || {});
    const normalized = [...new Set(keys.filter(sheetKey => typeof sheetKey === 'string' && sheetKey.startsWith('sheet_')))].sort();
    return normalized.length > 0
        ? normalized.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }))
        : [{ kind: 'all' as const }];
}

function buildFlightModeHiddenRowsBeforePersist_ACU(
    beforeData: Record<string, any>,
    isImportMode: boolean,
    chatOverride?: any[],
    isolationKeyOverride?: string,
): (afterData: Record<string, any>) => { rollback?: () => void } | void {
    return (afterData) => {
        if (isImportMode) return;
        const state = chatOverride
            ? getCurrentFlightModeState_ACU(chatOverride, isolationKeyOverride)
            : getCurrentFlightModeState_ACU();
        if (!state.enabled) return;
        const hiddenRowIds = getHiddenChronicleRowIdsAfterBigSummaryInsert_ACU(beforeData, afterData, state);
        if (!hiddenRowIds) return;
        const rollback = chatOverride
            ? stageFlightModeHiddenRowIds_ACU(hiddenRowIds, chatOverride, isolationKeyOverride)
            : stageFlightModeHiddenRowIds_ACU(hiddenRowIds);
        return rollback ? { rollback } : undefined;
    };
}


function hasSheetContentRows_ACU(sheet: any): boolean {
    return Array.isArray(sheet?.content) && sheet.content.length > 1;
}


function buildSqlSheetBatchOperationsFromText_ACU(
    sqlText: string,
    tableData: Record<string, any>,
    targetSheetKeys: string[] | null | undefined,
): { success: true; operations: TableMutationOperationV2_ACU[] } | { success: false; error: string } {
    const statements = normalizeSqlStatementsForRuntimeLog_ACU(sqlText);
    if (statements.length === 0) return { success: true, operations: [] };
    const buildResult = buildSqlSheetBatchOperations_ACU(statements, tableData as any, {
        fallbackTargetSheetKeys: Array.isArray(targetSheetKeys) ? targetSheetKeys : [],
        allowSingleTargetFallback: true,
        keepLegacyForUnclassified: true,
        reason: 'system',
    });
    if (buildResult.ambiguousStatements.length > 0) {
        return { success: false, error: 'SQL 表身份存在歧义，拒绝生成可回放操作。' };
    }
    if (buildResult.unknownStatements.some(statement => extractTableNamesFromStatements([statement]).length > 0)) {
        return { success: false, error: 'SQL 显式引用了未知表名，拒绝生成可回放操作。' };
    }
    return { success: true, operations: buildResult.operations };
}

function buildSheetReplaceOperationsFromData_ACU(
    afterData: Record<string, any> | null | undefined,
    sheetKeys: string[] | null | undefined,
    reason: 'manual_crud' | 'import' | 'system',
): TableMutationOperationV2_ACU[] {
    if (!afterData || typeof afterData !== 'object' || !Array.isArray(sheetKeys) || sheetKeys.length === 0) return [];
    const seen = new Set<string>();
    const operations: TableMutationOperationV2_ACU[] = [];
    sheetKeys.forEach(sheetKey => {
        if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_') || seen.has(sheetKey)) return;
        const sheet = afterData[sheetKey];
        if (!sheet || typeof sheet !== 'object') return;
        seen.add(sheetKey);
        operations.push({ kind: 'sheet_replace', sheetKey, sheet: JSON.parse(JSON.stringify(sheet)), reason });
    });
    return operations;
}

/**
 * 对 afterData 中给定持久化范围内的总结/大纲表应用自动编号，返回内容实际变化的表键
 * 以及自动编号前的最小化差分基线（仅包含内容发生变化的表，用于生成行级 `row_upsert`）。
 *
 * 编号只作用于本次会被持久化的表（scopeKeys）：编号变更必须随 afterData 一起落盘，
 * 否则 persist 的 replay === afterData 校验会失败或编号静默丢失。调用方须对返回的
 * 表键追加由 `buildIncrementalSheetOperationsFromDiff_ACU` 生成的行级增量（或无损兜底
 * `sheet_replace`）——sql_sheet_batch 回放不应用编号，必须由后续操作补齐才能保证
 * 回放结果与 afterData 逐字节一致（回放零语义改动，且避免每次填表写入整张纪要表）。
 */
function applyAutoNumberingWithinScopeWithBaseline_ACU(
    afterData: Record<string, any>,
    scopeKeys: readonly string[],
): { renumberedSheetKeys: string[]; beforeSnapshot: Record<string, any> } {
    if (!afterData || typeof afterData !== 'object' || !Array.isArray(scopeKeys) || scopeKeys.length === 0) {
        return { renumberedSheetKeys: [], beforeSnapshot: {} };
    }
    const view: Record<string, any> = {};
    const before = new Map<string, string>();
    for (const sheetKey of scopeKeys) {
        if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_')) continue;
        const sheet = afterData[sheetKey];
        if (!sheet || typeof sheet !== 'object') continue;
        view[sheetKey] = sheet;
        before.set(sheetKey, JSON.stringify(sheet.content ?? null));
    }
    applySpecialIndexSequenceToSummaryTables_ACU(view);
    const renumberedSheetKeys: string[] = [];
    const beforeSnapshot: Record<string, any> = {};
    for (const [sheetKey, snapshot] of before) {
        if (JSON.stringify(view[sheetKey]?.content ?? null) !== snapshot) {
            renumberedSheetKeys.push(sheetKey);
            beforeSnapshot[sheetKey] = {
                ...view[sheetKey],
                content: JSON.parse(snapshot),
            };
        }
    }
    return { renumberedSheetKeys, beforeSnapshot };
}

function applyAutoNumberingWithinScope_ACU(afterData: Record<string, any>, scopeKeys: readonly string[]): string[] {
    return applyAutoNumberingWithinScopeWithBaseline_ACU(afterData, scopeKeys).renumberedSheetKeys;
}

/**
 * 自动编号修改了 runtimeData 内存快照后，同步回写至活跃 SQLite provider。
 * 否则后续 getRuntimeTableDataSnapshot_ACU()（优先读取 SQLite provider）和
 * commitManualRefillSheetSnapshotInRangeAtomic_ACU 会回读到未编号的旧 SQLite 数据并覆盖编码。
 */
function syncAutoNumberedSheetsToSqlProvider_ACU(
    provider: { syncSheetRowsFromData_ACU?: ITableStorageProvider['syncSheetRowsFromData_ACU'] } | null | undefined,
    runtimeData: Record<string, any>,
    renumberedSheetKeys: readonly string[],
): void {
    if (!renumberedSheetKeys.length || typeof provider?.syncSheetRowsFromData_ACU !== 'function') return;
    provider.syncSheetRowsFromData_ACU(runtimeData as TableDataObject_ACU, renumberedSheetKeys);
}

function getTouchedSheetKeysFromSqlText_ACU(sqlText: string, tableData: Record<string, any>): string[] {
    const statements = normalizeSqlStatementsForRuntimeLog_ACU(sqlText);
    if (statements.length === 0) return [];
    const tableNames = extractTableNamesFromStatements(statements);
    return mapSqlTableNamesToSheetKeys_ACU(tableData as any, tableNames);
}

function shouldDiscardUnauthorizedTableEdits_ACU(): boolean {
    return settings_ACU.discardUnauthorizedTableEditsEnabled !== false;
}

/**
 * 填表基底来自聊天回放，而 SQL 却在 live runtime 上执行。外部脚本用 skipChatSave /
 * isImportMode 写入的行只存在于 runtime，必须在构建任何基底前先写回聊天，
 * 否则 AI 会把这些行当作不存在重新 INSERT。失败只记 warn，不阻断填表。
 */
async function flushRuntimeOnlyChangesBeforeFill_ACU(reason: string): Promise<void> {
    try {
        const result = await flushRuntimeOnlyPendingChanges_ACU(reason);
        if (result.flushed) {
            logDebug_ACU(`[${reason}] 已在填表前写回运行时未落盘变更：${result.sheetKeys.join('、')}（messageIndex=${result.messageIndex}）。`);
        } else if (result.error) {
            logWarn_ACU(`[${reason}] 填表前写回运行时未落盘变更失败，基底可能缺少前端写入的行：${result.error}`);
        }
    } catch (error) {
        logWarn_ACU(`[${reason}] 填表前写回运行时未落盘变更异常，基底可能缺少前端写入的行。`, error);
    }
}

function formatAllowedSheetKeys_ACU(sheetKeys: readonly string[]): string {
    const normalized = [...new Set(sheetKeys.filter(key => typeof key === 'string' && key.startsWith('sheet_')))].sort();
    return normalized.length > 0 ? normalized.join(', ') : '无（当前任务未授权任何目标表）';
}

function findSqlFailureGroupKey_ACU(sqlTexts: string[], responses: GroupFillResponse_ACU[], errorMessage: string): string | null {
    const match = String(errorMessage || '').match(/第\s*(\d+)\s*条语句失败/);
    const failedIndex = match ? Number.parseInt(match[1], 10) : NaN;
    if (!Number.isFinite(failedIndex) || failedIndex <= 0) return null;

    let cursor = 0;
    for (let i = 0; i < sqlTexts.length; i += 1) {
        const count = normalizeSqlStatementsForRuntimeLog_ACU(sqlTexts[i]).length;
        if (failedIndex > cursor && failedIndex <= cursor + count) {
            return responses[i]?.job?.groupKey || null;
        }
        cursor += count;
    }
    return null;
}

function getRuntimeTableDataSnapshot_ACU(fallbackData: Record<string, any> | null = null): Record<string, any> | null {
    const explicitFallback = cloneTableDataSnapshot_ACU(fallbackData || null);
    if (hasUsableRuntimeTableData_ACU(explicitFallback)) return explicitFallback;

    try {
        const providerData = getStorageProvider().getCurrentData();
        const cloned = cloneTableDataSnapshot_ACU(providerData as any);
        if (hasUsableRuntimeTableData_ACU(cloned)) return cloned;
    } catch (error) {
        logWarn_ACU('[RuntimeSnapshot] 无法从运行时存储导出当前表格快照，改用内存快照兜底。', error);
    }

    const fallback = cloneTableDataSnapshot_ACU(currentJsonTableData_ACU || null);
    if (hasUsableRuntimeTableData_ACU(fallback)) return fallback;
    return null;
}



// 指导表补入的新键若复用了旧名，只有同键的历史表能让出该名。其它聊天内自定名仍保留。
function restoreReusedSheetNames_ACU(base: Record<string, any>, current: Record<string, any>): void {
    const addedNames = new Set(Object.keys(current)
        .filter(key => key.startsWith('sheet_') && !base[key])
        .map(key => canonicalizeDisplayName_ACU(current[key]?.name)).filter(Boolean));
    if (!addedNames.size) return;
    const historicalKeys = new Map<string, string>();
    for (const key of Object.keys(base)) {
        if (!key.startsWith('sheet_')) continue;
        const name = canonicalizeDisplayName_ACU(base[key]?.name);
        // 历史数据本身同名时，不替它消歧，由原有校验拦截。
        historicalKeys.set(name, historicalKeys.has(name) ? '' : key);
    }
    // 甲→乙、乙→丙后新增甲时，也要让出乙；Set 只遍历每个被占用的名称一次。
    for (const name of addedNames) {
        const key = historicalKeys.get(name);
        if (!key || !current[key]?.name) continue;
        base[key].name = current[key].name;
        addedNames.add(canonicalizeDisplayName_ACU(current[key].name));
    }
}

function mergeGuideStructureIntoBaseData_ACU(data: Record<string, any>): Record<string, any> {
    const base = cloneTableDataSnapshot_ACU(data) || {};
    const batchIsoKey = getCurrentIsolationKey_ACU();
    const sheetGuideForBatch = getChatSheetGuideDataForIsolationKey_ACU(batchIsoKey);
    if (!sheetGuideForBatch || typeof sheetGuideForBatch !== 'object' || !Object.keys(sheetGuideForBatch).some(k => k.startsWith('sheet_'))) {
        return base;
    }

    const guideBase = buildGuidedBaseDataFromSheetGuide_ACU(sheetGuideForBatch);
    if (guideBase) restoreReusedSheetNames_ACU(base, guideBase);
    if (!base.mate && guideBase?.mate) base.mate = JSON.parse(JSON.stringify(guideBase.mate));
    Object.keys(guideBase || {}).forEach(sheetKey => {
        if (!sheetKey.startsWith('sheet_')) return;
        if (base[sheetKey]) {
            restoreGuideStructure(base[sheetKey], guideBase[sheetKey]);
        } else {
            base[sheetKey] = JSON.parse(JSON.stringify(guideBase[sheetKey]));
        }
    });
    return base;
}

async function loadV2ReplayMergeBase_ACU(
    batchNumber: number,
    options: { maxMessageIndex?: number; preserveHistoricalSchema?: boolean; chatOverrideForReplay?: any[] } = {},
    replayEvidence?: import('./v2-replay-session').V2ReplayEvidence_ACU | null,
    chatView?: TableFillChatView_ACU,
): Promise<{ data: Record<string, any> | null; attempted: boolean; failed?: string }> {
    const chat = options.chatOverrideForReplay ?? chatView?.chat ?? getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) return { data: null, attempted: false };

    const isolationKey = getCurrentIsolationKey_ACU();
    const strategy = resolveTableStorageStrategy_ACU(chat, isolationKey, {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
    });
    if (strategy.mode !== 'v2') return { data: null, attempted: false };

    try {
        const replayResult = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
            ...(Number.isInteger(options.maxMessageIndex) ? { maxMessageIndex: options.maxMessageIndex } : {}),
            updateRuntimeState: false,
            allowTemporaryTemplateBaseline: true,
            throwOnRecoveryRequired: true,
            // 自动填表与 merge-base 预读不得在后台隐式改写历史
            backgroundFixation: 'skip',
            ...(replayEvidence ? { replayEvidence } : {}),
        });
        // 回放宽容、写入严格：Tier-1 宽容回放结果可读，但不是严格可写历史，不能作为
        // 填表 merge base 喂给 AI（否则本轮生成基于兼容态数据，提交时才被 persist 写前门
        // 拒绝，浪费 AI 调用）。在 AI 调用前中止本批（catch 会转为 failed 并阻止本批继续）；
        // 自动填表不弹窗也不改写历史，由手动操作在当前操作处处理。
        if (replayResult?.baseKind === 'compat_tolerant_replay') {
            throw new Error(
                `V2 replay 仅可经兼容宽容回放读出（严格回放失败：${replayResult.legacyToleranceDiagnosis?.strictError || '未知错误'}），不能作为填表基底；`
                + '自动填表不会改写历史，请使用手动追平或切换模板在当前操作处修复，或先到「数据管理」页导出原始数据帧备份。',
            );
        }
        if (hasStructuralReplayCompatibilityRepairs_ACU(replayResult?.compatibilityRepairs)) {
            const affectedSheetKeys = [...new Set((replayResult.compatibilityRepairs || []).map(item => item.sheetKey))];
            throw new Error(`V2 replay 存在结构性兼容修复（${affectedSheetKeys.join('、') || '未知 Sheet'}），不能继续生成新表格增量；请先到「数据管理」页导出原始数据帧备份，再通过手动操作处理。`);
        }
        const cloned = cloneTableDataSnapshot_ACU(replayResult?.data as any);
        if (!hasUsableRuntimeTableData_ACU(cloned)) return { data: null, attempted: true };
        const mergedData = options.preserveHistoricalSchema
            ? (cloned as Record<string, any>)
            : mergeGuideStructureIntoBaseData_ACU(cloned as Record<string, any>);
        if (!chatView && !options.preserveHistoricalSchema) {
            _set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(mergedData)));
        }
        const scope = Number.isInteger(options.maxMessageIndex) ? `<=${options.maxMessageIndex}` : 'latest';
        const baseKind = replayResult?.baseKind === 'temporary_template_baseline' ? 'temporary-template' : 'checkpoint';
        logDebug_ACU(`[Batch ${batchNumber}] Using V2 replay state as merge base (${scope}, base=${baseKind}${options.preserveHistoricalSchema ? ', historical-schema' : ''}).`);
        return { data: mergedData, attempted: true };
    } catch (error) {
        // 回放异常与「边界内确实没有数据」必须区分开。
        // 回放坏掉时若退化成空模板基底，AI 会以为表是空的并生成 INSERT，
        // 写下的增量与真实基底同 row_id 冲突（UNIQUE constraint failed），坏数据继续扩散。
        const message = error instanceof Error ? error.message : String(error);
        logError_ACU(`[Batch ${batchNumber}] V2 replay merge base failed; 已中止本批填表以避免写出冲突增量。`, error);
        return { data: null, attempted: true, failed: message };
    }
}


/** 空基底退化提示的节流窗口：同一次手动补齐会按批次多次命中，30 秒内只提示一次。 */
const EMPTY_BASE_FALLBACK_TOAST_THROTTLE_MS_ACU = 30_000;
let lastEmptyBaseFallbackToastAt_ACU = 0;

/**
 * S2-3：有界填表在目标楼层前找不到任何可回放表格基底时，会从空指导表/模板结构起底填表。
 * 该退化语义上是安全的（避免把边界后的未来状态喂给本批次），但必须让用户知道
 * 「本次填表不含任何历史数据」，否则会误以为历史数据参与了填表。提示绝不抛错，且做节流去重。
 */
function notifyBoundedEmptyBaseFallback_ACU(batchNumber: number): void {
    try {
        const now = Date.now();
        if (now - lastEmptyBaseFallbackToastAt_ACU < EMPTY_BASE_FALLBACK_TOAST_THROTTLE_MS_ACU) return;
        lastEmptyBaseFallbackToastAt_ACU = now;
        showUiSurfaceToast_ACU({
            kind: 'info',
            text: `目标楼层及其之前没有可用的表格历史基底，本次填表（批次 ${batchNumber} 起）将从空白模板结构开始，不包含任何历史表格数据。`,
        });
    } catch (_) {}
}

function buildGuideOrTemplateMergeBase_ACU(batchNumber: number): { data: Record<string, any> | null; error: string | null } {
    const batchIsoKey = getCurrentIsolationKey_ACU();
    const sheetGuideForBatch = getChatSheetGuideDataForIsolationKey_ACU(batchIsoKey);
    if (sheetGuideForBatch && typeof sheetGuideForBatch === 'object' && Object.keys(sheetGuideForBatch).some(k => k.startsWith('sheet_'))) {
        const data = buildGuidedBaseDataFromSheetGuide_ACU(sheetGuideForBatch);
        logDebug_ACU(`[Batch ${batchNumber}] Using chat sheet guide as merge base.`);
        return { data, error: null };
    }
    const data = parseTableTemplateJson_ACU({ stripSeedRows: true });
    logDebug_ACU(`[Batch ${batchNumber}] No chat sheet guide found, using template as merge base.`);
    return { data, error: null };
}

/**
 * 解析有界填表 bucket 的基底回放边界（消息索引，含）。
 *
 * persist 把本 bucket 的 operations 追加到 saveTargetIndex 帧的既有内容之后，回放时它们
 * 叠加在「≤ saveTargetIndex 的全部既有帧」之上。基底若只回放到 bucket 首楼 - 1，目标楼层上
 * 已经存在的内容——典型是前端开局脚本通过 CRUD API 写入、落成 init full checkpoint 的行——
 * 不会进入 prompt：AI 把这些表当成空表重新 INSERT，提交时撞 live SQLite 的 UNIQUE 约束，
 * 或在回放中把同一批行翻倍。基底边界必须与 persist 前 replayBeforeAppend 的 boundary 一致。
 *
 * - 追加模式（普通自动/手动填表）：边界提升到 saveTargetIndex；
 * - 增量替换模式（追平、跨根 post 段）：目标楼层内旧增量会被裁剪、full checkpoint 保留，
 *   因此只把边界提升到落在 (lowerBound, saveTargetIndex] 内的 replay root；
 * - preserveLowerBound（stage_only 与手动重填）：前者刻意从根之前起算，后者依赖临时基线
 *   逐 bucket 累积并在末尾原子重建根，保持 lowerBound 不变。
 */
export function resolveBucketMergeBaseMaxMessageIndex_ACU(params: {
    lowerBound: number;
    saveTargetIndex: number;
    chat: any[] | null | undefined;
    isolationKey: string;
    replaceExistingIncremental?: boolean;
    preserveReadableExistingIncremental?: boolean;
    preserveLowerBound?: boolean;
}): number {
    const { lowerBound, saveTargetIndex } = params;
    if (params.preserveLowerBound) return lowerBound;
    if (!Number.isInteger(saveTargetIndex) || saveTargetIndex <= lowerBound) return lowerBound;
    if (params.replaceExistingIncremental && !params.preserveReadableExistingIncremental) {
        const rootIndex = getLatestV2FullCheckpointMessageIndex_ACU(params.chat || [], params.isolationKey);
        return rootIndex > lowerBound && rootIndex <= saveTargetIndex ? rootIndex : lowerBound;
    }
    return saveTargetIndex;
}

/**
 * 收集目标楼层之后的聊天历史中已被引用或新增的 row_id（按 sheetKey 归类），
 * 供较早批次 AI 新增行分配 row_id 时预留避让，避免与较晚楼层的手动新增行撞号。
 */
async function collectFutureReservedRowIdsBySheetKey_ACU(
    chat: any[],
    isolationKey: string,
    afterMessageIndex: number,
    sheetKeys: readonly string[],
): Promise<Map<string, Set<string>>> {
    const reserved = new Map<string, Set<string>>();
    if (!Array.isArray(chat) || afterMessageIndex < 0 || afterMessageIndex >= chat.length - 1 || sheetKeys.length === 0) {
        return reserved;
    }
    const targetSet = new Set(sheetKeys);
    const addRowId = (sheetKey: string, rawRowId: unknown): void => {
        if (!targetSet.has(sheetKey)) return;
        const normalized = String(rawRowId ?? '').trim();
        if (!normalized) return;
        let bucket = reserved.get(sheetKey);
        if (!bucket) {
            bucket = new Set<string>();
            reserved.set(sheetKey, bucket);
        }
        bucket.add(normalized);
    };
    const addSheetRows = (sheetKey: string, sheet: any): void => {
        if (!targetSet.has(sheetKey) || !sheet || !Array.isArray(sheet.content)) return;
        for (let rowIdx = 1; rowIdx < sheet.content.length; rowIdx += 1) {
            const row = sheet.content[rowIdx];
            if (Array.isArray(row)) addRowId(sheetKey, row[0]);
        }
    };
    for (let index = afterMessageIndex + 1; index < chat.length; index += 1) {
        const msg = chat[index];
        if (!msg || msg.is_user) continue;
        const tagData = readIsolatedTagData_ACU(msg, isolationKey) as any;
        if (!isV2TagData_ACU(tagData)) continue;
        const frame = tagData.storageFrame;
        if (frame.checkpoint?.kind === 'full' && frame.checkpoint.data) {
            for (const sheetKey of targetSet) addSheetRows(sheetKey, frame.checkpoint.data[sheetKey]);
        }
        for (const record of getFrameSheetCheckpointRecords_ACU(frame)) {
            if (record.checkpoint?.sheetKey) addSheetRows(record.checkpoint.sheetKey, record.checkpoint.data);
        }
        for (const entry of frame.logEntries || []) {
            if (!entry || typeof entry !== 'object') continue;
            for (const op of entry.operations || []) {
                if (!op || typeof op !== 'object') continue;
                if (op.kind === 'row_upsert' || op.kind === 'row_delete') {
                    addRowId(op.sheetKey, op.rowId);
                    if (op.kind === 'row_upsert' && Array.isArray(op.cells)) addRowId(op.sheetKey, op.cells[0]);
                } else if (op.kind === 'sheet_replace') {
                    addSheetRows(op.sheetKey, op.sheet);
                } else if (op.kind === 'data_replace' && op.data) {
                    for (const sheetKey of targetSet) addSheetRows(sheetKey, op.data[sheetKey]);
                } else if (op.kind === 'sql_sheet_batch' && typeof op.sheetKey === 'string' && targetSet.has(op.sheetKey)) {
                    const extracted = extractRowIdsFromSqlSheetBatch_ACU(op);
                    if (extracted.ok) {
                        for (const rowId of extracted.rowIds) addRowId(op.sheetKey, rowId);
                    }
                }
            }
            for (const patch of entry.patches || []) {
                if (!patch || typeof patch !== 'object') continue;
                if (patch.kind === 'row_upsert' || patch.kind === 'row_delete') {
                    addRowId(patch.sheetKey, patch.rowId);
                    if (patch.kind === 'row_upsert' && Array.isArray(patch.cells)) addRowId(patch.sheetKey, patch.cells[0]);
                } else if (patch.kind === 'sheet_replace') {
                    addSheetRows(patch.sheetKey, patch.sheet);
                }
            }
        }
    }
    // 兜底补充全聊天回放终态中的 row_id（覆盖 sql_batch / table_edit_dsl / 未列出 row_id 的 SQL 插入）。
    try {
        const headReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
            updateRuntimeState: false,
            backgroundFixation: 'skip',
        });
        if (headReplay?.data) {
            for (const sheetKey of targetSet) addSheetRows(sheetKey, (headReplay.data as any)[sheetKey]);
        }
    } catch {
        // 回放不可用时沿用逐帧静态扫描收集到的预留集。
    }
    return reserved;
}

/** 原生模式：若本批 AI 新插入的行分配到的 row_id 与较晚楼层预留 row_id 冲突，为其重新分配未占用 row_id。 */
function remapNewlyInsertedCollidingRowIds_ACU(
    baseSnapshot: Record<string, any>,
    workingTableData: Record<string, any>,
    reservedBySheetKey: ReadonlyMap<string, ReadonlySet<string>>,
): void {
    for (const [sheetKey, futureReserved] of reservedBySheetKey) {
        if (!futureReserved || futureReserved.size === 0) continue;
        const workingSheet = workingTableData?.[sheetKey];
        if (!workingSheet || !Array.isArray(workingSheet.content) || workingSheet.content.length <= 1) continue;
        const baseSheet = baseSnapshot?.[sheetKey];
        const baseRowIds = new Set<string>();
        if (baseSheet && Array.isArray(baseSheet.content)) {
            for (let i = 1; i < baseSheet.content.length; i += 1) {
                const id = Array.isArray(baseSheet.content[i]) ? String(baseSheet.content[i][0] ?? '').trim() : '';
                if (id) baseRowIds.add(id);
            }
        }
        const allUsedRowIds = createStableRowIdReservation_ACU(workingSheet.content.slice(1));
        for (const id of futureReserved) allUsedRowIds.add(id);
        for (let i = 1; i < workingSheet.content.length; i += 1) {
            const row = workingSheet.content[i];
            if (!Array.isArray(row)) continue;
            const rowId = String(row[0] ?? '').trim();
            if (!rowId || baseRowIds.has(rowId) || !futureReserved.has(rowId)) continue;
            const nextRowId = allocateStableRowId_ACU(allUsedRowIds);
            row[0] = nextRowId;
            allUsedRowIds.add(nextRowId);
        }
    }
}

interface SkippedPreBoundaryFloorInfo_ACU {
    sheetKey: string;
    sheetName: string;
    skippedAiFloors: number[];
    resumeFromAiFloor: number;
}

function formatSkippedPreBoundaryNotice_ACU(items: readonly SkippedPreBoundaryFloorInfo_ACU[]): string | undefined {
    if (!items.length) return undefined;
    const parts = items.map(item => {
        const floorsText = item.skippedAiFloors.length === 1
            ? `第 ${item.skippedAiFloors[0]} 楼`
            : `第 ${item.skippedAiFloors[0]}~${item.skippedAiFloors[item.skippedAiFloors.length - 1]} 楼`;
        return `「${item.sheetName}」跳过存档前的${floorsText}并从第 ${item.resumeFromAiFloor} 楼接着填`;
    });
    return `完整存档已有部分表的新内容，已保留既有内容：${parts.join('；')}（跳过楼层未记为已填）。`;
}

/** 逐表裁剪手动追平计划中位于完整存档之前的待填楼层（仅针对存档已有新内容的表），其他表照常保留。 */
function pruneManualCatchUpPlanPreBoundarySheets_ACU(
    plan: ManualCatchUpPlan_ACU,
    chat: any[],
    originalFullIndex: number,
    skippedSheetKeySet: ReadonlySet<string>,
    sheetNameByKey: ReadonlyMap<string, string>,
): { plan: ManualCatchUpPlan_ACU; skippedPreBoundaryFloors: SkippedPreBoundaryFloorInfo_ACU[] } {
    const skippedFloorsMap = new Map<string, Set<number>>();
    const nextWaves: ManualCatchUpWave_ACU[] = [];
    for (const wave of plan.waves) {
        const preIndices = wave.messageIndices.filter(index => index < originalFullIndex);
        const postIndices = wave.messageIndices.filter(index => index >= originalFullIndex);
        if (preIndices.length > 0) {
            const preAiFloors = preIndices.map(index => countAiMessagesUpToIndex_ACU(chat, index)).filter(floor => floor > 0);
            for (const sheetKey of wave.sheetKeys) {
                if (!skippedSheetKeySet.has(sheetKey)) continue;
                let floorSet = skippedFloorsMap.get(sheetKey);
                if (!floorSet) {
                    floorSet = new Set<number>();
                    skippedFloorsMap.set(sheetKey, floorSet);
                }
                for (const floor of preAiFloors) floorSet.add(floor);
            }
            const keptGroups = wave.groups
                .map(group => ({
                    ...group,
                    sheetKeys: group.sheetKeys.filter(sheetKey => !skippedSheetKeySet.has(sheetKey)),
                }))
                .filter(group => group.sheetKeys.length > 0);
            const keptSheetKeys = [...new Set(keptGroups.flatMap(group => group.sheetKeys))].sort();
            if (keptSheetKeys.length > 0) {
                nextWaves.push({
                    startAiFloor: countAiMessagesUpToIndex_ACU(chat, preIndices[0]) || wave.startAiFloor,
                    endAiFloor: countAiMessagesUpToIndex_ACU(chat, preIndices[preIndices.length - 1]) || wave.endAiFloor,
                    messageIndices: preIndices,
                    sheetKeys: keptSheetKeys,
                    groups: keptGroups,
                });
            }
        }
        if (postIndices.length > 0) {
            nextWaves.push({
                startAiFloor: countAiMessagesUpToIndex_ACU(chat, postIndices[0]) || wave.startAiFloor,
                endAiFloor: countAiMessagesUpToIndex_ACU(chat, postIndices[postIndices.length - 1]) || wave.endAiFloor,
                messageIndices: postIndices,
                sheetKeys: [...wave.sheetKeys],
                groups: wave.groups.map(group => ({ ...group, sheetKeys: [...group.sheetKeys] })),
            });
        }
    }
    const resumeFromAiFloor = countAiMessagesUpToIndex_ACU(chat, originalFullIndex);
    const skippedPreBoundaryFloors: SkippedPreBoundaryFloorInfo_ACU[] = [...skippedFloorsMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([sheetKey, floorSet]) => ({
            sheetKey,
            sheetName: sheetNameByKey.get(sheetKey) || sheetKey,
            skippedAiFloors: [...floorSet].sort((a, b) => a - b),
            resumeFromAiFloor,
        }));
    const nextPlan: ManualCatchUpPlan_ACU = {
        ...plan,
        waves: nextWaves,
        planSignature: JSON.stringify({
            targetAiFloor: plan.targetAiFloor,
            targetMessageIndex: plan.targetMessageIndex,
            waves: nextWaves.map(w => ({ startAiFloor: w.startAiFloor, endAiFloor: w.endAiFloor, sheetKeys: w.sheetKeys })),
        }),
    };
    return { plan: nextPlan, skippedPreBoundaryFloors };
}

/** 逐表裁剪自动填表分组中位于完整存档之前的楼层（仅针对存档已有新内容的表），保留存档及之后楼层与其他表的存档前楼层。 */
function pruneAutoFillGroupsPreBoundarySheets_ACU(
    groups: GroupedRuntimeUpdateGroup_ACU[],
    originalFullIndex: number,
    skippedSheetKeySet: ReadonlySet<string>,
): GroupedRuntimeUpdateGroup_ACU[] {
    const result: GroupedRuntimeUpdateGroup_ACU[] = [];
    for (const group of groups) {
        const sortedIndices = [...(group.indices || [])].sort((a, b) => a - b);
        const preIndices = sortedIndices.filter(index => index < originalFullIndex);
        const postIndices = sortedIndices.filter(index => index >= originalFullIndex);
        const skippedInGroup = (group.sheetKeys || []).filter(key => skippedSheetKeySet.has(key));
        const keptInGroup = (group.sheetKeys || []).filter(key => !skippedSheetKeySet.has(key));
        if (skippedInGroup.length === 0 || preIndices.length === 0) {
            if (sortedIndices.length > 0 && (group.sheetKeys || []).length > 0) {
                result.push({ ...group, indices: sortedIndices, sheetKeys: [...(group.sheetKeys || [])] });
            }
            continue;
        }
        if (keptInGroup.length === 0) {
            if (postIndices.length > 0) {
                result.push({ ...group, indices: postIndices, sheetKeys: [...skippedInGroup] });
            }
            continue;
        }
        // 同组内既有要跳过存档前的表、又有需补填存档前的表：拆分 pre 段（只含未跳过表）与 post 段（含全部表）。
        result.push({
            ...group,
            key: `${group.key}|pre`,
            indices: preIndices,
            sheetKeys: keptInGroup,
        });
        if (postIndices.length > 0) {
            result.push({
                ...group,
                key: `${group.key}|post`,
                indices: postIndices,
                sheetKeys: [...(group.sheetKeys || [])],
            });
        }
    }
    return result;
}

/**
 * SQLite 持久化提交的 SQL 直接在 live runtime 上执行，因此 prompt 基底必须就是 live runtime
 * 的当前快照——8.9.2 的 SQL 模式 prompt 一直如此读取，前端 CRUD 写入的行天然在基底里，
 * AI 不会重复 INSERT。9.1 起 prompt 改用本批 tableData，若这里仍用「≤ 首楼-1 的聊天回放」，
 * 目标楼层帧 / 尚未进入回放的运行时行会从 prompt 消失，AI 对已存在的行重新 INSERT，
 * 撞 live SQLite 的 UNIQUE 约束或把行数翻倍。逐 bucket 现取快照，多批重填第二桶起
 * 也能看到前一桶结果（不再是请求前冻结的空表）。
 *
 * 只对写 live runtime 的持久化 bucket 生效；stage_only 走隔离 detached provider，
 * 仍以聊天回放为基底。runtime 不可用时回落到回放链路。
 */
async function readLiveSqliteRuntimeMergeBase_ACU(batchNumber: number): Promise<Record<string, any> | null> {
    if (!isSqliteMode()) return null;
    try {
        const provider = await ensureStorageProviderReady_ACU();
        if (provider.mode !== 'sqlite') return null;
        const snapshot = cloneTableDataSnapshot_ACU(provider.getCurrentData() as any);
        if (!hasUsableRuntimeTableData_ACU(snapshot)) return null;
        logDebug_ACU(`[Batch ${batchNumber}] Using live SQLite runtime snapshot as merge base (SQL executes against it).`);
        return mergeGuideStructureIntoBaseData_ACU(snapshot as Record<string, any>);
    } catch (error) {
        logWarn_ACU(`[Batch ${batchNumber}] live SQLite runtime 快照不可用，回落到聊天回放基底。`, error);
        return null;
    }
}

export async function buildBatchMergeBase_ACU(
    batchNumber: number,
    options: {
        maxMessageIndex?: number;
        chatView?: TableFillChatView_ACU;
        /** 本批 SQL 将在 live runtime 上执行（非 stage_only 且目标不早于后续 V2 变更帧）：SQLite 模式下以 live runtime 快照为基底。 */
        liveRuntimeAuthoritative?: boolean;
        /** 历史边界写入：忠实保留回放得到的历史表结构，不用当前最新 guide 覆写历史 DDL 或注入未来新增表。 */
        preserveHistoricalSchema?: boolean;
        /** 仅裁剪不可读坏日志后的候选聊天（供保留可读手动记录模式在有坏日志时构建基底）。 */
        chatOverrideForReplay?: any[];
    } = {},
    replayEvidence?: import('./v2-replay-session').V2ReplayEvidence_ACU | null,
): Promise<{ data: Record<string, any> | null; error: string | null }> {
    try {
        const { chatView } = options;
        chatView?.assertCurrent();
        const hasBoundedScope = Number.isInteger(options.maxMessageIndex)
            && !(chatView && options.liveRuntimeAuthoritative && isSqliteMode());
        const replayOptions = {
            ...(hasBoundedScope ? { maxMessageIndex: options.maxMessageIndex } : {}),
            ...(options.preserveHistoricalSchema ? { preserveHistoricalSchema: true } : {}),
            ...(options.chatOverrideForReplay ? { chatOverrideForReplay: options.chatOverrideForReplay } : {}),
        };
        if (options.liveRuntimeAuthoritative && !chatView) {
            const liveRuntimeBase = await readLiveSqliteRuntimeMergeBase_ACU(batchNumber);
            if (liveRuntimeBase) return { data: liveRuntimeBase, error: null };
        }
        if (hasBoundedScope) {
            const v2ReplayResult = await loadV2ReplayMergeBase_ACU(batchNumber, replayOptions, replayEvidence, chatView);
            if (v2ReplayResult.data) return { data: v2ReplayResult.data, error: null };
            if (v2ReplayResult.failed) {
                // 回放坏了：绝不能退化为空基底去填表，否则 AI 会按空表生成 INSERT，
                // 与真实基底的同 row_id 冲突，把损坏继续放大。
                return {
                    data: null,
                    error: `历史表格数据回放失败（已自动尝试全部兼容读取层仍失败），已中止填表以避免写出冲突增量。请先到「数据管理」页导出原始数据帧备份后再排查：${v2ReplayResult.failed}`,
                };
            }
            // 有历史边界时不能让 SQLite latest runtime 越过 maxMessageIndex；
            // 若当前聊天已进入 V2 replay 语义但边界内无可用基底，同样不能退回最新 runtime，
            // 否则会把目标范围之后的未来表格状态带回 prompt。只有非 SQLite 且未命中 V2 replay
            // 的旧路径才允许沿用 runtime fallback，以保留连续 bucket 的既有行为。
            if (isSqliteMode() || v2ReplayResult.attempted) {
                notifyBoundedEmptyBaseFallback_ACU(batchNumber);
                return buildGuideOrTemplateMergeBase_ACU(batchNumber);
            }
        }

        const runtimeData = chatView ? null : getRuntimeTableDataSnapshot_ACU();
        if (runtimeData && isSqliteMode()) {
            logDebug_ACU(`[Batch ${batchNumber}] Using SQLite runtime storage snapshot as merge base.`);
            return { data: mergeGuideStructureIntoBaseData_ACU(runtimeData), error: null };
        }

        const v2ReplayResult = await loadV2ReplayMergeBase_ACU(batchNumber, replayOptions, replayEvidence, chatView);
        if (v2ReplayResult.data) return { data: v2ReplayResult.data, error: null };
        if (v2ReplayResult.failed) {
            return {
                data: null,
                error: `历史表格数据回放失败（已自动尝试全部兼容读取层仍失败），已中止填表以避免写出冲突增量。请先到「数据管理」页导出原始数据帧备份后再排查：${v2ReplayResult.failed}`,
            };
        }

        // 指定了历史边界时，若当前聊天是 V2 但边界前没有可重放 checkpoint，不能退回“最新运行时快照”，
        // 否则会把目标楼之后的表格数据喂给本批次；此时应按空指导表/模板从零开始。
        if (!isSqliteMode() && v2ReplayResult.attempted && hasBoundedScope) {
            notifyBoundedEmptyBaseFallback_ACU(batchNumber);
            return buildGuideOrTemplateMergeBase_ACU(batchNumber);
        }

        if (runtimeData) {
            logDebug_ACU(`[Batch ${batchNumber}] Using runtime storage snapshot as merge base.`);
            return { data: mergeGuideStructureIntoBaseData_ACU(runtimeData), error: null };
        }

        return buildGuideOrTemplateMergeBase_ACU(batchNumber);
    } catch (e) {
        logError_ACU(`[Batch ${batchNumber}] Failed to build merge base from guide/template.`, e);
        return { data: null, error: '无法构建合并基底，操作已终止。' };
    }
}


/**
 * 确定更新模式
 * 纯业务逻辑
 */
export function resolveUpdateMode_ACU(mode: string): string {
    if (mode === 'auto_unified' || mode === 'manual_unified' || mode === 'full') {
        return mode;
    } else if (mode === 'auto_summary_silent') {
        return 'auto_summary_silent';
    } else if (mode && mode.startsWith('manual')) {
        if (mode.includes('summary')) return 'manual_summary';
        else if (mode === 'manual_independent') return 'manual_independent';
        else return 'manual_standard';
    } else {
        if (mode && mode.includes('summary')) return 'auto_summary';
        else return 'auto_standard';
    }
}

function normalFillSource_ACU(updateMode: string) {
    return updateMode.startsWith('auto') ? 'auto_fill' : 'manual_fill';
}

export async function collectGroupFillResponse_ACU(
    job: GroupFillJob_ACU,
    feedback?: {
        lastSqlError?: string | null;
        lastUnifiedError?: string | null;
        lastAiResponse?: string;
        retryHistory?: readonly TableFillRetryTurn_ACU[];
    },
    abortController: AbortController | null = new AbortController(),
    options: {
        onProgress?: (event: CardUpdateProgressEvent) => void;
        maxRetriesOverride?: number;
        respectGlobalStop?: boolean;
        worldbookReadContext?: LorebookReadContext_ACU;
        assertCurrent?: () => void;
    } = {}
): Promise<GroupFillResponse_ACU> {
    const effectiveAbortController = abortController || new AbortController();
    const isStopped = () => effectiveAbortController.signal.aborted || (options.respectGlobalStop !== false && wasStoppedByUser_ACU);
    const maxRetries = options.maxRetriesOverride || settings_ACU.tableMaxRetries || 3;
    const diagnoseInput = (diagnosticCode: string, attempt = 0, error?: unknown): void => {
        if (job.requestOptions?.autoFillDiagnostics) logAutoFillSkip_ACU('input_preparation_failed', {
            runId: job.performanceRunId || job.requestOptions.performanceRunId,
            batchNumber: job.batchNumber, stage: 'prepare', diagnosticCode, attempt,
            ...(error !== undefined ? extractAutoFillErrorDetails_ACU(error) : {}),
        });
    };
    if (isStopped()) {
        diagnoseInput('user_aborted');
        return { job, success: false, attempt: 0, aborted: true };
    }
    options.assertCurrent?.();
    // 请求前冻结 runtime schema 失败 = 本地基础设施失败：模型无法通过重试修复。
    // 必须在 AI 调用前 fail-closed，避免消耗 token 后在提交阶段才失败。
    const runtimeSchemaFailure = job.sqlApplyScope?.runtimeSchemaFailure;
    if (runtimeSchemaFailure) {
        const error = `SQLite runtime schema 冻结失败（${runtimeSchemaFailure.code}）：${runtimeSchemaFailure.message}`;
        diagnoseInput('runtime_schema_unavailable', 0, error);
        return {
            job,
            success: false,
            attempt: 0,
            error,
            rawError: error,
            errorCategory: 'infrastructure',
        };
    }
    options.onProgress?.({ phase: 'preparing', attempt: 1, maxRetries: 1 });
    const prepareSpan = startRuntimePerformanceSpan_ACU('table-fill-prepare-ai-input', {
        runId: job.performanceRunId,
        parentSpanId: job.performanceParentSpanId,
        settings: settings_ACU,
        metrics: {
            messageCount: job.messagesForContext.length,
            sheetCount: Array.isArray(job.targetSheetKeys) ? job.targetSheetKeys.length : 0,
            sqlite: isSqliteMode(),
        },
    });
    let dynamicContent: any = null;
    try {
        dynamicContent = await prepareAIInput_ACU(job.messagesForContext, job.updateMode, job.targetSheetKeys, {
            tableData: job.baseSnapshot,
            isolatedSnapshot: job.isolatedSnapshot,
            excludeImportTaggedWorldbookEntries: job.isImportMode === true && settings_ACU.importPromptExcludeImportedWorldbookEntries !== false,
            agentGreenlights: Array.isArray(pendingFinalGenerationGreenlights_ACU) ? [...pendingFinalGenerationGreenlights_ACU] : [],
            ...(job.chatOverride ? { chatOverride: job.chatOverride } : {}),
            isolationKey: job.isolationKey,
            templateScope: job.templateScope,
            sqlApplyScope: job.sqlApplyScope,
            signal: effectiveAbortController.signal,
            worldbookReadContext: options.worldbookReadContext,
        });
    } catch (error: any) {
        prepareSpan.end({ success: false });
        diagnoseInput(error?.name === 'AbortError' || isStopped() ? 'user_aborted' : 'prepare_input_exception');
        if (error?.name === 'AbortError' || isStopped()) return { job, success: false, attempt: 0, aborted: true };
        throw error;
    }
    if (job.newColumnBatch && dynamicContent?.ok !== false && dynamicContent) {
        const { progress, floors } = job.newColumnBatch;
        const targets = (job.targetSheetKeys || []).map(key => {
            const sheet = job.baseSnapshot[key];
            const columns = activeNewColumns_ACU(progress[key], sheet, floors?.[0]);
            return sheet.name + '：' + columns.map(c => c.header).join('、');
        });
        dynamicContent.tableDataText = (dynamicContent.tableDataText || '')
            + '\n本次仅补新列：' + targets.join('；') + '。只更新已有行中为空或为模板默认值的这些列。不要增删行、修改其他列或覆盖已有内容。没有依据时留空。';
    }
    prepareSpan.end({ success: Boolean(dynamicContent) });
    options.assertCurrent?.();
    if (dynamicContent && typeof dynamicContent === 'object' && dynamicContent.ok === false) {
        diagnoseInput('provider_load_failed');
        const failure = dynamicContent as { failureCode?: string; message?: string };
        const error = `无法准备AI输入（${failure.failureCode || 'provider_load_failed'}）：${failure.message || 'SQLite 运行时未就绪。'}`;
        return {
            job,
            success: false,
            attempt: 0,
            error,
            rawError: error,
            errorCategory: 'infrastructure',
        };
    }

    if (!dynamicContent) {
        diagnoseInput('table_data_unavailable');
        return {
            job,
            success: false,
            attempt: 0,
            error: '无法准备AI输入，数据库未加载。',
            rawError: '无法准备AI输入，数据库未加载。',
            errorCategory: 'infrastructure',
        };
    }
    let lastErrorMessage = 'AI响应中未找到完整有效的 <tableEdit> 标签';
    let lastErrorCategory: TableUpdateCommitErrorCategory_ACU = 'model';
    const retryHistory: TableFillRetryTurn_ACU[] = [...(feedback?.retryHistory || [])];
    const previousError = feedback?.lastUnifiedError || (isSqliteMode() ? feedback?.lastSqlError : null);
    if (previousError) retryHistory.push({
        response: feedback?.lastAiResponse || '',
        error: sanitizeRetryFeedback_ACU(previousError),
    });
    let lastAiResponse = '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (isStopped()) {
            diagnoseInput('user_aborted', attempt);
            return { job, success: false, attempt, aborted: true };
        }

        options.onProgress?.({ phase: 'calling_ai', attempt, maxRetries });

        lastAiResponse = '';
        try {
            const aiWaitSpan = startRuntimePerformanceSpan_ACU('table-fill-ai-wait', {
                runId: job.performanceRunId,
                parentSpanId: job.performanceParentSpanId,
                settings: settings_ACU,
                metrics: { sheetCount: Array.isArray(job.targetSheetKeys) ? job.targetSheetKeys.length : 0 },
            });
            let aiResponse: string;
            let submittedViaTool = false;
            const diagnoseResponse = (diagnosticCode: string, error?: unknown): void => {
                if (job.requestOptions?.autoFillDiagnostics) logAutoFillSkip_ACU('execution_failed', {
                    runId: job.performanceRunId || job.requestOptions.performanceRunId,
                    batchNumber: job.batchNumber, stage: 'response', attempt, diagnosticCode,
                    ...(error !== undefined ? extractAutoFillErrorDetails_ACU(error) : {}),
                });
            };
            try {
                aiResponse = await callCustomOpenAI_ACU(dynamicContent, effectiveAbortController, {
                    ...(job.requestOptions || {}),
                    attempt,
                    tableFillRetryHistory: [...retryHistory],
                    onTableFillResponse: (response: string) => { lastAiResponse = response; },
                    isolatedSnapshot: job.isolatedSnapshot,
                    assertCurrent: options.assertCurrent,
                    tableData: job.baseSnapshot,
                    chatSnapshot: job.isolatedSnapshot ? job.messagesForContext : undefined,
                    targetSheetKeys: job.targetSheetKeys,
                    // 工具提交不含正文思考，回复长度阈值只约束正文提取兜底。
                    onTableFillToolSubmitted: () => { submittedViaTool = true; },
                });
                if (!lastAiResponse) lastAiResponse = aiResponse;
                aiWaitSpan.end({ success: true });
            } catch (error) {
                aiWaitSpan.end({ success: false });
                throw error;
            }
            if (isStopped()) {
                diagnoseResponse('user_aborted');
                return { job, success: false, attempt, aborted: true };
            }

            // 只校验填表模型的文本输出；剧情回复门槛 autoUpdateTokenThreshold 仅用于发起前的批次检查。
            const minResponseLength = settings_ACU.tableFillMinResponseLength || 0;
            if (aiResponse && !submittedViaTool && minResponseLength > 0 && aiResponse.length < minResponseLength) {
                diagnoseResponse('response_below_threshold');
                throw new ModelOutputRetryError_ACU(`填表模型输出过短 (${aiResponse.length} 字符)，低于填表输出最小长度 (${minResponseLength} 字符)`);
            }
            let normalizedAiResponse = aiResponse;
            const extractedTagContent = extractTableEditTagContent_ACU(aiResponse);
            if (extractedTagContent === null) {
                diagnoseResponse('table_edit_block_missing');
                throw new ModelOutputRetryError_ACU('AI响应中未找到完整有效的 <tableEdit> 标签');
            }
            const tableEditText = extractedTagContent;
            if (isSqliteMode() && tableEditText && isSqlContent(tableEditText)) {
                try {
                    // 隐藏列保护使用请求前冻结的 live runtime schema 证据，而不是 baseSnapshot：
                    // 历史快照可能缺失 descriptor 或含旧表头，会把 live 合法列误判为隐藏列。
                    assertNoHiddenPhysicalColumnMutations_ACU(
                        splitSqlStatements(tableEditText),
                        job.sqlApplyScope?.runtimeData ? job.sqlApplyScope.runtimeData as any : job.baseSnapshot,
                    );
                } catch (error: any) {
                    diagnoseResponse('sql_column_mutation_rejected');
                    throw new ModelOutputRetryError_ACU(error?.message || 'SQLite 填表 SQL 无效。');
                }
            }

            options.assertCurrent?.();
            return {
                job, success: true, attempt, aiResponse: normalizedAiResponse, tableEditText,
                rawAiResponse: lastAiResponse, retryHistory,
            };
        } catch (error: any) {
            if (!lastAiResponse && typeof error?.rawResponse === 'string') lastAiResponse = error.rawResponse;
            lastErrorMessage = error?.message || '未知错误';
            lastErrorCategory = error instanceof ModelOutputRetryError_ACU
                || error instanceof RetryableAiResponseError_ACU
                ? 'model'
                : 'infrastructure';
            const warnMessage = sanitizeRetryFeedback_ACU(lastErrorMessage, MAX_WARN_ERROR_LENGTH_ACU);
            logWarn_ACU(`[${formatGroupAttemptLabel_ACU(job)}] 第 ${attempt} 次尝试失败: ${warnMessage}`);
            if (error?.name === 'AbortError' || String(lastErrorMessage).toLowerCase().includes('aborted') || isStopped()) {
                return { job, success: false, attempt, aborted: true };
            }
            if (lastErrorCategory !== 'model' && error?.name !== 'TimeoutError') {
                const safeError = sanitizeRetryFeedback_ACU(lastErrorMessage, MAX_WARN_ERROR_LENGTH_ACU);
                logError_ACU(`[${formatGroupAttemptLabel_ACU(job)}] 填表失败（第 ${attempt} 次，不可重试）: ${safeError}`);
                return {
                    job,
                    success: false,
                    attempt,
                    error: safeError,
                    rawError: safeError,
                    errorCategory: lastErrorCategory,
                };
            }
            if (attempt < maxRetries) {
                if (lastErrorCategory === 'model') {
                    retryHistory.push({
                        response: lastAiResponse,
                        error: sanitizeRetryFeedback_ACU(lastErrorMessage),
                    });
                }
                options.onProgress?.({ phase: 'retry', attempt, maxRetries, message: sanitizeRetryFeedback_ACU(lastErrorMessage, 50) });
                await abortableDelay(5000, effectiveAbortController.signal);
                if (isStopped()) return { job, success: false, attempt, aborted: true };
            }
        }
    }

    const safeError = sanitizeRetryFeedback_ACU(lastErrorMessage, MAX_WARN_ERROR_LENGTH_ACU);
    logError_ACU(`[${formatGroupAttemptLabel_ACU(job)}] 填表在 ${maxRetries} 次尝试后仍失败: ${safeError}`);
    return {
        job,
        success: false,
        attempt: maxRetries,
        error: `填表在 ${maxRetries} 次尝试后仍失败: ${safeError}`,
        rawError: safeError,
        errorCategory: lastErrorCategory,
        rawAiResponse: lastAiResponse,
        retryHistory,
    };
}

function buildSqlInitializationBase_ACU(baseSnapshot: Record<string, any>, targetSheetKeys: string[]) {
    const workingTableData = JSON.parse(JSON.stringify(baseSnapshot || {}));
    const initializedSheetKeys = new Set<string>();

    let templateData: Record<string, any> | null = null;
    let guideData: Record<string, any> | null = null;
    let guidedBaseData: Record<string, any> | null = null;

    try {
        templateData = parseTableTemplateJson_ACU({ stripSeedRows: false }) as Record<string, any> | null;
    } catch (error) {
        logWarn_ACU('[SQL Init] parseTableTemplateJson_ACU failed, fallback to baseSnapshot only.', error);
    }
    try {
        guideData = getChatSheetGuideDataForIsolationKey_ACU(getCurrentIsolationKey_ACU());
        guidedBaseData = guideData ? buildGuidedBaseDataFromSheetGuide_ACU(guideData) : null;
    } catch (error) {
        logWarn_ACU('[SQL Init] getChatSheetGuideDataForIsolationKey_ACU failed, fallback to template/baseSnapshot only.', error);
    }

    if (!workingTableData.mate && templateData?.mate) {
        workingTableData.mate = JSON.parse(JSON.stringify(templateData.mate));
    }

    for (const sheetKey of Array.isArray(targetSheetKeys) ? targetSheetKeys : []) {
        if (!sheetKey || !String(sheetKey).startsWith('sheet_')) continue;

        const templateSheet = templateData?.[sheetKey];
        const guidedSheet = guidedBaseData?.[sheetKey];
        const existingSheet = workingTableData?.[sheetKey];
        const sourceSheet = guidedSheet || templateSheet;
        if ((!existingSheet || typeof existingSheet !== 'object') && (!sourceSheet || typeof sourceSheet !== 'object')) continue;

        let sheetChanged = false;
        if (!existingSheet || typeof existingSheet !== 'object') {
            workingTableData[sheetKey] = {};
            sheetChanged = true;
        }

        const targetSheet = workingTableData[sheetKey];
        const fallbackUid = guidedSheet?.uid || templateSheet?.uid;
        const fallbackName = guidedSheet?.name || templateSheet?.name;
        const fallbackSourceData = guidedSheet?.sourceData && typeof guidedSheet.sourceData === 'object'
            ? guidedSheet.sourceData
            : (templateSheet?.sourceData && typeof templateSheet.sourceData === 'object' ? templateSheet.sourceData : null);
        const fallbackUpdateConfig = guidedSheet?.updateConfig && typeof guidedSheet.updateConfig === 'object'
            ? guidedSheet.updateConfig
            : (templateSheet?.updateConfig && typeof templateSheet.updateConfig === 'object' ? templateSheet.updateConfig : null);
        const fallbackExportConfig = guidedSheet?.exportConfig && typeof guidedSheet.exportConfig === 'object'
            ? guidedSheet.exportConfig
            : (templateSheet?.exportConfig && typeof templateSheet.exportConfig === 'object' ? templateSheet.exportConfig : null);
        const fallbackOrderNo = guidedSheet?.orderNo !== undefined ? guidedSheet.orderNo : templateSheet?.orderNo;
        const headerRow = Array.isArray(targetSheet?.content?.[0])
            ? targetSheet.content[0]
            : (Array.isArray(guidedSheet?.content?.[0])
                ? guidedSheet.content[0]
                : (Array.isArray(templateSheet?.content?.[0]) ? templateSheet.content[0] : null));

        if (!targetSheet.uid && fallbackUid) { targetSheet.uid = fallbackUid; sheetChanged = true; }
        if (!targetSheet.name && fallbackName) { targetSheet.name = fallbackName; sheetChanged = true; }
        if ((!targetSheet.sourceData || typeof targetSheet.sourceData !== 'object') && fallbackSourceData) {
            targetSheet.sourceData = JSON.parse(JSON.stringify(fallbackSourceData));
            sheetChanged = true;
        } else if (!targetSheet?.sourceData?.ddl && fallbackSourceData?.ddl) {
            targetSheet.sourceData = { ...(targetSheet.sourceData || {}), ddl: fallbackSourceData.ddl };
            sheetChanged = true;
        }
        if ((!targetSheet.updateConfig || typeof targetSheet.updateConfig !== 'object') && fallbackUpdateConfig) {
            targetSheet.updateConfig = JSON.parse(JSON.stringify(fallbackUpdateConfig));
            sheetChanged = true;
        }
        if ((!targetSheet.exportConfig || typeof targetSheet.exportConfig !== 'object') && fallbackExportConfig) {
            targetSheet.exportConfig = JSON.parse(JSON.stringify(fallbackExportConfig));
            sheetChanged = true;
        }
        if ((targetSheet.orderNo === undefined || targetSheet.orderNo === null) && fallbackOrderNo !== undefined) {
            targetSheet.orderNo = fallbackOrderNo;
            sheetChanged = true;
        }

        if (!Array.isArray(targetSheet.content)) {
            targetSheet.content = headerRow ? [JSON.parse(JSON.stringify(headerRow))] : [];
            sheetChanged = true;
        } else if (targetSheet.content.length === 0 && headerRow) {
            targetSheet.content = [JSON.parse(JSON.stringify(headerRow))];
            sheetChanged = true;
        } else if (!Array.isArray(targetSheet.content[0]) && headerRow) {
            targetSheet.content[0] = JSON.parse(JSON.stringify(headerRow));
            sheetChanged = true;
        }

        if (shouldUseInitialSeedRows_ACU() && Array.isArray(targetSheet.content) && targetSheet.content.length <= 1) {
            let seedRows = getEffectiveSeedRowsForSheet_ACU(sheetKey, { guideData, allowTemplateFallback: true });
            if ((!Array.isArray(seedRows) || seedRows.length === 0) && Array.isArray(sourceSheet?.content) && sourceSheet.content.length > 1) {
                seedRows = JSON.parse(JSON.stringify(sourceSheet.content.slice(1)));
            }
            if (Array.isArray(seedRows) && seedRows.length > 0) {
                targetSheet.content = [targetSheet.content[0] || [], ...JSON.parse(JSON.stringify(seedRows))];
                targetSheet.content = ensureStableRowIdsForSheetContent_ACU(targetSheet.content);
                sheetChanged = true;
            }
        }

        if (sheetChanged) initializedSheetKeys.add(sheetKey);
    }

    return { workingTableData, initializedSheetKeys };
}

function sortGroupFillResponses_ACU(responses: GroupFillResponse_ACU[]): GroupFillResponse_ACU[] {
    return [...responses].sort((a, b) => {
        const jobA = a.job;
        const jobB = b.job;
        return (jobA?.saveTargetIndex || 0) - (jobB?.saveTargetIndex || 0)
            || (jobA?.batchNumber || 0) - (jobB?.batchNumber || 0)
            || (jobA?.groupId || 0) - (jobB?.groupId || 0)
            || String(jobA?.groupKey || '').localeCompare(String(jobB?.groupKey || ''));
    });
}

function isGroupFillSqlResponse_ACU(response: GroupFillResponse_ACU): boolean {
    return typeof response.tableEditText === 'string' && isSqlContent(response.tableEditText);
}

function isGroupFillSqlOrNoOpResponse_ACU(response: GroupFillResponse_ACU): boolean {
    return isGroupFillSqlResponse_ACU(response)
        || (typeof response.tableEditText === 'string' && isEmptyOrSqlCommentOnlyTableEdit_ACU(response.tableEditText));
}

function getMixedSqliteNonSqlResponses_ACU(responses: GroupFillResponse_ACU[]): GroupFillResponse_ACU[] {
    if (!isSqliteMode()) return [];
    const hasSql = responses.some(isGroupFillSqlResponse_ACU);
    if (!hasSql) return [];
    return responses.filter(response => !isGroupFillSqlOrNoOpResponse_ACU(response));
}

function buildMixedSqliteFormatError_ACU(nonSqlResponses: GroupFillResponse_ACU[]): string {
    const groupLabels = nonSqlResponses.map(formatResponseGroupReference_ACU).join(', ');
    return `SQLite 严格模式下同一批分组填表禁止混合 SQL/非 SQL 输出；以下分组未返回 SQL tableEdit：${groupLabels}。请只重试这些分组，并输出 SQL。`;
}

/** Run the same SQL application against the scoped candidate or historical floor snapshot when present. */
async function withFillSqlProvider_ACU<T>(
    chatView: TableFillChatView_ACU | undefined,
    apply: (provider: Awaited<ReturnType<typeof ensureStorageProviderReady_ACU>>) => Promise<T>,
    historicalBaseData?: TableDataObject_ACU | null,
): Promise<T> {
    if (!chatView && !historicalBaseData) return apply(await ensureStorageProviderReady_ACU());
    const baseData = historicalBaseData ?? await (async () => {
        const base = await buildBatchMergeBase_ACU(1, { chatView });
        if (!base.data) throw new Error(base.error || '无法建立 Swipe 的 SQLite 基底。');
        return base.data as TableDataObject_ACU;
    })();
    const provider = createDetachedSqlTableService_ACU();
    try {
        const loaded = await provider.loadFromData(baseData);
        if (loaded.error || !provider.isReady()) {
            throw new Error(loaded.error || (historicalBaseData ? '历史楼层 SQLite 基底未就绪。' : 'Swipe SQLite 未就绪。'));
        }
        chatView?.assertCurrent();
        return await apply(provider);
    } finally {
        provider.dispose();
    }
}

async function applyUnifiedGroupFillResponsesCore_ACU(
    responses: GroupFillResponse_ACU[],
    baseSnapshot: Record<string, any>,
    options: {
        saveTargetIndex?: number;
        logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
        updateMode: string;
        isImportMode: boolean;
        chatKey?: string;
        sqlChatKey?: string;
        isolationKey?: string;
        templateScope?: TemplateScope_ACU;
        sqlApplyScope?: SqlTableApplyScope_ACU;
        replaceExistingIncremental?: { targetMessageIndices: number[]; targetSheetKeys: string[] };
        preserveReadableExistingIncremental?: boolean;
        futureReservedRowIdsBySheetKey?: ReadonlyMap<string, ReadonlySet<string>>;
        manualRefillProgress?: ManualRefillProgressV2_ACU;
        manualRefillSessionV1?: ManualRefillSessionStateV1_ACU | null;
        syncAfterCommit?: boolean;
        baseRevision?: string | null;
        manualCatchUpRunId?: string;
        commitMode?: 'persist_v2' | 'stage_only';
        stagingSession?: TableFillStagingSession_ACU;
        performanceRunId?: string;
        performanceParentSpanId?: string;
        signal?: AbortSignal;
        chatView?: TableFillChatView_ACU;
        swipeBody?: string;
        /** 目标楼层早于后续 V2 状态/结构变更帧：使用 detached SQLite 在历史基底上执行，落盘后再重载 live SQLite。 */
        useHistoricalBoundedSql?: boolean;
    }
): Promise<CardUpdateResult> {
    if (options.signal?.aborted) return { success: false, modifiedKeys: [], aborted: true };
    if (options.commitMode === 'stage_only' && !options.stagingSession) {
        return { success: false, modifiedKeys: [], error: 'stage_only 提交缺少有效 staging session。', errorCategory: 'precondition' };
    }
    if (!Array.isArray(responses) || responses.length === 0) {
        return { success: false, modifiedKeys: [], error: '统一提交失败：responses 为空。', errorCategory: 'precondition' };
    }
    if (!baseSnapshot || typeof baseSnapshot !== 'object') {
        return { success: false, modifiedKeys: [], error: '统一提交失败：baseSnapshot 无效。', errorCategory: 'precondition' };
    }

    const saveTargetIndex = options.saveTargetIndex;
    if (options.logicalTarget) {
        if (saveTargetIndex !== undefined || options.commitMode !== 'stage_only' || !options.stagingSession
            || responses.some(response => JSON.stringify(response.job.logicalTarget) !== JSON.stringify(options.logicalTarget))) {
            return { success: false, modifiedKeys: [], error: '逻辑填表目标只允许同身份隔离暂存。', errorCategory: 'precondition' };
        }
    } else if (!Number.isSafeInteger(saveTargetIndex) || saveTargetIndex! < 0) {
        return { success: false, modifiedKeys: [], error: '物理填表目标下标无效。', errorCategory: 'precondition' };
    }

    const sortedResponses = sortGroupFillResponses_ACU(responses);
    const firstJob = sortedResponses[0]?.job;
    const capturedChatKey = options.chatKey ?? firstJob?.chatKey;
    const capturedIsolationKey = options.isolationKey ?? firstJob?.isolationKey ?? getCurrentIsolationKey_ACU();
    const capturedSqlChatKey = options.sqlChatKey ?? firstJob?.sqlChatKey ?? capturedChatKey ?? captureRawSqlChatKey_ACU();
    const capturedSqlIsolationKey = String(capturedIsolationKey ?? '');
    const capturedCommitChatKey = capturedChatKey ?? (capturedSqlChatKey || 'current-chat');
    const capturedSqlApplyScope = options.sqlApplyScope ?? firstJob?.sqlApplyScope;
    const capturedTemplateScope = options.templateScope !== undefined
        ? options.templateScope
        : firstJob?.templateScope !== undefined
        ? firstJob.templateScope
        : capturedSqlApplyScope
        ? buildTemplateScopeFromData_ACU(capturedSqlApplyScope.templateData)
        : resolveTemplateScope_ACU(capturedIsolationKey);

    // 请求前冻结 runtime schema 失败 = 本地前置条件/infrastructure 失败：
    // 模型无法通过重试修复，不得进入 UNIFIED_GROUP_ERROR_FEEDBACK、不得触发第二次模型调用。
    const runtimeSchemaFailure = capturedSqlApplyScope?.runtimeSchemaFailure;
    if (runtimeSchemaFailure) {
        return {
            success: false,
            modifiedKeys: [],
            error: `统一提交失败：SQLite runtime schema 冻结失败（${runtimeSchemaFailure.code}）。${sanitizeRetryFeedback_ACU(runtimeSchemaFailure.message)}`,
            errorCategory: 'infrastructure' as const,
        };
    }

    const seenTargetSheetKeys = new Set<string>();
    const allTargetSheetKeySet = new Set<string>();
    for (const response of sortedResponses) {
        if (!response.success || !response.aiResponse || response.tableEditText === undefined || response.tableEditText === null || !response.job) {
            return { success: false, modifiedKeys: [], error: '统一提交失败：存在未完成或无效的 group 响应。', errorCategory: 'precondition' };
        }
        for (const sheetKey of response.job.targetSheetKeys || []) {
            if (seenTargetSheetKeys.has(sheetKey)) {
                return { success: false, modifiedKeys: [], error: `统一提交失败：targetSheetKeys 存在重叠冲突 (${sheetKey})。`, errorCategory: 'precondition' };
            }
            seenTargetSheetKeys.add(sheetKey);
            allTargetSheetKeySet.add(sheetKey);
        }
    }

    if (firstJob.newColumnBatch) {
        // 模型编辑仅在隔离副本执行。两个存储模式共用同一处按行身份、列范围的写入裁剪。
        const data = JSON.parse(JSON.stringify(baseSnapshot));
        const progress: NewColumnProgress_ACU = {};
        const modifiedKeys: string[] = [];
        for (const response of sortedResponses) {
            const batch = response.job.newColumnBatch!;
            let candidate = JSON.parse(JSON.stringify(baseSnapshot));
            if (!isEmptyOrSqlCommentOnlyTableEdit_ACU(response.tableEditText!)) {
                let result;
                if (isSqliteMode()) {
                    const sql = await applySqlEditsToTableDataSnapshot_ACU(response.tableEditText!, candidate, 'new_columns', {
                        targetSheetKeys: response.job.targetSheetKeys, requireSheetScopedOperations: true, allowSingleTargetFallback: true,
                    });
                    if (!sql.success || !sql.workingData) return { success: false, modifiedKeys: [], error: sql.error || '补新列 SQL 执行失败。', errorCategory: 'model' };
                    candidate = sql.workingData;
                    result = sql;
                } else {
                    result = parseAndApplyTableEditsToData_ACU(response.aiResponse!, candidate, 'new_columns', false);
                }
                if (typeof result !== 'object' || !result?.appliedEdits
                    || !result.modifiedKeys.some(key => response.job.targetSheetKeys?.includes(key))) {
                    return { success: false, modifiedKeys: [], error: '补新列没有有效的更新指令。', errorCategory: 'model' };
                }
            }
            for (const key of response.job.targetSheetKeys || []) {
                const columns = batch.progress[key];
                const active = activeNewColumns_ACU(columns, data[key], batch.floors?.[0]);
                if (copyNewColumnValues_ACU(data[key], candidate[key], active, isSqliteMode())) modifiedKeys.push(key);
                const end = batch.floors?.[batch.floors.length - 1];
                progress[key] = columns.map(column => active.includes(column)
                    ? { ...column, completedAiFloor: end ?? column.completedAiFloor, autoPending: false } : column);
            }
        }
        const committed = await runTableUpdateCommit_ACU({
            source: 'group_fill', reason: '补新列', signal: options.signal, chatView: options.chatView, swipeBody: options.swipeBody,
            chatKey: capturedChatKey, isolationKey: capturedIsolationKey, baseRevision: options.baseRevision,
            writeSet: buildWriteSetForSheetKeys_ACU([...allTargetSheetKeySet], data), workingDataMode: 'none',
            targetMessageIndex: options.saveTargetIndex, targetSheetKeys: modifiedKeys, trackingSheetKeys: modifiedKeys,
            trackAsUpdate: false, newColumnProgress: progress,
            operations: buildIncrementalSheetOperationsFromDiff_ACU(baseSnapshot, data, modifiedKeys),
        }, async () => {
            if (isSqliteMode() && !options.chatView && modifiedKeys.length) {
                const provider = await ensureStorageProviderReady_ACU();
                provider.syncSheetRowsFromData_ACU!(data, modifiedKeys);
            }
            return { success: true, tableData: data, value: modifiedKeys };
        });
        if (!committed.success) return { success: false, modifiedKeys: [], error: committed.error, aborted: committed.aborted, errorCategory: committed.errorCategory };
        for (const response of sortedResponses) {
            for (const key of response.job.targetSheetKeys || []) response.job.newColumnBatch!.progress[key] = progress[key];
        }
        return { success: true, modifiedKeys, tableData: data };
    }

    const hasSqlResponse = isSqliteMode() && sortedResponses.some(isGroupFillSqlResponse_ACU);
    const nonSqlResponsesInMixedSqlite = getMixedSqliteNonSqlResponses_ACU(sortedResponses);
    if (hasSqlResponse && nonSqlResponsesInMixedSqlite.length > 0) {
        return {
            success: false,
            modifiedKeys: [],
            error: buildMixedSqliteFormatError_ACU(nonSqlResponsesInMixedSqlite),
            errorCategory: 'model',
        };
    }

    const allResponsesAreRuntimeSql = isSqliteMode()
        && hasSqlResponse
        && sortedResponses.length > 0
        && sortedResponses.every(isGroupFillSqlOrNoOpResponse_ACU);

    if (hasSqlResponse && !allResponsesAreRuntimeSql) {
        return {
            success: false,
            modifiedKeys: [],
            error: 'SQLite 严格模式下 SQL 填表禁止退化为快照写入；请使用 live SQLite runtime 提交或重试本组。',
            errorCategory: 'model',
        };
    }

    if (allResponsesAreRuntimeSql) {
        const operations: TableMutationOperationV2_ACU[] = [];
        const sqlTexts: string[] = [];
        // 与 sqlTexts 一一对应的 response，避免屏蔽后按索引取值错位。
        const sqlResponses: typeof sortedResponses = [];
        // 模板只起指导作用：范围外的表连 SQL 一起屏蔽。
        // 只屏蔽写入而仍执行 SQL，会在运行时改动范围外的表并产生无法回放的孤立增量。
        const sqlScope = capturedTemplateScope;
        const sqlScopedKeys = (keys: readonly string[]) => filterSheetKeysByTemplateScope_ACU(keys, sqlScope);

        for (const response of sortedResponses) {
            if (!isGroupFillSqlResponse_ACU(response)) {
                logDebug_ACU(`[SQL Mode] ${formatResponseGroupReference_ACU(response)} 返回空/纯注释 <tableEdit>，本组跳过 SQL 执行。`);
                continue;
            }
            const scopedTargets = sqlScopedKeys(response.job.targetSheetKeys || []);
            if ((response.job.targetSheetKeys || []).length > 0 && scopedTargets.length === 0) {
                logDebug_ACU(`[TemplateScope] ${formatResponseGroupReference_ACU(response)} 的目标表不在模板范围内，已屏蔽其 SQL。`);
                continue;
            }
            let reboundStatements: string[];
            try {
                // 列 registry 只注册本次请求的 SQL 活动表（scope 已过滤非首列空表头表）：
                // 休眠表即使被 AI 猜中也不进入 registry，杜绝把它当作可写目标。
                const activeSheetKeySet = capturedSqlApplyScope?.activeSheetKeys
                    ? new Set(capturedSqlApplyScope.activeSheetKeys)
                    : undefined;
                // [统一 schema 权威] 重绑 targetData 使用请求前冻结的 live runtime schema 视图，
                // 而不是 baseSnapshot（历史 replay/merge 基底只承担数据/CAS/操作职责）。
                // baseSnapshot 含旧空表头时不再阻断对 live 合法表的 SQL 校验（test31 根因修复）。
                const rebindTargetData = (capturedSqlApplyScope?.runtimeData
                    ? capturedSqlApplyScope.runtimeData
                    : baseSnapshot) as any;
                reboundStatements = rebindSqlMutationIdentifiers_ACU(
                    normalizeSqlStatementsForRuntimeLog_ACU(response.tableEditText || ''),
                    rebindTargetData,
                    capturedSqlApplyScope?.templateData,
                    { requireKnownTables: true, targetSheetKeys: activeSheetKeySet, requireKnownInsertColumns: true },
                );
                // collect 不是安全边界。执行前再次校验 AI SQL，防止导出函数被直接调用时绕过白名单。
                assertNoHiddenPhysicalColumnMutations_ACU(reboundStatements, capturedSqlApplyScope?.runtimeData ? capturedSqlApplyScope.runtimeData as any : baseSnapshot);
            } catch (error: any) {
                // 歧义英文表名属于前置条件失败：AI 无法通过重试解决，回灌错误只会浪费模型调用并等待 5 秒。
                // 分类为 precondition，不包装 ModelOutputRetryError_ACU、不回灌、不重试。
                const isAliasAmbiguous = error?.code === 'SQL_ALIAS_AMBIGUOUS_ACU';
                // 本地 runtime schema 冻结失败也是前置条件/infrastructure 失败：
                // 模型无法修复，禁止回灌 UNIFIED_GROUP_ERROR_FEEDBACK。
                const isRuntimeSchemaError = error instanceof SqlRuntimeSchemaInvalidError_ACU
                    || error?.code === 'SQL_RUNTIME_SCHEMA_INVALID_ACU';
                return {
                    success: false,
                    modifiedKeys: [],
                    error: isAliasAmbiguous || isRuntimeSchemaError
                        ? `统一提交失败：${formatResponseGroupReference_ACU(response)} ${sanitizeRetryFeedback_ACU(error?.message || String(error))}`
                        : `统一提交失败：${formatResponseGroupReference_ACU(response)} SQL 校验失败。${sanitizeRetryFeedback_ACU(error?.message || String(error))}`,
                    errorCategory: isAliasAmbiguous || isRuntimeSchemaError ? 'precondition' : 'model',
                };
            }

            if (Array.isArray(response.job.targetSheetKeys) && response.job.targetSheetKeys.length > 0) {
                // 授权集合必须与"已按 TemplateScope 过滤的目标"一致：隐藏表已从 scope 移除，
                // 即使 AI 仍把它写进 targetSheetKeys，也不得授权写入（阶段3：统一 allowed）。
                const allowedSheetKeys = new Set(scopedTargets);
                const retainedStatements: string[] = [];
                const discardedKeys = new Set<string>();
                for (const statement of reboundStatements) {
                    // 表名归属同样以冻结 runtime 视图为准：baseSnapshot 可能是旧 schema/空表头，
                    // 用它反查会让真实表被误判为"未授权"或"范围外"。
                    const touchedKeys = getTouchedSheetKeysFromSqlText_ACU(statement, capturedSqlApplyScope?.runtimeData ? capturedSqlApplyScope.runtimeData as any : baseSnapshot);
                    const unauthorizedKeys = touchedKeys.filter(sheetKey => !allowedSheetKeys.has(sheetKey));
                    if (unauthorizedKeys.length === 0) {
                        retainedStatements.push(statement);
                        continue;
                    }
                    const authorizedKeys = touchedKeys.filter(sheetKey => allowedSheetKeys.has(sheetKey));
                    const mayDiscardStatement = shouldDiscardUnauthorizedTableEdits_ACU()
                        && authorizedKeys.length === 0
                        && touchedKeys.length > 0;
                    if (!mayDiscardStatement) {
                        return {
                            success: false,
                            modifiedKeys: [],
                            error: `统一提交失败：${formatResponseGroupReference_ACU(response)} 越权修改了非目标表 (${unauthorizedKeys.join(', ')})。允许写入表：${formatAllowedSheetKeys_ACU(scopedTargets)}。`,
                            errorCategory: 'model',
                        };
                    }
                    unauthorizedKeys.forEach(sheetKey => discardedKeys.add(sheetKey));
                }
                if (discardedKeys.size > 0) {
                    logWarn_ACU(`[TargetScope] ${formatResponseGroupReference_ACU(response)} 已丢弃仅影响非目标表的 SQL statement: ${[...discardedKeys].sort().join(', ')}`);
                }
                reboundStatements = retainedStatements;
                if (reboundStatements.length === 0) {
                    return {
                        success: false,
                        modifiedKeys: [],
                        error: `统一提交失败：${formatResponseGroupReference_ACU(response)} 的 SQL 仅修改非目标表，已全部丢弃。允许写入表：${formatAllowedSheetKeys_ACU(scopedTargets)}。请仅生成允许表的写入。`,
                        errorCategory: 'model',
                    };
                }
            }
            const sqlText = reboundStatements.join(';\n');
            sqlTexts.push(sqlText);
            sqlResponses.push(response);
        }

        if (sqlTexts.length === 0) {
            // 全部目标表都在模板范围外：无需执行也无需提交，避免写出空 entry。
            logDebug_ACU('[TemplateScope] 本次 SQL 填表的目标表全部在模板范围外，已跳过提交。');
            return { success: true, modifiedKeys: [], tableData: baseSnapshot as any };
        }

        if (options.commitMode === 'stage_only' && options.stagingSession) {
            const bucketStagedSheetKeys = [...allTargetSheetKeySet]
                .filter(sheetKey => sqlScopedKeys([sheetKey]).length > 0)
                .sort();
            const effectiveSqlApplyScope = (capturedSqlApplyScope && options.futureReservedRowIdsBySheetKey && options.futureReservedRowIdsBySheetKey.size > 0)
                ? { ...capturedSqlApplyScope }
                : capturedSqlApplyScope;
            if (effectiveSqlApplyScope && options.futureReservedRowIdsBySheetKey && options.futureReservedRowIdsBySheetKey.size > 0) {
                attachSqlScopeReservedRowIdsBySheetKey_ACU(effectiveSqlApplyScope, options.futureReservedRowIdsBySheetKey);
            }
            const staged = await options.stagingSession.applyBucket({
                historicalBase: baseSnapshot,
                saveTargetIndex: options.saveTargetIndex,
                logicalTarget: options.logicalTarget,
                updateMode: options.updateMode,
                sqlTexts,
                ...(bucketStagedSheetKeys.length > 0 ? { targetSheetKeys: bucketStagedSheetKeys } : {}),
                sqlApplyScope: effectiveSqlApplyScope,
            });
            if (staged.ok === false) {
                return {
                    success: false,
                    modifiedKeys: [],
                    error: sanitizeRetryFeedback_ACU(staged.error, MAX_WARN_ERROR_LENGTH_ACU),
                    errorCategory: staged.errorCategory,
                };
            }
            return {
                success: true,
                modifiedKeys: bucketStagedSheetKeys.length > 0
                    ? bucketStagedSheetKeys
                    : [...options.stagingSession.getTargetOverlay().targetSheetKeys],
                tableData: staged.tableData as any,
            };
        }

        let preserveCurrentJsonOnFailure = false;
        const requestGuard = {
            signal: options.signal,
            ...(options.chatView ? { chatView: options.chatView } : {}),
            ...(options.swipeBody ? { swipeBody: options.swipeBody } : {}),
        };
        const commitResult = await runTableUpdateCommit_ACU<{ modifiedKeys: string[] }>({
            source: normalFillSource_ACU(options.updateMode),
            reason: 'applyUnifiedGroupFillResponses:runtime_sql',
            ...requestGuard,
            chatKey: capturedCommitChatKey,
            isolationKey: capturedIsolationKey,
            writeSet: buildWriteSetForSheetKeys_ACU([...allTargetSheetKeySet].filter(sheetKey => sqlScopedKeys([sheetKey]).length > 0), baseSnapshot),
            workingDataMode: 'none',
            initialData: baseSnapshot as any,
            targetMessageIndex: options.saveTargetIndex,
            targetSheetKeys: null,
            updateGroupKeys: null,
            trackingSheetKeys: null,
            trackAsUpdate: true,
            replaceExistingIncremental: options.replaceExistingIncremental,
            ...(options.preserveReadableExistingIncremental === true ? { preserveReadableExistingIncremental: true } : {}),
            manualRefillProgress: options.manualRefillProgress,
            ...(options.manualRefillSessionV1 !== undefined ? { manualRefillSessionV1: options.manualRefillSessionV1 } : {}),
            manualCatchUpRunId: options.manualCatchUpRunId,
            commitMode: options.commitMode,
            skipChatSave: options.isImportMode,
        }, () => withFillSqlProvider_ACU<TableUpdateCommitApplyResult_ACU<{ modifiedKeys: string[] }>>(options.chatView, async provider => {
            assertTableFillRequestCurrent_ACU(requestGuard, options.saveTargetIndex, options.chatView?.chat);
            const hasRecoverable = typeof provider.applyEditsWithSystemRowIdsRecoverable_ACU === 'function';
            const hasSync = typeof provider.applyEditsWithSystemRowIds === 'function';
            if (!hasRecoverable && !hasSync) {
                return {
                    success: false,
                    error: '统一提交失败：SQLite provider 不支持原子 row_id 分配。',
                    errorCategory: 'infrastructure' as const,
                };
            }
            const recoveryOptions: SqlWasmRecoveryOptions_ACU = {
                expectedChatKey: capturedSqlChatKey,
                expectedIsolationKey: capturedSqlIsolationKey,
                ...((options.useHistoricalBoundedSql || options.chatView)
                    ? { fallbackData: baseSnapshot as TableDataObject_ACU }
                    : {}),
            };
            const effectiveSqlApplyScope = (capturedSqlApplyScope && options.futureReservedRowIdsBySheetKey && options.futureReservedRowIdsBySheetKey.size > 0)
                ? { ...capturedSqlApplyScope }
                : capturedSqlApplyScope;
            if (effectiveSqlApplyScope && options.futureReservedRowIdsBySheetKey && options.futureReservedRowIdsBySheetKey.size > 0) {
                attachSqlScopeReservedRowIdsBySheetKey_ACU(effectiveSqlApplyScope, options.futureReservedRowIdsBySheetKey);
            }
            let parseResult: any;
            try {
                parseResult = hasRecoverable
                    ? await provider.applyEditsWithSystemRowIdsRecoverable_ACU!(
                        sqlTexts,
                        options.updateMode,
                        effectiveSqlApplyScope,
                        recoveryOptions,
                    )
                    : provider.applyEditsWithSystemRowIds!(sqlTexts, options.updateMode, effectiveSqlApplyScope);
            } catch (error: any) {
                if (error?.name === 'AbortError' || error instanceof TableFillTargetStaleError_ACU) {
                    throw error;
                }
                if (error instanceof SqliteWasmRecoveryAbortedError_ACU || error instanceof SqliteWasmRecoveryBlockedError_ACU) {
                    preserveCurrentJsonOnFailure = true;
                    throw error;
                }
                const errorCategory = classifySqlApplyCatchError_ACU(error);
                if (isSqliteWasmCrashError_ACU(error)) {
                    preserveCurrentJsonOnFailure = true;
                }
                const rawErrorMessage = error?.message || String(error);
                const failedGroupKey = findSqlFailureGroupKey_ACU(sqlTexts, sortedResponses, rawErrorMessage);
                return {
                    success: false,
                    error: error instanceof SqlRowIdMaterializationError_ACU
                        ? `统一提交失败：AI SQL 行身份分配失败。${sanitizeRetryFeedback_ACU(rawErrorMessage)}`
                        : failedGroupKey
                        ? `统一提交失败：${formatResponseGroupReference_ACU(sortedResponses.find(response => response.job.groupKey === failedGroupKey) || sortedResponses[0])} SQL 执行失败。${sanitizeRetryFeedback_ACU(rawErrorMessage)}`
                        : `统一提交失败：SQL 执行失败。${sanitizeRetryFeedback_ACU(rawErrorMessage)}`,
                    errorCategory,
                };
            }
            assertTableFillRequestCurrent_ACU(requestGuard, options.saveTargetIndex, options.chatView?.chat);
            if (!parseResult?.success) {
                return {
                    success: false,
                    error: parseResult?.error ? `统一提交失败：SQL 执行失败。${sanitizeRetryFeedback_ACU(parseResult.error)}` : '统一提交失败：SQL 执行失败。',
                    errorCategory: 'model',
                };
            }
            if (Array.isArray(parseResult.materializedSqlTexts)) {
                sqlTexts.splice(0, sqlTexts.length, ...parseResult.materializedSqlTexts);
            }

            const runtimeData = parseResult.tableData;
            operations.length = 0;
            const parsedModifiedKeys: string[] = Array.isArray(parseResult.modifiedKeys)
                ? parseResult.modifiedKeys.filter((key: unknown): key is string => typeof key === 'string')
                : [];
            const modifiedKeys: string[] = Array.from(new Set<string>(parsedModifiedKeys)).sort();
            const isFirstTimeInit = await checkIfFirstTimeInit_ACU(options.chatView?.chat);
            // 模板只起指导作用：快照只覆盖模板声明的表；范围外的表保持休眠。
            const snapshotScope = capturedTemplateScope;
            const scopedKeys = (keys: readonly string[]) => filterSheetKeysByTemplateScope_ACU(keys, snapshotScope);
            const allRuntimeSheetKeys: string[] = scopedKeys(getSortedSheetKeys_ACU(runtimeData));
            const initializedKeys = scopedKeys([...allTargetSheetKeySet])
                .filter(sheetKey => Boolean((runtimeData as any)?.[sheetKey]) && !Boolean((baseSnapshot as any)?.[sheetKey]))
                .sort();
            const keysToSave = isFirstTimeInit
                ? allRuntimeSheetKeys
                : scopedKeys([...new Set([...modifiedKeys, ...initializedKeys])].sort());
            const keysToTrack = scopedKeys([...new Set([...modifiedKeys, ...initializedKeys])].sort());
            // 自动编号（live SQL 填表出口）：作用于本次持久化范围内启用锁的总结/大纲表，
            // 并同步回写活跃 SQLite provider，保持内存快照、SQLite 引擎与 V2 回放三者一致。
            const autoNumbering = applyAutoNumberingWithinScopeWithBaseline_ACU(runtimeData, keysToSave);
            const renumberedSheetKeys = autoNumbering.renumberedSheetKeys;
            syncAutoNumberedSheetsToSqlProvider_ACU(provider, runtimeData, renumberedSheetKeys);
            // 与快照路径同理：缺少 full checkpoint 锚点时本次写入是初始
            // checkpoint，只接受 afterData，不能附带 sql_sheet_batch operations；但若已存在
            // 可由模板临时基线回放的 orphan artifacts，则必须保留本次 operations，供 persist
            // 层校验 replay + operations === afterData 后升级为 integrity_repair checkpoint。
            // Prompt 上下文保持执行开始时的冻结快照；但 checkpoint 拓扑是持久化事实，
            // 首个 bucket 成功后必须立即对后续 bucket 可见，不能继续使用旧快照。
            const persistChat = options.chatView?.chat ?? getChatArray_ACU();
            const persistIsolationKey = capturedIsolationKey;
            const hasCheckpointAnchor = hasAnyV2Checkpoint_ACU(
                persistChat,
                persistIsolationKey,
                options.saveTargetIndex,
            );
            const hasTemporaryReplayArtifacts = !hasCheckpointAnchor
                && hasUnanchoredReplayArtifactsForChatV2_ACU(persistChat, persistIsolationKey, { maxMessageIndex: options.saveTargetIndex });
            if (hasCheckpointAnchor || hasTemporaryReplayArtifacts) {
                // 只遍历实际执行过的 SQL（范围外的表已在收集阶段整条屏蔽），
                // 因此 sqlResponses 与 sqlTexts 一一对应，不会错位。
                for (let index = 0; index < sqlResponses.length; index += 1) {
                    const response = sqlResponses[index];
                    const operationBuild = buildSqlSheetBatchOperationsFromText_ACU(sqlTexts[index] || '', runtimeData, scopedKeys(response.job.targetSheetKeys || []));
                    if (operationBuild.success === false) {
                        return {
                            success: false,
                            error: `统一提交失败：${formatResponseGroupReference_ACU(response)} ${sanitizeRetryFeedback_ACU(operationBuild.error)}`,
                            errorCategory: 'model' as const,
                        };
                    }
                    operations.push(...operationBuild.operations);
                }
                // sql_sheet_batch 回放不应用自动编号：仅对编号实际变化的行追加行级 row_upsert
                // （不满足行级差分条件时自动无损回退为 sheet_replace），保证回放与 afterData 逐字节一致。
                operations.push(
                    ...buildIncrementalSheetOperationsFromDiff_ACU(
                        autoNumbering.beforeSnapshot,
                        runtimeData,
                        renumberedSheetKeys,
                        'system',
                    ),
                );
            } else {
                logDebug_ACU(
                    `[V2 Fill] 目标楼层 #${options.saveTargetIndex} 前无承载目标表的 full checkpoint，`
                    + `本次以初始 checkpoint 形式提交 SQL 运行时快照（tracked=${keysToTrack.join(',') || '无'}）。`,
                );
            }
            const fillAttemptKeys = scopedKeys([...allTargetSheetKeySet])
                .filter(sheetKey => Boolean((runtimeData as any)?.[sheetKey]))
                .sort();
            const revisionWriteSet = modifiedKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));

            return {
                success: true,
                value: { modifiedKeys },
                tableData: runtimeData as any,
                mutationResult: { changes: parseResult.appliedEdits || 0, errors: [] },
                persist: {
                    targetSheetKeys: keysToSave,
                    updateGroupKeys: fillAttemptKeys,
                    trackingSheetKeys: keysToTrack,
                    trackAsUpdate: true,
                    operations,
                    revisionWriteSet,
                    beforePersist: buildFlightModeHiddenRowsBeforePersist_ACU(baseSnapshot, options.isImportMode, options.chatView?.chat, capturedIsolationKey),
                },
            };
        }, options.useHistoricalBoundedSql ? (baseSnapshot as TableDataObject_ACU) : undefined));

        if (!commitResult.success || !commitResult.value) {
            const shouldRestoreBaseSnapshot = !options.chatView
                && !options.useHistoricalBoundedSql
                && !preserveCurrentJsonOnFailure
                && commitResult.errorCategory !== 'precondition'
                && isCapturedSqlScopeCurrent_ACU(capturedSqlChatKey, capturedSqlIsolationKey);
            if (shouldRestoreBaseSnapshot) {
                _set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(baseSnapshot || {})) as any);
            }
            return {
                success: false,
                ...(commitResult.aborted ? { aborted: true } : {}),
                modifiedKeys: [],
                error: sanitizeRetryFeedback_ACU(commitResult.error || '统一提交失败。', MAX_WARN_ERROR_LENGTH_ACU),
                errorCategory: commitResult.errorCategory || 'infrastructure',
            };
        }
        const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
        if (options.useHistoricalBoundedSql && !options.chatView && !options.isImportMode) {
            const reloadResult = await reloadStorageProvider();
            if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
                const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
                logError_ACU(`[TableUpdate] 早期楼层 SQL 提交后同步 live SQLite 失败或降级：${reloadReason}`, reloadResult);
            }
        }
        if (!options.chatView && !options.isImportMode && options.syncAfterCommit !== false && commitResult.tableData) {
            const worldbookSource = options.useHistoricalBoundedSql
                ? (currentJsonTableData_ACU || commitResult.tableData)
                : commitResult.tableData;
            postCommitWarnings.push(...await refreshCommittedWorldbook_ACU(worldbookSource));
        }
        return {
            success: true,
            modifiedKeys: commitResult.value.modifiedKeys,
            tableData: commitResult.tableData as any,
            ...(options.manualRefillSessionV1 !== undefined && commitResult.saved === true ? { sessionPersisted: true } : {}),
            ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
        };
    }

    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    const sqlInitialization = isSqliteMode()
        ? buildSqlInitializationBase_ACU(baseSnapshot, [...allTargetSheetKeySet])
        : { workingTableData: JSON.parse(JSON.stringify(baseSnapshot)), initializedSheetKeys: new Set<string>() };

    let workingTableData = sqlInitialization.workingTableData;
    const initializedSheetKeys = sqlInitialization.initializedSheetKeys;
    const modifiedKeySet = new Set<string>();
    const operations: TableMutationOperationV2_ACU[] = [];

    for (const response of sortedResponses) {
        let parseResult: any;
        if (isSqliteMode() && typeof response.tableEditText === 'string' && isSqlContent(response.tableEditText)) {
            parseResult = await applySqlEditsToTableDataSnapshot_ACU(
                response.tableEditText,
                workingTableData,
                options.updateMode,
                {
                    targetSheetKeys: response.job.targetSheetKeys,
                    requireSheetScopedOperations: true,
                    allowSingleTargetFallback: true,
                },
            );
            if (parseResult?.success && parseResult.workingData) {
                workingTableData = parseResult.workingData;
                if (Array.isArray(parseResult.operations)) operations.push(...parseResult.operations);
            }
        } else {
            parseResult = parseAndApplyTableEditsToData_ACU(response.aiResponse!, workingTableData, options.updateMode, options.isImportMode);
        }
        const parseResultObject = typeof parseResult === 'object' && parseResult !== null ? parseResult : null;
        const parseSuccess = parseResultObject ? parseResultObject.success : !!parseResult;
        const parsedKeys = parseResultObject ? (parseResultObject.modifiedKeys || []) : (response.job?.targetSheetKeys || []);
        const appliedEdits = parseResultObject && typeof parseResultObject.appliedEdits === 'number'
            ? parseResultObject.appliedEdits
            : (Array.isArray(parsedKeys) ? parsedKeys.length : 0);
        const parseError = parseResultObject && typeof parseResultObject.error === 'string'
            ? parseResultObject.error.trim()
            : '';
        if (!parseSuccess) {
            return {
                success: false,
                modifiedKeys: [],
                error: parseError
                    ? `统一提交失败：${formatResponseGroupReference_ACU(response)} 解析或应用失败。${sanitizeRetryFeedback_ACU(parseError)}`
                    : `统一提交失败：${formatResponseGroupReference_ACU(response)} 解析或应用失败。`,
                errorCategory: 'model',
            };
        }
        if (Array.isArray(response.job.targetSheetKeys) && response.job.targetSheetKeys.length > 0) {
            const allowedSheetKeys = new Set(response.job.targetSheetKeys);
            const unauthorizedKeys = parsedKeys.filter((sheetKey: string) => !allowedSheetKeys.has(sheetKey));
            if (unauthorizedKeys.length > 0) {
                return {
                    success: false,
                    modifiedKeys: [],
                    error: `统一提交失败：${formatResponseGroupReference_ACU(response)} 越权修改了非目标表 (${unauthorizedKeys.join(', ')})。允许写入表：${formatAllowedSheetKeys_ACU(response.job.targetSheetKeys)}。`,
                    errorCategory: 'model',
                };
            }
        }
        parsedKeys.forEach((sheetKey: string) => modifiedKeySet.add(sheetKey));
    }

    if (options.futureReservedRowIdsBySheetKey && options.futureReservedRowIdsBySheetKey.size > 0) {
        remapNewlyInsertedCollidingRowIds_ACU(baseSnapshot, workingTableData, options.futureReservedRowIdsBySheetKey);
    }
    const preSpecialIndexSnapshot: Record<string, any> = {};
    if (operations.length > 0) {
        for (const sheetKey of new Set<string>([...modifiedKeySet, ...initializedSheetKeys])) {
            const sheet = (workingTableData as any)?.[sheetKey];
            if (sheet && typeof sheet === 'object') {
                preSpecialIndexSnapshot[sheetKey] = JSON.parse(JSON.stringify(sheet));
            }
        }
    }
    applySpecialIndexSequenceToSummaryTables_ACU(workingTableData);

    const modifiedKeys = [...modifiedKeySet].sort();
    // 隔离候选不读取物理 frame/checkpoint，也不触发首轮初始化或宿主保存。
    // 与 SQL 分支共用 detached session，仅累积本次授权目标表的 overlay。
    if (options.commitMode === 'stage_only' && options.stagingSession) {
        const bucketStagedSheetKeys = [...allTargetSheetKeySet].sort();
        const staged = await options.stagingSession.applyBucket({
            historicalBase: baseSnapshot,
            saveTargetIndex: options.saveTargetIndex,
            logicalTarget: options.logicalTarget,
            updateMode: options.updateMode,
            appliedTableData: workingTableData,
            ...(bucketStagedSheetKeys.length > 0 ? { targetSheetKeys: bucketStagedSheetKeys } : {}),
        });
        if (staged.ok === false) {
            return {
                success: false, modifiedKeys,
                error: sanitizeRetryFeedback_ACU(staged.error, MAX_WARN_ERROR_LENGTH_ACU),
                errorCategory: staged.errorCategory,
            };
        }
        return { success: true, modifiedKeys, tableData: staged.tableData as any };
    }
    if (!options.isImportMode) {
        const persistChat = options.chatView?.chat ?? getChatArray_ACU();
        const persistIsolationKey = capturedIsolationKey;
        const snapshotScope = capturedTemplateScope;
        const scopedKeys = (keys: readonly string[]) => filterSheetKeysByTemplateScope_ACU(keys, snapshotScope);
        const initializedKeys = [...initializedSheetKeys].sort();

        const mergeLiveNonOwnedSheets_ACU = (
            candidateData: Record<string, any>,
            liveData: Record<string, any> | null | undefined,
            ownedKeys: ReadonlySet<string>,
        ): Record<string, any> => {
            if (options.chatView || !liveData || typeof liveData !== 'object') return candidateData;
            const merged: Record<string, any> = JSON.parse(JSON.stringify(candidateData));
            // 历史 SQLite 空回复也会发布快照；补回 live 非目标表前先让出它们已复用的旧名。
            if (options.useHistoricalBoundedSql) restoreReusedSheetNames_ACU(merged, liveData);
            for (const [sheetKey, sheet] of Object.entries(liveData)) {
                if (!sheetKey.startsWith('sheet_') || !sheet || typeof sheet !== 'object') continue;
                if (ownedKeys.has(sheetKey)) continue;
                const existedInBase = Object.prototype.hasOwnProperty.call(baseSnapshot || {}, sheetKey);
                if (!existedInBase) {
                    // 填表调用期间外部新增的表（如 IGS 建表）：保留到提交视图中，避免发布后被内存覆写清空。
                    merged[sheetKey] = JSON.parse(JSON.stringify(sheet));
                    continue;
                }
                // 原基底里存在但工作副本已显式移除的表不得复活（保持 fail-closed 缺表检测）。
                if (!Object.prototype.hasOwnProperty.call(candidateData, sheetKey)) continue;
                // 原基底里存在的非目标表（如 updateFrequency=0 的才艺技能表）若在调用期间被并发修改，
                // 合并最新行数据，避免首次填表的全量快照/sheet_replace 覆盖外部写入。
                if (JSON.stringify(sheet) !== JSON.stringify((baseSnapshot as any)[sheetKey])) {
                    merged[sheetKey] = JSON.parse(JSON.stringify(sheet));
                }
            }
            return merged;
        };

        const readConsistentFreshSnapshot_ACU = async (
            writeSetForRevision: ReturnType<typeof buildWriteSetForSheetKeys_ACU>,
        ): Promise<{ snapshot: Record<string, any>; baseRevision: string } | null> => {
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const beforeRev = captureTableRuntimeRevisionForWriteSet_ACU(writeSetForRevision, {
                    chatKey: capturedChatKey,
                    isolationKey: persistIsolationKey,
                });
                let snapshot: Record<string, any> | null = null;
                if (hasAnyV2Checkpoint_ACU(persistChat, persistIsolationKey)) {
                    try {
                        const replayed = await loadTableStateFromFramesV2Detailed_ACU(persistChat, persistIsolationKey, {
                            updateRuntimeState: false,
                        });
                        if (replayed?.data && typeof replayed.data === 'object') {
                            snapshot = JSON.parse(JSON.stringify(replayed.data));
                        }
                    } catch {
                        snapshot = null;
                    }
                }
                if (!snapshot) {
                    const live = getRuntimeTableDataSnapshot_ACU();
                    snapshot = live ? JSON.parse(JSON.stringify(live)) : null;
                }
                if (!snapshot) return null;
                const afterRev = captureTableRuntimeRevisionForWriteSet_ACU(writeSetForRevision, {
                    chatKey: capturedChatKey,
                    isolationKey: persistIsolationKey,
                });
                if (beforeRev === afterRev) {
                    return { snapshot, baseRevision: beforeRev };
                }
            }
            return null;
        };

        const canSafelyRebaseOnFreshSnapshot_ACU = (
            freshSnapshot: Record<string, any>,
            keysToVerify: readonly string[],
        ): boolean => {
            for (const sheetKey of keysToVerify) {
                const originalSheet = (baseSnapshot as any)?.[sheetKey];
                const freshSheet = freshSnapshot?.[sheetKey];
                if (!originalSheet || !freshSheet) return false;
                if (JSON.stringify(originalSheet.content ?? null) !== JSON.stringify(freshSheet.content ?? null)) {
                    return false;
                }
            }
            return true;
        };

        let commitWorkingData: Record<string, any> = workingTableData;
        let commitBaseSnapshot: Record<string, any> = baseSnapshot;
        let commitBaseRevision = options.baseRevision;
        let isRebasedCommit = false;
        let commitResult: Awaited<ReturnType<typeof runTableUpdateCommit_ACU<{ modifiedKeys: string[] }>>> = {
            success: false,
            error: '统一提交失败：保存聊天记录失败。',
            errorCategory: 'infrastructure',
        };

        for (let rebaseAttempt = 0; rebaseAttempt <= 2; rebaseAttempt += 1) {
            const isFirstTimeInit = await checkIfFirstTimeInit_ACU(options.chatView?.chat);
            const hasCheckpointAnchor = hasAnyV2Checkpoint_ACU(
                persistChat,
                persistIsolationKey,
                options.saveTargetIndex,
            );
            const hasTemporaryReplayArtifacts = !hasCheckpointAnchor
                && hasUnanchoredReplayArtifactsForChatV2_ACU(persistChat, persistIsolationKey, { maxMessageIndex: options.saveTargetIndex });
            const allUnifiedSheetKeys = scopedKeys(getSortedSheetKeys_ACU(commitWorkingData));
            const modifiedOrInitKeys = scopedKeys([...new Set([...modifiedKeys, ...initializedKeys])].sort());
            const keysToSave = (hasCheckpointAnchor || hasTemporaryReplayArtifacts) && isRebasedCommit
                ? modifiedOrInitKeys
                : (isFirstTimeInit ? allUnifiedSheetKeys : modifiedOrInitKeys);
            const keysToTrack = modifiedOrInitKeys;
            const fillAttemptKeys = [...allTargetSheetKeySet]
                .filter(sheetKey => Boolean((commitWorkingData as any)?.[sheetKey]))
                .filter(sheetKey => scopedKeys([sheetKey]).length > 0)
                .sort();
            const liveRuntimeSnapshot = options.chatView ? null : getRuntimeTableDataSnapshot_ACU();
            const ownedKeysForMerge = new Set<string>([
                ...allTargetSheetKeySet,
                ...modifiedOrInitKeys,
            ]);
            const tableDataForCommit = isRebasedCommit
                ? commitWorkingData
                : mergeLiveNonOwnedSheets_ACU(commitWorkingData, liveRuntimeSnapshot, ownedKeysForMerge);

            let effectiveOperations: TableMutationOperationV2_ACU[] = [];
            if (hasCheckpointAnchor || hasTemporaryReplayArtifacts) {
                // operations 必须与 keysToSave 用同一份模板范围：若为范围外的表写增量，
                // 而 checkpoint 又不含该表，回放时会建不出表并以 no such table 失败。
                const scopedOperations = operations.filter(operation => {
                    const sheetKey = (operation as any)?.sheetKey;
                    if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_')) return true;
                    return scopedKeys([sheetKey]).length > 0;
                });
                if (hasTemporaryReplayArtifacts) {
                    effectiveOperations = [
                        ...scopedOperations,
                        ...buildSheetReplaceOperationsFromData_ACU(tableDataForCommit, keysToSave, 'system'),
                    ];
                } else if (scopedOperations.length > 0) {
                    const scopedSqlSheetKeys = new Set<string>(
                        scopedOperations
                            .filter((op): op is Extract<TableMutationOperationV2_ACU, { kind: 'sql_sheet_batch' }> => op.kind === 'sql_sheet_batch')
                            .map(op => op.sheetKey),
                    );
                    const nonSqlKeys = keysToSave.filter(sheetKey => !scopedSqlSheetKeys.has(sheetKey));
                    const sqlFollowupKeys = keysToSave.filter(sheetKey => scopedSqlSheetKeys.has(sheetKey));
                    const nonSqlOps = buildIncrementalSheetOperationsFromDiff_ACU(
                        commitBaseSnapshot,
                        tableDataForCommit,
                        nonSqlKeys,
                        'system',
                    );
                    const sqlFollowupOps = buildIncrementalSheetOperationsFromDiff_ACU(
                        preSpecialIndexSnapshot,
                        tableDataForCommit,
                        sqlFollowupKeys,
                        'system',
                    );
                    effectiveOperations = [...scopedOperations, ...nonSqlOps, ...sqlFollowupOps];
                } else {
                    effectiveOperations = buildIncrementalSheetOperationsFromDiff_ACU(
                        commitBaseSnapshot,
                        tableDataForCommit,
                        keysToSave,
                        'system',
                    );
                }
            } else {
                // 本次写入将成为初始 full checkpoint，afterData 快照已包含全部结果；
                // 记录日志便于区分“按设计走 checkpoint”与“锚点判定异常导致数据未落增量”。
                logDebug_ACU(
                    `[V2 Fill] 目标楼层 #${options.saveTargetIndex} 前无承载目标表的 full checkpoint，`
                    + `本次以初始 checkpoint 形式提交快照（tracked=${keysToTrack.join(',') || '无'}）。`,
                );
            }
            const commitWriteKeys = isRebasedCommit
                ? (modifiedOrInitKeys.length > 0 ? modifiedOrInitKeys : fillAttemptKeys)
                : [...allTargetSheetKeySet];
            const revisionWriteSet = modifiedKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
            commitResult = await runTableUpdateCommit_ACU<{ modifiedKeys: string[] }>({
                source: normalFillSource_ACU(options.updateMode),
                reason: 'applyUnifiedGroupFillResponses:snapshot',
                signal: options.signal,
                ...(options.chatView ? { chatView: options.chatView } : {}),
                ...(options.swipeBody ? { swipeBody: options.swipeBody } : {}),
                chatKey: capturedChatKey,
                isolationKey: capturedIsolationKey,
                writeSet: buildWriteSetForSheetKeys_ACU(commitWriteKeys, tableDataForCommit),
                revisionWriteSet,
                baseRevision: commitBaseRevision,
                performanceRunId: options.performanceRunId,
                performanceParentSpanId: options.performanceParentSpanId,
                workingDataMode: 'none',
                initialData: baseSnapshot as any,
                targetMessageIndex: options.saveTargetIndex,
                targetSheetKeys: keysToSave,
                updateGroupKeys: fillAttemptKeys,
                trackingSheetKeys: keysToTrack,
                trackAsUpdate: true,
                operations: effectiveOperations,
                replaceExistingIncremental: options.replaceExistingIncremental,
                ...(options.preserveReadableExistingIncremental === true ? { preserveReadableExistingIncremental: true } : {}),
                manualRefillProgress: options.manualRefillProgress,
                ...(options.manualRefillSessionV1 !== undefined ? { manualRefillSessionV1: options.manualRefillSessionV1 } : {}),
                manualCatchUpRunId: options.manualCatchUpRunId,
                commitMode: options.commitMode,
            }, () => ({
                success: true,
                value: { modifiedKeys },
                tableData: tableDataForCommit as any,
                persist: {
                    beforePersist: buildFlightModeHiddenRowsBeforePersist_ACU(baseSnapshot, options.isImportMode, options.chatView?.chat, capturedIsolationKey),
                },
            }));
            if (commitResult.success) {
                workingTableData = tableDataForCommit;
                break;
            }
            const isRevisionConflict = !commitResult.aborted
                && !options.chatView
                && options.commitMode !== 'stage_only'
                && /runtime revision conflict/i.test(commitResult.error || '');
            if (!isRevisionConflict || rebaseAttempt >= 2) break;

            const keysToVerify = modifiedKeys.length > 0
                ? modifiedKeys
                : [...allTargetSheetKeySet].filter(sheetKey => Boolean((baseSnapshot as any)?.[sheetKey]));
            const nextWriteKeys = modifiedOrInitKeys.length > 0 ? modifiedOrInitKeys : keysToVerify;
            const freshRead = await readConsistentFreshSnapshot_ACU(
                buildWriteSetForSheetKeys_ACU(nextWriteKeys, baseSnapshot),
            );
            if (!freshRead || !canSafelyRebaseOnFreshSnapshot_ACU(freshRead.snapshot, keysToVerify)) {
                break;
            }
            const rebasedData: Record<string, any> = JSON.parse(JSON.stringify(freshRead.snapshot));
            for (const sheetKey of modifiedOrInitKeys) {
                if ((workingTableData as any)?.[sheetKey] && rebasedData[sheetKey]) {
                    rebasedData[sheetKey].content = JSON.parse(JSON.stringify((workingTableData as any)[sheetKey].content));
                }
            }
            logDebug_ACU(
                `[V2 Fill] 检测到无关并发写入导致的 runtime revision conflict，目标表内容未变更，`
                + `基于最新快照无损重放本次 AI 填表结果（attempt=${rebaseAttempt + 1}, modified=${modifiedKeys.join(',') || '无'}）。`,
            );
            commitWorkingData = rebasedData;
            commitBaseSnapshot = freshRead.snapshot;
            commitBaseRevision = freshRead.baseRevision;
            isRebasedCommit = true;
        }
        if (!commitResult.success) {
            return {
                success: false,
                ...(commitResult.aborted ? { aborted: true } : {}),
                modifiedKeys,
                error: sanitizeRetryFeedback_ACU(commitResult.error || '统一提交失败：保存聊天记录失败。', MAX_WARN_ERROR_LENGTH_ACU),
                errorCategory: commitResult.errorCategory || 'infrastructure',
            };
        }

        if (!options.chatView && options.syncAfterCommit !== false) {
            const lorebookSpan = startRuntimePerformanceSpan_ACU('table-fill-worldbook-sync', {
                runId: options.performanceRunId,
                parentSpanId: options.performanceParentSpanId,
                settings: settings_ACU,
                metrics: { targetMessageIndex: options.saveTargetIndex },
            });
            postCommitWarnings.push(...await refreshCommittedWorldbook_ACU(workingTableData));
            lorebookSpan.end({ success: postCommitWarnings.length === 0 });
            // 刷新失败时保留原先跳过向量收尾的行为，但不覆盖已完成的表格提交。
            if (postCommitWarnings.length === 0 && isVectorPipelineEnabledForCurrentChat_ACU()) {
                const vectorSpan = startRuntimePerformanceSpan_ACU('table-fill-vector-flush', {
                    runId: options.performanceRunId,
                    parentSpanId: options.performanceParentSpanId,
                    settings: settings_ACU,
                    metrics: { targetMessageIndex: options.saveTargetIndex },
                });
                try {
                    await runSummaryVectorFollowupAfterTableFill_ACU({
                        tableData: workingTableData as Record<string, any>,
                        modifiedKeys,
                        targetMessageIndex: options.saveTargetIndex,
                        reason: 'unified_group_fill_complete',
                    });
                    vectorSpan.end({ success: true });
                } catch (error) {
                    vectorSpan.end({ success: false });
                    throw error;
                }
            }
        }
        return {
            success: true,
            modifiedKeys,
            tableData: workingTableData as any,
            ...(options.manualRefillSessionV1 !== undefined && commitResult.saved === true ? { sessionPersisted: true } : {}),
            ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
        };
    }

    return { success: true, modifiedKeys, tableData: workingTableData as any, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) };
}

export function applyUnifiedGroupFillResponses_ACU(
    ...args: Parameters<typeof applyUnifiedGroupFillResponsesCore_ACU>
): ReturnType<typeof applyUnifiedGroupFillResponsesCore_ACU> {
    const responses = args[0];
    const options = args[2];
    const autoFill = responses?.some(response => response?.job?.requestOptions?.autoFillDiagnostics === true);
    if (autoFill) logAutoFillStage_ACU('commit_started', { runId: options.performanceRunId, groupCount: responses.length });
    const performanceSpan = startRuntimePerformanceSpan_ACU('table-fill-apply', {
        runId: options.performanceRunId,
        parentSpanId: options.performanceParentSpanId,
        settings: settings_ACU,
        metrics: {
            groupCount: Array.isArray(responses) ? responses.length : 0,
            targetMessageIndex: options.saveTargetIndex,
        },
    });
    return applyUnifiedGroupFillResponsesCore_ACU(args[0], args[1], {
        ...options,
        performanceParentSpanId: performanceSpan.id,
    }).then(result => {
        performanceSpan.end({ success: result.success, changedSheetCount: result.modifiedKeys.length });
        if (autoFill) {
            logAutoFillStage_ACU('commit_result', { runId: options.performanceRunId, success: result.success, sheetCount: result.modifiedKeys.length });
            if (!result.success) logAutoFillSkip_ACU('commit_failed', {
                runId: options.performanceRunId, stage: 'commit',
                diagnosticCode: result.diagnosticCode, errorCategory: result.errorCategory,
                ...(result.error ? extractAutoFillErrorDetails_ACU(result.error) : {}),
            });
        }
        return result;
    }, error => {
        performanceSpan.end({ success: false });
        if (autoFill) logAutoFillSkip_ACU('commit_failed', {
            runId: options.performanceRunId, stage: 'commit', diagnosticCode: 'commit_exception',
            ...extractAutoFillErrorDetails_ACU(error),
        });
        throw error;
    });
}

async function processGroupedRuntimeChunkCore_ACU(
    groups: GroupedRuntimeUpdateGroup_ACU[],
    mode: string,
    options: {
        isImportMode?: boolean;
        abortController?: AbortController;
        replaceExistingIncremental?: boolean;
        preserveReadableExistingIncremental?: boolean;
        buildManualRefillProgress?: (bucket: {
            saveTargetIndex: number;
            messageIndices: number[];
            sheetKeys: string[];
            committedBucketCount: number;
        }) => ManualRefillProgressV2_ACU;
        buildManualRefillSession?: (bucket: {
            saveTargetIndex: number;
            messageIndices: number[];
            sheetKeys: string[];
            committedBucketCount: number;
        }) => ManualRefillSessionStateV1_ACU;
        onManualRefillSessionPersisted?: (session: ManualRefillSessionStateV1_ACU) => void;
        onBucketCommitted?: (bucket: {
            saveTargetIndex: number;
            messageIndices: number[];
            sheetKeys: string[];
            committedBucketCount: number;
        }) => void;
        syncAfterCommit?: boolean;
        onProgress?: (event: CardUpdateProgressEvent) => void;
        respectGlobalStop?: boolean;
        /** 手动追平 run 专用标记：执行阶段再次发生 migration 视为 topology drift 并中止。 */
        manualCatchUpRun?: boolean;
        /** 手动追平 run 的 runId，用于 provisional bridge 写入准入（t5）。 */
        manualCatchUpRunId?: string;
        /** 手动重填专用豁免：清旧数据后从头重填，中间 bucket 目标早于
         *  清理前保留的旧 full checkpoint 是预期行为（commitManualRefillSheetSnapshotInRangeAtomic_ACU
         *  在全部 bucket 提交后才原子写新 checkpoint）。豁免仅限重填路径。
         *  同时表示基底边界保持「bucket 首楼 - 1」：重填依赖临时基线逐 bucket 累积，
         *  不能把目标楼层上（已清理/待重建）的帧纳入基底。 */
        skipWriteTargetAdmission?: boolean;
        /** 提交模式：stage_only 只更新 run 级 staging overlay，不写聊天 V2 frame。 */
        commitMode?: 'persist_v2' | 'stage_only';
        stagingSession?: TableFillStagingSession_ACU;
        /** Explicit pre-fill base for a detached Swipe initialization. */
        stagingBase?: TableDataObject_ACU;
        chatView?: TableFillChatView_ACU;
        observeStagedChanges?: (sheetKeys: readonly string[], bucket: Parameters<typeof buildNextManualRefillSessionSnapshot_ACU>[1]) => void;
        performanceRunId?: string;
        performanceParentSpanId?: string;
    } = {}
): Promise<{ success: boolean; failedGroups: string[]; error?: string; aborted?: boolean; committedBucketCount: number; diagnosticCode?: ManualUpdateResult['diagnosticCode']; postCommitWarnings?: TableUpdatePostCommitWarning_ACU[] }> {
    if (!Array.isArray(groups) || groups.length === 0) {
        return { success: true, failedGroups: [], committedBucketCount: 0 };
    }
    if (options.commitMode === 'stage_only' && !options.stagingSession) {
        return {
            success: false,
            failedGroups: groups.map(group => group.key),
            error: 'stage_only 执行缺少有效 staging session。',
            committedBucketCount: 0,
        };
    }
    const { chatView } = options;
    const schedulingIdentitySnapshot = cloneTableDataSnapshot_ACU(currentJsonTableData_ACU);

    // 无持久身份聊天在规划前统一分配稳定表身份（与用户消息条数无关）；stage_only 不写聊天。
    // Swipe 候选在独立视图上执行，不迁移、不固定身份，避免改写宿主聊天。
    const migration = chatView ? { success: true, migrated: false, identityPinned: false, error: undefined }
        : await ensureLegacyStorageMigratedBeforeWrite_ACU('processGroupedRuntimeChunk', {
            pinPristineIdentity: options.commitMode !== 'stage_only',
        });
    if (!migration.success) {
        return {
            success: false,
            failedGroups: groups.map(group => group.key),
            error: sanitizeRetryFeedback_ACU(migration.error || '旧存储迁移失败，已阻止本次填表。', MAX_WARN_ERROR_LENGTH_ACU),
            committedBucketCount: 0,
        };
    }
    if (migration.migrated) {
        // 手动追平 run 已在规划前完成迁移；执行阶段再次发生迁移意味着 preflight 之后
        // 拓扑被外部改动（聊天切换、另一 run 抢先迁移等）。继续按旧 plan 写入会把
        // bucket 写到新锚点之前，等价于截图事故的重演，必须视为 topology drift 中止。
        if (mode === 'manual_independent' && options.manualCatchUpRun === true) {
            return {
                success: false,
                failedGroups: groups.map(group => group.key),
                error: sanitizeRetryFeedback_ACU(
                    '手动追平执行阶段检测到 legacy→V2 迁移改变锚点拓扑；已中止，请重新执行追平。',
                    MAX_WARN_ERROR_LENGTH_ACU,
                ),
                committedBucketCount: 0,
                diagnosticCode: 'catch_up_migration_changed_topology',
            };
        }
        const reloadResult = await reloadStorageProvider();
        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
            const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
            logError_ACU(`[TableUpdate] 迁移后存储运行时重载失败或降级：${reloadReason}`, reloadResult);
            return {
                success: false,
                failedGroups: groups.map(group => group.key),
                error: sanitizeRetryFeedback_ACU(`迁移后存储运行时重载失败：${reloadReason}`, MAX_WARN_ERROR_LENGTH_ACU),
                committedBucketCount: 0,
            };
        }
    } else if (migration.identityPinned) {
        const reloadResult = await reloadStorageProvider();
        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
            const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
            logError_ACU(`[TableUpdate] 固定身份后存储运行时重载失败或降级：${reloadReason}`, reloadResult);
            return {
                success: false,
                failedGroups: groups.map(group => group.key),
                error: sanitizeRetryFeedback_ACU(`固定身份后存储运行时重载失败：${reloadReason}`, MAX_WARN_ERROR_LENGTH_ACU),
                committedBucketCount: 0,
            };
        }
    }
    // stage_only 只写 run 级隔离 staging，不触碰聊天；普通提交路径才需要先让聊天追上 runtime。
    if (!chatView && options.commitMode !== 'stage_only') {
        await flushRuntimeOnlyChangesBeforeFill_ACU('processGroupedRuntimeChunk');
    }

    const executionScope = await captureFillExecutionScope_ACU({
        runId: options.performanceRunId,
        parentSpanId: options.performanceParentSpanId,
    }, chatView);
    // 与 templateScope 共用同一权威来源：SQLite 走 sqlApplyScope.templateData，
    // 原生模式优先走当前聊天解析出的 executionScope.templateScope?.sheets，
    // 仅在模板范围未知时回退全局缓存，避免全局缓存未同步时把聊天独有表误判为身份冲突。
    const templateForLookup = executionScope.sqlApplyScope?.templateData
        || executionScope.templateScope?.sheets
        || parseTableTemplateJson_ACU({ stripSeedRows: true });
    const failedGroups = new Set<string>();
    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    let firstError: string | undefined;
    // 模板只起指导作用：只有模板声明的表参与填表。
    // 范围未知时不过滤，避免把所有表判成不参与导致数据写不进去。
    const templateScope = executionScope.templateScope;
    let scopedGroups: GroupedRuntimeUpdateGroup_ACU[];
    try {
        scopedGroups = groups
            .map(group => {
                let reboundSheetKeys: string[];
                if (templateForLookup) {
                    const rebindResult = rebindSheetKeysThroughTableAliasesDetailed_ACU(
                        group.sheetKeys || [],
                        schedulingIdentitySnapshot,
                        templateForLookup,
                        { collectUnmatchedTarget: Boolean(templateScope) },
                    );
                    if (rebindResult.unmatchedSourceSheets.length > 0) {
                        const declaredButMissing = templateScope
                            ? rebindResult.unmatchedSourceSheets.filter(entry => templateScope.sheetKeys.has(entry.sourceSheetKey))
                            : rebindResult.unmatchedSourceSheets;
                        if (declaredButMissing.length > 0) {
                            const firstMissing = declaredButMissing[0];
                            throw new SheetTableAliasResolutionError_ACU(
                                formatSheetIdentityFailure_ACU(firstMissing.reason, firstMissing.sourceSheetName || firstMissing.sourceSheetKey, [], '当前模板'),
                                firstMissing,
                            );
                        }
                        const droppedLabels = rebindResult.unmatchedSourceSheets.map(entry =>
                            entry.sourceSheetName
                                ? `${entry.sourceSheetKey}（${entry.sourceSheetName}）`
                                : entry.sourceSheetKey,
                        );
                        logWarn_ACU(`[TemplateScope] ${formatGroupReference_ACU(group)} 剔除模板未声明的休眠表：${droppedLabels.join('、')}。`);
                    }
                    reboundSheetKeys = rebindResult.reboundSheetKeys;
                } else {
                    reboundSheetKeys = [...(group.sheetKeys || [])];
                }
                const scopedSheetKeys = filterSheetKeysByTemplateScope_ACU(reboundSheetKeys, templateScope);
                if (scopedSheetKeys.length === reboundSheetKeys.length) return { ...group, sheetKeys: scopedSheetKeys };
                const dropped = reboundSheetKeys.filter(sheetKey => !scopedSheetKeys.includes(sheetKey));
                logDebug_ACU(`[TemplateScope] ${formatGroupReference_ACU(group)} 剔除模板未声明的表：${dropped.join('、')}。`);
                return { ...group, sheetKeys: scopedSheetKeys };
            })
            .filter(group => (group.sheetKeys || []).length > 0);
    } catch (error) {
        const message = error instanceof SheetTableAliasResolutionError_ACU || error instanceof PhysicalTableNameCollisionError_ACU
            ? sheetFailureMessage_ACU(error, '当前模板')
            : String(error);
        return {
            success: false,
            failedGroups: groups.map(group => group.key),
            error: sanitizeRetryFeedback_ACU(message, MAX_WARN_ERROR_LENGTH_ACU),
            committedBucketCount: 0,
        };
    }
    if (scopedGroups.length === 0) {
        logDebug_ACU('[TemplateScope] 所有分组的目标表都不在模板范围内，本次无需填表。');
        return { success: true, failedGroups: [], committedBucketCount: 0 };
    }

    const transactionBuckets = new Map<string, {
        saveTargetIndex: number;
        batchNumber: number;
        updateMode: string;
        plannedJobs: PlannedGroupedRuntimeJob_ACU[];
    }>();

    for (const group of scopedGroups) {
        const batchSize = Math.max(1, Number(group.batchSize) || Number(settings_ACU.updateBatchSize) || 2);
        const groupBatches: number[][] = [];
        for (let i = 0; i < group.indices.length; i += batchSize) {
            groupBatches.push(group.indices.slice(i, i + batchSize));
        }

        for (let i = 0; i < groupBatches.length; i++) {
            const batchIndices = groupBatches[i];
            const batchNumber = i + 1;
            const firstMessageIndexOfBatch = batchIndices[0];
            const lastMessageIndexOfBatch = batchIndices[batchIndices.length - 1];
            const finalSaveTargetIndex = group.newColumnBatch
                ? getLatestAiMessageIndexFromChat_ACU(executionScope.promptMessages) : lastMessageIndexOfBatch;

            const updateMode = resolveUpdateMode_ACU(mode);
            const bucketKey = `${group.newColumnBatch ? 'columns' : ''}${finalSaveTargetIndex}|${batchNumber}|${updateMode}|${options.isImportMode === true ? 1 : 0}`;
            const plannedJob: PlannedGroupedRuntimeJob_ACU = {
                group,
                batchNumber,
                firstMessageIndexOfBatch,
                lastMessageIndexOfBatch,
                messageIndices: [...batchIndices],
                saveTargetIndex: finalSaveTargetIndex,
                updateMode,
            };
            const existingBucket = transactionBuckets.get(bucketKey);
            if (existingBucket) {
                existingBucket.plannedJobs.push(plannedJob);
            } else {
                transactionBuckets.set(bucketKey, {
                    saveTargetIndex: finalSaveTargetIndex,
                    batchNumber,
                    updateMode,
                    plannedJobs: [plannedJob],
                });
            }
        }
    }

    const orderedBuckets = [...transactionBuckets.values()].sort((a, b) => a.saveTargetIndex - b.saveTargetIndex || a.batchNumber - b.batchNumber);
    const emitBucketProgress = (bucketIndex: number, event: CardUpdateProgressEvent): void => {
        options.onProgress?.({
            ...event,
            currentBatch: bucketIndex + 1,
            totalBatches: orderedBuckets.length,
        });
    };
    const isStopped = () => options.abortController?.signal.aborted === true || (options.respectGlobalStop !== false && wasStoppedByUser_ACU);
    let committedBucketCount = 0;
    let aborted = false;
    for (let bucketIndex = 0; bucketIndex < orderedBuckets.length; bucketIndex++) {
        if (isStopped()) {
            aborted = true;
            break;
        }
        const bucket = orderedBuckets[bucketIndex];
        const maxBucketRetries = Math.max(1, Number(settings_ACU.tableMaxRetries) || 3);
        let retryUnifiedError: string | null = null;
        const previousResponses = new Map<string, GroupFillResponse_ACU>();
        let bucketSucceeded = false;
        // 阶段 G1：bucket 重试循环外持有 request-scoped replay evidence。
        // 同 bucket 的各次 attempt 共享同一 boundary（mergeBaseMaxMessageIndex），
        // 因此重试可复用首次冷 replay 结果；bucket 提交写入新 chat entry 后
        // headRevision digest 变化，evidence 自然失效（fail-open 回退冷 replay）。
        // 传空对象而非 null：replay 只在冷回放成功后原地写回 evidence，传 null 会被
        // loadV2ReplayMergeBase_ACU 的条件展开丢掉，重试将永远冷回放（接线失效）。
        // 不允许重试（maxBucketRetries === 1）时必须传 null：此时循环体最多执行一次，
        // evidence 绝无被读机会，而 replay 仍会为写回多付一次全表 deepClone —— 纯亏。
        const replayEvidence: import('./v2-replay-session').V2ReplayEvidence_ACU | null =
            maxBucketRetries > 1 ? ({} as import('./v2-replay-session').V2ReplayEvidence_ACU) : null;

        for (let bucketAttempt = 1; bucketAttempt <= maxBucketRetries; bucketAttempt++) {
            if (isStopped()) {
                aborted = true;
                break;
            }
            chatView?.assertCurrent();
            const chatHistory = executionScope.promptMessages;
            const bucketFirstMessageIndex = Math.min(...bucket.plannedJobs.map(job => job.firstMessageIndexOfBatch));
            const explicitMergeBaseBounds = [...new Set(
                bucket.plannedJobs
                    .map(job => job.group.mergeBaseMaxMessageIndex)
                    .filter((value): value is number => Number.isInteger(value)),
            )];
            if (explicitMergeBaseBounds.length > 1) {
                bucket.plannedJobs.forEach(job => failedGroups.add(job.group.key));
                firstError = firstError || '同一提交批次包含不一致的表格基底边界，已中止以避免重填数据污染。';
                break;
            }
            // 基底边界必须随 bucket 推进：显式边界只作为下界，保证本 bucket 之前刚提交的
            // 增量进入 prompt 基底，同时不把本 bucket 之后尚未处理的楼层带进来。
            // 目标楼层自身已存在的帧（外部 CRUD/init checkpoint）是本次增量的回放基底，
            // 必须纳入，否则 AI 会对已存在的行重复 INSERT。
            const mergeBaseLowerBound = Math.max(
                explicitMergeBaseBounds.length === 1 ? explicitMergeBaseBounds[0] : Number.NEGATIVE_INFINITY,
                bucketFirstMessageIndex - 1,
            );
            const bucketLiveChat = chatView?.chat ?? getChatArray_ACU();
            const isHistoricalBoundedSqlBucket = isSqliteMode()
                && options.commitMode !== 'stage_only'
                && !options.isImportMode
                && !chatView
                && hasV2StateMutationsAfterMessageIndex_ACU(bucketLiveChat, executionScope.isolationKey, bucket.saveTargetIndex);
            const mergeBaseMaxMessageIndex = resolveBucketMergeBaseMaxMessageIndex_ACU({
                lowerBound: mergeBaseLowerBound,
                saveTargetIndex: bucket.saveTargetIndex,
                chat: bucketLiveChat,
                isolationKey: executionScope.isolationKey,
                replaceExistingIncremental: options.replaceExistingIncremental === true,
                preserveReadableExistingIncremental: options.preserveReadableExistingIncremental === true,
                preserveLowerBound: options.commitMode === 'stage_only' || options.skipWriteTargetAdmission === true,
            });
            if (mergeBaseMaxMessageIndex !== mergeBaseLowerBound) {
                logDebug_ACU(`[Batch ${bucket.batchNumber}] 基底边界提升至目标楼层既有帧：${mergeBaseLowerBound} -> ${mergeBaseMaxMessageIndex}（saveTarget=${bucket.saveTargetIndex}）。`);
            }
            const bucketMessageIndicesForMergeBase = [...new Set(bucket.plannedJobs.flatMap(job => job.messageIndices))].sort((a, b) => a - b);
            const bucketSheetKeysForMergeBase = [...new Set(bucket.plannedJobs.flatMap(job => job.group.sheetKeys || []))].sort();
            const mergeBaseChatOverride = (
                options.commitMode !== 'stage_only'
                && options.replaceExistingIncremental === true
                && options.preserveReadableExistingIncremental === true
                && bucketMessageIndicesForMergeBase.length > 0
                && bucketSheetKeysForMergeBase.length > 0
            )
                ? await buildUnreadableOnlyPurgedCandidateChat_ACU(
                    bucketLiveChat,
                    executionScope.isolationKey,
                    bucketMessageIndicesForMergeBase,
                    bucketSheetKeysForMergeBase,
                )
                : undefined;
            // 手动重填的后一组即使不跨根也可能从更早楼层起步。保留有界回放前的
            // native 运行时，让提交时的非目标表合并保留此前各组已经写入的末行。
            const refillHead = options.buildManualRefillSession && !isSqliteMode() ? currentJsonTableData_ACU : null;
            const baseResult: { data: Record<string, any> | null; error: string | null } =
                options.commitMode === 'stage_only' && options.stagingBase
                ? { data: options.stagingBase, error: null }
                : await buildBatchMergeBase_ACU(bucket.batchNumber, {
                    maxMessageIndex: mergeBaseMaxMessageIndex,
                    // stage_only 在 detached provider 上执行，基底必须来自聊天回放；
                    // 写入目标早于后续 V2 变更帧时，同样必须以目标楼层回放的历史状态/schema 为准，
                    // 不能拿最新楼层的 live SQLite（可能已发生 schema 迁移或后续写行）冒充早期楼层基底。
                    liveRuntimeAuthoritative: options.commitMode !== 'stage_only' && !isHistoricalBoundedSqlBucket,
                    preserveHistoricalSchema: isHistoricalBoundedSqlBucket,
                    ...(mergeBaseChatOverride && mergeBaseChatOverride !== bucketLiveChat ? { chatOverrideForReplay: mergeBaseChatOverride } : {}),
                    ...(chatView ? { chatView } : {}),
                }, replayEvidence);
            if (!baseResult.data) {
                bucket.plannedJobs.forEach(job => failedGroups.add(job.group.key));
                firstError = firstError || baseResult.error || '无法构建合并基底，操作已终止。';
                break;
            }

            const stagingOverlay = options.stagingSession?.getTargetOverlay();
            const mergedBatchData = stagingOverlay
                ? assembleBucketWorkingView_ACU(baseResult.data, stagingOverlay)
                : baseResult.data;
            // 手动重填（clearBeforeUpdate）已预先破坏性清理选中表范围，末尾会按 targetKeys
            // 提交终态快照并清除会话；若跳过历史缺表会导致未重填的表被误报完成或数据丢失，
            // 因此手动重填路径保持原有 fail-closed 拦截。
            const isManualRefillPath = options.skipWriteTargetAdmission === true || Boolean(options.buildManualRefillSession);
            const allowHistoricalMissingTableSkip = isHistoricalBoundedSqlBucket && !isManualRefillPath;
            let attemptPlannedJobs: PlannedGroupedRuntimeJob_ACU[];
            try {
                attemptPlannedJobs = [];
                for (const plannedJob of bucket.plannedJobs) {
                    const sourceSheetKeys = plannedJob.group.sheetKeys || [];
                    const rebindResult = rebindBatchSheetKeys_ACU(
                        sourceSheetKeys,
                        templateForLookup || schedulingIdentitySnapshot,
                        mergedBatchData,
                        { collectUnmatchedTarget: allowHistoricalMissingTableSkip },
                    );
                    if (rebindResult.unmatchedSourceSheets.length > 0) {
                        logWarn_ACU(
                            `[Batch ${plannedJob.batchNumber}] ${formatGroupReference_ACU(plannedJob.group)}（target=${bucket.saveTargetIndex}）${historicalSkipMessage_ACU(rebindResult.unmatchedSourceSheets)}`,
                        );
                    }
                    if (sourceSheetKeys.length > 0 && rebindResult.reboundSheetKeys.length === 0) {
                        logWarn_ACU(
                            `[Batch ${plannedJob.batchNumber}] ${formatGroupReference_ACU(plannedJob.group)} 该楼层（target=${bucket.saveTargetIndex}）缺少本组全部目标表，已跳过本组并继续后续批次。`,
                        );
                        continue;
                    }
                    attemptPlannedJobs.push({
                        ...plannedJob,
                        group: {
                            ...plannedJob.group,
                            sheetKeys: rebindResult.reboundSheetKeys,
                        },
                    });
                }
            } catch (error) {
                bucket.plannedJobs.forEach(job => failedGroups.add(job.group.key));
                firstError = firstError || sheetFailureMessage_ACU(error, isHistoricalBoundedSqlBucket ? '该楼层' : '当前表格数据');
                break;
            }
            if (attemptPlannedJobs.length === 0) {
                bucketSucceeded = true;
                break;
            }
            if (!chatView && !options.stagingSession && !isHistoricalBoundedSqlBucket) {
                // 让提交时的 mergeLiveNonOwnedSheets_ACU 复用最新非目标表；提示和本批
                // 写入仍使用下方的历史 baseSnapshot，不把其他组的后续楼层带进来。
                _set_currentJsonTableData_ACU(refillHead ?? mergedBatchData);
            }
            const baseSnapshot = JSON.parse(JSON.stringify(mergedBatchData));
            const bucketSheetKeys = [...new Set(attemptPlannedJobs.flatMap(job => job.group.sheetKeys || []))].sort();
            // 存档起步的 detached provider 与提示、执行必须使用同一份结构，不能按当前模板再次建表。
            const stagedSqlKeys = options.commitMode === 'stage_only' && isSqliteMode()
                ? bucketSheetKeys.filter(key => stagingOverlay?.preBoundaryBaseBySheet?.[key])
                : [];
            const useSnapshotScope = isHistoricalBoundedSqlBucket || stagedSqlKeys.length > 0;
            const bucketSqlApplyScope = useSnapshotScope
                ? await captureHistoricalSqlApplyScope_ACU(
                    bucketLiveChat,
                    executionScope.isolationKey,
                    baseSnapshot as TableDataObject_ACU,
                )
                : executionScope.sqlApplyScope;
            // 补充别名按 DDL 位置解释模板表头。错序时只调整无行模板，避免把不同物理列
            // 误注册成彼此的别名；提示和暂存的工作表仍使用存档列序。
            for (const key of stagedSqlKeys) {
                const template = bucketSqlApplyScope?.templateData[key];
                const columnMap = bucketSqlApplyScope?.runtimeSchema?.bySheetKey.get(key)?.columnMap as EffectiveDDLColumnMap_ACU | undefined;
                if (!template || !('content' in template) || !columnMap) continue;
                const { mappings } = columnMap;
                if (mappings.length === template.content[0].length && mappings.some(({ sourceIndex }, i) => sourceIndex !== i)) {
                    template.content[0] = mappings.map(({ displayName }) => displayName);
                }
            }
            const bucketTemplateScope = useSnapshotScope && bucketSqlApplyScope
                ? intersectTemplateScopeWithHistoricalData_ACU(
                    executionScope.templateScope,
                    bucketSqlApplyScope.templateData,
                )
                : executionScope.templateScope;
            const baseRevision = captureTableRuntimeRevisionForWriteSet_ACU(
                buildWriteSetForSheetKeys_ACU(bucketSheetKeys, baseSnapshot),
                { chatKey: executionScope.chatKey, isolationKey: executionScope.isolationKey },
            );

            const jobs: GroupFillJob_ACU[] = [];
            for (const plannedJob of attemptPlannedJobs) {
                const isAutoUpdateMode = mode && mode.startsWith('auto');
                const lastAiMessageInBatch = chatHistory[plannedJob.lastMessageIndexOfBatch];
                const lastAiMessageContent = lastAiMessageInBatch?.mes || lastAiMessageInBatch?.message || '';
                const lastAiMessageLength = lastAiMessageContent.length;
                const minReplyLength = settings_ACU.autoUpdateTokenThreshold || 0;
                if (isAutoUpdateMode && lastAiMessageLength < minReplyLength) {
                    logAutoFillSkip_ACU('reply_below_threshold', {
                        runId: options.performanceRunId, stage: 'batch', batchNumber: plannedJob.batchNumber,
                        replyLength: lastAiMessageLength, threshold: minReplyLength,
                    });
                    continue;
                }

                let sliceStartIndex = plannedJob.firstMessageIndexOfBatch;
                if (sliceStartIndex > 0 && chatHistory[sliceStartIndex - 1]?.is_user) {
                    sliceStartIndex--;
                }
                const messagesForContext = chatHistory.slice(sliceStartIndex, plannedJob.lastMessageIndexOfBatch + 1);
                let effectiveRequestOptions = plannedJob.group.requestOptions || null;
                if (effectiveRequestOptions?.tableApiPreset === undefined && Array.isArray(plannedJob.group.sheetKeys) && plannedJob.group.sheetKeys.length > 0) {
                    const firstTableName = templateForLookup?.[plannedJob.group.sheetKeys[0]]?.name || '';
                    const resolvedPreset = resolveTableApiPresetOverride_ACU(firstTableName);
                    if (resolvedPreset) {
                        effectiveRequestOptions = { ...(effectiveRequestOptions || {}), tableApiPreset: resolvedPreset };
                    }
                }

                if (isAutoUpdateMode) effectiveRequestOptions = {
                    ...(effectiveRequestOptions || {}), autoFillDiagnostics: true,
                    performanceRunId: options.performanceRunId, batchNumber: plannedJob.batchNumber,
                };

                jobs.push({
                    ...(plannedJob.group.newColumnBatch ? { newColumnBatch: {
                        progress: plannedJob.group.newColumnBatch.progress,
                        floors: plannedJob.group.newColumnBatch.floors?.slice(
                            (plannedJob.batchNumber - 1) * plannedJob.group.batchSize, plannedJob.batchNumber * plannedJob.group.batchSize),
                    } } : {}),
                    groupKey: plannedJob.group.key,
                    groupId: plannedJob.group.groupId,
                    batchNumber: plannedJob.batchNumber,
                    targetSheetKeys: plannedJob.group.sheetKeys,
                    messagesForContext,
                    saveTargetIndex: plannedJob.saveTargetIndex,
                    updateMode: plannedJob.updateMode,
                    requestOptions: effectiveRequestOptions,
                    baseSnapshot,
                    baseRevision,
                    isImportMode: options.isImportMode === true,
                    chatKey: executionScope.chatKey,
                    sqlChatKey: executionScope.sqlChatKey,
                    isolationKey: executionScope.isolationKey,
                    ...(chatView ? { chatOverride: chatView.chat } : {}),
                    templateScope: bucketTemplateScope,
                    sqlApplyScope: bucketSqlApplyScope,
                    performanceRunId: options.performanceRunId,
                    performanceParentSpanId: options.performanceParentSpanId,
                });
            }

            // 回放根准入（Task 4）：任何写目标早于最新 full checkpoint 的 bucket 必须在
            // AI 调用（collectGroupFillResponse_ACU → callCustomOpenAI_ACU）之前被阻止。
            // 否则 AI 先消耗 token，写入阶段才被 persist 层 fail-fast（persist.ts:1908）。
            // provisional bridge run（manual catch-up 追平）跳过此处：其写入安全由
            // orchestrateManualCatchUp_ACU 的 ensureManualCatchUpAnchorBeforeTarget_ACU 预检
            // 与 persist 层 bridge 写入授权（persist.ts:2293-2295）双层保证，且此处依赖的
            // readActiveProvisionalBridge_ACU 在编排层无法可靠读取（bridge 状态在 persist 事务内）。
            // 手动重填（clearBeforeUpdate）也跳过此处：重填先清旧增量，中间 bucket 目标
            // 早于清理后保留的旧 full checkpoint 是预期（末尾 commitManualRefillSheetSnapshotInRangeAtomic_ACU
            // 才原子写新 checkpoint）；清理前 refillAdmission 已对范围末尾做准入。
            // stage_only 边界前段同样跳过：staging 不写聊天 V2 frame，不参与 replay 根准入，
            // 准入检查只针对真正持久化到聊天的目标。
            if (!options.manualCatchUpRunId && !options.skipWriteTargetAdmission && options.commitMode !== 'stage_only') {
                for (const job of jobs) {
                    const writeTargetAdmission = assertWriteTargetNotBeforeReplayRoot_ACU({
                        chat: chatView?.chat ?? getChatArray_ACU(),
                        isolationKey: job.isolationKey,
                        targetMessageIndex: job.saveTargetIndex,
                    });
                    if (!writeTargetAdmission.allow) {
                        failedGroups.add(job.groupKey);
                        firstError = firstError || `写目标早于 V2 回放根，已阻止本次填表：${writeTargetAdmission.reason}`;
                        logDebug_ACU(`[V2 准入] 阻止填表：${writeTargetAdmission.reason}`);
                    }
                }
            }
            if (firstError) {
                break;
            }


            if (jobs.length === 0) {
                bucketSucceeded = true;
                break;
            }

            // 请求级世界书读取上下文：一个 bucket attempt 一个 context，
            // 同 bucket sibling jobs 与格式重试共享物理读取；bucket 完成后 dispose，
            // 下一 bucket 新建以便看到前一 bucket 提交后同步到世界书的新内容。
            const bucketReadContext = createLorebookReadContext_ACU({
                source: 'form_fill_bucket',
                isActive: () => !isStopped(),
                isAborted: () => isStopped(),
            });
            const disposeBucketReadContext = () => {
                try { bucketReadContext.dispose(); } catch { /* dispose 幂等 */ }
            };
            try {
            const settledResponses = await Promise.allSettled(jobs.map(job => collectGroupFillResponse_ACU(
                    job,
                    retryUnifiedError ? {
                        lastUnifiedError: retryUnifiedError,
                        lastAiResponse: previousResponses.get(job.groupKey)?.rawAiResponse || previousResponses.get(job.groupKey)?.aiResponse,
                        retryHistory: previousResponses.get(job.groupKey)?.retryHistory,
                    } : undefined,
                    options.abortController,
                    {
                        onProgress: event => emitBucketProgress(bucketIndex, event),
                        respectGlobalStop: options.respectGlobalStop,
                        worldbookReadContext: bucketReadContext,
                    },
                )));
            let responses: GroupFillResponse_ACU[] = [];
            let collectFailed = false;
            let collectError: string | undefined;

            for (let i = 0; i < settledResponses.length; i++) {
                const settledResponse = settledResponses[i];
                if (settledResponse.status === 'rejected') {
                    collectFailed = true;
                    collectError = collectError || (settledResponse.reason instanceof Error ? settledResponse.reason.message : String(settledResponse.reason || 'AI响应收集失败'));
                    continue;
                }
                if (!settledResponse.value.success || settledResponse.value.aborted || !settledResponse.value.aiResponse) {
                    collectFailed = true;
                    collectError = collectError || settledResponse.value.error || settledResponse.value.rawError || 'AI响应收集失败';
                    continue;
                }
                responses.push(settledResponse.value);
            }

            if (collectFailed) {
                jobs.forEach(job => failedGroups.add(job.groupKey));
                firstError = firstError || collectError || 'AI响应收集失败';
                break;
            }

            if (isSqliteMode()) {
                const responseByGroupKey = new Map<string, GroupFillResponse_ACU>();
                responses.forEach(response => responseByGroupKey.set(response.job.groupKey, response));
                let nonSqlResponses = getMixedSqliteNonSqlResponses_ACU(responses);
                let formatError = nonSqlResponses.length > 0 ? buildMixedSqliteFormatError_ACU(nonSqlResponses) : '';
                for (let formatAttempt = 1; nonSqlResponses.length > 0 && formatAttempt < maxBucketRetries; formatAttempt += 1) {
                    emitBucketProgress(bucketIndex, {
                        phase: 'retry',
                        attempt: formatAttempt,
                        maxRetries: maxBucketRetries,
                        message: formatError.substring(0, 50),
                    });
                    const retryJobs = nonSqlResponses.map(response => response.job);
                    const retrySettled = await Promise.allSettled(retryJobs.map(job => collectGroupFillResponse_ACU(
                        job,
                        {
                            lastUnifiedError: formatError,
                            lastAiResponse: responseByGroupKey.get(job.groupKey)?.rawAiResponse || responseByGroupKey.get(job.groupKey)?.aiResponse,
                            retryHistory: responseByGroupKey.get(job.groupKey)?.retryHistory,
                        },
                        options.abortController,
                        {
                            onProgress: event => emitBucketProgress(bucketIndex, event),
                            respectGlobalStop: options.respectGlobalStop,
                            worldbookReadContext: bucketReadContext,
                        },
                    )));
                    for (let i = 0; i < retrySettled.length; i++) {
                        const settledResponse = retrySettled[i];
                        if (settledResponse.status === 'fulfilled' && settledResponse.value.success && !settledResponse.value.aborted && settledResponse.value.aiResponse) {
                            responseByGroupKey.set(settledResponse.value.job.groupKey, settledResponse.value);
                        }
                    }
                    responses = jobs
                        .map(job => responseByGroupKey.get(job.groupKey))
                        .filter((response): response is GroupFillResponse_ACU => Boolean(response));
                    nonSqlResponses = getMixedSqliteNonSqlResponses_ACU(responses);
                    formatError = nonSqlResponses.length > 0 ? buildMixedSqliteFormatError_ACU(nonSqlResponses) : '';
                }
                if (nonSqlResponses.length > 0) {
                    nonSqlResponses.forEach(response => failedGroups.add(response.job.groupKey));
                    firstError = firstError || formatError;
                    break;
                }
            }

            if (isStopped()) {
                aborted = true;
                break;
            }
            emitBucketProgress(bucketIndex, { phase: 'saving' });
            const replacementMessageIndices = [...new Set(attemptPlannedJobs.flatMap(job => job.messageIndices))].sort((left, right) => left - right);
            const replacementSheetKeys = [...new Set(attemptPlannedJobs.flatMap(job => job.group.sheetKeys || []))].sort();
            const sessionBucket = {
                saveTargetIndex: bucket.saveTargetIndex, messageIndices: replacementMessageIndices,
                sheetKeys: replacementSheetKeys, committedBucketCount,
            };
            const nextManualRefillSession = options.commitMode !== 'stage_only'
                ? options.buildManualRefillSession?.(sessionBucket) : undefined;
            const futureReservedRowIdsBySheetKey = (
                !options.isImportMode
                && !isManualRefillPath
                && hasV2StateMutationsAfterMessageIndex_ACU(bucketLiveChat, executionScope.isolationKey, bucket.saveTargetIndex)
            )
                ? await collectFutureReservedRowIdsBySheetKey_ACU(
                    bucketLiveChat,
                    executionScope.isolationKey,
                    bucket.saveTargetIndex,
                    replacementSheetKeys,
                )
                : undefined;
            const applyResult = await applyUnifiedGroupFillResponses_ACU(responses, baseSnapshot, {
                signal: options.abortController?.signal,
                saveTargetIndex: bucket.saveTargetIndex,
                updateMode: bucket.updateMode,
                isImportMode: options.isImportMode === true,
                ...(options.replaceExistingIncremental === true ? {
                    replaceExistingIncremental: {
                        targetMessageIndices: replacementMessageIndices,
                        targetSheetKeys: replacementSheetKeys,
                    },
                    ...(options.preserveReadableExistingIncremental === true ? { preserveReadableExistingIncremental: true } : {}),
                } : {}),
                ...(futureReservedRowIdsBySheetKey && futureReservedRowIdsBySheetKey.size > 0
                    ? { futureReservedRowIdsBySheetKey }
                    : {}),
                ...(options.buildManualRefillProgress ? {
                    manualRefillProgress: options.buildManualRefillProgress({
                        saveTargetIndex: bucket.saveTargetIndex,
                        messageIndices: replacementMessageIndices,
                        sheetKeys: replacementSheetKeys,
                        committedBucketCount,
                    }),
                } : {}),
                ...(nextManualRefillSession !== undefined ? { manualRefillSessionV1: nextManualRefillSession } : {}),
                syncAfterCommit: options.syncAfterCommit,
                baseRevision,
                chatKey: executionScope.chatKey,
                sqlChatKey: executionScope.sqlChatKey,
                isolationKey: executionScope.isolationKey,
                templateScope: bucketTemplateScope,
                sqlApplyScope: bucketSqlApplyScope,
                ...(isHistoricalBoundedSqlBucket ? { useHistoricalBoundedSql: true } : {}),
                manualCatchUpRunId: options.manualCatchUpRunId,
                commitMode: options.commitMode,
                stagingSession: options.stagingSession,
                ...(chatView ? { chatView } : {}),
                ...(!chatView && mode.startsWith('auto') && !options.isImportMode
                    ? { swipeBody: chatHistory[bucket.saveTargetIndex]?.mes } : {}),
                performanceRunId: options.performanceRunId,
                performanceParentSpanId: options.performanceParentSpanId,
            });
            if (applyResult.success) {
                if (options.commitMode === 'stage_only') options.observeStagedChanges?.(applyResult.modifiedKeys, sessionBucket);
                if (nextManualRefillSession && applyResult.sessionPersisted === true) {
                    options.onManualRefillSessionPersisted?.(nextManualRefillSession);
                }
                postCommitWarnings.push(...(applyResult.postCommitWarnings || []));
                emitBucketProgress(bucketIndex, { phase: 'complete' });
                bucketSucceeded = true;
                // progress-only / 空操作成功不能算「已提交 bucket」：toast 的已保留数必须对应实质改表。
                if (applyResult.modifiedKeys.length > 0) {
                    const nextCommittedBucketCount = committedBucketCount + 1;
                    options.onBucketCommitted?.({
                        saveTargetIndex: bucket.saveTargetIndex,
                        messageIndices: replacementMessageIndices,
                        sheetKeys: replacementSheetKeys,
                        committedBucketCount: nextCommittedBucketCount,
                    });
                    committedBucketCount = nextCommittedBucketCount;
                }
                break;
            }

            if (applyResult.aborted) { aborted = true; break; }
            const safeApplyError = sanitizeRetryFeedback_ACU(applyResult.error || '统一提交失败。', MAX_WARN_ERROR_LENGTH_ACU);
            if (applyResult.errorCategory !== 'model') {
                jobs.forEach(job => failedGroups.add(job.groupKey));
                firstError = firstError || safeApplyError;
                break;
            }
            retryUnifiedError = safeApplyError;
            responses.forEach(response => previousResponses.set(response.job.groupKey, response));
            if (bucketAttempt >= maxBucketRetries) {
                jobs.forEach(job => failedGroups.add(job.groupKey));
                firstError = firstError || `统一提交在 ${maxBucketRetries} 次尝试后仍失败: ${retryUnifiedError}`;
            } else {
                emitBucketProgress(bucketIndex, {
                    phase: 'retry',
                    attempt: bucketAttempt,
                    maxRetries: maxBucketRetries,
                    message: sanitizeRetryFeedback_ACU(retryUnifiedError, 50),
                });
            }
            } finally {
                disposeBucketReadContext();
            }
        }

        if (aborted || (!bucketSucceeded && isStopped())) {
            aborted = true;
            break;
        }
        if (!bucketSucceeded) {
            // 连续前沿模型不允许跨过失败 bucket 继续提交，否则会制造无法自动追平的内部空洞。
            break;
        }
    }

    if (aborted) {
        return { success: false, failedGroups: [...failedGroups], error: '手动更新已终止。', aborted: true, committedBucketCount, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) };
    }
    return failedGroups.size > 0
        ? { success: false, failedGroups: [...failedGroups], error: firstError || '统一提交失败。', committedBucketCount, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) }
        : { success: true, failedGroups: [], committedBucketCount, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) };
}

export function processGroupedRuntimeChunk_ACU(
    ...args: Parameters<typeof processGroupedRuntimeChunkCore_ACU>
): ReturnType<typeof processGroupedRuntimeChunkCore_ACU> {
    const groups = args[0];
    const options = args[2] || {};
    const autoFill = args[1]?.startsWith('auto') === true;
    if (autoFill) logAutoFillStage_ACU('group_execution', { runId: options.performanceRunId, groupCount: groups?.length || 0 });
    const performanceSpan = startRuntimePerformanceSpan_ACU('grouped-runtime-chunk', {
        runId: options.performanceRunId,
        parentSpanId: options.performanceParentSpanId,
        settings: settings_ACU,
        metrics: {
            groupCount: Array.isArray(groups) ? groups.length : 0,
            sheetCount: Array.isArray(groups) ? new Set(groups.flatMap(group => group.sheetKeys || [])).size : 0,
            sqlite: isSqliteMode(),
        },
    });
    return processGroupedRuntimeChunkCore_ACU(groups, args[1], {
        ...options,
        performanceParentSpanId: performanceSpan.id,
    }).then(result => {
        performanceSpan.end({ success: result.success, failedGroupCount: result.failedGroups.length, bucketCount: result.committedBucketCount });
        if (autoFill) {
            logAutoFillStage_ACU('group_result', { runId: options.performanceRunId, success: result.success, failedGroupCount: result.failedGroups.length });
            if (!result.success) logAutoFillSkip_ACU(result.aborted ? 'user_aborted' : 'execution_failed', {
                runId: options.performanceRunId, stage: 'group',
                diagnosticCode: result.diagnosticCode, failedGroupCount: result.failedGroups.length,
                ...(result.error ? extractAutoFillErrorDetails_ACU(result.error) : {}),
            });
        }
        return result;
    }, error => {
        performanceSpan.end({ success: false });
        if (autoFill) logAutoFillSkip_ACU('execution_failed', {
            runId: options.performanceRunId, stage: 'group', diagnosticCode: 'group_execution_exception',
            ...extractAutoFillErrorDetails_ACU(error),
        });
        throw error;
    });
}
/**
 * 自动填表跨 full checkpoint staging 编排器（计划 5.6 执行层）。
 *
 * 由 presentation 层绑定为 AutoUpdateOperations.processStagingGroupedUpdates：
 *  - 无 full checkpoint 或组内无 pre-boundary 索引 → 直接普通分组执行（退化安全）；
 *  - 有 pre-boundary 段 → 先以 commitMode='stage_only' 执行 pre 段（run 级隔离 staging，
 *    不写聊天 V2 frame），到达原 full 边界时用 commitStagedSheetsAtFullBoundaryAtomic_ACU
 *    把累计目标表快照原子折叠为原根的 sheet_rebase，边界后段恢复普通持久化；
 *  - 失败/停止时只丢弃内存 staging（零持久化改写），符合自动填表失败语义矩阵。
 */
export async function executeAutoFillStagingGroups_ACU(
    groups: GroupedRuntimeUpdateGroup_ACU[],
    mode: string,
    options: {
        abortController?: AbortController;
        onProgress?: (event: CardUpdateProgressEvent) => void;
        respectGlobalStop?: boolean;
        chatView?: TableFillChatView_ACU;
        performanceRunId?: string;
        performanceParentSpanId?: string;
        /** 调度层预计算的边界元数据（AutoUpdatePlan.boundary 透传）。 */
        boundary?: {
            fullCheckpointIndices: number[];
            requiresBoundaryStaging: boolean;
        };
    } = {},
): Promise<{ success: boolean; failedGroups: string[]; error?: string; aborted?: boolean; committedBucketCount: number }> {
    const { chatView } = options;
    const boundary = options.boundary;
    const originalFullIndex = boundary?.fullCheckpointIndices?.length === 1 ? boundary.fullCheckpointIndices[0] : null;
    const normalizedGroups = Array.isArray(groups) ? groups : [];

    // 无 full 根或未标记 staging：直接普通执行，不引入任何 staging 语义。
    if (originalFullIndex === null || normalizedGroups.length === 0) {
        return processGroupedRuntimeChunk_ACU(normalizedGroups, mode, {
            abortController: options.abortController,
            onProgress: options.onProgress,
            respectGlobalStop: options.respectGlobalStop,
                ...(chatView ? { chatView } : {}),
            performanceRunId: options.performanceRunId,
            performanceParentSpanId: options.performanceParentSpanId,
        });
    }

    // P3: 冻结本次 auto_fill 的 schema timeline；组内索引同时按 full 根与
    // schema introduction/rebase/reveal/hide 边界拆段，避免跨结构切换的补写在
    // 单一批次内用错误旧结构生成增量。
    const schemaBoundaries = collectV2SchemaBoundaryIndices_ACU(chatView?.chat ?? getChatArray_ACU(), getCurrentIsolationKey_ACU());

    const failedGroups = new Set<string>();
    let firstError: string | undefined;
    let committedBucketCount = 0;
    let boundaryCommitted = false;
    let stagingRun: TableFillStagingRunContext_ACU | null = null;
    let stagingSession: TableFillStagingSession_ACU | null = null;
    let boundaryPlan: TableFillBoundaryStagingPlan_ACU | null = null;

    // 冻结 run 级 staging scope（仅限定为在完整存档之前确有待填楼层的表，不把未在存档前填写的表纳入暂存）。
    const isolationKey = getCurrentIsolationKey_ACU();
    const chatKey = currentChatFileIdentifier_ACU;
    const allPendingIndices = [...new Set(normalizedGroups.flatMap(group => group.indices || []))].sort((a, b) => a - b);
    const firstPreIndexBySheetKey: Record<string, number> = {};
    for (const group of normalizedGroups) {
        const preIndices = (group.indices || []).filter(index => index < originalFullIndex).sort((a, b) => a - b);
        if (preIndices.length === 0) continue;
        const firstPre = preIndices[0];
        for (const sheetKey of group.sheetKeys || []) {
            if (firstPreIndexBySheetKey[sheetKey] === undefined || firstPre < firstPreIndexBySheetKey[sheetKey]) {
                firstPreIndexBySheetKey[sheetKey] = firstPre;
            }
        }
    }
    const preBoundarySheetKeys = Object.keys(firstPreIndexBySheetKey).sort();
    if (preBoundarySheetKeys.length === 0) {
        return processGroupedRuntimeChunk_ACU(normalizedGroups, mode, {
            abortController: options.abortController,
            onProgress: options.onProgress,
            respectGlobalStop: options.respectGlobalStop,
                ...(chatView ? { chatView } : {}),
            performanceRunId: options.performanceRunId,
            performanceParentSpanId: options.performanceParentSpanId,
        });
    }
    const templateFingerprint = getTableDataFingerprint_ACU(parseTableTemplateJson_ACU({ stripSeedRows: true }) || {});
    try {
        boundaryPlan = planTableFillBoundaryStaging_ACU({
            runKind: 'auto_fill',
            runId: options.performanceRunId || `auto-fill-${Date.now()}`,  // 仅作作用域身份，不写任何持久化
            chatKey,
            isolationKey,
            targetSheetKeys: preBoundarySheetKeys,
            templateFingerprint,
            messageIndices: allPendingIndices,
            fullCheckpointIndices: boundary?.fullCheckpointIndices || [],
        });
    } catch (error: any) {
        return {
            success: false,
            failedGroups: normalizedGroups.map(group => group.key),
            error: `跨 full checkpoint 自动填表规划失败：${error?.message || String(error)}`,
            committedBucketCount: 0,
        };
    }
    if (!boundaryPlan.requiresStaging) {
        // 规划后发现实际无需 staging（如 full 索引被过滤）：普通执行。
        return processGroupedRuntimeChunk_ACU(normalizedGroups, mode, {
            abortController: options.abortController,
            onProgress: options.onProgress,
            respectGlobalStop: options.respectGlobalStop,
                ...(chatView ? { chatView } : {}),
            performanceRunId: options.performanceRunId,
            performanceParentSpanId: options.performanceParentSpanId,
        });
    }
    const autoBoundaryConflictCheck = await detectPreBoundaryCheckpointConflicts_ACU({
        chat: chatView?.chat ?? getChatArray_ACU(),
        isolationKey: boundaryPlan.scope.isolationKey,
        originalFullIndex,
        firstPreIndexBySheetKey,
    });
    let effectiveGroups = normalizedGroups;
    let effectivePreBoundaryBaseBySheet = autoBoundaryConflictCheck.preBoundaryBaseBySheet;
    if (autoBoundaryConflictCheck.conflicts.length > 0) {
        const skippedSheetKeySet = new Set(autoBoundaryConflictCheck.conflicts.map(item => item.sheetKey));
        const conflictDesc = autoBoundaryConflictCheck.conflicts
            .map(item => `「${item.sheetName}」（${item.sheetKey}）`)
            .join('、');
        logWarn_ACU(
            `[AutoFill] 完整存档（消息 #${originalFullIndex}）已有新内容，已为 ${conflictDesc} 跳过存档前楼层并从存档所在楼层接着填（跳过楼层未记为已填）。`,
        );
        effectiveGroups = pruneAutoFillGroupsPreBoundarySheets_ACU(normalizedGroups, originalFullIndex, skippedSheetKeySet);
        if (effectiveGroups.length === 0) {
            return { success: true, failedGroups: [], committedBucketCount: 0 };
        }
        const remainingPreSheetKeys = preBoundarySheetKeys.filter(key => !skippedSheetKeySet.has(key));
        if (remainingPreSheetKeys.length === 0) {
            return processGroupedRuntimeChunk_ACU(effectiveGroups, mode, {
                abortController: options.abortController,
                onProgress: options.onProgress,
                respectGlobalStop: options.respectGlobalStop,
                replaceExistingIncremental: true,
                preserveReadableExistingIncremental: true,
                ...(chatView ? { chatView } : {}),
                performanceRunId: options.performanceRunId,
                performanceParentSpanId: options.performanceParentSpanId,
            });
        }
        const remainingAllIndices = [...new Set(effectiveGroups.flatMap(group => group.indices || []))].sort((a, b) => a - b);
        try {
            boundaryPlan = planTableFillBoundaryStaging_ACU({
                runKind: 'auto_fill',
                runId: boundaryPlan.scope.runId,
                chatKey,
                isolationKey,
                targetSheetKeys: remainingPreSheetKeys,
                templateFingerprint,
                messageIndices: remainingAllIndices,
                fullCheckpointIndices: boundary?.fullCheckpointIndices || [],
            });
        } catch (error: any) {
            return {
                success: false,
                failedGroups: effectiveGroups.map(group => group.key),
                error: `跨 full checkpoint 自动填表重规划失败：${error?.message || String(error)}`,
                committedBucketCount: 0,
            };
        }
        if (effectivePreBoundaryBaseBySheet) {
            const filteredBase: Record<string, any> = {};
            for (const key of remainingPreSheetKeys) {
                if (Object.prototype.hasOwnProperty.call(effectivePreBoundaryBaseBySheet, key)) {
                    filteredBase[key] = effectivePreBoundaryBaseBySheet[key];
                }
            }
            effectivePreBoundaryBaseBySheet = filteredBase;
        }
    }
    stagingRun = createTableFillStagingRunContext_ACU({
        runId: boundaryPlan.scope.runId,
        chatKey: boundaryPlan.scope.chatKey,
        isolationKey: boundaryPlan.scope.isolationKey,
        targetSheetKeys: boundaryPlan.scope.targetSheetKeys,
        originalFullIndex: boundaryPlan.scope.originalFullIndex,
        originalFullFingerprint: readOriginalFullFrameFingerprint_ACU(
            chatView?.chat ?? getChatArray_ACU(),
            boundaryPlan.scope.isolationKey,
            originalFullIndex,
        ),
        templateFingerprint,
        ...(effectivePreBoundaryBaseBySheet
            ? { preBoundaryBaseBySheet: effectivePreBoundaryBaseBySheet }
            : {}),
    });
    stagingSession = createTableFillStagingSession_ACU(stagingRun, chatView?.assertCurrent);

    const settleStagingBoundary = async (): Promise<SettleStagedBoundaryResult_ACU> => {
        if (!boundaryPlan || boundaryCommitted) return { ok: true };
        if (!stagingRun || stagingRun.overlay.stagedBucketCount === 0) {
            boundaryCommitted = true;
            await stagingSession?.discard();
            return { ok: true };
        }
        const fullIndex = boundaryPlan.scope.originalFullIndex;
        if (fullIndex === null) {
            boundaryCommitted = true;
            await stagingSession?.discard();
            return { ok: true };
        }
        const settleResult = await settleStagedBoundaryAndPublish_ACU(stagingRun, fullIndex, stagingSession, options.abortController?.signal, chatView);
        if (!settleResult.ok) {
            if ('persistedToChat' in settleResult && settleResult.persistedToChat) {
                boundaryCommitted = true;
                stagingSession = null;
            }
            return settleResult;
        }
        boundaryCommitted = true;
        stagingSession = null;
        return { ok: true };
    };

    try {
    const groupPlans = effectiveGroups.map(group => {
        const groupIndices = [...(group.indices || [])].sort((a, b) => a - b);
        const segments = splitMessageIndicesAtSchemaBoundaries_ACU(groupIndices, originalFullIndex, schemaBoundaries);
        return {
            group,
            preSegments: segments.filter(segment => segment.indices.length > 0 && segment.indices[0] < originalFullIndex),
            postSegments: segments.filter(segment => segment.indices.length > 0 && segment.indices[0] >= originalFullIndex),
        };
    });
    const allGroupKeys = effectiveGroups.map(group => group.key);
    let stagedBucketCount = 0;

    // run 级屏障：所有组的 pre 都成功后才允许汇合；失败时整轮 overlay 丢弃。
    for (const { group, preSegments } of groupPlans) {
        for (const preSegment of preSegments) {
            if (options.abortController?.signal.aborted) {
                return { success: false, failedGroups: allGroupKeys, error: '自动填表已终止。', aborted: true, committedBucketCount };
            }
            const preGroups: GroupedRuntimeUpdateGroup_ACU[] = [{
                ...group,
                indices: [...preSegment.indices],
                mergeBaseMaxMessageIndex: preSegment.mergeBaseMaxMessageIndex,
            }];
            const preResult = await processGroupedRuntimeChunk_ACU(preGroups, mode, {
                abortController: options.abortController,
                respectGlobalStop: options.respectGlobalStop,
                ...(chatView ? { chatView } : {}),
                commitMode: 'stage_only',
                stagingSession: stagingSession || undefined,
                replaceExistingIncremental: true,
                preserveReadableExistingIncremental: true,
                syncAfterCommit: false,
                onProgress: options.onProgress,
                performanceRunId: options.performanceRunId,
                performanceParentSpanId: options.performanceParentSpanId,
            });
            stagedBucketCount += preResult.committedBucketCount;
            if (preResult.aborted) return { success: false, failedGroups: allGroupKeys, aborted: true, committedBucketCount };
            if (!preResult.success) {
                return {
                    success: false, failedGroups: allGroupKeys,
                    error: preResult.error || '边界前 staging 提交失败。', committedBucketCount,
                };
            }
        }
    }

    // 包括纯 pre 的 run：统一汇合一次，发布成功后才释放 post。
    if (options.abortController?.signal.aborted) {
        return { success: false, failedGroups: allGroupKeys, aborted: true, committedBucketCount };
    }
    const settleResult = await settleStagingBoundary();
    if (settleResult.ok === false) {
        if ('persistedToChat' in settleResult && settleResult.persistedToChat) {
            committedBucketCount += stagedBucketCount;
        }
        return {
            success: false, failedGroups: allGroupKeys,
            error: `跨根 staging 汇合失败：${settleResult.error}`, committedBucketCount,
        };
    }
    committedBucketCount += stagedBucketCount;

    for (const { group, postSegments } of groupPlans) {
        for (const postSegment of postSegments) {
            if (options.abortController?.signal.aborted) {
                return { success: false, failedGroups: [...failedGroups, ...effectiveGroups.map(g => g.key)], error: '自动填表已终止。', aborted: true, committedBucketCount };
            }
            const postGroups: GroupedRuntimeUpdateGroup_ACU[] = [{
                ...group,
                indices: [...postSegment.indices],
                mergeBaseMaxMessageIndex: postSegment.mergeBaseMaxMessageIndex,
            }];
            const postResult = await processGroupedRuntimeChunk_ACU(postGroups, mode, {
                abortController: options.abortController,
                respectGlobalStop: options.respectGlobalStop,
                ...(chatView ? { chatView } : {}),
                replaceExistingIncremental: true,
                preserveReadableExistingIncremental: true,
                syncAfterCommit: false,
                onProgress: options.onProgress,
                performanceRunId: options.performanceRunId,
                performanceParentSpanId: options.performanceParentSpanId,
            });
            committedBucketCount += postResult.committedBucketCount;
            if (postResult.aborted) return { success: false, failedGroups: [...failedGroups], aborted: true, committedBucketCount };
            if (!postResult.success) {
                failedGroups.add(group.key);
                firstError = firstError || postResult.error || '边界后持久化提交失败。';
                break;
            }
        }
    }

    if (options.abortController?.signal.aborted) {
        return { success: false, failedGroups: [...failedGroups], aborted: true, committedBucketCount };
    }
    return failedGroups.size > 0
        ? { success: false, failedGroups: [...failedGroups], error: firstError || '跨根 staging 执行失败。', committedBucketCount }
        : { success: true, failedGroups: [], committedBucketCount };
    } catch (error: any) {
        if (error?.name === 'AbortError') return { success: false, failedGroups: [...failedGroups], aborted: true, committedBucketCount };
        throw error;
    } finally {
        await stagingSession?.discard();
    }
}


/**
 * 执行单次卡片更新的核心逻辑（AI调用 + 重试 + 解析 + 保存）
 * 纯业务逻辑，不驱动 UI。通过可选的 onProgress 回调传递纯数据进度事件。
 * presentation 层根据返回值和进度事件自行决定 UI 操作。
 */
export async function executeCardUpdateCore_ACU(
    messagesToUse: any[],
    saveTargetIndex: number,
    isImportMode: boolean,
    updateMode: string,
    isSilentMode: boolean,
    targetSheetKeys: string[] | null,
    requestOptions: Record<string, any> | null,
    abortController: AbortController | null = new AbortController(),
    progressContext: BatchUpdateProgressContext | null = null,
    onProgress?: (event: CardUpdateProgressEvent) => void,
    admissionContext?: {
        /** 跳过写目标回放根准入（import/内部合法路径显式声明，不得由普通自动入口使用）。 */
        skipWriteTargetAdmission?: boolean;
        targetSnapshot?: AiMessageSnapshot_ACU;
    },
): Promise<CardUpdateResult> {
    // 向后兼容：历史调用可能把 onProgress 作为第9参传入
    if (typeof progressContext === 'function' && !onProgress) {
        onProgress = progressContext as unknown as (event: CardUpdateProgressEvent) => void;
        progressContext = null;
    }
    // 兜底保护：若误传了非对象 progressContext，避免读取属性报错
    if (progressContext && typeof progressContext !== 'object') {
        progressContext = null;
    }
    const chatView = progressContext?.chatView;
    const readChat = () => chatView?.chat ?? getChatArray_ACU();
    const effectiveAbortController = abortController || new AbortController();
    const autoFill = requestOptions?.autoFillDiagnostics === true || updateMode?.startsWith('auto') === true;
    if (autoFill) requestOptions = { ...(requestOptions || {}), autoFillDiagnostics: true };
    const diagnosticContext = {
        runId: requestOptions?.performanceRunId,
        batchNumber: progressContext?.currentBatch || requestOptions?.batchNumber,
    };

    const emitProgress = (event: CardUpdateProgressEvent): void => {
        if (autoFill) logAutoFillStage_ACU(event.phase, {
            ...diagnosticContext, attempt: event.attempt,
        });
        onProgress?.({
            ...event,
            ...(progressContext
                ? {
                    currentBatch: progressContext.currentBatch,
                    totalBatches: progressContext.totalBatches,
                }
                : {}),
        });
    };
    let success = false;
    let modifiedKeys: string[] = [];
    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    const maxRetries = settings_ACU.tableMaxRetries || 3;

    try {
        // 本轮与重试共用启动正文；后续插件改写只影响宿主正文，不改变已取得的输入。
        messagesToUse = capturePromptMessageSnapshot_ACU(messagesToUse);
        const targetSnapshot = isImportMode ? undefined
            : admissionContext?.targetSnapshot ?? captureAiMessageSnapshot_ACU(readChat(), saveTargetIndex);
        if (targetSnapshot) saveTargetIndex = targetSnapshot.index;
        const requestGuard = { signal: effectiveAbortController.signal, targetSnapshot,
            ...(chatView ? { chatView } : {}),
            ...(!chatView && !isImportMode && autoFill && targetSnapshot ? { swipeBody: targetSnapshot.body } : {}),
        };
        assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
        const executionScope = await captureFillExecutionScope_ACU(undefined, chatView);
        assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
        const writeTargetAdmission = assertWriteTargetNotBeforeReplayRoot_ACU({
            chat: readChat() || [], isolationKey: executionScope.isolationKey, targetMessageIndex: saveTargetIndex,
        });
        // V2 replay-root 准入（spv8.9）：任何写目标早于最新 full checkpoint 的
        // 自动/legacy 填表必须在 AI 调用（collectGroupFillResponse_ACU →
        // prepareAIInput/callCustomOpenAI）之前被结构化阻断，否则 AI 先消耗 token，
        // 写入阶段才被 persist 层 fail-fast。import 模式只生成候选不写聊天 frame，
        // 不受写目标回放根约束；provisional bridge（manual catch-up）例外由
        // manualCatchUpRunId 匹配 active bridge 放行。
        if (writeTargetAdmission.allow === false) {
            // 仅普通自动/legacy 路径受写目标回放根约束；import 只生成候选不写聊天 frame，
            // skipWriteTargetAdmission 由内部合法路径显式声明（不得被普通自动入口使用）。
            if (!isImportMode && !admissionContext?.skipWriteTargetAdmission) {
            // allow===false 分支必然携带 reason/targetMessageIndex/latestFullCheckpointIndex；
            // 联合类型收窄因 reason?: never 失效，此处显式取窄成员。
            const admissionFailure = writeTargetAdmission as { allow: false; reason: string; targetMessageIndex: number; latestFullCheckpointIndex: number };
            const diagnostic: WriteTargetAdmissionDiagnostic_ACU = {
                executionPath: 'legacy_auto',
                targetMessageIndex: saveTargetIndex,
                latestReplayRootIndex: admissionFailure.latestFullCheckpointIndex,
            };
            if (autoFill) logAutoFillSkip_ACU('execution_failed', {
                ...diagnosticContext, stage: 'admission', diagnosticCode: 'write_target_before_replay_root',
                ...extractAutoFillErrorDetails_ACU(admissionFailure.reason),
            });
            return {
                success: false,
                modifiedKeys: [],
                error: admissionFailure.reason,
                diagnosticCode: 'write_target_before_replay_root',
                diagnostic,
            };
            }
        }
        const retryHistory: TableFillRetryTurn_ACU[] = [];
        let lastAiResponse = '';

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
            lastAiResponse = '';
            const attemptReadContext = createLorebookReadContext_ACU({ source: 'form_fill_legacy', isActive: () => !effectiveAbortController?.signal.aborted, isAborted: () => effectiveAbortController?.signal.aborted === true });
            try {
                const useHistoricalBoundedSql = isSqliteMode()
                    && !isImportMode
                    && !chatView
                    && (
                        progressContext?.historicalBoundedSql === true
                        || (Boolean(progressContext?.batchBaseSnapshot)
                            && hasV2StateMutationsAfterMessageIndex_ACU(readChat() || [], executionScope.isolationKey, saveTargetIndex))
                    );
                const rawBaseSnapshot: Record<string, any> = ((chatView || useHistoricalBoundedSql)
                    ? progressContext?.batchBaseSnapshot
                    : getRuntimeTableDataSnapshot_ACU(progressContext?.batchBaseSnapshot || null)) || {};
                const attemptSqlApplyScope = useHistoricalBoundedSql
                    ? await captureHistoricalSqlApplyScope_ACU(
                        readChat() || [],
                        executionScope.isolationKey,
                        rawBaseSnapshot as TableDataObject_ACU,
                    )
                    : executionScope.sqlApplyScope;
                const attemptTemplateScope = useHistoricalBoundedSql && attemptSqlApplyScope
                    ? intersectTemplateScopeWithHistoricalData_ACU(
                        executionScope.templateScope,
                        attemptSqlApplyScope.templateData,
                    )
                    : executionScope.templateScope;
                const baseRevision = captureTableRuntimeRevisionForWriteSet_ACU(
                    buildWriteSetForSheetKeys_ACU(targetSheetKeys, rawBaseSnapshot),
                    { chatKey: executionScope.chatKey, isolationKey: executionScope.isolationKey },
                );
                const currentJob: GroupFillJob_ACU = {
                    groupKey: `legacy_execute_${saveTargetIndex}`,
                    groupId: 0,
                    batchNumber: progressContext?.currentBatch || 1,
                    targetSheetKeys,
                    messagesForContext: messagesToUse,
                    saveTargetIndex,
                    updateMode,
                    requestOptions,
                    baseSnapshot: rawBaseSnapshot,
                    baseRevision,
                    isImportMode,
                    chatKey: executionScope.chatKey,
                    sqlChatKey: executionScope.sqlChatKey,
                    isolationKey: executionScope.isolationKey,
                    ...(chatView ? { chatOverride: chatView.chat } : {}),
                    templateScope: attemptTemplateScope,
                    sqlApplyScope: attemptSqlApplyScope,
                };
                const collectResult = await collectGroupFillResponse_ACU(
                    currentJob,
                    { retryHistory },
                    effectiveAbortController,
                    { onProgress: emitProgress, maxRetriesOverride: 1, worldbookReadContext: attemptReadContext },
                );

                lastAiResponse = collectResult.rawAiResponse || collectResult.aiResponse || '';
                if (collectResult.aborted) {
                    return { success: false, modifiedKeys: [], aborted: true };
                }
                if (!collectResult.success || !collectResult.aiResponse) {
                    throw new UpdateAttemptError_ACU(
                        collectResult.rawError || collectResult.error || 'AI响应收集失败',
                        collectResult.errorCategory || 'infrastructure',
                    );
                }

                emitProgress({ phase: 'parsing' });
                assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
                const aiResponse = collectResult.aiResponse;

                const isSqlTableEdit = isSqliteMode() && typeof collectResult.tableEditText === 'string' && isSqlContent(collectResult.tableEditText);
                const reservedTargetSheetKeys = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0
                    ? targetSheetKeys
                    : getSortedSheetKeys_ACU(rawBaseSnapshot);
                const futureReservedRowIdsBySheetKey = (
                    !isImportMode
                    && !admissionContext?.skipWriteTargetAdmission
                    && hasV2StateMutationsAfterMessageIndex_ACU(readChat() || [], executionScope.isolationKey, saveTargetIndex)
                )
                    ? await collectFutureReservedRowIdsBySheetKey_ACU(
                        readChat() || [],
                        executionScope.isolationKey,
                        saveTargetIndex,
                        reservedTargetSheetKeys,
                    )
                    : undefined;

                if (isSqlTableEdit) {
                    const writeSet = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0
                        ? targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }))
                        : [{ kind: 'all' as const }];
                    const commitResult = await runTableUpdateCommit_ACU<CardUpdateResult>({
                        source: normalFillSource_ACU(updateMode),
                        reason: 'executeCardUpdateCore',
                        ...requestGuard,
                        chatKey: executionScope.chatKey,
                        isolationKey: executionScope.isolationKey,
                        writeSet,
                        workingDataMode: 'none',
                        initialData: rawBaseSnapshot as any,
                        targetMessageIndex: saveTargetIndex,
                        targetSheetKeys: null,
                        updateGroupKeys: null,
                        trackingSheetKeys: null,
                        trackAsUpdate: true,
                        skipChatSave: isImportMode,
                    }, () => withFillSqlProvider_ACU<TableUpdateCommitApplyResult_ACU<CardUpdateResult>>(chatView, async provider => {
                        assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
                        const hasRecoverable = typeof provider.applyEditsWithSystemRowIdsRecoverable_ACU === 'function';
                        const hasSync = typeof provider.applyEditsWithSystemRowIds === 'function';
                        if (!hasRecoverable && !hasSync) {
                            return {
                                success: false,
                                error: 'SQLite provider 不支持原子 row_id 分配。',
                                errorCategory: 'infrastructure' as const,
                            };
                        }
                        const recoveryOptions: SqlWasmRecoveryOptions_ACU = {
                            expectedChatKey: executionScope.sqlChatKey,
                            expectedIsolationKey: String(executionScope.isolationKey ?? ''),
                            ...((useHistoricalBoundedSql || chatView)
                                ? { fallbackData: rawBaseSnapshot as TableDataObject_ACU }
                                : {}),
                        };
                        const effectiveSqlApplyScope = (attemptSqlApplyScope && futureReservedRowIdsBySheetKey && futureReservedRowIdsBySheetKey.size > 0)
                            ? { ...attemptSqlApplyScope }
                            : attemptSqlApplyScope;
                        if (effectiveSqlApplyScope && futureReservedRowIdsBySheetKey && futureReservedRowIdsBySheetKey.size > 0) {
                            attachSqlScopeReservedRowIdsBySheetKey_ACU(effectiveSqlApplyScope, futureReservedRowIdsBySheetKey);
                        }
                        let parseResult: any;
                        try {
                            parseResult = hasRecoverable
                                ? await provider.applyEditsWithSystemRowIdsRecoverable_ACU!(
                                    [collectResult.tableEditText || ''],
                                    updateMode,
                                    effectiveSqlApplyScope,
                                    recoveryOptions,
                                )
                                : provider.applyEditsWithSystemRowIds!(
                                    [collectResult.tableEditText || ''],
                                    updateMode,
                                    effectiveSqlApplyScope,
                                );
                        } catch (error: any) {
                            if (
                                error?.name === 'AbortError'
                                || error instanceof TableFillTargetStaleError_ACU
                                || error instanceof SqliteWasmRecoveryAbortedError_ACU
                                || error instanceof SqliteWasmRecoveryBlockedError_ACU
                            ) {
                                throw error;
                            }
                            const errorCategory = classifySqlApplyCatchError_ACU(error);
                            return { success: false, error: sanitizeRetryFeedback_ACU(error?.message || String(error)), errorCategory };
                        }
                        assertTableFillRequestCurrent_ACU(requestGuard, saveTargetIndex, readChat());
                        const parseSuccess = !!parseResult?.success;
                        const parsedKeys: string[] = Array.isArray(parseResult?.modifiedKeys) ? parseResult.modifiedKeys : [];
                        if (!parseSuccess) {
                            return { success: false, error: sanitizeRetryFeedback_ACU(parseResult?.error || '解析或应用AI更新时出错'), errorCategory: 'model' as const };
                        }

                        const runtimeSqlText = parseResult.materializedSqlTexts[0] || '';
                        const runtimeData = parseResult.tableData as Record<string, any>;
                        const operationBuild = buildSqlSheetBatchOperationsFromText_ACU(runtimeSqlText, runtimeData, targetSheetKeys);
                        if (operationBuild.success === false) {
                            return { success: false, error: sanitizeRetryFeedback_ACU(operationBuild.error), errorCategory: 'model' as const };
                        }
                        const operations = operationBuild.operations;

                        if (isImportMode) {
                            // import 不写聊天帧、无回放操作，编号可全量应用并同步回写 SQLite provider。
                            const renumberedSheetKeys = applyAutoNumberingWithinScope_ACU(runtimeData, getSortedSheetKeys_ACU(runtimeData));
                            syncAutoNumberedSheetsToSqlProvider_ACU(provider, runtimeData, renumberedSheetKeys);
                            emitProgress({ phase: 'chunk_done' });
                            logDebug_ACU('Import mode: skipping save to chat history for this chunk.');
                            return {
                                success: true,
                                value: { success: true, modifiedKeys: parsedKeys },
                                tableData: runtimeData as any,
                                mutationResult: { changes: parseResult.appliedEdits || 0, errors: [] },
                                persist: { revisionWriteSet: parsedKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey })) },
                            };
                        }

                        emitProgress({ phase: 'saving' });
                        let keysToPersist = parsedKeys;
                        if (targetSheetKeys && Array.isArray(targetSheetKeys)) {
                            keysToPersist = keysToPersist.filter((k: string) => targetSheetKeys.includes(k));
                        }

                        const isFirstTimeInit = await checkIfFirstTimeInit_ACU(chatView?.chat);
                        const hasTargetSheetTracking = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0;
                        const allSheetKeys = getSortedSheetKeys_ACU(runtimeData);
                        const targetTrackingKeys = hasTargetSheetTracking
                            ? targetSheetKeys.filter((sheetKey: string) => Boolean(runtimeData?.[sheetKey]))
                            : [];
                        let keysToActuallySave = keysToPersist;
                        if (isFirstTimeInit) {
                            keysToActuallySave = allSheetKeys;
                            const fullTemplate = executionScope.sqlApplyScope?.templateDataWithRows || parseTableTemplateJson_ACU({ stripSeedRows: false });
                            if (fullTemplate) {
                                allSheetKeys.forEach(sheetKey => {
                                    if (!keysToPersist.includes(sheetKey) && fullTemplate[sheetKey]) {
                                        const templateSheet = JSON.parse(JSON.stringify(fullTemplate[sheetKey]));
                                        if (Array.isArray(templateSheet.content)) templateSheet.content = ensureStableRowIdsForSheetContent_ACU(templateSheet.content);
                                        runtimeData[sheetKey] = templateSheet;
                                        logDebug_ACU(`[Init] Table ${sheetKey} not modified by AI, using template data (may include seed rows).`);
                                    }
                                });
                            }
                            logDebug_ACU('[Init] First time initialization detected. Saving complete template structure with all tables.');
                        }
                        const keysToTrackAsUpdated = hasTargetSheetTracking
                            ? keysToPersist.filter((sheetKey: string) => targetTrackingKeys.includes(sheetKey))
                            : keysToPersist.filter((sheetKey: string) => keysToActuallySave.includes(sheetKey));
                        const fillAttemptKeys = hasTargetSheetTracking
                            ? targetTrackingKeys
                            : keysToPersist;
                        const updateGroupKeysToUse = Array.isArray(fillAttemptKeys)
                            ? fillAttemptKeys.filter(sheetKey => {
                                const table = runtimeData?.[sheetKey];
                                if (!table || !isSummaryOrOutlineTable_ACU(table.name)) return true;
                                return keysToTrackAsUpdated.includes(sheetKey);
                            })
                            : fillAttemptKeys;
                        // 自动编号（卡级 SQL 出口）：只作用于本次持久化范围内的表，同步回写活跃
                        // SQLite provider 并仅对编号变化行追加行级 row_upsert（不满足条件时无损回退 sheet_replace）。
                        const autoNumbering = applyAutoNumberingWithinScopeWithBaseline_ACU(runtimeData, keysToActuallySave);
                        const renumberedSheetKeys = autoNumbering.renumberedSheetKeys;
                        syncAutoNumberedSheetsToSqlProvider_ACU(provider, runtimeData, renumberedSheetKeys);
                        operations.push(
                            ...buildIncrementalSheetOperationsFromDiff_ACU(
                                autoNumbering.beforeSnapshot,
                                runtimeData,
                                renumberedSheetKeys,
                                'system',
                            ),
                        );
                        const revisionWriteSet = parsedKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));

                        return {
                            success: true,
                            value: { success: true, modifiedKeys: parsedKeys },
                            tableData: runtimeData as any,
                            mutationResult: { changes: parseResult.appliedEdits || 0, errors: [] },
                            persist: {
                                targetSheetKeys: keysToActuallySave,
                                updateGroupKeys: updateGroupKeysToUse,
                                trackingSheetKeys: keysToTrackAsUpdated,
                                trackAsUpdate: true,
                                operations,
                                revisionWriteSet,
                                beforePersist: buildFlightModeHiddenRowsBeforePersist_ACU(rawBaseSnapshot, isImportMode, chatView?.chat, executionScope.isolationKey),
                            },
                        };
                    }, useHistoricalBoundedSql ? (rawBaseSnapshot as TableDataObject_ACU) : undefined));

                    if (!commitResult.success || !commitResult.value) {
                        if (commitResult.aborted) return { success: false, modifiedKeys: [], aborted: true };
                        if (commitResult.diagnosticCode) return { success: false, modifiedKeys: [], error: commitResult.error, errorCategory: 'precondition', diagnosticCode: commitResult.diagnosticCode };
                        if (autoFill) logAutoFillSkip_ACU('commit_failed', {
                            ...diagnosticContext, stage: 'commit', attempt,
                            errorCategory: commitResult.errorCategory, diagnosticCode: 'legacy_commit_rejected',
                            ...(commitResult.error ? extractAutoFillErrorDetails_ACU(commitResult.error) : {}),
                        });
                        throw new UpdateAttemptError_ACU(
                            commitResult.error || '解析或应用AI更新时出错',
                            commitResult.errorCategory || 'infrastructure',
                        );
                    }
                    modifiedKeys = commitResult.value.modifiedKeys;
                    if (useHistoricalBoundedSql && !chatView && !isImportMode) {
                        const reloadResult = await reloadStorageProvider();
                        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
                            const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
                            logError_ACU(`[TableUpdate] executeCardUpdateCore 早期楼层 SQL 提交后同步 live SQLite 失败或降级：${reloadReason}`, reloadResult);
                        }
                    }
                    if (!chatView && !isImportMode && commitResult.tableData) {
                        const worldbookSource = useHistoricalBoundedSql
                            ? (currentJsonTableData_ACU || commitResult.tableData)
                            : commitResult.tableData;
                        postCommitWarnings.push(...await refreshCommittedWorldbook_ACU(worldbookSource));
                    }
                    success = true;
                    break;
                }

                const writeSet = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0
                    ? targetSheetKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }))
                    : [{ kind: 'all' as const }];
                const updateOutcome = await runTableUpdateCommit_ACU<CardUpdateResult>({
                    source: normalFillSource_ACU(updateMode),
                    reason: 'executeCardUpdateCore:snapshot',
                    ...requestGuard,
                    chatKey: executionScope.chatKey,
                    isolationKey: executionScope.isolationKey,
                    writeSet,
                    baseRevision,
                    initialData: rawBaseSnapshot as any,
                    targetMessageIndex: saveTargetIndex,
                    targetSheetKeys: null,
                    updateGroupKeys: null,
                    trackingSheetKeys: null,
                    trackAsUpdate: true,
                    skipChatSave: isImportMode,
                }, async ({ workingData }) => {
                    let workingTableData = (workingData || {}) as Record<string, any>;
                    const parseResult: any = parseAndApplyTableEditsToData_ACU(aiResponse, workingTableData, updateMode, isImportMode);

                    let parseSuccess = false;
                    let parsedKeys: string[] = [];

                    if (typeof parseResult === 'object' && parseResult !== null) {
                        parseSuccess = parseResult.success;
                        parsedKeys = parseResult.modifiedKeys || [];
                    } else {
                        parseSuccess = !!parseResult;
                        parsedKeys = targetSheetKeys || [];
                    }

                    if (!parseSuccess) {
                        return { success: false, error: sanitizeRetryFeedback_ACU(parseResult?.error || '解析或应用AI更新时出错'), errorCategory: 'model' as const };
                    }

                    if (futureReservedRowIdsBySheetKey && futureReservedRowIdsBySheetKey.size > 0) {
                        remapNewlyInsertedCollidingRowIds_ACU(rawBaseSnapshot, workingTableData, futureReservedRowIdsBySheetKey);
                    }

                    applySpecialIndexSequenceToSummaryTables_ACU(workingTableData);
                    const revisionWriteSet = parsedKeys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
                    if (isImportMode) {
                        emitProgress({ phase: 'chunk_done' });
                        logDebug_ACU("Import mode: skipping save to chat history for this chunk.");
                        return {
                            success: true,
                            value: { success: true, modifiedKeys: parsedKeys },
                            tableData: workingTableData as any,
                            persist: { revisionWriteSet },
                        };
                    }

                    emitProgress({ phase: 'saving' });

                    let keysToPersist = parsedKeys;
                    if (targetSheetKeys && Array.isArray(targetSheetKeys)) {
                        keysToPersist = keysToPersist.filter((k: string) => targetSheetKeys.includes(k));
                    }

                    const isFirstTimeInit = await checkIfFirstTimeInit_ACU(chatView?.chat);
                    const hasTargetSheetTracking = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0;
                    const allSheetKeys = getSortedSheetKeys_ACU(workingTableData);
                    const targetTrackingKeys = hasTargetSheetTracking
                        ? targetSheetKeys.filter((sheetKey: string) => Boolean(workingTableData?.[sheetKey]))
                        : [];
                    let keysToActuallySave = keysToPersist;
                    if (isFirstTimeInit) {
                        keysToActuallySave = allSheetKeys;

                        const fullTemplate = executionScope.sqlApplyScope?.templateDataWithRows || parseTableTemplateJson_ACU({ stripSeedRows: false });
                        if (fullTemplate) {
                            allSheetKeys.forEach(sheetKey => {
                                if (!keysToPersist.includes(sheetKey) && fullTemplate[sheetKey]) {
                                    const templateSheet = JSON.parse(JSON.stringify(fullTemplate[sheetKey]));
                                    if (Array.isArray(templateSheet.content)) templateSheet.content = ensureStableRowIdsForSheetContent_ACU(templateSheet.content);
                                    workingTableData[sheetKey] = templateSheet;
                                    logDebug_ACU(`[Init] Table ${sheetKey} not modified by AI, using template data (may include seed rows).`);
                                }
                            });
                        }

                        logDebug_ACU('[Init] First time initialization detected. Saving complete template structure with all tables.');
                    }

                    if (keysToPersist.length === 0 && !isFirstTimeInit && !hasTargetSheetTracking) {
                        logDebug_ACU("No tables were modified by AI and no target sheets are known; committing runtime view without chat persistence.");
                        return {
                            success: true,
                            value: { success: true, modifiedKeys: parsedKeys },
                            tableData: workingTableData as any,
                            persist: { targetSheetKeys: [], updateGroupKeys: [], trackingSheetKeys: [], trackAsUpdate: false, operations: [], revisionWriteSet },
                        };
                    }

                    const keysToTrackAsUpdated = hasTargetSheetTracking
                        ? keysToPersist.filter((sheetKey: string) => targetTrackingKeys.includes(sheetKey))
                        : keysToPersist.filter((sheetKey: string) => keysToActuallySave.includes(sheetKey));
                    const fillAttemptKeys = hasTargetSheetTracking
                        ? targetTrackingKeys
                        : keysToPersist;
                    const updateGroupKeysToUse = Array.isArray(fillAttemptKeys)
                        ? fillAttemptKeys.filter(sheetKey => {
                            const table = workingTableData?.[sheetKey];
                            if (!table || !isSummaryOrOutlineTable_ACU(table.name)) return true;
                            return keysToTrackAsUpdated.includes(sheetKey);
                        })
                        : fillAttemptKeys;
                    const operations = buildIncrementalSheetOperationsFromDiff_ACU(
                        rawBaseSnapshot,
                        workingTableData,
                        keysToActuallySave,
                        'system',
                    );

                    return {
                        success: true,
                        value: { success: true, modifiedKeys: parsedKeys },
                        tableData: workingTableData as any,
                        persist: {
                            targetSheetKeys: keysToActuallySave,
                            updateGroupKeys: updateGroupKeysToUse,
                            trackingSheetKeys: keysToTrackAsUpdated,
                            trackAsUpdate: true,
                            operations,
                            revisionWriteSet,
                            beforePersist: buildFlightModeHiddenRowsBeforePersist_ACU(rawBaseSnapshot, isImportMode, chatView?.chat, executionScope.isolationKey),
                        },
                    };
                });

                if (!updateOutcome.success || !updateOutcome.value) {
                    if (updateOutcome.aborted) return { success: false, modifiedKeys: [], aborted: true };
                    if (updateOutcome.diagnosticCode) return { success: false, modifiedKeys: [], error: updateOutcome.error, errorCategory: 'precondition', diagnosticCode: updateOutcome.diagnosticCode };
                    if (autoFill) logAutoFillSkip_ACU('commit_failed', {
                        ...diagnosticContext, stage: 'commit', attempt,
                        errorCategory: updateOutcome.errorCategory, diagnosticCode: 'legacy_commit_rejected',
                    });
                    return {
                        success: false,
                        modifiedKeys: [],
                        error: sanitizeRetryFeedback_ACU(updateOutcome.error || '无法将更新后的数据库保存到聊天记录。', MAX_WARN_ERROR_LENGTH_ACU),
                        errorCategory: updateOutcome.errorCategory || 'infrastructure',
                    };
                }
                modifiedKeys = updateOutcome.value.modifiedKeys;
                if (!chatView && !isImportMode && updateOutcome.tableData) {
                    postCommitWarnings.push(...await refreshCommittedWorldbook_ACU(updateOutcome.tableData));
                }

                success = true;
                break;

            } catch (error: any) {
                if (autoFill) logAutoFillSkip_ACU('execution_failed', {
                    ...diagnosticContext, stage: 'legacy_attempt', attempt,
                    diagnosticCode: 'legacy_attempt_failed',
                    ...extractAutoFillErrorDetails_ACU(error),
                });
                const safeError = sanitizeRetryFeedback_ACU(error?.message || String(error), MAX_WARN_ERROR_LENGTH_ACU);
                logWarn_ACU(`第 ${attempt} 次尝试失败: ${safeError}`);

                if (error instanceof TableFillTargetStaleError_ACU) {
                    return { success: false, modifiedKeys: [], error: safeError, errorCategory: 'precondition', diagnosticCode: error.code };
                }
                if (error instanceof SqliteWasmRecoveryAbortedError_ACU || error instanceof SqliteWasmRecoveryBlockedError_ACU) {
                    logError_ACU(`[TableUpdate] 填表失败（第 ${attempt} 次，不可重试）: ${safeError}`);
                    return { success: false, modifiedKeys: [], error: safeError, errorCategory: 'precondition' };
                }
                const isExplicitAbortError = error?.name === 'AbortError'
                    || wasStoppedByUser_ACU
                    || (
                        !(error instanceof UpdateAttemptError_ACU)
                        && !isSqliteWasmCrashError_ACU(error)
                        && String(error?.message || '').toLowerCase().includes('aborted')
                    );
                if (isExplicitAbortError) {
                    return { success: false, modifiedKeys: [], aborted: true };
                }

                const errorCategory: TableUpdateCommitErrorCategory_ACU = error instanceof UpdateAttemptError_ACU
                    ? error.category
                    : isSqliteWasmCrashError_ACU(error)
                    ? 'infrastructure'
                    : 'infrastructure';
                if (errorCategory !== 'model') {
                    logError_ACU(`[TableUpdate] 填表失败（第 ${attempt} 次，不可重试）: ${safeError}`);
                    return { success: false, modifiedKeys: [], error: safeError, errorCategory };
                }
                retryHistory.push({ response: lastAiResponse, error: sanitizeRetryFeedback_ACU(safeError) });

                if (attempt < maxRetries) {
                    const waitTime = 5000;
                    logDebug_ACU(`等待 ${waitTime}ms 后重试...`);
                    emitProgress({ phase: 'retry', attempt, maxRetries, message: sanitizeRetryFeedback_ACU(safeError, 50) });
                    await abortableDelay(waitTime, effectiveAbortController.signal);
                    if (effectiveAbortController.signal.aborted || wasStoppedByUser_ACU) {
                        return { success: false, modifiedKeys: [], aborted: true };
                    }
                    continue;
                } else {
                    return { success: false, modifiedKeys: [], error: `填表在 ${maxRetries} 次尝试后仍失败: ${safeError}`, errorCategory };
                }
            }
            finally {
                try {
                    attemptReadContext.dispose();
                } catch {
                    // 清理失败不应影响主流程结果
                }
            }
        }

        if (success) {

            emitProgress({ phase: 'complete' });

            // 启用清理的托管计划由 scheduler → purge 统一建锚、严格保存后删旧帧。
            // 提前建锚会写入本轮 provenance，使稍后的 purge 因 elapsed=0 自节流。
            // retain=0 时 purge 不工作，仍在这里保留 periodic 前滚。
            if (!chatView && !isImportMode && !(progressContext?.planManaged && settings_ACU.retainRecentLayers > 0)) {
                try {
                    await loadAllChatMessages_ACU();
                    const boundaryCheckpoint = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ reason: 'auto_update', save: true });
                    if (!boundaryCheckpoint.success) {
                        logWarn_ACU(`[Auto Update] 自动更新完成，但 AI 楼层边界 checkpoint 建立失败: ${boundaryCheckpoint.error || '未知错误'}`);
                    }
                } catch (checkpointError: any) {
                    logWarn_ACU(
                        `[Auto Update] 自动更新完成，但 AI 楼层边界 checkpoint 建立异常: ${checkpointError?.message || checkpointError}`,
                        checkpointError,
                    );
                }
            }

            // 填表完成后异步收尾：当前环境无交火向量数据则立刻重建，
            // 已有镜像再入队防抖增量 flush。不阻塞 complete 提示。
            if (!chatView && !isImportMode && success) {
                void runSummaryVectorFollowupAfterTableFill_ACU({
                    tableData: currentJsonTableData_ACU as Record<string, any>,
                    modifiedKeys,
                    targetMessageIndex: saveTargetIndex,
                    reason: 'table_fill_complete',
                }).catch(err => {
                    logWarn_ACU('[交火模式纪要索引] 填表完成后向量收尾异常:', err);
                });
            }

        }
        return { success, modifiedKeys, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) };

    } catch (error: any) {
        if (error instanceof TableFillTargetStaleError_ACU) {
            return { success: false, modifiedKeys: [], error: error.message, errorCategory: 'precondition', diagnosticCode: error.code };
        }
        if (error instanceof SqliteWasmRecoveryAbortedError_ACU || error instanceof SqliteWasmRecoveryBlockedError_ACU) {
            return { success: false, modifiedKeys: [], error: error.message, errorCategory: 'precondition' };
        }
        if (error.name === 'AbortError') {
            logDebug_ACU('Fetch request was aborted by the user.');
            return { success: false, modifiedKeys: [], aborted: true };
        } else {
            logError_ACU(`数据库增量更新流程失败: ${error.message}`);
            return {
                success: false,
                modifiedKeys: [],
                error: error.message,
                ...(isSqliteWasmCrashError_ACU(error) ? { errorCategory: 'infrastructure' as const } : {}),
            };
        }
    }
}

/**
 * 批处理更新编排（纯业务逻辑）
 * 从 processUpdates_ACU 提取。不驱动 UI，只返回结果。
 */
export async function processUpdatesBatch_ACU(
    indicesToUpdate: number[],
    mode: string,
    options: any,
    executeUpdate: (
        messagesToUse: any[],
        saveTargetIndex: number,
        updateMode: string,
        isSilentMode: boolean,
        targetSheetKeys: string[] | null,
        requestOptions: Record<string, any> | null,
        progressContext: BatchUpdateProgressContext,
        abortController?: AbortController,
    ) => Promise<CardUpdateResult>
): Promise<BatchUpdateResult> {
    if (!indicesToUpdate || indicesToUpdate.length === 0) {
        return { success: true };
    }

    const { targetSheetKeys, batchSize: specificBatchSize, requestOptions } = options;
    if (options.newColumnBatch) {
        const { success, aborted, error, postCommitWarnings } = await processGroupedRuntimeChunk_ACU([{
            key: options.groupKey, groupId: options.groupId, indices: indicesToUpdate, batchSize: specificBatchSize,
            sheetKeys: targetSheetKeys, requestOptions, newColumnBatch: options.newColumnBatch,
        }], mode, options);
        return { success, aborted, error, postCommitWarnings };
    }
    const chatView: TableFillChatView_ACU | undefined = options.chatView;
    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    const batchAbortController: AbortController = options.abortController ?? new AbortController();
    const isStopped = () => batchAbortController.signal.aborted || wasStoppedByUser_ACU;
    if (batchAbortController.signal.aborted) return { success: false, aborted: true };
    if (!options.planManaged) _set_wasStoppedByUser_ACU(false);
    const schedulingIdentitySnapshot = cloneTableDataSnapshot_ACU(currentJsonTableData_ACU);

    const migration = chatView ? { success: true, migrated: false, identityPinned: false, error: undefined }
        : await ensureLegacyStorageMigratedBeforeWrite_ACU('processUpdatesBatch', { pinPristineIdentity: true });
    if (!migration.success) {
        return { success: false, error: migration.error || '旧存储迁移失败，已阻止本次填表。' };
    }
    if (migration.migrated || migration.identityPinned) {
        const reloadResult = await reloadStorageProvider();
        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
            const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
            logError_ACU(`[${mode}] 迁移/固定身份后存储运行时重载失败或降级：${reloadReason}`, reloadResult);
            return { success: false, error: `迁移后存储运行时重载失败，已阻止本次填表：${reloadReason}` };
        }
    }
    if (!chatView) await flushRuntimeOnlyChangesBeforeFill_ACU('processUpdatesBatch');

    if (isStopped()) return { success: false, aborted: true };
    if (!options.planManaged) _set_isAutoUpdatingCard_ACU(true);

    // 存盘合并运行窗口：本函数批循环内 persist 的每次宿主存盘走 saveChatToHostCoalesced_ACU，
    // 避免 N 批 = N 次宿主全量存盘塞满串行保存队列（用户发送链冻结的根因）。
    // 所有 return 路径（成功/失败/abort）统一由 finally 收口：深度-1 + 强制冲洗。
    if (!chatView) openChatSaveCoalescing_ACU();
    try {
        const isSummaryMode = (mode && (mode.includes('summary') || mode === 'manual_summary')) || false;
        const batchSize = specificBatchSize || (settings_ACU.updateBatchSize || 2);

        const batches: number[][] = [];
        for (let i = 0; i < indicesToUpdate.length; i += batchSize) {
            batches.push(indicesToUpdate.slice(i, i + batchSize));
        }

        logDebug_ACU(`[${mode}] Processing ${indicesToUpdate.length} updates in ${batches.length} batches of size ${batchSize} (${isSummaryMode ? '总结表模式' : '标准表模式'}). Target Sheets: ${targetSheetKeys ? targetSheetKeys.length : 'All'}`);

        const chatHistory = chatView?.chat ?? getChatArray_ACU();
        const isAutoUpdateMode = mode && mode.startsWith('auto');
        // 静默模式只决定通知是否显示（由 notice-hub 判定），不再关闭进度回调与任务登记。
        const isSilentMode = false;
        // 此处刻意不接 replayEvidence：本循环每批 maxMessageIndex = 本批 saveTarget
        // 严格递增，evidence 复用要求 boundary 完全相同（v2-replay-session.ts），命中率恒为 0，
        // 而 replay 仍会为写回 evidence 多付一次全表深克隆 —— 纯亏。跨批复用属阶段 G2
        // run-scoped session 语义（需从已提交 snapshot 增量前进），不能用同 boundary evidence 冒充。

        for (let i = 0; i < batches.length; i++) {
            if (isStopped()) return { success: false, aborted: true };
            const batchIndices = batches[i];
            const batchNumber = i + 1;
            const firstMessageIndexOfBatch = batchIndices[0];
            const lastMessageIndexOfBatch = batchIndices[batchIndices.length - 1];
            const finalSaveTargetIndex = lastMessageIndexOfBatch;

            // 构建合并基底：本路径始终追加写入 finalSaveTargetIndex，基底须覆盖到该楼层既有帧
            // （例如前端开局脚本写入的 init checkpoint），与 persist 回放叠加顺序一致。
            const batchIsolationKey = getCurrentIsolationKey_ACU();
            const isHistoricalBoundedSqlBatch = isSqliteMode()
                && !chatView
                && hasV2StateMutationsAfterMessageIndex_ACU(chatHistory, batchIsolationKey, finalSaveTargetIndex);
            const mergeBaseMaxMessageIndex = resolveBucketMergeBaseMaxMessageIndex_ACU({
                lowerBound: firstMessageIndexOfBatch - 1,
                saveTargetIndex: finalSaveTargetIndex,
                chat: chatHistory,
                isolationKey: batchIsolationKey,
            });
            const baseResult = await buildBatchMergeBase_ACU(batchNumber, {
                maxMessageIndex: mergeBaseMaxMessageIndex,
                liveRuntimeAuthoritative: !isHistoricalBoundedSqlBatch,
                preserveHistoricalSchema: isHistoricalBoundedSqlBatch,
                ...(chatView ? { chatView } : {}),
            });
            if (!baseResult.data) {
                return { success: false, failedBatch: batchNumber, error: baseResult.error || '无法构建合并基底，操作已终止。' };
            }
            const mergedBatchData = baseResult.data;
            if (isStopped()) return { success: false, aborted: true };
            let effectiveTargetSheetKeys = targetSheetKeys;
            if (Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0) {
                try {
                    const rebindResult = rebindBatchSheetKeys_ACU(
                        targetSheetKeys,
                        schedulingIdentitySnapshot,
                        mergedBatchData,
                        { collectUnmatchedTarget: isHistoricalBoundedSqlBatch },
                    );
                    if (rebindResult.unmatchedSourceSheets.length > 0) {
                        logWarn_ACU(
                            `[Batch ${batchNumber}] （target=${finalSaveTargetIndex}）${historicalSkipMessage_ACU(rebindResult.unmatchedSourceSheets)}`,
                        );
                    }
                    effectiveTargetSheetKeys = rebindResult.reboundSheetKeys;
                } catch (error) {
                    return { success: false, failedBatch: batchNumber, error: error instanceof Error ? error.message : String(error) };
                }
                if (effectiveTargetSheetKeys.length === 0) {
                    logWarn_ACU(
                        `[Batch ${batchNumber}] 该楼层（target=${finalSaveTargetIndex}）缺少本批全部目标表，已跳过本批并继续后续批次。`,
                    );
                    continue;
                }
            }

            // SQLite 的 SQL 在实时数据库上执行，提示词必须沿用同一基底；
            // 非 SQLite 路径仍按批次之前的聊天历史加载表格数据。
            if (!isSqliteMode()) {
                const batchSheetKeys = getSortedSheetKeys_ACU(mergedBatchData);
                const loadResult = loadBatchBaseData_ACU(chatHistory, firstMessageIndexOfBatch, batchIsolationKey, batchSheetKeys, mergedBatchData);
                logDebug_ACU(`[Batch ${batchNumber}] Loaded ${loadResult.foundCount}/${loadResult.totalCount} tables from history before index ${firstMessageIndexOfBatch}. Missing tables will use template structure (header-only).`);
            }
            if (!chatView && !isHistoricalBoundedSqlBatch) _set_currentJsonTableData_ACU(mergedBatchData);

            // 计算上下文范围
            let sliceStartIndex = firstMessageIndexOfBatch;
            if (sliceStartIndex > 0 && chatHistory[sliceStartIndex - 1]?.is_user) {
                sliceStartIndex--;
                logDebug_ACU(`[Batch ${batchNumber}] Adjusted slice start to ${sliceStartIndex} to include preceding user message.`);
            }
            const messagesForContext = chatHistory.slice(sliceStartIndex, lastMessageIndexOfBatch + 1);

            // 检查最新AI回复长度阈值
            const lastAiMessageInBatch = chatHistory[lastMessageIndexOfBatch];
            const lastAiMessageContent = lastAiMessageInBatch?.mes || lastAiMessageInBatch?.message || '';
            const lastAiMessageLength = lastAiMessageContent.length;
            const minReplyLength = settings_ACU.autoUpdateTokenThreshold || 0;

            if (isAutoUpdateMode && lastAiMessageLength < minReplyLength) {
                logAutoFillSkip_ACU('reply_below_threshold', {
                    runId: options.performanceRunId, stage: 'batch', batchNumber,
                    replyLength: lastAiMessageLength, threshold: minReplyLength,
                });
                logDebug_ACU(`[Auto] Batch ${batchNumber}/${batches.length} skipped: Last AI reply length (${lastAiMessageLength}) is below threshold (${minReplyLength}).`);
                continue;
            }

            // 确定更新模式
            const updateMode = resolveUpdateMode_ACU(mode);

            // 决议 effective API preset：如果调用方未指定 tableApiPreset，
            // 则以 targetSheetKeys 中第一个表名为准查覆盖映射
            let effectiveRequestOptions = requestOptions;
            if (effectiveRequestOptions?.tableApiPreset === undefined && effectiveTargetSheetKeys && effectiveTargetSheetKeys.length > 0) {
                const firstTableName = mergedBatchData?.[effectiveTargetSheetKeys[0]]?.name || '';
                const resolvedPreset = resolveTableApiPresetOverride_ACU(firstTableName);
                if (resolvedPreset) {
                    effectiveRequestOptions = { ...(effectiveRequestOptions || {}), tableApiPreset: resolvedPreset };
                }
            }

            if (isAutoUpdateMode) effectiveRequestOptions = {
                ...(effectiveRequestOptions || {}), autoFillDiagnostics: true,
                performanceRunId: options.performanceRunId, batchNumber,
            };

            const result = await executeUpdate(
                messagesForContext,
                finalSaveTargetIndex,
                updateMode,
                isSilentMode,
                effectiveTargetSheetKeys,
                effectiveRequestOptions,
                {
                    currentBatch: batchNumber,
                    totalBatches: batches.length,
                    planManaged: options.planManaged === true,
                    batchBaseSnapshot: JSON.parse(JSON.stringify(mergedBatchData)),
                    ...(isHistoricalBoundedSqlBatch ? { historicalBoundedSql: true } : {}),
                    ...(chatView ? { chatView } : {}),
                },
                batchAbortController,
            );

            postCommitWarnings.push(...(result.postCommitWarnings || []));
            if (!result.success) {
                return {
                    success: false,
                    failedBatch: batchNumber,
                    ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
                    ...(result.aborted ? { aborted: true } : {}),
                    error: result.error || `批处理在第 ${batchNumber} 批时失败或被终止。`,
                    ...(result.diagnosticCode ? { diagnosticCode: result.diagnosticCode } : {}),
                    ...(result.diagnostic ? { diagnostic: result.diagnostic } : {}),
                };
            }
        }

        return { success: true, ...(postCommitWarnings.length ? { postCommitWarnings } : {}) };
    } finally {
        if (!chatView) closeChatSaveCoalescing_ACU();
        // 冲洗点：运行期延迟的脏改动在退出时补存一次（forceFlush 永不抛）。
        // executeUpdate 成功收尾里的边界 checkpoint（strict/条件存盘）在本冲洗之前已执行，
        // strict 成功会直接清脏，这里通常只剩无脏 no-op。
        if (!chatView) await forceFlushChatSave_ACU();
        if (!options.planManaged) {
            _set_isAutoUpdatingCard_ACU(false);
            _set_wasStoppedByUser_ACU(false);
        }
    }
}

/**
 * 追平用的 !is_user 序列，序号与存储前沿同口径；skipUpdateFloors 只数可填楼，从尾部截到被跳过的首个可填楼之前。
 */
function collectEffectiveAiMessageIndices_ACU(chat: any[]): number[] {
    const allAiMessageIndices = chat
        .map((message: any, index: number) => !message?.is_user ? index : -1)
        .filter((index: number) => index >= 0);
    const skipped = Math.max(0, Math.trunc(Number(settings_ACU.skipUpdateFloors) || 0));
    if (skipped <= 0) return allAiMessageIndices;
    const eligiblePositions = allAiMessageIndices
        .map((messageIndex: number, position: number) => isNonFillAiFloor_ACU(chat[messageIndex]) ? -1 : position)
        .filter((position: number) => position >= 0);
    if (eligiblePositions.length <= skipped) return [];
    return allAiMessageIndices.slice(0, eligiblePositions[eligiblePositions.length - skipped]);
}

/**
 * 确认后 TOCTOU 复检的核心判定：只比较 runtime 真实表键与确认前快照。
 * 绝不允许模板兜底——展示回退（parseTableTemplateJson_ACU）不能成为执行资格。
 * runtime 缺失或表集合与快照不一致时返回 false，调用方必须 fail-closed 阻断。
 */
function runtimeSheetKeysMatchSnapshot_ACU(snapshotKeys: string[]): boolean {
    if (!Array.isArray(snapshotKeys) || snapshotKeys.length === 0) return false;
    const liveRuntimeTable = currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
        ? (currentJsonTableData_ACU as Record<string, any>)
        : null;
    if (!liveRuntimeTable) return false;
    const liveSheetKeys = Object.keys(liveRuntimeTable).filter(key => key.startsWith('sheet_')).sort();
    const normalizedSnapshotKeys = [...snapshotKeys].sort();
    if (liveSheetKeys.length !== normalizedSnapshotKeys.length) return false;
    const snapshotSet = new Set(normalizedSnapshotKeys);
    return liveSheetKeys.every(key => snapshotSet.has(key));
}

/**
 * chunk 成功提交后把快照重新对齐到 live runtime（task-owned change ≠ 外部修改）。
 *
 * 本任务自身的 merge-base / commit 会合法改写 currentJsonTableData_ACU 的 sheet 键集合
 * （历史 key 迁移、guide 结构注入），若后续 chunk 仍拿确认前快照复检，会把自己刚提交的
 * 结果当成外部修改而 fail-closed。这里在 chunk 提交完成的同步点重新冻结快照，使后续
 * 复检只覆盖 chunk 之间的异步窗口（loadAllChatMessages / boundary checkpoint）。
 * 目标表必须全部仍在 live runtime 中，否则说明任务已无法继续作用于既定目标，必须失败。
 */
function rebaselineManualUpdateSnapshotAfterTaskCommit_ACU(
    previousSnapshotKeys: readonly string[] | undefined,
    targetKeys: readonly string[],
    chunkIndex: number,
): { ok: true; sheetKeys: string[] } | { ok: false; error: string } {
    const liveRuntimeTable = currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
        ? (currentJsonTableData_ACU as Record<string, any>)
        : null;
    if (!liveRuntimeTable) {
        return { ok: false, error: `第 ${chunkIndex} 批提交后表格运行时缺失，无法继续后续批次。` };
    }
    const liveSheetKeys = Object.keys(liveRuntimeTable).filter(key => key.startsWith('sheet_')).sort();
    const liveSet = new Set(liveSheetKeys);
    const missingTargets = targetKeys.filter(key => !liveSet.has(key));
    if (missingTargets.length > 0) {
        return { ok: false, error: `第 ${chunkIndex} 批提交后表格运行时缺少本次目标表：${missingTargets.join('、')}，已停止后续批次。` };
    }
    const previousSet = new Set(previousSnapshotKeys || []);
    const added = liveSheetKeys.filter(key => !previousSet.has(key));
    const removed = [...previousSet].filter(key => !liveSet.has(key));
    if (added.length > 0 || removed.length > 0) {
        logDebug_ACU(`[Manual Update] 第 ${chunkIndex} 批提交后 runtime 表集合由本任务自身变更，已重新对齐快照：新增 [${added.join('、')}]，移除 [${removed.join('、')}]。`);
    }
    return { ok: true, sheetKeys: liveSheetKeys };
}

function createManualCatchUpRunId_ACU(): string {
    return `manual-catch-up-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function countCatchUpChunkBuckets_ACU(groups: ManualCatchUpPlan_ACU['waves'][number]['groups'], messageIndices: number[]): number {
    const bucketKeys = new Set<string>();
    groups.forEach(group => {
        const batchSize = Math.max(1, Math.trunc(Number(group.batchSize) || 1));
        for (let offset = 0, batchNumber = 1; offset < messageIndices.length; offset += batchSize, batchNumber += 1) {
            const batchIndices = messageIndices.slice(offset, offset + batchSize);
            const saveTargetIndex = batchIndices[batchIndices.length - 1];
            bucketKeys.add(`${saveTargetIndex}|${batchNumber}|${group.updateMode}`);
        }
    });
    return bucketKeys.size;
}

/**
 * 从聊天中的已提交事实生成 catch-up 计划，不调用 AI、不写入数据。
 * 调用方可用于确认展示；真正执行时必须重新规划，以吸收确认期间的提交变化。
 */
export async function prepareManualCatchUpPlan_ACU(targetKeys: string[]): Promise<ManualCatchUpPlanningResult_ACU> {
    if (!Array.isArray(targetKeys) || targetKeys.length === 0) {
        return { success: false, error: '未选择需要追平的表格。' };
    }

    await loadAllChatMessages_ACU();
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
        return { success: false, error: '聊天记录为空，无法执行追平。' };
    }

    // 追平资格只认 runtime 真实表，绝不允许用模板兜底：
    // runtime 若在此前被 purge 清空，目标集合必须为空，防止展示回退渗进执行资格判定。
    // 模板仅用于后续规划时解析表配置（name/updateConfig/preset），不能作为目标存在的依据。
    const templateData = parseTableTemplateJson_ACU({ stripSeedRows: true }) || {};
    const runtimeTableData = currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
        ? (currentJsonTableData_ACU as Record<string, any>)
        : null;
    const selectedSheetKeys = [...new Set(targetKeys.filter(key =>
        typeof key === 'string'
        && key.startsWith('sheet_')
        && Boolean(runtimeTableData?.[key])
    ))].sort();
    if (selectedSheetKeys.length === 0) {
        return { success: false, error: '未找到可追平的已选表格。' };
    }

    const effectiveAiMessageIndices = collectEffectiveAiMessageIndices_ACU(chat);
    const isolationKey = getCurrentIsolationKey_ACU();
    const progress: NewColumnProgress_ACU = {};
    const inputs = selectedSheetKeys.map(sheetKey => {
        const sheet = runtimeTableData?.[sheetKey] || templateData[sheetKey] || {};
        const history = resolveTableHistoryStateFromChat_ACU(chat, {
            sheetKey,
            isSummaryTable: isSummaryOrOutlineTable_ACU(String(sheet.name || '')),
            isolationKey,
            settings: settings_ACU,
        });
        if (history.newColumns) progress[sheetKey] = history.newColumns;
        const updateConfig = sheet.updateConfig || {};
        const groupId = Number.isFinite(updateConfig.groupId) ? Math.trunc(updateConfig.groupId) : -1;
        const preset = resolveTableApiPresetOverride_ACU(sheet.name) || String(settings_ACU.tableApiPreset || '').trim();
        return {
            sheetKey,
            lastCompletedAiFloor: history.lastCompletedAiFloor,
            groupId,
            // 追平的分批粒度跟手动面板的「每 N 层合并为一次填表」走，不读自动填表的 updateBatchSize。
            batchSize: resolveManualUpdateBatchSize_ACU(),
            requestOptions: preset ? { tableApiPreset: preset } : null,
            updateMode: 'manual_independent',
            executionKind: isSqliteMode() ? 'sql' as const : 'standard' as const,
        };
    });
    const eligible = (index: number) => !isNonFillAiFloor_ACU(chat[index]);
    const plan = planManualCatchUpWaves_ACU(effectiveAiMessageIndices, inputs, eligible);
    const ranges = inputs.flatMap(input => {
        const columns = progress[input.sheetKey];
        if (!columns) return [];
        return columns.filter(column => activeNewColumns_ACU([column], runtimeTableData![input.sheetKey], column.completedAiFloor + 1).length)
            .map(column => ({ ...input, lastCompletedAiFloor: column.completedAiFloor, endAiFloor: column.targetAiFloor }));
    });
    if (ranges.length) {
        const floors = new Map(effectiveAiMessageIndices.map((index, i) => [index, i + 1]));
        const additions = planManualCatchUpWaves_ACU(effectiveAiMessageIndices, ranges, eligible);
        for (const wave of additions.waves) {
            wave.newColumnBatch = { progress, floors: wave.messageIndices.map(index => floors.get(index)!) };
            wave.sheetKeys = [...new Set(wave.sheetKeys)];
            for (const group of wave.groups) group.sheetKeys = [...new Set(group.sheetKeys)];
        }
        plan.waves.unshift(...additions.waves);
    }
    return { success: true, plan };
}

/**
 * 追平预检（回放宽容、写入严格）：检测多根、零根有帧、兼容宽容只读、临时补锚与回放异常。
 *
 * 这里只检测不修复；若未通过，由 orchestrateManualCatchUp_ACU 在任何 AI 调用前执行最多一次就地修复。
 * chat 非 V2 或无帧时直接放行。
 */
async function ensureStrictlyReplayableHistoryForCatchUp_ACU(
    plan: ManualCatchUpPlan_ACU,
    isolationKey: string,
): Promise<{ ok: true } | { ok: false; error: string; skipRecovery?: boolean }> {
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) return { ok: true };
    const plannedIndices = [...new Set(plan.waves.flatMap(wave => wave.messageIndices))]
        .filter((index): index is number => Number.isInteger(index) && index >= 0 && index < chat.length)
        .sort((left, right) => left - right);
    const selectedSheetKeys = [...new Set(plan.waves.flatMap(wave => wave.sheetKeys))].sort();
    if (plannedIndices.length === 0 || selectedSheetKeys.length === 0) return { ok: true };

    // 复核项 6：多完整存档点时，只有追平目标早于最后一个完整存档点才受阻需要收敛；
    // 目标在最后一个完整存档点之后时保留原有分段回放检查，不改写历史。
    const chatFullRoots = collectV2FullCheckpointIndices_ACU(chat, isolationKey);
    if (chatFullRoots.length >= 2 && plannedIndices[0] < chatFullRoots[chatFullRoots.length - 1]) {
        const multiRootError = assertSingleActiveFullCheckpointV2_ACU(chat, isolationKey, 'orchestrateManualCatchUp:strict_history');
        if (multiRootError) {
            return { ok: false, error: multiRootError };
        }
    }
    // 零根畸形帧（容器/logEntries/checkpoint 结构损坏且无完整存档点）：转入受阻选择流程，不得静默放行。
    const hasCheckpoint = hasAnyV2Checkpoint_ACU(chat, isolationKey);
    if (!hasCheckpoint && hasMalformedV2FrameInChat_ACU(chat, isolationKey)) {
        return {
            ok: false,
            error: '追平前检测到结构损坏的零根 V2 历史记录且缺少检查点锚点，无法直接写入。',
        };
    }
    // 零根且非正常模板降级空壳（基线原本就会失败）但留有旧备份时，转入受阻选择流程提供出路；
    // 已有模板空根（hasCheckpoint=true）或正常模板降级空壳在基线本就能继续追平，不再因旧备份多弹三选一。
    if (!hasCheckpoint
        && hasAnyBlockingRecoveryBackup_ACU(chat, isolationKey)
        && !isDemotedTemplateOnlyEmptyShellChatV2_ACU(chat, isolationKey, {
            enabled: Boolean(settings_ACU?.dataIsolationEnabled),
            code: String(settings_ACU?.dataIsolationCode || ''),
        })) {
        const backupEligibility = evaluateRecoveryBackupRestoreEligibility_ACU(chat, isolationKey);
        if (backupEligibility.hasAnyBackupEvidence && backupEligibility.blockedReasonCode !== 'existing_active_base') {
            return {
                ok: false,
                error: '追平前检测到当前聊天无完整存档点且留有旧备份，需由用户选择处理方式。',
            };
        }
    }
    // 复核项 3：与 persist / table-service 共用唯一判定 isDemotedTemplateOnlyEmptyShellChatV2_ACU：
    // - 严格来自 demoted_template_only_root 的干净空壳聊天：按新聊天建立 init 存档点，放行追平；
    // - 存在无锚点实质回放内容：走就地恢复流程（从旧备份还原等会按规则弹窗）；
    // - 其他来源空壳（如手动重填清理遗留）：落盘会被拒绝，调用 AI 前停止且不弹旧备份还原。
    const hasFrames = chat.some(message => message && !message.is_user && isV2TagData_ACU(readIsolatedTagData_ACU(message, isolationKey)));
    if (hasFrames && !hasCheckpoint) {
        if (isDemotedTemplateOnlyEmptyShellChatV2_ACU(chat, isolationKey, {
            enabled: Boolean(settings_ACU?.dataIsolationEnabled),
            code: String(settings_ACU?.dataIsolationCode || ''),
        })) {
            // 放行：首次追平写入将经 table-service + persist 建立唯一 init 完整存档点。
        } else if (hasUnanchoredReplayArtifactsForChatV2_ACU(chat, isolationKey)) {
            return {
                ok: false,
                error: '追平前检测到当前聊天存在无锚点的实质 V2 历史记录且缺少检查点锚点，无法直接写入。',
            };
        } else {
            return {
                ok: false,
                skipRecovery: true,
                error: '当前聊天仅保留无锚点的空 V2 历史帧（非正常模板降级空壳），直接追平在落盘阶段会被拒绝隐式建立基线；已停止本次追平且未调用 AI、未改动原记录。请先执行手动重填或先到「数据管理」页导出原始数据帧备份后再排查。',
            };
        }
    }

    // 按每个 wave 实际计划的 (messageIndices, sheetKeys) 构造「仅裁剪不可读坏日志」的只读候选聊天，
    // 保留所有能读出的手动增、删、改记录，同时越过目标表在待填楼层里读不出的坏日志（K3B 2c1-2c4 不退化）。
    let candidate = chat;
    for (const wave of plan.waves) {
        const waveIndices = wave.messageIndices
            .filter((index): index is number => Number.isInteger(index) && index >= 0 && index < chat.length);
        const waveSheetKeys = [...new Set(wave.sheetKeys)].sort();
        if (waveIndices.length === 0 || waveSheetKeys.length === 0) continue;
        candidate = await buildUnreadableOnlyPurgedCandidateChat_ACU(candidate, isolationKey, waveIndices, waveSheetKeys);
    }
    // 仅当 per-wave candidate 确实裁掉了原始帧/日志，且未裁剪原聊天本身回放抛错（确有无法读出的坏记录）时，
    // 才按基线实测边界拦截注定失败的形态；原聊天本身能读出的健康聊天直接跳过，走下方原有分段回放，不建档、不弹窗：
    // - SQLite 运行时未就绪或不属于当前聊天（如冷加载 2c1 / 切聊 2c4）：回放未裁剪原聊天抛错，拦入选择流程；
    // - 原生模式，或 SQLite 运行时已就绪且属于当前聊天：模拟首个实际落盘 bucket 裁剪后回放；若仍抛错，首个 bucket 写前探针必拒绝；
    // - SQLite 运行时就绪且首个 bucket 裁掉了坏日志时，以 detached SQLite 同源存储规范化并按 row_id 对齐核对内存与裁剪基线：
    //   * 坏记录在损坏前已进入 SQLite 内存（2c2）：内存与裁剪基线不等，拦入选择流程；
    //   * 加载后才出现坏记录（2c3）：内存与裁剪基线一致，放行不弹窗。
    if (hasCheckpoint && candidate !== chat) {
        let originalChatHasReplayError = false;
        try {
            await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                updateRuntimeState: false,
                backgroundFixation: 'skip',
            });
        } catch {
            originalChatHasReplayError = true;
        }
        if (originalChatHasReplayError) {
            const sqliteMode = isSqliteMode();
            const sqliteRuntimeReadyForCurrentChat = sqliteMode
                && Object.prototype.hasOwnProperty.call(storageStrategyModule_ACU, 'isSqliteRuntimeReadyForCurrentChat_ACU')
                && typeof storageStrategyModule_ACU.isSqliteRuntimeReadyForCurrentChat_ACU === 'function'
                && storageStrategyModule_ACU.isSqliteRuntimeReadyForCurrentChat_ACU(chat, isolationKey);
            let preWriteProbeChat = chat;
            const firstBucketSheetKeys = new Set<string>();
            if (!sqliteMode || sqliteRuntimeReadyForCurrentChat) {
                const firstWave = plan.waves.find(wave => wave.messageIndices.length > 0 && wave.groups.length > 0);
                if (firstWave) {
                    const validWaveIndices = firstWave.messageIndices
                        .filter((index): index is number => Number.isInteger(index) && index >= 0 && index < chat.length);
                    let minSaveTargetIndex = Number.POSITIVE_INFINITY;
                    const firstSlices: Array<{ indices: number[]; sheetKeys: string[]; saveTargetIndex: number }> = [];
                    for (const group of firstWave.groups) {
                        const batchSize = Math.max(1, Number(group.batchSize) || Number(settings_ACU.updateBatchSize) || 2);
                        const slice = validWaveIndices.slice(0, batchSize);
                        if (slice.length === 0 || group.sheetKeys.length === 0) continue;
                        const saveTargetIndex = slice[slice.length - 1];
                        if (saveTargetIndex < minSaveTargetIndex) minSaveTargetIndex = saveTargetIndex;
                        firstSlices.push({ indices: slice, sheetKeys: group.sheetKeys, saveTargetIndex });
                    }
                    for (const slice of firstSlices) {
                        if (slice.saveTargetIndex !== minSaveTargetIndex) continue;
                        for (const sheetKey of slice.sheetKeys) firstBucketSheetKeys.add(sheetKey);
                        preWriteProbeChat = await buildUnreadableOnlyPurgedCandidateChat_ACU(
                            preWriteProbeChat,
                            isolationKey,
                            slice.indices,
                            slice.sheetKeys,
                        );
                    }
                }
            }
            let probeReplay;
            try {
                probeReplay = await loadTableStateFromFramesV2Detailed_ACU(preWriteProbeChat, isolationKey, {
                    updateRuntimeState: false,
                    backgroundFixation: 'skip',
                });
            } catch (error) {
                return {
                    ok: false,
                    error: `追平前检测到聊天历史存在无法读出的损坏记录：${error instanceof Error ? error.message : String(error)}`,
                };
            }
            if (sqliteMode && sqliteRuntimeReadyForCurrentChat && preWriteProbeChat !== chat) {
                const activeProvider = Object.prototype.hasOwnProperty.call(storageStrategyModule_ACU, 'getActiveStorageProvider')
                    && typeof storageStrategyModule_ACU.getActiveStorageProvider === 'function'
                    ? storageStrategyModule_ACU.getActiveStorageProvider()
                    : null;
                const liveRuntimeData = activeProvider?.mode === 'sqlite' && activeProvider.isReady()
                    ? activeProvider.getCurrentData()
                    : null;
                const probeData = probeReplay?.data as TableDataObject_ACU | undefined;
                const keysToVerify = firstBucketSheetKeys.size > 0
                    ? [...firstBucketSheetKeys]
                    : [...new Set(plan.waves.flatMap(w => w.sheetKeys))];
                let normalizedProbeData: TableDataObject_ACU | null = null;
                if (probeData) {
                    const detached = createDetachedSqlTableService_ACU();
                    try {
                        const loaded = await detached.loadFromData(probeData);
                        if (!loaded.error && detached.isReady()) {
                            normalizedProbeData = detached.getCurrentData();
                        }
                    } catch {
                        normalizedProbeData = null;
                    } finally {
                        detached.dispose();
                    }
                }
                const areSqliteContentsAlignedByRowId = (liveContent: unknown, probeContent: unknown): boolean => {
                    if (!Array.isArray(liveContent) || !Array.isArray(probeContent)) return false;
                    if (liveContent.length !== probeContent.length) return false;
                    if (liveContent.length === 0) return true;
                    if (JSON.stringify(liveContent[0]) !== JSON.stringify(probeContent[0])) return false;
                    const toRowMap = (rows: unknown[]): Map<string, string> | null => {
                        const map = new Map<string, string>();
                        for (let i = 1; i < rows.length; i += 1) {
                            const row = rows[i];
                            if (!Array.isArray(row)) return null;
                            const rowId = String(row[0] ?? '').trim();
                            if (!rowId || map.has(rowId)) return null;
                            map.set(rowId, JSON.stringify(row));
                        }
                        return map;
                    };
                    const liveMap = toRowMap(liveContent);
                    const probeMap = toRowMap(probeContent);
                    if (!liveMap || !probeMap || liveMap.size !== probeMap.size) return false;
                    for (const [rowId, liveRowJson] of liveMap) {
                        if (probeMap.get(rowId) !== liveRowJson) return false;
                    }
                    return true;
                };
                const divergedKeys = !liveRuntimeData || !normalizedProbeData
                    ? keysToVerify
                    : keysToVerify.filter(sheetKey => !areSqliteContentsAlignedByRowId(
                        (liveRuntimeData as Record<string, any>)[sheetKey]?.content,
                        (normalizedProbeData as Record<string, any>)[sheetKey]?.content,
                    ));
                if (divergedKeys.length > 0) {
                    return {
                        ok: false,
                        error: `追平前检测到 SQLite 内存运行时与可回放历史不一致（${divergedKeys.join('、')}），待覆盖楼层的损坏记录已进入当前运行时，需由用户选择处理方式。`,
                    };
                }
            }
        }
    }

    const roots = collectV2FullCheckpointIndices_ACU(candidate, isolationKey);
    if (roots.length === 0) return { ok: true };
    const precedingRoots = roots.filter(index => index <= plannedIndices[0]);
    const startRoot = precedingRoots.length > 0 ? precedingRoots[precedingRoots.length - 1] : roots[0];
    const startRootOffset = roots.indexOf(startRoot);

    for (let rootOffset = startRootOffset; rootOffset < roots.length; rootOffset += 1) {
        const rootIndex = roots[rootOffset];
        const nextRootIndex = roots[rootOffset + 1];
        const maxMessageIndex = nextRootIndex === undefined ? undefined : nextRootIndex - 1;
        const label = nextRootIndex === undefined
            ? `full checkpoint ${rootIndex} 至聊天末尾`
            : `full checkpoint ${rootIndex} 至 ${maxMessageIndex}`;
        let replay;
        try {
            replay = await loadTableStateFromFramesV2Detailed_ACU(candidate, isolationKey, {
                updateRuntimeState: false,
                backgroundFixation: 'skip',
                ...(Number.isInteger(maxMessageIndex) ? { maxMessageIndex } : {}),
            });
        } catch (error) {
            return {
                ok: false,
                error: `追平前无法回放聊天历史（${label}）：${error instanceof Error ? error.message : String(error)}`,
            };
        }
        if (replay?.baseKind === 'compat_tolerant_replay') {
            return {
                ok: false,
                error: `追平前检测到聊天历史（${label}）仅可经兼容宽容回放读出（严格回放失败：${replay.legacyToleranceDiagnosis?.strictError || '未知错误'}），不能继续写入。`,
            };
        }
        if (replay?.requiresCheckpointConvergence || replay?.compatibilityRepairs?.length) {
            const affected = [...new Set((replay.compatibilityRepairs || []).map(item => item.sheetKey))];
            return {
                ok: false,
                error: `追平前检测到聊天历史（${label}）仍依赖兼容补锚（${affected.join('、') || '未知 Sheet'}），不能继续写入。`,
            };
        }
    }
    return { ok: true };
}

function catchUpPlanMatchesConfirmedScope_ACU(
    expectedPlan: Pick<ManualCatchUpPlan_ACU, 'targetMessageIndex' | 'targetAiFloor' | 'waves'>,
    actualPlan: Pick<ManualCatchUpPlan_ACU, 'targetMessageIndex' | 'targetAiFloor' | 'waves'>,
): boolean {
    if (expectedPlan.targetMessageIndex !== actualPlan.targetMessageIndex) return false;
    if (expectedPlan.targetAiFloor !== actualPlan.targetAiFloor) return false;
    const buildSheetFloorMap = (waves: ManualCatchUpPlan_ACU['waves']) => {
        const map = new Map<string, Set<number>>();
        for (const wave of waves) {
            for (const sheetKey of wave.sheetKeys) {
                let set = map.get(sheetKey);
                if (!set) {
                    set = new Set<number>();
                    map.set(sheetKey, set);
                }
                for (const idx of wave.messageIndices) set.add(idx);
            }
        }
        return map;
    };
    const expectedMap = buildSheetFloorMap(expectedPlan.waves);
    const actualMap = buildSheetFloorMap(actualPlan.waves);
    if (expectedMap.size !== actualMap.size) return false;
    for (const [sheetKey, expectedIndices] of expectedMap) {
        const actualIndices = actualMap.get(sheetKey);
        if (!actualIndices || actualIndices.size !== expectedIndices.size) return false;
        for (const idx of expectedIndices) {
            if (!actualIndices.has(idx)) return false;
        }
    }
    return true;
}

function formatCatchUpRecoveryNoPlanError_ACU(
    summary: V2RecoverySummary_ACU | null,
    fallbackError: string,
    recheckFailed = false,
): string {
    const runtimeData = currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
        ? (currentJsonTableData_ACU as Record<string, any>)
        : null;
    const sheetKeys = [...new Set((summary?.affectedSheetKeys || []).filter(Boolean))];
    const tableLabels = sheetKeys.map(key => {
        const name = String(runtimeData?.[key]?.name || '').trim();
        return name ? `「${name}」（${key}）` : key;
    });
    const chat = getChatArray_ACU();
    let floorLabel = '';
    if (typeof summary?.sourceMessageIndex === 'number' && Number.isInteger(summary.sourceMessageIndex) && summary.sourceMessageIndex >= 0) {
        let aiFloor = 0;
        if (Array.isArray(chat) && summary.sourceMessageIndex < chat.length) {
            for (let i = 0; i <= summary.sourceMessageIndex; i += 1) {
                if (chat[i] && !chat[i].is_user) aiFloor += 1;
            }
        }
        floorLabel = aiFloor > 0
            ? `第 ${aiFloor} AI楼层（消息 #${summary.sourceMessageIndex}）`
            : `消息 #${summary.sourceMessageIndex}`;
    }
    const reason = recheckFailed
        ? fallbackError
        : (summary?.message || fallbackError || '历史记录结构异常，无法生成安全修复计划');
    const prefix = recheckFailed
        ? '已完成一次历史修复，但追平前重新检查仍未通过（不再重复修复）'
        : '追平前检测到历史无法安全写入且无可用修复计划，已停止且未改动原记录';
    const segments = [
        tableLabels.length > 0 ? `表：${tableLabels.join('、')}` : '',
        floorLabel ? `楼层：${floorLabel}` : '',
        `原因：${reason}`,
    ].filter(Boolean);
    return `${prefix}：${segments.join('；')}。请先到「数据管理」页点击「导出原始数据帧备份」保留现场后再排查。`;
}

/**
 * 按聊天中已提交的 scheduleSummary/事件事实规划并执行所选表的后缀追平。
 * 不扫描或声称修复历史内部空洞；一期只处理每表连续前沿后的缺口。
 */
export async function orchestrateManualCatchUp_ACU(
    targetKeys: string[],
    refreshData: () => Promise<{ degraded?: boolean } | void>,
    options: {
        abortController?: AbortController;
        onProgress?: (event: CardUpdateProgressEvent) => void;
        /**
         * UI 确认前的 runtime 表键快照（可选）。
         * 提供时，orchestrator 在内部规划完成、任何 AI 调用或持久化写入之前
         * 重新校验当前 runtime 与快照的一致性；若 runtime 在确认期间被 purge
         * 或表集合变化，直接 fail-closed 阻断，防止展示回退/陈旧目标继续执行。
         */
        executionSnapshot?: { sheetKeys: string[] };
        /**
         * 用户确认过的追平计划快照（可选）。就地修复重新规划后与该快照核对，
         * 表集合或追平范围变化时停止并请用户重新确认，不得静默扩大范围。
         */
        confirmedPlan?: Pick<ManualCatchUpPlan_ACU, 'targetMessageIndex' | 'targetAiFloor' | 'waves'>;
        /**
         * 需确认或从旧备份还原时的就地确认回调（由 UI 层注入，service 层不直接依赖弹窗）。
         */
        confirmV2Recovery?: (summary: V2RecoverySummary_ACU) => Promise<boolean>;
        /**
         * 自动建档受阻或表格为空只剩旧备份时的统一选择回调（由 UI 层注入，service 层不直接依赖弹窗）。
         */
        resolveUnreadableRecoveryChoice?: (request: ManualV2UnreadableChoiceRequest_ACU) => Promise<ManualV2UnreadableChoiceResult_ACU>;
    } = {},
): Promise<ManualUpdateResult> {
    if (isAutoUpdatingCard_ACU) {
        return { success: false, error: '数据库更新正在进行中，请稍候。' };
    }
    if (!coreApisAreReady_ACU) {
        return { success: false, error: 'API未就绪。' };
    }
    const initialScope = captureChatOperationScope_ACU();
    const rewriteState: V2HistoryRewriteState_ACU = createV2HistoryRewriteState_ACU();
    const isCatchUpAborted = (): boolean => options.abortController?.signal?.aborted === true;
    const finalizeCatchUpResult = (result: ManualUpdateResult): ManualUpdateResult => {
        if (result.success || result.cancelled || !rewriteState.rewriteUsed) {
            return result;
        }
        return {
            ...result,
            error: decoratePostRewriteFailureError_ACU(rewriteState, result.error || '手动追平未完成。', '手动追平'),
        };
    };
    const isInitialScopeCurrent = (): boolean => chatOperationScopeMatches_ACU(initialScope);
    const resolveArchiveRuntimeTableData = () => (
        currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object' && !Array.isArray(currentJsonTableData_ACU)
            ? (currentJsonTableData_ACU as any)
            : ({ mate: { type: 'chatSheets', version: 1 } } as any)
    );
    let skippedPreBoundaryFloors: SkippedPreBoundaryFloorInfo_ACU[] = [];
    const archiveSuccessFields = () => {
        const skippedNotice = formatSkippedPreBoundaryNotice_ACU(skippedPreBoundaryFloors);
        const archiveNotice = rewriteState.unreadableNotice;
        const combinedNotice = [archiveNotice, skippedNotice].filter(Boolean).join('；') || undefined;
        return {
            ...(combinedNotice ? { currentTableArchiveNotice: combinedNotice } : {}),
            ...(archiveNotice && rewriteState.unreadableOldRecordCount !== undefined ? { unreadableOldRecordCount: rewriteState.unreadableOldRecordCount } : {}),
            ...(skippedPreBoundaryFloors.length > 0 ? {
                skippedPreBoundaryFloors: skippedPreBoundaryFloors.map(item => ({
                    ...item,
                    skippedAiFloors: [...item.skippedAiFloors],
                })),
            } : {}),
            ...(skippedNotice ? { skippedPreBoundaryNotice: skippedNotice } : {}),
        };
    };
    const buildScopeSwitchedBlockedResult = (currentPlan: ManualCatchUpPlan_ACU | undefined, committedToOriginalChat: boolean): ManualUpdateResult => ({
        success: false,
        outcome: 'blocked',
        error: !committedToOriginalChat
            ? '追平期间已切换聊天，已取消历史修复与追平，原记录未改动。'
            : rewriteState.rewriteUsed
                ? (rewriteState.rewriteKind === 'current_table_archive' || rewriteState.rewriteKind === 'selective_table_archive'
                    ? '原聊天的新存档已保存并留有备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。'
                    : rewriteState.rewriteKind === 'blank_start_reset'
                        ? '原聊天已回到空白起点并留有原备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。'
                        : rewriteState.rewriteKind === 'backup_restore'
                            ? '原聊天的旧备份还原已保存并留有原备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。'
                            : '原聊天的历史修复已保存并留有备份，但期间已切换聊天，已停止本次追平（未写入当前聊天）。')
                : '原聊天的历史修复已保存，但期间已切换聊天，已停止本次追平（未写入当前聊天）。',
        ...(currentPlan ? { catchUpPlan: currentPlan } : {}),
        committedBucketCount: 0,
        dataCommitted: false,
        replayVerified: false,
        terminalProgressSaved: false,
        diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
    });
    const runManualCatchUpBody = async (): Promise<ManualUpdateResult> => {

    // 追平规划前必须先完成 legacy→V2 迁移：迁移会按 skipUpdateFloors 在后方楼层创建
    // migration full checkpoint。若等到 chunk 执行时才迁移，第一 bucket 的目标楼层早于
    // 新锚点，persist 会以 target < latestFullCheckpoint fail-fast 拒绝，用户已经白白
    // 支付了一次 AI 调用。迁移成功后必须重载存储运行时与聊天，再重新规划与重新预检。
    const migration = await ensureLegacyStorageMigratedBeforeWrite_ACU('orchestrateManualCatchUp:preplan', { pinPristineIdentity: true });
    if (!isInitialScopeCurrent()) {
        return buildScopeSwitchedBlockedResult(undefined, Boolean(migration?.migrated || migration?.identityPinned));
    }
    if (!migration.success) {
        return {
            success: false,
            error: migration.error || '旧存储迁移失败，已阻止手动追平。',
            committedBucketCount: 0,
            dataCommitted: false,
            replayVerified: false,
            terminalProgressSaved: false,
            diagnosticCode: 'catch_up_migration_failed',
        };
    }
    if (migration.migrated || migration.identityPinned) {
        // 迁移改写聊天持久化拓扑：内存 runtime、模板与聊天数组都必须基于新状态重建，
        // 否则规划会建立在迁移前的陈旧快照上。
        const reloadResult = await reloadStorageProvider();
        if (!isInitialScopeCurrent()) {
            return buildScopeSwitchedBlockedResult(undefined, true);
        }
        if (!reloadResult?.ok) {
            return {
                success: false,
                error: reloadResult?.error || reloadResult?.failureCode || '迁移后存储运行时重载失败，已阻止手动追平。',
                committedBucketCount: 0,
                dataCommitted: false,
                replayVerified: false,
                terminalProgressSaved: false,
                diagnosticCode: 'catch_up_migration_reload_failed',
            };
        }
        logDebug_ACU('[手动追平] 已前置完成 legacy→V2 迁移并重载运行时，重新规划追平计划。');
    }

    const planningResult = await prepareManualCatchUpPlan_ACU(targetKeys);
    if (!isInitialScopeCurrent()) {
        return buildScopeSwitchedBlockedResult(planningResult?.plan, false);
    }
    if (!planningResult.success || !planningResult.plan) {
        return { success: false, error: planningResult.error || '无法生成手动追平计划。' };
    }
    const columnWaves = planningResult.plan.waves.filter(wave => wave.newColumnBatch);
    const normalPlan = (input: ManualCatchUpPlan_ACU) => columnWaves.length
        ? { ...input, waves: input.waves.filter(wave => !wave.newColumnBatch) } : input;
    let plan = normalPlan(planningResult.plan);
    let selectedSheetKeys = [...new Set(plan.waves.flatMap(wave => wave.sheetKeys))].sort();
    const confirmedBaselinePlan = options.confirmedPlan && columnWaves.length
        ? { ...options.confirmedPlan, waves: options.confirmedPlan.waves.filter(w => !w.newColumnBatch) }
        : options.confirmedPlan ?? plan;

    // 确认后 TOCTOU 复检（service 层最终准入）：
    // UI 层在调用前已复检一次，但 orchestrator 内部跨越了 loadAllChatMessages/reloadStorage
    // 等多个异步边界，runtime 可能在此间被 purge 或表集合变化。这里在内部规划完成、
    // 任何锚点预检/写 bridge/AI 调用之前再次核对当前 runtime 与确认前快照。
    // 只比较 runtime 真实表键，绝不允许模板兜底：展示回退不能成为执行资格。
    // 契约：executionSnapshot 未提供（undefined）→ legacy 不启用保护；
    // 显式提供（即使 sheetKeys 为空/非法）→ 必须 fail-closed，禁止静默降级。
    const executionSnapshot = options.executionSnapshot?.sheetKeys;
    if (options.executionSnapshot !== undefined) {
        if (!runtimeSheetKeysMatchSnapshot_ACU(executionSnapshot)) {
            logWarn_ACU('[手动追平] runtime 表集合在确认期间变化，已阻止执行（快照未匹配）。');
            return {
                success: false,
                outcome: 'blocked',
                error: '表格运行时在确认期间发生变化，已取消追平，请重新确认目标。',
                catchUpPlan: plan,
                committedBucketCount: 0,
                dataCommitted: false,
                replayVerified: false,
                terminalProgressSaved: false,
                diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
            };
        }
    }

    const maxConcurrentGroups = Math.max(1, Math.trunc(Number(settings_ACU.maxConcurrentGroups) || 1));
    function* groupChunks(groups: ManualCatchUpPlan_ACU['waves'][number]['groups']) {
        for (let start = 0; start < groups.length; start += maxConcurrentGroups) {
            yield groups.slice(start, start + maxConcurrentGroups);
        }
    }
    let columnCommits = 0;
    if (columnWaves.length) {
        _set_isAutoUpdatingCard_ACU(true);
        try {
            for (const wave of columnWaves) {
                for (const chunk of groupChunks(wave.groups)) {
                    if (!isInitialScopeCurrent()) return buildScopeSwitchedBlockedResult(planningResult.plan, columnCommits > 0);
                    const groups = chunk.map(group => ({
                        ...group, indices: wave.messageIndices, newColumnBatch: wave.newColumnBatch,
                    }));
                    const result = await processGroupedRuntimeChunk_ACU(groups, 'manual_independent', {
                        abortController: options.abortController, respectGlobalStop: false, manualCatchUpRun: true,
                        syncAfterCommit: false, onProgress: options.onProgress,
                    });
                    columnCommits += result.committedBucketCount;
                    if (!result.success) {
                        if (columnCommits && isInitialScopeCurrent()) await refreshData();
                        return { success: false, error: result.error, outcome: result.aborted ? 'stopped' : 'blocked',
                            committedBucketCount: columnCommits, dataCommitted: columnCommits > 0, catchUpPlan: planningResult.plan };
                    }
                }
            }
            if (!isInitialScopeCurrent()) return buildScopeSwitchedBlockedResult(planningResult.plan, columnCommits > 0);
            if (!plan.waves.length) {
                await refreshData();
                return { success: true, outcome: 'complete', committedBucketCount: columnCommits,
                    dataCommitted: columnCommits > 0, catchUpPlan: planningResult.plan };
            }
        } finally {
            _set_isAutoUpdatingCard_ACU(false);
        }
    }
    if (plan.waves.length === 0) {
        return {
            success: true,
            outcome: 'no_work',
            catchUpPlan: plan,
            committedBucketCount: 0,
            dataCommitted: false,
            replayVerified: true,
            terminalProgressSaved: false,
        };
    }

    // runId 必须在 preflight 之前创建：staging run 与 bucket 提交共用同一个 runId，
    // 保证 run-scoped 隔离（staging 只认本 run 授权的目标表）。
    const runId = createManualCatchUpRunId_ACU();
    // 跨 full checkpoint staging run 状态：冻结 scope 后在 bucket 循环内累积 staging
    // overlay，到达原 full 边界原子汇合。不能依赖全局状态——必须在 run 内显式跟踪。
    let boundaryPlan: TableFillBoundaryStagingPlan_ACU | null = null;
    let stagingRun: TableFillStagingRunContext_ACU | null = null;
    let stagingSession: TableFillStagingSession_ACU | null = null;
    let pendingPreBoundaryStagingSetup: {
        originalFullIndex: number;
        isolationKey: string;
        firstPreIndexBySheetKey: Record<string, number>;
        templateFingerprint: string;
    } | null = null;
    let boundaryCommitted = false;

    // 旧版“删除全部数据”会将 header-only reset checkpoint 留在原先较晚楼层。
    // 在任何 AI 调用之前修复可证明安全的布局；无法证明安全则阻断，而不是让 bucket
    // 伪提交后由 terminal progress-only 写入兜底报错。
    let preflightTargetIndex = plan.waves[0]?.messageIndices[0] ?? plan.targetMessageIndex;
    if (preflightTargetIndex !== null && preflightTargetIndex !== undefined) {
        // 历史不可严格回放或存在多根/零根异常时，在任何 AI 调用之前尝试最多一次就地修复：
        // 免确认计划自动修复；需确认或从旧备份还原由调用方传入的 confirmV2Recovery 弹窗确认；
        // 修复后重载运行时、重新规划并核对 executionSnapshot 与已确认范围，再复检一次。
        const strictHistory = await ensureStrictlyReplayableHistoryForCatchUp_ACU(plan, getCurrentIsolationKey_ACU());
        if (!isInitialScopeCurrent()) {
            return buildScopeSwitchedBlockedResult(plan, false);
        }
        if (strictHistory.ok === false) {
            if (strictHistory.skipRecovery) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: strictHistory.error,
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'anchor_preflight_blocked',
                };
            }
            const recoveryIsolationKey = initialScope.isolationKey;
            if (isCatchUpAborted()) {
                return {
                    success: false,
                    outcome: 'stopped',
                    error: '追平已停止，未改动数据。',
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                };
            }
            const invokeCatchUpChoiceCallback = async (
                fallbackErrorText: string,
            ): Promise<{ proceed: true } | { proceed: false; result: ManualUpdateResult }> => {
                if (!options.resolveUnreadableRecoveryChoice) {
                    return {
                        proceed: false,
                        result: {
                            success: false,
                            outcome: 'blocked',
                            error: fallbackErrorText,
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: 'replay_requires_checkpoint_convergence',
                        },
                    };
                }
                if (isCatchUpAborted()) {
                    return {
                        proceed: false,
                        result: {
                            success: false,
                            outcome: 'stopped',
                            error: '追平已停止，未改动数据。',
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                        },
                    };
                }
                const choiceResult = await options.resolveUnreadableRecoveryChoice({
                    actionText: '手动追平',
                    isolationKey: recoveryIsolationKey,
                    scopeBefore: initialScope,
                    rewriteState,
                    runtimeTableData: resolveArchiveRuntimeTableData(),
                });
                if (!isInitialScopeCurrent()) {
                    return {
                        proceed: false,
                        result: buildScopeSwitchedBlockedResult(
                            plan,
                            rewriteState.rewriteUsed
                            || choiceResult.status === 'committed'
                            || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat),
                        ),
                    };
                }
                if (choiceResult.status === 'committed') {
                    if (isCatchUpAborted()) {
                        return {
                            proceed: false,
                            result: {
                                success: false,
                                outcome: 'stopped',
                                error: decoratePostRewriteFailureError_ACU(rewriteState, '追平已停止。', '手动追平'),
                                catchUpPlan: plan,
                                committedBucketCount: 0,
                                dataCommitted: false,
                                replayVerified: false,
                                terminalProgressSaved: false,
                            },
                        };
                    }
                    return { proceed: true };
                }
                if (choiceResult.status === 'cancelled') {
                    return {
                        proceed: false,
                        result: {
                            success: false,
                            outcome: 'blocked',
                            cancelled: true,
                            error: '已取消，未改动数据。',
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: 'replay_requires_checkpoint_convergence',
                        },
                    };
                }
                if (choiceResult.status === 'stopped') {
                    if ((choiceResult.outcome === 'aborted' || isCatchUpAborted()) && !choiceResult.committedToOriginalChat) {
                        return {
                            proceed: false,
                            result: {
                                success: false,
                                outcome: 'stopped',
                                error: '追平已停止，未改动数据。',
                                catchUpPlan: plan,
                                committedBucketCount: 0,
                                dataCommitted: false,
                                replayVerified: false,
                                terminalProgressSaved: false,
                            },
                        };
                    }
                    return {
                        proceed: false,
                        result: {
                            success: false,
                            outcome: 'blocked',
                            error: choiceResult.error,
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: 'replay_requires_checkpoint_convergence',
                        },
                    };
                }
                return {
                    proceed: false,
                    result: {
                        success: false,
                        outcome: 'blocked',
                        error: fallbackErrorText,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        replayVerified: false,
                        terminalProgressSaved: false,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    },
                };
            };
            let summary: V2RecoverySummary_ACU | null = null;
            let prepareErrorText: string | undefined;
            try {
                summary = await prepareV2Recovery_ACU({ chat: getChatArray_ACU(), isolationKey: recoveryIsolationKey });
            } catch (error) {
                if (!isInitialScopeCurrent()) {
                    return buildScopeSwitchedBlockedResult(plan, false);
                }
                prepareErrorText = error instanceof Error ? error.message : String(error || strictHistory.error);
            }
            if (!isInitialScopeCurrent()) {
                return buildScopeSwitchedBlockedResult(plan, false);
            }
            if (isCatchUpAborted()) {
                return {
                    success: false,
                    outcome: 'stopped',
                    error: '追平已停止，未改动数据。',
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                };
            }
            const hasRecoverablePlan = Boolean(
                prepareErrorText === undefined
                && summary
                && summary.planId
                && summary.status.startsWith('recoverable_'),
            );
            if (hasRecoverablePlan && summary && summary.planId) {
                // 只剩旧备份且接入了统一选择回调：走三选一（还原旧备份 / 全部从空白开始 / 取消），不抢先走二选一 confirmV2Recovery。
                if (summary.status === 'recoverable_from_recovery_backup' && options.resolveUnreadableRecoveryChoice) {
                    const choiceOutcome = await invokeCatchUpChoiceCallback(
                        `追平前检测到当前表格为空且留有旧备份（${summary.message}），当前未完成选择，已停止且未改动原记录。`,
                    );
                    if (choiceOutcome.proceed === false) {
                        return choiceOutcome.result;
                    }
                } else {
                    const needsConfirmation = requiresUserConfirmationForInPlaceV2Recovery_ACU(summary);
                    if (needsConfirmation) {
                        if (!options.confirmV2Recovery) {
                            return {
                                success: false,
                                outcome: 'blocked',
                                error: `追平前历史需要人工确认后才能修复（${summary.message}），当前未获得确认，已停止且未改动原记录。`,
                                catchUpPlan: plan,
                                committedBucketCount: 0,
                                dataCommitted: false,
                                replayVerified: false,
                                terminalProgressSaved: false,
                                diagnosticCode: 'replay_requires_checkpoint_convergence',
                            };
                        }
                        const confirmed = await options.confirmV2Recovery(summary);
                        if (!isInitialScopeCurrent()) {
                            return buildScopeSwitchedBlockedResult(plan, false);
                        }
                        if (isCatchUpAborted()) {
                            return {
                                success: false,
                                outcome: 'stopped',
                                error: '追平已停止，未改动数据。',
                                catchUpPlan: plan,
                                committedBucketCount: 0,
                                dataCommitted: false,
                                replayVerified: false,
                                terminalProgressSaved: false,
                            };
                        }
                        if (!confirmed) {
                            return {
                                success: false,
                                outcome: 'blocked',
                                cancelled: true,
                                error: '已取消，未改动数据。',
                                catchUpPlan: plan,
                                committedBucketCount: 0,
                                dataCommitted: false,
                                replayVerified: false,
                                terminalProgressSaved: false,
                                diagnosticCode: 'replay_requires_checkpoint_convergence',
                            };
                        }
                    }
                    if (!isInitialScopeCurrent()) {
                        return buildScopeSwitchedBlockedResult(plan, false);
                    }
                    if (isCatchUpAborted()) {
                        return {
                            success: false,
                            outcome: 'stopped',
                            error: '追平已停止，未改动数据。',
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                        };
                    }
                    const commitOptions = buildV2RecoveryCommitOptions_ACU(summary, needsConfirmation);
                    const commitResult = await commitPreparedV2Recovery_ACU(summary.planId, commitOptions);
                    const savedToOriginal = commitResult.status === 'committed'
                        || commitResult.status === 'committed_postcondition_failed';
                    if (savedToOriginal) {
                        rewriteState.rewriteUsed = true;
                        rewriteState.rewriteKind = 'v2_recovery';
                    }
                    if (!isInitialScopeCurrent()) {
                        return buildScopeSwitchedBlockedResult(plan, savedToOriginal);
                    }
                    if (commitResult.status === 'committed_postcondition_failed') {
                        return {
                            success: false,
                            outcome: 'blocked',
                            error: `历史修复已保存到聊天记录并留有备份，但运行时重载失败（${commitResult.error || '未知错误'}）。本次追平已停止，请重新加载当前聊天核对数据后再试。`,
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: 'replay_requires_checkpoint_convergence',
                        };
                    }
                    if (commitResult.status !== 'committed') {
                        return {
                            success: false,
                            outcome: 'blocked',
                            error: `历史修复保存失败，原记录已完整保留（${strictHistory.error}）：${commitResult.error || '未知错误'}`,
                            catchUpPlan: plan,
                            committedBucketCount: 0,
                            dataCommitted: false,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: 'replay_requires_checkpoint_convergence',
                        };
                    }
                }
            } else {
                // K2/K3B：无恢复计划、计划生成抛错或诊断为健康但严格检查未通过时，尝试以当前表格建立新存档；
                // 自动建档受阻时通过可选回调请求界面选择，选择后继续沿用重载、重规划与范围核对。
                if (isCatchUpAborted()) {
                    return {
                        success: false,
                        outcome: 'stopped',
                        error: '追平已停止，未改动数据。',
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        replayVerified: false,
                        terminalProgressSaved: false,
                    };
                }
                const archiveAttempt = await tryAutoEstablishCurrentTableArchive_ACU({
                    chat: getChatArray_ACU(),
                    isolationKey: recoveryIsolationKey,
                    runtimeTableData: resolveArchiveRuntimeTableData(),
                    scopeBefore: initialScope,
                    rewriteState,
                });
                if (archiveAttempt.outcome === 'scope_switched') {
                    return buildScopeSwitchedBlockedResult(plan, archiveAttempt.committedToOriginalChat);
                }
                if (archiveAttempt.outcome === 'blocked') {
                    const blockedError = formatCurrentTableArchiveBlockedMessage_ACU(archiveAttempt.assessment, {
                        actionText: '手动追平',
                        priorSummary: summary,
                        fallbackError: prepareErrorText || strictHistory.error,
                        extraTableData: currentJsonTableData_ACU as Record<string, any> | null,
                    });
                    const choiceOutcome = await invokeCatchUpChoiceCallback(blockedError);
                    if (choiceOutcome.proceed === false) {
                        return choiceOutcome.result;
                    }
                } else if (archiveAttempt.outcome === 'rewrite_budget_exhausted') {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: formatCatchUpRecoveryNoPlanError_ACU(summary, prepareErrorText || strictHistory.error, true),
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        replayVerified: false,
                        terminalProgressSaved: false,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    };
                } else if (archiveAttempt.outcome === 'committed_postcondition_failed') {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: `历史已以当前表格建立新存档并留有备份，但运行时重载失败（${archiveAttempt.commit.error || '未知错误'}）。本次追平已停止，请重新加载当前聊天核对数据后再试。`,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        replayVerified: false,
                        terminalProgressSaved: false,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    };
                } else if (archiveAttempt.outcome === 'commit_failed') {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: `尝试以当前表格建立新存档失败，原记录已完整保留（${strictHistory.error}）：${archiveAttempt.commit.error || '未知错误'}`,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        replayVerified: false,
                        terminalProgressSaved: false,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    };
                }
            }
            const reloadResult = await reloadStorageProvider();
            if (!isInitialScopeCurrent()) {
                return buildScopeSwitchedBlockedResult(plan, true);
            }
            if (reloadResult && reloadResult.ok === false) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        `存储运行时重载失败（${reloadResult.error || reloadResult.failureCode || '未知错误'}）。本次追平已停止，请重新加载当前聊天后再试。`,
                        '手动追平',
                    ),
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'catch_up_migration_reload_failed',
                };
            }
            await refreshData();
            if (!isInitialScopeCurrent()) {
                return buildScopeSwitchedBlockedResult(plan, true);
            }
            if (options.executionSnapshot !== undefined && !runtimeSheetKeysMatchSnapshot_ACU(options.executionSnapshot.sheetKeys)) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        '历史修复后表格运行时集合已变化，已停止本次追平，请重新确认目标后再试。',
                        '手动追平',
                    ),
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
                };
            }
            const replannedResult = await prepareManualCatchUpPlan_ACU(targetKeys);
            if (!isInitialScopeCurrent()) {
                return buildScopeSwitchedBlockedResult(plan, true);
            }
            if (!replannedResult.success || !replannedResult.plan) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        `重新规划追平失败：${replannedResult.error || '无法生成追平计划'}。请重新发起追平。`,
                        '手动追平',
                    ),
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
                };
            }
            plan = normalPlan(replannedResult.plan);
            selectedSheetKeys = [...new Set(plan.waves.flatMap(wave => wave.sheetKeys))].sort();
            if (!catchUpPlanMatchesConfirmedScope_ACU(confirmedBaselinePlan, plan)) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        '历史修复后表格集合或追平范围与已确认目标不一致，已停止本次追平，请重新确认后再试。',
                        '手动追平',
                    ),
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
                };
            }
            preflightTargetIndex = plan.waves[0]?.messageIndices[0] ?? plan.targetMessageIndex;
            const recheckHistory = await ensureStrictlyReplayableHistoryForCatchUp_ACU(plan, initialScope.isolationKey);
            if (!isInitialScopeCurrent()) {
                return buildScopeSwitchedBlockedResult(plan, true);
            }
            if (recheckHistory.ok === false) {
                return {
                    success: false,
                    outcome: 'blocked',
                    error: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        formatCatchUpRecoveryNoPlanError_ACU(summary, recheckHistory.error, true),
                        '手动追平',
                    ),
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: 'replay_requires_checkpoint_convergence',
                };
            }
        }
        const anchorPreflight = await ensureManualCatchUpAnchorBeforeTarget_ACU(preflightTargetIndex, getCurrentIsolationKey_ACU());
        if (anchorPreflight.status === 'blocked') {
            const switchedDuringSave = anchorPreflight.savedBeforeSwitch !== undefined;
            return {
                success: false,
                outcome: 'blocked',
                error: anchorPreflight.error,
                catchUpPlan: plan,
                committedBucketCount: 0,
                dataCommitted: false,
                ...(switchedDuringSave ? {
                    replayVerified: false,
                    terminalProgressSaved: false,
                    anchorPreflightSavedBeforeSwitch: anchorPreflight.savedBeforeSwitch,
                    ...(anchorPreflight.checkpointMessageIndex !== undefined
                        ? { anchorPreflightCheckpointMessageIndex: anchorPreflight.checkpointMessageIndex }
                        : {}),
                } : {}),
                diagnosticCode: switchedDuringSave || !isInitialScopeCurrent()
                    ? 'catch_up_runtime_changed_after_confirmation'
                    : 'anchor_preflight_blocked',
            };
        }
        if (!isInitialScopeCurrent()) {
            return buildScopeSwitchedBlockedResult(plan, rewriteState.rewriteUsed || anchorPreflight.status === 'repaired');
        }
        if (anchorPreflight.status === 'provisional_bridge_required') {
            // 追平目标早于含真实数据的正式 full checkpoint：不能移动原根，也不建立临时根。
            // 改为冻结跨根 staging scope：边界前 bucket 只进 run 级隔离 staging（不写聊天
            // V2 frame），到达原 full 边界原子汇合（sheet_rebase），边界后恢复普通持久化。
            const isolationKey = getCurrentIsolationKey_ACU();
            const liveChat = getChatArray_ACU();
            // 旧版本遗留的 active provisional bridge 仍需恢复（兼容窗口未结束）；
            // 新运行不再建立 bridge，因此这里只处理历史残留。
            if (hasActiveProvisionalBridgeAnywhere_ACU(liveChat)) {
                const recovery = await recoverProvisionalBridgeSession_ACU({ isolationKey });
                if (!recovery.ok) {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: `检测到 active provisional bridge 且自动恢复失败：${(recovery as { ok: false; error: string }).error}`,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        diagnosticCode: 'provisional_recovery_required',
                    };
                }
            }
            // 冻结跨根 staging scope：仅限定为在完整存档之前确有待填楼层的表，
            // 不把未在存档前填写的表纳入暂存或写 sheet_rebase。
            const originalFullIndex = anchorPreflight.checkpointMessageIndex;
            const allPendingIndices = [...new Set(plan.waves.flatMap(wave => wave.messageIndices))].sort((left, right) => left - right);
            const firstPreIndexBySheetKey: Record<string, number> = {};
            for (const wave of plan.waves) {
                const preIndices = wave.messageIndices.filter(index => index < originalFullIndex);
                if (preIndices.length === 0) continue;
                const firstPre = preIndices[0];
                for (const sheetKey of wave.sheetKeys) {
                    if (firstPreIndexBySheetKey[sheetKey] === undefined || firstPre < firstPreIndexBySheetKey[sheetKey]) {
                        firstPreIndexBySheetKey[sheetKey] = firstPre;
                    }
                }
            }
            const preBoundarySheetKeys = Object.keys(firstPreIndexBySheetKey).sort();
            const templateFingerprint = getTableDataFingerprint_ACU(parseTableTemplateJson_ACU({ stripSeedRows: true }) || {});
            if (preBoundarySheetKeys.length > 0) {
                try {
                    boundaryPlan = planTableFillBoundaryStaging_ACU({
                        runKind: 'manual_catch_up',
                        runId,
                        chatKey: currentChatFileIdentifier_ACU,
                        isolationKey,
                        targetSheetKeys: preBoundarySheetKeys,
                        templateFingerprint,
                        messageIndices: allPendingIndices,
                        fullCheckpointIndices: [originalFullIndex],
                    });
                } catch (error: any) {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: `跨 full checkpoint 追平规划失败：${error?.message || String(error)}`,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        diagnosticCode: 'staging_plan_failed',
                    };
                }
                pendingPreBoundaryStagingSetup = {
                    originalFullIndex,
                    isolationKey,
                    firstPreIndexBySheetKey,
                    templateFingerprint,
                };
            }
        }
    }

    // 最终准入（第二次复检）：锚点预检/staging scope 冻结都是异步边界，
    // 等待期间 runtime 可能被 purge 或表集合变化。紧邻 AI 调用与 bucket 写入再次核对。
    // staging 只是 run 级内存状态（未写任何聊天帧），二检阻断直接丢弃 staging 返回，
    // 不遗留任何持久化拓扑改写，无需 rollback。
    if (options.executionSnapshot !== undefined) {
        if (!runtimeSheetKeysMatchSnapshot_ACU(executionSnapshot)) {
            logWarn_ACU('[手动追平] runtime 在 AI 调用前一刻变化，已阻止执行（快照未匹配）。');
            stagingRun = null;
            boundaryPlan = null;
            logWarn_ACU('[手动追平] runtime 变化阻断：已丢弃 run 级 staging，未遗留任何持久化改写。');
            return {
                success: false,
                outcome: 'blocked',
                error: '表格运行时在确认期间发生变化，已取消本次追平，请重新确认目标。',
                catchUpPlan: plan,
                committedBucketCount: 0,
                dataCommitted: false,
                replayVerified: false,
                terminalProgressSaved: false,
                diagnosticCode: 'catch_up_runtime_changed_after_confirmation',
            };
        }
    }

    if (pendingPreBoundaryStagingSetup && boundaryPlan) {
        const {
            originalFullIndex,
            isolationKey: stagingIsolationKey,
            firstPreIndexBySheetKey,
            templateFingerprint,
        } = pendingPreBoundaryStagingSetup;
        const liveChat = getChatArray_ACU();
        const catchUpBoundaryConflictCheck = await detectPreBoundaryCheckpointConflicts_ACU({
            chat: liveChat,
            isolationKey: stagingIsolationKey,
            originalFullIndex,
            firstPreIndexBySheetKey,
        });
        if (!isInitialScopeCurrent()) {
            return buildScopeSwitchedBlockedResult(plan, rewriteState.rewriteUsed);
        }
        let effectivePreBoundaryBaseBySheet = catchUpBoundaryConflictCheck.preBoundaryBaseBySheet;
        if (catchUpBoundaryConflictCheck.conflicts.length > 0) {
            const skippedSheetKeySet = new Set(catchUpBoundaryConflictCheck.conflicts.map(item => item.sheetKey));
            const sheetNameByKey = new Map(catchUpBoundaryConflictCheck.conflicts.map(item => [item.sheetKey, item.sheetName]));
            const pruned = pruneManualCatchUpPlanPreBoundarySheets_ACU(
                plan,
                liveChat,
                originalFullIndex,
                skippedSheetKeySet,
                sheetNameByKey,
            );
            plan = pruned.plan;
            skippedPreBoundaryFloors = pruned.skippedPreBoundaryFloors;
            selectedSheetKeys = [...new Set(plan.waves.flatMap(wave => wave.sheetKeys))].sort();
            logDebug_ACU(
                `[手动追平] 完整存档已有新内容，已逐表跳过存档前楼层：${skippedPreBoundaryFloors.map(item => `${item.sheetKey}@${item.skippedAiFloors.join(',')}`).join('；')}。`,
            );
            if (plan.waves.length === 0) {
                return {
                    success: true,
                    outcome: 'no_work',
                    catchUpPlan: plan,
                    committedBucketCount: 0,
                    dataCommitted: false,
                    replayVerified: true,
                    terminalProgressSaved: false,
                    ...archiveSuccessFields(),
                };
            }
            const remainingPreSheetKeys = boundaryPlan.scope.targetSheetKeys.filter(key => !skippedSheetKeySet.has(key));
            if (remainingPreSheetKeys.length === 0) {
                boundaryPlan = null;
                stagingRun = null;
                stagingSession = null;
            } else {
                const remainingAllIndices = [...new Set(plan.waves.flatMap(wave => wave.messageIndices))].sort((a, b) => a - b);
                try {
                    boundaryPlan = planTableFillBoundaryStaging_ACU({
                        runKind: 'manual_catch_up',
                        runId,
                        chatKey: currentChatFileIdentifier_ACU,
                        isolationKey: stagingIsolationKey,
                        targetSheetKeys: remainingPreSheetKeys,
                        templateFingerprint,
                        messageIndices: remainingAllIndices,
                        fullCheckpointIndices: [originalFullIndex],
                    });
                } catch (error: any) {
                    return {
                        success: false,
                        outcome: 'blocked',
                        error: `跨 full checkpoint 追平重规划失败：${error?.message || String(error)}`,
                        catchUpPlan: plan,
                        committedBucketCount: 0,
                        dataCommitted: false,
                        diagnosticCode: 'staging_plan_failed',
                    };
                }
                if (effectivePreBoundaryBaseBySheet) {
                    const filteredBase: Record<string, any> = {};
                    for (const key of remainingPreSheetKeys) {
                        if (Object.prototype.hasOwnProperty.call(effectivePreBoundaryBaseBySheet, key)) {
                            filteredBase[key] = effectivePreBoundaryBaseBySheet[key];
                        }
                    }
                    effectivePreBoundaryBaseBySheet = filteredBase;
                }
            }
        }
        if (boundaryPlan) {
            stagingRun = createTableFillStagingRunContext_ACU({
                runId,
                chatKey: boundaryPlan.scope.chatKey,
                isolationKey: boundaryPlan.scope.isolationKey,
                targetSheetKeys: boundaryPlan.scope.targetSheetKeys,
                originalFullIndex: boundaryPlan.scope.originalFullIndex,
                originalFullFingerprint: readOriginalFullFrameFingerprint_ACU(
                    liveChat,
                    stagingIsolationKey,
                    originalFullIndex,
                ),
                templateFingerprint,
                ...(effectivePreBoundaryBaseBySheet
                    ? { preBoundaryBaseBySheet: effectivePreBoundaryBaseBySheet }
                    : {}),
            });
            stagingSession = createTableFillStagingSession_ACU(stagingRun);
            logDebug_ACU(`[手动追平] 已冻结跨根 staging scope：runId=${runId}, originalFull=${originalFullIndex}, preBoundary=${boundaryPlan.preBoundaryIndices.length}, preSheets=${boundaryPlan.scope.targetSheetKeys.join('、')}。`);
        }
    }

    const totalBuckets = plan.waves.reduce((count, wave) => {
        let waveBuckets = 0;
        for (const chunk of groupChunks(wave.groups)) {
            waveBuckets += countCatchUpChunkBuckets_ACU(chunk, wave.messageIndices);
        }
        return count + waveBuckets;
    }, 0);
    let committedBucketCount = 0;
    let activeWaveIndex = 0;
    let lastCommittedBucketTargetIndex: number | null = null;
    const completedSheetMessageIndexByKey: Record<string, number> = {};
    const allContextMessageIndices = [...new Set(plan.waves.flatMap(wave => wave.messageIndices))].sort((left, right) => left - right);
    const originalStartMessageIndex = plan.waves[0]?.messageIndices[0] ?? plan.targetMessageIndex ?? 0;
    const terminalTargetMessageIndex = plan.targetMessageIndex ?? allContextMessageIndices[allContextMessageIndices.length - 1] ?? 0;
    const catchUpBatchSize = Math.max(1, ...plan.waves.flatMap(wave => wave.groups.map(group => group.batchSize)));
    const buildCatchUpProgress = (
        status: ManualRefillProgressV2_ACU['status'],
        lastError?: string,
    ): ManualRefillProgressV2_ACU => {
        const completedMessageIndices = Object.values(completedSheetMessageIndexByKey);
        return {
            kind: 'manual_refill',
            version: 2,
            status,
            selectedSheetKeys,
            contextMessageIndices: allContextMessageIndices,
            originalStartMessageIndex,
            targetMessageIndex: terminalTargetMessageIndex,
            batchSize: catchUpBatchSize,
            completedUntilMessageIndex: completedMessageIndices.length > 0
                ? Math.max(...completedMessageIndices)
                : Math.max(0, originalStartMessageIndex - 1),
            completedSheetMessageIndexByKey: { ...completedSheetMessageIndexByKey },
            runId,
            mode: 'catch_up',
            targetAiFloor: plan.targetAiFloor,
            planSignature: plan.planSignature,
            waveIndex: Math.min(activeWaveIndex, Math.max(0, plan.waves.length - 1)),
            bucketIndex: Math.max(0, committedBucketCount - 1),
            totalWaves: plan.waves.length,
            totalBuckets,
            ...(lastError ? { lastError } : {}),
            updatedAt: Date.now(),
        };
    };
    const resolveSafeTerminalTargetMessageIndex = (): number | undefined => {
        const liveChat = getChatArray_ACU() || [];
        const isolationKey = getCurrentIsolationKey_ACU();
        const targetCandidates = [terminalTargetMessageIndex, lastCommittedBucketTargetIndex]
            .filter((value): value is number => Number.isInteger(value) && value >= 0)
            .filter((value, index, values) => values.indexOf(value) === index);
        return targetCandidates.find(targetIndex =>
            hasAnyV2Checkpoint_ACU(liveChat, isolationKey, targetIndex),
        );
    };
    const verifyCommittedCatchUpReplay = async (): Promise<{ error?: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] }> => {
        // 不能用内存 runtime 作为验收依据：bucket 的唯一交付物是聊天中的 V2 frame。
        // 在终态前从 live chat 做 bounded replay，并用结果回写运行时视图，确保 UI 不会继续
        // 展示仅存在于内存的假数据。
        const safeTargetMessageIndex = resolveSafeTerminalTargetMessageIndex();
        if (safeTargetMessageIndex === undefined) {
            return {
                error: '手动追平提交后未找到可见 full checkpoint，无法验证 V2 replay。',
                diagnosticCode: 'replay_anchor_missing',
            };
        }
        try {
            const replay = await loadTableStateFromFramesV2Detailed_ACU(getChatArray_ACU(), getCurrentIsolationKey_ACU(), {
                maxMessageIndex: safeTargetMessageIndex,
                updateRuntimeState: false,
            });
            // F2：宽容回放态说明提交后的历史仍未严格可读——终态验证必须报恢复需求，
            // 不得把兼容数据当作验证通过并回写运行时视图。
            if (replay?.baseKind === 'compat_tolerant_replay') {
                return {
                    error: `V2 replay 仅可经兼容宽容回放读出（严格回放失败：${replay.legacyToleranceDiagnosis?.strictError || '未知错误'}），请重新发起手动追平以尝试修复，或先到「数据管理」页导出原始数据帧备份。`,
                    diagnosticCode: 'replay_requires_checkpoint_convergence',
                };
            }
            if (hasStructuralReplayCompatibilityRepairs_ACU(replay?.compatibilityRepairs)) {
                const affectedSheetKeys = [...new Set((replay.compatibilityRepairs || []).map(item => item.sheetKey))];
                return {
                    error: `V2 replay 存在结构性兼容修复（${affectedSheetKeys.join('、') || '未知 Sheet'}），无法自动继续；请先到「数据管理」页导出原始数据帧备份后再排查。`,
                    diagnosticCode: 'replay_requires_checkpoint_convergence',
                };
            }
            const replayData = replay?.data as Record<string, any> | undefined;
            const missingSheetKeys = selectedSheetKeys.filter(sheetKey => !replayData?.[sheetKey]);
            if (!replayData || missingSheetKeys.length > 0) {
                return {
                    error: `V2 replay 未恢复所选表：${missingSheetKeys.join('、') || '无可用回放数据'}。`,
                    diagnosticCode: 'replay_missing_selected_sheet',
                };
            }
            const liveChat = getChatArray_ACU();
            const currentIsoKey = getCurrentIsolationKey_ACU();
            // 同楼后续日志可直接写在过渡根后，无需改写。只在本轮确有提交且回放仍使用
            // 该根时沿用一次成功提示；没有生成 recoveryBackup，不能声称已另建备份。
            if (committedBucketCount > 0 && !rewriteState.unreadableNotice && replay?.baseKind === 'compat_transition_checkpoint'
                && transitionSkippedUnknownOperations_ACU(findLatestTransitionCheckpoint_ACU(liveChat, currentIsoKey, safeTargetMessageIndex))) {
                rewriteState.unreadableNotice = '有旧记录读不出，原记录已保留，可导出原始数据帧备份。';
            }
            const hasLaterMutations = hasV2StateMutationsAfterMessageIndex_ACU(liveChat, currentIsoKey, safeTargetMessageIndex);
            if (hasLaterMutations) {
                // 追平终点早于后续 V2 状态/结构变更帧时，内存运行时已重载为全聊天 head，
                // 需分别确认终点历史边界严格可回放，并验证全聊天 head 严格回放与运行时一致。
                const headReplay = await loadTableStateFromFramesV2Detailed_ACU(liveChat, currentIsoKey, {
                    updateRuntimeState: false,
                });
                if (headReplay?.baseKind === 'compat_tolerant_replay') {
                    return {
                        error: `V2 head replay 仅可经兼容宽容回放读出（严格回放失败：${headReplay.legacyToleranceDiagnosis?.strictError || '未知错误'}），请重新发起手动追平以尝试修复，或先到「数据管理」页导出原始数据帧备份。`,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    };
                }
                if (hasStructuralReplayCompatibilityRepairs_ACU(headReplay?.compatibilityRepairs)) {
                    const affectedSheetKeys = [...new Set((headReplay.compatibilityRepairs || []).map(item => item.sheetKey))];
                    return {
                        error: `V2 head replay 存在结构性兼容修复（${affectedSheetKeys.join('、') || '未知 Sheet'}），无法自动继续；请先到「数据管理」页导出原始数据帧备份后再排查。`,
                        diagnosticCode: 'replay_requires_checkpoint_convergence',
                    };
                }
                const headData = headReplay?.data as Record<string, any> | undefined;
                const missingHeadSheetKeys = selectedSheetKeys.filter(sheetKey => !headData?.[sheetKey]);
                if (!headData || missingHeadSheetKeys.length > 0) {
                    return {
                        error: `V2 head replay 未恢复所选表：${missingHeadSheetKeys.join('、') || '无可用回放数据'}。`,
                        diagnosticCode: 'replay_missing_selected_sheet',
                    };
                }
                _set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(headData)));
                return {};
            }
            // 存在 sheet 只证明锚点可见，不证明本轮 bucket 的 operations 真正进入可回放
            // 时间线。对运行时产生的数据内容逐表比对，防止“有表头但本轮数据被最后 checkpoint
            // 跳过”的伪成功。
            const replayMismatchSheetKeys = selectedSheetKeys.filter(sheetKey => {
                const replaySheet = replayData[sheetKey];
                const current = (currentJsonTableData_ACU as Record<string, any> | null)?.[sheetKey]?.content;
                let expected = replaySheet.content;
                // SQLite 导出是物理列序，而存档保留用户列序。只有表头也能逐列还原才换序，
                // 仍然核对全部行、全部列和行号，不按共同列或子集判断成功。
                if (stagingRun?.overlay.sheets[sheetKey] && isSqliteMode() && current?.[0]
                    && !isSameSheetHeader_ACU(expected[0], current[0])) {
                    const { mappings } = createSheetInsertPlan(replaySheet);
                    if (mappings.length !== expected[0].length || mappings.length !== current[0].length) return true;
                    expected = expected.map((row: unknown[]) => mappings.map(({ sourceIndex }) => row[sourceIndex]));
                }
                return JSON.stringify(expected) !== JSON.stringify(current);
            });
            if (replayMismatchSheetKeys.length > 0) {
                return {
                    error: `V2 replay 与本轮已提交数据不一致：${replayMismatchSheetKeys.join('、')}。`,
                    diagnosticCode: 'replay_data_mismatch',
                };
            }
            _set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(replayData)));
            return {};
        } catch (error: any) {
            return {
                error: error?.message || String(error || 'V2 replay 验证失败。'),
                diagnosticCode: 'replay_failed',
            };
        }
    };
    const persistCatchUpTerminalProgress = async (
        status: 'complete' | 'stopped' | 'failed' | 'sync_pending',
        lastError?: string,

    ): Promise<string | undefined> => {
        try {
            // terminal progress 是纯 metadata，必须写在当前 live chat 中能看到 full
            // checkpoint 的楼层。优先计划终点；聊天在运行期间变化时才退回最后一个已严格
            // 提交的 bucket，绝不能向无锚点楼层发起一次注定失败的写入。
            const isolationKey = getCurrentIsolationKey_ACU();
            const safeTargetMessageIndex = resolveSafeTerminalTargetMessageIndex();
            if (safeTargetMessageIndex === undefined) {
                return `手动追平终态 ${status} 未找到可见 full checkpoint。`;
            }
            const progress = buildCatchUpProgress(status, lastError);
            const commitResult = await runTableUpdateCommit_ACU({
                source: 'manual_fill',
                reason: `orchestrateManualCatchUp:terminal:${status}`,
                isolationKey,
                writeSet: buildWriteSetForSheetKeys_ACU(selectedSheetKeys, currentJsonTableData_ACU),
                revisionWriteSet: [],
                workingDataMode: 'none',
                initialData: currentJsonTableData_ACU,
                targetMessageIndex: safeTargetMessageIndex,
                targetSheetKeys: [],
                updateGroupKeys: [],
                trackingSheetKeys: [],
                trackAsUpdate: false,
                operations: [],
                manualRefillProgress: progress,
                strictSave: true,
            }, () => ({
                success: true,
                tableData: currentJsonTableData_ACU,
            }));
            return commitResult.success ? undefined : (commitResult.error || `手动追平终态 ${status} 保存失败。`);
        } catch (error: any) {
            return error?.message || String(error || `手动追平终态 ${status} 保存异常。`);
        }
    };
    // 跨根 staging 收敛：有 staging 快照且有已提交 bucket 则 boundary commit 原子汇合
    // （sheet_rebase 到原 full 根）；零 staging 或零提交则丢弃 staging（不写任何聊天帧）。
    // 只用于正常收尾与 stopped/failed 路径（计划阶段 7：终态必须在收敛后写入）。
    const settleStagingBoundary = async (): Promise<{ ok: true } | { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] }> => {
        if (!boundaryPlan || boundaryCommitted) return { ok: true };
        if (!stagingRun || stagingRun.overlay.stagedBucketCount === 0) {
            // 零提交：staging 只是内存状态，直接丢弃，不产生任何持久化改写。
            boundaryCommitted = true;
            await stagingSession?.discard();
            return { ok: true };
        }
        const originalFullIndex = boundaryPlan.scope.originalFullIndex;
        if (originalFullIndex === null) {
            boundaryCommitted = true;
            await stagingSession?.discard();
            return { ok: true };
        }
        const settleResult = await settleStagedBoundaryAndPublish_ACU(stagingRun, originalFullIndex, stagingSession);
        if (!settleResult.ok) {
            if ('persistedToChat' in settleResult && settleResult.persistedToChat) {
                boundaryCommitted = true;
                stagingSession = null;
            }
            return settleResult;
        }
        boundaryCommitted = true;
        stagingSession = null;
        return { ok: true };
    };
    const refreshCommittedDataBeforeExit = async (): Promise<void> => {
        if (committedBucketCount <= 0) return;
        try {
            await refreshData();
        } catch (error) {
            logWarn_ACU('[手动追平] 已提交 bucket 保留成功，但失败/终止后的最终刷新未完成。', error);
        }
    };
    _set_isAutoUpdatingCard_ACU(true);
    // P3: capture schema timeline boundaries once after runtime admission. These are
    // structural switch points (introduction/rebase/reveal/hide) that a catch-up wave
    // must not silently cross inside a single persisted batch.
    const schemaBoundaries = collectV2SchemaBoundaryIndices_ACU(getChatArray_ACU(), getCurrentIsolationKey_ACU());

    try {
        // 存盘合并运行窗口：手动追平与自动填表同族（bucket 循环串行、每 bucket 一次宿主全量存盘），
        // 所有 return 路径由函数尾部既有 finally 收口：深度-1 + 强制冲洗。
        openChatSaveCoalescing_ACU();
        for (let waveIndex = 0; waveIndex < plan.waves.length; waveIndex += 1) {
            activeWaveIndex = waveIndex;
            if (options.abortController?.signal.aborted) {
                // 终态不变量：stopped 只能在 staging 已汇合或丢弃后写入。
                // abort 时先收敛 staging（有 staging 则汇合、零 staging 则丢弃），
                // 收敛失败则不写终态，直接返回 integrity_failed。
                const settleResult = await settleStagingBoundary();
                if (!settleResult.ok) {
                    const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
                    return {
                        success: false, outcome: 'integrity_failed',
                        error: `跨根 staging 收敛失败：${settleError.error}`,
                        committedBucketCount, catchUpPlan: plan,
                        dataCommitted: committedBucketCount > 0,
                        replayVerified: false,
                        terminalProgressSaved: false,
                        diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
                    };
                }
                const stoppedReason = rewriteState.rewriteUsed ? '手动追平已停止。' : '手动追平已终止。';
                const stoppedPrefix = rewriteState.rewriteUsed ? '手动追平已停止' : '手动追平已终止';
                const terminalError = await persistCatchUpTerminalProgress('stopped', stoppedReason);
                await refreshCommittedDataBeforeExit();
                return {
                    success: false, outcome: 'stopped',
                    error: terminalError ? `${stoppedPrefix}；终态进度保存失败：${terminalError}` : stoppedReason,
                    committedBucketCount, catchUpPlan: plan,
                    dataCommitted: committedBucketCount > 0,
                    replayVerified: false,
                    terminalProgressSaved: !terminalError,
                };
            }
            const wave = plan.waves[waveIndex];
            // 跨 full checkpoint 边界汇合：wave 的 messageIndices 是连续 AI 楼层切片，
            // 可能同时跨越原 full 边界两侧。用共享分段器拆成边界前/后两段：
            // 边界前段走 stage_only（run 级隔离 staging，不写聊天 V2 frame），
            // 在首个边界后段前 boundary commit 原子汇合（sheet_rebase 到原根），
            // 边界后段恢复普通 persist（target >= originalFull 放行）。
            const originalFullIndex = boundaryPlan?.scope.originalFullIndex ?? null;
            const isBoundaryActive = originalFullIndex !== null && !boundaryCommitted;
            const fullMessageIndexSet = new Set<number>(isBoundaryActive ? [originalFullIndex as number] : []);
            const waveSegments: BoundarySegment_ACU[] = splitMessageIndicesAtSchemaBoundaries_ACU(
                wave.messageIndices,
                originalFullIndex,
                schemaBoundaries,
                fullMessageIndexSet,
            );
            const chunks = [...groupChunks(wave.groups)];
            for (const { segment, groupChunk } of waveSegments.flatMap(segment =>
                chunks.map(groupChunk => ({ segment, groupChunk })),
            )) {
                if (options.abortController?.signal.aborted) {
                    // 终态不变量：stopped 只能在 staging 已汇合或丢弃后写入。
                    // pre-boundary 只丢 staging；post-boundary 保留已提交结果。
                    const settleResult = await settleStagingBoundary();
                    if (!settleResult.ok) {
                        const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
                        return {
                            success: false, outcome: 'integrity_failed',
                            error: `跨根 staging 收敛失败：${settleError.error}`,
                            committedBucketCount, catchUpPlan: plan,
                            dataCommitted: committedBucketCount > 0,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
                        };
                    }
                    const stoppedReason = rewriteState.rewriteUsed ? '手动追平已停止。' : '手动追平已终止。';
                    const stoppedPrefix = rewriteState.rewriteUsed ? '手动追平已停止' : '手动追平已终止';
                    const terminalError = await persistCatchUpTerminalProgress('stopped', stoppedReason);
                    await refreshCommittedDataBeforeExit();
                    return {
                        success: false, outcome: 'stopped',
                        error: terminalError ? `${stoppedPrefix}；终态进度保存失败：${terminalError}` : stoppedReason,
                        committedBucketCount, catchUpPlan: plan,
                        dataCommitted: committedBucketCount > 0,
                        replayVerified: false,
                        terminalProgressSaved: !terminalError,
                    };
                }
                const groups: GroupedRuntimeUpdateGroup_ACU[] = groupChunk.map(group => ({
                    key: group.key,
                    groupId: group.groupId,
                    indices: [...segment.indices],
                    batchSize: group.batchSize,
                    sheetKeys: [...group.sheetKeys],
                    requestOptions: group.requestOptions,
                    mergeBaseMaxMessageIndex: segment.mergeBaseMaxMessageIndex,
                }));
                // 首个边界后段提交前收敛 staging：边界前段已完成（或本 wave 直接起于边界后，
                // 前序 wave 已完成），有 staging 快照则把累计结果原子折叠回原根
                // （sheet_rebase），零 staging 则丢弃（不写任何聊天帧）。随后边界后段在
                // 正式根上普通写入。不能内联假设 staging 非空：边界前段可能被模板过滤
                // 导致零提交，直接把空快照 rebase 进原根是数据丢失。
                if (isBoundaryActive && segment.indices[0] >= originalFullIndex!) {
                    const settleResult = await settleStagingBoundary();
                    if (!settleResult.ok) {
                        const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
                        const terminalError = await persistCatchUpTerminalProgress('failed', `跨根 staging 汇合失败：${settleError.error}`);
                        await refreshCommittedDataBeforeExit();
                        return {
                            success: false,
                            outcome: 'integrity_failed',
                            error: terminalError ? `跨根 staging 汇合失败：${settleError.error}；终态进度保存失败：${terminalError}` : `跨根 staging 汇合失败：${settleError.error}`,
                            committedBucketCount,
                            catchUpPlan: plan,
                            dataCommitted: committedBucketCount > 0,
                            replayVerified: false,
                            terminalProgressSaved: !terminalError,
                            diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
                        };
                    }
                    logDebug_ACU(`[手动追平] 跨根 staging 已${boundaryCommitted ? '汇合回原根' : '丢弃'}：originalFull=${originalFullIndex}。`);
                }
                const isPreBoundarySegment = isBoundaryActive && segment.indices[0] < originalFullIndex!;
                const result = await processGroupedRuntimeChunk_ACU(groups, 'manual_independent', {
                    abortController: options.abortController,
                    respectGlobalStop: false,
                    manualCatchUpRun: true,
                    ...(isPreBoundarySegment ? { commitMode: 'stage_only' as const, stagingSession: stagingSession || undefined } : {}),
                    replaceExistingIncremental: true,
                    preserveReadableExistingIncremental: true,
                    syncAfterCommit: false,
                    onProgress: event => options.onProgress?.({
                        ...event,
                        currentBatch: committedBucketCount + (event.currentBatch || 1),
                        totalBatches: totalBuckets,
                    }),
                    buildManualRefillProgress: bucket => {
                        const nextCompletedSheetMessageIndexByKey = { ...completedSheetMessageIndexByKey };
                        bucket.sheetKeys.forEach(sheetKey => {
                            nextCompletedSheetMessageIndexByKey[sheetKey] = bucket.saveTargetIndex;
                        });
                        return {
                            kind: 'manual_refill',
                            version: 2,
                            status: 'committed',
                            selectedSheetKeys,
                            contextMessageIndices: [...wave.messageIndices],
                            originalStartMessageIndex: wave.messageIndices[0],
                            targetMessageIndex: plan.targetMessageIndex ?? bucket.saveTargetIndex,
                            batchSize: Math.max(...wave.groups.map(group => group.batchSize)),
                            completedUntilMessageIndex: bucket.saveTargetIndex,
                            completedSheetMessageIndexByKey: nextCompletedSheetMessageIndexByKey,
                            runId,
                            mode: 'catch_up',
                            targetAiFloor: plan.targetAiFloor,
                            planSignature: plan.planSignature,
                            waveIndex,
                            bucketIndex: committedBucketCount + bucket.committedBucketCount,
                            totalWaves: plan.waves.length,
                            totalBuckets,
                            updatedAt: Date.now(),
                        };
                    },
                    onBucketCommitted: bucket => {
                        bucket.sheetKeys.forEach(sheetKey => {
                            completedSheetMessageIndexByKey[sheetKey] = bucket.saveTargetIndex;
                        });
                        lastCommittedBucketTargetIndex = bucket.saveTargetIndex;
                    },
                });
                committedBucketCount += result.committedBucketCount;
                if (!result.success) {
                    const outcome = result.aborted ? 'stopped' : undefined;
                    const abortedFallback = rewriteState.rewriteUsed ? '手动追平已停止。' : '手动追平已终止。';
                    const primaryError = result.error || (result.aborted ? abortedFallback : '手动追平失败。');
                    // 终态不变量：stopped/failed 只能在 staging 已汇合或丢弃后写入。
                    // 已有已提交 bucket 时先收敛 staging；收敛失败则返回 integrity_failed，不写误导性终态。
                    const settleResult = await settleStagingBoundary();
                    if (!settleResult.ok) {
                        const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
                        return {
                            success: false,
                            outcome: 'integrity_failed',
                            error: `${primaryError}；跨根 staging 收敛失败：${settleError.error}`,
                            committedBucketCount,
                            catchUpPlan: plan,
                            dataCommitted: committedBucketCount > 0,
                            replayVerified: false,
                            terminalProgressSaved: false,
                            diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
                        };
                    }
                    const terminalError = await persistCatchUpTerminalProgress(result.aborted ? 'stopped' : 'failed', primaryError);
                    await refreshCommittedDataBeforeExit();
                    return {
                        success: false,
                        outcome,
                        error: terminalError ? `${primaryError}；终态进度保存失败：${terminalError}` : primaryError,
                        committedBucketCount,
                        catchUpPlan: plan,
                        dataCommitted: committedBucketCount > 0,
                        replayVerified: false,
                        terminalProgressSaved: !terminalError,
                    };
                }
            }
            await loadAllChatMessages_ACU();
        }

        // 跨根 staging 收尾：wave 循环结束后 staging 仍活跃（所有目标都早于原 full
        // 边界，未触发循环内汇合）时，必须把已提交成果原子汇合回原根；零 staging 则
        // 丢弃。这是 run 的正常终态，staging 只是内存状态，不会遗留持久化改写。
        if (boundaryPlan && !boundaryCommitted) {
            const settleResult = await settleStagingBoundary();
            if (!settleResult.ok) {
                const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
                return {
                    success: false,
                    outcome: 'integrity_failed',
                    error: `跨根 staging 收敛失败：${settleError.error}`,
                    committedBucketCount,
                    catchUpPlan: plan,
                    dataCommitted: committedBucketCount > 0,
                    replayVerified: false,
                    terminalProgressSaved: false,
                    diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
                };
            }
            logDebug_ACU(`[手动追平] 跨根 staging 收尾${boundaryCommitted ? '汇合' : '丢弃'}完成：originalFull=${boundaryPlan.scope.originalFullIndex}。`);
        }

        const replayVerification = await verifyCommittedCatchUpReplay();
        if (replayVerification.error) {
            // 任何 bucket 在内存中的成功都不足以证明已交付。回放失败后不能继续刷新世界书，
            // 更不能写 complete/failed progress 掩盖不可验证的持久化状态。
            let reloadError: string | undefined;
            try {
                const reloadResult = await reloadStorageProvider();
                if (!reloadResult.ok) {
                    reloadError = reloadResult.error || reloadResult.failureCode || '存储运行时重载未完成。';
                }
            } catch (error: any) {
                reloadError = error?.message || String(error || '存储运行时重载异常。');
            }
            return {
                success: false,
                outcome: 'integrity_failed',
                error: `手动追平持久化完整性校验失败：${replayVerification.error}${reloadError ? `；聊天状态回载失败：${reloadError}` : '；已从聊天持久化状态回载运行时。'}`,
                committedBucketCount,
                dataCommitted: committedBucketCount > 0,
                replayVerified: false,
                terminalProgressSaved: false,
                diagnosticCode: replayVerification.diagnosticCode,
                catchUpPlan: plan,
            };
        }

        const refreshResult = await refreshData();
        if (refreshResult && refreshResult.degraded === true) {
            const terminalError = await persistCatchUpTerminalProgress('sync_pending');
            if (terminalError) {
                return {
                    // 世界书同步已经明确处于待重试状态；terminal progress 同样只是恢复
                    // 辅助元数据，不能把已提交的表数据误报成失败。
                    success: true,
                    outcome: 'progress_metadata_failed',
                    error: `手动追平数据已提交且世界书同步待重试，但终态进度保存失败：${terminalError}`,
                    committedBucketCount,
                    dataCommitted: committedBucketCount > 0,
                    replayVerified: true,
                    terminalProgressSaved: false,
                    catchUpPlan: plan,
                    ...archiveSuccessFields(),
                };
            }
            return {
                success: true,
                outcome: 'sync_pending',
                committedBucketCount,
                dataCommitted: committedBucketCount > 0,
                replayVerified: true,
                terminalProgressSaved: true,
                catchUpPlan: plan,
                ...archiveSuccessFields(),
            };
        }
        const terminalError = await persistCatchUpTerminalProgress('complete');
        if (terminalError) {
            return {
                // bucket 已严格提交并完成最终刷新；终态进度是恢复辅助元数据，失败不能
                // 反向篡改“表数据已提交”的事实。
                success: true,
                outcome: 'progress_metadata_failed',
                error: `手动追平数据与世界书同步已完成，但终态进度保存失败：${terminalError}`,
                committedBucketCount,
                dataCommitted: committedBucketCount > 0,
                replayVerified: true,
                terminalProgressSaved: false,
                catchUpPlan: plan,
                ...archiveSuccessFields(),
            };
        }
        return {
            success: true,
            outcome: 'complete',
            committedBucketCount: committedBucketCount + columnCommits,
            dataCommitted: committedBucketCount + columnCommits > 0,
            replayVerified: true,
            terminalProgressSaved: true,
            catchUpPlan: plan,
            ...archiveSuccessFields(),
        };
    } catch (error: any) {
        const primaryError = decoratePostRewriteFailureError_ACU(
            rewriteState,
            error?.message || String(error || '手动追平执行异常。'),
            '手动追平',
        );
        // 终态不变量：failed 只能在 staging 已汇合或丢弃后写入。
        // 异常路径同样先收敛 staging；收敛失败则返回 integrity_failed，不写误导性 failed 终态。
        const settleResult = await settleStagingBoundary();
        if (!settleResult.ok) {
            const settleError = (settleResult as { ok: false; error: string; diagnosticCode?: ManualUpdateResult['diagnosticCode'] });
            return {
                success: false,
                error: `${primaryError}；跨根 staging 收敛失败：${settleError.error}`,
                committedBucketCount,
                catchUpPlan: plan,
                dataCommitted: committedBucketCount > 0,
                replayVerified: false,
                terminalProgressSaved: false,
                diagnosticCode: settleError.diagnosticCode ?? 'boundary_commit_failed',
            };
        }
        const terminalError = await persistCatchUpTerminalProgress('failed', primaryError);
        await refreshCommittedDataBeforeExit();
        return {
            success: false,
            error: terminalError ? `${primaryError}；终态进度保存失败：${terminalError}` : primaryError,
            committedBucketCount,
            catchUpPlan: plan,
            dataCommitted: committedBucketCount > 0,
            replayVerified: false,
            terminalProgressSaved: !terminalError,
        };
    } finally {
        closeChatSaveCoalescing_ACU();
        // 冲洗点：追平期间延迟的脏改动在退出时补存一次（forceFlush 永不抛）。
        await forceFlushChatSave_ACU();
        _set_isAutoUpdatingCard_ACU(false);
    }
    };
    try {
        return finalizeCatchUpResult(await runManualCatchUpBody());
    } catch (error: any) {
        if (!rewriteState.rewriteUsed) {
            throw error;
        }
        return finalizeCatchUpResult({
            success: false,
            outcome: 'blocked',
            error: error?.message || String(error || '手动追平执行异常。'),
            committedBucketCount: 0,
            dataCommitted: false,
            replayVerified: false,
            terminalProgressSaved: false,
        });
    }
}

/**
 * 手动重填锚点健康检查 + 自动收敛（无 UI，仅后台日志）。
 *
 * 两类死锁形态同族处理：
 * - 多根：同一隔离键存在 >=2 个 full checkpoint，回放只认最后一个，之前增量全部失效；
 * - 零根有帧：存在 V2 storage frame 但没有任何 full/transition checkpoint 锚点，
 *   persist 层会 fail-closed 拒绝隐式 migration checkpoint（先烧完 AI 费用才撞墙）。
 *
 * 命中任一形态时调用 V2 恢复服务：requiresConfirmation=false 的恢复计划（冗余根收敛、
 * recoveryBackup 重建、full 修复候选）自动 prepare+commit，成功后重跑健康检查；
 * 计划缺失、需人工确认（无锚点 data_replace 提升无法证明不截断数据）或提交失败
 * 则维持阻断并返回原始违规描述。
 */
async function ensureManualRefillAnchorHealth_ACU(
    liveChat: any[],
    isolationKey: string,
    options: {
        checkZeroRoot: boolean;
        rewriteState?: V2HistoryRewriteState_ACU;
        actionText?: string;
        confirmV2Recovery?: (summary: V2RecoverySummary_ACU) => Promise<boolean>;
        resolveUnreadableRecoveryChoice?: (request: ManualV2UnreadableChoiceRequest_ACU) => Promise<ManualV2UnreadableChoiceResult_ACU>;
        shouldAbort?: () => boolean;
    },
): Promise<{
    blockedError: string | null;
    healed: boolean;
    cancelled?: boolean;
    stopped?: boolean;
    dataWasReset?: boolean;
    rewriteState: V2HistoryRewriteState_ACU;
}> {
    const initialScope = captureChatOperationScope_ACU(liveChat, isolationKey);
    const rewriteState: V2HistoryRewriteState_ACU = options.rewriteState ?? createV2HistoryRewriteState_ACU();
    const actionText = options.actionText || '手动填表';
    const isStopped = (): boolean => Boolean(options.shouldAbort?.());
    const initialAiFloorByIndex = new Map<number, number>();
    if (Array.isArray(liveChat)) {
        let floor = 0;
        for (let i = 0; i < liveChat.length; i += 1) {
            if (liveChat[i] && !liveChat[i].is_user) floor += 1;
            initialAiFloorByIndex.set(i, floor);
        }
    }
    const formatFloorSuffix = (sourceMessageIndex: number | undefined, text: string, scopePrefix = ''): string => {
        if (typeof sourceMessageIndex !== 'number' || !Number.isInteger(sourceMessageIndex) || sourceMessageIndex < 0) {
            return '';
        }
        if (new RegExp(`#${sourceMessageIndex}(?!\\d)`).test(text) || /第\s*\d+\s*AI楼层/.test(text)) {
            return '';
        }
        const aiFloor = initialAiFloorByIndex.get(sourceMessageIndex) ?? 0;
        const label = scopePrefix ? `${scopePrefix}定位` : '定位';
        return aiFloor > 0
            ? `（${label}：第 ${aiFloor} AI楼层，消息 #${sourceMessageIndex}）`
            : `（${label}：消息 #${sourceMessageIndex}）`;
    };
    const resolveScopeChangeKind = (
        commitResult?: Pick<Awaited<ReturnType<typeof commitPreparedV2Recovery_ACU>>, 'scopeChanged' | 'scopeChangeKind'>,
    ): 'chat' | 'isolation' | null => {
        if (commitResult?.scopeChanged) {
            if (commitResult.scopeChangeKind === 'chat' || commitResult.scopeChangeKind === 'isolation') {
                return commitResult.scopeChangeKind;
            }
            return chatOperationScopeMatches_ACU(initialScope, getChatArray_ACU(), initialScope.isolationKey)
                ? 'isolation'
                : 'chat';
        }
        if (!chatOperationScopeMatches_ACU(initialScope)) {
            return chatOperationScopeMatches_ACU(initialScope, getChatArray_ACU(), initialScope.isolationKey)
                ? 'isolation'
                : 'chat';
        }
        return null;
    };
    const joinFloor = (text: string, suffix: string): string => {
        if (!suffix) return text;
        const trimmed = text.replace(/[。！？]+$/, '');
        return `${trimmed}${suffix}。`;
    };
    const appendExportBackupHint = (text: string): string => {
        if (text.includes('导出原始数据帧备份')) return text;
        const normalized = /[。！？]$/.test(text) ? text : `${text}。`;
        return `${normalized}请先到「数据管理」页导出原始数据帧备份。`;
    };
    const formatBlockedError = (kind:
        | { type: 'no_plan'; summary: V2RecoverySummary_ACU }
        | { type: 'requires_confirmation'; summary: V2RecoverySummary_ACU }
        | { type: 'commit_failed'; summary: V2RecoverySummary_ACU; error?: string; scopeChangeKind?: 'chat' | 'isolation' | null }
        | { type: 'postcondition_failed'; summary: V2RecoverySummary_ACU; error?: string; scopeChangeKind?: 'chat' | 'isolation' | null }
        | { type: 'exception'; error: unknown }
        | { type: 'post_violation'; violation: string },
    ): string => {
        if (kind.type === 'no_plan') {
            const detail = String(kind.summary.message || '当前历史无法自动生成安全修复计划').trim();
            const withFloor = joinFloor(detail, formatFloorSuffix(kind.summary.sourceMessageIndex, detail));
            return appendExportBackupHint(`手动填表已停止，无法自动修复历史：${withFloor}`);
        }
        if (kind.type === 'requires_confirmation') {
            const detail = String(kind.summary.message || '当前历史修复需要人工确认').trim();
            const withFloor = joinFloor(detail, formatFloorSuffix(kind.summary.sourceMessageIndex, detail));
            return appendExportBackupHint(`手动填表已停止，手动填表不会自动执行这项修复：${withFloor}`);
        }
        if (kind.type === 'commit_failed') {
            const detail = String(kind.error || '修复提交失败').trim();
            const scopePrefix = kind.scopeChangeKind === 'chat' ? '原聊天' : '';
            const withFloor = joinFloor(detail, formatFloorSuffix(kind.summary.sourceMessageIndex, detail, scopePrefix));
            if (kind.scopeChangeKind === 'chat') {
                const normalized = /[。！？]$/.test(withFloor) ? withFloor : `${withFloor}。`;
                return `手动填表前自动修复提交失败，原聊天未保存更改：${normalized}当前聊天未被改动，请切回原聊天后再到「数据管理」页导出原始数据帧备份或重试。`;
            }
            if (kind.scopeChangeKind === 'isolation') {
                const normalized = /[。！？]$/.test(withFloor) ? withFloor : `${withFloor}。`;
                return `手动填表前自动修复提交失败，原隔离标识未保存更改：${normalized}当前隔离标识未被改动，请切回原隔离标识后再到「数据管理」页导出原始数据帧备份或重试。`;
            }
            return appendExportBackupHint(`手动填表前自动修复提交失败，未保存更改：${withFloor}`);
        }
        if (kind.type === 'postcondition_failed') {
            const detail = String(kind.error || '重新加载或后置校验失败').trim();
            const scopePrefix = kind.scopeChangeKind === 'chat' ? '原聊天' : '';
            const withFloor = joinFloor(detail, formatFloorSuffix(kind.summary.sourceMessageIndex, detail, scopePrefix));
            const normalized = /[。！？]$/.test(withFloor) ? withFloor : `${withFloor}。`;
            if (kind.scopeChangeKind === 'chat') {
                return `原聊天的历史修复已保存并留有备份，但后续检查或重新加载失败：${normalized}当前聊天未改动，请回到原聊天核对数据后再试。`;
            }
            if (kind.scopeChangeKind === 'isolation') {
                return `原隔离标识的历史修复已保存并留有备份，但后续检查或重新加载失败：${normalized}当前隔离标识未改动，请切回原隔离标识核对数据后再试。`;
            }
            return `修复已保存，但后续检查或重新加载失败：${normalized}请重新加载当前聊天核对数据后再试。`;
        }
        if (kind.type === 'exception') {
            const detail = kind.error instanceof Error ? kind.error.message : String(kind.error || '未知异常');
            return appendExportBackupHint(`手动填表前自动修复发生异常，未继续填表：${detail.trim()}`);
        }
        return appendExportBackupHint(`手动填表前已完成自动修复，但修复后重新检查仍未通过：${kind.violation}`);
    };

    const hasMalformedZeroRootV2Frame = (chat: any[]): boolean => hasMalformedV2FrameInChat_ACU(chat, isolationKey);

    let emptyTableBlockedByRecoveryBackup = false;

    const healthViolation = async (chat: any[]): Promise<string | null> => {
        emptyTableBlockedByRecoveryBackup = false;
        const multiRoot = assertSingleActiveFullCheckpointV2_ACU(chat, isolationKey, 'orchestrateManualUpdate:anchor_preflight');
        if (multiRoot) return multiRoot;
        const hasCheckpointAnchor = hasAnyV2Checkpoint_ACU(chat, isolationKey);
        const hasFrames = Array.isArray(chat) && chat.some(message => message && !message.is_user && isV2TagData_ACU(readIsolatedTagData_ACU(message, isolationKey)));
        const hasMalformedV2 = hasMalformedZeroRootV2Frame(chat);
        const hasBlockingBackup = !hasCheckpointAnchor && hasAnyBlockingRecoveryBackup_ACU(chat, isolationKey);

        if (!hasCheckpointAnchor) {
            if (!hasFrames && !hasMalformedV2 && !hasBlockingBackup) {
                return null;
            }
            // 零根检测：
            // - 增量填表与手动重填续跑（checkZeroRoot=true）：除 demoted_template_only_root 正常空壳外，
            //   任何零根有帧/损坏帧/旧备份都必须进入恢复或以当前表格建档流程。
            if (options.checkZeroRoot) {
                if (!hasMalformedV2 && !hasBlockingBackup && isDemotedTemplateOnlyEmptyShellChatV2_ACU(chat, isolationKey, {
                    enabled: Boolean(settings_ACU?.dataIsolationEnabled),
                    code: String(settings_ACU?.dataIsolationCode || ''),
                })) {
                    return null;
                }
                return 'V2 orchestrateManualUpdate:anchor_preflight 检测到零根状态：该隔离键存在 V2 storage frame 但没有任何 full checkpoint 锚点，persist 层将拒绝隐式 migration checkpoint。';
            }
            // - 手动重填（clearBeforeUpdate=true 且非续跑，checkZeroRoot=false）：
            //   1) 表格为空、只剩带数据或不可还原旧备份（K3）时必须拦截，不得静默用模板空根覆盖；
            if (hasBlockingBackup) {
                return 'V2 orchestrateManualUpdate:anchor_preflight 检测到零根状态且留有带数据的旧备份，需由用户选择处理方式。';
            }
            //   2) 结构损坏的零根帧（容器/logEntries/checkpoint 损坏）属于 K3，不得静默覆盖；
            if (hasMalformedV2) {
                return 'V2 orchestrateManualUpdate:anchor_preflight 检测到结构损坏的零根 V2 历史记录，无法直接重填。';
            }
            //   3) 存在无完整存档的表格历史痕迹（logEntries/perSheetCheckpoints/sheetTimelineEvents/
            //      manualRefillProgress/headRevision）：
            //      - 若能脱离模板独立回放，须先以当前表格建立唯一完整存档（保留未选表、范围外数据与原记录备份）；
            //      - 若存在历史痕迹却无法读出或试读回放抛错，属于 K3，必须保持拦截且零写入，不得清理覆盖为空根；
            if (hasFrames && hasUnanchoredReplayArtifactsForChatV2_ACU(chat, isolationKey)) {
                let readableWithoutTemplate = false;
                let probeErrorText = '';
                try {
                    const probe = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                        updateRuntimeState: false,
                        allowTemporaryTemplateBaseline: false,
                        backgroundFixation: 'skip',
                    });
                    readableWithoutTemplate = Boolean(
                        probe?.data
                        && probe.baseKind !== 'temporary_template_baseline'
                        && Object.keys(probe.data).some(key => key.startsWith('sheet_')),
                    );
                } catch (error) {
                    readableWithoutTemplate = false;
                    probeErrorText = error instanceof Error ? error.message : String(error || '');
                }
                if (readableWithoutTemplate) {
                    return 'V2 orchestrateManualUpdate:anchor_preflight 检测到无完整存档但存在可读表格历史，需先建立完整存档再执行手动重填。';
                }
                return probeErrorText
                    ? `V2 orchestrateManualUpdate:anchor_preflight 检测到存在表格历史痕迹但无法读出（${probeErrorText}），无法直接重填。`
                    : 'V2 orchestrateManualUpdate:anchor_preflight 检测到存在表格历史痕迹但无法读出有效表格，无法直接重填。';
            }
            //   4) 其余无完整存档、无旧备份、无未锚定历史痕迹、结构正常的空壳帧属于手动重填清理后的
            //      合法零根中间态，放行由 clearBeforeUpdate 建立模板临时根并重填。
            return null;
        }

        // 已有 checkpoint 锚点：
        // 1) 若仅剩空表头存档（含仅表头的过渡存档）且阻挡了带数据/不可还原旧备份，也须进入用户选择
        //    （还原旧备份 / 全部从空白开始 / 取消）；只有当前实际可读出数据行时才跳过询问。
        const transitionRef = resolveV2ReplayRoot_ACU(chat, isolationKey).transitionRef;
        if (hasAnyBlockingRecoveryBackup_ACU(chat, isolationKey)) {
            let transitionHasReadableRows = false;
            if (transitionRef) {
                if (!hasPostCutoffTransitionMutations_ACU(chat, isolationKey, transitionRef)) {
                    transitionHasReadableRows = hasAnySheetDataRows_ACU(transitionRef.checkpoint.data);
                } else {
                    try {
                        const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
                            updateRuntimeState: false,
                            allowTemporaryTemplateBaseline: false,
                            backgroundFixation: 'skip',
                        });
                        transitionHasReadableRows = hasAnySheetDataRows_ACU(replay?.data);
                    } catch {
                        transitionHasReadableRows = false;
                    }
                }
            }
            if (!transitionHasReadableRows) {
                const backupEligibility = evaluateRecoveryBackupRestoreEligibility_ACU(chat, isolationKey);
                if (backupEligibility.hasAnyBackupEvidence && backupEligibility.blockedReasonCode !== 'existing_active_base') {
                    emptyTableBlockedByRecoveryBackup = true;
                    return 'V2 orchestrateManualUpdate:anchor_preflight 检测到当前表格为空（仅含模板空根）且留有旧备份，需由用户选择处理方式。';
                }
            }
        }
        // 2) 执行严格回放校验，检出兼容宽容只读、临时补锚等平时正常显示但严格写入会被拦的状态。
        if (hasFrames || hasMalformedV2) {
            const validation = await validateCurrentChatTableRecovery_ACU({ chat, isolationKey });
            if (!validation.success) {
                return 'error' in validation && validation.error ? validation.error : '当前 V2 历史无法通过严格回放检查。';
            }
            // 重填末端快照要求 full_checkpoint；过渡根能严格读取，却不能承载这次提交。
            // 增量更新不提交末端快照；这里只在新重填清理前处理，不能改写续跑会话。
            if (!options.checkZeroRoot && resolveV2ReplayRoot_ACU(chat, isolationKey).transitionRef) {
                return '当前回放起点为过渡存档，手动重填需先以当前表格建立完整存档。';
            }
        }
        return null;
    };
    const initialViolation = await healthViolation(liveChat);
    if (!chatOperationScopeMatches_ACU(initialScope)) {
        return { blockedError: '手动填表前检查期间已切换聊天，已停止填表（未写入当前聊天）。', healed: false, rewriteState };
    }
    if (!initialViolation) return { blockedError: null, healed: false, rewriteState };
    if (isStopped()) {
        return { blockedError: null, healed: false, stopped: true, rewriteState };
    }
    logWarn_ACU('[ManualUpdate] 锚点预检发现异常，尝试自动收敛：', initialViolation);

    const resolveRuntimeDataForArchive = (): TableDataObject_ACU => (
        currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object' && !Array.isArray(currentJsonTableData_ACU)
            ? (currentJsonTableData_ACU as TableDataObject_ACU)
            : ({ mate: { type: 'chatSheets', version: 1 } } as TableDataObject_ACU)
    );

    const invokeManualChoiceCallback = async (
        fallbackBlockedError: string,
    ): Promise<{
        blockedError: string | null;
        healed: boolean;
        cancelled?: boolean;
        stopped?: boolean;
        dataWasReset?: boolean;
        rewriteState: V2HistoryRewriteState_ACU;
    }> => {
        if (!options.resolveUnreadableRecoveryChoice) {
            return { blockedError: fallbackBlockedError, healed: false, rewriteState };
        }
        if (isStopped()) {
            return { blockedError: null, healed: false, stopped: true, rewriteState };
        }
        const choiceResult = await options.resolveUnreadableRecoveryChoice({
            actionText,
            isolationKey,
            scopeBefore: initialScope,
            rewriteState,
            runtimeTableData: resolveRuntimeDataForArchive(),
        });
        if (!chatOperationScopeMatches_ACU(initialScope)) {
            const savedToOriginal = rewriteState.rewriteUsed
                || choiceResult.status === 'committed'
                || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat);
            return {
                blockedError: savedToOriginal
                    ? '原聊天的处理结果已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。'
                    : '手动填表前已切换聊天，已取消历史改写与填表（未写入当前聊天）。',
                healed: false,
                rewriteState,
            };
        }
        if (choiceResult.status === 'cancelled') {
            return { blockedError: '已取消，未改动数据。', healed: false, cancelled: true, rewriteState };
        }
        if (choiceResult.status === 'stopped') {
            if ((choiceResult.outcome === 'aborted' || isStopped()) && !choiceResult.committedToOriginalChat) {
                return { blockedError: null, healed: false, stopped: true, rewriteState };
            }
            return { blockedError: choiceResult.error, healed: false, rewriteState };
        }
        if (choiceResult.status === 'committed') {
            if (isStopped()) {
                return { blockedError: null, healed: false, stopped: true, dataWasReset: choiceResult.dataWasReset, rewriteState };
            }
            const postViolation = await healthViolation(getChatArray_ACU());
            if (!chatOperationScopeMatches_ACU(initialScope)) {
                return {
                    blockedError: '原聊天的处理结果已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。',
                    healed: false,
                    rewriteState,
                };
            }
            if (postViolation) {
                return {
                    blockedError: decoratePostRewriteFailureError_ACU(
                        rewriteState,
                        formatBlockedError({ type: 'post_violation', violation: postViolation }),
                        actionText,
                    ),
                    healed: false,
                    rewriteState,
                };
            }
            return { blockedError: null, healed: true, dataWasReset: choiceResult.dataWasReset, rewriteState };
        }
        return { blockedError: fallbackBlockedError, healed: false, rewriteState };
    };

    const tryCurrentTableArchiveForManualUpdate = async (
        priorSummary: V2RecoverySummary_ACU | null,
        fallbackError?: string,
    ): Promise<{
        blockedError: string | null;
        healed: boolean;
        cancelled?: boolean;
        stopped?: boolean;
        dataWasReset?: boolean;
        rewriteState: V2HistoryRewriteState_ACU;
    }> => {
        if (isStopped()) {
            return { blockedError: null, healed: false, stopped: true, rewriteState };
        }
        const archiveAttempt = await tryAutoEstablishCurrentTableArchive_ACU({
            chat: getChatArray_ACU(),
            isolationKey,
            runtimeTableData: resolveRuntimeDataForArchive(),
            scopeBefore: initialScope,
            rewriteState,
        });
        if (archiveAttempt.outcome === 'scope_switched') {
            const err = archiveAttempt.committedToOriginalChat
                ? '原聊天的新存档已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。'
                : '手动填表前已切换聊天，已取消历史改写与填表（未写入当前聊天）。';
            return { blockedError: err, healed: false, rewriteState };
        }
        if (archiveAttempt.outcome === 'blocked') {
            const cleanedInitialViolation = initialViolation.replace(/^V2\s+\S+\s*/, '').trim();
            const detail = formatCurrentTableArchiveBlockedMessage_ACU(archiveAttempt.assessment, {
                actionText,
                priorSummary,
                fallbackError: fallbackError || (priorSummary?.message ? undefined : cleanedInitialViolation),
                extraTableData: currentJsonTableData_ACU as Record<string, any> | null,
            });
            return await invokeManualChoiceCallback(detail);
        }
        if (archiveAttempt.outcome === 'rewrite_budget_exhausted') {
            const cleanedInitialViolation = initialViolation.replace(/^V2\s+\S+\s*/, '').trim();
            return {
                blockedError: formatBlockedError({ type: 'post_violation', violation: fallbackError || cleanedInitialViolation }),
                healed: false,
                rewriteState,
            };
        }
        if (archiveAttempt.outcome === 'committed_postcondition_failed') {
            return {
                blockedError: `历史已以当前表格建立新存档并留有备份，但运行时重载失败，未继续手动填表：${archiveAttempt.commit.error || '未知错误'}`,
                healed: false,
                rewriteState,
            };
        }
        if (archiveAttempt.outcome === 'commit_failed') {
            return {
                blockedError: appendExportBackupHint(`尝试以当前表格建立新存档失败，原记录已保留：${archiveAttempt.commit.error || '未知错误'}`),
                healed: false,
                rewriteState,
            };
        }
        if (isStopped()) {
            return { blockedError: null, healed: false, stopped: true, rewriteState };
        }
        const postViolation = await healthViolation(getChatArray_ACU());
        if (!chatOperationScopeMatches_ACU(initialScope)) {
            return {
                blockedError: '原聊天的新存档已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。',
                healed: false,
                rewriteState,
            };
        }
        if (postViolation) {
            return {
                blockedError: decoratePostRewriteFailureError_ACU(
                    rewriteState,
                    formatBlockedError({ type: 'post_violation', violation: postViolation }),
                    actionText,
                ),
                healed: false,
                rewriteState,
            };
        }
        return { blockedError: null, healed: true, rewriteState };
    };

    try {
        let summary: V2RecoverySummary_ACU | null = null;
        let prepareErr: unknown;
        try {
            summary = await prepareV2Recovery_ACU({ chat: liveChat, isolationKey });
        } catch (error) {
            prepareErr = error;
        }
        if (!chatOperationScopeMatches_ACU(initialScope)) {
            return { blockedError: '手动填表前已切换聊天，已停止填表（未写入当前聊天）。', healed: false, rewriteState };
        }
        if (isStopped()) {
            return { blockedError: null, healed: false, stopped: true, rewriteState };
        }
        if (prepareErr !== undefined || !summary || !summary.planId || !summary.status.startsWith('recoverable_')) {
            if (emptyTableBlockedByRecoveryBackup) {
                return await invokeManualChoiceCallback(initialViolation);
            }
            logWarn_ACU('[ManualUpdate] 无可用旧恢复计划，尝试以当前表格建立新存档：', summary?.status || prepareErr);
            return await tryCurrentTableArchiveForManualUpdate(
                summary,
                prepareErr instanceof Error ? prepareErr.message : (prepareErr ? String(prepareErr) : undefined),
            );
        }
        // 只剩带数据的旧备份：无论手动重填还是增量填表，都须走三选一（还原备份 / 从空白开始 / 取消），
        // 不能抢先走二选一 confirmV2Recovery；未传回调时保持原有拦截、零写入。
        if (summary.status === 'recoverable_from_recovery_backup') {
            return await invokeManualChoiceCallback(formatBlockedError({ type: 'requires_confirmation', summary }));
        }
        const needsConfirmation = requiresUserConfirmationForInPlaceV2Recovery_ACU(summary);
        if (needsConfirmation) {
            if (!options.confirmV2Recovery) {
                logWarn_ACU('[ManualUpdate] 锚点自动收敛不可行（需人工确认且未提供确认回调）：', summary.status, summary.message);
                return { blockedError: formatBlockedError({ type: 'requires_confirmation', summary }), healed: false, rewriteState };
            }
            const confirmed = await options.confirmV2Recovery(summary);
            if (!chatOperationScopeMatches_ACU(initialScope)) {
                return { blockedError: '手动填表前已切换聊天，已停止填表（未写入当前聊天）。', healed: false, rewriteState };
            }
            if (isStopped()) {
                return { blockedError: null, healed: false, stopped: true, rewriteState };
            }
            if (!confirmed) {
                return { blockedError: '已取消，未改动数据。', healed: false, cancelled: true, rewriteState };
            }
        }
        if (isStopped()) {
            return { blockedError: null, healed: false, stopped: true, rewriteState };
        }
        const commitOptions = buildV2RecoveryCommitOptions_ACU(summary, needsConfirmation);
        const commitResult = Object.keys(commitOptions).length > 0
            ? await commitPreparedV2Recovery_ACU(summary.planId, commitOptions)
            : await commitPreparedV2Recovery_ACU(summary.planId);
        const savedToOriginal = commitResult.status === 'committed'
            || commitResult.status === 'committed_postcondition_failed';
        if (savedToOriginal) {
            rewriteState.rewriteUsed = true;
            rewriteState.rewriteKind = 'v2_recovery';
        }
        const scopeChangeKind = resolveScopeChangeKind(commitResult);
        if (commitResult.status === 'committed_postcondition_failed') {
            logWarn_ACU('[ManualUpdate] 锚点自动收敛已保存但后置校验/重载失败：', commitResult.error || commitResult.status);
            return { blockedError: formatBlockedError({ type: 'postcondition_failed', summary, error: commitResult.error, scopeChangeKind }), healed: false, rewriteState };
        }
        if (commitResult.status !== 'committed') {
            logWarn_ACU('[ManualUpdate] 锚点自动收敛提交失败：', commitResult.error || commitResult.status);
            return { blockedError: formatBlockedError({ type: 'commit_failed', summary, error: commitResult.error, scopeChangeKind }), healed: false, rewriteState };
        }
        if (!chatOperationScopeMatches_ACU(initialScope)) {
            return {
                blockedError: '原聊天的历史修复已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。',
                healed: false,
                rewriteState,
            };
        }
        logWarn_ACU('[ManualUpdate] 锚点自动收敛完成：', summary.message);
    } catch (error) {
        logWarn_ACU('[ManualUpdate] 锚点自动收敛异常：', error);
        return { blockedError: formatBlockedError({ type: 'exception', error }), healed: false, rewriteState };
    }
    const postViolation = await healthViolation(getChatArray_ACU());
    if (!chatOperationScopeMatches_ACU(initialScope)) {
        return {
            blockedError: '原聊天的历史修复已保存并留有备份，但期间已切换聊天，已停止手动填表（未写入当前聊天）。',
            healed: false,
            rewriteState,
        };
    }
    if (postViolation) return { blockedError: formatBlockedError({ type: 'post_violation', violation: postViolation }), healed: false, rewriteState };
    return { blockedError: null, healed: true, rewriteState };
}

type ManualRefillIsolatedDataBackup_ACU = {
    index: number;
    messageRef: any;
    isUser: boolean;
    present: boolean;
    isolatedData: unknown;
};

type ManualRefillOutOfRangeVectorBackup_ACU = {
    index: number;
    messageRef: any;
    isUser: boolean;
    isolationKey: string;
    present: boolean;
    summaryVectorIndexFrame: unknown;
};

type ManualRefillChatIdentity_ACU = {
    storageIdentity: string;
    chatFileIdentifier: string;
    isolationKey: string;
};

type ManualRefillPreCleanupBackup_ACU = {
    createdGuideKey?: string;
    chatIdentity: ManualRefillChatIdentity_ACU;
    chatRef: any[];
    chatLength: number;
    inRangeIsolatedData: ManualRefillIsolatedDataBackup_ACU[];
    outOfRangeVectorFrames: ManualRefillOutOfRangeVectorBackup_ACU[];
};

type ResolvedManualRefillBackupTargets_ACU =
    | {
        ok: true;
        inRangeTargets: Array<{ targetIndex: number; item: ManualRefillIsolatedDataBackup_ACU }>;
        outOfRangeTargets: Array<{ targetIndex: number; item: ManualRefillOutOfRangeVectorBackup_ACU }>;
    }
    | { ok: false; reason: string };

function cloneJsonValue_ACU<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function captureManualRefillChatIdentity_ACU(
    chat: any[] | null | undefined,
    isolationKey: string,
): ManualRefillChatIdentity_ACU {
    return {
        storageIdentity: getActiveChatStorageIdentity_ACU(Array.isArray(chat) ? chat : []),
        chatFileIdentifier: String(currentChatFileIdentifier_ACU || '').trim(),
        isolationKey,
    };
}

function checkManualRefillChatIdentity_ACU(
    chat: any[] | null | undefined,
    expected: ManualRefillChatIdentity_ACU,
): { sameChat: true } | { sameChat: false; reason: 'chat_switched' | 'isolation_changed' } {
    if (!Array.isArray(chat) || chat.length === 0) {
        return { sameChat: false, reason: 'chat_switched' };
    }
    const currentStorageIdentity = getActiveChatStorageIdentity_ACU(chat);
    if (
        expected.storageIdentity
        && currentStorageIdentity
        && currentStorageIdentity !== expected.storageIdentity
    ) {
        return { sameChat: false, reason: 'chat_switched' };
    }
    const currentFileId = String(currentChatFileIdentifier_ACU || '').trim();
    if (expected.chatFileIdentifier !== currentFileId) {
        return { sameChat: false, reason: 'chat_switched' };
    }
    if (getCurrentIsolationKey_ACU() !== expected.isolationKey) {
        return { sameChat: false, reason: 'isolation_changed' };
    }
    return { sameChat: true };
}

function snapshotMessageIsolatedData_ACU(
    chat: any[],
    messageIndices: number[],
): ManualRefillIsolatedDataBackup_ACU[] {
    return messageIndices.map((index) => {
        const message = Array.isArray(chat) ? chat[index] : null;
        const present = Boolean(
            message && typeof message === 'object'
            && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData')
            && message.TavernDB_ACU_IsolatedData !== undefined,
        );
        return {
            index,
            messageRef: message && typeof message === 'object' ? message : null,
            isUser: Boolean(message?.is_user),
            present,
            isolatedData: present ? cloneJsonValue_ACU(message.TavernDB_ACU_IsolatedData) : undefined,
        };
    });
}

function snapshotManualRefillPreCleanupBackup_ACU(
    chat: any[],
    refillCleanupIndices: number[],
    isolationKey: string,
): ManualRefillPreCleanupBackup_ACU {
    const safeChat = Array.isArray(chat) ? chat : [];
    const inRangeSet = new Set(refillCleanupIndices);
    const inRangeIsolatedData = snapshotMessageIsolatedData_ACU(safeChat, refillCleanupIndices);
    const outOfRangeVectorFrames: ManualRefillOutOfRangeVectorBackup_ACU[] = [];
    for (let index = 0; index < safeChat.length; index += 1) {
        if (inRangeSet.has(index)) continue;
        const message = safeChat[index];
        if (!message || message.is_user) continue;
        const tagData = readIsolatedTagData_ACU(message, isolationKey);
        if (!isV2TagData_ACU(tagData)) continue;
        const present = Object.prototype.hasOwnProperty.call(tagData.storageFrame, 'summaryVectorIndexFrame')
            && tagData.storageFrame.summaryVectorIndexFrame !== undefined;
        outOfRangeVectorFrames.push({
            index,
            messageRef: message,
            isUser: false,
            isolationKey,
            present,
            summaryVectorIndexFrame: present ? cloneJsonValue_ACU(tagData.storageFrame.summaryVectorIndexFrame) : undefined,
        });
    }
    return {
        chatIdentity: captureManualRefillChatIdentity_ACU(safeChat, isolationKey),
        chatRef: safeChat,
        chatLength: safeChat.length,
        inRangeIsolatedData,
        outOfRangeVectorFrames,
    };
}

function resolveSingleBackupMessageIndex_ACU(
    chat: any[],
    backup: ManualRefillPreCleanupBackup_ACU,
    item: { index: number; messageRef: any; isUser: boolean },
    allowIndexFallbackForFreshArray: boolean,
): number {
    if (item.messageRef && typeof item.messageRef === 'object') {
        if (chat[item.index] === item.messageRef) {
            return item.index;
        }
        const movedIndex = chat.indexOf(item.messageRef);
        if (movedIndex >= 0 && Boolean(chat[movedIndex]?.is_user) === item.isUser) {
            return movedIndex;
        }
        // 同一聊天数组实例里找不到原消息对象引用：该楼层已被删除或替换，严禁按旧下标覆盖其他楼层。
        if (chat === backup.chatRef) {
            return -1;
        }
    }
    if (
        allowIndexFallbackForFreshArray
        && chat.length === backup.chatLength
        && item.index >= 0
        && item.index < chat.length
        && chat[item.index]
        && typeof chat[item.index] === 'object'
        && Boolean(chat[item.index].is_user) === item.isUser
    ) {
        return item.index;
    }
    return -1;
}

function resolveManualRefillBackupTargets_ACU(
    chat: any[] | null | undefined,
    backup: ManualRefillPreCleanupBackup_ACU,
    allowIndexFallbackForFreshArray = true,
): ResolvedManualRefillBackupTargets_ACU {
    if (!Array.isArray(chat) || chat.length === 0) {
        return { ok: false, reason: '聊天记录为空' };
    }
    const usedIndices = new Set<number>();
    const inRangeTargets: Array<{ targetIndex: number; item: ManualRefillIsolatedDataBackup_ACU }> = [];
    for (const item of backup.inRangeIsolatedData) {
        const targetIndex = resolveSingleBackupMessageIndex_ACU(chat, backup, item, allowIndexFallbackForFreshArray);
        if (targetIndex < 0 || usedIndices.has(targetIndex)) {
            return { ok: false, reason: `原重填楼层 #${item.index} 已被删除或无法可靠对应` };
        }
        usedIndices.add(targetIndex);
        inRangeTargets.push({ targetIndex, item });
    }
    const outOfRangeTargets: Array<{ targetIndex: number; item: ManualRefillOutOfRangeVectorBackup_ACU }> = [];
    for (const item of backup.outOfRangeVectorFrames) {
        const targetIndex = resolveSingleBackupMessageIndex_ACU(chat, backup, item, allowIndexFallbackForFreshArray);
        if (targetIndex < 0 || usedIndices.has(targetIndex)) {
            return { ok: false, reason: `原范围外索引楼层 #${item.index} 已被删除或无法可靠对应` };
        }
        const tagData = readIsolatedTagData_ACU(chat[targetIndex], item.isolationKey);
        if (!isV2TagData_ACU(tagData)) {
            return { ok: false, reason: `原范围外索引楼层 #${item.index} 不再包含有效的 V2 存储帧` };
        }
        usedIndices.add(targetIndex);
        outOfRangeTargets.push({ targetIndex, item });
    }
    return { ok: true, inRangeTargets, outOfRangeTargets };
}

function restoreManualRefillBackupTargets_ACU(
    chat: any[],
    targets: {
        inRangeTargets: Array<{ targetIndex: number; item: ManualRefillIsolatedDataBackup_ACU }>;
        outOfRangeTargets: Array<{ targetIndex: number; item: ManualRefillOutOfRangeVectorBackup_ACU }>;
    },
): void {
    for (const { targetIndex, item } of targets.inRangeTargets) {
        const message = chat[targetIndex];
        if (!message || typeof message !== 'object') continue;
        if (!item.present) {
            delete message.TavernDB_ACU_IsolatedData;
            continue;
        }
        message.TavernDB_ACU_IsolatedData = cloneJsonValue_ACU(item.isolatedData);
    }
    for (const { targetIndex, item } of targets.outOfRangeTargets) {
        const message = chat[targetIndex];
        const tagData = readIsolatedTagData_ACU(message, item.isolationKey);
        if (!isV2TagData_ACU(tagData)) continue;
        if (!item.present) {
            delete tagData.storageFrame.summaryVectorIndexFrame;
            continue;
        }
        tagData.storageFrame.summaryVectorIndexFrame = cloneJsonValue_ACU(item.summaryVectorIndexFrame) as any;
    }
}

function verifyManualRefillBackupTargetsApplied_ACU(
    chat: any[],
    targets: {
        inRangeTargets: Array<{ targetIndex: number; item: ManualRefillIsolatedDataBackup_ACU }>;
        outOfRangeTargets: Array<{ targetIndex: number; item: ManualRefillOutOfRangeVectorBackup_ACU }>;
    },
): boolean {
    for (const { targetIndex, item } of targets.inRangeTargets) {
        const message = chat[targetIndex];
        if (!message || typeof message !== 'object') return false;
        const actualPresent = Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData')
            && message.TavernDB_ACU_IsolatedData !== undefined;
        if (actualPresent !== item.present) return false;
        if (item.present && JSON.stringify(message.TavernDB_ACU_IsolatedData) !== JSON.stringify(item.isolatedData)) {
            return false;
        }
    }
    for (const { targetIndex, item } of targets.outOfRangeTargets) {
        const message = chat[targetIndex];
        const tagData = readIsolatedTagData_ACU(message, item.isolationKey);
        if (!isV2TagData_ACU(tagData)) return false;
        const actualPresent = Object.prototype.hasOwnProperty.call(tagData.storageFrame, 'summaryVectorIndexFrame')
            && tagData.storageFrame.summaryVectorIndexFrame !== undefined;
        if (actualPresent !== item.present) return false;
        if (
            item.present
            && JSON.stringify(tagData.storageFrame.summaryVectorIndexFrame) !== JSON.stringify(item.summaryVectorIndexFrame)
        ) {
            return false;
        }
    }
    return true;
}

function buildNextManualRefillSessionSnapshot_ACU(
    current: ManualRefillSessionStateV1_ACU,
    bucket: {
        saveTargetIndex: number;
        messageIndices: number[];
        sheetKeys: string[];
        committedBucketCount: number;
    },
): ManualRefillSessionStateV1_ACU {
    const now = Date.now();
    const next = cloneJsonValue_ACU(current);
    next.status = 'in_progress';
    next.updatedAt = now;
    const targetSet = new Set(next.targetSheetKeys);
    for (const sheetKey of bucket.sheetKeys) {
        if (!targetSet.has(sheetKey)) continue;
        const prev = next.perSheetProgress[sheetKey];
        const prevIndex = prev ? prev.lastCommittedMessageIndex : -1;
        next.perSheetProgress[sheetKey] = {
            lastCommittedMessageIndex: Math.max(prevIndex, bucket.saveTargetIndex),
            committedBatchCount: (prev?.committedBatchCount ?? 0) + 1,
            updatedAt: now,
        };
    }
    return next;
}

/**
 * 手动更新编排（纯业务逻辑）
 * 从 handleManualUpdate_ACU 提取。不驱动 UI，只返回结果。
 * presentation 层负责：收集 manualSelection、设置 manualExtraHint、刷新 UI、显示 toast、弹出确认框。
 *
 * @param targetKeys 手动选择的目标表格键列表
 * @param processBatch 批处理执行回调
 * @param refreshData 数据刷新回调
 * @param options 可选参数：
 *   - clearBeforeUpdate: 兼容旧调用名；启用事务式手动重填。普通可回放路径按 bucket 原子替换历史增量；仅跨 checkpoint 特例会预清理并等待最终 snapshot。
 *   - resumeSession / resumeRunId: 断点续跑已持久化的 manualRefillSessionV1，跳过已完成批次且不重新清理历史。
 */
export async function orchestrateManualUpdate_ACU(
    targetKeys: string[],
    processBatch: (indices: number[], mode: string, options: any) => Promise<BatchUpdateResult>,
    refreshData: () => Promise<void>,
    options: {
        clearBeforeUpdate?: boolean;
        /** 从已持久化的 manualRefillSessionV1 断点续跑（跳过已完成表与批次，不重新清理）。 */
        resumeSession?: boolean;
        /** 可选指定续跑的会话 runId；传入时必须与持久化会话精确匹配。 */
        resumeRunId?: string;
        onProgress?: (event: CardUpdateProgressEvent) => void;
        /**
         * UI 确认前的 runtime 键快照（可选）。
         * 提供时，orchestrator 在破坏性清理（clearManualRefillSheetDataInRange_ACU）
         * 之前重新校验当前 runtime 与快照的一致性；runtime 若在确认期间被 purge
         * 或表集合变化，直接 fail-closed 阻断，防止对已失效目标执行破坏性重填。
         */
        executionSnapshot?: { sheetKeys: string[] };
        /** 需确认的 V2 恢复计划确认回调（可选，由界面层注入）。 */
        confirmV2Recovery?: (summary: V2RecoverySummary_ACU) => Promise<boolean>;
        /** 自动建档受阻或表格为空只剩旧备份时的统一选择回调（可选，由界面层注入）。 */
        resolveUnreadableRecoveryChoice?: (request: ManualV2UnreadableChoiceRequest_ACU) => Promise<ManualV2UnreadableChoiceResult_ACU>;
        /** 可选任务停止信号；停止后不再提交尚未提交的历史改写。 */
        abortSignal?: AbortSignal;
    } = {},
): Promise<ManualUpdateResult> {
    let committedBucketCount = 0;
    let stagedBucketCount = 0;
    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    let manualRefillSession: ManualRefillSessionStateV1_ACU | null = null;
    let resumedFromSession = false;
    // 跨根 staging 作用域（仅 manualRefillEnabled 且跨根时启用；提升到函数级以便
    // chunk 循环内 settle 与收尾共用）。non-null 断言仅在 requiresBoundaryStaging
    // 分支内使用，普通路径保持 null。
    let boundaryPlan: TableFillBoundaryStagingPlan_ACU | null = null;
    let stagingRun: TableFillStagingRunContext_ACU | null = null;
    let stagingSession: TableFillStagingSession_ACU | null = null;
    let boundaryCommitted = false;
    let boundaryPublishFailed = false;
    // 破坏性清理是否已开始。零提交失败会恢复清理前范围内数据与范围外索引帧；
    // 一旦已有 bucket 计入完成，就不再回滚清理，只按已提交事实对齐运行时（#18 问题四）。
    let refillCleanupStarted = false;
    let refillCleanupBackup: ManualRefillPreCleanupBackup_ACU | null = null;
    let manualRefillStartChatIdentity: ManualRefillChatIdentity_ACU | null = null;
    let manualRefillSummarySourceTableKeys: string[] = [];
    const manualRewriteState: V2HistoryRewriteState_ACU = createV2HistoryRewriteState_ACU();
    let retainedArchiveRowsDueToUnreadablePreRange = false;
    const finalizeManualUpdateResult = (result: ManualUpdateResult): ManualUpdateResult => {
        if (result.success || result.cancelled || !manualRewriteState.rewriteUsed) {
            return result;
        }
        return {
            ...result,
            error: decoratePostRewriteFailureError_ACU(manualRewriteState, result.error || '手动填表未完成。', '手动填表'),
        };
    };
    const buildManualRefillFailureResult = (errorMessage: string): ManualUpdateResult => ({
        success: false,
        error: decoratePostRewriteFailureError_ACU(manualRewriteState, errorMessage, '手动填表'),
        ...(committedBucketCount > 0 ? { committedBucketCount, dataCommitted: true } : {}),
        ...(manualRefillSession ? { manualRefillSessionRunId: manualRefillSession.runId } : {}),
        ...(resumedFromSession ? { resumedFromSession: true } : {}),
        ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
    });
    const failManualRefillSession = async (failureError: string): Promise<ManualUpdateResult> => {
        if (stagingSession && !boundaryCommitted) {
            try {
                await stagingSession.discard();
            } catch (discardError) {
                logWarn_ACU('[Manual Refill] 失败后丢弃未汇合的跨根 staging 异常:', discardError);
            }
            stagingSession = null;
        }
        stagedBucketCount = 0;
        if (refillCleanupStarted && !boundaryCommitted && committedBucketCount === 0 && refillCleanupBackup) {
            const liveChatBeforeRestore = getChatArray_ACU();
            const identityBeforeRestore = checkManualRefillChatIdentity_ACU(liveChatBeforeRestore, refillCleanupBackup.chatIdentity);
            if (!identityBeforeRestore.sameChat) {
                const switchReason = 'reason' in identityBeforeRestore ? identityBeforeRestore.reason : 'chat_switched';
                logWarn_ACU('[Manual Refill] 零提交失败时检测到聊天或隔离域已切换，跳过恢复写回，避免污染其他聊天。');
                return buildManualRefillFailureResult(
                    switchReason === 'isolation_changed'
                        ? `${failureError} 检测到隔离标签已切换，已停止写回原隔离域恢复数据，未改动当前数据。`
                        : `${failureError} 检测到聊天已切换，已停止写回原聊天恢复数据，未改动当前聊天；原聊天本次已清理的数据未能自动恢复。`,
                );
            }
            const resolvedTargets = resolveManualRefillBackupTargets_ACU(liveChatBeforeRestore, refillCleanupBackup, true);
            if (!resolvedTargets.ok) {
                const mapReason = 'reason' in resolvedTargets ? resolvedTargets.reason : '无法对应原楼层';
                logWarn_ACU('[Manual Refill] 零提交失败时检测到楼层结构变化，无法可靠对应原楼层，停止写回:', mapReason);
                return buildManualRefillFailureResult(
                    `${failureError} 当前聊天楼层结构已发生变化（${mapReason}），已停止写回恢复数据以避免覆盖错误楼层；原数据未能自动恢复。`,
                );
            }
            const MAX_RESTORE_SAVE_ATTEMPTS = 2;
            restoreManualRefillBackupTargets_ACU(liveChatBeforeRestore, resolvedTargets);
            if (refillCleanupBackup.createdGuideKey !== undefined) {
                clearChatSheetGuideDataForIsolationKey_ACU({ chat: liveChatBeforeRestore, isolationKey: refillCleanupBackup.createdGuideKey });
            }
            let restoreSaved = false;
            let restoreSaveError: any = null;
            let switchedDuringRetry = false;
            for (let attempt = 1; attempt <= MAX_RESTORE_SAVE_ATTEMPTS; attempt += 1) {
                if (attempt > 1 && !checkManualRefillChatIdentity_ACU(getChatArray_ACU(), refillCleanupBackup.chatIdentity).sameChat) {
                    switchedDuringRetry = true;
                    break;
                }
                try {
                    await saveChatToHostStrict_ACU();
                    restoreSaved = true;
                    restoreSaveError = null;
                    break;
                } catch (restoreError: any) {
                    restoreSaveError = restoreError;
                    logError_ACU(
                        `[Manual Refill] 零提交失败后恢复清理前数据与索引保存失败（第 ${attempt}/${MAX_RESTORE_SAVE_ATTEMPTS} 次）:`,
                        restoreError,
                    );
                }
            }
            if (switchedDuringRetry) {
                logWarn_ACU('[Manual Refill] 恢复保存重试期间检测到聊天已切换，已停止重试，未改动当前聊天。');
                return buildManualRefillFailureResult(
                    `${failureError} 恢复保存重试期间检测到聊天已切换，已停止保存，未改动当前聊天。`,
                );
            }
            if (!restoreSaved) {
                // 保留内存中已还原的原数据与原索引，不回退到已清理态，也不调用 loadAllChatMessages_ACU 覆盖内存；
                // 后续任意一次聊天保存成功即可把这份原数据落盘。
                if (checkManualRefillChatIdentity_ACU(getChatArray_ACU(), refillCleanupBackup.chatIdentity).sameChat) {
                    try {
                        await refreshData();
                    } catch (refreshError) {
                        logWarn_ACU('[Manual Refill] 恢复保存失败后刷新运行时数据失败:', refreshError);
                    }
                }
                const restoreReason = restoreSaveError?.message || String(restoreSaveError || '保存失败');
                return buildManualRefillFailureResult(
                    `${failureError} 原数据已在当前页面还原，但保存失败，请先不要刷新或切换聊天，重新保存成功后才算恢复（失败原因：${restoreReason}）。`,
                );
            }
            let reloadFailed = false;
            try {
                await loadAllChatMessages_ACU();
            } catch (reloadError) {
                reloadFailed = true;
                logWarn_ACU('[Manual Refill] 恢复保存后重新同步聊天消息失败:', reloadError);
            }
            const postReloadChat = getChatArray_ACU();
            if (!checkManualRefillChatIdentity_ACU(postReloadChat, refillCleanupBackup.chatIdentity).sameChat) {
                logWarn_ACU('[Manual Refill] 恢复保存后检测到聊天已切换，跳过后续刷新。');
                return buildManualRefillFailureResult(
                    `${failureError} 恢复保存后检测到聊天已切换，未能校验原聊天恢复状态，未改动当前聊天。`,
                );
            }
            const postReloadTargets = resolveManualRefillBackupTargets_ACU(postReloadChat, refillCleanupBackup, true);
            const verified = !reloadFailed
                && postReloadTargets.ok
                && verifyManualRefillBackupTargetsApplied_ACU(postReloadChat, postReloadTargets);
            if (!verified) {
                // 若宿主读回仍不一致且仍可可靠对应原楼层，把内存重新还原为清理前原数据与原索引并保留在当前页面，防止丢失最后一份副本。
                if (postReloadTargets.ok) {
                    restoreManualRefillBackupTargets_ACU(postReloadChat, postReloadTargets);
                }
                try {
                    await refreshData();
                } catch (refreshError) {
                    logWarn_ACU('[Manual Refill] 恢复校验不一致后刷新运行时数据失败:', refreshError);
                }
                return buildManualRefillFailureResult(
                    `${failureError} 原数据已在当前页面还原，但保存失败（保存后校验发现聊天存储与内存不一致），请先不要刷新或切换聊天，重新保存成功后才算恢复。`,
                );
            }
            try {
                await refreshData();
            } catch (refreshError) {
                logWarn_ACU('[Manual Refill] 恢复后刷新运行时数据失败:', refreshError);
            }
            return buildManualRefillFailureResult(`${failureError} 已恢复清理前的表格数据与索引。`);
        }

        const shouldRefreshCurrentChat = !refillCleanupBackup
            || checkManualRefillChatIdentity_ACU(getChatArray_ACU(), refillCleanupBackup.chatIdentity).sameChat;
        if (shouldRefreshCurrentChat) {
            try {
                await loadAllChatMessages_ACU();
                if (boundaryPublishFailed && isSqliteMode()) {
                    await reloadStorageProvider();
                }
                await refreshData();
            } catch (refreshError) {
                logWarn_ACU('[Manual Refill] 失败后刷新运行时数据失败:', refreshError);
            }
        }
        if (refillCleanupStarted && committedBucketCount > 0) {
            return buildManualRefillFailureResult(
                `${failureError} 已有 ${committedBucketCount} 个批次计入完成，已保留已完成批次，未自动恢复已清理的旧数据（已清理的数据不可恢复）。`,
            );
        }
        return buildManualRefillFailureResult(failureError);
    };
    // 前段进度包含成功的空响应，和实际暂存的表一起保存。仅严格落盘后推进会话，
    // 即使随后运行时发布失败，也不可再恢复清理前的快照。
    const settleStagingBoundary = async (
        run: TableFillStagingRunContext_ACU,
        fullIndex: number,
        pendingSession: ManualRefillSessionStateV1_ACU,
    ): Promise<SettleStagedBoundaryResult_ACU> => {
        const settleResult = await settleStagedBoundaryAndPublish_ACU(
            run, fullIndex, stagingSession, options.abortSignal, undefined, pendingSession,
        );
        stagingSession = null;
        if (settleResult.ok || ('persistedToChat' in settleResult && settleResult.persistedToChat)) {
            boundaryCommitted = true;
            boundaryPublishFailed = !settleResult.ok;
            manualRefillSession = pendingSession;
            committedBucketCount += stagedBucketCount;
        }
        stagedBucketCount = 0;
        return settleResult;
    };

    const runManualUpdateBody = async (): Promise<ManualUpdateResult> => {
    try {
        if (isAutoUpdatingCard_ACU) {
            return { success: false, error: '数据库更新正在进行中，请稍候...' };
        }

        if (!coreApisAreReady_ACU) {
            return { success: false, error: 'API未就绪。' };
        }

        const apiIsConfigured = (settings_ACU.apiMode === 'custom' && (settings_ACU.apiConfig.useMainApi || (settings_ACU.apiConfig.url && settings_ACU.apiConfig.model))) || (settings_ACU.apiMode === 'tavern' && settings_ACU.tavernProfile);
        if (!apiIsConfigured) {
            return { success: false, error: 'API未配置，无法更新数据库。' };
        }

        await loadAllChatMessages_ACU();
        await refreshData();

        if (!currentJsonTableData_ACU) {
            return { success: false, error: '数据库未加载。' };
        }
        const liveChat = getChatArray_ACU();
        if (!liveChat || liveChat.length === 0) {
            return { success: false, error: '聊天记录为空，无法更新。' };
        }

        const allAiMessageIndices = liveChat
            .map((msg: any, index: number) => !msg.is_user ? index : -1)
            .filter((index: number) => index !== -1);

        if (allAiMessageIndices.length === 0) {
            return { success: false, error: '尚未检测到AI回复，无法执行手动更新。' };
        }

        if (!targetKeys.length) {
            return { success: false, error: '未选择需要更新的表格。' };
        }

        const manualRefillEnabled = options.clearBeforeUpdate === true;
        const resumeRequested = options.resumeSession === true
            || (typeof options.resumeRunId === 'string' && options.resumeRunId.trim().length > 0);
        if (resumeRequested && !manualRefillEnabled) {
            return { success: false, error: '手动重填续跑必须启用 clearBeforeUpdate 模式。' };
        }

        // 锚点预检（健康检查 + 自动收敛 / K2 以当前表格建立新存档）：多根 / 零根有帧 /
        // 兼容只读或临时补锚等形态在首次 AI 调用（processBatch）前先尝试修复或建档；
        // 无法自愈才阻断，避免先付完 AI 费用才撞 persist 层 fail-fast。
        const preflightIsolationKey = getCurrentIsolationKey_ACU();
        const preflightScope = captureChatOperationScope_ACU(liveChat, preflightIsolationKey);
        const anchorHealth = await ensureManualRefillAnchorHealth_ACU(liveChat, preflightIsolationKey, {
            checkZeroRoot: !manualRefillEnabled || resumeRequested,
            rewriteState: manualRewriteState,
            actionText: manualRefillEnabled ? '手动重填' : '手动填表',
            confirmV2Recovery: options.confirmV2Recovery,
            resolveUnreadableRecoveryChoice: options.resolveUnreadableRecoveryChoice,
            shouldAbort: () => Boolean(options.abortSignal?.aborted || wasStoppedByUser_ACU),
        });
        if (anchorHealth.cancelled) {
            return {
                success: false,
                cancelled: true,
                error: anchorHealth.blockedError || '已取消，未改动数据。',
            };
        }
        if (anchorHealth.stopped) {
            return {
                success: false,
                outcome: 'stopped',
                error: manualRewriteState.rewriteUsed
                    ? decoratePostRewriteFailureError_ACU(manualRewriteState, '手动填表已停止。', '手动填表')
                    : '手动填表已停止，未改动数据。',
            };
        }
        if (anchorHealth.blockedError) {
            return { success: false, error: anchorHealth.blockedError };
        }
        if (anchorHealth.healed) {
            if (!chatOperationScopeMatches_ACU(preflightScope)) {
                return {
                    success: false,
                    error: '期间已切换聊天，已停止手动填表（未写入当前聊天）。',
                };
            }
            if (options.abortSignal?.aborted || wasStoppedByUser_ACU) {
                return {
                    success: false,
                    outcome: 'stopped',
                    error: decoratePostRewriteFailureError_ACU(manualRewriteState, '手动填表已停止。', '手动填表'),
                };
            }
            // 自动收敛或建立新存档可能改变回放输出，重填基线必须基于最新状态。
            await refreshData();
            if (!chatOperationScopeMatches_ACU(preflightScope)) {
                return {
                    success: false,
                    error: '期间已切换聊天，已停止手动填表（未写入当前聊天）。',
                };
            }
            if (!currentJsonTableData_ACU) {
                return {
                    success: false,
                    error: '锚点自动收敛后数据库未能重新加载。',
                };
            }
        }

        // 手动更新读手动面板自己的层数与分批参数；自动填表的阈值/批大小不进入手动路径。
        const uiThreshold = resolveManualUpdateContextDepth_ACU();
        const uiBatchSize = resolveManualUpdateBatchSize_ACU();
        const uiSkip = settings_ACU.skipUpdateFloors || 0;

        // 手动路径与自动调度同口径：skip 与层数只数可填楼，填表楼层不含工具楼与旁白。
        // 清理范围覆盖首末可填楼之间的全部 !is_user 楼，旧版本写在工具楼上的选中表数据一并清掉，避免回放叠加。
        const contextScopeIndices = selectFillEligibleIndices_ACU(
            liveChat, allAiMessageIndices, 0, uiSkip, index => !isNonFillAiFloor_ACU(liveChat[index]),
        ).slice(uiThreshold > 0 ? -uiThreshold : 0);
        const refillCleanupIndices = contextScopeIndices.length > 0
            ? allAiMessageIndices.filter(index => index >= contextScopeIndices[0] && index <= contextScopeIndices[contextScopeIndices.length - 1])
            : [];

        if (!resumeRequested && !contextScopeIndices.length) {
            return { success: false, error: '未找到可用的上下文进行手动更新，请检查阈值或跳过楼层设置。' };
        }

        const templateData = parseTableTemplateJson_ACU({ stripSeedRows: true }) || {};
        // 最终 commit 只能消费本次会话开始时解析出的模板，不能在 bucket 已写入后重新读取
        // chat override / profile 全局模板；后者在长事务期间变化会让 fallback 根与本次重填依据脱节。
        const refillTemplate = manualRefillEnabled
            ? resolveManualRefillTemplateData_ACU(liveChat, getCurrentIsolationKey_ACU())
            : null;
        const frozenManualRefillTemplateData = refillTemplate?.templateData ?? null;
        const manualRefillTemplateFingerprint = manualRefillEnabled
            ? getTableDataFingerprint_ACU(frozenManualRefillTemplateData || templateData || {})
            : '';

        let effectiveRangeIndices = contextScopeIndices;
        let effectiveRefillCleanupIndices = refillCleanupIndices;
        let effectiveBatchSize = uiBatchSize;

        if (resumeRequested) {
            const sessionRead = readManualRefillSession_ACU(liveChat, preflightIsolationKey);
            if (sessionRead.status === 'corrupted') {
                return {
                    success: false,
                    error: `手动重填续跑失败：存档进度元数据损坏（楼层 #${sessionRead.messageIndex}）：${sessionRead.error}`,
                };
            }
            if (sessionRead.status === 'none') {
                return {
                    success: false,
                    error: '手动重填续跑失败：当前聊天不存在可续跑的手动重填会话。',
                };
            }
            const loadedSession = sessionRead.session;
            if (options.resumeRunId && loadedSession.runId !== options.resumeRunId) {
                return {
                    success: false,
                    error: `手动重填续跑失败：会话 runId 不匹配（期望 ${options.resumeRunId}，实际 ${loadedSession.runId}）。`,
                };
            }
            if (loadedSession.status === 'completed') {
                return {
                    success: false,
                    error: '手动重填续跑失败：该手动重填会话已完成，无法再次续跑。',
                };
            }
            const sortedRequestedKeys = [...new Set(targetKeys)].sort();
            const sortedStoredKeys = [...new Set(loadedSession.targetSheetKeys)].sort();
            if (sortedRequestedKeys.length !== sortedStoredKeys.length
                || sortedRequestedKeys.some((key, index) => key !== sortedStoredKeys[index])) {
                return {
                    success: false,
                    error: '手动重填续跑失败：目标表集合与已保存会话不一致，请核对后重新发起手动重填。',
                };
            }
            if (loadedSession.templateFingerprint !== manualRefillTemplateFingerprint) {
                return {
                    success: false,
                    error: '手动重填续跑失败：当前模板指纹与已保存会话不一致，已拒绝续跑。',
                };
            }
            const invalidRangeIndex = loadedSession.rangeIndices.find(
                idx => !Number.isInteger(idx) || idx < 0 || idx >= liveChat.length || liveChat[idx]?.is_user || isNonFillAiFloor_ACU(liveChat[idx]),
            );
            if (loadedSession.rangeIndices.length === 0 || invalidRangeIndex !== undefined) {
                return {
                    success: false,
                    error: `手动重填续跑失败：聊天楼层拓扑已变化，原重填范围楼层 #${invalidRangeIndex ?? 'none'} 不再有效。`,
                };
            }
            manualRefillSession = cloneJsonValue_ACU({
                ...loadedSession,
                status: 'in_progress',
            });
            resumedFromSession = true;
            effectiveRangeIndices = [...loadedSession.rangeIndices];
            effectiveBatchSize = loadedSession.batchSize;
            effectiveRefillCleanupIndices = allAiMessageIndices.filter(
                index => index >= effectiveRangeIndices[0] && index <= effectiveRangeIndices[effectiveRangeIndices.length - 1],
            );
        } else if (manualRefillEnabled) {
            const sessionNow = Date.now();
            manualRefillSession = {
                version: 1,
                kind: 'manual_refill_session',
                runId: `manual-refill-session-${sessionNow}-${Math.random().toString(36).slice(2, 8)}`,
                isolationKey: preflightIsolationKey,
                status: 'in_progress',
                rangeIndices: [...effectiveRangeIndices],
                targetSheetKeys: [...targetKeys],
                templateFingerprint: manualRefillTemplateFingerprint,
                batchSize: effectiveBatchSize,
                perSheetProgress: {},
                createdAt: sessionNow,
                updatedAt: sessionNow,
            };
        }

        const updateGroups: Record<string, ManualRuntimeUpdateGroup_ACU> = {};
        const presetGroupSlots = new Map<string, number>();
        targetKeys.forEach((sheetKey: string) => {
            const sheetIndices = resumedFromSession && manualRefillSession
                ? effectiveRangeIndices.filter(idx => idx > (manualRefillSession!.perSheetProgress[sheetKey]?.lastCommittedMessageIndex ?? -1))
                : effectiveRangeIndices;
            if (resumedFromSession && sheetIndices.length === 0) {
                return;
            }
            const tableConfig = templateData?.[sheetKey]?.updateConfig || {};
            const tableName = templateData?.[sheetKey]?.name || currentJsonTableData_ACU?.[sheetKey]?.name || '';
            const resolvedPreset = resolveTableApiPresetOverride_ACU(tableName);
            const requestOptions = resolvedPreset ? { tableApiPreset: resolvedPreset } : null;
            const tableGroupId = Number.isFinite(tableConfig?.groupId)
                ? Math.trunc(tableConfig.groupId)
                : -1;
            const presetKey = String(resolvedPreset || '');
            if (!presetGroupSlots.has(presetKey)) {
                presetGroupSlots.set(presetKey, presetGroupSlots.size);
            }
            const presetGroupSlot = presetGroupSlots.get(presetKey)!;
            // updateFrequency/contextDepth/skipFloors 属于自动更新调度参数，不进入手动路径；
            // API preset 属于请求执行契约，不同 preset 必须拆组，禁止静默采用第一张表配置。
            const groupKey = `${tableGroupId}|${sheetIndices.join(',')}|${effectiveBatchSize}|presetSlot:${presetGroupSlot}`;
            if (!updateGroups[groupKey]) {
                updateGroups[groupKey] = {
                    indices: sheetIndices,
                    batchSize: effectiveBatchSize,
                    groupId: tableGroupId,
                    sheetKeys: [],
                    requestOptions,
                };
            }
            updateGroups[groupKey].sheetKeys.push(sheetKey);
        });
        const groupKeys = Object.keys(updateGroups);

        // 破坏性/普通手动更新前 TOCTOU 复检（service 层最终准入，与 clearBeforeUpdate 无关）：
        // UI 层在调用前已复检一次，但 orchestrator 内部已跨越 loadAllChatMessages/refreshData
        // 等异步边界；runtime 可能在此间被 purge 或表集合变化。显式提供 executionSnapshot
        // 即表示调用方要求保护——无论是否重填路径，都必须在任何 AI 调用/数据写入前再次
        // 核对当前 runtime 与确认前快照，防止对确认后已失效的目标执行更新。
        // 契约：executionSnapshot 未提供（undefined）→ legacy 路径不启用保护；
        // 显式提供（即使 sheetKeys 为空/非法）→ 必须 fail-closed，禁止静默降级。
        // 快照在每个 chunk 成功提交后由 rebaselineManualUpdateSnapshotAfterTaskCommit_ACU
        // 重新对齐（本任务自身的 commit 不是外部修改），其余时刻只读。
        let manualUpdateSnapshotKeys: string[] | undefined = options.executionSnapshot?.sheetKeys;
        if (options.executionSnapshot !== undefined) {
            if (!runtimeSheetKeysMatchSnapshot_ACU(manualUpdateSnapshotKeys)) {
                logWarn_ACU('[Manual Update] runtime 在确认期间变化，已阻止手动更新（快照未匹配）。');
                return { success: false, error: '表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。' };
            }
        }
        // 手动填表先无条件清空本次范围内选中表的 checkpoint 与增量，再完全沿用自动填表语义
        // （逐 bucket 取 bucketFirstMessageIndex - 1）解析基底。初始基线保持原位，不做前移。
        // 断点续跑路径保留已提交的 bucket，不重新执行破坏性清理与建根。
        if (manualRefillEnabled) {
            // 无论向量功能是否开启或是否跳过行号收集，都预先收集纪要表清单与起始聊天身份，供重填完成后索引重建与切聊防护使用。
            manualRefillStartChatIdentity = captureManualRefillChatIdentity_ACU(liveChat, getCurrentIsolationKey_ACU());
            manualRefillSummarySourceTableKeys = collectManualRefillSummarySourceTableKeys_ACU(targetKeys);
        }
        if (manualRefillEnabled && resumedFromSession) {
            const currentIsolationKey = getCurrentIsolationKey_ACU();
            const remainingScopeIndices = [...new Set(Object.values(updateGroups).flatMap(group => group.indices))].sort((a, b) => a - b);
            if (isSqliteMode()) {
                try {
                    await ensureStorageProviderReady_ACU();
                } catch (error: any) {
                    return { success: false, error: `SQLite 运行时未就绪，已阻止续跑：${error?.message || String(error)}` };
                }
            }
            if (options.executionSnapshot !== undefined) {
                if (!runtimeSheetKeysMatchSnapshot_ACU(manualUpdateSnapshotKeys)) {
                    logWarn_ACU('[Manual Refill] runtime 在续跑前变化，已阻止手动重填续跑（快照未匹配）。');
                    return { success: false, error: '表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。' };
                }
            }
            if (remainingScopeIndices.length > 0) {
                const refillTargetIndex = remainingScopeIndices[remainingScopeIndices.length - 1];
                const originalFullIndex = getLatestV2FullCheckpointMessageIndex_ACU(liveChat, currentIsolationKey);
                // 已汇合的续跑不再跨根。所有后段沿用原根作下界，保证从根楼层
                // 起步时读到同楼层 rebase，后续 bucket 仍按首楼 - 1 推进。
                if (effectiveRangeIndices[0] < originalFullIndex) {
                    for (const group of Object.values(updateGroups)) {
                        group.mergeBaseMaxMessageIndex = originalFullIndex;
                    }
                }
                const canStageAcrossReplayRoot = originalFullIndex >= 0
                    && remainingScopeIndices[0] < originalFullIndex;
                const refillAdmission = assertWriteTargetNotBeforeReplayRoot_ACU({
                    chat: liveChat,
                    isolationKey: currentIsolationKey,
                    targetMessageIndex: refillTargetIndex,
                });
                if (!refillAdmission.allow && !canStageAcrossReplayRoot) {
                    return { success: false, error: `手动重填续跑被回放根准入阻断${refillAdmission.reason}` };
                }
                if (canStageAcrossReplayRoot) {
                    const templateFingerprint = getTableDataFingerprint_ACU(parseTableTemplateJson_ACU({ stripSeedRows: true }) || {});
                    boundaryPlan = planTableFillBoundaryStaging_ACU({
                        runKind: 'manual_refill',
                        runId: manualRefillSession!.runId,
                        chatKey: currentChatFileIdentifier_ACU,
                        isolationKey: currentIsolationKey,
                        targetSheetKeys: targetKeys,
                        templateFingerprint,
                        messageIndices: remainingScopeIndices,
                        fullCheckpointIndices: [originalFullIndex],
                    });
                    const fingerprint = readOriginalFullFrameFingerprint_ACU(liveChat, currentIsolationKey, originalFullIndex);
                    if (!fingerprint) {
                        return { success: false, error: `手动重填续跑无法读取原 full checkpoint（#${originalFullIndex}）指纹，已停止。` };
                    }
                    stagingRun = createTableFillStagingRunContext_ACU({
                        runId: boundaryPlan.scope.runId,
                        chatKey: boundaryPlan.scope.chatKey,
                        isolationKey: boundaryPlan.scope.isolationKey,
                        targetSheetKeys: boundaryPlan.scope.targetSheetKeys,
                        originalFullIndex: boundaryPlan.scope.originalFullIndex,
                        originalFullFingerprint: fingerprint,
                        templateFingerprint: boundaryPlan.scope.templateFingerprint,
                    });
                    stagingSession = createTableFillStagingSession_ACU(stagingRun);
                }
            }
        } else if (manualRefillEnabled) {

            const currentIsolationKey = getCurrentIsolationKey_ACU();
            const refillTargetIndex = contextScopeIndices[contextScopeIndices.length - 1];
            const originalFullIndex = getLatestV2FullCheckpointMessageIndex_ACU(liveChat, currentIsolationKey);
            const canStageAcrossReplayRoot = originalFullIndex >= 0
                && contextScopeIndices.length > 0
                && contextScopeIndices[0] < originalFullIndex;
            // Task 4 破坏性清理前准入：重填会先清空范围内旧数据，若最新 full checkpoint
            // 晚于重填范围末尾，清理后写入目标早于回放根，必然撞 persist 层 fail-fast。
            // 必须在删除任何数据前阻止，避免用户数据先被清空才报错。
            // 例外：范围首个目标已早于根时，后面的跨根 staging 会把边界前 bucket 改成
            // stage_only，不写聊天帧；这时硬阻断会把「跳过最新回复后重填更早楼层」做成无解。
            const refillAdmission = assertWriteTargetNotBeforeReplayRoot_ACU({
                chat: liveChat,
                isolationKey: currentIsolationKey,
                targetMessageIndex: refillTargetIndex,
            });
            if (!refillAdmission.allow && !canStageAcrossReplayRoot) {
                logDebug_ACU(`[手动重填准入] 阻断：${refillAdmission.reason}（refillTarget=${refillTargetIndex}, isolationKey=[${currentIsolationKey || '无标签'}]）。`);
                return { success: false, error: `手动重填被回放根准入阻断${refillAdmission.reason}` };
            }
            if (!refillAdmission.allow && canStageAcrossReplayRoot) {
                logDebug_ACU(`[手动重填准入] 写目标早于回放根，改走跨根 staging：${refillAdmission.reason}（refillTarget=${refillTargetIndex}, originalFull=${originalFullIndex}）。`);
            }

            // 跨根 staging 判定：重填范围首个目标早于原 full checkpoint 时，
            // 中间 bucket 若按普通 persist 写入会撞 persist 层 fail-fast（写目标早于回放根）。
            // 必须改为边界前 stage_only（不写聊天帧）、边界处原子汇合、边界后普通 persist。
            // 例外：清理会删除该 checkpoint 时（全选表且 checkpoint.data 不含其它表），
            // staging 的「原 full 边界」前提在清理后消失，汇合必以 full_checkpoint_root_mismatch
            // fail-closed。此时禁用 staging，改走普通路径 + 清理后临时根前置，由末尾
            // commitManualRefillSheetSnapshotInRangeAtomic_ACU 以既有 fallbackRequired 分支重建根。
            let requiresBoundaryStaging = canStageAcrossReplayRoot;
            if (requiresBoundaryStaging && refillCleanupIndices.includes(originalFullIndex)) {
                // 原 checkpoint 在重填范围内：检查清理是否会删除它（checkpoint.data 的
                // sheet 键集合是否被 targetKeys 全量覆盖）。空 data 的 full 同样会被
                // purgeSheetKeysFromStorageFrameV2_ACU 整体删除，必须一并视为「将被清理」。
                const originalTag = readIsolatedTagData_ACU(liveChat[originalFullIndex], currentIsolationKey) as any;
                const originalCheckpointData = originalTag?.storageFrame?.checkpoint?.data;
                if (originalCheckpointData && typeof originalCheckpointData === 'object' && !Array.isArray(originalCheckpointData)) {
                    const checkpointSheetKeys = Object.keys(originalCheckpointData).filter(key => key.startsWith('sheet_'));
                    const targetKeySet = new Set(targetKeys);
                    const fullyCoversCheckpoint = checkpointSheetKeys.every(key => targetKeySet.has(key));
                    if (fullyCoversCheckpoint) {
                        logDebug_ACU(`[Manual Refill] 原 full checkpoint 位于重填范围内（#${originalFullIndex}）且目标表覆盖其全部数据表，清理将删除该 checkpoint；已禁用跨根 staging，改用清理后临时根前置。`);
                        requiresBoundaryStaging = false;
                    }
                }
            }
            if (requiresBoundaryStaging) {
                const templateFingerprint = getTableDataFingerprint_ACU(parseTableTemplateJson_ACU({ stripSeedRows: true }) || {});
                boundaryPlan = planTableFillBoundaryStaging_ACU({
                    runKind: 'manual_refill',
                    runId: `manual-refill-${Date.now()}`,
                    chatKey: currentChatFileIdentifier_ACU,
                    isolationKey: currentIsolationKey,
                    targetSheetKeys: targetKeys,
                    templateFingerprint,
                    messageIndices: contextScopeIndices,
                    fullCheckpointIndices: [originalFullIndex],
                });
                // stagingRun（含原 full 根指纹）在破坏性清理与 runtime 重载之后才创建：
                // 清理会改写原 full 楼层 frame 的 scheduleSummary / perSheetCheckpoints / logEntries
                // （原 full 落在重填范围内时），若在此处就冻结指纹，边界汇合必然以
                // full_checkpoint_fingerprint_mismatch 失败，且失败点在 pre 段全部 AI 调用之后。
                // 指纹只应检测 staging 期间的外部改写，不应把本任务自身的清理当作外部修改。
                logDebug_ACU(`[Manual Refill] 跨根 staging 已规划：originalFull=${originalFullIndex}, 范围 [${contextScopeIndices[0]}..${contextScopeIndices[contextScopeIndices.length - 1]}]，边界前 bucket 仅写入 staging；原 full 根指纹将在清理后冻结。`);
            }

            // 重填会先删除持久化增量，不能在 SQLite runtime 尚未 ready 时进入破坏性阶段。
            // native 路径没有 SQLite 后置条件，保持既有行为。
            if (isSqliteMode()) {
                try {
                    await ensureStorageProviderReady_ACU();
                } catch (error: any) {
                    return { success: false, error: `SQLite 运行时未就绪，已阻止重填：${error?.message || String(error)}` };
                }
            }

            // 最终准入（第二次复检）：ensureStorageProviderReady_ACU 也是异步边界，
            // 等待期间 runtime 可能被 purge/表集合变化。必须紧邻破坏性清理再次核对，
            // 覆盖“第一次复检通过 → await provider ready → 清理开始”之间的窗口。
            if (options.executionSnapshot !== undefined) {
                if (!runtimeSheetKeysMatchSnapshot_ACU(manualUpdateSnapshotKeys)) {
                    logWarn_ACU('[Manual Refill] runtime 在清理前一刻变化，已阻止破坏性重填（快照未匹配）。');
                    return { success: false, error: '表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。' };
                }
            }

            let summaryVectorCleanups: ManualRefillSummaryVectorCleanup_ACU[] = [];
            let summaryVectorRemovalSnapshot: SummaryVectorMirrorRowRemovalSnapshot_ACU | null = null;
            const cleanupChatIdentity = captureManualRefillChatIdentity_ACU(getChatArray_ACU(), currentIsolationKey);
            if (isManualRefillSummaryVectorEnabled_ACU()) {
                summaryVectorCleanups = collectManualRefillSummaryVectorCleanup_ACU(refillCleanupIndices, targetKeys);
                // 必须在 clear 之前拍摄 head：范围内 purge 会删掉镜像，模板根会改 C 指纹。
                const snapshotOutcome = await snapshotManualRefillSummaryVectors_ACU(
                    summaryVectorCleanups,
                    cleanupChatIdentity,
                );
                summaryVectorRemovalSnapshot = snapshotOutcome.snapshot;
                if (snapshotOutcome.warning) {
                    postCommitWarnings.push(snapshotOutcome.warning);
                }
            } else if (manualRefillSummarySourceTableKeys.length > 0) {
                // 向量关闭时不收集历史行号、不拍 head，但若聊天留有旧的 summaryVectorIndexFrame，
                // 仍须在清理后将其失效，防止之后重新开启向量时召回重填前的旧行。
                const leftoverSourceTableKey = manualRefillSummarySourceTableKeys.find((sheetKey) => (
                    chatHasSummaryVectorMirrorFrameInIsolation_ACU(getChatArray_ACU(), currentIsolationKey, sheetKey)
                ));
                if (leftoverSourceTableKey) {
                    summaryVectorRemovalSnapshot = {
                        kind: 'invalidate',
                        sourceTableKey: leftoverSourceTableKey,
                        chatIdentity: cleanupChatIdentity.storageIdentity,
                        chatFileIdentifier: cleanupChatIdentity.chatFileIdentifier,
                    };
                }
            }
            try {
                refillCleanupBackup = snapshotManualRefillPreCleanupBackup_ACU(
                    getChatArray_ACU(),
                    refillCleanupIndices,
                    currentIsolationKey,
                );
                refillCleanupStarted = true;
                const liveChatBeforeCleanup = getChatArray_ACU();
                const hasCurrentTableArchiveInRange = refillCleanupIndices.some((index) => {
                    const tag = readIsolatedTagData_ACU(liveChatBeforeCleanup?.[index], currentIsolationKey);
                    return tag?.storageFrame?.checkpoint?.archiveProvenance?.kind === 'current_table_archive';
                });
                if (refillTemplate?.guide || hasCurrentTableArchiveInRange) {
                    const cleanupOutcome: { retainedArchiveRows?: boolean } = {};
                    const cleared = await clearManualRefillSheetDataInRange_ACU(refillCleanupIndices, targetKeys, cleanupOutcome, refillTemplate?.guide);
                    if (cleared && refillTemplate?.guide) refillCleanupBackup.createdGuideKey = currentIsolationKey;
                    if (cleanupOutcome.retainedArchiveRows) {
                        retainedArchiveRowsDueToUnreadablePreRange = true;
                    }
                } else {
                    await clearManualRefillSheetDataInRange_ACU(refillCleanupIndices, targetKeys);
                }
            } catch (error: any) {
                logError_ACU('[Manual Refill] 清理本次范围内选中表旧数据失败:', error);
                const failureError = error?.message || '手动重填清理本次范围内选中表旧数据失败。';
                return await failManualRefillSession(failureError);
            }
            logDebug_ACU(`[Manual Refill] 已清理 AI 楼层 ${refillCleanupIndices.join('、')} 上选中表的 checkpoint 与增量；将在全部重填成功后提交完整单表 checkpoint。`);

            // 手动重填临时根前置：全范围 + 全选表清理会删除范围内唯一整库 full checkpoint，
            // 此后任何 bucket 写入都会命中 persist 层 usesImplicitMigrationCheckpoint 守卫
            // （storage-frame-v2-persist.ts:2208-2215），导致重填永久失败。
            // 在清理后、任何 bucket 写入前，用冻结模板建立 manual_refill_template_root
            // 临时根，让后续写入有合法锚点。末尾 commitManualRefillSheetSnapshotInRangeAtomic_ACU
            // 检测到已有唯一根后走 perSheetCheckpoints rebase 路径，不再重复建根。
            // 若清理后仍有 full checkpoint（部分选表/范围未覆盖），本函数内部判定为 no-op。
            if (manualRefillEnabled && frozenManualRefillTemplateData) {
                const rootEstablish = await establishManualRefillTemplateRoot_ACU({
                    isolationKey: currentIsolationKey,
                    targetSheetKeys: targetKeys,
                    targetMessageIndices: refillCleanupIndices,
                    templateData: frozenManualRefillTemplateData,
                });
                if (!rootEstablish.success) {
                    logError_ACU('[Manual Refill] 清理后建立模板临时根失败:', rootEstablish.error);
                    return await failManualRefillSession(rootEstablish.error || '手动重填清理后建立模板临时根失败。');
                }
                if (rootEstablish.changed) {
                    logDebug_ACU(`[Manual Refill] 已在 AI 楼层 #${rootEstablish.targetMessageIndex} 建立模板临时根，后续 bucket 写入将有合法锚点。`);
                }
            }

            if (!boundaryPlan && refillCleanupIndices.length > 0) {
                const liveChatAfterCleanup = getChatArray_ACU();
                const aiCleanupIndices = refillCleanupIndices
                    .filter(index => Number.isInteger(index) && index >= 0 && index < (liveChatAfterCleanup?.length ?? 0) && !liveChatAfterCleanup[index]?.is_user)
                    .sort((a, b) => a - b);
                const refillRangeStart = aiCleanupIndices.length > 0 ? aiCleanupIndices[0] : -1;
                const fullIndexAfterCleanup = getLatestV2FullCheckpointMessageIndex_ACU(liveChatAfterCleanup, currentIsolationKey);
                const startFrame = refillRangeStart >= 0
                    ? readIsolatedTagData_ACU(liveChatAfterCleanup?.[refillRangeStart], currentIsolationKey)?.storageFrame
                    : undefined;
                // 加列结构与当前存档一样，必须纳入清理后首批的回放基底。
                const restoredColumns = startFrame?.sheetTimelineEvents?.some(({ checkpoint: cp }) =>
                    cp?.timeline?.kind === 'sheet_rebase' && targetKeys.includes(cp.sheetKey));
                if (restoredColumns || (fullIndexAfterCleanup === refillRangeStart
                    && startFrame?.checkpoint?.archiveProvenance?.kind === 'current_table_archive')) {
                    for (const group of Object.values(updateGroups)) {
                        group.mergeBaseMaxMessageIndex = refillRangeStart;
                    }
                }
            }

            try {
                const reloadResult = await reloadStorageProvider();
                if (!reloadResult.ok) {
                    throw new Error(`SQLite runtime 重载未完成: ${reloadResult.failureCode || 'unknown'}${reloadResult.error ? ` (${reloadResult.error})` : ''}`);
                }
            } catch (error: any) {
                logError_ACU('[Manual Refill] 清理后刷新运行时快照失败:', error);
                const failureError = error?.message || '手动重填清理后刷新运行时快照失败。';
                return await failManualRefillSession(failureError);
            }

            // 按清表前拍下的 head 发布剩余行或使旧索引失效。禁止按 reload 后的空模板表重建，
            // 否则会写出 dimension=0 的非法 vector_full，后续 persist 在 #0 失败。
            const vectorPublishResult = await publishManualRefillSummaryVectors_ACU(
                summaryVectorRemovalSnapshot,
                currentIsolationKey,
                refillCleanupBackup?.chatIdentity || cleanupChatIdentity,
            );
            if (!vectorPublishResult.ok) {
                const publishError = 'error' in vectorPublishResult ? vectorPublishResult.error : '手动重填清理后无法使旧纪要向量索引失效。';
                logError_ACU('[Manual Refill] 清理后无法使旧交火索引失效:', publishError);
                return await failManualRefillSession(publishError);
            }
            if (vectorPublishResult.warning) {
                postCommitWarnings.push(vectorPublishResult.warning);
            }

            // 跨根 staging 的 run 上下文在本任务全部前置改写（清理、模板临时根、reload）
            // 之后建立：此时冻结的原 full 根指纹才等于边界汇合时 live frame 应有的指纹，
            // 后续任何不匹配都只能来自外部改写。清理后原 full 根若已消失或位移，
            // 边界汇合必然失败，必须在任何 AI 调用前 fail-closed（零提交时恢复清理前数据与索引）。
            if (boundaryPlan) {
                const liveChatAfterCleanup = getChatArray_ACU();
                const fullIndexAfterCleanup = getLatestV2FullCheckpointMessageIndex_ACU(liveChatAfterCleanup, currentIsolationKey);
                if (fullIndexAfterCleanup !== originalFullIndex) {
                    logError_ACU(`[Manual Refill] 清理后原 full checkpoint 位置变化：清理前 #${originalFullIndex}，清理后 #${fullIndexAfterCleanup}；跨根 staging 失去汇合目标。`);
                    return await failManualRefillSession(`手动重填清理后原 full checkpoint 位置发生变化（清理前 #${originalFullIndex}，清理后 #${fullIndexAfterCleanup}），无法建立跨根 staging 汇合目标；已在 AI 调用前停止，请检查该聊天的 checkpoint 布局后重试。`);
                }
                const fingerprintAfterCleanup = readOriginalFullFrameFingerprint_ACU(liveChatAfterCleanup, currentIsolationKey, originalFullIndex);
                if (!fingerprintAfterCleanup) {
                    logError_ACU(`[Manual Refill] 清理后原 full checkpoint #${originalFullIndex} 不再是正式 full 根，无法读取指纹。`);
                    return await failManualRefillSession(`手动重填清理后原 full checkpoint（#${originalFullIndex}）已不存在或不再是正式 full 根，无法建立跨根 staging；已在 AI 调用前停止，请检查该聊天的 checkpoint 布局后重试。`);
                }
                stagingRun = createTableFillStagingRunContext_ACU({
                    runId: boundaryPlan.scope.runId,
                    chatKey: boundaryPlan.scope.chatKey,
                    isolationKey: boundaryPlan.scope.isolationKey,
                    targetSheetKeys: boundaryPlan.scope.targetSheetKeys,
                    originalFullIndex: boundaryPlan.scope.originalFullIndex,
                    originalFullFingerprint: fingerprintAfterCleanup,
                    templateFingerprint: boundaryPlan.scope.templateFingerprint,
                });
                stagingSession = createTableFillStagingSession_ACU(stagingRun);
                logDebug_ACU(`[Manual Refill] 跨根 staging 已启用：originalFull=${originalFullIndex}，原 full 根指纹已在清理后冻结（${fingerprintAfterCleanup}）。`);
            }

        }

        // 最终准入（复检）：重填分支内已跨过 ensureStorageProviderReady_ACU / reloadStorageProvider
        // 异步边界，普通路径也跨过 planning 与分组构建；紧邻 AI 调用与 bucket 写入再次核对，
        // 覆盖“首次复检通过 → 所有异步边界 → AI 调用”之间的窗口。显式提供快照即要求保护，
        // 无论是否重填路径，都必须在调用 AI 前 fail-closed。
        // 注意：重填路径执行到这里时，破坏性清理与 reload 已经发生。若 runtime 在此间变化，
        // 直接 return 会绕过 failManualRefillSession，导致“旧数据已清、新数据未写”的净损失。
        // 因此重填路径必须走 failManualRefillSession（不回滚、保留删除，按已提交事实对齐运行时）。
        if (options.executionSnapshot !== undefined) {
            if (!runtimeSheetKeysMatchSnapshot_ACU(manualUpdateSnapshotKeys)) {
                logWarn_ACU('[Manual Update] runtime 在 AI 调用前一刻变化，已阻止手动更新（快照未匹配）。');
                if (manualRefillEnabled) {
                    return await failManualRefillSession('表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。');
                }
                return { success: false, error: '表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。' };
            }
        }

        _set_isAutoUpdatingCard_ACU(true);
        const maxConcurrentGroups = Math.max(1, Number(settings_ACU.maxConcurrentGroups) || 1);
        const failedGroups: Array<{ key: string; error?: string }> = [];

        logDebug_ACU(`[Manual Update] 分组计划：选中 ${targetKeys.length} 张表，生成 ${groupKeys.length} 个组，最大并发组数 ${maxConcurrentGroups}。`);

        // 汇合只在原 full 楼层追加 sheet_rebase；该切点和首个后段基底已由
        // fullMessageIndexSet 覆盖。一次拆完所有组，保留原并发分批和组内顺序。
        const fullIndex = boundaryPlan?.scope.originalFullIndex;
        const preChunks: GroupedRuntimeUpdateGroup_ACU[][] = [];
        const postChunks: GroupedRuntimeUpdateGroup_ACU[][] = [];
        const schemaBoundaries = boundaryPlan
            ? collectV2SchemaBoundaryIndices_ACU(getChatArray_ACU(), boundaryPlan.scope.isolationKey) : [];
        const fullMessageIndexSet = new Set(fullIndex == null ? [] : [fullIndex]);
        for (let start = 0; start < groupKeys.length; start += maxConcurrentGroups) {
            const pre: GroupedRuntimeUpdateGroup_ACU[] = [];
            const post: GroupedRuntimeUpdateGroup_ACU[] = [];
            for (const key of groupKeys.slice(start, start + maxConcurrentGroups)) {
                const group = { ...updateGroups[key], key };
                if (fullIndex == null) {
                    post.push(group);
                    continue;
                }
                for (const segment of splitMessageIndicesAtSchemaBoundaries_ACU(
                    group.indices, fullIndex, schemaBoundaries, fullMessageIndexSet,
                )) {
                    const destination = segment.indices[0] < fullIndex ? pre : post;
                    const mergeBaseMaxMessageIndex = retainedArchiveRowsDueToUnreadablePreRange && segment.indices[0] < fullIndex
                        ? fullIndex
                        : segment.mergeBaseMaxMessageIndex;
                    destination.push({ ...group, indices: [...segment.indices], mergeBaseMaxMessageIndex });
                }
            }
            if (pre.length) preChunks.push(pre);
            if (post.length) postChunks.push(post);
        }
        let pendingSession = manualRefillSession;
        const chunks = [...preChunks, ...postChunks];
        const totalChunks = chunks.length;
        for (const [index, groupedChunk] of chunks.entries()) {
            const chunkIndex = index + 1;
            const chunkKeys = groupedChunk.map(group => group.key);

            logDebug_ACU(`[Manual Update] 并发处理第 ${chunkIndex}/${totalChunks} 批，当前 ${groupedChunk.length} 组：${groupedChunk.map(formatGroupReference_ACU).join('; ')}`);
            options.onProgress?.({
                phase: 'preparing',
                message: `并发处理第 ${chunkIndex}/${totalChunks} 批，当前 ${groupedChunk.length} 组。`,
            });
            try {
                await loadAllChatMessages_ACU();
                if (!manualRefillEnabled && shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU()) {
                    const boundaryCheckpoint = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ reason: 'manual_refill', save: true });
                    if (!boundaryCheckpoint.success) {
                        failedGroups.push({
                            key: chunkKeys[0] || 'manual_boundary_checkpoint',
                            error: boundaryCheckpoint.error || 'AI 楼层边界 checkpoint 建立失败，已停止手动更新以避免跳楼推进。',
                        });
                        break;
                    }
                }
            } catch (checkpointError: any) {
                logError_ACU('[Manual Update] 继续下一批前同步聊天并建立 AI 楼层边界 checkpoint 异常详情:', checkpointError);
                failedGroups.push({
                    key: chunkKeys[0] || 'manual_boundary_checkpoint',
                    error: checkpointError?.message || 'AI 楼层边界 checkpoint 建立异常，已停止手动更新以避免跳楼推进。',
                });
                break;
            }
            // Task 4 二次准入（boundary checkpoint 后，仅普通手动更新路径）：
            // loadAllChatMessages_ACU 与 ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ save: true }) 可能已把
            // replay root 推进到 bucket 目标之后（现场 target=1/root=69 时序）。这里的
            // bucket 目标由 planning 时的 prompt index 派生，不能直接假定等于刷新后 live
            // chat 的物理索引。必须用「最新」聊天重新解析 root 并对 chunk 内全部目标索引
            // 再次准入；任一目标早于新 root 时，在 AI 调用前结构化阻断（零 token 消耗），
            // 返回 stale_bucket_after_boundary_checkpoint 要求重新 planning。
            // 例外：重填路径（clearBeforeUpdate）不做此处准入——其清理前目标由 refillAdmission
            // （清理前对范围末尾楼层）校验，清理后范围末尾成为新根、bucket 目标天然合法，
            // bucket 内逐 job 准入（processGroupedRuntimeChunkCore_ACU）已不再豁免。
            if (!manualRefillEnabled) {
                const liveChatAfterBoundary = getChatArray_ACU() || [];
                const chunkTargetIndices = [
                    ...new Set(groupedChunk.flatMap(group => group.indices || [])),
                ];
                let staleTarget: number | null = null;
                let staleReason = '';
                for (const targetIndex of chunkTargetIndices) {
                    const admission = assertWriteTargetNotBeforeReplayRoot_ACU({
                        chat: liveChatAfterBoundary,
                        isolationKey: getCurrentIsolationKey_ACU(),
                        targetMessageIndex: targetIndex,
                    });
                    if (!admission.allow) {
                        staleTarget = targetIndex;
                        staleReason = admission.reason;
                        break;
                    }
                }
                if (staleTarget !== null) {
                    logWarn_ACU(`[Manual Update] 边界 checkpoint 后写目标已陈旧，已阻止第 ${chunkIndex} 批 AI 调用：target=${staleTarget}, ${staleReason}`);
                    return {
                        success: false,
                        error: `手动更新在边界 checkpoint 后写目标陈旧，请重新发起更新：${staleReason}`,
                        diagnosticCode: 'stale_bucket_after_boundary_checkpoint',
                    };
                }
            }
            // 最终复检（每个 chunk 紧邻 AI 调用）：loadAllChatMessages_ACU 与
            // ensureV2BoundaryCheckpointForRetainedBuffer_ACU 都是异步边界，等待期间
            // runtime 可能被 purge/表集合变化。必须在 processGroupedRuntimeChunk_ACU
            // 之前最后一次核对确认前快照，否则会把 stale target 带入 AI/持久化链路。
            // 重填路径：破坏性清理已发生，失败必须走 failManualRefillSession
            // （零提交恢复 snapshot，已保留成果并刷新），不得裸返回。
            // 普通路径：结构化失败返回。
            if (options.executionSnapshot !== undefined) {
                if (!runtimeSheetKeysMatchSnapshot_ACU(manualUpdateSnapshotKeys)) {
                    logWarn_ACU(`[Manual Update] runtime 在第 ${chunkIndex} 批 AI 调用前一刻变化，已阻止该批执行（快照未匹配）。`);
                    if (manualRefillEnabled) {
                        return await failManualRefillSession('表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。');
                    }
                    return { success: false, error: '表格运行时在确认期间发生变化，已取消本次手动填表，请确认后重试。' };
                }
            }
            try {
                const failedGroupCountBeforeChunk = failedGroups.length;
                const staging = index < preChunks.length;
                // 普通更新仍将并发组整批交给 grouped helper；跨根沿用逐组逐段执行。
                const batches = fullIndex == null ? [groupedChunk] : groupedChunk.map(group => [group]);
                for (const batch of batches) {
                    const chunkResult = await processGroupedRuntimeChunk_ACU(batch, 'manual_independent', {
                        onProgress: options.onProgress,
                        skipWriteTargetAdmission: manualRefillEnabled,
                        replaceExistingIncremental: false,
                        ...(staging ? {
                            commitMode: 'stage_only' as const,
                            stagingSession: stagingSession!,
                            syncAfterCommit: false,
                            observeStagedChanges: (_, bucket) => {
                                pendingSession = buildNextManualRefillSessionSnapshot_ACU(pendingSession!, bucket);
                            },
                        } : manualRefillSession ? {
                            buildManualRefillSession: (bucket) => buildNextManualRefillSessionSnapshot_ACU(manualRefillSession!, bucket),
                            onManualRefillSessionPersisted: (persistedSession) => {
                                manualRefillSession = persistedSession;
                            },
                        } : {}),
                    });
                    if (staging) stagedBucketCount += chunkResult.committedBucketCount;
                    else committedBucketCount += chunkResult.committedBucketCount;
                    postCommitWarnings.push(...(chunkResult.postCommitWarnings || []));
                    if (!chunkResult.success) {
                        const failedFallback = manualRewriteState.rewriteUsed ? '手动更新失败或已停止。' : '手动更新失败或被终止。';
                        const stoppedFallback = manualRewriteState.rewriteUsed ? '手动更新已停止。' : '手动更新已终止。';
                        chunkResult.failedGroups.forEach(key => {
                            failedGroups.push({ key, error: chunkResult.error || failedFallback });
                        });
                        if (chunkResult.failedGroups.length === 0) {
                            failedGroups.push({ key: batch[0]?.key || 'manual_refill', error: chunkResult.error || stoppedFallback });
                        }
                        break;
                    }
                }
                if (staging && failedGroups.length === 0) {
                    if (wasStoppedByUser_ACU || options.abortSignal?.aborted) {
                        return await failManualRefillSession('手动更新已停止。');
                    }
                    // 最后一批前段完成后统一汇合，随后按本次发布的 runtime 对齐快照。
                    if (chunkIndex === preChunks.length) {
                        const settled = await settleStagingBoundary(stagingRun!, fullIndex!, pendingSession!);
                        if (settled.ok === false) {
                            return await failManualRefillSession(settled.persistedToChat
                                ? `跨根暂存数据已保存到聊天，但运行时刷新失败：${settled.error}`
                                : `跨根 staging 汇合失败：${settled.error}`);
                        }
                    }
                }

                // 本 chunk 成功提交后，把确认前快照重新对齐到本任务自身写出的 runtime：
                // 下一 chunk 前的复检只应拦截 chunk 之间异步窗口内的外部修改，
                // 不能把本任务刚完成的合法 commit（历史 key 迁移 / guide 表注入）当成外部变化。
                if (options.executionSnapshot !== undefined && failedGroups.length === failedGroupCountBeforeChunk) {
                    const rebaselined = rebaselineManualUpdateSnapshotAfterTaskCommit_ACU(manualUpdateSnapshotKeys, targetKeys, chunkIndex);
                    if (rebaselined.ok === false) {
                        logWarn_ACU(`[Manual Update] ${rebaselined.error}`);
                        if (manualRefillEnabled) {
                            return await failManualRefillSession(rebaselined.error);
                        }
                        return { success: false, error: rebaselined.error };
                    }
                    manualUpdateSnapshotKeys = rebaselined.sheetKeys;
                }

                // 并发组内禁止每组单独刷新；填表保存后 currentJsonTableData_ACU 已由本轮 workingTableData 更新。
                // 这里只同步聊天数组，避免刚保存完又通过 refreshData 触发历史回放/重建。
                await loadAllChatMessages_ACU();
            } catch (error: any) {
                const failureError = error?.message || String(error || '手动重填分组执行异常。');
                logError_ACU('[Manual Refill] 分组执行或同步聊天失败:', error);
                return await failManualRefillSession(failureError);
            }

            if (failedGroups.length > 0) {
                break;
            }
        }

        _set_isAutoUpdatingCard_ACU(false);

        if (failedGroups.length > 0) {
            const firstFailure = failedGroups[0];
            const failureError = firstFailure.error || (manualRewriteState.rewriteUsed ? '手动更新失败或已停止。' : '手动更新失败或被终止。');
            return await failManualRefillSession(failureError);
        }

        if (wasStoppedByUser_ACU) {
            return await failManualRefillSession(manualRewriteState.rewriteUsed ? '手动更新已停止。' : '手动更新已终止。');
        }

        if (manualRefillEnabled) {
            const completedData = getRuntimeTableDataSnapshot_ACU();
            if (!completedData) {
                return await failManualRefillSession('手动重填已完成，但无法从运行时导出完整恢复快照；已拒绝写入不完整 checkpoint。');
            }
            try {
                const isolationKey = getCurrentIsolationKey_ACU();
                const snapshotResult = await commitManualRefillSheetSnapshotInRangeAtomic_ACU({
                    isolationKey,
                    targetMessageIndices: effectiveRefillCleanupIndices,
                    targetSheetKeys: targetKeys,
                    snapshotData: completedData,
                    templateData: frozenManualRefillTemplateData || undefined,
                    ...(manualRefillSession ? { clearManualRefillSessionRunId: manualRefillSession.runId } : {}),
                });
                if (!snapshotResult.success) {
                    logError_ACU('[Manual Refill] 重填完成后提交完整单表 checkpoint 失败:', snapshotResult.error);
                    return await failManualRefillSession(snapshotResult.error || '手动重填完成后提交完整单表 checkpoint 失败。');
                }
                notifyTableDataUpdated_ACU({ reason: 'manual_refill_snapshot_committed', persisted: true });
            } catch (error: any) {
                const failureError = error?.message || String(error || '手动重填完成后提交完整单表 checkpoint 异常。');
                logError_ACU('[Manual Refill] 重填完成后提交完整单表 checkpoint 异常:', error);
                return await failManualRefillSession(failureError);
            }
            try {
                if (isVectorPipelineEnabledForCurrentChat_ACU()) {
                    const expectedIdentityForRebuild = refillCleanupBackup?.chatIdentity || manualRefillStartChatIdentity;
                    if (
                        expectedIdentityForRebuild
                        && !checkManualRefillChatIdentity_ACU(getChatArray_ACU(), expectedIdentityForRebuild).sameChat
                    ) {
                        const message = '手动重填已完成，但检测到聊天已切换，已跳过纪要向量索引重建，避免写入其他聊天。';
                        logWarn_ACU(`[Manual Refill] ${message}`);
                        postCommitWarnings.push({ code: 'summary_vector_index_failed', message });
                    } else {
                        const vectorWarnings = await runSummaryVectorFollowupAfterTableFill_ACU({
                            tableData: completedData as Record<string, any>,
                            modifiedKeys: manualRefillSummarySourceTableKeys,
                            sourceTableKeys: manualRefillSummarySourceTableKeys,
                            reason: 'manual_refill_complete',
                        });
                        if (vectorWarnings.length > 0) {
                            postCommitWarnings.push(...vectorWarnings);
                        }
                    }
                }
            } catch (error: any) {
                const reason = sanitizeRetryFeedback_ACU(error?.message || String(error || 'unknown'), MAX_WARN_ERROR_LENGTH_ACU);
                const message = `手动重填已完成，但纪要向量索引重建异常：${reason}。请稍后手动重建向量索引，无需重新填表。`;
                logWarn_ACU(`[Manual Refill] ${message}`);
                postCommitWarnings.push({ code: 'summary_vector_index_failed', message });
            }
        }

        let checkpointWarning: string | undefined;
        try {
            await loadAllChatMessages_ACU();
            const boundaryCheckpoint = await ensureV2BoundaryCheckpointForRetainedBuffer_ACU({ reason: 'manual_refill', save: true });
            if (!boundaryCheckpoint.success) {
                checkpointWarning = boundaryCheckpoint.error || '边界 checkpoint 建立失败。';
                logWarn_ACU(`[Manual Update] 手动填表完成，但边界 checkpoint 建立失败: ${checkpointWarning}`);
            } else {
                notifyTableDataUpdated_ACU({ reason: 'manual_refill_complete', persisted: true });
            }
        } catch (error: any) {
            checkpointWarning = error?.message || String(error || '边界 checkpoint 建立异常。');
            logWarn_ACU(`[Manual Update] 手动填表完成，但边界 checkpoint 建立异常: ${checkpointWarning}`);
            logError_ACU('[Manual Update] 边界 checkpoint 建立异常详情:', error);
        }

        // 【已封存】自动合并纪要功能已遗弃：checkAutoMergeTrigger_ACU 恒返回不触发，
        // 本块永不进入合并流程，保留为存档（原因见 service/summary/merge-logic.ts 文件头）。
        let autoMergeTriggered = false;
        let autoMergeSuccess = false;
        try {
            const trigger = checkAutoMergeTrigger_ACU();
            if (trigger.shouldTrigger) {
                autoMergeTriggered = true;
                const prepared = prepareAutoMergeBatches_ACU({
                    startIndex: 0, endIndex: trigger.mergeCount, targetCount: 1,
                    batchSize: 5, promptTemplate: '', isAutoMode: true,
                });
                let acc: any[] = [];
                for (let i = 0; i < prepared.batches.length; i++) {
                    const batchResult = await executeAutoMergeBatch_ACU(prepared, prepared.batches[i], acc);
                    acc = batchResult.accumulatedSummary;
                }
                await finalizeAutoMerge_ACU(prepared, acc);
                autoMergeSuccess = true;
            }
        } catch (e) {
            logWarn_ACU('自动合并总结检测失败:', e);
        }

        const baseArchiveNotice = (manualRewriteState.rewriteKind === 'current_table_archive' || manualRewriteState.rewriteKind === 'selective_table_archive')
            ? (manualRewriteState.unreadableNotice || '')
            : '';
        const retainedArchiveNotice = retainedArchiveRowsDueToUnreadablePreRange
            ? '范围前的旧记录读不出，已为选中表保留当前存档中的旧行（可能包含本层旧值）。'
            : '';
        const combinedArchiveNotice = [baseArchiveNotice, retainedArchiveNotice].filter(Boolean).join('');
        return {
            success: true,
            autoMergeTriggered,
            autoMergeSuccess,
            checkpointWarning,
            ...(manualRefillSession ? { manualRefillSessionRunId: manualRefillSession.runId } : {}),
            ...(resumedFromSession ? { resumedFromSession: true } : {}),
            ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
            ...(combinedArchiveNotice ? {
                currentTableArchiveNotice: combinedArchiveNotice,
                ...(manualRewriteState.unreadableOldRecordCount !== undefined ? { unreadableOldRecordCount: manualRewriteState.unreadableOldRecordCount } : {}),
            } : {}),
        };
    } catch (error: any) {
        // 破坏性清理尚未开始且未改写历史：异常原样抛出（可能是普通路径的配置/准入错误，或
        // 发生在清理之前的规划错误），不吞掉，由上层按既有方式处理。
        // 若预检已改写历史并留有备份，改为返回结构化失败并统一说明历史已改写并留有备份，
        // 避免 V2 或旧版无 catch 入口丢失该提示。
        if (!refillCleanupStarted) {
            if (!manualRewriteState.rewriteUsed) {
                throw error;
            }
            const failureError = error?.message || String(error || '手动更新执行异常。');
            logError_ACU('[Manual Update] 历史已改写后、清理开始前发生未处理异常:', error);
            return buildManualRefillFailureResult(failureError);
        }
        const failureError = error?.message || String(error || '手动更新执行异常。');
        logError_ACU('[Manual Update] 执行过程中发生未处理异常:', error);
        return await failManualRefillSession(failureError);
    } finally {
        _set_manualExtraHint_ACU('');
        _set_isAutoUpdatingCard_ACU(false);
    }
    };
    return finalizeManualUpdateResult(await runManualUpdateBody());
}
