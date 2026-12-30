/**
 * service/continuation/agent/agent-placeholder-resolver.ts — 读写集占位符解析
 *
 * 读集 token 只是资料接口标识符，不是提示词 token：解析结果统一汇成一块材料文本，
 * 通过单个 `$AGENT_READ_MATERIALS` 注入子代理提示词。这样动态表名（$TABLE:xxx）
 * 不需要扩展提示词渲染器的固定 token 表。
 */

import type { StageTurn_ACU, StageTurnPacing_ACU } from '../model';
import { describeStageTempo_ACU } from '../outline-schema';
import type { ContinuationAgentExecutionContext_ACU } from '../stage-execution-engine';
import {
  AGENT_STORY_TAIL_FLOORS_DEFAULT_ACU,
  AGENT_STORY_WINDOW_DEFAULT_ACU,
  type AgentModuleSnapshot_ACU,
  type AgentReadFence_ACU,
  type AgentReadFenceProof_ACU,
  AGENT_MODULE_FIELD_MATRIX_ACU,
} from './agent-model';
import {
  readAgentModuleFoldState_ACU,
  renderAgentChronology_ACU,
  renderAgentChronologyByIds_ACU,
  renderAgentConstraintsByIds_ACU,
  renderAgentHooksByIds_ACU,
  renderAgentInfoGapByIds_ACU,
  renderAgentStoryArcByIds_ACU,
  renderAgentWebRefsByIds_ACU,
} from './agent-module-store';
import { AGENT_TABLE_ALIASES_ACU, findAgentSheetsByAliases_ACU, renderAgentTableByAliases_ACU, renderAgentTableByName_ACU, type AgentTableRowRange_ACU } from './agent-tables';
import {
  buildEmptyAgentWorldbookSnapshot_ACU,
  renderAgentWorldbookEntries_ACU,
  type AgentWorldbookSnapshot_ACU,
} from './agent-worldbook-read';
import { normalizeAmCode_ACU } from '../worldbook-context';
import { applyContextTagFilters_ACU } from '../../runtime/helpers-context-tags';
import { renderAgentUserRequirements_ACU } from './agent-user-requirements';
import { isAiMessage_ACU } from '../../runtime/message-handler';
import * as stateManager_ACU from '../../runtime/state-manager';
import * as fillModeGate_ACU from '../../fill-mode/fill-mode-gate';
import * as hybridAlgoRuntime_ACU from '../../hybrid-algo-recall/runtime';
import type { HybridAlgoRecallDiagnosticSnapshot_ACU } from '../../hybrid-algo-recall/runtime';

export const AGENT_TABLE_TOKEN_PREFIX_ACU = '$TABLE:';
export const AGENT_STORY_RANGE_TOKEN_PREFIX_ACU = '$STORY_RANGE:';
export const AGENT_WORLDBOOK_TOKEN_PREFIX_ACU = '$WORLDBOOK:';

/** 每条虚拟/模块/表占位符对应的人类可读标题，进入材料块的分节标题。 */
const READ_TOKEN_TITLES_ACU: Record<string, string> = {
  $STORY_TEXT: '已经发生的小说正文（只含 AI 楼层）',
  $STORY_CATALOG: '正文楼层索引',
  $STORY_OVERVIEW: '事件概览（纪要表逐轮）',
  $STORY_TAIL: '最近正文（尾部全文楼层）',
  $HISTORY_UNSETTLED: '尚未结算的真实历史',
  $OUTLINE_WINDOW: '当前大纲窗口',
  $CURRENT_TURN_GOAL: '本轮目标',
  $CURRENT_TURN_PACING: '本轮节奏',
  $USER_INTENT: '用户的初始要求',
  $USER_REQUIREMENTS: '用户对任务曾经提过的要求',
  $STORY_ARC: '故事总纲',
  $HOOKS_LEDGER: '伏笔账本',
  $INFO_GAP: '认知与信息差时间线',
  $ACTIVE_CONSTRAINTS: '长期约束',
  $CHRONOLOGY: '故事年代学账本',
  $WEB_REFS: '百科资料库',
  $TABLE_GLOBAL: '全局数据表',
  $TABLE_CHARACTERS: '角色表',
  $TABLE_CHRONICLES: '纪要表',
};

/** 续写侧的上下文标签提取/排除规则（与剧情推进共用 applyContextTagFilters_ACU 语义）。 */
export interface AgentContextRules_ACU {
  extractRules: { start: string; end: string }[];
  excludeRules: { start: string; end: string }[];
}

export interface AgentResolveContext_ACU {
  chat: any[];
  /** 运行起点的正文读集；资料字段仍从 chat 实时回读。 */
  storyChat?: any[];
  moduleSnapshot: AgentModuleSnapshot_ACU;
  settledThroughIndex: number;
  execution: ContinuationAgentExecutionContext_ACU;
  originInstruction: string;
  /**
   * Agent 可读/可搜正文窗口：只有最近这么多 AI 楼层可以 read/search，
   * 更早的剧情脉络经事件概览与 $TABLE:纪要表 回溯。缺省用 AGENT_STORY_WINDOW_DEFAULT_ACU。
   */
  storyWindowFloors?: number;
  /** 固定注入全文的末尾 AI 楼层数（$STORY_TAIL）；缺省用 AGENT_STORY_TAIL_FLOORS_DEFAULT_ACU。 */
  storyTailFloors?: number;
  tableData?: unknown;
  /** 运行起点预取的世界书快照；缺省为不可用空快照（如测试环境）。 */
  worldbook?: AgentWorldbookSnapshot_ACU;
  /** 上下文提取/排除规则；缺省不做任何过滤。 */
  contextRules?: AgentContextRules_ACU;
  /** 本轮召回的 AM 码（取自最后一个用户楼层）；缺省为空。 */
  recallCodes?: readonly string[];
}

/** 正文渲染的最小入参：AgentResolveContext 结构性满足，大纲侧可用轻量对象直接调用。 */
export interface AgentStoryFloorSource_ACU {
  chat: any[];
  storyChat?: any[];
  storyWindowFloors?: number;
  storyTailFloors?: number;
  contextRules?: AgentContextRules_ACU;
}

function applyAgentContextRules_ACU(text: string, rules?: AgentContextRules_ACU): string {
  if (!rules || (!rules.extractRules.length && !rules.excludeRules.length)) return text;
  return applyContextTagFilters_ACU(text, { extractTags: '', extractRules: rules.extractRules, excludeTags: '', excludeRules: rules.excludeRules }).trim();
}

function messageText_ACU(message: any, rules?: AgentContextRules_ACU): string {
  return applyAgentContextRules_ACU(String(message?.mes ?? '').trim(), rules);
}

interface AgentStoryFloor_ACU {
  index: number;
  text: string;
}

function listAgentStoryFloors_ACU(source: AgentStoryFloorSource_ACU): AgentStoryFloor_ACU[] {
  const messages = source.storyChat ?? source.chat;
  const chat = Array.isArray(messages) ? messages : [];
  return chat
    .map((message, index) => ({ index, text: messageText_ACU(message, source.contextRules) }))
    .filter(item => chat[item.index] && !chat[item.index].is_user && item.text);
}

/** 与正文目录共用的 AI 正文楼层判断；证据校验不受读取窗口限制。 */
export function agentStoryEvidenceFloorIndexes_ACU(chat: any[]): ReadonlySet<number> {
  return new Set(listAgentStoryFloors_ACU({ chat }).map(floor => floor.index));
}

function agentStoryWindowSize_ACU(source: AgentStoryFloorSource_ACU): number {
  return Math.max(0, source.storyWindowFloors ?? AGENT_STORY_WINDOW_DEFAULT_ACU);
}

/** Agent 可读/可搜的正文窗口：最近 storyWindowFloors 个 AI 楼层。同时供搜索工具划定 story 域。 */
export function listAgentStoryWindowFloors_ACU(source: AgentStoryFloorSource_ACU): AgentStoryFloor_ACU[] {
  const window = agentStoryWindowSize_ACU(source);
  return window > 0 ? listAgentStoryFloors_ACU(source).slice(-window) : [];
}

/**
 * 从最后一个用户楼层提取本轮召回的 AM 码。
 * 剧情推进 AI 的召回结果（<recall>AMxxxx</recall> 等）就落在这层文本里，直接复用即可，
 * 不需要续写侧再发一次召回调用。取原始文本而非过滤后的文本：召回码可能位于会被规则剥掉的标签内。
 * @param chat 聊天数组
 * @returns 去重后的规范化 AM 码列表；没有用户楼层或无命中时为空数组
 */
export function extractAgentRecallCodesFromChat_ACU(chat: readonly any[]): string[] {
  const list = Array.isArray(chat) ? chat : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index];
    if (!message || !message.is_user) continue;
    const matches = String(message.mes ?? '').match(/AM\d+/gi) ?? [];
    return [...new Set(matches
      .map(code => normalizeAmCode_ACU(code))
      .filter((code): code is string => code !== null))];
  }
  return [];
}

/**
 * 解析当前对话用于 `$STORY_OVERVIEW` 展开纪要全文的召回 AM 码：
 * 1. 优先从最后一个用户楼层提取剧情推进写回的 AM 码；
 * 2. 提取不到且当前对话处于 `hybrid_algo` 模式时，回退读取最近一次混合算法召回诊断快照中
 *    与当前 `chatFileIdentifier + isolationKey` 严格匹配的 `selectedIndexCodes`（不跨聊串数据）；
 * 3. 非 `hybrid_algo` 模式或作用域不匹配时返回空数组，不误复用。
 */
export function resolveAgentRecallCodesForCurrentChat_ACU(chat: readonly any[]): string[] {
  const fromChat = extractAgentRecallCodesFromChat_ACU(chat);
  if (fromChat.length > 0) return fromChat;

  let isHybridAlgoMode = false;
  try {
    const fn = (fillModeGate_ACU as Record<string, unknown>).isHybridAlgoRecallEnabledForCurrentChat_ACU;
    isHybridAlgoMode = typeof fn === 'function' && Boolean((fn as () => unknown)());
  } catch {
    isHybridAlgoMode = false;
  }
  if (!isHybridAlgoMode) return [];

  let currentChatFileIdentifier = '';
  try {
    currentChatFileIdentifier = String((stateManager_ACU as Record<string, unknown>).currentChatFileIdentifier_ACU || '');
  } catch {
    currentChatFileIdentifier = '';
  }
  if (!currentChatFileIdentifier) return [];

  let currentIsolationKey = '';
  try {
    const getter = (stateManager_ACU as Record<string, unknown>).getCurrentIsolationKey_ACU;
    currentIsolationKey = typeof getter === 'function' ? String((getter as () => unknown)() || '') : '';
  } catch {
    currentIsolationKey = '';
  }

  let diagnostic: HybridAlgoRecallDiagnosticSnapshot_ACU | null = null;
  try {
    const getter = (hybridAlgoRuntime_ACU as Record<string, unknown>).getLastHybridAlgoRecallDiagnostic_ACU;
    diagnostic = typeof getter === 'function'
      ? (getter as () => HybridAlgoRecallDiagnosticSnapshot_ACU | null)()
      : null;
  } catch {
    diagnostic = null;
  }
  if (!diagnostic || !Array.isArray(diagnostic.selectedIndexCodes) || diagnostic.selectedIndexCodes.length === 0) {
    return [];
  }

  const diagChatId = String(diagnostic.chatFileIdentifier || '');
  const diagIsolationKey = String(diagnostic.isolationKey || '');
  if (diagChatId !== currentChatFileIdentifier || diagIsolationKey !== currentIsolationKey) {
    return [];
  }

  return [...new Set(diagnostic.selectedIndexCodes
    .map(code => normalizeAmCode_ACU(code))
    .filter((code): code is string => code !== null))];
}

function renderStoryFloors_ACU(floors: readonly AgentStoryFloor_ACU[]): string {
  return floors.map(floor => `【楼层 ${floor.index}】\n${floor.text}`).join('\n\n');
}

function storyOpening_ACU(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= 40 ? flat : `${flat.slice(0, 40)}…`;
}

/** 事件概览的最小入参。 */
export interface AgentStoryOverviewSource_ACU {
  tableData?: unknown;
  recallCodes?: readonly string[];
}

/** 定位纪要表的一列：按表头包含关系匹配候选名，命中第一个。 */
function findColumnIndex_ACU(header: readonly string[], candidates: readonly string[]): number {
  for (const candidate of candidates) {
    const index = header.findIndex(cell => cell.includes(candidate));
    if (index >= 0) return index;
  }
  return -1;
}

/** 事件概览的渲染选项。 */
export interface AgentStoryOverviewOptions_ACU {
  /**
   * 只保留最新的 N 行概览（按纪要表行序取尾部）。窗口外被本轮召回码命中的行不受截断
   * 影响——它们以纪要全文按行序前置展示，保证召回机制在截断下仍然完整。
   * 缺省为不限（主会话/大纲子代理/read 工具路径全量注入）。
   */
  maxRows?: number;
}

/**
 * 渲染事件概览：纪要表逐轮的「概览」列注入，命中本轮召回 AM 码的行升级为「纪要」全文。
 *
 * 这是主会话与策划类子代理掌握全局剧情脉络的固定来源——概览按剧情轮记录（每轮一行），
 * 与楼层号没有一一映射，精确正文要走 $STORY_RANGE 或楼层索引。
 * @param source 表格数据与本轮召回码
 * @param options 渲染选项；maxRows 见 AgentStoryOverviewOptions_ACU
 * @returns 概览文本；纪要表缺失/为空时如实说明
 */
export function renderAgentStoryOverview_ACU(source: AgentStoryOverviewSource_ACU, options?: AgentStoryOverviewOptions_ACU): string {
  const sheets = findAgentSheetsByAliases_ACU(AGENT_TABLE_ALIASES_ACU.chronicles, source.tableData);
  if (!sheets.length) {
    return '当前聊天没有纪要表，无法提供事件概览。剧情脉络只能依靠楼层索引与正文楼层本身。';
  }
  const recall = new Set((source.recallCodes ?? []).map(code => normalizeAmCode_ACU(code)).filter(Boolean));
  const maxRows = options?.maxRows && options.maxRows > 0 ? Math.floor(options.maxRows) : null;
  let anyExpanded = false;
  const sections = sheets.map(sheet => {
    if (!sheet.rows.length) return `表「${sheet.name}」存在但没有数据行。`;
    const codeColumn = findColumnIndex_ACU(sheet.header, ['编码索引', '编码']);
    const overviewColumn = findColumnIndex_ACU(sheet.header, ['概览', '概要']);
    const digestColumn = sheet.header.findIndex(cell => cell.includes('纪要') && !cell.includes('概'));
    const renderRow = (row: readonly string[], rowIndex: number): string => {
      const code = codeColumn >= 0 ? normalizeAmCode_ACU(row[codeColumn]) : null;
      const overview = overviewColumn >= 0 ? row[overviewColumn] : '';
      const digest = digestColumn >= 0 ? row[digestColumn] : '';
      const label = code ?? `第 ${rowIndex + 1} 行`;
      if (code && recall.has(code) && digest) {
        anyExpanded = true;
        return `- ${label}｜【纪要全文】${digest}`;
      }
      return `- ${label}｜${overview || digest || '（空行）'}`;
    };
    const windowStart = maxRows !== null ? Math.max(0, sheet.rows.length - maxRows) : 0;
    const windowLines = sheet.rows.slice(windowStart).map((row, offset) => renderRow(row, windowStart + offset));
    const parts: string[] = [];
    if (windowStart > 0) {
      parts.push(`更早的 ${windowStart} 轮概览已省略（对应「${sheet.name}」第 1-${windowStart} 行），需要时用 $TABLE:${sheet.name}:行区间 精读。`);
      // 窗口外被召回命中的行按行序前置：召回命中说明与本轮直接相关，不能被截断静默丢掉。
      const recalledEarlier = sheet.rows.slice(0, windowStart)
        .map((row, rowIndex) => ({ row, rowIndex }))
        .filter(({ row }) => {
          const code = codeColumn >= 0 ? normalizeAmCode_ACU(row[codeColumn]) : null;
          return code !== null && recall.has(code);
        });
      if (recalledEarlier.length) {
        parts.push(`以下为本轮召回命中的更早轮次（不受截断影响）：\n${recalledEarlier.map(({ row, rowIndex }) => renderRow(row, rowIndex)).join('\n')}`);
      }
    }
    parts.push(windowLines.join('\n'));
    const head = sheets.length > 1 ? `## 表「${sheet.name}」\n` : '';
    return `${head}${parts.join('\n\n')}`;
  });
  const expandedNote = anyExpanded
    ? '带【纪要全文】标记的行已按本轮召回码展开为详细纪要。'
    : '';
  return [
    '以下是纪要表的逐轮事件概览（每行对应一轮剧情，与楼层号无一一映射；需要某轮的详细纪要时用 $TABLE:纪要表:行区间 精读）：',
    ...sections,
    expandedNote,
  ].filter(Boolean).join('\n\n');
}

/**
 * 渲染最近正文：末尾 storyTailFloors 个 AI 楼层的全文（已过上下文提取/排除规则）。
 * 这是承接锚点——续写必须无缝衔接的最新正文。
 * @param source 正文楼层来源
 * @returns 逐楼全文；storyTailFloors=0 或无 AI 楼层时如实标注
 */
export function renderAgentStoryTail_ACU(source: AgentStoryFloorSource_ACU): string {
  const windowFloors = listAgentStoryWindowFloors_ACU(source);
  if (!windowFloors.length) return '当前没有可注入的正文楼层（聊天里还没有 AI 正文，或可读窗口为 0）。';
  const tailCount = Math.max(0, source.storyTailFloors ?? AGENT_STORY_TAIL_FLOORS_DEFAULT_ACU);
  if (tailCount === 0) return '未注入正文楼层全文（尾部楼层数设置为 0）。需要正文时用 $STORY_RANGE:起始楼-结束楼 读取。';
  const tailFloors = windowFloors.slice(-tailCount);
  return `最近 ${tailFloors.length} 楼全文（续写必须无缝衔接这里的结尾）：\n${renderStoryFloors_ACU(tailFloors)}`;
}

/**
 * 渲染正文楼层索引：纯索引，不含任何正文全文（全文见 $STORY_TAIL，脉络见 $STORY_OVERVIEW）。
 * 每楼一行「楼层号 + 约字数 + 读取地址」；纪要表缺失时退回附带开头摘要的形式以保底可导航。
 * @param source 正文楼层来源 + 表格数据（用于判断纪要表是否存在）
 * @returns 索引文本，进入主 Agent 骨架的 $STORY_CATALOG
 */
export function renderAgentStoryCatalog_ACU(source: AgentStoryFloorSource_ACU & { tableData?: unknown }): string {
  const allFloors = listAgentStoryFloors_ACU(source);
  if (!allFloors.length) return '当前聊天还没有 AI 产出的正文楼层。';
  const windowFloors = listAgentStoryWindowFloors_ACU(source);
  if (!windowFloors.length) return '正文可读窗口设置为 0 楼：正文楼层不可直接读取；剧情脉络请依靠事件概览与 $TABLE:纪要表。';
  const hiddenCount = allFloors.length - windowFloors.length;
  const headNote = hiddenCount > 0
    ? `更早的 ${hiddenCount} 个 AI 楼层不在可读窗口内；其剧情脉络请查看事件概览，或用 $TABLE:纪要表:行区间 精读对应纪要。`
    : '当前全部 AI 楼层都在可读窗口内。';
  const hasChronicleRows = findAgentSheetsByAliases_ACU(AGENT_TABLE_ALIASES_ACU.chronicles, source.tableData)
    .some(sheet => sheet.rows.length > 0);
  const lines = windowFloors.map(floor => hasChronicleRows
    ? `- 楼层 ${floor.index}｜约 ${floor.text.length} 字｜读取地址 $STORY_RANGE:${floor.index}-${floor.index}`
    : `- 楼层 ${floor.index}｜约 ${floor.text.length} 字｜开头：${storyOpening_ACU(floor.text)}｜读取地址 $STORY_RANGE:${floor.index}-${floor.index}`);
  return [
    `${headNote}\n可读窗口内的楼层索引（区间读取写 $STORY_RANGE:起始楼-结束楼；按内容找楼层用 search story）：`,
    lines.join('\n'),
    '注意：事件概览按剧情轮记录，与楼层号无一一映射；需要精确正文时按本索引区间读取。',
  ].join('\n');
}

/**
 * 按楼层区间读取窗口内的 AI 正文全文，支撑 `$STORY_RANGE:a-b`。
 * @param context 解析上下文
 * @param startRaw 起始楼层号
 * @param endRaw 结束楼层号
 * @returns 区间内逐楼全文；区间非法/落在窗口外时回灌可修正的错误文本
 */
export function renderAgentStoryRange_ACU(context: AgentResolveContext_ACU, startRaw: string, endRaw: string): string {
  const start = Number.parseInt(startRaw, 10);
  const end = Number.parseInt(endRaw, 10);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    return `楼层区间「${startRaw}-${endRaw}」不合法：写法为 $STORY_RANGE:起始楼-结束楼（两端都是楼层号，起始不大于结束）。可用楼层见正文目录。`;
  }
  const windowFloors = listAgentStoryWindowFloors_ACU(context);
  if (!windowFloors.length) return '正文可读窗口当前为空，无法读取正文；早期剧情脉络请查看事件概览或用 $TABLE:纪要表:行区间 精读。';
  const hit = windowFloors.filter(floor => floor.index >= start && floor.index <= end);
  if (!hit.length) {
    const first = windowFloors[0].index;
    const last = windowFloors[windowFloors.length - 1].index;
    return `区间 ${start}-${end} 内没有可读的 AI 楼层。可读窗口目前覆盖楼层 ${first}-${last}（只含 AI 楼）；更早的剧情脉络请查看事件概览或用 $TABLE:纪要表:行区间 精读。`;
  }
  return renderStoryFloors_ACU(hit);
}

/**
 * 未结算正文与目录、区间读取共用最近 AI 楼层窗口。
 * 返回实际处理起点，供工作流记录完成范围；窗口外的旧正文并不代表已被资料模块吸收。
 */
export function resolveAgentUnsettledStoryWindow_ACU(context: AgentResolveContext_ACU) {
  const allFloors = listAgentStoryFloors_ACU(context);
  const window = agentStoryWindowSize_ACU(context);
  const windowFloors = window > 0 ? allFloors.slice(-window) : [];
  const completion = context.moduleSnapshot.materialCompletion;
  const completedRange = completion
    && (completion.state === 'complete_changed' || completion.state === 'complete_no_change')
    && completion.rangeStartIndex >= 0 && completion.rangeEndIndex >= completion.rangeStartIndex
    ? completion : null;
  const boundary = context.moduleSnapshot.settlementBoundary?.startIndex ?? 0;
  const isUnsettled = (floor: AgentStoryFloor_ACU) => floor.index > context.settledThroughIndex
    && floor.index >= boundary
    && !(completedRange && floor.index >= completedRange.rangeStartIndex && floor.index <= completedRange.rangeEndIndex);
  const unsettledFloors = allFloors.filter(isUnsettled);
  const floors = windowFloors.filter(isUnsettled);
  const hiddenCount = unsettledFloors.length - floors.length;
  let startIndex = hiddenCount > 0
    ? floors[0]?.index ?? (context.storyChat ?? context.chat).length
    : Math.max(boundary, context.settledThroughIndex + 1);
  // 最近窗口已完成后，只处理其后新增的正文；保留连续水位与窗口完成区间的区别。
  if (floors.length && completedRange && windowFloors[0].index >= completedRange.rangeStartIndex
    && windowFloors[0].index <= completedRange.rangeEndIndex
    && floors[0].index > completedRange.rangeEndIndex) {
    startIndex = completedRange.rangeEndIndex + 1;
  }
  if (!floors.length) startIndex = Math.max(boundary, windowFloors[0]?.index ?? (context.storyChat ?? context.chat).length);
  return { floors, hiddenCount, startIndex };
}

function renderUnsettledWindow_ACU(selection: ReturnType<typeof resolveAgentUnsettledStoryWindow_ACU>): string {
  if (!selection.hiddenCount && !selection.floors.length) {
    return '没有尚未结算的真实历史；当前正文已完成结算。';
  }
  const note = selection.hiddenCount > 0
    ? `更早的 ${selection.hiddenCount} 个未结算 AI 楼层不在正文可读窗口内，本次未注入、也不属于本次逐楼结算范围；不能据此宣称旧正文已被完整结算。更早剧情请通过事件概览或 $TABLE:纪要表:行区间 回溯。`
    : '';
  return [note, selection.floors.length
    ? renderStoryFloors_ACU(selection.floors)
    : '当前可读窗口内没有待结算正文（窗口为 0 或窗口内正文已处理）；本次不注入或逐楼结算正文。'].filter(Boolean).join('\n\n');
}

/** 已发生正文只注入可读窗口内的 AI 楼层，已结算与未结算两段共用同一个上限。 */
export function renderAgentStoryText_ACU(context: AgentResolveContext_ACU): string {
  if (!(context.storyChat ?? context.chat).length) return '当前聊天还没有任何楼层，也就没有已经发生的正文。';
  const allFloors = listAgentStoryFloors_ACU(context);
  if (!allFloors.length) return '当前聊天还没有 AI 产出的正文楼层。';
  const selection = resolveAgentUnsettledStoryWindow_ACU(context);
  const pendingIndexes = new Set(selection.floors.map(floor => floor.index));
  const shownSettled = listAgentStoryWindowFloors_ACU(context).filter(floor => !pendingIndexes.has(floor.index));
  const settled = allFloors.filter(floor => floor.index <= context.settledThroughIndex);
  const hiddenSettled = settled.length - shownSettled.length;
  const sections: string[] = [];
  const settledHead = hiddenSettled > 0
    ? `## 已结算正文（窗口内 ${shownSettled.length} 楼；更早的 ${hiddenSettled} 楼未注入，需要时通过事件概览与纪要回溯）`
    : '## 已结算正文';
  if (shownSettled.length) sections.push(`${settledHead}\n${renderStoryFloors_ACU(shownSettled)}`);
  else if (settled.length) sections.push(`${settledHead}\n（本次未注入任何已结算正文。）`);
  sections.push(`## 尚未结算的最新正文（正文可读窗口内）\n${renderUnsettledWindow_ACU(selection)}`);
  return sections.join('\n\n');
}

/**
 * 渲染可读窗口内尚未结算的 AI 正文。冷启动不回灌全部旧楼层；
 * 省略范围明确说明，结算工作流用同一选择结果记录实际完成范围。
 */
export function renderAgentUnsettledHistory_ACU(context: AgentResolveContext_ACU): string {
  return renderUnsettledWindow_ACU(resolveAgentUnsettledStoryWindow_ACU(context));
}

/** 世界书触发只扫描最近一个用户楼层与最近一个 AI 楼层；不拼入任务或旧历史。 */
export function buildRecentWorldbookScanText_ACU(chat: readonly any[], rules?: AgentContextRules_ACU): string {
  let user = '';
  let assistant = '';
  let foundUser = false;
  let foundAssistant = false;
  for (let index = chat.length - 1; index >= 0 && (!foundUser || !foundAssistant); index -= 1) {
    const message = chat[index];
    if (!foundUser && message?.is_user === true) { user = messageText_ACU(message, rules); foundUser = true; }
    if (!foundAssistant && isAiMessage_ACU(message)) { assistant = messageText_ACU(message, rules); foundAssistant = true; }
  }
  return [user, assistant].filter(Boolean).join('\n');
}

export function buildAgentWorldbookScanText_ACU(context: AgentResolveContext_ACU): string {
  return buildRecentWorldbookScanText_ACU(context.storyChat ?? context.chat, context.contextRules);
}

/** 四档节奏标签的语义与写作指导。低压轮的约束写成禁令，否则模型会习惯性地往每一轮里塞冲突。 */
const TURN_PACING_GUIDANCE_ACU: Record<StageTurnPacing_ACU, string> = {
  setup: '铺垫日常轮：允许主线 hold，通过具体生活动作与人物互动，让关系、习惯、世界理解、资源、身体或认知发生可观察变化；没有必须立即处理的危机时，可隔夜、数日后或更久开始。本轮禁止制造新危机、引入新敌对方或让局势升级，允许安静闭合或留下普通生活期待。',
  pressure: '冲突推进轮：外部压力上升，危机、对抗或追逼向前推进一步。本轮只推进一个冲突，不要同时开新战线。',
  turn: '转折揭示轮：反转、信息揭露或伏笔回收。揭示要落在已经埋过的东西上，不要临时造一个真相。',
  cooldown: '余波消化轮：允许主线 hold，完整处理上一波的伤势、代价、情绪与关系变化；可让恢复所需的一夜或数日自然流逝。本轮禁止制造新危机，让后果被真正看见，并允许安静闭合。',
};

/**
 * 渲染某一轮的节奏指导。
 * @param pacing 轮次节奏标签；无可执行轮次时传 null
 * @returns 标签名与对应的写作指导
 */
export function renderAgentTurnPacingGuidance_ACU(pacing: StageTurnPacing_ACU | null): string {
  if (!pacing) return '本轮节奏：尚无可执行的大纲轮次，节奏待大纲创建或继续后确定。';
  return `本轮节奏：${pacing}。${TURN_PACING_GUIDANCE_ACU[pacing]}`;
}

const TURN_FUNCTION_LABELS_ACU: Record<NonNullable<StageTurn_ACU['function']>, string> = {
  daily_bond: '关系日常',
  daily_world: '世界日常',
  recovery: '恢复余波',
  preparation: '准备',
  training: '训练/成长',
  economy: '经营',
  side_thread: '支线',
  conflict: '冲突',
  reveal: '揭示',
  payoff: '兑现',
  transition: '过渡',
};

const TURN_MAINLINE_LABELS_ACU: Record<NonNullable<StageTurn_ACU['mainlineDelta']>, string> = {
  hold: '主线停驻',
  micro: '主线微推进',
  step: '主线前进一步',
  milestone: '主线里程碑',
};

const TURN_TIME_LABELS_ACU: Record<NonNullable<StageTurn_ACU['timeAdvance']>, string> = {
  continuous: '紧接上一轮',
  same_day: '同日稍后',
  overnight: '隔夜',
  days: '数日后',
  weeks: '数周后',
  months: '数月后',
  years: '数年后',
};

const LONG_TIME_ADVANCES_ACU: ReadonlySet<string> = new Set(['days', 'weeks', 'months', 'years']);

/**
 * 渲染本轮的完整四维标记与由此触发的义务：pacing 指导 + 叙事功能 / 主线增量 / 时间关系 / 时间锚。
 * 时间跨度较大时把 V26 的时间跳跃义务直接写在这里，主 Agent 不必再去大纲窗口的箭头行比对。
 * 系统补全的字段单独点名，避免把推断值当成作者意图。
 * @param turn 当前轮次；无可执行轮次时传 null
 */
export function renderAgentTurnGuidance_ACU(turn: StageTurn_ACU | null): string {
  if (!turn) return renderAgentTurnPacingGuidance_ACU(null);
  const lines = [renderAgentTurnPacingGuidance_ACU(turn.pacing)];
  const marks: string[] = [];
  if (turn.function) marks.push(`叙事功能=${turn.function}（${TURN_FUNCTION_LABELS_ACU[turn.function]}）`);
  if (turn.mainlineDelta) marks.push(`主线增量=${turn.mainlineDelta}（${TURN_MAINLINE_LABELS_ACU[turn.mainlineDelta]}）`);
  if (turn.timeAdvance) marks.push(`时间关系=${turn.timeAdvance}（${TURN_TIME_LABELS_ACU[turn.timeAdvance]}）`);
  if (turn.timeAnchor) marks.push(`时间锚=${turn.timeAnchor}`);
  if (marks.length) lines.push(`本轮标记：${marks.join('；')}。`);
  if (turn.inferred?.length) {
    lines.push(`注意：${turn.inferred.join('、')} 是系统按节奏档保守补全的推断值，不是大纲作者的明确意图；与正文实际情况冲突时以正文为准。`);
  }
  if (turn.timeAdvance && LONG_TIME_ADVANCES_ACU.has(turn.timeAdvance)) {
    lines.push('时间跳跃义务：本轮计划跨越较长故事时间，finalize 的 instruction 必须写明新的相对时间锚、至少两项可感知变化（季节天气、身体伤势、衣着环境、关系熟悉度、资源经营、社会状态等），以及上一紧迫问题为何允许被跨过的连续性桥梁；不得用摘要跳过此前已承诺的关键场景。先 read $CHRONOLOGY 核对累计时间。');
  }
  if (turn.mainlineDelta === 'hold') {
    lines.push('本轮主线允许停驻：不推进核心矛盾、不揭示重大情报、不制造敌方动作，但必须有一项可观察的非危机变化。');
  }
  return lines.join('\n');
}

/**
 * 渲染当前大纲窗口：本阶段目标、当前节点与本节点全部轮次目标。
 * 大纲缺失或当前阶段已完成时如实说明状态，并指出必须先派工大纲子代理。
 * @param context 解析上下文
 * @returns 自然语言文本
 */
function renderTurnSemanticMeta_ACU(turn: StageTurn_ACU): string {
  const parts = [
    `pacing=${turn.pacing}`,
    `function=${turn.function ?? '未标注'}`,
    `mainline=${turn.mainlineDelta ?? '未标注'}`,
    `time=${turn.timeAdvance ?? '未标注'}`,
  ];
  if (turn.timeAnchor) parts.push(`anchor=${turn.timeAnchor}`);
  if (turn.inferred?.length) parts.push(`系统补全=${turn.inferred.join(',')}`);
  return parts.join('｜');
}

export function renderAgentOutlineWindow_ACU(context: AgentResolveContext_ACU): string {
  const { execution } = context;
  if (!execution.stage) {
    return '当前任务还没有阶段大纲。可单独 delegate outline-architect 创建，或用 open_round 固定工作流准备可执行阶段后进入写作指令编排。';
  }
  if (execution.stage.status === 'completed') {
    return `第 ${execution.stage.stageNumber} 阶段已全部完成（共 ${execution.stage.completedTurns} 轮）。输出 open_round 后，固定工作流会继续下一阶段大纲，再进入资料工作流与写作指令编排。`;
  }
  if (!execution.revision || !execution.node || !execution.turn) {
    return `第 ${execution.stage.stageNumber} 阶段的大纲当前不可执行（可能等待用户确认或游标无效）。本轮无法交付写作指导。`;
  }
  const nodes = execution.revision.outline.nodes?.length ? execution.revision.outline.nodes : [execution.node];
  const nodeBlocks = nodes.map(node => {
    const turns = node.turns
      .map((turn, index) => `${index + 1}. [${turn.id}]（${renderTurnSemanticMeta_ACU(turn)}）${turn.goal}${turn.id === execution.turn!.id ? '  ← 本轮' : ''}`)
      .join('\n');
    return [`节点：[${node.id}] ${node.title}`, `节点目标：${node.goal}`, turns].join('\n');
  });
  return [
    `阶段 ${execution.stage.stageNumber}：${execution.revision.outline.title} [${execution.stage.stageId}] revision=${execution.stage.activeRevision}`,
    `阶段目标：${execution.revision.outline.goal}`,
    `阶段节奏形态：${describeStageTempo_ACU(execution.revision.outline.tempo)}——它决定本阶段低压轮的下限，也决定下一阶段不能选什么形态。`,
    `阶段结构职责：${execution.revision.outline.role ?? '旧快照未标注'}`,
    `阶段时间目标：${execution.revision.outline.timeSpanGoal ?? '未设定'}`,
    `阶段内轮次进度：第 ${execution.turnNumber} / ${execution.revision.outline.totalTurns} 轮`,
    '当前启用的阶段大纲（全部节点与轮次；括号内依次给出 pacing、function、mainline、time 与可选 anchor）：',
    nodeBlocks.join('\n\n'),
    renderAgentTurnPacingGuidance_ACU(execution.turn.pacing),
    '注意：大纲是计划，不是已经发生的事实。',
  ].join('\n');
}

/**
 * 渲染大纲游标的一行状态，进入主 Agent 骨架的 $OUTLINE_STATE。
 * 完整大纲窗口靠 read $OUTLINE_WINDOW 调阅，骨架只保留「现在在哪」。
 * @param context 解析上下文
 * @returns 一行状态文本
 */
export function renderAgentOutlineState_ACU(context: AgentResolveContext_ACU): string {
  const { execution } = context;
  const catalog = execution.task.stages.map(stage => `第 ${stage.stageNumber} 阶段 [${stage.stageId}] revision=${stage.activeRevision} status=${stage.status} 已完成 ${stage.completedTurns} 轮`).join('；');
  const state = renderCurrentAgentOutlineState_ACU(context);
  return catalog ? `${state}\n阶段进度目录：${catalog}。用 adjust_progress 选择阶段和下一轮，或修改阶段完结状态；总纲可用 correct_materials 或 delegate arc-architect 修改，阶段大纲修改单独 delegate outline-architect。` : state;
}

function renderCurrentAgentOutlineState_ACU(context: AgentResolveContext_ACU): string {
  const { execution } = context;
  if (!execution.stage) return '大纲状态：尚无阶段大纲（open_round 固定工作流先创建，之后才能交付）。';
  if (execution.stage.status === 'completed') {
    return `大纲状态：第 ${execution.stage.stageNumber} 阶段已全部完成，open_round 固定工作流准备下一阶段大纲。`;
  }
  if (!execution.revision || !execution.node || !execution.turn) {
    return `大纲状态：第 ${execution.stage.stageNumber} 阶段的大纲当前不可执行（可能等待确认或游标无效）。`;
  }
  return `大纲状态：第 ${execution.stage.stageNumber} 阶段「${execution.revision.outline.title}」（节奏形态 ${describeStageTempo_ACU(execution.revision.outline.tempo)}，结构职责 ${execution.revision.outline.role ?? '未标注'}），第 ${execution.turnNumber}/${execution.revision.outline.totalTurns} 轮，当前节点 [${execution.node.id}]，本轮轮次 [${execution.turn.id}]，${renderTurnSemanticMeta_ACU(execution.turn)}。完整大纲窗口用 read $OUTLINE_WINDOW 调阅。`;
}

const ROW_RANGE_PATTERN_ACU = /^(\d+)-(\d+)$/;

function parseRowRange_ACU(raw: string): AgentTableRowRange_ACU | null {
  const matched = ROW_RANGE_PATTERN_ACU.exec(raw.trim());
  if (!matched) return null;
  return { start: Number.parseInt(matched[1], 10), end: Number.parseInt(matched[2], 10) };
}

function splitIdSuffix_ACU(token: string, prefix: string): string[] | null {
  if (token === prefix) return [];
  if (!token.startsWith(`${prefix}:`)) return null;
  return token.slice(prefix.length + 1).split(/[,，]/).map(id => id.trim()).filter(Boolean);
}

function resolveTableToken_ACU(token: string, context: AgentResolveContext_ACU): { title: string; text: string; status?: 'failed' } {
  const body = token.slice(AGENT_TABLE_TOKEN_PREFIX_ACU.length).trim();
  // 末段若形如 a-b 视为行区间，其余部分是表名——表名本身可能含冒号之外的任意字符。
  const lastColon = body.lastIndexOf(':');
  const rangeCandidate = lastColon >= 0 ? parseRowRange_ACU(body.slice(lastColon + 1)) : null;
  const name = rangeCandidate ? body.slice(0, lastColon).trim() : body;
  const title = rangeCandidate ? `表格「${name}」第 ${rangeCandidate.start}-${rangeCandidate.end} 行` : `表格「${name}」`;
  const sheets = findAgentSheetsByAliases_ACU([name], context.tableData);
  if (!name || sheets.length !== 1) return { title, text: `表格地址「${token}」无法唯一定位已加载的表格，请核对表格目录。`, status: 'failed' };
  if (rangeCandidate && (!Number.isSafeInteger(rangeCandidate.start) || !Number.isSafeInteger(rangeCandidate.end)
    || rangeCandidate.start < 1 || rangeCandidate.end < rangeCandidate.start || rangeCandidate.end > sheets[0].rows.length)) {
    return { title, text: `表格地址「${token}」行区间无效或超出表格范围（共 ${sheets[0].rows.length} 行），请修正后重读。`, status: 'failed' };
  }
  return { title, text: renderAgentTableByName_ACU(name, context.tableData, rangeCandidate ?? undefined) };
}

function resolveWorldbookToken_ACU(token: string, context: AgentResolveContext_ACU): { title: string; text: string; status?: 'failed' } {
  const worldbook = context.worldbook ?? buildEmptyAgentWorldbookSnapshot_ACU(false);
  const body = token.slice(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU.length);
  const lastColon = body.lastIndexOf(':');
  if (lastColon <= 0) {
    return { title: '世界书条目', text: '世界书读取地址不完整：写法为 $WORLDBOOK:书名:uid（逗号分隔多个 uid），地址请从世界书目录复制。', status: 'failed' };
  }
  const bookName = body.slice(0, lastColon).trim();
  const uids = body.slice(lastColon + 1).split(/[,，]/).map(uid => uid.trim());
  if (!worldbook.available) return { title: '世界书条目', text: '世界书快照读取失败，不得将其视为没有条目。', status: 'failed' };
  if (!bookName || uids.some(uid => !uid || !worldbook.entries.some(entry => entry.bookName === bookName && entry.uid === uid))) {
    return { title: '世界书条目', text: `世界书地址「${token}」未能完整匹配已启用条目，请从世界书目录核对书名与 uid。`, status: 'failed' };
  }
  return { title: `世界书「${bookName}」条目 ${uids.join('、')}`, text: renderAgentWorldbookEntries_ACU(worldbook, bookName, uids) };
}

/**
 * 解析一个读集 token 的内容。
 *
 * 支持的地址体系（与各资料目录里给出的读取地址一一对应）：
 * - `$STORY_RANGE:a-b` 窗口内正文楼层区间；`$STORY_CATALOG` 楼层索引
 * - `$STORY_OVERVIEW` 事件概览；`$STORY_TAIL` 尾部全文楼层
 * - `$TABLE:表名` / `$TABLE:表名:a-b` 整表或行区间
 * - `$STORY_ARC[:ID,ID]` / `$HOOKS_LEDGER[:ID,ID]` / `$INFO_GAP[:ID,ID]` / `$ACTIVE_CONSTRAINTS[:ID,ID]` 模块全量或按 ID 精读
 * - `$WORLDBOOK:书名:uid[,uid]` 已启用世界书条目全文
 * - 旧固定 token（$STORY_TEXT / $OUTLINE_WINDOW 等）保留兼容
 * @param token 读集标识符
 * @param context 解析上下文
 * @returns { title, text } 分节标题与正文；未知 token 的 text 会明确说明不可读
 */
export function resolveAgentReadToken_ACU(token: string, context: AgentResolveContext_ACU): { title: string; text: string; status?: 'failed' } {
  const normalized = String(token ?? '').trim();
  if (normalized.startsWith(AGENT_TABLE_TOKEN_PREFIX_ACU)) return resolveTableToken_ACU(normalized, context);
  if (normalized.startsWith(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU)) return resolveWorldbookToken_ACU(normalized, context);
  if (normalized.startsWith(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU)) {
    const body = normalized.slice(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU.length).trim();
    const matched = /^(\d+)-(\d+)$/.exec(body);
    const start = matched ? Number(matched[1]) : NaN;
    const end = matched ? Number(matched[2]) : NaN;
    const invalidSyntax = !matched || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end;
    const floors = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end
      ? listAgentStoryWindowFloors_ACU(context) : [];
    const valid = floors.length > 0 && start >= floors[0].index && end <= floors[floors.length - 1].index
      && floors.some(floor => floor.index >= start && floor.index <= end);
    return {
      title: matched ? `正文楼层 ${matched[1]}-${matched[2]}` : '正文楼层区间',
      text: invalidSyntax
        ? `楼层区间「${normalized}」不合法：写法为 $STORY_RANGE:起始楼-结束楼（两端都是楼层号，起始不大于结束）。可用楼层见正文目录。`
        : valid
        ? renderAgentStoryRange_ACU(context, matched![1], matched![2])
        : `楼层区间「${normalized}」不可完整读取：写法为 $STORY_RANGE:起始楼-结束楼，范围必须落在当前正文可读窗口内。可用楼层见正文目录；更早的剧情脉络请查看事件概览或用 $TABLE:纪要表:行区间 精读。`,
      ...(!valid ? { status: 'failed' as const } : {}),
    };
  }

  if (normalized.startsWith('$FIELD:')) {
    const match = /^\$FIELD:(storyArc|hooks|infoGap|chronology|webRefs|constraints):([^:]+)(?::([^:]+))?$/.exec(normalized);
    if (!match) return { title: '资料栏目', text: '栏目地址非法：$FIELD:模块:ID[:栏目]。', status: 'failed' };
    const [, moduleName, id, field] = match;
    const module = moduleName as keyof typeof AGENT_MODULE_FIELD_MATRIX_ACU;
    if (field && !AGENT_MODULE_FIELD_MATRIX_ACU[module].fields.includes(field)) return { title: '资料栏目', text: `栏目 ${module}.${field} 不在受控字段矩阵中。`, status: 'failed' };
    const folded = readAgentModuleFoldState_ACU(context.chat);
    if (folded.salvaged || folded.candidates.some(item => !item.valid)) return { title: '资料栏目读取失败', text: '资料帧校验失败；不得将损坏数据解释为空状态。', status: 'failed' };
    const record = folded.fields.records[module]?.[id];
    return { title: `资料栏目 ${module}#${id}`, text: JSON.stringify(record
      ? { module, id, status: record.status, missingFields: record.missingFields,
        fields: field ? { [field]: record.fields[field] ?? null } : record.fields,
        revisions: folded.snapshot.revisions[module] }
      : { module, id, status: 'unwritten', missingFields: AGENT_MODULE_FIELD_MATRIX_ACU[module].required, revisions: folded.snapshot.revisions[module] }) };
  }

  const storyArcIds = splitIdSuffix_ACU(normalized, '$STORY_ARC');
  if (storyArcIds !== null) {
    const completedStageNumbers = context.execution.task.stages
      .filter(stage => stage.status === 'completed')
      .map(stage => stage.stageNumber);
    return { title: storyArcIds.length ? `故事总纲条目 ${storyArcIds.join('、')}` : '故事总纲（全部活跃条目）', text: renderAgentStoryArcByIds_ACU(context.moduleSnapshot, storyArcIds.length ? storyArcIds : undefined, completedStageNumbers) };
  }
  const hookIds = splitIdSuffix_ACU(normalized, '$HOOKS_LEDGER');
  if (hookIds !== null) {
    return { title: hookIds.length ? `伏笔账本条目 ${hookIds.join('、')}` : '伏笔账本（全部活跃条目）', text: renderAgentHooksByIds_ACU(context.moduleSnapshot, hookIds.length ? hookIds : undefined) };
  }
  const infoGapIds = splitIdSuffix_ACU(normalized, '$INFO_GAP');
  if (infoGapIds !== null) {
    return { title: infoGapIds.length ? `信息差条目 ${infoGapIds.join('、')}` : '认知与信息差时间线（全部活跃条目）', text: renderAgentInfoGapByIds_ACU(context.moduleSnapshot, infoGapIds.length ? infoGapIds : undefined) };
  }
  const constraintIds = splitIdSuffix_ACU(normalized, '$ACTIVE_CONSTRAINTS');
  if (constraintIds !== null) {
    return { title: constraintIds.length ? `长期约束条目 ${constraintIds.join('、')}` : '长期约束（全部条目）', text: renderAgentConstraintsByIds_ACU(context.moduleSnapshot, constraintIds.length ? constraintIds : undefined) };
  }
  const chronologyIds = splitIdSuffix_ACU(normalized, '$CHRONOLOGY');
  if (chronologyIds !== null) {
    return chronologyIds.length
      ? { title: `故事年代学条目 ${chronologyIds.join('、')}`, text: renderAgentChronologyByIds_ACU(context.moduleSnapshot, chronologyIds) }
      : { title: '故事年代学账本（已发生正文结算出的时间事实）', text: renderAgentChronology_ACU(context.moduleSnapshot) };
  }
  const webRefIds = splitIdSuffix_ACU(normalized, '$WEB_REFS');
  if (webRefIds !== null) {
    return {
      title: webRefIds.length ? `百科资料库条目 ${webRefIds.join('、')}（外部参考，非本故事事实）` : '百科资料库（全部活跃条目摘要；外部参考，非本故事事实）',
      text: renderAgentWebRefsByIds_ACU(context.moduleSnapshot, webRefIds.length ? webRefIds : undefined),
    };
  }

  const title = READ_TOKEN_TITLES_ACU[normalized] ?? normalized;
  switch (normalized) {
    case '$STORY_TEXT': return { title, text: renderAgentStoryText_ACU(context) };
    case '$STORY_CATALOG': return { title, text: renderAgentStoryCatalog_ACU(context) };
    case '$STORY_OVERVIEW': return { title, text: renderAgentStoryOverview_ACU(context) };
    case '$STORY_TAIL': return { title, text: renderAgentStoryTail_ACU(context) };
    case '$HISTORY_UNSETTLED': return { title, text: renderAgentUnsettledHistory_ACU(context) };
    case '$OUTLINE_WINDOW': return { title, text: renderAgentOutlineWindow_ACU(context) };
    case '$CURRENT_TURN_GOAL': return { title, text: context.execution.turn?.goal || '（尚无可执行的大纲轮次，本轮目标待大纲创建或继续后确定）' };
    case '$CURRENT_TURN_PACING': return { title, text: renderAgentTurnGuidance_ACU(context.execution.turn ?? null) };
    case '$USER_INTENT': return { title, text: context.originInstruction || '（用户未提供初始要求）' };
    case '$USER_REQUIREMENTS': return { title, text: renderAgentUserRequirements_ACU(context.moduleSnapshot, context.originInstruction) };
    case '$TABLE_GLOBAL': return { title, text: renderAgentTableByAliases_ACU('global', context.tableData) };
    case '$TABLE_CHARACTERS': return { title, text: renderAgentTableByAliases_ACU('characters', context.tableData) };
    case '$TABLE_CHRONICLES': return { title, text: renderAgentTableByAliases_ACU('chronicles', context.tableData) };
    default: return { title, text: `占位符 ${normalized || '(空)'} 不是可读资料接口，本次没有为你提供任何内容。请从各资料目录里复制读取地址。`, status: 'failed' };
  }
}

export interface AgentResolvedRead_ACU {
  title: string;
  text: string;
  status?: 'failed';
  proof?: AgentReadFenceProof_ACU;
}

function fingerprintAgentReadText_ACU(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function readModuleRevisionKey_ACU(token: string): keyof AgentModuleSnapshot_ACU['revisions'] | null {
  if (token.startsWith('$STORY_ARC') || token.startsWith('$FIELD:storyArc:')) return 'storyArc';
  if (token.startsWith('$HOOKS_LEDGER') || token.startsWith('$FIELD:hooks:')) return 'hooks';
  if (token.startsWith('$INFO_GAP') || token.startsWith('$FIELD:infoGap:')) return 'infoGap';
  if (token.startsWith('$ACTIVE_CONSTRAINTS') || token.startsWith('$FIELD:constraints:')) return 'constraints';
  if (token.startsWith('$CHRONOLOGY') || token.startsWith('$FIELD:chronology:')) return 'chronology';
  if (token.startsWith('$WEB_REFS') || token.startsWith('$FIELD:webRefs:')) return 'webRefs';
  if (token === '$USER_REQUIREMENTS') return 'userRequirements';
  return null;
}

function resolvedFenceForReadToken_ACU(token: string, context: AgentResolveContext_ACU): AgentReadFence_ACU {
  const storyRange = token.startsWith(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU)
    ? /^(\d+)-(\d+)$/.exec(token.slice(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU.length).trim())
    : null;
  if (storyRange) return { lower: Number(storyRange[1]), upper: Number(storyRange[2]) };

  if (token.startsWith(AGENT_TABLE_TOKEN_PREFIX_ACU)) {
    const body = token.slice(AGENT_TABLE_TOKEN_PREFIX_ACU.length).trim();
    const lastColon = body.lastIndexOf(':');
    const range = lastColon >= 0 ? parseRowRange_ACU(body.slice(lastColon + 1)) : null;
    const name = range ? body.slice(0, lastColon).trim() : body;
    const sheets = findAgentSheetsByAliases_ACU([name], context.tableData);
    if (sheets.length === 1) {
      return range
        ? { lower: range.start, upper: range.end }
        : sheets[0].rows.length ? { lower: 1, upper: sheets[0].rows.length } : { lower: 0, upper: 0 };
    }
  }

  if (token.startsWith(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU)) {
    const body = token.slice(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU.length);
    const lastColon = body.lastIndexOf(':');
    const uids = lastColon > 0 ? body.slice(lastColon + 1).split(/[,，]/).map(uid => uid.trim()).filter(Boolean) : [];
    if (uids.length) return { lower: uids[0], upper: uids[uids.length - 1] };
  }

  for (const prefix of ['$STORY_ARC', '$HOOKS_LEDGER', '$INFO_GAP', '$ACTIVE_CONSTRAINTS', '$CHRONOLOGY', '$WEB_REFS'] as const) {
    const ids = splitIdSuffix_ACU(token, prefix);
    if (ids !== null) return ids.length ? { lower: ids[0], upper: ids[ids.length - 1] } : { lower: '*', upper: '*' };
  }
  return { lower: token, upper: token };
}

function fenceContains_ACU(resolved: AgentReadFence_ACU, requested?: AgentReadFence_ACU): boolean {
  if (!requested) return true;
  const compare = (actual: string | number, boundary: string | number, lower: boolean): boolean => {
    if (typeof actual !== typeof boundary) return false;
    if (typeof actual === 'number' && typeof boundary === 'number') return lower ? actual >= boundary : actual <= boundary;
    if (actual === '*' || boundary === '*') return actual === boundary;
    const result = String(actual).localeCompare(String(boundary));
    return lower ? result >= 0 : result <= 0;
  };
  if (requested.lower !== undefined && (resolved.lower === undefined || !compare(resolved.lower, requested.lower, true))) return false;
  if (requested.upper !== undefined && (resolved.upper === undefined || !compare(resolved.upper, requested.upper, false))) return false;
  return true;
}

/**
 * 解析资料并附带可回溯的围栏证明。旧调用方继续使用 resolveAgentReadToken_ACU；
 * 原生 read 运行时必须使用本函数，不能把“已解析正文”冒充成 proof。
 */
export function resolveAgentReadTokenWithProof_ACU(
  token: string,
  context: AgentResolveContext_ACU,
  requestedFence?: AgentReadFence_ACU,
): AgentResolvedRead_ACU {
  const resolved = resolveAgentReadToken_ACU(token, context);
  if (resolved.status === 'failed') return resolved;
  const stableAddress = String(token ?? '').trim();
  const resolvedFence = resolvedFenceForReadToken_ACU(stableAddress, context);
  const completeWithinFence = fenceContains_ACU(resolvedFence, requestedFence);
  const revisionKey = readModuleRevisionKey_ACU(stableAddress);
  const revision = revisionKey
    ? context.moduleSnapshot.revisions[revisionKey]
    : fingerprintAgentReadText_ACU(resolved.text);
  const proof: AgentReadFenceProof_ACU = {
    ...(requestedFence === undefined ? {} : { requestedFence }),
    resolvedFence,
    stableAddress,
    revision,
    completeWithinFence,
  };
  if (!completeWithinFence) {
    return {
      title: resolved.title,
      text: `读取地址「${stableAddress}」的实际范围超出 requestedFence，已拒绝注入。`,
      status: 'failed',
      proof,
    };
  }
  return { ...resolved, proof };
}

/**
 * 可按前缀收窄的读取地址坐标轴：共 length 个坐标点，addressAt(i) 是恰好覆盖前 i+1 个坐标点的稳定地址，
 * remainderAfter(i) 是覆盖其余坐标点的稳定地址（i 已是末点时为 null）。
 */
export interface AgentReadAddressAxis_ACU {
  length: number;
  addressAt: (index: number) => string;
  remainderAfter: (index: number) => string | null;
}

/**
 * 把读取地址映射成整数坐标轴，供 60% 默认上围栏在地址自身坐标系内解析子范围。
 * 楼层区间与表格行区间是连续整数坐标；世界书 uid 与模块 ID 是字符串坐标，按列表位置映射为长度上界——
 * token 预算只决定取前几项，从不写进字符串坐标本身。整模块、字段帧和固定资料没有可证明的子范围，
 * 只有一个坐标点的地址也无可收窄，二者都返回 null（原子地址）。
 */
export function resolveAgentReadAddressAxis_ACU(token: string, context: AgentResolveContext_ACU): AgentReadAddressAxis_ACU | null {
  const normalized = String(token ?? '').trim();
  if (normalized.startsWith(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU)) {
    const matched = /^(\d+)-(\d+)$/.exec(normalized.slice(AGENT_STORY_RANGE_TOKEN_PREFIX_ACU.length).trim());
    if (!matched) return null;
    const start = Number(matched[1]);
    const end = Number(matched[2]);
    const hit = listAgentStoryWindowFloors_ACU(context).filter(floor => floor.index >= start && floor.index <= end);
    return hit.length > 1 ? {
      length: hit.length,
      addressAt: index => `${AGENT_STORY_RANGE_TOKEN_PREFIX_ACU}${start}-${hit[index].index}`,
      remainderAfter: index => (index + 1 < hit.length ? `${AGENT_STORY_RANGE_TOKEN_PREFIX_ACU}${hit[index + 1].index}-${end}` : null),
    } : null;
  }
  if (normalized.startsWith(AGENT_TABLE_TOKEN_PREFIX_ACU)) {
    const body = normalized.slice(AGENT_TABLE_TOKEN_PREFIX_ACU.length).trim();
    const lastColon = body.lastIndexOf(':');
    const range = lastColon >= 0 ? parseRowRange_ACU(body.slice(lastColon + 1)) : null;
    const name = range ? body.slice(0, lastColon).trim() : body;
    const sheets = name ? findAgentSheetsByAliases_ACU([name], context.tableData) : [];
    if (sheets.length !== 1) return null;
    const start = range?.start ?? 1;
    const end = range?.end ?? sheets[0].rows.length;
    return end > start ? {
      length: end - start + 1,
      addressAt: index => `${AGENT_TABLE_TOKEN_PREFIX_ACU}${name}:${start}-${start + index}`,
      remainderAfter: index => (start + index < end ? `${AGENT_TABLE_TOKEN_PREFIX_ACU}${name}:${start + index + 1}-${end}` : null),
    } : null;
  }
  if (normalized.startsWith(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU)) {
    const body = normalized.slice(AGENT_WORLDBOOK_TOKEN_PREFIX_ACU.length);
    const lastColon = body.lastIndexOf(':');
    if (lastColon <= 0) return null;
    const bookName = body.slice(0, lastColon).trim();
    const uids = body.slice(lastColon + 1).split(/[,，]/).map(uid => uid.trim());
    return uids.length > 1 && uids.every(Boolean)
      ? {
        length: uids.length,
        addressAt: index => `${AGENT_WORLDBOOK_TOKEN_PREFIX_ACU}${bookName}:${uids.slice(0, index + 1).join(',')}`,
        remainderAfter: index => (index + 1 < uids.length ? `${AGENT_WORLDBOOK_TOKEN_PREFIX_ACU}${bookName}:${uids.slice(index + 1).join(',')}` : null),
      }
      : null;
  }
  for (const prefix of ['$STORY_ARC', '$HOOKS_LEDGER', '$INFO_GAP', '$ACTIVE_CONSTRAINTS', '$CHRONOLOGY', '$WEB_REFS'] as const) {
    const ids = splitIdSuffix_ACU(normalized, prefix);
    if (ids !== null) {
      return ids.length > 1 ? {
        length: ids.length,
        addressAt: index => `${prefix}:${ids.slice(0, index + 1).join(',')}`,
        remainderAfter: index => (index + 1 < ids.length ? `${prefix}:${ids.slice(index + 1).join(',')}` : null),
      } : null;
    }
  }
  return null;
}

/**
 * 把一批读集 token 渲染成一整块注入材料。
 * @param tokens 读集标识符列表
 * @param context 解析上下文
 * @returns 分节材料文本；读集为空时如实标注
 */
export function renderAgentReadMaterials_ACU(tokens: readonly string[], context: AgentResolveContext_ACU): string {
  const unique = [...new Set(tokens.map(token => String(token ?? '').trim()).filter(Boolean))];
  if (!unique.length) return '本次没有为你注入任何资料。你只能基于任务描述作答，缺少的信息必须标注「信息不足」。';
  return unique
    .map(token => { const resolved = resolveAgentReadToken_ACU(token, context); return `### ${resolved.title}（${token}）\n${resolved.text}`; })
    .join('\n\n');
}
