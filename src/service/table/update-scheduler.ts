import { activeNewColumns_ACU, type NewColumnBatch_ACU, type NewColumnFill_ACU } from './new-column-fill';
import { isTakeoverEnabled_ACU } from '../../shared/takeover-control';
/**
 * service/table/update-scheduler.ts — 自动更新调度核心逻辑
 * 从 presentation/triggers/settings-ui-sync/settings-ui-trigger.ts 的 triggerAutomaticUpdateIfNeeded_ACU 中提取
 * 
 * 只负责「遍历表格检查更新条件 + 构建 tablesToUpdate 列表 + 分组」，不涉及 UI（toast/status）。
 */

import { isSummaryOrOutlineTable_ACU, logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { startRuntimePerformanceSpan_ACU } from '../../shared/runtime-performance';
import { extractAutoFillErrorDetails_ACU, logAutoFillSkip_ACU, logAutoFillStage_ACU } from '../../shared/trigger-diagnostics';
import { getSortedSheetKeys_ACU } from '../template/chat-scope';
import { resolveTableHistoryStatesFromChat_ACU } from './table-history';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { getLatestFrameSheetCheckpoint_ACU } from './storage-frame-v2-sheet-events';
import { isNonFillAiFloor_ACU, selectFillEligibleIndices_ACU } from '../runtime/message-handler';
import type { TableUpdatePostCommitWarning_ACU } from './update-orchestrator';

export interface TableUpdateItem {
    newColumns?: NewColumnFill_ACU[];
    sheetKey: string;
    sheetName: string;
    indices: number[];
    /** 完整历史待填缺口（未与 contextDepth 裁剪求交），跨根判定与全量追补使用。 */
    allIndices: number[];
    groupId: number;
    batchSize: number;
    scheduleSignature: string;
}

export interface UpdateGroup {
    requiresBoundaryStaging?: boolean;
    newColumnBatch?: NewColumnBatch_ACU;
    indices: number[];
    batchSize: number;
    groupId: number;
    scheduleSignature: string;
    sheetKeys: string[];
    sheetNames: string[];
}

export interface AutoUpdatePlan {
    tablesToUpdate: TableUpdateItem[];
    updateGroups: Record<string, UpdateGroup>;
}

/**
 * 构建自动更新计划：遍历所有表格，检查每个表的独立更新条件，返回需要更新的表列表和分组
 * 
 * @param liveChat - 当前聊天记录数组
 * @param tableData - 当前表格数据（currentJsonTableData_ACU）
 * @param settings - 当前设置
 * @param isolationKey - 当前隔离标签键名
 * @returns AutoUpdatePlan 包含 tablesToUpdate 和 updateGroups
 */
export function buildAutoUpdatePlan_ACU(
    liveChat: any[],
    tableData: Record<string, any>,
    settings: any,
    isolationKey: string,
    performanceContext?: { runId?: string; parentSpanId?: string },
    logicalHistory?: {
        lastCompletedAiFloorBySheetKey: Readonly<Record<string, number>>;
        aiMessageIndices: readonly number[];
    },
): AutoUpdatePlan {
    const tablesToUpdate: TableUpdateItem[] = [];
    const sheetKeys = getSortedSheetKeys_ACU(tableData);
    const performanceSpan = startRuntimePerformanceSpan_ACU('auto-update-plan', {
        ...performanceContext,
        settings,
        metrics: { messageCount: liveChat.length, sheetCount: sheetKeys.length },
    });

    const historyBySheetKey = logicalHistory
      ? new Map(sheetKeys.map(sheetKey => [sheetKey, { lastCompletedAiFloor: logicalHistory.lastCompletedAiFloorBySheetKey[sheetKey] ?? 0 }]))
      : resolveTableHistoryStatesFromChat_ACU(
        liveChat,
        sheetKeys.map(sheetKey => ({
            sheetKey,
            isSummaryTable: isSummaryOrOutlineTable_ACU(tableData[sheetKey]?.name),
            isolationKey,
            settings,
        })),
    );

    // 逻辑模式的索引只定位请求快照；AI 身份与序号由 Timeline 提供，不推测物理楼层。
    const allAiMessageIndices = logicalHistory
        ? [...logicalHistory.aiMessageIndices]
        : liveChat
        .map((msg: any, index: number) => !msg.is_user ? index : -1)
        .filter((index: number) => index !== -1);

    const totalAiMessages = allAiMessageIndices.length;
    // 可填楼集合整份计划只算一次，各表只查集合；下标已按 !is_user 过滤，不再重复读取 is_user。
    const eligibleIndices = logicalHistory ? null : allAiMessageIndices.filter(index => !isNonFillAiFloor_ACU(liveChat[index]));
    const fillEligibleIndices = eligibleIndices && new Set(eligibleIndices);
    const isFillEligibleIndex = (index: number): boolean => fillEligibleIndices?.has(index) ?? false;

    // 统一的全局默认参数
    const globalFrequency = settings.autoUpdateFrequency || 1;
    const globalSkip = settings.skipUpdateFloors || 0;


    for (const sheetKey of sheetKeys) {
        const table = tableData[sheetKey];
        if (!table) continue;

        const tableConfig = table.updateConfig || {};

        // 获取该表的更新配置 (优先使用表内配置，否则使用全局默认)
        const rawDepth = Number.isFinite(tableConfig.contextDepth) ? tableConfig.contextDepth : -1;
        const rawFreq = Number.isFinite(tableConfig.updateFrequency) ? tableConfig.updateFrequency : -1;
        const rawSkip = Number.isFinite(tableConfig.skipFloors) ? tableConfig.skipFloors : -1;
        const rawBatch = Number.isFinite(tableConfig.batchSize) ? tableConfig.batchSize : -1;
        const rawGroupId = Number.isFinite(tableConfig.groupId) ? Math.trunc(tableConfig.groupId) : -1;

        const threshold = (rawDepth === -1 || rawDepth === 0) ? (settings.autoUpdateThreshold || 3) : Math.max(0, rawDepth);
        const frequency = (rawFreq === -1) ? globalFrequency : rawFreq;
        const skipFloors = Math.max(0, (rawSkip === -1) ? globalSkip : rawSkip);
        const groupId = rawGroupId;

        const history: { lastCompletedAiFloor: number; newColumns?: NewColumnFill_ACU[] } | undefined = historyBySheetKey.get(sheetKey);
        const lastUpdatedAiFloor = history?.lastCompletedAiFloor ?? 0;

        // 待填楼层：物理模式只取可填楼（排除工具楼与旁白），skip 也只数可填楼；前沿仍是 !is_user 序号。
        // 逻辑模式的序列由 Timeline 提供，系统楼已不占 AI 序号，沿用原公式。
        // 历史补填范围 = 完整待更新缺口（不与 contextDepth 求交）：前沿为 0 时必须能从第 1 楼补到当前楼。
        const indicesToUpdate = logicalHistory
            ? (skipFloors > 0 ? allAiMessageIndices.slice(0, -skipFloors) : allAiMessageIndices).slice(lastUpdatedAiFloor)
            : selectFillEligibleIndices_ACU(liveChat, allAiMessageIndices, lastUpdatedAiFloor, skipFloors, isFillEligibleIndex);
        const effectiveUnrecordedFloors = indicesToUpdate.length;

        logDebug_ACU(`[Trigger Check] Table: ${table.name}, TotalAI: ${totalAiMessages}, Skip: ${skipFloors}, LastUpdated: ${lastUpdatedAiFloor}, Unrecorded: ${effectiveUnrecordedFloors}, Freq: ${frequency}`);

        // 新空表历史追平从首楼起，但自动触发频率只数现有存档之后的新增楼层。
        // 仅查已定位的引入帧与最近 frequency 条 AI 消息，不另扫聊天。
        if (!logicalHistory && !lastUpdatedAiFloor && frequency > 0 && effectiveUnrecordedFloors >= frequency
            && table.content?.length === 1 && history && 'latestDataMessageIndex' in history) {
            const index = Number(history.latestDataMessageIndex);
            const frame = index >= 0 && readIsolatedTagData_ACU(liveChat[index], isolationKey)?.storageFrame;
            const cp = frame && getLatestFrameSheetCheckpoint_ACU(frame, sheetKey);
            if (cp?.timeline?.kind === 'sheet_introduction' && cp.scheduleSummary?.lastImportBaselineAiFloor === 0
                && indicesToUpdate.slice(-frequency).some(i => readIsolatedTagData_ACU(liveChat[i], isolationKey)?.storageFrame?.checkpoint?.kind === 'full')) continue;
        }

        // updateFrequency=0：该表不参与自动更新
        if (frequency > 0 && effectiveUnrecordedFloors >= frequency && threshold > 0) {
            tablesToUpdate.push({
                sheetKey,
                sheetName: table.name,
                indices: indicesToUpdate,
                allIndices: indicesToUpdate,
                groupId,
                batchSize: (rawBatch === -1) ? (settings.updateBatchSize || 3) : ((rawBatch > 0) ? rawBatch : (settings.updateBatchSize || 3)),
                scheduleSignature: [groupId, threshold, frequency, skipFloors, rawBatch].join('|'),
            });
        } else if (frequency > 0 && history?.newColumns && eligibleIndices) {
            const pending = activeNewColumns_ACU(history.newColumns, table).filter(c => c.addedAiFloor < totalAiMessages);
            if (!pending.length || !isFillEligibleIndex(allAiMessageIndices[totalAiMessages - 1])) continue;
            const recent = eligibleIndices.slice(-(skipFloors + frequency), skipFloors ? -skipFloors : undefined);
            if (!recent.length) continue;
            const override = settings.tableApiPresetOverridesByName?.[String(table.name).trim()];
            const preset = (typeof override === 'string' && override.trim()) || settings.tableApiPreset || '';
            tablesToUpdate.push({
                sheetKey, sheetName: table.name, indices: recent, allIndices: recent, groupId,
                batchSize: recent.length, newColumns: pending,
                scheduleSignature: JSON.stringify(['new-columns', groupId, preset]),
            });
        }
    }

    const updateGroups: Record<string, UpdateGroup> = {};

    tablesToUpdate.forEach(item => {
        const key = item.scheduleSignature + '|' + item.indices.join(',') + '|' + item.batchSize;
        if (!updateGroups[key]) {
            updateGroups[key] = {
                indices: item.indices,
                batchSize: item.batchSize,
                groupId: item.groupId,
                scheduleSignature: item.scheduleSignature,
                sheetKeys: [],
                sheetNames: []
            };
        }
        if (item.newColumns) {
            const batch = updateGroups[key].newColumnBatch ??= { progress: {} } as NewColumnBatch_ACU;
            batch.progress[item.sheetKey] = item.newColumns;
        }
        updateGroups[key].sheetKeys.push(item.sheetKey);
        updateGroups[key].sheetNames.push(item.sheetName);
    });

    performanceSpan.end({
        groupCount: Object.keys(updateGroups).length,
        changedSheetCount: tablesToUpdate.length,
    });
    return {
        tablesToUpdate,
        updateGroups,
    };
}

// ============================================================
// 前置检查
// ============================================================

/**
 * 检查自动更新的前置条件
 * 纯业务逻辑：不涉及 UI
 */
export function checkAutoUpdatePreConditions_ACU(
    settings: any,
): {
    canProceed: boolean;

    reason?: string;
    /** 稳定原因码：供诊断日志区分失败分支，不承诺为面向用户的文案 */
    code?: 'auto_update_disabled';
} {
    if (!isTakeoverEnabled_ACU()) return { canProceed: false, reason: "数据库接管已暂停。", code: 'auto_update_disabled' };
    if (!settings.autoUpdateEnabled) {
        return { canProceed: false, reason: 'Auto update is disabled via settings.', code: 'auto_update_disabled' };
    }

    // 信号逐次串行调度；待填范围、请求和持久化校验由各自业务层负责。
    return { canProceed: true };
}
// ============================================================
// 执行编排
// ============================================================

/**
 * 自动更新计划的返回值
 */
export interface AutoUpdateResult {
    success: boolean;
    aborted?: boolean;
    failedGroups: number;
    totalGroups: number;
    errors?: string[];
    postCommitWarnings?: TableUpdatePostCommitWarning_ACU[];
    autoMergeTriggered?: boolean;
    autoMergeSuccess?: boolean;
}

/**
 * 自动更新计划的业务操作委托接口
 * 只包含纯业务操作（数据处理），不包含 UI 操作（toast/状态显示）
 */
export interface AutoUpdateOperations {
    processUpdates: (indices: number[], mode: string, options: any) => Promise<any>;
    processGroupedUpdates?: (groups: Array<{ key: string; groupId: number; indices: number[]; batchSize: number; sheetKeys: string[]; requestOptions: Record<string, any> | null }>, mode: string, options: any) => Promise<{ success: boolean; failedGroups: string[]; error?: string; postCommitWarnings?: TableUpdatePostCommitWarning_ACU[] }>;
    refreshData: () => Promise<any>;
    loadAllChatMessages: () => Promise<void>;
    purgeOldLayerData: () => Promise<void>;
}

/**
 * 执行自动更新计划：并发分组执行 + 自动合并检测 + 旧数据清理
 * 
 * 纯业务编排逻辑：决定执行顺序、并发策略、错误处理。
 * 不驱动 UI，只返回结果。presentation 层根据返回值自行决定 UI 操作。
 */
export async function executeAutoUpdatePlan_ACU(
    plan: AutoUpdatePlan,
    settings: any,
    setAutoUpdating: (v: boolean) => void,
    ops: AutoUpdateOperations,
    performanceContext?: { runId?: string; parentSpanId?: string },
    abortController: AbortController = new AbortController(),
): Promise<AutoUpdateResult> {
    const { tablesToUpdate, updateGroups } = plan;
    const groupKeys = Object.keys(updateGroups);
    if (groupKeys.length === 0) return { success: true, failedGroups: 0, totalGroups: 0 };
    const performanceSpan = startRuntimePerformanceSpan_ACU('auto-update-execute', {
        ...performanceContext,
        settings,
        metrics: { groupCount: groupKeys.length, sheetCount: tablesToUpdate.length },
    });

    const totalGroups = groupKeys.length;
    const postCommitWarnings: TableUpdatePostCommitWarning_ACU[] = [];
    const cancelledResult = (): AutoUpdateResult => ({
        success: false, aborted: true, failedGroups: failedGroupKeys.length, totalGroups, errors: failedGroupErrors,
        ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
    });
    const maxConcurrentGroups = Math.max(1, settings.maxConcurrentGroups || 1);
    const failedGroupKeys: string[] = [];
    const failedGroupErrors: string[] = [];
    let executionStage = 'execute';
    const pushGroupError_ACU = (groupKey: string, error: unknown): void => {
        const message = error instanceof Error ? error.message : String(error || '').trim();
        if (!message) return;
        failedGroupErrors.push(`group ${groupKey}: ${message}`);
    };
    const executeGroupChunk = async (
        chunkKeys: string[],
        runner: NonNullable<AutoUpdateOperations['processGroupedUpdates']>,
    ): Promise<void> => {
        const groupedChunk = chunkKeys.map(key => {
            const group = updateGroups[key];
            logDebug_ACU(`[Parallel] Processing grouped update for groupId=${group.groupId}, sheets: ${group.sheetNames.join(', ')}`);
            return {
                key,
                groupId: group.groupId,
                indices: group.indices,
                batchSize: group.batchSize,
                sheetKeys: group.sheetKeys,
                ...(group.newColumnBatch ? { newColumnBatch: group.newColumnBatch } : {}),
                requestOptions: { skipProfileSwitch: true, forceDirectApi: true },
            };
        });
        const groupedOptions = performanceContext?.runId || performanceContext?.parentSpanId
            ? {
                ...(performanceContext.runId ? { performanceRunId: performanceContext.runId } : {}),
                performanceParentSpanId: performanceSpan.id,
            }
            : {};
        const groupedResult = await runner(groupedChunk, 'auto_independent', { ...groupedOptions, abortController });
        postCommitWarnings.push(...(groupedResult.postCommitWarnings || []));
        if ((groupedResult as { aborted?: boolean }).aborted) abortController.abort();
        logAutoFillStage_ACU('chunk_result', {
            runId: performanceContext?.runId, groupCount: chunkKeys.length, success: groupedResult.success,
        });
        if (!groupedResult.success) {
            const groupedError = groupedResult.error || '分组更新失败，未返回具体错误。';
            logAutoFillSkip_ACU('execution_failed', {
                runId: performanceContext?.runId, stage: 'group', failedGroupCount: groupedResult.failedGroups.length,
                ...extractAutoFillErrorDetails_ACU(groupedError),
            });
            failedGroupKeys.push(...groupedResult.failedGroups);
            groupedResult.failedGroups.forEach(groupKey => pushGroupError_ACU(groupKey, groupedError));
        }
    };

    try {
      setAutoUpdating(true);

    for (let start = 0; start < groupKeys.length; start += maxConcurrentGroups) {
        if (abortController.signal.aborted) break;
        const chunkKeys = groupKeys.slice(start, start + maxConcurrentGroups);
        if (ops.processGroupedUpdates) {
            await executeGroupChunk(chunkKeys, ops.processGroupedUpdates);
        } else {
            const groupPromises = chunkKeys.map(key => (async () => {
                const group = updateGroups[key];
                logDebug_ACU(`[Parallel] Processing group update for groupId=${group.groupId}, sheets: ${group.sheetNames.join(', ')}`);

                const success = await ops.processUpdates(group.indices, 'auto_independent', {
                    abortController,
                    planManaged: true,
                    targetSheetKeys: group.sheetKeys,
                    ...(group.newColumnBatch ? { newColumnBatch: group.newColumnBatch, groupKey: key, groupId: group.groupId } : {}),
                    batchSize: group.batchSize,
                    ...(performanceContext?.runId ? { performanceRunId: performanceContext.runId } : {}),
                    requestOptions: { skipProfileSwitch: true, forceDirectApi: true }
                });

                if (success && typeof success === 'object' && success.aborted) abortController.abort();
                return { key, success, sheetNames: group.sheetNames };
            })());

            const results = await Promise.allSettled(groupPromises);
            results.forEach((result, idx) =>{
                if (result.status === 'rejected') {
                    failedGroupKeys.push(chunkKeys[idx]);
                    pushGroupError_ACU(chunkKeys[idx], result.reason || '分组更新异常退出。');
                    return;
                }
                const rawResult = result.value?.success;
                if (rawResult && typeof rawResult === 'object') {
                    postCommitWarnings.push(...(rawResult.postCommitWarnings || []));
                }
                const groupSucceeded = typeof rawResult === 'object' && rawResult !== null && 'success' in rawResult
                    ? (rawResult as { success?: boolean }).success !== false
                    : !!rawResult;
                if (!groupSucceeded) {
                    failedGroupKeys.push(chunkKeys[idx]);
                    const error = rawResult && typeof rawResult === 'object' && 'error' in rawResult
                        ? (rawResult as { error?: unknown }).error
                        : '分组更新失败，未返回具体错误。';
                    pushGroupError_ACU(chunkKeys[idx], error);
                }
            });
        }
    }

    if (failedGroupKeys.length > 0) {
        logAutoFillSkip_ACU('execution_failed', {
            runId: performanceContext?.runId, stage: 'execute', groupCount: totalGroups,
            failedGroupCount: failedGroupKeys.length,
            ...(failedGroupErrors.length > 0 ? extractAutoFillErrorDetails_ACU(failedGroupErrors[0]) : {}),
        });
    }

    // 并发更新完成后统一刷新数据链条
    executionStage = 'refresh';
    logAutoFillStage_ACU('refresh', { runId: performanceContext?.runId });
    logDebug_ACU(`All group updates completed. Forcing data refresh...`);
    await ops.loadAllChatMessages();
    const refreshResult = await ops.refreshData();
    postCommitWarnings.push(...(refreshResult?.postCommitWarnings || []));

    if (abortController.signal.aborted) {
        const result = cancelledResult();
        performanceSpan.end({ success: false, failedGroupCount: result.failedGroups });
        return result;
    }

    // 【已封存】自动合并纪要功能已遗弃：checkAutoMergeTrigger_ACU 恒返回不触发，
    // 本块永不进入合并流程，保留为存档（原因见 service/summary/merge-logic.ts 文件头）。
    let autoMergeTriggered = false;
    let autoMergeSuccess = false;
    try {
        const { checkAutoMergeTrigger_ACU, prepareAutoMergeBatches_ACU, executeAutoMergeBatch_ACU, finalizeAutoMerge_ACU } = await import('../summary/merge-logic');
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

    // 清理超出保留层数的旧数据
    try {
        await ops.purgeOldLayerData();
    } catch (e) {
        logWarn_ACU('清理旧层数据失败:', e);
    }

    const result = {
        success: failedGroupKeys.length === 0,
        failedGroups: failedGroupKeys.length,
        totalGroups,
        errors: failedGroupErrors,
        autoMergeTriggered,
        autoMergeSuccess,
        ...(postCommitWarnings.length ? { postCommitWarnings } : {}),
    };
    performanceSpan.end({ success: result.success, failedGroupCount: result.failedGroups });
    return result;
    } catch (error) {
      performanceSpan.end({ success: false });
      setAutoUpdating(false);
      logAutoFillSkip_ACU(executionStage === 'refresh' ? 'refresh_failed' : 'execution_failed', {
          runId: performanceContext?.runId, stage: executionStage,
          ...extractAutoFillErrorDetails_ACU(error),
      });
      throw error;
    } finally {
      setAutoUpdating(false);
    }
}
