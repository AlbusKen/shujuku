/**
 * 填表模式切换补充填表引擎（纯纪要表低成本分批并发）：
 *
 * - 切入混合算法召回模式（hybrid_algo）：检测纪要表缺失有效「召回标签」的行（含经典模式隐藏行与曾隐藏列中的保留值），
 *   自适应分批 + 有界并发调用数据库预设 LLM 生成结构化召回标签。
 * - 切入经典表格模式（classic）：检测超出近期窗口（recentChronicleRows）的较早纪要行，
 *   按时间顺序分块 + 有界并发生成各阶段「大总结」文本，按 batchIndex 升序组装并配合 hiddenRowIds 落盘。
 *
 * 严格约束：
 * 1. 仅读取纪要表行数据（row_id、时间跨度、地点、概要、纪要正文、关键对话），绝不携带聊天上下文、用户输入、世界书或其他业务表。
 * 2. 先纯内存跑完 LLM 并通过结构化校验，再由调用方执行模式切换与落盘，确保 LLM 失败零污染。
 */
import { getChatArray_ACU, getLastMessageIndex_ACU } from '../../data/gateways/chat-gateway';
import { FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU } from '../../shared/models/flight-mode-model';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { beginNoticeTask_ACU } from '../../shared/notice-hub';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { callAIWithResolvedPreset_ACU, requireResolvedApiPreset_ACU } from '../ai/api-call';
import { getCurrentFlightModeState_ACU, stageFlightModeHiddenRowIds_ACU } from '../flight-mode/flight-mode-state';
import {
  HYBRID_CHRONICLE_COLUMN_ALIASES_ACU,
  HYBRID_KEY_DIALOGUE_COLUMN_ALIASES_ACU,
  HYBRID_LOCATION_COLUMN_ALIASES_ACU,
  HYBRID_SUMMARY_COLUMN_ALIASES_ACU,
  HYBRID_TIME_SPAN_COLUMN_ALIASES_ACU,
} from '../hybrid-algo-recall/chronicle-extractor';
import { findChronicleSheetForHybridAlgo_ACU } from '../hybrid-algo-recall/hybrid-algo-mode-state';
import { currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU, settings_ACU } from '../runtime/state-manager';
import { resolveApiConfigByPreset_ACU } from '../settings/api-preset-service';
import { isSqliteMode } from '../table/storage-mode';
import { getLatestAiMessageIndexFromChat_ACU } from '../table/table-history';
import { reloadStorageProvider } from '../table/table-storage-strategy';
import { runTableUpdateCommit_ACU } from '../table/table-update-commit';
import { buildIncrementalOperationsForSheetDiff_ACU } from '../table/sheet-diff-operations';
import { updateReadableLorebookEntry_ACU } from '../worldbook/pipeline';
import {
  getClassicRecentChronicleRows_ACU,
  getHybridAlgoBackfillMaxRetries_ACU,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU,
} from './fill-mode-preferences';
import { isHybridAlgoModeActiveForCurrentChat_ACU } from './fill-mode-chat-record';
import {
  inspectHybridAlgoRecallTagHealth_ACU,
  isValidRecallTagText_ACU,
  resolveRecallTagColumnIndex_ACU,
  type HybridAlgoRecallTagHealth_ACU,
} from './recall-tag-health';

export { inspectHybridAlgoRecallTagHealth_ACU, type HybridAlgoRecallTagHealth_ACU };

export const FILL_MODE_BACKFILL_DEFAULT_CONCURRENCY_ACU = 3;
export const FILL_MODE_BACKFILL_MAX_CONCURRENCY_ACU = 4;
export const FILL_MODE_BACKFILL_RECALL_MAX_ROWS_PER_BATCH_ACU = 10;
export const FILL_MODE_BACKFILL_RECALL_MAX_CHARS_PER_BATCH_ACU = 4500;
export const FILL_MODE_BACKFILL_MAX_RETRIES_ACU = 2;

export type FillModeBackfillKind_ACU = 'hybrid_algo_recall_tags' | 'classic_big_summary';

export interface FillModeBackfillInfo_ACU {
  kind: FillModeBackfillKind_ACU;
  missingCount: number;
  totalChronicleRows: number;
  recentLimit?: number;
  batchCount: number;
  concurrency: number;
}

export interface FillModeBackfillProgress_ACU {
  kind: FillModeBackfillKind_ACU;
  completedBatches: number;
  totalBatches: number;
  missingCount: number;
  message: string;
}

export interface CompactChronicleBackfillRow_ACU {
  rowIndex: number;
  rowId: string;
  timeSpan: string;
  location: string;
  summary: string;
  chronicleText: string;
  keyDialogue: string;
  rawRecallTags: string;
}

export interface HybridAlgoBackfillInspection_ACU {
  chronicleSheetKey: string;
  chronicleSheetName: string;
  totalChronicleRows: number;
  missingRows: CompactChronicleBackfillRow_ACU[];
  batches: CompactChronicleBackfillRow_ACU[][];
  backfillInfo: FillModeBackfillInfo_ACU;
}

export interface ClassicBackfillInspection_ACU {
  chronicleSheetKey: string;
  chronicleSheetName: string;
  totalChronicleRows: number;
  recentLimit: number;
  overflowRows: CompactChronicleBackfillRow_ACU[];
  batches: CompactChronicleBackfillRow_ACU[][];
  backfillInfo: FillModeBackfillInfo_ACU;
}

export type BackfillAiCaller_ACU = (
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  resolved: ReturnType<typeof resolveApiConfigByPreset_ACU>,
  signal?: AbortSignal | null,
) => Promise<string | null>;

export interface FillModeBackfillRunOptions_ACU {
  concurrency?: number;
  maxRetries?: number;
  signal?: AbortSignal | null;
  onProgress?: (progress: FillModeBackfillProgress_ACU) => void;
  /** 仅供测试注入自定义 LLM 调用器；生产默认走 callAIWithResolvedPreset_ACU。 */
  callAi?: BackfillAiCaller_ACU;
}

export interface HybridAlgoBackfillGenerationResult_ACU {
  tagsByRowId: Map<string, string>;
  filledCount: number;
  batchCount: number;
}

export interface ClassicBackfillGenerationResult_ACU {
  summaries: string[];
  overflowRowIds: string[];
  batchCount: number;
}

export interface HybridAlgoRecallTagMaintenanceOptions_ACU extends FillModeBackfillRunOptions_ACU {
  /** 分批持久化间隔（默认每完成 3 批落盘一次，失败时也会立即落盘已成功批次）。 */
  saveEveryBatches?: number;
}

export interface HybridAlgoRecallTagMaintenanceResult_ACU {
  ok: boolean;
  partialSaved: boolean;
  savedCount: number;
  filledCount: number;
  remainingMissingCount: number;
  totalTargetCount: number;
  completedBatches: number;
  totalBatches: number;
  health: HybridAlgoRecallTagHealth_ACU;
  error?: string;
}

export interface FillModeBackfillCommitResult_ACU {
  ok: boolean;
  error?: string;
}

function normalizeCell_ACU(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeHeaderKey_ACU(value: unknown): string {
  return normalizeCell_ACU(value).replace(/\s+/g, '').toLowerCase();
}

function resolveColumnIndex_ACU(headerRow: unknown[], aliases: readonly string[]): number {
  const normalized = aliases.map((alias) => normalizeHeaderKey_ACU(alias));
  for (let i = 0; i < headerRow.length; i += 1) {
    const key = normalizeHeaderKey_ACU(headerRow[i]);
    if (key && normalized.includes(key)) return i;
  }
  return -1;
}

export function resolveRecallTagColumnIndexForBackfill_ACU(headerRow: unknown[]): number {
  return resolveRecallTagColumnIndex_ACU(headerRow);
}

/**
 * 校验单条召回标签文本是否符合结构化格式要求（禁止原始换行，且 parseRecallTagText_ACU 识别到有效结构化字段）。
 */
export function isValidRecallTagValue_ACU(rawText: unknown): boolean {
  return isValidRecallTagText_ACU(rawText);
}

function sanitizeRecallTagCandidate_ACU(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function clampConcurrency_ACU(value?: number): number {
  const num = Number.isFinite(value) ? Math.floor(Number(value)) : FILL_MODE_BACKFILL_DEFAULT_CONCURRENCY_ACU;
  return Math.max(1, Math.min(FILL_MODE_BACKFILL_MAX_CONCURRENCY_ACU, num));
}

function clampMaxRetries_ACU(value?: number): number {
  const fallback = getHybridAlgoBackfillMaxRetries_ACU();
  const num = Number.isFinite(value) ? Math.floor(Number(value)) : fallback;
  return Math.max(HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU, Math.min(HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU, num));
}

function extractCompactChronicleRows_ACU(sheet: Sheet_ACU): CompactChronicleBackfillRow_ACU[] {
  const content = Array.isArray(sheet?.content) ? sheet.content : [];
  if (content.length <= 1) return [];
  const headerRow = Array.isArray(content[0]) ? content[0] : [];

  const timeSpanIdx = resolveColumnIndex_ACU(headerRow, HYBRID_TIME_SPAN_COLUMN_ALIASES_ACU);
  const locationIdx = resolveColumnIndex_ACU(headerRow, HYBRID_LOCATION_COLUMN_ALIASES_ACU);
  const summaryIdx = resolveColumnIndex_ACU(headerRow, HYBRID_SUMMARY_COLUMN_ALIASES_ACU);
  const chronicleIdx = resolveColumnIndex_ACU(headerRow, HYBRID_CHRONICLE_COLUMN_ALIASES_ACU);
  const keyDialogueIdx = resolveColumnIndex_ACU(headerRow, HYBRID_KEY_DIALOGUE_COLUMN_ALIASES_ACU);
  const recallTagIdx = resolveRecallTagColumnIndexForBackfill_ACU(headerRow);

  const rows: CompactChronicleBackfillRow_ACU[] = [];
  for (let rowIndex = 1; rowIndex < content.length; rowIndex += 1) {
    const rawRow = content[rowIndex];
    if (!Array.isArray(rawRow)) continue;
    const rowId = normalizeCell_ACU(rawRow[0]) || String(rowIndex);
    const timeSpan = timeSpanIdx >= 0 ? normalizeCell_ACU(rawRow[timeSpanIdx]) : '';
    const location = locationIdx >= 0 ? normalizeCell_ACU(rawRow[locationIdx]) : '';
    const summary = summaryIdx >= 0 ? normalizeCell_ACU(rawRow[summaryIdx]) : '';
    const chronicleText = chronicleIdx >= 0 && chronicleIdx !== summaryIdx
      ? normalizeCell_ACU(rawRow[chronicleIdx])
      : '';
    const keyDialogue = keyDialogueIdx >= 0 ? normalizeCell_ACU(rawRow[keyDialogueIdx]) : '';
    const rawRecallTags = recallTagIdx >= 0 ? normalizeCell_ACU(rawRow[recallTagIdx]) : '';

    // 若模板列头非常规导致已知别名都未命中，兜底拼接非 row_id/非召回标签列作为正文
    let fallbackChronicleText = chronicleText;
    if (!summary && !chronicleText && !keyDialogue) {
      const parts: string[] = [];
      for (let c = 1; c < rawRow.length; c += 1) {
        if (c === timeSpanIdx || c === locationIdx || c === recallTagIdx) continue;
        const val = normalizeCell_ACU(rawRow[c]);
        if (val) parts.push(val);
      }
      fallbackChronicleText = parts.join(' / ');
    }

    rows.push({
      rowIndex,
      rowId,
      timeSpan,
      location,
      summary,
      chronicleText: fallbackChronicleText,
      keyDialogue,
      rawRecallTags,
    });
  }
  return rows;
}

function estimateCompactRowCharCount_ACU(row: CompactChronicleBackfillRow_ACU): number {
  return (
    row.rowId.length
    + row.timeSpan.length
    + row.location.length
    + row.summary.length
    + row.chronicleText.length
    + row.keyDialogue.length
  );
}

/**
 * 自适应分批规划：每批最多 maxRowsPerBatch 行且字符总量不超过 maxCharsPerBatch；
 * 单行超长时单独成批，避免截断或超窗。
 */
export function planRecallTagBackfillBatches_ACU(
  rows: CompactChronicleBackfillRow_ACU[],
  options: { maxRowsPerBatch?: number; maxCharsPerBatch?: number } = {},
): CompactChronicleBackfillRow_ACU[][] {
  if (rows.length === 0) return [];
  const maxRows = Math.max(1, Math.floor(options.maxRowsPerBatch ?? FILL_MODE_BACKFILL_RECALL_MAX_ROWS_PER_BATCH_ACU));
  const maxChars = Math.max(200, Math.floor(options.maxCharsPerBatch ?? FILL_MODE_BACKFILL_RECALL_MAX_CHARS_PER_BATCH_ACU));

  const batches: CompactChronicleBackfillRow_ACU[][] = [];
  let current: CompactChronicleBackfillRow_ACU[] = [];
  let currentChars = 0;

  for (const row of rows) {
    const rowChars = estimateCompactRowCharCount_ACU(row);
    if (current.length > 0 && (current.length >= maxRows || currentChars + rowChars > maxChars)) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(row);
    currentChars += rowChars;
    if (current.length >= maxRows || currentChars >= maxChars) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * 经典模式大总结分块规划：按时间顺序将较早的 overflowRows 按 batchSize = clamp(recentLimit, 5, 25) 分块。
 */
export function planClassicBigSummaryBatches_ACU(
  overflowRows: CompactChronicleBackfillRow_ACU[],
  recentLimit: number = getClassicRecentChronicleRows_ACU(),
): CompactChronicleBackfillRow_ACU[][] {
  if (overflowRows.length === 0) return [];
  const batchSize = Math.max(5, Math.min(25, Math.floor(recentLimit || 15)));
  const batches: CompactChronicleBackfillRow_ACU[][] = [];
  for (let i = 0; i < overflowRows.length; i += batchSize) {
    batches.push(overflowRows.slice(i, i + batchSize));
  }
  return batches;
}

/**
 * 检测切入 hybrid_algo 时纪要表的召回标签缺失情况。
 * 说明：
 * - 包含纪要表全部数据行（即使当前在 classic 模式有 hiddenRowIds 隐藏行也全量纳入）；
 * - 若此前从 hybrid_algo 切出后「召回标签」列被收进 hiddenPhysicalColumns，其物理表头与历史值仍保留在
 *   sheet.content 中，本检查可直接读取并精准识别已有有效标签的行，仅对缺失/无效行触发补充。
 */
export function inspectHybridAlgoBackfillNeed_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined = currentJsonTableData_ACU,
  options: { concurrency?: number } = {},
): HybridAlgoBackfillInspection_ACU | null {
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) return null;
  const chronicle = findChronicleSheetForHybridAlgo_ACU(tableData);
  if (!chronicle || !Array.isArray(chronicle.sheet?.content)) return null;

  const allRows = extractCompactChronicleRows_ACU(chronicle.sheet);
  const missingRows = allRows.filter((row) => !isValidRecallTagValue_ACU(row.rawRecallTags));
  const batches = planRecallTagBackfillBatches_ACU(missingRows);
  const concurrency = Math.min(clampConcurrency_ACU(options.concurrency), Math.max(1, batches.length));

  return {
    chronicleSheetKey: chronicle.key,
    chronicleSheetName: String(chronicle.sheet.name || '纪要表'),
    totalChronicleRows: allRows.length,
    missingRows,
    batches,
    backfillInfo: {
      kind: 'hybrid_algo_recall_tags',
      missingCount: missingRows.length,
      totalChronicleRows: allRows.length,
      batchCount: batches.length,
      concurrency,
    },
  };
}

/**
 * 检测切入 classic 时纪要表超出近期窗口的旧纪要行。
 */
export function inspectClassicBackfillNeed_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined = currentJsonTableData_ACU,
  recentLimit: number = getClassicRecentChronicleRows_ACU(),
  options: { concurrency?: number } = {},
): ClassicBackfillInspection_ACU | null {
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) return null;
  const chronicle = findChronicleSheetForHybridAlgo_ACU(tableData);
  if (!chronicle || !Array.isArray(chronicle.sheet?.content)) return null;

  const normalizedLimit = Math.max(1, Math.floor(Number.isFinite(recentLimit) ? recentLimit : 15));
  const allRows = extractCompactChronicleRows_ACU(chronicle.sheet);
  const overflowCount = Math.max(0, allRows.length - normalizedLimit);
  const overflowRows = overflowCount > 0 ? allRows.slice(0, overflowCount) : [];
  const batches = planClassicBigSummaryBatches_ACU(overflowRows, normalizedLimit);
  const concurrency = Math.min(clampConcurrency_ACU(options.concurrency), Math.max(1, batches.length));

  return {
    chronicleSheetKey: chronicle.key,
    chronicleSheetName: String(chronicle.sheet.name || '纪要表'),
    totalChronicleRows: allRows.length,
    recentLimit: normalizedLimit,
    overflowRows,
    batches,
    backfillInfo: {
      kind: 'classic_big_summary',
      missingCount: overflowRows.length,
      totalChronicleRows: allRows.length,
      recentLimit: normalizedLimit,
      batchCount: batches.length,
      concurrency,
    },
  };
}

/**
 * 有界并发执行池：严格按输入索引顺序返回结果；任一任务致命失败时停止派发未开始任务并抛出首个错误。
 */
export async function runWithBoundedConcurrency_ACU<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal | null,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency || 1)));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let firstError: unknown = null;

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (firstError !== null) return;
      if (signal?.aborted) {
        firstError = new Error('操作已取消');
        return;
      }
      const currentIndex = nextIndex;
      if (currentIndex >= items.length) return;
      nextIndex += 1;
      try {
        results[currentIndex] = await worker(items[currentIndex], currentIndex);
      } catch (error) {
        if (firstError === null) firstError = error;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  if (firstError !== null) throw firstError;
  return results;
}

/**
 * 解析补充填表使用的数据库 API 预设（优先按表名覆盖，回落全局 tableApiPreset，再回落当前配置）。
 */
export function resolveBackfillApiPreset_ACU(preferredSheetNames: string[]): ReturnType<typeof resolveApiConfigByPreset_ACU> {
  const overrides = settings_ACU?.tableApiPresetOverridesByName;
  let presetName = '';
  if (overrides && typeof overrides === 'object') {
    for (const rawName of preferredSheetNames) {
      const name = String(rawName || '').trim();
      if (!name) continue;
      const override = String(overrides[name] || '').trim();
      if (override) {
        presetName = override;
        break;
      }
    }
  }
  if (!presetName) {
    presetName = String(settings_ACU?.tableApiPreset || '').trim();
  }
  const resolved = resolveApiConfigByPreset_ACU(presetName);
  requireResolvedApiPreset_ACU(presetName, resolved);
  return resolved;
}

export function resolveBackfillStreamingEnabled_ACU(): boolean {
  return Boolean(settings_ACU?.streamingEnabled);
}

function formatBackfillDiagnosticContext_ACU(
  resolved: ReturnType<typeof resolveApiConfigByPreset_ACU>,
  batchSize: number,
): string {
  const apiMode = String(resolved?.apiMode || 'unknown');
  const useMainApi = Boolean(resolved?.apiConfig?.useMainApi);
  const streaming = resolveBackfillStreamingEnabled_ACU();
  const model = String(resolved?.apiConfig?.model || '').trim() || '(未指定)';
  return `apiMode=${apiMode}, useMainApi=${useMainApi}, streaming=${streaming}, model=${model}, batchSize=${batchSize}`;
}

function defaultBackfillAiCaller_ACU(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  resolved: ReturnType<typeof resolveApiConfigByPreset_ACU>,
  signal?: AbortSignal | null,
): Promise<string | null> {
  return callAIWithResolvedPreset_ACU(messages, resolved, signal, undefined, {
    streaming: resolveBackfillStreamingEnabled_ACU(),
  });
}

function formatCompactChronicleRowForPrompt_ACU(row: CompactChronicleBackfillRow_ACU): Record<string, string> {
  const payload: Record<string, string> = { row_id: row.rowId };
  if (row.timeSpan) payload.time_span = row.timeSpan;
  if (row.location) payload.location = row.location;
  if (row.summary) payload.summary = row.summary;
  if (row.chronicleText) payload.chronicle = row.chronicleText;
  if (row.keyDialogue) payload.key_dialogue = row.keyDialogue;
  return payload;
}

const RECALL_TAG_BACKFILL_SYSTEM_PROMPT_ACU = [
  '你是纪要表「召回标签」批处理提取器。仅根据输入的纪要行生成结构化召回标签，输出严格 JSON，不要解释、不要 Markdown 代码块或附加任何多余文字。',
  '输出格式：{"items":[{"row_id":"<原样row_id>","recall_tags":"实体:... | 概念:... | 重要度:milestone/high/normal/low | 伏笔:..."}]}',
  '规则：',
  '1. 【必填】items 必须一一覆盖输入的每一个 row_id，不得遗漏、合并或篡改 row_id；每一行的 recall_tags 均为必填项，严禁留空、省略、写 null 或整栏只填「无」「-」「暂无」等占位符。',
  '2. recall_tags 必须为单行（禁止换行、分号），严格包含 4 段并以 " | " 分隔：',
  '   - 实体:人物(别名)[主],地点/物品（核心主角或焦点实体可加[主]，多个用英文逗号 , 分隔）',
  '   - 概念:2~5个主题/事件概念词（英文逗号 , 分隔）',
  '   - 重要度:仅取 milestone / high / normal / low 之一',
  '   - 伏笔:未解线索/承诺/悬念，仅当本行确实无伏笔时该段填「伏笔:无」',
  '   - 可选追加 " | 暗指:潜台词词"（仅当确有隐含信息时）。',
].join('\n');

export function buildRecallTagBackfillMessages_ACU(
  batchRows: CompactChronicleBackfillRow_ACU[],
): Array<{ role: 'system' | 'user'; content: string }> {
  const rowsPayload = batchRows.map(formatCompactChronicleRowForPrompt_ACU);
  return [
    { role: 'system', content: RECALL_TAG_BACKFILL_SYSTEM_PROMPT_ACU },
    { role: 'user', content: JSON.stringify({ rows: rowsPayload }) },
  ];
}

function stripCodeFences_ACU(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/^```(?:json|text|markdown)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

function tryParseJsonPayload_ACU(raw: string): unknown {
  const cleaned = stripCodeFences_ACU(raw);
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    // 尝试提取最外层 JSON 对象或数组
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        return JSON.parse(cleaned.slice(objStart, objEnd + 1));
      } catch (_) {
        // continue
      }
    }
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        return JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      } catch (_) {
        // continue
      }
    }
    throw new Error('模型返回内容不是合法 JSON');
  }
}

export function parseRecallTagBackfillResponse_ACU(
  rawText: string | null | undefined,
  expectedRowIds: Set<string>,
): { validByRowId: Map<string, string>; invalidRowIds: string[] } {
  const parsed = tryParseJsonPayload_ACU(String(rawText || ''));
  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).items)
      ? (parsed as any).items
      : null);
  if (!items) {
    throw new Error('模型 JSON 缺少 items 数组');
  }

  const validByRowId = new Map<string, string>();
  const invalidRowIds: string[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rowId = normalizeCell_ACU(record.row_id ?? record.rowId ?? record.id);
    if (!rowId || !expectedRowIds.has(rowId)) continue;
    const candidate = sanitizeRecallTagCandidate_ACU(record.recall_tags ?? record.recallTags ?? record.tags);
    if (isValidRecallTagValue_ACU(candidate)) {
      validByRowId.set(rowId, candidate);
    } else {
      invalidRowIds.push(rowId);
    }
  }

  return { validByRowId, invalidRowIds };
}

async function processRecallTagBatchWithRetry_ACU(
  batchRows: CompactChronicleBackfillRow_ACU[],
  resolved: ReturnType<typeof resolveApiConfigByPreset_ACU>,
  callAi: BackfillAiCaller_ACU,
  maxRetries: number,
  signal?: AbortSignal | null,
): Promise<Map<string, string>> {
  const collected = new Map<string, string>();
  let remainingRows = [...batchRows];
  let lastError = '未知错误';

  for (let attempt = 0; attempt <= maxRetries && remainingRows.length > 0; attempt += 1) {
    if (signal?.aborted) throw new Error('召回标签补充已取消');

    // 重试且剩余行数较多时自动拆半，提升弱模型 JSON 完整率
    const subChunks: CompactChronicleBackfillRow_ACU[][] =
      attempt > 0 && remainingRows.length > 4
        ? [
            remainingRows.slice(0, Math.ceil(remainingRows.length / 2)),
            remainingRows.slice(Math.ceil(remainingRows.length / 2)),
          ]
        : [remainingRows];

    const nextMissing: CompactChronicleBackfillRow_ACU[] = [];
    for (const chunk of subChunks) {
      if (signal?.aborted) throw new Error('召回标签补充已取消');
      const expectedIds = new Set(chunk.map((row) => row.rowId));
      try {
        const raw = await callAi(buildRecallTagBackfillMessages_ACU(chunk), resolved, signal);
        if (!raw || !String(raw).trim()) {
          throw new Error('模型返回空内容');
        }
        const { validByRowId } = parseRecallTagBackfillResponse_ACU(raw, expectedIds);
        for (const row of chunk) {
          const tag = validByRowId.get(row.rowId);
          if (tag) {
            collected.set(row.rowId, tag);
          } else {
            nextMissing.push(row);
          }
        }
        if (nextMissing.length > 0) {
          lastError = `部分纪要行缺失或召回标签格式不合法（row_id: ${nextMissing.map((r) => r.rowId).join(', ')}）`;
        }
      } catch (error: any) {
        lastError = String(error?.message || error || '调用失败');
        logWarn_ACU(
          `[填表模式补充] 召回标签分片调用失败（attempt=${attempt}/${maxRetries}，${formatBackfillDiagnosticContext_ACU(resolved, chunk.length)}）：${lastError}`,
        );
        nextMissing.push(...chunk);
      }
    }

    remainingRows = nextMissing;
    if (remainingRows.length > 0 && attempt < maxRetries) {
      logWarn_ACU(
        `[填表模式补充] 召回标签批次局部重试（attempt=${attempt + 1}/${maxRetries}，剩余 ${remainingRows.length} 行，${formatBackfillDiagnosticContext_ACU(resolved, remainingRows.length)}）：${lastError}`,
      );
    }
  }

  if (remainingRows.length > 0) {
    throw new Error(
      `召回标签补充失败（重试 ${maxRetries} 次后仍有 ${remainingRows.length} 行缺失，row_id: ${remainingRows.map((r) => r.rowId).join(', ')}）：${lastError}`,
    );
  }

  return collected;
}

/**
 * 纯内存执行新算法「召回标签」分批并发补充（不改动任何表格或模式状态）。
 */
export async function generateHybridAlgoRecallTagsBackfill_ACU(
  inspection: HybridAlgoBackfillInspection_ACU,
  options: FillModeBackfillRunOptions_ACU = {},
): Promise<HybridAlgoBackfillGenerationResult_ACU> {
  if (inspection.missingRows.length === 0 || inspection.batches.length === 0) {
    return { tagsByRowId: new Map(), filledCount: 0, batchCount: 0 };
  }

  const concurrency = clampConcurrency_ACU(options.concurrency ?? inspection.backfillInfo.concurrency);
  const maxRetries = clampMaxRetries_ACU(options.maxRetries);
  const callAi = options.callAi ?? defaultBackfillAiCaller_ACU;
  const resolved = resolveBackfillApiPreset_ACU([inspection.chronicleSheetName, '纪要表']);
  const totalBatches = inspection.batches.length;
  const missingCount = inspection.missingRows.length;

  const task = beginNoticeTask_ACU('填表模式补充', {
    detail: `正在补充新算法「召回标签」：已完成 0/${totalBatches} 批（共 ${missingCount} 条纪要）...`,
  });
  let completedBatches = 0;

  const emitProgress = () => {
    const message = `正在补充新算法「召回标签」：已完成 ${completedBatches}/${totalBatches} 批（共 ${missingCount} 条纪要）...`;
    task.update(message);
    try {
      options.onProgress?.({
        kind: 'hybrid_algo_recall_tags',
        completedBatches,
        totalBatches,
        missingCount,
        message,
      });
    } catch (_) {
      // 进度回调异常不影响补充主流程
    }
  };

  try {
    emitProgress();
    const batchResults = await runWithBoundedConcurrency_ACU(
      inspection.batches,
      concurrency,
      async (batchRows) => {
        const result = await processRecallTagBatchWithRetry_ACU(
          batchRows,
          resolved,
          callAi,
          maxRetries,
          options.signal,
        );
        completedBatches += 1;
        emitProgress();
        return result;
      },
      options.signal,
    );

    const tagsByRowId = new Map<string, string>();
    for (const batchMap of batchResults) {
      for (const [rowId, tag] of batchMap.entries()) {
        tagsByRowId.set(rowId, tag);
      }
    }

    // 最终完整性断言：所有缺失行均已生成有效标签
    const stillMissing = inspection.missingRows.filter((row) => !tagsByRowId.has(row.rowId));
    if (stillMissing.length > 0) {
      throw new Error(`召回标签补充结果不完整，缺少 ${stillMissing.length} 行（row_id: ${stillMissing.map((r) => r.rowId).join(', ')}）`);
    }

    task.end({
      kind: 'success',
      title: '填表模式补充',
      text: `已完成 ${tagsByRowId.size} 条纪要的「召回标签」补充。`,
    });
    logDebug_ACU(`[填表模式补充] 召回标签生成完成：${tagsByRowId.size} 行 / ${totalBatches} 批。`);
    return {
      tagsByRowId,
      filledCount: tagsByRowId.size,
      batchCount: totalBatches,
    };
  } catch (error: any) {
    const msg = String(error?.message || error || '未知错误');
    task.end({
      kind: 'error',
      title: '填表模式补充',
      text: `「召回标签」补充失败：${msg}`,
    });
    throw error;
  }
}

const CLASSIC_BIG_SUMMARY_SYSTEM_PROMPT_ACU = [
  '你是经典模式「大总结」归档生成器。仅根据提供的这一阶段纪要行，输出一段连贯、紧凑、高信息密度的阶段大总结。',
  '规则：',
  '1. 按时间与因果顺序完整概括本阶段核心人物、地点、关键事件、关系/状态变化、重要物品与未解伏笔。',
  '2. 只依据输入纪要行归纳，严禁编造输入中未出现的剧情。',
  '3. 直接输出纯文本总结段落（不要 Markdown 标题、不要表格、不要前缀解释）。',
].join('\n');

export function buildClassicBigSummaryMessages_ACU(
  batchRows: CompactChronicleBackfillRow_ACU[],
  batchIndex: number,
  totalBatches: number,
): Array<{ role: 'system' | 'user'; content: string }> {
  const rowsPayload = batchRows.map(formatCompactChronicleRowForPrompt_ACU);
  return [
    { role: 'system', content: CLASSIC_BIG_SUMMARY_SYSTEM_PROMPT_ACU },
    {
      role: 'user',
      content: JSON.stringify({
        stage: `${batchIndex + 1}/${totalBatches}`,
        rows: rowsPayload,
      }),
    },
  ];
}

export function parseClassicBigSummaryResponse_ACU(rawText: string | null | undefined): string {
  const cleaned = stripCodeFences_ACU(String(rawText || '')).trim();
  if (!cleaned) {
    throw new Error('模型返回空大总结内容');
  }
  // 兼容模型偶尔用 JSON 包装的情况
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      const candidate = normalizeCell_ACU(parsed.summary ?? parsed.summary_text ?? parsed.text ?? parsed['总结']);
      if (candidate) return candidate;
    } catch (_) {
      // 按普通文本处理
    }
  }
  return cleaned;
}

async function processClassicBigSummaryBatchWithRetry_ACU(
  batchRows: CompactChronicleBackfillRow_ACU[],
  batchIndex: number,
  totalBatches: number,
  resolved: ReturnType<typeof resolveApiConfigByPreset_ACU>,
  callAi: BackfillAiCaller_ACU,
  maxRetries: number,
  signal?: AbortSignal | null,
): Promise<string> {
  let lastError = '未知错误';
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) throw new Error('经典大总结补充已取消');
    try {
      const raw = await callAi(
        buildClassicBigSummaryMessages_ACU(batchRows, batchIndex, totalBatches),
        resolved,
        signal,
      );
      const summary = parseClassicBigSummaryResponse_ACU(raw);
      if (summary.length > 0) return summary;
      lastError = '模型返回空大总结内容';
    } catch (error: any) {
      lastError = String(error?.message || error || '调用失败');
      logWarn_ACU(
        `[填表模式补充] 经典大总结第 ${batchIndex + 1}/${totalBatches} 批调用失败（attempt=${attempt}/${maxRetries}，${formatBackfillDiagnosticContext_ACU(resolved, batchRows.length)}）：${lastError}`,
      );
    }
    if (attempt < maxRetries) {
      logWarn_ACU(
        `[填表模式补充] 经典大总结第 ${batchIndex + 1}/${totalBatches} 批重试（attempt=${attempt + 1}/${maxRetries}，${formatBackfillDiagnosticContext_ACU(resolved, batchRows.length)}）：${lastError}`,
      );
    }
  }
  throw new Error(`经典大总结第 ${batchIndex + 1}/${totalBatches} 批生成失败（重试 ${maxRetries} 次）：${lastError}`);
}

/**
 * 纯内存执行经典模式「大总结」分块并发补充（严格按 batchIndex 升序返回总结文本数组，不改动任何表格或模式状态）。
 */
export async function generateClassicBigSummaryBackfill_ACU(
  inspection: ClassicBackfillInspection_ACU,
  options: FillModeBackfillRunOptions_ACU = {},
): Promise<ClassicBackfillGenerationResult_ACU> {
  if (inspection.overflowRows.length === 0 || inspection.batches.length === 0) {
    return { summaries: [], overflowRowIds: [], batchCount: 0 };
  }

  const concurrency = clampConcurrency_ACU(options.concurrency ?? inspection.backfillInfo.concurrency);
  const maxRetries = clampMaxRetries_ACU(options.maxRetries);
  const callAi = options.callAi ?? defaultBackfillAiCaller_ACU;
  const resolved = resolveBackfillApiPreset_ACU([
    FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU,
    inspection.chronicleSheetName,
    '纪要表',
  ]);
  const totalBatches = inspection.batches.length;
  const overflowCount = inspection.overflowRows.length;

  const task = beginNoticeTask_ACU('填表模式补充', {
    detail: `正在生成经典模式「大总结」：已完成 0/${totalBatches} 批（共 ${overflowCount} 条历史纪要）...`,
  });
  let completedBatches = 0;

  const emitProgress = () => {
    const message = `正在生成经典模式「大总结」：已完成 ${completedBatches}/${totalBatches} 批（共 ${overflowCount} 条历史纪要）...`;
    task.update(message);
    try {
      options.onProgress?.({
        kind: 'classic_big_summary',
        completedBatches,
        totalBatches,
        missingCount: overflowCount,
        message,
      });
    } catch (_) {
      // 进度回调异常不影响补充主流程
    }
  };

  try {
    emitProgress();
    const summaries = await runWithBoundedConcurrency_ACU(
      inspection.batches,
      concurrency,
      async (batchRows, batchIndex) => {
        const text = await processClassicBigSummaryBatchWithRetry_ACU(
          batchRows,
          batchIndex,
          totalBatches,
          resolved,
          callAi,
          maxRetries,
          options.signal,
        );
        completedBatches += 1;
        emitProgress();
        return text;
      },
      options.signal,
    );

    const overflowRowIds = inspection.overflowRows.map((row) => row.rowId);
    task.end({
      kind: 'success',
      title: '填表模式补充',
      text: `已生成 ${summaries.length} 条经典「大总结」记录（归档 ${overflowCount} 条历史纪要）。`,
    });
    logDebug_ACU(`[填表模式补充] 经典大总结生成完成：${summaries.length} 条 / ${overflowCount} 行。`);
    return {
      summaries,
      overflowRowIds,
      batchCount: totalBatches,
    };
  } catch (error: any) {
    const msg = String(error?.message || error || '未知错误');
    task.end({
      kind: 'error',
      title: '填表模式补充',
      text: `经典「大总结」生成失败：${msg}`,
    });
    throw error;
  }
}

function resolveCommitTargetMessageIndex_ACU(): number {
  const chat = getChatArray_ACU();
  const latestAi = getLatestAiMessageIndexFromChat_ACU(chat);
  if (latestAi >= 0) return latestAi;
  return getLastMessageIndex_ACU();
}

async function syncPostBackfillRuntimeAndLorebook_ACU(contextLabel: string): Promise<void> {
  if (isSqliteMode()) {
    try {
      const reloadResult = await reloadStorageProvider();
      if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
        logWarn_ACU(`[填表模式补充] ${contextLabel} 后 SQLite 运行时重载降级或失败:`, reloadResult);
      }
    } catch (error) {
      logWarn_ACU(`[填表模式补充] ${contextLabel} 后 SQLite 运行时重载异常:`, error);
    }
  }
  try {
    await updateReadableLorebookEntry_ACU(true);
  } catch (error) {
    logWarn_ACU(`[填表模式补充] ${contextLabel} 后世界书同步失败（已忽略，表格数据已落盘）:`, error);
  }
}

/**
 * 混合算法召回模式下的独立「召回标签」一键补齐与断点续传引擎：
 * - 仅处理缺失或格式无效的纪要行，绝不覆盖已有有效召回标签或纪要正文；
 * - 支持按批次阶段性落盘（默认每完成 3 批落盘一次），任一批次重试耗尽失败时仍保留并持久化已成功批次；
 * - 下次点击可直接从剩余缺失行继续补充（自动断点续传），并在收口时统一同步 SQLite 运行时与世界书。
 */
export async function runHybridAlgoRecallTagMaintenanceBackfill_ACU(
  options: HybridAlgoRecallTagMaintenanceOptions_ACU = {},
): Promise<HybridAlgoRecallTagMaintenanceResult_ACU> {
  const initialHealth = inspectHybridAlgoRecallTagHealth_ACU(currentJsonTableData_ACU);
  if (!isHybridAlgoModeActiveForCurrentChat_ACU()) {
    return {
      ok: false,
      partialSaved: false,
      savedCount: 0,
      filledCount: 0,
      remainingMissingCount: initialHealth.missingCount,
      totalTargetCount: initialHealth.missingCount,
      completedBatches: 0,
      totalBatches: 0,
      health: initialHealth,
      error: '当前对话未处于混合算法召回模式，无法执行召回标签维护补齐。',
    };
  }
  if (!initialHealth.available) {
    return {
      ok: false,
      partialSaved: false,
      savedCount: 0,
      filledCount: 0,
      remainingMissingCount: 0,
      totalTargetCount: 0,
      completedBatches: 0,
      totalBatches: 0,
      health: initialHealth,
      error: '当前表格数据中找不到纪要表，无法补齐召回标签。',
    };
  }
  if (!initialHealth.hasRecallTagColumn) {
    return {
      ok: false,
      partialSaved: false,
      savedCount: 0,
      filledCount: 0,
      remainingMissingCount: initialHealth.missingCount,
      totalTargetCount: initialHealth.missingCount,
      completedBatches: 0,
      totalBatches: 0,
      health: initialHealth,
      error: '纪要表尚未添加「召回标签」列，请先完成混合算法模式启用。',
    };
  }

  const inspection = inspectHybridAlgoBackfillNeed_ACU(currentJsonTableData_ACU, {
    concurrency: options.concurrency,
  });
  if (!inspection || inspection.missingRows.length === 0 || inspection.batches.length === 0) {
    return {
      ok: true,
      partialSaved: false,
      savedCount: 0,
      filledCount: 0,
      remainingMissingCount: 0,
      totalTargetCount: 0,
      completedBatches: 0,
      totalBatches: 0,
      health: initialHealth,
    };
  }

  const startChatId = String(currentChatFileIdentifier_ACU || '');
  const startIsolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const concurrency = clampConcurrency_ACU(options.concurrency ?? inspection.backfillInfo.concurrency);
  const maxRetries = clampMaxRetries_ACU(options.maxRetries);
  const saveEveryBatches = Math.max(1, Math.floor(Number.isFinite(options.saveEveryBatches) ? Number(options.saveEveryBatches) : 3));
  const callAi = options.callAi ?? defaultBackfillAiCaller_ACU;
  const resolved = resolveBackfillApiPreset_ACU([inspection.chronicleSheetName, '纪要表']);
  const totalBatches = inspection.batches.length;
  const totalTargetCount = inspection.missingRows.length;

  let completedBatches = 0;
  let savedCount = 0;
  let batchesSinceLastFlush = 0;
  let firstError: string | null = null;
  let persistError: string | null = null;
  let anyPersisted = false;
  const pendingTags = new Map<string, string>();
  let flushChain: Promise<void> = Promise.resolve();

  const task = beginNoticeTask_ACU('召回标签补齐', {
    detail: `正在补齐「召回标签」：已完成 0/${totalBatches} 批（待补 ${totalTargetCount} 条，已保存 0 条）...`,
  });

  const emitProgress = () => {
    const message = `正在补齐「召回标签」：已完成 ${completedBatches}/${totalBatches} 批（已保存 ${savedCount}/${totalTargetCount} 条）...`;
    task.update(message);
    try {
      options.onProgress?.({
        kind: 'hybrid_algo_recall_tags',
        completedBatches,
        totalBatches,
        missingCount: totalTargetCount,
        message,
      });
    } catch (_) {
      // 进度回调异常不影响补齐主流程
    }
  };

  const enqueueFlush = (force: boolean): Promise<void> => {
    flushChain = flushChain.then(async () => {
      if (pendingTags.size === 0) return;
      if (!force && batchesSinceLastFlush < saveEveryBatches) return;
      if (
        String(currentChatFileIdentifier_ACU || '') !== startChatId
        || String(getCurrentIsolationKey_ACU() ?? '') !== startIsolationKey
      ) {
        persistError = persistError || '补齐期间对话已切换，已中止写入以保护原数据。';
        pendingTags.clear();
        return;
      }
      const batchToCommit = new Map(pendingTags);
      pendingTags.clear();
      batchesSinceLastFlush = 0;
      const persisted = await commitHybridAlgoRecallTagsBackfill_ACU(batchToCommit, { skipPostSync: true });
      if (!persisted.ok) {
        persistError = persistError || persisted.error || '分批保存召回标签失败';
        return;
      }
      anyPersisted = true;
      savedCount += batchToCommit.size;
      emitProgress();
    });
    return flushChain;
  };

  emitProgress();

  let nextIndex = 0;
  const limit = Math.max(1, Math.min(concurrency, inspection.batches.length));
  const runWorker = async () => {
    while (true) {
      if (firstError !== null || persistError !== null || options.signal?.aborted) return;
      const currentIndex = nextIndex;
      if (currentIndex >= inspection.batches.length) return;
      nextIndex += 1;

      try {
        const batchMap = await processRecallTagBatchWithRetry_ACU(
          inspection.batches[currentIndex],
          resolved,
          callAi,
          maxRetries,
          options.signal,
        );
        for (const [rowId, tag] of batchMap.entries()) {
          pendingTags.set(rowId, tag);
        }
        completedBatches += 1;
        batchesSinceLastFlush += 1;
        emitProgress();
        if (batchesSinceLastFlush >= saveEveryBatches) {
          await enqueueFlush(false);
        }
      } catch (error: any) {
        if (firstError === null) {
          firstError = String(error?.message || error || '召回标签批次生成失败');
        }
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  // 无论全部成功还是中途失败，均将已成功生成的剩余批次安全落盘，实现断点续传。
  await enqueueFlush(true);
  if (anyPersisted) {
    await syncPostBackfillRuntimeAndLorebook_ACU('召回标签维护补齐');
  }

  const finalHealth = inspectHybridAlgoRecallTagHealth_ACU(currentJsonTableData_ACU);
  const combinedError = persistError || firstError || (options.signal?.aborted ? '召回标签补齐已取消' : null);

  if (combinedError) {
    const partialText = savedCount > 0
      ? `已保存 ${savedCount} 条有效标签，剩余 ${finalHealth.missingCount} 条可继续补齐（原因：${combinedError}）。`
      : `补齐失败：${combinedError}`;
    task.end({
      kind: savedCount > 0 ? 'warning' : 'error',
      title: '召回标签补齐',
      text: partialText,
    });
    return {
      ok: false,
      partialSaved: savedCount > 0,
      savedCount,
      filledCount: savedCount,
      remainingMissingCount: finalHealth.missingCount,
      totalTargetCount,
      completedBatches,
      totalBatches,
      health: finalHealth,
      error: combinedError,
    };
  }

  task.end({
    kind: 'success',
    title: '召回标签补齐',
    text: `已完成 ${savedCount} 条纪要的「召回标签」补齐。`,
  });
  return {
    ok: true,
    partialSaved: false,
    savedCount,
    filledCount: savedCount,
    remainingMissingCount: finalHealth.missingCount,
    totalTargetCount,
    completedBatches,
    totalBatches,
    health: finalHealth,
  };
}

/**
 * 将内存生成的新算法「召回标签」原子写入纪要表并持久化到聊天记录/SQLite 与世界书。
 */
export async function commitHybridAlgoRecallTagsBackfill_ACU(
  tagsByRowId: Map<string, string>,
  options: { skipPostSync?: boolean } = {},
): Promise<FillModeBackfillCommitResult_ACU> {
  if (tagsByRowId.size === 0) return { ok: true };
  if (!currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object') {
    return { ok: false, error: '当前对话表格数据未加载，无法写入召回标签。' };
  }
  const chronicle = findChronicleSheetForHybridAlgo_ACU(currentJsonTableData_ACU);
  if (!chronicle) {
    return { ok: false, error: '当前表格数据中找不到纪要表，无法写入召回标签。' };
  }

  const sheetKey = chronicle.key;
  const writeSet = [{ kind: 'sheet' as const, sheetKey }];
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');

  const commitResult = await runTableUpdateCommit_ACU<number>({
    source: 'system',
    reason: 'fill_mode_backfill_recall_tags',
    isolationKey,
    writeSet,
    revisionWriteSet: writeSet,
    targetMessageIndex: resolveCommitTargetMessageIndex_ACU(),
    targetSheetKeys: [sheetKey],
    updateGroupKeys: null,
    trackingSheetKeys: [sheetKey],
    trackAsUpdate: false,
    strictSave: true,
  }, ({ workingData }) => {
    const data = workingData as TableDataObject_ACU | null;
    const sheet = data?.[sheetKey] as Sheet_ACU | undefined;
    if (!data || !sheet || !Array.isArray(sheet.content) || !Array.isArray(sheet.content[0])) {
      return { success: false, error: '纪要表结构异常，无法写入召回标签。' };
    }
    const headers = sheet.content[0];
    const recallColIdx = resolveRecallTagColumnIndexForBackfill_ACU(headers);
    if (recallColIdx < 0) {
      return { success: false, error: '纪要表缺少「召回标签」列，无法写入补充结果。' };
    }

    const beforeSheet = JSON.parse(JSON.stringify(sheet)) as Sheet_ACU;
    let updatedCount = 0;
    for (let rowIndex = 1; rowIndex < sheet.content.length; rowIndex += 1) {
      const row = sheet.content[rowIndex];
      if (!Array.isArray(row)) continue;
      const rowId = normalizeCell_ACU(row[0]) || String(rowIndex);
      const nextTag = tagsByRowId.get(rowId);
      if (!nextTag) continue;
      while (row.length < headers.length) row.push(null);
      if (row[recallColIdx] === nextTag) continue;
      row[recallColIdx] = nextTag;
      updatedCount += 1;
    }

    const diffOperations = buildIncrementalOperationsForSheetDiff_ACU(sheetKey, beforeSheet, sheet, 'system');
    const operations = diffOperations.length > 0
      ? diffOperations
      : [{ kind: 'sheet_replace' as const, sheetKey, sheet, reason: 'system' as const }];

    return {
      success: true,
      value: updatedCount,
      tableData: data,
      mutationResult: { changes: updatedCount, errors: [] },
      persist: {
        operations,
      },
    };
  });

  if (!commitResult.success) {
    return { ok: false, error: commitResult.error || '召回标签持久化失败' };
  }

  if (options.skipPostSync !== true) {
    await syncPostBackfillRuntimeAndLorebook_ACU('召回标签补充');
  }
  return { ok: true };
}

function findBigSummarySheetKey_ACU(tableData: TableDataObject_ACU | Record<string, any> | null | undefined): string | null {
  if (!tableData || typeof tableData !== 'object') return null;
  const preferredKey = String(getCurrentFlightModeState_ACU().bigSummarySheetKey || '').trim();
  if (preferredKey && (tableData as any)[preferredKey]) return preferredKey;
  for (const [key, sheet] of Object.entries(tableData)) {
    if (key.startsWith('sheet_') && (sheet as any)?.name === FLIGHT_MODE_BIG_SUMMARY_SHEET_NAME_ACU) {
      return key;
    }
  }
  return null;
}

/**
 * 将内存生成的经典「大总结」行写入大总结表，并在同一聊天保存周期原子暂存 hiddenRowIds，
 * 随后同步 SQLite 运行时与世界书。
 */
export async function commitClassicBigSummaryBackfill_ACU(
  summaries: string[],
  overflowRowIds: string[],
): Promise<FillModeBackfillCommitResult_ACU> {
  if (summaries.length === 0) return { ok: true };
  if (!currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object') {
    return { ok: false, error: '当前对话表格数据未加载，无法写入经典大总结。' };
  }
  const bigSummaryKey = findBigSummarySheetKey_ACU(currentJsonTableData_ACU);
  if (!bigSummaryKey) {
    return { ok: false, error: '当前表格数据中找不到「大总结」表，无法写入补充结果。' };
  }

  const writeSet = [{ kind: 'sheet' as const, sheetKey: bigSummaryKey }];
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const normalizedHiddenIds = [...new Set(overflowRowIds.map((id) => normalizeCell_ACU(id)).filter(Boolean))];

  const commitResult = await runTableUpdateCommit_ACU<number>({
    source: 'system',
    reason: 'fill_mode_backfill_big_summary',
    isolationKey,
    writeSet,
    revisionWriteSet: writeSet,
    targetMessageIndex: resolveCommitTargetMessageIndex_ACU(),
    targetSheetKeys: [bigSummaryKey],
    updateGroupKeys: null,
    trackingSheetKeys: [bigSummaryKey],
    trackAsUpdate: false,
    strictSave: true,
  }, ({ workingData }) => {
    const data = workingData as TableDataObject_ACU | null;
    const sheet = data?.[bigSummaryKey] as Sheet_ACU | undefined;
    if (!data || !sheet) {
      return { success: false, error: '「大总结」表结构异常，无法写入补充结果。' };
    }
    const beforeSheet = JSON.parse(JSON.stringify(sheet)) as Sheet_ACU;
    const headerRow = Array.isArray(sheet.content?.[0]) && sheet.content[0].length >= 2
      ? [...sheet.content[0]]
      : ['row_id', '总结'];
    const summaryRows: Array<Array<string | null>> = summaries.map((text, idx) => {
      const row: Array<string | null> = [String(idx + 1), text];
      while (row.length < headerRow.length) row.push(null);
      return row;
    });
    sheet.content = [headerRow, ...summaryRows];

    const diffOperations = buildIncrementalOperationsForSheetDiff_ACU(bigSummaryKey, beforeSheet, sheet, 'system');
    const operations = diffOperations.length > 0
      ? diffOperations
      : [{ kind: 'sheet_replace' as const, sheetKey: bigSummaryKey, sheet, reason: 'system' as const }];

    return {
      success: true,
      value: summaryRows.length,
      tableData: data,
      mutationResult: { changes: summaryRows.length, errors: [] },
      persist: {
        operations,
        beforePersist: () => {
          const rollback = stageFlightModeHiddenRowIds_ACU(normalizedHiddenIds);
          return rollback ? { rollback } : undefined;
        },
      },
    };
  });

  if (!commitResult.success) {
    return { ok: false, error: commitResult.error || '经典大总结持久化失败' };
  }

  await syncPostBackfillRuntimeAndLorebook_ACU('经典大总结补充');
  return { ok: true };
}
