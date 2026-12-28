import type { ACUMessage } from '../../shared/host-api';
import { hasAnyTableData_ACU, readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { isV2TagData_ACU } from './storage-strategy-resolver';
import { getV2ImportBaselineAiFloor_ACU } from './table-import-baseline';
import { getFrameSheetCheckpointRecords_ACU, getLatestFrameSheetCheckpoint_ACU } from './storage-frame-v2-sheet-events';
import { hasTransitionCheckpointTagData_ACU, redirectReplaySheetKey_ACU, resolveProgressIdentity_ACU } from './storage-frame-v2-replay';
import { mergeNewColumnProgress_ACU } from './new-column-fill';
import { isReplayableV2TagData_ACU, type V2FrameRef_ACU } from './storage-frame-v2-root';

export interface TableHistoryState_ACU {
    newColumns?: import('./new-column-fill').NewColumnFill_ACU[];
    introductionFloor?: number;
    latestAiMessageIndex: number;
    latestDataMessageIndex: number;
    lastTrackedUpdateMessageIndex: number;
    latestDataAiFloor: number;
    lastTrackedUpdateAiFloor: number;
    /** 导入快照或后来加入的表所覆盖的楼层，与实际填表完成记录分开。 */
    lastImportBaselineAiFloor: number;
    /** 自动填表与追平共用的已覆盖前沿。 */
    lastCompletedAiFloor: number;
    hasAnyData: boolean;
    hasTrackedUpdate: boolean;
}

export interface TableCheckpointFloor_ACU {
    messageIndex: number;
    aiFloor: number;
    reason?: string;
    createdAt?: number;
}

interface ResolveTableHistoryOptions_ACU {
    sheetKey: string;
    isSummaryTable: boolean;
    isolationKey: string;
    settings: any;
}

interface MutableTableHistoryState_ACU {
    latestDataMessageIndex: number;
    lastTrackedUpdateMessageIndex: number;
    lastTrackedUpdateAiFloor: number;
}

function isLegacyMatchForMessage_ACU(msg: any, settings: any): boolean {
    const msgIdentity = msg?.TavernDB_ACU_Identity;
    if (settings?.dataIsolationEnabled) {
        return msgIdentity === settings.dataIsolationCode;
    }
    return !msgIdentity;
}

function keyListHasSheet_ACU(value: unknown, sheetKey: string): boolean {
    return Array.isArray(value) && value.includes(sheetKey);
}

function v2EventTouchesSheetData_ACU(event: any, sheetKey: string): boolean {
    return keyListHasSheet_ACU(event?.changedSheetKeys, sheetKey)
        || keyListHasSheet_ACU(event?.filledSheetKeys, sheetKey)
        || keyListHasSheet_ACU(event?.groupKeys, sheetKey);
}

function v2EventTracksFill_ACU(event: any, sheetKey: string): boolean {
    return keyListHasSheet_ACU(event?.filledSheetKeys, sheetKey)
        || keyListHasSheet_ACU(event?.groupKeys, sheetKey);
}

function v2ScheduleFilledFloor_ACU(tagData: any, sheetKey: string): number {
    const fullValue = tagData?.storageFrame?.checkpoint?.scheduleSummary?.[sheetKey]?.lastFilledAiFloor;
    const sheetValue = getLatestFrameSheetCheckpoint_ACU(tagData?.storageFrame, sheetKey)?.scheduleSummary?.lastFilledAiFloor;
    const fullFloor = Number.isFinite(fullValue) && fullValue > 0 ? Number(fullValue) : 0;
    const sheetFloor = Number.isFinite(sheetValue) && sheetValue > 0 ? Number(sheetValue) : 0;
    return Math.max(fullFloor, sheetFloor);
}

function v2EntryAiFloor_ACU(entry: any, fallbackAiFloor: number): number {
    const value = Number(entry?.aiFloor);
    return Number.isFinite(value) && value > 0 ? value : fallbackAiFloor;
}

/**
 * 判断 V2 operation 是否可能修改某个 sheet。
 *
 * sql_batch 和 table_edit_dsl 缺少可靠的 sheet 归属信息。对于保存路由，
 * 将其视为命中所有 sheet，宁可把新增量追加到更晚层，也不能插到未知 SQL 前面。
 */
export function v2OperationTouchesSheet_ACU(operation: any, sheetKey: string): boolean {
    if (!operation || typeof operation !== 'object') return false;
    if (operation.kind === 'sheet_replace') return operation.sheetKey === sheetKey;
    if (operation.kind === 'sheet_schema_migrate') return operation.sheetKey === sheetKey;
    if (operation.kind === 'row_upsert' || operation.kind === 'row_delete' || operation.kind === 'meta_update') return operation.sheetKey === sheetKey;
    if (operation.kind === 'data_replace') return !!operation.data?.[sheetKey];
    if (operation.kind === 'sql_sheet_batch') return operation.sheetKey === sheetKey;
    return operation.kind === 'sql_batch' || operation.kind === 'table_edit_dsl';
}

function v2EntryTouchesSheet_ACU(entry: any, sheetKey: string): boolean {
    return v2EventTouchesSheetData_ACU(entry, sheetKey)
        || (Array.isArray(entry?.operations) && entry.operations.some((operation: any) => v2OperationTouchesSheet_ACU(operation, sheetKey)))
        || (Array.isArray(entry?.patches) && entry.patches.some((patch: any) => patch?.sheetKey === sheetKey));
}

/** 返回当前 replay anchor（最新 full checkpoint）所在消息层，没有则返回 -1。 */
export function getLatestV2FullCheckpointMessageIndex_ACU(chat: ACUMessage[] | any[], isolationKey: string): number {
    if (!Array.isArray(chat)) return -1;
    for (let index = chat.length - 1; index >= 0; index -= 1) {
        const tagData = readIsolatedTagData_ACU(chat[index], isolationKey) as any;
        if (isV2TagData_ACU(tagData) && tagData.storageFrame.checkpoint?.kind === 'full') return index;
    }
    return -1;
}

/**
 * 返回某个 sheet 在当前 replay 区间最后一次拥有显式增量/单表 checkpoint 的消息层。
 * full checkpoint 是基底而不是增量记录，因此不会作为返回值；调用方据此决定追加日志或直接更新基底。
 */
export function getLatestV2SheetReplayMessageIndex_ACU(chat: ACUMessage[] | any[], isolationKey: string, sheetKey: string): number {
    const checkpointIndex = getLatestV2FullCheckpointMessageIndex_ACU(chat, isolationKey);
    if (checkpointIndex < 0 || !sheetKey.startsWith('sheet_')) return -1;
    for (let index = chat.length - 1; index >= checkpointIndex; index -= 1) {
        const tagData = readIsolatedTagData_ACU(chat[index], isolationKey) as any;
        if (!isV2TagData_ACU(tagData)) continue;
        const frame = tagData.storageFrame;
        if (getLatestFrameSheetCheckpoint_ACU(frame, sheetKey)?.kind === 'sheet_full') return index;
        if ((frame.logEntries || []).some((entry: any) => v2EntryTouchesSheet_ACU(entry, sheetKey))) return index;
    }
    return -1;
}

function v2FrameHasSheetData_ACU(tagData: any, sheetKey: string): boolean {
    if (!isV2TagData_ACU(tagData)) return false;
    if (tagData.storageFrame.checkpoint?.kind === 'full' && tagData.storageFrame.checkpoint.data?.[sheetKey]) {
        return true;
    }
    if (getLatestFrameSheetCheckpoint_ACU(tagData.storageFrame, sheetKey)?.kind === 'sheet_full') {
        return true;
    }
    return (tagData.storageFrame.logEntries || []).some((entry: any) => v2EntryTouchesSheet_ACU(entry, sheetKey));
}

function v2FrameTrackedUpdateFloor_ACU(tagData: any, sheetKey: string, messageAiFloor: number): number {
    if (!isV2TagData_ACU(tagData)) return 0;
    let latestFloor = v2ScheduleFilledFloor_ACU(tagData, sheetKey);
    const checkpointEvent = tagData.storageFrame.checkpoint?.event;
    if (v2EventTracksFill_ACU(checkpointEvent, sheetKey)) {
        latestFloor = Math.max(latestFloor, messageAiFloor);
    }
    const sheetCheckpointEvent = getLatestFrameSheetCheckpoint_ACU(tagData.storageFrame, sheetKey)?.event;
    if (v2EventTracksFill_ACU(sheetCheckpointEvent, sheetKey)) {
        latestFloor = Math.max(latestFloor, messageAiFloor);
    }
    for (const entry of tagData.storageFrame.logEntries || []) {
        if (v2EventTracksFill_ACU(entry, sheetKey)) {
            latestFloor = Math.max(latestFloor, v2EntryAiFloor_ACU(entry, messageAiFloor));
        }
    }
    return latestFloor;
}

function hasTableDataInMessage_ACU(msg: any, options: ResolveTableHistoryOptions_ACU): boolean {
    const { sheetKey, isSummaryTable, isolationKey, settings } = options;
    const tagData = readIsolatedTagData_ACU(msg, isolationKey) as any;

    if (v2FrameHasSheetData_ACU(tagData, sheetKey)) {
        return true;
    }

    if (tagData?.independentData?.[sheetKey]) {
        return true;
    }

    if (!isLegacyMatchForMessage_ACU(msg, settings)) {
        return false;
    }

    return !!(
        msg?.TavernDB_ACU_IndependentData?.[sheetKey]
        || (isSummaryTable
            ? msg?.TavernDB_ACU_SummaryData?.[sheetKey]
            : msg?.TavernDB_ACU_Data?.[sheetKey])
    );
}

function getTrackedUpdateFloorInMessage_ACU(msg: any, options: ResolveTableHistoryOptions_ACU, messageAiFloor: number): number {
    const { sheetKey, isolationKey, settings } = options;
    const tagData = readIsolatedTagData_ACU(msg, isolationKey) as any;

    const v2Floor = v2FrameTrackedUpdateFloor_ACU(tagData, sheetKey, messageAiFloor);
    if (v2Floor > 0) {
        return v2Floor;
    }

    const isolatedModifiedKeys = Array.isArray(tagData?.modifiedKeys) ? tagData.modifiedKeys : [];
    const isolatedUpdateGroupKeys = Array.isArray(tagData?.updateGroupKeys) ? tagData.updateGroupKeys : [];

    if (isolatedUpdateGroupKeys.includes(sheetKey) || isolatedModifiedKeys.includes(sheetKey)) {
        return messageAiFloor;
    }

    if (!isLegacyMatchForMessage_ACU(msg, settings)) {
        return 0;
    }

    const legacyModifiedKeys = Array.isArray(msg?.TavernDB_ACU_ModifiedKeys) ? msg.TavernDB_ACU_ModifiedKeys : [];
    const legacyUpdateGroupKeys = Array.isArray(msg?.TavernDB_ACU_UpdateGroupKeys) ? msg.TavernDB_ACU_UpdateGroupKeys : [];
    return legacyUpdateGroupKeys.includes(sheetKey) || legacyModifiedKeys.includes(sheetKey) ? messageAiFloor : 0;
}

export function getLatestAiMessageIndexFromChat_ACU(chat: ACUMessage[] | any[]): number {
    if (!Array.isArray(chat)) return -1;
    for (let i = chat.length - 1; i >= 0; i -= 1) {
        if (chat[i] && !chat[i].is_user) return i;
    }
    return -1;
}

function hasAppendableTableDataFrame_ACU(msg: any, isolationKey: string, settings: any): boolean {
    const tagData = readIsolatedTagData_ACU(msg, isolationKey) as any;
    if (isV2TagData_ACU(tagData) && tagData.storageFrame) return true;
    return hasAnyTableData_ACU(msg, isolationKey, {
        enabled: !!settings?.dataIsolationEnabled,
        code: String(settings?.dataIsolationCode || ''),
    });
}

export function getLatestTableAppendMessageIndexFromChat_ACU(
    chat: ACUMessage[] | any[],
    isolationKey: string,
    settings: any,
): number {
    if (!Array.isArray(chat)) return -1;
    const latestAiMessageIndex = getLatestAiMessageIndexFromChat_ACU(chat);
    for (let i = chat.length - 1; i >= 0; i -= 1) {
        const msg = chat[i];
        if (!msg || msg.is_user) continue;
        if (hasAppendableTableDataFrame_ACU(msg, isolationKey, settings)) return i;
    }
    return latestAiMessageIndex;
}

export function countAiMessagesUpToIndex_ACU(chat: ACUMessage[] | any[], messageIndex: number): number {
    if (!Array.isArray(chat) || messageIndex < 0) return 0;
    let count = 0;
    for (let i = 0; i <= messageIndex && i < chat.length; i += 1) {
        if (chat[i] && !chat[i].is_user) count += 1;
    }
    return count;
}

export function collectV2CheckpointFloorsFromChat_ACU(
    chat: ACUMessage[] | any[] | null | undefined,
    isolationKey: string,
): TableCheckpointFloor_ACU[] {
    if (!Array.isArray(chat)) return [];
    const checkpoints: TableCheckpointFloor_ACU[] = [];
    let aiFloor = 0;
    for (let i = 0; i < chat.length; i += 1) {
        const msg = chat[i];
        if (!msg || msg.is_user) continue;
        aiFloor += 1;
        const tagData = readIsolatedTagData_ACU(msg, isolationKey) as any;
        if (!isV2TagData_ACU(tagData)) continue;
        const checkpoint = tagData.storageFrame.checkpoint;
        if (checkpoint?.kind !== 'full') continue;
        checkpoints.push({
            messageIndex: i,
            aiFloor,
            reason: checkpoint.reason,
            createdAt: checkpoint.createdAt,
        });
    }
    return checkpoints;
}

export function resolveTableHistoryStateFromChat_ACU(
    chat: ACUMessage[] | any[],
    options: ResolveTableHistoryOptions_ACU,
): TableHistoryState_ACU {
    return resolveTableHistoryStatesFromChat_ACU(chat, [options]).get(options.sheetKey) || {
        latestAiMessageIndex: getLatestAiMessageIndexFromChat_ACU(chat),
        latestDataMessageIndex: -1,
        lastTrackedUpdateMessageIndex: -1,
        latestDataAiFloor: 0,
        lastTrackedUpdateAiFloor: 0,
        lastImportBaselineAiFloor: 0,
        lastCompletedAiFloor: 0,
        hasAnyData: false,
        hasTrackedUpdate: false,
    };
}

/**
 * 单次扫描聊天记录，批量解析多张表的历史状态。
 *
 * 旧调用路径会为每张表分别逆序扫描聊天，并在扫描中的每个 AI 楼层再次从头计数，
 * 最坏形成 O(sheetCount * messageCount²)。这里先构建 AI 楼层前缀，再用一次逆序扫描
 * 同时解析所有请求，使调度主路径收敛为 O(messageCount * sheetCount)。
 */
export function resolveTableHistoryStatesFromChat_ACU(
    chat: ACUMessage[] | any[],
    optionsList: ResolveTableHistoryOptions_ACU[],
): Map<string, TableHistoryState_ACU> {
    const safeChat = Array.isArray(chat) ? chat : [];
    const uniqueOptions = new Map<string, ResolveTableHistoryOptions_ACU>();
    for (const options of optionsList || []) {
        if (!options?.sheetKey || uniqueOptions.has(options.sheetKey)) continue;
        uniqueOptions.set(options.sheetKey, options);
    }

    const framesByIsolation = new Map<string, V2FrameRef_ACU[]>();
    const transitions = new Set<string>();
    for (const { isolationKey } of uniqueOptions.values()) framesByIsolation.set(isolationKey, []);
    const aiFloorByMessageIndex = new Array<number>(safeChat.length).fill(0);
    const importBaselineBySheetKey = new Map<string, number>();
    let aiFloor = 0;
    let latestAiMessageIndex = -1;
    for (let index = 0; index < safeChat.length; index += 1) {
        if (safeChat[index] && !safeChat[index].is_user) {
            aiFloor += 1;
            latestAiMessageIndex = index;
            for (const [isolationKey, refs] of framesByIsolation) {
                const tag = readIsolatedTagData_ACU(safeChat[index], isolationKey);
                if (hasTransitionCheckpointTagData_ACU(tag)) transitions.add(isolationKey);
                if (isReplayableV2TagData_ACU(tag)) refs.push({ messageIndex: index, aiFloor, frame: tag.storageFrame });
            }
        }
        aiFloorByMessageIndex[index] = aiFloor;
    }

    // 只展开本次回放确实重定向的键。旧版独立数据仍按原键匹配。
    const introductionFloors = new Map<string, number>();
    const newColumns = new Map<string, import('./new-column-fill').NewColumnFill_ACU[]>();
    const mergedKeys = new Map<string, string[]>();
    for (const [isolationKey, frameRefs] of framesByIsolation) {
        if (!frameRefs.length) continue;
        const identity = resolveProgressIdentity_ACU(safeChat, isolationKey, transitions.has(isolationKey) ? undefined : frameRefs);
        for (const [key, floor] of identity.introductionFloors ?? []) {
            const target = redirectReplaySheetKey_ACU(identity, key);
            if (uniqueOptions.get(target)?.isolationKey === isolationKey) {
                introductionFloors.set(target, floor);
                importBaselineBySheetKey.set(target, Math.max(importBaselineBySheetKey.get(target) ?? 0, floor));
            }
        }
        for (const source of identity.keyRedirects.keys()) {
            const target = redirectReplaySheetKey_ACU(identity, source);
            if (target === source || uniqueOptions.get(target)?.isolationKey !== isolationKey) continue;
            const sources = mergedKeys.get(target) ?? [];
            sources.push(source);
            mergedKeys.set(target, sources);
        }
    }
    const mutable = new Map<string, MutableTableHistoryState_ACU>();
    for (const [sheetKey, options] of uniqueOptions) {
        let baseline = importBaselineBySheetKey.get(sheetKey) ?? 0;
        const keys = [sheetKey, ...(mergedKeys.get(sheetKey) ?? [])];
        // 若表在原加入层之前已被追平/重填写入，resolveProgressIdentity_ACU 不再认定加入基线生效；
        // 但后续加列/改名等单表快照可能已抄写过该加入层的 lastImportBaselineAiFloor，
        // 不得把已被越过的加入基线误当成真正的导入基线。
        const supersededIntroFloors = introductionFloors.has(sheetKey) ? null : new Set<number>();
        for (const { frame, aiFloor } of framesByIsolation.get(options.isolationKey)!) {
            if (!isV2TagData_ACU({ storageFrame: frame })) continue;
            for (const key of keys) {
                if (supersededIntroFloors) {
                    try {
                        for (const record of getFrameSheetCheckpointRecords_ACU(frame)) {
                            const cp = record.checkpoint;
                            if ((record.recordKey === key || cp?.sheetKey === key)
                                && cp?.timeline?.kind === 'sheet_introduction'
                                && !cp.scheduleSummary?.lastFilledAiFloor) {
                                const introBaseline = cp.scheduleSummary?.lastImportBaselineAiFloor;
                                supersededIntroFloors.add(
                                    typeof introBaseline === 'number' && Number.isInteger(introBaseline) && introBaseline > 0 && introBaseline <= aiFloor
                                        ? introBaseline
                                        : aiFloor,
                                );
                            }
                        }
                    } catch { /* 畸形时间线记录由下方读取路径处理 */ }
                }
                // 旧导入存档可能只有表数据、没有该键的摘要。换键后保留这份导入起点，
                // 不把它当作填表记录，也不覆盖显式保存的进度。
                let imported = getV2ImportBaselineAiFloor_ACU(frame, key, aiFloor);
                if (imported > 0 && supersededIntroFloors?.has(imported)) {
                    const checkpointBaseline = frame.checkpoint
                        ? getV2ImportBaselineAiFloor_ACU({ ...frame, perSheetCheckpoints: undefined, sheetTimelineEvents: undefined }, key, aiFloor)
                        : 0;
                    if (imported > checkpointBaseline) imported = checkpointBaseline;
                }
                const inheritedImport = keys.length > 1 && frame.checkpoint?.reason === 'import'
                    && frame.checkpoint.data[key] && !frame.checkpoint.scheduleSummary?.[key];
                baseline = Math.max(baseline, inheritedImport ? aiFloor : imported);
                const columns = frame.newColumnProgress?.[key] ?? frame.checkpoint?.scheduleSummary?.[key]?.newColumns;
                if (Array.isArray(columns)) newColumns.set(sheetKey, mergeNewColumnProgress_ACU(newColumns.get(sheetKey), columns));
            }
        }
        importBaselineBySheetKey.set(sheetKey, baseline);
        mutable.set(sheetKey, {
            latestDataMessageIndex: -1,
            lastTrackedUpdateMessageIndex: -1,
            lastTrackedUpdateAiFloor: 0,
        });
    }

    let unresolvedCount = mutable.size;
    for (let index = safeChat.length - 1; index >= 0 && unresolvedCount > 0; index -= 1) {
        const message = safeChat[index];
        if (!message || message.is_user) continue;
        const messageAiFloor = aiFloorByMessageIndex[index];

        for (const [sheetKey, options] of uniqueOptions) {
            const state = mutable.get(sheetKey)!;
            const sources = mergedKeys.get(sheetKey);
            if (sources) {
                const tag = readIsolatedTagData_ACU(message, options.isolationKey);
                for (const source of sources) {
                    if (state.latestDataMessageIndex === -1 && v2FrameHasSheetData_ACU(tag, source)) {
                        state.latestDataMessageIndex = index;
                    }
                    const tracked = v2FrameTrackedUpdateFloor_ACU(tag, source, messageAiFloor);
                    if (tracked > state.lastTrackedUpdateAiFloor) {
                        state.lastTrackedUpdateMessageIndex = index;
                        state.lastTrackedUpdateAiFloor = tracked;
                    }
                }
            }
            // 后续结构快照可能携带落后的填写摘要；继续回看，直到更早楼层不可能推进前沿。
            const wasResolved = state.latestDataMessageIndex !== -1 && state.lastTrackedUpdateAiFloor >= messageAiFloor;
            if (wasResolved && !sources) continue;

            if (state.latestDataMessageIndex === -1 && hasTableDataInMessage_ACU(message, options)) {
                state.latestDataMessageIndex = index;
            }
            if (state.lastTrackedUpdateAiFloor < messageAiFloor || sources) {
                const trackedFloor = getTrackedUpdateFloorInMessage_ACU(message, options, messageAiFloor);
                if (trackedFloor > state.lastTrackedUpdateAiFloor) {
                    state.lastTrackedUpdateMessageIndex = index;
                    state.lastTrackedUpdateAiFloor = trackedFloor;
                }
            }
            if (!sources && state.latestDataMessageIndex !== -1 && state.lastTrackedUpdateAiFloor >= messageAiFloor - 1) {
                unresolvedCount -= 1;
            }
        }
    }

    const result = new Map<string, TableHistoryState_ACU>();
    for (const [sheetKey, state] of mutable) {
        // 正常进度包含手动填表，补列资格只读提交时记录的值。
        const columns = newColumns.get(sheetKey);
        result.set(sheetKey, {
            ...(columns?.length ? { newColumns: columns } : {}),
            ...(introductionFloors.has(sheetKey) ? { introductionFloor: introductionFloors.get(sheetKey) } : {}),
            latestAiMessageIndex,
            latestDataMessageIndex: state.latestDataMessageIndex,
            lastTrackedUpdateMessageIndex: state.lastTrackedUpdateMessageIndex,
            latestDataAiFloor: state.latestDataMessageIndex >= 0 ? aiFloorByMessageIndex[state.latestDataMessageIndex] : 0,
            lastTrackedUpdateAiFloor: state.lastTrackedUpdateAiFloor,
            lastImportBaselineAiFloor: importBaselineBySheetKey.get(sheetKey) || 0,
            lastCompletedAiFloor: Math.max(state.lastTrackedUpdateAiFloor, importBaselineBySheetKey.get(sheetKey) || 0),
            hasAnyData: state.latestDataMessageIndex !== -1,
            hasTrackedUpdate: state.lastTrackedUpdateAiFloor > 0,
        });
    }
    return result;
}
