/**
 * service/vector/summary-vector-mirror-rebuild.ts — 统一重建路径
 *
 * replay/checkpoint.data 取 C 时刻 rowId 集合；与当前纪要表对得上则只索引 C。
 * C 为空或对不上时把当前纪要表写入 vector_full（否则没有 table entry 可挂 delta）。
 * 写 checkpoint@C → 清 C..H 旧 delta → strict save → 立刻 flush 补仍未镜像的 C..H。
 * rebuild_repair 复用当前 head 中读回校验通过的 refs；initial / rebuild_user 全量 embedding。
 */

import { createEmbeddings_ACU, isVectorEmbeddingError_ACU } from '../../data/gateways/vector-embedding-gateway';
import {
    executeEmbeddingBatchPlan_ACU,
    planEmbeddingBatches_ACU,
} from './summary-vector-embedding-batches';
import { EmbeddingBatchExecutionError_ACU } from './summary-vector-embedding-batches';

import { saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { getActiveChatStorageIdentity_ACU } from '../../data/storage/chat-history';
import { absorbOwnTableSave_ACU, getTableReplayGeneration_ACU } from '../../shared/table-replay-generation';
import { throwIfAborted_ACU } from '../../shared/abort-signal';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { isV2TagData_ACU } from '../table/storage-strategy-resolver';
import { collectSummarySheetRowIdTimelineV2_ACU } from '../table/summary-sheet-rowid-timeline';
import { captureTableRuntimeRevisionForWriteSet_ACU, runTableWriteTransaction_ACU } from '../table/table-write-transaction';
import { getTableDataFingerprint_ACU } from '../table/table-data-upgrade-audit';
import type {
    SummaryVectorChunkRef_ACU,
    SummaryVectorEmbeddingIdentity_ACU,
    SummaryVectorIndexMirrorCheckpointV2_ACU,
    SummaryVectorIndexMirrorFrameV2_ACU,
    SummaryVectorPackRef_ACU,
    TableStorageFrameV2_ACU,
} from '../table/storage-frame-v2-types';
import { hashUserInput_ACU, logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { normalizeSummaryVectorIndexScope_ACU } from '../../shared/summary-vector-index-scope';
import { buildPreparedRows_ACU, buildRowChunkTexts_ACU, findSummaryTable_ACU } from './summary-vector-index-archive-service';
import { getEffectiveSummaryVectorIndexConfig_ACU, validateSummaryVectorIndexConfig_ACU } from './vector-memory-config';
import {
    assertSummaryVectorMirrorFrameInvariantsV2_ACU,
    collectSummaryVectorMirrorFrameRefs_ACU,
    computeSummaryVectorMirrorCheckpointRevision_ACU,
    isSummaryVectorEmbeddingIdentity_ACU,
    locateSummaryVectorMirrorBase_ACU,
    resolveSummaryVectorMirrorHead_ACU,
} from './summary-vector-mirror-resolver';
import {
    encodeSummaryVectorMirrorVector_ACU,
    finalizeSummaryVectorMirrorFiles_ACU,
    loadSummaryVectorMirrorManifest_ACU,
    loadSummaryVectorMirrorPack_ACU,
    persistSummaryVectorMirrorManifestPrepared_ACU,
    persistSummaryVectorMirrorPackPrepared_ACU,
} from './summary-vector-mirror-storage';
import {
    appendSummaryVectorDelta_ACU,
    buildCurrentSummaryVectorEmbeddingIdentity_ACU,
    flushSummaryVectorMirrorNow_ACU,
    planUnmirroredEntryDeltasV2_ACU,
} from './summary-vector-mirror-writer';
import { runScopedRetentionGcAfterFlush_ACU } from './summary-vector-index-chat-deletion-gc';
import type { SummaryVectorIndexContentPackChunk_ACU, SummaryVectorIndexExternalFileRef_ACU } from './summary-vector-index-types';

export type SummaryVectorMirrorRebuildReason_ACU = 'initial' | 'rebuild_user' | 'rebuild_repair';

export interface SummaryVectorMirrorRebuildResult_ACU {
    success: boolean;
    skipped: boolean;
    indexedRowCount: number;
    skippedRowCount: number;
    chunkCount: number;
    reason?: string;
    retryability?: 'retryable' | 'terminal';
    credentialFingerprint?: string;
    errors: string[];
}

function emptyResult_ACU(partial: Partial<SummaryVectorMirrorRebuildResult_ACU>): SummaryVectorMirrorRebuildResult_ACU {
    return {
        success: false,
        skipped: false,
        indexedRowCount: 0,
        skippedRowCount: 0,
        chunkCount: 0,
        errors: [],
        ...partial,
    };
}

function inspectCheckpointRowIds_ACU(sheet: any): { rowIds: string[]; duplicates: string[]; emptyCount: number } {
    const content = Array.isArray(sheet?.content) ? sheet.content : [];
    const header = Array.isArray(content[0]) ? content[0] : [];
    const indexColIdx = header.findIndex((cell: unknown) => String(cell ?? '').trim() === '编码索引');
    const seen = new Set<string>();
    const rowIds: string[] = [];
    const duplicates: string[] = [];
    let emptyCount = 0;
    for (let index = 1; index < content.length; index += 1) {
        const row = content[index];
        const physicalId = String(row?.[0] ?? '').trim();
        const indexCode = indexColIdx >= 0 ? String(row?.[indexColIdx] ?? '').trim() : '';
        const rowId = physicalId || indexCode;
        if (!rowId) {
            emptyCount += 1;
            continue;
        }
        if (seen.has(rowId)) {
            if (!duplicates.includes(rowId)) duplicates.push(rowId);
            continue;
        }
        seen.add(rowId);
        rowIds.push(rowId);
    }
    return { rowIds, duplicates, emptyCount };
}

/**
 * 重建纳入 vector_full 的 rowId 集合。
 * C 与当前表能对上时只吃 C（V2 不变量）；对不上或 C 为空时，用当前纪要表 seed，
 * 否则空 C + 看不到 table entry 的 H 行会永远变成 0 行索引。
 */
export function selectRebuildSourceRowIds_ACU(options: {
    checkpointRowIds: string[];
    preparedRowIds: string[];
}): { rowIds: string[]; seededFromLiveTable: boolean } {
    const prepared = options.preparedRowIds
        .map((rowId) => String(rowId || '').trim())
        .filter(Boolean);
    const preparedSet = new Set(prepared);
    const matched = options.checkpointRowIds
        .map((rowId) => String(rowId || '').trim())
        .filter((rowId) => rowId && preparedSet.has(rowId));
    if (matched.length > 0) {
        return { rowIds: matched, seededFromLiveTable: false };
    }
    if (prepared.length > 0) {
        return { rowIds: prepared, seededFromLiveTable: true };
    }
    return { rowIds: [], seededFromLiveTable: false };
}

export type SummaryVectorMirrorRowRemovalSnapshot_ACU =
    | { kind: 'none' }
    | {
        kind: 'invalidate';
        sourceTableKey: string;
        chatIdentity?: string;
        chatFileIdentifier?: string;
    }
    | {
        kind: 'ready';
        sourceTableKey: string;
        embedding: SummaryVectorEmbeddingIdentity_ACU;
        rows: Array<{ rowId: string; chunks: SummaryVectorChunkRef_ACU[] }>;
        packRefs: SummaryVectorPackRef_ACU[];
        chatIdentity?: string;
        chatFileIdentifier?: string;
    };

class SummaryVectorMirrorChatSwitchedError_ACU extends Error {
    constructor(message = '目标聊天已切换，已取消写入纪要向量索引。') {
        super(message);
        this.name = 'SummaryVectorMirrorChatSwitchedError';
    }
}

function isSummaryVectorMirrorTargetChatCurrent_ACU(
    expectedChat: any[] | null,
    expectedStorageIdentity: string,
    expectedFileId: string,
): boolean {
    const liveChat = getChatArray_ACU();
    if (!Array.isArray(liveChat) || liveChat.length === 0) return false;
    if (expectedChat && liveChat !== expectedChat) return false;
    const liveStorageIdentity = getActiveChatStorageIdentity_ACU(liveChat);
    if (expectedStorageIdentity && liveStorageIdentity && liveStorageIdentity !== expectedStorageIdentity) {
        return false;
    }
    const liveFileId = String(currentChatFileIdentifier_ACU || '').trim();
    if (expectedFileId && liveFileId !== expectedFileId) {
        return false;
    }
    return true;
}

function chatHasAnySummaryVectorMirrorFrame_ACU(
    chat: any[] | null | undefined,
    isolationKey: string,
): boolean {
    return collectSummaryVectorMirrorFrameRefs_ACU(chat, isolationKey).some(
        (ref) => ref.frame.summaryVectorIndexFrame !== undefined,
    );
}

/** 从当前 head 去掉清理范围内的 rowId，保留仍有 chunk 的行。 */
export function selectRetainedVectorMirrorRows_ACU(
    head: Iterable<[string, SummaryVectorChunkRef_ACU[]]>,
    excludedRowIds: Iterable<string>,
): Array<{ rowId: string; chunks: SummaryVectorChunkRef_ACU[] }> {
    const excluded = new Set(
        [...excludedRowIds].map((rowId) => String(rowId || '').trim()).filter(Boolean),
    );
    return [...head]
        .map(([rowId, chunks]) => ({
            rowId: String(rowId || '').trim(),
            chunks: Array.isArray(chunks) ? chunks.map((chunk) => ({ ...chunk })) : [],
        }))
        .filter((row) => row.rowId && !excluded.has(row.rowId) && row.chunks.length > 0)
        .sort((left, right) => left.rowId.localeCompare(right.rowId));
}

/**
 * 清表前拍摄 V2 head。reload / 模板临时根之后旧 fingerprint 对不上，不能再 resolve。
 */
export async function snapshotSummaryVectorMirrorExcludingRows_ACU(options: {
    excludedRowIds: string[];
    sourceTableKey?: string;
    excludeAllCurrentRows?: boolean;
}): Promise<SummaryVectorMirrorRowRemovalSnapshot_ACU> {
    const chat = getChatArray_ACU();
    const sourceTableKey = String(options.sourceTableKey || findSummaryTable_ACU()?.summaryKey || '').trim();
    if (!Array.isArray(chat) || !sourceTableKey) return { kind: 'none' };

    const isolationKey = getCurrentIsolationKey_ACU();
    const chatIdentity = getActiveChatStorageIdentity_ACU(chat);
    const chatFileIdentifier = String(currentChatFileIdentifier_ACU || '').trim();
    const hasMirrorFrames = chatHasAnySummaryVectorMirrorFrame_ACU(chat, isolationKey);
    if (options.excludeAllCurrentRows === true) {
        return hasMirrorFrames
            ? { kind: 'invalidate', sourceTableKey, chatIdentity, chatFileIdentifier }
            : { kind: 'none' };
    }

    const head = await resolveSummaryVectorMirrorHead_ACU({
        chat,
        isolationKey,
        sourceTableKey,
        loadManifest: (ref) => loadSummaryVectorMirrorManifest_ACU(ref),
    });
    if (head.status !== 'ok' || !head.checkpoint || !isSummaryVectorEmbeddingIdentity_ACU(head.checkpoint.embedding)) {
        return hasMirrorFrames
            ? { kind: 'invalidate', sourceTableKey, chatIdentity, chatFileIdentifier }
            : { kind: 'none' };
    }

    const rows = selectRetainedVectorMirrorRows_ACU(head.head, options.excludedRowIds);
    return {
        kind: 'ready',
        sourceTableKey,
        embedding: { ...head.checkpoint.embedding },
        rows,
        packRefs: retainedPacks_ACU(rows, head.packRefs),
        chatIdentity,
        chatFileIdentifier,
    };
}

async function stripSummaryVectorMirrorFrames_ACU(
    chat: any[],
    isolationKey: string,
    sourceTableKey: string,
    chatGuard?: { expectedStorageIdentity: string; expectedFileId: string },
): Promise<void> {
    const snapshots = chat.map((message) => ({
        message,
        existed: !!message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData'),
        value: message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData')
            ? JSON.parse(JSON.stringify(message.TavernDB_ACU_IsolatedData))
            : undefined,
    }));
    try {
        await runTableWriteTransaction_ACU({
            source: 'vector_mirror',
            reason: 'summary_vector_mirror_strip',
            revisionImpact: 'derived_metadata',
            isolationKey,
            writeSet: [{ kind: 'sheet', sheetKey: sourceTableKey }],
            workingDataMode: 'none',
        }, async (ctx) => {
            ctx.assertFresh?.('vector_mirror_strip:before_write');
            await ctx.runCommit(async () => {
                if (
                    chatGuard
                    && !isSummaryVectorMirrorTargetChatCurrent_ACU(
                        chat,
                        chatGuard.expectedStorageIdentity,
                        chatGuard.expectedFileId,
                    )
                ) {
                    throw new SummaryVectorMirrorChatSwitchedError_ACU('目标聊天已切换，已取消清理纪要向量索引帧。');
                }
                for (const ref of collectSummaryVectorMirrorFrameRefs_ACU(chat, isolationKey)) {
                    if (ref.frame.summaryVectorIndexFrame) {
                        delete ref.frame.summaryVectorIndexFrame;
                    }
                }
                // 只删除镜像帧：表格回放快照按帧内容指纹（排除镜像）校验，吸收本次保存的代次。
                const generationBeforeSave = getTableReplayGeneration_ACU();
                await saveChatToHostStrict_ACU();
                absorbOwnTableSave_ACU(generationBeforeSave);
            });
        });
    } catch (error) {
        for (const item of snapshots) {
            if (!item.message) continue;
            if (item.existed) item.message.TavernDB_ACU_IsolatedData = item.value;
            else delete item.message.TavernDB_ACU_IsolatedData;
        }
        throw error;
    }
}

type MirrorRows = Array<{ rowId: string; chunks: SummaryVectorChunkRef_ACU[] }>;

function retainedPacks_ACU(rows: MirrorRows, packs: SummaryVectorPackRef_ACU[]) {
    const hashes = new Set(rows.flatMap(row => row.chunks.map(chunk => chunk.packHash)));
    return packs.filter(pack => hashes.has(pack.packHash)).map(pack => ({ ...pack }));
}

/** 重建和删行快照都可能取到当前表的行。存档之后新增的行仍由引入它的日志承载。 */
async function partitionMirrorRows_ACU(
    chat: any[], isolationKey: string, sourceTableKey: string, checkpointIds: string[], rows: MirrorRows,
) {
    const baseIds = new Set(checkpointIds);
    const added = new Map(rows.filter(row => !baseIds.has(row.rowId)).map(row => [row.rowId, row]));
    if (!added.size) return { baseRows: rows, append: () => true };
    const timeline = await collectSummarySheetRowIdTimelineV2_ACU({ chat, isolationKey, sheetKey: sourceTableKey });
    if (timeline.status !== 'ok') return { error: timeline.error || '无法确认纪要行的来源楼层。' };
    const plans = planUnmirroredEntryDeltasV2_ACU(timeline.entries, [], timeline.rowIdsAtCheckpoint);
    const owners = new Map<string, typeof plans[number]>();
    for (const plan of plans) {
        for (const id of plan.removed) owners.delete(id);
        for (const id of plan.added) if (added.has(id)) owners.set(id, plan);
    }
    return {
        baseRows: rows.filter(row => !owners.has(row.rowId)),
        append(embedding: SummaryVectorEmbeddingIdentity_ACU, packs: SummaryVectorPackRef_ACU[]) {
            for (const plan of new Set(owners.values())) {
                const operations = plan.added.filter(id => owners.get(id) === plan).map(rowId => ({
                    kind: 'row_add' as const, rowId, chunks: added.get(rowId)!.chunks, vectorSourceHash: '',
                }));
                if (!appendSummaryVectorDelta_ACU(chat, isolationKey, sourceTableKey, plan, embedding,
                    retainedPacks_ACU(operations, packs), operations)) return false;
            }
            return true;
        },
    };
}

/**
 * reload 之后把清表前拍下的剩余行发布到当前 C。
 * 剩余可以为空，但必须沿用旧 embedding（dimension>0），禁止写出非法空 checkpoint。
 */
export async function publishSummaryVectorMirrorRowRemovalSnapshot_ACU(
    snapshot: SummaryVectorMirrorRowRemovalSnapshot_ACU | null | undefined,
): Promise<SummaryVectorMirrorRebuildResult_ACU> {
    if (!snapshot || snapshot.kind === 'none') {
        return emptyResult_ACU({ success: true, skipped: true, reason: 'no_mirror' });
    }

    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
        return emptyResult_ACU({ success: true, skipped: true, reason: 'chat_empty' });
    }
    const expectedStorageIdentity = snapshot.chatIdentity || getActiveChatStorageIdentity_ACU(chat);
    const expectedFileId = snapshot.chatFileIdentifier || String(currentChatFileIdentifier_ACU || '').trim();
    if (!isSummaryVectorMirrorTargetChatCurrent_ACU(chat, expectedStorageIdentity, expectedFileId)) {
        return emptyResult_ACU({
            reason: 'chat_switched',
            errors: ['目标聊天已切换，已取消写入纪要向量索引。'],
        });
    }

    const isolationKey = getCurrentIsolationKey_ACU();
    if (snapshot.kind === 'invalidate') {
        if (!chatHasAnySummaryVectorMirrorFrame_ACU(chat, isolationKey)) {
            return emptyResult_ACU({ success: true, skipped: true, reason: 'no_mirror' });
        }
        try {
            await stripSummaryVectorMirrorFrames_ACU(chat, isolationKey, snapshot.sourceTableKey, {
                expectedStorageIdentity,
                expectedFileId,
            });
            return emptyResult_ACU({ success: true, skipped: false, reason: 'invalidated_for_full_rebuild' });
        } catch (error: any) {
            if (error instanceof SummaryVectorMirrorChatSwitchedError_ACU) {
                return emptyResult_ACU({
                    reason: 'chat_switched',
                    errors: [error.message],
                });
            }
            return emptyResult_ACU({
                reason: 'invalidate_commit_failed',
                errors: [error?.message || String(error || '使旧交火索引失效失败')],
            });
        }
    }

    const base = locateSummaryVectorMirrorBase_ACU(chat, isolationKey);
    if (!base || base.frame.checkpoint?.kind !== 'full') {
        return emptyResult_ACU({ reason: 'unsupported_replay_base', errors: ['表格基底不是 full checkpoint。'] });
    }

    if (!isSummaryVectorEmbeddingIdentity_ACU(snapshot.embedding)) {
        try {
            await stripSummaryVectorMirrorFrames_ACU(chat, isolationKey, snapshot.sourceTableKey, {
                expectedStorageIdentity,
                expectedFileId,
            });
            return emptyResult_ACU({ success: true, skipped: false, reason: 'invalid_embedding_stripped' });
        } catch (error: any) {
            if (error instanceof SummaryVectorMirrorChatSwitchedError_ACU) {
                return emptyResult_ACU({
                    reason: 'chat_switched',
                    errors: [error.message],
                });
            }
            return emptyResult_ACU({
                reason: 'rebuild_commit_failed',
                errors: [error?.message || String(error || '非法 embedding 时清理镜像失败')],
            });
        }
    }

    const scope = normalizeSummaryVectorIndexScope_ACU({
        chatKey: currentChatFileIdentifier_ACU,
        isolationKey,
        sourceTableKey: snapshot.sourceTableKey,
    });
    const rows = snapshot.rows.filter((row) => row.rowId && row.chunks.length > 0);
    const requiredPackHashes = [...new Set(rows.flatMap((row) => row.chunks.map((chunk) => chunk.packHash)))];
    const packRefsByHash = new Map(
        snapshot.packRefs
            .filter((ref) => (
                ref.packHash
                && ref.path
                && Number.isInteger(ref.chunkCount)
                && ref.chunkCount >= 0
                && Number.isFinite(ref.byteLength)
                && ref.byteLength >= 0
            ))
            .map((ref) => [ref.packHash, { ...ref }]),
    );
    const missingPackRefs = requiredPackHashes.filter((packHash) => !packRefsByHash.has(packHash));
    if (missingPackRefs.length > 0) {
        return emptyResult_ACU({
            reason: 'rebuild_repair_pack_reference_missing',
            errors: [`剩余行镜像引用的 pack 缺少可达路径：${missingPackRefs.join(',')}`],
        });
    }
    const packRefs = requiredPackHashes.map((packHash) => ({ ...packRefsByHash.get(packHash)! }));
    const split = await partitionMirrorRows_ACU(chat, isolationKey, snapshot.sourceTableKey,
        inspectCheckpointRowIds_ACU(base.frame.checkpoint.data[snapshot.sourceTableKey]).rowIds, rows);
    if (!split.baseRows) return emptyResult_ACU({ reason: 'timeline_failed', errors: [split.error!] });
    let manifestPersist: Awaited<ReturnType<typeof persistSummaryVectorMirrorManifestPrepared_ACU>>;
    try {
        manifestPersist = await persistSummaryVectorMirrorManifestPrepared_ACU({
            chatKey: scope.chatKey,
            isolationKey: scope.isolationKey,
            sourceTableKey: scope.sourceTableKey,
            rows: {
                schema: 'summary_vector_mirror_manifest',
                version: 1,
                sourceTableKey: snapshot.sourceTableKey,
                rows: split.baseRows,
            },
        });
    } catch (error: any) {
        return emptyResult_ACU({
            reason: 'rebuild_commit_failed',
            errors: [error?.message || String(error || '剩余行 manifest 上传失败')],
        });
    }

    if (!isSummaryVectorMirrorTargetChatCurrent_ACU(chat, expectedStorageIdentity, expectedFileId)) {
        return emptyResult_ACU({
            reason: 'chat_switched',
            errors: ['目标聊天已切换，已取消写入纪要向量索引。'],
        });
    }

    const checkpoint: SummaryVectorIndexMirrorCheckpointV2_ACU = {
        kind: 'vector_full',
        createdAt: Date.now(),
        reason: 'rebuild_repair',
        sourceTableKey: snapshot.sourceTableKey,
        tableCheckpointFingerprint: getTableDataFingerprint_ACU(base.frame.checkpoint.data),
        embedding: snapshot.embedding,
        rowCount: split.baseRows.length,
        vectorRevision: computeSummaryVectorMirrorCheckpointRevision_ACU(split.baseRows),
        manifestRef: manifestPersist.ref,
        packRefs: retainedPacks_ACU(split.baseRows, packRefs),
    };

    const snapshots = chat.map((message) => ({
        message,
        existed: !!message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData'),
        value: message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData') ? JSON.parse(JSON.stringify(message.TavernDB_ACU_IsolatedData)) : undefined,
    }));

    try {
        await runTableWriteTransaction_ACU({
            source: 'vector_mirror',
            reason: 'summary_vector_mirror_row_removal',
            revisionImpact: 'derived_metadata',
            isolationKey,
            writeSet: [{ kind: 'sheet', sheetKey: snapshot.sourceTableKey }],
            workingDataMode: 'none',
        }, async (ctx) => {
            ctx.assertFresh?.('vector_mirror_row_removal:before_write');
            await ctx.runCommit(async () => {
                if (!isSummaryVectorMirrorTargetChatCurrent_ACU(chat, expectedStorageIdentity, expectedFileId)) {
                    throw new SummaryVectorMirrorChatSwitchedError_ACU('目标聊天已切换，已取消写入纪要向量索引。');
                }
                for (const ref of collectSummaryVectorMirrorFrameRefs_ACU(chat, isolationKey)) {
                    if (ref.frame.summaryVectorIndexFrame) {
                        delete ref.frame.summaryVectorIndexFrame;
                    }
                }
                const tagData = chat[base.messageIndex]?.TavernDB_ACU_IsolatedData?.[isolationKey];
                if (!isV2TagData_ACU(tagData)) throw new Error('发布剩余交火索引失败：C 层不是 V2 frame。');
                const frame = tagData.storageFrame as TableStorageFrameV2_ACU;
                const mirror: SummaryVectorIndexMirrorFrameV2_ACU = {
                    version: 3,
                    sourceTableKey: snapshot.sourceTableKey,
                    checkpoint,
                    logEntries: [],
                };
                frame.summaryVectorIndexFrame = mirror;
                if (!split.append(snapshot.embedding, packRefs)) throw new Error('纪要行来源已失效，取消发布。');
                const violation = assertSummaryVectorMirrorFrameInvariantsV2_ACU(
                    chat,
                    isolationKey,
                    'publishSummaryVectorMirrorRowRemoval',
                );
                if (violation) throw new Error(violation);
                const generationBeforeSave = getTableReplayGeneration_ACU();
                await saveChatToHostStrict_ACU();
                absorbOwnTableSave_ACU(generationBeforeSave);
            });
        });
    } catch (error: any) {
        for (const item of snapshots) {
            if (!item.message) continue;
            if (item.existed) item.message.TavernDB_ACU_IsolatedData = item.value;
            else delete item.message.TavernDB_ACU_IsolatedData;
        }
        if (error instanceof SummaryVectorMirrorChatSwitchedError_ACU) {
            return emptyResult_ACU({
                reason: 'chat_switched',
                errors: [error.message],
            });
        }
        return emptyResult_ACU({
            reason: 'rebuild_commit_failed',
            errors: [error?.message || String(error || '剩余行镜像落盘失败')],
        });
    }

    try {
        await finalizeSummaryVectorMirrorFiles_ACU([manifestPersist.file]);
    } catch (error: any) {
        logWarn_ACU('[向量镜像] 剩余行镜像已写入聊天，registry published 失败:', error?.message || error);
    }

    logDebug_ACU(`[向量镜像] 清楼层后已按原 head 发布剩余 ${rows.length} 行，未按空表重建。`);
    return {
        success: true,
        skipped: false,
        indexedRowCount: rows.length,
        skippedRowCount: 0,
        chunkCount: rows.reduce((sum, row) => sum + row.chunks.length, 0),
        errors: [],
    };
}

function frameHasUsableVectorMirror_ACU(tagData: unknown): boolean {
    const checkpoint = (tagData as any)?.storageFrame?.summaryVectorIndexFrame?.checkpoint;
    return checkpoint?.kind === 'vector_full' && Number(checkpoint.rowCount) > 0;
}

function clearLegacyVectorFields_ACU(chat: any[]): void {
    for (const message of chat) {
        const isolated = message?.TavernDB_ACU_IsolatedData;
        if (!isolated || typeof isolated !== 'object') continue;
        for (const tagData of Object.values(isolated)) {
            if (!tagData || typeof tagData !== 'object') continue;
            delete (tagData as any).summaryVectorIndexState;
            delete (tagData as any).summaryVectorIndexManifest;
            delete (tagData as any).vectorMemoryState;
        }
    }
}

export async function rebuildSummaryVectorMirror_ACU(options: {
    reason: SummaryVectorMirrorRebuildReason_ACU;
    signal?: AbortSignal;
    assertActive?: () => void;
}): Promise<SummaryVectorMirrorRebuildResult_ACU> {
    const assertActive = () => {
        throwIfAborted_ACU(options.signal);
        options.assertActive?.();
    };
    assertActive();
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
        return emptyResult_ACU({ success: true, skipped: true, reason: 'chat_empty' });
    }
    const selected = findSummaryTable_ACU();
    if (!selected?.summaryKey) {
        return emptyResult_ACU({ reason: 'summary_table_not_found', errors: ['纪要表不可用'] });
    }
    const isolationKey = getCurrentIsolationKey_ACU();
    const base = locateSummaryVectorMirrorBase_ACU(chat, isolationKey);
    if (!base || base.frame.checkpoint?.kind !== 'full') {
        return emptyResult_ACU({ reason: 'unsupported_replay_base', errors: ['表格基底不是 full checkpoint。'] });
    }

    const sheet = base.frame.checkpoint.data?.[selected.summaryKey];
    const inspect = inspectCheckpointRowIds_ACU(sheet);
    if (inspect.duplicates.length > 0) {
        return emptyResult_ACU({
            reason: 'duplicate_row_id',
            errors: [`checkpoint 存在重复 rowId：${inspect.duplicates.join(',')}`],
        });
    }

    const config = getEffectiveSummaryVectorIndexConfig_ACU();
    const validation = validateSummaryVectorIndexConfig_ACU(config);
    if (!validation.valid) {
        return emptyResult_ACU({ reason: 'summary_vector_index_config_invalid', errors: validation.errors });
    }

    let embedding = buildCurrentSummaryVectorEmbeddingIdentity_ACU();
    const prepared = buildPreparedRows_ACU(selected.table, selected.summaryKey);
    if (prepared.error) {
        return emptyResult_ACU({ reason: 'prepared_rows_invalid', errors: [prepared.error] });
    }
    const baseRevision = captureTableRuntimeRevisionForWriteSet_ACU(
        [{ kind: 'sheet', sheetKey: selected.summaryKey }],
        { isolationKey },
    );
    const source = selectRebuildSourceRowIds_ACU({
        checkpointRowIds: inspect.rowIds,
        preparedRowIds: prepared.rows.map((row) => row.rowId),
    });

    const preparedById = new Map(prepared.rows.map((row) => [row.rowId, row]));
    const reusable = new Map<string, SummaryVectorChunkRef_ACU[]>();
    const reusablePackRefsByHash = new Map<string, SummaryVectorPackRef_ACU>();

    if (options.reason === 'rebuild_repair') {
        const head = await resolveSummaryVectorMirrorHead_ACU({
            chat,
            isolationKey,
            sourceTableKey: selected.summaryKey,
            loadManifest: (ref) => loadSummaryVectorMirrorManifest_ACU(ref),
        });
        assertActive();
        if (head.status === 'ok') {
            const headPackRefsByHash = new Map(head.packRefs.map((ref) => [ref.packHash, ref]));
            for (const rowId of source.rowIds) {
                const refs = head.head.get(rowId);
                if (!refs || refs.length === 0) continue;
                let valid = true;
                for (const ref of refs) {
                    const packRef = headPackRefsByHash.get(ref.packHash);
                    const pack = await loadSummaryVectorMirrorPack_ACU({ packHash: ref.packHash, path: packRef?.path || '', chunkCount: 0, byteLength: 0 });
                    assertActive();
                    if (!pack || !pack.chunks[ref.chunkIndex]) {
                        valid = false;
                        break;
                    }
                }
                if (valid) {
                    reusable.set(rowId, refs.map((ref) => ({ ...ref })));
                    for (const ref of refs) {
                        const packRef = headPackRefsByHash.get(ref.packHash);
                        if (packRef) reusablePackRefsByHash.set(ref.packHash, { ...packRef });
                    }
                }
            }
        }
    }

    const toEmbed = source.rowIds.filter((rowId) => !reusable.has(rowId) && preparedById.has(rowId));
    const chunkSources: Array<{ rowId: string; rowKey: string; text: string; vectorSourceHash: string }> = [];
    for (const rowId of toEmbed) {
        const row = preparedById.get(rowId)!;
        const texts = buildRowChunkTexts_ACU(row.vectorSourceText, {
            sentenceCount: config.summaryChunkSentenceCount,
            chunkBySentence: config.summaryIndexChunkChronicleBySentence === true,
        });
        texts.forEach((text) => chunkSources.push({ rowId, rowKey: rowId, text, vectorSourceHash: row.vectorSourceHash }));
    }

    let embeddings: number[][] = [];
    if (chunkSources.length > 0) {
        try {
            const plan = planEmbeddingBatches_ACU(chunkSources, {
                maxRowsPerRequest: config.summaryIndexArchiveMaxConcurrency,
                maxInputCharsPerRequest: Number(config.summaryIndexArchiveMaxInputChars) || 24000,
            });
            const executed = await executeEmbeddingBatchPlan_ACU(plan, {
                maxConcurrentRequests: config.summaryIndexArchiveEmbeddingConcurrency,
                requestEmbeddings: (input) => createEmbeddings_ACU({
                    endpoint: config.embeddingEndpoint,
                    apiKey: config.embeddingApiKey,
                    model: config.embeddingModel,
                    input,
                    signal: options.signal,
                }),
            });
            assertActive();
            embeddings = executed.embeddings;
            if (embeddings.some((vector) => vector.length === 0)) {
                return emptyResult_ACU({ reason: 'embedding_incomplete', errors: ['重建 embedding 结果不完整'] });
            }
            embedding.dimension = embeddings[0].length;
        } catch (error: any) {
            assertActive();
            const embeddingError = error instanceof EmbeddingBatchExecutionError_ACU ? (error as any).cause : error;
            const terminalKinds = new Set(['credential', 'request', 'provider-contract']);
            const isEmbeddingErr = isVectorEmbeddingError_ACU(embeddingError);
            const credential = isEmbeddingErr
                && (embeddingError.kind === 'credential'
                    || Number((embeddingError as any).httpStatus) === 401
                    || Number((embeddingError as any).httpStatus) === 403);
            const retryability: 'retryable' | 'terminal' = (isEmbeddingErr && terminalKinds.has(embeddingError.kind)) || credential
                ? 'terminal'
                : 'retryable';
            return emptyResult_ACU({
                reason: credential ? 'embedding_unauthorized' : 'embedding_failed',
                errors: [error?.message || String(error || 'embedding 失败')],
                retryability,
                ...(credential ? {
                    credentialFingerprint: hashUserInput_ACU([
                        String(config.embeddingEndpoint || '').trim(),
                        String(config.embeddingModel || '').trim(),
                        String(config.embeddingApiKey || '').trim(),
                    ].join('|')),
                } : {}),
            });
        }
    } else if (reusable.size > 0) {
        const first = [...reusable.values()][0]?.[0];
        if (first) embedding.dimension = embedding.dimension;
    }

    assertActive();
    const scope = normalizeSummaryVectorIndexScope_ACU({
        chatKey: currentChatFileIdentifier_ACU,
        isolationKey,
        sourceTableKey: selected.summaryKey,
    });
    const files: SummaryVectorIndexExternalFileRef_ACU[] = [];
    const newRefsByRow = new Map<string, SummaryVectorChunkRef_ACU[]>();
    const packRefsByHash = new Map(reusablePackRefsByHash);
    reusable.forEach((refs, rowId) => newRefsByRow.set(rowId, refs));

    if (chunkSources.length > 0) {
        const packChunks: SummaryVectorIndexContentPackChunk_ACU[] = chunkSources.map((source, index) => ({
            chunkKey: `${source.rowId}:${index}`,
            chunkId: `${source.rowId}:${index}`,
            rowKey: source.rowId,
            text: source.text,
            vector: encodeSummaryVectorMirrorVector_ACU(embeddings[index]),
            vectorEncoding: 'f32b64',
            textHash: source.vectorSourceHash,
        }));
        const packPersist = await persistSummaryVectorMirrorPackPrepared_ACU({
            chatKey: scope.chatKey,
            isolationKey: scope.isolationKey,
            sourceTableKey: scope.sourceTableKey,
            embeddingModel: embedding.model,
            dimension: embedding.dimension,
            chunks: packChunks,
        });
        assertActive();
        files.push(packPersist.file);
        packRefsByHash.set(packPersist.ref.packHash, { ...packPersist.ref });
        chunkSources.forEach((source, index) => {
            const list = newRefsByRow.get(source.rowId) || [];
            list.push({ packHash: packPersist.ref.packHash, chunkIndex: index });
            newRefsByRow.set(source.rowId, list);
        });
    }

    const rows = source.rowIds.map((rowId) => ({
        rowId,
        chunks: newRefsByRow.get(rowId) || [],
    })).filter((row) => row.chunks.length > 0);

    const requiredPackHashes = [...new Set(rows.flatMap((row) => row.chunks.map((chunk) => chunk.packHash)))];
    const missingPackRefs = requiredPackHashes.filter((packHash) => !packRefsByHash.has(packHash));
    if (missingPackRefs.length > 0) {
        return emptyResult_ACU({
            reason: 'rebuild_repair_pack_reference_missing',
            errors: [`重建引用的 pack 缺少可达路径：${missingPackRefs.join(',')}`],
        });
    }
    const packRefs = requiredPackHashes.map((packHash) => ({ ...packRefsByHash.get(packHash)! }));

    if (!isSummaryVectorEmbeddingIdentity_ACU(embedding)) {
        const existingHead = await resolveSummaryVectorMirrorHead_ACU({
            chat,
            isolationKey,
            sourceTableKey: selected.summaryKey,
            loadManifest: (ref) => loadSummaryVectorMirrorManifest_ACU(ref),
        });
        assertActive();
        if (existingHead.status === 'ok' && existingHead.checkpoint && isSummaryVectorEmbeddingIdentity_ACU(existingHead.checkpoint.embedding)) {
            embedding = { ...existingHead.checkpoint.embedding };
        } else {
            try {
                await stripSummaryVectorMirrorFrames_ACU(chat, isolationKey, selected.summaryKey);
                return emptyResult_ACU({
                    success: true,
                    skipped: false,
                    reason: 'empty_rebuild_stripped_illegal_embedding',
                });
            } catch (error: any) {
                return emptyResult_ACU({
                    reason: 'rebuild_commit_failed',
                    errors: [error?.message || String(error || '空重建清理非法 embedding 失败')],
                });
            }
        }
    }

    const split = await partitionMirrorRows_ACU(chat, isolationKey, selected.summaryKey, inspect.rowIds, rows);
    if (!split.baseRows) return emptyResult_ACU({ reason: 'timeline_failed', errors: [split.error!] });
    const manifestPersist = await persistSummaryVectorMirrorManifestPrepared_ACU({
        chatKey: scope.chatKey,
        isolationKey: scope.isolationKey,
        sourceTableKey: scope.sourceTableKey,
        rows: {
            schema: 'summary_vector_mirror_manifest',
            version: 1,
            sourceTableKey: selected.summaryKey,
            rows: split.baseRows,
        },
    });
    assertActive();
    files.push(manifestPersist.file);

    const checkpoint: SummaryVectorIndexMirrorCheckpointV2_ACU = {
        kind: 'vector_full',
        createdAt: Date.now(),
        reason: options.reason === 'rebuild_repair' ? 'rebuild_repair' : options.reason === 'rebuild_user' ? 'rebuild_user' : 'initial',
        sourceTableKey: selected.summaryKey,
        tableCheckpointFingerprint: getTableDataFingerprint_ACU(base.frame.checkpoint.data),
        embedding,
        rowCount: split.baseRows.length,
        vectorRevision: computeSummaryVectorMirrorCheckpointRevision_ACU(split.baseRows),
        manifestRef: manifestPersist.ref,
        packRefs: retainedPacks_ACU(split.baseRows, packRefs),
    };

    const snapshots = chat.map((message) => ({
        message,
        existed: !!message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData'),
        value: message && Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData') ? JSON.parse(JSON.stringify(message.TavernDB_ACU_IsolatedData)) : undefined,
    }));

    try {
        await runTableWriteTransaction_ACU({
            source: 'vector_mirror',
            reason: `summary_vector_mirror_rebuild:${options.reason}`,
            revisionImpact: 'derived_metadata',
            isolationKey,
            writeSet: [{ kind: 'sheet', sheetKey: selected.summaryKey }],
            baseRevision,
            workingDataMode: 'none',
        }, async (ctx) => {
            ctx.assertFresh?.('vector_mirror_rebuild:before_write');
            assertActive();
            await ctx.runCommit(async () => {
                assertActive();
                for (const ref of collectSummaryVectorMirrorFrameRefs_ACU(chat, isolationKey)) {
                    if (ref.frame.summaryVectorIndexFrame) {
                        delete ref.frame.summaryVectorIndexFrame.checkpoint;
                        ref.frame.summaryVectorIndexFrame.logEntries = [];
                        delete ref.frame.summaryVectorIndexFrame;
                    }
                }
                const tagData = chat[base.messageIndex]?.TavernDB_ACU_IsolatedData?.[isolationKey];
                if (!isV2TagData_ACU(tagData)) throw new Error('重建失败：C 层不是 V2 frame。');
                const frame = tagData.storageFrame as TableStorageFrameV2_ACU;
                const mirror: SummaryVectorIndexMirrorFrameV2_ACU = {
                    version: 3,
                    sourceTableKey: selected.summaryKey,
                    checkpoint,
                    logEntries: [],
                };
                frame.summaryVectorIndexFrame = mirror;
                if (!split.append(embedding, packRefs)) throw new Error('纪要行来源已失效，取消重建。');
                clearLegacyVectorFields_ACU(chat);
                const violation = assertSummaryVectorMirrorFrameInvariantsV2_ACU(
                    chat,
                    isolationKey,
                    'rebuildSummaryVectorMirror',
                );
                if (violation) throw new Error(violation);
                const generationBeforeSave = getTableReplayGeneration_ACU();
                await saveChatToHostStrict_ACU();
                absorbOwnTableSave_ACU(generationBeforeSave);
            });
        });
    } catch (error: any) {
        for (const snapshot of snapshots) {
            if (!snapshot.message) continue;
            if (snapshot.existed) snapshot.message.TavernDB_ACU_IsolatedData = snapshot.value;
            else delete snapshot.message.TavernDB_ACU_IsolatedData;
        }
        assertActive();
        return emptyResult_ACU({
            reason: 'rebuild_commit_failed',
            errors: [error?.message || String(error || '重建落盘失败')],
        });
    }

    try {
        await finalizeSummaryVectorMirrorFiles_ACU(files);
    } catch (error: any) {
        logWarn_ACU('[向量镜像] 重建已写入聊天，registry published 失败:', error?.message || error);
    }

    assertActive();
    const flushed = await flushSummaryVectorMirrorNow_ACU({
        isolationKey,
        sourceTableKey: selected.summaryKey,
    });
    assertActive();
    if (!flushed.success) {
        logWarn_ACU(`[向量镜像] 重建后立刻 flush 失败：${flushed.errors.join('; ') || flushed.reason || 'unknown'}`);
    } else if (!flushed.skipped) {
        logDebug_ACU(`[向量镜像] 重建后立刻 flush 完成：rows=${flushed.indexedRowCount}, chunks=${flushed.chunkCount}`);
    }
    void runScopedRetentionGcAfterFlush_ACU({
        chatKey: scope.chatKey,
        isolationKey: scope.isolationKey,
        sourceTableKey: scope.sourceTableKey,
    }).catch((): void => undefined);

    const flushedRows = flushed.success ? (flushed.indexedRowCount || 0) : 0;
    const flushedChunks = flushed.success ? (flushed.chunkCount || 0) : 0;
    return {
        success: true,
        skipped: false,
        indexedRowCount: rows.length + flushedRows,
        skippedRowCount: inspect.emptyCount + prepared.skippedRowCount + (flushed.skippedRowCount || 0),
        chunkCount: chunkSources.length + flushedChunks,
        errors: flushed.success ? [] : [...flushed.errors],
        reason: flushed.success ? undefined : flushed.reason,
    };
}

export function chatHasSummaryVectorMirror_ACU(chat: any[] | null | undefined): boolean {
    if (!Array.isArray(chat)) return false;
    return chat.some((message) => {
        const isolated = message?.TavernDB_ACU_IsolatedData;
        if (!isolated || typeof isolated !== 'object') return false;
        return Object.values(isolated).some((tagData) => frameHasUsableVectorMirror_ACU(tagData));
    });
}

/** 当前 isolation 槽是否已有带行的 V2 向量 checkpoint。空 vector_full 不算已有数据。 */
export function currentEnvironmentHasSummaryVectorMirror_ACU(
    chat: any[] | null | undefined,
    isolationKey: string,
): boolean {
    if (!Array.isArray(chat)) return false;
    const key = String(isolationKey ?? '');
    return chat.some((message) => {
        const isolated = message?.TavernDB_ACU_IsolatedData;
        if (!isolated || typeof isolated !== 'object') return false;
        return frameHasUsableVectorMirror_ACU((isolated as Record<string, any>)[key]);
    });
}

export function chatHasLegacySummaryVectorFields_ACU(chat: any[] | null | undefined): boolean {
    if (!Array.isArray(chat)) return false;
    return chat.some((message) => {
        const isolated = message?.TavernDB_ACU_IsolatedData;
        if (!isolated || typeof isolated !== 'object') return false;
        return Object.values(isolated).some((tagData: any) => (
            tagData?.summaryVectorIndexState
            || tagData?.summaryVectorIndexManifest
            || tagData?.vectorMemoryState
        ));
    });
}
