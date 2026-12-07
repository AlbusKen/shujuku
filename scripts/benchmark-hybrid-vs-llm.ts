import {
  clearConfidencePoolCache_ACU,
  clearScorerCorpusCache_ACU,
  extractTableCorpus_ACU,
  runHybridAlgoRecall_ACU,
  type HybridAlgoQueryTurn_ACU,
} from '../src/service/hybrid-algo-recall';
import {
  clearBm25CorpusCache_ACU,
  sparseSearchBm25_ACU,
  type SummaryHybridCandidate_ACU,
} from '../src/service/vector/summary-vector-hybrid-retrieval';
import {
  DEFAULT_PLOT_PROMPT_GROUP_ACU,
  DEFAULT_TIME_RECALL_PLOT_PRESET_ACU,
} from '../src/shared/defaults-json.js';
import {
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  isHybridAlgoRecallTagColumn_ACU,
} from '../src/shared/models/hybrid-algo-mode-model';

export const DEFAULT_BENCHMARK_TOP_K_ACU = HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU;
import {
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
} from '../tests/fixtures/hybrid-algo-recall/benchmark-datasets';
import {
  buildAllComparisonQueryCases_ACU,
  type ComparisonQueryCase_ACU,
  type ComparisonQuerySuite_ACU,
} from '../tests/fixtures/hybrid-algo-recall/stress-queries';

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
}

export interface ComparisonBenchmarkReport_ACU {
  topK: number;
  llmEnabled: boolean;
  llmModelLabel: string;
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
// 4. OpenAI 兼容接口调用器（环境变量读取 + 耗时与 Token 统计）
// ============================================================================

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

  return {
    baseUrl,
    apiKey,
    model,
    temperature: Number.isFinite(temperatureRaw) ? temperatureRaw : 0,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 60000,
  };
}

export function normalizeChatCompletionsEndpoint_ACU(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export function createOpenAiLlmRecallInvoker_ACU(
  config: OpenAiBenchmarkEnvConfig_ACU,
  fetchImpl?: typeof fetch,
): LlmRecallInvoker_ACU {
  const endpoint = normalizeChatCompletionsEndpoint_ACU(config.baseUrl);
  const effectiveFetch = fetchImpl ?? globalThis.fetch;

  return async (request: LlmRecallInvokeRequest_ACU): Promise<LlmRecallInvokeResponse_ACU> => {
    const start = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);

    try {
      const response = await effectiveFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages: request.messages,
          temperature: config.temperature,
        }),
        signal: controller.signal,
      });

      const elapsedMs = performance.now() - start;
      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(
          `HTTP ${response.status} ${response.statusText}${errorText ? `: ${errorText.slice(0, 240)}` : ''}`,
        );
      }

      const payload = (await response.json()) as {
        model?: string;
        choices?: { message?: { content?: string } }[];
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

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
    } finally {
      clearTimeout(timer);
    }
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
      falsePositive: rankedRowIds.length > 0 || rankedCodes.length > 0,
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
  };
}

function classifyQueryDiff_ACU(
  isChitchat: boolean,
  hybrid: EnginePerQueryOutcome_ACU,
  legacy: EnginePerQueryOutcome_ACU,
  llm?: EnginePerQueryOutcome_ACU,
): { diffTag: string; hasDifference: boolean } {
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

/**
 * 并排运行三路召回引擎（`hybrid_algo`、`legacy_sparse`、`llm_recall`），
 * 产出分组量化指标（常规题 / 高难度加压题 / 全量总计，同时含 Recall@5 / Recall@10 / Recall@20 / MRR）、
 * 难度分类拆解、逐题差异清单与 Markdown 对比报表。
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
  } = options;

  const effectiveTopK = Math.max(1, Math.floor(Number(topK) || DEFAULT_BENCHMARK_TOP_K_ACU));
  const retrievalLimit = Math.max(20, effectiveTopK);
  const llmEnabled = typeof llmInvoker === 'function';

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

  const perQueryResults: ComparisonPerQueryResult_ACU[] = [];
  let resolvedModelLabel = llmModelLabel;

  for (const tc of queries) {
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

    // 1. 纯算法引擎（hybrid_algo）
    const hybridStart = performance.now();
    const hybridResult = runHybridAlgoRecall_ACU({
      tableData: meta.tableData,
      currentInput: tc.currentInput,
      recentTurns: tc.recentTurns,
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

    // 2. 旧稀疏检索对照（legacy_sparse BM25）
    const legacyStart = performance.now();
    const legacyResults = sparseSearchBm25_ACU(
      tc.currentInput,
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
    if (llmEnabled && llmInvoker) {
      const messages = buildLlmRecallMessages_ACU(
        {
          currentInput: tc.currentInput,
          recentTurns: tc.recentTurns,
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
          promptTokens: resp.promptTokens ?? 0,
          completionTokens: resp.completionTokens ?? 0,
          totalTokens:
            resp.totalTokens ?? (resp.promptTokens ?? 0) + (resp.completionTokens ?? 0),
          rawResponse: resp.content,
        });
      } catch (err) {
        const measuredLatency = performance.now() - llmStart;
        const message = err instanceof Error ? err.message : String(err);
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

    const { diffTag, hasDifference } = classifyQueryDiff_ACU(
      isChitchat,
      hybridOutcome,
      legacyOutcome,
      llmOutcome,
    );

    perQueryResults.push({
      id: tc.id,
      suite: tc.suite,
      dataset: tc.dataset,
      category: tc.category,
      difficulty: tc.difficulty,
      description: tc.description,
      currentInput: tc.currentInput,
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
    });
  }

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
    '- **公平对照口径**: 正例排序均关闭近期保底（`recentFixedCount=0`）并采用统一候选上限；闲聊抗噪启用默认 `recentFixedCount=3` 检验 `rankedRowIds` 为空；LLM 仅获取真实世界书「纪要索引」目录（概览 + 编码索引，不泄露正文/对话/召回标签）',
  );
  lines.push(`- **LLM 对照状态**: ${report.llmEnabled ? `已启用 (\`${report.llmModelLabel}\`)` : '未配置 API Key（仅运行本地两路对照）'}`);
  lines.push('');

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
        `| 引擎 | Recall@5 | Recall@10 | Recall@20 | Recall@${k} | MRR | 闲聊假阳性率 | 平均延迟 (ms) | Token 消耗 |`,
      );
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    } else {
      lines.push(
        '| 引擎 | Recall@5 | Recall@10 | Recall@20 | MRR | 闲聊假阳性率 | 平均延迟 (ms) | Token 消耗 |',
      );
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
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
      if (hasCustomKColumn) {
        lines.push(
          `| ${formatEngineDisplayName_ACU(m.engine)} | ${r5Cell} | ${r10Cell} | ${r20Cell} | ${rKCell} | ${mrrCell} | ${fpCell} | ${latencyCell} | ${tokensCell} |`,
        );
      } else {
        lines.push(
          `| ${formatEngineDisplayName_ACU(m.engine)} | ${r5Cell} | ${r10Cell} | ${r20Cell} | ${mrrCell} | ${fpCell} | ${latencyCell} | ${tokensCell} |`,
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
    '  Bash:',
    '    export ACU_LLM_BENCHMARK_BASE_URL="https://api.openai.com/v1"',
    '    export ACU_LLM_BENCHMARK_API_KEY="sk-xxxx"',
    '    export ACU_LLM_BENCHMARK_MODEL="gpt-4o-mini"',
  ].join('\n');
}

export async function runCliBenchmark_ACU(
  env?: Record<string, string | undefined>,
): Promise<ComparisonBenchmarkReport_ACU> {
  const wasteland = buildWastelandDataset_ACU();
  const fantasy = buildFantasyMysteryDataset_ACU();
  const datasets = { wasteland, fantasy };
  const queries = buildAllComparisonQueryCases_ACU(datasets);

  const envConfig = resolveOpenAiBenchmarkConfigFromEnv_ACU(env);
  let llmInvoker: LlmRecallInvoker_ACU | null = null;
  let llmModelLabel = '未启用 (仅本地双路)';

  if (envConfig) {
    llmInvoker = createOpenAiLlmRecallInvoker_ACU(envConfig);
    llmModelLabel = envConfig.model;
    console.log(
      `[LLM Benchmark] 已启用真实 LLM 对照：model=${envConfig.model}, endpoint=${normalizeChatCompletionsEndpoint_ACU(envConfig.baseUrl)}`,
    );
  } else {
    console.log(buildEnvSetupGuide_ACU());
    console.log('');
  }

  const sourceEnv = env ?? getRuntimeProcess_ACU()?.env ?? {};
  const topKRaw = Number(sourceEnv.ACU_LLM_BENCHMARK_TOP_K);
  const cliTopK =
    Number.isFinite(topKRaw) && topKRaw >= 1 ? Math.floor(topKRaw) : DEFAULT_BENCHMARK_TOP_K_ACU;

  const report = await runComparisonBenchmark_ACU({
    datasets,
    queries,
    llmInvoker,
    topK: cliTopK,
    llmModelLabel,
  });

  console.log(report.markdownReport);
  return report;
}

function isDirectCliInvocation_ACU(): boolean {
  const proc = getRuntimeProcess_ACU();
  if (!proc) return false;
  if (proc.env?.VITEST || proc.env?.NODE_ENV === 'test') return false;
  const entry = proc.argv?.[1];
  if (!entry) return false;
  const normalizedEntry = entry.replace(/\\/g, '/').toLowerCase();
  return (
    normalizedEntry.endsWith('/scripts/benchmark-hybrid-vs-llm.ts') ||
    normalizedEntry === 'scripts/benchmark-hybrid-vs-llm.ts' ||
    normalizedEntry.endsWith('/scripts/benchmark-hybrid-vs-llm.js')
  );
}

if (isDirectCliInvocation_ACU()) {
  runCliBenchmark_ACU().catch((err) => {
    console.error('[LLM Benchmark] 执行失败:', err);
    const proc = getRuntimeProcess_ACU();
    if (proc) proc.exitCode = 1;
  });
}
