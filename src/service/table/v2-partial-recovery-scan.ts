/**
 * service/table/v2-partial-recovery-scan.ts — K3A（步骤 3B-3a）：
 * 坏记录只读扫描与按单表推进的只读回放。
 *
 * 设计约束：
 * - 纯只读：不写聊天、不触发保存、不修改 independentTableStates_ACU、不写回放缓存、不调度后台固化；
 * - 复用 storage-frame-v2-replay 的既有帧解析、操作应用、行身份归一化与 SQLite 引擎，不另写一套回放规则；
 * - 严格返回结构化数据，不拼接面向用户的 UI 提示文案（供 K3B 界面消费）；
 * - 模板临时垫底的空表不算读出；
 * - 无法判断归属的根后坏记录单独标记，结果明确表达“不能保证其他表完好”；
 * - 一次操作涉及多张表（如 sql_batch）且无法拆分归属时按涉及的全部表处理，不猜测。
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { SqliteEngine } from '../../data/sqlite/sqlite-engine';
import { SyncBridge } from '../../data/sqlite/sync-bridge';
import { parseDDLTableName } from '../../shared/ddl-utils';
import type { Mate_ACU, Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { getPhysicalTableNameFromResolvedMap_ACU, resolvePhysicalTableNames_ACU } from '../../shared/sheet-identity';
import { decodeSqlIdentifier_ACU } from '../../shared/sql-mutation-table-rebind';
import { buildSheetTableAliasMap_ACU } from '../../shared/sql-read-resolver';
import { getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import {
  cloneSpv79TransitionData_ACU,
  isAfterSpv79TransitionCutoff_ACU,
  isEntryAfterSpv79TransitionCutoff_ACU,
  isFrameArtifactAfterSpv79TransitionCutoff_ACU,
} from './compat-transition-checkpoint';
import {
  applyTableOperationV2_ACU,
  applyTablePatchV2_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  createReplayIdentityMergeContext_ACU,
  disposeSqlReplayRuntime_ACU,
  extractTableEditDslCommands_ACU,
  findLastUsableReplacementAnchor_ACU,
  getExportedSqlReplayRuntimeState_ACU,
  getReplayOrderedFrameLogEntries_ACU,
  materializeSqlRuntimeToState_ACU,
  mergeSameNameSheetIdentitiesForReplay_ACU,
  normalizeHistoricalReplayState_ACU,
  normalizeLegacyDuplicateCheckpointState_ACU,
  normalizeSheetCheckpointTimelineForReplay_ACU,
  normalizeSqlStatementsForReplay_ACU,
  parseDslArgs_ACU,
  redactReplaySqlFailureMessage_ACU,
  redirectReplaySheetKey_ACU,
  registerReplayKeyRedirect_ACU,
  resolveDslReplaySheetKeys_ACU,
  resolveHeaderOnlyTemplateSnapshot_ACU,
  shouldSkipDormantSqlSheetBatchForReplay_ACU,
  supersedeSameNameSheetForReplay_ACU,
  type ReplayIdentityMergeContext_ACU,
  type ReplacementAnchor_ACU,
  type SqlReplayRuntime_ACU,
  type TableReplayBaseKindV2_ACU,
} from './storage-frame-v2-replay';
import {
  extractValidEventSheetKeys_ACU,
  inspectIsolatedDataContainer_ACU,
  isReplayableV2TagData_ACU,
  resolveV2ReplayRoot_ACU,
  sanitizeScheduleSummaryMapV2_ACU,
  sanitizeSheetScheduleSummaryV2_ACU,
} from './storage-frame-v2-root';
import { hasV2TableHistoryEvidence_ACU } from './storage-strategy-resolver';
import type {
  TableCheckpointScheduleSummaryV2_ACU,
  TableMutationLogEntryV2_ACU,
  TableMutationOperationV2_ACU,
  TablePatchV2_ACU,
  TableSheetCheckpointV2_ACU,
  TableStorageFrameV2_ACU,
} from './storage-frame-v2-types';
import {
  evaluateRecoveryBackupsForIsolation_ACU,
  type RecoveryBackupBlockedReasonCode_ACU,
  type RecoveryBackupEvaluation_ACU,
} from './table-v2-recovery-service';

export type V2UnreadableRecordScope_ACU = 'before_root' | 'at_or_after_root';

export type V2UnreadableRecordAttribution_ACU =
  | 'single_sheet'
  | 'multi_sheet'
  | 'unattributable';

export type V2UnreadableRecordArtifactKind_ACU =
  | 'isolated_container'
  | 'isolation_slot'
  | 'storage_frame'
  | 'full_checkpoint'
  | 'per_sheet_checkpoint'
  | 'sheet_timeline_event'
  | 'log_entry'
  | 'operation'
  | 'patch';

export interface V2UnreadableRecordEntry_ACU {
  /** 坏记录实际所在的消息下标（绝不用存档起点替代）。 */
  messageIndex: number;
  /** 坏记录实际所在的 1-based AI 楼层号。 */
  aiFloor: number;
  /** 位于当前回放起点之前，还是回放起点及之后。 */
  scope: V2UnreadableRecordScope_ACU;
  /** 坏记录载体类型。 */
  artifactKind: V2UnreadableRecordArtifactKind_ACU;
  /** 归属分类：单表 / 多表 / 无法判断归属。 */
  attribution: V2UnreadableRecordAttribution_ACU;
  /** 归属的表键列表（去重升序）；无法判断归属时为空数组。 */
  sheetKeys: string[];
  /** 脱敏后的结构化失败原因。 */
  reason: string;
  /** 日志序号（仅 log_entry / operation / patch 时提供）。 */
  seq?: number;
  /** 操作或补丁下标（仅 operation / patch 时提供）。 */
  operationIndex?: number;
  /** 操作或补丁种类（如 sql_sheet_batch / sql_batch / row_upsert）。 */
  operationKind?: string;
  /** 损坏记录是否明确指向隐藏表事件（如 sheet_hide）。 */
  isHiddenSheetArtifact?: boolean;
}

export type V2PerSheetReadStatus_ACU =
  | 'complete'
  | 'partial'
  | 'no_trusted_data';

export type V2PerSheetVisibility_ACU = 'active' | 'hidden' | 'unknown';

export interface V2PerSheetReadResult_ACU {
  sheetKey: string;
  sheetName: string;
  visibility: V2PerSheetVisibility_ACU;
  isHidden: boolean;
  status: V2PerSheetReadStatus_ACU;
  /** 是否读出真实可信数据（模板临时垫底的空表为 false）。 */
  hasTrustedData: boolean;
  /** 完好表为最新内容；坏表为最后可用内容；无任何可信数据时为 null。 */
  data: Sheet_ACU | null;
  /** 最后可用内容实际所在的消息下标。 */
  lastUsableMessageIndex?: number;
  /** 最后可用内容实际所在的 1-based AI 楼层号。 */
  lastUsableAiFloor?: number;
  /** 坏表从哪条消息下标起缺内容。 */
  missingFromMessageIndex?: number;
  /** 坏表从第几条 AI 回复起缺内容（1-based）。 */
  missingFromAiFloor?: number;
  /** 是否受到根后无法归属坏记录波及（无法保证完好）。 */
  affectedByUnattributableRecord: boolean;
  /** 直接归属或波及该表的坏记录明细。 */
  unreadableRecords: V2UnreadableRecordEntry_ACU[];
  /** 隐藏表溯源信息（只读保留）。 */
  hideSourcePresetName?: string;
  lastTimelineCreatedAt?: number;
  lastTimelineMessageIndex?: number;
  /** 该表的填表进度与导入起算基线（只读提取）。 */
  scheduleSummary?: TableCheckpointScheduleSummaryV2_ACU;
}

export interface V2RecoveryBackupDiagnostic_ACU {
  status: 'none' | 'restorable' | 'blocked';
  hasRestorableBackup: boolean;
  hasAnyBackupEvidence: boolean;
  sourceMessageIndex?: number;
  sourceAiFloor?: number;
  sourceSlot?: 'recoveryBackup' | 'recoveryBackupHistory';
  blockedReasonCode?: RecoveryBackupBlockedReasonCode_ACU;
  blockedReason?: string;
}

export type V2PartialRecoveryOverallStatus_ACU =
  | 'all_complete'
  | 'partial_readable'
  | 'none_readable'
  | 'template_only_empty'
  | 'only_recovery_backup'
  | 'no_v2_history';

export interface V2UnreadableRecordScanResult_ACU {
  isolationKey: string;
  rootMessageIndex: number;
  rootAiFloor: number;
  unreadableRecordCount: number;
  beforeRootUnreadableCount: number;
  atOrAfterRootUnreadableCount: number;
  unattributableRecordCount: number;
  atOrAfterRootUnattributableCount: number;
  hasUnattributableRecords: boolean;
  hasUnattributableAtOrAfterRoot: boolean;
  /** 能否保证其他未被点名的表完好；存在根后无法归属坏记录时恒为 false。 */
  canGuaranteeOtherSheetsIntact: boolean;
  records: V2UnreadableRecordEntry_ACU[];
  unattributableRecords: V2UnreadableRecordEntry_ACU[];
}

export interface V2PerSheetReplayDiagnosisResult_ACU {
  isolationKey: string;
  overallStatus: V2PartialRecoveryOverallStatus_ACU;
  baseKind: TableReplayBaseKindV2_ACU | 'none';
  rootMessageIndex: number;
  rootAiFloor: number;
  /** 仅存在模板临时垫底空表（不算读出）。 */
  isTemplateBaselineOnly: boolean;
  scan: V2UnreadableRecordScanResult_ACU;
  sheetsByKey: Record<string, V2PerSheetReadResult_ACU>;
  allSheetKeys: string[];
  completeSheetKeys: string[];
  partialSheetKeys: string[];
  noTrustedDataSheetKeys: string[];
  readableSheetKeys: string[];
  hiddenSheetKeys: string[];
  /** 合并后的可读活跃表快照（仅含 hasTrustedData && !isHidden 的表；无可读活跃表时为 null）。 */
  usableActiveTableData: TableDataObject_ACU | null;
  recoveryBackup: V2RecoveryBackupDiagnostic_ACU;
}

export interface V2PartialRecoveryScanOptions_ACU {
  chat?: any[];
  isolationKey?: string;
  maxMessageIndex?: number;
}

interface InternalSheetTracker_ACU {
  sheetKey: string;
  sheetName: string;
  visibility: V2PerSheetVisibility_ACU;
  lastUsableData: Sheet_ACU | null;
  lastUsableMessageIndex?: number;
  lastUsableAiFloor?: number;
  broken: boolean;
  missingFromMessageIndex?: number;
  missingFromAiFloor?: number;
  affectedByUnattributableRecord: boolean;
  unreadableRecords: V2UnreadableRecordEntry_ACU[];
  hideSourcePresetName?: string;
  lastTimelineCreatedAt?: number;
  lastTimelineMessageIndex?: number;
}

interface PreRootHiddenEvidence_ACU {
  sheetKey: string;
  data: Sheet_ACU;
  messageIndex: number;
  aiFloor: number;
  hideSourcePresetName?: string;
  createdAt?: number;
}

interface ParsedSheetCheckpointRecord_ACU {
  checkpoint: TableSheetCheckpointV2_ACU;
  ordinal?: number;
  position: number;
}

function deepClone_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject_ACU(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isSheetKey_ACU(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('sheet_');
}

function getErrorReason_ACU(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '未知错误');
  return redactReplaySqlFailureMessage_ACU(raw);
}

function toRecoveryBackupDiagnostic_ACU(evaluation: RecoveryBackupEvaluation_ACU): V2RecoveryBackupDiagnostic_ACU {
  if (evaluation.status === 'restorable') {
    return {
      status: 'restorable',
      hasRestorableBackup: true,
      hasAnyBackupEvidence: true,
      sourceMessageIndex: evaluation.chosen.messageIndex,
      sourceAiFloor: evaluation.chosen.aiFloor,
      sourceSlot: evaluation.chosen.slot,
    };
  }
  if (evaluation.status === 'blocked') {
    return {
      status: 'blocked',
      hasRestorableBackup: false,
      hasAnyBackupEvidence: evaluation.hasAnyBackupEvidence,
      ...(evaluation.sourceMessageIndex !== undefined ? { sourceMessageIndex: evaluation.sourceMessageIndex } : {}),
      blockedReasonCode: evaluation.blockedReasonCode,
      blockedReason: evaluation.reason,
    };
  }
  return {
    status: 'none',
    hasRestorableBackup: false,
    hasAnyBackupEvidence: evaluation.hasAnyBackupEvidence,
  };
}

function hasAnySheetRows_ACU(sheet: Sheet_ACU | null | undefined): boolean {
  return Boolean(sheet && Array.isArray(sheet.content) && sheet.content.length > 1);
}

function createDefaultMate_ACU(): Mate_ACU {
  return { type: 'acu', version: 1 } as Mate_ACU;
}

function validateSingleSheet_ACU(
  sheetKey: string,
  rawSheet: unknown,
  context: string,
  mode: 'checkpoint' | 'historical',
): { ok: true; sheet: Sheet_ACU } | { ok: false; reason: string } {
  if (!isPlainObject_ACU(rawSheet)) {
    return { ok: false, reason: `表 ${sheetKey} 数据不是有效对象` };
  }
  if (!Array.isArray(rawSheet.content) || rawSheet.content.length === 0 || !Array.isArray(rawSheet.content[0])) {
    return { ok: false, reason: `表 ${sheetKey} 缺少有效的表头与 content 数组` };
  }
  const probe: TableDataObject_ACU = {
    mate: createDefaultMate_ACU(),
    [sheetKey]: deepClone_ACU(rawSheet as Sheet_ACU),
  };
  try {
    if (mode === 'checkpoint') {
      normalizeLegacyDuplicateCheckpointState_ACU(probe);
    } else {
      normalizeHistoricalReplayState_ACU(probe, context);
    }
    const validated = probe[sheetKey] as Sheet_ACU | undefined;
    if (!validated || !Array.isArray(validated.content) || validated.content.length === 0) {
      return { ok: false, reason: `表 ${sheetKey} 规范化后数据缺失` };
    }
    return { ok: true, sheet: deepClone_ACU(validated) };
  } catch (error) {
    return { ok: false, reason: getErrorReason_ACU(error) };
  }
}

// ─── SQL 语句表引用解析（用于 sql_batch / 缺 sheetKey 操作的多表归属判定）─────────

type SqlQuote_ACU = '"' | '`' | '[' | null;
interface SqlToken_ACU {
  start: number;
  end: number;
  value: string;
  quote: SqlQuote_ACU;
  depth: number;
  commaBefore: boolean;
}

function isSqlWordStart_ACU(char: string): boolean {
  return /^[A-Za-z_\u0080-\uFFFF]$/.test(char);
}

function isSqlWordPart_ACU(char: string): boolean {
  return /^[A-Za-z0-9_$\u0080-\uFFFF]$/.test(char);
}

function isSqlKeyword_ACU(token: SqlToken_ACU | undefined, keyword: string): boolean {
  return Boolean(token && token.quote === null && token.value.toUpperCase() === keyword);
}

function tokenizeSqlForScan_ACU(sql: string): SqlToken_ACU[] | null {
  const result: SqlToken_ACU[] = [];
  let index = 0;
  let depth = 0;
  const commaDepths = new Set<number>();
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    if (char === '-' && next === '-') {
      index += 2;
      while (index < sql.length && sql[index] !== '\n' && sql[index] !== '\r') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2);
      if (end < 0) return null;
      index = end + 2;
      continue;
    }
    if (char === "'") {
      index += 1;
      while (index < sql.length) {
        if (sql[index] !== "'") index += 1;
        else if (sql[index + 1] === "'") index += 2;
        else { index += 1; break; }
      }
      if (sql[index - 1] !== "'") return null;
      continue;
    }
    if (char === ',') { commaDepths.add(depth); index += 1; continue; }
    if (char === '(') { commaDepths.delete(depth); depth += 1; index += 1; continue; }
    if (char === ')') { depth = Math.max(0, depth - 1); index += 1; continue; }
    if (char === '"' || char === '`' || char === '[') {
      const quote = char as Exclude<SqlQuote_ACU, null>;
      const close = quote === '[' ? ']' : quote;
      const start = index;
      let value = '';
      index += 1;
      let closed = false;
      while (index < sql.length) {
        if (sql[index] !== close) value += sql[index++];
        else if (sql[index + 1] === close) { value += close; index += 2; }
        else { index += 1; closed = true; break; }
      }
      if (!closed) return null;
      result.push({ start, end: index, value, quote, depth, commaBefore: commaDepths.delete(depth) });
      continue;
    }
    if (isSqlWordStart_ACU(char)) {
      const start = index;
      index += 1;
      while (index < sql.length && isSqlWordPart_ACU(sql[index])) index += 1;
      result.push({ start, end: index, value: sql.slice(start, index), quote: null, depth, commaBefore: commaDepths.delete(depth) });
      continue;
    }
    index += 1;
  }
  return result;
}

function readQualifiedTail_ACU(sql: string, tokens: SqlToken_ACU[], start: number): SqlToken_ACU | undefined {
  let token = tokens[start];
  if (!token) return undefined;
  let index = start;
  while (tokens[index + 1]
    && tokens[index + 1].depth === token.depth
    && /^\s*\.\s*$/.test(sql.slice(token.end, tokens[index + 1].start))) {
    token = tokens[++index];
  }
  return token;
}

function collectCteNames_ACU(tokens: SqlToken_ACU[]): Set<string> {
  const names = new Set<string>();
  for (let withIndex = 0; withIndex < tokens.length; withIndex += 1) {
    const withToken = tokens[withIndex];
    if (!isSqlKeyword_ACU(withToken, 'WITH')) continue;
    const depth = withToken.depth;
    let index = withIndex + 1;
    if (isSqlKeyword_ACU(tokens[index], 'RECURSIVE')) index += 1;
    while (tokens[index] && tokens[index].depth === depth) {
      const nameToken = tokens[index];
      index += 1;
      if (tokens[index]?.depth === depth + 1) {
        const colDepth = tokens[index].depth;
        while (tokens[index] && tokens[index].depth >= colDepth) index += 1;
      }
      if (!isSqlKeyword_ACU(tokens[index], 'AS')) break;
      names.add(nameToken.value.toLowerCase());
      index += 1;
      if (!tokens[index] || tokens[index].depth !== depth + 1) break;
      const defDepth = tokens[index].depth;
      while (tokens[index] && tokens[index].depth >= defDepth) index += 1;
      if (!tokens[index]?.commaBefore || tokens[index].depth !== depth) break;
    }
  }
  return names;
}

function extractSqlStatementTableNames_ACU(statement: string): string[] | null {
  const tokens = tokenizeSqlForScan_ACU(statement);
  if (!tokens || tokens.length === 0) return null;

  const cteNames = collectCteNames_ACU(tokens);
  const found: string[] = [];
  const addRef = (token: SqlToken_ACU | undefined): void => {
    if (!token) return;
    if (cteNames.has(token.value.toLowerCase())) return;
    found.push(token.value);
  };

  // DDL: CREATE/ALTER/DROP TABLE
  const first = tokens[0];
  if (isSqlKeyword_ACU(first, 'CREATE') || isSqlKeyword_ACU(first, 'ALTER') || isSqlKeyword_ACU(first, 'DROP')) {
    const ddlTable = parseDDLTableName(statement);
    if (ddlTable) found.push(ddlTable);
    let idx = 1;
    if (isSqlKeyword_ACU(first, 'CREATE') && (isSqlKeyword_ACU(tokens[idx], 'TEMP') || isSqlKeyword_ACU(tokens[idx], 'TEMPORARY'))) {
      idx += 1;
    }
    if (isSqlKeyword_ACU(tokens[idx], 'TABLE')) {
      idx += 1;
      if (isSqlKeyword_ACU(tokens[idx], 'IF')) {
        idx += 1;
        if (isSqlKeyword_ACU(tokens[idx], 'NOT')) idx += 1;
        if (isSqlKeyword_ACU(tokens[idx], 'EXISTS')) idx += 1;
      }
      addRef(readQualifiedTail_ACU(statement, tokens, idx));
    }
  } else {
    // DML: INSERT / REPLACE / UPDATE / DELETE (含 WITH ... 前缀)
    const actionIndex = isSqlKeyword_ACU(first, 'WITH')
      ? tokens.findIndex((token, index) => index > 0 && token.depth === 0
        && token.quote === null
        && ['INSERT', 'REPLACE', 'UPDATE', 'DELETE'].includes(token.value.toUpperCase()))
      : 0;
    const action = actionIndex >= 0 ? tokens[actionIndex] : undefined;
    if (action) {
      if (isSqlKeyword_ACU(action, 'INSERT') || isSqlKeyword_ACU(action, 'REPLACE')) {
        let idx = actionIndex + 1;
        if (isSqlKeyword_ACU(action, 'INSERT') && isSqlKeyword_ACU(tokens[idx], 'OR')) idx += 2;
        if (isSqlKeyword_ACU(tokens[idx], 'INTO')) addRef(readQualifiedTail_ACU(statement, tokens, idx + 1));
      } else if (isSqlKeyword_ACU(action, 'UPDATE')) {
        let idx = actionIndex + 1;
        if (isSqlKeyword_ACU(tokens[idx], 'OR')) idx += 2;
        addRef(readQualifiedTail_ACU(statement, tokens, idx));
      } else if (isSqlKeyword_ACU(action, 'DELETE') && isSqlKeyword_ACU(tokens[actionIndex + 1], 'FROM')) {
        addRef(readQualifiedTail_ACU(statement, tokens, actionIndex + 2));
      }
    }
  }

  // FROM / JOIN / 逗号连接表
  const terminators = new Set(['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'WINDOW', 'RETURNING', 'VALUES', 'SET']);
  const fromDepths = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const upper = token.quote === null ? token.value.toUpperCase() : '';
    if (terminators.has(upper)) fromDepths.delete(token.depth);
    if (upper === 'FROM') fromDepths.add(token.depth);
    if (upper === 'FROM' || upper === 'JOIN') {
      const ref = readQualifiedTail_ACU(statement, tokens, i + 1);
      if (ref && ref.depth === token.depth) addRef(ref);
    } else if (token.commaBefore && fromDepths.has(token.depth)) {
      addRef(token);
    }
  }

  if (found.length === 0) return null;
  return [...new Set(found)];
}

function buildKnownSheetAliasLookup_ACU(
  activeState: TableDataObject_ACU,
  knownSheetDefinitions: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
): { aliasToSheetKey: Map<string, string>; ambiguousAliases: Set<string> } {
  const combined: TableDataObject_ACU = { mate: createDefaultMate_ACU() };
  for (const [key, sheet] of Object.entries(knownSheetDefinitions)) {
    if (isSheetKey_ACU(key) && isPlainObject_ACU(sheet)) combined[key] = sheet;
  }
  for (const [key, sheet] of Object.entries(activeState)) {
    if (isSheetKey_ACU(key) && isPlainObject_ACU(sheet)) combined[key] = sheet as Sheet_ACU;
  }

  const aliasToSheetKey = new Map<string, string>();
  const ambiguousAliases = new Set<string>();
  const register = (rawAlias: unknown, sheetKey: string): void => {
    const normalized = decodeSqlIdentifier_ACU(rawAlias).normalize('NFKC').trim().toLocaleLowerCase('en-US');
    if (!normalized || ambiguousAliases.has(normalized)) return;
    const canonicalKey = redirectReplaySheetKey_ACU(identity, sheetKey);
    const existing = aliasToSheetKey.get(normalized);
    if (existing && existing !== canonicalKey) {
      aliasToSheetKey.delete(normalized);
      ambiguousAliases.add(normalized);
      return;
    }
    aliasToSheetKey.set(normalized, canonicalKey);
  };

  const sheetEntries = Object.entries(combined).filter(([key, value]) => isSheetKey_ACU(key) && isPlainObject_ACU(value));
  if (sheetEntries.length === 0) return { aliasToSheetKey, ambiguousAliases };

  try {
    const resolvedPhysical = resolvePhysicalTableNames_ACU(combined);
    const physicalToKey = new Map<string, string>();
    for (const [sheetKey] of sheetEntries) {
      const physical = getPhysicalTableNameFromResolvedMap_ACU(resolvedPhysical, sheetKey);
      if (physical) {
        physicalToKey.set(physical.toLowerCase(), redirectReplaySheetKey_ACU(identity, sheetKey));
        register(physical, sheetKey);
      }
      register(sheetKey, sheetKey);
      const shortKey = sheetKey.slice('sheet_'.length);
      if (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(shortKey)) register(shortKey, sheetKey);
    }
    const tableAliases = buildSheetTableAliasMap_ACU([combined], {
      includeExtendedAliases: true,
      preResolvedPhysicalNames: [resolvedPhysical],
    });
    for (const conflict of tableAliases.conflicts) {
      ambiguousAliases.add(decodeSqlIdentifier_ACU(conflict).normalize('NFKC').trim().toLocaleLowerCase('en-US'));
      aliasToSheetKey.delete(decodeSqlIdentifier_ACU(conflict).normalize('NFKC').trim().toLocaleLowerCase('en-US'));
    }
    for (const [alias, physical] of tableAliases.aliases) {
      const owner = physicalToKey.get(physical.toLowerCase());
      if (owner) register(alias, owner);
    }
  } catch {
    // 物理名冲突等异常情况下，回退按单表名/DDL表名/别名逐表登记，冲突自动进入 ambiguousAliases。
    for (const [sheetKey, raw] of sheetEntries) {
      const sheet = raw as Sheet_ACU;
      register(sheetKey, sheetKey);
      if (sheet.name) register(sheet.name, sheetKey);
      if (sheet.uid) register(sheet.uid, sheetKey);
      const ddlName = sheet.sourceData?.ddl ? parseDDLTableName(sheet.sourceData.ddl) : null;
      if (ddlName) register(ddlName, sheetKey);
      if (Array.isArray(sheet.sourceData?.tableAliases)) {
        for (const alias of sheet.sourceData.tableAliases) register(alias, sheetKey);
      }
    }
  }
  return { aliasToSheetKey, ambiguousAliases };
}

function attributeSqlStatements_ACU(
  rawStatements: unknown,
  activeState: TableDataObject_ACU,
  knownSheetDefinitions: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
): { attribution: V2UnreadableRecordAttribution_ACU; sheetKeys: string[] } {
  if (!Array.isArray(rawStatements)) {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  const statements = normalizeSqlStatementsForReplay_ACU(rawStatements.map(item => String(item ?? '')));
  if (statements.length === 0) {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  const { aliasToSheetKey, ambiguousAliases } = buildKnownSheetAliasLookup_ACU(
    activeState,
    knownSheetDefinitions,
    identity,
  );
  const resolvedKeys = new Set<string>();
  for (const statement of statements) {
    const tableNames = extractSqlStatementTableNames_ACU(statement);
    if (!tableNames || tableNames.length === 0) {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    for (const tableName of tableNames) {
      const normalized = decodeSqlIdentifier_ACU(tableName).normalize('NFKC').trim().toLocaleLowerCase('en-US');
      if (!normalized || ambiguousAliases.has(normalized)) {
        return { attribution: 'unattributable', sheetKeys: [] };
      }
      const owner = aliasToSheetKey.get(normalized);
      if (!owner) {
        return { attribution: 'unattributable', sheetKeys: [] };
      }
      resolvedKeys.add(owner);
    }
  }
  const sortedKeys = [...resolvedKeys].sort();
  if (sortedKeys.length === 0) return { attribution: 'unattributable', sheetKeys: [] };
  return {
    attribution: sortedKeys.length === 1 ? 'single_sheet' : 'multi_sheet',
    sheetKeys: sortedKeys,
  };
}

function attributeOperationForScan_ACU(
  operation: unknown,
  activeState: TableDataObject_ACU,
  knownSheetDefinitions: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
): { attribution: V2UnreadableRecordAttribution_ACU; sheetKeys: string[] } {
  if (!isPlainObject_ACU(operation) || typeof operation.kind !== 'string') {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  const kind = operation.kind;
  if (kind === 'row_upsert' || kind === 'row_delete' || kind === 'meta_update'
    || kind === 'sheet_replace' || kind === 'sheet_schema_migrate') {
    if (!isSheetKey_ACU(operation.sheetKey)) {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    return {
      attribution: 'single_sheet',
      sheetKeys: [redirectReplaySheetKey_ACU(identity, operation.sheetKey)],
    };
  }
  if (kind === 'sql_sheet_batch') {
    if (isSheetKey_ACU(operation.sheetKey)) {
      const primaryKey = redirectReplaySheetKey_ACU(identity, operation.sheetKey);
      const involved = new Set<string>([primaryKey]);
      // 检查是否额外引用了其他已知表（防御跨表语句藏在 sql_sheet_batch 中）
      if (Array.isArray(operation.statements)) {
        const sqlAttr = attributeSqlStatements_ACU(operation.statements, activeState, knownSheetDefinitions, identity);
        if (sqlAttr.attribution !== 'unattributable') {
          for (const key of sqlAttr.sheetKeys) involved.add(key);
        }
      }
      const keys = [...involved].sort();
      return {
        attribution: keys.length === 1 ? 'single_sheet' : 'multi_sheet',
        sheetKeys: keys,
      };
    }
    return attributeSqlStatements_ACU(operation.statements, activeState, knownSheetDefinitions, identity);
  }
  if (kind === 'sql_batch') {
    return attributeSqlStatements_ACU(operation.statements, activeState, knownSheetDefinitions, identity);
  }
  if (kind === 'table_edit_dsl') {
    if (typeof operation.text !== 'string') {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    const commands = extractTableEditDslCommands_ACU(operation.text);
    if (commands.length === 0) return { attribution: 'unattributable', sheetKeys: [] };
    const sheetKeysOrder = resolveDslReplaySheetKeys_ACU(activeState);
    const involved = new Set<string>();
    for (const commandLine of commands) {
      const match = commandLine.match(/^(insertRow|deleteRow|updateRow)\s*\((.*)\)$/);
      if (!match) return { attribution: 'unattributable', sheetKeys: [] };
      const args = parseDslArgs_ACU(match[2]);
      if (!args) return { attribution: 'unattributable', sheetKeys: [] };
      const tableIndex = Number(args[0]);
      const targetKey = Number.isInteger(tableIndex) ? sheetKeysOrder[tableIndex] : undefined;
      if (!isSheetKey_ACU(targetKey)) return { attribution: 'unattributable', sheetKeys: [] };
      involved.add(redirectReplaySheetKey_ACU(identity, targetKey));
    }
    const keys = [...involved].sort();
    if (keys.length === 0) return { attribution: 'unattributable', sheetKeys: [] };
    return {
      attribution: keys.length === 1 ? 'single_sheet' : 'multi_sheet',
      sheetKeys: keys,
    };
  }
  if (kind === 'data_replace') {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  // 未知 operation kind：即使携带字段也无法保证不跨表产生副作用，统一标记无法归属。
  return { attribution: 'unattributable', sheetKeys: [] };
}

function legacyBarrierForScan_ACU(frame: TableStorageFrameV2_ACU, checkpoint: TableSheetCheckpointV2_ACU): number {
  const barrier = checkpoint.timeline!.afterSeq;
  if (!Number.isInteger(barrier) || barrier < 1 || !Number.isFinite(checkpoint.createdAt)) return barrier;
  const raw = frame.logEntries;
  const entries = Array.isArray(raw) ? raw : isPlainObject_ACU(raw) ? [raw] : [];
  const target = entries.find((entry: any) => entry?.seq === barrier);
  if (target && !(Number.isFinite(target.createdAt) && target.createdAt > checkpoint.createdAt)) return barrier;
  const preceding = entries.filter((entry: any) => Number.isInteger(entry?.seq) && entry.seq < barrier);
  if (!preceding.length || preceding.some((entry: any) => !Number.isFinite(entry.createdAt))) return barrier;
  const committed = preceding.filter((entry: any) => entry.createdAt <= checkpoint.createdAt);
  if (!committed.length) return barrier;
  return Math.max(...committed.map((entry: any) => entry.seq));
}

function parseFrameSheetCheckpointsPerRecord_ACU(
  frame: TableStorageFrameV2_ACU,
  messageIndex: number,
  aiFloor: number,
  scope: V2UnreadableRecordScope_ACU,
  identity: ReplayIdentityMergeContext_ACU,
): {
  validUntimed: TableSheetCheckpointV2_ACU[];
  validTimeline: TableSheetCheckpointV2_ACU[];
  badRecords: V2UnreadableRecordEntry_ACU[];
} {
  const validRecords: ParsedSheetCheckpointRecord_ACU[] = [];
  const badRecords: V2UnreadableRecordEntry_ACU[] = [];
  let position = 0;

  const validateAndAccept = (
    recordKey: string,
    rawCheckpoint: unknown,
    artifactKind: 'per_sheet_checkpoint' | 'sheet_timeline_event',
    ordinal: number | undefined,
  ): void => {
    const pos = position++;
    const cpObj = isPlainObject_ACU(rawCheckpoint) ? rawCheckpoint : null;
    const declaredKey = cpObj?.sheetKey;
    const candidateKey = isSheetKey_ACU(recordKey)
      ? recordKey
      : (isSheetKey_ACU(declaredKey) ? declaredKey : null);
    const isHiddenEvent = cpObj?.timeline?.kind === 'sheet_hide';

    const pushBad = (reason: string): void => {
      badRecords.push({
        messageIndex,
        aiFloor,
        scope,
        artifactKind,
        attribution: candidateKey ? 'single_sheet' : 'unattributable',
        sheetKeys: candidateKey ? [redirectReplaySheetKey_ACU(identity, candidateKey)] : [],
        reason,
        ...(isHiddenEvent ? { isHiddenSheetArtifact: true } : {}),
      });
    };

    if (!cpObj || cpObj.kind !== 'sheet_full') {
      pushBad(`${artifactKind === 'sheet_timeline_event' ? `sheetTimelineEvents` : `perSheetCheckpoints.${recordKey}`} 缺少有效的 sheet_full checkpoint`);
      return;
    }
    if (!candidateKey) {
      pushBad(`perSheetCheckpoints 包含非法键: ${recordKey}`);
      return;
    }
    if (!isPlainObject_ACU(cpObj.data)) {
      pushBad(`${artifactKind === 'sheet_timeline_event' ? 'sheetTimelineEvents' : `perSheetCheckpoints.${recordKey}`} 缺少有效的单表 data`);
      return;
    }
    if (ordinal !== undefined && cpObj.timeline === undefined) {
      pushBad(`sheetTimelineEvents.${ordinal} 缺少有效的 timeline`);
      return;
    }

    let normalizedTimeline: TableSheetCheckpointV2_ACU['timeline'];
    if (cpObj.timeline !== undefined) {
      try {
        normalizedTimeline = normalizeSheetCheckpointTimelineForReplay_ACU(
          cpObj.timeline as NonNullable<TableSheetCheckpointV2_ACU['timeline']>,
          { recordKey: candidateKey, frameMessageIndex: messageIndex, sheetKey: candidateKey },
        );
      } catch (error) {
        pushBad(getErrorReason_ACU(error));
        return;
      }
    }

    const sheetValidation = validateSingleSheet_ACU(candidateKey, cpObj.data, `sheet checkpoint ${candidateKey}`, 'checkpoint');
    if (sheetValidation.ok === false) {
      pushBad(sheetValidation.reason);
      return;
    }

    const normalizedCheckpoint: TableSheetCheckpointV2_ACU = {
      ...(deepClone_ACU(cpObj) as TableSheetCheckpointV2_ACU),
      kind: 'sheet_full',
      sheetKey: candidateKey,
      data: sheetValidation.sheet,
      ...(normalizedTimeline === undefined ? {} : { timeline: normalizedTimeline }),
    };
    validRecords.push({ checkpoint: normalizedCheckpoint, ordinal, position: pos });
  };

  const legacy = (frame as any).perSheetCheckpoints;
  if (legacy !== undefined) {
    if (!isPlainObject_ACU(legacy)) {
      badRecords.push({
        messageIndex,
        aiFloor,
        scope,
        artifactKind: 'per_sheet_checkpoint',
        attribution: 'unattributable',
        sheetKeys: [],
        reason: 'perSheetCheckpoints 必须是按 sheetKey 索引的对象',
      });
    } else {
      for (const [recordKey, checkpoint] of Object.entries(legacy)) {
        validateAndAccept(recordKey, checkpoint, 'per_sheet_checkpoint', undefined);
      }
    }
  }

  const events = (frame as any).sheetTimelineEvents;
  if (events !== undefined) {
    if (!Array.isArray(events)) {
      badRecords.push({
        messageIndex,
        aiFloor,
        scope,
        artifactKind: 'sheet_timeline_event',
        attribution: 'unattributable',
        sheetKeys: [],
        reason: 'sheetTimelineEvents 必须是数组',
      });
    } else {
      const seenOrdinals = new Set<number>();
      for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        const cp = isPlainObject_ACU(event) ? event.checkpoint : undefined;
        const sheetKey = isPlainObject_ACU(cp) && isSheetKey_ACU(cp.sheetKey) ? cp.sheetKey : null;
        const isHiddenEvent = isPlainObject_ACU(cp) && cp.timeline?.kind === 'sheet_hide';
        if (!isPlainObject_ACU(event) || !Number.isSafeInteger(event.ordinal) || event.ordinal < 0 || seenOrdinals.has(event.ordinal)) {
          badRecords.push({
            messageIndex,
            aiFloor,
            scope,
            artifactKind: 'sheet_timeline_event',
            attribution: sheetKey ? 'single_sheet' : 'unattributable',
            sheetKeys: sheetKey ? [redirectReplaySheetKey_ACU(identity, sheetKey)] : [],
            reason: `sheetTimelineEvents[${index}] 包含非法或重复 ordinal`,
            ...(isHiddenEvent ? { isHiddenSheetArtifact: true } : {}),
          });
          continue;
        }
        seenOrdinals.add(event.ordinal);
        validateAndAccept(sheetKey || String(index), cp, 'sheet_timeline_event', event.ordinal);
      }
    }
  }

  // 检查 legacy perSheetCheckpoints 归一化后是否重复 sheetKey（与 getValidatedSheetCheckpoints_ACU 一致）
  const legacyCounts = new Map<string, number>();
  for (const rec of validRecords) {
    if (rec.ordinal === undefined) {
      legacyCounts.set(rec.checkpoint.sheetKey, (legacyCounts.get(rec.checkpoint.sheetKey) || 0) + 1);
    }
  }
  const duplicateLegacyKeys = new Set<string>(
    [...legacyCounts.entries()].filter(([, count]) => count > 1).map(([key]) => key),
  );
  for (const dupKey of duplicateLegacyKeys) {
    badRecords.push({
      messageIndex,
      aiFloor,
      scope,
      artifactKind: 'per_sheet_checkpoint',
      attribution: 'single_sheet',
      sheetKeys: [redirectReplaySheetKey_ACU(identity, dupKey)],
      reason: `perSheetCheckpoints 归一化后存在重复 sheetKey: ${dupKey}`,
    });
  }

  const keptRecords = validRecords
    .filter(rec => !(rec.ordinal === undefined && duplicateLegacyKeys.has(rec.checkpoint.sheetKey)))
    .map(rec => {
      if (rec.ordinal !== undefined || !rec.checkpoint.timeline) return rec;
      const afterSeq = legacyBarrierForScan_ACU(frame, rec.checkpoint);
      if (afterSeq === rec.checkpoint.timeline.afterSeq) return rec;
      return {
        ...rec,
        checkpoint: {
          ...rec.checkpoint,
          timeline: { ...rec.checkpoint.timeline, afterSeq },
        },
      };
    })
    .sort((left, right) => {
      const a = left.checkpoint.timeline;
      const b = right.checkpoint.timeline;
      if (!a || !b) return a ? 1 : b ? -1 : left.position - right.position;
      const barrier = a.afterSeq - b.afterSeq;
      if (barrier) return barrier;
      if (left.ordinal !== undefined || right.ordinal !== undefined) {
        if (left.ordinal === undefined) return -1;
        if (right.ordinal === undefined) return 1;
        return left.ordinal - right.ordinal;
      }
      const time = left.checkpoint.createdAt - right.checkpoint.createdAt;
      return Number.isFinite(time) && time !== 0 ? time : left.position - right.position;
    });

  return {
    validUntimed: keptRecords.filter(rec => rec.checkpoint.timeline === undefined).map(rec => rec.checkpoint),
    validTimeline: keptRecords.filter(rec => rec.checkpoint.timeline !== undefined).map(rec => rec.checkpoint),
    badRecords,
  };
}

function inspectPreRootLogsStructurally_ACU(
  frame: TableStorageFrameV2_ACU,
  messageIndex: number,
  aiFloor: number,
  identity: ReplayIdentityMergeContext_ACU,
): V2UnreadableRecordEntry_ACU[] {
  const results: V2UnreadableRecordEntry_ACU[] = [];
  const rawEntries = (frame as any).logEntries;
  if (rawEntries === undefined) return results;
  const entries = Array.isArray(rawEntries)
    ? rawEntries
    : (isPlainObject_ACU(rawEntries) ? [rawEntries] : null);
  if (!entries) {
    results.push({
      messageIndex,
      aiFloor,
      scope: 'before_root',
      artifactKind: 'log_entry',
      attribution: 'unattributable',
      sheetKeys: [],
      reason: 'logEntries 必须是数组或旧版单条日志对象',
    });
    return results;
  }
  for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
    const entry = entries[entryIndex];
    if (!isPlainObject_ACU(entry)) {
      results.push({
        messageIndex,
        aiFloor,
        scope: 'before_root',
        artifactKind: 'log_entry',
        attribution: 'unattributable',
        sheetKeys: [],
        reason: `logEntries[${entryIndex}] 必须是对象`,
      });
      continue;
    }
    const seq = Number.isInteger(entry.seq) ? entry.seq : entryIndex;
    if (entry.operations !== undefined && !Array.isArray(entry.operations)) {
      results.push({
        messageIndex,
        aiFloor,
        scope: 'before_root',
        artifactKind: 'log_entry',
        attribution: 'unattributable',
        sheetKeys: [],
        seq,
        reason: 'logEntry.operations 必须是数组',
      });
      continue;
    }
    if (Array.isArray(entry.operations)) {
      for (let opIdx = 0; opIdx < entry.operations.length; opIdx += 1) {
        const op = entry.operations[opIdx];
        if (!isPlainObject_ACU(op) || typeof op.kind !== 'string') {
          results.push({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'operation',
            attribution: 'unattributable',
            sheetKeys: [],
            seq,
            operationIndex: opIdx,
            reason: 'operation 缺少有效 kind',
          });
        } else if (op.kind === 'data_replace' && !isPlainObject_ACU(op.data)) {
          results.push({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'operation',
            attribution: 'unattributable',
            sheetKeys: [],
            seq,
            operationIndex: opIdx,
            operationKind: op.kind,
            reason: 'data_replace 缺少有效对象 data',
          });
        } else if ((op.kind === 'sql_sheet_batch' || op.kind === 'row_upsert' || op.kind === 'row_delete'
          || op.kind === 'meta_update' || op.kind === 'sheet_replace' || op.kind === 'sheet_schema_migrate')
          && !isSheetKey_ACU(op.sheetKey)) {
          results.push({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'operation',
            attribution: 'unattributable',
            sheetKeys: [],
            seq,
            operationIndex: opIdx,
            operationKind: op.kind,
            reason: `${op.kind} 缺少有效 sheetKey`,
          });
        } else if (op.kind === 'sheet_replace' && !isPlainObject_ACU(op.sheet)) {
          results.push({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'operation',
            attribution: 'single_sheet',
            sheetKeys: [redirectReplaySheetKey_ACU(identity, op.sheetKey)],
            seq,
            operationIndex: opIdx,
            operationKind: op.kind,
            reason: `sheet_replace(${op.sheetKey}) 缺少有效 sheet 对象`,
          });
        }
      }
    } else if (entry.patches !== undefined && !Array.isArray(entry.patches)) {
      results.push({
        messageIndex,
        aiFloor,
        scope: 'before_root',
        artifactKind: 'log_entry',
        attribution: 'unattributable',
        sheetKeys: [],
        seq,
        reason: 'logEntry.patches 必须是数组',
      });
    }
  }
  return results;
}

function buildEmptyDiagnosis_ACU(
  isolationKey: string,
  recoveryBackup: V2RecoveryBackupDiagnostic_ACU,
  overallStatus: V2PartialRecoveryOverallStatus_ACU,
): V2PerSheetReplayDiagnosisResult_ACU {
  return {
    isolationKey,
    overallStatus,
    baseKind: 'none',
    rootMessageIndex: 0,
    rootAiFloor: 0,
    isTemplateBaselineOnly: false,
    scan: {
      isolationKey,
      rootMessageIndex: 0,
      rootAiFloor: 0,
      unreadableRecordCount: 0,
      beforeRootUnreadableCount: 0,
      atOrAfterRootUnreadableCount: 0,
      unattributableRecordCount: 0,
      atOrAfterRootUnattributableCount: 0,
      hasUnattributableRecords: false,
      hasUnattributableAtOrAfterRoot: false,
      canGuaranteeOtherSheetsIntact: true,
      records: [],
      unattributableRecords: [],
    },
    sheetsByKey: {},
    allSheetKeys: [],
    completeSheetKeys: [],
    partialSheetKeys: [],
    noTrustedDataSheetKeys: [],
    readableSheetKeys: [],
    hiddenSheetKeys: [],
    usableActiveTableData: null,
    recoveryBackup,
  };
}

/**
 * 步骤 3B-3a（K3A）主入口：纯只读扫描坏记录并按单表推进回放，产出完好表最新内容、
 * 坏表最后可用内容及缺失起点、无任何可信数据表与隐藏表完整诊断。
 */
export async function diagnoseV2PerSheetReadOnly_ACU(
  options: V2PartialRecoveryScanOptions_ACU = {},
): Promise<V2PerSheetReplayDiagnosisResult_ACU> {
  const chat = Array.isArray(options.chat) ? options.chat : getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const recoveryBackup = toRecoveryBackupDiagnostic_ACU(
    evaluateRecoveryBackupsForIsolation_ACU(chat, isolationKey),
  );

  if (!Array.isArray(chat) || chat.length === 0) {
    return buildEmptyDiagnosis_ACU(
      isolationKey,
      recoveryBackup,
      recoveryBackup.hasAnyBackupEvidence ? 'only_recovery_backup' : 'no_v2_history',
    );
  }

  const maxMessageIndex = options.maxMessageIndex !== undefined
    ? Math.min(chat.length - 1, options.maxMessageIndex)
    : chat.length - 1;
  if (maxMessageIndex < 0) {
    return buildEmptyDiagnosis_ACU(
      isolationKey,
      recoveryBackup,
      recoveryBackup.hasAnyBackupEvidence ? 'only_recovery_backup' : 'no_v2_history',
    );
  }

  const aiFloorByMessageIndex = new Map<number, number>();
  let aiFloorCounter = 0;
  for (let i = 0; i <= maxMessageIndex; i += 1) {
    if (chat[i] && !chat[i].is_user) {
      aiFloorCounter += 1;
      aiFloorByMessageIndex.set(i, aiFloorCounter);
    }
  }

  const { frameRefs, checkpointRef, transitionRef, rootMessageIndex } = resolveV2ReplayRoot_ACU(
    chat,
    isolationKey,
    maxMessageIndex,
  );

  let baseKind: TableReplayBaseKindV2_ACU | 'none' = 'none';
  let effectiveRootMessageIndex = rootMessageIndex;
  let replacementAnchorCursor: ReplacementAnchor_ACU | null = null;

  if (transitionRef) {
    baseKind = transitionRef.source === 'compat'
      ? 'compat_transition_checkpoint'
      : 'spv79_transition_checkpoint';
    effectiveRootMessageIndex = transitionRef.checkpoint.cutoff.messageIndex;
  } else if (checkpointRef?.frame.checkpoint) {
    baseKind = 'full_checkpoint';
    effectiveRootMessageIndex = checkpointRef.messageIndex;
  } else {
    const replacementAnchor = findLastUsableReplacementAnchor_ACU(frameRefs);
    if (replacementAnchor) {
      baseKind = 'replacement_anchor';
      effectiveRootMessageIndex = replacementAnchor.messageIndex;
      replacementAnchorCursor = replacementAnchor;
    } else {
      baseKind = 'none';
      effectiveRootMessageIndex = 0;
    }
  }

  const rootAiFloor = aiFloorByMessageIndex.get(effectiveRootMessageIndex) ?? 0;

  let headerOnlyTemplate: TableDataObject_ACU | null = null;
  try {
    headerOnlyTemplate = resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
  } catch {
    headerOnlyTemplate = null;
  }
  const identity = createReplayIdentityMergeContext_ACU(headerOnlyTemplate);
  const trackers = new Map<string, InternalSheetTracker_ACU>();
  const knownSheetDefinitions: Record<string, Sheet_ACU> = {};
  const activeHealthyState: TableDataObject_ACU = { mate: createDefaultMate_ACU() };
  const preRootHiddenBySheet = new Map<string, PreRootHiddenEvidence_ACU>();
  const preRootBadRecordsBySheet = new Map<string, V2UnreadableRecordEntry_ACU[]>();
  const records: V2UnreadableRecordEntry_ACU[] = [];
  let hasAnyV2Trace = false;
  let hasUnattributableAtOrAfterRoot = false;
  let hasUnsyncedSqliteWrites = false;

  const runtime: SqlReplayRuntime_ACU = {
    engine: new SqliteEngine(),
    syncBridge: null as unknown as SyncBridge,
    loaded: false,
    mode: 'js_materialized',
  };
  runtime.syncBridge = new SyncBridge(runtime.engine);

  const ensureTracker = (sheetKey: string, initialVisibility: V2PerSheetVisibility_ACU = 'unknown'): InternalSheetTracker_ACU => {
    const resolved = redirectReplaySheetKey_ACU(identity, sheetKey);
    let tracker = trackers.get(resolved);
    if (!tracker) {
      const known = knownSheetDefinitions[resolved] ?? knownSheetDefinitions[sheetKey];
      tracker = {
        sheetKey: resolved,
        sheetName: String(known?.name || resolved),
        visibility: initialVisibility,
        lastUsableData: null,
        broken: false,
        affectedByUnattributableRecord: false,
        unreadableRecords: [],
      };
      trackers.set(resolved, tracker);
    } else if (tracker.visibility === 'unknown' && initialVisibility !== 'unknown') {
      tracker.visibility = initialVisibility;
    }
    return tracker;
  };

  const syncTrackersFromState = (sourceState: TableDataObject_ACU, updateFloor?: { messageIndex: number; aiFloor: number }): void => {
    for (const [key, raw] of Object.entries(sourceState)) {
      if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
      const sheet = raw as Sheet_ACU;
      const tracker = ensureTracker(key, 'active');
      if (tracker.broken) continue;
      tracker.visibility = 'active';
      tracker.sheetName = String(sheet.name || tracker.sheetName || key);
      tracker.lastUsableData = deepClone_ACU(sheet);
      knownSheetDefinitions[key] = deepClone_ACU(sheet);
      if (updateFloor) {
        tracker.lastUsableMessageIndex = updateFloor.messageIndex;
        tracker.lastUsableAiFloor = updateFloor.aiFloor;
      }
    }
  };

  const syncHealthyFromSqliteIfNeeded = (): void => {
    if (!runtime.loaded || !hasUnsyncedSqliteWrites) return;
    try {
      const exported = getExportedSqlReplayRuntimeState_ACU(runtime, activeHealthyState);
      for (const [key, raw] of Object.entries(exported)) {
        if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
        const tracker = trackers.get(key);
        if (tracker && !tracker.broken) {
          tracker.lastUsableData = deepClone_ACU(raw as Sheet_ACU);
          tracker.sheetName = String((raw as Sheet_ACU).name || tracker.sheetName || key);
          knownSheetDefinitions[key] = deepClone_ACU(raw as Sheet_ACU);
          activeHealthyState[key] = deepClone_ACU(raw as Sheet_ACU);
        }
      }
      hasUnsyncedSqliteWrites = false;
    } catch {
      // 若 SQLite 导出异常，保留之前已冻结的 lastUsableData 快照。
    }
  };

  const syncIdentityRedirectsOnTrackers = (): void => {
    for (const [fromKey] of identity.keyRedirects) {
      const toKey = redirectReplaySheetKey_ACU(identity, fromKey);
      if (fromKey === toKey) continue;
      const fromTracker = trackers.get(fromKey);
      if (!fromTracker) continue;
      const targetTracker = ensureTracker(toKey, fromTracker.visibility);
      if (!targetTracker.lastUsableData && fromTracker.lastUsableData) {
        targetTracker.lastUsableData = fromTracker.lastUsableData;
        targetTracker.lastUsableMessageIndex = fromTracker.lastUsableMessageIndex;
        targetTracker.lastUsableAiFloor = fromTracker.lastUsableAiFloor;
      }
      if (fromTracker.broken && !targetTracker.broken) {
        targetTracker.broken = true;
        targetTracker.missingFromMessageIndex = fromTracker.missingFromMessageIndex;
        targetTracker.missingFromAiFloor = fromTracker.missingFromAiFloor;
      }
      targetTracker.affectedByUnattributableRecord = targetTracker.affectedByUnattributableRecord
        || fromTracker.affectedByUnattributableRecord;
      targetTracker.unreadableRecords.push(...fromTracker.unreadableRecords);
      trackers.delete(fromKey);
    }
  };

  const recordBadEntry = (entry: V2UnreadableRecordEntry_ACU): void => {
    records.push(entry);
    if (entry.scope === 'before_root') {
      for (const rawKey of entry.sheetKeys) {
        const key = redirectReplaySheetKey_ACU(identity, rawKey);
        const list = preRootBadRecordsBySheet.get(key) || [];
        list.push(entry);
        preRootBadRecordsBySheet.set(key, list);
      }
      return;
    }

    if (entry.attribution === 'unattributable') {
      syncHealthyFromSqliteIfNeeded();
      if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
      hasUnattributableAtOrAfterRoot = true;
      for (const tracker of trackers.values()) {
        tracker.affectedByUnattributableRecord = true;
        if (!tracker.broken) {
          tracker.broken = true;
          tracker.missingFromMessageIndex = entry.messageIndex;
          tracker.missingFromAiFloor = entry.aiFloor;
        }
        tracker.unreadableRecords.push(entry);
      }
      for (const key of Object.keys(activeHealthyState)) {
        if (isSheetKey_ACU(key)) delete activeHealthyState[key];
      }
      return;
    }

    // single_sheet / multi_sheet 根后损坏：先同步 SQLite 写回再冻结受影响表，其他表保持推进。
    syncHealthyFromSqliteIfNeeded();
    let removedAnyActive = false;
    for (const rawKey of entry.sheetKeys) {
      const sheetKey = redirectReplaySheetKey_ACU(identity, rawKey);
      const tracker = ensureTracker(sheetKey, entry.isHiddenSheetArtifact ? 'hidden' : 'active');
      if (entry.isHiddenSheetArtifact) {
        tracker.visibility = 'hidden';
      }
      if (!tracker.broken) {
        if (isPlainObject_ACU(activeHealthyState[sheetKey])) {
          tracker.lastUsableData = deepClone_ACU(activeHealthyState[sheetKey] as Sheet_ACU);
          tracker.sheetName = String((activeHealthyState[sheetKey] as Sheet_ACU).name || tracker.sheetName || sheetKey);
        }
        tracker.broken = true;
        tracker.missingFromMessageIndex = entry.messageIndex;
        tracker.missingFromAiFloor = entry.aiFloor;
      }
      tracker.unreadableRecords.push(entry);
      if (Object.prototype.hasOwnProperty.call(activeHealthyState, sheetKey)) {
        delete activeHealthyState[sheetKey];
        removedAnyActive = true;
      }
    }
    if (removedAnyActive && runtime.loaded) {
      disposeSqlReplayRuntime_ACU(runtime);
    }
  };

  try {
    // ── Phase 1：扫描回放起点之前的楼层（记录根前坏记录 + 回收根前有效隐藏表）──
    for (let messageIndex = 0; messageIndex < effectiveRootMessageIndex && messageIndex <= maxMessageIndex; messageIndex += 1) {
      const message = chat[messageIndex];
      if (!message || message.is_user) continue;
      const aiFloor = aiFloorByMessageIndex.get(messageIndex) ?? 0;
      const containerInspection = inspectIsolatedDataContainer_ACU(message);
      if (containerInspection.status === 'corrupt') {
        hasAnyV2Trace = true;
        recordBadEntry({
          messageIndex,
          aiFloor,
          scope: 'before_root',
          artifactKind: 'isolated_container',
          attribution: 'unattributable',
          sheetKeys: [],
          reason: containerInspection.reason,
        });
        continue;
      }
      if (containerInspection.status === 'valid') {
        const rawTag = containerInspection.container[isolationKey];
        if (rawTag !== undefined && rawTag !== null && !isPlainObject_ACU(rawTag)) {
          hasAnyV2Trace = true;
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'isolation_slot',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: '该楼层的表格数据槽不是有效对象，无法解析',
          });
          continue;
        }
      }
      const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
      if (!isPlainObject_ACU(tagData)) continue;
      const hasTrace = hasV2TableHistoryEvidence_ACU(tagData)
        || tagData.storageFrame !== undefined
        || tagData.compatTransitionCheckpoint !== undefined
        || tagData.spv79TransitionCheckpoint !== undefined;
      if (!hasTrace) continue;
      hasAnyV2Trace = true;
      if (!isReplayableV2TagData_ACU(tagData)) {
        if (hasV2TableHistoryEvidence_ACU(tagData) || tagData.storageFrame !== undefined) {
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'storage_frame',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: '该楼层的 V2 存储帧结构损坏，无法解析',
          });
        }
        continue;
      }

      const frame = tagData.storageFrame;
      if (frame.checkpoint !== undefined) {
        const cp = frame.checkpoint as any;
        if (!isPlainObject_ACU(cp) || cp.kind !== 'full' || !isPlainObject_ACU(cp.data)) {
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'before_root',
            artifactKind: 'full_checkpoint',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: 'full checkpoint 表数据无法验证',
          });
        }
      }

      const parsedCps = parseFrameSheetCheckpointsPerRecord_ACU(frame, messageIndex, aiFloor, 'before_root', identity);
      for (const bad of parsedCps.badRecords) recordBadEntry(bad);
      for (const cp of parsedCps.validTimeline) {
        const key = redirectReplaySheetKey_ACU(identity, cp.sheetKey);
        knownSheetDefinitions[key] = deepClone_ACU(cp.data);
        if (cp.timeline!.kind === 'sheet_hide') {
          preRootHiddenBySheet.set(key, {
            sheetKey: key,
            data: deepClone_ACU(cp.data),
            messageIndex,
            aiFloor,
            ...(typeof cp.hideSourcePresetName === 'string' && cp.hideSourcePresetName.trim()
              ? { hideSourcePresetName: cp.hideSourcePresetName }
              : {}),
            ...(typeof cp.createdAt === 'number' && Number.isFinite(cp.createdAt)
              ? { createdAt: cp.createdAt }
              : {}),
          });
        } else {
          preRootHiddenBySheet.delete(key);
        }
      }

      for (const badLog of inspectPreRootLogsStructurally_ACU(frame, messageIndex, aiFloor, identity)) {
        recordBadEntry(badLog);
      }
    }

    // ── Phase 2：装载根前隐藏表 + 建立当前回放起点基底 ──
    for (const [hiddenKey, hidden] of preRootHiddenBySheet) {
      const tracker = ensureTracker(hiddenKey, 'hidden');
      tracker.visibility = 'hidden';
      tracker.sheetName = String(hidden.data.name || hiddenKey);
      tracker.lastUsableData = deepClone_ACU(hidden.data);
      tracker.lastUsableMessageIndex = hidden.messageIndex;
      tracker.lastUsableAiFloor = hidden.aiFloor;
      tracker.hideSourcePresetName = hidden.hideSourcePresetName;
      tracker.lastTimelineCreatedAt = hidden.createdAt;
      tracker.lastTimelineMessageIndex = hidden.messageIndex;
      knownSheetDefinitions[hiddenKey] = deepClone_ACU(hidden.data);
    }

    const loadBaseObjectPerSheet = (
      baseData: unknown,
      baseMessageIndex: number,
      artifactKind: 'full_checkpoint' | 'operation',
      operationMeta?: { seq: number; operationIndex: number; operationKind: string },
    ): void => {
      const baseAiFloor = aiFloorByMessageIndex.get(baseMessageIndex) ?? 0;
      if (!isPlainObject_ACU(baseData)) {
        recordBadEntry({
          messageIndex: baseMessageIndex,
          aiFloor: baseAiFloor,
          scope: 'at_or_after_root',
          artifactKind,
          attribution: 'unattributable',
          sheetKeys: [],
          ...(operationMeta || {}),
          reason: '回放基底表数据不是有效对象',
        });
        return;
      }
      if (isPlainObject_ACU(baseData.mate)) {
        activeHealthyState.mate = deepClone_ACU(baseData.mate) as Mate_ACU;
      }
      const sheetKeys = Object.keys(baseData).filter(isSheetKey_ACU);
      if (sheetKeys.length === 0) {
        recordBadEntry({
          messageIndex: baseMessageIndex,
          aiFloor: baseAiFloor,
          scope: 'at_or_after_root',
          artifactKind,
          attribution: 'unattributable',
          sheetKeys: [],
          ...(operationMeta || {}),
          reason: '回放基底不包含任何表定义',
        });
        return;
      }
      for (const sheetKey of sheetKeys) {
        const rawSheet = baseData[sheetKey];
        const validated = validateSingleSheet_ACU(sheetKey, rawSheet, `base ${sheetKey}`, 'checkpoint');
        if (validated.ok === false) {
          const tracker = ensureTracker(sheetKey, 'active');
          tracker.visibility = 'active';
          if (isPlainObject_ACU(rawSheet) && typeof rawSheet.name === 'string' && rawSheet.name.trim()) {
            tracker.sheetName = rawSheet.name.trim();
          }
          recordBadEntry({
            messageIndex: baseMessageIndex,
            aiFloor: baseAiFloor,
            scope: 'at_or_after_root',
            artifactKind,
            attribution: 'single_sheet',
            sheetKeys: [sheetKey],
            ...(operationMeta || {}),
            reason: validated.reason,
          });
          continue;
        }
        activeHealthyState[sheetKey] = validated.sheet;
        knownSheetDefinitions[sheetKey] = deepClone_ACU(validated.sheet);
        const tracker = ensureTracker(sheetKey, 'active');
        tracker.visibility = 'active';
        tracker.sheetName = String(validated.sheet.name || sheetKey);
        tracker.lastUsableData = deepClone_ACU(validated.sheet);
        tracker.lastUsableMessageIndex = baseMessageIndex;
        tracker.lastUsableAiFloor = baseAiFloor;
      }
      mergeSameNameSheetIdentitiesForReplay_ACU(activeHealthyState, identity, 'k3a-base');
      syncIdentityRedirectsOnTrackers();
      syncTrackersFromState(activeHealthyState);
    };

    if (transitionRef) {
      hasAnyV2Trace = true;
      loadBaseObjectPerSheet(
        cloneSpv79TransitionData_ACU(transitionRef.checkpoint),
        transitionRef.messageIndex,
        'full_checkpoint',
      );
    } else if (baseKind === 'full_checkpoint' && checkpointRef?.frame.checkpoint) {
      hasAnyV2Trace = true;
      loadBaseObjectPerSheet(
        checkpointRef.frame.checkpoint.data,
        checkpointRef.messageIndex,
        'full_checkpoint',
      );
    } else if (baseKind === 'replacement_anchor' && replacementAnchorCursor) {
      hasAnyV2Trace = true;
      loadBaseObjectPerSheet(
        replacementAnchorCursor.data,
        replacementAnchorCursor.messageIndex,
        'operation',
        { seq: replacementAnchorCursor.seq, operationIndex: replacementAnchorCursor.operationIndex, operationKind: 'data_replace' },
      );
    }

    // ── Phase 3：从回放起点到 maxMessageIndex 逐楼层、按单表推进 ──
    const applySingleSheetCheckpoint = async (
      checkpoint: TableSheetCheckpointV2_ACU,
      messageIndex: number,
      aiFloor: number,
    ): Promise<void> => {
      const targetKey = redirectReplaySheetKey_ACU(identity, checkpoint.sheetKey);
      knownSheetDefinitions[targetKey] = deepClone_ACU(checkpoint.data);
      if (hasUnattributableAtOrAfterRoot) return;
      const existingTracker = trackers.get(targetKey);
      if (existingTracker?.broken) return;

      await materializeSqlRuntimeToState_ACU(runtime, activeHealthyState);
      hasUnsyncedSqliteWrites = false;

      if (checkpoint.timeline?.kind === 'sheet_hide') {
        const resolvedKey = supersedeSameNameSheetForReplay_ACU(
          activeHealthyState,
          targetKey,
          deepClone_ACU(checkpoint.data),
          identity,
          'k3a-sheet-hide',
          undefined,
          undefined,
          'structure',
        );
        if (resolvedKey !== checkpoint.sheetKey) registerReplayKeyRedirect_ACU(identity, checkpoint.sheetKey, resolvedKey);
        syncIdentityRedirectsOnTrackers();
        delete activeHealthyState[resolvedKey];
        const tracker = ensureTracker(resolvedKey, 'hidden');
        tracker.visibility = 'hidden';
        tracker.sheetName = String(checkpoint.data.name || tracker.sheetName || resolvedKey);
        tracker.lastUsableData = deepClone_ACU(checkpoint.data);
        tracker.lastUsableMessageIndex = messageIndex;
        tracker.lastUsableAiFloor = aiFloor;
        tracker.lastTimelineMessageIndex = messageIndex;
        if (typeof checkpoint.createdAt === 'number' && Number.isFinite(checkpoint.createdAt)) {
          tracker.lastTimelineCreatedAt = checkpoint.createdAt;
        }
        if (typeof checkpoint.hideSourcePresetName === 'string' && checkpoint.hideSourcePresetName.trim()) {
          tracker.hideSourcePresetName = checkpoint.hideSourcePresetName;
        }
        knownSheetDefinitions[resolvedKey] = deepClone_ACU(checkpoint.data);
        return;
      }

      const incoming = deepClone_ACU(checkpoint.data);
      const resolvedKey = supersedeSameNameSheetForReplay_ACU(
        activeHealthyState,
        targetKey,
        incoming,
        identity,
        `k3a-sheet-checkpoint@${checkpoint.sheetKey}`,
        undefined,
        undefined,
        checkpoint.timeline && checkpoint.reason === 'schema_change'
          ? (incoming.content?.length > 1 ? 'merge' : 'structure')
          : (activeHealthyState[checkpoint.sheetKey] ? 'replace' : 'merge'),
      );
      if (checkpoint.sheetKey !== resolvedKey) {
        incoming.sourceData = {
          ...incoming.sourceData,
          tableAliases: [...new Set([...(incoming.sourceData?.tableAliases || []), checkpoint.sheetKey])],
        };
      }
      activeHealthyState[resolvedKey] = incoming;
      syncIdentityRedirectsOnTrackers();
      const tracker = ensureTracker(resolvedKey, 'active');
      tracker.visibility = 'active';
      tracker.sheetName = String(incoming.name || tracker.sheetName || resolvedKey);
      tracker.lastUsableData = deepClone_ACU(incoming);
      tracker.lastUsableMessageIndex = messageIndex;
      tracker.lastUsableAiFloor = aiFloor;
      knownSheetDefinitions[resolvedKey] = deepClone_ACU(incoming);
    };

    for (let messageIndex = Math.max(0, effectiveRootMessageIndex); messageIndex <= maxMessageIndex; messageIndex += 1) {
      const message = chat[messageIndex];
      if (!message || message.is_user) continue;
      const aiFloor = aiFloorByMessageIndex.get(messageIndex) ?? 0;

      const containerInspection = inspectIsolatedDataContainer_ACU(message);
      if (containerInspection.status === 'corrupt') {
        hasAnyV2Trace = true;
        recordBadEntry({
          messageIndex,
          aiFloor,
          scope: 'at_or_after_root',
          artifactKind: 'isolated_container',
          attribution: 'unattributable',
          sheetKeys: [],
          reason: containerInspection.reason,
        });
        continue;
      }
      if (containerInspection.status === 'valid') {
        const rawTag = containerInspection.container[isolationKey];
        if (rawTag !== undefined && rawTag !== null && !isPlainObject_ACU(rawTag)) {
          hasAnyV2Trace = true;
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'at_or_after_root',
            artifactKind: 'isolation_slot',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: '该楼层的表格数据槽不是有效对象，无法解析',
          });
          continue;
        }
      }

      const tagData = readIsolatedTagData_ACU(message, isolationKey) as Record<string, any> | null;
      if (!isPlainObject_ACU(tagData)) continue;
      const hasTrace = hasV2TableHistoryEvidence_ACU(tagData)
        || tagData.storageFrame !== undefined
        || tagData.compatTransitionCheckpoint !== undefined
        || tagData.spv79TransitionCheckpoint !== undefined;
      if (!hasTrace) continue;
      hasAnyV2Trace = true;

      const absorbedByTransition = Boolean(
        transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(messageIndex, transitionRef.checkpoint),
      );
      if (!isReplayableV2TagData_ACU(tagData)) {
        if (hasV2TableHistoryEvidence_ACU(tagData) || tagData.storageFrame !== undefined) {
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: absorbedByTransition ? 'before_root' : 'at_or_after_root',
            artifactKind: 'storage_frame',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: '该楼层的 V2 存储帧结构损坏，无法解析',
          });
        }
        continue;
      }

      const frame = tagData.storageFrame;
      const frameScope: V2UnreadableRecordScope_ACU = absorbedByTransition ? 'before_root' : 'at_or_after_root';

      if (!absorbedByTransition && frame.checkpoint !== undefined) {
        const cp = frame.checkpoint as any;
        if (!isPlainObject_ACU(cp) || cp.kind !== 'full' || !isPlainObject_ACU(cp.data)) {
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'at_or_after_root',
            artifactKind: 'full_checkpoint',
            attribution: 'unattributable',
            sheetKeys: [],
            reason: 'full checkpoint 表数据无法验证',
          });
        }
      }

      const isAnchorFrame = replacementAnchorCursor?.messageIndex === messageIndex;
      const parsedCps = !absorbedByTransition
        ? parseFrameSheetCheckpointsPerRecord_ACU(frame, messageIndex, aiFloor, frameScope, identity)
        : { validUntimed: [], validTimeline: [], badRecords: [] };
      for (const bad of parsedCps.badRecords) recordBadEntry(bad);

      if (!isAnchorFrame) {
        for (const cp of parsedCps.validUntimed) {
          await applySingleSheetCheckpoint(cp, messageIndex, aiFloor);
        }
      }

      let entries: TableMutationLogEntryV2_ACU[] = [];
      try {
        entries = getReplayOrderedFrameLogEntries_ACU(frame, { warnOnRepair: false });
      } catch (error) {
        recordBadEntry({
          messageIndex,
          aiFloor,
          scope: frameScope,
          artifactKind: 'log_entry',
          attribution: 'unattributable',
          sheetKeys: [],
          reason: getErrorReason_ACU(error),
        });
        continue;
      }

      const pendingTimeline = isAnchorFrame
        ? parsedCps.validTimeline.filter(cp => cp.timeline!.afterSeq >= replacementAnchorCursor!.seq)
        : [...parsedCps.validTimeline];

      const applyDueTimeline = async (nextSeq: number): Promise<void> => {
        const due = pendingTimeline.filter(cp => cp.timeline!.afterSeq < nextSeq);
        for (const cp of due) {
          await applySingleSheetCheckpoint(cp, messageIndex, aiFloor);
          const idx = pendingTimeline.indexOf(cp);
          if (idx >= 0) pendingTimeline.splice(idx, 1);
        }
      };

      for (const entry of entries) {
        if (isAnchorFrame && entry.seq < replacementAnchorCursor!.seq) continue;
        await applyDueTimeline(entry.seq);

        const rawOps = (entry as any).operations;
        const rawPatches = (entry as any).patches;

        if (rawOps !== undefined && !Array.isArray(rawOps)) {
          recordBadEntry({
            messageIndex,
            aiFloor,
            scope: 'at_or_after_root',
            artifactKind: 'log_entry',
            attribution: 'unattributable',
            sheetKeys: [],
            seq: entry.seq,
            reason: 'logEntry.operations 必须是数组',
          });
          continue;
        }

        if (Array.isArray(rawOps) && rawOps.length > 0) {
          for (let operationIndex = 0; operationIndex < rawOps.length; operationIndex += 1) {
            if (transitionRef && !isAfterSpv79TransitionCutoff_ACU(
              messageIndex, entry.seq, operationIndex, transitionRef.checkpoint,
            )) continue;
            if (isAnchorFrame
              && entry.seq === replacementAnchorCursor!.seq
              && operationIndex <= replacementAnchorCursor!.operationIndex) {
              continue;
            }

            const operation = rawOps[operationIndex] as TableMutationOperationV2_ACU;
            const opKind = isPlainObject_ACU(operation) && typeof operation.kind === 'string'
              ? operation.kind
              : 'unknown';

            // data_replace 按单表逐一校验，避免单表坏数据牵连其他完好表。
            if (opKind === 'data_replace') {
              const replaceData = (operation as any).data;
              if (!isPlainObject_ACU(replaceData) || !Object.keys(replaceData).some(isSheetKey_ACU)) {
                recordBadEntry({
                  messageIndex,
                  aiFloor,
                  scope: 'at_or_after_root',
                  artifactKind: 'operation',
                  attribution: 'unattributable',
                  sheetKeys: [],
                  seq: entry.seq,
                  operationIndex,
                  operationKind: opKind,
                  reason: 'data_replace 缺少有效的表数据对象',
                });
                continue;
              }
              if (hasUnattributableAtOrAfterRoot) continue;
              await materializeSqlRuntimeToState_ACU(runtime, activeHealthyState);
              hasUnsyncedSqliteWrites = false;
              const nextKeys = new Set<string>();
              for (const sheetKey of Object.keys(replaceData).filter(isSheetKey_ACU)) {
                nextKeys.add(sheetKey);
                const validated = validateSingleSheet_ACU(sheetKey, replaceData[sheetKey], `data_replace ${sheetKey}`, 'historical');
                if (validated.ok === false) {
                  recordBadEntry({
                    messageIndex,
                    aiFloor,
                    scope: 'at_or_after_root',
                    artifactKind: 'operation',
                    attribution: 'single_sheet',
                    sheetKeys: [sheetKey],
                    seq: entry.seq,
                    operationIndex,
                    operationKind: opKind,
                    reason: validated.reason,
                  });
                  continue;
                }
                const tracker = ensureTracker(sheetKey, 'active');
                if (!tracker.broken) {
                  activeHealthyState[sheetKey] = validated.sheet;
                  tracker.visibility = 'active';
                  tracker.sheetName = String(validated.sheet.name || sheetKey);
                  tracker.lastUsableData = deepClone_ACU(validated.sheet);
                  tracker.lastUsableMessageIndex = messageIndex;
                  tracker.lastUsableAiFloor = aiFloor;
                  knownSheetDefinitions[sheetKey] = deepClone_ACU(validated.sheet);
                }
              }
              for (const existingKey of Object.keys(activeHealthyState)) {
                if (isSheetKey_ACU(existingKey) && !nextKeys.has(existingKey)) {
                  delete activeHealthyState[existingKey];
                }
              }
              continue;
            }

            const attribution = attributeOperationForScan_ACU(
              operation,
              activeHealthyState,
              knownSheetDefinitions,
              identity,
            );

            if (attribution.attribution === 'unattributable') {
              // 无法归属的操作：若当前全部表仍完好且是合法全局操作（sql_batch / table_edit_dsl），
              // 先试执行以确认它是否是坏记录；若执行失败或已有表损坏导致无法安全验证，则标记为无法归属坏记录。
              const anySheetBroken = [...trackers.values()].some(t => t.broken);
              if (!hasUnattributableAtOrAfterRoot
                && !anySheetBroken
                && (opKind === 'sql_batch' || opKind === 'table_edit_dsl')) {
                try {
                  await applyTableOperationV2_ACU(
                    activeHealthyState,
                    operation,
                    runtime,
                    headerOnlyTemplate,
                    undefined,
                    undefined,
                    identity,
                  );
                  if (opKind === 'sql_batch') {
                    hasUnsyncedSqliteWrites = true;
                    for (const key of Object.keys(activeHealthyState)) {
                      if (!isSheetKey_ACU(key)) continue;
                      const tracker = ensureTracker(key, 'active');
                      if (!tracker.broken) {
                        tracker.lastUsableMessageIndex = messageIndex;
                        tracker.lastUsableAiFloor = aiFloor;
                      }
                    }
                  } else {
                    syncIdentityRedirectsOnTrackers();
                    syncTrackersFromState(activeHealthyState, { messageIndex, aiFloor });
                  }
                  continue;
                } catch (error) {
                  recordBadEntry({
                    messageIndex,
                    aiFloor,
                    scope: 'at_or_after_root',
                    artifactKind: 'operation',
                    attribution: 'unattributable',
                    sheetKeys: [],
                    seq: entry.seq,
                    operationIndex,
                    operationKind: opKind,
                    reason: getErrorReason_ACU(error),
                  });
                  continue;
                }
              }
              recordBadEntry({
                messageIndex,
                aiFloor,
                scope: 'at_or_after_root',
                artifactKind: 'operation',
                attribution: 'unattributable',
                sheetKeys: [],
                seq: entry.seq,
                operationIndex,
                operationKind: opKind,
                reason: opKind === 'unknown'
                  ? 'operation 缺少有效 kind，无法判断归属表'
                  : `操作 ${opKind} 无法确定归属表，不能保证其他表完好`,
              });
              continue;
            }

            if (hasUnattributableAtOrAfterRoot) continue;

            const targetKeys = attribution.sheetKeys;
            const brokenTargets = targetKeys.filter(key => trackers.get(redirectReplaySheetKey_ACU(identity, key))?.broken);
            if (brokenTargets.length === targetKeys.length) {
              // 涉及的全部表均已在更早楼层冻结，不继续在坏表上叠加后续增量。
              continue;
            }
            if (brokenTargets.length > 0) {
              // 多表操作（如 sql_batch）同时涉及已坏表与完好表，无法拆分归属：按涉及的全部表处理，不猜测。
              recordBadEntry({
                messageIndex,
                aiFloor,
                scope: 'at_or_after_root',
                artifactKind: 'operation',
                attribution: targetKeys.length === 1 ? 'single_sheet' : 'multi_sheet',
                sheetKeys: targetKeys,
                seq: entry.seq,
                operationIndex,
                operationKind: opKind,
                reason: `多表操作 ${opKind} 涉及已损坏的表（${brokenTargets.join('、')}），无法拆分归属`,
              });
              continue;
            }

            if (shouldSkipDormantSqlSheetBatchForReplay_ACU(activeHealthyState, operation, identity, headerOnlyTemplate)) {
              continue;
            }

            // 模板临时补锚被禁用：增量操作（sql_sheet_batch / row_upsert / row_delete / meta_update / sheet_schema_migrate）
            // 的目标表不在当前状态中时，不从模板临时垫底，也不静默跳过，直接标为缺少可信基底。
            const isSqlOp = opKind === 'sql_sheet_batch' || opKind === 'sql_batch';
            const requiresExistingSheet = opKind === 'sql_sheet_batch'
              || opKind === 'row_upsert'
              || opKind === 'row_delete'
              || opKind === 'meta_update'
              || opKind === 'sheet_schema_migrate';
            if (requiresExistingSheet) {
              const targetKey = targetKeys[0];
              if (!Object.prototype.hasOwnProperty.call(activeHealthyState, targetKey)
                && !identity.loserKeys.has((operation as any).sheetKey)) {
                recordBadEntry({
                  messageIndex,
                  aiFloor,
                  scope: 'at_or_after_root',
                  artifactKind: 'operation',
                  attribution: 'single_sheet',
                  sheetKeys: [targetKey],
                  seq: entry.seq,
                  operationIndex,
                  operationKind: opKind,
                  reason: `目标表 ${targetKey} 缺少可信基底，无法应用 ${opKind}（不能用模板临时垫底替代历史数据）`,
                });
                continue;
              }
            }

            if (!isSqlOp && hasUnsyncedSqliteWrites) {
              syncHealthyFromSqliteIfNeeded();
            }

            try {
              await applyTableOperationV2_ACU(
                activeHealthyState,
                operation,
                runtime,
                headerOnlyTemplate,
                undefined,
                undefined,
                identity,
              );
              if (isSqlOp) {
                hasUnsyncedSqliteWrites = true;
                for (const key of targetKeys) {
                  const resolved = redirectReplaySheetKey_ACU(identity, key);
                  const tracker = ensureTracker(resolved, 'active');
                  if (!tracker.broken) {
                    tracker.lastUsableMessageIndex = messageIndex;
                    tracker.lastUsableAiFloor = aiFloor;
                  }
                }
              } else {
                hasUnsyncedSqliteWrites = false;
                syncIdentityRedirectsOnTrackers();
                for (const key of targetKeys) {
                  const resolved = redirectReplaySheetKey_ACU(identity, key);
                  const updatedSheet = activeHealthyState[resolved];
                  if (isPlainObject_ACU(updatedSheet)) {
                    const tracker = ensureTracker(resolved, 'active');
                    tracker.visibility = 'active';
                    tracker.sheetName = String((updatedSheet as Sheet_ACU).name || tracker.sheetName || resolved);
                    tracker.lastUsableData = deepClone_ACU(updatedSheet as Sheet_ACU);
                    tracker.lastUsableMessageIndex = messageIndex;
                    tracker.lastUsableAiFloor = aiFloor;
                    knownSheetDefinitions[resolved] = deepClone_ACU(updatedSheet as Sheet_ACU);
                  }
                }
              }
            } catch (error) {
              recordBadEntry({
                messageIndex,
                aiFloor,
                scope: 'at_or_after_root',
                artifactKind: 'operation',
                attribution: attribution.attribution,
                sheetKeys: targetKeys,
                seq: entry.seq,
                operationIndex,
                operationKind: opKind,
                reason: getErrorReason_ACU(error),
              });
            }
          }
        } else if (rawPatches !== undefined) {
          if (transitionRef && !isEntryAfterSpv79TransitionCutoff_ACU(
            messageIndex, entry.seq, transitionRef.checkpoint,
          )) continue;
          if (isAnchorFrame && entry.seq === replacementAnchorCursor!.seq) continue;
          if (!Array.isArray(rawPatches)) {
            recordBadEntry({
              messageIndex,
              aiFloor,
              scope: 'at_or_after_root',
              artifactKind: 'log_entry',
              attribution: 'unattributable',
              sheetKeys: [],
              seq: entry.seq,
              reason: 'logEntry.patches 必须是数组',
            });
            continue;
          }
          if (rawPatches.length > 0 && !hasUnattributableAtOrAfterRoot) {
            await materializeSqlRuntimeToState_ACU(runtime, activeHealthyState);
            hasUnsyncedSqliteWrites = false;
            for (let patchIndex = 0; patchIndex < rawPatches.length; patchIndex += 1) {
              const patch = rawPatches[patchIndex] as TablePatchV2_ACU;
              const patchKind = isPlainObject_ACU(patch) && typeof patch.kind === 'string' ? patch.kind : 'unknown';
              const patchKey = isPlainObject_ACU(patch) && isSheetKey_ACU(patch.sheetKey)
                ? redirectReplaySheetKey_ACU(identity, patch.sheetKey)
                : null;
              if (!patchKey) {
                recordBadEntry({
                  messageIndex,
                  aiFloor,
                  scope: 'at_or_after_root',
                  artifactKind: 'patch',
                  attribution: 'unattributable',
                  sheetKeys: [],
                  seq: entry.seq,
                  operationIndex: patchIndex,
                  operationKind: patchKind,
                  reason: `legacy patch 缺少有效 sheetKey（kind=${patchKind}）`,
                });
                break;
              }
              const tracker = trackers.get(patchKey);
              if (tracker?.broken) continue;
              if (patchKind !== 'sheet_replace'
                && !Object.prototype.hasOwnProperty.call(activeHealthyState, patchKey)
                && !identity.loserKeys.has((patch as any).sheetKey)) {
                recordBadEntry({
                  messageIndex,
                  aiFloor,
                  scope: 'at_or_after_root',
                  artifactKind: 'patch',
                  attribution: 'single_sheet',
                  sheetKeys: [patchKey],
                  seq: entry.seq,
                  operationIndex: patchIndex,
                  operationKind: patchKind,
                  reason: `目标表 ${patchKey} 缺少可信基底，无法应用 legacy patch(${patchKind})`,
                });
                continue;
              }
              try {
                const candidate = deepClone_ACU(activeHealthyState);
                applyTablePatchV2_ACU(candidate, { ...patch, sheetKey: patchKey } as TablePatchV2_ACU);
                normalizeHistoricalReplayState_ACU(candidate, `legacy patch ${patchKind}`);
                const updated = candidate[patchKey];
                if (isPlainObject_ACU(updated)) {
                  activeHealthyState[patchKey] = deepClone_ACU(updated as Sheet_ACU);
                  const nextTracker = ensureTracker(patchKey, 'active');
                  nextTracker.visibility = 'active';
                  nextTracker.sheetName = String((updated as Sheet_ACU).name || nextTracker.sheetName || patchKey);
                  nextTracker.lastUsableData = deepClone_ACU(updated as Sheet_ACU);
                  nextTracker.lastUsableMessageIndex = messageIndex;
                  nextTracker.lastUsableAiFloor = aiFloor;
                  knownSheetDefinitions[patchKey] = deepClone_ACU(updated as Sheet_ACU);
                }
              } catch (error) {
                recordBadEntry({
                  messageIndex,
                  aiFloor,
                  scope: 'at_or_after_root',
                  artifactKind: 'patch',
                  attribution: 'single_sheet',
                  sheetKeys: [patchKey],
                  seq: entry.seq,
                  operationIndex: patchIndex,
                  operationKind: patchKind,
                  reason: getErrorReason_ACU(error),
                });
              }
            }
          }
        }
      }

      await applyDueTimeline(Number.POSITIVE_INFINITY);
    }

    // ── Phase 4：最终物化同步与结果汇总 ──
    if (runtime.loaded) {
      await materializeSqlRuntimeToState_ACU(runtime, activeHealthyState);
      hasUnsyncedSqliteWrites = false;
    }
    mergeSameNameSheetIdentitiesForReplay_ACU(activeHealthyState, identity, 'k3a-final');
    syncIdentityRedirectsOnTrackers();
    syncTrackersFromState(activeHealthyState);
  } finally {
    disposeSqlReplayRuntime_ACU(runtime);
  }

  // 根前坏记录明确指向某张表且该表在全历史中无任何可信数据时，显式标出（含隐藏表场景）。
  for (const [sheetKey, preRootBads] of preRootBadRecordsBySheet) {
    const resolved = redirectReplaySheetKey_ACU(identity, sheetKey);
    const existing = trackers.get(resolved);
    if (existing && existing.lastUsableData !== null) {
      continue;
    }
    const isHidden = preRootBads.some(item => item.isHiddenSheetArtifact === true);
    const tracker = existing ?? {
      sheetKey: resolved,
      sheetName: String(knownSheetDefinitions[resolved]?.name || resolved),
      visibility: isHidden ? 'hidden' as const : 'unknown' as const,
      lastUsableData: null,
      broken: true,
      missingFromMessageIndex: preRootBads[0].messageIndex,
      missingFromAiFloor: preRootBads[0].aiFloor,
      affectedByUnattributableRecord: false,
      unreadableRecords: [],
    };
    if (!existing) trackers.set(resolved, tracker);
    if (isHidden && tracker.visibility === 'unknown') tracker.visibility = 'hidden';
    tracker.broken = true;
    tracker.missingFromMessageIndex ??= preRootBads[0].messageIndex;
    tracker.missingFromAiFloor ??= preRootBads[0].aiFloor;
    tracker.unreadableRecords.push(...preRootBads);
  }

  // 只读提取各表进度摘要（失败不阻断诊断）。
  let scheduleSummaryBySheet: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
  try {
    scheduleSummaryBySheet = sanitizeScheduleSummaryMapV2_ACU(
      collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex }),
      { maxAiFloor: aiFloorCounter, dropEmptyEntries: true },
    );
  } catch {
    scheduleSummaryBySheet = {};
  }

  // 判断是否为“仅模板临时垫底空表”（不算读出）。
  const anyTrackerHasDataRows = [...trackers.values()].some(t => hasAnySheetRows_ACU(t.lastUsableData));
  const isTemplateBaselineOnly = (() => {
    if (baseKind === 'none') return false;
    if (anyTrackerHasDataRows) return false;
    if (baseKind === 'replacement_anchor' || baseKind === 'compat_transition_checkpoint' || baseKind === 'spv79_transition_checkpoint') {
      return false;
    }
    const checkpoint = checkpointRef?.frame.checkpoint;
    if (!checkpoint) return false;
    if (checkpoint.fallbackProvenance?.kind === 'manual_refill_template_root') return true;
    if (checkpoint.reason !== 'init' && checkpoint.reason !== 'migration') return false;
    const hasReadableHidden = [...trackers.values()].some(t => t.visibility === 'hidden' && t.lastUsableData !== null);
    if (hasReadableHidden) return false;
    if (Object.keys(sanitizeScheduleSummaryMapV2_ACU(checkpoint.scheduleSummary, { dropEmptyEntries: true })).length > 0) {
      return false;
    }
    const cpEvent = isPlainObject_ACU(checkpoint.event) ? checkpoint.event : undefined;
    if (extractValidEventSheetKeys_ACU(cpEvent?.filledSheetKeys).length > 0
      || extractValidEventSheetKeys_ACU(cpEvent?.groupKeys).length > 0) {
      return false;
    }
    const hasAnyLogs = frameRefs.some(ref => {
      const rawLogs = (ref.frame as { logEntries?: unknown }).logEntries;
      if (Array.isArray(rawLogs)) return rawLogs.length > 0;
      return isPlainObject_ACU(rawLogs);
    });
    return !hasAnyLogs;
  })();

  // 构建每张表的最终结构化结果
  const sheetsByKey: Record<string, V2PerSheetReadResult_ACU> = {};
  const allSheetKeys = [...trackers.keys()].sort();
  const completeSheetKeys: string[] = [];
  const partialSheetKeys: string[] = [];
  const noTrustedDataSheetKeys: string[] = [];
  const readableSheetKeys: string[] = [];
  const hiddenSheetKeys: string[] = [];
  const usableActiveSheets: Record<string, Sheet_ACU> = {};

  for (const sheetKey of allSheetKeys) {
    const tracker = trackers.get(sheetKey)!;
    const isHidden = tracker.visibility === 'hidden';
    if (isHidden) hiddenSheetKeys.push(sheetKey);

    const hasTrustedData = !isTemplateBaselineOnly && tracker.lastUsableData !== null;
    let status: V2PerSheetReadStatus_ACU;
    if (!hasTrustedData) {
      status = 'no_trusted_data';
      noTrustedDataSheetKeys.push(sheetKey);
    } else if (tracker.broken || tracker.affectedByUnattributableRecord || hasUnattributableAtOrAfterRoot) {
      status = 'partial';
      partialSheetKeys.push(sheetKey);
      readableSheetKeys.push(sheetKey);
    } else {
      status = 'complete';
      completeSheetKeys.push(sheetKey);
      readableSheetKeys.push(sheetKey);
    }

    const exportedData = hasTrustedData && tracker.lastUsableData ? deepClone_ACU(tracker.lastUsableData) : null;
    if (exportedData && !isHidden) {
      usableActiveSheets[sheetKey] = deepClone_ACU(exportedData);
    }

    const sheetSchedule = sanitizeSheetScheduleSummaryV2_ACU(scheduleSummaryBySheet[sheetKey], {
      maxAiFloor: aiFloorCounter,
      dropEmpty: true,
    });

    sheetsByKey[sheetKey] = {
      sheetKey,
      sheetName: tracker.sheetName,
      visibility: tracker.visibility,
      isHidden,
      status,
      hasTrustedData,
      data: exportedData,
      ...(hasTrustedData && tracker.lastUsableMessageIndex !== undefined
        ? { lastUsableMessageIndex: tracker.lastUsableMessageIndex, lastUsableAiFloor: tracker.lastUsableAiFloor }
        : {}),
      ...(tracker.missingFromMessageIndex !== undefined
        ? { missingFromMessageIndex: tracker.missingFromMessageIndex, missingFromAiFloor: tracker.missingFromAiFloor }
        : {}),
      affectedByUnattributableRecord: tracker.affectedByUnattributableRecord || hasUnattributableAtOrAfterRoot,
      unreadableRecords: tracker.unreadableRecords.map(item => ({ ...item, sheetKeys: [...item.sheetKeys] })),
      ...(tracker.hideSourcePresetName ? { hideSourcePresetName: tracker.hideSourcePresetName } : {}),
      ...(tracker.lastTimelineCreatedAt !== undefined ? { lastTimelineCreatedAt: tracker.lastTimelineCreatedAt } : {}),
      ...(tracker.lastTimelineMessageIndex !== undefined ? { lastTimelineMessageIndex: tracker.lastTimelineMessageIndex } : {}),
      ...(sheetSchedule ? { scheduleSummary: sheetSchedule } : {}),
    };
  }

  const sortedRecords = [...records].sort((left, right) => (
    left.messageIndex - right.messageIndex
    || (left.seq ?? -1) - (right.seq ?? -1)
    || (left.operationIndex ?? -1) - (right.operationIndex ?? -1)
  ));
  const unattributableRecords = sortedRecords.filter(item => item.attribution === 'unattributable');
  const beforeRootUnreadableCount = sortedRecords.filter(item => item.scope === 'before_root').length;
  const atOrAfterRootUnreadableCount = sortedRecords.filter(item => item.scope === 'at_or_after_root').length;
  const atOrAfterRootUnattributableCount = unattributableRecords.filter(item => item.scope === 'at_or_after_root').length;

  const scan: V2UnreadableRecordScanResult_ACU = {
    isolationKey,
    rootMessageIndex: effectiveRootMessageIndex,
    rootAiFloor,
    unreadableRecordCount: sortedRecords.length,
    beforeRootUnreadableCount,
    atOrAfterRootUnreadableCount,
    unattributableRecordCount: unattributableRecords.length,
    atOrAfterRootUnattributableCount,
    hasUnattributableRecords: unattributableRecords.length > 0,
    hasUnattributableAtOrAfterRoot,
    canGuaranteeOtherSheetsIntact: !hasUnattributableAtOrAfterRoot,
    records: sortedRecords,
    unattributableRecords,
  };

  const usableActiveTableData: TableDataObject_ACU | null = Object.keys(usableActiveSheets).length > 0
    ? {
      mate: deepClone_ACU(activeHealthyState.mate || createDefaultMate_ACU()),
      ...usableActiveSheets,
    }
    : null;

  let overallStatus: V2PartialRecoveryOverallStatus_ACU;
  if (!hasAnyV2Trace && sortedRecords.length === 0) {
    overallStatus = recoveryBackup.hasAnyBackupEvidence ? 'only_recovery_backup' : 'no_v2_history';
  } else if (isTemplateBaselineOnly) {
    overallStatus = recoveryBackup.hasAnyBackupEvidence
      ? 'only_recovery_backup'
      : (atOrAfterRootUnreadableCount > 0 ? 'none_readable' : 'template_only_empty');
  } else if (readableSheetKeys.length === 0) {
    overallStatus = recoveryBackup.hasAnyBackupEvidence ? 'only_recovery_backup' : 'none_readable';
  } else if (partialSheetKeys.length === 0
    && noTrustedDataSheetKeys.length === 0
    && atOrAfterRootUnreadableCount === 0
    && !hasUnattributableAtOrAfterRoot) {
    overallStatus = 'all_complete';
  } else {
    overallStatus = 'partial_readable';
  }

  return {
    isolationKey,
    overallStatus,
    baseKind,
    rootMessageIndex: effectiveRootMessageIndex,
    rootAiFloor,
    isTemplateBaselineOnly,
    scan,
    sheetsByKey,
    allSheetKeys,
    completeSheetKeys,
    partialSheetKeys,
    noTrustedDataSheetKeys,
    readableSheetKeys,
    hiddenSheetKeys,
    usableActiveTableData,
    recoveryBackup,
  };
}

/**
 * 步骤 3B-3a（K3A）纯坏记录扫描入口：只读返回读不出的记录条数、实际消息下标与 AI 楼层、
 * 原因、归属表键，以及是否存在无法归属记录（是否能保证其他表完好）。
 */
export async function scanV2UnreadableRecords_ACU(
  options: V2PartialRecoveryScanOptions_ACU = {},
): Promise<V2UnreadableRecordScanResult_ACU> {
  const diagnosis = await diagnoseV2PerSheetReadOnly_ACU(options);
  return diagnosis.scan;
}
