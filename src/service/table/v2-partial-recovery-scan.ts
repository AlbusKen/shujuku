/**
 * service/table/v2-partial-recovery-scan.ts — K3A（步骤 3B-3a）：
 * 坏记录只读扫描与按单表推进的只读回放。
 *
 * 设计约束：
 * - 纯只读：不写聊天、不触发保存、不修改 independentTableStates_ACU、不写回放缓存、不调度后台固化；
 * - 复用 storage-frame-v2-replay、storage-frame-v2-sheet-events、sql-mutation-table-rebind
 *   与 table-v2-recovery-service 的既有函数，不另写一套回放/词法/排序/模板垫底规则；
 * - 严格返回结构化数据，不拼接面向用户的 UI 提示文案（供 K3B 界面消费）；
 * - 模板临时垫底的空表不算读出；
 * - 无法判断归属的根后坏记录单独标记，结果明确表达“不能保证其他表完好”；
 * - 坏记录之后若某张表重新出现自带完整行数据的可信快照，则从该处重新推进，坏记录仍保留在明细；
 * - 一次操作涉及多张表（如 sql_batch）且无法拆分归属时按涉及的全部表处理，不猜测。
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { readIsolatedTagData_ACU } from '../../data/repositories/chat-message-data-repo';
import { SqliteEngine } from '../../data/sqlite/sqlite-engine';
import { SyncBridge } from '../../data/sqlite/sync-bridge';
import { parseDDLTableName } from '../../shared/ddl-utils';
import type { Mate_ACU, Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { getPhysicalTableNameFromResolvedMap_ACU, resolvePhysicalTableNames_ACU } from '../../shared/sheet-identity';
import { collectSqlStatementTableReferences_ACU, decodeSqlIdentifier_ACU } from '../../shared/sql-mutation-table-rebind';
import { buildSheetTableAliasMap_ACU } from '../../shared/sql-read-resolver';
import {
  captureChatOperationScope_ACU,
  chatOperationScopeMatches_ACU,
  type ChatOperationScopeSnapshot_ACU,
} from '../runtime/chat-operation-scope';
import { getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { getSortedSheetKeys_ACU } from '../template/chat-scope/chat-scope-sheet';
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
  loadTableStateFromFramesV2Detailed_ACU,
  mergeSameNameSheetIdentitiesForReplay_ACU,
  normalizeHistoricalReplayState_ACU,
  normalizeLegacyDuplicateCheckpointState_ACU,
  normalizeSheetCheckpointTimelineForReplay_ACU,
  normalizeSqlStatementsForReplay_ACU,
  parseDslArgs_ACU,
  redactReplaySqlFailureMessage_ACU,
  redirectReplaySheetKey_ACU,
  registerReplayKeyRedirect_ACU,
  resolveCommitBatchIdentityContext_ACU,
  resolveDslReplaySheetKeys_ACU,
  resolveHeaderOnlyTemplateSnapshot_ACU,
  shouldSkipDormantSqlSheetBatchForReplay_ACU,
  supersedeSameNameSheetForReplay_ACU,
  validateCurrentChatTableRecovery_ACU,
  V2ReplayOperationError_ACU,
  type CommitBatchIdentityContext_ACU,
  type ReplayIdentityMergeContext_ACU,
  type ReplacementAnchor_ACU,
  type SqlReplayRuntime_ACU,
  type TableReplayBaseKindV2_ACU,
  type TableReplayResultV2_ACU,
} from './storage-frame-v2-replay';
import {
  inspectIsolatedDataContainer_ACU,
  isReplayableV2TagData_ACU,
  resolveV2ReplayRoot_ACU,
  sanitizeScheduleSummaryMapV2_ACU,
  sanitizeSheetScheduleSummaryV2_ACU,
} from './storage-frame-v2-root';
import { getOrderedFrameSheetCheckpointRecords_ACU } from './storage-frame-v2-sheet-events';
import { hasV2TableHistoryEvidence_ACU } from './storage-strategy-resolver';
import type {
  TableCheckpointScheduleSummaryV2_ACU,
  TableMutationLogEntryV2_ACU,
  TableMutationOperationV2_ACU,
  TablePatchV2_ACU,
  TableSheetCheckpointV2_ACU,
  TableSheetTimelineEventV2_ACU,
  TableStorageFrameV2_ACU,
} from './storage-frame-v2-types';
import type { V2HistoryBlockDetail_ACU } from './storage-frame-v2-persist';
import {
  commitPreparedBlankStartReset_ACU,
  commitPreparedCurrentTableArchive_ACU,
  commitPreparedRecoveryBackupRestore_ACU,
  evaluateRecoveryBackupRestoreEligibility_ACU,
  evaluateRecoveryBackupsForIsolation_ACU,
  isTemplateOnlyEmptyHistory_ACU,
  prepareBlankStartReset_ACU,
  prepareCurrentTableArchive_ACU,
  prepareCustomCurrentTableArchive_ACU,
  prepareRecoveryBackupRestore_ACU,
  type CurrentTableArchiveAssessment_ACU,
  type CurrentTableArchiveConflictMerge_ACU,
  type CurrentTableArchiveRuntimeDiff_ACU,
  type CurrentTableArchiveUnreadableRecord_ACU,
  type RecoveryBackupBlockedReasonCode_ACU,
  type RecoveryBackupEvaluation_ACU,
  type RecoveryBackupRestoreEligibility_ACU,
  type V2HistoryRewriteState_ACU,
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
  /** 最后可用内容实际所在的消息下标（严格回放优先路径下完好的活跃表可能不提供；坏表与隐藏表始终提供）。 */
  lastUsableMessageIndex?: number;
  /** 最后可用内容实际所在的 1-based AI 楼层号（严格回放优先路径下完好的活跃表可能不提供；坏表与隐藏表始终提供）。 */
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
  /**
   * 逻辑表占位快照：完好活跃表与 activeHealthyState 同步，冻结活跃表保留冻结前的
   * orderNo/别名/表结构以维持统一逻辑表视图占位，隐藏表保留隐藏快照。
   */
  logicalSheet: Sheet_ACU | null;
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

function deepClone_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject_ACU(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isSheetKey_ACU(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('sheet_');
}

/** 严格回放 applyTablePatchV2_ACU 实际支持且在 TablePatchV2_ACU 定义的全部 legacy patch kind。 */
const KNOWN_LEGACY_PATCH_KINDS_ACU = new Set<string>([
  'sheet_replace',
  'row_upsert',
  'row_delete',
  'meta_update',
]);

function getErrorReason_ACU(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '未知错误');
  return redactReplaySqlFailureMessage_ACU(raw);
}

function createDefaultMate_ACU(): Mate_ACU {
  return { type: 'acu', version: 1 } as Mate_ACU;
}

/** 只有表头的结构变更不算完整内容，不能解冻或独立确立新表完整状态。 */
function hasCompleteRowDataForRecovery_ACU(sheet: Sheet_ACU | null | undefined): boolean {
  return Boolean(sheet && Array.isArray(sheet.content) && sheet.content.length > 1);
}

function isHeaderOnlySchemaChangeCheckpoint_ACU(checkpoint: TableSheetCheckpointV2_ACU): boolean {
  return checkpoint.reason === 'schema_change' && !hasCompleteRowDataForRecovery_ACU(checkpoint.data);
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

// ─── 表别名映射与操作归属判定（复用 sql-mutation-table-rebind 的表引用解析）─────────

function buildSingleLayerSheetAliasLookup_ACU(
  sheets: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
  extraAliases?: ReadonlyArray<{ alias: string; sheetKey: string }>,
): { aliasToSheetKey: Map<string, string>; ambiguousAliases: Set<string> } {
  const combined: TableDataObject_ACU = { mate: createDefaultMate_ACU() };
  for (const [key, sheet] of Object.entries(sheets)) {
    if (isSheetKey_ACU(key) && isPlainObject_ACU(sheet)) combined[key] = sheet;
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
  if (sheetEntries.length > 0) {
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
        const normalizedConflict = decodeSqlIdentifier_ACU(conflict).normalize('NFKC').trim().toLocaleLowerCase('en-US');
        ambiguousAliases.add(normalizedConflict);
        aliasToSheetKey.delete(normalizedConflict);
      }
      for (const [alias, physical] of tableAliases.aliases) {
        const owner = physicalToKey.get(physical.toLowerCase());
        if (owner) register(alias, owner);
      }
    } catch {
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
  }

  for (const item of extraAliases || []) {
    register(item.alias, item.sheetKey);
  }
  return { aliasToSheetKey, ambiguousAliases };
}

/**
 * 统一逻辑表视图别名查找：
 * 1) 主层仅查活跃逻辑表（完好活跃表 + 已冻结占位活跃表），已被移除的表不参与；
 * 2) 隐藏表仅在活跃层未命中且不冲突时作为补充，绝不能让活跃表名称变歧义。
 */
function buildKnownSheetAliasLookup_ACU(
  logicalActiveState: TableDataObject_ACU,
  hiddenSheets: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
  extraAliases?: ReadonlyArray<{ alias: string; sheetKey: string }>,
): { aliasToSheetKey: Map<string, string>; ambiguousAliases: Set<string> } {
  const activeSheets: Record<string, Sheet_ACU> = {};
  for (const [key, sheet] of Object.entries(logicalActiveState)) {
    if (isSheetKey_ACU(key) && isPlainObject_ACU(sheet)) activeSheets[key] = sheet as Sheet_ACU;
  }
  const primary = buildSingleLayerSheetAliasLookup_ACU(activeSheets, identity, extraAliases);
  const hiddenKeys = Object.keys(hiddenSheets).filter(isSheetKey_ACU);
  if (hiddenKeys.length === 0) return primary;

  const fallback = buildSingleLayerSheetAliasLookup_ACU(hiddenSheets, identity);
  for (const [alias, owner] of fallback.aliasToSheetKey) {
    if (!primary.aliasToSheetKey.has(alias) && !primary.ambiguousAliases.has(alias)) {
      primary.aliasToSheetKey.set(alias, owner);
    }
  }
  for (const conflict of fallback.ambiguousAliases) {
    if (!primary.aliasToSheetKey.has(conflict)) {
      primary.ambiguousAliases.add(conflict);
    }
  }
  return primary;
}

function attributeSqlStatements_ACU(
  rawStatements: unknown,
  logicalActiveState: TableDataObject_ACU,
  hiddenSheets: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
  extraAliases?: ReadonlyArray<{ alias: string; sheetKey: string }>,
): { attribution: V2UnreadableRecordAttribution_ACU; sheetKeys: string[] } {
  if (!Array.isArray(rawStatements)) {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  const statements = normalizeSqlStatementsForReplay_ACU(rawStatements.map(item => String(item ?? '')));
  if (statements.length === 0) {
    return { attribution: 'unattributable', sheetKeys: [] };
  }
  const { aliasToSheetKey, ambiguousAliases } = buildKnownSheetAliasLookup_ACU(
    logicalActiveState,
    hiddenSheets,
    identity,
    extraAliases,
  );
  const knownTableNames = new Set<string>([
    ...aliasToSheetKey.keys(),
    ...ambiguousAliases,
  ]);
  const resolvedKeys = new Set<string>();
  for (const statement of statements) {
    const tableNames = collectSqlStatementTableReferences_ACU(statement, { knownTableNames });
    if (tableNames === null) {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    // 改名或建表的目标名若命中已知表（尤其是已冻结表）或歧义名，必须纳入涉及表或按无法归属拦截。
    const ddlInfo = extractDdlCreatedOrRenamedTableName_ACU(statement);
    if (ddlInfo) {
      if (!ddlInfo.newName || ambiguousAliases.has(ddlInfo.newName)) {
        return { attribution: 'unattributable', sheetKeys: [] };
      }
      const ddlOwner = aliasToSheetKey.get(ddlInfo.newName);
      if (ddlOwner) resolvedKeys.add(ddlOwner);
    }
    // 合法无表引用语句（如 DROP INDEX）不直接判坏，由同批其他语句或试执行决定归属。
    if (tableNames.length === 0) continue;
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

function extractDdlCreatedOrRenamedTableName_ACU(statement: string): {
  kind: 'create_table' | 'alter_rename';
  newName: string;
} | null {
  const createMatch = statement.match(/^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*)\s*\.\s*)?("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*)/i);
  if (createMatch) {
    return { kind: 'create_table', newName: decodeSqlIdentifier_ACU(createMatch[1]).normalize('NFKC').trim().toLocaleLowerCase('en-US') };
  }
  const renameMatch = statement.match(/^\s*ALTER\s+TABLE\s+.+?\bRENAME\s+TO\s+(?:(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*)\s*\.\s*)?("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*)/i);
  if (renameMatch) {
    return { kind: 'alter_rename', newName: decodeSqlIdentifier_ACU(renameMatch[1]).normalize('NFKC').trim().toLocaleLowerCase('en-US') };
  }
  return null;
}

function attributeOperationForScan_ACU(
  operation: unknown,
  logicalActiveState: TableDataObject_ACU,
  hiddenSheets: Record<string, Sheet_ACU>,
  identity: ReplayIdentityMergeContext_ACU,
  options: { dslOrderUntrusted?: boolean } = {},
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
    if (!Array.isArray(operation.statements)) {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    if (isSheetKey_ACU(operation.sheetKey)) {
      const primaryKey = redirectReplaySheetKey_ACU(identity, operation.sheetKey);
      const normalizedStatements = normalizeSqlStatementsForReplay_ACU(operation.statements.map((item: unknown) => String(item ?? '')));
      if (normalizedStatements.length === 0) {
        return { attribution: 'single_sheet', sheetKeys: [primaryKey] };
      }
      const extraAliases: Array<{ alias: string; sheetKey: string }> = [];
      if (typeof operation.tableName === 'string' && operation.tableName.trim()) {
        extraAliases.push({ alias: operation.tableName, sheetKey: primaryKey });
      }
      const sqlAttr = attributeSqlStatements_ACU(
        operation.statements,
        logicalActiveState,
        hiddenSheets,
        identity,
        extraAliases,
      );
      // 若 sql_sheet_batch 语句引用了无法识别或存在歧义的表名（或词法损坏无法解析目标表），
      // 不得忽略 unattributable 结论而声称只影响单一 sheetKey。
      if (sqlAttr.attribution === 'unattributable') {
        return { attribution: 'unattributable', sheetKeys: [] };
      }
      const involved = new Set<string>([primaryKey, ...sqlAttr.sheetKeys]);
      const keys = [...involved].sort();
      return {
        attribution: keys.length === 1 ? 'single_sheet' : 'multi_sheet',
        sheetKeys: keys,
      };
    }
    return attributeSqlStatements_ACU(operation.statements, logicalActiveState, hiddenSheets, identity);
  }
  if (kind === 'sql_batch') {
    return attributeSqlStatements_ACU(operation.statements, logicalActiveState, hiddenSheets, identity);
  }
  if (kind === 'table_edit_dsl') {
    if (typeof operation.text !== 'string') {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    const commands = extractTableEditDslCommands_ACU(operation.text);
    if (commands.length === 0) return { attribution: 'unattributable', sheetKeys: [] };
    if (options.dslOrderUntrusted) {
      return { attribution: 'unattributable', sheetKeys: [] };
    }
    const sheetKeysOrder = resolveDslReplaySheetKeys_ACU(logicalActiveState);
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
  return { attribution: 'unattributable', sheetKeys: [] };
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
  const validatedLegacyEntries: Array<{ recordKey: string; checkpoint: TableSheetCheckpointV2_ACU }> = [];
  const validatedTimelineEvents: TableSheetTimelineEventV2_ACU[] = [];
  const badRecords: V2UnreadableRecordEntry_ACU[] = [];

  const validateSingleCheckpoint = (
    recordKey: string,
    rawCheckpoint: unknown,
    artifactKind: 'per_sheet_checkpoint' | 'sheet_timeline_event',
    ordinal: number | undefined,
  ): TableSheetCheckpointV2_ACU | null => {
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
      pushBad(`${artifactKind === 'sheet_timeline_event' ? 'sheetTimelineEvents' : `perSheetCheckpoints.${recordKey}`} 缺少有效的 sheet_full checkpoint`);
      return null;
    }
    if (!candidateKey) {
      pushBad(`perSheetCheckpoints 包含非法键: ${recordKey}`);
      return null;
    }
    if (!isPlainObject_ACU(cpObj.data)) {
      pushBad(`${artifactKind === 'sheet_timeline_event' ? 'sheetTimelineEvents' : `perSheetCheckpoints.${recordKey}`} 缺少有效的单表 data`);
      return null;
    }
    if (ordinal !== undefined && cpObj.timeline === undefined) {
      pushBad(`sheetTimelineEvents.${ordinal} 缺少有效的 timeline`);
      return null;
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
        return null;
      }
    }

    const sheetValidation = validateSingleSheet_ACU(candidateKey, cpObj.data, `sheet checkpoint ${candidateKey}`, 'historical');
    if (sheetValidation.ok === false) {
      pushBad(sheetValidation.reason);
      return null;
    }

    return {
      ...(deepClone_ACU(cpObj) as TableSheetCheckpointV2_ACU),
      kind: 'sheet_full',
      sheetKey: candidateKey,
      data: sheetValidation.sheet,
      ...(normalizedTimeline === undefined ? {} : { timeline: normalizedTimeline }),
    };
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
        const validated = validateSingleCheckpoint(recordKey, checkpoint, 'per_sheet_checkpoint', undefined);
        if (validated) validatedLegacyEntries.push({ recordKey, checkpoint: validated });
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
        const validated = validateSingleCheckpoint(sheetKey || String(index), cp, 'sheet_timeline_event', event.ordinal);
        if (validated) {
          validatedTimelineEvents.push({ ordinal: event.ordinal, checkpoint: validated });
        }
      }
    }
  }

  // 检查 legacy perSheetCheckpoints 归一化后是否重复 sheetKey（与 getValidatedSheetCheckpoints_ACU 一致）
  const legacyCounts = new Map<string, number>();
  for (const item of validatedLegacyEntries) {
    legacyCounts.set(item.checkpoint.sheetKey, (legacyCounts.get(item.checkpoint.sheetKey) || 0) + 1);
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

  const keptLegacyMap: Record<string, TableSheetCheckpointV2_ACU> = {};
  for (const item of validatedLegacyEntries) {
    if (duplicateLegacyKeys.has(item.checkpoint.sheetKey)) continue;
    keptLegacyMap[item.checkpoint.sheetKey] = item.checkpoint;
  }

  // 直接复用 storage-frame-v2-sheet-events.ts 的 getOrderedFrameSheetCheckpointRecords_ACU
  // （含 legacyBarrier_ACU 与规范排序比较器），不重复实现 barrier 与排序逻辑。
  const syntheticFrame: TableStorageFrameV2_ACU = {
    version: 2,
    logEntries: frame.logEntries,
    ...(Object.keys(keptLegacyMap).length > 0 ? { perSheetCheckpoints: keptLegacyMap } : {}),
    ...(validatedTimelineEvents.length > 0 ? { sheetTimelineEvents: validatedTimelineEvents } : {}),
  };
  const ordered = getOrderedFrameSheetCheckpointRecords_ACU(syntheticFrame);

  return {
    validUntimed: ordered.filter(rec => rec.checkpoint.timeline === undefined).map(rec => rec.checkpoint),
    validTimeline: ordered.filter(rec => rec.checkpoint.timeline !== undefined).map(rec => rec.checkpoint),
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
  /** 已被可信记录（data_replace / DROP TABLE）显式移除的活跃表键集合；遇到根后无法归属坏记录时清空。 */
  const trustedRemovedSheetKeys = new Set<string>();
  /** 起点之前曾有可信内容证明存在过的表键集合（不含仅坏记录或从未出现的表）。 */
  const preRootTrustedSeenSheetKeys = new Set<string>();
  /** 起点前存在过可信内容、且不在起点存档与隐藏表中的已移除表键集合；起点存档内本身损坏的表不在此列。 */
  const rootRemovedSheetKeys = new Set<string>();
  const preRootHiddenBySheet = new Map<string, PreRootHiddenEvidence_ACU>();
  const preRootBadRecordsBySheet = new Map<string, V2UnreadableRecordEntry_ACU[]>();
  const records: V2UnreadableRecordEntry_ACU[] = [];
  /** 历史上在起点及之后出现过的全部无法归属坏记录（仅供报告与隐藏表保底，永不清空）。 */
  const unattributableAtOrAfterRootEntries: V2UnreadableRecordEntry_ACU[] = [];
  /** 当前活跃表状态仍受无法归属坏记录影响的明细（全有效 data_replace 后清空）。 */
  const activeUnattributableEntries: V2UnreadableRecordEntry_ACU[] = [];
  let hasAnyV2Trace = false;
  let hasUnattributableAtOrAfterRoot = false;
  let activeStateTaintedByUnattributable = false;
  let dslOrderUntrusted = false;
  /** 按单表推进期间，起点及之后是否已执行过 SQL（用于判断回退对象键序的 DSL 下标是否可信）。 */
  let executedSqlSinceRoot = false;

  const runtime: SqlReplayRuntime_ACU = {
    engine: new SqliteEngine(),
    syncBridge: null as unknown as SyncBridge,
    loaded: false,
    mode: 'js_materialized',
  };
  runtime.syncBridge = new SyncBridge(runtime.engine);

  /** 构建统一逻辑活跃表视图：完好活跃表 + 已冻结但仍占位的活跃表（不含隐藏表与已移除表）。 */
  const buildLogicalActiveState = (): TableDataObject_ACU => {
    const view: TableDataObject_ACU = {
      mate: deepClone_ACU(activeHealthyState.mate || createDefaultMate_ACU()),
    };
    for (const [key, tracker] of trackers) {
      if (tracker.visibility !== 'active') continue;
      const healthy = activeHealthyState[key];
      if (!tracker.broken && isPlainObject_ACU(healthy)) {
        view[key] = healthy as Sheet_ACU;
      } else if (tracker.logicalSheet) {
        view[key] = tracker.logicalSheet;
      } else if (tracker.lastUsableData) {
        view[key] = tracker.lastUsableData;
      }
    }
    return view;
  };

  /** 构建当前隐藏表视图（仅在活跃表未命中时作为别名补充）。 */
  const buildHiddenSheetsMap = (): Record<string, Sheet_ACU> => {
    const hidden: Record<string, Sheet_ACU> = {};
    for (const [key, tracker] of trackers) {
      if (tracker.visibility !== 'hidden') continue;
      const sheet = tracker.logicalSheet || tracker.lastUsableData;
      if (sheet) hidden[key] = sheet;
    }
    return hidden;
  };

  /**
   * 已有冻结表时，验证一条无法静态归属的 SQL 操作是否可证明绝不涉及任何冻结表。
   * 只有全部语句都成功解析且引用的每个表名要么属于完好表、要么属于本批新建/改名临时表
   * （且均不命中任何冻结表别名或歧义别名）时，才返回 true 允许试执行。
   */
  const canProveSqlDisjointFromFrozenSheets = (
    operation: Extract<TableMutationOperationV2_ACU, { kind: 'sql_batch' | 'sql_sheet_batch' }>,
    logicalActiveState: TableDataObject_ACU,
    hiddenSheets: Record<string, Sheet_ACU>,
  ): boolean => {
    if (!Array.isArray(operation.statements)) return false;
    const statements = normalizeSqlStatementsForReplay_ACU(operation.statements.map(item => String(item ?? '')));
    if (statements.length === 0) return false;

    const frozenSheets: Record<string, Sheet_ACU> = {};
    const frozenKeys = new Set<string>();
    for (const [key, tracker] of trackers) {
      if (!tracker.broken) continue;
      frozenKeys.add(key);
      const sheet = tracker.logicalSheet || tracker.lastUsableData;
      if (sheet) frozenSheets[key] = sheet;
    }
    if (frozenKeys.size === 0) return true;

    const frozenLookup = buildSingleLayerSheetAliasLookup_ACU(frozenSheets, identity);
    const frozenAliases = new Set<string>([
      ...frozenLookup.aliasToSheetKey.keys(),
      ...frozenLookup.ambiguousAliases,
    ]);
    for (const key of frozenKeys) {
      frozenAliases.add(key.toLowerCase());
      const shortKey = key.slice('sheet_'.length).toLowerCase();
      if (shortKey) frozenAliases.add(shortKey);
    }

    const extraAliases: Array<{ alias: string; sheetKey: string }> = [];
    if (operation.kind === 'sql_sheet_batch' && isSheetKey_ACU(operation.sheetKey)) {
      const primaryKey = redirectReplaySheetKey_ACU(identity, operation.sheetKey);
      if (frozenKeys.has(primaryKey)) return false;
      if (typeof operation.tableName === 'string' && operation.tableName.trim()) {
        const normTable = decodeSqlIdentifier_ACU(operation.tableName).normalize('NFKC').trim().toLocaleLowerCase('en-US');
        if (frozenAliases.has(normTable)) return false;
        extraAliases.push({ alias: operation.tableName, sheetKey: primaryKey });
      }
    }

    const lookup = buildKnownSheetAliasLookup_ACU(logicalActiveState, hiddenSheets, identity, extraAliases);
    const knownTableNames = new Set<string>([
      ...lookup.aliasToSheetKey.keys(),
      ...lookup.ambiguousAliases,
      ...frozenAliases,
    ]);
    const batchCreatedNames = new Set<string>();

    for (const stmt of statements) {
      const refs = collectSqlStatementTableReferences_ACU(stmt, { knownTableNames });
      if (refs === null) return false;
      // 存在冻结表时，DROP INDEX 等不携带表名的语句无法证明与冻结表无关。
      if (refs.length === 0) return false;
      const ddlInfo = extractDdlCreatedOrRenamedTableName_ACU(stmt);
      if (ddlInfo?.kind === 'create_table') {
        if (!ddlInfo.newName || frozenAliases.has(ddlInfo.newName) || lookup.ambiguousAliases.has(ddlInfo.newName)) {
          return false;
        }
        batchCreatedNames.add(ddlInfo.newName);
      }
      for (const ref of refs) {
        const norm = decodeSqlIdentifier_ACU(ref).normalize('NFKC').trim().toLocaleLowerCase('en-US');
        if (!norm || frozenAliases.has(norm) || lookup.ambiguousAliases.has(norm)) return false;
        if (batchCreatedNames.has(norm)) continue;
        const owner = lookup.aliasToSheetKey.get(norm);
        if (!owner || frozenKeys.has(owner)) return false;
      }
      if (ddlInfo?.kind === 'alter_rename') {
        if (!ddlInfo.newName || frozenAliases.has(ddlInfo.newName) || lookup.ambiguousAliases.has(ddlInfo.newName)) {
          return false;
        }
        batchCreatedNames.add(ddlInfo.newName);
      }
    }
    return true;
  };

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
        logicalSheet: null,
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

  /** 坏表或受无法归属记录波及的表在重新获得完整定义的可信快照后，从该处恢复推进（坏记录仍留存明细）。 */
  const unfreezeTrackerForCompleteRecovery = (tracker: InternalSheetTracker_ACU): void => {
    tracker.broken = false;
    tracker.affectedByUnattributableRecord = false;
    tracker.missingFromMessageIndex = undefined;
    tracker.missingFromAiFloor = undefined;
  };

  /** 无法归属坏记录之后以不完整记录（如仅表头 schema_change）引入的新表：标 partial 并冻结，补齐 missingFrom 与关联坏记录。 */
  const freezeNewTrackerFromUnattributable = (
    tracker: InternalSheetTracker_ACU,
    sourceEntries: readonly V2UnreadableRecordEntry_ACU[] = activeUnattributableEntries,
  ): void => {
    if (sourceEntries.length === 0) return;
    tracker.affectedByUnattributableRecord = true;
    tracker.broken = true;
    if (tracker.missingFromMessageIndex === undefined) {
      const firstKnownFloorEntry = sourceEntries.find(item => item.messageIndex >= 0);
      if (firstKnownFloorEntry) {
        tracker.missingFromMessageIndex = firstKnownFloorEntry.messageIndex;
        tracker.missingFromAiFloor = firstKnownFloorEntry.aiFloor;
      }
    }
    for (const bad of sourceEntries) {
      if (!tracker.unreadableRecords.includes(bad)) {
        tracker.unreadableRecords.push(bad);
      }
    }
  };

  const syncTrackersFromState = (
    sourceState: TableDataObject_ACU,
    updateFloor?: { messageIndex: number; aiFloor: number; targetKeys?: ReadonlySet<string> },
  ): void => {
    for (const [key, raw] of Object.entries(sourceState)) {
      if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
      const sheet = raw as Sheet_ACU;
      const tracker = ensureTracker(key, 'active');
      if (tracker.broken) continue;
      tracker.visibility = 'active';
      tracker.sheetName = String(sheet.name || tracker.sheetName || key);
      const cloned = deepClone_ACU(sheet);
      tracker.lastUsableData = cloned;
      tracker.logicalSheet = deepClone_ACU(cloned);
      knownSheetDefinitions[key] = deepClone_ACU(cloned);
      if (updateFloor && (!updateFloor.targetKeys || updateFloor.targetKeys.has(key))) {
        tracker.lastUsableMessageIndex = updateFloor.messageIndex;
        tracker.lastUsableAiFloor = updateFloor.aiFloor;
      }
    }
  };

  const syncIdentityRedirectsOnTrackers = (): void => {
    let removedHealthy = false;
    for (const [fromKey] of identity.keyRedirects) {
      const toKey = redirectReplaySheetKey_ACU(identity, fromKey);
      if (fromKey === toKey) continue;
      if (Object.prototype.hasOwnProperty.call(activeHealthyState, fromKey)) {
        delete activeHealthyState[fromKey];
        removedHealthy = true;
      }
      const fromTracker = trackers.get(fromKey);
      if (!fromTracker) continue;
      const targetTracker = ensureTracker(toKey, fromTracker.visibility);
      if (!targetTracker.lastUsableData && fromTracker.lastUsableData) {
        targetTracker.lastUsableData = fromTracker.lastUsableData;
        targetTracker.lastUsableMessageIndex = fromTracker.lastUsableMessageIndex;
        targetTracker.lastUsableAiFloor = fromTracker.lastUsableAiFloor;
      }
      if (!targetTracker.logicalSheet && fromTracker.logicalSheet) {
        targetTracker.logicalSheet = fromTracker.logicalSheet;
      }
      if (fromTracker.broken) {
        if (!targetTracker.broken) {
          targetTracker.broken = true;
          targetTracker.missingFromMessageIndex = fromTracker.missingFromMessageIndex;
          targetTracker.missingFromAiFloor = fromTracker.missingFromAiFloor;
        }
        if (Object.prototype.hasOwnProperty.call(activeHealthyState, toKey)) {
          delete activeHealthyState[toKey];
          removedHealthy = true;
        }
      }
      targetTracker.affectedByUnattributableRecord = targetTracker.affectedByUnattributableRecord
        || fromTracker.affectedByUnattributableRecord;
      targetTracker.unreadableRecords.push(...fromTracker.unreadableRecords);
      trackers.delete(fromKey);
    }
    if (removedHealthy && runtime.loaded) {
      disposeSqlReplayRuntime_ACU(runtime);
    }
  };

  /** 在统一逻辑活跃表视图上执行同名身份归并，确保冻结表参与归并且不回流到 activeHealthyState。 */
  const mergeLogicalSameNameIdentities = (stage: string): void => {
    const logicalCandidate = deepClone_ACU(buildLogicalActiveState());
    mergeSameNameSheetIdentitiesForReplay_ACU(logicalCandidate, identity, stage);
    syncIdentityRedirectsOnTrackers();
    for (const [key, raw] of Object.entries(logicalCandidate)) {
      if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
      const tracker = trackers.get(key);
      if (tracker?.broken) {
        if (Object.prototype.hasOwnProperty.call(activeHealthyState, key)) {
          delete activeHealthyState[key];
          if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
        }
        continue;
      }
      activeHealthyState[key] = deepClone_ACU(raw as Sheet_ACU);
    }
  };

  const doesBadEntryInvalidateDslOrder = (
    entry: V2UnreadableRecordEntry_ACU,
    invalidatesDslOrder?: boolean,
  ): boolean => {
    if (entry.scope !== 'at_or_after_root') return false;
    if (invalidatesDslOrder) return true;
    if (entry.attribution === 'unattributable') return true;
    if (
      entry.artifactKind === 'isolated_container'
      || entry.artifactKind === 'isolation_slot'
      || entry.artifactKind === 'storage_frame'
      || entry.artifactKind === 'full_checkpoint'
      || entry.artifactKind === 'per_sheet_checkpoint'
      || entry.artifactKind === 'sheet_timeline_event'
      || entry.artifactKind === 'log_entry'
    ) {
      return true;
    }
    if (
      entry.operationKind === 'data_replace'
      || entry.operationKind === 'sheet_replace'
      || entry.operationKind === 'sheet_schema_migrate'
      || entry.operationKind === 'meta_update'
    ) {
      return true;
    }
    return false;
  };

  const recordBadEntry = (
    entry: V2UnreadableRecordEntry_ACU,
    options?: { invalidatesDslOrder?: boolean },
  ): void => {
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

    if (doesBadEntryInvalidateDslOrder(entry, options?.invalidatesDslOrder)) {
      dslOrderUntrusted = true;
    }

    if (entry.attribution === 'unattributable') {
      if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
      hasUnattributableAtOrAfterRoot = true;
      activeStateTaintedByUnattributable = true;
      unattributableAtOrAfterRootEntries.push(entry);
      activeUnattributableEntries.push(entry);
      trustedRemovedSheetKeys.clear();
      rootRemovedSheetKeys.clear();
      for (const tracker of trackers.values()) {
        tracker.affectedByUnattributableRecord = true;
        if (!tracker.broken) {
          if (isPlainObject_ACU(activeHealthyState[tracker.sheetKey])) {
            const snapshot = deepClone_ACU(activeHealthyState[tracker.sheetKey] as Sheet_ACU);
            tracker.lastUsableData = snapshot;
            tracker.logicalSheet = deepClone_ACU(snapshot);
          }
          tracker.broken = true;
          if (entry.messageIndex >= 0) {
            tracker.missingFromMessageIndex = entry.messageIndex;
            tracker.missingFromAiFloor = entry.aiFloor;
          }
        }
        tracker.unreadableRecords.push(entry);
      }
      for (const key of Object.keys(activeHealthyState)) {
        if (isSheetKey_ACU(key)) delete activeHealthyState[key];
      }
      return;
    }

    // single_sheet / multi_sheet 根后损坏：仅冻结受影响表，其他表保持推进；
    // 冻结表从 activeHealthyState 移除，但保留在 trackers.logicalSheet 中继续占位。
    let removedAnyActive = false;
    for (const rawKey of entry.sheetKeys) {
      const sheetKey = redirectReplaySheetKey_ACU(identity, rawKey);
      const tracker = ensureTracker(sheetKey, entry.isHiddenSheetArtifact ? 'hidden' : 'active');
      if (entry.isHiddenSheetArtifact) {
        tracker.visibility = 'hidden';
      }
      if (!tracker.broken) {
        if (isPlainObject_ACU(activeHealthyState[sheetKey])) {
          const snapshot = deepClone_ACU(activeHealthyState[sheetKey] as Sheet_ACU);
          tracker.lastUsableData = snapshot;
          tracker.logicalSheet = deepClone_ACU(snapshot);
          tracker.sheetName = String(snapshot.name || tracker.sheetName || sheetKey);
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

  /**
   * 同步 SQLite 执行后的导出结果到 activeHealthyState 与对应 tracker。
   * 仅当严格导出成功时才推进 lastUsableData 与 lastUsableMessageIndex/AiFloor；
   * 导出异常时直接抛出交由调用方 dispose 运行时并记录坏记录，绝不吞错。
   */
  const syncAndCommitAfterSqlOp = (
    messageIndex: number,
    aiFloor: number,
    targetKeys: readonly string[],
    beforeSnapshot?: TableDataObject_ACU,
  ): void => {
    const exported = getExportedSqlReplayRuntimeState_ACU(runtime, activeHealthyState);
    const targetSet = new Set(targetKeys.map(key => redirectReplaySheetKey_ACU(identity, key)));

    // 若 SQL（如 DROP TABLE）移除了某活跃表，同步从 activeHealthyState 与 trackers 移除，避免复活，并记为可信移除。
    for (const existingKey of Object.keys(activeHealthyState)) {
      if (!isSheetKey_ACU(existingKey)) continue;
      if (!Object.prototype.hasOwnProperty.call(exported, existingKey)) {
        delete activeHealthyState[existingKey];
        trustedRemovedSheetKeys.add(existingKey);
        const removedTracker = trackers.get(existingKey);
        if (removedTracker && removedTracker.visibility === 'active') {
          trackers.delete(existingKey);
        }
      }
    }

    for (const [key, raw] of Object.entries(exported)) {
      if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
      const sheet = raw as Sheet_ACU;
      trustedRemovedSheetKeys.delete(key);
      activeHealthyState[key] = deepClone_ACU(sheet);
      const tracker = ensureTracker(key, 'active');
      if (tracker.broken) continue;
      tracker.visibility = 'active';
      tracker.sheetName = String(sheet.name || tracker.sheetName || key);
      const cloned = deepClone_ACU(sheet);
      tracker.lastUsableData = cloned;
      tracker.logicalSheet = deepClone_ACU(cloned);
      knownSheetDefinitions[key] = deepClone_ACU(cloned);
      let shouldAdvanceFloor = targetSet.size === 0 || targetSet.has(key);
      if (beforeSnapshot && targetSet.size === 0) {
        const beforeSheet = beforeSnapshot[key];
        shouldAdvanceFloor = !beforeSheet || JSON.stringify(beforeSheet) !== JSON.stringify(cloned);
      }
      if (shouldAdvanceFloor) {
        tracker.lastUsableMessageIndex = messageIndex;
        tracker.lastUsableAiFloor = aiFloor;
      }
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
        } else {
          for (const cpKey of Object.keys(cp.data).filter(isSheetKey_ACU)) {
            if (validateSingleSheet_ACU(cpKey, cp.data[cpKey], `pre-root base ${cpKey}`, 'checkpoint').ok) {
              preRootTrustedSeenSheetKeys.add(cpKey);
            }
          }
        }
      }

      const parsedCps = parseFrameSheetCheckpointsPerRecord_ACU(frame, messageIndex, aiFloor, 'before_root', identity);
      for (const bad of parsedCps.badRecords) recordBadEntry(bad);
      for (const cp of parsedCps.validUntimed) {
        preRootTrustedSeenSheetKeys.add(cp.sheetKey);
      }
      for (const cp of parsedCps.validTimeline) {
        preRootTrustedSeenSheetKeys.add(cp.sheetKey);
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

      // 收集起点前日志中具备可信内容的 data_replace / sheet_replace 作为“曾经存在过”的证据
      const rawPreRootEntries = (frame as any).logEntries;
      const preRootEntries = Array.isArray(rawPreRootEntries)
        ? rawPreRootEntries
        : (isPlainObject_ACU(rawPreRootEntries) ? [rawPreRootEntries] : []);
      for (const preEntry of preRootEntries) {
        if (!isPlainObject_ACU(preEntry)) continue;
        if (Array.isArray(preEntry.operations)) {
          for (const preOp of preEntry.operations) {
            if (!isPlainObject_ACU(preOp)) continue;
            if (preOp.kind === 'data_replace' && isPlainObject_ACU(preOp.data)) {
              for (const k of Object.keys(preOp.data).filter(isSheetKey_ACU)) {
                if (validateSingleSheet_ACU(k, preOp.data[k], `pre-root data_replace ${k}`, 'historical').ok) {
                  preRootTrustedSeenSheetKeys.add(k);
                }
              }
            } else if (preOp.kind === 'sheet_replace' && isSheetKey_ACU(preOp.sheetKey)) {
              if (validateSingleSheet_ACU(preOp.sheetKey, preOp.sheet, `pre-root sheet_replace ${preOp.sheetKey}`, 'historical').ok) {
                preRootTrustedSeenSheetKeys.add(preOp.sheetKey);
              }
            }
          }
        } else if (Array.isArray(preEntry.patches)) {
          for (const prePatch of preEntry.patches) {
            if (!isPlainObject_ACU(prePatch)) continue;
            if (prePatch.kind === 'sheet_replace' && isSheetKey_ACU(prePatch.sheetKey)) {
              if (validateSingleSheet_ACU(prePatch.sheetKey, prePatch.sheet, `pre-root legacy sheet_replace ${prePatch.sheetKey}`, 'historical').ok) {
                preRootTrustedSeenSheetKeys.add(prePatch.sheetKey);
              }
            }
          }
        }
      }

      for (const badLog of inspectPreRootLogsStructurally_ACU(frame, messageIndex, aiFloor, identity)) {
        recordBadEntry(badLog);
      }
    }

    // 计算“起点存档明确移除”的表集合：
    // 起点之前有可信内容证明存在过、既不在起点存档键集中（含起点存档中损坏的键）也不在根前隐藏表集合中的表。
    const rootBaseDataForRemovalCheck: Record<string, any> | null = transitionRef
      ? cloneSpv79TransitionData_ACU(transitionRef.checkpoint)
      : (baseKind === 'full_checkpoint' && isPlainObject_ACU(checkpointRef?.frame.checkpoint?.data)
        ? checkpointRef!.frame.checkpoint!.data
        : (baseKind === 'replacement_anchor' && isPlainObject_ACU(replacementAnchorCursor?.data)
          ? replacementAnchorCursor!.data
          : null));
    if (isPlainObject_ACU(rootBaseDataForRemovalCheck) && Object.keys(rootBaseDataForRemovalCheck).some(isSheetKey_ACU)) {
      const rootBaseKeySet = new Set(Object.keys(rootBaseDataForRemovalCheck).filter(isSheetKey_ACU));
      for (const preKey of preRootTrustedSeenSheetKeys) {
        if (rootBaseKeySet.has(preKey)) continue;
        if (preRootHiddenBySheet.has(preKey)) continue;
        rootRemovedSheetKeys.add(preKey);
      }
    }

    // ── Phase 1.5：起点及之后的结构预检 + 严格回放优先快路径 ──
    // 先检查起点及之后的容器、数据槽、存储帧、完整存档、单表快照与日志容器结构；
    // 严格回放收集帧时会跳过损坏帧，因此必须在结构预检通过后才能采用严格回放结果。
    interface StrictReplayFailureInfo_ACU {
      reason: string;
      /** 仅在可确证失败楼层时 >= 0；拿不到准确楼层时为 -1，绝不编造成别的楼层。 */
      messageIndex: number;
      aiFloor: number;
      isOperationError: boolean;
      seq?: number;
      operationIndex?: number;
      operationKind?: string;
      lastAppliedSeqInFrame?: number;
      expectedEntrySeqInFrame?: number;
    }
    let strictReplayFailure: StrictReplayFailureInfo_ACU | null = null;
    let usedStrictReplayFastPath = false;
    if (baseKind !== 'none') {
      let hasAtOrAfterRootStructuralIssue = false;
      const absorbedBeforeRootBadRecords: V2UnreadableRecordEntry_ACU[] = [];
      const timelineByMessageIndex = new Map<number, TableSheetCheckpointV2_ACU[]>();
      const probeIdentity = createReplayIdentityMergeContext_ACU(headerOnlyTemplate);
      const seenSheetKeysInPreCheck = new Set<string>(preRootHiddenBySheet.keys());
      let sawDynamicSqlCreateTable = false;
      const seedPreCheckBaseKeys = (baseObj: unknown): void => {
        if (!isPlainObject_ACU(baseObj)) return;
        for (const k of Object.keys(baseObj)) {
          if (isSheetKey_ACU(k)) seenSheetKeysInPreCheck.add(k);
        }
      };
      const validateCheckpointBaseInPreCheck = (baseObj: unknown, mode: 'checkpoint' | 'historical'): boolean => {
        if (!isPlainObject_ACU(baseObj)) return false;
        const keys = Object.keys(baseObj).filter(isSheetKey_ACU);
        if (keys.length === 0) return false;
        for (const k of keys) {
          if (!validateSingleSheet_ACU(k, baseObj[k], `precheck base ${k}`, mode).ok) {
            return false;
          }
        }
        return true;
      };
      if (transitionRef) {
        if (!validateCheckpointBaseInPreCheck(transitionRef.checkpoint.data, 'checkpoint')) {
          hasAtOrAfterRootStructuralIssue = true;
        } else {
          seedPreCheckBaseKeys(transitionRef.checkpoint.data);
        }
      } else if (baseKind === 'full_checkpoint' && checkpointRef?.frame.checkpoint) {
        if (!validateCheckpointBaseInPreCheck(checkpointRef.frame.checkpoint.data, 'checkpoint')) {
          hasAtOrAfterRootStructuralIssue = true;
        } else {
          seedPreCheckBaseKeys(checkpointRef.frame.checkpoint.data);
        }
      } else if (baseKind === 'replacement_anchor' && replacementAnchorCursor) {
        if (!validateCheckpointBaseInPreCheck(replacementAnchorCursor.data, 'checkpoint')) {
          hasAtOrAfterRootStructuralIssue = true;
        } else {
          seedPreCheckBaseKeys(replacementAnchorCursor.data);
        }
      }

      for (let messageIndex = Math.max(0, effectiveRootMessageIndex); !hasAtOrAfterRootStructuralIssue && messageIndex <= maxMessageIndex; messageIndex += 1) {
        const message = chat[messageIndex];
        if (!message || message.is_user) continue;
        const aiFloor = aiFloorByMessageIndex.get(messageIndex) ?? 0;

        const containerInspection = inspectIsolatedDataContainer_ACU(message);
        if (containerInspection.status === 'corrupt') {
          hasAnyV2Trace = true;
          hasAtOrAfterRootStructuralIssue = true;
          break;
        }
        if (containerInspection.status === 'valid') {
          const rawTag = containerInspection.container[isolationKey];
          if (rawTag !== undefined && rawTag !== null && !isPlainObject_ACU(rawTag)) {
            hasAnyV2Trace = true;
            hasAtOrAfterRootStructuralIssue = true;
            break;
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
            if (absorbedByTransition) {
              absorbedBeforeRootBadRecords.push({
                messageIndex,
                aiFloor,
                scope: 'before_root',
                artifactKind: 'storage_frame',
                attribution: 'unattributable',
                sheetKeys: [],
                reason: '该楼层的 V2 存储帧结构损坏，无法解析',
              });
              continue;
            }
            hasAtOrAfterRootStructuralIssue = true;
            break;
          }
          continue;
        }

        const frame = tagData.storageFrame;
        if (absorbedByTransition) continue;

        if (frame.checkpoint !== undefined) {
          const cp = frame.checkpoint as any;
          if (!isPlainObject_ACU(cp) || cp.kind !== 'full' || !validateCheckpointBaseInPreCheck(cp.data, 'checkpoint')) {
            hasAtOrAfterRootStructuralIssue = true;
            break;
          }
        }

        const parsedCps = parseFrameSheetCheckpointsPerRecord_ACU(frame, messageIndex, aiFloor, 'at_or_after_root', probeIdentity);
        if (parsedCps.badRecords.length > 0) {
          hasAtOrAfterRootStructuralIssue = true;
          break;
        }
        for (const cp of parsedCps.validUntimed) seenSheetKeysInPreCheck.add(cp.sheetKey);
        for (const cp of parsedCps.validTimeline) seenSheetKeysInPreCheck.add(cp.sheetKey);
        if (parsedCps.validTimeline.length > 0) {
          timelineByMessageIndex.set(messageIndex, parsedCps.validTimeline);
        }

        let entries: TableMutationLogEntryV2_ACU[] = [];
        try {
          entries = getReplayOrderedFrameLogEntries_ACU(frame, { warnOnRepair: false });
        } catch {
          hasAtOrAfterRootStructuralIssue = true;
          break;
        }

        const isAnchorFrame = replacementAnchorCursor?.messageIndex === messageIndex;
        for (const entry of entries) {
          if (isAnchorFrame && entry.seq < replacementAnchorCursor!.seq) continue;
          const rawOps = (entry as any).operations;
          const rawPatches = (entry as any).patches;
          if (rawOps !== undefined && !Array.isArray(rawOps)) {
            hasAtOrAfterRootStructuralIssue = true;
            break;
          }
          if (rawPatches !== undefined && !Array.isArray(rawPatches)) {
            hasAtOrAfterRootStructuralIssue = true;
            break;
          }
          if (Array.isArray(rawOps) && rawOps.length > 0) {
            for (let opIndex = 0; opIndex < rawOps.length; opIndex += 1) {
              if (transitionRef && !isAfterSpv79TransitionCutoff_ACU(
                messageIndex, entry.seq, opIndex, transitionRef.checkpoint,
              )) continue;
              if (isAnchorFrame
                && entry.seq === replacementAnchorCursor!.seq
                && opIndex <= replacementAnchorCursor!.operationIndex) {
                continue;
              }
              const op = rawOps[opIndex];
              if (!isPlainObject_ACU(op) || typeof op.kind !== 'string') {
                hasAtOrAfterRootStructuralIssue = true;
                break;
              }
              if ((op.kind === 'sql_sheet_batch' || op.kind === 'sql_batch') && !Array.isArray(op.statements)) {
                hasAtOrAfterRootStructuralIssue = true;
                break;
              }
              if (op.kind === 'table_edit_dsl' && typeof op.text !== 'string') {
                hasAtOrAfterRootStructuralIssue = true;
                break;
              }
              if (op.kind === 'data_replace') {
                if (!isPlainObject_ACU(op.data)) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
                const replaceSheetKeys = Object.keys(op.data).filter(isSheetKey_ACU);
                if (replaceSheetKeys.length === 0) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
                let hasBadSheetInReplace = false;
                for (const rk of replaceSheetKeys) {
                  if (!validateSingleSheet_ACU(rk, op.data[rk], `data_replace ${rk}`, 'historical').ok) {
                    hasBadSheetInReplace = true;
                    break;
                  }
                }
                if (hasBadSheetInReplace) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
                seedPreCheckBaseKeys(op.data);
              } else if (op.kind === 'sheet_replace') {
                if (!isSheetKey_ACU(op.sheetKey)
                  || !validateSingleSheet_ACU(op.sheetKey, op.sheet, `sheet_replace@${op.sheetKey}`, 'historical').ok) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
                seenSheetKeysInPreCheck.add(op.sheetKey);
              } else if ((op.kind === 'sql_batch' || op.kind === 'sql_sheet_batch')
                && Array.isArray(op.statements)
                && op.statements.some((s: unknown) => /^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\b/i.test(String(s ?? '')))) {
                sawDynamicSqlCreateTable = true;
              } else if (op.kind === 'row_upsert' || op.kind === 'row_delete' || op.kind === 'meta_update' || op.kind === 'sheet_schema_migrate') {
                const isPatchOnRootRemovedSheet = (op.kind === 'row_upsert' || op.kind === 'row_delete' || op.kind === 'meta_update')
                  && isSheetKey_ACU(op.sheetKey)
                  && rootRemovedSheetKeys.has(op.sheetKey);
                if (!isSheetKey_ACU(op.sheetKey) || (!sawDynamicSqlCreateTable && !seenSheetKeysInPreCheck.has(op.sheetKey) && !isPatchOnRootRemovedSheet)) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
              }
            }
            if (hasAtOrAfterRootStructuralIssue) break;
          } else if (Array.isArray(rawPatches) && rawPatches.length > 0) {
            if (transitionRef && !isEntryAfterSpv79TransitionCutoff_ACU(
              messageIndex, entry.seq, transitionRef.checkpoint,
            )) continue;
            if (isAnchorFrame && entry.seq === replacementAnchorCursor!.seq) continue;
            for (const patch of rawPatches) {
              if (!isPlainObject_ACU(patch)
                || typeof patch.kind !== 'string'
                || !KNOWN_LEGACY_PATCH_KINDS_ACU.has(patch.kind)
                || !isSheetKey_ACU(patch.sheetKey)) {
                hasAtOrAfterRootStructuralIssue = true;
                break;
              }
              if (patch.kind === 'sheet_replace') {
                if (!validateSingleSheet_ACU(patch.sheetKey, patch.sheet, `legacy sheet_replace@${patch.sheetKey}`, 'historical').ok) {
                  hasAtOrAfterRootStructuralIssue = true;
                  break;
                }
                seenSheetKeysInPreCheck.add(patch.sheetKey);
              } else if ((patch.kind === 'row_upsert' || patch.kind === 'row_delete' || patch.kind === 'meta_update')
                && !sawDynamicSqlCreateTable
                && !seenSheetKeysInPreCheck.has(patch.sheetKey)
                && !rootRemovedSheetKeys.has(patch.sheetKey)) {
                hasAtOrAfterRootStructuralIssue = true;
                break;
              }
            }
            if (hasAtOrAfterRootStructuralIssue) break;
          }
        }
        if (hasAtOrAfterRootStructuralIssue) break;
      }

      if (!hasAtOrAfterRootStructuralIssue) {
        const strictChatClone = deepClone_ACU(chat);
        const strictStartMessageIndex = transitionRef ? transitionRef.messageIndex : effectiveRootMessageIndex;
        const replayFrameIndices = frameRefs
          .filter(ref => ref.messageIndex >= strictStartMessageIndex && ref.messageIndex <= maxMessageIndex)
          .map(ref => ref.messageIndex);
        const captureSink = new Map<number, TableReplayResultV2_ACU>();
        let lastStrictAppliedPoint: { messageIndex: number; seq: number } | null = null;
        let strictResult: TableReplayResultV2_ACU | null = null;
        try {
          strictResult = await loadTableStateFromFramesV2Detailed_ACU(strictChatClone, isolationKey, {
            updateRuntimeState: false,
            compatibilityMode: 'disabled',
            allowTemporaryTemplateBaseline: false,
            backgroundFixation: 'skip',
            maxMessageIndex,
            captureBoundaries: replayFrameIndices,
            captureSink,
            onEntryApplied: ({ messageIndex: appliedMsgIdx, entry: appliedEntry }) => {
              lastStrictAppliedPoint = { messageIndex: appliedMsgIdx, seq: appliedEntry.seq };
            },
          });
        } catch (strictError) {
          strictResult = null;
          const sanitizedReason = getErrorReason_ACU(strictError);
          if (strictError instanceof V2ReplayOperationError_ACU) {
            strictReplayFailure = {
              reason: sanitizedReason,
              messageIndex: strictError.messageIndex,
              aiFloor: aiFloorByMessageIndex.get(strictError.messageIndex) ?? 0,
              isOperationError: true,
              seq: strictError.seq,
              operationIndex: strictError.operationIndex,
              operationKind: strictError.kind,
            };
          } else {
            const firstUncapturedIdx = replayFrameIndices.findIndex(m => !captureSink.has(m));
            let failingMessageIndex = -1;
            if (firstUncapturedIdx > 0) {
              // 前一帧边界已在 captureSink 中捕获，故异常必定发生于该帧处理阶段。
              failingMessageIndex = replayFrameIndices[firstUncapturedIdx];
            } else if (firstUncapturedIdx === 0) {
              const firstFrameMsgIdx = replayFrameIndices[0];
              if (firstFrameMsgIdx === strictStartMessageIndex
                || lastStrictAppliedPoint?.messageIndex === firstFrameMsgIdx) {
                failingMessageIndex = firstFrameMsgIdx;
              }
            }
            let lastAppliedSeqInFrame: number | undefined;
            let expectedEntrySeqInFrame: number | undefined;
            if (failingMessageIndex >= 0) {
              if (lastStrictAppliedPoint?.messageIndex === failingMessageIndex) {
                lastAppliedSeqInFrame = lastStrictAppliedPoint.seq;
              }
              const failingRef = frameRefs.find(ref => ref.messageIndex === failingMessageIndex);
              if (failingRef) {
                try {
                  const orderedEntries = getReplayOrderedFrameLogEntries_ACU(failingRef.frame, { warnOnRepair: false });
                  const isAnchor = replacementAnchorCursor?.messageIndex === failingMessageIndex;
                  const nextEntry = orderedEntries.find(e => (
                    (!isAnchor || e.seq >= replacementAnchorCursor!.seq)
                    && (lastAppliedSeqInFrame === undefined || e.seq > lastAppliedSeqInFrame)
                  ));
                  if (nextEntry) expectedEntrySeqInFrame = nextEntry.seq;
                } catch {
                  // 忽略，保留 expectedEntrySeqInFrame 为 undefined
                }
              }
            }
            strictReplayFailure = {
              reason: sanitizedReason,
              messageIndex: failingMessageIndex,
              aiFloor: failingMessageIndex >= 0 ? (aiFloorByMessageIndex.get(failingMessageIndex) ?? 0) : 0,
              isOperationError: false,
              ...(lastAppliedSeqInFrame !== undefined ? { lastAppliedSeqInFrame } : {}),
              ...(expectedEntrySeqInFrame !== undefined ? { expectedEntrySeqInFrame } : {}),
            };
          }
        }

        if (strictResult
          && !strictResult.compatibilityRepairs?.length
          && !strictResult.requiresCheckpointConvergence) {
          for (const bad of absorbedBeforeRootBadRecords) recordBadEntry(bad);
          for (const remap of strictResult.identityMerges || []) {
            registerReplayKeyRedirect_ACU(identity, remap.fromKey, remap.toKey);
          }

          const resolveFinalKey = (rawKey: string): string => redirectReplaySheetKey_ACU(identity, rawKey);
          const hiddenByKey = new Map<string, PreRootHiddenEvidence_ACU>();
          for (const [hiddenKey, hidden] of preRootHiddenBySheet) {
            const rk = resolveFinalKey(hiddenKey);
            hiddenByKey.set(rk, { ...hidden, sheetKey: rk, data: deepClone_ACU(hidden.data) });
          }

          const trustedSeenAtOrAfterRootKeys = new Set<string>();

          const recordInitialBase = (baseObj: unknown): void => {
            if (!isPlainObject_ACU(baseObj)) return;
            for (const rawKey of Object.keys(baseObj).filter(isSheetKey_ACU)) {
              const rawSheet = baseObj[rawKey];
              if (!isPlainObject_ACU(rawSheet)) continue;
              const rk = resolveFinalKey(rawKey);
              trustedSeenAtOrAfterRootKeys.add(rk);
              hiddenByKey.delete(rk);
            }
          };

          if (transitionRef) {
            recordInitialBase(cloneSpv79TransitionData_ACU(transitionRef.checkpoint));
          } else if (baseKind === 'full_checkpoint' && checkpointRef?.frame.checkpoint) {
            recordInitialBase(checkpointRef.frame.checkpoint.data);
          } else if (baseKind === 'replacement_anchor' && replacementAnchorCursor) {
            recordInitialBase(replacementAnchorCursor.data);
          }

          for (const m of replayFrameIndices) {
            const mFloor = aiFloorByMessageIndex.get(m) ?? 0;
            const isAnchorFrame = replacementAnchorCursor?.messageIndex === m;
            const frameTimeline = timelineByMessageIndex.get(m) || [];
            for (const cp of frameTimeline) {
              if (isAnchorFrame && cp.timeline!.afterSeq < replacementAnchorCursor!.seq) continue;
              const rk = resolveFinalKey(cp.sheetKey);
              if (cp.timeline!.kind === 'sheet_hide') {
                hiddenByKey.set(rk, {
                  sheetKey: rk,
                  data: deepClone_ACU(cp.data),
                  messageIndex: m,
                  aiFloor: mFloor,
                  ...(typeof cp.hideSourcePresetName === 'string' && cp.hideSourcePresetName.trim()
                    ? { hideSourcePresetName: cp.hideSourcePresetName }
                    : {}),
                  ...(typeof cp.createdAt === 'number' && Number.isFinite(cp.createdAt)
                    ? { createdAt: cp.createdAt }
                    : {}),
                });
              } else {
                hiddenByKey.delete(rk);
              }
            }

            const snapData = captureSink.get(m)?.data;
            if (snapData && isPlainObject_ACU(snapData)) {
              for (const rawKey of Object.keys(snapData).filter(isSheetKey_ACU)) {
                const rawSheet = snapData[rawKey];
                if (!isPlainObject_ACU(rawSheet)) continue;
                const rk = resolveFinalKey(rawKey);
                trustedSeenAtOrAfterRootKeys.add(rk);
                hiddenByKey.delete(rk);
              }
            }
          }

          if (isPlainObject_ACU(strictResult.data.mate)) {
            activeHealthyState.mate = deepClone_ACU(strictResult.data.mate) as Mate_ACU;
          }
          const finalActiveKeys = new Set<string>();
          for (const [key, raw] of Object.entries(strictResult.data)) {
            if (!isSheetKey_ACU(key) || !isPlainObject_ACU(raw)) continue;
            finalActiveKeys.add(key);
            hiddenByKey.delete(key);
            const sheet = deepClone_ACU(raw as Sheet_ACU);
            const tracker = ensureTracker(key, 'active');
            tracker.visibility = 'active';
            tracker.sheetName = String(sheet.name || key);
            tracker.lastUsableData = sheet;
            tracker.logicalSheet = deepClone_ACU(sheet);
            knownSheetDefinitions[key] = deepClone_ACU(sheet);
          }

          for (const [hiddenKey, hidden] of hiddenByKey) {
            if (finalActiveKeys.has(hiddenKey)) continue;
            const tracker = ensureTracker(hiddenKey, 'hidden');
            tracker.visibility = 'hidden';
            tracker.sheetName = String(hidden.data.name || hiddenKey);
            tracker.lastUsableData = deepClone_ACU(hidden.data);
            tracker.logicalSheet = deepClone_ACU(hidden.data);
            tracker.lastUsableMessageIndex = hidden.messageIndex;
            tracker.lastUsableAiFloor = hidden.aiFloor;
            tracker.hideSourcePresetName = hidden.hideSourcePresetName;
            tracker.lastTimelineCreatedAt = hidden.createdAt;
            tracker.lastTimelineMessageIndex = hidden.messageIndex;
            knownSheetDefinitions[hiddenKey] = deepClone_ACU(hidden.data);
          }

          for (const seenKey of trustedSeenAtOrAfterRootKeys) {
            if (!finalActiveKeys.has(seenKey) && !hiddenByKey.has(seenKey)) {
              trustedRemovedSheetKeys.add(seenKey);
            }
          }

          usedStrictReplayFastPath = true;
        }
      }
    }

    // ── Phase 2：装载根前隐藏表 + 建立当前回放起点基底（仅严格回放不可直接采用时走按单表推进） ──
    if (!usedStrictReplayFastPath) {
    for (const [hiddenKey, hidden] of preRootHiddenBySheet) {
      const tracker = ensureTracker(hiddenKey, 'hidden');
      tracker.visibility = 'hidden';
      tracker.sheetName = String(hidden.data.name || hiddenKey);
      tracker.lastUsableData = deepClone_ACU(hidden.data);
      tracker.logicalSheet = deepClone_ACU(hidden.data);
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
        tracker.logicalSheet = deepClone_ACU(validated.sheet);
        tracker.lastUsableMessageIndex = baseMessageIndex;
        tracker.lastUsableAiFloor = baseAiFloor;
      }
      mergeLogicalSameNameIdentities('k3a-base');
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
    const applySingleSheetCheckpoint = (
      checkpoint: TableSheetCheckpointV2_ACU,
      messageIndex: number,
      aiFloor: number,
      batchContext?: CommitBatchIdentityContext_ACU | null,
    ): void => {
      const targetKey = redirectReplaySheetKey_ACU(identity, checkpoint.sheetKey);
      const isHeaderOnlySchemaChange = isHeaderOnlySchemaChangeCheckpoint_ACU(checkpoint);
      const logicalCandidate = deepClone_ACU(buildLogicalActiveState());

      if (checkpoint.timeline?.kind === 'sheet_hide') {
        // 与严格回放 / 生命周期推导同口径：只隐藏已登记重定向对应的表键，
        // 不再跨表键按表名匹配其他活跃表。
        const resolvedKey = targetKey;
        syncIdentityRedirectsOnTrackers();
        if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
        delete activeHealthyState[resolvedKey];

        const existingTracker = trackers.get(resolvedKey);
        const tracker = ensureTracker(resolvedKey, 'hidden');
        tracker.visibility = 'hidden';
        tracker.lastTimelineMessageIndex = messageIndex;
        if (typeof checkpoint.createdAt === 'number' && Number.isFinite(checkpoint.createdAt)) {
          tracker.lastTimelineCreatedAt = checkpoint.createdAt;
        }
        if (typeof checkpoint.hideSourcePresetName === 'string' && checkpoint.hideSourcePresetName.trim()) {
          tracker.hideSourcePresetName = checkpoint.hideSourcePresetName;
        }

        // sheet_hide 一律转 hidden 并移出当前活跃表；
        // 若是仅表头的 schema_change 隐藏已冻结的坏表，保留其原最后可用内容与冻结状态。
        if (existingTracker?.broken && isHeaderOnlySchemaChange) {
          if (!tracker.logicalSheet) tracker.logicalSheet = deepClone_ACU(checkpoint.data);
          if (!tracker.sheetName || tracker.sheetName === resolvedKey) {
            tracker.sheetName = String(checkpoint.data.name || resolvedKey);
          }
          return;
        }

        if (!isHeaderOnlySchemaChange) {
          unfreezeTrackerForCompleteRecovery(tracker);
        } else if (!existingTracker && hasUnattributableAtOrAfterRoot) {
          freezeNewTrackerFromUnattributable(tracker, unattributableAtOrAfterRootEntries);
        }
        tracker.sheetName = String(checkpoint.data.name || tracker.sheetName || resolvedKey);
        tracker.lastUsableData = deepClone_ACU(checkpoint.data);
        tracker.logicalSheet = deepClone_ACU(checkpoint.data);
        tracker.lastUsableMessageIndex = messageIndex;
        tracker.lastUsableAiFloor = aiFloor;
        knownSheetDefinitions[resolvedKey] = deepClone_ACU(checkpoint.data);
        return;
      }

      const incoming = deepClone_ACU(checkpoint.data);
      // 严格沿用 storage-frame-v2-replay 的同名归并模式判定（在含冻结表的逻辑活跃视图上匹配）。
      const mergeMode: 'structure' | 'merge' | 'replace' = checkpoint.timeline && checkpoint.reason === 'schema_change'
        ? (incoming.content?.length > 1 ? 'merge' : 'structure')
        : (logicalCandidate[checkpoint.sheetKey] ? 'replace' : 'merge');
      const resolvedKey = supersedeSameNameSheetForReplay_ACU(
        logicalCandidate,
        targetKey,
        incoming,
        identity,
        `k3a-sheet-checkpoint@${checkpoint.sheetKey}`,
        undefined,
        undefined,
        mergeMode,
        batchContext,
      );
      if (checkpoint.sheetKey !== resolvedKey) {
        incoming.sourceData = {
          ...incoming.sourceData,
          tableAliases: [...new Set([...(incoming.sourceData?.tableAliases || []), checkpoint.sheetKey])],
        };
      }
      syncIdentityRedirectsOnTrackers();
      knownSheetDefinitions[resolvedKey] = deepClone_ACU(incoming);
      const existingTracker = trackers.get(resolvedKey);

      // 已冻结的表（或归并时并入的同名冻结表）：
      // - structure / merge 模式都会把冻结表的残缺旧行带入结果，绝不得解冻或标 complete；
      // - 仅表头的 schema_change 不能完整决定内容，绝不得解冻；
      // - 非 schema_change 的 replace 整表快照（含 0 行）自身完整决定内容，可解冻。
      if (existingTracker?.broken) {
        if (mergeMode !== 'replace' || isHeaderOnlySchemaChange) {
          if (Object.prototype.hasOwnProperty.call(activeHealthyState, resolvedKey)) {
            delete activeHealthyState[resolvedKey];
            if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
          }
          return;
        }
        unfreezeTrackerForCompleteRecovery(existingTracker);
      } else if (!existingTracker && activeStateTaintedByUnattributable && isHeaderOnlySchemaChange) {
        // 无法归属坏记录之后用仅表头 schema_change（含 sheet_introduction）引入的新表：
        // 标 partial 并冻结，补齐 missingFrom 与关联坏记录，后续增量不再推进其 lastUsable。
        if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
        const tracker = ensureTracker(resolvedKey, 'active');
        tracker.visibility = 'active';
        tracker.sheetName = String(incoming.name || tracker.sheetName || resolvedKey);
        tracker.lastUsableData = deepClone_ACU(incoming);
        tracker.logicalSheet = deepClone_ACU(incoming);
        tracker.lastUsableMessageIndex = messageIndex;
        tracker.lastUsableAiFloor = aiFloor;
        freezeNewTrackerFromUnattributable(tracker, activeUnattributableEntries);
        return;
      }

      if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
      trustedRemovedSheetKeys.delete(resolvedKey);
      activeHealthyState[resolvedKey] = incoming;
      const tracker = ensureTracker(resolvedKey, 'active');
      if (!isHeaderOnlySchemaChange) {
        unfreezeTrackerForCompleteRecovery(tracker);
      }
      tracker.visibility = 'active';
      tracker.sheetName = String(incoming.name || tracker.sheetName || resolvedKey);
      tracker.lastUsableData = deepClone_ACU(incoming);
      tracker.logicalSheet = deepClone_ACU(incoming);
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
          applySingleSheetCheckpoint(cp, messageIndex, aiFloor);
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

      const applyDueTimeline = (nextSeq: number): void => {
        const due = pendingTimeline.filter(cp => cp.timeline!.afterSeq < nextSeq);
        for (let index = 0; index < due.length; index += 1) {
          const cp = due[index];
          const batchIndex = parsedCps.validTimeline.indexOf(cp);
          const batchContext = resolveCommitBatchIdentityContext_ACU(
            parsedCps.validTimeline,
            batchIndex >= 0 ? batchIndex : index,
            identity,
          );
          applySingleSheetCheckpoint(cp, messageIndex, aiFloor, batchContext);
          const idx = pendingTimeline.indexOf(cp);
          if (idx >= 0) pendingTimeline.splice(idx, 1);
        }
      };

      for (const entry of entries) {
        if (isAnchorFrame && entry.seq < replacementAnchorCursor!.seq) continue;
        applyDueTimeline(entry.seq);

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

            // data_replace：按单表逐一校验；带完整行数据的可信表可从冻结态恢复；被移除的活跃表同步移除不复活。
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
              if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
              if (isPlainObject_ACU(replaceData.mate)) {
                activeHealthyState.mate = deepClone_ACU(replaceData.mate) as Mate_ACU;
              }
              const nextCanonicalKeys = new Set<string>();
              let hadAnySheetFailureInReplace = false;
              for (const rawKey of Object.keys(replaceData).filter(isSheetKey_ACU)) {
                const resolvedKey = redirectReplaySheetKey_ACU(identity, rawKey);
                nextCanonicalKeys.add(resolvedKey);
                const validated = validateSingleSheet_ACU(rawKey, replaceData[rawKey], `data_replace ${rawKey}`, 'historical');
                if (validated.ok === false) {
                  hadAnySheetFailureInReplace = true;
                  recordBadEntry({
                    messageIndex,
                    aiFloor,
                    scope: 'at_or_after_root',
                    artifactKind: 'operation',
                    attribution: 'single_sheet',
                    sheetKeys: [resolvedKey],
                    seq: entry.seq,
                    operationIndex,
                    operationKind: opKind,
                    reason: validated.reason,
                  });
                  continue;
                }
                // data_replace 自身完整决定了每张表的内容（含 0 行），可直接解冻并标 complete。
                const tracker = ensureTracker(resolvedKey, 'active');
                unfreezeTrackerForCompleteRecovery(tracker);
                trustedRemovedSheetKeys.delete(resolvedKey);
                activeHealthyState[resolvedKey] = validated.sheet;
                tracker.visibility = 'active';
                tracker.sheetName = String(validated.sheet.name || resolvedKey);
                tracker.lastUsableData = deepClone_ACU(validated.sheet);
                tracker.logicalSheet = deepClone_ACU(validated.sheet);
                tracker.lastUsableMessageIndex = messageIndex;
                tracker.lastUsableAiFloor = aiFloor;
                knownSheetDefinitions[resolvedKey] = deepClone_ACU(validated.sheet);
              }
              // 移除未出现在 data_replace 中的活跃表（与严格回放 replaceState_ACU 一致，防止已移除表复活，并记为可信移除）
              for (const existingKey of Object.keys(activeHealthyState)) {
                if (isSheetKey_ACU(existingKey) && !nextCanonicalKeys.has(existingKey)) {
                  delete activeHealthyState[existingKey];
                  trustedRemovedSheetKeys.add(existingKey);
                }
              }
              for (const [trackedKey, tracker] of [...trackers.entries()]) {
                if (tracker.visibility === 'active' && !nextCanonicalKeys.has(trackedKey)) {
                  trustedRemovedSheetKeys.add(trackedKey);
                  trackers.delete(trackedKey);
                }
              }
              if (!hadAnySheetFailureInReplace) {
                dslOrderUntrusted = false;
                activeStateTaintedByUnattributable = false;
                activeUnattributableEntries.length = 0;
              }
              mergeLogicalSameNameIdentities('k3a-data-replace');
              syncTrackersFromState(activeHealthyState);
              continue;
            }

            // 空文本 table_edit_dsl 与严格回放一致：直接跳过，不记坏。
            if (opKind === 'table_edit_dsl'
              && typeof (operation as any).text === 'string'
              && extractTableEditDslCommands_ACU((operation as any).text).length === 0) {
              continue;
            }

            const logicalActiveState = buildLogicalActiveState();
            const hiddenSheets = buildHiddenSheetsMap();

            // 休眠表 sql_sheet_batch 的跳过判断必须在归属判断之前，避免误报；
            // 但目标表已冻结、当前活跃状态仍受无法归属坏记录影响，或 statements 非数组时不得走休眠跳过，交由后续归属判断。
            const dormantTargetKey = opKind === 'sql_sheet_batch' && isSheetKey_ACU((operation as any).sheetKey)
              ? redirectReplaySheetKey_ACU(identity, (operation as any).sheetKey)
              : null;
            const canCheckDormantSkip = opKind === 'sql_sheet_batch'
              && Array.isArray((operation as any).statements)
              && !activeStateTaintedByUnattributable
              && !(dormantTargetKey && trackers.get(dormantTargetKey)?.broken);
            if (canCheckDormantSkip
              && shouldSkipDormantSqlSheetBatchForReplay_ACU(logicalActiveState, operation, identity, headerOnlyTemplate)) {
              continue;
            }

            const isDslObjectKeyFallbackAfterSql = (() => {
              if (opKind !== 'table_edit_dsl' || !executedSqlSinceRoot) return false;
              const sortedKeys = getSortedSheetKeys_ACU(deepClone_ACU(logicalActiveState) as any);
              return !Array.isArray(sortedKeys) || sortedKeys.length === 0;
            })();
            const effectiveDslOrderUntrusted = dslOrderUntrusted || isDslObjectKeyFallbackAfterSql;

            const attribution = attributeOperationForScan_ACU(
              operation,
              logicalActiveState,
              hiddenSheets,
              identity,
              { dslOrderUntrusted: effectiveDslOrderUntrusted },
            );

            if (attribution.attribution === 'unattributable') {
              const anyActiveSheetBroken = [...trackers.values()].some(t => t.visibility !== 'hidden' && t.broken);
              const isSqlTryOp = opKind === 'sql_batch' || opKind === 'sql_sheet_batch';
              const hasValidSqlStatementsArray = isSqlTryOp && Array.isArray((operation as any).statements);
              const canTryExecute = !activeStateTaintedByUnattributable && (
                (hasValidSqlStatementsArray && (
                  !anyActiveSheetBroken
                  || canProveSqlDisjointFromFrozenSheets(
                    operation as Extract<TableMutationOperationV2_ACU, { kind: 'sql_batch' | 'sql_sheet_batch' }>,
                    logicalActiveState,
                    hiddenSheets,
                  )
                ))
                || (opKind === 'table_edit_dsl' && !anyActiveSheetBroken && !effectiveDslOrderUntrusted)
              );
              if (canTryExecute) {
                const beforeSnapshot = isSqlTryOp ? deepClone_ACU(activeHealthyState) : undefined;
                try {
                  if (!isSqlTryOp && runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
                  await applyTableOperationV2_ACU(
                    activeHealthyState,
                    operation,
                    runtime,
                    headerOnlyTemplate,
                    undefined,
                    undefined,
                    identity,
                  );
                  if (isSqlTryOp) {
                    executedSqlSinceRoot = true;
                    syncAndCommitAfterSqlOp(messageIndex, aiFloor, [], beforeSnapshot);
                  } else {
                    syncIdentityRedirectsOnTrackers();
                    syncTrackersFromState(activeHealthyState, { messageIndex, aiFloor });
                  }
                  continue;
                } catch (error) {
                  if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
                  if (beforeSnapshot) {
                    for (const k of Object.keys(activeHealthyState)) {
                      if (isSheetKey_ACU(k)) delete activeHealthyState[k];
                    }
                    Object.assign(activeHealthyState, beforeSnapshot);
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
                    reason: getErrorReason_ACU(error),
                  });
                  continue;
                }
              }
              if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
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
                  : (opKind === 'table_edit_dsl' && effectiveDslOrderUntrusted
                    ? (isDslObjectKeyFallbackAfterSql
                      ? '起点后已执行 SQL 且 table_edit_dsl 下标依赖对象键序回退，无法证明表顺序一致，不能写入任何完好表'
                      : '此前存在可能改变表增删或顺序的损坏记录，table_edit_dsl 表下标已不可信，不能保证其他表完好')
                    : `操作 ${opKind} 无法确定归属表，不能保证其他表完好`),
              });
              continue;
            }

            const targetKeys = attribution.sheetKeys;

            // sheet_replace：在含冻结表的逻辑活跃视图上按严格回放默认 replace 模式同名接管（不继承残缺旧行）。
            if (opKind === 'sheet_replace' && targetKeys.length === 1) {
              const targetKey = redirectReplaySheetKey_ACU(identity, targetKeys[0]);
              const validated = validateSingleSheet_ACU(targetKey, (operation as any).sheet, `sheet_replace@${targetKey}`, 'historical');
              if (validated.ok === false) {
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
                  reason: validated.reason,
                });
                continue;
              }
              const logicalCandidate = deepClone_ACU(buildLogicalActiveState());
              const replacedSheet = deepClone_ACU(validated.sheet);
              const resolvedKey = supersedeSameNameSheetForReplay_ACU(
                logicalCandidate,
                targetKey,
                replacedSheet,
                identity,
                `k3a-sheet-replace@${targetKey}`,
              );
              syncIdentityRedirectsOnTrackers();
              // sheet_replace（含 0 行）自身完整决定内容，直接解冻或确立新表 complete 状态。
              const tracker = ensureTracker(resolvedKey, 'active');
              unfreezeTrackerForCompleteRecovery(tracker);
              trustedRemovedSheetKeys.delete(resolvedKey);
              if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
              activeHealthyState[resolvedKey] = replacedSheet;
              const updatedTargetSet = new Set([resolvedKey]);
              syncTrackersFromState(activeHealthyState, { messageIndex, aiFloor, targetKeys: updatedTargetSet });
              continue;
            }

            const brokenTargets = targetKeys.filter(key => trackers.get(redirectReplaySheetKey_ACU(identity, key))?.broken);
            if (brokenTargets.length === targetKeys.length) {
              // 单条操作只 DROP 一张已冻结的表时，移除该表不再以 partial 残留，原坏记录明细仍保留在 scan.records。
              if ((opKind === 'sql_batch' || opKind === 'sql_sheet_batch')
                && targetKeys.length === 1
                && Array.isArray((operation as any).statements)) {
                const stmts = normalizeSqlStatementsForReplay_ACU(
                  (operation as any).statements.map((item: unknown) => String(item ?? '')),
                );
                const isOnlyDropSingleTable = stmts.length > 0 && stmts.every(stmt => (
                  /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)\s*\.\s*)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)\s*;?\s*$/i.test(stmt)
                ));
                if (isOnlyDropSingleTable) {
                  const droppedKey = redirectReplaySheetKey_ACU(identity, targetKeys[0]);
                  delete activeHealthyState[droppedKey];
                  trackers.delete(droppedKey);
                  trustedRemovedSheetKeys.add(droppedKey);
                  continue;
                }
              }
              // 涉及的全部表均处于冻结态且本操作不是带完整内容的整表替换或单表 DROP，跳过增量。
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

            const isSqlOp = opKind === 'sql_sheet_batch' || opKind === 'sql_batch';
            const isPatchLikeOp = opKind === 'row_upsert' || opKind === 'row_delete' || opKind === 'meta_update';
            const requiresExistingSheet = opKind === 'sql_sheet_batch'
              || isPatchLikeOp
              || opKind === 'sheet_schema_migrate';
            if (requiresExistingSheet) {
              const targetKey = targetKeys[0];
              const missingInHealthy = !Object.prototype.hasOwnProperty.call(activeHealthyState, targetKey)
                && !identity.loserKeys.has((operation as any).sheetKey);
              if (missingInHealthy) {
                const targetTracker = trackers.get(targetKey);
                const isTrustedHidden = Boolean(
                  targetTracker
                  && targetTracker.visibility === 'hidden'
                  && !targetTracker.broken
                  && targetTracker.lastUsableData !== null
                  && !activeStateTaintedByUnattributable,
                );
                const isTrustedAbsentForPatch = isPatchLikeOp
                  && (isTrustedHidden
                    || trustedRemovedSheetKeys.has(targetKey)
                    || (!activeStateTaintedByUnattributable && rootRemovedSheetKeys.has(targetKey)));
                if (!isTrustedAbsentForPatch) {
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
            }

            if (!isSqlOp && runtime.loaded) {
              disposeSqlReplayRuntime_ACU(runtime);
            }

            try {
              if (opKind === 'table_edit_dsl') {
                // 按含冻结表的逻辑活跃表视图执行 DSL，确保表下标与原始顺序一致，
                // 仅回写完好目标表，绝不将冻结表放回 activeHealthyState。
                const dslCandidate = deepClone_ACU(buildLogicalActiveState());
                await applyTableOperationV2_ACU(
                  dslCandidate,
                  operation,
                  runtime,
                  headerOnlyTemplate,
                  undefined,
                  undefined,
                  identity,
                );
                const updatedTargetSet = new Set(targetKeys.map(k => redirectReplaySheetKey_ACU(identity, k)));
                for (const key of updatedTargetSet) {
                  const tracker = trackers.get(key);
                  if (tracker?.broken) continue;
                  const updatedSheet = dslCandidate[key];
                  if (isPlainObject_ACU(updatedSheet)) {
                    activeHealthyState[key] = deepClone_ACU(updatedSheet as Sheet_ACU);
                  }
                }
                syncIdentityRedirectsOnTrackers();
                syncTrackersFromState(activeHealthyState, { messageIndex, aiFloor, targetKeys: updatedTargetSet });
              } else {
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
                  executedSqlSinceRoot = true;
                  syncAndCommitAfterSqlOp(messageIndex, aiFloor, targetKeys);
                } else {
                  syncIdentityRedirectsOnTrackers();
                  const updatedTargetSet = new Set(targetKeys.map(k => redirectReplaySheetKey_ACU(identity, k)));
                  syncTrackersFromState(activeHealthyState, { messageIndex, aiFloor, targetKeys: updatedTargetSet });
                }
              }
            } catch (error) {
              if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
              const isStructuralSqlFailure = isSqlOp
                && Array.isArray((operation as any).statements)
                && (operation as any).statements.some((stmt: unknown) => /^\s*(CREATE|ALTER|DROP|RENAME)\b/i.test(String(stmt ?? '')));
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
              }, { invalidatesDslOrder: isStructuralSqlFailure });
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
          if (rawPatches.length > 0) {
            if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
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
              if (!KNOWN_LEGACY_PATCH_KINDS_ACU.has(patchKind)) {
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
                  reason: `不支持的 legacy patch kind: ${patchKind}`,
                });
                continue;
              }
              if (patchKind === 'sheet_replace') {
                const validated = validateSingleSheet_ACU(patchKey, (patch as any).sheet, `legacy sheet_replace@${patchKey}`, 'historical');
                if (validated.ok === false) {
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
                    reason: validated.reason,
                  });
                  continue;
                }
                // 立即在含冻结表的逻辑活跃视图上归并，任何时刻都不残留两张同名表。
                const logicalCandidate = deepClone_ACU(buildLogicalActiveState());
                const mergeMode: 'replace' | 'merge' = logicalCandidate[patchKey] ? 'replace' : 'merge';
                const incomingSheet = deepClone_ACU(validated.sheet);
                const resolvedKey = supersedeSameNameSheetForReplay_ACU(
                  logicalCandidate,
                  patchKey,
                  incomingSheet,
                  identity,
                  `k3a-legacy-sheet-replace@${patchKey}`,
                  undefined,
                  undefined,
                  mergeMode,
                );
                syncIdentityRedirectsOnTrackers();
                const resolvedTracker = trackers.get(resolvedKey);
                if (resolvedTracker?.broken && mergeMode === 'merge') {
                  // 并入了冻结表的残缺旧行：新内容与楼层进入最后可用内容，但状态维持 partial 且不回流 activeHealthyState。
                  delete activeHealthyState[resolvedKey];
                  resolvedTracker.visibility = 'active';
                  resolvedTracker.sheetName = String(incomingSheet.name || resolvedTracker.sheetName || resolvedKey);
                  resolvedTracker.lastUsableData = deepClone_ACU(incomingSheet);
                  resolvedTracker.logicalSheet = deepClone_ACU(incomingSheet);
                  resolvedTracker.lastUsableMessageIndex = messageIndex;
                  resolvedTracker.lastUsableAiFloor = aiFloor;
                  knownSheetDefinitions[resolvedKey] = deepClone_ACU(incomingSheet);
                  continue;
                }
                const nextTracker = ensureTracker(resolvedKey, 'active');
                unfreezeTrackerForCompleteRecovery(nextTracker);
                trustedRemovedSheetKeys.delete(resolvedKey);
                activeHealthyState[resolvedKey] = deepClone_ACU(incomingSheet);
                nextTracker.visibility = 'active';
                nextTracker.sheetName = String(incomingSheet.name || nextTracker.sheetName || resolvedKey);
                nextTracker.lastUsableData = deepClone_ACU(incomingSheet);
                nextTracker.logicalSheet = deepClone_ACU(incomingSheet);
                nextTracker.lastUsableMessageIndex = messageIndex;
                nextTracker.lastUsableAiFloor = aiFloor;
                knownSheetDefinitions[resolvedKey] = deepClone_ACU(incomingSheet);
                continue;
              }
              const tracker = trackers.get(patchKey);
              if (tracker?.broken) {
                continue;
              }
              if (!Object.prototype.hasOwnProperty.call(activeHealthyState, patchKey)
                && !identity.loserKeys.has((patch as any).sheetKey)) {
                const isTrustedHidden = Boolean(
                  tracker
                  && tracker.visibility === 'hidden'
                  && !tracker.broken
                  && tracker.lastUsableData !== null
                  && !activeStateTaintedByUnattributable,
                );
                const isTrustedAbsentForPatch = (patchKind === 'row_upsert' || patchKind === 'row_delete' || patchKind === 'meta_update')
                  && (isTrustedHidden
                    || trustedRemovedSheetKeys.has(patchKey)
                    || (!activeStateTaintedByUnattributable && rootRemovedSheetKeys.has(patchKey)));
                if (!isTrustedAbsentForPatch) {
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
              }
              try {
                const candidate = deepClone_ACU(activeHealthyState);
                applyTablePatchV2_ACU(candidate, { ...patch, sheetKey: patchKey } as TablePatchV2_ACU);
                normalizeHistoricalReplayState_ACU(candidate, `legacy patch ${patchKind}`);
                const updated = candidate[patchKey];
                if (isPlainObject_ACU(updated)) {
                  trustedRemovedSheetKeys.delete(patchKey);
                  activeHealthyState[patchKey] = deepClone_ACU(updated as Sheet_ACU);
                  const nextTracker = ensureTracker(patchKey, 'active');
                  nextTracker.visibility = 'active';
                  nextTracker.sheetName = String((updated as Sheet_ACU).name || nextTracker.sheetName || patchKey);
                  nextTracker.lastUsableData = deepClone_ACU(updated as Sheet_ACU);
                  nextTracker.logicalSheet = deepClone_ACU(updated as Sheet_ACU);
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

      applyDueTimeline(Number.POSITIVE_INFINITY);
    }

    // ── Phase 4：最终身份归并同步（SQLite 每步已同步导出，直接清理运行时即可）──
    if (runtime.loaded) disposeSqlReplayRuntime_ACU(runtime);
    mergeLogicalSameNameIdentities('k3a-final');
    syncTrackersFromState(activeHealthyState);

    // 严格回放兜底：若严格回放曾报错，核对按单表推进是否已精确捕获同一失败点；
    // 若未捕获（包括 0 条根后坏记录，或已捕获的坏记录明显不是严格回放失败的那一条），
    // 补记一条无法归属坏记录，将所有活跃表标为不完好，禁止返回 all_complete。
    if (strictReplayFailure) {
      const atOrAfterRootRecords = records.filter(item => item.scope === 'at_or_after_root');
      const matchedByPerSheetScan = (() => {
        if (atOrAfterRootRecords.length === 0) return false;
        if (strictReplayFailure!.isOperationError) {
          return atOrAfterRootRecords.some(rec => (
            rec.messageIndex === strictReplayFailure!.messageIndex
            && rec.seq === strictReplayFailure!.seq
            && rec.operationIndex === strictReplayFailure!.operationIndex
            && (!rec.operationKind || rec.operationKind === strictReplayFailure!.operationKind)
          ));
        }
        if (strictReplayFailure!.messageIndex < 0) return false;
        return atOrAfterRootRecords.some(rec => {
          if (rec.messageIndex !== strictReplayFailure!.messageIndex) return false;
          // 严格回放在帧末 materialize/captureBoundaries 时才导出 SQLite，而按单表推进在每条 SQL 操作后即时导出；
          // 若同帧内已执行的 SQL 操作在单表回放中抛出了完全相同的导出错误，视为已精确捕获该失败点。
          if (rec.artifactKind === 'operation') {
            return (rec.operationKind === 'sql_sheet_batch' || rec.operationKind === 'sql_batch')
              && strictReplayFailure!.lastAppliedSeqInFrame !== undefined
              && rec.seq !== undefined
              && rec.seq <= strictReplayFailure!.lastAppliedSeqInFrame
              && rec.reason === strictReplayFailure!.reason;
          }
          if (strictReplayFailure!.lastAppliedSeqInFrame !== undefined
            && rec.seq !== undefined
            && rec.seq <= strictReplayFailure!.lastAppliedSeqInFrame) {
            return false;
          }
          if (strictReplayFailure!.expectedEntrySeqInFrame !== undefined) {
            return rec.seq === undefined || rec.seq === strictReplayFailure!.expectedEntrySeqInFrame;
          }
          return rec.seq === undefined;
        });
      })();

      if (!matchedByPerSheetScan) {
        recordBadEntry({
          messageIndex: strictReplayFailure.messageIndex,
          aiFloor: strictReplayFailure.aiFloor,
          scope: 'at_or_after_root',
          artifactKind: strictReplayFailure.isOperationError ? 'operation' : 'storage_frame',
          attribution: 'unattributable',
          sheetKeys: [],
          ...(strictReplayFailure.seq !== undefined ? { seq: strictReplayFailure.seq } : {}),
          ...(strictReplayFailure.operationIndex !== undefined ? { operationIndex: strictReplayFailure.operationIndex } : {}),
          ...(strictReplayFailure.operationKind ? { operationKind: strictReplayFailure.operationKind } : {}),
          reason: strictReplayFailure.messageIndex >= 0
            ? `严格回放失败，单表回放未能隔离该故障：${strictReplayFailure.reason}`
            : `严格回放失败（未能定位准确楼层），单表回放未能隔离该故障：${strictReplayFailure.reason}`,
        });
      }
    }
    }
  } finally {
    disposeSqlReplayRuntime_ACU(runtime);
  }

  // 根前坏记录明确指向某张表且该表在全历史中无任何可信数据时，显式标出（含隐藏表场景）。
  // 若起点之后已有可信移除记录（data_replace / DROP TABLE），不再以 no_trusted_data 复活列出。
  for (const [sheetKey, preRootBads] of preRootBadRecordsBySheet) {
    const resolved = redirectReplaySheetKey_ACU(identity, sheetKey);
    const existing = trackers.get(resolved);
    if (existing && existing.lastUsableData !== null) {
      continue;
    }
    if (trustedRemovedSheetKeys.has(resolved)) {
      continue;
    }
    const isHidden = preRootBads.some(item => item.isHiddenSheetArtifact === true);
    const tracker = existing ?? {
      sheetKey: resolved,
      sheetName: String(knownSheetDefinitions[resolved]?.name || resolved),
      visibility: isHidden ? 'hidden' as const : 'unknown' as const,
      lastUsableData: null,
      logicalSheet: null,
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

  // 复用 table-v2-recovery-service.ts 的 isTemplateOnlyEmptyHistory_ACU 判定模板临时垫底空表（不算读出）。
  const activeSnapshotForTemplateCheck: TableDataObject_ACU = { mate: createDefaultMate_ACU() };
  const hiddenForTemplateCheck: Array<{ sheetKey: string; data: Sheet_ACU }> = [];
  for (const tracker of trackers.values()) {
    if (!tracker.lastUsableData) continue;
    if (tracker.visibility === 'hidden') {
      hiddenForTemplateCheck.push({ sheetKey: tracker.sheetKey, data: tracker.lastUsableData });
    } else {
      activeSnapshotForTemplateCheck[tracker.sheetKey] = tracker.lastUsableData;
    }
  }
  const isTemplateBaselineOnly = baseKind !== 'none'
    && isTemplateOnlyEmptyHistory_ACU(
      chat,
      isolationKey,
      maxMessageIndex,
      baseKind,
      activeSnapshotForTemplateCheck,
      hiddenForTemplateCheck,
    );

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
    } else if (tracker.broken || tracker.affectedByUnattributableRecord) {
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
      affectedByUnattributableRecord: tracker.affectedByUnattributableRecord,
      unreadableRecords: tracker.unreadableRecords.map(item => ({ ...item, sheetKeys: [...item.sheetKeys] })),
      ...(tracker.hideSourcePresetName ? { hideSourcePresetName: tracker.hideSourcePresetName } : {}),
      ...(tracker.lastTimelineCreatedAt !== undefined ? { lastTimelineCreatedAt: tracker.lastTimelineCreatedAt } : {}),
      ...(tracker.lastTimelineMessageIndex !== undefined ? { lastTimelineMessageIndex: tracker.lastTimelineMessageIndex } : {}),
      ...(sheetSchedule ? { scheduleSummary: sheetSchedule } : {}),
    };
  }

  const sortedRecords = [...records].sort((left, right) => {
    const leftUnknown = left.messageIndex < 0 ? 1 : 0;
    const rightUnknown = right.messageIndex < 0 ? 1 : 0;
    return (
      leftUnknown - rightUnknown
      || left.messageIndex - right.messageIndex
      || (left.seq ?? -1) - (right.seq ?? -1)
      || (left.operationIndex ?? -1) - (right.operationIndex ?? -1)
    );
  });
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

// ─── K3B（步骤 3B-3b）：读不出时的情形判断、选项生成与安全写入（供 K3B 全部入口与 K3C 共用）───

export type V2UnreadableRecoveryScenario_ACU =
  | 'partial_unreadable'
  | 'runtime_or_merge_mismatch'
  | 'only_recovery_backup'
  | 'none_readable'
  | 'evidence_only_sheet';

export type V2PerSheetRecoveryChoice_ACU = 'use_last_usable' | 'start_empty' | 'cancel';

export type V2GlobalRecoveryAction_ACU =
  | 'adopt_readable'
  | 'restore_backup'
  | 'blank_start_all'
  | 'start_empty'
  | 'cancel';

export interface V2DamagedFloorDetail_ACU {
  messageIndex: number;
  aiFloor: number;
  floorLabel: string;
  reason: string;
}

export interface V2UnreadableSheetChoiceItem_ACU {
  sheetKey: string;
  sheetName: string;
  isHidden: boolean;
  status: V2PerSheetReadStatus_ACU;
  hasTrustedData: boolean;
  missingFromMessageIndex?: number;
  missingFromAiFloor?: number;
  damagedFloors: V2DamagedFloorDetail_ACU[];
  availableChoices: V2PerSheetRecoveryChoice_ACU[];
  /** 找不到真实表头结构时，说明为何不能提供「该表从空表开始」。 */
  cannotStartEmptyReason?: string;
}

export interface V2EvidenceOnlySheetDetail_ACU {
  sheetKey: string;
  sheetName: string;
  messageIndex: number;
  aiFloor: number;
  floorLabel: string;
  reason: string;
  code: V2HistoryBlockDetail_ACU['code'];
  indeterminateScope?: V2HistoryBlockDetail_ACU['indeterminateScope'];
}

export interface V2UnreadableRecoveryChoicePlan_ACU {
  scenario: V2UnreadableRecoveryScenario_ACU;
  actionText: string;
  isolationKey: string;
  scope: ChatOperationScopeSnapshot_ACU;
  diagnosis: V2PerSheetReplayDiagnosisResult_ACU;
  archiveAssessment: CurrentTableArchiveAssessment_ACU | null;
  backupEligibility: RecoveryBackupRestoreEligibility_ACU;
  /** 能否保证其他未被点名的表完好；存在根后无法归属坏记录时恒为 false。 */
  canGuaranteeOtherSheetsIntact: boolean;
  /** 无法归属的根后坏记录明细。 */
  unattributableDetails: V2DamagedFloorDetail_ACU[];
  /** 部分表读不出场景下的逐表选项清单（仅含需选择的表）。 */
  unreadableSheets: V2UnreadableSheetChoiceItem_ACU[];
  /** 与界面不一致 / 兼容归并覆盖冲突明细。 */
  runtimeDiffs: CurrentTableArchiveRuntimeDiff_ACU[];
  conflictingIdentityMerges: CurrentTableArchiveConflictMerge_ACU[];
  /** flow-evidence 场景下曾存在但无可信数据的表详情。 */
  evidenceSheet?: V2EvidenceOnlySheetDetail_ACU;
  /** 全局场景级可用动作（仅列出当前情形合法可用的选项）。 */
  availableActions: V2GlobalRecoveryAction_ACU[];
  /** 面向普通用户的说明文案（不含「终止」，不指向已撤下的恢复页）。 */
  summaryMessage: string;
  /** 写入前重新扫描比对用指纹。 */
  planFingerprint: string;
  /** 用于构造空表结构的参考表定义（仅取表头与配置，绝不编造数据行）。 */
  templateSheetDefinitions?: Record<string, Sheet_ACU>;
  /** 供复扫时复用的原始输入。 */
  runtimeTableData?: TableDataObject_ACU | null;
  historyBlock?: V2HistoryBlockDetail_ACU | null;
}

export type V2UnreadableRecoverySelection_ACU =
  | { kind: 'cancel' }
  | { kind: 'resolve_sheets'; sheetDecisions: Record<string, 'use_last_usable' | 'start_empty'> }
  | { kind: 'adopt_readable' }
  | { kind: 'restore_backup' }
  | { kind: 'blank_start_all' }
  | { kind: 'start_empty_evidence_sheet' };

export interface PrepareUnreadableRecoveryChoicesOptions_ACU {
  chat?: any[];
  isolationKey?: string;
  actionText?: string;
  runtimeTableData?: TableDataObject_ACU | null;
  extraTableData?: Record<string, any> | null;
  templateSheetDefinitions?: Record<string, Sheet_ACU> | null;
  historyBlock?: V2HistoryBlockDetail_ACU | null;
}

export type ExecuteUnreadableRecoveryChoiceOutcome_ACU =
  | { outcome: 'cancelled' }
  | { outcome: 'committed'; rewriteKind: NonNullable<V2HistoryRewriteState_ACU['rewriteKind']>; dataWasReset: boolean; notice?: string }
  | { outcome: 'stale_changed'; error: string }
  | { outcome: 'scope_switched'; committedToOriginalChat: boolean; error: string }
  | { outcome: 'rewrite_budget_exhausted'; error: string }
  | { outcome: 'invalid_selection'; error: string }
  | { outcome: 'commit_failed'; error: string }
  | { outcome: 'committed_postcondition_failed'; error: string }
  | { outcome: 'post_recheck_failed'; error: string };

export function formatUnreadableFloorLabel_ACU(
  messageIndex: number | undefined,
  aiFloor?: number,
): string {
  if (typeof messageIndex !== 'number' || !Number.isInteger(messageIndex) || messageIndex < 0) {
    return '无法定位楼层';
  }
  if (typeof aiFloor === 'number' && Number.isInteger(aiFloor) && aiFloor > 0) {
    return `第 ${aiFloor} 条 AI 回复（消息 #${messageIndex}）`;
  }
  return `消息 #${messageIndex}`;
}

export function isEvidenceOnlyHistoryBlock_ACU(
  detail: V2HistoryBlockDetail_ACU | null | undefined,
): detail is V2HistoryBlockDetail_ACU {
  if (!detail) return false;
  if (detail.code === 'reveal_source_missing' || detail.code === 'reveal_source_indeterminate') {
    return true;
  }
  return detail.code === 'history_indeterminate' && detail.indeterminateScope === 'before_root_target_corrupt';
}

function resolveSheetNameForChoice_ACU(
  sheetKey: string,
  preferredName?: string,
  extraSources?: Array<Record<string, any> | null | undefined>,
): string {
  const cleanPreferred = typeof preferredName === 'string' ? preferredName.trim() : '';
  if (cleanPreferred && cleanPreferred !== sheetKey) return cleanPreferred;
  for (const source of extraSources || []) {
    const candidate = source && typeof source === 'object' ? source[sheetKey] : null;
    const candidateName = typeof candidate?.name === 'string' ? candidate.name.trim() : '';
    if (candidateName) return candidateName;
  }
  return cleanPreferred || sheetKey;
}

function hasValidRealHeaderRow_ACU(raw: unknown): raw is Sheet_ACU {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const content = (raw as Sheet_ACU).content;
  return Array.isArray(content) && Array.isArray(content[0]) && content[0].length > 0;
}

function buildEmptySheetFromSources_ACU(options: {
  sheetKey: string;
  sheetName: string;
  chat: any[];
  isolationKey: string;
  existingSheet?: Sheet_ACU | null;
  templateSheetDefinitions?: Record<string, Sheet_ACU> | null;
  extraTableData?: Record<string, any> | null;
  runtimeTableData?: Record<string, any> | null;
}): Sheet_ACU | null {
  const toHeaderOnly = (raw: Sheet_ACU): Sheet_ACU => {
    const cloned = deepClone_ACU(raw);
    const headerRow = deepClone_ACU(cloned.content[0]);
    return {
      ...cloned,
      uid: cloned.uid || options.sheetKey,
      name: options.sheetName || cloned.name || options.sheetKey,
      content: [headerRow],
    };
  };

  if (hasValidRealHeaderRow_ACU(options.existingSheet)) {
    return toHeaderOnly(options.existingSheet);
  }
  const fromTemplateDef = options.templateSheetDefinitions?.[options.sheetKey];
  if (hasValidRealHeaderRow_ACU(fromTemplateDef)) {
    return toHeaderOnly(fromTemplateDef);
  }
  const fromExtra = options.extraTableData?.[options.sheetKey];
  if (hasValidRealHeaderRow_ACU(fromExtra)) {
    return toHeaderOnly(fromExtra);
  }
  const fromRuntime = options.runtimeTableData?.[options.sheetKey];
  if (hasValidRealHeaderRow_ACU(fromRuntime)) {
    return toHeaderOnly(fromRuntime);
  }
  const headerSnapshot = resolveHeaderOnlyTemplateSnapshot_ACU(options.chat, options.isolationKey);
  if (headerSnapshot) {
    const exact = headerSnapshot[options.sheetKey];
    if (hasValidRealHeaderRow_ACU(exact)) {
      return toHeaderOnly(exact);
    }
    const cleanTargetName = options.sheetName.trim();
    if (cleanTargetName) {
      const matchedByName: Sheet_ACU[] = [];
      for (const [key, value] of Object.entries(headerSnapshot)) {
        if (!key.startsWith('sheet_') || !hasValidRealHeaderRow_ACU(value)) continue;
        if (String(value.name || '').trim() === cleanTargetName) {
          matchedByName.push(value);
        }
      }
      if (matchedByName.length === 1) {
        return toHeaderOnly(matchedByName[0]);
      }
    }
  }
  // 找不到真实表结构时返回 null，绝不编造 ['row_id', '内容'] 列头。
  return null;
}

function captureChatTagSnapshotFingerprint_ACU(chat: any[], isolationKey: string): string {
  const items: Array<{ messageIndex: number; value: unknown }> = [];
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    const containerInspection = inspectIsolatedDataContainer_ACU(message);
    if (containerInspection.status === 'corrupt') {
      items.push({ messageIndex, value: { corrupt: message.TavernDB_ACU_IsolatedData } });
      continue;
    }
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (tagData !== undefined && tagData !== null) {
      items.push({ messageIndex, value: tagData });
    }
  }
  return JSON.stringify(items);
}

function buildPlanFingerprint_ACU(params: {
  chat: any[];
  isolationKey: string;
  scenario: V2UnreadableRecoveryScenario_ACU;
  diagnosis: V2PerSheetReplayDiagnosisResult_ACU;
  backupEligibility: RecoveryBackupRestoreEligibility_ACU;
  runtimeDiffs: CurrentTableArchiveRuntimeDiff_ACU[];
  conflictingIdentityMerges: CurrentTableArchiveConflictMerge_ACU[];
  evidenceSheet?: V2EvidenceOnlySheetDetail_ACU;
}): string {
  return JSON.stringify({
    scenario: params.scenario,
    chatTags: captureChatTagSnapshotFingerprint_ACU(params.chat, params.isolationKey),
    overallStatus: params.diagnosis.overallStatus,
    canGuaranteeOtherSheetsIntact: params.diagnosis.scan.canGuaranteeOtherSheetsIntact,
    sheetStates: params.diagnosis.allSheetKeys.map(key => {
      const sheet = params.diagnosis.sheetsByKey[key];
      return {
        key,
        status: sheet.status,
        isHidden: sheet.isHidden,
        hasTrustedData: sheet.hasTrustedData,
        missingFromMessageIndex: sheet.missingFromMessageIndex ?? null,
        recordCount: sheet.unreadableRecords.length,
      };
    }),
    backup: {
      status: params.backupEligibility.status,
      canRestore: params.backupEligibility.canRestore,
      requiresTemplateRootDemotion: params.backupEligibility.requiresTemplateRootDemotion,
      chosenIndex: params.backupEligibility.chosen?.messageIndex ?? null,
      chosenFingerprint: params.backupEligibility.chosen?.fingerprint ?? null,
      blockedReasonCode: params.backupEligibility.blockedReasonCode ?? null,
    },
    runtimeDiffs: params.runtimeDiffs,
    conflictingIdentityMerges: params.conflictingIdentityMerges,
    evidenceSheet: params.evidenceSheet ?? null,
  });
}

function dedupeDamagedFloorDetails_ACU(records: readonly V2UnreadableRecordEntry_ACU[]): V2DamagedFloorDetail_ACU[] {
  const seen = new Set<string>();
  const result: V2DamagedFloorDetail_ACU[] = [];
  for (const record of records) {
    const floorLabel = formatUnreadableFloorLabel_ACU(record.messageIndex, record.aiFloor);
    const key = `${record.messageIndex}|${record.aiFloor}|${record.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      messageIndex: record.messageIndex,
      aiFloor: record.aiFloor,
      floorLabel,
      reason: record.reason,
    });
  }
  return result;
}

/**
 * K3B / K3C 共用情形判断与选项生成器（纯只读，不修改任何聊天或运行时状态）。
 * 返回 null 表示当前聊天无需用户做读不出选择（健康、纯无历史或可直接自动建档）。
 */
export async function prepareUnreadableRecoveryChoices_ACU(
  options: PrepareUnreadableRecoveryChoicesOptions_ACU = {},
): Promise<V2UnreadableRecoveryChoicePlan_ACU | null> {
  const chat = options.chat || getChatArray_ACU();
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const actionText = String(options.actionText || '继续当前操作').trim();
  const scope = captureChatOperationScope_ACU(chat, isolationKey);
  const templateSheetDefinitions = options.templateSheetDefinitions
    ? deepClone_ACU(options.templateSheetDefinitions)
    : undefined;

  const diagnosis = await diagnoseV2PerSheetReadOnly_ACU({ chat, isolationKey });
  const backupEligibility = evaluateRecoveryBackupRestoreEligibility_ACU(chat, isolationKey);
  const atOrAfterUnattributable = diagnosis.scan.unattributableRecords.filter(
    item => item.scope === 'at_or_after_root',
  );
  const unattributableDetails = dedupeDamagedFloorDetails_ACU(atOrAfterUnattributable);

  const buildUnreadableSheetChoiceItem = (sheetKey: string): V2UnreadableSheetChoiceItem_ACU => {
    const sheet = diagnosis.sheetsByKey[sheetKey];
    const sheetName = resolveSheetNameForChoice_ACU(sheetKey, sheet?.sheetName, [
      templateSheetDefinitions,
      options.extraTableData,
      options.runtimeTableData as Record<string, any> | null,
    ]);
    const directDetails = dedupeDamagedFloorDetails_ACU(sheet?.unreadableRecords || []);
    const damagedFloors = directDetails.length > 0 ? directDetails : unattributableDetails;
    const hasRealSchema = buildEmptySheetFromSources_ACU({
      sheetKey,
      sheetName,
      chat,
      isolationKey,
      existingSheet: sheet?.data,
      templateSheetDefinitions,
      extraTableData: options.extraTableData,
      runtimeTableData: options.runtimeTableData as Record<string, any> | null,
    }) !== null;
    const availableChoices: V2PerSheetRecoveryChoice_ACU[] = [];
    if (sheet?.hasTrustedData) availableChoices.push('use_last_usable');
    if (hasRealSchema) availableChoices.push('start_empty');
    availableChoices.push('cancel');
    return {
      sheetKey,
      sheetName,
      isHidden: Boolean(sheet?.isHidden),
      status: sheet?.status || 'no_trusted_data',
      hasTrustedData: Boolean(sheet?.hasTrustedData),
      ...(sheet?.missingFromMessageIndex !== undefined ? { missingFromMessageIndex: sheet.missingFromMessageIndex } : {}),
      ...(sheet?.missingFromAiFloor !== undefined ? { missingFromAiFloor: sheet.missingFromAiFloor } : {}),
      damagedFloors,
      availableChoices,
      ...(!hasRealSchema ? { cannotStartEmptyReason: '找不到该表的真实表头结构，不能以空表开始' } : {}),
    };
  };

  // 情形 5：flow-evidence（历史记录证明某表曾存在但无可信数据，或根前坏记录明确指向目标表）
  if (isEvidenceOnlyHistoryBlock_ACU(options.historyBlock)) {
    const block = options.historyBlock;
    const sheetName = resolveSheetNameForChoice_ACU(block.sheetKey, block.sheetName, [
      templateSheetDefinitions,
      options.extraTableData,
      options.runtimeTableData as Record<string, any> | null,
    ]);
    const msgIdx = typeof block.messageIndex === 'number' && Number.isInteger(block.messageIndex)
      ? block.messageIndex
      : -1;
    const aiFloor = typeof block.aiFloor === 'number' && Number.isInteger(block.aiFloor)
      ? block.aiFloor
      : -1;
    const floorLabel = formatUnreadableFloorLabel_ACU(msgIdx, aiFloor);
    const evidenceSheet: V2EvidenceOnlySheetDetail_ACU = {
      sheetKey: block.sheetKey,
      sheetName,
      messageIndex: msgIdx,
      aiFloor,
      floorLabel,
      reason: block.reason || '历史记录表明该表曾存在，但找不到可信旧数据',
      code: block.code,
      ...(block.indeterminateScope ? { indeterminateScope: block.indeterminateScope } : {}),
    };

    const existingEvidenceDiag = diagnosis.sheetsByKey[block.sheetKey];
    const evidenceHasRealSchema = buildEmptySheetFromSources_ACU({
      sheetKey: block.sheetKey,
      sheetName,
      chat,
      isolationKey,
      existingSheet: existingEvidenceDiag?.data,
      templateSheetDefinitions,
      extraTableData: options.extraTableData,
      runtimeTableData: options.runtimeTableData as Record<string, any> | null,
    }) !== null;
    const evidenceChoiceItem: V2UnreadableSheetChoiceItem_ACU = {
      sheetKey: block.sheetKey,
      sheetName,
      isHidden: existingEvidenceDiag ? existingEvidenceDiag.isHidden : true,
      status: 'no_trusted_data',
      hasTrustedData: false,
      damagedFloors: [{
        messageIndex: msgIdx,
        aiFloor,
        floorLabel,
        reason: evidenceSheet.reason,
      }],
      availableChoices: evidenceHasRealSchema ? ['start_empty', 'cancel'] : ['cancel'],
      ...(!evidenceHasRealSchema ? { cannotStartEmptyReason: '找不到该表的真实表头结构，不能以空表开始' } : {}),
    };

    // 同时存在其他读不出/部分可读的表时，必须在同一次选择中全部列出并逐表选择，严禁静默丢表或静默截断。
    const otherProblemKeys = [...new Set([
      ...diagnosis.partialSheetKeys,
      ...diagnosis.noTrustedDataSheetKeys,
    ])].filter(key => key !== block.sheetKey).sort();
    const otherChoiceItems = otherProblemKeys.map(buildUnreadableSheetChoiceItem);
    const unreadableSheets = [evidenceChoiceItem, ...otherChoiceItems].sort((a, b) => a.sheetKey.localeCompare(b.sheetKey));
    const hasOtherUnreadable = otherChoiceItems.length > 0 || !diagnosis.scan.canGuaranteeOtherSheetsIntact;
    const anyMissingSchema = unreadableSheets.some(item => !item.availableChoices.includes('start_empty'));

    const summaryLines: string[] = [];
    if (!diagnosis.scan.canGuaranteeOtherSheetsIntact) {
      summaryLines.push(`执行「${actionText}」时检测到无法判断归属表的损坏记录，无法判断影响哪些表，不能保证其他未列出的表不受影响。`);
      for (const detail of unattributableDetails) {
        summaryLines.push(`- ${detail.floorLabel}：${detail.reason}`);
      }
    }
    summaryLines.push(
      `执行「${actionText}」时，历史记录表明表「${sheetName}」（${block.sheetKey}）曾经存在，但找不到可信的旧数据，系统不会自动把它当成新空表。`,
      `相关楼层：${floorLabel}`,
      `原因：${evidenceSheet.reason}`,
    );
    if (!evidenceHasRealSchema) {
      summaryLines.push(`表「${sheetName}」找不到真实表头结构，无法提供「该表从空表开始」（不会编造列结构）。`);
    }
    if (otherChoiceItems.length > 0) {
      summaryLines.push('同时检测到以下其他受影响的表格，须在本次一并逐表选择处理方式：');
      for (const item of otherChoiceItems) {
        const hiddenTag = item.isHidden ? '（隐藏表）' : '';
        const floorDesc = item.damagedFloors.length > 0
          ? item.damagedFloors.map(f => `${f.floorLabel}：${f.reason}`).join('；')
          : '无法定位楼层';
        const schemaHint = item.cannotStartEmptyReason ? `；${item.cannotStartEmptyReason}` : '';
        const usableHint = item.hasTrustedData
          ? (typeof item.missingFromAiFloor === 'number' && item.missingFromAiFloor > 0
            ? `（最后可用内容可保留，从第 ${item.missingFromAiFloor} 条 AI 回复起会缺内容${schemaHint}）`
            : `（最后可用内容可保留，损坏之后的内容会缺失${schemaHint}）`)
          : `（没有可用内容${schemaHint}）`;
        summaryLines.push(`- 「${item.sheetName}」${hiddenTag}：${floorDesc}${usableHint}`);
      }
    }
    if (!hasOtherUnreadable && evidenceHasRealSchema) {
      summaryLines.push('选择「该表从空表开始」后，其他可读的表、填表进度和隐藏表都会保留，原记录会留存备份，这张表会以空表结构写入新存档，之后可手动重填；取消则不改任何数据。');
    } else if (anyMissingSchema || !diagnosis.scan.canGuaranteeOtherSheetsIntact) {
      summaryLines.push('你可以按可用选项逐表选择，或选择「全部从空白开始」（原记录与备份会完整保留且仍可导出，不会写入空表存档），或取消本次操作（不改动任何数据）。');
    } else {
      summaryLines.push('请对上述全部受影响表逐表选择处理方式，或取消本次操作（取消不会写入任何数据）。');
    }

    const availableActions: V2GlobalRecoveryAction_ACU[] = !hasOtherUnreadable && evidenceHasRealSchema
      ? ['start_empty', 'cancel']
      : (anyMissingSchema || !diagnosis.scan.canGuaranteeOtherSheetsIntact ? ['blank_start_all', 'cancel'] : ['cancel']);

    const planFingerprint = buildPlanFingerprint_ACU({
      chat,
      isolationKey,
      scenario: 'evidence_only_sheet',
      diagnosis,
      backupEligibility,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      evidenceSheet,
    });
    return {
      scenario: 'evidence_only_sheet',
      actionText,
      isolationKey,
      scope,
      diagnosis,
      archiveAssessment: null,
      backupEligibility,
      canGuaranteeOtherSheetsIntact: diagnosis.scan.canGuaranteeOtherSheetsIntact,
      unattributableDetails,
      unreadableSheets,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      evidenceSheet,
      availableActions,
      summaryMessage: summaryLines.join('\n'),
      planFingerprint,
      templateSheetDefinitions,
      runtimeTableData: options.runtimeTableData,
      historyBlock: block,
    };
  }

  // 情形 2 优先核对：兼容读取能完整读出全部表（含隐藏表）且没有根后无法归属的坏记录时，
  // - 与界面不一致或归并覆盖过不同内容 -> 归为情形 2（runtime_or_merge_mismatch），不得误报为部分表读不出；
  // - 与界面一致且无归并覆盖冲突 -> 返回 null，交由现有自动建档处理，不弹选择。
  if (
    (diagnosis.overallStatus === 'all_complete'
      || diagnosis.overallStatus === 'partial_readable'
      || diagnosis.overallStatus === 'none_readable')
    && diagnosis.scan.canGuaranteeOtherSheetsIntact
    && !diagnosis.isTemplateBaselineOnly
  ) {
    const assessment = await prepareCurrentTableArchive_ACU({
      chat,
      isolationKey,
      runtimeTableData: options.runtimeTableData,
    });
    const archiveKnownKeys = new Set<string>([
      ...Object.keys(assessment.candidateData || {}).filter(key => key.startsWith('sheet_')),
      ...(assessment.migratedHiddenSheetKeys || []),
    ]);
    const allNoTrustedAccountedFor = diagnosis.noTrustedDataSheetKeys.every(key => archiveKnownKeys.has(key));
    if (allNoTrustedAccountedFor) {
      if (assessment.status === 'requires_confirmation'
        && (assessment.runtimeDiffs.length > 0 || assessment.conflictingIdentityMerges.length > 0)) {
        const lines: string[] = [
          `执行「${actionText}」前重新读取聊天记录，发现以下表格与当前界面显示不一致，或兼容归并覆盖过不同内容的行：`,
        ];
        for (const diff of assessment.runtimeDiffs) {
          if (diff.reason === 'missing_in_replay') {
            lines.push(`- 「${diff.sheetName}」：界面显示 ${diff.runtimeRowCount} 行，但聊天记录中没有这张表`);
          } else if (diff.reason === 'missing_in_runtime') {
            lines.push(`- 「${diff.sheetName}」：聊天记录可读出 ${diff.replayRowCount} 行，但界面当前未显示`);
          } else {
            lines.push(`- 「${diff.sheetName}」：界面显示 ${diff.runtimeRowCount} 行，聊天记录可读出 ${diff.replayRowCount} 行（内容不一致）`);
          }
        }
        for (const merge of assessment.conflictingIdentityMerges) {
          lines.push(`- 「${merge.canonicalName}」：兼容归并覆盖了 ${merge.conflictingRowIds.length} 行不同内容`);
        }
        lines.push('选择「采用聊天记录中可读的内容」会把聊天记录中的完整数据、填表进度与隐藏表存为新存档（原记录留存备份）并继续；取消则不改动任何数据。');

        const planFingerprint = buildPlanFingerprint_ACU({
          chat,
          isolationKey,
          scenario: 'runtime_or_merge_mismatch',
          diagnosis,
          backupEligibility,
          runtimeDiffs: assessment.runtimeDiffs,
          conflictingIdentityMerges: assessment.conflictingIdentityMerges,
        });

        return {
          scenario: 'runtime_or_merge_mismatch',
          actionText,
          isolationKey,
          scope,
          diagnosis,
          archiveAssessment: assessment,
          backupEligibility,
          canGuaranteeOtherSheetsIntact: diagnosis.scan.canGuaranteeOtherSheetsIntact,
          unattributableDetails,
          unreadableSheets: [],
          runtimeDiffs: assessment.runtimeDiffs,
          conflictingIdentityMerges: assessment.conflictingIdentityMerges,
          availableActions: ['adopt_readable', 'cancel'],
          summaryMessage: lines.join('\n'),
          planFingerprint,
          templateSheetDefinitions,
          runtimeTableData: options.runtimeTableData,
        };
      }
      if (assessment.status === 'ready') {
        return null;
      }
    }
  }

  // 情形 1：部分表读不出（含隐藏表、含无法归属根后坏记录）
  if (diagnosis.overallStatus === 'partial_readable') {
    const problemKeys = [...new Set([
      ...diagnosis.partialSheetKeys,
      ...diagnosis.noTrustedDataSheetKeys,
    ])].sort();

    const unreadableSheets: V2UnreadableSheetChoiceItem_ACU[] = problemKeys.map(buildUnreadableSheetChoiceItem);
    const anyMissingSchema = unreadableSheets.some(item => !item.availableChoices.includes('start_empty'));

    const lines: string[] = [];
    if (!diagnosis.scan.canGuaranteeOtherSheetsIntact) {
      lines.push(`执行「${actionText}」时检测到无法判断归属表的损坏记录，无法判断影响哪些表，不能保证其他未列出的表不受影响。`);
      for (const detail of unattributableDetails) {
        lines.push(`- ${detail.floorLabel}：${detail.reason}`);
      }
    } else {
      lines.push(`执行「${actionText}」时，有部分表格记录读不出；其余可读出的表、填表进度和隐藏表都会照常保留到新存档，原记录会留存备份。`);
    }
    for (const item of unreadableSheets) {
      const hiddenTag = item.isHidden ? '（隐藏表）' : '';
      const floorDesc = item.damagedFloors.length > 0
        ? item.damagedFloors.map(f => `${f.floorLabel}：${f.reason}`).join('；')
        : '无法定位楼层';
      const schemaHint = item.cannotStartEmptyReason ? `；${item.cannotStartEmptyReason}` : '';
      const usableHint = item.hasTrustedData
        ? (typeof item.missingFromAiFloor === 'number' && item.missingFromAiFloor > 0
          ? `（最后可用内容可保留，从第 ${item.missingFromAiFloor} 条 AI 回复起会缺内容${schemaHint}）`
          : `（最后可用内容可保留，损坏之后的内容会缺失${schemaHint}）`)
        : (item.availableChoices.includes('start_empty')
          ? '（没有可用内容，只能从空表开始或取消）'
          : `（没有可用内容${schemaHint}，可选择全部从空白开始或取消）`);
      lines.push(`- 「${item.sheetName}」${hiddenTag}：${floorDesc}${usableHint}`);
    }
    if (anyMissingSchema || !diagnosis.scan.canGuaranteeOtherSheetsIntact) {
      lines.push('请选择可用处理方式，或选择「全部从空白开始」（原记录与备份会完整保留且仍可导出，不会写入空表存档），或取消本次操作（取消不会写入任何数据）。');
    } else {
      lines.push('请选择每张受影响表的处理方式，或取消本次操作（取消不会写入任何数据）。');
    }

    const planFingerprint = buildPlanFingerprint_ACU({
      chat,
      isolationKey,
      scenario: 'partial_unreadable',
      diagnosis,
      backupEligibility,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
    });

    return {
      scenario: 'partial_unreadable',
      actionText,
      isolationKey,
      scope,
      diagnosis,
      archiveAssessment: null,
      backupEligibility,
      canGuaranteeOtherSheetsIntact: diagnosis.scan.canGuaranteeOtherSheetsIntact,
      unattributableDetails,
      unreadableSheets,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      availableActions: (diagnosis.scan.canGuaranteeOtherSheetsIntact && !anyMissingSchema)
        ? ['cancel']
        : ['blank_start_all', 'cancel'],
      summaryMessage: lines.join('\n'),
      planFingerprint,
      templateSheetDefinitions,
      runtimeTableData: options.runtimeTableData,
    };
  }

  // 情形 3：表格为空、只剩带数据的旧备份（含模板空根阻挡旧备份）
  const isOnlyBackupScenario = diagnosis.overallStatus === 'only_recovery_backup'
    || (diagnosis.isTemplateBaselineOnly && backupEligibility.hasAnyBackupEvidence)
    || (diagnosis.readableSheetKeys.length === 0 && backupEligibility.hasAnyBackupEvidence);
  if (isOnlyBackupScenario) {
    const canRestore = backupEligibility.canRestore;
    const availableActions: V2GlobalRecoveryAction_ACU[] = canRestore
      ? ['restore_backup', 'blank_start_all', 'cancel']
      : ['blank_start_all', 'cancel'];
    const lines: string[] = [];
    if (canRestore && backupEligibility.chosen) {
      const backupFloor = formatUnreadableFloorLabel_ACU(
        backupEligibility.chosen.messageIndex,
        backupEligibility.chosen.aiFloor,
      );
      const sheetLabels = Object.entries(backupEligibility.chosen.resolvedCandidateData)
        .filter(([key]) => key.startsWith('sheet_'))
        .map(([key, sheet]) => `「${String((sheet as any)?.name || key)}」`);
      lines.push(`执行「${actionText}」前检测到当前表格为空，但聊天记录中留有一份带数据的旧备份（位于${backupFloor}，包含 ${sheetLabels.join('、') || '历史表格'}）。`);
      if (backupEligibility.requiresTemplateRootDemotion) {
        lines.push('当前空白模板起点会在同一次保存中先降级，再把旧备份还原为唯一完整存档；原备份会继续保留并可导出。');
      } else {
        lines.push('选择「还原备份」会恢复这份历史数据并继续操作；选择「全部从空白开始」会保留原备份（仍可在数据管理页导出）并回到空白起点；取消则不改任何数据。');
      }
    } else {
      lines.push(`执行「${actionText}」前检测到当前表格为空，聊天记录中留有旧备份，但不能安全还原。`);
      lines.push(`不能还原的原因：${backupEligibility.blockedReason || '备份结构不完整或存在多份内容不同的备份。'}`);
      lines.push('你可以选择「全部从空白开始」（原备份会完整保留且仍可导出，不会写入空表存档），或取消本次操作（不改动任何数据）。');
    }

    const planFingerprint = buildPlanFingerprint_ACU({
      chat,
      isolationKey,
      scenario: 'only_recovery_backup',
      diagnosis,
      backupEligibility,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
    });

    return {
      scenario: 'only_recovery_backup',
      actionText,
      isolationKey,
      scope,
      diagnosis,
      archiveAssessment: null,
      backupEligibility,
      canGuaranteeOtherSheetsIntact: diagnosis.scan.canGuaranteeOtherSheetsIntact,
      unattributableDetails,
      unreadableSheets: [],
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      availableActions,
      summaryMessage: lines.join('\n'),
      planFingerprint,
      templateSheetDefinitions,
      runtimeTableData: options.runtimeTableData,
    };
  }

  // 情形 4：全部读不出且没有可还原备份
  if (diagnosis.overallStatus === 'none_readable') {
    const damagedDetails = dedupeDamagedFloorDetails_ACU(
      diagnosis.scan.records.filter(item => item.scope === 'at_or_after_root'),
    );
    const fallbackDetails = damagedDetails.length > 0 ? damagedDetails : dedupeDamagedFloorDetails_ACU(diagnosis.scan.records);
    const lines: string[] = [
      `执行「${actionText}」前无法从聊天记录读出任何可用的当前表格，也没有可安全还原的旧备份。`,
    ];
    if (fallbackDetails.length > 0) {
      for (const detail of fallbackDetails) {
        lines.push(`- ${detail.floorLabel}：${detail.reason}`);
      }
    } else {
      lines.push('- 无法定位楼层：历史记录缺少可用的完整存档点。');
    }
    lines.push('选择「全部从空白开始」会把现有坏记录留存到备份（仍可随时导出）并回到空白起点，不会写入空表存档；取消则不改任何数据。');

    const planFingerprint = buildPlanFingerprint_ACU({
      chat,
      isolationKey,
      scenario: 'none_readable',
      diagnosis,
      backupEligibility,
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
    });

    return {
      scenario: 'none_readable',
      actionText,
      isolationKey,
      scope,
      diagnosis,
      archiveAssessment: null,
      backupEligibility,
      canGuaranteeOtherSheetsIntact: false,
      unattributableDetails,
      unreadableSheets: [],
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      availableActions: ['blank_start_all', 'cancel'],
      summaryMessage: lines.join('\n'),
      planFingerprint,
      templateSheetDefinitions,
      runtimeTableData: options.runtimeTableData,
    };
  }

  return null;
}

/**
 * K3B / K3C 共用安全写入执行器：
 * - 取消或预算耗尽零写入；
 * - 写入前核对仍在原聊天并重新扫描，结果与用户看到的不同则拒绝写入并说明；
 * - 复用底层独占锁、备份、严格保存、回滚、切聊保护与写后严格回放校验；
 * - 写后重新检查仍不通过就停止并说明，不循环。
 */
export async function executeUnreadableRecoveryChoice_ACU(
  plan: V2UnreadableRecoveryChoicePlan_ACU,
  selection: V2UnreadableRecoverySelection_ACU,
  options: {
    rewriteState: V2HistoryRewriteState_ACU;
    extraTableData?: Record<string, any> | null;
  },
): Promise<ExecuteUnreadableRecoveryChoiceOutcome_ACU> {
  if (selection.kind === 'cancel') {
    return { outcome: 'cancelled' };
  }
  if (options.rewriteState.rewriteUsed) {
    return {
      outcome: 'rewrite_budget_exhausted',
      error: '本次操作已改写过一次历史，不再重复改写。',
    };
  }
  if (!chatOperationScopeMatches_ACU(plan.scope)) {
    return {
      outcome: 'scope_switched',
      committedToOriginalChat: false,
      error: `等待选择期间已切换聊天，已取消「${plan.actionText}」（未写入当前聊天）。`,
    };
  }

  // 写入前重新扫描：结果与用户看到的不同则不写入并说明。
  const liveChat = getChatArray_ACU();
  const rescanPlan = await prepareUnreadableRecoveryChoices_ACU({
    chat: liveChat,
    isolationKey: plan.isolationKey,
    actionText: plan.actionText,
    runtimeTableData: plan.runtimeTableData,
    extraTableData: options.extraTableData,
    templateSheetDefinitions: plan.templateSheetDefinitions,
    historyBlock: plan.historyBlock,
  });
  if (!chatOperationScopeMatches_ACU(plan.scope)) {
    return {
      outcome: 'scope_switched',
      committedToOriginalChat: false,
      error: `写入前核对期间已切换聊天，已取消「${plan.actionText}」（未写入当前聊天）。`,
    };
  }
  if (!rescanPlan || rescanPlan.planFingerprint !== plan.planFingerprint) {
    return {
      outcome: 'stale_changed',
      error: '写入前重新扫描发现聊天记录或表格状态已与刚才看到的列表不一致，未写入任何数据，请重新发起操作后再选择。',
    };
  }

  const finalizeCommit = async (
    commit: { status: string; error?: string; scopeChanged?: boolean; notice?: string; unreadableOldRecordCount?: number },
    rewriteKind: NonNullable<V2HistoryRewriteState_ACU['rewriteKind']>,
    dataWasReset: boolean,
  ): Promise<ExecuteUnreadableRecoveryChoiceOutcome_ACU> => {
    const savedToOriginal = commit.status === 'committed' || commit.status === 'committed_postcondition_failed';
    if (savedToOriginal) {
      options.rewriteState.rewriteUsed = true;
      options.rewriteState.rewriteKind = rewriteKind;
      if (typeof commit.unreadableOldRecordCount === 'number' && commit.unreadableOldRecordCount > 0) {
        options.rewriteState.unreadableOldRecordCount = commit.unreadableOldRecordCount;
        options.rewriteState.unreadableNotice = commit.notice
          || `有 ${commit.unreadableOldRecordCount} 条旧记录读不出，已留备份。`;
      }
    }
    if (commit.scopeChanged || !chatOperationScopeMatches_ACU(plan.scope)) {
      return {
        outcome: 'scope_switched',
        committedToOriginalChat: savedToOriginal,
        error: savedToOriginal
          ? `原聊天的处理结果已保存，但期间已切换聊天，已停止「${plan.actionText}」（未写入当前聊天）。`
          : `保存期间已切换聊天，已取消「${plan.actionText}」（未写入当前聊天）。`,
      };
    }
    if (commit.status === 'committed_postcondition_failed') {
      return {
        outcome: 'committed_postcondition_failed',
        error: commit.error || '写入已保存，但运行时重载或后置校验失败，请重新加载当前聊天后再试。',
      };
    }
    if (commit.status !== 'committed') {
      return {
        outcome: 'commit_failed',
        error: commit.error || '保存失败，已恢复原聊天记录。',
      };
    }

    // 写后重新检查：仍不通过就停止并说明，不循环。
    const recheck = await validateCurrentChatTableRecovery_ACU({ chat: getChatArray_ACU(), isolationKey: plan.isolationKey });
    if (!chatOperationScopeMatches_ACU(plan.scope)) {
      return {
        outcome: 'scope_switched',
        committedToOriginalChat: true,
        error: `原聊天的处理结果已保存，但写后核对期间已切换聊天，已停止「${plan.actionText}」（未写入当前聊天）。`,
      };
    }
    if (!recheck.success) {
      return {
        outcome: 'post_recheck_failed',
        error: `已保存选择结果并留有备份，但写后重新检查仍未通过，已停止重试：${'error' in recheck ? recheck.error : '未知错误'}`,
      };
    }
    return {
      outcome: 'committed',
      rewriteKind,
      dataWasReset,
      ...(commit.notice ? { notice: commit.notice } : {}),
    };
  };

  // 分支 1：全部从空白开始（独立空白出口，不写空表完整存档，保留原备份可导出）
  if (selection.kind === 'blank_start_all') {
    if (!rescanPlan.availableActions.includes('blank_start_all')) {
      return { outcome: 'invalid_selection', error: '当前情形不支持「全部从空白开始」。' };
    }
    const prepared = prepareBlankStartReset_ACU({ chat: liveChat, isolationKey: plan.isolationKey });
    if (prepared.ok === false) {
      return { outcome: 'commit_failed', error: prepared.error };
    }
    const commit = await commitPreparedBlankStartReset_ACU(prepared.planId);
    return finalizeCommit(commit, 'blank_start_reset', true);
  }

  // 分支 2：还原旧备份（支持普通还原与模板空根同次降级再还原）
  if (selection.kind === 'restore_backup') {
    if (rescanPlan.scenario !== 'only_recovery_backup' || !rescanPlan.availableActions.includes('restore_backup')) {
      return { outcome: 'invalid_selection', error: '当前旧备份不能安全还原，请选择其他方式。' };
    }
    const prepared = prepareRecoveryBackupRestore_ACU({ chat: liveChat, isolationKey: plan.isolationKey });
    if (prepared.ok === false) {
      return { outcome: 'commit_failed', error: prepared.error };
    }
    const commit = await commitPreparedRecoveryBackupRestore_ACU(prepared.planId);
    return finalizeCommit(commit, 'backup_restore', false);
  }

  // 分支 3：与界面不一致或归并冲突 -> 采用聊天记录中可读的内容
  if (selection.kind === 'adopt_readable') {
    if (rescanPlan.scenario !== 'runtime_or_merge_mismatch' || !rescanPlan.archiveAssessment?.planId) {
      return { outcome: 'invalid_selection', error: '当前状态已变化，无法直接采用可读内容。' };
    }
    const commit = await commitPreparedCurrentTableArchive_ACU(rescanPlan.archiveAssessment.planId, {
      confirmProceed: true,
    });
    return finalizeCommit(commit, 'current_table_archive', false);
  }

  // 分支 4：flow-evidence 单张曾存在但无可信数据的表 -> 写入空隐藏事件并保留其他完好表
  // 若同时存在其他读不出/部分可读表、无法归属根后坏记录或缺少真实表结构，严禁走此快捷分支，必须拒绝并要求逐表选择或全部从空白开始。
  if (selection.kind === 'start_empty_evidence_sheet') {
    if (rescanPlan.scenario !== 'evidence_only_sheet' || !rescanPlan.evidenceSheet) {
      return { outcome: 'invalid_selection', error: '当前状态不是缺来源历史表受阻情形。' };
    }
    const evidence = rescanPlan.evidenceSheet;
    if (!rescanPlan.canGuaranteeOtherSheetsIntact) {
      return { outcome: 'invalid_selection', error: '当前存在无法归属的损坏记录，不能仅对单张历史表执行空表开始。' };
    }
    if (rescanPlan.unreadableSheets.length !== 1 || rescanPlan.unreadableSheets[0]?.sheetKey !== evidence.sheetKey) {
      return { outcome: 'invalid_selection', error: '当前同时存在其他读不出的表，须对全部受影响表逐表选择后再写入。' };
    }
    if (!rescanPlan.availableActions.includes('start_empty')) {
      return { outcome: 'invalid_selection', error: `表「${evidence.sheetName}」找不到真实表头结构，不能以空表开始。` };
    }
    const candidateData: TableDataObject_ACU = {
      mate: deepClone_ACU(rescanPlan.diagnosis.usableActiveTableData?.mate || createDefaultMate_ACU()),
    };
    const activeScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
    const migratedHiddenSheets: Array<{
      sheetKey: string;
      data: Sheet_ACU;
      scheduleSummary?: TableCheckpointScheduleSummaryV2_ACU;
      hideSourcePresetName?: string;
      createdAt?: number;
    }> = [];

    for (const sheetKey of rescanPlan.diagnosis.allSheetKeys) {
      if (sheetKey === evidence.sheetKey) continue;
      const sheet = rescanPlan.diagnosis.sheetsByKey[sheetKey];
      if (!sheet || sheet.status !== 'complete' || !sheet.hasTrustedData || !sheet.data) {
        return {
          outcome: 'invalid_selection',
          error: `表「${sheet?.sheetName || sheetKey}」（${sheetKey}）存在未由用户确认的读取异常，已拒绝写入以避免静默丢表或静默截断。`,
        };
      }
      if (sheet.isHidden) {
        migratedHiddenSheets.push({
          sheetKey,
          data: deepClone_ACU(sheet.data),
          ...(sheet.scheduleSummary ? { scheduleSummary: deepClone_ACU(sheet.scheduleSummary) } : {}),
          ...(sheet.hideSourcePresetName ? { hideSourcePresetName: sheet.hideSourcePresetName } : {}),
          ...(sheet.lastTimelineCreatedAt !== undefined ? { createdAt: sheet.lastTimelineCreatedAt } : {}),
        });
      } else {
        candidateData[sheetKey] = deepClone_ACU(sheet.data);
        if (sheet.scheduleSummary) activeScheduleSummary[sheetKey] = deepClone_ACU(sheet.scheduleSummary);
      }
    }

    const emptyEvidenceSheet = buildEmptySheetFromSources_ACU({
      sheetKey: evidence.sheetKey,
      sheetName: evidence.sheetName,
      chat: liveChat,
      isolationKey: plan.isolationKey,
      templateSheetDefinitions: plan.templateSheetDefinitions,
      extraTableData: options.extraTableData,
      runtimeTableData: plan.runtimeTableData as Record<string, any> | null,
    });
    if (!emptyEvidenceSheet) {
      return {
        outcome: 'invalid_selection',
        error: `找不到表「${evidence.sheetName}」（${evidence.sheetKey}）的真实表头结构，不能以空表开始。`,
      };
    }
    if (!Object.prototype.hasOwnProperty.call(candidateData, evidence.sheetKey)) {
      migratedHiddenSheets.push({
        sheetKey: evidence.sheetKey,
        data: emptyEvidenceSheet,
      });
    }

    const prepared = prepareCustomCurrentTableArchive_ACU({
      chat: liveChat,
      isolationKey: plan.isolationKey,
      candidateData,
      migratedHiddenSheets,
      activeScheduleSummary,
      unreadableOldRecords: rescanPlan.diagnosis.scan.records.map(record => ({
        messageIndex: record.messageIndex,
        aiFloor: record.aiFloor,
        reason: record.reason,
        ...(record.sheetKeys.length === 1 ? { sheetKey: record.sheetKeys[0] } : {}),
        attributable: record.attribution !== 'unattributable',
      })),
    });
    if (prepared.ok === false) {
      return { outcome: 'commit_failed', error: prepared.error };
    }
    const commit = await commitPreparedCurrentTableArchive_ACU(prepared.planId);
    return finalizeCommit(commit, 'selective_table_archive', false);
  }

  // 分支 5：部分表读不出（含与曾存在历史表共存情形） -> 按每张表的用户选择构造新存档（含隐藏表空隐藏事件）
  if (selection.kind === 'resolve_sheets') {
    if (rescanPlan.scenario !== 'partial_unreadable' && rescanPlan.scenario !== 'evidence_only_sheet') {
      return { outcome: 'invalid_selection', error: '当前状态不支持逐表选择写入。' };
    }
    const candidateData: TableDataObject_ACU = {
      mate: deepClone_ACU(rescanPlan.diagnosis.usableActiveTableData?.mate || createDefaultMate_ACU()),
    };
    const activeScheduleSummary: Record<string, TableCheckpointScheduleSummaryV2_ACU> = {};
    const migratedHiddenSheets: Array<{
      sheetKey: string;
      data: Sheet_ACU;
      scheduleSummary?: TableCheckpointScheduleSummaryV2_ACU;
      hideSourcePresetName?: string;
      createdAt?: number;
    }> = [];

    const unreadableByKey = new Map(rescanPlan.unreadableSheets.map(item => [item.sheetKey, item]));
    for (const [sheetKey, item] of unreadableByKey) {
      const decision = selection.sheetDecisions[sheetKey];
      if (decision !== 'use_last_usable' && decision !== 'start_empty') {
        return { outcome: 'invalid_selection', error: `缺少表「${item.sheetName}」的处理选择。` };
      }
      if (!item.availableChoices.includes(decision)) {
        return {
          outcome: 'invalid_selection',
          error: decision === 'start_empty'
            ? `表「${item.sheetName}」${item.cannotStartEmptyReason || '不能以空表开始'}。`
            : `表「${item.sheetName}」没有可用内容，不能选择使用最后可用内容。`,
        };
      }
    }

    const handledSheetKeys = new Set<string>();
    for (const sheetKey of rescanPlan.diagnosis.allSheetKeys) {
      const sheet = rescanPlan.diagnosis.sheetsByKey[sheetKey];
      if (!sheet) {
        return {
          outcome: 'invalid_selection',
          error: `表 ${sheetKey} 缺少诊断数据，已拒绝写入以避免静默丢表。`,
        };
      }
      const unreadableItem = unreadableByKey.get(sheetKey);
      const decision = unreadableItem ? selection.sheetDecisions[sheetKey] : 'use_last_usable';
      handledSheetKeys.add(sheetKey);
      const isHiddenForArchive = sheet.isHidden
        || (rescanPlan.evidenceSheet?.sheetKey === sheetKey && sheet.visibility !== 'active');

      if (isHiddenForArchive) {
        if (decision === 'start_empty') {
          const emptyHidden = buildEmptySheetFromSources_ACU({
            sheetKey,
            sheetName: unreadableItem?.sheetName || sheet.sheetName,
            chat: liveChat,
            isolationKey: plan.isolationKey,
            existingSheet: sheet.data,
            templateSheetDefinitions: plan.templateSheetDefinitions,
            extraTableData: options.extraTableData,
            runtimeTableData: plan.runtimeTableData as Record<string, any> | null,
          });
          if (!emptyHidden) {
            return {
              outcome: 'invalid_selection',
              error: `找不到隐藏表「${unreadableItem?.sheetName || sheet.sheetName}」（${sheetKey}）的真实表头结构，不能以空表开始。`,
            };
          }
          migratedHiddenSheets.push({
            sheetKey,
            data: emptyHidden,
            ...(sheet.hideSourcePresetName ? { hideSourcePresetName: sheet.hideSourcePresetName } : {}),
            ...(sheet.lastTimelineCreatedAt !== undefined ? { createdAt: sheet.lastTimelineCreatedAt } : {}),
          });
        } else if (sheet.data) {
          migratedHiddenSheets.push({
            sheetKey,
            data: deepClone_ACU(sheet.data),
            ...(sheet.scheduleSummary ? { scheduleSummary: deepClone_ACU(sheet.scheduleSummary) } : {}),
            ...(sheet.hideSourcePresetName ? { hideSourcePresetName: sheet.hideSourcePresetName } : {}),
            ...(sheet.lastTimelineCreatedAt !== undefined ? { createdAt: sheet.lastTimelineCreatedAt } : {}),
          });
        } else {
          return {
            outcome: 'invalid_selection',
            error: `隐藏表「${sheet.sheetName}」（${sheetKey}）缺少可用数据且未选择从空表开始，已拒绝写入以避免静默丢表。`,
          };
        }
        continue;
      }

      if (decision === 'start_empty') {
        const emptyActive = buildEmptySheetFromSources_ACU({
          sheetKey,
          sheetName: unreadableItem?.sheetName || sheet.sheetName,
          chat: liveChat,
          isolationKey: plan.isolationKey,
          existingSheet: sheet.data,
          templateSheetDefinitions: plan.templateSheetDefinitions,
          extraTableData: options.extraTableData,
          runtimeTableData: plan.runtimeTableData as Record<string, any> | null,
        });
        if (!emptyActive) {
          return {
            outcome: 'invalid_selection',
            error: `找不到表「${unreadableItem?.sheetName || sheet.sheetName}」（${sheetKey}）的真实表头结构，不能以空表开始。`,
          };
        }
        candidateData[sheetKey] = emptyActive;
      } else if (sheet.data) {
        candidateData[sheetKey] = deepClone_ACU(sheet.data);
        if (sheet.scheduleSummary) activeScheduleSummary[sheetKey] = deepClone_ACU(sheet.scheduleSummary);
      } else {
        return {
          outcome: 'invalid_selection',
          error: `表「${sheet.sheetName}」（${sheetKey}）缺少可用数据且未包含在本次选择清单中，已拒绝写入以避免静默丢表。`,
        };
      }
    }

    // 若 evidenceSheet 不在 diagnosis.allSheetKeys 中（例如根前坏记录未进追踪器），补充按用户选择写入空隐藏事件。
    if (rescanPlan.evidenceSheet && !handledSheetKeys.has(rescanPlan.evidenceSheet.sheetKey)) {
      const evidence = rescanPlan.evidenceSheet;
      const decision = selection.sheetDecisions[evidence.sheetKey];
      if (decision !== 'start_empty') {
        return { outcome: 'invalid_selection', error: `缺少表「${evidence.sheetName}」的处理选择。` };
      }
      const emptyEvidenceSheet = buildEmptySheetFromSources_ACU({
        sheetKey: evidence.sheetKey,
        sheetName: evidence.sheetName,
        chat: liveChat,
        isolationKey: plan.isolationKey,
        templateSheetDefinitions: plan.templateSheetDefinitions,
        extraTableData: options.extraTableData,
        runtimeTableData: plan.runtimeTableData as Record<string, any> | null,
      });
      if (!emptyEvidenceSheet) {
        return {
          outcome: 'invalid_selection',
          error: `找不到表「${evidence.sheetName}」（${evidence.sheetKey}）的真实表头结构，不能以空表开始。`,
        };
      }
      migratedHiddenSheets.push({
        sheetKey: evidence.sheetKey,
        data: emptyEvidenceSheet,
      });
    }

    const prepared = prepareCustomCurrentTableArchive_ACU({
      chat: liveChat,
      isolationKey: plan.isolationKey,
      candidateData,
      migratedHiddenSheets,
      activeScheduleSummary,
      unreadableOldRecords: rescanPlan.diagnosis.scan.records.map(record => ({
        messageIndex: record.messageIndex,
        aiFloor: record.aiFloor,
        reason: record.reason,
        ...(record.sheetKeys.length === 1 ? { sheetKey: record.sheetKeys[0] } : {}),
        attributable: record.attribution !== 'unattributable',
      })),
    });
    if (prepared.ok === false) {
      return { outcome: 'commit_failed', error: prepared.error };
    }
    const commit = await commitPreparedCurrentTableArchive_ACU(prepared.planId);
    return finalizeCommit(commit, 'selective_table_archive', false);
  }

  return { outcome: 'invalid_selection', error: '未知的处理选项。' };
}
