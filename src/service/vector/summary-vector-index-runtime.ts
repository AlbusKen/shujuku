import { captureTakeoverLease_ACU, isTakeoverEnabled_ACU } from '../../shared/takeover-control';
import { throwIfAborted_ACU } from '../../shared/abort-signal';
import { createEmbeddings_ACU } from '../../data/gateways/vector-embedding-gateway';
import { createRerankScores_ACU } from '../../data/gateways/vector-rerank-gateway';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { commitVectorMetadataPatch_ACU } from './summary-vector-index-chat-commit';
import { loadVectorIndexRegistry_ACU, readVectorIndexJsonFile_ACU } from '../../data/storage/vector-index-st-files-storage';
import { logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { stripThinkingAndUiBlocks_ACU, stripThinkingBlocks_ACU } from '../../shared/text-thinking-utils';
import { normalizeSummaryVectorIndexScope_ACU, normalizeSummaryVectorIsolationKey_ACU } from '../../shared/summary-vector-index-scope';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { callAIWithPreset_ACU, isApiPresetUnresolvedError_ACU } from '../ai/api-call';
import { getCurrentWorldbookConfig_ACU } from '../settings/settings-readers';
import { getVectorPipelinePlanForCurrentChat_ACU, isVectorPipelineEnabledForCurrentChat_ACU } from '../fill-mode/fill-mode-gate';
import { getInjectionTargetLorebook_ACU, getIsolationPrefix_ACU } from '../worldbook/injection-engine';
import { applyChronicleTableBlueLights_ACU } from '../worldbook/chronicle-blue-light';
import {
    createLorebookEntries_ACU,
    getLorebookEntries_ACU,
    isWorldbookApiAvailable_ACU,
    setLorebookEntries_ACU,
} from '../worldbook/worldbook-service';
import { getEffectiveSummaryVectorIndexConfig_ACU, validateSummaryVectorIndexConfig_ACU } from './vector-memory-config';
import {
    clearLastVectorTableRecallDiagnostic_ACU,
    getLastVectorTableRecallDiagnostic_ACU,
    setLastSummaryVectorRecallSucceeded_ACU,
    setLastVectorTableRecallDiagnostic_ACU,
    subscribeVectorTableRecallDiagnostic_ACU,
    type VectorTableRecallDiagnosticItem_ACU,
    type VectorTableRecallDiagnosticSnapshot_ACU,
} from './summary-vector-index-recall-status';
export {
    clearLastVectorTableRecallDiagnostic_ACU,
    getLastVectorTableRecallDiagnostic_ACU,
    setLastVectorTableRecallDiagnostic_ACU,
    subscribeVectorTableRecallDiagnostic_ACU,
    type VectorTableRecallDiagnosticItem_ACU,
    type VectorTableRecallDiagnosticSnapshot_ACU,
};
import { enqueueSummaryVectorIndexFlush_ACU } from './summary-vector-index-flush-queue';
import {
    chatHasLegacySummaryVectorFields_ACU,
    rebuildSummaryVectorMirror_ACU,
} from './summary-vector-mirror-rebuild';
import { resolveSummaryVectorMirrorHead_ACU } from './summary-vector-mirror-resolver';
import {
    decodeSummaryVectorMirrorVector_ACU,
    loadSummaryVectorMirrorManifest_ACU,
    loadSummaryVectorMirrorPack_ACU,
} from './summary-vector-mirror-storage';
import { mapWithBoundedConcurrency_ACU } from '../../shared/bounded-concurrency';

/** 召回时并行读取镜像 pack 的上限：兼顾手机网络往返与瞬时内存/服务端压力。 */
const SUMMARY_VECTOR_MIRROR_PACK_READ_CONCURRENCY_ACU = 4;
import { buildCurrentSummaryVectorEmbeddingIdentity_ACU } from './summary-vector-mirror-writer';
import {
    logSummaryVectorIndexIdentityEvent_ACU,
    validateSingleFileSnapshotIdentity_ACU,
    type VectorIndexSingleSnapshotBlob_ACU,
} from './summary-vector-index-storage-service';
import type {
    ChatSummaryVectorIndexChunk_ACU,
    ChatSummaryVectorIndexManifest_ACU,
    ChatSummaryVectorIndexRow_ACU,
    ChatSummaryVectorIndexState_ACU,
    SummaryVectorIndexSnapshotLayer_ACU,
    SummaryVectorMirrorHeadResult_ACU,
} from './summary-vector-index-types';
import {
    reciprocalRankFusion_ACU,
    sparseSearchBm25_ACU,
    type SummaryHybridCandidate_ACU,
} from './summary-vector-hybrid-retrieval';
import {
    buildPreparedRows_ACU,
    findSummaryTable_ACU,
    resolveColumnIndexByAliases_ACU,
    SUMMARY_CHRONICLE_COLUMN_ALIASES_ACU,
    SUMMARY_INDEX_CODE_COLUMN_ALIASES_ACU,
    SUMMARY_LOCATION_COLUMN_ALIASES_ACU,
    SUMMARY_SUMMARY_COLUMN_ALIASES_ACU,
    SUMMARY_TIME_SPAN_COLUMN_ALIASES_ACU,
    type SummaryVectorArchivePreparedRow_ACU,
} from './summary-vector-index-archive-service';

export interface SummaryVectorIndexRuntimeOptions_ACU {
    userInput?: string;
    source?: string;
    signal?: AbortSignal;
    /** 发送租约检查：停止或聊天切换后禁止迟到结果写回。 */
    assertActive?: () => void;
    /** 同步宿主本轮已加载的纪要行状态；仅按世界书和 uid 匹配。 */
    onVectorTableEntriesApplied?: (book: string, entries: Array<{ uid: unknown; type: string }>) => void;
    /**
     * 跳过 8s 去重窗口。仅供"索引自愈重建后在同一次发送里补跑召回"使用：
     * 第一次调用已登记签名，不绕过的话补跑会被当作重复钩子触发直接去重掉。
     */
    bypassDedupe?: boolean;
}

export interface SummaryVectorIndexRuntimeResult_ACU {
    success: boolean;
    skipped?: boolean;
    reason?: string;
    keywordCount?: number;
    candidateCount?: number;
    injectedCount?: number;
    denseCandidateCount?: number;
    sparseCandidateCount?: number;
    fusionCandidateCount?: number;
    /** rerank 阶段的实际结果：applied 才代表重排序真正参与了本轮选取。 */
    rerankStatus?: SummaryRerankStatus_ACU;
    rerankError?: string;
    /** 本轮送去 rerank 的 documents 条数（按行去重后）。 */
    rerankDocumentCount?: number;
    /** 关键词 AI 是否参与了本轮 query 构造。 */
    keywordGenerationEnabled?: boolean;
    /** API/异常类失败的可读原因，供 UI toast 展示。 */
    error?: string;
    /** 本轮召回所属填表模式：vector 切换纪要条目蓝灯，crossfire 覆写纪要索引。 */
    mode?: 'vector' | 'crossfire';
}

interface RankedSummaryCandidate_ACU extends SummaryHybridCandidate_ACU {
    chunk: ChatSummaryVectorIndexChunk_ACU;
    row: ChatSummaryVectorIndexRow_ACU;
    score: number;
    rerankScore?: number;
}

// T12：recent-fixed 注入项与排序候选的判别联合。recent_fixed 项不携带 chunk（无向量，
// 不参与 rerank / 排序），只提供 row 用于覆盖内容输出；ranked 项来自 dense/sparse/fusion。
type SummaryIndexSelectedCandidate_ACU =
    | { kind: 'recent_fixed'; row: ChatSummaryVectorIndexRow_ACU }
    | { kind: 'ranked'; chunk: ChatSummaryVectorIndexChunk_ACU; row: ChatSummaryVectorIndexRow_ACU; score: number; rerankScore?: number };

let lastRuntimeSignature_ACU = '';
let lastRuntimeAt_ACU = 0;
const SUMMARY_VECTOR_INDEX_RUNTIME_DEDUPE_MS_ACU = 8000;

/** 重置去重窗口状态（测试隔离用；生产路径依赖签名中的 chatKey 自然区分聊天）。 */
export function resetSummaryVectorIndexRuntimeDedupeState_ACU(): void {
    lastRuntimeSignature_ACU = '';
    lastRuntimeAt_ACU = 0;
}

function normalizeText_ACU(value: any): string {
    return String(value ?? '').trim();
}

function buildRecentContext_ACU(pairCount: number): string {
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) return '';
    const limit = Math.max(2, Math.min(chat.length, Math.max(1, pairCount) * 2 + 2));
    return chat.slice(Math.max(0, chat.length - limit))
        .map((message: any) => {
            const role = message?.is_user ? '用户' : 'AI';
            const text = stripThinkingAndUiBlocks_ACU(normalizeText_ACU(message?.mes))
                .replace(/<[^>]+>/g, '')
                .trim();
            return text ? `${role}: ${text}` : '';
        })
        .filter(Boolean)
        .join('\n');
}

function renderKeywordPromptMessages_ACU(segments: any[], variables: { recentContext: string; userInput: string }): any[] {
    return (Array.isArray(segments) ? segments : [])
        .map((segment) => ({
            role: ['system', 'assistant', 'user'].includes(String(segment?.role || '').toLowerCase())
                ? String(segment.role).toLowerCase()
                : 'user',
            content: normalizeText_ACU(segment?.content)
                .replace(/\$RECENT_CONTEXT/g, variables.recentContext)
                .replace(/\$USER_INPUT/g, variables.userInput),
        }))
        .filter((segment) => segment.content);
}

function extractLastKeywordsBlock_ACU(strippedText: string): string {
    const closedPattern = /<keywords(?:\s[^>]*)?>([\s\S]*?)<\/\s*keywords\s*>/gi;
    let foundClosed = false;
    let lastClosedContent = '';
    let match: RegExpExecArray | null;
    while ((match = closedPattern.exec(strippedText)) !== null) {
        const openEnd = match[0].indexOf('>');
        if (openEnd > 0 && /\/\s*>$/.test(match[0].slice(0, openEnd + 1))) continue;
        foundClosed = true;
        lastClosedContent = String(match[1] || '').trim();
    }
    if (foundClosed) return lastClosedContent;

    // 截断容错：缺闭合 </keywords> 时，取最后一个开标签之后的文本
    const openPattern = /<keywords(?:\s[^>]*)?>/gi;
    let lastOpenEnd = -1;
    while ((match = openPattern.exec(strippedText)) !== null) {
        if (/\/\s*>$/.test(match[0])) continue;
        lastOpenEnd = match.index + match[0].length;
    }
    if (lastOpenEnd >= 0) {
        return strippedText.slice(lastOpenEnd).trim();
    }
    return '';
}

export function parseKeywords_ACU(text: string): string[] {
    const stripped = stripThinkingBlocks_ACU(normalizeText_ACU(text));
    if (!stripped) {
        logWarn_ACU('[交火模式纪要索引] AI 回复剥离思考块后为空，跳过关键词提取。');
        return [];
    }
    // 优先：先剥离思考块后，从最后一个 <keywords> 标签提取（支持属性/空白与截断容错）
    let keywordContent = extractLastKeywordsBlock_ACU(stripped);
    // 回退：从单行 "关键词：" 前缀提取（不贪婪吞到文末）
    if (!keywordContent) {
        const fallbackMatch = stripped.match(/关键词[：:]\s*([^\r\n]+)/i);
        if (fallbackMatch) {
            keywordContent = fallbackMatch[1].trim();
            logDebug_ACU('[交火模式纪要索引] AI 未使用 <keywords> 标签，已从"关键词："前缀回退提取。');
        }
    }
    if (!keywordContent) {
        logWarn_ACU('[交火模式纪要索引] AI 回复中未找到 <keywords> 标签或"关键词："前缀，跳过关键词提取。');
        return [];
    }
    const cleanedItems = keywordContent
        .replace(/<[^>]+>/g, '')
        .split(/[，,、\n;；|]/g)
        .map((item) => item.replace(/^[-*\d.、\s]+/, '').trim())
        .filter((item) => item.length > 0);
    return Array.from(new Set(cleanedItems)).slice(0, 24);
}

async function generateKeywords_ACU(config: any, userInput: string, signal?: AbortSignal): Promise<string[]> {
    // 用户可关闭关键词 AI：query 只用输入本身，省一次 LLM 往返。缺省（老配置无字段）视为开启。
    if (config.keywordGenerationEnabled === false) return [];
    const recentContext = buildRecentContext_ACU(config.keywordContextPairCount || 1);
    const messages = renderKeywordPromptMessages_ACU(config.keywordPromptGroup || [], { recentContext, userInput });
    if (messages.length === 0) return [];
    const attempts = Math.max(1, Number(config.keywordGenerationMaxAttempts) || 1);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await callAIWithPreset_ACU(messages, config.keywordApiPreset || '', undefined, signal);
            const keywords = parseKeywords_ACU(response || '');
            if (keywords.length > 0) return keywords;
        } catch (error) {
            throwIfAborted_ACU(signal);
            if (isApiPresetUnresolvedError_ACU(error)) {
                logError_ACU(`[交火模式纪要索引] 关键词生成预设不可用：`, error);
                break;
            }
            logWarn_ACU(`[交火模式纪要索引] 关键词生成失败 ${attempt}/${attempts}:`, error);
        }
    }
    return [];
}

// T10：query 向量模长预计算。与 cosineSimilarity_ACU 内部的 leftNorm 算法逐位一致，
// 外提后循环内不再重复累加 query 的平方和。
function computeVectorNorm_ACU(vector: number[] | Float32Array): number {
    if ((!Array.isArray(vector) && !(vector instanceof Float32Array)) || vector.length <= 0) return 0;
    let norm = 0;
    for (const value of vector) {
        const num = Number(value) || 0;
        norm += num * num;
    }
    return Math.sqrt(norm);
}

// T10：cosine 相似度，query 模长由调用方预计算传入（循环内只算点积与候选模长）。
// T2：维度不一致直接返回 0，不再截断后照常打分——截断会把混维向量静默当成相似，
// 产生错误召回且难以察觉。维度一致的路径与改动前逐项等价。
function cosineSimilarity_ACU(left: number[] | Float32Array, right: number[] | Float32Array, leftNorm: number): number {
    if ((!Array.isArray(left) && !(left instanceof Float32Array))
        || (!Array.isArray(right) && !(right instanceof Float32Array))
        || left.length !== right.length || left.length <= 0) return 0;
    const length = left.length;
    let dot = 0;
    let rightNorm = 0;
    for (let index = 0; index < length; index += 1) {
        const a = Number(left[index]) || 0;
        const b = Number(right[index]) || 0;
        dot += a * b;
        rightNorm += b * b;
    }
    if (leftNorm <= 0 || rightNorm <= 0) return 0;
    return dot / (leftNorm * Math.sqrt(rightNorm));
}

export type SummaryRerankStatus_ACU = 'applied' | 'not_configured' | 'no_candidates' | 'skipped_within_topk' | 'empty_response' | 'failed';

/** Rerank 阶段的结果：candidates 始终可用；未应用时 status 说明原因，供结果对象与日志透出。 */
interface SummaryRerankOutcome_ACU {
    candidates: RankedSummaryCandidate_ACU[];
    status: SummaryRerankStatus_ACU;
    error?: string;
    /** 实际送去 rerank 的 documents 条数（按行去重后）。 */
    documentCount?: number;
}

/**
 * 融合候选按行去重：一行可能有多个 chunk 命中，选取与注入都以行为单位，
 * rerank 也只需要给每行打一次分。保留每行融合分最高（首次出现）的候选。
 */
function dedupeCandidatesByRow_ACU(candidates: RankedSummaryCandidate_ACU[]): RankedSummaryCandidate_ACU[] {
    const seen = new Set<string>();
    const result: RankedSummaryCandidate_ACU[] = [];
    for (const candidate of candidates) {
        const rowKey = candidate.row.rowKey;
        if (seen.has(rowKey)) continue;
        seen.add(rowKey);
        result.push(candidate);
    }
    return result;
}

/**
 * Rerank 的 document 用实时纪要表的正文（概览 + 纪要）而不是 chunk 文本：
 * 交叉编码器的优势在长文本细粒度匹配，喂它 30 字概览等于把它当 embedding 用。
 * 读不到实时正文（模板无纪要列 / 表未加载）时回退到 chunk 文本。
 */
function buildRerankDocument_ACU(candidate: RankedSummaryCandidate_ACU, live: LiveSummaryVectorRows_ACU | null): string {
    const liveRow = live?.byRowId.get(candidate.row.rowId);
    const summary = normalizeText_ACU(liveRow?.summary || candidate.row.summary);
    const chronicle = normalizeText_ACU(liveRow?.chronicleText);
    const combined = [summary, chronicle].filter(Boolean).join('\n');
    return combined || normalizeText_ACU(candidate.chunk.text);
}

// P4：统一走 vector-rerank-gateway 网关（超时可中断、安全 JSON 解析），消除此前内联 fetch 与网关的双实现漂移。
// 失败时保留既有语义：回退 embedding 排序——但用户明确配置了 rerank 却每次都失败，必须以 error 级别透出，
// warn 级别默认关闭时会让「rerank 从未生效」完全不可见。
async function rerankCandidates_ACU(
    config: any,
    query: string,
    candidates: RankedSummaryCandidate_ACU[],
    live: LiveSummaryVectorRows_ACU | null,
    signal?: AbortSignal,
    rerankRequired = false,
): Promise<SummaryRerankOutcome_ACU> {
    const endpoint = normalizeText_ACU(config.rerankEndpoint);
    const model = normalizeText_ACU(config.rerankModel);
    if (!endpoint || !model) return { candidates, status: 'not_configured' };
    if (candidates.length === 0) return { candidates, status: 'no_candidates' };
    const rowCandidates = dedupeCandidatesByRow_ACU(candidates);
    const topK = Math.max(1, Math.floor(Number(config.topK) || 1));
    // 池子不比 topK 大，rerank 改变不了"谁进目录"，只是白花一次请求。
    if (rowCandidates.length <= topK) {
        logDebug_ACU(`[交火模式纪要索引] 候选行 ${rowCandidates.length} ≤ topK ${topK}，跳过 rerank。`);
        return { candidates: rowCandidates, status: 'skipped_within_topk', documentCount: 0 };
    }
    const modeTag = rerankRequired ? '[向量表格]' : '[交火模式纪要索引]';
    const impactNote = rerankRequired
        ? '向量表格模式依赖 Rerank 重排序，本轮召回已终止并撤回纪要条目，不会回退'
        : '本轮回退到 Embedding 排序';
    try {
        const documents = rowCandidates.map((candidate) => buildRerankDocument_ACU(candidate, live));
        const results = await createRerankScores_ACU({
            endpoint,
            model,
            apiKey: normalizeText_ACU(config.rerankApiKey) || undefined,
            query,
            documents,
            instruction: normalizeText_ACU(config.rerankInstruction) || undefined,
            batchSize: config.rerankBatchSize,
            signal,
        });
        const byIndex = new Map<number, number>();
        results.forEach((item) => {
            if (item.index >= 0 && item.index < rowCandidates.length) byIndex.set(item.index, item.relevanceScore);
        });
        if (byIndex.size === 0) {
            logError_ACU(`${modeTag} Rerank 响应没有任何可用的评分（endpoint=${endpoint}, model=${model}），${impactNote}。请检查服务商返回格式是否为 results[].index / relevance_score。`);
            return { candidates: rowCandidates, status: 'empty_response', error: 'rerank 响应中没有可用评分', documentCount: documents.length };
        }
        return {
            status: 'applied',
            documentCount: documents.length,
            candidates: rowCandidates
                .map((candidate, index) => ({ ...candidate, rerankScore: byIndex.get(index) ?? candidate.score }))
                .sort((left, right) => (right.rerankScore ?? right.score) - (left.rerankScore ?? left.score)),
        };
    } catch (error) {
        throwIfAborted_ACU(signal);
        const message = error instanceof Error ? error.message : String(error);
        logError_ACU(`${modeTag} Rerank 调用失败（endpoint=${endpoint}, model=${model}），${impactNote}：${message}`);
        return { candidates: rowCandidates, status: 'failed', error: message };
    }
}

function escapeMarkdownTableCell_ACU(value: any): string {
    return normalizeText_ACU(value)
        .replace(/\r?\n+/g, '<br>')
        .replace(/\|/g, '\\|');
}

function buildFallbackSummaryIndexOverwriteContent_ACU(selectedRows: ChatSummaryVectorIndexRow_ACU[]): string {
    const lines = [
        '# 纪要索引',
        '',
        '| 时间 | 地点 | 概要 | 编码索引 |',
        '|---|---|---|---|',
    ];

    selectedRows.forEach((row) => {
        lines.push(`| ${escapeMarkdownTableCell_ACU(row.timeSpan)} | ${escapeMarkdownTableCell_ACU(row.location)} | ${escapeMarkdownTableCell_ACU(row.summary)} | ${escapeMarkdownTableCell_ACU(row.indexCode)} |`);
    });

    if (selectedRows.length === 0) {
        lines.push('|  |  | （无命中纪要） |  |');
    }

    return lines.join('\n');
}

function resolveCrossfireExtraIndexColumns_ACU(): { columns: string[]; colIndexes: number[]; headerRow: any[]; table: any; template: string } | null {
    try {
        const selected = findSummaryTable_ACU();
        const table = selected?.table;
        const cfg = table?.exportConfig;
        if (!table || !cfg || cfg.extraIndexEnabled !== true) return null;
        const content = Array.isArray(table.content) ? table.content : [];
        const headerRow = Array.isArray(content[0]) ? content[0] : [];
        if (headerRow.length === 0) return null;
        const selectedRaw = Array.isArray(cfg.extraIndexColumns) ? cfg.extraIndexColumns : [];
        const columns: string[] = [];
        for (const col of selectedRaw) {
            if (typeof col === 'string' && headerRow.includes(col) && !columns.includes(col)) columns.push(col);
        }
        if (columns.length === 0) return null;
        const colIndexes = columns.map((col) => headerRow.indexOf(col)).filter((idx) => idx >= 0);
        if (colIndexes.length === 0) return null;
        const template = typeof cfg.extraIndexInjectionTemplate === 'string' ? cfg.extraIndexInjectionTemplate : '';
        return { columns, colIndexes, headerRow, table, template };
    } catch (_error) {
        return null;
    }
}

function getStoredRowFallbackCell_ACU(row: ChatSummaryVectorIndexRow_ACU, columnName: string): string {
    const name = String(columnName || '').trim();
    if (SUMMARY_TIME_SPAN_COLUMN_ALIASES_ACU.includes(name)) return (row as any)?.timeSpan ?? '';
    if (SUMMARY_LOCATION_COLUMN_ALIASES_ACU.includes(name)) return (row as any)?.location ?? '';
    if (SUMMARY_SUMMARY_COLUMN_ALIASES_ACU.includes(name)) return (row as any)?.summary ?? '';
    if (SUMMARY_INDEX_CODE_COLUMN_ALIASES_ACU.includes(name)) return (row as any)?.indexCode ?? '';
    if (SUMMARY_CHRONICLE_COLUMN_ALIASES_ACU.includes(name)) return (row as any)?.vectorSourceText ?? '';
    return '';
}

function buildSummaryIndexOverwriteContent_ACU(candidates: SummaryIndexSelectedCandidate_ACU[]): string {
    const selectedRows = (Array.isArray(candidates) ? candidates : [])
        .map((candidate) => candidate.row)
        .filter((row): row is ChatSummaryVectorIndexRow_ACU => !!row)
        .sort((left, right) => (Number(left.rowOrder) || 0) - (Number(right.rowOrder) || 0));

    try {
        const spec = resolveCrossfireExtraIndexColumns_ACU();
        if (spec) {
            const content = Array.isArray(spec.table?.content) ? spec.table.content : [];
            const dataRows = content.slice(1).filter((row: any) => Array.isArray(row));
            const indexCodeColIdx = resolveColumnIndexByAliases_ACU(spec.headerRow, SUMMARY_INDEX_CODE_COLUMN_ALIASES_ACU);
            const byIndexCode = new Map<string, any[]>();
            dataRows.forEach((row: any[]) => {
                const indexCode = indexCodeColIdx >= 0 ? normalizeText_ACU(row?.[indexCodeColIdx]) : '';
                if (indexCode && !byIndexCode.has(indexCode)) byIndexCode.set(indexCode, row);
            });
            const lines = [
                `| ${spec.columns.join(' | ')} |`,
                `|${spec.columns.map(() => '---').join('|')}|`,
            ];
            selectedRows.forEach((row) => {
                const liveRow = byIndexCode.get(normalizeText_ACU((row as any)?.indexCode)) || null;
                const cells = spec.colIndexes.map((colIdx, i) => {
                    let value = '';
                    if (liveRow) {
                        const v = liveRow[colIdx];
                        value = v === null || v === undefined ? '' : String(v);
                    } else {
                        value = getStoredRowFallbackCell_ACU(row, spec.columns[i]);
                    }
                    return escapeMarkdownTableCell_ACU(value);
                });
                lines.push(`| ${cells.join(' | ')} |`);
            });
            if (selectedRows.length === 0) {
                const markerCol = spec.columns.findIndex((col) => SUMMARY_SUMMARY_COLUMN_ALIASES_ACU.includes(String(col).trim()));
                const markerIdx = markerCol >= 0 ? markerCol : 0;
                lines.push(`| ${spec.columns.map((_, i) => (i === markerIdx ? '（无命中纪要）' : '')).join(' | ')} |`);
            }
            const tableText = lines.join('\n');
            if (spec.template && spec.template.includes('$1')) {
                return spec.template.replace('$1', tableText);
            }
            return `# 纪要索引\n\n${tableText}`;
        }
    } catch (error) {
        logWarn_ACU('[交火模式纪要索引] 自定义列拼表失败，回退固定4列:', error);
    }
    return buildFallbackSummaryIndexOverwriteContent_ACU(selectedRows);
}

const SUMMARY_VECTOR_OVERVIEW_RESTORE_REASONS_ACU = new Set([
    'embedding_failed',
    'empty_query_embedding',
    'no_candidates',
    'no_chunks',
    'no_selected_rows',
    'below_min_rows',
    'rerank_failed',
    'vector_rerank_failed',
]);

async function restoreSummaryIndexOverview_ACU(rows: ChatSummaryVectorIndexRow_ACU[]): Promise<void> {
    const selected = (Array.isArray(rows) ? rows : [])
        .filter((row): row is ChatSummaryVectorIndexRow_ACU => !!row)
        .sort((left, right) => (Number(left.rowOrder) || 0) - (Number(right.rowOrder) || 0))
        .map((row): SummaryIndexSelectedCandidate_ACU => ({ kind: 'recent_fixed', row }));
    await upsertOriginalSummaryIndexEntry_ACU(buildSummaryIndexOverwriteContent_ACU(selected));
}

async function finalizeSummaryVectorRecallResult_ACU(
    result: SummaryVectorIndexRuntimeResult_ACU,
    overviewRows?: ChatSummaryVectorIndexRow_ACU[],
): Promise<SummaryVectorIndexRuntimeResult_ACU> {
    if (result.reason === 'deduped') return result;
    setLastSummaryVectorRecallSucceeded_ACU(result.success === true && result.skipped !== true);
    if (
        !(result.success === true && result.skipped !== true)
        && SUMMARY_VECTOR_OVERVIEW_RESTORE_REASONS_ACU.has(String(result.reason || ''))
    ) {
        try {
            await restoreSummaryIndexOverview_ACU(overviewRows || []);
        } catch (error: any) {
            logWarn_ACU('[交火模式纪要索引] 召回失败后恢复纪要索引概览失败:', error?.message || error);
        }
    }
    return result;
}

async function upsertOriginalSummaryIndexEntry_ACU(content: string): Promise<void> {
    if (!isWorldbookApiAvailable_ACU()) return;
    const targetLorebook = await getInjectionTargetLorebook_ACU();
    if (!targetLorebook) return;

    const worldbookConfig = getCurrentWorldbookConfig_ACU();
    const comment = `${getIsolationPrefix_ACU()}TavernDB-ACU-CustomExport-纪要索引`;
    const entries = await getLorebookEntries_ACU(targetLorebook);
    const existing = entries.find((entry: any) => entry?.comment === comment);
    const enabled = existing?.enabled ?? (worldbookConfig?.zeroTkOccupyMode !== true);
    const nextEntry = {
        ...(existing || {}),
        comment,
        content,
        keys: Array.isArray(existing?.keys) ? existing.keys : [],
        enabled,
        type: 'constant',
        order: Number.isFinite(Number(existing?.order)) ? Number(existing.order) : 10000,
        prevent_recursion: true,
    };

    if (existing?.uid != null) {
        await setLorebookEntries_ACU(targetLorebook, [{ ...nextEntry, uid: existing.uid }]);
    } else {
        await createLorebookEntries_ACU(targetLorebook, [nextEntry]);
    }
}

/**
 * 向量表格：把召回选中的纪要行条目切为蓝灯（constant），其余纪要行条目恢复模板的条目类型（默认绿灯 keyword）。
 * 纪要行条目按注释前缀加行号定位、按编码索引关键词匹配选中行（导出时 keys 取自编码索引列），不依赖行下标；
 * 纪要索引条目的注释没有数字行号后缀，不在匹配范围内。传入空数组即撤回全部蓝灯；options.all 为 true 时全部纪要条目切为蓝灯。
 * 返回本轮切为蓝灯的条目数。
 */
async function applyVectorTableBlueLights_ACU(
    selectedRows: ChatSummaryVectorIndexRow_ACU[],
    options: { all?: boolean; assertActive?: () => void; onVectorTableEntriesApplied?: SummaryVectorIndexRuntimeOptions_ACU['onVectorTableEntriesApplied'] } = {},
): Promise<number> {
    const selectedIndexCodes = (Array.isArray(selectedRows) ? selectedRows : [])
        .map((row) => normalizeText_ACU(row?.indexCode))
        .filter(Boolean);
    return applyChronicleTableBlueLights_ACU(selectedIndexCodes, {
        all: options.all,
        assertActive: options.assertActive,
        onEntriesApplied: options.onVectorTableEntriesApplied,
    });
}

interface VectorTableDiagnosticMeta_ACU {
    queryText: string;
    startedAt: number;
    liveRows?: LiveSummaryVectorRows_ACU | null;
    overviewRows?: ChatSummaryVectorIndexRow_ACU[];
    rankedSelected?: SummaryIndexSelectedCandidate_ACU[];
}

function readCurrentVectorDiagnosticScope_ACU(): { chatFileIdentifier: string; isolationKey: string } {
    let chatFileIdentifier = '';
    try {
        chatFileIdentifier = String(currentChatFileIdentifier_ACU || '');
    } catch {
        chatFileIdentifier = '';
    }
    let isolationKey = '';
    try {
        isolationKey = typeof getCurrentIsolationKey_ACU === 'function' ? String(getCurrentIsolationKey_ACU() || '') : '';
    } catch {
        isolationKey = '';
    }
    return { chatFileIdentifier, isolationKey };
}

function resolveVectorDiagnosticRowId_ACU(
    candidates: Array<unknown>,
    fallbackIndex: number,
): string {
    for (const value of candidates) {
        const text = normalizeText_ACU(value);
        if (text) return text;
    }
    return `row-${fallbackIndex + 1}`;
}

function buildVectorDiagnosticItemsFromPreparedRows_ACU(
    rows: SummaryVectorArchivePreparedRow_ACU[],
): VectorTableRecallDiagnosticItem_ACU[] {
    return rows.map((row, index) => ({
        rowId: resolveVectorDiagnosticRowId_ACU([row.rowId, row.rowKey, row.indexCode], index),
        indexCode: String(row.indexCode || ''),
        timeSpan: String(row.timeSpan || ''),
        location: String(row.location || ''),
        summary: String(row.summary || ''),
        chronicleText: String(row.chronicleText || ''),
        selectionReason: 'below_threshold_all',
    }));
}

function buildVectorDiagnosticItemsFromIndexRows_ACU(
    rows: ChatSummaryVectorIndexRow_ACU[],
    liveRows?: LiveSummaryVectorRows_ACU | null,
): VectorTableRecallDiagnosticItem_ACU[] {
    return rows.map((row, index) => {
        const live = liveRows?.byRowKey.get(row.rowKey) || (row.rowId ? liveRows?.byRowId.get(row.rowId) : undefined);
        return {
            rowId: resolveVectorDiagnosticRowId_ACU(
                [row.rowId, live?.rowId, row.rowKey, row.indexCode, live?.indexCode],
                index,
            ),
            indexCode: String(row.indexCode || live?.indexCode || ''),
            timeSpan: String(live?.timeSpan || row.timeSpan || ''),
            location: String(live?.location || row.location || ''),
            summary: String(live?.summary || row.summary || ''),
            chronicleText: String(live?.chronicleText || row.vectorSourceText || ''),
            selectionReason: 'below_threshold_all',
        };
    });
}

function buildVectorDiagnosticItemsFromSelected_ACU(
    selected: SummaryIndexSelectedCandidate_ACU[],
    liveRows?: LiveSummaryVectorRows_ACU | null,
): VectorTableRecallDiagnosticItem_ACU[] {
    return selected.map((candidate, index) => {
        const row = candidate.row;
        const live = liveRows?.byRowKey.get(row.rowKey) || (row.rowId ? liveRows?.byRowId.get(row.rowId) : undefined);
        const score = candidate.kind === 'ranked' ? candidate.score : undefined;
        const rerankScore = candidate.kind === 'ranked' ? candidate.rerankScore : undefined;
        return {
            rowId: resolveVectorDiagnosticRowId_ACU(
                [row.rowId, live?.rowId, row.rowKey, row.indexCode, live?.indexCode],
                index,
            ),
            indexCode: String(row.indexCode || live?.indexCode || ''),
            timeSpan: String(live?.timeSpan || row.timeSpan || ''),
            location: String(live?.location || row.location || ''),
            summary: String(live?.summary || row.summary || ''),
            chronicleText: String(live?.chronicleText || row.vectorSourceText || ''),
            ...(score !== undefined ? { score } : {}),
            ...(rerankScore !== undefined ? { rerankScore } : {}),
            selectionReason: 'ranked',
        };
    });
}

/**
 * 向量表格的结果收尾：不保护也不改写纪要索引（普通导出始终写完整目录，与 LLM 召回一致）；
 * 纪要行数不足保留相关纪要条数而不召回时，全部纪要条目切为蓝灯；
 * 其余失败或跳过时撤回上一轮蓝灯，避免过期结果进入本轮生成。
 */
async function finalizeVectorTableRecallResult_ACU(
    result: SummaryVectorIndexRuntimeResult_ACU,
    assertActive?: () => void,
    onVectorTableEntriesApplied?: SummaryVectorIndexRuntimeOptions_ACU['onVectorTableEntriesApplied'],
    diagnosticMeta?: VectorTableDiagnosticMeta_ACU,
): Promise<SummaryVectorIndexRuntimeResult_ACU> {
    assertActive?.();
    if (result.reason === 'deduped') return result;
    setLastSummaryVectorRecallSucceeded_ACU(false);
    const scope = readCurrentVectorDiagnosticScope_ACU();
    const elapsedMs = diagnosticMeta ? Math.max(0, Date.now() - diagnosticMeta.startedAt) : 0;
    const queryText = diagnosticMeta?.queryText ?? '';
    if (result.reason === 'below_min_rows') {
        const allItems = diagnosticMeta?.liveRows?.rows?.length
            ? buildVectorDiagnosticItemsFromPreparedRows_ACU(diagnosticMeta.liveRows.rows)
            : diagnosticMeta?.overviewRows?.length
                ? buildVectorDiagnosticItemsFromIndexRows_ACU(diagnosticMeta.overviewRows, diagnosticMeta.liveRows)
                : [];
        try {
            const blueLightCount = await applyVectorTableBlueLights_ACU([], { all: true, assertActive, onVectorTableEntriesApplied });
            logDebug_ACU(['[向量表格] 纪要行数不足保留相关纪要条数，不召回，全部 ', blueLightCount, ' 条纪要条目切为蓝灯。'].join(''));
            setLastVectorTableRecallDiagnostic_ACU({
                timestamp: Date.now(),
                belowThreshold: true,
                totalRowCount: allItems.length,
                selectedCount: allItems.length,
                blueLightCount,
                elapsedMs,
                queryText,
                chatFileIdentifier: scope.chatFileIdentifier,
                isolationKey: scope.isolationKey,
                selectedItems: allItems,
            });
            return { ...result, injectedCount: blueLightCount };
        } catch (error: any) {
            if (error?.name === 'AbortError') throw error;
            assertActive?.();
            logWarn_ACU('[向量表格] 不召回时将纪要条目切为蓝灯失败:', error?.message || error);
            setLastVectorTableRecallDiagnostic_ACU({
                timestamp: Date.now(),
                belowThreshold: true,
                totalRowCount: allItems.length,
                selectedCount: 0,
                blueLightCount: 0,
                elapsedMs,
                queryText,
                chatFileIdentifier: scope.chatFileIdentifier,
                isolationKey: scope.isolationKey,
                selectedItems: [],
                error: error?.message || String(error || '切为蓝灯失败'),
            });
        }
    } else if (result.success === true && result.skipped !== true) {
        const selectedItems = diagnosticMeta?.rankedSelected
            ? buildVectorDiagnosticItemsFromSelected_ACU(diagnosticMeta.rankedSelected, diagnosticMeta.liveRows)
            : [];
        const totalRowCount =
            diagnosticMeta?.overviewRows?.length ??
            diagnosticMeta?.liveRows?.rows?.length ??
            selectedItems.length;
        setLastVectorTableRecallDiagnostic_ACU({
            timestamp: Date.now(),
            belowThreshold: false,
            totalRowCount,
            selectedCount: selectedItems.length,
            blueLightCount: result.injectedCount,
            elapsedMs,
            queryText,
            chatFileIdentifier: scope.chatFileIdentifier,
            isolationKey: scope.isolationKey,
            ...(result.rerankStatus ? { rerankStatus: result.rerankStatus } : {}),
            selectedItems,
        });
    } else {
        try {
            await applyVectorTableBlueLights_ACU([], { assertActive, onVectorTableEntriesApplied });
        } catch (error: any) {
            if (error?.name === 'AbortError') throw error;
            assertActive?.();
            logWarn_ACU('[向量表格] 召回未成功，撤回纪要蓝灯失败:', error?.message || error);
        }
        const isEmptyOutcome =
            result.reason === 'no_candidates' ||
            result.reason === 'no_selected_rows' ||
            result.reason === 'no_chunks';
        const totalRowCount =
            diagnosticMeta?.overviewRows?.length ??
            diagnosticMeta?.liveRows?.rows?.length ??
            0;
        setLastVectorTableRecallDiagnostic_ACU({
            timestamp: Date.now(),
            belowThreshold: false,
            totalRowCount,
            selectedCount: 0,
            blueLightCount: 0,
            elapsedMs,
            queryText,
            chatFileIdentifier: scope.chatFileIdentifier,
            isolationKey: scope.isolationKey,
            ...(result.rerankStatus ? { rerankStatus: result.rerankStatus } : {}),
            selectedItems: [],
            ...(isEmptyOutcome ? {} : { error: result.error || result.reason || '向量召回失败' }),
        });
    }
    return result;
}

interface LiveSummaryVectorRows_ACU {
    summaryKey: string;
    rows: SummaryVectorArchivePreparedRow_ACU[];
    byRowKey: Map<string, SummaryVectorArchivePreparedRow_ACU>;
    byRowId: Map<string, SummaryVectorArchivePreparedRow_ACU>;
}

function buildLiveSummaryVectorRows_ACU(): LiveSummaryVectorRows_ACU | null {
    const selected = findSummaryTable_ACU();
    if (!selected?.summaryKey || !selected.table) return null;
    const prepared = buildPreparedRows_ACU(selected.table, selected.summaryKey);
    if (prepared.error) {
        logWarn_ACU('[交火模式纪要索引] 实时纪要表解析失败，跳过发送前对账:', prepared.error);
        return null;
    }
    const rows = Array.isArray(prepared.rows) ? prepared.rows : [];
    return {
        summaryKey: selected.summaryKey,
        rows,
        byRowKey: new Map(rows.map((row) => [row.rowKey, row])),
        byRowId: new Map(rows.map((row) => [row.rowId, row])),
    };
}

function filterRowsByLiveSummaryTable_ACU(
    rows: ChatSummaryVectorIndexRow_ACU[],
    live: LiveSummaryVectorRows_ACU | null,
): { rows: ChatSummaryVectorIndexRow_ACU[]; changed: boolean } {
    if (!live) return { rows, changed: false };
    const indexedRowIds = new Set(rows.map((row) => row.rowId).filter(Boolean));
    const filtered = rows.filter((row) => {
        const liveRow = live.byRowId.get(row.rowId);
        if (!liveRow) return false;
        return true;
    }).map((row) => {
        const liveRow = live.byRowId.get(row.rowId)!;
        return {
            ...row,
            rowOrder: liveRow.rowOrder,
            timeSpan: liveRow.timeSpan,
            location: liveRow.location,
            summary: liveRow.summary,
            indexCode: liveRow.indexCode,
        };
    });
    const liveHasUnindexedRows = live.rows.some((row) => !indexedRowIds.has(row.rowId));
    return {
        rows: filtered,
        changed: filtered.length !== rows.length || liveHasUnindexedRows,
    };
}

function filterChunksByLiveSummaryTable_ACU(
    chunks: ChatSummaryVectorIndexChunk_ACU[],
    rows: ChatSummaryVectorIndexRow_ACU[],
): { chunks: ChatSummaryVectorIndexChunk_ACU[]; changed: boolean } {
    const activeRowKeys = new Set(rows.map((row) => row.rowKey));
    const filtered = chunks.filter((chunk) => {
        return activeRowKeys.has(chunk.rowKey);
    });
    return { chunks: filtered, changed: filtered.length !== chunks.length };
}

async function materializeSummaryVectorMirrorHead_ACU(
    head: SummaryVectorMirrorHeadResult_ACU,
    live: LiveSummaryVectorRows_ACU | null,
): Promise<{ rows: ChatSummaryVectorIndexRow_ACU[]; chunks: ChatSummaryVectorIndexChunk_ACU[] }> {
    const packByHash = new Map<string, Awaited<ReturnType<typeof loadSummaryVectorMirrorPack_ACU>>>();
    // 有界并发读取（内容寻址 pack 另有内存缓存）；失败语义与原串行循环一致：读不到的 pack 跳过。
    const loadedPacks = await mapWithBoundedConcurrency_ACU(
        head.packRefs, SUMMARY_VECTOR_MIRROR_PACK_READ_CONCURRENCY_ACU, (packRef) => loadSummaryVectorMirrorPack_ACU(packRef),
    );
    head.packRefs.forEach((packRef, index) => {
        const pack = loadedPacks[index];
        if (pack) packByHash.set(packRef.packHash, pack);
    });
    const rows: ChatSummaryVectorIndexRow_ACU[] = [];
    const chunks: ChatSummaryVectorIndexChunk_ACU[] = [];
    let fallbackOrder = 0;
    for (const [rowId, refs] of head.head) {
        const liveRow = live?.byRowId.get(rowId);
        const chunkIds: string[] = [];
        refs.forEach((ref, sequence) => {
            const packed = packByHash.get(ref.packHash)?.chunks?.[ref.chunkIndex];
            if (!packed) return;
            const chunkId = `${rowId}:${sequence}`;
            chunkIds.push(chunkId);
            chunks.push({
                chunkId,
                rowKey: liveRow?.rowKey || rowId,
                rowOrder: liveRow?.rowOrder ?? fallbackOrder,
                text: String(packed.text || ''),
                vector: decodeSummaryVectorMirrorVector_ACU(String(packed.vector || '')),
                sequence,
                textHash: packed.textHash,
            });
        });
        if (chunkIds.length === 0) continue;
        rows.push({
            rowKey: liveRow?.rowKey || rowId,
            rowId,
            rowOrder: liveRow?.rowOrder ?? fallbackOrder,
            timeSpan: liveRow?.timeSpan || '',
            location: liveRow?.location || '',
            summary: liveRow?.summary || '',
            indexCode: liveRow?.indexCode || '',
            vectorSourceText: liveRow?.vectorSourceText || '',
            ...(liveRow?.vectorSourceHash ? { vectorSourceHash: liveRow.vectorSourceHash } : {}),
            chunkIds,
        });
        fallbackOrder += 1;
    }
    return { rows, chunks };
}

function isSingleFileSnapshotManifest_ACU(manifest: ChatSummaryVectorIndexManifest_ACU | null | undefined): manifest is ChatSummaryVectorIndexManifest_ACU {
    if (!manifest) return false;
    const explicitMode = manifest.snapshot?.mode;
    if (explicitMode) return explicitMode === 'single_file_snapshot';
    const manifestPath = normalizeText_ACU(manifest.manifestFile);
    return !!manifestPath && manifest.rowsFile === manifestPath && manifest.tombstoneFile === manifestPath;
}

async function selectRealignSnapshotFromDisk_ACU(manifest: ChatSummaryVectorIndexManifest_ACU): Promise<{
    path: string;
    blob: VectorIndexSingleSnapshotBlob_ACU;
} | null> {
    const currentPath = normalizeText_ACU(manifest.manifestFile || manifest.files?.[0]?.path);
    const isV2 = !!manifest.storageIdentity;
    const currentStorageRevision = Number(manifest.storageIdentity?.revision || 0);
    const currentSnapshotRevision = Number(manifest.snapshot?.revision || 0);
    if (isV2 && (!Number.isInteger(currentStorageRevision) || currentStorageRevision < 1
        || currentStorageRevision !== currentSnapshotRevision)) {
        return null;
    }
    const currentRevision = isV2 ? currentStorageRevision : currentSnapshotRevision;
    const expectedScope = normalizeSummaryVectorIndexScope_ACU({
        chatKey: manifest.chatKey,
        isolationKey: manifest.isolationKey,
        sourceTableKey: manifest.sourceTableKey,
    });
    let registeredFiles: Array<{ path?: string; publicationState?: string }> = [{ path: currentPath }];
    if (isV2) {
        try {
            const registry = await loadVectorIndexRegistry_ACU();
            registeredFiles = Array.isArray(registry.files)
                ? registry.files.filter((file) => file?.publicationState === 'published')
                : [];
        } catch {
            return null;
        }
    }
    const candidates: Array<{ path: string; blob: VectorIndexSingleSnapshotBlob_ACU; revision: number; writeGeneration: string }> = [];

    for (const file of registeredFiles) {
        const path = normalizeText_ACU(file?.path);
        if (!path) continue;
        try {
            const loaded = await readVectorIndexJsonFile_ACU<VectorIndexSingleSnapshotBlob_ACU>(path);
            const blob = loaded.data;
            const diskManifest = blob?.manifest;
            if (!loaded.ok || !blob || blob.schema !== 'single_file_snapshot' || !diskManifest || diskManifest.status !== 'ready') continue;
            const diskScope = normalizeSummaryVectorIndexScope_ACU({
                chatKey: diskManifest.chatKey,
                isolationKey: diskManifest.isolationKey,
                sourceTableKey: diskManifest.sourceTableKey,
            });
            if (diskScope.chatKey !== expectedScope.chatKey
                || diskScope.isolationKey !== expectedScope.isolationKey
                || diskScope.sourceTableKey !== expectedScope.sourceTableKey) continue;
            if (isV2 && (diskManifest.chatKey !== expectedScope.chatKey
                || diskManifest.isolationKey !== expectedScope.isolationKey
                || diskManifest.sourceTableKey !== expectedScope.sourceTableKey
                || !blob.storageIdentity)) continue;
            validateSingleFileSnapshotIdentity_ACU(diskManifest, blob, path);
            const revision = Number(diskManifest.storageIdentity?.revision ?? diskManifest.snapshot?.revision);
            const writeGeneration = normalizeText_ACU(diskManifest.storageIdentity?.writeGeneration);
            if (!Number.isInteger(revision) || revision < 1 || revision < currentRevision || (isV2 && !writeGeneration)) continue;
            candidates.push({ path, blob, revision, writeGeneration });
        } catch {
            // 单个 registry 对象不可信时继续审阅同 scope 的其他 published 候选。
        }
    }
    if (candidates.length === 0) return null;
    const newestRevision = Math.max(...candidates.map((candidate) => candidate.revision));
    const newestCandidates = candidates.filter((candidate) => candidate.revision === newestRevision);
    if (newestCandidates.length !== 1) {
        logWarn_ACU('[交火模式纪要索引] realign 拒绝同 canonical scope、同 revision 的多个 writeGeneration 候选:', {
            scope: expectedScope,
            revision: newestRevision,
            paths: newestCandidates.map((candidate) => candidate.path),
        });
        return null;
    }
    return newestCandidates[0];
}

async function tryRealignSummaryVectorIndexPointerFromDisk_ACU(params: {
    state: ChatSummaryVectorIndexState_ACU;
    latestLayer: SummaryVectorIndexSnapshotLayer_ACU | null;
    liveRows: LiveSummaryVectorRows_ACU | null;
}): Promise<ChatSummaryVectorIndexState_ACU | null> {
    const manifest = params.state.manifest || null;
    if (!manifest || !isSingleFileSnapshotManifest_ACU(manifest)) return null;
    const selected = await selectRealignSnapshotFromDisk_ACU(manifest);
    if (!selected) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'reader_unreadable', {
            manifest,
            path: normalizeText_ACU(manifest.manifestFile || manifest.files?.[0]?.path),
        });
        logWarn_ACU('[交火模式纪要索引] 未找到可验证且不回退 revision 的 single_file_snapshot 对齐候选。');
        return null;
    }
    const { path: snapshotPath, blob } = selected;
    const blobManifest = blob.manifest;
    if (blob.schema !== 'single_file_snapshot' || !blobManifest || blobManifest.snapshot?.mode !== 'single_file_snapshot') {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'snapshot_shape_rejected', {
            manifest,
            path: snapshotPath,
        });
        return null;
    }
    // V2 object identity is immutable. A raw empty key whose canonical scope is
    // default is a known malformed write, not a legacy record that may be repointed.
    const blobScope = normalizeSummaryVectorIndexScope_ACU({
        chatKey: blob.chatKey,
        isolationKey: blob.isolationKey,
        sourceTableKey: blob.sourceTableKey,
    });
    const embeddedScope = normalizeSummaryVectorIndexScope_ACU({
        chatKey: blobManifest.chatKey,
        isolationKey: blobManifest.isolationKey,
        sourceTableKey: blobManifest.sourceTableKey,
    });
    if (blob.storageIdentity && (blob.isolationKey !== blobScope.isolationKey || blobManifest.isolationKey !== embeddedScope.isolationKey)) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'noncanonical_scope_rejected', {
            manifest: blobManifest,
            path: snapshotPath,
            error: 'V2 单文件快照包含非 canonical isolationKey；拒绝将非 canonical 对象写回聊天指针。',
        });
        return null;
    }
    try {
        // realign 是写 pointer 的自愈入口，不能维护一套缩水校验；必须复用正式 reader 契约。
        validateSingleFileSnapshotIdentity_ACU(blobManifest, blob, snapshotPath);
    } catch (error) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'identity_validation_failed', {
            manifest: blobManifest,
            path: snapshotPath,
            error,
        });
        logWarn_ACU('[交火模式纪要索引] single_file_snapshot 指针对齐身份校验失败，拒绝 repoint:', error);
        return null;
    }
    const isV2 = !!blob.storageIdentity;
    const scopeMatches = (isV2
        ? blobManifest.sourceTableKey === manifest.sourceTableKey
            && blobManifest.chatKey === manifest.chatKey
            && blobManifest.isolationKey === manifest.isolationKey
        : normalizeText_ACU(blobManifest.sourceTableKey) === normalizeText_ACU(manifest.sourceTableKey)
            && normalizeText_ACU(blobManifest.chatKey) === normalizeText_ACU(manifest.chatKey)
            && normalizeSummaryVectorIsolationKey_ACU(blobManifest.isolationKey) === normalizeSummaryVectorIsolationKey_ACU(manifest.isolationKey))
        && (!params.latestLayer || (isV2
            ? blobManifest.isolationKey === normalizeSummaryVectorIsolationKey_ACU(params.latestLayer.isolationKey)
            : normalizeSummaryVectorIsolationKey_ACU(blobManifest.isolationKey) === normalizeSummaryVectorIsolationKey_ACU(params.latestLayer.isolationKey)))
        && (!params.liveRows || normalizeText_ACU(blob.sourceTableKey) === params.liveRows.summaryKey);
    if (!scopeMatches) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'scope_mismatch', { manifest: blobManifest, path: snapshotPath });
        return null;
    }
    if (blobManifest.status !== 'ready') {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'not_ready', { manifest: blobManifest, path: snapshotPath });
        return null;
    }
    if (normalizeText_ACU(blobManifest.manifestFile) !== snapshotPath
        || normalizeText_ACU(blobManifest.rowsFile) !== snapshotPath
        || normalizeText_ACU(blobManifest.tombstoneFile) !== snapshotPath) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'canonical_path_mismatch', { manifest: blobManifest, path: snapshotPath });
        return null;
    }
    const currentRevision = Number(manifest.snapshot?.revision || 0);
    const diskRevision = Number(blobManifest.snapshot?.revision || 0);
    if (diskRevision < currentRevision) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'revision_stale', { manifest: blobManifest, path: snapshotPath });
        return null;
    }
    const activeRowKeys = new Set(blobManifest.snapshot?.activeRowKeys || []);
    const diskRows = (Array.isArray(blob.rows) ? blob.rows : [])
        .filter((row) => row && row.status !== 'removed' && (activeRowKeys.size === 0 || activeRowKeys.has(row.rowKey)));
    const reconciledDiskRows = filterRowsByLiveSummaryTable_ACU(diskRows, params.liveRows);
    const reconciledRows = reconciledDiskRows.rows;
    const alignedManifest: ChatSummaryVectorIndexManifest_ACU = {
        ...blobManifest,
        manifestFile: snapshotPath,
        rowsFile: snapshotPath,
        tombstoneFile: snapshotPath,
        status: 'ready',
    };
    const alignedState: ChatSummaryVectorIndexState_ACU = {
        ...params.state,
        version: params.state.version || 1,
        backend: 'st-files',
        status: 'ready',
        indexId: alignedManifest.indexId,
        snapshotMessageId: alignedManifest.snapshotMessageId || normalizeText_ACU(blob.snapshotMessageId),
        sourceTableKey: alignedManifest.sourceTableKey,
        sourceTableName: alignedManifest.sourceTableName || normalizeText_ACU(blob.sourceTableName),
        indexedAt: alignedManifest.indexedAt || normalizeText_ACU(blob.indexedAt) || new Date().toISOString(),
        rowCount: reconciledRows.length || alignedManifest.rowCount,
        chunkCount: alignedManifest.chunkCount,
        skippedRowCount: alignedManifest.skippedRowCount,
        rows: reconciledRows,
        manifest: alignedManifest,
    };
    delete alignedState.chunks;
    const layer = params.latestLayer;
    const chat = getChatArray_ACU();
    const message = layer ? chat[layer.messageIndex] : null;
    if (!layer || !message) return null;
    const previousManifest = readIsolatedTagData_ACU(message, layer.isolationKey)
        ?.summaryVectorIndexManifest
        || layer.tagData?.summaryVectorIndexManifest
        || null;
    const expectedIndexId = previousManifest?.indexId || (layer.tagData?.summaryVectorIndexState?.manifest?.indexId) || undefined;
    try {
        await commitVectorMetadataPatch_ACU(message, layer.isolationKey, {
            summaryVectorIndexState: alignedState,
            summaryVectorIndexManifest: alignedManifest,
        }, {
            expectedIndexId,
        });
    } catch (error) {
        logSummaryVectorIndexIdentityEvent_ACU('warn', 'realign', 'strict_save_failed', { manifest: alignedManifest, path: snapshotPath, error });
        logWarn_ACU('[交火模式纪要索引] 磁盘 pointer 对齐严格保存失败，已回滚内存状态:', error);
        return null;
    }
    logSummaryVectorIndexIdentityEvent_ACU('debug', 'realign', 'accepted', { manifest: alignedManifest, path: snapshotPath });
    logWarn_ACU(`[交火模式纪要索引] 已从 single_file_snapshot 磁盘文件对齐索引指针：indexId=${alignedManifest.indexId}, revision=${diskRevision}`);
    return alignedState;
}

export async function processSummaryVectorIndexBeforeGeneration_ACU(
    options: SummaryVectorIndexRuntimeOptions_ACU = {},
): Promise<SummaryVectorIndexRuntimeResult_ACU> {
    if (!isTakeoverEnabled_ACU()) return { success: false, skipped: true, reason: 'takeover_paused' };
    const takeoverLease = captureTakeoverLease_ACU(options.signal);
    const assertActive = () => {
        takeoverLease.assertActive();
        throwIfAborted_ACU(options.signal);
        options.assertActive?.();
    };
    assertActive();
    const guarded = async <T>(run: () => Promise<T>): Promise<T> => {
        assertActive(); const result = await run(); assertActive(); return result;
    };
    const worldbookConfig = getCurrentWorldbookConfig_ACU();
    const globalEnabled = isVectorPipelineEnabledForCurrentChat_ACU();
    if (!globalEnabled) {
        logDebug_ACU('[交火模式纪要索引] 当前对话的填表模式不运行向量管线，跳过发送前处理。');
        return { success: false, skipped: true, reason: 'summary_vector_index_disabled' };
    }
    if (worldbookConfig.summaryVectorMirrorEnabled === false) {
        logDebug_ACU('[交火模式纪要索引] 向量镜像开关已关闭，跳过发送前召回。');
        return { success: false, skipped: true, reason: 'summary_vector_mirror_disabled' };
    }
    const userInput = normalizeText_ACU(options.userInput);
    if (!userInput) return { success: false, skipped: true, reason: 'empty_user_input' };
    // P3：去重签名不含 source——同一次发送会经由 TavernHelper 包装与
    // GENERATION_AFTER_COMMANDS 两个钩子各触发一次，source 不同导致签名不同、
    // 完整链路（关键词 AI + embedding + rerank + 世界书写回）跑两遍。
    // 加入 chatKey 防止切换聊天后相同文本被跨聊天误去重。
    const signature = `${String(currentChatFileIdentifier_ACU || '')}:${userInput}`;
    if (!options.bypassDedupe && signature === lastRuntimeSignature_ACU && Date.now() - lastRuntimeAt_ACU <= SUMMARY_VECTOR_INDEX_RUNTIME_DEDUPE_MS_ACU) {
        logDebug_ACU(`[交火模式纪要索引] 8s 窗口内重复触发已去重：source=${options.source || 'unknown'}`);
        return { success: true, skipped: true, reason: 'deduped' };
    }
    lastRuntimeSignature_ACU = signature;
    lastRuntimeAt_ACU = Date.now();
    const recallStartedAt = Date.now();

    // 向量表格模式：请求级覆写，不改写 vectorMemoryConfig，交火参数保持原值。
    const vectorPlan = getVectorPipelinePlanForCurrentChat_ACU();
    const isVectorTable = vectorPlan?.kind === 'vector';
    const baseConfig = getEffectiveSummaryVectorIndexConfig_ACU();
    const config = vectorPlan?.overrides
        ? {
            ...baseConfig,
            keywordGenerationEnabled: false,
            summaryIndexHybridRetrievalEnabled: false,
            summaryIndexRecentFixedInjectCount: 0,
            topK: vectorPlan.overrides.topK,
            // 向量表格独立参数：不读取交火配置；纪要有效行数少于保留相关纪要条数时不触发召回。
            summaryIndexKeywordMinRows: vectorPlan.overrides.topK,
            minScore: vectorPlan.overrides.minScore,
            summaryIndexMinScore: vectorPlan.overrides.minScore,
            recallCandidateLimit: vectorPlan.overrides.candidateLimit,
            summaryIndexCandidateLimit: vectorPlan.overrides.candidateLimit,
        }
        : baseConfig;
    let latestLiveRowsForDiagnostic: LiveSummaryVectorRows_ACU | null = null;
    const finalizeRecall = async (
        result: SummaryVectorIndexRuntimeResult_ACU,
        overviewRows?: ChatSummaryVectorIndexRow_ACU[],
        rankedSelected?: SummaryIndexSelectedCandidate_ACU[],
    ): Promise<SummaryVectorIndexRuntimeResult_ACU> => {
        assertActive();
        const stamped: SummaryVectorIndexRuntimeResult_ACU = { ...result, mode: isVectorTable ? 'vector' : 'crossfire' };
        return isVectorTable
            ? finalizeVectorTableRecallResult_ACU(
                stamped,
                assertActive,
                options.onVectorTableEntriesApplied,
                {
                    queryText: userInput,
                    startedAt: recallStartedAt,
                    liveRows: latestLiveRowsForDiagnostic,
                    overviewRows,
                    rankedSelected,
                },
            )
            : finalizeSummaryVectorRecallResult_ACU(stamped, overviewRows);
    };
    // 向量表格：实时纪要行数不足保留相关纪要条数时不召回，全部纪要条目直接切为蓝灯，
    // 不依赖向量索引与 embedding / rerank 配置（新对话尚未建索引时同样生效）。
    if (isVectorTable && vectorPlan?.overrides) {
        const liveForThreshold = buildLiveSummaryVectorRows_ACU();
        latestLiveRowsForDiagnostic = liveForThreshold;
        if (liveForThreshold && liveForThreshold.rows.length < vectorPlan.overrides.topK) {
            return await finalizeRecall({ success: false, skipped: true, reason: 'below_min_rows' });
        }
    }
    const validation = validateSummaryVectorIndexConfig_ACU(config);
    if (!validation.valid) {
        const detail = validation.errors.join('; ');
        logError_ACU(`${isVectorTable ? '[向量表格]' : '[交火模式纪要索引]'} 配置无效，跳过发送前注入:`, detail);
        const invalidResult: SummaryVectorIndexRuntimeResult_ACU = {
            success: false,
            skipped: true,
            reason: 'invalid_config',
            ...(isVectorTable ? { error: detail || '向量配置无效' } : {}),
        };
        return isVectorTable ? await finalizeRecall(invalidResult) : invalidResult;
    }
    if (vectorPlan?.rerankRequired && (!normalizeText_ACU(config.rerankEndpoint) || !normalizeText_ACU(config.rerankModel))) {
        logError_ACU('[向量表格] rerank 服务未配置，本轮不执行向量召回。');
        return await finalizeRecall({
            success: false,
            reason: 'vector_rerank_not_configured',
            error: '向量表格模式需要 rerank 服务，请先配置 rerank 接口与模型',
        });
    }

    const chat = getChatArray_ACU();
    const isolationKey = getCurrentIsolationKey_ACU();
    const selectedSummary = findSummaryTable_ACU();
    if (!selectedSummary?.summaryKey) {
        const missingSummaryResult: SummaryVectorIndexRuntimeResult_ACU = {
            success: false,
            skipped: true,
            reason: 'summary_table_not_found',
            ...(isVectorTable ? { error: '未找到纪要表，无法执行向量召回' } : {}),
        };
        return isVectorTable ? await finalizeRecall(missingSummaryResult) : missingSummaryResult;
    }
    const liveRows = buildLiveSummaryVectorRows_ACU();
    latestLiveRowsForDiagnostic = liveRows;
    const resolveHead = () => resolveSummaryVectorMirrorHead_ACU({
        chat,
        isolationKey,
        sourceTableKey: selectedSummary.summaryKey,
        embedding: buildCurrentSummaryVectorEmbeddingIdentity_ACU(),
        loadManifest: (ref) => loadSummaryVectorMirrorManifest_ACU(ref),
    });
    let head = await guarded(resolveHead);
    const shouldAutoRepair = head.chainConflict
        || head.status === 'checkpoint_mismatch'
        || head.status === 'manifest_unavailable';
    if (shouldAutoRepair) {
        const repaired = await guarded(() => rebuildSummaryVectorMirror_ACU({
            reason: 'rebuild_repair',
            ...(options.signal || options.assertActive ? { signal: options.signal, assertActive } : {}),
        }));
        if (repaired.success && !repaired.skipped) {
            head = await guarded(resolveHead);
        }
    }
    if (head.status === 'no_mirror') {
        if (chatHasLegacySummaryVectorFields_ACU(chat)) {
            const legacyResult: SummaryVectorIndexRuntimeResult_ACU = {
                success: false,
                skipped: true,
                reason: 'legacy_vector_scheme_rebuild_required',
                ...(isVectorTable ? { error: '检测到旧版向量索引字段，需要先重建向量索引' } : {}),
            };
            return isVectorTable ? await finalizeRecall(legacyResult) : legacyResult;
        }
        const noMirrorResult: SummaryVectorIndexRuntimeResult_ACU = {
            success: false,
            skipped: true,
            reason: 'no_mirror',
            ...(isVectorTable ? { error: '当前对话尚未建立向量索引，请先构建索引' } : {}),
        };
        return isVectorTable ? await finalizeRecall(noMirrorResult) : noMirrorResult;
    }
    if (head.status === 'embedding_identity_changed') {
        const identityChangedResult: SummaryVectorIndexRuntimeResult_ACU = {
            success: false,
            skipped: true,
            reason: 'embedding_identity_changed_rebuild_required',
            ...(isVectorTable ? { error: 'Embedding 模型或维度已变更，需要先重建向量索引' } : {}),
        };
        return isVectorTable ? await finalizeRecall(identityChangedResult) : identityChangedResult;
    }
    if (head.status !== 'ok') {
        const mirrorErrorResult: SummaryVectorIndexRuntimeResult_ACU = {
            success: false,
            skipped: true,
            reason: `mirror_${head.status}`,
            ...(isVectorTable ? { error: `向量索引状态异常（${head.status}），无法执行召回` } : {}),
        };
        return isVectorTable ? await finalizeRecall(mirrorErrorResult) : mirrorErrorResult;
    }
    const materialized = await guarded(() => materializeSummaryVectorMirrorHead_ACU(head, liveRows));
    if (head.head.size > 0 && materialized.rows.length === 0) {
        const repaired = await guarded(() => rebuildSummaryVectorMirror_ACU({
            reason: 'rebuild_repair',
            ...(options.signal || options.assertActive ? { signal: options.signal, assertActive } : {}),
        }));
        if (repaired.success && !repaired.skipped) {
            head = await guarded(resolveHead);
            if (head.status === 'ok') {
                const retried = await guarded(() => materializeSummaryVectorMirrorHead_ACU(head, liveRows));
                materialized.rows = retried.rows;
                materialized.chunks = retried.chunks;
            }
        }
    }
    let rows: ChatSummaryVectorIndexRow_ACU[] = materialized.rows;
    let chunks: ChatSummaryVectorIndexChunk_ACU[] = materialized.chunks;
    const state = {
        manifest: {
            indexId: head.vectorRevision,
            storageIdentity: { writeGeneration: head.vectorRevision },
        },
    };
    const reconciledRows = filterRowsByLiveSummaryTable_ACU(rows, liveRows);
    rows = reconciledRows.rows;
    const reconciledChunks = filterChunksByLiveSummaryTable_ACU(chunks, rows);
    chunks = reconciledChunks.chunks;
    const stale = head.stale || reconciledRows.changed || reconciledChunks.changed;
    if (stale) {
        logWarn_ACU('[交火模式纪要索引] head 与实时纪要表不一致，按交集召回并入队 flush，不中断发送。');
        void enqueueSummaryVectorIndexFlush_ACU({
            sourceTableKey: selectedSummary.summaryKey,
            reason: 'runtime_stale_intersection',
        }).catch((error: any) => {
            logWarn_ACU('[交火模式纪要索引] stale 入队失败:', error?.message || error);
        });
    }
    if (rows.length < config.summaryIndexKeywordMinRows) {
        return await finalizeRecall(
            { success: false, skipped: true, reason: 'below_min_rows' },
            rows,
        );
    }
    if (chunks.length === 0) {
        return await finalizeRecall(
            { success: false, skipped: true, reason: 'no_chunks' },
            rows,
        );
    }

    const rowByKey = new Map(rows.map((row) => [row.rowKey, row]));

    // ── 最近 X 条固定注入：按 rowOrder 降序取最近 X 行 ──
    const recentFixedCount = Math.max(0, Math.min(
        config.summaryIndexRecentFixedInjectCount || 0,
        rows.length,
    ));
    const rowsSortedByOrderDesc = [...rows].sort(
        (left, right) => (Number(right.rowOrder) || 0) - (Number(left.rowOrder) || 0),
    );
    const recentFixedRows = rowsSortedByOrderDesc.slice(0, recentFixedCount);
    const recentFixedRowKeys = new Set(recentFixedRows.map((row) => row.rowKey));
    // 较早的行（不参与排序的候选池）
    const olderRows = rows.filter((row) => !recentFixedRowKeys.has(row.rowKey));

    // T5：query embedding 失败不得伪装成功，也不再降级注入最近固定行。
    let keywords: string[] = [];
    let queryText = '';
    let queryVector: number[] | Float32Array = [];
    try {
        keywords = await guarded(() => generateKeywords_ACU(config, userInput, options.signal));
        queryText = [userInput, keywords.join('，')].filter(Boolean).join('\n关键词：');
        const embeddings = await createEmbeddings_ACU({
            endpoint: config.embeddingEndpoint,
            apiKey: config.embeddingApiKey,
            model: config.embeddingModel,
            input: [queryText],
            signal: options.signal,
        });
        assertActive();
        queryVector = embeddings[0]?.embedding || [];
        if (queryVector.length === 0) {
            logError_ACU(`${isVectorTable ? '[向量表格]' : '[交火模式纪要索引]'} query embedding 返回空向量，本轮召回已终止并恢复纪要索引概览:`, userInput);
            return await finalizeRecall({
                success: false,
                reason: 'empty_query_embedding',
                error: 'query embedding 返回空向量',
                keywordCount: keywords.length,
            }, rows);
        }
    } catch (error: any) {
        assertActive();
        const message = error?.message || String(error || 'embedding 调用失败');
        logError_ACU(`${isVectorTable ? '[向量表格]' : '[交火模式纪要索引]'} query embedding 失败，本轮召回已终止并恢复纪要索引概览:`, message);
        return await finalizeRecall({
            success: false,
            reason: 'embedding_failed',
            error: message,
            keywordCount: keywords.length,
        }, rows);
    }

    // 只对较早行的 chunks 做向量匹配
    const olderRowKeys = new Set(olderRows.map((row) => row.rowKey));
    const olderChunks = chunks.filter((chunk) => olderRowKeys.has(chunk.rowKey));

    const searchableCandidates: SummaryHybridCandidate_ACU[] = olderChunks
        .map((chunk): RankedSummaryCandidate_ACU | null => {
            const row = rowByKey.get(chunk.rowKey);
            if (!row) return null;
            return { chunk, row, score: 0 };
        })
        .filter((candidate): candidate is RankedSummaryCandidate_ACU => !!candidate);

    // T10：query 模长只算一次，循环内只做点积与候选模长（与原实现逐位等价）。
    const queryNorm = computeVectorNorm_ACU(queryVector);
    const denseCandidates = searchableCandidates
        .map((candidate): RankedSummaryCandidate_ACU | null => {
            const chunk = candidate.chunk;
            if ((!Array.isArray(chunk.vector) && !(chunk.vector instanceof Float32Array)) || chunk.vector.length === 0) return null;
            const score = cosineSimilarity_ACU(queryVector, chunk.vector, queryNorm);
            if (score < config.summaryIndexMinScore) return null;
            return { ...candidate, score, denseScore: score };
        })
        .filter((candidate): candidate is RankedSummaryCandidate_ACU => !!candidate)
        .sort((left, right) => right.score - left.score)
        .slice(0, config.summaryIndexCandidateLimit);

    // T10：BM25 语料缓存键。候选集（searchableCandidates）的 chunk 集合指纹保证
    // recentFixedCount / config 变化导致候选集变化时缓存自然失效；V2 快照的
    // writeGeneration 唯一标识一次归档内容（不可变身份），作为前缀避免跨快照误用。
    const bm25CacheKey = `${head.vectorRevision || 'legacy'}::${state.manifest?.indexId || ''}::${searchableCandidates
        .map((candidate) => candidate.chunk.textHash || candidate.chunk.chunkId || candidate.chunk.text)
        .join('|')}`;
    const sparseCandidates = config.summaryIndexHybridRetrievalEnabled
        ? sparseSearchBm25_ACU(queryText, searchableCandidates, config.summaryIndexBm25CandidateLimit, bm25CacheKey)
        : [];

    const fusionLimit = Math.max(config.summaryIndexCandidateLimit, config.topK);
    const candidates = config.summaryIndexHybridRetrievalEnabled
        ? reciprocalRankFusion_ACU([denseCandidates, sparseCandidates], config.summaryIndexRrfK, fusionLimit) as RankedSummaryCandidate_ACU[]
        : denseCandidates;

    logDebug_ACU(
        `[交火模式纪要索引] 混合召回候选：dense=${denseCandidates.length}, bm25=${sparseCandidates.length}, fusion=${candidates.length}, hybrid=${config.summaryIndexHybridRetrievalEnabled === true}`,
    );

    if (candidates.length === 0 && recentFixedRows.length === 0) {
        return await finalizeRecall({
            success: false,
            skipped: true,
            reason: 'no_candidates',
            keywordCount: keywords.length,
            denseCandidateCount: denseCandidates.length,
            sparseCandidateCount: sparseCandidates.length,
            fusionCandidateCount: candidates.length,
        }, rows);
    }

    // Rerank 只处理较早行的候选；document 取实时纪要正文，候选行不多于 topK 时跳过。
    const rerank = await guarded(() => rerankCandidates_ACU(
        config,
        queryText,
        candidates,
        liveRows,
        options.signal,
        vectorPlan?.rerankRequired === true,
    ));
    if (vectorPlan?.rerankRequired && rerank.status !== 'applied' && rerank.status !== 'skipped_within_topk') {
        return await finalizeRecall({
            success: false,
            reason: 'vector_rerank_failed',
            error: rerank.error || `rerank 未生效（${rerank.status}），向量表格模式不回退 embedding 排序`,
            keywordCount: keywords.length,
            candidateCount: candidates.length,
            denseCandidateCount: denseCandidates.length,
            rerankStatus: rerank.status,
            rerankError: rerank.error,
            rerankDocumentCount: rerank.documentCount,
            keywordGenerationEnabled: false,
        }, rows);
    }
    const selectedByRow = new Map<string, SummaryIndexSelectedCandidate_ACU>();
    for (const candidate of rerank.candidates) {
        if (!selectedByRow.has(candidate.row.rowKey)) selectedByRow.set(candidate.row.rowKey, { kind: 'ranked', chunk: candidate.chunk, row: candidate.row, score: candidate.score, rerankScore: candidate.rerankScore });
        if (selectedByRow.size >= config.topK) break;
    }

    // 合并：最近固定行 + TopK 排序行（去重，固定行优先）
    for (const row of recentFixedRows) {
        if (!selectedByRow.has(row.rowKey)) {
            selectedByRow.set(row.rowKey, { kind: 'recent_fixed', row });
        }
    }
    const selected = Array.from(selectedByRow.values())
        .sort((left, right) => (Number(left.row.rowOrder) || 0) - (Number(right.row.rowOrder) || 0));
    const keywordGenerationEnabled = config.keywordGenerationEnabled !== false;
    if (selected.length === 0) {
        if (rerank.status === 'failed') {
            return await finalizeRecall({
                success: false,
                reason: 'rerank_failed',
                error: rerank.error || 'rerank 失败且没有可注入的可信结果',
                keywordCount: keywords.length,
                candidateCount: candidates.length,
                denseCandidateCount: denseCandidates.length,
                sparseCandidateCount: sparseCandidates.length,
                fusionCandidateCount: candidates.length,
                rerankStatus: rerank.status,
                rerankError: rerank.error,
                rerankDocumentCount: rerank.documentCount,
                keywordGenerationEnabled,
            }, rows);
        }
        return await finalizeRecall({
            success: false,
            skipped: true,
            reason: 'no_selected_rows',
            keywordCount: keywords.length,
            candidateCount: candidates.length,
            denseCandidateCount: denseCandidates.length,
            sparseCandidateCount: sparseCandidates.length,
            fusionCandidateCount: candidates.length,
            rerankStatus: rerank.status,
            rerankError: rerank.error,
            rerankDocumentCount: rerank.documentCount,
            keywordGenerationEnabled,
        }, rows);
    }

    if (isVectorTable) {
        const rankedSelected = Array.from(selectedByRow.values());
        let blueLightCount = 0;
        try {
            blueLightCount = await applyVectorTableBlueLights_ACU(selected.map((candidate) => candidate.row), {
                assertActive, onVectorTableEntriesApplied: options.onVectorTableEntriesApplied,
            });
        } catch (error: any) {
            if (error?.name === 'AbortError') {
                throw error;
            }
            assertActive();
            const message = error?.message || String(error || '切为蓝灯失败');
            logWarn_ACU('[向量表格] 召回结果切为蓝灯失败:', message);
            setLastSummaryVectorRecallSucceeded_ACU(false);
            const scope = readCurrentVectorDiagnosticScope_ACU();
            setLastVectorTableRecallDiagnostic_ACU({
                timestamp: Date.now(),
                belowThreshold: false,
                totalRowCount: rows.length,
                selectedCount: 0,
                blueLightCount: 0,
                elapsedMs: Math.max(0, Date.now() - recallStartedAt),
                queryText: userInput,
                chatFileIdentifier: scope.chatFileIdentifier,
                isolationKey: scope.isolationKey,
                ...(rerank.status ? { rerankStatus: rerank.status } : {}),
                selectedItems: [],
                error: message,
            });
            throw error;
        }
        logDebug_ACU(['[向量表格] 召回 ', selected.length, ' 条纪要，已切为蓝灯 ', blueLightCount, ' 条，其余纪要条目保持模板类型；纪要索引保持完整目录。rerank=', rerank.status].join(''));
        return await finalizeRecall({
            success: true,
            keywordCount: 0,
            candidateCount: candidates.length,
            injectedCount: blueLightCount,
            denseCandidateCount: denseCandidates.length,
            sparseCandidateCount: 0,
            fusionCandidateCount: candidates.length,
            rerankStatus: rerank.status,
            rerankError: rerank.error,
            rerankDocumentCount: rerank.documentCount,
            keywordGenerationEnabled: false,
        }, rows, rankedSelected);
    }

    const content = buildSummaryIndexOverwriteContent_ACU(selected);
    await upsertOriginalSummaryIndexEntry_ACU(content);
    logDebug_ACU(
        `[交火模式纪要索引] 已覆盖原概要索引条目：${selected.length} 条（其中固定注入 ${recentFixedRows.length} 条，排序选取 ${selected.length - recentFixedRows.length} 条），关键词 ${keywords.length} 个（关键词 AI ${keywordGenerationEnabled ? '开' : '关'}），rerank=${rerank.status}${rerank.documentCount ? `（${rerank.documentCount} 条 documents）` : ''}，输出顺序按纪要表原 rowOrder。`,
    );
    return await finalizeRecall({
        success: true,
        keywordCount: keywords.length,
        candidateCount: candidates.length,
        injectedCount: selected.length,
        denseCandidateCount: denseCandidates.length,
        sparseCandidateCount: sparseCandidates.length,
        fusionCandidateCount: candidates.length,
        rerankStatus: rerank.status,
        rerankError: rerank.error,
        rerankDocumentCount: rerank.documentCount,
        keywordGenerationEnabled,
    }, rows);
}
