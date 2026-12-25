/**
 * service/runtime/v2-display-projection.ts — V2 展示/编辑器基线投影纯函数
 *
 * 从 `helpers-data-merge.ts` 提取，供正常数据载入（`mergeAllIndependentTablesDetailed_ACU`）
 * 与编辑器保存前基线核对（`verifyVisualizerDraftBaselineAfterRewrite`）共用同一套口径，
 * 且严格无副作用：不读写聊天宿主、不改写 `lastMergeQuarantinedSheetKeys`、`lastMergeWarnings`
 * 或任何运行时全局状态。
 */
import { TABLE_ORDER_FIELD_ACU } from '../../shared/constants';
import {
    normalizeCanonicalTableRows_ACU,
    repairLegacyAutoMergedRowTails_ACU,
    repairLegacyOrphanIdentityColumn_ACU,
    restoreLegacyRowIdentity_ACU,
} from '../../shared/canonical-row-normalizer';
import { canonicalizeDisplayName_ACU } from '../../shared/sheet-identity';
import { logError_ACU, logWarn_ACU } from '../../shared/utils';
import { applyGuideMetadataToSheet_ACU, isSameSheetHeader_ACU } from '../template/guide-metadata-overlay';

/**
 * Legacy entry point retained for callers that need in-place normalization.
 *
 * 契约（见 canonical-row-normalizer.ts）：normalizeCanonicalTableRows_ACU 按现行
 * 协议把"空 row_id"当作删除语义，而 xing～spv7.9 时代的数据行按物理位置寻址、
 * row_id 列为 null/缺失——历史读路径必须先经 restoreLegacyRowIdentity_ACU 修复
 * 行身份（只给无身份的行补 ID，已有 row_id 的行保持不变，幂等），否则旧数据的
 * 全部真实行会在规范化时被当作删除剥掉。
 */
export function migrateContentNullToRowId(data: Record<string, any> | null): Record<string, any> | null {
    restoreLegacyRowIdentity_ACU(data);
    normalizeCanonicalTableRows_ACU(data);
    return data;
}

export function hasUsableSheetGuide_ACU(sheetGuideData: any): boolean {
    return !!(sheetGuideData && typeof sheetGuideData === 'object' && Object.keys(sheetGuideData).some(k => k.startsWith('sheet_')));
}

/**
 * 表中是否存在真实数据行（表头之外的行）。
 * 全版本兼容读取契约：带真实行的表在任何读路径上都不允许被静默丢弃，
 * 无论它是否匹配当前模板/指导表（guide 过滤只允许拦截无行的占位表）。
 */
export function sheetHasRealRows_ACU(sheet: any): boolean {
    return Array.isArray(sheet?.content) && sheet.content.length > 1;
}

function reorderSheetDataByKeysPure_ACU(
    dataObj: Record<string, any>,
    orderedSheetKeys: string[],
): Record<string, any> {
    if (!dataObj || typeof dataObj !== 'object') return dataObj;
    const out: Record<string, any> = {};
    Object.keys(dataObj).forEach(k => {
        if (!k.startsWith('sheet_')) out[k] = dataObj[k];
    });
    const keys = Array.isArray(orderedSheetKeys)
        ? orderedSheetKeys
        : Object.keys(dataObj).filter(k => k.startsWith('sheet_'));
    keys.forEach(k => {
        if (dataObj[k]) out[k] = dataObj[k];
    });
    Object.keys(dataObj).forEach(k => {
        if (k.startsWith('sheet_') && dataObj[k] && !(k in out)) out[k] = dataObj[k];
    });
    return out;
}

export interface MergeSheetGuideOptions_ACU {
    structuralAuthority: 'data' | 'guide';
    materializeGuide: (sheetGuideData: any, options: { includeSeedRows: boolean }) => Record<string, any>;
    getSortedKeys: (data: Record<string, any>, options?: any) => string[];
    templateSnapshot?: Record<string, any> | null;
    /** 默认 true；基线核对等静默场景可设 false 避免刷屏告警日志 */
    logWarnings?: boolean;
}

/**
 * 将 Sheet Guide 的结构/元数据叠加到合并数据上。
 *
 * structuralAuthority 决定结构权归属：
 * - 'data'：checkpoint/历史数据持结构权（V2 路径）。guide 只叠加非结构元数据；
 *   表头不一致时保留历史结构，不 padding、不截断、不抛错，仅记录 warning，
 *   并拒绝继承该表的 guide sourceData.ddl。
 * - 'guide'：guide 持结构权（legacy-v1 路径），行为与旧版一致（含 padding）。
 *
 * 返回 { data, quarantinedSheetKeys, warnings }：
 * - data：合并结果（guide 键集驱动过滤与排序语义不变）。
 * - quarantinedSheetKeys：单表处理异常被隔离的表键，不会拖垮整体加载。
 * - warnings：结构不一致等可定位的结构性提示。
 */
export function mergeSheetGuideStructureIntoData_ACU(
    mergedData: Record<string, any>,
    sheetGuideData: any,
    options: MergeSheetGuideOptions_ACU,
): { data: Record<string, any>; quarantinedSheetKeys: string[]; warnings: string[] } {
    const shouldLog = options.logWarnings !== false;
    const guided = options.materializeGuide(sheetGuideData, { includeSeedRows: false });
    const guideKeys = options.getSortedKeys(guided, {
        ignoreChatGuide: true,
        includeMissingFromGuide: true,
        templateSnapshot: options.templateSnapshot,
    });
    const historicalKeysByCanonicalName = new Map<string, string[]>();
    Object.entries(mergedData).forEach(([key, sheet]: [string, any]) => {
        if (!key.startsWith('sheet_') || !sheet || typeof sheet !== 'object') return;
        const canonicalName = canonicalizeDisplayName_ACU(sheet.name);
        if (!canonicalName) return;
        const keys = historicalKeysByCanonicalName.get(canonicalName) || [];
        keys.push(key);
        historicalKeysByCanonicalName.set(canonicalName, keys);
    });
    const quarantinedSheetKeys: string[] = [];
    const warnings: string[] = [];
    const consumedHistoricalKeys = new Set<string>();
    guideKeys.forEach(k => {
        if (!k || !k.startsWith('sheet_')) return;
        // 本轮消费的历史 key：catch 兜底需要把它释放回"未消费"集合，
        // 让末尾的兼容携带循环按原 key 保留历史数据（隔离只丢 guide 表壳，不丢数据）。
        let consumedKeyThisGuide: string | null = null;
        try {
            const guideSheet = guided[k];
            const canonicalName = canonicalizeDisplayName_ACU(guideSheet?.name);
            const historicalKeys = canonicalName ? (historicalKeysByCanonicalName.get(canonicalName) || []) : [];
            // key 同一性优先于名字匹配：历史数据与 guide 使用同一 sheetKey 时，
            // 即使显示名被改过也必须继承，否则改名会导致数据被静默丢弃。
            const directKeyMatch = (mergedData[k] && typeof mergedData[k] === 'object') ? k : null;
            if (!directKeyMatch && historicalKeys.length > 1 && shouldLog) {
                logWarn_ACU(`[Merge] 指导表「${guideSheet?.name || k}」匹配多个历史 Sheet (${historicalKeys.join(', ')})，拒绝自动继承。`);
            }
            const historicalKey = directKeyMatch ?? (historicalKeys.length === 1 ? historicalKeys[0] : null);
            const hist = historicalKey ? mergedData[historicalKey] : undefined;
            if (hist && typeof hist === 'object') {
                consumedHistoricalKeys.add(historicalKey);
                consumedKeyThisGuide = historicalKey;
                const next = JSON.parse(JSON.stringify(hist));
                next.uid = k;

                const guideHeader = (guideSheet && Array.isArray(guideSheet.content) && Array.isArray(guideSheet.content[0]))
                    ? guideSheet.content[0]
                    : null;
                const histHeader = Array.isArray(next.content) && Array.isArray(next.content[0])
                    ? next.content[0]
                    : null;

                if (options.structuralAuthority === 'data') {
                    // ── V2：checkpoint 持结构权 ──
                    // content 原样保留：不覆盖表头、不 padding、不截断。
                    if (!Array.isArray(next.content) || next.content.length === 0) {
                        next.content = [histHeader || ['row_id']];
                    }
                    const headerMatches = !!guideHeader && !!histHeader && isSameSheetHeader_ACU(guideHeader, histHeader);
                    if (guideHeader && histHeader && !headerMatches) {
                        const msg = `[Merge] 表「${String(next.name || guideSheet?.name || k)}」(${k}) 的 Sheet Guide 表头与历史权威数据不一致，`
                            + `已保留历史结构：guide=${guideHeader.length} 列, data=${histHeader.length} 列。`
                            + `如需变更列结构，请通过模板提交触发 schema migration。`;
                        if (shouldLog) logWarn_ACU(msg);
                        warnings.push(msg);
                    }
                    applyGuideMetadataToSheet_ACU(next, guideSheet, { inheritDdl: headerMatches });
                    if (Array.isArray(guideSheet?.seedRows)) next.seedRows = JSON.parse(JSON.stringify(guideSheet.seedRows));
                    guided[k] = next;
                } else {
                    // ── legacy-v1：guide 持结构权（含 padding），结构冲突时降级为历史结构权 ──
                    // 全版本兼容读取契约：guide 表头非法（缺 row_id 首列）或历史行比 guide 表头宽
                    // （旧模板列更多，截断丢格、padding 无意义）时，不 throw、不隔离——该表退回与
                    // V2 分支一致的"保留历史结构 + 叠加 guide 非结构元数据"处理，数据行原样保留。
                    const guideHeaderValid = !guideHeader || String(guideHeader[0] ?? '') === 'row_id';
                    const hasOverwideRow = !!guideHeader && Array.isArray(next.content)
                        && next.content.slice(1).some((row: unknown) => Array.isArray(row) && row.length > guideHeader.length);
                    if (!guideHeaderValid || hasOverwideRow) {
                        if (!Array.isArray(next.content) || next.content.length === 0) {
                            next.content = [histHeader || ['row_id']];
                        }
                        applyGuideMetadataToSheet_ACU(next, guideSheet, { inheritDdl: false });
                        if (Array.isArray(guideSheet?.seedRows)) next.seedRows = JSON.parse(JSON.stringify(guideSheet.seedRows));
                        const reason = !guideHeaderValid
                            ? `Sheet Guide 表头缺少 row_id 首列`
                            : `历史行宽度（最大 ${Math.max(...next.content.slice(1).map((row: unknown) => Array.isArray(row) ? row.length : 0))} 列）超过 Sheet Guide 表头（${guideHeader!.length} 列）`;
                        const msg = `[Merge] 表「${String(next.name || guideSheet?.name || k)}」(${k}) ${reason}，`
                            + `已降级保留历史结构（数据行不截断、不丢弃）。如需变更列结构，请通过模板提交完成迁移。`;
                        if (shouldLog) logWarn_ACU(msg);
                        warnings.push(msg);
                        guided[k] = next;
                    } else {
                        if (guideSheet?.name) next.name = guideSheet.name;
                        if (guideSheet?.sourceData) next.sourceData = JSON.parse(JSON.stringify(guideSheet.sourceData));
                        if (guideSheet?.updateConfig) next.updateConfig = JSON.parse(JSON.stringify(guideSheet.updateConfig));
                        if (guideSheet?.exportConfig) next.exportConfig = JSON.parse(JSON.stringify(guideSheet.exportConfig));
                        if (!Array.isArray(next.content)) next.content = guideHeader ? [guideHeader] : [['row_id']];
                        if (guideHeader) {
                            next.content[0] = guideHeader;
                            const targetLen = guideHeader.length;
                            for (let r = 1; r < next.content.length; r++) {
                                const row = next.content[r];
                                if (!Array.isArray(row)) continue;
                                while (row.length < targetLen) row.push(null);
                            }
                        }
                        if (Number.isFinite(guideSheet?.[TABLE_ORDER_FIELD_ACU])) next[TABLE_ORDER_FIELD_ACU] = Math.trunc(guideSheet[TABLE_ORDER_FIELD_ACU]);
                        if (Array.isArray(guideSheet?.seedRows)) next.seedRows = JSON.parse(JSON.stringify(guideSheet.seedRows));
                        guided[k] = next;
                    }
                }
            } else {
                // guide-only 表（checkpoint 中不存在）：guide 是唯一结构来源。
                if (options.structuralAuthority === 'data') {
                    // V2：校验 row_id 首列后完整物化 guide（含 sourceData.ddl）。
                    const guideHeader = (guideSheet && Array.isArray(guideSheet.content) && Array.isArray(guideSheet.content[0]))
                        ? guideSheet.content[0]
                        : null;
                    if (guideHeader && String(guideHeader[0] ?? '') !== 'row_id') {
                        throw new Error(`Sheet Guide 表头缺少 row_id 首列：${String(guideSheet.uid || guideSheet.name || k)}`);
                    }
                }
                if (Number.isFinite(guideSheet?.[TABLE_ORDER_FIELD_ACU])) {
                    guided[k][TABLE_ORDER_FIELD_ACU] = Math.trunc(guideSheet[TABLE_ORDER_FIELD_ACU]);
                }
            }
        } catch (e) {
            // 读宽容契约：guide 合并失败只隔离 guide 表壳，不允许连带丢历史数据。
            // 释放本轮已消费的历史 key，末尾的兼容携带循环会按原 key 原样保留该表。
            if (consumedKeyThisGuide) consumedHistoricalKeys.delete(consumedKeyThisGuide);
            if (shouldLog) {
                logError_ACU(`[Merge] 表「${k}」合并失败，已隔离 guide 表壳（历史数据按全版本兼容模式原样保留）：`, e);
            }
            delete guided[k];
            quarantinedSheetKeys.push(k);
        }
    });

    // ── 全版本兼容携带：未被任何 guide 表消费的历史表不允许静默丢弃 ──
    // structuralAuthority='data'（V2 checkpoint 权威）：checkpoint 中存在即有效，全部携带；
    // structuralAuthority='guide'（legacy-v1）：仅携带含真实数据行的表——无行的旧模板
    // 占位表继续按"切换模板后不复活"的既有语义丢弃。
    Object.keys(mergedData).forEach(historicalKey => {
        if (!historicalKey.startsWith('sheet_')) return;
        const sheet = mergedData[historicalKey];
        if (!sheet || typeof sheet !== 'object') return;
        if (consumedHistoricalKeys.has(historicalKey)) return;
        if (guided[historicalKey]) return; // key 已被消费或被 guide 占用（direct key match 已优先消费，此分支仅防御）
        const shouldCarry = options.structuralAuthority === 'data' || sheetHasRealRows_ACU(sheet);
        if (!shouldCarry) return;
        guided[historicalKey] = JSON.parse(JSON.stringify(sheet));
        const msg = `[Merge] 表「${String(sheet.name || historicalKey)}」(${historicalKey}) 不在当前模板/指导表中，已按全版本兼容模式保留（数据行不丢弃）。`;
        if (shouldLog) logWarn_ACU(msg);
        warnings.push(msg);
    });
    return { data: guided, quarantinedSheetKeys, warnings };
}

export interface ProjectV2ReplayDataOptions_ACU {
    sheetGuideData?: any;
    materializeGuide: (sheetGuideData: any, options: { includeSeedRows: boolean }) => Record<string, any>;
    getSortedKeys: (data: Record<string, any>, options?: any) => string[];
    reorderData?: (data: Record<string, any>, orderedKeys: string[]) => Record<string, any>;
    templateSnapshot?: Record<string, any> | null;
    logWarnings?: boolean;
}

export interface V2ReplayDisplayProjectionResult_ACU {
    data: Record<string, any> | null;
    quarantinedSheetKeys: string[];
    warnings: string[];
    autoMergedRepairedKeys: string[];
    orphanRepairedKeys: string[];
    orphanWarnings: string[];
}

/**
 * 纯函数投影：将 V2 回放结果按与 `mergeAllIndependentTablesDetailed_ACU` 完全一致的口径
 * 投影为展示/编辑器基线视图（在深拷贝上执行，不修改入参、不触碰任何全局或宿主状态）。
 */
export function projectV2ReplayDataForDisplay_ACU(
    replayData: Record<string, any> | null,
    options: ProjectV2ReplayDataOptions_ACU,
): V2ReplayDisplayProjectionResult_ACU {
    if (!replayData || typeof replayData !== 'object') {
        return {
            data: migrateContentNullToRowId(replayData),
            quarantinedSheetKeys: [],
            warnings: [],
            autoMergedRepairedKeys: [],
            orphanRepairedKeys: [],
            orphanWarnings: [],
        };
    }

    const working = JSON.parse(JSON.stringify(replayData)) as Record<string, any>;
    // [修复顺序] 历史 auto_merged 越界尾列（行宽 = 表头 + 1 且尾格为 'auto_merged'）
    // 必须在 guide 结构比较之前剥离，否则 +1 宽度差会被误判为结构不一致。
    const autoMergedRepairedKeys = repairLegacyAutoMergedRowTails_ACU(working);
    // 孤儿身份列错位（表头 ["row_id", 空占位, …]）同样必须在 guide 结构比较之前
    // 复位：已固化进 checkpoint 的错位形态在此无损归位，宽度差不再误导 padding。
    const orphanRepair = repairLegacyOrphanIdentityColumn_ACU(working);

    if (hasUsableSheetGuide_ACU(options.sheetGuideData)) {
        const mergeResult = mergeSheetGuideStructureIntoData_ACU(working, options.sheetGuideData, {
            structuralAuthority: 'data',
            materializeGuide: options.materializeGuide,
            getSortedKeys: options.getSortedKeys,
            ...(options.templateSnapshot !== undefined ? { templateSnapshot: options.templateSnapshot } : {}),
            logWarnings: options.logWarnings,
        });
        const orderedKeys = options.reorderData
            ? options.getSortedKeys(mergeResult.data)
            : options.getSortedKeys(mergeResult.data, {
                ignoreChatGuide: true,
                includeMissingFromGuide: true,
                ...(options.templateSnapshot !== undefined ? { templateSnapshot: options.templateSnapshot } : {}),
            });
        const reordered = options.reorderData
            ? options.reorderData(mergeResult.data, orderedKeys)
            : reorderSheetDataByKeysPure_ACU(mergeResult.data, orderedKeys);
        return {
            data: migrateContentNullToRowId(reordered),
            quarantinedSheetKeys: mergeResult.quarantinedSheetKeys,
            warnings: mergeResult.warnings,
            autoMergedRepairedKeys,
            orphanRepairedKeys: orphanRepair.changedSheetKeys,
            orphanWarnings: orphanRepair.warnings,
        };
    }

    return {
        data: migrateContentNullToRowId(working),
        quarantinedSheetKeys: [],
        warnings: [],
        autoMergedRepairedKeys,
        orphanRepairedKeys: orphanRepair.changedSheetKeys,
        orphanWarnings: orphanRepair.warnings,
    };
}
