import { registerHooks } from 'node:module';
import type { HybridAlgoQueryTurn_ACU } from '../src/service/hybrid-algo-recall/index.ts';
import {
  clearBm25CorpusCache_ACU,
  sparseSearchBm25_ACU,
  type SummaryHybridCandidate_ACU,
} from '../src/service/vector/summary-vector-hybrid-retrieval.ts';
import {
  DEFAULT_PLOT_PROMPT_GROUP_ACU,
  DEFAULT_TIME_RECALL_PLOT_PRESET_ACU,
} from '../src/shared/defaults-json.js';
import {
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  isHybridAlgoRecallTagColumn_ACU,
} from '../src/shared/models/hybrid-algo-mode-model.ts';
import {
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
} from '../tests/fixtures/hybrid-algo-recall/benchmark-datasets.ts';
import type {
  ComparisonQueryCase_ACU,
  ComparisonQuerySuite_ACU,
} from '../tests/fixtures/hybrid-algo-recall/stress-queries.ts';
import {
  buildSimulatedWorldbookLore_ACU,
  type WorldbookDatasetKind_ACU,
  type WorldbookLoreBuildResult_ACU,
} from '../tests/fixtures/hybrid-algo-recall/worldbook-lore-fixture.ts';

// Node 原生 ESM 不补 .ts / index.ts；仅在加载这两个目录的传递依赖期间补齐。
async function loadBenchmarkModules_ACU() {
  const roots = ['../src/service/hybrid-algo-recall/', '../tests/fixtures/hybrid-algo-recall/']
    .map(path => new URL(path, import.meta.url).href);
  const hook = registerHooks({
    resolve(id, context, next) {
      if (id.startsWith('.') && !/\.\w+$/.test(id) && roots.some(root => context.parentURL?.startsWith(root))) {
        id += id.endsWith('/hybrid-algo-recall') ? '/index.ts' : '.ts';
      }
      return next(id, context);
    },
  });
  try {
    return await Promise.all([
      import('../src/service/hybrid-algo-recall/index.ts'),
      import('../tests/fixtures/hybrid-algo-recall/v3-tag-reprocessor.ts'),
      import('../tests/fixtures/hybrid-algo-recall/stress-queries.ts'),
    ]);
  } finally {
    hook.deregister();
  }
}

const [
  { clearConfidencePoolCache_ACU, clearScorerCorpusCache_ACU, extractTableCorpus_ACU, runHybridAlgoRecall_ACU },
  { buildV3ReprocessedDataset_ACU },
  { buildAllComparisonQueryCases_ACU },
] = await loadBenchmarkModules_ACU();

export { runHybridAlgoRecall_ACU };

export const DEFAULT_BENCHMARK_TOP_K_ACU = HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU;

// ============================================================================
// 类型定义
// ============================================================================

export type LlmChatRole_ACU = 'system' | 'user' | 'assistant';

export interface LlmChatMessage_ACU {
  role: LlmChatRole_ACU;
  content: string;
}

export type LlmRecallPromptTemplateKind_ACU = 'time_recall' | 'default_plot';

export type LlmRecallPromptTemplate_ACU =
  | LlmRecallPromptTemplateKind_ACU
  | string
  | readonly { role: string; content: string }[];

export interface LlmRecallQueryInput_ACU {
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  backgroundContext?: string;
  topK?: number;
}

export interface ChronicleCodeMapping_ACU {
  validCodes: string[];
  codeToRowId: Map<string, string>;
  rowIdToCode: Map<string, string>;
}

export interface LlmRecallInvokeRequest_ACU {
  queryId: string;
  dataset: string;
  messages: LlmChatMessage_ACU[];
  topK: number;
  validCodes: string[];
}

export interface LlmRecallInvokeResponse_ACU {
  content: string;
  latencyMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  model?: string;
}

export type LlmRecallInvoker_ACU = (
  request: LlmRecallInvokeRequest_ACU,
) => Promise<LlmRecallInvokeResponse_ACU>;

export type ComparisonEngineName_ACU = 'hybrid_algo' | 'legacy_sparse' | 'llm_recall';

export interface FormatChronicleIndexOptions_ACU {
  /** 是否附加「时间跨度」列；默认 false，严格对齐 chronicle.js 默认 extraIndexColumns: ['概览', '编码索引'] */
  includeTimeSpan?: boolean;
}

export interface EnginePerQueryOutcome_ACU {
  engine: ComparisonEngineName_ACU;
  rankedRowIds: string[];
  rankedCodes: string[];
  topKRowIds: string[];
  topKCodes: string[];
  hitAt5: boolean | null;
  hitAt10: boolean | null;
  hitAt20: boolean | null;
  hitAtK: boolean | null;
  firstHitRank: number | null;
  mrr: number | null;
  falsePositive: boolean | null;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  rawResponse?: string;
  error?: string;
}

export interface ComparisonPerQueryResult_ACU {
  id: string;
  suite: ComparisonQuerySuite_ACU;
  dataset: string;
  category: string;
  difficulty: string;
  description: string;
  currentInput: string;
  effectiveRecentTurns: HybridAlgoQueryTurn_ACU[];
  isChitchat: boolean;
  expectedRowIds: string[];
  expectedCodes: string[];
  rationale?: string;
  engines: {
    hybrid_algo: EnginePerQueryOutcome_ACU;
    legacy_sparse: EnginePerQueryOutcome_ACU;
    llm_recall?: EnginePerQueryOutcome_ACU;
  };
  diffTag: string;
  hasDifference: boolean;
  worldbookStats?: Omit<WorldbookLoreBuildResult_ACU, 'text' | 'dataset'>;
}

export interface LlmReferenceAgreementMetrics_ACU {
  engine: 'hybrid_algo' | 'legacy_sparse';
  evaluatedQueryCount: number;
  llmNonEmptyCount: number;
  llmEmptyCount: number;
  avgLlmCodeCount: number;
  avgOverlapCount: number;
  llmSetRecallAtK: number | null;
  llmTop5CoverageAt20: number | null;
  llmTop10CoverageAt20: number | null;
  llmTop1HitAt20: number | null;
  llmTop1HitAt5: number | null;
  jaccardAtK: number | null;
  emptyAgreementCount: number;
  emptyAgreementRate: number | null;
}

export interface WorldbookLoreBenchmarkSummary_ACU {
  enabled: boolean;
  targetTokens: number;
  avgEntryCount: number;
  avgConstantEntries: number;
  avgDynamicEntries: number;
  avgMatchedKeywordEntries: number;
  avgCharCount: number;
  avgEstimatedTokens: number;
  avgDynamicDiffRate: number;
  avgMeasuredPromptTokens: number;
  maxMeasuredPromptTokens: number;
}

export interface EngineGroupMetrics_ACU {
  engine: ComparisonEngineName_ACU;
  queryCount: number;
  positiveCount: number;
  hitsAt5: number;
  recallAt5: number | null;
  hitsAt10: number;
  recallAt10: number | null;
  hitsAt20: number;
  recallAt20: number | null;
  hitsAtK: number;
  recallAtK: number | null;
  mrr: number | null;
  chitchatCount: number;
  chitchatFalsePositives: number;
  chitchatFalsePositiveRate: number | null;
  avgLatencyMs: number;
  totalLatencyMs: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  avgTokensPerQuery: number;
  errorCount: number;
}

export interface ComparisonGroupSummary_ACU {
  groupKey: 'standard' | 'stress' | 'all';
  label: string;
  queryCount: number;
  positiveCount: number;
  chitchatCount: number;
  engines: {
    hybrid_algo: EngineGroupMetrics_ACU;
    legacy_sparse: EngineGroupMetrics_ACU;
    llm_recall?: EngineGroupMetrics_ACU;
  };
  llmReference?: {
    hybrid_algo: LlmReferenceAgreementMetrics_ACU;
    legacy_sparse: LlmReferenceAgreementMetrics_ACU;
  };
}

export interface StressCategorySummary_ACU {
  category: string;
  queryCount: number;
  hybridRecallAt5: number;
  hybridRecallAt10: number;
  hybridRecallAt20: number;
  hybridRecallAtK: number;
  hybridMrr: number;
  legacyRecallAt5: number;
  legacyRecallAt10: number;
  legacyRecallAt20: number;
  legacyRecallAtK: number;
  legacyMrr: number;
  llmRecallAt5?: number;
  llmRecallAt10?: number;
  llmRecallAt20?: number;
  llmRecallAtK?: number;
  llmMrr?: number;
}

export interface ComparisonBenchmarkOptions_ACU {
  datasets: Record<string, Record<string, any>>;
  queries: readonly ComparisonQueryCase_ACU[];
  llmInvoker?: LlmRecallInvoker_ACU | null;
  topK?: number;
  includeTimeSpanInIndex?: boolean;
  promptTemplate?: LlmRecallPromptTemplate_ACU;
  includeBackgroundContext?: boolean;
  llmModelLabel?: string;
  concurrency?: number;
  contextLimit?: number;
  llmMaxTokens?: number;
  llmTemperature?: number;
  worldbookLoreTokens?: number;
  checkpointPath?: string;
  onQueryComplete?: (
    completed: number,
    total: number,
    result: ComparisonPerQueryResult_ACU,
  ) => void;
}

export interface ComparisonBenchmarkReport_ACU {
  topK: number;
  llmEnabled: boolean;
  llmModelLabel: string;
  concurrency: number;
  contextLimit?: number;
  llmMaxTokens?: number;
  llmTemperature?: number;
  maxPromptTokens: number;
  worldbookLore?: WorldbookLoreBenchmarkSummary_ACU;
  groups: {
    standard: ComparisonGroupSummary_ACU;
    stress: ComparisonGroupSummary_ACU;
    all: ComparisonGroupSummary_ACU;
  };
  stressByCategory: StressCategorySummary_ACU[];
  perQueryResults: ComparisonPerQueryResult_ACU[];
  diffEntries: ComparisonPerQueryResult_ACU[];
  markdownReport: string;
}

export interface OpenAiBenchmarkEnvConfig_ACU {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  maxTokens?: number;
  contextLimit?: number;
  concurrency: number;
  limit?: number;
  reportOutPath?: string;
  worldbookLoreTokens?: number;
  checkpointPath?: string;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

interface RuntimeProcessLike_ACU {
  env?: Record<string, string | undefined>;
  argv?: string[];
  exitCode?: number;
}

function getRuntimeProcess_ACU(): RuntimeProcessLike_ACU | undefined {
  return (globalThis as { process?: RuntimeProcessLike_ACU }).process;
}

// ============================================================================
// 1. $5 纪要索引格式化（严格隐藏召回标签列）与编码映射
// ============================================================================

/**
 * 提取纪要表的有效编码集合以及 code <-> rowId 双向映射。
 */
export function extractChronicleCodeMapping_ACU(
  tableData: Record<string, any>,
): ChronicleCodeMapping_ACU {
  const corpus = extractTableCorpus_ACU(tableData);
  const validCodes: string[] = [];
  const codeToRowId = new Map<string, string>();
  const rowIdToCode = new Map<string, string>();

  for (const row of corpus.rows) {
    const code = (row.indexCode || row.rowId || '').trim();
    if (!code) continue;
    if (!codeToRowId.has(code)) {
      validCodes.push(code);
      codeToRowId.set(code, row.rowId);
    }
    if (row.rowId && !rowIdToCode.has(row.rowId)) {
      rowIdToCode.set(row.rowId, code);
    }
  }

  return { validCodes, codeToRowId, rowIdToCode };
}

function sanitizeMarkdownTableCell_ACU(value: string): string {
  return value.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
}

function buildMarkdownTable_ACU(headers: readonly string[], rows: readonly string[][]): string {
  const lines: string[] = [
    `| ${headers.join(' | ')} |`,
    `|${headers.map(() => '---').join('|')}|`,
  ];
  for (const row of rows) {
    const cells = headers.map((_, idx) => sanitizeMarkdownTableCell_ACU(row[idx] ?? ''));
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

/**
 * 严格对齐项目真实世界书「纪要索引」条目（`TavernDB-ACU-CustomExport-纪要索引`）：
 * - 对应 `src/shared/table-defaults/chronicle.js` 的 `extraIndexEntryName: "纪要索引"`、
 *   `extraIndexColumns: ["概览", "编码索引"]`、`extraIndexInjectionTemplate: "<已发生的事件概览>\n$1\n</已发生的事件概览>"`
 * - 与 `src/service/worldbook/injection-engine-custom.ts` 的 `buildMarkdownTableFromRows_ACU` + `buildExtraIndexEntryBlock_ACU` 渲染结果一致
 * - 默认仅提供「概览 + 编码索引」两列（可选 `includeTimeSpan: true` 时附加「时间跨度」列）
 * - 绝不泄露 300 字纪要正文、重要对话、地点列或 `召回标签` / `召回锚点` / `recall_tags` 列，确保真实 LLM 召回评测口径零作弊
 */
export function formatChronicleIndexForLlmRecall_ACU(
  tableData: Record<string, any>,
  options?: FormatChronicleIndexOptions_ACU,
): string {
  if (!tableData || typeof tableData !== 'object') {
    return '纪要索引：未获取到表格数据。';
  }

  const includeTimeSpan = options?.includeTimeSpan === true;
  const headers = includeTimeSpan ? ['时间跨度', '概览', '编码索引'] : ['概览', '编码索引'];
  const corpus = extractTableCorpus_ACU(tableData);

  const tableRows: string[][] = [];
  for (const row of corpus.rows) {
    const summary = row.summary.trim();
    const indexCode = (row.indexCode || row.rowId || '').trim();
    const timeSpan = row.timeSpan.trim();
    if (!summary && !indexCode) continue;
    if (includeTimeSpan) {
      tableRows.push([timeSpan, summary, indexCode]);
    } else {
      tableRows.push([summary, indexCode]);
    }
  }

  const markdownTable = buildMarkdownTable_ACU(headers, tableRows);
  return `<已发生的事件概览>\n${markdownTable}\n</已发生的事件概览>\n`;
}

/**
 * 格式化非纪要参考表（角色/地点/势力/物品表）作为 `<背景设定>` (`$1`)，
 * 使 LLM 与混合算法享有同等的实体别名与基础设定可见性，同时仍严格排除纪要表及任何召回标签列。
 */
export function formatBackgroundSheetsForLlmRecall_ACU(
  tableData: Record<string, any>,
): string {
  if (!tableData || typeof tableData !== 'object') return '';
  const corpus = extractTableCorpus_ACU(tableData);
  const blocks: string[] = [];

  for (const [sheetKey, sheet] of Object.entries(tableData)) {
    if (sheetKey === corpus.chronicleSheetKey) continue;
    if (!sheet || typeof sheet !== 'object' || !Array.isArray(sheet.content) || sheet.content.length <= 1) {
      continue;
    }
    const sheetName = String(sheet.name || '').trim();
    if (!sheetName || sheetName === '纪要表' || sheetName === '总结表' || sheetName === '总体大纲') {
      continue;
    }

    const headerRow = Array.isArray(sheet.content[0]) ? sheet.content[0] : [];
    const visibleIndices: number[] = [];
    const visibleHeaders: string[] = [];
    for (let c = 1; c < headerRow.length; c += 1) {
      const h = String(headerRow[c] ?? '').trim();
      if (!h || isHybridAlgoRecallTagColumn_ACU(h)) continue;
      visibleIndices.push(c);
      visibleHeaders.push(h);
    }
    if (visibleIndices.length === 0) continue;

    const sheetLines: string[] = [`## 表格: ${sheetName}`];
    for (let r = 1; r < sheet.content.length; r += 1) {
      const row = sheet.content[r];
      if (!Array.isArray(row)) continue;
      const cells: string[] = [];
      for (let i = 0; i < visibleIndices.length; i += 1) {
        const val = String(row[visibleIndices[i]] ?? '').trim();
        if (val) {
          cells.push(`${visibleHeaders[i]}: ${val}`);
        }
      }
      if (cells.length > 0) {
        sheetLines.push(`- ${cells.join(' | ')}`);
      }
    }
    if (sheetLines.length > 1) {
      blocks.push(sheetLines.join('\n'));
    }
  }

  return blocks.join('\n\n');
}

// ============================================================================
// 2. 复用项目真实 llm 模式记忆召回提示词拼装
// ============================================================================

function normalizePlotRole_ACU(role: string | undefined | null): LlmChatRole_ACU {
  const upper = String(role || '').trim().toUpperCase();
  if (upper === 'SYSTEM') return 'system';
  if (upper === 'AI' || upper === 'ASSISTANT') return 'assistant';
  return 'user';
}

function formatRecentTurnsForPlot_ACU(recentTurns?: HybridAlgoQueryTurn_ACU[]): string {
  if (!Array.isArray(recentTurns) || recentTurns.length === 0) {
    return '（无前文对话）';
  }
  const lines = recentTurns
    .map((turn) => {
      const text = String(turn?.text || '').trim();
      if (!text) return '';
      const role = String(turn?.role || 'assistant').trim() || 'assistant';
      return `${role}：“${text}”`;
    })
    .filter(Boolean);
  if (lines.length === 0) return '（无前文对话）';
  return `以下是前文的故事发展，给你用作参考：\n${lines.join('\n')}`;
}

function buildBenchmarkRecallOutputConstraint_ACU(topK: number): string {
  return [
    '',
    '==========================================',
    'BENCHMARK OUTPUT ALIGNMENT (STRICT)',
    '==========================================',
    '- Base your recall judgment strictly on the provided 纪要索引目录（概览 + 编码索引，位于 <已发生的事件概览> 中）and conversation context.',
    `- Only select codes that actually appear in the 纪要索引目录 above (e.g. AM0001 / FM0001). Never invent codes.`,
    `- Rank the selected codes from MOST relevant to LEAST relevant (select at most ${topK} codes).`,
    '- Evaluate substantive relevance via [REAL LINK] / [WEAK LINK] (因果链、人物关系、共同经历、物品线索、矛盾挑战、情感主题、隐喻暗指、多线索关联).',
    '- CRITICAL CHITCHAT GATE: If <user_input> / <用户本轮输入> is pure chitchat, casual greeting, acknowledgement, or weather small talk with NO substantive link to any chronicle entry, DO NOT pad with fallback entries — output exactly:',
    '<recall>',
    'NONE',
    '</recall>',
    '- Otherwise output the ranked codes inside the final <recall>...</recall> block (one code per line or comma-separated, most relevant first).',
  ].join('\n');
}

function resolveBasePromptSegments_ACU(
  promptTemplate?: LlmRecallPromptTemplate_ACU,
): { segments: { role: string; content: string }[]; isBuiltin: boolean } {
  if (Array.isArray(promptTemplate) && promptTemplate.length > 0) {
    return {
      segments: promptTemplate.map((s) => ({
        role: String(s.role || 'user'),
        content: String(s.content || ''),
      })),
      isBuiltin: false,
    };
  }

  if (typeof promptTemplate === 'string' && promptTemplate !== 'time_recall' && promptTemplate !== 'default_plot') {
    return {
      segments: [
        {
          role: 'system',
          content: '你是记忆索引召回助手。请仅基于提供的纪要索引($5)与前文剧情($7)，找出与用户输入($8)最相关的纪要编码。',
        },
        {
          role: 'user',
          content: promptTemplate,
        },
      ],
      isBuiltin: false,
    };
  }

  if (promptTemplate === 'default_plot') {
    const group = (DEFAULT_PLOT_PROMPT_GROUP_ACU as { role: string; content: string }[]) || [];
    return {
      segments: group.map((s) => ({ role: s.role, content: s.content })),
      isBuiltin: true,
    };
  }

  const timeRecallGroup =
    (DEFAULT_TIME_RECALL_PLOT_PRESET_ACU?.plotTasks?.[0]?.promptGroup as {
      role: string;
      content: string;
    }[]) || [];
  return {
    segments: timeRecallGroup.map((s) => ({ role: s.role, content: s.content })),
    isBuiltin: true,
  };
}

function unwrapOverviewTagIfPresent_ACU(text: string): string {
  const trimmed = text.trim();
  const openTag = '<已发生的事件概览>';
  const closeTag = '</已发生的事件概览>';
  if (trimmed.startsWith(openTag) && trimmed.endsWith(closeTag)) {
    return trimmed.slice(openTag.length, trimmed.length - closeTag.length).trim();
  }
  return trimmed;
}

function applyPlotPlaceholders_ACU(
  templateText: string,
  replacements: Record<string, string>,
): string {
  let out = templateText;
  // 若模板自身已将 $5 包裹在 <已发生的事件概览>\n$5\n</已发生的事件概览> 中，避免与世界书纪要索引条目产生双层重复标签
  if (
    out.includes('<已发生的事件概览>\n$5\n</已发生的事件概览>') &&
    typeof replacements.$5 === 'string' &&
    replacements.$5.trim().startsWith('<已发生的事件概览>')
  ) {
    out = out
      .split('<已发生的事件概览>\n$5\n</已发生的事件概览>')
      .join(`<已发生的事件概览>\n${unwrapOverviewTagIfPresent_ACU(replacements.$5)}\n</已发生的事件概览>`);
  }
  for (const [token, value] of Object.entries(replacements)) {
    if (!out.includes(token)) continue;
    out = out.split(token).join(value);
  }
  return out;
}

/**
 * 复用项目 `llm` 模式真实记忆召回提示词结构，组装标准 OpenAI Chat Completions 消息数组。
 * - 默认复用 `DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.plotTasks[0].promptGroup`（时间召回任务模板）
 * - 支持传入 `'default_plot'` 复用 `DEFAULT_PLOT_PROMPT_GROUP_ACU`，或自定义模板字符串/消息组
 * - 注入 `$5`（真实世界书纪要索引目录：概览 + 编码索引）、`$7`（前文对话）、`$8`（本轮输入）、`$1`（背景设定）、`{zhaohui}`（召回上限，默认 20）
 * - 明确约束按相关度降序输出最多 topK（默认 20）条命中编码，无相关（如纯闲聊）时在 `<recall>` 中输出 `NONE`
 */
export function buildLlmRecallMessages_ACU(
  query: string | LlmRecallQueryInput_ACU,
  chronicleIndexText: string,
  promptTemplate?: LlmRecallPromptTemplate_ACU,
): LlmChatMessage_ACU[] {
  const normalizedQuery: LlmRecallQueryInput_ACU =
    typeof query === 'string' ? { currentInput: query } : query;
  const topK = Math.max(
    1,
    Math.floor(Number(normalizedQuery.topK) || DEFAULT_BENCHMARK_TOP_K_ACU),
  );

  const userInputWithHint = normalizedQuery.locationHint?.trim()
    ? `${normalizedQuery.currentInput.trim()}\n[当前地点线索: ${normalizedQuery.locationHint.trim()}]`
    : normalizedQuery.currentInput.trim();

  const replacements: Record<string, string> = {
    '{zhaohui}': String(topK),
    zhaohui: String(topK),
    '$5': chronicleIndexText,
    '$7': formatRecentTurnsForPlot_ACU(normalizedQuery.recentTurns),
    '$8': userInputWithHint,
    '$1': normalizedQuery.backgroundContext?.trim() || '',
    '$U': '',
    '$C': '',
  };

  const { segments, isBuiltin } = resolveBasePromptSegments_ACU(promptTemplate);
  const messages: LlmChatMessage_ACU[] = segments
    .map((seg) => ({
      role: normalizePlotRole_ACU(seg.role),
      content: applyPlotPlaceholders_ACU(seg.content, replacements).trim(),
    }))
    .filter((msg) => msg.content.length > 0);

  const constraintBlock = buildBenchmarkRecallOutputConstraint_ACU(topK);

  if (isBuiltin && messages.length > 0) {
    // 注入到最后一个非 prefill 的 user 指令段（或末尾 user 段），保持项目原生多段结构
    let targetIdx = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user' && (messages[i].content.includes('<task_rules>') || messages[i].content.includes('HARD GATE'))) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx >= 0) {
      messages[targetIdx] = {
        ...messages[targetIdx],
        content: `${messages[targetIdx].content}\n${constraintBlock}`,
      };
    } else {
      messages.push({ role: 'user', content: constraintBlock.trim() });
    }
  } else if (!isBuiltin) {
    const hasCustomConstraint = messages.some(
      (m) => m.content.includes('NONE') && m.content.includes('<recall>'),
    );
    if (!hasCustomConstraint) {
      messages.push({ role: 'user', content: constraintBlock.trim() });
    }
  }

  return messages;
}

// ============================================================================
// 3. 容错解析 LLM 返回的纪要编码（去重保序 + 过滤幻觉）
// ============================================================================

function extractLastXmlTagBlock_ACU(text: string, tagName: string): string | null {
  if (!text || !tagName) return null;
  const lower = text.toLowerCase();
  const openTag = `<${tagName.toLowerCase()}>`;
  const closeTag = `</${tagName.toLowerCase()}>`;
  const closeIdx = lower.lastIndexOf(closeTag);
  if (closeIdx === -1) return null;
  const openIdx = lower.lastIndexOf(openTag, closeIdx);
  if (openIdx === -1) return null;
  return text.slice(openIdx + openTag.length, closeIdx);
}

function stripNonAnswerBlocks_ACU(text: string): string {
  return text
    .replace(/<all_am>[\s\S]*?<\/all_am>/gi, ' ')
    .replace(/<self_check>[\s\S]*?<\/self_check>/gi, ' ')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, ' ')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, ' ')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, ' ')
    .replace(/<supplement>[\s\S]*?<\/supplement>/gi, ' ');
}

function isExplicitNoneResponse_ACU(text: string): boolean {
  const cleaned = text
    .replace(/^[#*\-\s]+/gm, '')
    .replace(/[`"'()（）[\]{}:：。，,\s]/g, '')
    .trim()
    .toUpperCase();
  return (
    cleaned === '' ||
    cleaned === 'NONE' ||
    cleaned === 'NULL' ||
    cleaned === 'N/A' ||
    cleaned === '无' ||
    cleaned === '无相关' ||
    cleaned === '无相关记忆' ||
    cleaned === '无命中' ||
    cleaned === '暂无'
  );
}

/**
 * 容错解析 LLM 响应文本中的纪要编码：
 * 1. 优先提取最后一个 `<recall>...</recall>` 块（对齐 plot-tag-utils.ts 的 extractLastTagContent_ACU，避免被 `<all_am>` / `<thought>` 污染）；
 * 2. 若缺少 `<recall>` 标签，先剥离 `<all_am>` / `<thought>` / `<self_check>` / `<supplement>`，优先取 `<match>` 块再回退全文；
 * 3. 若块内明确为 `NONE` / `无` 且无合法编码，返回空数组；
 * 4. 大小写不敏感匹配 `validCodes` 内的合法编码，还原规范大小写，去重保序并彻底过滤幻觉编码。
 */
export function parseLlmRecallCodes_ACU(
  responseText: string,
  validCodes: Iterable<string>,
): string[] {
  if (!responseText || typeof responseText !== 'string') return [];

  const canonicalByUpper = new Map<string, string>();
  for (const raw of validCodes) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const upper = trimmed.toUpperCase();
    if (!canonicalByUpper.has(upper)) {
      canonicalByUpper.set(upper, trimmed);
    }
  }
  if (canonicalByUpper.size === 0) return [];

  const recallBlock = extractLastXmlTagBlock_ACU(responseText, 'recall');
  let targetText: string;
  if (recallBlock !== null) {
    targetText = recallBlock;
  } else {
    const stripped = stripNonAnswerBlocks_ACU(responseText);
    const matchBlock = extractLastXmlTagBlock_ACU(stripped, 'match');
    targetText = matchBlock !== null ? matchBlock : stripped;
  }

  if (isExplicitNoneResponse_ACU(targetText)) {
    return [];
  }

  const seen = new Set<string>();
  const ordered: string[] = [];

  // 扫描所有可能的编码 token（字母/数字/下划线/连字符组合），使用边界隔离避免 AM0001 误命中 AM00010
  const tokenPattern = /[A-Za-z0-9][A-Za-z0-9_-]*/g;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(targetText)) !== null) {
    const upper = match[0].toUpperCase();
    const canonical = canonicalByUpper.get(upper);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    ordered.push(canonical);
  }

  return ordered;
}

// ============================================================================
// 3.5 统一「酒馆正文 + 用户输入」确定性上下文补全（公平无泄题、零实体/概念污染）
// ============================================================================

export const TAVERN_RP_FALLBACK_PASSAGES_ACU: Record<'wasteland' | 'fantasy', readonly string[]> = {
  wasteland: [
    '黄昏的风卷着细沙掠过低矮的铁皮棚檐，发出断续而沉闷的呼啸。屋里只点着一盏昏黄的煤油小灯，灯芯在玻璃罩内微微晃动，将斑驳墙面拉出长短不一的斜影。桌角放着两只磕掉瓷边的搪瓷杯，杯壁还残留着些许温热，空气中混着尘土与旧帆布的气味。窗外天色彻底沉进灰紫色的暮霭，远处荒原空旷寂静，偶有碎砾滚落坡底。你身旁的人收回望向窗外的视线，慢条斯理地摩挲着手里的粗布袖口，神色平静地等着你开口。',
    '午后的阳光穿过塑料布搭成的顶棚，在夯土屋地上投下一层淡白的光晕。角落里的旧风扇早已停转，只有屋外一阵紧似一阵的旱风吹得帆布帘子啪啪作响。木凳边摆着一只擦得发亮的铁皮壶，壶盖微微颤动，散出几缕白蒙蒙的热气。四周难得安静下来，连平日里最爱在院墙边打转的野雀都躲进了阴凉处歇脚。对面那人靠在斑驳的椅背上稍作喘息，随手掸去肩头沾上的灰尘，抬眼看向你，似乎正等着听你接下来的话。',
    '夜色降临得比往常更早，厚重的云层遮住了大半边星空，只漏出几缕惨淡的月色洒在碎石空地上。屋内的炉火已经拨成暗红的炭块，噼啪轻响间驱散了荒野深夜渗进门缝的寒意。长条桌面上摊着几张卷边的旧纸，边角压着半块磨圆的鹅卵石，以免被穿堂风掀翻。屋里没有人催促，只有炭火安静燃烧的微弱声响填满空隙。坐在灯影边缘的人轻轻呼出一口气，将双手拢在暖意附近，侧过头认真望向你，静候你的回应。',
    '清晨的薄雾贴着荒草地缓缓散开，露水打湿了院门外歪斜的路标，在初升的日光里泛出微弱亮意。棚屋里的空气还带着昨夜残留的微凉，几缕淡烟从灶台烟囱笔直升向灰蓝色的天际。简陋的木架上整整齐齐叠着洗褪色的旧外套，风从半掩的木窗吹进来，拂得窗帘轻轻摆动。趁着白日里的喧嚣尚未涌起，屋里这片刻清静显得格外难得。你面前的人顺手理了理袖口，放缓呼吸在长凳上坐稳，目光温和地落回你身上。',
    '日头偏西时分，斜照的余晖从狭窄的透气窗格透进屋角，把空中缓慢浮沉的细尘照得清晰可见。墙边靠着几根磨得发亮的木扁担，斑驳的水泥地上放着一只补过锡底的铝盆。屋外偶有风沙拂过晒衣绳，带起轻微的吱呀声，很快又重归寂寥。桌上的白开水已经凉透，水面映着天花板剥落的灰影。坐在对面那人轻轻敲了两下粗糙桌面，收起方才走神的神色，平静地望过来等你接话。',
    '正午的酷热让整片院落都陷入昏沉，连檐下挂着的风干草束也一动不动地垂着。半地穴小屋里倒还算阴凉，泥坯墙隔住了外面刺目的白光，只留门帘缝隙漏进一道细长亮线。木箱充当的矮几上摆着半块切开的旧肥皂和一块折好的粗纱巾，井然有序。四周听不见任何杂音，只有远处不知名的虫鸣断断续续传来。你身侧的人慢慢喝完杯底最后一口温水，放下杯子转过脸，安静候着你的下文。',
    '入秋后的头一场冷风吹得窗纸鼓鼓作响，屋里提前生起了小铁炉，松柴燃烧的轻微爆裂声让狭小空间多了几分暖意。墙角堆着几只洗净晾干的旧麻袋，铁钩上挂着两盏擦净玻璃罩的马灯。窗外灰蒙蒙的云层压得很低，远山轮廓隐在苍白的天色里显得格外遥远。屋里此刻只有你们两人，气氛沉静而松弛。坐在火边的人用火钳轻轻拨拢灰烬，抬起头投来专注而耐心的眼神。',
    '雨停后的清晨格外清爽，屋檐滴落的水珠敲在门口空铁桶上，发出清脆而富有节奏的叮咚声。泥土被雨水润湿后泛出深褐色，空气中浮动着潮湿碎草与淡木烟的气息。木桌擦拭得干干净净，一旁的小铁盒里整齐码着几枚磨圆的纽扣和粗棉线。趁着地面还未晒干、众人暂未出门的间隙，棚屋里难得一片从容。对面那人将双肘搭在膝头微微前倾，神情平和，示意你可以慢慢说下去。',
    '深冬的午后没有多少暖意，淡薄的日影贴着砖墙缓缓挪动，把木门上的旧木纹照得清清楚楚。屋内角落的炭盆散着稳稳的暗红微光，铝壶里刚烧滚的热水正冒着细细的白雾。窗台上放着一只盛满干沙的旧铁罐，罐口插着几支风干的野芦苇，为灰暗屋舍添了几分景致。屋里安安静静，谁也没有急着打破沉默。你对面的人把烤暖的双手交叠在桌上，微微颔首，等着听你的想法。',
    '暮春的晚风比平日柔和许多，吹过院外低矮的沙棘丛，送来一阵淡淡的干草气息。棚屋门口挂着一盏亮度不高的旧吊灯，光晕刚好笼罩住木桌和两张拼凑起来的折叠椅。桌上摆着两只粗糙陶碗，旁边放着一只叠得方方正正的帆布小包。远处天边还留着一抹橘红晚霞，很快便被渐浓的夜色一点点吞没。坐在你对侧的人放缓了呼吸，神态自若地靠在椅背上，静静聆听着你的下一句。',
    '闷热的傍晚终于迎来一阵凉爽穿堂风，帆布门帘被吹得高高扬起，又缓缓落下。屋内摆设简单，靠墙一排钉牢的木板架上放着几个空玻璃瓶与卷起的旧报纸，桌角点着半截矮胖的白色石蜡烛。烛光在微风里轻轻摇曳，映得人眉眼也柔和了许多。屋外院子里早已散去人影，只剩下风掠过铁皮屋顶的低沉回响。你身旁的人收回整理衣领的手，目光沉静而坦然，候着你继续往下谈。',
    '初夏的晨光来得极早，淡金色的光线沿着矮窗台漫进屋里，把磨旧的方凳边缘勾出一道亮边。墙角的小泥灶早已熄火，只余微温，空气中留着一点刚焙过的淡焦香气。桌面上空荡荡的，唯有一只磨损发白的旧搪瓷盘扣在角落里。窗外几只灰雀停在木桩上短促啾鸣两声，旋即振翅飞向远方空阔的天空。对面那人顺手把垂落的衣袖挽起一折，神色轻松而认真，静静等着你开口。',
  ],
  fantasy: [
    '细雨悄无声息地敲打着高挑的拱形玻璃窗，水痕沿着铅条窗格蜿蜒滑落，将窗外朦胧的街灯揉成一片温暖的昏黄。客厅壁炉里的松木烧得正旺，淡雅的树脂香气混合着红茶的微苦在室内缓缓弥漫。长绒地毯吸收了所有脚步声，只有墙角那座老式摆钟一板一眼地滴答走动，提醒着夜色已深。坐在扶手椅里的人轻轻放下描金瓷杯，瓷底与托盘相碰发出一声清脆轻响，随后抬起眼帘静静凝视着你，等待着你继续往下说。',
    '午后的斜阳穿过庭院里的常青藤架，将细碎的金色光斑洒在青石回廊上。微风拂过修剪整齐的灌木丛，带来一阵清淡的草叶气息，几片落瓣打着旋儿滑过石阶，最终停在喷泉干涸的边缘。廊下的藤椅旁摆着一只雕花铜盘，茶壶里的琥珀色茶汤正冒着细细的袅袅轻烟。四下静谧安详，唯有远处檐角风铃偶尔发出一两声清越脆响。你身侧的人指尖轻叩桌面，神情沉静而专注，微微倾身过来，准备聆听你的想法。',
    '暮色四合之际，长廊两侧的黄铜壁灯依次亮起，暖橘色的烛影在深色胡桃木护墙板上轻轻摇曳。厚重的天鹅绒帷幔半掩着露台，将晚风里微凉的湿意挡在屋外，只留下一室沉稳而柔和的静谧。橡木圆桌上铺着素雅的亚麻桌布，几支未燃尽的蜂蜡高烛静静立在银色烛台中央，火苗随气流微微倾斜。此刻四周并无旁人打扰，对面的人合上手中那册空白笔记本，眉眼舒展地望向你，礼貌而耐心地候着你开口。',
    '晨光沿着石砌露台缓缓漫进书房，照亮空气里细微浮动的尘埃，连书架顶层陈旧的皮面烫金纹路也镀上了一层柔和浅金。窗外海风轻缓地穿过花园树冠，枝叶沙沙作响，夹杂着远处集市尚未喧闹起来的零星人声。雕花木案边放着一盏刚沏好的花草茶，清润的热气在微凉晨风中迅速消散。在这段难得的宁静晨光里，坐在窗畔软椅中的人缓缓收回眺望天际的目光，唇角带着一抹淡然浅笑，安静等着你的下一句话。',
    '初秋的薄雾笼罩着青瓦屋脊，客厅高窗外隐约可见几只白鸥盘旋掠过灰蓝天空。室内燃着细小的白桦木块，暖意恰到好处地驱散了海滨早间特有的潮冷。红木茶几上并排摆着两只素白骨瓷碟，一旁银质糖钳擦拭得光可鉴人，空气里飘着淡淡的柑橘与烘焙面香。摆钟刚敲过清越的半点音，屋内随即回归安宁。坐在软垫沙发对面的人轻拢了一下袖口，神色温和沉着，专注地等待着你的回应。',
    '傍晚的云霞把石拱长窗染上一层温柔的绯金色，光线斜斜落在拼花木地板上，拉出修长而规整的格影。房间一角立着一架久未掀盖的老式木质立琴，琴顶摆着一只插有几支干薰衣草的青釉细颈瓶。窗外街道渐渐安静下来，偶有马车铁轮滚过远巷的轻响随之消散。茶杯里的红茶尚有余温，气氛松弛得宜。你面前的人微微偏过头，将双手轻搭在扶手上，眼神清朗地示意你继续说下去。',
    '深夜的骤雨刚歇，檐口残水沿着铜质落水管发出低缓而均匀的流声，让整间偏厅显得格外幽静。桌心那盏绿釉玻璃罩台灯洒下一圈柔和暖光，照亮摊开的素白信笺与一旁静止不动的黄铜镇纸。厚实的织花窗帘严实拉拢，隔绝了外头湿冷夜风，室内只留一丝清淡的雪松木香。坐在灯影边缘的人轻轻呼出一口气，神情泰然自若，抬眼望向你，静静候着你的下文。',
    '春日晴朗的上午，敞开的百叶木窗迎进一阵夹带微咸水汽的暖风，白色薄纱帘随之轻轻鼓起又落回窗框。圆桌中央摆着一只装满清水的透明玻璃碗，水面浮着两片刚摘下的鲜绿薄荷叶。廊外花圃传来园丁修剪枝条的轻微咔嚓声，更衬出屋内的安闲与惬意。对面那人将摊开的手掌轻轻覆在膝上，神态从容不迫，含笑凝望过来等你开口。',
    '冬日阴沉的午后天色暗得很快，侍者早已提前替厅内点上三支长柄蜂蜡烛，温暖昏黄的光晕在镜框边缘流转。深色羊毛毯铺在壁炉前的石砖上，木炭偶尔爆出一两点微弱火星，发出细碎悦耳的轻响。小几上那只陶制咖啡壶仍散着温润的焦苦香气，两只杯子静静挨在托盘一角。此刻满室静谧无声，坐在高背椅中的人舒缓地靠回软垫，目光温和而认真地落在你身上。',
    '微凉的清风顺着半开的拱门拂过回廊，墙面悬着的风景油画在柔光下显出温润厚重的色泽。长条木案上整整齐齐码着几方未拆封的白色亚麻手帕和一只圆润的玻璃沙漏，细沙早已尽数落入底部。远方港湾隐约传来一声低沉悠长的轮船汽笛，随后便彻底归于沉寂。你身旁的人收回望向庭院碎石小径的视线，微微颔首，神色宁定地等待你的下一句。',
    '盛夏的午后骄阳炽烈，半掩的深绿木百叶挡住了大部分刺眼光线，只在凉爽的石砖地面切出一道道明亮细条。高挑的石膏天花板下安静得能听见冰块在玻璃杯里轻碰杯壁的清脆微响，空气中飘着一丝清爽的柠檬清香。书柜与长椅都擦拭得纤尘不染，透着老宅特有的妥帖与整洁。对面那人轻轻转动指尖的素银戒环，姿态闲适而专注，静候着你的想法。',
    '临近黄昏的海风带起几片落叶拍在窗棂上，很快又滑向安静的庭院草坪。书房内只亮着一盏低矮的黄铜油灯，灯影温柔地铺满深褐桌面，映出几册素面皮装空本的柔和轮廓。角落里的落地座钟慢条斯理地走着，每一次滴答都像在替这间安静屋舍丈量安稳时光。坐在对侧扶手椅里的人微微放缓语调前的呼吸，眉目舒展，耐心等着你把话说下去。',
  ],
};

function hashDeterministicIndex_ACU(seed: string, modulo: number): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0) % Math.max(1, modulo);
}

/**
 * 为尚未包含酒馆助手正文楼层的评测题生成确定性的沉浸式场景 RP 正文段落（约 175~190 字）：
 * - 按数据集（废土/奇幻）与题号稳定选取氛围描写；
 * - 严禁泄露任何目标纪要编码、目标事件答案、角色/地点实体或基础概念词，确保三路对比绝对公平。
 */
export function buildTavernStoryPassage_ACU(
  tc: Pick<ComparisonQueryCase_ACU, 'id' | 'dataset'>,
): string {
  const pool =
    tc.dataset === 'fantasy'
      ? TAVERN_RP_FALLBACK_PASSAGES_ACU.fantasy
      : TAVERN_RP_FALLBACK_PASSAGES_ACU.wasteland;
  const idx = hashDeterministicIndex_ACU(`${tc.dataset}:${tc.id}`, pool.length);
  return pool[idx];
}

/**
 * 确保 120 题中每一题都具备「上一轮酒馆助手正文（role: 'assistant'）+ 用户输入」同口径输入：
 * - 若题目已有非空 assistant 楼层，原样保留全部 recentTurns；
 * - 若题目缺少 assistant 楼层，追加确定性的零泄题场景 RP 正文作为 assistant 楼层。
 */
export function ensureTavernStoryContextForQuery_ACU(
  tc: Pick<ComparisonQueryCase_ACU, 'id' | 'dataset' | 'recentTurns'>,
): HybridAlgoQueryTurn_ACU[] {
  const existing = (Array.isArray(tc.recentTurns) ? tc.recentTurns : [])
    .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0)
    .map((turn) => ({
      role: turn.role,
      text: turn.text.trim(),
    }));

  const hasAssistantTurn = existing.some(
    (turn) => String(turn.role || '').trim().toLowerCase() === 'assistant',
  );
  if (hasAssistantTurn) {
    return existing;
  }

  return [
    ...existing,
    {
      role: 'assistant',
      text: buildTavernStoryPassage_ACU(tc),
    },
  ];
}

/**
 * 为旧稀疏 BM25 引擎构建与 `hybrid_algo` / `llm_recall` 同口径的「酒馆正文（近 2 轮）+ 用户输入」合并查询文本。
 */
export function buildLegacySparseQueryText_ACU(
  currentInput: string,
  recentTurns: readonly HybridAlgoQueryTurn_ACU[],
): string {
  const parts = recentTurns
    .slice(-2)
    .map((t) => String(t?.text || '').trim())
    .filter(Boolean);
  const trimmedInput = String(currentInput || '').trim();
  if (trimmedInput) {
    parts.push(trimmedInput);
  }
  return parts.join('\n');
}

// ============================================================================
// 4. OpenAI 兼容接口调用器（环境变量读取 + 并发重试 + 耗时与 Token 统计）
// ============================================================================

function parseOptionalPositiveInt_ACU(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.floor(num);
}

function parseOptionalNonNegativeInt_ACU(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.floor(num);
}

export interface CheckpointReplayBenchmarkEnvConfig_ACU {
  checkpointPath: string;
  modelLabel?: string;
  limit?: number;
  reportOutPath?: string;
  worldbookLoreTokens?: number;
}

export function resolveReplayCheckpointConfigFromEnv_ACU(
  env?: Record<string, string | undefined>,
): CheckpointReplayBenchmarkEnvConfig_ACU | null {
  const sourceEnv = env ?? getRuntimeProcess_ACU()?.env ?? {};
  const replayDirectPath = String(sourceEnv.ACU_LLM_BENCHMARK_REPLAY_CHECKPOINT || '').trim();
  const replayOnlyFlag = String(sourceEnv.ACU_LLM_BENCHMARK_REPLAY_ONLY || '')
    .trim()
    .toLowerCase();
  const isReplayOnly =
    replayOnlyFlag === '1' || replayOnlyFlag === 'true' || replayOnlyFlag === 'yes';
  const fallbackCheckpointPath = isReplayOnly
    ? String(sourceEnv.ACU_LLM_BENCHMARK_CHECKPOINT || '').trim()
    : '';

  const checkpointPath = replayDirectPath || fallbackCheckpointPath;
  if (!checkpointPath) {
    return null;
  }

  const modelLabel = String(sourceEnv.ACU_LLM_BENCHMARK_MODEL || '').trim() || undefined;
  const limit = parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_LIMIT);
  const reportOutRaw = String(sourceEnv.ACU_LLM_BENCHMARK_OUT || '').trim();
  const reportOutPath = reportOutRaw || undefined;
  const worldbookLoreTokens = parseOptionalNonNegativeInt_ACU(
    sourceEnv.ACU_LLM_BENCHMARK_WORLDBOOK_TOKENS,
  );

  return {
    checkpointPath,
    ...(modelLabel !== undefined ? { modelLabel } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(reportOutPath !== undefined ? { reportOutPath } : {}),
    ...(worldbookLoreTokens !== undefined ? { worldbookLoreTokens } : {}),
  };
}

export function resolveOpenAiBenchmarkConfigFromEnv_ACU(
  env?: Record<string, string | undefined>,
): OpenAiBenchmarkEnvConfig_ACU | null {
  const sourceEnv = env ?? getRuntimeProcess_ACU()?.env ?? {};
  const baseUrl = String(sourceEnv.ACU_LLM_BENCHMARK_BASE_URL || '').trim();
  const apiKey = String(sourceEnv.ACU_LLM_BENCHMARK_API_KEY || '').trim();
  const model = String(sourceEnv.ACU_LLM_BENCHMARK_MODEL || '').trim();

  if (!baseUrl || !apiKey || !model) {
    return null;
  }

  const temperatureRaw = Number(sourceEnv.ACU_LLM_BENCHMARK_TEMPERATURE ?? '0');
  const timeoutRaw = Number(sourceEnv.ACU_LLM_BENCHMARK_TIMEOUT_MS ?? '60000');
  const maxTokens = parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_MAX_TOKENS);
  const contextLimit = parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_CONTEXT_LIMIT);
  const concurrency = parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_CONCURRENCY) ?? 1;
  const limit = parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_LIMIT);
  const reportOutRaw = String(sourceEnv.ACU_LLM_BENCHMARK_OUT || '').trim();
  const reportOutPath = reportOutRaw || undefined;
  const worldbookLoreTokens = parseOptionalNonNegativeInt_ACU(
    sourceEnv.ACU_LLM_BENCHMARK_WORLDBOOK_TOKENS,
  );
  const checkpointRaw = String(sourceEnv.ACU_LLM_BENCHMARK_CHECKPOINT || '').trim();
  const checkpointPath = checkpointRaw || undefined;
  const maxRetries = parseOptionalNonNegativeInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_MAX_RETRIES);

  return {
    baseUrl,
    apiKey,
    model,
    temperature: Number.isFinite(temperatureRaw) ? temperatureRaw : 0,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 60000,
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(contextLimit !== undefined ? { contextLimit } : {}),
    concurrency,
    ...(limit !== undefined ? { limit } : {}),
    ...(reportOutPath !== undefined ? { reportOutPath } : {}),
    ...(worldbookLoreTokens !== undefined ? { worldbookLoreTokens } : {}),
    ...(checkpointPath !== undefined ? { checkpointPath } : {}),
    ...(maxRetries !== undefined ? { maxRetries } : {}),
  };
}

export function normalizeChatCompletionsEndpoint_ACU(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

/**
 * 粗估消息组 Token 数（中文约 1 字 ≈ 1 token，ASCII 约 4 字符 ≈ 1 token），用于发送前上下文预算校验。
 */
export function estimateMessagesTokenCount_ACU(messages: readonly LlmChatMessage_ACU[]): number {
  let total = 0;
  for (const msg of messages) {
    const content = String(msg?.content || '');
    let cjk = 0;
    for (let i = 0; i < content.length; i += 1) {
      if (content.charCodeAt(i) > 0x7f) cjk += 1;
    }
    const ascii = content.length - cjk;
    total += cjk + Math.ceil(ascii / 4) + 6;
  }
  return total;
}

class BenchmarkHttpError_ACU extends Error {
  status: number;
  retryable: boolean;
  retryAfterMs?: number;

  constructor(message: string, status: number, retryable: boolean, retryAfterMs?: number) {
    super(message);
    this.name = 'BenchmarkHttpError_ACU';
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

function isRetryableStatus_ACU(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

function parseRetryAfterMs_ACU(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(30000, Math.floor(seconds * 1000));
  }
  return undefined;
}

function isRetryableError_ACU(err: unknown): { retryable: boolean; retryAfterMs?: number } {
  if (err instanceof BenchmarkHttpError_ACU) {
    return { retryable: err.retryable, retryAfterMs: err.retryAfterMs };
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || /timeout|aborted|fetch failed|network|econnreset|etimedout/i.test(err.message)) {
      return { retryable: true };
    }
  }
  return { retryable: false };
}

function sleepMs_ACU(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createOpenAiLlmRecallInvoker_ACU(
  config: OpenAiBenchmarkEnvConfig_ACU,
  fetchImpl?: typeof fetch,
): LlmRecallInvoker_ACU {
  const endpoint = normalizeChatCompletionsEndpoint_ACU(config.baseUrl);
  const effectiveFetch = fetchImpl ?? globalThis.fetch;
  const maxRetries =
    typeof config.maxRetries === 'number' && Number.isFinite(config.maxRetries) && config.maxRetries >= 0
      ? Math.floor(config.maxRetries)
      : 3;
  const retryBaseDelayMs =
    typeof config.retryBaseDelayMs === 'number' &&
    Number.isFinite(config.retryBaseDelayMs) &&
    config.retryBaseDelayMs >= 0
      ? config.retryBaseDelayMs
      : 1000;

  return async (request: LlmRecallInvokeRequest_ACU): Promise<LlmRecallInvokeResponse_ACU> => {
    if (
      typeof config.contextLimit === 'number' &&
      Number.isFinite(config.contextLimit) &&
      config.contextLimit > 0
    ) {
      const estimatedInputTokens = estimateMessagesTokenCount_ACU(request.messages);
      if (estimatedInputTokens > config.contextLimit) {
        throw new Error(
          `Estimated prompt tokens (${estimatedInputTokens}) exceed contextLimit (${config.contextLimit}) for query ${request.queryId}`,
        );
      }
    }

    const requestBody: Record<string, unknown> = {
      model: config.model,
      messages: request.messages,
      temperature: config.temperature,
    };
    if (
      typeof config.maxTokens === 'number' &&
      Number.isFinite(config.maxTokens) &&
      config.maxTokens > 0
    ) {
      requestBody.max_tokens = Math.floor(config.maxTokens);
    }

    const serializedBody = JSON.stringify(requestBody);
    const totalStart = performance.now();

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);

      try {
        const response = await effectiveFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: serializedBody,
          signal: controller.signal,
        });

        if (!response.ok) {
          const errorText = await response.text().catch(() => '');
          const retryAfterMs = parseRetryAfterMs_ACU(
            typeof response.headers?.get === 'function' ? response.headers.get('retry-after') : null,
          );
          throw new BenchmarkHttpError_ACU(
            `HTTP ${response.status} ${response.statusText}${errorText ? `: ${errorText.slice(0, 300)}` : ''}`,
            response.status,
            isRetryableStatus_ACU(response.status),
            retryAfterMs,
          );
        }

        const payload = (await response.json()) as {
          model?: string;
          choices?: { message?: { content?: string | null; reasoning_content?: string | null } }[];
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };

        const elapsedMs = performance.now() - totalStart;
        // 严格只读取最终 message.content，绝不将 reasoning_content 混入解析正文
        const content = String(payload?.choices?.[0]?.message?.content ?? '');
        const promptTokens = Number(payload?.usage?.prompt_tokens ?? 0) || 0;
        const completionTokens = Number(payload?.usage?.completion_tokens ?? 0) || 0;
        const totalTokens =
          Number(payload?.usage?.total_tokens ?? promptTokens + completionTokens) || 0;

        return {
          content,
          latencyMs: elapsedMs,
          promptTokens,
          completionTokens,
          totalTokens,
          model: payload?.model || config.model,
        };
      } catch (err) {
        const { retryable, retryAfterMs } = isRetryableError_ACU(err);
        if (!retryable || attempt >= maxRetries) {
          throw err;
        }
        const backoffMs =
          retryAfterMs ?? Math.min(15000, retryBaseDelayMs * Math.pow(2, attempt));
        await sleepMs_ACU(backoffMs);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new Error(`Unexpected retry loop exit for query ${request.queryId}`);
  };
}

// ============================================================================
// 5. 三路引擎对比评测核心运行器
// ============================================================================

function buildLegacyBm25Candidates_ACU(
  tableData: Record<string, any>,
): SummaryHybridCandidate_ACU[] {
  const corpus = extractTableCorpus_ACU(tableData);
  return corpus.rows.map((row) => ({
    row: {
      rowKey: row.rowId,
      rowId: row.rowId,
      rowOrder: row.rowOrder,
      timeSpan: row.timeSpan,
      location: row.location,
      summary: row.summary,
      indexCode: row.indexCode,
      vectorSourceText: '',
      chunkIds: [`chunk:${row.rowId}`],
    },
    chunk: {
      chunkId: `chunk:${row.rowId}`,
      rowKey: row.rowId,
      rowOrder: row.rowOrder,
      text: [row.summary, row.chronicleText, row.keyDialogue].filter(Boolean).join('\n'),
      vector: [] as number[],
      sequence: row.rowOrder,
    },
    score: 0,
  }));
}

function evaluateRankedOutcome_ACU(params: {
  engine: ComparisonEngineName_ACU;
  rankedRowIds: string[];
  rankedCodes: string[];
  expectedRowIds: string[];
  expectedCodes: string[];
  isChitchat: boolean;
  topK: number;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  rawResponse?: string;
  error?: string;
}): EnginePerQueryOutcome_ACU {
  const {
    engine,
    rankedRowIds,
    rankedCodes,
    expectedRowIds,
    expectedCodes,
    isChitchat,
    topK,
    latencyMs,
    promptTokens = 0,
    completionTokens = 0,
    totalTokens = promptTokens + completionTokens,
    rawResponse,
    error,
  } = params;

  const topKRowIds = rankedRowIds.slice(0, topK);
  const topKCodes = rankedCodes.slice(0, topK);

  if (isChitchat) {
    return {
      engine,
      rankedRowIds,
      rankedCodes,
      topKRowIds,
      topKCodes,
      hitAt5: null,
      hitAt10: null,
      hitAt20: null,
      hitAtK: null,
      firstHitRank: null,
      mrr: null,
      falsePositive: error ? null : rankedRowIds.length > 0 || rankedCodes.length > 0,
      latencyMs,
      promptTokens,
      completionTokens,
      totalTokens,
      rawResponse,
      error,
    };
  }

  const expectedRowSet = new Set(expectedRowIds);
  const expectedCodeSet = new Set(expectedCodes.map((c) => c.toUpperCase()));

  const isMatchAt = (index: number): boolean => {
    const rowId = rankedRowIds[index];
    const code = rankedCodes[index];
    return (
      (rowId !== undefined && expectedRowSet.has(rowId)) ||
      (code !== undefined && expectedCodeSet.has(code.toUpperCase()))
    );
  };

  const totalRanked = Math.max(rankedRowIds.length, rankedCodes.length);
  let firstHitRank: number | null = null;
  for (let i = 0; i < totalRanked; i += 1) {
    if (isMatchAt(i)) {
      firstHitRank = i + 1;
      break;
    }
  }

  const hitAt5 = firstHitRank !== null && firstHitRank <= 5;
  const hitAt10 = firstHitRank !== null && firstHitRank <= 10;
  const hitAt20 = firstHitRank !== null && firstHitRank <= 20;
  const hitAtK = firstHitRank !== null && firstHitRank <= topK;
  const mrr = firstHitRank !== null ? 1 / firstHitRank : 0;

  return {
    engine,
    rankedRowIds,
    rankedCodes,
    topKRowIds,
    topKCodes,
    hitAt5,
    hitAt10,
    hitAt20,
    hitAtK,
    firstHitRank,
    mrr,
    falsePositive: null,
    latencyMs,
    promptTokens,
    completionTokens,
    totalTokens,
    rawResponse,
    error,
  };
}

function aggregateEngineMetrics_ACU(
  engine: ComparisonEngineName_ACU,
  outcomes: EnginePerQueryOutcome_ACU[],
): EngineGroupMetrics_ACU {
  const positiveOutcomes = outcomes.filter((o) => o.hitAtK !== null);
  const chitchatOutcomes = outcomes.filter((o) => o.falsePositive !== null);

  const hitsAt5 = positiveOutcomes.filter((o) => o.hitAt5 === true).length;
  const hitsAt10 = positiveOutcomes.filter((o) => o.hitAt10 === true).length;
  const hitsAt20 = positiveOutcomes.filter((o) => o.hitAt20 === true).length;
  const hitsAtK = positiveOutcomes.filter((o) => o.hitAtK === true).length;
  const mrrSum = positiveOutcomes.reduce((sum, o) => sum + (o.mrr ?? 0), 0);
  const chitchatFalsePositives = chitchatOutcomes.filter((o) => o.falsePositive === true).length;

  const totalLatencyMs = outcomes.reduce((sum, o) => sum + o.latencyMs, 0);
  const totalPromptTokens = outcomes.reduce((sum, o) => sum + o.promptTokens, 0);
  const totalCompletionTokens = outcomes.reduce((sum, o) => sum + o.completionTokens, 0);
  const totalTokens = outcomes.reduce((sum, o) => sum + o.totalTokens, 0);
  const errorCount = outcomes.filter((o) => Boolean(o.error)).length;

  return {
    engine,
    queryCount: outcomes.length,
    positiveCount: positiveOutcomes.length,
    hitsAt5,
    recallAt5: positiveOutcomes.length > 0 ? hitsAt5 / positiveOutcomes.length : null,
    hitsAt10,
    recallAt10: positiveOutcomes.length > 0 ? hitsAt10 / positiveOutcomes.length : null,
    hitsAt20,
    recallAt20: positiveOutcomes.length > 0 ? hitsAt20 / positiveOutcomes.length : null,
    hitsAtK,
    recallAtK: positiveOutcomes.length > 0 ? hitsAtK / positiveOutcomes.length : null,
    mrr: positiveOutcomes.length > 0 ? mrrSum / positiveOutcomes.length : null,
    chitchatCount: chitchatOutcomes.length,
    chitchatFalsePositives,
    chitchatFalsePositiveRate:
      chitchatOutcomes.length > 0 ? chitchatFalsePositives / chitchatOutcomes.length : null,
    avgLatencyMs: outcomes.length > 0 ? totalLatencyMs / outcomes.length : 0,
    totalLatencyMs,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    avgTokensPerQuery: outcomes.length > 0 ? totalTokens / outcomes.length : 0,
    errorCount,
  };
}

function computeLlmReferenceMetrics_ACU(
  engine: 'hybrid_algo' | 'legacy_sparse',
  results: ComparisonPerQueryResult_ACU[],
): LlmReferenceAgreementMetrics_ACU {
  let evaluatedQueryCount = 0;
  let llmNonEmptyCount = 0;
  let llmEmptyCount = 0;
  let totalLlmCodes = 0;
  let totalOverlap = 0;
  let setRecallSum = 0;
  let top5CovSum = 0;
  let top10CovSum = 0;
  let top1Hit20Count = 0;
  let top1Hit5Count = 0;
  let jaccardSum = 0;
  let emptyAgreementCount = 0;

  for (const r of results) {
    const llm = r.engines.llm_recall;
    if (!llm || llm.error) continue;
    evaluatedQueryCount += 1;

    const alg = r.engines[engine];
    const llmTopK = llm.topKCodes.map((c) => c.toUpperCase());
    const algTopK = alg.topKCodes.map((c) => c.toUpperCase());
    const algTop20 = alg.rankedCodes.slice(0, 20).map((c) => c.toUpperCase());
    const algTop5 = alg.rankedCodes.slice(0, 5).map((c) => c.toUpperCase());

    if (llmTopK.length === 0) {
      llmEmptyCount += 1;
      if (algTopK.length === 0) {
        emptyAgreementCount += 1;
      }
      continue;
    }

    llmNonEmptyCount += 1;
    const llmSet = new Set(llmTopK);
    const algSet = new Set(algTopK);
    const alg20Set = new Set(algTop20);
    const alg5Set = new Set(algTop5);

    let overlap = 0;
    for (const c of llmSet) {
      if (algSet.has(c)) overlap += 1;
    }
    const unionSize = new Set([...llmSet, ...algSet]).size;

    const llmTop5 = llmTopK.slice(0, 5);
    const llmTop10 = llmTopK.slice(0, 10);
    const hit5 = llmTop5.filter((c) => alg20Set.has(c)).length;
    const hit10 = llmTop10.filter((c) => alg20Set.has(c)).length;

    totalLlmCodes += llmSet.size;
    totalOverlap += overlap;
    setRecallSum += overlap / llmSet.size;
    top5CovSum += hit5 / llmTop5.length;
    top10CovSum += hit10 / llmTop10.length;
    if (alg20Set.has(llmTopK[0])) top1Hit20Count += 1;
    if (alg5Set.has(llmTopK[0])) top1Hit5Count += 1;
    jaccardSum += unionSize > 0 ? overlap / unionSize : 0;
  }

  return {
    engine,
    evaluatedQueryCount,
    llmNonEmptyCount,
    llmEmptyCount,
    avgLlmCodeCount: llmNonEmptyCount > 0 ? totalLlmCodes / llmNonEmptyCount : 0,
    avgOverlapCount: llmNonEmptyCount > 0 ? totalOverlap / llmNonEmptyCount : 0,
    llmSetRecallAtK: llmNonEmptyCount > 0 ? setRecallSum / llmNonEmptyCount : null,
    llmTop5CoverageAt20: llmNonEmptyCount > 0 ? top5CovSum / llmNonEmptyCount : null,
    llmTop10CoverageAt20: llmNonEmptyCount > 0 ? top10CovSum / llmNonEmptyCount : null,
    llmTop1HitAt20: llmNonEmptyCount > 0 ? top1Hit20Count / llmNonEmptyCount : null,
    llmTop1HitAt5: llmNonEmptyCount > 0 ? top1Hit5Count / llmNonEmptyCount : null,
    jaccardAtK: llmNonEmptyCount > 0 ? jaccardSum / llmNonEmptyCount : null,
    emptyAgreementCount,
    emptyAgreementRate: llmEmptyCount > 0 ? emptyAgreementCount / llmEmptyCount : null,
  };
}

function buildGroupSummary_ACU(
  groupKey: 'standard' | 'stress' | 'all',
  label: string,
  results: ComparisonPerQueryResult_ACU[],
  llmEnabled: boolean,
): ComparisonGroupSummary_ACU {
  const positiveCount = results.filter((r) => !r.isChitchat).length;
  const chitchatCount = results.filter((r) => r.isChitchat).length;

  const hybridMetrics = aggregateEngineMetrics_ACU(
    'hybrid_algo',
    results.map((r) => r.engines.hybrid_algo),
  );
  const legacyMetrics = aggregateEngineMetrics_ACU(
    'legacy_sparse',
    results.map((r) => r.engines.legacy_sparse),
  );
  const llmMetrics = llmEnabled
    ? aggregateEngineMetrics_ACU(
        'llm_recall',
        results
          .map((r) => r.engines.llm_recall)
          .filter((x): x is EnginePerQueryOutcome_ACU => Boolean(x)),
      )
    : undefined;

  const llmReference = llmEnabled
    ? {
        hybrid_algo: computeLlmReferenceMetrics_ACU('hybrid_algo', results),
        legacy_sparse: computeLlmReferenceMetrics_ACU('legacy_sparse', results),
      }
    : undefined;

  return {
    groupKey,
    label,
    queryCount: results.length,
    positiveCount,
    chitchatCount,
    engines: {
      hybrid_algo: hybridMetrics,
      legacy_sparse: legacyMetrics,
      ...(llmMetrics ? { llm_recall: llmMetrics } : {}),
    },
    ...(llmReference ? { llmReference } : {}),
  };
}

function classifyQueryDiff_ACU(
  isChitchat: boolean,
  hybrid: EnginePerQueryOutcome_ACU,
  legacy: EnginePerQueryOutcome_ACU,
  llm?: EnginePerQueryOutcome_ACU,
): { diffTag: string; hasDifference: boolean } {
  if (llm?.error) {
    return { diffTag: 'LLM调用失败(跳过对比)', hasDifference: true };
  }

  if (isChitchat) {
    const hFp = hybrid.falsePositive === true;
    const lFp = legacy.falsePositive === true;
    const mFp = llm ? llm.falsePositive === true : null;

    if (mFp !== null) {
      if (hFp === lFp && hFp === mFp) {
        return { diffTag: hFp ? '全误触发(FP)' : '全正确拦截', hasDifference: false };
      }
      if (!hFp && !mFp && lFp) {
        return { diffTag: '纯算法&LLM均拦截/旧BM25误触发', hasDifference: true };
      }
      if (!mFp && hFp) {
        return { diffTag: 'LLM正确拦截/纯算法误触发', hasDifference: true };
      }
      if (!hFp && mFp) {
        return { diffTag: '纯算法正确拦截/LLM误触发', hasDifference: true };
      }
      return { diffTag: '闲聊拦截存在差异', hasDifference: true };
    }

    if (hFp === lFp) {
      return { diffTag: hFp ? '双路误触发(FP)' : '双路正确拦截', hasDifference: false };
    }
    return {
      diffTag: !hFp ? '纯算法拦截/旧BM25误触发' : '旧BM25拦截/纯算法误触发',
      hasDifference: true,
    };
  }

  const hHit = hybrid.hitAtK === true;
  const lHit = legacy.hitAtK === true;
  const mHit = llm ? llm.hitAtK === true : null;

  if (mHit !== null) {
    if (mHit && !hHit && !lHit) {
      return { diffTag: 'LLM独中(纯算法&旧BM25均漏)', hasDifference: true };
    }
    if (mHit && !hHit) {
      return { diffTag: 'LLM胜出(纯算法未中)', hasDifference: true };
    }
    if (!mHit && hHit) {
      return { diffTag: '纯算法胜出(LLM未中)', hasDifference: true };
    }
    if (mHit && hHit && !lHit) {
      return { diffTag: '纯算法&LLM命中/旧BM25漏召', hasDifference: true };
    }
    if (!mHit && !hHit && !lHit) {
      return { diffTag: '三路均未中', hasDifference: true };
    }
    const rankGap =
      hybrid.firstHitRank !== null &&
      llm?.firstHitRank !== null &&
      llm?.firstHitRank !== undefined &&
      hybrid.firstHitRank !== llm.firstHitRank;
    if (rankGap) {
      return {
        diffTag:
          (llm!.firstHitRank as number) < (hybrid.firstHitRank as number)
            ? `全命中(LLM排位更前 R${llm!.firstHitRank} vs R${hybrid.firstHitRank})`
            : `全命中(纯算法排位更前 R${hybrid.firstHitRank} vs R${llm!.firstHitRank})`,
        hasDifference: true,
      };
    }
    return { diffTag: '三路一致命中', hasDifference: false };
  }

  if (hHit && !lHit) return { diffTag: '纯算法独中/旧BM25漏召', hasDifference: true };
  if (!hHit && lHit) return { diffTag: '旧BM25独中/纯算法漏召', hasDifference: true };
  if (!hHit && !lHit) return { diffTag: '双路均未中(高难天花板缺口)', hasDifference: true };
  if (hybrid.firstHitRank !== legacy.firstHitRank) {
    return {
      diffTag:
        (hybrid.firstHitRank ?? 99) < (legacy.firstHitRank ?? 99)
          ? `双路命中(纯算法排位更前 R${hybrid.firstHitRank} vs R${legacy.firstHitRank})`
          : `双路命中(旧BM25排位更前 R${legacy.firstHitRank} vs R${hybrid.firstHitRank})`,
      hasDifference: true,
    };
  }
  return { diffTag: '双路一致命中', hasDifference: false };
}

function buildStressCategoryBreakdown_ACU(
  stressResults: ComparisonPerQueryResult_ACU[],
  llmEnabled: boolean,
): StressCategorySummary_ACU[] {
  const byCategory = new Map<string, ComparisonPerQueryResult_ACU[]>();
  for (const item of stressResults) {
    if (item.isChitchat) continue;
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  const summaries: StressCategorySummary_ACU[] = [];
  for (const [category, items] of byCategory.entries()) {
    const n = items.length;
    const hybridHits5 = items.filter((i) => i.engines.hybrid_algo.hitAt5 === true).length;
    const hybridHits10 = items.filter((i) => i.engines.hybrid_algo.hitAt10 === true).length;
    const hybridHits20 = items.filter((i) => i.engines.hybrid_algo.hitAt20 === true).length;
    const hybridHits = items.filter((i) => i.engines.hybrid_algo.hitAtK === true).length;
    const hybridMrr = items.reduce((s, i) => s + (i.engines.hybrid_algo.mrr ?? 0), 0) / n;
    const legacyHits5 = items.filter((i) => i.engines.legacy_sparse.hitAt5 === true).length;
    const legacyHits10 = items.filter((i) => i.engines.legacy_sparse.hitAt10 === true).length;
    const legacyHits20 = items.filter((i) => i.engines.legacy_sparse.hitAt20 === true).length;
    const legacyHits = items.filter((i) => i.engines.legacy_sparse.hitAtK === true).length;
    const legacyMrr = items.reduce((s, i) => s + (i.engines.legacy_sparse.mrr ?? 0), 0) / n;

    const entry: StressCategorySummary_ACU = {
      category,
      queryCount: n,
      hybridRecallAt5: hybridHits5 / n,
      hybridRecallAt10: hybridHits10 / n,
      hybridRecallAt20: hybridHits20 / n,
      hybridRecallAtK: hybridHits / n,
      hybridMrr,
      legacyRecallAt5: legacyHits5 / n,
      legacyRecallAt10: legacyHits10 / n,
      legacyRecallAt20: legacyHits20 / n,
      legacyRecallAtK: legacyHits / n,
      legacyMrr,
    };

    if (llmEnabled) {
      const llmHits5 = items.filter((i) => i.engines.llm_recall?.hitAt5 === true).length;
      const llmHits10 = items.filter((i) => i.engines.llm_recall?.hitAt10 === true).length;
      const llmHits20 = items.filter((i) => i.engines.llm_recall?.hitAt20 === true).length;
      const llmHits = items.filter((i) => i.engines.llm_recall?.hitAtK === true).length;
      const llmMrr =
        items.reduce((s, i) => s + (i.engines.llm_recall?.mrr ?? 0), 0) / n;
      entry.llmRecallAt5 = llmHits5 / n;
      entry.llmRecallAt10 = llmHits10 / n;
      entry.llmRecallAt20 = llmHits20 / n;
      entry.llmRecallAtK = llmHits / n;
      entry.llmMrr = llmMrr;
    }

    summaries.push(entry);
  }

  return summaries;
}

interface LlmCheckpointRecord_ACU {
  queryId: string;
  dataset: string;
  model?: string;
  content: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  savedAt: string;
}

export async function loadLlmCheckpointForReplay_ACU(
  checkpointPath: string,
): Promise<Map<string, LlmRecallInvokeResponse_ACU>> {
  const trimmedPath = String(checkpointPath || '').trim();
  if (!trimmedPath) {
    throw new Error('Offline checkpoint replay requires a non-empty checkpointPath');
  }
  const fsModuleId = 'node:fs/promises';
  const fsMod = (await import(fsModuleId)) as {
    readFile: (path: string, encoding: string) => Promise<string>;
  };
  let raw = '';
  try {
    raw = await fsMod.readFile(trimmedPath, 'utf8');
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read replay checkpoint "${trimmedPath}": ${reason}`);
  }

  const map = new Map<string, LlmRecallInvokeResponse_ACU>();
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    let rec: Partial<LlmCheckpointRecord_ACU>;
    try {
      rec = JSON.parse(trimmed) as Partial<LlmCheckpointRecord_ACU>;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in replay checkpoint "${trimmedPath}" at line ${i + 1}: ${reason}`);
    }
    if (!rec.queryId || typeof rec.content !== 'string') {
      throw new Error(
        `Invalid record in replay checkpoint "${trimmedPath}" at line ${i + 1}: missing queryId or content`,
      );
    }
    const promptTokens = Number(rec.promptTokens ?? 0) || 0;
    const completionTokens = Number(rec.completionTokens ?? 0) || 0;
    const totalTokens = Number(rec.totalTokens ?? promptTokens + completionTokens) || 0;
    map.set(rec.queryId, {
      content: rec.content,
      latencyMs: Number(rec.latencyMs ?? 0) || 0,
      promptTokens,
      completionTokens,
      totalTokens,
      model: rec.model,
    });
  }

  if (map.size === 0) {
    throw new Error(`Replay checkpoint "${trimmedPath}" contains no valid records`);
  }
  return map;
}

/**
 * 创建纯离线只读 Checkpoint 重放调用器（零网络请求、零 API Key、绝不写回 checkpoint）。
 * 缺失任何 queryId 时显式抛错，绝不静默忽略。
 */
export function createCheckpointReplayLlmRecallInvoker_ACU(
  checkpointSource: string | ReadonlyMap<string, LlmRecallInvokeResponse_ACU>,
): LlmRecallInvoker_ACU {
  let loadedMapPromise: Promise<ReadonlyMap<string, LlmRecallInvokeResponse_ACU>> | null =
    typeof checkpointSource === 'string' ? null : Promise.resolve(checkpointSource);

  const getMap = (): Promise<ReadonlyMap<string, LlmRecallInvokeResponse_ACU>> => {
    if (!loadedMapPromise) {
      loadedMapPromise = loadLlmCheckpointForReplay_ACU(checkpointSource as string);
    }
    return loadedMapPromise;
  };

  return async (request: LlmRecallInvokeRequest_ACU): Promise<LlmRecallInvokeResponse_ACU> => {
    const map = await getMap();
    const record = map.get(request.queryId);
    if (!record) {
      throw new Error(
        `Offline checkpoint replay missing frozen LLM record for queryId "${request.queryId}"`,
      );
    }
    return {
      content: record.content,
      latencyMs: record.latencyMs ?? 0,
      promptTokens: record.promptTokens ?? 0,
      completionTokens: record.completionTokens ?? 0,
      totalTokens:
        record.totalTokens ?? (record.promptTokens ?? 0) + (record.completionTokens ?? 0),
      model: record.model,
    };
  };
}

export async function loadLlmCheckpointMap_ACU(
  checkpointPath: string,
): Promise<Map<string, LlmRecallInvokeResponse_ACU>> {
  const map = new Map<string, LlmRecallInvokeResponse_ACU>();
  if (!checkpointPath.trim()) return map;
  const fsModuleId = 'node:fs/promises';
  const fsMod = (await import(fsModuleId)) as {
    readFile: (path: string, encoding: string) => Promise<string>;
  };
  let raw = '';
  try {
    raw = await fsMod.readFile(checkpointPath, 'utf8');
  } catch {
    return map;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as Partial<LlmCheckpointRecord_ACU>;
      if (!rec.queryId || typeof rec.content !== 'string') continue;
      map.set(rec.queryId, {
        content: rec.content,
        latencyMs: Number(rec.latencyMs ?? 0) || 0,
        promptTokens: Number(rec.promptTokens ?? 0) || 0,
        completionTokens: Number(rec.completionTokens ?? 0) || 0,
        totalTokens: Number(rec.totalTokens ?? 0) || 0,
        model: rec.model,
      });
    } catch {
      // 忽略截断/损坏行，容错续跑
    }
  }
  return map;
}

export async function appendLlmCheckpointRecord_ACU(
  checkpointPath: string,
  record: LlmCheckpointRecord_ACU,
): Promise<void> {
  const fsModuleId = 'node:fs/promises';
  const pathModuleId = 'node:path';
  const fsMod = (await import(fsModuleId)) as {
    mkdir: (path: string, options?: { recursive?: boolean }) => Promise<string | undefined>;
    appendFile: (path: string, data: string, encoding: string) => Promise<void>;
  };
  const pathMod = (await import(pathModuleId)) as { dirname: (path: string) => string };
  const dir = pathMod.dirname(checkpointPath);
  if (dir) {
    await fsMod.mkdir(dir, { recursive: true });
  }
  // 严格只落盘评测结果字段，绝不包含任何 API Key
  const safeLine = JSON.stringify({
    queryId: record.queryId,
    dataset: record.dataset,
    model: record.model,
    content: record.content,
    latencyMs: record.latencyMs,
    promptTokens: record.promptTokens,
    completionTokens: record.completionTokens,
    totalTokens: record.totalTokens,
    savedAt: record.savedAt,
  });
  await fsMod.appendFile(checkpointPath, `${safeLine}\n`, 'utf8');
}

function computeWorldbookLoreSummary_ACU(
  targetTokens: number,
  results: ComparisonPerQueryResult_ACU[],
): WorldbookLoreBenchmarkSummary_ACU | undefined {
  const withWb = results.filter((r) => Boolean(r.worldbookStats));
  if (withWb.length === 0) return undefined;
  const n = withWb.length;
  const avgEntryCount = withWb.reduce((s, r) => s + r.worldbookStats!.entryCount, 0) / n;
  const avgConstantEntries = withWb.reduce((s, r) => s + r.worldbookStats!.constantEntryCount, 0) / n;
  const avgDynamicEntries = withWb.reduce((s, r) => s + r.worldbookStats!.dynamicEntryCount, 0) / n;
  const avgMatchedKeywordEntries =
    withWb.reduce((s, r) => s + r.worldbookStats!.matchedKeywordEntryCount, 0) / n;
  const avgCharCount = withWb.reduce((s, r) => s + r.worldbookStats!.charCount, 0) / n;
  const avgEstimatedTokens = withWb.reduce((s, r) => s + r.worldbookStats!.estimatedTokens, 0) / n;

  // 计算相邻同数据集题目间绿灯触发集合差异率（非重叠条目 / 总条目）
  const byDataset = new Map<string, ComparisonPerQueryResult_ACU[]>();
  for (const r of withWb) {
    const arr = byDataset.get(r.dataset) ?? [];
    arr.push(r);
    byDataset.set(r.dataset, arr);
  }
  let diffRatioSum = 0;
  let diffPairCount = 0;
  for (const arr of byDataset.values()) {
    for (let i = 1; i < arr.length; i += 1) {
      const a = new Set(arr[i - 1].worldbookStats!.triggeredEntryIds);
      const b = new Set(arr[i].worldbookStats!.triggeredEntryIds);
      let symDiff = 0;
      for (const id of a) if (!b.has(id)) symDiff += 1;
      for (const id of b) if (!a.has(id)) symDiff += 1;
      const avgTotal = (arr[i - 1].worldbookStats!.entryCount + arr[i].worldbookStats!.entryCount) / 2;
      if (avgTotal > 0) {
        diffRatioSum += symDiff / (2 * avgTotal);
        diffPairCount += 1;
      }
    }
  }

  const promptSamples = results
    .map((r) => r.engines.llm_recall?.promptTokens ?? 0)
    .filter((t) => t > 0);
  const avgMeasuredPromptTokens =
    promptSamples.length > 0
      ? promptSamples.reduce((s, t) => s + t, 0) / promptSamples.length
      : 0;
  const maxMeasuredPromptTokens =
    promptSamples.length > 0 ? Math.max(...promptSamples) : 0;

  return {
    enabled: true,
    targetTokens,
    avgEntryCount,
    avgConstantEntries,
    avgDynamicEntries,
    avgMatchedKeywordEntries,
    avgCharCount,
    avgEstimatedTokens,
    avgDynamicDiffRate: diffPairCount > 0 ? diffRatioSum / diffPairCount : 0,
    avgMeasuredPromptTokens,
    maxMeasuredPromptTokens,
  };
}

/**
 * 并排运行三路召回引擎（`hybrid_algo`、`legacy_sparse`、`llm_recall`），
 * 产出分组量化指标（常规题 / 高难度加压题 / 全量总计，同时含 Recall@5 / Recall@10 / Recall@20 / MRR）、
 * LLM-as-Reference 一致性评估、难度分类拆解、逐题差异清单与 Markdown 对比报表。
 */
export async function runComparisonBenchmark_ACU(
  options: ComparisonBenchmarkOptions_ACU,
): Promise<ComparisonBenchmarkReport_ACU> {
  const {
    datasets,
    queries,
    llmInvoker = null,
    topK = DEFAULT_BENCHMARK_TOP_K_ACU,
    includeTimeSpanInIndex = false,
    promptTemplate = 'time_recall',
    includeBackgroundContext = true,
    llmModelLabel = llmInvoker ? 'custom-llm' : '未启用 (仅本地双路)',
    concurrency = 1,
    contextLimit,
    llmMaxTokens,
    llmTemperature,
    worldbookLoreTokens = 0,
    checkpointPath,
    onQueryComplete,
  } = options;

  const effectiveTopK = Math.max(1, Math.floor(Number(topK) || DEFAULT_BENCHMARK_TOP_K_ACU));
  const retrievalLimit = Math.max(20, effectiveTopK);
  const effectiveConcurrency = Math.max(1, Math.floor(Number(concurrency) || 1));
  const effectiveWorldbookTokens = Math.max(0, Math.floor(Number(worldbookLoreTokens) || 0));
  const llmEnabled = typeof llmInvoker === 'function';
  const checkpointMap =
    llmEnabled && checkpointPath ? await loadLlmCheckpointMap_ACU(checkpointPath) : new Map<string, LlmRecallInvokeResponse_ACU>();
  let checkpointWriteChain: Promise<void> = Promise.resolve();

  clearConfidencePoolCache_ACU();
  clearScorerCorpusCache_ACU();
  clearBm25CorpusCache_ACU();

  // 预构建各数据集的索引文本、背景设定、编码映射与旧 BM25 候选集
  const datasetMeta = new Map<
    string,
    {
      tableData: Record<string, any>;
      mapping: ChronicleCodeMapping_ACU;
      chronicleIndexText: string;
      backgroundText: string;
      legacyCandidates: SummaryHybridCandidate_ACU[];
    }
  >();

  for (const [datasetKey, tableData] of Object.entries(datasets)) {
    datasetMeta.set(datasetKey, {
      tableData,
      mapping: extractChronicleCodeMapping_ACU(tableData),
      chronicleIndexText: formatChronicleIndexForLlmRecall_ACU(tableData, {
        includeTimeSpan: includeTimeSpanInIndex,
      }),
      backgroundText: includeBackgroundContext
        ? formatBackgroundSheetsForLlmRecall_ACU(tableData)
        : '',
      legacyCandidates: buildLegacyBm25Candidates_ACU(tableData),
    });
  }

  const perQueryResults: ComparisonPerQueryResult_ACU[] = new Array(queries.length);
  let resolvedModelLabel = llmModelLabel;
  let completedCount = 0;
  let fatalLlmError: string | null = null;

  const evaluateSingleQuery = async (index: number): Promise<void> => {
    const tc = queries[index];
    const meta = datasetMeta.get(tc.dataset);
    if (!meta) {
      throw new Error(`Dataset "${tc.dataset}" not found in options.datasets for query "${tc.id}"`);
    }

    const isChitchat = tc.isChitchat === true;
    const expectedRowIds =
      tc.expectedRowIds.length > 0
        ? tc.expectedRowIds
        : tc.expectedCodes
            .map((code) => meta.mapping.codeToRowId.get(code) || '')
            .filter(Boolean);
    const expectedCodes =
      tc.expectedCodes.length > 0
        ? tc.expectedCodes
        : expectedRowIds
            .map((rowId) => meta.mapping.rowIdToCode.get(rowId) || '')
            .filter(Boolean);

    // 统一「一段酒馆正文 + 用户输入」同口径输入（缺省 assistant 楼层由确定性零泄题场景正文补全）
    const effectiveRecentTurns = ensureTavernStoryContextForQuery_ACU(tc);

    // 1. 纯算法引擎（hybrid_algo）
    const hybridStart = performance.now();
    const hybridResult = runHybridAlgoRecall_ACU({
      tableData: meta.tableData,
      currentInput: tc.currentInput,
      recentTurns: effectiveRecentTurns,
      locationHint: tc.locationHint,
      config: {
        resultCount: retrievalLimit,
        recentFixedCount: isChitchat ? 3 : 0,
      },
    });
    const hybridLatency = performance.now() - hybridStart;
    const hybridRankedRowIds = hybridResult.rankedRowIds;
    const hybridRankedCodes = hybridRankedRowIds.map(
      (rowId) => meta.mapping.rowIdToCode.get(rowId) || rowId,
    );
    const hybridOutcome = evaluateRankedOutcome_ACU({
      engine: 'hybrid_algo',
      rankedRowIds: hybridRankedRowIds,
      rankedCodes: hybridRankedCodes,
      expectedRowIds,
      expectedCodes,
      isChitchat,
      topK: effectiveTopK,
      latencyMs: hybridLatency,
    });

    // 2. 旧稀疏检索对照（legacy_sparse BM25，合并近 2 轮酒馆正文 + 用户输入保持同口径输入）
    const legacyQueryText = buildLegacySparseQueryText_ACU(tc.currentInput, effectiveRecentTurns);
    const legacyStart = performance.now();
    const legacyResults = sparseSearchBm25_ACU(
      legacyQueryText,
      meta.legacyCandidates,
      retrievalLimit,
      tc.dataset,
    );
    const legacyLatency = performance.now() - legacyStart;
    const legacyRankedRowIds = legacyResults.map((c) => c.row.rowId);
    const legacyRankedCodes = legacyRankedRowIds.map(
      (rowId) => meta.mapping.rowIdToCode.get(rowId) || rowId,
    );
    const legacyOutcome = evaluateRankedOutcome_ACU({
      engine: 'legacy_sparse',
      rankedRowIds: legacyRankedRowIds,
      rankedCodes: legacyRankedCodes,
      expectedRowIds,
      expectedCodes,
      isChitchat,
      topK: effectiveTopK,
      latencyMs: legacyLatency,
    });

    // 3. 真实 / Mock LLM 逻辑召回（llm_recall）
    let llmOutcome: EnginePerQueryOutcome_ACU | undefined;
    let worldbookStats: Omit<WorldbookLoreBuildResult_ACU, 'text' | 'dataset'> | undefined;

    if (effectiveWorldbookTokens > 0) {
      const wbDataset: WorldbookDatasetKind_ACU =
        tc.dataset === 'fantasy' ? 'fantasy' : 'wasteland';
      const wbContextText = [
        ...effectiveRecentTurns.map((t) => t.text),
        tc.currentInput,
        tc.locationHint || '',
      ]
        .filter(Boolean)
        .join('\n');
      const lore = buildSimulatedWorldbookLore_ACU(wbDataset, {
        targetTokens: effectiveWorldbookTokens,
        contextText: wbContextText,
        queryId: tc.id,
      });
      worldbookStats = {
        entryCount: lore.entryCount,
        constantEntryCount: lore.constantEntryCount,
        dynamicEntryCount: lore.dynamicEntryCount,
        matchedKeywordEntryCount: lore.matchedKeywordEntryCount,
        triggeredEntryIds: lore.triggeredEntryIds,
        charCount: lore.charCount,
        estimatedTokens: lore.estimatedTokens,
      };
      if (llmEnabled && llmInvoker) {
        const mergedBackground = [
          meta.backgroundText,
          `<世界书背景设定>\n${lore.text}\n</世界书背景设定>`,
        ]
          .filter(Boolean)
          .join('\n\n');
        const cachedResp = checkpointMap.get(tc.id);
        if (cachedResp) {
          if (cachedResp.model) resolvedModelLabel = cachedResp.model;
          const parsedCodes = parseLlmRecallCodes_ACU(cachedResp.content, meta.mapping.validCodes);
          const parsedRowIds = parsedCodes.map((code) => meta.mapping.codeToRowId.get(code) || code);
          llmOutcome = evaluateRankedOutcome_ACU({
            engine: 'llm_recall',
            rankedRowIds: parsedRowIds,
            rankedCodes: parsedCodes,
            expectedRowIds,
            expectedCodes,
            isChitchat,
            topK: effectiveTopK,
            latencyMs: cachedResp.latencyMs ?? 0,
            promptTokens: cachedResp.promptTokens ?? 0,
            completionTokens: cachedResp.completionTokens ?? 0,
            totalTokens:
              cachedResp.totalTokens ??
              (cachedResp.promptTokens ?? 0) + (cachedResp.completionTokens ?? 0),
            rawResponse: cachedResp.content,
          });
        } else if (fatalLlmError) {
          llmOutcome = evaluateRankedOutcome_ACU({
            engine: 'llm_recall',
            rankedRowIds: [],
            rankedCodes: [],
            expectedRowIds,
            expectedCodes,
            isChitchat,
            topK: effectiveTopK,
            latencyMs: 0,
            error: `已中止(${fatalLlmError})`,
          });
        } else {
          const messages = buildLlmRecallMessages_ACU(
            {
              currentInput: tc.currentInput,
              recentTurns: effectiveRecentTurns,
              locationHint: tc.locationHint,
              backgroundContext: mergedBackground,
              topK: effectiveTopK,
            },
            meta.chronicleIndexText,
            promptTemplate,
          );
          const llmStart = performance.now();
          try {
            const resp = await llmInvoker({
              queryId: tc.id,
              dataset: tc.dataset,
              messages,
              topK: effectiveTopK,
              validCodes: meta.mapping.validCodes,
            });
            const measuredLatency =
              typeof resp.latencyMs === 'number' && Number.isFinite(resp.latencyMs)
                ? resp.latencyMs
                : performance.now() - llmStart;
            if (resp.model) resolvedModelLabel = resp.model;
            const promptTokens = resp.promptTokens ?? 0;
            const completionTokens = resp.completionTokens ?? 0;
            const totalTokens = resp.totalTokens ?? promptTokens + completionTokens;
            if (checkpointPath) {
              checkpointWriteChain = checkpointWriteChain.then(() =>
                appendLlmCheckpointRecord_ACU(checkpointPath, {
                  queryId: tc.id,
                  dataset: tc.dataset,
                  model: resp.model || resolvedModelLabel,
                  content: resp.content,
                  latencyMs: measuredLatency,
                  promptTokens,
                  completionTokens,
                  totalTokens,
                  savedAt: new Date().toISOString(),
                }),
              );
              await checkpointWriteChain;
            }
            const parsedCodes = parseLlmRecallCodes_ACU(resp.content, meta.mapping.validCodes);
            const parsedRowIds = parsedCodes.map(
              (code) => meta.mapping.codeToRowId.get(code) || code,
            );
            llmOutcome = evaluateRankedOutcome_ACU({
              engine: 'llm_recall',
              rankedRowIds: parsedRowIds,
              rankedCodes: parsedCodes,
              expectedRowIds,
              expectedCodes,
              isChitchat,
              topK: effectiveTopK,
              latencyMs: measuredLatency,
              promptTokens,
              completionTokens,
              totalTokens,
              rawResponse: resp.content,
            });
          } catch (err) {
            const measuredLatency = performance.now() - llmStart;
            const message = err instanceof Error ? err.message : String(err);
            if (!fatalLlmError && /\bHTTP\s+(401|402)\b/i.test(message)) {
              fatalLlmError = message;
            }
            llmOutcome = evaluateRankedOutcome_ACU({
              engine: 'llm_recall',
              rankedRowIds: [],
              rankedCodes: [],
              expectedRowIds,
              expectedCodes,
              isChitchat,
              topK: effectiveTopK,
              latencyMs: measuredLatency,
              error: message,
            });
          }
        }
      }
    } else if (llmEnabled && llmInvoker) {
      const cachedResp = checkpointMap.get(tc.id);
      if (cachedResp) {
        if (cachedResp.model) resolvedModelLabel = cachedResp.model;
        const parsedCodes = parseLlmRecallCodes_ACU(cachedResp.content, meta.mapping.validCodes);
        const parsedRowIds = parsedCodes.map((code) => meta.mapping.codeToRowId.get(code) || code);
        llmOutcome = evaluateRankedOutcome_ACU({
          engine: 'llm_recall',
          rankedRowIds: parsedRowIds,
          rankedCodes: parsedCodes,
          expectedRowIds,
          expectedCodes,
          isChitchat,
          topK: effectiveTopK,
          latencyMs: cachedResp.latencyMs ?? 0,
          promptTokens: cachedResp.promptTokens ?? 0,
          completionTokens: cachedResp.completionTokens ?? 0,
          totalTokens:
            cachedResp.totalTokens ??
            (cachedResp.promptTokens ?? 0) + (cachedResp.completionTokens ?? 0),
          rawResponse: cachedResp.content,
        });
      } else if (fatalLlmError) {
        llmOutcome = evaluateRankedOutcome_ACU({
          engine: 'llm_recall',
          rankedRowIds: [],
          rankedCodes: [],
          expectedRowIds,
          expectedCodes,
          isChitchat,
          topK: effectiveTopK,
          latencyMs: 0,
          error: `已中止(${fatalLlmError})`,
        });
      } else {
        const messages = buildLlmRecallMessages_ACU(
          {
            currentInput: tc.currentInput,
            recentTurns: effectiveRecentTurns,
            locationHint: tc.locationHint,
            backgroundContext: meta.backgroundText,
            topK: effectiveTopK,
          },
          meta.chronicleIndexText,
          promptTemplate,
        );

        const llmStart = performance.now();
        try {
          const resp = await llmInvoker({
            queryId: tc.id,
            dataset: tc.dataset,
            messages,
            topK: effectiveTopK,
            validCodes: meta.mapping.validCodes,
          });
          const measuredLatency =
            typeof resp.latencyMs === 'number' && Number.isFinite(resp.latencyMs)
              ? resp.latencyMs
              : performance.now() - llmStart;
          if (resp.model) {
            resolvedModelLabel = resp.model;
          }
          const promptTokens = resp.promptTokens ?? 0;
          const completionTokens = resp.completionTokens ?? 0;
          const totalTokens = resp.totalTokens ?? promptTokens + completionTokens;
          if (checkpointPath) {
            checkpointWriteChain = checkpointWriteChain.then(() =>
              appendLlmCheckpointRecord_ACU(checkpointPath, {
                queryId: tc.id,
                dataset: tc.dataset,
                model: resp.model || resolvedModelLabel,
                content: resp.content,
                latencyMs: measuredLatency,
                promptTokens,
                completionTokens,
                totalTokens,
                savedAt: new Date().toISOString(),
              }),
            );
            await checkpointWriteChain;
          }
          const parsedCodes = parseLlmRecallCodes_ACU(resp.content, meta.mapping.validCodes);
          const parsedRowIds = parsedCodes.map(
            (code) => meta.mapping.codeToRowId.get(code) || code,
          );
          llmOutcome = evaluateRankedOutcome_ACU({
            engine: 'llm_recall',
            rankedRowIds: parsedRowIds,
            rankedCodes: parsedCodes,
            expectedRowIds,
            expectedCodes,
            isChitchat,
            topK: effectiveTopK,
            latencyMs: measuredLatency,
            promptTokens,
            completionTokens,
            totalTokens,
            rawResponse: resp.content,
          });
        } catch (err) {
          const measuredLatency = performance.now() - llmStart;
          const message = err instanceof Error ? err.message : String(err);
          if (!fatalLlmError && /\bHTTP\s+(401|402)\b/i.test(message)) {
            fatalLlmError = message;
          }
          llmOutcome = evaluateRankedOutcome_ACU({
            engine: 'llm_recall',
            rankedRowIds: [],
            rankedCodes: [],
            expectedRowIds,
            expectedCodes,
            isChitchat,
            topK: effectiveTopK,
            latencyMs: measuredLatency,
            error: message,
          });
        }
      }
    }

    const { diffTag, hasDifference } = classifyQueryDiff_ACU(
      isChitchat,
      hybridOutcome,
      legacyOutcome,
      llmOutcome,
    );

    const resultEntry: ComparisonPerQueryResult_ACU = {
      id: tc.id,
      suite: tc.suite,
      dataset: tc.dataset,
      category: tc.category,
      difficulty: tc.difficulty,
      description: tc.description,
      currentInput: tc.currentInput,
      effectiveRecentTurns,
      isChitchat,
      expectedRowIds,
      expectedCodes,
      rationale: tc.rationale,
      engines: {
        hybrid_algo: hybridOutcome,
        legacy_sparse: legacyOutcome,
        ...(llmOutcome ? { llm_recall: llmOutcome } : {}),
      },
      diffTag,
      hasDifference,
      ...(worldbookStats ? { worldbookStats } : {}),
    };

    perQueryResults[index] = resultEntry;
    completedCount += 1;
    if (typeof onQueryComplete === 'function') {
      onQueryComplete(completedCount, queries.length, resultEntry);
    }
  };

  if (effectiveConcurrency <= 1 || queries.length <= 1) {
    for (let i = 0; i < queries.length; i += 1) {
      await evaluateSingleQuery(i);
    }
  } else {
    let nextIndex = 0;
    const workerCount = Math.min(effectiveConcurrency, queries.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const current = nextIndex;
        nextIndex += 1;
        if (current >= queries.length) break;
        await evaluateSingleQuery(current);
      }
    });
    await Promise.all(workers);
  }

  await checkpointWriteChain;

  const maxPromptTokens = perQueryResults.reduce(
    (max, r) => Math.max(max, r.engines.llm_recall?.promptTokens ?? 0),
    0,
  );
  const worldbookLore =
    effectiveWorldbookTokens > 0
      ? computeWorldbookLoreSummary_ACU(effectiveWorldbookTokens, perQueryResults)
      : undefined;

  const standardResults = perQueryResults.filter((r) => r.suite === 'standard');
  const stressResults = perQueryResults.filter((r) => r.suite === 'stress');

  const groups = {
    standard: buildGroupSummary_ACU(
      'standard',
      `常规基准题 (${standardResults.length} 题)`,
      standardResults,
      llmEnabled,
    ),
    stress: buildGroupSummary_ACU(
      'stress',
      `高难度加压题 (${stressResults.length} 题)`,
      stressResults,
      llmEnabled,
    ),
    all: buildGroupSummary_ACU(
      'all',
      `全量总计 (${perQueryResults.length} 题)`,
      perQueryResults,
      llmEnabled,
    ),
  };

  const stressByCategory = buildStressCategoryBreakdown_ACU(stressResults, llmEnabled);
  const diffEntries = perQueryResults.filter((r) => r.hasDifference);

  const partialReport: Omit<ComparisonBenchmarkReport_ACU, 'markdownReport'> = {
    topK: effectiveTopK,
    llmEnabled,
    llmModelLabel: resolvedModelLabel,
    concurrency: effectiveConcurrency,
    ...(contextLimit !== undefined ? { contextLimit } : {}),
    ...(llmMaxTokens !== undefined ? { llmMaxTokens } : {}),
    ...(llmTemperature !== undefined ? { llmTemperature } : {}),
    maxPromptTokens,
    ...(worldbookLore ? { worldbookLore } : {}),
    groups,
    stressByCategory,
    perQueryResults,
    diffEntries,
  };

  return {
    ...partialReport,
    markdownReport: formatComparisonReportMarkdown_ACU(partialReport),
  };
}

// ============================================================================
// 6. Markdown 对比报表渲染
// ============================================================================

function formatPct_ACU(value: number | null, numerator?: number, denominator?: number): string {
  if (value === null) return 'N/A';
  const pct = `${(value * 100).toFixed(1)}%`;
  if (numerator !== undefined && denominator !== undefined) {
    return `${pct} (${numerator}/${denominator})`;
  }
  return pct;
}

function formatScore_ACU(value: number | null): string {
  return value === null ? 'N/A' : value.toFixed(4);
}

function formatEngineDisplayName_ACU(engine: ComparisonEngineName_ACU): string {
  switch (engine) {
    case 'hybrid_algo':
      return '纯算法 (`hybrid_algo`)';
    case 'legacy_sparse':
      return '旧稀疏 (`legacy_sparse`)';
    case 'llm_recall':
      return 'LLM 召回 (`llm_recall`)';
  }
}

function formatTokensCell_ACU(metrics: EngineGroupMetrics_ACU): string {
  if (metrics.engine !== 'llm_recall') return '0 (本地零消耗)';
  return `${metrics.totalTokens} (均 ${metrics.avgTokensPerQuery.toFixed(0)}/题; in=${metrics.totalPromptTokens}, out=${metrics.totalCompletionTokens})`;
}

function formatOutcomeSummary_ACU(
  outcome: EnginePerQueryOutcome_ACU | undefined,
  isChitchat: boolean,
): string {
  if (!outcome) return '-';
  if (outcome.error) return `ERR: ${outcome.error.slice(0, 40)}`;
  if (isChitchat) {
    return outcome.falsePositive
      ? `FP [${outcome.topKCodes.slice(0, 3).join(',')}]`
      : 'OK (NONE)';
  }
  const previewCodes =
    outcome.topKCodes.length > 6
      ? `${outcome.topKCodes.slice(0, 6).join(',')},...+${outcome.topKCodes.length - 6}`
      : outcome.topKCodes.join(',');
  const codes = previewCodes.length > 0 ? previewCodes : '(空)';
  if (outcome.hitAtK) {
    return `HIT@R${outcome.firstHitRank} [${codes}]`;
  }
  return `MISS [${codes}]`;
}

export function formatComparisonReportMarkdown_ACU(
  report: Omit<ComparisonBenchmarkReport_ACU, 'markdownReport'>,
): string {
  const lines: string[] = [];
  const k = report.topK;
  const hasCustomKColumn = k !== 5 && k !== 10 && k !== 20;

  lines.push('# 纯算法 vs 旧稀疏 vs LLM 逻辑召回对比评测报告');
  lines.push('');
  lines.push(`- **主截断 Top-K**: \`Top-${k}\`（同步统计 \`Recall@5\` / \`Recall@10\` / \`Recall@20\` / \`MRR\`）`);
  lines.push(
    `- **评测规模**: 常规结构化正例 ${report.groups.standard.positiveCount} 题 + 纯闲聊抗噪 ${report.groups.standard.chitchatCount} 题 + 高难加压 ${report.groups.stress.queryCount} 题 = 共 ${report.groups.all.queryCount} 题`,
  );
  lines.push(
    '- **公平对照口径（统一「酒馆正文 + 用户输入」）**: 全部题目均以一致的「上一轮酒馆助手正文（缺省助手楼层由确定性零泄题场景 RP 正文补全）+ 本轮用户输入」同时送入三路引擎——`hybrid_algo` 接收 `recentTurns + currentInput`（正例 `recentFixedCount=0`，闲聊 `recentFixedCount=3` 验空）；`legacy_sparse` 合并近 2 轮酒馆正文与用户输入做稀疏 BM25；`llm_recall` 接收 `$7`（酒馆正文/前文）+ `$8`（用户输入）+ `$5`（真实世界书「纪要索引」目录：仅概览 + 编码索引，不泄露正文/对话/召回标签）',
  );
  const llmParamBits: string[] = [];
  if (report.llmTemperature !== undefined) llmParamBits.push(`temperature=${report.llmTemperature}`);
  if (report.llmMaxTokens !== undefined) llmParamBits.push(`max_tokens=${report.llmMaxTokens}`);
  if (report.contextLimit !== undefined) {
    const budgetNote =
      report.maxPromptTokens > 0
        ? ` (实测峰值输入 ${report.maxPromptTokens} / ${report.contextLimit} tokens)`
        : '';
    llmParamBits.push(`contextLimit=${report.contextLimit}${budgetNote}`);
  }
  if (report.concurrency > 1) llmParamBits.push(`concurrency=${report.concurrency}`);
  const llmParamSuffix = llmParamBits.length > 0 ? ` [${llmParamBits.join(', ')}]` : '';
  lines.push(
    `- **LLM 对照状态**: ${report.llmEnabled ? `已启用 (\`${report.llmModelLabel}\`)${llmParamSuffix}` : '未配置 API Key（仅运行本地两路对照）'}`,
  );
  if (report.worldbookLore?.enabled) {
    const wb = report.worldbookLore;
    const measuredNote =
      wb.maxMeasuredPromptTokens > 0
        ? `；实测 \`prompt_tokens\` 均值 **${wb.avgMeasuredPromptTokens.toFixed(0)}** / 峰值 **${wb.maxMeasuredPromptTokens}**`
        : '';
    lines.push(
      `- **动态世界书注入 ($1 \`<世界书背景设定>\`)**: 已启用（目标 ${wb.targetTokens} TK；均 ${wb.avgEntryCount.toFixed(1)} 条 = 蓝灯常驻 ${wb.avgConstantEntries.toFixed(1)} 条 + 绿灯动态 ${wb.avgDynamicEntries.toFixed(1)} 条 [其中关键词直触 ${wb.avgMatchedKeywordEntries.toFixed(1)} 条]；均 ${wb.avgCharCount.toFixed(0)} 字 / 估算 ${wb.avgEstimatedTokens.toFixed(0)} TK；相邻题动态差异率 ${(wb.avgDynamicDiffRate * 100).toFixed(1)}%${measuredNote}；纯算法与旧稀疏零消耗）`,
    );
  }
  lines.push('');

  // 核心主表：以 LLM 召回为标准的一致性评估（LLM-as-Reference）
  if (report.llmEnabled && report.groups.all.llmReference) {
    lines.push('## 核心主表：以 LLM 召回为标准的一致性评估（LLM-as-Reference）');
    lines.push('');
    lines.push(
      `> 以 \`${report.llmModelLabel}\` 实际召回的 Top-${k} 编码集合 \`L\` 为参照标准，评估纯算法（\`hybrid_algo\`）与旧稀疏（\`legacy_sparse\`）与真实 LLM 召回结果的重合度与判空一致性。`,
    );
    lines.push('');
    lines.push(
      `| 评测分组 | 引擎 | LLM全集覆盖率 (Overlap@${k}) | 平均重合条数 | LLM Top-5 覆盖率@20 | LLM Top-10 覆盖率@20 | LLM Top-1 命中率@20 / @5 | Jaccard@${k} | LLM判空一致率 |`,
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const refGroups: ComparisonGroupSummary_ACU[] = [
      report.groups.all,
      report.groups.standard,
      report.groups.stress,
    ];
    for (const grp of refGroups) {
      if (grp.queryCount === 0 || !grp.llmReference) continue;
      for (const m of [grp.llmReference.hybrid_algo, grp.llmReference.legacy_sparse]) {
        const overlapCell =
          m.llmSetRecallAtK !== null ? `${(m.llmSetRecallAtK * 100).toFixed(1)}%` : 'N/A';
        const avgPairCell =
          m.llmNonEmptyCount > 0
            ? `${m.avgOverlapCount.toFixed(2)} / ${m.avgLlmCodeCount.toFixed(2)} 条`
            : 'N/A';
        const top5Cell =
          m.llmTop5CoverageAt20 !== null ? `${(m.llmTop5CoverageAt20 * 100).toFixed(1)}%` : 'N/A';
        const top10Cell =
          m.llmTop10CoverageAt20 !== null ? `${(m.llmTop10CoverageAt20 * 100).toFixed(1)}%` : 'N/A';
        const top1Cell =
          m.llmTop1HitAt20 !== null && m.llmTop1HitAt5 !== null
            ? `${(m.llmTop1HitAt20 * 100).toFixed(1)}% / ${(m.llmTop1HitAt5 * 100).toFixed(1)}%`
            : 'N/A';
        const jaccCell = m.jaccardAtK !== null ? `${(m.jaccardAtK * 100).toFixed(1)}%` : 'N/A';
        const emptyCell = formatPct_ACU(
          m.emptyAgreementRate,
          m.emptyAgreementCount,
          m.llmEmptyCount,
        );
        lines.push(
          `| ${grp.label} | ${formatEngineDisplayName_ACU(m.engine)} | ${overlapCell} | ${avgPairCell} | ${top5Cell} | ${top10Cell} | ${top1Cell} | ${jaccCell} | ${emptyCell} |`,
        );
      }
    }
    lines.push('');
  }

  const groupList: ComparisonGroupSummary_ACU[] = [
    report.groups.standard,
    report.groups.stress,
    report.groups.all,
  ];

  for (const group of groupList) {
    if (group.queryCount === 0) continue;
    lines.push(`## ${group.label}`);
    lines.push('');
    if (hasCustomKColumn) {
      lines.push(
        `| 引擎 | Recall@5 | Recall@10 | Recall@20 | Recall@${k} | MRR | 闲聊假阳性率 | 平均延迟 (ms) | Token 消耗 | 错误数 |`,
      );
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    } else {
      lines.push(
        '| 引擎 | Recall@5 | Recall@10 | Recall@20 | MRR | 闲聊假阳性率 | 平均延迟 (ms) | Token 消耗 | 错误数 |',
      );
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    }

    const orderedMetrics: EngineGroupMetrics_ACU[] = [
      group.engines.hybrid_algo,
      group.engines.legacy_sparse,
      ...(group.engines.llm_recall ? [group.engines.llm_recall] : []),
    ];

    for (const m of orderedMetrics) {
      const r5Cell = formatPct_ACU(m.recallAt5, m.hitsAt5, m.positiveCount);
      const r10Cell = formatPct_ACU(m.recallAt10, m.hitsAt10, m.positiveCount);
      const r20Cell = formatPct_ACU(m.recallAt20, m.hitsAt20, m.positiveCount);
      const rKCell = formatPct_ACU(m.recallAtK, m.hitsAtK, m.positiveCount);
      const mrrCell = formatScore_ACU(m.mrr);
      const fpCell = formatPct_ACU(
        m.chitchatFalsePositiveRate,
        m.chitchatFalsePositives,
        m.chitchatCount,
      );
      const latencyCell = `${m.avgLatencyMs.toFixed(2)} ms`;
      const tokensCell = formatTokensCell_ACU(m);
      const errorCell = String(m.errorCount);
      if (hasCustomKColumn) {
        lines.push(
          `| ${formatEngineDisplayName_ACU(m.engine)} | ${r5Cell} | ${r10Cell} | ${r20Cell} | ${rKCell} | ${mrrCell} | ${fpCell} | ${latencyCell} | ${tokensCell} | ${errorCell} |`,
        );
      } else {
        lines.push(
          `| ${formatEngineDisplayName_ACU(m.engine)} | ${r5Cell} | ${r10Cell} | ${r20Cell} | ${mrrCell} | ${fpCell} | ${latencyCell} | ${tokensCell} | ${errorCell} |`,
        );
      }
    }
    lines.push('');
  }

  if (report.stressByCategory.length > 0) {
    lines.push('## 高难度加压题分维度表现');
    lines.push('');
    if (report.llmEnabled) {
      lines.push(
        '| 难度维度 | 题数 | hybrid_algo (R@5 / R@10 / R@20 / MRR) | legacy_sparse (R@5 / R@10 / R@20 / MRR) | llm_recall (R@5 / R@10 / R@20 / MRR) |',
      );
      lines.push('| --- | --- | --- | --- | --- |');
      for (const row of report.stressByCategory) {
        lines.push(
          `| \`${row.category}\` | ${row.queryCount} | ${(row.hybridRecallAt5 * 100).toFixed(1)}% / ${(row.hybridRecallAt10 * 100).toFixed(1)}% / ${(row.hybridRecallAt20 * 100).toFixed(1)}% / ${row.hybridMrr.toFixed(3)} | ${(row.legacyRecallAt5 * 100).toFixed(1)}% / ${(row.legacyRecallAt10 * 100).toFixed(1)}% / ${(row.legacyRecallAt20 * 100).toFixed(1)}% / ${row.legacyMrr.toFixed(3)} | ${((row.llmRecallAt5 ?? 0) * 100).toFixed(1)}% / ${((row.llmRecallAt10 ?? 0) * 100).toFixed(1)}% / ${((row.llmRecallAt20 ?? 0) * 100).toFixed(1)}% / ${(row.llmMrr ?? 0).toFixed(3)} |`,
        );
      }
    } else {
      lines.push(
        '| 难度维度 | 题数 | hybrid_algo (R@5 / R@10 / R@20 / MRR) | legacy_sparse (R@5 / R@10 / R@20 / MRR) |',
      );
      lines.push('| --- | --- | --- | --- |');
      for (const row of report.stressByCategory) {
        lines.push(
          `| \`${row.category}\` | ${row.queryCount} | ${(row.hybridRecallAt5 * 100).toFixed(1)}% / ${(row.hybridRecallAt10 * 100).toFixed(1)}% / ${(row.hybridRecallAt20 * 100).toFixed(1)}% / ${row.hybridMrr.toFixed(3)} | ${(row.legacyRecallAt5 * 100).toFixed(1)}% / ${(row.legacyRecallAt10 * 100).toFixed(1)}% / ${(row.legacyRecallAt20 * 100).toFixed(1)}% / ${row.legacyMrr.toFixed(3)} |`,
        );
      }
    }
    lines.push('');
  }

  lines.push(`## 逐题差异清单（共 ${report.diffEntries.length} / ${report.perQueryResults.length} 题存在差异或未命中）`);
  lines.push('');
  if (report.diffEntries.length === 0) {
    lines.push('所有题目在各引擎间结果完全一致。');
  } else {
    if (report.llmEnabled) {
      lines.push('| 题号 | 分组/类型 | 期望编码 | hybrid_algo | legacy_sparse | llm_recall | 差异结论 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- |');
      for (const item of report.diffEntries) {
        const expected = item.isChitchat ? 'NONE (闲聊)' : item.expectedCodes.join(',');
        lines.push(
          `| \`${item.id}\` | ${item.suite}/${item.category} | ${expected} | ${formatOutcomeSummary_ACU(item.engines.hybrid_algo, item.isChitchat)} | ${formatOutcomeSummary_ACU(item.engines.legacy_sparse, item.isChitchat)} | ${formatOutcomeSummary_ACU(item.engines.llm_recall, item.isChitchat)} | ${item.diffTag} |`,
        );
      }
    } else {
      lines.push('| 题号 | 分组/类型 | 期望编码 | hybrid_algo | legacy_sparse | 差异结论 |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      for (const item of report.diffEntries) {
        const expected = item.isChitchat ? 'NONE (闲聊)' : item.expectedCodes.join(',');
        lines.push(
          `| \`${item.id}\` | ${item.suite}/${item.category} | ${expected} | ${formatOutcomeSummary_ACU(item.engines.hybrid_algo, item.isChitchat)} | ${formatOutcomeSummary_ACU(item.engines.legacy_sparse, item.isChitchat)} | ${item.diffTag} |`,
        );
      }
    }
  }
  lines.push('');

  return lines.join('\n');
}

// ============================================================================
// 7. 独立 CLI 入口（未配置环境变量时降级本地双路 + 打印配置指引）
// ============================================================================

export function buildEnvSetupGuide_ACU(): string {
  return [
    '[提示] 未检测到完整的 LLM 对比评测环境变量，本次仅运行本地双路引擎（hybrid_algo vs legacy_sparse）。',
    '如需启用真实 LLM 逻辑召回三路对比，请配置以下 OpenAI 兼容环境变量后重跑：',
    '  PowerShell:',
    "    $env:ACU_LLM_BENCHMARK_BASE_URL='https://api.openai.com/v1'",
    "    $env:ACU_LLM_BENCHMARK_API_KEY='sk-xxxx'",
    "    $env:ACU_LLM_BENCHMARK_MODEL='gpt-4o-mini'",
    "    $env:ACU_LLM_BENCHMARK_TEMPERATURE='1'           # 可选",
    "    $env:ACU_LLM_BENCHMARK_MAX_TOKENS='8196'         # 可选",
    "    $env:ACU_LLM_BENCHMARK_CONTEXT_LIMIT='120000'    # 可选",
    "    $env:ACU_LLM_BENCHMARK_CONCURRENCY='6'           # 可选，默认 1",
    "    $env:ACU_LLM_BENCHMARK_LIMIT='1'                 # 可选，冒烟限制题数",
    "    $env:ACU_LLM_BENCHMARK_WORLDBOOK_TOKENS='35000'  # 可选，注入 3-4w TK 动态世界书设定",
    "    $env:ACU_LLM_BENCHMARK_CHECKPOINT='path/cp.jsonl' # 可选，JSONL 断点续跑缓存",
    "    $env:ACU_LLM_BENCHMARK_REPLAY_CHECKPOINT='path/cp.jsonl' # 可选，纯离线只读重放冻结 LLM 结果（零外网/零 API Key）",
    "    $env:ACU_LLM_BENCHMARK_REPLAY_ONLY='1'           # 可选，配合 CHECKPOINT 启用纯离线重放",
    "    $env:ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS='1' # 可选，启用 v3 一次性静态重处理召回标签（正文/概览/编码 100% 不变）",
    "    $env:ACU_LLM_BENCHMARK_OUT='path/to/report.md'   # 可选，写出完整 Markdown 报表",
    '  Bash:',
    '    export ACU_LLM_BENCHMARK_BASE_URL="https://api.openai.com/v1"',
    '    export ACU_LLM_BENCHMARK_API_KEY="sk-xxxx"',
    '    export ACU_LLM_BENCHMARK_MODEL="gpt-4o-mini"',
  ].join('\n');
}

async function writeReportToFile_ACU(filePath: string, content: string): Promise<void> {
  const fsModuleId = 'node:fs/promises';
  const pathModuleId = 'node:path';
  const fsMod = (await import(fsModuleId)) as {
    mkdir: (path: string, options?: { recursive?: boolean }) => Promise<string | undefined>;
    writeFile: (path: string, data: string, encoding: string) => Promise<void>;
  };
  const pathMod = (await import(pathModuleId)) as {
    dirname: (path: string) => string;
  };
  const dir = pathMod.dirname(filePath);
  if (dir) {
    await fsMod.mkdir(dir, { recursive: true });
  }
  await fsMod.writeFile(filePath, content, 'utf8');
}

export async function runCliBenchmark_ACU(
  env?: Record<string, string | undefined>,
): Promise<ComparisonBenchmarkReport_ACU> {
  const sourceEnv = env ?? getRuntimeProcess_ACU()?.env ?? {};
  const useV3ReprocessedTags =
    String(sourceEnv.ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS || '').trim() === '1' ||
    String(sourceEnv.ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS || '').trim().toLowerCase() === 'true';
  const baseWasteland = buildWastelandDataset_ACU();
  const baseFantasy = buildFantasyMysteryDataset_ACU();
  const wasteland = useV3ReprocessedTags ? buildV3ReprocessedDataset_ACU(baseWasteland) : baseWasteland;
  const fantasy = useV3ReprocessedTags ? buildV3ReprocessedDataset_ACU(baseFantasy) : baseFantasy;
  const datasets = { wasteland, fantasy };
  const allQueries = buildAllComparisonQueryCases_ACU(datasets);

  if (useV3ReprocessedTags) {
    console.log(
      '[LLM Benchmark] 已启用 ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS=1（v3-full：仅按精简新填表引导一次性静态重处理召回标签列，不含前因指针、线索线与可变伏笔状态，纪要正文/概览/编码及弱模型空标签行 100% 不变）',
    );
  }
  const replayConfig = resolveReplayCheckpointConfigFromEnv_ACU(sourceEnv);
  const envConfig = replayConfig ? null : resolveOpenAiBenchmarkConfigFromEnv_ACU(sourceEnv);
  const limit =
    replayConfig?.limit ??
    envConfig?.limit ??
    parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_LIMIT);
  const queries = limit !== undefined ? allQueries.slice(0, limit) : allQueries;
  const concurrency = replayConfig
    ? 1
    : (envConfig?.concurrency ??
      parseOptionalPositiveInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_CONCURRENCY) ??
      1);
  const reportOutPath =
    replayConfig?.reportOutPath ??
    envConfig?.reportOutPath ??
    (String(sourceEnv.ACU_LLM_BENCHMARK_OUT || '').trim() || undefined);
  const worldbookLoreTokens =
    replayConfig?.worldbookLoreTokens ??
    envConfig?.worldbookLoreTokens ??
    parseOptionalNonNegativeInt_ACU(sourceEnv.ACU_LLM_BENCHMARK_WORLDBOOK_TOKENS) ??
    0;
  const checkpointPath = replayConfig
    ? undefined
    : (envConfig?.checkpointPath ??
      (String(sourceEnv.ACU_LLM_BENCHMARK_CHECKPOINT || '').trim() || undefined));

  let llmInvoker: LlmRecallInvoker_ACU | null = null;
  let llmModelLabel = '未启用 (仅本地双路)';

  if (replayConfig) {
    const frozenMap = await loadLlmCheckpointForReplay_ACU(replayConfig.checkpointPath);
    const missingIds = queries.filter((q) => !frozenMap.has(q.id)).map((q) => q.id);
    if (missingIds.length > 0) {
      throw new Error(
        `Offline checkpoint replay "${replayConfig.checkpointPath}" is missing ${missingIds.length} queryId(s): ${missingIds.slice(0, 10).join(', ')}`,
      );
    }
    let inferredModel: string | undefined;
    for (const q of queries) {
      const m = frozenMap.get(q.id)?.model;
      if (m) {
        inferredModel = m;
        break;
      }
    }
    llmInvoker = createCheckpointReplayLlmRecallInvoker_ACU(frozenMap);
    llmModelLabel = replayConfig.modelLabel || inferredModel || 'checkpoint-replay';
    console.log(
      `[LLM Benchmark] 已启用纯离线 Checkpoint 重放模式（零外网请求/零 API Key）：model=${llmModelLabel}, checkpoint=${replayConfig.checkpointPath}, records=${frozenMap.size}, worldbookTokens=${worldbookLoreTokens}, queries=${queries.length}`,
    );
  } else if (envConfig) {
    llmInvoker = createOpenAiLlmRecallInvoker_ACU(envConfig);
    llmModelLabel = envConfig.model;
    console.log(
      `[LLM Benchmark] 已启用真实 LLM 对照：model=${envConfig.model}, endpoint=${normalizeChatCompletionsEndpoint_ACU(envConfig.baseUrl)}, temp=${envConfig.temperature}, max_tokens=${envConfig.maxTokens ?? 'default'}, contextLimit=${envConfig.contextLimit ?? 'unset'}, worldbookTokens=${worldbookLoreTokens}, checkpoint=${checkpointPath ? 'enabled' : 'disabled'}, concurrency=${concurrency}, queries=${queries.length}`,
    );
  } else {
    console.log(buildEnvSetupGuide_ACU());
    console.log('');
  }

  const topKRaw = Number(sourceEnv.ACU_LLM_BENCHMARK_TOP_K);
  const cliTopK =
    Number.isFinite(topKRaw) && topKRaw >= 1 ? Math.floor(topKRaw) : DEFAULT_BENCHMARK_TOP_K_ACU;

  const report = await runComparisonBenchmark_ACU({
    datasets,
    queries,
    llmInvoker,
    topK: cliTopK,
    llmModelLabel,
    concurrency,
    contextLimit: envConfig?.contextLimit,
    llmMaxTokens: envConfig?.maxTokens,
    llmTemperature: envConfig?.temperature,
    worldbookLoreTokens,
    checkpointPath,
    onQueryComplete: envConfig
      ? (completed, total, res) => {
          const llm = res.engines.llm_recall;
          const status = llm?.error
            ? `ERR(${llm.error.slice(0, 80)})`
            : res.isChitchat
              ? llm?.falsePositive
                ? 'FP'
                : 'OK(NONE)'
              : llm?.hitAtK
                ? `HIT@R${llm.firstHitRank}`
                : 'MISS';
          console.log(
            `[Progress ${completed}/${total}] ${res.id} (${res.suite}/${res.category}) -> llm=${status}, latency=${(llm?.latencyMs ?? 0).toFixed(0)}ms, promptTk=${llm?.promptTokens ?? 0}, totalTk=${llm?.totalTokens ?? 0}`,
          );
        }
      : undefined,
  });

  if (reportOutPath) {
    await writeReportToFile_ACU(reportOutPath, report.markdownReport);
    console.log(`[LLM Benchmark] 完整 Markdown 报表已写入: ${reportOutPath}`);
  }

  console.log(report.markdownReport);
  return report;
}

function isDirectCliInvocation_ACU(): boolean {
  const proc = getRuntimeProcess_ACU();
  if (!proc) return false;
  if (proc.env?.VITEST || proc.env?.NODE_ENV === 'test') return false;
  const entries = (proc.argv ?? []).slice(1);
  return entries.some((entry) => {
    const normalizedEntry = String(entry || '').replace(/\\/g, '/').toLowerCase();
    return (
      normalizedEntry.endsWith('/scripts/benchmark-hybrid-vs-llm.ts') ||
      normalizedEntry === 'scripts/benchmark-hybrid-vs-llm.ts' ||
      normalizedEntry.endsWith('/scripts/benchmark-hybrid-vs-llm.js')
    );
  });
}

if (isDirectCliInvocation_ACU()) {
  try {
    if (getRuntimeProcess_ACU()?.argv?.includes('--help')) {
      console.log(buildEnvSetupGuide_ACU());
    } else {
      await runCliBenchmark_ACU();
    }
  } catch (err) {
    console.error('[LLM Benchmark] 执行失败:', err);
    const proc = getRuntimeProcess_ACU();
    if (proc) proc.exitCode = 1;
  }
}
