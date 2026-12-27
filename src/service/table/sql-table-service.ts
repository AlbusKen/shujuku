/**
 * service/table/sql-table-service.ts — SQLite 模式的 ITableStorageProvider 实现
 *
 * 核心职责：
 * - 管理 SqliteEngine 和 SyncBridge 的生命周期
 * - 将 AI 返回的 SQL 语句路由到引擎执行
 * - 维护 currentJsonTableData_ACU 的同步
 * - 提供 SQL 查询和变更的入口
 */

import type {
  ITableStorageProvider,
  SqlTableApplyScope_ACU,
  RuntimeSchemaFreeze_ACU,
  FrozenSheetRuntimeSchema_ACU,
  SqlQueryResult,
  SqlMutationResult,
  ApplyEditsWithRowIdMaterializationResult_ACU,
  ApplyEditsResult,
  SqlQueryExecutionOptions_ACU,
  SqlWasmRecoveryOptions_ACU,
} from '../../shared/table-storage-provider';
import type { TableDataObject_ACU, Mate_ACU, Sheet_ACU } from '../../shared/models/table-data';
import { CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU } from '../../data/storage/chat-history';
import { buildIncrementalOperationsForSheetDiff_ACU } from './sheet-diff-operations';
import type { TableMutationOperationV2_ACU, TableSqlBindValueV2_ACU } from './storage-frame-v2-types';
import {
  SqliteEngine,
  extractSqliteWasmCrashCause_ACU,
  formatSqliteWasmCrashReasonForLog_ACU,
  invalidateSharedSqliteRuntime_ACU,
  isSqliteWasmCrashError_ACU,
  recoverSharedSqliteRuntimeAfterCrash_ACU,
} from '../../data/sqlite/sqlite-engine';
import { createSheetInsertPlan } from '../../shared/effective-ddl';
import { isSameSheetHeader_ACU } from '../template/guide-metadata-overlay';
import { SyncBridge } from '../../data/sqlite/sync-bridge';
import {
  currentJsonTableData_ACU,
  _set_currentJsonTableData_ACU,
  currentChatFileIdentifier_ACU,
  getCurrentIsolationKey_ACU,
} from '../runtime/state-manager';
import { mergeAllIndependentTables_ACU } from '../runtime/helpers-data-merge';
import { hashUserInput_ACU, logDebug_ACU, logError_ACU, logWarn_ACU, parseTableTemplateJson_ACU, stripSeedRowsFromTemplate_ACU } from '../../shared/utils';
import {
  NameMapper,
  createNameMapperOwnerToken_ACU,
  publishGlobalNameMapperEmptySchema_ACU,
  publishGlobalNameMapperForDDLs_ACU,
  releaseGlobalNameMapperForOwner_ACU,
  type NameMapperOwnerToken_ACU,
} from '../runtime/template-vars/name-mapper';
import { assertRebuildableColumn_ACU, generateDDL, generateInserts, resolveEffectiveDDL } from '../../data/sqlite/schema-mapper';
import { normalizeSqlStructure, normalizeStatementValues } from '../../data/sqlite/sql-normalizer';
import { ensureStableRowIdsForSheetContent_ACU, getEffectiveSeedRowsForSheet_ACU, getCurrentChatTemplateScopeState_ACU, sanitizeTemplateSnapshotForChat_ACU, shouldUseInitialSeedRows_ACU } from '../template/chat-scope';
import { isSqlActiveTemplateSheet_ACU, projectSqlActiveTemplateData_ACU } from '../../shared/sql-active-template';
import { getTemplatePreset_ACU } from '../template/template-preset-service';
import { safeJsonParse_ACU } from '../../shared/json-helpers';
import { assertNoPhysicalTableNameCollision_ACU, canonicalizeDisplayName_ACU, getPhysicalTableNameForSheet_ACU, PhysicalTableNameCollisionError_ACU, resolvePhysicalTableNames_ACU } from '../../shared/sheet-identity';
import { buildColumnNameMap, getRuntimeEffectiveSchema_ACU, getSheetColumnProjection_ACU, parseDDLColumnInfos_ACU } from '../../shared/ddl-utils';
import { rebindSqlMutationTableReferences_ACU, rebindSqlMutationColumnsByTarget_ACU, decodeSqlIdentifier_ACU } from '../../shared/sql-mutation-table-rebind';
import { buildSheetTableAliasMap_ACU, buildSheetColumnAliasMap_ACU } from '../../shared/sql-read-resolver';
import { allocateStableRowId_ACU, createStableRowIdReservation_ACU } from '../../shared/stable-row-id-allocator';
import { extractBusinessKeyColumns_ACU } from '../template/template-data-preflight';
import { getTableLockIdentitiesForSheet_ACU } from '../runtime/helpers-table-lock';
import { buildLockRevertPlanForSheet_ACU, formatLockRevertSummary_ACU, type LockRevertItem_ACU } from './table-lock-enforcement';
import { hasRuntimeOnlyPendingSheets_ACU } from './runtime-only-pending-state';

export interface SnapshotSqlApplyResult_ACU extends ApplyEditsResult {
  workingData?: TableDataObject_ACU;
  changes?: number;
  operations?: TableMutationOperationV2_ACU[];
  /** SQL 模式锁定保护回滚的目标清单（空数组/缺省 = 无回滚）。 */
  revertedByLocks?: LockRevertItem_ACU[];
}

export interface SnapshotSqlOperationOptions_ACU {
  targetSheetKeys?: string[];
  requireSheetScopedOperations?: boolean;
  allowSingleTargetFallback?: boolean;
}

const DEFAULT_MATE_ACU: Mate_ACU = {
  type: 'acu',
  version: 1,
  updateConfigUiSentinel: 0,
  globalInjectionConfig: {
    readableEntryPlacement: { position: '', depth: 0, order: 0 },
    wrapperPlacement: { position: '', depth: 0, order: 0 },
  },
};

function resolveSnapshotMate_ACU(tableData: TableDataObject_ACU): Mate_ACU {
  const mate = tableData?.mate;
  if (mate && typeof mate === 'object') {
    return mate as Mate_ACU;
  }
  return JSON.parse(JSON.stringify(DEFAULT_MATE_ACU));
}

export function normalizeSqlStatementsForRuntimeLog_ACU(sqlStatements: string): string[] {
  return splitSqlStatements(sqlStatements).map(normalizeStatementValues);
}

interface SqlMutationIdentifierToken_ACU {
  start: number;
  end: number;
  value: string;
  quote: '"' | '`' | '[' | null;
  depth: number;
  commaBefore: boolean;
}

function isSqlMutationIdentifierStart_ACU(char: string): boolean {
  return /^[A-Za-z_\u0080-\uFFFF]$/.test(char);
}

function isSqlMutationIdentifierPart_ACU(char: string): boolean {
  if (char.length !== 1) return false;
  const code = char.charCodeAt(0);
  return isSqlMutationIdentifierStart_ACU(char) || char === '$' || (code >= 48 && code <= 57);
}

/** Tokenizes identifiers while deliberately skipping SQL strings and comments. */
function tokenizeSqlMutationIdentifiers_ACU(statement: string): SqlMutationIdentifierToken_ACU[] {
  const tokens: SqlMutationIdentifierToken_ACU[] = [];
  let index = 0;
  let depth = 0;
  const commaBeforeDepths = new Set<number>();
  while (index < statement.length) {
    const char = statement[index];
    const next = statement[index + 1];
    if (char === '-' && next === '-') {
      index += 2;
      while (index < statement.length && statement[index] !== '\n' && statement[index] !== '\r') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < statement.length && !(statement[index] === '*' && statement[index + 1] === '/')) index += 1;
      if (index >= statement.length) throw new Error('SQL 块注释未闭合，无法安全重绑定表名。');
      index += 2;
      continue;
    }
    if (char === "'") {
      index += 1;
      while (index < statement.length) {
        if (statement[index] !== "'") {
          index += 1;
        } else if (statement[index + 1] === "'") {
          index += 2;
        } else {
          index += 1;
          break;
        }
      }
      if (index > statement.length || statement[index - 1] !== "'") throw new Error('SQL 字符串未闭合，无法安全重绑定表名。');
      continue;
    }
    if (char === ',') {
      commaBeforeDepths.add(depth);
      index += 1;
      continue;
    }
    if (char === '(') {
      commaBeforeDepths.delete(depth);
      depth += 1;
      index += 1;
      continue;
    }
    if (char === ')') {
      depth = Math.max(0, depth - 1);
      index += 1;
      continue;
    }
    if (char === '"' || char === '`' || char === '[') {
      const closing = char === '[' ? ']' : char;
      const start = index;
      let value = '';
      index += 1;
      let closed = false;
      while (index < statement.length) {
        if (statement[index] !== closing) {
          value += statement[index++];
        } else if (statement[index + 1] === closing) {
          value += closing;
          index += 2;
        } else {
          index += 1;
          closed = true;
          break;
        }
      }
      if (!closed) throw new Error('SQL 引号标识符未闭合，无法安全重绑定表名。');
      tokens.push({ start, end: index, value, quote: char, depth, commaBefore: commaBeforeDepths.delete(depth) });
      continue;
    }
    if (isSqlMutationIdentifierStart_ACU(char)) {
      const start = index;
      index += 1;
      while (index < statement.length && isSqlMutationIdentifierPart_ACU(statement[index])) index += 1;
      tokens.push({ start, end: index, value: statement.slice(start, index), quote: null, depth, commaBefore: commaBeforeDepths.delete(depth) });
      continue;
    }
    index += 1;
  }
  return tokens;
}

function isSqlMutationKeyword_ACU(token: SqlMutationIdentifierToken_ACU | undefined, keyword: string): boolean {
  return !!token && token.quote === null && token.value.toUpperCase() === keyword;
}

function getSqlMutationActionIndex_ACU(tokens: SqlMutationIdentifierToken_ACU[]): number {
  const first = tokens[0];
  if (!first) throw new Error('SQL 语句为空或缺少可验证的写入动作。');
  if (!isSqlMutationKeyword_ACU(first, 'WITH')) return 0;
  const actionIndex = tokens.findIndex((token, index) => index > 0 && token.depth === 0 && (
    isSqlMutationKeyword_ACU(token, 'INSERT')
    || isSqlMutationKeyword_ACU(token, 'REPLACE')
    || isSqlMutationKeyword_ACU(token, 'UPDATE')
    || isSqlMutationKeyword_ACU(token, 'DELETE')
  ));
  if (actionIndex < 0) throw new Error('WITH SQL 缺少可验证的写入语句。');
  return actionIndex;
}

function getQualifiedSqlIdentifierTail_ACU(
  statement: string,
  tokens: SqlMutationIdentifierToken_ACU[],
  startIndex: number,
): SqlMutationIdentifierToken_ACU | undefined {
  let token = tokens[startIndex];
  if (!token) return undefined;
  let index = startIndex;
  while (tokens[index + 1]
    && tokens[index + 1].depth === token.depth
    && /^\s*\.\s*$/.test(statement.slice(token.end, tokens[index + 1].start))) {
    index += 1;
    token = tokens[index];
  }
  return token;
}

function getSqlMutationTargetToken_ACU(statement: string, tokens: SqlMutationIdentifierToken_ACU[]): SqlMutationIdentifierToken_ACU {
  const actionIndex = getSqlMutationActionIndex_ACU(tokens);
  const action = tokens[actionIndex];
  if (isSqlMutationKeyword_ACU(action, 'INSERT') || isSqlMutationKeyword_ACU(action, 'REPLACE')) {
    let index = actionIndex + 1;
    if (isSqlMutationKeyword_ACU(action, 'INSERT') && isSqlMutationKeyword_ACU(tokens[index], 'OR')) {
      const action = tokens[index + 1];
      if (!action || action.quote !== null || !new Set(['ROLLBACK', 'ABORT', 'REPLACE', 'FAIL', 'IGNORE']).has(action.value.toUpperCase())) {
        throw new Error('INSERT OR 子句非法，无法安全重绑定表名。');
      }
      index += 2;
    }
    const target = getQualifiedSqlIdentifierTail_ACU(statement, tokens, index + 1);
    if (!isSqlMutationKeyword_ACU(tokens[index], 'INTO') || !target) {
      throw new Error('INSERT/REPLACE SQL 缺少可验证的目标表。');
    }
    return target;
  }
  if (isSqlMutationKeyword_ACU(action, 'UPDATE')) {
    let index = actionIndex + 1;
    if (isSqlMutationKeyword_ACU(tokens[index], 'OR')) {
      const action = tokens[index + 1];
      if (!action || action.quote !== null || !new Set(['ROLLBACK', 'ABORT', 'REPLACE', 'FAIL', 'IGNORE']).has(action.value.toUpperCase())) {
        throw new Error('UPDATE OR 子句非法，无法安全重绑定表名。');
      }
      index += 2;
    }
    const target = getQualifiedSqlIdentifierTail_ACU(statement, tokens, index);
    if (!target) throw new Error('UPDATE SQL 缺少可验证的目标表。');
    return target;
  }
  if (isSqlMutationKeyword_ACU(action, 'DELETE')) {
    const target = getQualifiedSqlIdentifierTail_ACU(statement, tokens, actionIndex + 2);
    if (!isSqlMutationKeyword_ACU(tokens[actionIndex + 1], 'FROM') || !target) throw new Error('DELETE SQL 缺少可验证的目标表。');
    return target;
  }
  throw new Error(`SQLite 填表仅允许 INSERT、REPLACE、UPDATE、DELETE 数据变更语句，收到：${action?.value || 'empty'}。禁止输出 CREATE、ALTER、DROP、事务或查询语句。`);
}

function collectSqlMutationTableReferenceTokens_ACU(
  statement: string,
  tokens: SqlMutationIdentifierToken_ACU[],
  mutationTarget: SqlMutationIdentifierToken_ACU,
): SqlMutationIdentifierToken_ACU[] {
  const fromClauseTerminators = new Set([
    'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'WINDOW', 'RETURNING', 'VALUES', 'SET',
  ]);
  const references = new Map<number, SqlMutationIdentifierToken_ACU>([[mutationTarget.start, mutationTarget]]);
  const cteNames = new Set<string>();
  for (let index = 0; index + 2 < tokens.length; index += 1) {
    if (isSqlMutationKeyword_ACU(tokens[index], 'WITH') && isSqlMutationKeyword_ACU(tokens[index + 2], 'AS')) {
      cteNames.add(tokens[index + 1].value.toLowerCase());
    }
  }
  const activeFromDepths = new Set<number>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const keyword = token.quote === null ? token.value.toUpperCase() : '';
    if (fromClauseTerminators.has(keyword)) activeFromDepths.delete(token.depth);
    if (keyword === 'FROM') activeFromDepths.add(token.depth);

    if (keyword === 'FROM' || keyword === 'JOIN') {
      const reference = getQualifiedSqlIdentifierTail_ACU(statement, tokens, index + 1);
      if (reference && reference.depth === token.depth && !cteNames.has(reference.value.toLowerCase())) {
        references.set(reference.start, reference);
      }
      continue;
    }
    if (token.commaBefore && activeFromDepths.has(token.depth) && !cteNames.has(token.value.toLowerCase())) {
      references.set(token.start, token);
    }
  }
  return [...references.values()];
}

function applySqlMutationIdentifierReplacements_ACU(
  statement: string,
  replacements: Array<{ token: SqlMutationIdentifierToken_ACU; physicalName: string }>,
): string {
  let result = statement;
  for (const { token, physicalName } of [...replacements].sort((a, b) => b.token.start - a.token.start)) {
    result = `${result.slice(0, token.start)}${formatSqlMutationIdentifier_ACU(physicalName, token.quote)}${result.slice(token.end)}`;
  }
  return result;
}

function formatSqlMutationIdentifier_ACU(value: string, quote: SqlMutationIdentifierToken_ACU['quote']): string {
  if (quote === '"') return `"${value.replace(/"/g, '""')}"`;
  if (quote === '`') return `\`${value.replace(/`/g, '``')}\``;
  if (quote === '[') return `[${value.replace(/]/g, ']]')}]`;
  return value;
}

/**
 * Rebinds mutation table identifiers from unique DDL/runtime aliases to their
 * authoritative runtime physical names for SQL generation.
 *
 * 别名来源必须与建表来源一致。建表走 _ensureTablesFromTemplate（模板权威），
 * 而 tableData 常是运行时/聊天合并快照：新卡首次填表时快照里还没有该表，
 * 只用快照建别名会漏掉 DDL 旧名，导致 rebind 原样放行并撞上 no such table。
 * 因此额外接收 supplementalData（通常为当前聊天模板）参与别名解析。
 */
export function rebindSqlMutationTableIdentifiers_ACU(
  statements: string[],
  tableData: TableDataObject_ACU,
  supplementalData?: TableDataObject_ACU | Record<string, unknown> | null,
  options: { requireKnownTables?: boolean } = {},
): string[] {
  // 建表权威是模板（_ensureTablesFromTemplate），运行时快照在新卡首次填表时还没有该表。
  // 未显式传入补充源时默认取当前聊天模板，保证别名覆盖与实际建表一致。
  const templateSource = supplementalData === undefined
    ? resolveCurrentChatTemplateForAliases_ACU()
    : supplementalData;
  // 生成路径和调度使用同一份显式身份别名契约。SQL token 一旦
  // 被唯一解析，必须立即替换为物理名；不能因 AI 使用显示名或历史名称而
  // 原样交给 SQLite，再在提交阶段误判为未知/跨表。
  const { aliases, conflicts } = buildSheetTableAliasMap_ACU(
    [templateSource, tableData],
    { includeExtendedAliases: true, skipInvalidSources: true },
  );
  return rebindSqlMutationTableReferences_ACU(statements, aliases, {
    ...options,
    ambiguousAliases: conflicts,
  });
}


/**
 * 统一表名 + 列名重绑入口（计划 4.1）。顺序固定：
 * 1. 表名重绑到运行时物理表（沿用既有 rebindSqlMutationTableIdentifiers_ACU）；
 * 2. 以 targetData 构建 target-first 列 registry，以当前聊天模板作为 supplemental；
 * 3. 按重绑后的目标表名进行列重绑（按语句 mutation target 自动选列 map）。
 *
 * 返回最终 runtime SQL；日志与持久化 operation 必须使用最终 SQL，
 * 避免每次 replay 重复纠正。
 */
export function rebindSqlMutationIdentifiers_ACU(
  statements: string[],
  targetData: TableDataObject_ACU,
  supplementalData?: TableDataObject_ACU | Record<string, unknown> | null,
  options: {
    requireKnownTables?: boolean;
    /** 只构建这些 sheetKey 的列别名 registry（其余表不注册）。缺省 = 全量（旧行为）。 */
    targetSheetKeys?: ReadonlySet<string>;
    /** 实时 AI 写路径 opt-in：INSERT/REPLACE 显式列清单命中 registry 未知列时抛 SQL_INSERT_UNKNOWN_COLUMN_ACU。 */
    requireKnownInsertColumns?: boolean;
  } = {},
): string[] {
  // 有运行时目标 schema 时，表名只能由它（或调用方显式提供的补充源）判定。
  // 不能让隐式当前模板参与表重绑：快照级 API 可能在与当前聊天模板无关的历史
  // 数据上运行，模板恰好含同名作者 DDL 时会制造虚假的表歧义。目标为空时仍保留
  // 既有模板补充能力，供首次建表等无运行时表场景使用。
  const hasTargetSheets = Object.keys(targetData || {}).some(key => key.startsWith('sheet_'));
  const tableSupplemental = supplementalData === undefined && hasTargetSheets ? null : supplementalData;
  const tableRebound = rebindSqlMutationTableIdentifiers_ACU(statements, targetData, tableSupplemental, options);
  const templateSource = supplementalData === undefined
    ? resolveCurrentChatTemplateForAliases_ACU()
    : supplementalData;
  const { aliases: columnAliases, conflicts: columnConflicts, conflictCandidates } = buildSheetColumnAliasMap_ACU(
    targetData,
    {
      supplementalSources: [templateSource],
      skipInvalidSupplementalSources: true,
      targetSheetKeys: options.targetSheetKeys,
    },
  );
  // 冲突别名 → 目标表 → 冲突集：命中即结构化拒绝（fail closed），不原样放行。
  const ambiguousByTarget = new Map<string, Set<string>>();
  for (const [tableName, tableConflicts] of columnConflicts) {
    ambiguousByTarget.set(tableName.toLowerCase(), new Set(tableConflicts));
  }
  return rebindSqlMutationColumnsByTarget_ACU(tableRebound, columnAliases, {
    ambiguousColumns: ambiguousByTarget,
    requireKnownInsertColumns: options.requireKnownInsertColumns,
    resolveAmbiguity: (targetTable, alias) => {
      const candidates = conflictCandidates.get(targetTable.toLowerCase())?.get(alias.toLowerCase());
      return candidates || [];
    },
  });
}

/**
 * 解析当前聊天生效模板，仅用于 rebind 别名补充。
 * 解析失败时返回 null：别名补充是增强项，绝不能因此让 rebind 整体失败。
 */
function resolveCurrentChatTemplateForAliases_ACU(): TableDataObject_ACU | null {
  try {
    const scopeState = getCurrentChatTemplateScopeState_ACU();
    let templateStr: string | null = null;
    if (scopeState?.mode === 'chat_override' && scopeState.templateStr) {
      templateStr = scopeState.templateStr;
    } else if (scopeState?.mode === 'preset_link' && scopeState.presetName) {
      templateStr = getTemplatePreset_ACU(scopeState.presetName)?.templateStr || null;
    }
    if (templateStr) {
      const parsed = safeJsonParse_ACU(templateStr, null);
      if (parsed && typeof parsed === 'object') {
        return stripSeedRowsFromTemplate_ACU(JSON.parse(JSON.stringify(parsed))) as TableDataObject_ACU;
      }
    }
    return parseTableTemplateJson_ACU({ stripSeedRows: true }) as TableDataObject_ACU | null;
  } catch (e: any) {
    logWarn_ACU(`[SqlTableService] rebind 别名模板解析失败，仅用运行时快照: ${e?.message || e}`);
    return null;
  }
}

function resolveChatTemplateData_ACU(
  options: { chat?: any[]; isolationKey?: string; stripSeedRows?: boolean } = {},
): TableDataObject_ACU | null {
  const stripSeedRows = options.stripSeedRows !== false;
  const scopeState = getCurrentChatTemplateScopeState_ACU({
    ...(options.chat ? { chat: options.chat } : {}),
    ...(options.isolationKey !== undefined ? { isolationKey: options.isolationKey } : {}),
  });
  let templateStr: string | null = null;
  if (scopeState?.mode === 'chat_override' && scopeState.templateStr) {
    templateStr = scopeState.templateStr;
  } else if (scopeState?.mode === 'preset_link' && scopeState.presetName) {
    templateStr = getTemplatePreset_ACU(scopeState.presetName)?.templateStr || null;
  }
  if (templateStr) {
    const parsed = safeJsonParse_ACU(templateStr, null);
    if (parsed && typeof parsed === 'object') {
      const cloned = JSON.parse(JSON.stringify(parsed));
      return (stripSeedRows ? stripSeedRowsFromTemplate_ACU(cloned) : cloned) as TableDataObject_ACU;
    }
  }
  const globalTemplate = parseTableTemplateJson_ACU({ stripSeedRows });
  return globalTemplate && typeof globalTemplate === 'object'
    ? JSON.parse(JSON.stringify(globalTemplate)) as TableDataObject_ACU
    : null;
}

/** 在 AI 请求前捕获建表与别名解析所需的不可变模板快照。 */
export function captureSqlTableApplyScope_ACU(options: {
  chat: any[];
  isolationKey: string;
  /** 请求前从 live SQLite provider 冻结的完整运行时数据（含 non-enumerable descriptor）。 */
  runtimeData?: TableDataObject_ACU | null;
  /** 隔离业务快照的显式模板；不回读当前物理聊天配置。 */
  templateData?: TableDataObject_ACU;
}): SqlTableApplyScope_ACU {
  const rawTemplateData = options.templateData ? stripSeedRowsFromTemplate_ACU(JSON.parse(JSON.stringify(options.templateData))) : resolveChatTemplateData_ACU({ ...options, stripSeedRows: true });
  const rawTemplateDataWithRows = options.templateData ? JSON.parse(JSON.stringify(options.templateData)) : resolveChatTemplateData_ACU({ ...options, stripSeedRows: false });
  if (!rawTemplateData || !rawTemplateDataWithRows) {
    throw new Error(`[SqlTableService] 无法捕获提交模板上下文 (isolationKey=${options.isolationKey || 'default'})。`);
  }

  // 非首列空业务表头的模板表在 SQL 活动路径中休眠跳过：
  // stripped 与 unstripped 两份快照必须共享同一有效 key 集合（带行版本只能多数据行，
  // 不能多出被跳过的表），使 Prompt、调度与提交使用同一份表集合，避免请求期间模板变化竞态。
  const projected = projectSqlActiveTemplateData_ACU(rawTemplateData);
  const projectedWithRows = projectSqlActiveTemplateData_ACU(rawTemplateDataWithRows);
  const templateData = projected.data;
  const templateDataWithRows = projectedWithRows.data;

  const activeSheetKeys = Object.keys(templateData).filter(key => key.startsWith('sheet_')).sort();
  const skippedSheets = projected.skippedSheets.length >= projectedWithRows.skippedSheets.length
    ? projected.skippedSheets
    : projectedWithRows.skippedSheets;
  if (skippedSheets.length > 0) {
    // 脱敏诊断：只记录 sheetKey / 显示名 / 空列序号，不记录数据行、DDL 或聊天正文。
    // 术语（S3-7）：这是「结构跳过」而非「休眠」——不产生 hide 记录、不进休眠清单，修正表头即自动恢复。
    logWarn_ACU(`[SqlTableService] 模板存在非首列空业务表头的表，SQL 填表中将结构跳过（不产生休眠记录）: ${
      skippedSheets
        .map(skip => `${skip.sheetKey}(${skip.name}) 空列[${skip.emptyHeaderIndexes.join(',')}]`)
        .join('；')
    }。修正表头后可在下次请求自动恢复参与。`);
  }

  // 物理表名冲突检查在投影后执行：被判定为不存在的无效表不阻塞有效表；
  // 但有效表之间的冲突仍 fail-loud。
  assertNoPhysicalTableNameCollision_ACU(templateData);

  // 请求级 runtime schema 冻结：只允许来自调用方显式传入的 live provider 导出数据。
  // 绝不在这里隐式回退到 baseSnapshot / currentJsonTableData_ACU —— 那会把历史基底
  // 冒充 live schema 权威（test31 根因）。provider 未 ready 时由调用方（orchestrator）
  // 决定是返回 infrastructure failure 还是走旧模板捕获路径。
  const runtimeSchema = freezeRuntimeSchemaFromData_ACU(
    options.runtimeData || null,
    new Set(activeSheetKeys),
  );
  return {
    isolationKey: options.isolationKey,
    templateData,
    templateDataWithRows,
    activeSheetKeys,
    skippedSheets,
    runtimeSchema: runtimeSchema ?? undefined,
    runtimeData: options.runtimeData || undefined,
  };
}

function splitTopLevelSqlList_ACU(value: string, context: string): string[] {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (quote) {
      if (char === quote) {
        if (value[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth < 0) throw new Error(`${context} 的括号不匹配。`);
    } else if (char === ',' && depth === 0) {
      const item = value.slice(start, index).trim();
      if (!item) throw new Error(`${context} 包含空项。`);
      items.push(item);
      start = index + 1;
    }
  }
  if (quote || depth !== 0) throw new Error(`${context} 的字符串或括号未闭合。`);
  const item = value.slice(start).trim();
  if (!item) throw new Error(`${context} 包含空项。`);
  items.push(item);
  return items;
}

function findSqlClosingParen_ACU(value: string, openingIndex: number, context: string): number {
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let index = openingIndex; index < value.length; index += 1) {
    const char = value[index];
    if (quote) {
      if (char === quote) {
        if (value[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
      if (depth < 0) break;
    }
  }
  throw new Error(`${context} 的括号未闭合。`);
}

function buildRowIdReservationsByRuntimeTable_ACU(
  tableData: TableDataObject_ACU,
  additionalReservations?: Map<string, Set<string>>,
): Map<string, Set<string>> {
  const reservations = new Map<string, Set<string>>();
  for (const [sheetKey, value] of Object.entries(tableData || {})) {
    if (!sheetKey.startsWith('sheet_')) continue;
    const content = (value as any)?.content;
    reservations.set(getPhysicalTableNameForSheet_ACU(tableData, sheetKey).toLowerCase(), createStableRowIdReservation_ACU(
      Array.isArray(content) ? content.slice(1) : [],
    ));
  }
  for (const [tableName, rowIds] of additionalReservations || []) {
    const reservation = reservations.get(tableName.toLowerCase()) || new Set<string>();
    for (const rowId of rowIds) reservation.add(rowId);
    reservations.set(tableName.toLowerCase(), reservation);
  }
  return reservations;
}

const sqlScopeReservedRowIdsBySheetKey_ACU = new WeakMap<SqlTableApplyScope_ACU, ReadonlyMap<string, ReadonlySet<string>>>();

/** 为 SQLite apply scope 附加较晚楼层已占用的 row_id 预留（按 sheetKey 索引），防止早批次 AI 新增行与晚楼层手动行撞号。 */
export function attachSqlScopeReservedRowIdsBySheetKey_ACU(
  scope: SqlTableApplyScope_ACU | undefined,
  reservedBySheetKey: ReadonlyMap<string, ReadonlySet<string>> | undefined,
): void {
  if (!scope || !reservedBySheetKey || reservedBySheetKey.size === 0) return;
  sqlScopeReservedRowIdsBySheetKey_ACU.set(scope, reservedBySheetKey);
}

function buildAdditionalRowIdReservationsFromSqlScope_ACU(
  scope: SqlTableApplyScope_ACU | undefined,
  runtimeData: TableDataObject_ACU,
): Map<string, Set<string>> {
  const byTable = new Map<string, Set<string>>();
  if (!scope) return byTable;
  const bySheetKey = sqlScopeReservedRowIdsBySheetKey_ACU.get(scope);
  if (!bySheetKey || bySheetKey.size === 0) return byTable;
  for (const [sheetKey, rowIds] of bySheetKey) {
    if (!rowIds || rowIds.size === 0) continue;
    const tableName = getPhysicalTableNameForSheet_ACU(runtimeData, sheetKey).toLowerCase();
    const bucket = byTable.get(tableName) || new Set<string>();
    for (const rowId of rowIds) {
      const normalized = String(rowId ?? '').trim();
      if (normalized) bucket.add(normalized);
    }
    if (bucket.size > 0) byTable.set(tableName, bucket);
  }
  return byTable;
}

export class SqlRowIdMaterializationError_ACU extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SqlRowIdMaterializationError_ACU';
    this.cause = cause;
  }
}

export class SqlRuntimeSnapshotError_ACU extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SqlRuntimeSnapshotError_ACU';
    this.cause = cause;
  }
}

/** wasm 运行时崩溃重建期间因聊天切换或实例销毁而中止恢复。 */
export class SqliteWasmRecoveryAbortedError_ACU extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SqliteWasmRecoveryAbortedError_ACU';
    this.cause = cause;
  }
}

/** 存在尚未写入聊天的运行时改动且无法可靠验证崩溃前基底，停止重建以防静默丢数据。 */
export class SqliteWasmRecoveryBlockedError_ACU extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SqliteWasmRecoveryBlockedError_ACU';
    this.cause = cause;
  }
}

interface SqlTableChatScope_ACU {
  readonly chatKey: string;
  readonly isolationKey: string;
}

interface HealthyRuntimeSnapshotRecord_ACU {
  readonly snapshot: TableDataObject_ACU;
  readonly contentFingerprint: string;
  readonly scope: SqlTableChatScope_ACU | null;
  readonly lifecycleEpoch: number;
}

function computeTableDataContentFingerprint_ACU(data: TableDataObject_ACU | null | undefined): string {
  if (!data || typeof data !== 'object') return '';
  const sheetKeys = Object.keys(data).filter(key => key.startsWith('sheet_')).sort();
  return JSON.stringify(sheetKeys.map(key => [key, (data as any)[key]?.content ?? null]));
}

function captureCurrentSqlTableChatScope_ACU(): SqlTableChatScope_ACU {
  const chatKey = typeof currentChatFileIdentifier_ACU === 'string'
    ? currentChatFileIdentifier_ACU
    : String(currentChatFileIdentifier_ACU ?? '');
  const isolationKey = typeof getCurrentIsolationKey_ACU === 'function'
    ? String(getCurrentIsolationKey_ACU() ?? '')
    : '';
  return { chatKey, isolationKey };
}

function isSameSqlTableChatScope_ACU(a: SqlTableChatScope_ACU, b: SqlTableChatScope_ACU): boolean {
  return a.chatKey === b.chatKey && a.isolationKey === b.isolationKey;
}

function extractErrorOrEngineWasmCrash_ACU(
  error: unknown,
  engine: SqliteEngine,
): { cause: unknown; generation: number } | null {
  const directCause = extractSqliteWasmCrashCause_ACU(error);
  const engineCrash = engine.getLastWasmCrashInfo_ACU();
  if (directCause !== null) {
    return {
      cause: directCause,
      generation: engineCrash?.generation || engine.getRuntimeGeneration_ACU(),
    };
  }
  if (engineCrash) {
    return engineCrash;
  }
  return null;
}

function formatWasmCrashErrorMessage_ACU(error: unknown, fallback: string): string {
  const cause = extractSqliteWasmCrashCause_ACU(error) ?? error;
  if (cause instanceof Error && cause.message) return cause.message;
  if (error instanceof Error && error.message) return error.message;
  return String(cause || fallback);
}

/**
 * 请求前冻结的 runtime schema 无法建立（provider 未 ready / 导出失败 / schema 解析失败）。
 * 属于本地前置条件失败：模型无法通过重试修复，必须分类为 infrastructure/precondition，
 * 不得进入 UNIFIED_GROUP_ERROR_FEEDBACK 模型重试链。
 */
export class SqlRuntimeSchemaInvalidError_ACU extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqlRuntimeSchemaInvalidError_ACU';
    Object.defineProperty(this, 'code', { value: 'SQL_RUNTIME_SCHEMA_INVALID_ACU', enumerable: false });
  }
}

/**
 * 计算请求级 runtime schema 的稳定 digest。
 *
 * 输入只取 effectiveDDL（规范化空白）与 columnMap（稳定排序），不包含业务行、
 * diagnostics、聊天正文或 SQL。返回空串表示无可参与 digest 的表（调用方必须
 * 结合自身状态 fail-closed，不能把空 digest 当作“已一致”）。
 */
export function computeRuntimeSchemaDigest_ACU(
  bySheetKey: ReadonlyMap<string, { effectiveDDL: string; columnMap: unknown }>,
): string {
  const sheetKeys = Array.from(bySheetKey.keys()).sort();
  if (sheetKeys.length === 0) return '';
  const lines = sheetKeys.map(sheetKey => {
    const schema = bySheetKey.get(sheetKey)!;
    const normalizedDDL = String(schema.effectiveDDL || '').replace(/\s+/g, ' ').trim();
    const columnMap = schema.columnMap as {
      mappings?: Array<{ sourceIndex?: number; displayName?: string; sqlName?: string; required?: boolean }>;
      sqlToDisplay?: unknown;
    } | null | undefined;
    const mappings = Array.isArray(columnMap?.mappings) ? [...columnMap!.mappings].sort((a, b) => (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0)) : [];
    const mapLines = mappings.map(mapping => `${mapping.sourceIndex ?? ''}|${String(mapping.displayName ?? '').toLowerCase()}|${String(mapping.sqlName ?? '').toLowerCase()}`).join(',');
    return `${sheetKey}\u0000${normalizedDDL}\u0000${mapLines}`;
  });
  return hashUserInput_ACU(lines.join('\n'));
}

/** 从冻结的完整 runtimeData 中构建窄 schema 视图（只保留 schema 证据，不复制业务行）。 */
export function freezeRuntimeSchemaFromData_ACU(
  runtimeData: TableDataObject_ACU | null | undefined,
  activeSheetKeys: ReadonlySet<string> | null | undefined,
): RuntimeSchemaFreeze_ACU | null {
  if (!runtimeData || typeof runtimeData !== 'object') return null;
  const bySheetKey = new Map<string, FrozenSheetRuntimeSchema_ACU>();
  const activeKeys = activeSheetKeys ? activeSheetKeys : new Set(Object.keys(runtimeData).filter(key => key.startsWith('sheet_')));
  for (const sheetKey of Object.keys(runtimeData).filter(key => key.startsWith('sheet_'))) {
    if (activeKeys.size > 0 && !activeKeys.has(sheetKey)) continue;
    const sheet = (runtimeData as any)[sheetKey];
    if (!sheet || typeof sheet !== 'object') continue;
    const descriptor = getRuntimeEffectiveSchema_ACU(sheet) as {
      effectiveDDL?: string; columnMap?: unknown; source?: string; diagnostics?: readonly string[];
    } | null | undefined;
    if (!descriptor || typeof descriptor !== 'object') {
      // 运行时表必须携带 descriptor；缺失视为 schema 契约损坏（fail-closed）。
      return null;
    }
    const physicalTableName = getPhysicalTableNameForSheet_ACU(runtimeData, sheetKey);
    bySheetKey.set(sheetKey, {
      sheetKey,
      physicalTableName,
      effectiveDDL: String(descriptor.effectiveDDL || ''),
      columnMap: descriptor.columnMap,
      source: String(descriptor.source || ''),
      diagnostics: Array.isArray(descriptor.diagnostics) ? descriptor.diagnostics : [],
    });
  }
  if (bySheetKey.size === 0) return null;
  return { bySheetKey, sheetKeys: Array.from(bySheetKey.keys()).sort(), digest: computeRuntimeSchemaDigest_ACU(bySheetKey) };
}

interface SqlInsertColumnToken_ACU {
  token: SqlMutationIdentifierToken_ACU;
  /** 原始写法（含引号风格原样保留，供重建 SQL 时使用）。 */
  raw: string;
  /** 大小写不敏感规范化后的列名。 */
  normalized: string;
}

interface SqlInsertColumnList_ACU {
  columns: SqlInsertColumnToken_ACU[];
  /** 列清单闭括号在原始语句中的位置（用于定位 VALUES）。 */
  closingParenEnd: number;
}
/** INSERT 列清单中不允许出现的 SQL 关键字（fail-closed：宁可拒绝也不猜测）。 */
const INSERT_COLUMN_KEYWORDS_ACU = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET',
  'UNION', 'EXCEPT', 'INTERSECT', 'VALUES', 'SET', 'JOIN', 'ON', 'AS',
  'WITH', 'RECURSIVE', 'DISTINCT', 'BY', 'AND', 'OR', 'NOT', 'IN', 'IS',
  'NULL', 'LIKE', 'BETWEEN', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'ASC',
  'DESC', 'COLLATE', 'USING', 'PRIMARY', 'KEY', 'UNIQUE', 'CHECK', 'DEFAULT',
  'REFERENCES', 'FOREIGN', 'CONSTRAINT', 'INDEX', 'CREATE', 'TABLE', 'ALTER',
  'DROP', 'INSERT', 'REPLACE', 'UPDATE', 'DELETE', 'INTO', 'RETURNING',
  'WINDOW', 'OVER', 'PARTITION', 'ROW', 'ROWS', 'RANGE', 'CROSS', 'NATURAL',
  'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER',
]);

/**
 * 收集 statement[from,to) 区间内除空白与 SQL 注释之外的所有有效字符。
 * 行注释/块注释被完整跳过（注释里的逗号/括号/标识符不作数），
 * 用于校验列清单的合法分隔：首列前只能有一个 `(`，列间只能有一个 `,`。
 */
function collectSignificantCharsBetween_ACU(
  statement: string,
  from: number,
  to: number,
  context: string,
): Array<{ char: string; index: number }> {
  const found: Array<{ char: string; index: number }> = [];
  let index = from;
  while (index < to) {
    const char = statement[index];
    const next = statement[index + 1];
    if (char === '-' && next === '-') {
      index += 2;
      while (index < to && statement[index] !== '\n' && statement[index] !== '\r') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = statement.indexOf('*/', index + 2);
      if (end < 0 || end + 2 > to) throw new Error(`${context} 的 SQL 块注释未闭合或跨越边界，无法安全解析。`);
      index = end + 2;
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    found.push({ char, index });
    index += 1;
  }
  return found;
}


/**
 * 基于 tokenizer（天然跳过行注释/块注释/字符串）提取 INSERT 列清单。
 *
 * 只接受普通 `INSERT INTO target (identifier, ...)`：
 * - 逐 token 校验，拒绝表达式、限定名、空项、重复列；
 * - token 间隙必须是合法分隔（逗号或括号），列间缺失逗号即拒绝；
 * - 注释位于列间/列后时被 tokenizer 跳过，不会残留在列项中（test31 根因 3.3）。
 *
 * @returns 规范列名（token 语义）、原始 token 范围、VALUES 起点。
 * @throws 非法列清单（表达式/空项/重复列/未闭合注释）时 fail-closed。
 */
function extractSqlInsertColumns_ACU(
  statement: string,
  tokens: SqlMutationIdentifierToken_ACU[],
  target: SqlMutationIdentifierToken_ACU,
  context: string,
): SqlInsertColumnList_ACU {
  const targetIndex = tokens.indexOf(target);
  if (targetIndex < 0) {
    throw new Error(`${context} 无法定位目标表 token。`);
  }
  // 目标表后第一个 depth+1 的 token 即列清单首列。
  let openIndex = -1;
  for (let index = targetIndex + 1; index < tokens.length; index += 1) {
    if (tokens[index].depth === target.depth + 1) {
      openIndex = index;
      break;
    }
    // 目标表后出现 depth 回落或 VALUES/SELECT 等终止词且未进入列清单 → 无显式列。
    if (tokens[index].depth === target.depth) {
      const upper = tokens[index].value.toUpperCase();
      if (upper === 'VALUES' || upper === 'SELECT' || upper === 'DEFAULT') break;
    }
  }
  if (openIndex < 0) {
    // 无列清单：调用方（materialize）要求显式列，这里抛错保持 fail-closed。
    throw new Error(`${context} 必须显式列出业务列，系统才能分配 row_id。`);
  }

  const columns: SqlInsertColumnToken_ACU[] = [];
  let closingParenEnd = -1;
  const seen = new Set<string>();
  let cursor = openIndex;
  let previousColumn: SqlInsertColumnToken_ACU | null = null;
  while (cursor < tokens.length) {
    const token = tokens[cursor];
    if (token.depth < target.depth + 1) {
      break;
    }
    if (token.depth > target.depth + 1) {
      throw new Error(`${context} 的列清单包含表达式或限定名，无法安全解析。`);
    }
    if (token.depth === target.depth + 1) {
      // 合法列 token：非关键字、非空、非重复；分隔由 token 间有效字符精确校验。
      const isKeyword = token.quote === null && INSERT_COLUMN_KEYWORDS_ACU.has(token.value.toUpperCase());
      if (isKeyword) {
        throw new Error(`${context} 的列清单包含非法标识符「${token.value}」。`);
      }
      const normalized = decodeSqlIdentifier_ACU(token.value).toLowerCase();
      if (!normalized || !/^[a-z_][a-z0-9_$]*$/i.test(normalized)) {
        throw new Error(`${context} 的列名无法安全解析：「${token.value}」。`);
      }
      if (seen.has(normalized)) {
        throw new Error(`${context} 的列名重复：「${token.value}」。`);
      }
      seen.add(normalized);
      if (previousColumn === null) {
        // 首列前必须恰好一个 `(`（注释/空白被跳过）。
        const between = collectSignificantCharsBetween_ACU(statement, target.end, token.start, context);
        if (between.length !== 1 || between[0].char !== '(') {
          throw new Error(`${context} 的列清单必须以括号开头，无法安全解析。`);
        }
      } else if (token.commaBefore) {
        // tokenizer 只记录「此 token 前有逗号」；`a,,b` 的连续逗号会被 Set 去重，
        // commaBefore 仍为 true，必须用区段扫描确认 token 间恰好一个 `,`（拒绝空项）。
        const between = collectSignificantCharsBetween_ACU(statement, previousColumn.token.end, token.start, context);
        if (between.length !== 1 || between[0].char !== ',') {
          throw new Error(`${context} 的列清单包含空项或多余逗号，无法安全解析。`);
        }
      } else {
        throw new Error(`${context} 的列清单缺少逗号分隔，无法安全解析。`);
      }
      columns.push({
        token,
        raw: statement.slice(token.start, token.end),
        normalized,
      });
      previousColumn = columns[columns.length - 1];
    }
    cursor += 1;
  }

  if (columns.length === 0) {
    throw new Error(`${context} 的列清单为空，无法安全解析。`);
  }
  // 闭括号定位：最后一个列 token 之后第一个有效字符必须是 `)`（允许行/块注释与空白），
  // 尾逗号（第一个有效字符为 `,`）直接拒绝；`--` 行注释会把同一行的 `)` 吞掉 → 抛未闭合。
  const lastColumn = columns[columns.length - 1].token;
  const afterLast = collectSignificantCharsBetween_ACU(statement, lastColumn.end, statement.length, context);
  if (afterLast.length === 0 || afterLast[0].char !== ')') {
    throw new Error(`${context} 的列清单括号未闭合，无法安全解析。`);
  }
  closingParenEnd = afterLast[0].index + 1;

  return { columns, closingParenEnd };
}

/** INSERT ... SELECT 先执行后物化的结果行数上限：防止 AI 生成笛卡尔积把日志撑爆。 */
const SQL_INSERT_SELECT_MATERIALIZE_ROW_CAP_ACU = 500;

/** SELECT 预执行器：由持有 SQLite 引擎的调用方注入（live runtime 或快照 hydrate 后的引擎）。 */
export interface SqlMaterializeSelectQueryRunner_ACU {
  (sql: string): { columns: string[]; values: unknown[][] };
}

/** 把 SELECT 预执行的结果值转成可回放的 SQL 字面量。物化文本即回放事实来源。 */
function literalizeSqlValueForMaterialization_ACU(value: unknown, context: string): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${context} 的查询结果包含非有限数值，无法物化。`);
    return String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`;
  throw new Error(`${context} 的查询结果包含无法物化的值类型，无法安全转为 SQL 字面量。`);
}

/**
 * 值数量与列数量不一致的可判定形态自动修复（AI 高频笔误）：
 * - 值比列多 1 且列清单未含 row_id → 视首值为 AI 自带 row_id，剔除（row_id 由系统重分配）；
 * - 值比列少 → 尾部补 NULL（AI 漏写尾部可选列）。
 * 其余形态维持拒绝，交给既有重试反馈机制。
 */
function repairSqlInsertValueCountMismatch_ACU(
  values: string[],
  columnCount: number,
  suppliedRowIdIndex: number,
  context: string,
): string[] {
  if (values.length === columnCount) return values;
  if (values.length === columnCount + 1 && suppliedRowIdIndex < 0) {
    logWarn_ACU(`[SqlTableService] ${context} 的值比列多 1 且列清单未含 row_id：已按"首值为 AI 自带 row_id"剔除首值（row_id 由系统重新分配）。`);
    return values.slice(1);
  }
  if (values.length < columnCount) {
    logWarn_ACU(`[SqlTableService] ${context} 的值比列少 ${columnCount - values.length} 个：已按 AI 漏写尾部可选列处理，尾部补 NULL。`);
    return [...values, ...new Array(columnCount - values.length).fill('NULL')];
  }
  throw new Error(`${context} 的值数量与列数量不一致。`);
}

/**
 * Makes ordinary AI-authored INSERT statements self-describing before execution and V2 logging.
 * SQLite REPLACE / INSERT OR REPLACE forms retain their native semantics and are persisted unchanged.
 *
 * 宽容形态（全部保持回放确定性——物化后的 VALUES 文本就是回放事实）：
 * - `INSERT OR IGNORE/ABORT/FAIL/ROLLBACK`：保留冲突子句前缀，照常物化系统 row_id
 *   （row_id 由系统新分配不会撞 rowid，业务列冲突语义由前缀原样保留）；
 * - `INSERT ... SELECT` / `WITH ... INSERT ... SELECT`：静态改写无法预知插入行数，
 *   改为先在当前引擎快照上执行 SELECT 取回结果行，再物化成显式 VALUES 插入
 *   （需调用方注入 selectQueryRunner；无引擎的调用方维持拒绝）。结果为空时物化为
 *   空语句（''，调用方过滤），超过行数上限拒绝；
 * - 值数不一致的可判定形态自动修复（见 repairSqlInsertValueCountMismatch_ACU）。
 */
export function materializeSystemRowIdsForSqlInserts_ACU(
  statements: string[],
  tableData: TableDataObject_ACU,
  additionalReservations?: Map<string, Set<string>>,
  options?: { selectQueryRunner?: SqlMaterializeSelectQueryRunner_ACU },
): string[] {
  const reservations = buildRowIdReservationsByRuntimeTable_ACU(tableData, additionalReservations);
  return statements.map((statement, statementIndex) => {
    const context = `AI INSERT 第 ${statementIndex + 1} 条`;
    const tokens = tokenizeSqlMutationIdentifiers_ACU(statement);
    const actionIndex = getSqlMutationActionIndex_ACU(tokens);
    const action = tokens[actionIndex];
    if (isSqlMutationKeyword_ACU(action, 'REPLACE')) return statement;
    if (!isSqlMutationKeyword_ACU(action, 'INSERT')) return statement;
    if (isSqlMutationKeyword_ACU(tokens[actionIndex + 1], 'OR') && isSqlMutationKeyword_ACU(tokens[actionIndex + 2], 'REPLACE')) return statement;
    // WITH 前缀：只支持"先执行后物化"的 INSERT…SELECT 形态（payload 分支统一处理）。
    const withPrefix = actionIndex !== 0 ? statement.slice(0, action.start) : '';
    const target = getSqlMutationTargetToken_ACU(statement, tokens);
    const reservation = reservations.get(target.value.toLowerCase());
    if (!reservation) {
      throw new Error(`${context} 无法识别目标表：${target.value}。`);
    }
    const suffix = statement.slice(target.end).trim();
    if (!suffix.startsWith('(')) {
      // 无显式列清单一律拒绝（含 INSERT SELECT）：系统无法确定 row_id 之外的列对应关系。
      throw new Error(`${context} 必须显式列出业务列，系统才能分配 row_id。`);
    }
    // [阶段 D] 统一为 token 语义：tokenizer 天然跳过列间/列后注释，杜绝注释残留在
    // 列项中导致「列名无法安全解析」（test31 根因 3.3）。
    const columnList = extractSqlInsertColumns_ACU(statement, tokens, target, context);
    const normalizedColumns = columnList.columns.map(column => column.normalized);
    const suppliedRowIdIndex = normalizedColumns.indexOf('row_id');
    const businessColumns = columnList.columns
      .filter((_, index) => index !== suppliedRowIdIndex)
      .map(column => column.raw);
    if (businessColumns.length === 0) {
      throw new Error(`${context} 剔除 row_id 后没有业务列，无法执行插入。`);
    }
    const payloadText = statement.slice(columnList.closingParenEnd).trim();
    // 重建头部：WITH 前缀不进入物化结果（SELECT 已被预执行消化），冲突子句前缀
    // （INSERT OR IGNORE 等）位于 action.start..target.end 区间内，天然保留。
    const insertHead = statement.slice(actionIndex === 0 ? 0 : action.start, target.end);

    let tuples: string[][];
    if (/^VALUES\b/i.test(payloadText)) {
      if (withPrefix) {
        throw new Error(`${context} 不支持 WITH 前缀的 VALUES 插入；请使用标准 INSERT INTO ... (列名) VALUES (...).`);
      }
      const tupleText = payloadText.slice('VALUES'.length).trim();
      const rawTuples = splitTopLevelSqlList_ACU(tupleText, `${context} VALUES`);
      tuples = rawTuples.map((tuple, tupleIndex) => {
        if (!tuple.startsWith('(') || findSqlClosingParen_ACU(tuple, 0, `${context} 第 ${tupleIndex + 1} 个 VALUES`) !== tuple.length - 1) {
          throw new Error(`${context} 只支持括号包裹的 VALUES 行。`);
        }
        const values = splitTopLevelSqlList_ACU(tuple.slice(1, -1), `${context} 第 ${tupleIndex + 1} 个 VALUES`);
        return repairSqlInsertValueCountMismatch_ACU(values, columnList.columns.length, suppliedRowIdIndex, `${context} 第 ${tupleIndex + 1} 行`);
      });
    } else if (/^SELECT\b/i.test(payloadText)) {
      const runner = options?.selectQueryRunner;
      if (!runner) {
        throw new Error(`${context} 在当前执行路径不支持 INSERT SELECT；请改为显式业务列的 VALUES 插入。`);
      }
      let queryResult: { columns: string[]; values: unknown[][] };
      try {
        // 预执行发生在本批任何 mutation 之前：SELECT 看到的是批前快照。物化后的
        // VALUES 文本同时是 live 执行与回放的输入，两侧结果按构造一致。
        queryResult = runner(`${withPrefix}${payloadText}`);
      } catch (error: any) {
        throw new Error(`${context} 的 SELECT 预执行失败：${error?.message || String(error)}`);
      }
      if (queryResult.values.length > SQL_INSERT_SELECT_MATERIALIZE_ROW_CAP_ACU) {
        throw new Error(`${context} 的 SELECT 结果 ${queryResult.values.length} 行，超过物化上限 ${SQL_INSERT_SELECT_MATERIALIZE_ROW_CAP_ACU} 行，已拒绝。`);
      }
      if (queryResult.values.length === 0) {
        logWarn_ACU(`[SqlTableService] ${context} 的 INSERT SELECT 结果为空，已物化为无操作。`);
        return '';
      }
      if (queryResult.columns.length !== columnList.columns.length) {
        throw new Error(`${context} 的 SELECT 结果列数（${queryResult.columns.length}）与插入列清单（${columnList.columns.length}）不一致。`);
      }
      tuples = queryResult.values.map(row =>
        row.map(value => literalizeSqlValueForMaterialization_ACU(value, context)));
    } else {
      throw new Error(`${context} 只支持 VALUES 插入或显式列清单的 INSERT SELECT。`);
    }

    const materializedTuples = tuples.map(values => {
      const businessValues = values.filter((_, index) => index !== suppliedRowIdIndex);
      return `(${allocateStableRowId_ACU(reservation)}, ${businessValues.join(', ')})`;
    });
    // 重建 SQL：保留业务 VALUES 原文/预执行字面量；显式 row_id 由系统重分配。
    return `${insertHead} (row_id, ${businessColumns.join(', ')}) VALUES ${materializedTuples.join(', ')}`;
  });
}

/**
 * Rejects AI-authored INSERT/UPDATE assignments that target hidden physical
 * columns. It deliberately reuses the mutation tokenizer so strings and
 * comments cannot masquerade as identifiers.
 */
export function assertNoHiddenPhysicalColumnMutations_ACU(
  statements: string[],
  tableData: Record<string, any>,
): void {
  // 与 rebind/调度共享同一表身份规范化与冲突结论（canonicalizeDisplayName_ACU），
  // 避免隐藏列保护与执行层对英文名唯一性的判断不一致。
  const { aliases, conflicts } = buildSheetTableAliasMap_ACU(
    [tableData as TableDataObject_ACU],
    { includeExtendedAliases: false },
  );
  const sheetKeyByPhysicalName = new Map<string, string>();
  for (const [sheetKey, physicalName] of resolvePhysicalTableNames_ACU(tableData as TableDataObject_ACU)) {
    sheetKeyByPhysicalName.set(canonicalizeTableAliasForHiddenProtection_ACU(physicalName), sheetKey);
  }
  const sheetsByAlias = new Map<string, { sheetKey: string; sheet: any } | null>();
  for (const [alias, physicalName] of aliases) {
    const normalized = canonicalizeTableAliasForHiddenProtection_ACU(alias);
    if (conflicts.has(normalized) || !normalized) continue;
    const sheetKey = sheetKeyByPhysicalName.get(canonicalizeTableAliasForHiddenProtection_ACU(physicalName));
    if (!sheetKey) continue;
    sheetsByAlias.set(normalized, { sheetKey, sheet: tableData[sheetKey] });
  }
  for (const conflictKey of conflicts) {
    sheetsByAlias.set(canonicalizeTableAliasForHiddenProtection_ACU(conflictKey), null);
  }

  for (const statement of statements) {
    const tokens = tokenizeSqlMutationIdentifiers_ACU(statement);
    const actionIndex = getSqlMutationActionIndex_ACU(tokens);
    const action = tokens[actionIndex];
    const actionKeyword = action?.quote === null ? action.value.toUpperCase() : '';
    if (!new Set(['INSERT', 'REPLACE', 'UPDATE', 'DELETE']).has(actionKeyword)) {
      throw new Error(`SQLite 填表仅允许 INSERT、REPLACE、UPDATE、DELETE 数据变更语句，收到：${action?.value || 'empty'}。禁止输出 CREATE、ALTER、DROP、事务或查询语句。`);
    }
    const target = getSqlMutationTargetToken_ACU(statement, tokens);
    const resolved = sheetsByAlias.get(canonicalizeTableAliasForHiddenProtection_ACU(target.value));
    if (resolved === undefined) continue;
    if (resolved === null) {
      const error = new Error(`无法唯一解析隐藏列保护的 SQL 目标表：${target.value}。该名称同时指向多张物理表。`);
      Object.defineProperty(error, 'code', { value: 'SQL_ALIAS_AMBIGUOUS_ACU', enumerable: false });
      throw error;
    }
    const hidden = new Set(getSheetColumnProjection_ACU(resolved.sheet).hiddenPhysicalColumns.map(name => name.toLowerCase()));
    if (hidden.size === 0) continue;

    const hiddenReferences = tokens.filter(token => token !== target && hidden.has(token.value.toLowerCase()));
    if (hiddenReferences.length > 0) {
      throw new Error(`SQL mutation 不允许引用隐藏物理列：${[...new Set(hiddenReferences.map(token => token.value))].join('、')}。`);
    }

    const isInsert = actionKeyword === 'INSERT' || actionKeyword === 'REPLACE';
    if (isInsert) {
      const targetIndex = tokens.indexOf(target);
      const clauseIndex = tokens.findIndex((token, index) => index > targetIndex
        && token.depth === target.depth
        && token.quote === null
        && new Set(['VALUES', 'SELECT', 'DEFAULT']).has(token.value.toUpperCase()));
      const beforeClause = clauseIndex === -1 ? tokens.slice(targetIndex + 1) : tokens.slice(targetIndex + 1, clauseIndex);
      const columnTokens = beforeClause.filter(token => token.depth === target.depth + 1);
      if (columnTokens.length === 0) {
        throw new Error(`存在隐藏物理列时，INSERT/REPLACE 必须显式列出可见目标列：${target.value}。`);
      }
    }
  }
}

function canonicalizeTableAliasForHiddenProtection_ACU(value: unknown): string {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

function countSqlPlaceholdersOutsideStrings_ACU(sql: string): number {
  let count = 0;
  let inString = false;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (char === "'") {
      if (inString && sql[index + 1] === "'") {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }
    if (!inString && char === '?') count += 1;
  }
  return count;
}

function decodeSqlScalarToRowId_ACU(
  raw: string,
  params: TableSqlBindValueV2_ACU[] | undefined,
  paramCursor: { index: number },
): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (value === '?') {
    const bound = params?.[paramCursor.index++];
    if (bound === null || bound === undefined) return null;
    const text = String(bound).trim();
    return text || null;
  }
  if (/^null$/i.test(value)) return null;
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'").trim() || null;
  }
  if (/^-?\d+$/.test(value)) return value;
  return null;
}

function extractRowIdsFromSqlWhereRowId_ACU(
  statement: string,
  tokens: SqlMutationIdentifierToken_ACU[],
  params: TableSqlBindValueV2_ACU[] | undefined,
): { ok: true; rowIds: string[] } | { ok: false; error: string } {
  const whereIndex = tokens.findIndex((token) => token.quote === null && token.value.toUpperCase() === 'WHERE');
  if (whereIndex < 0) {
    return { ok: false, error: 'SQL 缺少 WHERE row_id 谓词，无法精确归属历史行。' };
  }
  const trailing = tokens.slice(whereIndex + 1);
  if (trailing.some((token) => token.quote === null && (token.value.toUpperCase() === 'AND' || token.value.toUpperCase() === 'OR'))) {
    return { ok: false, error: 'SQL WHERE 含复合谓词，无法精确归属历史行。' };
  }
  const rowIdToken = trailing[0];
  if (!rowIdToken || decodeSqlIdentifier_ACU(rowIdToken.value).toLowerCase() !== 'row_id') {
    return { ok: false, error: 'SQL WHERE 不是 row_id 谓词，无法精确归属历史行。' };
  }
  const predicate = statement.slice(rowIdToken.end).trim().replace(/;+\s*$/, '');
  const placeholdersBeforeWhere = countSqlPlaceholdersOutsideStrings_ACU(statement.slice(0, tokens[whereIndex].start));
  const paramCursor = { index: placeholdersBeforeWhere };
  const eqMatch = predicate.match(/^=\s*(\?|-?\d+|'([^']|'')*')\s*$/);
  if (eqMatch) {
    const rowId = decodeSqlScalarToRowId_ACU(eqMatch[1], params, paramCursor);
    return rowId
      ? { ok: true, rowIds: [rowId] }
      : { ok: false, error: 'SQL WHERE row_id 标量无法解析。' };
  }
  const inMatch = predicate.match(/^IN\s*\((.*)\)\s*$/is);
  if (inMatch) {
    const items = splitTopLevelSqlList_ACU(inMatch[1], 'WHERE row_id IN');
    const rowIds: string[] = [];
    for (const item of items) {
      const rowId = decodeSqlScalarToRowId_ACU(item, params, paramCursor);
      if (!rowId) return { ok: false, error: 'SQL WHERE row_id IN 含无法解析的项。' };
      rowIds.push(rowId);
    }
    return rowIds.length > 0
      ? { ok: true, rowIds }
      : { ok: false, error: 'SQL WHERE row_id IN 为空。' };
  }
  return { ok: false, error: 'SQL WHERE 不是 row_id = / IN 谓词，无法精确归属历史行。' };
}

function extractRowIdsFromSqlMutationStatement_ACU(
  statement: string,
  params: TableSqlBindValueV2_ACU[] | undefined,
): { ok: true; rowIds: string[] } | { ok: false; error: string } {
  try {
    const tokens = tokenizeSqlMutationIdentifiers_ACU(statement);
    const actionIndex = getSqlMutationActionIndex_ACU(tokens);
    const action = tokens[actionIndex];
    const keyword = action?.quote === null ? action.value.toUpperCase() : '';
    if (keyword === 'INSERT' || keyword === 'REPLACE') {
      const target = getSqlMutationTargetToken_ACU(statement, tokens);
      const columnList = extractSqlInsertColumns_ACU(statement, tokens, target, 'sql_sheet_batch');
      const rowIdIndex = columnList.columns.findIndex((column) => column.normalized === 'row_id');
      if (rowIdIndex < 0) {
        return { ok: false, error: 'INSERT/REPLACE 未列出 row_id，无法精确归属历史行。' };
      }
      const payloadText = statement.slice(columnList.closingParenEnd).trim();
      if (!/^VALUES\b/i.test(payloadText)) {
        return { ok: false, error: 'INSERT/REPLACE 不是 VALUES 形态，无法精确归属历史行。' };
      }
      const tupleText = payloadText.slice('VALUES'.length).trim().replace(/;+\s*$/, '');
      const rawTuples = splitTopLevelSqlList_ACU(tupleText, 'sql_sheet_batch VALUES');
      const paramCursor = { index: 0 };
      const rowIds: string[] = [];
      for (const tuple of rawTuples) {
        if (!tuple.startsWith('(') || findSqlClosingParen_ACU(tuple, 0, 'sql_sheet_batch VALUES') !== tuple.length - 1) {
          return { ok: false, error: 'INSERT VALUES 不是括号行，无法精确归属历史行。' };
        }
        const values = splitTopLevelSqlList_ACU(tuple.slice(1, -1), 'sql_sheet_batch VALUES 行');
        const decoded = values.map((value) => decodeSqlScalarToRowId_ACU(value, params, paramCursor));
        const rowId = decoded[rowIdIndex] || null;
        if (!rowId) return { ok: false, error: 'INSERT VALUES 的 row_id 无法解析。' };
        rowIds.push(rowId);
      }
      return rowIds.length > 0
        ? { ok: true, rowIds }
        : { ok: false, error: 'INSERT VALUES 未解析到 row_id。' };
    }
    if (keyword === 'UPDATE' || keyword === 'DELETE') {
      return extractRowIdsFromSqlWhereRowId_ACU(statement, tokens, params);
    }
    return { ok: false, error: `不支持从 ${keyword || 'unknown'} 语句精确归属 row_id。` };
  } catch (error: any) {
    return { ok: false, error: error?.message || String(error || 'SQL 解析失败') };
  }
}

/** 从单表 sql_sheet_batch 精确抽出受影响 row_id；解不出则 fail-closed。 */
export function extractRowIdsFromSqlSheetBatch_ACU(operation: {
  kind?: string;
  statements?: unknown;
  params?: unknown;
}): { ok: true; rowIds: string[] } | { ok: false; error: string } {
  if (operation?.kind !== 'sql_sheet_batch') {
    return { ok: false, error: '不是 sql_sheet_batch。' };
  }
  const statements = Array.isArray(operation.statements) ? operation.statements : [];
  const params = Array.isArray(operation.params) ? operation.params : [];
  const rowIds = new Set<string>();
  let sawStatement = false;
  for (let index = 0; index < statements.length; index += 1) {
    const statement = String(statements[index] ?? '').trim();
    if (!statement) continue;
    sawStatement = true;
    const statementParams = Array.isArray(params[index]) ? params[index] as TableSqlBindValueV2_ACU[] : undefined;
    const extracted = extractRowIdsFromSqlMutationStatement_ACU(statement, statementParams);
    if (!extracted.ok) return extracted;
    extracted.rowIds.forEach((rowId) => rowIds.add(rowId));
  }
  if (!sawStatement || rowIds.size === 0) {
    return { ok: false, error: 'sql_sheet_batch 没有可归属的 row_id。' };
  }
  return { ok: true, rowIds: [...rowIds] };
}

export function mapSqlTableNamesToSheetKeys_ACU(tableData: TableDataObject_ACU | null | undefined, tableNames: string[]): string[] {
  if (!tableData || !Array.isArray(tableNames) || tableNames.length === 0) return [];
  const { aliases, conflicts } = buildSheetTableAliasMap_ACU([tableData], { includeExtendedAliases: true });
  const sheetKeyByPhysicalName = new Map(
    [...resolvePhysicalTableNames_ACU(tableData)].map(([sheetKey, physicalName]) => [physicalName.toLowerCase(), sheetKey]),
  );
  const matchedKeys = new Set<string>();
  for (const rawName of tableNames) {
    const normalized = String(rawName || '').normalize('NFKC').trim().toLocaleLowerCase('en-US');
    if (!normalized || conflicts.has(normalized)) continue;
    const physicalName = aliases.get(normalized);
    const sheetKey = physicalName ? sheetKeyByPhysicalName.get(physicalName.toLowerCase()) : undefined;
    if (sheetKey) matchedKeys.add(sheetKey);
  }
  return [...matchedKeys];
}

export function exportSqlWriteSnapshot_ACU(provider: ITableStorageProvider): TableDataObject_ACU {
  if (typeof provider.getCurrentDataStrict_ACU !== 'function') throw new SqlRuntimeSnapshotError_ACU('SQLite provider 不支持严格导出。');
  const data = provider.getCurrentDataStrict_ACU();
  if (!data) throw new SqlRuntimeSnapshotError_ACU('SQLite runtime 严格导出失败。');
  return data;
}

/** 只解析外部写入。整批对象名必须先确定，不能先把后续 INSERT 绑定到旧表。 */
function inspectExternalSql_ACU(statements: string[]) {
  const declarations: { name: string; conditional: boolean }[] = [];
  const targets = statements.map(statement => {
    const tokens = tokenizeSqlMutationIdentifiers_ACU(statement);
    const keyword = (i: number, word: string) => isSqlMutationKeyword_ACU(tokens[i], word);
    if (['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE'].some(word => keyword(0, word))) {
      throw new Error('SQL 批次由系统管理事务，不允许手动提交或回滚。');
    }
    if (!keyword(0, 'CREATE') && !keyword(0, 'ALTER') && !keyword(0, 'DROP')) return null;
    if (!keyword(1, 'TABLE')) throw new Error('表格快照无法保存独立索引、触发器、视图或临时对象。');
    const conditional = keyword(2, 'IF');
    const index = conditional ? (keyword(0, 'CREATE') ? 5 : 4) : 2;
    const target = getQualifiedSqlIdentifierTail_ACU(statement, tokens, index);
    if (target !== tokens[index] && tokens[index]?.value.toLowerCase() !== 'main') {
      throw new Error(`表格快照无法保存非主库的表：${statement}`);
    }
    if (!target || target.depth || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(target.value) || /^(_acu_|sqlite_)/i.test(target.value)) {
      throw new Error(`无法安全保存表名：${statement}`);
    }
    if (keyword(0, 'CREATE') || (keyword(0, 'ALTER') && keyword(index + 1, 'RENAME') && keyword(index + 2, 'TO'))) {
      const name = keyword(0, 'CREATE') ? target.value : tokens[index + 3]?.value;
      if (!name || /^(_acu_|sqlite_)/i.test(name)) throw new Error(`无法确定新表名：${statement}`);
      declarations.push({ name, conditional });
    }
    return keyword(0, 'CREATE') ? null : target;
  });
  return declarations.length || targets.some(Boolean) ? { declarations, targets } : null;
}

function bindExternalDdl_ACU(
  statements: string[],
  data: TableDataObject_ACU,
  ddl: NonNullable<ReturnType<typeof inspectExternalSql_ACU>>,
  schemas: Map<string, string | null>,
) {

  const { aliases, conflicts } = buildSheetTableAliasMap_ACU([data]);
  const occupied = new Set([...aliases.keys(), ...conflicts]);
  for (const { name, conditional } of ddl.declarations) {
    // 单独 IF NOT EXISTS 命中真实物理表是空操作；同批有其它语句时仍须拒绝冲突。
    if (conditional && statements.length === 1 && schemas.has(name)) continue;
    const key = `sheet_${name}`;
    const physical = getPhysicalTableNameForSheet_ACU({ [key]: { name } }, key);
    const names = [name, key, physical].map(canonicalizeDisplayName_ACU);
    if (names.some(alias => occupied.has(alias))) throw new Error(`SQL 建表名冲突：「${name}」无法唯一确定。`);
    names.forEach(alias => occupied.add(alias));
  }
  return statements.map((statement, i) => {
    const token = ddl.targets[i];
    if (!token) return statement;
    const alias = canonicalizeDisplayName_ACU(token.value);
    if (conflicts.has(alias)) throw new Error(`SQL 表名冲突：「${token.value}」无法唯一确定。`);
    const physicalName = aliases.get(alias);
    return physicalName ? applySqlMutationIdentifierReplacements_ACU(statement, [{ token, physicalName }]) : statement;
  });
}

/** 按建表时的物理列 → 原表列映射复原显示顺序，不在两套结构之间拼接行。 */
function alignSqlSheet_ACU(source: Sheet_ACU, exported: Sheet_ACU): Sheet_ACU | null {
  const header = source.content[0];
  const physical = exported.content[0];
  if (isSameSheetHeader_ACU(header, physical)) return exported;
  if (header.length !== physical.length) return null;
  const { mappings } = createSheetInsertPlan(source);
  if (mappings.length !== header.length || mappings.some(({ sourceIndex }, i) => header[sourceIndex] !== physical[i])) return null;
  const content = exported.content.map(row => {
    const aligned = row.slice();
    mappings.forEach(({ sourceIndex }, i) => { aligned[sourceIndex] = row[i]; });
    return aligned;
  });
  return { ...source, content };
}

/** 用同源导出识别净变化，保留未写行在聊天里的格式和位置。 */
export function buildSqlRowChanges_ACU(
  original: TableDataObject_ACU | null | undefined,
  before: TableDataObject_ACU,
  after: TableDataObject_ACU,
  reason: 'system' | 'manual_crud' = 'system',
): { tableData: TableDataObject_ACU; operations: TableMutationOperationV2_ACU[]; modifiedKeys: string[] } {
  const beforeKeys = Object.keys(before).filter(key => key.startsWith('sheet_'));
  const sheetKeys = Object.keys(after).filter(key => key.startsWith('sheet_'));
  const dropped = beforeKeys.filter(key => !after[key]);
  const replace = dropped.length > 0 || sheetKeys.some(key => !before[key]);
  const operations: TableMutationOperationV2_ACU[] = [];
  const modifiedKeys = dropped.slice();
  const tableData = { ...after, ...original };
  for (const key of dropped) delete tableData[key];
  for (const key of sheetKeys) {
    const source = original?.[key] as Sheet_ACU | undefined;
    const prev = before[key] as Sheet_ACU;
    const next = after[key] as Sheet_ACU;
    if (!prev) {
      tableData[key] = next;
      modifiedKeys.push(key);
      continue;
    }
    const left = source ? alignSqlSheet_ACU(source, prev) : prev;
    if (prev.sourceData?.ddl !== next.sourceData?.ddl && source) {
      // 仅本次 ALTER 的新增列可追加；历史存档与物理宽度本就不同时仍整表替换。
      const headers = source.content[0];
      const added = next.content[0].slice(prev.content[0].length);
      const updated = { ...source, sourceData: { ...source.sourceData, ddl: next.sourceData.ddl },
        content: [[...headers, ...added]] };
      const sheet = { ...updated, content: (alignSqlSheet_ACU(updated, next) || next).content };
      operations.push({ kind: 'sheet_replace', sheetKey: key, sheet, reason });
      modifiedKeys.push(key);
      continue;
    }
    const right = source ? alignSqlSheet_ACU(source, next) : next;
    if ((!left || !right) && JSON.stringify(prev) === JSON.stringify(next)) continue;
    const changes = buildIncrementalOperationsForSheetDiff_ACU(key, left && right ? left : null, right && left ? right : next, reason);
    if (changes.length) modifiedKeys.push(key);
    operations.push(...changes);
  }
  for (const op of operations) {
    if (op.kind !== 'row_upsert' && op.kind !== 'row_delete' && op.kind !== 'sheet_replace') continue;
    const key = op.sheetKey;
    const source = original?.[key] as Sheet_ACU | undefined;
    if (!source || op.kind === 'sheet_replace') {
      tableData[key] = op.kind === 'sheet_replace' ? op.sheet : after[key];
      continue;
    }
    if (tableData[key] === source) tableData[key] = { ...source, content: source.content.slice() };
    const content = (tableData[key] as Sheet_ACU).content;
    const index = content.findIndex((row, i) => i > 0 && row[0] === op.rowId);
    if (op.kind === 'row_delete') {
      if (index > 0) content.splice(index, 1);
    } else if (index > 0) content[index] = [...op.cells];
    else content.push([...op.cells]);
  }
  if (replace) return { tableData, operations: [{ kind: 'data_replace', data: tableData, reason }], modifiedKeys };
  return { tableData, operations, modifiedKeys };
}

export class SqlTableService implements ITableStorageProvider {
  onSqlWritePublished_ACU?: ITableStorageProvider['onSqlWritePublished_ACU'];
  readonly mode = 'sqlite' as const;
  private engine: SqliteEngine;
  private syncBridge: SyncBridge;
  private _initialized = false;
  private _existingTableSet?: Set<string>;
  /**
   * 本实例的全局 NameMapper 发布凭证。
   *
   * 切聊/重载会出现「新实例已发布映射 → 旧实例才 dispose」的置换顺序，
   * 因此清理必须按所有权判定，否则旧实例会把新 runtime 的映射清成 unbound。
   */
  private readonly nameMapperOwner_ACU: NameMapperOwnerToken_ACU;
  private readonly isolatedRuntime_ACU: boolean;
  private isolatedJsonView_ACU: TableDataObject_ACU | null = null;
  private lifecycleEpoch_ACU = 0;
  /** 仅用于 isolatedRuntime_ACU 实例：保存最近加载的干净基线快照副本供 wasm 崩溃重建使用。 */
  private lastLoadedDataSnapshot_ACU: {
    data: TableDataObject_ACU | null;
    options?: { allowTemplateSeedOverlay?: boolean };
  } | null = null;
  /**
   * 共享实例最近一次完整成功后的受控内存快照：
   * 仅当存在尚未写入聊天的运行时改动（如 skipChatSave）时用于验证并带回崩溃前基底；
   * 若缺失或与当前 canonical 视图发生外部漂移则停止重建，绝不静默丢数据。
   */
  private lastHealthyRuntimeState_ACU: HealthyRuntimeSnapshotRecord_ACU | null = null;
  /** 最近一次未恢复的 wasm 崩溃记录（供同步路径崩溃后下一次操作经 ensureStorageProviderReady_ACU 自动恢复）。 */
  private pendingWasmCrash_ACU: {
    readonly cause: unknown;
    readonly generation: number;
    readonly scope: SqlTableChatScope_ACU | null;
    readonly lifecycleEpoch: number;
  } | null = null;
  private activeWasmRecovery_ACU: {
    readonly failedGeneration: number;
    readonly lifecycleEpoch: number;
    readonly scope: SqlTableChatScope_ACU | null;
    readonly promise: Promise<void>;
  } | null = null;

  constructor(options?: { isolatedRuntime?: boolean }) {
    this.isolatedRuntime_ACU = options?.isolatedRuntime === true;
    this.engine = new SqliteEngine();
    this.syncBridge = new SyncBridge(this.engine);
    this.nameMapperOwner_ACU = createNameMapperOwnerToken_ACU(
      this.isolatedRuntime_ACU ? 'sql-table-service-isolated' : 'sql-table-service',
    );
  }

  private _captureChatScope_ACU(options?: { expectedChatKey?: string; expectedIsolationKey?: string }): SqlTableChatScope_ACU | null {
    if (options?.expectedChatKey !== undefined || options?.expectedIsolationKey !== undefined) {
      const current = captureCurrentSqlTableChatScope_ACU();
      return {
        chatKey: options.expectedChatKey ?? current.chatKey,
        isolationKey: options.expectedIsolationKey ?? current.isolationKey,
      };
    }
    if (this.isolatedRuntime_ACU) return null;
    return captureCurrentSqlTableChatScope_ACU();
  }

  private _isScopeStale_ACU(expectedScope: SqlTableChatScope_ACU | null, expectedLifecycleEpoch: number): boolean {
    if (this.lifecycleEpoch_ACU !== expectedLifecycleEpoch) return true;
    if (expectedScope !== null) {
      const current = captureCurrentSqlTableChatScope_ACU();
      if (!isSameSqlTableChatScope_ACU(expectedScope, current)) return true;
    }
    return false;
  }

  private _assertScopeStillCurrent_ACU(
    expectedScope: SqlTableChatScope_ACU | null,
    expectedLifecycleEpoch: number,
    phase: string,
    cause?: unknown,
  ): void {
    if (this._isScopeStale_ACU(expectedScope, expectedLifecycleEpoch)) {
      throw new SqliteWasmRecoveryAbortedError_ACU(
        `[SqlTableService] wasm 运行时重建期间检测到聊天或实例生命周期已切换（${phase}），已中止载入旧聊天数据。`,
        cause,
      );
    }
  }

  private _extractWasmCrash_ACU(
    error: unknown,
    engineBefore: SqliteEngine,
  ): { cause: unknown; generation: number } | null {
    return extractErrorOrEngineWasmCrash_ACU(error, engineBefore);
  }

  private _recordHealthyRuntimeSnapshot_ACU(
    data: TableDataObject_ACU | null,
    scopeOverride?: SqlTableChatScope_ACU | null,
    lifecycleEpochOverride?: number,
  ): void {
    if (this.isolatedRuntime_ACU) return;
    if (!data || typeof data !== 'object') {
      this.lastHealthyRuntimeState_ACU = null;
      return;
    }
    const snapshot = JSON.parse(JSON.stringify(data)) as TableDataObject_ACU;
    this.lastHealthyRuntimeState_ACU = {
      snapshot,
      contentFingerprint: computeTableDataContentFingerprint_ACU(snapshot),
      scope: scopeOverride !== undefined ? scopeOverride : this._captureChatScope_ACU(),
      lifecycleEpoch: lifecycleEpochOverride !== undefined ? lifecycleEpochOverride : this.lifecycleEpoch_ACU,
    };
  }

  private _resolveVerifiedUnpersistedBaseline_ACU(
    expectedScope: SqlTableChatScope_ACU | null,
    expectedLifecycleEpoch: number,
    crashCause: unknown,
  ): TableDataObject_ACU {
    const userActionHint = '请先备份当前未保存改动后刷新页面（刷新后将从聊天持久数据重新载入，未写入聊天的临时改动需重新执行）。';
    const record = this.lastHealthyRuntimeState_ACU;
    if (!record) {
      throw new SqliteWasmRecoveryBlockedError_ACU(
        `[SqlTableService] 检测到当前聊天存在尚未写入聊天的运行时改动（如 skipChatSave 写入），但缺少崩溃前完整运行时基底，已停止从聊天持久数据重建以防止静默丢失未落盘改动。${userActionHint}`,
        crashCause,
      );
    }
    if (record.lifecycleEpoch !== expectedLifecycleEpoch) {
      throw new SqliteWasmRecoveryBlockedError_ACU(
        `[SqlTableService] 检测到当前聊天存在尚未写入聊天的运行时改动，但崩溃前快照的实例生命周期已变化，已停止重建以防止静默丢失未落盘改动。${userActionHint}`,
        crashCause,
      );
    }
    if (expectedScope !== null) {
      if (!record.scope || !isSameSqlTableChatScope_ACU(record.scope, expectedScope)) {
        throw new SqliteWasmRecoveryBlockedError_ACU(
          `[SqlTableService] 检测到当前聊天存在尚未写入聊天的运行时改动，但崩溃前快照所属聊天作用域不匹配，已停止重建以防止静默丢失未落盘改动。${userActionHint}`,
          crashCause,
        );
      }
    }
    const currentView = this._readCanonicalView_ACU();
    if (currentView) {
      const currentFingerprint = computeTableDataContentFingerprint_ACU(currentView);
      if (currentFingerprint !== record.contentFingerprint) {
        throw new SqliteWasmRecoveryBlockedError_ACU(
          `[SqlTableService] 检测到当前聊天存在尚未写入聊天的运行时改动，且内存视图与 SqlTableService 最近健康快照不一致（存在未受控外部修改），无法可靠验证崩溃前基底，已停止重建以防止静默丢失未落盘改动。${userActionHint}`,
          crashCause,
        );
      }
    }
    return JSON.parse(JSON.stringify(record.snapshot)) as TableDataObject_ACU;
  }

  private _getPendingWasmCrashInfo_ACU(): {
    readonly cause: unknown;
    readonly generation: number;
    readonly scope: SqlTableChatScope_ACU | null;
    readonly lifecycleEpoch: number;
  } | null {
    if (this.pendingWasmCrash_ACU) return this.pendingWasmCrash_ACU;
    // 别的实例（如 detached staging）触发 wasm 崩溃会经 invalidateSharedSqliteRuntime_ACU
    // 废弃同一共用运行时上的全部 engine，此时本实例未经过自己的 catch，需从 engine 推导待恢复态。
    const engineCrash = this.engine.getLastWasmCrashInfo_ACU();
    if (!engineCrash) return null;
    return {
      cause: engineCrash.cause,
      generation: engineCrash.generation,
      scope: this.lastHealthyRuntimeState_ACU?.scope ?? this._captureChatScope_ACU(),
      lifecycleEpoch: this.lifecycleEpoch_ACU,
    };
  }

  private _markInvalidatedAfterWasmCrash_ACU(
    crash: { cause: unknown; generation: number },
    engineBefore: SqliteEngine,
  ): void {
    if (this.engine === engineBefore) {
      this._initialized = false;
      this._existingTableSet = undefined;
      this._releaseNameMapperIfShared_ACU();
      this.pendingWasmCrash_ACU = {
        cause: crash.cause,
        generation: crash.generation,
        scope: this._captureChatScope_ACU(),
        lifecycleEpoch: this.lifecycleEpoch_ACU,
      };
    }
    if (engineBefore.isReady) {
      invalidateSharedSqliteRuntime_ACU(crash.cause);
    }
  }

  hasPendingWasmCrashRecovery_ACU(): boolean {
    return !this.isReady() && this._getPendingWasmCrashInfo_ACU() !== null;
  }

  async recoverFromPendingWasmCrash_ACU(options?: SqlWasmRecoveryOptions_ACU): Promise<boolean> {
    if (this.isReady()) {
      this.pendingWasmCrash_ACU = null;
      return true;
    }
    const pending = this._getPendingWasmCrashInfo_ACU();
    if (!pending) return false;
    // 在 _resetRuntimeForLoad_ACU 替换旧 SqliteEngine 之前先持久化待恢复态，
    // 防止本次恢复在数据载入阶段失败后丢失跨实例推导出的崩溃信息。
    this.pendingWasmCrash_ACU = pending;
    this._initialized = false;
    this._existingTableSet = undefined;
    this._releaseNameMapperIfShared_ACU();
    await this.recoverFromWasmCrash_ACU(pending.cause, {
      failedGeneration: pending.generation,
      expectedChatKey: options?.expectedChatKey ?? pending.scope?.chatKey,
      expectedIsolationKey: options?.expectedIsolationKey ?? pending.scope?.isolationKey,
      expectedLifecycleEpoch: pending.lifecycleEpoch,
      fallbackData: options?.fallbackData,
    });
    return this.isReady();
  }

  private _readCanonicalView_ACU(): TableDataObject_ACU | null {
    return this.isolatedRuntime_ACU ? this.isolatedJsonView_ACU : currentJsonTableData_ACU;
  }

  private _publishCanonicalView_ACU(data: TableDataObject_ACU | null): void {
    if (this.isolatedRuntime_ACU) {
      this.isolatedJsonView_ACU = data;
      return;
    }
    _set_currentJsonTableData_ACU(data);
  }

  private _tryPublishNameMapper_ACU(data: TableDataObject_ACU | null): boolean {
    if (this.isolatedRuntime_ACU) return true;
    if (!data) return this._buildNameMapper({ mate: DEFAULT_MATE_ACU } as TableDataObject_ACU);
    return this._buildNameMapper(data);
  }

  private _releaseNameMapperIfShared_ACU(): void {
    if (this.isolatedRuntime_ACU) return;
    releaseGlobalNameMapperForOwner_ACU(this.nameMapperOwner_ACU);
  }

  isReady(): boolean {
    return this._initialized && this.engine.isReady;
  }

  /**
   * 以本实例身份按给定 canonical 快照刷新映射。
   * 外部 CRUD 与回滚路径不持有发布凭证，必须经活跃 provider 刷新，
   * 否则会出现「owner 是本实例、内容却由无所有权入口改写」的脱节。
   */
  refreshNameMapperForData_ACU(data: TableDataObject_ACU): boolean {
    return this._tryPublishNameMapper_ACU(data);
  }

  createRuntimeSnapshot(): Uint8Array | null {
    if (!this._initialized || !this.engine.isReady) return null;
    return this.engine.exportBinary();
  }

  async restoreRuntimeSnapshot(snapshot: unknown): Promise<void> {
    if (!(snapshot instanceof Uint8Array)) throw new Error('SQLite 运行时快照无效，无法恢复。');
    const expectedScope = this._captureChatScope_ACU();
    const expectedLifecycleEpoch = this.lifecycleEpoch_ACU;

    const attemptRestore = async (): Promise<void> => {
      // 失败时要撤回本实例写入的共享 canonical 视图，避免半成功状态污染其他读者。
      const previousJsonView = this._readCanonicalView_ACU();
      this._releaseNameMapperIfShared_ACU();
      await this.engine.loadFromBinary(snapshot);
      if (this._isScopeStale_ACU(expectedScope, expectedLifecycleEpoch)) {
        this.engine.dispose();
        this._initialized = false;
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'restoreRuntimeSnapshot:after_load');
      }
      this._existingTableSet = undefined;
      // 映射必须基于「刚从恢复后 engine 成功导出」的视图构建。
      // 导出失败时残留的旧 JSON 与新 engine 不同源，绝不能拿它发布映射。
      // ownView 只能取自本次真实写入的返回值：读取全局值会把其他实例在
      // loadFromBinary 等待期间发布的视图误认成本实例的写入。
      const restoredView = this._syncToJson({ rethrowWasmCrash: true });
      if (!restoredView) {
        this._initialized = false;
        throw new Error('sqlite_snapshot_restore_failed: 快照恢复后无法导出 canonical 视图。');
      }
      if (this._isScopeStale_ACU(expectedScope, expectedLifecycleEpoch)) {
        this.engine.dispose();
        this._initialized = false;
        this._revertOwnJsonView_ACU(restoredView, previousJsonView);
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'restoreRuntimeSnapshot:before_publish');
      }
        if (!this._tryPublishNameMapper_ACU(restoredView)) {
          this._initialized = false;
          this._revertOwnJsonView_ACU(restoredView, previousJsonView);
          throw new Error('name_mapper_publish_rejected: 快照恢复后未能发布中英文名映射。');
        }
        this._initialized = true;
        this.pendingWasmCrash_ACU = null;
        this._recordHealthyRuntimeSnapshot_ACU(restoredView, expectedScope, expectedLifecycleEpoch);
      };

    const engineBefore = this.engine;
    try {
      await attemptRestore();
    } catch (firstError: any) {
      if (firstError instanceof SqliteWasmRecoveryAbortedError_ACU) throw firstError;
      const crash = this._extractWasmCrash_ACU(firstError, this.engine) ?? this._extractWasmCrash_ACU(firstError, engineBefore);
      if (!crash) throw firstError;
      this._markInvalidatedAfterWasmCrash_ACU(crash, this.engine);
      logWarn_ACU(
        `[SqlTableService] restoreRuntimeSnapshot 遭遇 wasm 运行时崩溃，准备重建并重试一次 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
      );
      await recoverSharedSqliteRuntimeAfterCrash_ACU(crash.cause, crash.generation);
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'restoreRuntimeSnapshot:before_retry', crash.cause);
      try {
        await attemptRestore();
        logWarn_ACU('[SqlTableService] restoreRuntimeSnapshot 在 wasm 运行时重建后重试成功');
      } catch (retryError: any) {
        const retryCrash = this._extractWasmCrash_ACU(retryError, this.engine);
        if (retryCrash) this._markInvalidatedAfterWasmCrash_ACU(retryCrash, this.engine);
        logError_ACU(
          `[SqlTableService] restoreRuntimeSnapshot 重建后单次重试仍失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(retryError)})`,
        );
        throw retryError;
      }
    }
  }

  /**
   * 从聊天消息加载表格数据到 SQLite
   * 仅保留兼容入口：回放后委托 loadFromData() 初始化 runtime，
   * 防止聊天回放和 SQLite hydrate 拥有两套不同逻辑。
   */
  async loadFromChat(): Promise<{
    loaded: boolean;
    source: 'merged' | 'initialized' | 'empty';
    error?: string;
  }> {
    const expectedScope = this._captureChatScope_ACU();
    const expectedLifecycleEpoch = this.lifecycleEpoch_ACU;
    try {
      const mergedData = await mergeAllIndependentTables_ACU();
      if (this._isScopeStale_ACU(expectedScope, expectedLifecycleEpoch)) {
        logWarn_ACU('[SqlTableService] loadFromChat 在回放期间检测到聊天或实例已切换，已放弃载入旧聊天数据。');
        return { loaded: false, source: 'empty', error: 'chat_switched_during_load' };
      }
      return await this.loadFromData(
        mergedData as TableDataObject_ACU | null,
        mergedData ? { allowTemplateSeedOverlay: false } : undefined,
      );
    } catch (e: any) {
      const errMsg = e?.message || String(e);
      logError_ACU(`[SqlTableService] 回放聊天数据失败: ${errMsg}`);
      return { loaded: false, source: 'empty', error: `replay_failed: ${errMsg}` };
    }
  }

  /**
   * 从调用方刚刚恢复的当前聊天 JSON 快照初始化 SQLite runtime。
   * 调用方必须保证 data 与当前聊天/isolationKey 属于同一次回放；本方法绝不自行回放聊天，
   * 从而避免 legacy→V2 迁移与 SQLite 初始化重复产生副作用。
   *
   * 返回契约：`loaded` 表示数据存在性而非 readiness——
   * `loaded: false, source: 'empty', error: undefined` 是正常空 schema
   * （引擎已初始化、empty-schema mapper 已发布、`isReady() === true`）；
   * 仅当 `error` 存在时才表示加载失败，此时 runtime 被重置为 not-ready。
   */
  async loadFromData(
    data: TableDataObject_ACU | null,
    options?: { allowTemplateSeedOverlay?: boolean },
  ): Promise<{
    loaded: boolean;
    source: 'merged' | 'initialized' | 'empty';
    error?: string;
  }> {
    const expectedScope = this._captureChatScope_ACU();
    const expectedLifecycleEpoch = this.lifecycleEpoch_ACU;
    if (this.isolatedRuntime_ACU) {
      this.lastLoadedDataSnapshot_ACU = {
        data: data ? JSON.parse(JSON.stringify(data)) as TableDataObject_ACU : null,
        options: options ? { ...options } : undefined,
      };
    }

    const first = await this._loadFromDataSingleAttempt_ACU(data, options, {
      expectedScope,
      expectedLifecycleEpoch,
    });
    if (!first.wasmCrash) return first.result;

    logWarn_ACU(
      `[SqlTableService] loadFromData 遭遇 wasm 运行时崩溃，准备重建并重试一次 (reason=${formatSqliteWasmCrashReasonForLog_ACU(first.wasmCrash.cause)})`,
    );
    try {
      await recoverSharedSqliteRuntimeAfterCrash_ACU(first.wasmCrash.cause, first.wasmCrash.generation);
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'loadFromData:before_retry', first.wasmCrash.cause);
    } catch (recoveryError: any) {
      if (recoveryError instanceof SqliteWasmRecoveryAbortedError_ACU) {
        logWarn_ACU('[SqlTableService] loadFromData 重建期间检测到聊天切换，已中止载入旧聊天数据。');
        return { loaded: false, source: 'empty', error: recoveryError.message };
      }
      logError_ACU(
        `[SqlTableService] loadFromData 重建 wasm 运行时失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(recoveryError)})`,
      );
      return first.result;
    }

    const retried = await this._loadFromDataSingleAttempt_ACU(data, options, {
      expectedScope,
      expectedLifecycleEpoch,
    });
    if (!retried.result.error) {
      logWarn_ACU('[SqlTableService] loadFromData 在 wasm 运行时重建后重试成功');
    } else {
      logError_ACU(
        `[SqlTableService] loadFromData 重建后单次重试仍失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(retried.wasmCrash?.cause ?? retried.result.error)})`,
      );
    }
    return retried.result;
  }

  private async _loadFromDataSingleAttempt_ACU(
    data: TableDataObject_ACU | null,
    options?: { allowTemplateSeedOverlay?: boolean },
    guard?: { expectedScope: SqlTableChatScope_ACU | null; expectedLifecycleEpoch: number },
  ): Promise<{
    result: { loaded: boolean; source: 'merged' | 'initialized' | 'empty'; error?: string };
    wasmCrash?: { cause: unknown; generation: number };
  }> {
    const mergedData = data ? JSON.parse(JSON.stringify(data)) as TableDataObject_ACU : null;
    this._resetRuntimeForLoad_ACU();
    if (this.isolatedRuntime_ACU && !mergedData) {
      return { result: { loaded: false, source: 'empty', error: 'isolated_snapshot_required' } };
    }

    // 启动自检（fail-loud）：拼音物理名冲突必须在建表前拦截，给出可读的改名指引，
    // 而不是等到 hydrate 时被 generic catch 吞成 sqlite_hydrate_failed。
    if (mergedData) {
      try {
        assertNoPhysicalTableNameCollision_ACU(mergedData);
      } catch (e: any) {
        if (e instanceof PhysicalTableNameCollisionError_ACU) {
          this._resetRuntimeForLoad_ACU();
          logError_ACU(`[SqlTableService] ${e.message}`);
          return { result: { loaded: false, source: 'empty', error: `physical_table_name_collision: ${e.message}` } };
        }
        throw e;
      }
    }

    const engineForAttempt = this.engine;
    try {
      await engineForAttempt.init();
      if (guard && this._isScopeStale_ACU(guard.expectedScope, guard.expectedLifecycleEpoch)) {
        engineForAttempt.dispose();
        if (this.engine === engineForAttempt) this._resetRuntimeForLoad_ACU();
        logWarn_ACU('[SqlTableService] loadFromData 初始化后检测到聊天或实例已切换，已放弃载入旧聊天数据。');
        return { result: { loaded: false, source: 'empty', error: 'chat_switched_during_load' } };
      }
    } catch (e: any) {
      const wasmCrash = this._extractWasmCrash_ACU(e, engineForAttempt);
      const errMsg = wasmCrash ? formatWasmCrashErrorMessage_ACU(wasmCrash.cause, e?.message || String(e)) : (e?.message || String(e));
      this._resetRuntimeForLoad_ACU();
      if (!wasmCrash) {
        logError_ACU(`[SqlTableService] SQLite 引擎初始化失败: ${errMsg}`);
      } else {
        logError_ACU(`[SqlTableService] SQLite 引擎初始化触发 wasm 运行时崩溃: ${formatSqliteWasmCrashReasonForLog_ACU(wasmCrash.cause)}`);
      }
      return {
        result: { loaded: false, source: 'empty', error: `sqlite_engine_init_failed: ${errMsg}` },
        ...(wasmCrash ? { wasmCrash } : {}),
      };
    }

    try {
      // 区分「已有持久化表结构的空快照」与「尚未落盘的新聊天/基底模板空壳」：
      // 只要 mergedData 已包含持久化 sheet_*（且并非全部来自旧版 greeting base_state），
      // 即使所有表当前均无数据行（如空 full checkpoint 或全清空后保存），也绝不得进入
      // _buildInitialRuntimeTableData_ACU 用当前最新模板静默覆写 sourceData.ddl/content[0] 或回灌 seedRows；
      // 否则 live SQLite 结构会与聊天里已持久化的 checkpoint 分叉，触发 V2 写前探针报 has no column named。
      const sheetKeys = mergedData
        ? Object.keys(mergedData).filter(k => k.startsWith('sheet_'))
        : [];
      const hasAnySheet = sheetKeys.length > 0;
      const allSheetsFromBaseState = hasAnySheet
        && sheetKeys.every(k => Boolean((mergedData as any)[k]?._acu_from_base_state));
      const hasRealDataRows = hasAnySheet && sheetKeys.some(k => {
        const sheet = (mergedData as any)[k];
        if (!sheet?.content || !Array.isArray(sheet.content) || sheet.content.length <= 1) return false;
        if (sheet._acu_from_base_state) return false;
        return true;
      });
      const allowTemplateOverlay = options?.allowTemplateSeedOverlay === true
        || (options?.allowTemplateSeedOverlay !== false && shouldUseInitialSeedRows_ACU());
      const shouldBuildInitialFromTemplate = !this.isolatedRuntime_ACU
        && (!hasAnySheet || allSheetsFromBaseState || (!hasRealDataRows && allowTemplateOverlay));

      if (shouldBuildInitialFromTemplate) {
        const runtimeSeedSource = mergedData;
        const runtimeSeedData = this._buildInitialRuntimeTableData_ACU(runtimeSeedSource);
        if (runtimeSeedData) {
          this.syncBridge.loadFromTableData(runtimeSeedData, { strict: true, allowRuntimeDdlFallback: true });
          this._validateRuntimeSchema_ACU(runtimeSeedData);
          if (guard && this._isScopeStale_ACU(guard.expectedScope, guard.expectedLifecycleEpoch)) {
            this._resetRuntimeForLoad_ACU();
            return { result: { loaded: false, source: 'empty', error: 'chat_switched_during_load' } };
          }
          this._publishCanonicalView_ACU(runtimeSeedData);
          if (!this._tryPublishNameMapper_ACU(runtimeSeedData)) {
            throw new Error('name_mapper_publish_rejected: 未能发布当前 runtime 的中英文名映射。');
          }
          this._initialized = true;
          this._existingTableSet = undefined;
          this.pendingWasmCrash_ACU = null;
          this._recordHealthyRuntimeSnapshot_ACU(runtimeSeedData, guard?.expectedScope, guard?.expectedLifecycleEpoch);
          const hasSeedRows = Object.keys(runtimeSeedData)
            .filter(k => k.startsWith('sheet_'))
            .some(k => Array.isArray((runtimeSeedData as any)[k]?.content) && (runtimeSeedData as any)[k].content.length > 1);
          logDebug_ACU(`[SqlTableService] 初始 seedRows 已写入运行时 SQLite: hasSeedRows=${hasSeedRows}`);
          return { result: { loaded: hasSeedRows, source: hasSeedRows ? 'initialized' : 'empty' } };
        }

        // 正常空状态：无 error，loaded=false/source=empty，但 Provider 已 ready。
        if (guard && this._isScopeStale_ACU(guard.expectedScope, guard.expectedLifecycleEpoch)) {
          this._resetRuntimeForLoad_ACU();
          return { result: { loaded: false, source: 'empty', error: 'chat_switched_during_load' } };
        }
        logDebug_ACU('[SqlTableService] 没有找到表格数据，引擎已就绪，等待第一次填表时从模板建表');
        // runtime 没有任何表可映射。显式标记空 schema，避免同步读门禁把它
        // 误判成「mapper 意外丢失」并按异常反复告警。
        if (!publishGlobalNameMapperEmptySchema_ACU(this.nameMapperOwner_ACU)) {
          throw new Error('name_mapper_publish_rejected: 未能发布空 schema 标记。');
        }
        this._initialized = true;
        this._existingTableSet = undefined;
        this.pendingWasmCrash_ACU = null;
        this._recordHealthyRuntimeSnapshot_ACU(null);
        return { result: { loaded: false, source: 'empty' } };
      }

      for (const k of sheetKeys) {
        const sheet = (mergedData as any)[k];
        if (sheet && typeof sheet === 'object') {
          delete sheet._acu_from_base_state;
        }
      }
      this.syncBridge.loadFromTableData(mergedData as TableDataObject_ACU, { strict: true, allowRuntimeDdlFallback: true });
      this._validateRuntimeSchema_ACU(mergedData as TableDataObject_ACU);
      if (guard && this._isScopeStale_ACU(guard.expectedScope, guard.expectedLifecycleEpoch)) {
        this._resetRuntimeForLoad_ACU();
        return { result: { loaded: false, source: 'empty', error: 'chat_switched_during_load' } };
      }
      this._publishCanonicalView_ACU(mergedData as TableDataObject_ACU);
      if (!this._tryPublishNameMapper_ACU(mergedData as TableDataObject_ACU)) {
        throw new Error('name_mapper_publish_rejected: 未能发布当前 runtime 的中英文名映射。');
      }
      this._initialized = true;
      this._existingTableSet = undefined;
      this.pendingWasmCrash_ACU = null;
      this._recordHealthyRuntimeSnapshot_ACU(mergedData as TableDataObject_ACU, guard?.expectedScope, guard?.expectedLifecycleEpoch);
      logDebug_ACU('[SqlTableService] SQLite 数据库加载完成');
      return { result: { loaded: true, source: 'merged' } };
    } catch (e: any) {
      const wasmCrash = this._extractWasmCrash_ACU(e, engineForAttempt);
      const errMsg = wasmCrash ? formatWasmCrashErrorMessage_ACU(wasmCrash.cause, e?.message || String(e)) : (e?.message || String(e));
      this._resetRuntimeForLoad_ACU();
      if (!wasmCrash) {
        logError_ACU(`[SqlTableService] SQLite 快照加载失败: ${errMsg}`);
      } else {
        logError_ACU(`[SqlTableService] SQLite 快照加载触发 wasm 运行时崩溃: ${formatSqliteWasmCrashReasonForLog_ACU(wasmCrash.cause)}`);
      }
      return {
        result: { loaded: false, source: 'empty', error: `sqlite_hydrate_failed: ${errMsg}` },
        ...(wasmCrash ? { wasmCrash } : {}),
      };
    }
  }

  /**
   * 禁止 provider 自行把运行时数据写入聊天记录。
   * 所有写入必须通过 table-update-commit 公共提交模型完成。
   */
  async saveToChat(
    _targetSheetKeys?: string[] | null,
    _updateGroupKeys?: string[] | null,
    _trackingSheetKeys?: string[] | null,
    _options?: { source?: string; requestId?: string; batchId?: string; operations?: unknown[]; transactionContext?: unknown },
  ): Promise<{ saved: boolean; messageIndex?: number; error?: string }> {
    const message = 'SqlTableService.saveToChat is disabled; use table update commit model.';
    logError_ACU(`[SqlTableService] ${message}`);
    return { saved: false, error: message };
  }

  async replaceAllData(data: TableDataObject_ACU): Promise<ApplyEditsResult> {
    const expectedScope = this._captureChatScope_ACU();
    const expectedLifecycleEpoch = this.lifecycleEpoch_ACU;
    if (this.isolatedRuntime_ACU) {
      this.lastLoadedDataSnapshot_ACU = {
        data: data ? JSON.parse(JSON.stringify(data)) as TableDataObject_ACU : null,
      };
    }

    const attemptReplace = async (): Promise<{
      result: ApplyEditsResult;
      wasmCrash?: { cause: unknown; generation: number };
    }> => {
      // 替换失败不得把本实例数据永久留在共享 canonical 视图里。
      const previousJsonView = this._readCanonicalView_ACU();
      let ownJsonView: TableDataObject_ACU | null = null;
      const nextEngine = new SqliteEngine();
      const nextSyncBridge = new SyncBridge(nextEngine);
      try {
        const cloned = JSON.parse(JSON.stringify(data || {})) as TableDataObject_ACU;
        this._releaseNameMapperIfShared_ACU();
        this.engine.dispose();
        this.engine = nextEngine;
        this.syncBridge = nextSyncBridge;
        await nextEngine.init();
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'replaceAllData:after_init');
        nextSyncBridge.loadFromTableData(cloned, { strict: true });
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'replaceAllData:before_publish');
        this._publishCanonicalView_ACU(cloned);
        ownJsonView = cloned;
        if (!this._tryPublishNameMapper_ACU(cloned)) {
          throw new Error('name_mapper_publish_rejected: 未能发布替换后 runtime 的中英文名映射。');
        }
        this._initialized = true;
        this._existingTableSet = undefined;
        this.pendingWasmCrash_ACU = null;
        this._recordHealthyRuntimeSnapshot_ACU(cloned, expectedScope, expectedLifecycleEpoch);
        const modifiedKeys = Object.keys(cloned).filter(key => key.startsWith('sheet_'));
        logDebug_ACU(`[SqlTableService] 运行时全量替换完成: tables=${modifiedKeys.length}`);
        return { result: { success: true, modifiedKeys, appliedEdits: modifiedKeys.length } };
      } catch (e: any) {
        const wasmCrash = e instanceof SqliteWasmRecoveryAbortedError_ACU
          ? null
          : this._extractWasmCrash_ACU(e, nextEngine);
        const message = wasmCrash ? formatWasmCrashErrorMessage_ACU(wasmCrash.cause, e?.message || String(e)) : (e?.message || String(e));
        // 替换失败后本实例没有可信 runtime；不得保留旧的 initialized 标志冒充可用。
        this._initialized = false;
        this._existingTableSet = undefined;
        this._revertOwnJsonView_ACU(ownJsonView, previousJsonView);
        this._releaseNameMapperIfShared_ACU();
        if (this.engine !== nextEngine) nextEngine.dispose();
        if (!wasmCrash) {
          logError_ACU(`[SqlTableService] 运行时全量替换失败: ${message}`);
        } else {
          logError_ACU(`[SqlTableService] 运行时全量替换触发 wasm 运行时崩溃: ${formatSqliteWasmCrashReasonForLog_ACU(wasmCrash.cause)}`);
        }
        return {
          result: { success: false, modifiedKeys: [], appliedEdits: 0, error: message },
          ...(wasmCrash ? { wasmCrash } : {}),
        };
      }
    };

    const first = await attemptReplace();
    if (!first.wasmCrash) return first.result;

    logWarn_ACU(
      `[SqlTableService] replaceAllData 遭遇 wasm 运行时崩溃，准备重建并重试一次 (reason=${formatSqliteWasmCrashReasonForLog_ACU(first.wasmCrash.cause)})`,
    );
    try {
      await recoverSharedSqliteRuntimeAfterCrash_ACU(first.wasmCrash.cause, first.wasmCrash.generation);
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'replaceAllData:before_retry', first.wasmCrash.cause);
    } catch (recoveryError: any) {
      if (recoveryError instanceof SqliteWasmRecoveryAbortedError_ACU) {
        logWarn_ACU('[SqlTableService] replaceAllData 重建期间检测到聊天切换，已中止替换。');
        return { success: false, modifiedKeys: [], appliedEdits: 0, error: recoveryError.message };
      }
      logError_ACU(
        `[SqlTableService] replaceAllData 重建 wasm 运行时失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(recoveryError)})`,
      );
      return first.result;
    }

    const retried = await attemptReplace();
    if (retried.result.success) {
      logWarn_ACU('[SqlTableService] replaceAllData 在 wasm 运行时重建后重试成功');
    } else {
      logError_ACU(
        `[SqlTableService] replaceAllData 重建后单次重试仍失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(retried.wasmCrash?.cause ?? retried.result.error)})`,
      );
    }
    return retried.result;
  }

  syncSheetRowsFromData_ACU(data: TableDataObject_ACU, sheetKeys: readonly string[]): TableDataObject_ACU {
    this._ensureInitialized();
    const engineBefore = this.engine;
    const uniqueKeys = [...new Set((sheetKeys || []).filter(key => typeof key === 'string' && key.startsWith('sheet_')))];
    const entries: Array<{ sheetKey: string; sheet: Sheet_ACU }> = [];
    for (const sheetKey of uniqueKeys) {
      const sheet = (data as any)?.[sheetKey] as Sheet_ACU | undefined;
      if (sheet && Array.isArray(sheet.content)) {
        entries.push({ sheetKey, sheet });
      }
    }
    try {
      if (entries.length === 0) {
        return this._exportCurrentDataStrict();
      }
      const before = this.getSqlWriteBase_ACU(this._readCanonicalView_ACU());
      this.syncBridge.replaceSheetsRowsInPlace(entries);
      // 只同步这几张表的行。SELECT * 的物理列序、主键排序和数值转换不能覆盖聊天显示基底。
      const display = { ...this.getSqlWriteBase_ACU(data) };
      for (const { sheetKey, sheet } of entries) display[sheetKey] = sheet;
      this._publishCanonicalView_ACU(display);
      this.onSqlWritePublished_ACU?.(before);
      this._recordHealthyRuntimeSnapshot_ACU(display);
      return display;
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
      throw e;
    }
  }

  clearRuntimeData(): void {
    this.lifecycleEpoch_ACU += 1;
    this.activeWasmRecovery_ACU = null;
    this.lastLoadedDataSnapshot_ACU = null;
    this.lastHealthyRuntimeState_ACU = null;
    this.pendingWasmCrash_ACU = null;
    this.engine.dispose();
    this.engine = new SqliteEngine();
    this.syncBridge = new SyncBridge(this.engine);
    this._initialized = false;
    this._existingTableSet = undefined;
    this._publishCanonicalView_ACU(null);
    this._releaseNameMapperIfShared_ACU();
  }

  /**
   * 获取当前运行时的完整表格数据
   * 从 SQLite 导出最新状态，同步更新 JSON 视图后返回
   */
  getCurrentData(): TableDataObject_ACU | null {
    if (!this._initialized || !this.engine.isReady) {
      return this._readCanonicalView_ACU();
    }

    const engineBefore = this.engine;
    try {
      const mate = (this._readCanonicalView_ACU()?.mate as Mate_ACU) || { type: 'acu', version: 1, updateConfigUiSentinel: 0, globalInjectionConfig: { readableEntryPlacement: { position: '', depth: 0, order: 0 }, wrapperPlacement: { position: '', depth: 0, order: 0 } } };
      const exportedData = this.syncBridge.exportToTableData(mate);
      this._publishCanonicalView_ACU(exportedData);
      return exportedData;
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) {
        this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
        logError_ACU(
          `[SqlTableService] getCurrentData 遭遇 wasm 运行时崩溃，已标记运行时失效 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
        );
      } else {
        logError_ACU(`[SqlTableService] getCurrentData 失败: ${e?.message}`);
      }
      return this._readCanonicalView_ACU();
    }
  }

  /**
   * 崩溃后废弃旧运行时、重建共用 sql.js 运行时，并从聊天持久数据（或隔离基线快照）重建本实例。
   * - 并发调用针对同一崩溃世代与聊天作用域只重建一次；
   * - 重建任意异步边界检测到聊天切换或实例销毁时立即中止，绝不把旧聊天数据载入新聊天。
   */
  async recoverFromWasmCrash_ACU(
    crashError: unknown,
    options?: {
      failedGeneration?: number;
      expectedChatKey?: string;
      expectedIsolationKey?: string;
      expectedLifecycleEpoch?: number;
      fallbackData?: TableDataObject_ACU | null;
    },
  ): Promise<void> {
    const engineCrash = this.engine.getLastWasmCrashInfo_ACU();
    const cause = extractSqliteWasmCrashCause_ACU(crashError) ?? engineCrash?.cause ?? crashError;
    const failedGeneration = options?.failedGeneration
      ?? engineCrash?.generation
      ?? this.engine.getRuntimeGeneration_ACU();
    const expectedScope = this._captureChatScope_ACU(options);
    const expectedLifecycleEpoch = options?.expectedLifecycleEpoch ?? this.lifecycleEpoch_ACU;

    this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:start', cause);

    // 统一在开始恢复前持久化待恢复态：即便随后 _resetRuntimeForLoad_ACU 替换了旧 engine
    // 且本次数据载入失败，下一次操作仍能识别待恢复态，直到恢复成功才清空。
    if (!this.pendingWasmCrash_ACU) {
      this.pendingWasmCrash_ACU = {
        cause,
        generation: failedGeneration,
        scope: expectedScope,
        lifecycleEpoch: expectedLifecycleEpoch,
      };
    }

    // 若并发操作已完成同代重建且聊天未切换，直接复用结果，不再二次重建。
    if (
      this.isReady()
      && failedGeneration > 0
      && this.engine.getRuntimeGeneration_ACU() > failedGeneration
    ) {
      this.pendingWasmCrash_ACU = null;
      return;
    }

    if (
      this.activeWasmRecovery_ACU
      && this.activeWasmRecovery_ACU.lifecycleEpoch === expectedLifecycleEpoch
      && this.activeWasmRecovery_ACU.failedGeneration >= failedGeneration
      && (
        (expectedScope === null && this.activeWasmRecovery_ACU.scope === null)
        || (expectedScope !== null && this.activeWasmRecovery_ACU.scope !== null
          && isSameSqlTableChatScope_ACU(expectedScope, this.activeWasmRecovery_ACU.scope))
      )
    ) {
      logDebug_ACU(
        `[SqlTableService] 合并同实例并发 wasm 恢复重建请求 (failedGeneration=${this.activeWasmRecovery_ACU.failedGeneration})`,
      );
      await this.activeWasmRecovery_ACU.promise;
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_join', cause);
      return;
    }

    const recoveryPromise = (async () => {
      const rebuiltGeneration = await recoverSharedSqliteRuntimeAfterCrash_ACU(cause, failedGeneration);
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_runtime_rebuild', cause);

      if (this.isolatedRuntime_ACU) {
        const baselineData = options?.fallbackData !== undefined
          ? options.fallbackData
          : (this.lastLoadedDataSnapshot_ACU?.data ?? this._readCanonicalView_ACU());
        const baselineOptions = this.lastLoadedDataSnapshot_ACU?.options;
        const hydrated = await this._loadFromDataSingleAttempt_ACU(baselineData, baselineOptions, {
          expectedScope,
          expectedLifecycleEpoch,
        });
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_isolated_hydrate', cause);
        if (hydrated.result.error || !this.isReady()) {
          throw new Error(hydrated.result.error || 'wasm 运行时重建后隔离 SQLite 实例未就绪。');
        }
        this.pendingWasmCrash_ACU = null;
        logWarn_ACU(
          `[SqlTableService] 隔离 SQLite 实例已完成 wasm 崩溃重建 (generation=${rebuiltGeneration})`,
        );
        return;
      }

      // 若共享实例存在尚未写入聊天的运行时改动（如 skipChatSave 写入），
      // 严禁直接用聊天持久数据覆盖它们：验证通过则用崩溃前受控健康快照完整带回，
      // 无法可靠验证则抛出 SqliteWasmRecoveryBlockedError_ACU 停止重建并说明原因。
      const hasUnpersistedRuntimeEdits = expectedScope !== null && hasRuntimeOnlyPendingSheets_ACU({
        chatKey: expectedScope.chatKey,
        isolationKey: expectedScope.isolationKey,
      });
      if (hasUnpersistedRuntimeEdits) {
        const verifiedBaseline = this._resolveVerifiedUnpersistedBaseline_ACU(
          expectedScope,
          expectedLifecycleEpoch,
          cause,
        );
        const hydrated = await this._loadFromDataSingleAttempt_ACU(
          verifiedBaseline,
          { allowTemplateSeedOverlay: false },
          { expectedScope, expectedLifecycleEpoch },
        );
        this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_unpersisted_hydrate', cause);
        if (hydrated.result.error || !this.isReady()) {
          throw new SqliteWasmRecoveryBlockedError_ACU(
            `[SqlTableService] 存在尚未写入聊天的运行时改动，且从崩溃前运行时快照重建失败（${hydrated.result.error || 'runtime_not_ready'}），已停止回退聊天持久数据以防止静默丢失未落盘改动。请稍后重试当前操作；若仍失败，请刷新页面从聊天持久数据重新载入（未写入聊天的临时改动需重新执行）。`,
            cause,
          );
        }
        this.pendingWasmCrash_ACU = null;
        logWarn_ACU(
          `[SqlTableService] 已从崩溃前健康运行时快照完成 wasm 崩溃重建并保留未落盘改动 (generation=${rebuiltGeneration})`,
        );
        return;
      }

      // 无未落盘改动时，共享实例从聊天持久数据回放重建：已写入聊天的批次已在回放快照中，绝不重放。
      const mergedData = await mergeAllIndependentTables_ACU();
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_chat_replay', cause);
      const hydrated = await this._loadFromDataSingleAttempt_ACU(
        mergedData as TableDataObject_ACU | null,
        mergedData ? { allowTemplateSeedOverlay: false } : undefined,
        { expectedScope, expectedLifecycleEpoch },
      );
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, 'recoverFromWasmCrash:after_chat_hydrate', cause);
      if (hydrated.result.error || !this.isReady()) {
        throw new Error(hydrated.result.error || 'wasm 运行时重建后聊天持久数据重载未就绪。');
      }
      this.pendingWasmCrash_ACU = null;
      logWarn_ACU(
        `[SqlTableService] 已从聊天持久数据完成 wasm 崩溃重建 (generation=${rebuiltGeneration}, source=${hydrated.result.source})`,
      );
    })();

    this.activeWasmRecovery_ACU = {
      failedGeneration,
      lifecycleEpoch: expectedLifecycleEpoch,
      scope: expectedScope,
      promise: recoveryPromise,
    };
    try {
      await recoveryPromise;
    } finally {
      if (this.activeWasmRecovery_ACU?.promise === recoveryPromise) {
        this.activeWasmRecovery_ACU = null;
      }
    }
  }

  /**
   * 异步操作级 wasm 崩溃恢复与单次重试边界：
   * - 仅当捕获到 wasm 运行时崩溃（含穿透 runBatch 等包装的 cause，或并发同代已触发崩溃恢复）时重建；
   * - 普通 SQL 错误、约束错误、行列越界（含 RangeError）直接透传，不触发重建；
   * - 每次操作最多重建并重试一次；仍失败则停止循环并抛出原因；
   * - 重建期间切换聊天立即中止，绝不把旧聊天数据载入或写入新聊天。
   */
  async runWithWasmCrashRecovery_ACU<T>(
    operationName: string,
    operation: () => T | Promise<T>,
    options?: {
      expectedChatKey?: string;
      expectedIsolationKey?: string;
      fallbackData?: TableDataObject_ACU | null;
    },
  ): Promise<T> {
    const expectedScope = this._captureChatScope_ACU(options);
    const expectedLifecycleEpoch = this.lifecycleEpoch_ACU;

    // 并发操作进入时若同实例同聊天已处于 wasm 崩溃重建在途，直接汇合该次单飞重建后执行操作。
    if (
      this.activeWasmRecovery_ACU
      && this.activeWasmRecovery_ACU.lifecycleEpoch === expectedLifecycleEpoch
      && (
        (expectedScope === null && this.activeWasmRecovery_ACU.scope === null)
        || (expectedScope !== null && this.activeWasmRecovery_ACU.scope !== null
          && isSameSqlTableChatScope_ACU(expectedScope, this.activeWasmRecovery_ACU.scope))
      )
    ) {
      await this.activeWasmRecovery_ACU.promise;
      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, `${operationName}:after_joined_recovery`);
      return await operation();
    }

    const engineBefore = this.engine;
    try {
      return await operation();
    } catch (firstError: any) {
      if (firstError instanceof SqliteWasmRecoveryAbortedError_ACU) throw firstError;
      const pendingCrash = !this.isReady() ? this._getPendingWasmCrashInfo_ACU() : null;
      const crash = this._extractWasmCrash_ACU(firstError, engineBefore)
        ?? (pendingCrash ? { cause: pendingCrash.cause, generation: pendingCrash.generation } : null);
      if (!crash) {
        throw firstError;
      }

      this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
      logWarn_ACU(
        `[SqlTableService] ${operationName} 遭遇 wasm 运行时崩溃，准备重建并重试一次 (generation=${crash.generation}, reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
      );

      try {
        await this.recoverFromWasmCrash_ACU(crash.cause, {
          failedGeneration: crash.generation,
          expectedChatKey: expectedScope?.chatKey,
          expectedIsolationKey: expectedScope?.isolationKey,
          expectedLifecycleEpoch,
          fallbackData: options?.fallbackData,
        });
      } catch (recoveryError: any) {
        if (recoveryError instanceof SqliteWasmRecoveryAbortedError_ACU) {
          logWarn_ACU(`[SqlTableService] ${operationName} 在 wasm 重建期间检测到聊天切换，已中止重试。`);
          throw recoveryError;
        }
        if (recoveryError instanceof SqliteWasmRecoveryBlockedError_ACU) {
          logError_ACU(`[SqlTableService] ${operationName} 因存在未落盘运行时改动且基底不可验证，已阻止重建并停止重试。`);
          throw recoveryError;
        }
        logError_ACU(
          `[SqlTableService] ${operationName} 的 wasm 崩溃重建失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(recoveryError)})`,
        );
        throw firstError;
      }

      this._assertScopeStillCurrent_ACU(expectedScope, expectedLifecycleEpoch, `${operationName}:before_retry`, crash.cause);

      const retryEngineBefore = this.engine;
      try {
        const result = await operation();
        logWarn_ACU(`[SqlTableService] ${operationName} 在 wasm 运行时重建后单次重试成功`);
        return result;
      } catch (retryError: any) {
        const retryCrash = this._extractWasmCrash_ACU(retryError, retryEngineBefore);
        if (retryCrash) {
          this._markInvalidatedAfterWasmCrash_ACU(retryCrash, retryEngineBefore);
        }
        logError_ACU(
          `[SqlTableService] ${operationName} 重建后单次重试仍失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(retryCrash?.cause ?? retryError)})`,
        );
        throw retryError;
      }
    }
  }

  /** 带 wasm 崩溃重建与单次重试的 applyEditsWithSystemRowIds 异步入口（位于落盘聊天前，重试安全且不重放已写批次）。 */
  async applyEditsWithSystemRowIdsRecoverable_ACU(
    sqlTexts: string[],
    updateMode?: string,
    scope?: SqlTableApplyScope_ACU,
    recoveryOptions?: SqlWasmRecoveryOptions_ACU,
    validateChanges?: (operations: TableMutationOperationV2_ACU[]) => void,
    original?: TableDataObject_ACU,
  ): Promise<ApplyEditsWithRowIdMaterializationResult_ACU> {
    return this.runWithWasmCrashRecovery_ACU(
      'applyEditsWithSystemRowIds',
      () => this.applyEditsWithSystemRowIds(sqlTexts, updateMode, scope, validateChanges, original),
      recoveryOptions,
    );
  }

  /** 带 wasm 崩溃重建与单次重试的 applyEditsBatch 异步入口（含原子导出最新 tableData）。 */
  async applyEditsBatchRecoverable_ACU(
    sqlTexts: string[],
    updateMode?: string,
    paramsList?: (string | number | null)[][],
    recoveryOptions?: SqlWasmRecoveryOptions_ACU,
  ): Promise<ApplyEditsResult> {
    return this.runWithWasmCrashRecovery_ACU(
      'applyEditsBatch',
      () => this.applyEditsBatch(sqlTexts, updateMode, paramsList),
      recoveryOptions,
    );
  }

  /** 带 wasm 崩溃重建与单次重试的 executeQuery 异步入口。 */
  async executeQueryRecoverable_ACU(
    sql: string,
    params?: (string | number | null)[],
    options?: SqlQueryExecutionOptions_ACU,
    recoveryOptions?: SqlWasmRecoveryOptions_ACU,
  ): Promise<SqlQueryResult> {
    return this.runWithWasmCrashRecovery_ACU(
      'executeQuery',
      () => this.executeQuery(sql, params, options),
      recoveryOptions,
    );
  }

  /** 带 wasm 崩溃重建与单次重试的 executeMutation 异步入口（含原子导出最新 tableData）。 */
  async executeMutationRecoverable_ACU(
    sql: string,
    params?: (string | number | null)[],
    recoveryOptions?: SqlWasmRecoveryOptions_ACU,
  ): Promise<SqlMutationResult> {
    return this.runWithWasmCrashRecovery_ACU(
      'executeMutation',
      () => this._executeMutationCore_ACU(sql, params),
      recoveryOptions,
    );
  }

  /**
   * 应用 AI 返回的 SQL 编辑指令
   * 1. 拆分多条 SQL 语句
   * 2. 事务包裹执行（runBatch）
   * 3. 同步到 JSON 视图
   * 4. 返回结果
   *
   * 失败时抛出包含详细报错的 Error，供上层重试循环捕获
   */
  applyEdits(sqlStatements: string, _updateMode?: string): ApplyEditsResult {
    return this.applyEditsBatch([sqlStatements], _updateMode);
  }

  applyEditsBatch(sqlTexts: string[], _updateMode?: string, paramsList?: (string | number | null)[][]): ApplyEditsResult {
    this._ensureInitialized();
    const engineBefore = this.engine;
    try {
      const userStatements: string[] = [];
      const userParams: ((string | number | null)[] | undefined)[] = [];
      (Array.isArray(sqlTexts) ? sqlTexts : []).forEach((sqlText, index) => {
        const runtimeStatements = normalizeSqlStatementsForRuntimeLog_ACU(sqlText);
        runtimeStatements.forEach(statement => {
          userStatements.push(statement);
          userParams.push(runtimeStatements.length === 1 ? paramsList?.[index] : undefined);
        });
      });
      const changes = this.runExternalSql_ACU(userStatements, userParams);
      return { success: true, appliedEdits: userStatements.length, ...changes };
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) {
        this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
        logError_ACU(
          `[SqlTableService] SQL 批量执行触发 wasm 运行时崩溃 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
        );
      } else {
        const errMsg = e?.message || String(e);
        logError_ACU(`[SqlTableService] SQL 批量执行失败: ${errMsg}`);
      }
      throw e;
    }
  }

  applyEditsWithSystemRowIds(
    sqlTexts: string[],
    _updateMode?: string,
    scope?: SqlTableApplyScope_ACU,
    validateChanges?: (operations: TableMutationOperationV2_ACU[]) => void,
    original?: TableDataObject_ACU,
  ): ApplyEditsWithRowIdMaterializationResult_ACU {
    this._ensureInitialized();
    const engineBefore = this.engine;
    try {
      this._ensureTablesFromTemplate(scope);

      const normalizedGroups = (Array.isArray(sqlTexts) ? sqlTexts : []).map(sqlText => {
        const normalizedStatements = normalizeSqlStatementsForRuntimeLog_ACU(sqlText);
        return rebindSqlMutationIdentifiers_ACU(
          normalizedStatements,
          (scope?.runtimeData || this._readCanonicalView_ACU() || { mate: DEFAULT_MATE_ACU }) as TableDataObject_ACU,
          scope?.templateData,
          { requireKnownTables: Boolean(scope?.templateData), requireKnownInsertColumns: true },
        );
      });
      const userStatements = normalizedGroups.flat();
      if (userStatements.length === 0) {
        return {
          success: true,
          modifiedKeys: [],
          appliedEdits: 0,
          operations: [],
          materializedSqlTexts: normalizedGroups.map(() => ''),
          tableData: this._exportCurrentDataStrict(),
        };
      }

      // [阶段 E] AI 写路径不再 reseed（seed 已在 loadFromData 建表时物化）。
      // 预留 Map 用于防止早批次 AI INSERT 与较晚楼层已有行（如手动新增行）分配到相同 row_id。
      const runtimeData = exportSqlWriteSnapshot_ACU(this);
      const reseedPlan: { inserts: string[]; rowIdsByTable: Map<string, Set<string>> } = {
        inserts: [],
        rowIdsByTable: buildAdditionalRowIdReservationsFromSqlScope_ACU(scope, runtimeData),
      };
      let materializedStatements: string[];
      try {
        materializedStatements = materializeSystemRowIdsForSqlInserts_ACU(
          userStatements,
          runtimeData,
          reseedPlan.rowIdsByTable,
          // INSERT…SELECT/WITH 先执行后物化：SELECT 在当前 live 引擎（本批 mutation
          // 执行前的快照）上预执行，物化文本即回放事实来源。
          { selectQueryRunner: (sql: string) => this.engine.query(sql) },
        );
      } catch (error: any) {
        throw new SqlRowIdMaterializationError_ACU(error?.message || String(error), error);
      }

      const materializedSqlTexts: string[] = [];
      let cursor = 0;
      for (const group of normalizedGroups) {
        // 空串 = INSERT SELECT 结果为空被物化成无操作，不进日志文本。
        materializedSqlTexts.push(materializedStatements.slice(cursor, cursor + group.length).filter(Boolean).join(';\n'));
        cursor += group.length;
      }

      const statements = [...reseedPlan.inserts, ...materializedStatements.filter(Boolean)];
      const { tableData, operations, modifiedKeys } = this.runSqlWrite_ACU(
        statements, 'system', undefined, runtimeData, validateChanges, original,
      );
      return {
        success: true,
        modifiedKeys,
        operations,
        appliedEdits: materializedStatements.length,
        materializedSqlTexts,
        tableData,
      };
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) {
        this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
        logError_ACU(
          `[SqlTableService] 系统 row_id 批量执行触发 wasm 运行时崩溃 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
        );
      } else {
        logError_ACU(`[SqlTableService] 系统 row_id 批量执行失败: ${e?.message || String(e)}`);
      }
      throw e;
    }
  }

  /**
   * 执行 SQL 查询（SELECT）
   *
   * 注意：不触发 _ensureTablesFromTemplate()。
   * 新开卡场景下表尚未创建，查询会抛出 "no such table" 错误——这是预期行为。
   * 建表只在写操作（applyEdits/executeMutation）时触发，确保用户有机会在首次填表前修改表结构。
   */
  executeQuery(
    sql: string,
    params?: (string | number | null)[],
    options?: SqlQueryExecutionOptions_ACU,
  ): SqlQueryResult {
    this._ensureInitialized();
    const engineBefore = this.engine;
    try {
      const result = this.engine.query(sql, params, options);
      return {
        columns: result.columns,
        values: result.values,
        rowCount: result.values.length,
      };
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
      throw e;
    }
  }

  /**
   * 执行 SQL 变更语句（INSERT/UPDATE/DELETE）
   * 执行后自动同步到 JSON 视图
   */
  executeMutation(sql: string, params?: (string | number | null)[]): SqlMutationResult {
    const { changes, errors } = this._executeMutationCore_ACU(sql, params);
    return { changes, errors };
  }

  private _executeMutationCore_ACU(sql: string, params?: (string | number | null)[]): SqlMutationResult {
    this._ensureInitialized();
    const engineBefore = this.engine;
    try {
      const statements = normalizeSqlStatementsForRuntimeLog_ACU(sql);
      if (params?.length && statements.length !== 1) throw new Error('参数化 SQL 仅支持单条语句。');
      const { totalChanges, tableData, operations } = this.runExternalSql_ACU(statements, [params]);
      return { changes: totalChanges, errors: [], tableData, operations };
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) {
        this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
        logError_ACU(
          `[SqlTableService] executeMutation 触发 wasm 运行时崩溃 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
        );
        throw e;
      }
      return {
        changes: 0, errors: [e?.message || String(e)],
      };
    }
  }

  /**
   * 销毁数据库实例，释放内存
   */
  dispose(): void {
    this.lifecycleEpoch_ACU += 1;
    this.activeWasmRecovery_ACU = null;
    this.lastLoadedDataSnapshot_ACU = null;
    this.lastHealthyRuntimeState_ACU = null;
    this.pendingWasmCrash_ACU = null;
    this.engine.dispose();
    // 本实例可能已被更新的 runtime 置换。只释放自己发布的映射，
    // 否则会把新 runtime 刚发布的 schema 映射清成 unbound。
    this._releaseNameMapperIfShared_ACU();
    this._initialized = false;
    this._existingTableSet = undefined;
    logDebug_ACU('[SqlTableService] SQLite 引擎已销毁');
  }

  // ═══════════════════════════════════════════════════════════════
  // 内部方法
  // ═══════════════════════════════════════════════════════════════

  /**
   * 撤回本实例写入共享 canonical 视图的内容。
   *
   * 只有当共享视图仍是本实例写入的那一份时才回退：等待期间其他实例可能已经
   * 合法发布了新视图，无条件写回旧值会把它们的更新覆盖掉。
   */
  private _revertOwnJsonView_ACU(
    ownView: TableDataObject_ACU | null,
    previousView: TableDataObject_ACU | null,
  ): void {
    if (!ownView || this._readCanonicalView_ACU() !== ownView) return;
    this._publishCanonicalView_ACU(previousView);
  }


  /** 重置本实例的 SQLite runtime；不触碰调用方持有的 canonical JSON 快照。 */
  private _resetRuntimeForLoad_ACU(): void {
    // 新 runtime 在成功 hydrate 前没有可证明匹配的 schema；保留旧 mapper
    // 会让并发/重载后的外部 CRUD 把展示列解析到上一份 SQLite schema。
    // 只撤销本实例发布的映射：其他实例的映射由其自身生命周期负责。
    this._releaseNameMapperIfShared_ACU();
    this.engine.dispose();
    this.engine = new SqliteEngine();
    this.syncBridge = new SyncBridge(this.engine);
    this._initialized = false;
    this._existingTableSet = undefined;
  }

  private _buildInitialRuntimeTableData_ACU(sourceData: TableDataObject_ACU | null): TableDataObject_ACU | null {
    const shouldIncludeSeedRows = shouldUseInitialSeedRows_ACU();
    const templateData = this._resolveCurrentChatTemplate(!shouldIncludeSeedRows);
    const baseData = sourceData
      ? JSON.parse(JSON.stringify(sourceData)) as TableDataObject_ACU
      : templateData;
    if (!baseData || typeof baseData !== 'object') return null;

    if (templateData && typeof templateData === 'object') {
      for (const key of Object.keys(templateData).filter(k => k.startsWith('sheet_'))) {
        const templateSheet = (templateData as any)[key];
        if (!templateSheet || typeof templateSheet !== 'object') continue;
        // 非首列空业务表头的模板表在 SQL 活动路径中休眠跳过：不复制进初始运行时数据，
        // 避免建表/校验阶段对坏表头触发 fallback DDL 报错；既有同 key 运行时数据保留。
        if (!isSqlActiveTemplateSheet_ACU(templateSheet)) continue;
        const targetSheet = (baseData as any)[key];
        if (!targetSheet || typeof targetSheet !== 'object') continue;
        if (templateSheet.uid) targetSheet.uid = templateSheet.uid;
        if (templateSheet.name) targetSheet.name = templateSheet.name;
        if (templateSheet.sourceData && typeof templateSheet.sourceData === 'object') targetSheet.sourceData = JSON.parse(JSON.stringify(templateSheet.sourceData));
        if (templateSheet.updateConfig && typeof templateSheet.updateConfig === 'object') targetSheet.updateConfig = JSON.parse(JSON.stringify(templateSheet.updateConfig));
        if (templateSheet.exportConfig && typeof templateSheet.exportConfig === 'object') targetSheet.exportConfig = JSON.parse(JSON.stringify(templateSheet.exportConfig));
        if (templateSheet.orderNo !== undefined) targetSheet.orderNo = templateSheet.orderNo;
        if (Array.isArray(templateSheet.content?.[0])) {
          if (!Array.isArray(targetSheet.content)) targetSheet.content = [];
          targetSheet.content[0] = JSON.parse(JSON.stringify(templateSheet.content[0]));
        }
      }
    }

    let hasSheet = false;
    for (const key of Object.keys(baseData).filter(k => k.startsWith('sheet_'))) {
      const sheet = (baseData as any)[key];
      if (!sheet || typeof sheet !== 'object') continue;
      // 初始运行时数据同样不携带休眠表：坏表头表不进入 runtimeData，
      // 既不会被 _validateRuntimeSchema_ACU 校验，也不会在 _buildNameMapper 引爆。
      if (!isSqlActiveTemplateSheet_ACU(sheet)) continue;
      hasSheet = true;
      delete sheet._acu_from_base_state;

      const headerRow = Array.isArray(sheet.content?.[0]) ? sheet.content[0] : ['row_id'];
      if (!Array.isArray(sheet.content) || sheet.content.length <= 1) {
        const seedRows = getEffectiveSeedRowsForSheet_ACU(key, { allowTemplateFallback: true });
        // [阶段 E] seed 物化前唯一键预检：从 DDL 提取业务 UNIQUE 组，剔除与
        // 既有数据（baseData 已携带的行）重复的 seedRows，避免建表时双写同一业务键。
        // 不允许依赖 SQLite 失败后再由 AI 猜测。
        let materializedSeedRows = Array.isArray(seedRows) ? seedRows : [];
        const existingContent = Array.isArray(sheet.content) ? sheet.content : [];
        const existingDataRows = existingContent.length > 1 ? existingContent.slice(1) : [];
        const ddl = String(sheet?.sourceData?.ddl || '');
        const businessKeyGroups = ddl ? extractBusinessKeyColumns_ACU(ddl) : [];
        if (businessKeyGroups.length > 0 && existingDataRows.length > 0) {
          const headerIndex = new Map<string, number>();
          headerRow.forEach((cell: unknown, index: number) => {
            const name = String(cell ?? '').trim().toLowerCase();
            if (name && !headerIndex.has(name)) headerIndex.set(name, index);
          });
          const rowKey = (row: unknown[], group: string[]): string | null => {
            if (!Array.isArray(row)) return null;
            const parts: string[] = [];
            for (const col of group) {
              const idx = headerIndex.get(col.toLowerCase());
              if (idx === undefined || idx >= row.length) return null;
              parts.push(String(row[idx] ?? ''));
            }
            return parts.join('\u0001');
          };
          const existingKeySet = new Set<string>();
          for (const row of existingDataRows) {
            for (const group of businessKeyGroups) {
              const key = rowKey(row, group);
              if (key !== null) existingKeySet.add(key);
            }
          }
          if (existingKeySet.size > 0) {
            const unique = materializedSeedRows.filter((row: unknown[]) => {
              for (const group of businessKeyGroups) {
                const key = rowKey(row, group);
                if (key !== null && existingKeySet.has(key)) return false;
              }
              return true;
            });
            if (unique.length !== materializedSeedRows.length) {
              logWarn_ACU(`[SqlTableService] 表 ${key} (${sheet.name}) seed 物化预检剔除 ${materializedSeedRows.length - unique.length} 行与既有数据重复的 UNIQUE 业务键行`);
            }
            materializedSeedRows = unique;
          }
        }
        sheet.content = [headerRow, ...materializedSeedRows];
      }
      sheet.content = ensureStableRowIdsForSheetContent_ACU(sheet.content);
    }

    if (hasSheet) {
      const existingMate = (baseData.mate && typeof baseData.mate === 'object' ? baseData.mate : {}) as Partial<Mate_ACU>;
      if (!existingMate.sqliteTextHydrationMode) {
        baseData.mate = {
          ...DEFAULT_MATE_ACU,
          ...existingMate,
          sqliteTextHydrationMode: 'preserve_text',
        } as Mate_ACU;
      }
      return baseData;
    }
    return null;
  }


  getSqlDisplayData_ACU(): TableDataObject_ACU | null {
    return this.getSqlWriteBase_ACU(this._readCanonicalView_ACU());
  }

  private getSqlWriteBase_ACU<T extends TableDataObject_ACU | null>(original: T): TableDataObject_ACU | T {
    // getCurrentData 会把排序、数值格式已归一的物理视图发布到 canonical，不能用它覆盖聊天行序。
    const record = this.lastHealthyRuntimeState_ACU;
    return record?.scope && record.lifecycleEpoch === this.lifecycleEpoch_ACU
      && isSameSqlTableChatScope_ACU(record.scope, captureCurrentSqlTableChatScope_ACU())
      ? record.snapshot : original;
  }

  private runExternalSql_ACU(statements: string[], params: ((string | number | null)[] | undefined)[]) {
    const ddl = inspectExternalSql_ACU(statements);
    // 显式结构语句以真实库为准，不允许模板在事务外预先创建同名表。
    if (!ddl) this._ensureTablesFromTemplate(undefined, statements);
    return this.runSqlWrite_ACU(statements, 'manual_crud', params, undefined, undefined, undefined, ddl);
  }

  /** 每次重试都在当前引擎重新取前像，差分和校验成功后才允许 COMMIT。 */
  private runSqlWrite_ACU(
    statements: string[],
    reason: 'manual_crud' | 'system',
    params?: ((string | number | null)[] | undefined)[],
    before = exportSqlWriteSnapshot_ACU(this),
    validate?: (operations: TableMutationOperationV2_ACU[]) => void,
    original = this._readCanonicalView_ACU(),
    ddl?: ReturnType<typeof inspectExternalSql_ACU>,
  ) {
    const base = this.getSqlWriteBase_ACU(original);
    const engine = this.engine;
    const previousBridge = this.syncBridge;
    let schemas: Map<string, string | null> | undefined;
    const prepare = (batch: string[]) => {
      const data = { ...before, ...base };
      if (ddl) schemas = new Map(engine.getTableNames().map(name => [name, engine.getTableDDL(name)]));
      const bound = ddl && schemas ? bindExternalDdl_ACU(batch, data, ddl, schemas) : batch;
      return rebindSqlMutationIdentifiers_ACU(bound, data);
    };
    const finalize = () => {
      const created = new Map<string, string>();
      if (schemas) {
        // SQLite 会连带改写外键等关联 DDL；比较真实定义，未改变的表保留作者原文。
        const keys = new Map([...resolvePhysicalTableNames_ACU(before)].map(([key, name]) => [name, key]));
        for (const name of engine.getTableNames()) {
          const ddl = engine.getTableDDL(name);
          if (ddl === schemas.get(name)) continue;
          for (const column of engine.getTableInfo(name)) assertRebuildableColumn_ACU(column.name);
          const existing = keys.get(name);
          const key = existing || `sheet_${name}`;
          if (!existing) created.set(name, key);
          const sheet = before[key] as Sheet_ACU | undefined;
          engine.run(
            'INSERT OR REPLACE INTO _acu_sheet_meta (sheet_key,uid,name,order_no,source_data_json,update_config_json,export_config_json,physical_table_name) VALUES (?,?,?,?,?,?,?,?)',
            [key, sheet?.uid || key, sheet?.name || name, sheet?.orderNo ?? keys.size, JSON.stringify({ ...sheet?.sourceData, ddl }),
              JSON.stringify(sheet?.updateConfig || {}), JSON.stringify(sheet?.exportConfig || {}), name],
          );
          keys.set(name, key);
        }
      }
      const changed = buildSqlRowChanges_ACU(base, before, this._exportCurrentDataStrict(), reason);
      for (const [name, key] of created) {
        if (!changed.tableData[key]) throw new Error(`新表「${name}」未进入快照，无法保存。`);
      }
      validate?.(changed.operations);
      if (schemas && changed.operations.length) {
        // 同步事务内完成严格 hydrate 和映射发布。原库保留到 COMMIT 成功，失败只销毁候选库。
        this.engine = engine.createSibling();
        this.syncBridge = new SyncBridge(this.engine);
        this.syncBridge.loadFromTableData(changed.tableData, { strict: true });
        this._validateRuntimeSchema_ACU(changed.tableData);
        if (!this._tryPublishNameMapper_ACU(changed.tableData)) throw new Error('SQLite 表结构映射发布失败。');
      }
      return changed;
    };
    let result;
    try {
      result = engine.runBatchWithFinalize(statements, params, finalize, reason === 'manual_crud' ? prepare : undefined);
    } catch (error) {
      if (this.engine !== engine) {
        this.engine.dispose();
        this.engine = engine;
        this.syncBridge = previousBridge;
        this._tryPublishNameMapper_ACU(base);
      }
      throw error;
    }
    if (this.engine !== engine) engine.dispose();
    const changes = result.finalizeResult!;
    this._publishCanonicalView_ACU(changes.tableData);
    this.onSqlWritePublished_ACU?.(base);
    this._recordHealthyRuntimeSnapshot_ACU(changes.tableData);
    return { ...changes, totalChanges: result.totalChanges };
  }

  /** 显式快照消费者必须区分导出失败与合法空表，不能消费 getCurrentData 的回退值。 */
  getCurrentDataStrict_ACU(): TableDataObject_ACU {
    this._ensureInitialized();
    return this._exportCurrentDataStrict();
  }

  private _exportCurrentDataStrict(): TableDataObject_ACU {
    const engineBefore = this.engine;
    try {
      const mate = (this._readCanonicalView_ACU()?.mate as Mate_ACU) || DEFAULT_MATE_ACU;
      return this.syncBridge.exportToTableData(mate, { strict: true });
    } catch (error: any) {
      const crash = this._extractWasmCrash_ACU(error, engineBefore);
      if (crash) this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
      throw new SqlRuntimeSnapshotError_ACU(error?.message || String(error), crash?.cause ?? error);
    }
  }


  /**
   * hydrate 成功不等于 runtime 可用：必须确认当前数据对应的物理表和有效列都已真正落入 SQLite。
   * 这里不修复、不建表；缺表/缺列说明 hydrate 或模板契约已损坏，应在发布 ready 前 fail-closed。
   */
  private _validateRuntimeSchema_ACU(data: TableDataObject_ACU): void {
    const actualTables = new Set(this.engine.getTableNames());
    const runtimeSchemas = this.syncBridge.getRuntimeEffectiveSchemas_ACU();
    for (const key of Object.keys(data).filter(key => key.startsWith('sheet_'))) {
      const sheet = (data as any)[key];
      if (!sheet || typeof sheet !== 'object') continue;
      // 休眠表（非首列空业务表头）不参与 runtime schema 校验：它们不建表、不进 SQLite，
      // 校验它们只会误报 schema_missing_table。
      if (!isSqlActiveTemplateSheet_ACU(sheet)) continue;
      const runtimeTableName = getPhysicalTableNameForSheet_ACU(data, key);
      if (!actualTables.has(runtimeTableName)) {
        throw new Error(`schema_missing_table: ${key} (${runtimeTableName}) 未在 SQLite runtime 中创建。`);
      }
      const runtimeSchema = runtimeSchemas.get(key);
      if (!runtimeSchema) {
        throw new Error(`schema_missing_runtime_descriptor: ${key} 缺少 SyncBridge 实际执行 schema。`);
      }
      const actualColumns = new Set(this.engine.getTableInfo(runtimeTableName).map(column => column.name));
      for (const mapping of runtimeSchema.columnMap.mappings) {
        if (!actualColumns.has(mapping.sqlName)) {
          throw new Error(`schema_missing_column: ${key} (${runtimeTableName}).${mapping.sqlName} 未在 SQLite runtime 中创建。`);
        }
      }
    }
  }

  /**
   * 从 TableDataObject 中提取所有 DDL，以本实例身份发布全局 NameMapper。
   *
   * @returns 是否已发布可信映射。false 表示本实例不得对外宣称 ready：
   * 没有可信映射时中文表名/列名会被原样下发给 SQLite。
   */
  private _buildNameMapper(data: TableDataObject_ACU): boolean {
    try {
      return publishGlobalNameMapperForDDLs_ACU(this._getRuntimeDdlMap_ACU(data), this.nameMapperOwner_ACU);
    } catch (e: any) {
      logWarn_ACU(`[SqlTableService] 构建 NameMapper 失败: ${e?.message}`);
      return false;
    }
  }

  /** 请求级映射，只消费本实例实际 schema，不发布全局 NameMapper。 */
  createReadNameMapper_ACU(): NameMapper {
    return NameMapper.fromDDLs(this._getRuntimeDdlMap_ACU(this.getCurrentDataStrict_ACU()));
  }

  private _getRuntimeDdlMap_ACU(data: TableDataObject_ACU): Map<string, string> {
    const ddlMap = new Map<string, string>();
    const runtimeSchemas = this.syncBridge.getRuntimeEffectiveSchemas_ACU();
    for (const [key, value] of Object.entries(data)) {
      if (!key.startsWith('sheet_')) continue;
      const sheet = value as Sheet_ACU;
      if (!sheet || typeof sheet !== 'object' || !isSqlActiveTemplateSheet_ACU(sheet)) continue;
      // 与 SyncBridge 实际采用的 schema 同源，不能使用可能已 fallback 的旧 sourceData.ddl。
      const runtimeSchema = runtimeSchemas.get(key);
      if (!runtimeSchema) {
        throw new Error(`${key} 缺少 SyncBridge 实际执行 schema。`);
      }
      ddlMap.set(getPhysicalTableNameForSheet_ACU(data, key), runtimeSchema.effectiveDDL);
    }
    return ddlMap;
  }

  /**
   * 同步 SQLite → JSON 视图。
   *
   * @returns 本次实际写入共享视图的对象；导出失败时返回 null。
   * 多数调用点把它当尽力而为的视图刷新，但快照恢复必须据此判断能否发布映射，
   * 并据此确认「共享视图是否由本次调用写入」。不能改为读取全局值反推所有权：
   * 等待期间其他实例可能已经发布了自己的视图。
   */
  private _syncToJson(options?: { rethrowWasmCrash?: boolean }): TableDataObject_ACU | null {
    const engineBefore = this.engine;
    try {
      const mate = (this._readCanonicalView_ACU()?.mate as Mate_ACU) || { type: 'acu', version: 1, updateConfigUiSentinel: 0, globalInjectionConfig: { readableEntryPlacement: { position: '', depth: 0, order: 0 }, wrapperPlacement: { position: '', depth: 0, order: 0 } } };
      const exportedData = this.syncBridge.exportToTableData(mate);
      this._publishCanonicalView_ACU(exportedData);
      return exportedData;
    } catch (e: any) {
      const crash = this._extractWasmCrash_ACU(e, engineBefore);
      if (crash) {
        this._markInvalidatedAfterWasmCrash_ACU(crash, engineBefore);
        logError_ACU(
          `[SqlTableService] syncToJson 触发 wasm 运行时崩溃 (reason=${formatSqliteWasmCrashReasonForLog_ACU(crash.cause)})`,
        );
        if (options?.rethrowWasmCrash === true) {
          throw e;
        }
        return null;
      }
      logError_ACU(`[SqlTableService] syncToJson 失败: ${e?.message}`);
      return null;
    }
  }

  /** 确保引擎已初始化 */
  private _ensureInitialized(): void {
    if (!this._initialized || !this.engine.isReady) {
      throw new Error('[SqlTableService] SQLite 引擎未初始化，请先调用 loadFromChat()');
    }
  }

  /**
   * 按需建表：在写操作（applyEdits/executeMutation）前，检查当前聊天模板中的表是否都已存在于 SQLite。
   *
   * 仅在写操作时调用，不在只读查询（executeQuery）时调用。
   * 这样新开卡场景下，用户可以在首次填表前自由修改表结构（DDL），
   * 直到 AI 真正往表里写数据时才锁定表结构并建表。
   *
   * 三种场景：
   * 1. 新卡第一次填表：SQLite 中无任何用户表 → 全量建表
   * 2. 老卡正常运行：所有表都已存在 → 直接返回（幂等）
   * 3. 中途加表：模板中新增了一张表，但 SQLite 中没有 → 只建缺失的表
   *
    * 模板来源优先级：
    * 1. 当前聊天的 chat_override 模板快照
    * 2. 全局模板（inherit_global 或无聊天级模板时的 fallback）
    *
    * 旧版 preset_link 会在 getCurrentChatTemplateScopeState_ACU() 读取时物化为 chat_override。
   *
   * DDL 来源优先级：
   * 1. currentJsonTableData_ACU 中的 sourceData.ddl（可能来自指导表，包含用户在可视化编辑器中的修改）
   * 2. 当前聊天模板中的 sourceData.ddl（fallback）
   */
  private _ensureTablesFromTemplate(scope?: SqlTableApplyScope_ACU, external?: string[]): void {
    const isolatedSnapshot = this.isolatedRuntime_ACU ? this._readCanonicalView_ACU() : null;
    if (this.isolatedRuntime_ACU && (
      Boolean(scope?.templateData) !== Boolean(scope?.templateDataWithRows)
      || (!scope?.templateData && !isolatedSnapshot)
    )) {
      throw new Error('isolated_template_snapshot_required: 隔离写入缺少本实例快照或完整模板快照。');
    }
    const existingTables = new Set(this.engine.getTableNames());

    // [修复] 优先从当前聊天模板预设获取模板，而不是依赖全局变量 TABLE_TEMPLATE_ACU
    // 这样确保建表时只使用当前聊天模板预设的内容，不会混入全局模板的表
    const templateData = scope?.templateData
      || (this.isolatedRuntime_ACU ? isolatedSnapshot : this._resolveCurrentChatTemplate());
    if (!templateData) {
      if (existingTables.size > 0) return;
      throw new Error('[SqlTableService] 模板解析失败，无法建表。请检查模板格式。');
    }

    // 建表前自检：模板内拼音物理名冲突直接 fail-loud，避免建表途中报晦涩的 SQL 错误。
    assertNoPhysicalTableNameCollision_ACU(templateData);

    // 收集当前聊天模板中所有有效表的 sheetKey 和表名，找出 SQLite 中缺失的。
    // 非首列空业务表头的模板表在 SQL 活动路径中休眠跳过：不建表、不注入 seedRows、
    // 不合并进 currentJsonTableData_ACU；既有同 key 运行时数据保留，修正表头后可恢复。
    const sheetKeys = Object.keys(templateData).filter(k => {
        if (!k.startsWith('sheet_')) return false;
        const sheet = (templateData as any)[k];
        return isSqlActiveTemplateSheet_ACU(sheet);
    });
    const missingSheets: Record<string, any> = {};
    // 外部 SQL 仅按需补建本批引用的模板表，不能因写入旁表复活已 DROP 的模板表。
    const requested = external && existingTables.size
      ? new Set(mapSqlTableNamesToSheetKeys_ACU(templateData, extractTableNamesFromStatements(external)))
      : null;

    for (const key of sheetKeys) {
      // 当前聊天模板是建表结构权威；currentJsonTableData_ACU 可能是旧运行时快照，不能让旧 DDL/CHECK 覆盖模板。
      const liveSheet = (this._readCanonicalView_ACU() as any)?.[key];
      const sheet = (templateData[key] as any) || liveSheet;
      if (!sheet) continue;
      const runtimeTableName = getPhysicalTableNameForSheet_ACU(templateData, key);
      if (!existingTables.has(runtimeTableName) && (!requested || requested.has(key))) {
        missingSheets[key] = sheet;
      }
    }

    // 所有表都已存在，无需建表
    if (Object.keys(missingSheets).length === 0) {
      // 不能因物理表已存在就跳过映射同步：删楼回滚/模板切换可重建
      // SQLite runtime，却不会制造缺表；此时外部 CRUD 仍需当前 schema 的列映射。
      if (!this._tryPublishNameMapper_ACU(this._readCanonicalView_ACU() || templateData)) {
        throw new Error('name_mapper_publish_rejected: 未能发布当前 schema 的中英文名映射，已阻止后续写入。');
      }
      return;
    }

    logDebug_ACU(`[SqlTableService] 发现 ${Object.keys(missingSheets).length} 张缺失表，按需建表: ${Object.keys(missingSheets).join(', ')}`);

    // 构造只包含缺失表的数据子集，交给 syncBridge 建表
    // [修复] 同时为缺失表注入 seedRows（初始数据），使建表后 SQLite 中包含初版快照
    // 设计文档 Q9 确认：seedRows 是初版快照，应写入 SQLite 作为真实数据
    const partialData: TableDataObject_ACU = { mate: templateData.mate };
    // 建表用的 templateData 已被 stripSeedRows 剥掉数据行，需要一份保留数据行的模板，
    // 用来还原「模板自带数据」的表。作者在模板里写了数据就代表要保留这个格式，
    // 不能只在「首次填表」时才生效（shouldUseInitialSeedRows_ACU 的限定）。
    const templateWithRows = scope?.templateDataWithRows
      || (this.isolatedRuntime_ACU ? isolatedSnapshot : this._resolveCurrentChatTemplate(false));
    for (const [key, sheet] of Object.entries(missingSheets)) {
      const sheetCopy = JSON.parse(JSON.stringify(sheet));

      // content 只有表头时补数据：模板作者自带的数据行优先，其次才是 guide/seedRows。
      // templateData 已被 stripSeedRows 剥掉数据行，所以必须回到未 strip 的模板取。
      const templateRows = (templateWithRows as any)?.[key]?.content;
      const authoredRows = Array.isArray(templateRows) && templateRows.length > 1
        ? templateRows.slice(1)
        : [];
      const needsRows = !Array.isArray(sheetCopy.content) || sheetCopy.content.length <= 1;
      if (needsRows) {
        const snapshotSeedRows = (this._readCanonicalView_ACU()?.[key] as any)?.[CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU];
        const templateSeedRows = (templateWithRows as any)?.[key]?.[CHAT_SHEET_GUIDE_SEED_ROWS_FIELD_ACU];
        const seedRows = authoredRows.length > 0
          ? authoredRows
          : this.isolatedRuntime_ACU
          ? (Array.isArray(snapshotSeedRows) ? snapshotSeedRows : Array.isArray(templateSeedRows) ? templateSeedRows : [])
          : getEffectiveSeedRowsForSheet_ACU(key, { allowTemplateFallback: true });
        if (Array.isArray(seedRows) && seedRows.length > 0) {
          // seedRows 是不含表头的纯数据行，拼接到表头后面
          sheetCopy.content = [sheetCopy.content[0] || [], ...seedRows];
          sheetCopy.content = ensureStableRowIdsForSheetContent_ACU(sheetCopy.content);
          logDebug_ACU(`[SqlTableService] 表 ${key} (${sheetCopy.name}) 注入 ${seedRows.length} 行 seedRows 作为初版快照`);
        }
      } else {
        // content 已带数据行（未被 strip 的路径）：确保 row_id 稳定后直接使用。
        sheetCopy.content = ensureStableRowIdsForSheetContent_ACU(sheetCopy.content);
      }

      (partialData as any)[key] = sheetCopy;
    }
    this.syncBridge.loadFromTableData(partialData, { strict: true, allowRuntimeDdlFallback: true });

    // 合并新建的表到当前 JSON 视图
    const currentView = this._readCanonicalView_ACU();
    if (currentView) {
      for (const [key, sheet] of Object.entries(missingSheets)) {
        (currentView as any)[key] = sheet;
      }
      if (this.isolatedRuntime_ACU) this.isolatedJsonView_ACU = currentView;
    } else {
      this._publishCanonicalView_ACU(templateData);
    }
    if (!this._tryPublishNameMapper_ACU(this._readCanonicalView_ACU() || templateData)) {
      throw new Error('name_mapper_publish_rejected: 建表后未能发布中英文名映射，已阻止后续写入。');
    }

    logDebug_ACU(`[SqlTableService] 按需建表完成，当前共 ${this.engine.getTableNames().length} 张表`);
  }

  /**
   * 解析当前聊天模板预设，返回 stripSeedRows 后的模板对象。
   *
   * 优先级：
   * 1. chat_override —— 当前聊天的专属模板快照
   * 2. inherit_global / 无聊天级模板 —— fallback 到 parseTableTemplateJson_ACU（全局模板）
   *
   * 旧版 preset_link 会在 getCurrentChatTemplateScopeState_ACU() 读取时物化为 chat_override；
   * 这里保留 preset_link 分支只是兼容异常情况下未能写回迁移的旧存档。
   */
  private _resolveCurrentChatTemplate(stripSeedRows = true): TableDataObject_ACU | null {
    try {
      const scopeState = getCurrentChatTemplateScopeState_ACU();

      if (scopeState) {
        let templateStr: string | null = null;

        if (scopeState.mode === 'chat_override' && scopeState.templateStr) {
          // 场景 1：当前聊天有专属模板快照
          templateStr = scopeState.templateStr;
        } else if (scopeState.mode === 'preset_link' && scopeState.presetName) {
          // 旧版兼容兜底：正常读取时已物化为 chat_override。
          const preset = getTemplatePreset_ACU(scopeState.presetName);
          if (preset?.templateStr) {
            templateStr = preset.templateStr;
          }
        }

        if (templateStr) {
          const parsed = safeJsonParse_ACU(templateStr, null);
          if (parsed && typeof parsed === 'object') {
                  const cloned = JSON.parse(JSON.stringify(parsed));
                  const resolved = stripSeedRows ? stripSeedRowsFromTemplate_ACU(cloned) : cloned;
                  logDebug_ACU(`[SqlTableService] 使用当前聊天模板预设 (mode=${scopeState.mode})`);
                  return resolved as TableDataObject_ACU;
          }
        }
      }
    } catch (e: any) {
      logWarn_ACU(`[SqlTableService] 获取当前聊天模板快照失败，fallback 到全局模板: ${e?.message}`);
    }

    // 场景 3：inherit_global 或无聊天级模板，fallback 到全局模板
    logDebug_ACU('[SqlTableService] 使用全局模板 (inherit_global)');
    return parseTableTemplateJson_ACU({ stripSeedRows }) as TableDataObject_ACU | null;
  }
}

// ═══════════════════════════════════════════════════════════════
// 快照级 SQL 应用（用于 grouped unified commit）
// ═══════════════════════════════════════════════════════════════

/**
 * SQL 执行后的锁定差异回滚：对比执行前后快照，锁定目标被改则生成补偿 SQL，
 * 在同一引擎会话内执行并返回补偿语句（调用方必须把它们追加进持久化语句集，
 * 否则 storage frame V2 冷回放重放原始 SQL 时锁定目标会再次被改）。
 */
function enforceTableLocksAfterSqlApply_ACU(
  engine: SqliteEngine,
  syncBridge: SyncBridge,
  beforeData: TableDataObject_ACU,
  interimData: TableDataObject_ACU,
  modifiedKeys: readonly string[],
): { workingData: TableDataObject_ACU; statements: string[]; reverted: LockRevertItem_ACU[] } {
  const allStatements: string[] = [];
  const allReverted: LockRevertItem_ACU[] = [];
  let physicalNames: ReadonlyMap<string, string> | null = null;

  for (const sheetKey of modifiedKeys) {
    const beforeSheet = (beforeData as any)?.[sheetKey];
    const beforeContent = beforeSheet?.content;
    if (!Array.isArray(beforeContent) || !Array.isArray(beforeContent[0])) continue;
    // 身份锁按执行前快照解析：legacy 索引锁在此处按前像内容完成惰性迁移。
    const identities = getTableLockIdentitiesForSheet_ACU(sheetKey, beforeContent);
    if (!identities.hasAny) continue;

    if (!physicalNames) physicalNames = resolvePhysicalTableNames_ACU(beforeData);
    const physicalTableName = physicalNames.get(sheetKey);
    if (!physicalTableName) {
      logWarn_ACU(`[SqlTableService] 锁定回滚跳过表 ${sheetKey}：无法解析物理表名。`);
      continue;
    }
    // 列映射用执行前快照的 effective DDL 重算（与 hydrate 使用同一函数同一输入），
    // 被 DROP 的锁定列也能取到物理列名与声明类型。
    const resolvedDdl = resolveEffectiveDDL(beforeSheet, beforeSheet.uid || sheetKey, physicalTableName);
    const { chineseToSql } = buildColumnNameMap(resolvedDdl.effectiveDDL);
    const physicalColTypes = new Map<string, string | null>(
      parseDDLColumnInfos_ACU(resolvedDdl.effectiveDDL).map(info => [info.sqlName, info.declaredType]),
    );
    const afterContent = (interimData as any)?.[sheetKey]?.content;
    const plan = buildLockRevertPlanForSheet_ACU({
      sheetKey,
      displayTableName: String(beforeSheet.name || sheetKey),
      physicalTableName,
      beforeContent,
      afterContent: Array.isArray(afterContent) ? afterContent : null,
      identities,
      displayToPhysicalCol: chineseToSql,
      physicalColTypes,
    });
    allStatements.push(...plan.statements);
    allReverted.push(...plan.reverted);
  }

  if (allStatements.length === 0) {
    return { workingData: interimData, statements: [], reverted: [] };
  }
  engine.runBatch(allStatements);
  const workingData = syncBridge.exportToTableData(resolveSnapshotMate_ACU(beforeData), { strict: true });
  logWarn_ACU(`[SqlTableService] ${formatLockRevertSummary_ACU(allReverted)}`);
  return { workingData, statements: allStatements, reverted: allReverted };
}

async function runSnapshotSqliteWithWasmRecovery_ACU(
  operationName: string,
  attempt: (engine: SqliteEngine, syncBridge: SyncBridge) => Promise<SnapshotSqlApplyResult_ACU>,
): Promise<SnapshotSqlApplyResult_ACU> {
  const executeOnce = async (): Promise<{
    result?: SnapshotSqlApplyResult_ACU;
    error?: unknown;
    wasmCrash?: { cause: unknown; generation: number };
  }> => {
    const engine = new SqliteEngine();
    const syncBridge = new SyncBridge(engine);
    try {
      const result = await attempt(engine, syncBridge);
      return { result };
    } catch (e: any) {
      const wasmCrash = extractErrorOrEngineWasmCrash_ACU(e, engine);
      if (wasmCrash && engine.isReady) {
        invalidateSharedSqliteRuntime_ACU(wasmCrash.cause);
      }
      return { error: e, ...(wasmCrash ? { wasmCrash } : {}) };
    } finally {
      engine.dispose();
    }
  };

  const first = await executeOnce();
  if (first.result) return first.result;

  if (!first.wasmCrash) {
    const errMsg = (first.error as any)?.message || String(first.error);
    logError_ACU(`[SqlTableService] ${operationName}失败: ${errMsg}`);
    return { success: false, modifiedKeys: [], appliedEdits: 0, changes: 0, error: errMsg };
  }

  logWarn_ACU(
    `[SqlTableService] ${operationName}遭遇 wasm 运行时崩溃，准备重建共用运行时并重试一次 (generation=${first.wasmCrash.generation}, reason=${formatSqliteWasmCrashReasonForLog_ACU(first.wasmCrash.cause)})`,
  );
  try {
    await recoverSharedSqliteRuntimeAfterCrash_ACU(first.wasmCrash.cause, first.wasmCrash.generation);
  } catch (recoveryError: any) {
    const errMsg = formatWasmCrashErrorMessage_ACU(first.wasmCrash.cause, (first.error as any)?.message || String(first.error));
    logError_ACU(
      `[SqlTableService] ${operationName}重建 wasm 运行时失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(recoveryError)})`,
    );
    return { success: false, modifiedKeys: [], appliedEdits: 0, changes: 0, error: errMsg };
  }

  const retried = await executeOnce();
  if (retried.result) {
    logWarn_ACU(`[SqlTableService] ${operationName}在 wasm 运行时重建后单次重试成功`);
    return retried.result;
  }

  const retryReason = retried.wasmCrash?.cause ?? retried.error;
  const errMsg = formatWasmCrashErrorMessage_ACU(retryReason, (retried.error as any)?.message || String(retried.error));
  logError_ACU(
    `[SqlTableService] ${operationName}重建后单次重试仍失败，已停止重试 (reason=${formatSqliteWasmCrashReasonForLog_ACU(retryReason)})`,
  );
  return { success: false, modifiedKeys: [], appliedEdits: 0, changes: 0, error: errMsg };
}

export async function applyParameterizedSqlMutationToTableDataSnapshot_ACU(
  sql: string,
  params: (string | number | null)[] | undefined,
  tableData: TableDataObject_ACU,
  operationOptions: SnapshotSqlOperationOptions_ACU = {},
): Promise<SnapshotSqlApplyResult_ACU> {
  return runSnapshotSqliteWithWasmRecovery_ACU('参数化快照 SQL 执行', async (engine, syncBridge) => {
    const statements = normalizeSqlStatementsForRuntimeLog_ACU(sql);
    if (statements.length !== 1) throw new Error('参数化 SQL 仅支持单条语句。');
    const snapshotCopy = JSON.parse(JSON.stringify(tableData || {})) as TableDataObject_ACU;
    const runtimeSql = rebindSqlMutationIdentifiers_ACU(statements, snapshotCopy)[0];
    await engine.init();
    syncBridge.loadFromTableData(snapshotCopy, { strict: true });
    const before = syncBridge.exportToTableData(resolveSnapshotMate_ACU(snapshotCopy), { strict: true });
    const result = engine.run(runtimeSql, params);
    const workingData = syncBridge.exportToTableData(resolveSnapshotMate_ACU(snapshotCopy), { strict: true });
    const changes = buildSqlRowChanges_ACU(tableData, before, workingData);
    const { modifiedKeys } = changes;

    logDebug_ACU(`[SqlTableService] 参数化快照 SQL 执行成功: changes=${result.changes}, modifiedKeys=${modifiedKeys.join(',')}`);
    return {
      success: true,
      modifiedKeys,
      appliedEdits: 1,
      changes: result.changes,
      workingData: changes.tableData,
      operations: changes.operations,
    };
  });
}

export async function applySqlEditsToTableDataSnapshot_ACU(
  sqlStatements: string,
  tableData: TableDataObject_ACU,
  _updateMode?: string,
  operationOptions: SnapshotSqlOperationOptions_ACU = {},
): Promise<SnapshotSqlApplyResult_ACU> {
  const rawStatements = normalizeSqlStatementsForRuntimeLog_ACU(sqlStatements).filter(statement => {
    if (_updateMode !== 'new_columns') return true;
    const tokens = tokenizeSqlMutationIdentifiers_ACU(statement);
    if (!isSqlMutationKeyword_ACU(tokens[getSqlMutationActionIndex_ACU(tokens)], 'UPDATE')) return false;
    // 未知表不能拖垮同一回复里的有效更新，也不能通过单表兜底映射到目标表。
    const [key] = mapSqlTableNamesToSheetKeys_ACU(tableData, extractTableNamesFromStatements([statement]));
    return !!key && (!operationOptions.targetSheetKeys || operationOptions.targetSheetKeys.includes(key));
  });
  if (rawStatements.length === 0) {
    return { success: true, modifiedKeys: [], appliedEdits: 0, workingData: JSON.parse(JSON.stringify(tableData || {})) };
  }

  return runSnapshotSqliteWithWasmRecovery_ACU('快照 SQL 执行', async (engine, syncBridge) => {
    const snapshotCopy = JSON.parse(JSON.stringify(tableData || {})) as TableDataObject_ACU;
    const requireKnownTables = operationOptions.requireSheetScopedOperations === true;
    const reboundStatements = rebindSqlMutationIdentifiers_ACU(
      rawStatements,
      snapshotCopy,
      undefined,
      { requireKnownTables, requireKnownInsertColumns: true },
    );
    // 先 hydrate 再物化：INSERT…SELECT/WITH 的 SELECT 预执行需要一个已载入快照的引擎。
    await engine.init();
    syncBridge.loadFromTableData(snapshotCopy, { strict: true });
    const before = syncBridge.exportToTableData(resolveSnapshotMate_ACU(snapshotCopy), { strict: true });
    const statements = materializeSystemRowIdsForSqlInserts_ACU(reboundStatements, snapshotCopy, undefined, {
      selectQueryRunner: (sql: string) => engine.query(sql),
    }).filter(Boolean);
    const { totalChanges } = engine.runBatch(statements);

    const interimData = syncBridge.exportToTableData(resolveSnapshotMate_ACU(snapshotCopy), { strict: true });
    const modifiedTableNames = extractTableNamesFromStatements(statements);
    const lockTargets = mapSqlTableNamesToSheetKeys_ACU(interimData, modifiedTableNames);
    // 锁定差异回滚：前像用调用方传入的 tableData（snapshotCopy 在 rebind/物化中可能
    // 被写入 row_id 预留），在补偿后再比对最终结果。
    const lockEnforcement = enforceTableLocksAfterSqlApply_ACU(
      engine,
      syncBridge,
      JSON.parse(JSON.stringify(tableData || {})) as TableDataObject_ACU,
      interimData,
      lockTargets,
    );
    const changes = buildSqlRowChanges_ACU(tableData, before, lockEnforcement.workingData);
    const { modifiedKeys } = changes;

    logDebug_ACU(`[SqlTableService] 快照 SQL 执行成功: ${statements.length} 条语句, modifiedKeys=${modifiedKeys.join(',')}${lockEnforcement.reverted.length > 0 ? `, 锁定回滚 ${lockEnforcement.reverted.length} 处` : ''}`);
    return {
      success: true,
      modifiedKeys,
      appliedEdits: _updateMode === 'new_columns' ? totalChanges : statements.length,
      workingData: changes.tableData,
      operations: changes.operations,
      ...(lockEnforcement.reverted.length > 0 ? { revertedByLocks: lockEnforcement.reverted } : {}),
    };
  });
}

// ═══════════════════════════════════════════════════════════════
// 工具函数
// ═══════════════════════════════════════════════════════════════

/** 仅识别整段外层包装，不对字面量中的 HTML 标记做替换。 */
export function unwrapSqlText_ACU(sql: string): string {
  sql = String(sql || '').trim();
  const unwrap = (text: string) => text.startsWith('<!--') && text.endsWith('-->') ? text.slice(4, -3).trim() : text;
  sql = unwrap(sql);
  const fence = sql.match(/^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\r?\n```$/);
  return fence ? unwrap(fence[1].trim()) : sql;
}

export function splitSqlStatements(sql: string): string[] {
  sql = unwrapSqlText_ACU(sql);
  const statements: string[] = [];
  let current = '';
  let hasSql = false;
  const finish = () => {
    if (hasSql) statements.push(current.trim());
    current = '';
    hasSql = false;
  };
  // 只规范化未受引号/注释保护的结构字符。保留 DDL 行尾注释里的显示列名。
  const structural = (ch: string) => ch && ch.charCodeAt(0) >= 128 ? normalizeSqlStructure(ch) : ch;
  for (let i = 0; i < sql.length;) {
    const char = structural(sql[i]);
    const start = i++;
    if (char === '-' && structural(sql[i]) === '-') {
      const body = ++i;
      while (i < sql.length && sql[i] !== '\n') i++;
      current += '--' + sql.slice(body, i);
    } else if (char === '/' && structural(sql[i]) === '*') {
      const body = ++i;
      // SQLite 不会归一化注释正文。ASCII 起始符只能由字面 */ 关闭。
      const ascii = sql.startsWith('/*', start);
      while (i < sql.length && !sql.startsWith('*/', i)) {
        if (!ascii && structural(sql[i]) === '*' && structural(sql[i + 1]) === '/') break;
        i++;
      }
      if (i === sql.length) throw new Error('SQL 块注释未闭合。');
      current += '/*' + sql.slice(body, i) + '*/';
      i += 2;
    } else if (char === "'" || char === '"' || char === '`' || char === '[') {
      const close = char === '[' ? ']' : char;
      while (i < sql.length) {
        if (sql[i++] !== close) continue;
        if (char === '[' || sql[i] !== close) break;
        i++;
      }
      current += sql.slice(start, i);
      hasSql = true;
    } else if (char === ';') {
      finish();
    } else {
      current += char;
      if (char.trim()) hasSql = true;
    }
  }
  finish();
  return statements;
}


/**
 * 从 SQL 语句中提取实际 mutation 目标表。
 * 复用执行边界的 tokenizer，避免字符串、注释或 schema 前缀误导归属。
 */
export function extractTableNamesFromStatements(statements: string[]): string[] {
  const tableNames = new Set<string>();

  for (const stmt of statements) {
    if (typeof stmt !== 'string' || !stmt.trim()) continue;
    try {
      const tokens = tokenizeSqlMutationIdentifiers_ACU(stmt);
      const first = tokens[0];
      if (isSqlMutationKeyword_ACU(first, 'ALTER') && isSqlMutationKeyword_ACU(tokens[1], 'TABLE')) {
        const target = getQualifiedSqlIdentifierTail_ACU(stmt, tokens, 2);
        if (target) tableNames.add(target.value);
        continue;
      }

      const target = getSqlMutationTargetToken_ACU(stmt, tokens);
      tableNames.add(target.value);
    } catch {
      // 本函数只负责归属提取；非法 SQL 由 collect/执行边界给出确定错误。
    }
  }

  return Array.from(tableNames);
}
