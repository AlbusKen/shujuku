/**
 * service/hybrid-algo-recall/runtime.ts — 混合算法召回双模式统一运行入口
 *
 * 1. 普通模式：runHybridAlgoNormalModeRecall_ACU
 *    基于 currentJsonTableData_ACU + 近 2 轮非系统对话执行纯算法召回，
 *    通过共享 chronicle-blue-light.ts 切换纪要行蓝灯（行数 <= resultCount 时全量蓝灯）。
 * 2. 零层单楼模式：buildZeroLayerHybridAlgoRecallInjection_ACU
 *    纯同步、零宿主世界书 API 读写；基于零层分支快照装配请求内 ZeroLayerFinalPrompt_ACU[]
 *    与重复绿灯去重片段 filterTexts[]，严格隐藏「召回标签」与 row_id 列。
 */
import { getSheetColumnProjection_ACU } from '../../shared/ddl-utils';
import { SillyTavern_API_ACU } from '../../shared/host-api';
import { notify_ACU } from '../../shared/notice-hub';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import type {
  GeminiDecisionsScoreBatchRequest_ACU,
  GeminiDecisionsScoreBatchResult_ACU,
} from '../../data/gateways/gemini-decisions-gateway';
import {
  DecisionsApiHttpError_ACU,
  sanitizeDecisionErrorText_ACU,
} from '../../data/gateways/decisions-transport';
import * as fillModeGate_ACU from '../fill-mode/fill-mode-gate';
import type { HybridAlgoRecallPlan_ACU } from '../fill-mode/fill-mode-resolver';
import {
  currentChatFileIdentifier_ACU,
  currentJsonTableData_ACU,
  getCurrentIsolationKey_ACU,
} from '../runtime/state-manager';
import {
  applyChronicleTableBlueLights_ACU,
  isHybridAlgoRecallTagColumn_ACU,
  type ChronicleBlueLightEntriesAppliedCallback_ACU,
} from '../worldbook/chronicle-blue-light';
import {
  DEFAULT_ENTRY_PLACEMENT_ACU,
  normalizePlacementConfig_ACU,
} from '../worldbook/injection-engine-config';
import type { ZeroLayerPlotCandidate_ACU } from '../zero-layer/model';
import { isChronicleSheetName_ACU } from './chronicle-extractor';
import {
  getHybridAlgoDecisionScoringReadiness_ACU,
  normalizeHybridAlgoDecisionScoringConfig_ACU,
  readHybridAlgoDecisionScoringConfig_ACU,
  type HybridAlgoDecisionScoringConfig_ACU,
} from './decision-model-config';
import {
  runHybridAlgoDecisionModelRecall_ACU,
  type RunHybridAlgoDecisionModelRecallResult_ACU,
} from './decision-model-scorer';
import { runHybridAlgoRecall_ACU } from './scorer';
import type {
  HybridAlgoQueryTurn_ACU,
  HybridAlgoRecallCandidateScore_ACU,
  HybridAlgoRecallConfig_ACU,
  HybridAlgoRecallResult_ACU,
} from './types';

export type ZeroLayerFinalPrompt_ACU = ZeroLayerPlotCandidate_ACU['finalPrompts'][number];

export type HybridAlgoRecallDiagnosticMode_ACU = 'normal' | 'zero-layer';

export interface HybridAlgoRecallDiagnosticCandidate_ACU {
  rowId: string;
  indexCode: string;
  summary: string;
  finalScore: number;
  coreRelevance: number;
  entityScore: number;
  bm25Score: number;
  conceptScore: number;
  graphScore: number;
  priorScore: number;
  selected: boolean;
  selectionReason: HybridAlgoRecallCandidateScore_ACU['selectionReason'];
}

export interface HybridAlgoRecallDiagnosticSelectedItem_ACU {
  rowId: string;
  indexCode: string;
  timeSpan: string;
  location: string;
  summary: string;
  chronicleText: string;
  finalScore: number;
  selectionReason: HybridAlgoRecallCandidateScore_ACU['selectionReason'];
}

export interface HybridAlgoRecallDiagnosticSnapshot_ACU {
  timestamp: number;
  mode: HybridAlgoRecallDiagnosticMode_ACU;
  belowThreshold: boolean;
  totalRowCount: number;
  selectedCount: number;
  blueLightCount?: number;
  elapsedMs: number;
  queryText?: string;
  chatFileIdentifier?: string;
  isolationKey?: string;
  selectedIndexCodes: string[];
  selectedRowIds: string[];
  recentFixedRowIds: string[];
  rankedRowIds: string[];
  selectedItems?: HybridAlgoRecallDiagnosticSelectedItem_ACU[];
  topCandidates: HybridAlgoRecallDiagnosticCandidate_ACU[];
  scoringEngine?: 'local' | 'decision_model';
  decisionFallbackReason?: string;
  error?: string;
}

export interface RunHybridAlgoNormalModeRecallOptions_ACU {
  userInput: string;
  chat?: readonly Record<string, unknown>[];
  tableData?: TableDataObject_ACU | Record<string, any> | null;
  plan?: Partial<HybridAlgoRecallConfig_ACU> | HybridAlgoRecallPlan_ACU | null;
  /** 可选覆盖本轮决策模型评分配置；传 null 表示强制走本地纯算法 */
  decisionConfig?: Partial<HybridAlgoDecisionScoringConfig_ACU> | null;
  /** 可选注入批次请求实现，供单测使用 */
  decisionRequestBatch?: (
    req: GeminiDecisionsScoreBatchRequest_ACU,
  ) => Promise<GeminiDecisionsScoreBatchResult_ACU>;
  signal?: AbortSignal;
  source?: string;
  assertActive?: () => void;
  onEntriesApplied?: ChronicleBlueLightEntriesAppliedCallback_ACU;
}

export interface RunHybridAlgoNormalModeRecallResult_ACU {
  success: boolean;
  skipped?: boolean;
  reason?: string;
  belowThreshold?: boolean;
  totalRowCount?: number;
  selectedCount?: number;
  blueLightCount?: number;
  selectedIndexCodes?: string[];
  elapsedMs?: number;
  scoringEngine?: 'local' | 'decision_model';
  decisionFallbackReason?: string;
  recallResult?: HybridAlgoRecallResult_ACU;
}

export interface BuildZeroLayerHybridAlgoRecallInjectionInput_ACU {
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined;
  history?: readonly Record<string, unknown>[];
  currentInput: string;
  plan?: Partial<HybridAlgoRecallConfig_ACU> | HybridAlgoRecallPlan_ACU | null;
}

export interface ZeroLayerHybridAlgoRecallInjection_ACU {
  prompts: ZeroLayerFinalPrompt_ACU[];
  filterTexts: string[];
  belowThreshold: boolean;
  totalRowCount: number;
  selectedCount: number;
  selectedIndexCodes: string[];
  elapsedMs: number;
  recallResult: HybridAlgoRecallResult_ACU;
}

const DEFAULT_ZERO_LAYER_HYBRID_INJECTION_TEMPLATE_ACU = '<记忆回溯>\n$1\n</记忆回溯>';
const MAX_DIAGNOSTIC_TOP_CANDIDATES_ACU = 8;

let lastHybridAlgoRecallDiagnostic_ACU: HybridAlgoRecallDiagnosticSnapshot_ACU | null = null;
const hybridAlgoRecallDiagnosticListeners_ACU = new Set<() => void>();

function notifyHybridAlgoRecallDiagnosticListeners_ACU(): void {
  for (const listener of [...hybridAlgoRecallDiagnosticListeners_ACU]) {
    try {
      listener();
    } catch {
      /* 单个观察者异常不得影响召回主链路 */
    }
  }
}

function readCurrentRecallScope_ACU(): { chatFileIdentifier: string; isolationKey: string } {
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

function cloneDiagnosticSnapshot_ACU(
  snapshot: HybridAlgoRecallDiagnosticSnapshot_ACU | null,
): HybridAlgoRecallDiagnosticSnapshot_ACU | null {
  if (!snapshot) return null;
  return {
    ...snapshot,
    selectedIndexCodes: [...snapshot.selectedIndexCodes],
    selectedRowIds: [...snapshot.selectedRowIds],
    recentFixedRowIds: [...snapshot.recentFixedRowIds],
    rankedRowIds: [...snapshot.rankedRowIds],
    ...(Array.isArray(snapshot.selectedItems)
      ? { selectedItems: snapshot.selectedItems.map((item) => ({ ...item })) }
      : {}),
    topCandidates: snapshot.topCandidates.map((item) => ({ ...item })),
  };
}

/** 读取最近一次混合算法召回诊断快照（返回深拷贝副本，供调试日志与后续 UI 使用）。 */
export function getLastHybridAlgoRecallDiagnostic_ACU(): HybridAlgoRecallDiagnosticSnapshot_ACU | null {
  return cloneDiagnosticSnapshot_ACU(lastHybridAlgoRecallDiagnostic_ACU);
}

/** 订阅最近一次混合算法召回诊断快照变化（供桌宠菜单等 UI 实时刷新）。 */
export function subscribeHybridAlgoRecallDiagnostic_ACU(listener: () => void): () => void {
  hybridAlgoRecallDiagnosticListeners_ACU.add(listener);
  return () => {
    hybridAlgoRecallDiagnosticListeners_ACU.delete(listener);
  };
}

/** 写入最近一次混合算法召回诊断快照。 */
export function setLastHybridAlgoRecallDiagnostic_ACU(
  snapshot: HybridAlgoRecallDiagnosticSnapshot_ACU | null,
): void {
  lastHybridAlgoRecallDiagnostic_ACU = cloneDiagnosticSnapshot_ACU(snapshot);
  notifyHybridAlgoRecallDiagnosticListeners_ACU();
}

/** 清空最近一次混合算法召回诊断快照（供测试与聊天切换清理使用）。 */
export function clearLastHybridAlgoRecallDiagnostic_ACU(): void {
  lastHybridAlgoRecallDiagnostic_ACU = null;
  notifyHybridAlgoRecallDiagnosticListeners_ACU();
}

function isHybridAlgoRecallEnabledSafe_ACU(): boolean {
  const fn = (fillModeGate_ACU as Record<string, unknown>).isHybridAlgoRecallEnabledForCurrentChat_ACU;
  if (typeof fn !== 'function') return false;
  return Boolean((fn as () => boolean)());
}

function getHybridAlgoRecallPlanSafe_ACU(): HybridAlgoRecallPlan_ACU | null {
  const fn = (fillModeGate_ACU as Record<string, unknown>).getHybridAlgoRecallPlanForCurrentChat_ACU;
  if (typeof fn !== 'function') return null;
  return (fn as () => HybridAlgoRecallPlan_ACU | null)();
}

function isAbortError_ACU(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { name?: unknown }).name === 'AbortError';
}

function buildSelectedDiagnosticItems_ACU(
  result: HybridAlgoRecallResult_ACU,
): HybridAlgoRecallDiagnosticSelectedItem_ACU[] {
  const rowById = new Map(result.selectedRows.map((row) => [row.rowId, row]));
  const candidateById = new Map(result.candidates.map((candidate) => [candidate.rowId, candidate]));
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const pushId = (rowId: string) => {
    if (!rowId || seen.has(rowId) || !rowById.has(rowId)) return;
    seen.add(rowId);
    orderedIds.push(rowId);
  };

  if (result.belowThreshold) {
    result.selectedRows.forEach((row) => pushId(row.rowId));
  } else {
    result.recentFixedRowIds.forEach(pushId);
    result.rankedRowIds.forEach(pushId);
    result.selectedRows.forEach((row) => pushId(row.rowId));
  }

  return orderedIds.map((rowId) => {
    const row = rowById.get(rowId)!;
    const candidate = candidateById.get(rowId);
    return {
      rowId: row.rowId,
      indexCode: row.indexCode,
      timeSpan: row.timeSpan,
      location: row.location,
      summary: row.summary,
      chronicleText: row.chronicleText,
      finalScore: candidate?.finalScore ?? 0,
      selectionReason:
        candidate?.selectionReason ??
        (result.belowThreshold
          ? 'below_threshold_all'
          : result.recentFixedRowIds.includes(rowId)
            ? 'recent_fixed'
            : 'ranked'),
    };
  });
}

function buildDiagnosticFromResult_ACU(
  mode: HybridAlgoRecallDiagnosticMode_ACU,
  result: HybridAlgoRecallResult_ACU,
  blueLightCount?: number,
  queryText?: string,
): HybridAlgoRecallDiagnosticSnapshot_ACU {
  const scope = readCurrentRecallScope_ACU();
  return {
    timestamp: Date.now(),
    mode,
    belowThreshold: result.belowThreshold,
    totalRowCount: result.totalRowCount,
    selectedCount: result.selectedRows.length,
    ...(blueLightCount !== undefined ? { blueLightCount } : {}),
    elapsedMs: result.elapsedMs,
    ...(queryText !== undefined ? { queryText } : {}),
    chatFileIdentifier: scope.chatFileIdentifier,
    isolationKey: scope.isolationKey,
    selectedIndexCodes: [...result.selectedIndexCodes],
    selectedRowIds: [...result.selectedRowIds],
    recentFixedRowIds: [...result.recentFixedRowIds],
    rankedRowIds: [...result.rankedRowIds],
    selectedItems: buildSelectedDiagnosticItems_ACU(result),
    topCandidates: result.candidates
      .slice(0, MAX_DIAGNOSTIC_TOP_CANDIDATES_ACU)
      .map((candidate) => ({
        rowId: candidate.rowId,
        indexCode: candidate.indexCode,
        summary: candidate.summary,
        finalScore: candidate.finalScore,
        coreRelevance: candidate.coreRelevance,
        entityScore: candidate.entityScore,
        bm25Score: candidate.bm25Score,
        conceptScore: candidate.conceptScore,
        graphScore: candidate.graphScore,
        priorScore: candidate.priorScore,
        selected: candidate.selected,
        selectionReason: candidate.selectionReason,
      })),
    scoringEngine: 'local',
  };
}

function buildDiagnosticFromDecisionResult_ACU(
  result: Extract<RunHybridAlgoDecisionModelRecallResult_ACU, { status: 'success' }>,
  blueLightCount: number,
  queryText: string,
): HybridAlgoRecallDiagnosticSnapshot_ACU {
  const scope = readCurrentRecallScope_ACU();
  const scoreByRowId = new Map(result.candidates.map((c) => [c.row.rowId, c.fineScore]));
  return {
    timestamp: Date.now(),
    mode: 'normal',
    belowThreshold: false,
    totalRowCount: result.totalRowCount,
    selectedCount: result.selectedRows.length,
    blueLightCount,
    elapsedMs: result.elapsedMs,
    queryText,
    chatFileIdentifier: scope.chatFileIdentifier,
    isolationKey: scope.isolationKey,
    selectedIndexCodes: [...result.selectedIndexCodes],
    selectedRowIds: [...result.selectedRowIds],
    recentFixedRowIds: [],
    rankedRowIds: [...result.rankedRowIds],
    selectedItems: result.selectedRows.map((row) => ({
      rowId: row.rowId,
      indexCode: row.indexCode,
      timeSpan: row.timeSpan,
      location: row.location,
      summary: row.summary,
      chronicleText: row.chronicleText,
      finalScore: scoreByRowId.get(row.rowId) ?? 0,
      selectionReason: 'ranked',
    })),
    topCandidates: result.candidates
      .slice(0, MAX_DIAGNOSTIC_TOP_CANDIDATES_ACU)
      .map((candidate) => ({
        rowId: candidate.row.rowId,
        indexCode: candidate.row.indexCode,
        summary: candidate.row.summary,
        finalScore: candidate.fineScore,
        coreRelevance: candidate.fineScore,
        entityScore: 0,
        bm25Score: 0,
        conceptScore: 0,
        graphScore: 0,
        priorScore: 0,
        selected: candidate.selected,
        selectionReason: candidate.selected ? 'ranked' : 'filtered_out',
      })),
    scoringEngine: 'decision_model',
  };
}

function resolveEffectiveDecisionScoringConfig_ACU(
  override: RunHybridAlgoNormalModeRecallOptions_ACU['decisionConfig'],
): HybridAlgoDecisionScoringConfig_ACU | null {
  if (override === null) return null;
  if (override !== undefined) {
    return normalizeHybridAlgoDecisionScoringConfig_ACU(override).config;
  }
  return readHybridAlgoDecisionScoringConfig_ACU().config;
}

function normalizePlanToConfig_ACU(
  plan: Partial<HybridAlgoRecallConfig_ACU> | HybridAlgoRecallPlan_ACU | null | undefined,
): Partial<HybridAlgoRecallConfig_ACU> | undefined {
  if (!plan || typeof plan !== 'object') return undefined;
  return {
    ...(plan.resultCount !== undefined ? { resultCount: plan.resultCount } : {}),
    ...(plan.recentFixedCount !== undefined ? { recentFixedCount: plan.recentFixedCount } : {}),
    ...('recentSkipLatestCount' in plan && plan.recentSkipLatestCount !== undefined
      ? { recentSkipLatestCount: plan.recentSkipLatestCount }
      : {}),
    ...(plan.minRelevance !== undefined ? { minRelevance: plan.minRelevance } : {}),
    ...(plan.mmrPenalty !== undefined ? { mmrPenalty: plan.mmrPenalty } : {}),
    ...(plan.recencyHalfLifeRows !== undefined
      ? { recencyHalfLifeRows: plan.recencyHalfLifeRows }
      : {}),
    ...('minFinalScore' in plan && plan.minFinalScore !== undefined
      ? { minFinalScore: plan.minFinalScore }
      : {}),
    ...('mmrJaccardThreshold' in plan && plan.mmrJaccardThreshold !== undefined
      ? { mmrJaccardThreshold: plan.mmrJaccardThreshold }
      : {}),
    ...('weights' in plan && plan.weights !== undefined ? { weights: plan.weights } : {}),
  };
}

/**
 * 从聊天历史或零层逻辑历史中提取最近 2 轮非系统对话文本，并自动剔除末尾与本轮输入重复的用户楼层。
 */
export function extractRecentTurnsForHybridAlgoRecall_ACU(
  messages: readonly Record<string, unknown>[] | null | undefined,
  currentInput: string,
): HybridAlgoQueryTurn_ACU[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const normalizedCurrentInput = String(currentInput ?? '').trim();
  const nonSystemTurns: HybridAlgoQueryTurn_ACU[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') continue;
    const rawRole = typeof msg.role === 'string' ? msg.role.trim().toLowerCase() : '';
    if (msg.is_system === true || rawRole === 'system') continue;

    const rawText =
      typeof msg.mes === 'string'
        ? msg.mes
        : typeof msg.content === 'string'
          ? msg.content
          : '';
    const text = rawText.trim();
    if (!text) continue;

    const role: 'user' | 'assistant' =
      msg.is_user === true || rawRole === 'user' ? 'user' : 'assistant';
    nonSystemTurns.push({ role, text });
  }

  if (nonSystemTurns.length > 0 && normalizedCurrentInput) {
    const last = nonSystemTurns[nonSystemTurns.length - 1];
    if (last.role === 'user' && last.text === normalizedCurrentInput) {
      nonSystemTurns.pop();
    }
  }

  return nonSystemTurns.slice(-2);
}

function findChronicleSheetInTableData_ACU(
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined,
): Sheet_ACU | null {
  if (!tableData || typeof tableData !== 'object') return null;
  let candidate: Sheet_ACU | null = null;
  for (const key of Object.keys(tableData)) {
    if (!key.startsWith('sheet_')) continue;
    const sheet = tableData[key] as Sheet_ACU | undefined;
    if (!sheet || typeof sheet !== 'object' || !Array.isArray(sheet.content)) continue;
    const name = String(sheet.name ?? '').trim();
    if (!isChronicleSheetName_ACU(name)) continue;
    if (!candidate || name === '纪要表') {
      candidate = sheet;
    }
  }
  return candidate;
}

interface VisibleFormatColumn_ACU {
  sourceIndex: number;
  header: string;
  physicalName: string;
}

function isRowIdFormatColumn_ACU(col: VisibleFormatColumn_ACU): boolean {
  const headerKey = col.header.trim().toLowerCase();
  const physicalKey = col.physicalName.trim().toLowerCase();
  if (
    headerKey === 'row_id' ||
    headerKey === 'rowid' ||
    physicalKey === 'row_id' ||
    physicalKey === 'rowid'
  ) {
    return true;
  }
  if (col.sourceIndex === 0 && !headerKey) {
    return true;
  }
  return false;
}

function resolveZeroLayerChronicleVisibleColumns_ACU(sheet: Sheet_ACU): VisibleFormatColumn_ACU[] {
  let rawColumns: VisibleFormatColumn_ACU[] = [];
  try {
    rawColumns = getSheetColumnProjection_ACU(sheet).visibleColumns.map((col) => ({
      sourceIndex: col.sourceIndex,
      header: String(col.header ?? '').trim(),
      physicalName: String(col.physicalName ?? '').trim(),
    }));
  } catch {
    const headerRow = Array.isArray(sheet.content?.[0]) ? sheet.content[0] : [];
    rawColumns = headerRow.map((cell, index) => {
      const text = String(cell ?? '').trim();
      return { sourceIndex: index, header: text, physicalName: text };
    });
  }

  return rawColumns.filter((col) => {
    if (isRowIdFormatColumn_ACU(col)) return false;
    if (isHybridAlgoRecallTagColumn_ACU(col.header, col.physicalName)) return false;
    return true;
  });
}

function resolveMainColumnsForExportDedup_ACU(
  sheet: Sheet_ACU,
  visibleColumns: VisibleFormatColumn_ACU[],
): VisibleFormatColumn_ACU[] {
  const cfg = sheet.exportConfig;
  if (!cfg || cfg.extraIndexEnabled !== true) return visibleColumns;
  const extraCols = Array.isArray(cfg.extraIndexColumns) ? cfg.extraIndexColumns : [];
  const modeMap =
    cfg.extraIndexColumnModes && typeof cfg.extraIndexColumnModes === 'object'
      ? (cfg.extraIndexColumnModes as Record<string, string>)
      : {};
  const indexOnlyHeaders = new Set<string>();
  for (const colName of extraCols) {
    if (typeof colName === 'string' && modeMap[colName] === 'index_only') {
      indexOnlyHeaders.add(colName);
    }
  }
  if (indexOnlyHeaders.size === 0) return visibleColumns;
  return visibleColumns.filter((col) => !indexOnlyHeaders.has(col.header));
}

function formatChronicleRowLine_ACU(
  rawRow: readonly (string | null)[],
  columns: readonly VisibleFormatColumn_ACU[],
): string {
  const cells = columns.map((col) => {
    const v = rawRow[col.sourceIndex];
    return v === null || v === undefined ? '' : String(v);
  });
  return `| ${cells.join(' | ')} |`;
}

function applyInjectionTemplate_ACU(template: unknown, tableMarkdown: string): string {
  const raw = typeof template === 'string' ? template.trim() : '';
  if (!raw) {
    return DEFAULT_ZERO_LAYER_HYBRID_INJECTION_TEMPLATE_ACU.replace('$1', () => tableMarkdown);
  }
  if (raw.includes('$1')) {
    return raw.replace('$1', () => tableMarkdown);
  }
  return `${raw}\n${tableMarkdown}`;
}

function mapEntryPlacementToZeroLayerPromptPlacement_ACU(
  rawPlacement: unknown,
): Pick<ZeroLayerFinalPrompt_ACU, 'position' | 'depth' | 'role'> {
  const source =
    rawPlacement && typeof rawPlacement === 'object'
      ? (rawPlacement as Record<string, unknown>)
      : {};
  const rawPos = String(source.position ?? '').trim().toLowerCase();
  const normalized = normalizePlacementConfig_ACU(rawPlacement, DEFAULT_ENTRY_PLACEMENT_ACU);

  let position: ZeroLayerFinalPrompt_ACU['position'];
  if (normalized.position === 'before_character_definition') {
    position = 'before_character_definition';
  } else if (normalized.position === 'after_character_definition') {
    position = 'after_character_definition';
  } else {
    position = 'at_depth';
  }

  let role: ZeroLayerFinalPrompt_ACU['role'] = 'system';
  if (
    source.role === 1 ||
    source.role === 'user' ||
    rawPos === 'at_depth_as_user'
  ) {
    role = 'user';
  } else if (
    source.role === 2 ||
    source.role === 'assistant' ||
    rawPos === 'at_depth_as_assistant'
  ) {
    role = 'assistant';
  }

  const parsedDepth = Number.isFinite(normalized.depth) ? Math.trunc(normalized.depth) : 2;
  const depth = position === 'at_depth' ? Math.max(0, parsedDepth) : 0;

  return { position, depth, role };
}

/**
 * 普通模式发送前纯算法召回入口：
 * - 读取当前表格与近期 2 轮非系统对话执行 `< 5ms` 本地召回；
 * - 若有效纪要行数 <= resultCount（belowThreshold），全量纪要行切蓝灯；
 * - 否则仅选中行（Top-K + 近期保底）切蓝灯，其余恢复绿灯；
 * - 主动取消/切换聊天等 AbortError 正常抛出以阻断失效发送；其余异常 fail-safe，不阻断主发送。
 */
export async function runHybridAlgoNormalModeRecall_ACU(
  options: RunHybridAlgoNormalModeRecallOptions_ACU,
): Promise<RunHybridAlgoNormalModeRecallResult_ACU> {
  try {
    options.assertActive?.();

    const explicitPlan = options.plan !== undefined ? options.plan : undefined;
    let effectivePlan = explicitPlan;
    if (effectivePlan === undefined) {
      if (!isHybridAlgoRecallEnabledSafe_ACU()) {
        return { success: true, skipped: true, reason: 'hybrid_algo_disabled' };
      }
      effectivePlan = getHybridAlgoRecallPlanSafe_ACU();
      if (!effectivePlan) {
        return { success: true, skipped: true, reason: 'hybrid_algo_plan_unavailable' };
      }
    } else if (effectivePlan === null) {
      return { success: true, skipped: true, reason: 'hybrid_algo_plan_unavailable' };
    }

    const tableData =
      options.tableData !== undefined ? options.tableData : currentJsonTableData_ACU;
    const currentInput = String(options.userInput ?? '').trim();
    if (!tableData || typeof tableData !== 'object') {
      const scope = readCurrentRecallScope_ACU();
      setLastHybridAlgoRecallDiagnostic_ACU({
        timestamp: Date.now(),
        mode: 'normal',
        belowThreshold: false,
        totalRowCount: 0,
        selectedCount: 0,
        blueLightCount: 0,
        elapsedMs: 0,
        queryText: currentInput,
        chatFileIdentifier: scope.chatFileIdentifier,
        isolationKey: scope.isolationKey,
        selectedIndexCodes: [],
        selectedRowIds: [],
        recentFixedRowIds: [],
        rankedRowIds: [],
        selectedItems: [],
        topCandidates: [],
      });
      return { success: true, skipped: true, reason: 'no_table_data' };
    }

    const chat =
      options.chat ??
      (Array.isArray(SillyTavern_API_ACU?.chat)
        ? (SillyTavern_API_ACU.chat as Record<string, unknown>[])
        : []);
    const recentTurns = extractRecentTurnsForHybridAlgoRecall_ACU(chat, currentInput);

    // 可选：Google Gemini Decisions API 两阶段评分通道（默认关闭）
    let decisionFallbackReason: string | undefined;
    const effectiveDecisionConfig = resolveEffectiveDecisionScoringConfig_ACU(options.decisionConfig);
    if (effectiveDecisionConfig?.enabled) {
      const readiness = getHybridAlgoDecisionScoringReadiness_ACU(effectiveDecisionConfig);
      if (!readiness.ready) {
        decisionFallbackReason = readiness.reason || '决策模型配置不完整';
        logWarn_ACU(
          `[混合算法召回][normal][decision-model] ${decisionFallbackReason}，本轮回退到本地混合算法召回。`,
        );
        notify_ACU(
          'warning',
          `决策模型评分配置不完整（${decisionFallbackReason}），本轮已回退到本地混合算法召回。`,
          { title: '决策模型评分' },
        );
      } else {
        const recallScope = readCurrentRecallScope_ACU();
        const cacheScopeKey = `${recallScope.chatFileIdentifier}::${recallScope.isolationKey}`;
        try {
          const decisionResult = await runHybridAlgoDecisionModelRecall_ACU({
            tableData,
            currentInput,
            recentTurns,
            config: effectiveDecisionConfig,
            signal: options.signal,
            cacheScopeKey,
            requestBatch: options.decisionRequestBatch,
          });
          options.assertActive?.();

          if (decisionResult.status === 'skipped') {
            setLastHybridAlgoRecallDiagnostic_ACU({
              timestamp: Date.now(),
              mode: 'normal',
              belowThreshold: false,
              totalRowCount: 0,
              selectedCount: 0,
              blueLightCount: 0,
              elapsedMs: decisionResult.elapsedMs,
              queryText: currentInput,
              chatFileIdentifier: recallScope.chatFileIdentifier,
              isolationKey: recallScope.isolationKey,
              selectedIndexCodes: [],
              selectedRowIds: [],
              recentFixedRowIds: [],
              rankedRowIds: [],
              selectedItems: [],
              topCandidates: [],
              scoringEngine: 'decision_model',
            });
            logDebug_ACU(
              `[混合算法召回][normal][decision-model] skipped=no_rows, source=${options.source || 'default'}, protocol=${effectiveDecisionConfig.protocol}, transport=${effectiveDecisionConfig.transportMode}, elapsedMs=${decisionResult.elapsedMs}`,
            );
            return {
              success: true,
              skipped: true,
              reason: decisionResult.reason,
              scoringEngine: 'decision_model',
              elapsedMs: decisionResult.elapsedMs,
            };
          }

          // 关键语义：零命中（selectedIndexCodes = []）绝不走 { all: true }，
          // 必须撤回上一轮蓝灯使本轮 0 条纪要亮蓝灯。
          const blueLightCount = await applyChronicleTableBlueLights_ACU(
            decisionResult.selectedIndexCodes,
            {
              assertActive: options.assertActive,
              onEntriesApplied: options.onEntriesApplied,
            },
          );

          setLastHybridAlgoRecallDiagnostic_ACU(
            buildDiagnosticFromDecisionResult_ACU(decisionResult, blueLightCount, currentInput),
          );

          const maxLoggedScores = 40;
          const scoreItems = decisionResult.candidates.slice(0, maxLoggedScores).map((item) => {
            const label = String(item.row.indexCode || item.row.rowId || `#${item.row.rowOrder}`);
            const fineStr = item.fineScore.toFixed(2);
            const coarseStr = item.coarseScore !== undefined ? `(c:${item.coarseScore.toFixed(2)})` : '';
            return `${label}:${fineStr}${coarseStr}`;
          });
          const overflowCount = Math.max(0, decisionResult.candidates.length - maxLoggedScores);
          const scoresSummary =
            overflowCount > 0 ? `${scoreItems.join(', ')}, ...(+${overflowCount})` : scoreItems.join(', ');
          const stageLabel =
            decisionResult.stageMode === 'two_stage' ? '两阶段评分(two_stage)' : '直接正文评分(direct_fine)';

          logDebug_ACU(
            `[混合算法召回][normal][decision-model] source=${options.source || 'default'}, protocol=${decisionResult.protocol}, transport=${decisionResult.transportMode}, cache=${decisionResult.cacheStatus}, stage=${stageLabel}, validRows=${decisionResult.totalRowCount}, coarseCandidates=${decisionResult.coarseCandidateCount}(batches=${decisionResult.coarseBatchCount}), fineCandidates=${decisionResult.fineCandidateCount}(batches=${decisionResult.fineBatchCount}), returnedScores=${decisionResult.returnedScoreCount}, minScore=${effectiveDecisionConfig.minScore}, selected=${decisionResult.selectedRows.length}[${decisionResult.selectedIndexCodes.join(',')}], blueLights=${blueLightCount}, elapsedMs=${decisionResult.elapsedMs}, rawScores=[${scoresSummary}]`,
          );

          return {
            success: true,
            belowThreshold: false,
            totalRowCount: decisionResult.totalRowCount,
            selectedCount: decisionResult.selectedRows.length,
            blueLightCount,
            selectedIndexCodes: [...decisionResult.selectedIndexCodes],
            elapsedMs: decisionResult.elapsedMs,
            scoringEngine: 'decision_model',
          };
        } catch (decisionError) {
          if (isAbortError_ACU(decisionError)) {
            throw decisionError;
          }
          const rawReason =
            decisionError instanceof Error ? decisionError.message : String(decisionError);
          decisionFallbackReason = sanitizeDecisionErrorText_ACU(rawReason, effectiveDecisionConfig.apiKey);
          const errorStage =
            decisionError instanceof DecisionsApiHttpError_ACU ? decisionError.stage : 'unknown';
          const errorStatus =
            decisionError instanceof DecisionsApiHttpError_ACU && decisionError.status !== undefined
              ? String(decisionError.status)
              : 'n/a';
          logWarn_ACU(
            `[混合算法召回][normal][decision-model] 决策模型评分失败，本轮回退到本地混合算法召回: protocol=${effectiveDecisionConfig.protocol}, transport=${effectiveDecisionConfig.transportMode}, stage=${errorStage}, httpStatus=${errorStatus}, error=${decisionFallbackReason}`,
          );
          notify_ACU(
            'warning',
            `决策模型评分失败（${decisionFallbackReason}），本轮已回退到本地混合算法召回。`,
            { title: '决策模型评分' },
          );
          options.assertActive?.();
        }
      }
    }

    const recallResult = runHybridAlgoRecall_ACU({
      tableData,
      currentInput,
      recentTurns,
      config: normalizePlanToConfig_ACU(effectivePlan),
    });

    options.assertActive?.();

    const blueLightCount = recallResult.belowThreshold
      ? await applyChronicleTableBlueLights_ACU([], {
          all: true,
          assertActive: options.assertActive,
          onEntriesApplied: options.onEntriesApplied,
        })
      : await applyChronicleTableBlueLights_ACU(recallResult.selectedIndexCodes, {
          assertActive: options.assertActive,
          onEntriesApplied: options.onEntriesApplied,
        });

    const localDiagnostic = buildDiagnosticFromResult_ACU(
      'normal',
      recallResult,
      blueLightCount,
      currentInput,
    );
    if (decisionFallbackReason) {
      localDiagnostic.decisionFallbackReason = decisionFallbackReason;
    }
    setLastHybridAlgoRecallDiagnostic_ACU(localDiagnostic);

    logDebug_ACU(
      `[混合算法召回][normal] source=${options.source || 'default'}, total=${recallResult.totalRowCount}, selected=${recallResult.selectedRows.length}, belowThreshold=${recallResult.belowThreshold}, blueLights=${blueLightCount}, elapsedMs=${recallResult.elapsedMs}`,
    );

    return {
      success: true,
      belowThreshold: recallResult.belowThreshold,
      totalRowCount: recallResult.totalRowCount,
      selectedCount: recallResult.selectedRows.length,
      blueLightCount,
      selectedIndexCodes: [...recallResult.selectedIndexCodes],
      elapsedMs: recallResult.elapsedMs,
      scoringEngine: 'local',
      ...(decisionFallbackReason ? { decisionFallbackReason } : {}),
      recallResult,
    };
  } catch (error) {
    if (isAbortError_ACU(error)) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    logWarn_ACU('[混合算法召回][normal] 发送前召回异常（fail-safe，不阻断发送）:', error);
    const scope = readCurrentRecallScope_ACU();
    setLastHybridAlgoRecallDiagnostic_ACU({
      timestamp: Date.now(),
      mode: 'normal',
      belowThreshold: false,
      totalRowCount: 0,
      selectedCount: 0,
      blueLightCount: 0,
      elapsedMs: 0,
      queryText: String(options.userInput ?? '').trim(),
      chatFileIdentifier: scope.chatFileIdentifier,
      isolationKey: scope.isolationKey,
      selectedIndexCodes: [],
      selectedRowIds: [],
      recentFixedRowIds: [],
      rankedRowIds: [],
      selectedItems: [],
      topCandidates: [],
      error: message,
    });
    return {
      success: false,
      reason: message,
    };
  }
}

/**
 * 零层单楼专用纯同步纯算法召回装配入口：
 * - 严格纯同步、绝不触碰任何宿主世界书 API；
 * - 基于当前零层分支 tableData 与 history（提取近 2 轮非系统对话）执行召回；
 * - belowThreshold 时全量装配有效纪要行，否则按原始时间序装配选中行；
 * - 格式化严格过滤「召回标签 / recall_tags」与 row_id 列；
 * - 同步产出 filterTexts[] 用于在 processChatCompletionReady_ACU 中剔除宿主世界书偶然绿灯触发的重复纪要内容。
 */
export function buildZeroLayerHybridAlgoRecallInjection_ACU(
  input: BuildZeroLayerHybridAlgoRecallInjectionInput_ACU,
): ZeroLayerHybridAlgoRecallInjection_ACU {
  let effectivePlan = input.plan;
  if (effectivePlan === undefined) {
    try {
      effectivePlan = getHybridAlgoRecallPlanSafe_ACU();
    } catch {
      effectivePlan = null;
    }
  }

  const currentInput = String(input.currentInput ?? '').trim();
  const recentTurns = extractRecentTurnsForHybridAlgoRecall_ACU(input.history, currentInput);

  const recallResult = runHybridAlgoRecall_ACU({
    tableData: input.tableData,
    currentInput,
    recentTurns,
    config: normalizePlanToConfig_ACU(effectivePlan),
  });

  setLastHybridAlgoRecallDiagnostic_ACU(
    buildDiagnosticFromResult_ACU('zero-layer', recallResult, undefined, currentInput),
  );

  const emptyResult = (): ZeroLayerHybridAlgoRecallInjection_ACU => ({
    prompts: [],
    filterTexts: [],
    belowThreshold: recallResult.belowThreshold,
    totalRowCount: recallResult.totalRowCount,
    selectedCount: 0,
    selectedIndexCodes: [],
    elapsedMs: recallResult.elapsedMs,
    recallResult,
  });

  if (recallResult.selectedRows.length === 0) {
    return emptyResult();
  }

  const chronicleSheet = findChronicleSheetInTableData_ACU(input.tableData);
  if (!chronicleSheet) {
    return emptyResult();
  }

  const visibleColumns = resolveZeroLayerChronicleVisibleColumns_ACU(chronicleSheet);
  if (visibleColumns.length === 0) {
    return emptyResult();
  }

  const headers = visibleColumns.map((col) => col.header);
  const formattedRowLines: string[] = [];
  const filterTextSet = new Set<string>();
  const dedupMainColumns = resolveMainColumnsForExportDedup_ACU(chronicleSheet, visibleColumns);
  const hasDistinctDedupColumns =
    dedupMainColumns.length > 0 && dedupMainColumns.length !== visibleColumns.length;

  // recallResult.selectedRows 在 scorer 中已按 rowOrder 升序排列（belowThreshold 时为全量有效行）
  for (const row of recallResult.selectedRows) {
    const rowLine = formatChronicleRowLine_ACU(row.rawRow, visibleColumns);
    formattedRowLines.push(rowLine);
    if (rowLine.trim()) {
      filterTextSet.add(rowLine.trim());
    }
    if (hasDistinctDedupColumns) {
      const mainRowLine = formatChronicleRowLine_ACU(row.rawRow, dedupMainColumns);
      if (mainRowLine.trim()) {
        filterTextSet.add(mainRowLine.trim());
      }
    }
  }

  const tableMarkdown = [
    `| ${headers.join(' | ')} |`,
    `|${headers.map(() => '---').join('|')}|`,
    ...formattedRowLines,
  ].join('\n');

  const content = applyInjectionTemplate_ACU(
    chronicleSheet.exportConfig?.injectionTemplate,
    tableMarkdown,
  );
  const placement = mapEntryPlacementToZeroLayerPromptPlacement_ACU(
    chronicleSheet.exportConfig?.entryPlacement,
  );

  const prompts: ZeroLayerFinalPrompt_ACU[] = content.trim()
    ? [
        {
          role: placement.role,
          position: placement.position,
          depth: placement.depth,
          content,
        },
      ]
    : [];

  const filterTexts = Array.from(filterTextSet).sort((a, b) => b.length - a.length);

  logDebug_ACU(
    `[混合算法召回][zero-layer] total=${recallResult.totalRowCount}, selected=${recallResult.selectedRows.length}, belowThreshold=${recallResult.belowThreshold}, prompts=${prompts.length}, filterTexts=${filterTexts.length}, elapsedMs=${recallResult.elapsedMs}`,
  );

  return {
    prompts,
    filterTexts,
    belowThreshold: recallResult.belowThreshold,
    totalRowCount: recallResult.totalRowCount,
    selectedCount: recallResult.selectedRows.length,
    selectedIndexCodes: [...recallResult.selectedIndexCodes],
    elapsedMs: recallResult.elapsedMs,
    recallResult,
  };
}
