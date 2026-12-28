import { appendCorrectionColumns_ACU, mergeNewColumnProgress_ACU, reconcileNewColumns_ACU } from './new-column-fill';
import { resolveTableHistoryStatesFromChat_ACU } from './table-history';
import { getChatArray_ACU, saveChatToHost_ACU, saveChatToHostCoalesced_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { assertTableFillRequestCurrent_ACU, type TableFillRequestGuard_ACU } from './table-fill-request-guard';
import { applyNativeSwipeStatePatches_ACU, planNativeSwipeStateReconcileForWrite_ACU } from './native-swipe-archive';
import { beginMaterialCheckpointSync_ACU, beginMaterialCheckpointSyncTracked_ACU } from '../chat/material-checkpoint-sync';
import { buildChatFloorIdentity_ACU } from '../../shared/chat-floor-identity';
import { authorizeManualCatchUpBucketWrite_ACU, readActiveProvisionalBridge_ACU } from './manual-catch-up-provisional-bridge';
import { cloneIsolatedData_ACU, collectSheetIdentityAliasesForPurge_ACU, collectSqlTargetTableNamesFromStorageFrameV2_ACU, NATIVE_SWIPE_TABLE_FIELD_ACU, purgeManualRefillIncrementalSheetKeysFromStorageFrameV2_ACU, purgePatchArrayV2_ACU, purgeSheetKeysFromMessage_ACU, purgeSqlBatchOperationV2_ACU, purgeSqlSheetBatchOperationV2_ACU, readIsolatedDataContainer_ACU, readIsolatedTagData_ACU, writeMessageIdentity_ACU } from '../../data/repositories/chat-message-data-repo';
import { getActiveChatStorageIdentity_ACU, peekChatScopedConfigContainer_ACU, peekChatSheetGuideContainer_ACU, setChatScopedConfigContainer_ACU, setChatSheetGuideContainer_ACU } from '../../data/storage/chat-history';
import type { Sheet_ACU, TableDataObject_ACU } from '../../shared/models/table-data';
import { matchSheetColumnsByName_ACU } from '../../shared/sheet-column-reuse';
import type { StorageMode } from '../../shared/table-storage-provider';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { canonicalizeDisplayName_ACU, resolvePhysicalTableName_ACU } from '../../shared/sheet-identity';
import { decodeSqlIdentifier_ACU } from '../../shared/sql-mutation-table-rebind';
import { collectSheetIdentityCanonicals_ACU, mergeLegacySheetIdentities_ACU, redirectSheetKeysInData_ACU as redirectSheetKeys_ACU, type SheetKeyRedirect_ACU } from '../../shared/sheet-identity-merge';
import { startRuntimePerformanceSpan_ACU } from '../../shared/runtime-performance';
import { getCurrentIsolationKey_ACU, settings_ACU } from '../runtime/state-manager';
import { captureChatOperationScope_ACU, chatOperationScopeMatches_ACU, type ChatOperationScopeSnapshot_ACU } from '../runtime/chat-operation-scope';
import { getCurrentChatTemplateScopeState_ACU, normalizeGuideData_ACU, setChatSheetGuideDataForIsolationKey_ACU } from '../template/chat-scope';
import { ensureGlobalInjectionConfigDefaults_ACU } from '../worldbook/injection-engine';
import type { ManualRefillProgressV2_ACU, ManualRefillSessionStateV1_ACU, TableMutationEventV2_ACU, TableMutationLogEntryV2_ACU, TableMutationSourceV2_ACU, TableStorageFrameV2_ACU, TableCheckpointV2_ACU, TableMutationWriteSetV2_ACU, TableMutationOperationV2_ACU, TableSheetCheckpointV2_ACU, TableSheetLifecycleProjectionV2_ACU, TableV2RecoveryBackup_ACU } from './storage-frame-v2-types';
import type { IsolationConfig_ACU } from '../../data/models/chat-message-data';
import { hasLegacyTopLevelTableData_ACU, hasV2TableHistoryEvidence_ACU, isLegacyV1TagData_ACU, isV2TagData_ACU } from './storage-strategy-resolver';
import { collectReplayRootSchedule_ACU, applyTableOperationV2_ACU, buildAppendedOperationsWriteRejectionMessage_ACU, buildCompatReadonlyWriteRejectionMessage_ACU, collectScheduleSummaryFromFramesV2_ACU, deriveSheetLifecycleFromFramesV2_ACU, getFailedReplaySqlIndex_ACU, getLegacyPatchReplayFailurePoint_ACU, normalizeSqlStatementsForReplay_ACU, hasStructuralReplayCompatibilityRepairs_ACU, hasUnanchoredReplayArtifactsForChatV2_ACU, hasV2StateMutationsAfterMessageIndex_ACU, loadTableStateFromFramesV2Detailed_ACU, pickLatestHiddenSheetKey_ACU, resolveHeaderOnlyTemplateSnapshot_ACU, type TableReplayCompatibilityRepairV2_ACU, V2ReplayOperationError_ACU } from './storage-frame-v2-replay';
import { runTableWriteTransaction_ACU, type TableWriteTransactionContext_ACU } from './table-write-transaction';
import { formatCanonicalRowIssues_ACU, normalizeCanonicalTableRows_ACU } from '../../shared/canonical-row-normalizer';
import { createSheetInsertPlan, generateDDL, validateDDLTextAgainstHeaders_ACU } from '../../data/sqlite/schema-mapper';
import { hydrateTableDataStrict_ACU } from './sqlite-template-validation';
import { buildCanonicalFullCheckpoint_ACU, buildCanonicalSheetCheckpoint_ACU } from './canonical-checkpoint-builder';
import { introductionBaselineAiFloor_ACU } from './table-import-baseline';
import { getTableDataFingerprint_ACU } from './table-data-upgrade-audit';
import { parseDDLColumnInfos_ACU, parseDDLTableName } from '../../shared/ddl-utils';
import { validateCanonicalCheckpoint_ACU } from '../../shared/canonical-checkpoint-validator';
import { findLatestTransitionCheckpoint_ACU, isAfterSpv79TransitionCutoff_ACU, isFrameArtifactAfterSpv79TransitionCutoff_ACU } from './compat-transition-checkpoint';
import {
  inspectIsolatedDataContainer_ACU,
  resolveV2ReplayRoot_ACU,
  sanitizeScheduleSummaryMapV2_ACU,
  sanitizeSheetScheduleSummaryV2_ACU,
} from './storage-frame-v2-root';
import { reconcileRevealedSheetWithTemplate_ACU, stripConflictingTableAliasesForTemplate_ACU, validateHiddenRestoreSourceSheet_ACU } from '../template/chat-template-reconciler';
import { assertSummaryVectorMirrorFrameInvariantsV2_ACU } from '../vector/summary-vector-mirror-resolver';
import { scheduleSummaryVectorMirrorFlushAfterPersist_ACU } from '../vector/summary-vector-index-flush-queue';
import { absorbOwnTableSave_ACU, getTableReplayGeneration_ACU } from '../../shared/table-replay-generation';
import { appendFrameSheetTimelineEvents_ACU, frameHasSheetTimelineArtifacts_ACU, getFrameSheetCheckpointRecords_ACU, getLatestFrameSheetCheckpoint_ACU } from './storage-frame-v2-sheet-events';

// 保存仍持有提交锁；只读回放仅在完整 frame/entry 边界让步，不跳过严格校验。
// 同轮 replayEvidence 仍可复用，避免把主线程让步变成重复冷回放。
const PERSIST_REPLAY_YIELD_BUDGET_MS_ACU = 8;

export interface TableCheckpointGenerationConfig_ACU {
  maxEntriesAfterCheckpoint: number;
  maxOperationKbAfterCheckpoint: number;
  maxOperationBytesAfterCheckpoint: number;
  maxOperationCountAfterCheckpoint: number;
  cumulativeOperationRatioPercent: number;
  singleOperationRatioPercent: number;
  cumulativeOperationRatio: number;
  singleOperationRatio: number;
}

export interface TableCheckpointGenerationStatus_ACU {
  latestCheckpointMessageIndex?: number;
  latestCheckpointAiFloor?: number;
  entryCountAfterCheckpoint: number;
  cumulativeOperationBytes: number;
  cumulativeOperationCount: number;
  fullCheckpointBytes: number;
  nextWriteKind: 'incremental' | 'full';
  config: TableCheckpointGenerationConfig_ACU;
}

export interface ReplaceExistingIncrementalOptions_ACU {
  targetMessageIndices: number[];
  targetSheetKeys: string[];
}

export interface PersistTableMutationV2Options_ACU extends TableFillRequestGuard_ACU {
  targetMessageIndex?: number;
  source: TableMutationSourceV2_ACU;
  /**
   * 调用方声明的事务后数据。持久化层不再做 replay-vs-afterData 相等性阻断；
   * 数据正确性由来源链路保证，本层只校验输入合法性、操作可应用性与原子保存。
   */
  afterData: TableDataObject_ACU;
  operations?: TableMutationOperationV2_ACU[];
  filledSheetKeys?: string[];
  candidateChangedSheetKeys?: string[] | null;
  groupKeys?: string[];
  requestId?: string;
  batchId?: string;
  error?: string;
  forceCheckpoint?: boolean;
  checkpointReason?: TableCheckpointV2_ACU['reason'];
  newColumnProgress?: import('./new-column-fill').NewColumnProgress_ACU;
  manualRefillProgress?: ManualRefillProgressV2_ACU;
  /** 手动重填按表逐批进度元数据（写入 tagData.manualRefillSessionV1，不进入 storageFrame；传 null 清除）。 */
  manualRefillSessionV1?: ManualRefillSessionStateV1_ACU | null;
  isolationKey?: string;
  baseRevision?: string | null;
  parentRevision?: string | null;
  writeSet?: TableMutationWriteSetV2_ACU;
  revisionWriteSet?: TableMutationWriteSetV2_ACU;
  /** 在追加本次 entry 前，裁剪指定消息与表的历史手动填表增量。 */
  replaceExistingIncremental?: ReplaceExistingIncrementalOptions_ACU;
  /** 配合 replaceExistingIncremental 使用：true 时仅裁剪目标楼层里读不出的目标表损坏日志，保留可读记录。 */
  preserveReadableExistingIncremental?: boolean;
  /** 调用方已处于 transactionContext.runCommit 临界区内时使用，避免嵌套 commit 锁。 */
  assumeCommitLock?: boolean;
  /** 对破坏性复合写入要求宿主真实保存；默认保持历史宽松保存语义。 */
  strictSave?: boolean;
  /** manual catch-up provisional bridge run 的 runId；传入时按 bridge 准入规则校验写入。 */
  manualCatchUpRunId?: string;
  performanceRunId?: string;
  performanceParentSpanId?: string;
  transactionContext?: Pick<TableWriteTransactionContext_ACU, 'runCommit' | 'baseRevision' | 'writeSet' | 'assertFresh'> & { batchStartMessageIndex?: number };
}

export interface PersistTableMutationLogBatchTargetV2_ACU {
  targetMessageIndex: number;
  operations: TableMutationOperationV2_ACU[];
  changedSheetKeys: string[];
}

/**
 * 多消息层 V2 增量提交。所有 target 都在内存 clone 中构造，
 * 确认后一次性写回消息对象并调用严格宿主保存。
 * afterData 正确性由来源链路保证，本层不做 candidate replay 与 afterData 的相等性阻断。
 */
export interface PersistTableMutationLogBatchV2Options_ACU {
  source: TableMutationSourceV2_ACU;
  afterData: TableDataObject_ACU;
  targets: PersistTableMutationLogBatchTargetV2_ACU[];
  isolationKey?: string;
  requestId?: string;
  batchId?: string;
  revisionWriteSet?: TableMutationWriteSetV2_ACU;
  transactionContext?: Pick<TableWriteTransactionContext_ACU, 'runCommit' | 'baseRevision' | 'writeSet' | 'assertFresh'>;
  /** 调用方已处于 transactionContext.runCommit 临界区内时使用。 */
  assumeCommitLock?: boolean;
}

export interface PersistTableSheetCheckpointV2Options_ACU {
  targetMessageIndex?: number;
  sheetKey: string;
  sheetData: Sheet_ACU;
  reason?: TableCheckpointV2_ACU['reason'];
  createdAt?: number;
  event?: TableMutationEventV2_ACU;
  manualRefillProgress?: ManualRefillProgressV2_ACU;
  isolationKey?: string;
  baseRevision?: string | null;
  /** 调用方已处于 transactionContext.runCommit 临界区内时使用，避免嵌套 commit 锁。 */
  assumeCommitLock?: boolean;
  transactionContext?: Pick<TableWriteTransactionContext_ACU, 'runCommit' | 'baseRevision' | 'writeSet' | 'assertFresh'>;
}

export interface CommitCurrentFloorTemplateChangesOptions_ACU {
  /** 未指定时选择当前聊天末尾的最新 AI 楼层。 */
  targetMessageIndex?: number;
  isolationKey?: string;
  sheetChanges: TemplateSheetChange_ACU[];
  /** 在本次模板提交中从全聊天历史精确硬删除的 Sheet。 */
  deletedSheetKeys?: string[];
  guideData: Record<string, any>;
  /** 同步当前聊天模板 scope；由 guide setter 生成一致的 chat_override 快照。 */
  syncTemplateScope?: boolean;
  templateSource?: any;
  presetName?: string;
  /**
   * 休眠溯源（S3-4）：本次提交中被 hide 的表在休眠前所属的活跃预设名。
   * 写入各 hide checkpoint 的可选 hideSourcePresetName 字段，供休眠清单展示「来源模板」。
   */
  hideSourcePresetName?: string;
  source?: string;
  reason?: string;
  /** Correlates one template reconciliation across planning and atomic persistence logs. */
  requestId?: string;
  createdAt?: number;
  baseRevision?: string | null;
  expectedChatIdentity?: string;
  expectedFirstMessage?: unknown;
  signal?: AbortSignal;
  /** native 只校验 canonical JSON；sqlite 额外执行 DDL 与 strict hydrate 门禁。 */
  storageMode?: StorageMode;
}

export interface V2HistoryBlockDetail_ACU {
  code: 'history_indeterminate' | 'reveal_source_missing' | 'reveal_source_indeterminate';
  sheetKey: string;
  sheetName?: string;
  messageIndex?: number;
  aiFloor?: number;
  artifactKind?: 'frame' | 'checkpoint' | 'per_sheet_checkpoint' | 'operation' | 'patch';
  reason: string;
  /** 可选结构化作用域：区分「回放起点及之后的结构损坏」与「回放起点之前明确指向目标表的损坏」。 */
  indeterminateScope?: 'at_or_after_root' | 'before_root_target_corrupt';
}

/**
 * 判断提交时的历史拦截是否证明属于「回放起点及之后的结构损坏」（可按 4.8 以当前表格建立新存档）。
 * 严格依赖结构化字段，不按错误文字判断：
 * - `before_root_target_corrupt`（根前指向目标表的坏记录）与 `reveal_source_missing`/`reveal_source_indeterminate`
 *   必须保持拦截，防止建立新存档抹掉旧表证据、把旧表当成新空表。
 */
export function isHistoryBlockEligibleForCurrentTableArchive_ACU(
  detail: V2HistoryBlockDetail_ACU | null | undefined,
): boolean {
  return Boolean(
    detail
    && detail.code === 'history_indeterminate'
    && detail.indeterminateScope === 'at_or_after_root',
  );
}

class V2HistoryBlockError_ACU extends Error {
  readonly historyBlock: V2HistoryBlockDetail_ACU;

  constructor(message: string, historyBlock: V2HistoryBlockDetail_ACU) {
    super(message);
    this.name = 'V2HistoryBlockError_ACU';
    this.historyBlock = historyBlock;
  }
}

export interface CommitCurrentFloorTemplateChangesResult_ACU {
  saved: boolean;
  mode?: 'template_only' | 'scope_only' | 'v2_commit';
  messageIndex?: number;
  checkpoints?: TableSheetCheckpointV2_ACU[];
  /** 模板 key 恢复到历史 key 时的实际落盘 key。 */
  sheetKeyRedirects?: SheetKeyRedirect_ACU[];
  removedNullRowCount?: number;
  deletedSheetKeys?: string[];
  purgedMessageCount?: number;
  hardDeleteCheckpointCreated?: boolean;
  error?: string;
  historyBlock?: V2HistoryBlockDetail_ACU;
  /** 可选结构化标记：提交因兼容宽容只读态或结构性兼容修复被拒，可按 4.8 尝试以当前表格建立新存档。 */
  archiveEligible?: boolean;
}

export interface CommitCurrentFloorTemplateScopeOnlyOptions_ACU {
  isolationKey?: string;
  baselineData: TableDataObject_ACU;
  candidateData: TableDataObject_ACU;
  guideData: Record<string, any>;
  templateSource: any;
  presetName?: string;
  source?: string;
  reason?: string;
  createdAt?: number;
  expectedChatIdentity?: string;
  expectedFirstMessage?: unknown;
  signal?: AbortSignal;
  /**
   * pristine 会话（无任何实质表格数据）专用：允许 baseline 与 candidate 的持久化投影不一致。
   * 语义是「该会话尚无数据帧，模板结构只需落到聊天级配置层」，
   * 因此不要求投影匹配，但仍然不写任何 storage frame。
   * 调用方必须先用 resolveTemplateSwitchMode_ACU 确认为 pristine 才可传 true。
   */
  pristineOverride?: boolean;
}

function assertTemplateCommitChatContext_ACU(
  expectedChat: unknown[],
  options: { expectedChatIdentity?: string; expectedFirstMessage?: unknown; signal?: AbortSignal },
  operationScope?: ChatOperationScopeSnapshot_ACU,
): void {
  if (options.signal?.aborted) throw new Error('模板提交已取消。');
  const activeChat = getChatArray_ACU();
  if (!Array.isArray(activeChat) || activeChat.length === 0) throw new Error('目标聊天已切换，已取消模板提交。');
  if (options.expectedFirstMessage && (expectedChat[0] !== options.expectedFirstMessage || activeChat[0] !== options.expectedFirstMessage)) {
    throw new Error('目标聊天已切换，已取消模板提交。');
  }
  if (options.expectedChatIdentity && getActiveChatStorageIdentity_ACU(activeChat) !== options.expectedChatIdentity) {
    throw new Error('目标聊天已切换，已取消模板提交。');
  }
  if (operationScope && !isPersistOperationChatCurrent_ACU(expectedChat, operationScope)) {
    throw new Error('目标聊天已切换，已取消模板提交。');
  }
}

/**
 * 仅核对当前活跃聊天是否仍是持久化操作开始时捕获的原聊天（忽略隔离标识变化）。
 * 保存失败后仅在仍在原聊天时执行内存回滚与补偿保存，避免原地复用数组切聊天时污染新聊天或二次落盘。
 */
function isPersistOperationChatCurrent_ACU(
  chat: unknown[],
  operationScope: ChatOperationScopeSnapshot_ACU,
): boolean {
  const liveChat = getChatArray_ACU();
  return liveChat === chat
    && chatOperationScopeMatches_ACU(operationScope, liveChat, operationScope.isolationKey);
}

type TemplatePersistOperation_ACU = Extract<TableMutationOperationV2_ACU, {
  kind: 'sheet_schema_migrate' | 'meta_update';
}>;

export type TemplateSheetChange_ACU =
  | {
    kind: 'introduction';
    sheetKey: string;
    sheetData: Sheet_ACU;
    /**
     * 仅存在于内存的协调层排除表键：提交层查历史证据、查隐藏表、逐楼回放时跳过这些表键，
     * 绝不写入聊天消息、checkpoint 或任何持久化存储。
     */
    excludedHiddenSheetKeys?: readonly string[];
  }
  | {
    kind: 'rebase';
    sheetKey: string;
    sheetData: Sheet_ACU;
  }
  | {
    kind: 'reveal';
    sheetKey: string;
    sheetData: Sheet_ACU;
  }
  | {
    kind: 'hide';
    sheetKey: string;
    sheetData: Sheet_ACU;
  }
  | {
    kind: 'operations';
    sheetKey: string;
    targetSheetData: Sheet_ACU;
    operations: TemplatePersistOperation_ACU[];
  };

export type NullRowCleanupPersistStatus_ACU =
  | 'persisted'
  | 'skipped_no_changes'
  | 'skipped_no_target'
  | 'skipped_no_anchor'
  | 'skipped_no_v2_target'
  | 'skipped_invalid_data'
  | 'failed';

export interface PersistNullRowCleanupShardsOptions_ACU {
  sheetDataByKey: Record<string, Sheet_ACU>;
  isolationKey?: string;
  createdAt?: number;
}

export interface PersistNullRowCleanupShardsResult_ACU {
  status: NullRowCleanupPersistStatus_ACU;
  messageIndex?: number;
  checkpoints?: TableSheetCheckpointV2_ACU[];
  error?: string;
}

function safeJsonByteLength_ACU(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

function cloneOptionalJson_ACU<T>(value: T): T {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function countOperationUnits_ACU(operations: unknown[]): number {
  return operations.reduce<number>((sum, operation: any) => {
    if ((operation?.kind === 'sql_batch' || operation?.kind === 'sql_sheet_batch') && Array.isArray(operation.statements)) return sum + operation.statements.length;
    if (operation?.kind === 'data_replace' || operation?.kind === 'sheet_replace') return sum + 1;
    return sum + 1;
  }, 0);
}

function normalizePositiveIntegerSetting_ACU(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : fallback;
}

export function resolveCheckpointGenerationConfig_ACU(): TableCheckpointGenerationConfig_ACU {
  // 单一保留边界 checkpoint 策略下，运行期 full checkpoint 不再由用户阈值触发。
  // 这里保留 status shape 给旧调用方读取日志统计，但这些值不再参与写入判定。
  const maxOperationKbAfterCheckpoint = Number.MAX_SAFE_INTEGER;
  const cumulativeOperationRatioPercent = 100;
  const singleOperationRatioPercent = 100;

  return {
    maxEntriesAfterCheckpoint: Number.MAX_SAFE_INTEGER,
    maxOperationKbAfterCheckpoint,
    maxOperationBytesAfterCheckpoint: maxOperationKbAfterCheckpoint * 1024,
    maxOperationCountAfterCheckpoint: Number.MAX_SAFE_INTEGER,
    cumulativeOperationRatioPercent,
    singleOperationRatioPercent,
    cumulativeOperationRatio: cumulativeOperationRatioPercent / 100,
    singleOperationRatio: singleOperationRatioPercent / 100,
  };
}

function deepClone_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function generateEntryId_ACU(): string {
  return `v2_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

let nextCommitBatchSeq_ACU = 0;

function generateCommitBatchId_ACU(): string {
  nextCommitBatchSeq_ACU += 1;
  return `v2b_${Date.now().toString(36)}_${nextCommitBatchSeq_ACU.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function buildCommitRevision_ACU(seq: number | 'checkpoint', entryId: string): string {
  return `${seq}:${entryId}`;
}

export function createTableCheckpointRevisionV2_ACU(): string {
  return buildCommitRevision_ACU('checkpoint', generateEntryId_ACU());
}

type AppendMutationLogEntryOptions_ACU = Omit<TableMutationLogEntryV2_ACU,
  'seq' | 'entryId' | 'parentRevision' | 'commitRevision'> & {
  seq: number;
  parentRevision?: string | null;
};

function appendMutationLogEntry_ACU(
  frame: TableStorageFrameV2_ACU,
  options: AppendMutationLogEntryOptions_ACU,
): TableMutationLogEntryV2_ACU {
  const entryId = generateEntryId_ACU();
  const parentRevision = options.parentRevision !== undefined
    ? options.parentRevision
    : (frame.headRevision ?? null);
  const commitRevision = buildCommitRevision_ACU(options.seq, entryId);
  const entry: TableMutationLogEntryV2_ACU = {
    seq: options.seq,
    entryId,
    createdAt: options.createdAt,
    source: options.source,
    targetMessageIndex: options.targetMessageIndex,
    ...(options.ownerMessageIndex !== undefined ? { ownerMessageIndex: options.ownerMessageIndex } : {}),
    aiFloor: options.aiFloor,
    filledSheetKeys: options.filledSheetKeys,
    changedSheetKeys: options.changedSheetKeys,
    groupKeys: options.groupKeys,
    ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
    ...(options.batchId !== undefined ? { batchId: options.batchId } : {}),
    ...(options.error !== undefined ? { error: options.error } : {}),
    operations: options.operations,
    baseRevision: options.baseRevision,
    parentRevision,
    commitRevision,
    ...(options.writeSet !== undefined ? { writeSet: options.writeSet } : {}),
  };
  frame.logEntries.push(entry);
  frame.headRevision = commitRevision;
  return entry;
}

function findTargetAiMessage_ACU(chat: any[], targetMessageIndex: number | undefined): { message: any; index: number } | null {
  if (targetMessageIndex !== undefined && targetMessageIndex !== -1) {
    const message = chat[targetMessageIndex];
    if (message && !message.is_user) {
      return { message, index: targetMessageIndex };
    }
    return null;
  }

  for (let i = chat.length - 1; i >= 0; i -= 1) {
    if (chat[i] && !chat[i].is_user) {
      return { message: chat[i], index: i };
    }
  }

  return null;
}

function normalizeIncrementalReplacement_ACU(
  replacement: ReplaceExistingIncrementalOptions_ACU | undefined,
  targetMessageIndex: number,
  chat: any[],
): { targetMessageIndices: number[]; targetSheetKeys: string[] } | { error: string } | null {
  if (!replacement) return null;
  if (!Array.isArray(replacement.targetMessageIndices) || replacement.targetMessageIndices.length === 0) {
    return { error: 'V2 incremental replacement requires non-empty targetMessageIndices.' };
  }
  if (!Array.isArray(replacement.targetSheetKeys) || replacement.targetSheetKeys.length === 0) {
    return { error: 'V2 incremental replacement requires non-empty targetSheetKeys.' };
  }
  const targetMessageIndices = replacement.targetMessageIndices.map(Number);
  if (targetMessageIndices.some(index => !Number.isInteger(index) || index < 0 || index >= chat.length)
    || new Set(targetMessageIndices).size !== targetMessageIndices.length
    || !targetMessageIndices.includes(targetMessageIndex)
    || targetMessageIndices.some(index => !chat[index] || chat[index].is_user)) {
    return { error: 'V2 incremental replacement targetMessageIndices must contain unique existing AI message indices including the persist target.' };
  }
  const targetSheetKeys = replacement.targetSheetKeys.map(sheetKey => String(sheetKey || '').trim());
  if (targetSheetKeys.some(sheetKey => !sheetKey.startsWith('sheet_'))
    || new Set(targetSheetKeys).size !== targetSheetKeys.length) {
    return { error: 'V2 incremental replacement targetSheetKeys must contain unique sheet_ keys.' };
  }
  return { targetMessageIndices, targetSheetKeys };
}

function buildReplacementPurgedIsolatedDataOverrides_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndices: number[],
  targetSheetKeys: string[],
  runtimeData?: TableDataObject_ACU | null,
): Map<number, Record<string, any>> {
  const aliases = collectSheetIdentityAliasesForPurge_ACU(chat, isolationKey, targetSheetKeys, runtimeData);
  const overrides = new Map<number, Record<string, any>>();
  for (const messageIndex of targetMessageIndices) {
    const nextIsolatedData = cloneIsolatedData_ACU(chat[messageIndex]) as Record<string, any>;
    const tagData = nextIsolatedData[isolationKey];
    if (!isV2TagData_ACU(tagData)) continue;
    if (purgeManualRefillIncrementalSheetKeysFromStorageFrameV2_ACU(
      tagData.storageFrame,
      new Set(aliases.sheetKeys),
      aliases.sqlTableNames,
      aliases.independentSheetKeys,
    )) {
      overrides.set(messageIndex, nextIsolatedData);
    }
  }
  return overrides;
}

/** 构造 replacement 落盘前的只读候选聊天，供写前门闸与追平预检复用。 */
export function buildReplacementPurgedCandidateChat_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndices: number[],
  targetSheetKeys: string[],
): any[] {
  const overrides = buildReplacementPurgedIsolatedDataOverrides_ACU(
    chat,
    isolationKey,
    targetMessageIndices,
    targetSheetKeys,
  );
  return overrides.size > 0
    ? buildCandidateChatWithIsolatedDataOverrides_ACU(chat, overrides)
    : chat;
}

const KNOWN_UNREADABLE_PURGE_SHEET_OP_KINDS_ACU = new Set([
  'row_upsert',
  'row_delete',
  'meta_update',
  'sheet_replace',
  'sheet_schema_migrate',
]);

function normalizeFrameHeadRevisionAfterSurgicalPurge_ACU(frame: any, removedCommitRevisions: ReadonlySet<string>): void {
  if (!isObjectRecord_ACU(frame)) return;
  const entries = Array.isArray(frame.logEntries) ? frame.logEntries : [];
  if (typeof frame.headRevision === 'string' && removedCommitRevisions.has(frame.headRevision)) {
    let lastRevision: string | null = null;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const rev = entries[i]?.commitRevision ?? entries[i]?.revision;
      if (typeof rev === 'string' && rev.trim()) {
        lastRevision = rev;
        break;
      }
    }
    frame.headRevision = lastRevision;
  }
}

function removeFailingOperationFromFrame_ACU(
  frame: any,
  failure: { seq: number; operationIndex: number; kind: string; failingStatementIndex: number | null },
  targetSheetKeySet: ReadonlySet<string>,
  targetSqlTableNames: ReadonlySet<string>,
  independentSheetKeys?: ReadonlySet<string>,
): boolean {
  if (!isObjectRecord_ACU(frame) || !Array.isArray(frame.logEntries)) return false;
  const entryIdx = frame.logEntries.findIndex(
    (entry: any) => isObjectRecord_ACU(entry) && Number(entry.seq) === failure.seq,
  );
  if (entryIdx < 0) return false;
  const entry = frame.logEntries[entryIdx];
  const sheetKeySet = new Set(targetSheetKeySet);
  const effectiveSqlTableNames = collectSqlTargetTableNamesFromStorageFrameV2_ACU(frame, sheetKeySet);
  for (const name of targetSqlTableNames) effectiveSqlTableNames.add(name);

  const isPatch = failure.kind.startsWith('patch:');
  const operations = isPatch ? entry.patches : entry.operations;
  const index = failure.operationIndex;
  if (!Array.isArray(operations) || index < 0 || index >= operations.length) return false;
  const op = operations[index];
  if (!isObjectRecord_ACU(op) || op.kind === 'data_replace') return false;

  if (op.kind === 'sql_batch' || op.kind === 'sql_sheet_batch') {
    const statements = op.statements;
    if (!Array.isArray(statements) || !statements.length) return false;
    // 只在失败路径计算归属：空语句不占序号，同一项可能被拆为多句。
    // 不能唯一裁掉一整项时保留原记录，交回已有的不可读处理流程。
    let remaining = failure.failingStatementIndex;
    let badIndex = -1;
    for (const [i, raw] of statements.entries()) {
      const count = normalizeSqlStatementsForReplay_ACU([raw]).length;
      if (remaining === null) {
        if (statements.length === 1 && count === 1) badIndex = i;
        break;
      }
      if (remaining < count) {
        if (remaining === 0 && count === 1) badIndex = i;
        break;
      }
      remaining -= count;
    }
    if (badIndex < 0) return false;
    const single = { ...op, statements: [statements[badIndex]] };
    const owned = op.kind === 'sql_sheet_batch'
      ? (typeof op.sheetKey === 'string' && sheetKeySet.has(op.sheetKey))
        || purgeSqlSheetBatchOperationV2_ACU(single, effectiveSqlTableNames, independentSheetKeys).changed
      : purgeSqlBatchOperationV2_ACU(single, effectiveSqlTableNames).changed;
    if (!owned) return false;
    if (statements.length === 1) operations.splice(index, 1);
    else {
      statements.splice(badIndex, 1);
      if (Array.isArray(op.params)) op.params.splice(badIndex, 1);
    }
  } else if (isPatch) {
    const purged = purgePatchArrayV2_ACU([op], sheetKeySet, effectiveSqlTableNames, independentSheetKeys);
    if (!purged.changed) return false;
    if (Array.isArray(purged.value) && purged.value.length) operations[index] = purged.value[0];
    else operations.splice(index, 1);
  } else {
    if (typeof op.kind !== 'string' || !KNOWN_UNREADABLE_PURGE_SHEET_OP_KINDS_ACU.has(op.kind)
      || typeof op.sheetKey !== 'string' || !sheetKeySet.has(op.sheetKey)) return false;
    operations.splice(index, 1);
  }
  const hasRemainingOps = Array.isArray(entry.operations) && entry.operations.length > 0;
  const hasRemainingPatches = Array.isArray(entry.patches) && entry.patches.length > 0;
  const hasOtherFilled = Array.isArray(entry.filledSheetKeys)
    && entry.filledSheetKeys.some((key: unknown) => typeof key === 'string' && !targetSheetKeySet.has(key));
  const hasOtherGroup = Array.isArray(entry.groupKeys)
    && entry.groupKeys.some((key: unknown) => typeof key === 'string' && !targetSheetKeySet.has(key));
  if (!hasRemainingOps && !hasRemainingPatches && !hasOtherFilled && !hasOtherGroup) {
    const removedRevs = new Set<string>();
    if (typeof entry.commitRevision === 'string') removedRevs.add(entry.commitRevision);
    if (typeof entry.revision === 'string') removedRevs.add(entry.revision);
    frame.logEntries.splice(entryIdx, 1);
    normalizeFrameHeadRevisionAfterSurgicalPurge_ACU(frame, removedRevs);
  }
  return true;
}

function countRemovableTargetLogUnits_ACU(
  chat: any[],
  isolationKey: string,
  targetIndexSet: ReadonlySet<number>,
): number {
  let total = 0;
  for (const idx of targetIndexSet) {
    const tagData = readIsolatedTagData_ACU(chat[idx], isolationKey) as any;
    if (!isV2TagData_ACU(tagData)) continue;
    const entries = Array.isArray(tagData.storageFrame?.logEntries) ? tagData.storageFrame.logEntries : [];
    for (const entry of entries) {
      if (!isObjectRecord_ACU(entry)) continue;
      if (Array.isArray(entry.operations)) {
        for (const op of entry.operations) {
          total += Array.isArray((op as any)?.statements) && (op as any).statements.length > 1
            ? (op as any).statements.length
            : 1;
        }
      }
      if (Array.isArray(entry.patches)) {
        for (const patch of entry.patches) {
          total += Array.isArray((patch as any)?.statements) && (patch as any).statements.length > 1
            ? (patch as any).statements.length
            : 1;
        }
      }
    }
  }
  return total;
}

/**
 * 追平与自动填表保留可读手动记录模式：
 * 以兼容回放定位目标楼层内确实完全读不出的目标表损坏操作并逐条外科裁剪：
 * - 兼容方式（如 temporary_sheet_anchor / 宽容回放）能读出的操作绝不当坏记录裁掉；
 * - 坏记录支持旧格式 entry.patches 与多表 sql_batch 单语句裁剪，保留其他表及同记录中可读部分；
 * - 步骤上限按目标楼层实际记录数动态限定，保证有限步结束。
 */
export async function buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndices: number[],
  targetSheetKeys: string[],
  runtimeData?: TableDataObject_ACU | null,
): Promise<Map<number, Record<string, any>>> {
  const overrides = new Map<number, Record<string, any>>();
  if (!Array.isArray(chat) || targetMessageIndices.length === 0 || targetSheetKeys.length === 0) {
    return overrides;
  }
  const targetIndexSet = new Set(
    targetMessageIndices.filter(idx => Number.isInteger(idx) && idx >= 0 && idx < chat.length),
  );
  if (targetIndexSet.size === 0) return overrides;
  const maxSurgicalSteps = countRemovableTargetLogUnits_ACU(chat, isolationKey, targetIndexSet);
  if (maxSurgicalSteps <= 0) return overrides;
  const maxTargetIndex = Math.max(...targetIndexSet);
  const aliases = collectSheetIdentityAliasesForPurge_ACU(chat, isolationKey, targetSheetKeys, runtimeData);
  const targetSheetKeySet = new Set(aliases.sheetKeys);
  const targetSqlTableNames = new Set(aliases.sqlTableNames);

  for (let step = 0; step < maxSurgicalSteps; step += 1) {
    const candidateChat = overrides.size > 0
      ? buildCandidateChatWithIsolatedDataOverrides_ACU(chat, overrides)
      : chat;
    try {
      await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
        maxMessageIndex: maxTargetIndex,
        updateRuntimeState: false,
        backgroundFixation: 'skip',
      });
      return overrides;
    } catch (error) {
      const failurePoint = error instanceof V2ReplayOperationError_ACU
        ? error
        : getLegacyPatchReplayFailurePoint_ACU(error);
      if (!failurePoint || !targetIndexSet.has(failurePoint.messageIndex)) {
        return overrides;
      }
      const nextIsolatedData = overrides.get(failurePoint.messageIndex)
        ?? (cloneIsolatedData_ACU(chat[failurePoint.messageIndex]) as Record<string, any>);
      const tagData = nextIsolatedData?.[isolationKey];
      if (!isV2TagData_ACU(tagData)) return overrides;
      const removed = removeFailingOperationFromFrame_ACU(
        tagData.storageFrame,
        {
          seq: failurePoint.seq,
          operationIndex: failurePoint.operationIndex,
          kind: failurePoint.kind,
          failingStatementIndex: getFailedReplaySqlIndex_ACU(error),
        },
        targetSheetKeySet,
        targetSqlTableNames,
        aliases.independentSheetKeys,
      );
      if (!removed) return overrides;
      overrides.set(failurePoint.messageIndex, nextIsolatedData);
    }
  }
  return overrides;
}

/** 构造「仅裁剪不可读目标表坏日志」后的只读候选聊天，供追平预检与基底回放复用。 */
export async function buildUnreadableOnlyPurgedCandidateChat_ACU(
  chat: any[],
  isolationKey: string,
  targetMessageIndices: number[],
  targetSheetKeys: string[],
  runtimeData?: TableDataObject_ACU | null,
): Promise<any[]> {
  const overrides = await buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(
    chat,
    isolationKey,
    targetMessageIndices,
    targetSheetKeys,
    runtimeData,
  );
  return overrides.size > 0
    ? buildCandidateChatWithIsolatedDataOverrides_ACU(chat, overrides)
    : chat;
}

function countAiFloor_ACU(chat: any[], messageIndex: number): number {
  let count = 0;
  for (let i = 0; i <= messageIndex && i < chat.length; i += 1) {
    if (chat[i] && !chat[i].is_user) count += 1;
  }
  return count;
}

/**
 * 判断目标楼层及之前是否存在可作为回放锚点的 full checkpoint。
 *
 * 缺少锚点时本次写入会被 persist 层视为初始 full checkpoint，
 * 调用方必须只提交 afterData 快照、不得附带 operations。
 */
export function hasAnyV2Checkpoint_ACU(chat: any[], isolationKey: string, maxMessageIndex = chat.length - 1): boolean {
  const hasFullCheckpoint = chat.slice(0, Math.max(0, maxMessageIndex + 1)).some(message => {
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    return isV2TagData_ACU(tagData) && tagData.storageFrame.checkpoint?.kind === 'full';
  });
  return hasFullCheckpoint || findLatestTransitionCheckpoint_ACU(chat, isolationKey, maxMessageIndex) !== null;
}

function hasAnyV2Frame_ACU(chat: any[], isolationKey: string, maxMessageIndex = chat.length - 1): boolean {
  return chat.slice(0, Math.max(0, maxMessageIndex + 1)).some(message => {
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    return isV2TagData_ACU(tagData);
  });
}

function projectReplayComparableData_ACU(data: TableDataObject_ACU): TableDataObject_ACU {
  const projected = deepClone_ACU(data);
  for (const [key, value] of Object.entries(projected)) {
    if (!key.startsWith('sheet_') || !isObjectRecord_ACU(value)) continue;
    delete (value as Record<string, any>).seedRows;
  }
  return projected;
}

/**
 * 取 Sheet 表头行（content[0]）并做最小归一：null 统一为空串。
 * 不做别名改写或 trim——任何未归一化的真实差异都应 fail-closed 拒绝降级。
 */
function projectSheetHeaderCells_ACU(sheet: Sheet_ACU): string[] {
  const content = sheet.content;
  if (!Array.isArray(content) || !Array.isArray(content[0])) return [];
  return content[0].map(cell => (cell === null ? '' : String(cell)));
}

/**
 * 提取 DDL 的物理列身份，排除显示层注释与 DDL 原文。
 * 只比较 sqlName/类型/主键/NOT NULL/默认值——「只改显示表头同步 DDL 注释」
 * 不构成结构差异，不得触发降级阻断。
 * DDL 缺失或空时返回空数组；两侧 DDL 存在性不同即视为结构差异。
 */
function projectSheetDDLIdentity_ACU(ddl: unknown): Array<{
  sqlName: string;
  declaredType: string | null;
  isPrimaryKey: boolean;
  isNotNull: boolean;
  hasDefault: boolean;
  defaultExpression: string | null;
}> {
  const text = typeof ddl === 'string' ? ddl : '';
  if (!text.trim()) return [];
  return parseDDLColumnInfos_ACU(text).map(column => ({
    sqlName: column.sqlName,
    declaredType: column.declaredType,
    isPrimaryKey: column.isPrimaryKey,
    isNotNull: column.isNotNull,
    hasDefault: column.hasDefault,
    defaultExpression: column.defaultExpression,
  }));
}

/**
 * Header-only 回放比较专用结构投影（P0 修复核心）。
 *
 * template_only_root 降级前，候选回放（模板临时基线）与原 checkpoint 比较的是
 * 「表结构」而非「全部持久化字段」：checkpoint 携带旧模板的 updateConfig、
 * exportConfig、sourceData.note 等非结构配置，模板基线携带当前配置，全量指纹
 * 比较必然把「仅改配置」误报为结构不一致。
 *
 * 本投影只保留影响表集合与作用域的结构字段：
 * - mate 仅保留 type/version（格式标识，排除注入配置与 UI sentinel）
 * - 每张表保留 uid/name/orderNo（身份、显示名、顺序）
 * - content[0] 完整表头行（row_id 位置与列顺序）
 * - DDL 物理列身份（见 projectSheetDDLIdentity_ACU）
 *
 * 任何真实结构变化（表增删、表头改名、列增删/位移、row_id 变化、DDL 物理列
 * 变化）都会改变指纹，维持 fail-closed。
 */
function projectHeaderOnlyReplayComparableData_ACU(data: TableDataObject_ACU): TableDataObject_ACU {
  const projected: Record<string, unknown> = {};
  const mate = (data as Record<string, any>).mate;
  if (isObjectRecord_ACU(mate)) {
    projected.mate = { type: mate.type, version: mate.version };
  }
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith('sheet_') || !isObjectRecord_ACU(value)) continue;
    const sheet = value as Sheet_ACU;
    projected[key] = {
      uid: sheet.uid,
      name: sheet.name,
      orderNo: sheet.orderNo,
      header: projectSheetHeaderCells_ACU(sheet),
      ddlColumns: projectSheetDDLIdentity_ACU(sheet.sourceData ? sheet.sourceData.ddl : ''),
    };
  }
  return projected as TableDataObject_ACU;
}

/**
 * 结构差异诊断：与 projectHeaderOnlyReplayComparableData_ACU 的投影字段一一对应，
 * 保证「指纹不等 ⇒ 本函数至少返回一条差异」。
 */
function diffHeaderOnlyReplayStructures_ACU(
  checkpointData: TableDataObject_ACU,
  replayData: TableDataObject_ACU,
): string[] {
  const details: string[] = [];
  const checkpointKeys = Object.keys(checkpointData).filter(key => key.startsWith('sheet_'));
  const replayKeys = Object.keys(replayData).filter(key => key.startsWith('sheet_'));
  const addedSheets = replayKeys.filter(key => !checkpointKeys.includes(key));
  const removedSheets = checkpointKeys.filter(key => !replayKeys.includes(key));
  if (addedSheets.length > 0) details.push(`addedSheets=[${addedSheets.join(',')}]`);
  if (removedSheets.length > 0) details.push(`removedSheets=[${removedSheets.join(',')}]`);
  const mateA = (checkpointData as Record<string, any>).mate;
  const mateB = (replayData as Record<string, any>).mate;
  if (mateA?.type !== mateB?.type) details.push('mate.typeChanged');
  if (mateA?.version !== mateB?.version) details.push('mate.versionChanged');
  for (const key of checkpointKeys) {
    if (!replayKeys.includes(key)) continue;
    const checkpointSheet = checkpointData[key] as Sheet_ACU;
    const replaySheet = replayData[key] as Sheet_ACU;
    if (checkpointSheet.uid !== replaySheet.uid) details.push(`${key}.uidChanged`);
    if (checkpointSheet.name !== replaySheet.name) details.push(`${key}.nameChanged`);
    if (checkpointSheet.orderNo !== replaySheet.orderNo) details.push(`${key}.orderChanged`);
    const checkpointHeader = projectSheetHeaderCells_ACU(checkpointSheet);
    const replayHeader = projectSheetHeaderCells_ACU(replaySheet);
    if (JSON.stringify(checkpointHeader) !== JSON.stringify(replayHeader)) details.push(`${key}.headerChanged`);
    const checkpointDdl = projectSheetDDLIdentity_ACU(checkpointSheet.sourceData ? checkpointSheet.sourceData.ddl : '');
    const replayDdl = projectSheetDDLIdentity_ACU(replaySheet.sourceData ? replaySheet.sourceData.ddl : '');
    if (JSON.stringify(checkpointDdl) !== JSON.stringify(replayDdl)) details.push(`${key}.ddlChanged`);
  }
  return details;
}

async function verifyTemporaryBaselineUpgrade_ACU(
  replayData: TableDataObject_ACU,
  operations: TableMutationOperationV2_ACU[],
  afterData: TableDataObject_ACU,
): Promise<boolean> {
  const expected = deepClone_ACU(replayData);
  for (const operation of operations) await applyTableOperationV2_ACU(expected, operation);
  return getTableDataFingerprint_ACU(projectReplayComparableData_ACU(expected))
    === getTableDataFingerprint_ACU(projectReplayComparableData_ACU(afterData));
}

function buildCandidateChatWithIsolatedDataOverrides_ACU(
  chat: any[],
  isolatedDataByMessageIndex: Map<number, Record<string, any>>,
): any[] {
  return chat.map((message, messageIndex) => {
    const isolatedData = isolatedDataByMessageIndex.get(messageIndex);
    return isolatedData === undefined
      ? message
      : { ...message, TavernDB_ACU_IsolatedData: isolatedData };
  });
}

async function validateTemporaryBaselineUpgradeCandidate_ACU(
  candidateChat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  afterData: TableDataObject_ACU,
): Promise<string | null> {
  const validateReplay = async (
    scope: 'boundary' | 'suffix',
    options: { maxMessageIndex?: number },
  ): Promise<string | null> => {
    let replay;
    try {
      replay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
        ...options,
        updateRuntimeState: false,
        yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
        compatibilityMode: 'disabled',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `V2 candidate_${scope}_replay_failed: ${message}`;
    }
    if (!replay || replay.baseKind !== 'full_checkpoint') {
      return `V2 candidate_${scope}_replay_failed: 未能从正式 full checkpoint 建立回放基底。`;
    }
    if (replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) {
      return `V2 candidate_requires_convergence: ${scope} replay 仍依赖临时 Sheet 补锚。`;
    }
    if (scope === 'boundary'
      && getTableDataFingerprint_ACU(projectReplayComparableData_ACU(replay.data))
        !== getTableDataFingerprint_ACU(projectReplayComparableData_ACU(afterData))) {
      return 'V2 candidate_boundary_replay_failed: checkpoint 边界回放结果与 afterData 不一致。';
    }
    return null;
  };

  return await validateReplay('boundary', { maxMessageIndex: targetMessageIndex })
    || await validateReplay('suffix', {});
}

/**
 * 普通增量追加后的写时严格探针：候选 chat（含本次 entry）在目标楼层边界必须能被严格回放。
 *
 * 追加 entry 的写入方以「写入时基底」（live runtime / 上一批结果）生成 operations，而
 * 回放把它们叠加在「≤ 目标楼层的历史」之上；两者不一致时（典型：追平以 live 快照为
 * prompt 基底却写到早期楼层），INSERT 会在回放里撞 UNIQUE、UPDATE 会落到不存在的行。
 * 这样的 entry 一旦落盘，之后所有加载都只能走兼容宽容回放，全部写路径被门闸拒绝。
 * 因此必须在落盘前用 compatibilityMode:'disabled' 探针拦截：回放抛错即拒绝本次写入。
 * 返回 null 的回放（无 full 根）不在本探针职责内——该形态由 temporaryBaselineUpgrade 路径覆盖。
 */
async function validateAppendedOperationsReplayCandidate_ACU(
  candidateChat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  appendedEntries: Array<{ messageIndex: number; seq: number }>,
  scope: string,
): Promise<string | TableDataObject_ACU | null> {
  const appendedEntryKeys = new Set(appendedEntries.map(entry => `${entry.messageIndex}:${entry.seq}`));
  const isAppendedFailure = (failure: { messageIndex: number; seq: number } | undefined): boolean => {
    return !!failure && appendedEntryKeys.has(`${failure.messageIndex}:${failure.seq}`);
  };
  const compatReadonlyRejection = (strictError: string): string => buildCompatReadonlyWriteRejectionMessage_ACU(
    scope,
    { legacyToleranceDiagnosis: { strictError, tolerances: [], identityRemaps: [] } },
  );
  let boundaryData: TableDataObject_ACU | null = null;
  const probeReplay = async (probeOptions: { maxMessageIndex?: number }, isSuffixProbe: boolean): Promise<string | null> => {
    let replay;
    try {
      replay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
        ...probeOptions,
        updateRuntimeState: false,
        yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
        compatibilityMode: 'disabled',
      });
    } catch (error) {
      const strictError = error instanceof Error ? error.message : String(error);
      if (error instanceof V2ReplayOperationError_ACU && isAppendedFailure(error)) {
        return buildAppendedOperationsWriteRejectionMessage_ACU(strictError);
      }
      if (isSuffixProbe && error instanceof V2ReplayOperationError_ACU && error.messageIndex > targetMessageIndex) {
        return buildAppendedOperationsWriteRejectionMessage_ACU(
          `早期楼层增量导致后续楼层 #${error.messageIndex} 无法严格回放：${strictError}`,
        );
      }
      return compatReadonlyRejection(strictError);
    }
    if (replay?.baseKind === 'compat_tolerant_replay') {
      const diagnosis = replay.legacyToleranceDiagnosis;
      const strictError = diagnosis?.strictError || '严格回放失败';
      const strictFailure = diagnosis?.strictFailure;
      if (isAppendedFailure(strictFailure)) {
        return buildAppendedOperationsWriteRejectionMessage_ACU(strictError);
      }
      if (isSuffixProbe && strictFailure && strictFailure.messageIndex > targetMessageIndex) {
        return buildAppendedOperationsWriteRejectionMessage_ACU(
          `早期楼层增量导致后续楼层 #${strictFailure.messageIndex} 无法严格回放：${strictError}`,
        );
      }
      return compatReadonlyRejection(strictError);
    }
    if (!isSuffixProbe) boundaryData = replay?.data ?? null;
    return null;
  };

  const boundaryError = await probeReplay({ maxMessageIndex: targetMessageIndex }, false);
  if (boundaryError) return boundaryError;
  if (hasV2StateMutationsAfterMessageIndex_ACU(candidateChat, isolationKey, targetMessageIndex)) {
    const error = await probeReplay({}, true);
    if (error) return error;
  }
  return boundaryData;
}

async function validateProvisionalConvergenceCandidate_ACU(
  candidateChat: any[],
  isolationKey: string,
  targetMessageIndex: number,
): Promise<string | null> {
  // 单根不变量显式守护：候选 chat 同一隔离键下至多一个 full checkpoint。
  // convergence 只允许把临时锚点固化到既有唯一根，绝不允许候选再造出第二个基线。
  const invariantViolation = assertSingleActiveFullCheckpointV2_ACU(candidateChat, isolationKey, 'convergence_candidate');
  if (invariantViolation) return invariantViolation;
  for (const [scope, options] of [
    ['boundary', { maxMessageIndex: targetMessageIndex }],
    ['suffix', {}],
  ] as const) {
    try {
      const replay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
        ...options,
        updateRuntimeState: false,
        yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
        compatibilityMode: 'disabled',
      });
      if (!replay || replay.baseKind !== 'full_checkpoint') {
        return `V2 convergence_candidate_${scope}_replay_failed: 候选未能从正式 full checkpoint 建立回放基底。`;
      }
      if (replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) {
        return `V2 convergence_candidate_${scope}_requires_repair: 候选仍依赖兼容补锚。`;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `V2 convergence_candidate_${scope}_replay_failed: ${message}`;
    }
  }
  return null;
}

/**
 * 从当前模板重新解析 header-only snapshot，并校验与 replay 当时记录一致。
 *
 * 锚点数据不随 compatibilityRepairs 持久化（replay 只记录了 templateFingerprint），
 * 因此收敛侧必须重新解析模板；用指纹校验可防止模板在两次解析之间被改，
 * 不一致即 fail-closed，绝不基于不可信的模板数据写锚点。
 */
function resolveConvergenceAnchorSheetData_ACU(
  chat: any[],
  isolationKey: string,
  repairs: readonly TableReplayCompatibilityRepairV2_ACU[],
): { bySheetKey: Map<string, Sheet_ACU>; error?: undefined } | { bySheetKey?: undefined; error: string } {
  const headerOnly = resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
  if (!headerOnly) {
    return { error: 'V2 收敛无法从当前聊天模板重新解析 header-only 锚点数据，已拒绝自动收敛。' };
  }
  const fingerprint = getTableDataFingerprint_ACU(headerOnly);
  const bySheetKey = new Map<string, Sheet_ACU>();
  for (const repair of repairs) {
    if (repair.templateFingerprint && repair.templateFingerprint !== fingerprint) {
      return { error: `V2 收敛模板指纹不一致（replay 时 ${repair.templateFingerprint}，当前 ${fingerprint}），模板已在补锚后被修改，拒绝按不可信模板写锚点。` };
    }
    const sheet = headerOnly[repair.sheetKey];
    if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet) || !('content' in sheet)) {
      return { error: `V2 收敛锚点缺少目标表 ${repair.sheetKey} 的模板数据，已拒绝自动收敛。` };
    }
    const sheetData = sheet as Sheet_ACU;
    bySheetKey.set(repair.sheetKey, deepClone_ACU(sheetData));
  }
  return { bySheetKey };
}

/**
 * 把 per-sheet 锚点写入目标帧的 perSheetCheckpoints（untimed）。
 *
 * - timeline 取 untimed（undefined）：回放循环在帧开头对 untimed checkpoint
 *   整表写入 state，无需引入 introduction/rebase 等时序标记；锚点落在 full
 *   根帧时在 state 初始化后立即生效（storage-frame-v2-replay.ts:1349）。
 * - 目标帧若已有同表 log entry，按 logEntryConflictsWithSheetCheckpoint_ACU 语义拒绝
 *   （对齐 persistTableSheetCheckpointV2Core_ACU 的冲突守卫），不新造规则。
 */
function writeSheetAnchorCheckpointsToFrame_ACU(
  frame: TableStorageFrameV2_ACU,
  bySheetKey: Map<string, Sheet_ACU>,
  createdAt: number,
  baseRevision: string | null | undefined,
  context: { messageIndex: number; aiFloor: number; isolationKey: string },
): { ok: true } | { ok: false; error: string } {
  for (const [sheetKey, sheet] of bySheetKey) {
    const conflictingEntry = (frame.logEntries || []).find(entry => logEntryConflictsWithSheetCheckpoint_ACU(entry, sheetKey));
    if (conflictingEntry) {
      return { ok: false, error: `V2 收敛锚点无法写入：根帧已有同表 log entry（sheetKey=${sheetKey}, entryId=${conflictingEntry.entryId}），请先恢复。` };
    }
    const checkpointResult = buildCanonicalSheetCheckpoint_ACU({
      createdAt,
      reason: 'integrity_repair',
      sheetKey,
      data: sheet,
      baseRevision,
      context,
    });
    if (checkpointResult.checkpoint === undefined) {
      return { ok: false, error: `V2 收敛锚点构建失败（${sheetKey}）：${checkpointResult.error}` };
    }
    frame.perSheetCheckpoints = {
      ...(frame.perSheetCheckpoints || {}),
      [sheetKey]: checkpointResult.checkpoint,
    };
  }
  return { ok: true };
}


async function validateHardDeleteCandidate_ACU(
  candidateChat: any[],
  isolationKey: string,
  targetMessageIndex: number,
  deletedSheetKeys: string[],
  expectedData: TableDataObject_ACU,
): Promise<string | null> {
  let replay;
  try {
    replay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
      maxMessageIndex: targetMessageIndex,
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `V2 hard-delete candidate replay failed: ${message}`;
  }
  if (!replay || replay.baseKind !== 'full_checkpoint') {
    return 'V2 hard-delete candidate replay failed: 未能从正式 full checkpoint 建立回放基底。';
  }
  if (replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) {
    return 'V2 hard-delete candidate replay requires compatibility convergence.';
  }
  const resurrectedSheetKeys = deletedSheetKeys.filter(sheetKey => Object.prototype.hasOwnProperty.call(replay.data, sheetKey));
  if (resurrectedSheetKeys.length > 0) {
    return `V2 hard-delete candidate replay resurrected deleted Sheet: ${resurrectedSheetKeys.join(', ')}。`;
  }
  if (getTableDataFingerprint_ACU(projectReplayComparableData_ACU(replay.data))
    !== getTableDataFingerprint_ACU(projectReplayComparableData_ACU(expectedData))) {
    return 'V2 hard-delete candidate replay does not match the requested terminal template state.';
  }
  return null;
}

function collectSheetRowIdSetForCandidateCheck_ACU(sheet: unknown): Set<string> {
  const ids = new Set<string>();
  if (!isObjectRecord_ACU(sheet) || !Array.isArray(sheet.content)) return ids;
  for (const row of sheet.content.slice(1)) {
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').trim();
    if (rowId) ids.add(rowId);
  }
  return ids;
}

function normalizeSheetContentForCandidateCheck_ACU(sheet: unknown): string[][] {
  if (!isObjectRecord_ACU(sheet) || !Array.isArray(sheet.content)) return [];
  return sheet.content
    .filter(Array.isArray)
    .map(row => row.map(cell => (cell === null || cell === undefined ? '' : String(cell))));
}

function areSheetContentRowsEqualForCandidateCheck_ACU(left: unknown, right: unknown): boolean {
  const leftRows = normalizeSheetContentForCandidateCheck_ACU(left);
  const rightRows = normalizeSheetContentForCandidateCheck_ACU(right);
  if (leftRows.length !== rightRows.length) return false;
  for (let rowIndex = 0; rowIndex < leftRows.length; rowIndex += 1) {
    const l = leftRows[rowIndex];
    const r = rightRows[rowIndex];
    if (l.length !== r.length) return false;
    for (let colIndex = 0; colIndex < l.length; colIndex += 1) {
      if (l[colIndex] !== r[colIndex]) return false;
    }
  }
  return true;
}

async function validateTemplateCommitCandidateReplay_ACU(params: {
  candidateChat: any[];
  isolationKey: string;
  targetMessageIndex: number;
  beforeActiveState: TableDataObject_ACU;
  beforeLifecycle: TableSheetLifecycleProjectionV2_ACU;
  checkpoints: readonly TableSheetCheckpointV2_ACU[];
  requestedChanges: readonly TemplateSheetChange_ACU[];
  hideSheetKeys: ReadonlySet<string>;
  revealSourceBySheetKey: ReadonlyMap<string, Sheet_ACU>;
  guideData: unknown;
  templateSnapshotOverride?: unknown;
}): Promise<string | null> {
  const {
    candidateChat,
    isolationKey,
    targetMessageIndex,
    beforeActiveState,
    beforeLifecycle,
    checkpoints,
    requestedChanges,
    hideSheetKeys,
    revealSourceBySheetKey,
    guideData,
    templateSnapshotOverride,
  } = params;

  let candidateReplay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>>;
  try {
    candidateReplay = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
      maxMessageIndex: targetMessageIndex,
      updateRuntimeState: false,
      skipSnapshotCache: true,
      ...(templateSnapshotOverride !== undefined ? { templateSnapshotOverride } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `保存前候选回放校验失败：回放候选提交时发生异常（${message}），本次未写入。`;
  }
  if (!candidateReplay || !isObjectRecord_ACU(candidateReplay.data)) {
    return '保存前候选回放校验失败：无法回放本次提交后的表格状态，本次未写入。';
  }

  type ExpectedActiveEntry = {
    name: string;
    kind: 'unchanged' | 'introduction' | 'reveal' | 'rebase' | 'operations';
    beforeSheet?: Sheet_ACU;
    requiredRowIds: Set<string>;
  };
  const expectedActive = new Map<string, ExpectedActiveEntry>();
  for (const [key, rawSheet] of Object.entries(beforeActiveState)) {
    if (!key.startsWith('sheet_') || !isObjectRecord_ACU(rawSheet)) continue;
    if (hideSheetKeys.has(key)) continue;
    const sheet = rawSheet as Sheet_ACU;
    expectedActive.set(key, {
      name: String(sheet.name || ''),
      kind: 'unchanged',
      beforeSheet: sheet,
      requiredRowIds: collectSheetRowIdSetForCandidateCheck_ACU(sheet),
    });
  }

  for (const change of requestedChanges) {
    if (change.kind !== 'operations') continue;
    const beforeSheet = isObjectRecord_ACU(beforeActiveState[change.sheetKey])
      ? (beforeActiveState[change.sheetKey] as Sheet_ACU)
      : undefined;
    let expectedName = String(change.targetSheetData?.name || beforeSheet?.name || '');
    let hasRowMutatingOperation = false;
    for (const op of change.operations) {
      if (!isObjectRecord_ACU(op)) continue;
      const opKind = String((op as { kind?: unknown }).kind || '');
      if (opKind === 'meta_update' && isObjectRecord_ACU((op as any).meta) && typeof (op as any).meta.name === 'string') {
        expectedName = (op as any).meta.name;
      } else if (opKind === 'sheet_replace' && isObjectRecord_ACU((op as any).sheet) && typeof (op as any).sheet.name === 'string') {
        expectedName = (op as any).sheet.name;
        hasRowMutatingOperation = true;
      } else if (opKind !== 'meta_update' && opKind !== 'sheet_schema_migrate') {
        hasRowMutatingOperation = true;
      }
    }
    const requiredRowIds = hasRowMutatingOperation
      ? collectSheetRowIdSetForCandidateCheck_ACU(change.targetSheetData)
      : collectSheetRowIdSetForCandidateCheck_ACU(beforeSheet);
    expectedActive.set(change.sheetKey, {
      name: expectedName,
      kind: 'operations',
      beforeSheet,
      requiredRowIds,
    });
  }

  const restoredHiddenKeys = new Set<string>();
  for (const cp of checkpoints) {
    if (cp.timeline?.kind === 'sheet_hide') continue;
    if (!cp.sheetKey.startsWith('sheet_') || !isObjectRecord_ACU(cp.data)) continue;
    const beforeSheet = isObjectRecord_ACU(beforeActiveState[cp.sheetKey])
      ? (beforeActiveState[cp.sheetKey] as Sheet_ACU)
      : undefined;
    const kind: ExpectedActiveEntry['kind'] = cp.timeline?.kind === 'sheet_introduction'
      ? 'introduction'
      : cp.timeline?.kind === 'sheet_reveal'
        ? 'reveal'
        : 'rebase';
    if (kind === 'reveal') restoredHiddenKeys.add(cp.sheetKey);
    const requiredRowIds = new Set<string>();
    for (const id of collectSheetRowIdSetForCandidateCheck_ACU(cp.data)) requiredRowIds.add(id);
    if (kind === 'reveal') {
      for (const id of collectSheetRowIdSetForCandidateCheck_ACU(revealSourceBySheetKey.get(cp.sheetKey))) {
        requiredRowIds.add(id);
      }
    } else if (kind === 'rebase') {
      for (const id of collectSheetRowIdSetForCandidateCheck_ACU(beforeSheet)) {
        requiredRowIds.add(id);
      }
    }
    expectedActive.set(cp.sheetKey, {
      name: String(cp.data.name || ''),
      kind,
      beforeSheet,
      requiredRowIds,
    });
  }

  const actualData = candidateReplay.data as Record<string, unknown>;
  const actualKeys = Object.keys(actualData)
    .filter(key => key.startsWith('sheet_') && isObjectRecord_ACU(actualData[key]))
    .sort();
  const actualKeySet = new Set(actualKeys);
  const expectedKeys = [...expectedActive.keys()].sort();

  for (const key of expectedKeys) {
    const exp = expectedActive.get(key)!;
    if (!actualKeySet.has(key)) {
      const displayName = exp.name || resolveSheetDisplayNameForError_ACU(key, undefined, guideData);
      return `保存前候选回放校验失败：表「${displayName}」(${key}) 在回放结果中缺失，本次未写入。`;
    }
  }
  for (const key of actualKeys) {
    if (!expectedActive.has(key)) {
      const actualSheet = actualData[key] as Sheet_ACU;
      const displayName = String(actualSheet.name || '') || resolveSheetDisplayNameForError_ACU(key, actualSheet, guideData);
      return `保存前候选回放校验失败：表「${displayName}」(${key}) 不应在回放结果中出现，本次未写入。`;
    }
  }

  for (const key of expectedKeys) {
    const exp = expectedActive.get(key)!;
    const actualSheet = actualData[key] as Sheet_ACU;
    const displayName = exp.name || resolveSheetDisplayNameForError_ACU(key, actualSheet, guideData);
    if (canonicalizeDisplayName_ACU(actualSheet.name) !== canonicalizeDisplayName_ACU(exp.name)) {
      return `保存前候选回放校验失败：表「${displayName}」(${key}) 回放后的名称为「${actualSheet.name || ''}」，与预期不一致，本次未写入。`;
    }
    if (exp.kind === 'unchanged') {
      if (!areSheetContentRowsEqualForCandidateCheck_ACU(actualSheet, exp.beforeSheet)) {
        return `保存前候选回放校验失败：未改动表「${displayName}」(${key}) 的数据在回放后发生变化，本次未写入。`;
      }
    } else if (exp.requiredRowIds.size > 0) {
      const actualRowIds = collectSheetRowIdSetForCandidateCheck_ACU(actualSheet);
      const missingRowIds = [...exp.requiredRowIds].filter(id => !actualRowIds.has(id));
      if (missingRowIds.length > 0) {
        return `保存前候选回放校验失败：表「${displayName}」(${key}) 在回放后丢失数据行（缺失 row_id：${missingRowIds.slice(0, 5).join(', ')}），本次未写入。`;
      }
    }
  }

  const postLifecycle = deriveSheetLifecycleFromFramesV2_ACU(candidateChat, isolationKey, {
    maxMessageIndex: targetMessageIndex,
  });
  for (const hiddenKey of beforeLifecycle.hiddenSheetKeys) {
    if (restoredHiddenKeys.has(hiddenKey)) continue;
    const beforeEntry = beforeLifecycle.statusBySheetKey[hiddenKey];
    const postEntry = postLifecycle.statusBySheetKey[hiddenKey];
    const displayName = String(beforeEntry?.restoreSourceData?.name || '')
      || resolveSheetDisplayNameForError_ACU(hiddenKey, beforeEntry?.restoreSourceData, guideData);
    if (postEntry?.status !== 'hidden') {
      return `保存前候选回放校验失败：原有隐藏表「${displayName}」(${hiddenKey}) 未保留在隐藏列表中，本次未写入。`;
    }
    if (beforeEntry?.restoreSourceData) {
      if (!postEntry.restoreSourceData
        || canonicalizeDisplayName_ACU(postEntry.restoreSourceData.name) !== canonicalizeDisplayName_ACU(beforeEntry.restoreSourceData.name)
        || !areSheetContentRowsEqualForCandidateCheck_ACU(postEntry.restoreSourceData, beforeEntry.restoreSourceData)) {
        return `保存前候选回放校验失败：原有隐藏表「${displayName}」(${hiddenKey}) 的隐藏数据在回放后发生变化，本次未写入。`;
      }
    }
  }
  for (const hiddenKey of hideSheetKeys) {
    const postEntry = postLifecycle.statusBySheetKey[hiddenKey];
    const beforeSheet = isObjectRecord_ACU(beforeActiveState[hiddenKey])
      ? (beforeActiveState[hiddenKey] as Sheet_ACU)
      : undefined;
    const displayName = String(beforeSheet?.name || '')
      || resolveSheetDisplayNameForError_ACU(hiddenKey, beforeSheet, guideData);
    if (postEntry?.status !== 'hidden') {
      return `保存前候选回放校验失败：本次隐藏的表「${displayName}」(${hiddenKey}) 未正确留在隐藏列表中，本次未写入。`;
    }
    const beforeRowIds = collectSheetRowIdSetForCandidateCheck_ACU(beforeSheet);
    if (beforeRowIds.size > 0) {
      const hiddenRowIds = collectSheetRowIdSetForCandidateCheck_ACU(postEntry.restoreSourceData);
      const missingRowIds = [...beforeRowIds].filter(id => !hiddenRowIds.has(id));
      if (missingRowIds.length > 0) {
        return `保存前候选回放校验失败：本次隐藏的表「${displayName}」(${hiddenKey}) 隐藏快照缺失数据行（缺失 row_id：${missingRowIds.slice(0, 5).join(', ')}），本次未写入。`;
      }
    }
  }

  return null;
}

export function getLatestTableStorageHeadRevisionV2_ACU(chat: any[] | null | undefined, isolationKey: string): string | null {
  if (!Array.isArray(chat) || chat.length === 0) return null;
  let headRevision: string | null = null;
  for (const message of chat) {
    const tagData = readIsolatedTagData_ACU(message, isolationKey);
    if (isV2TagData_ACU(tagData)) {
      headRevision = tagData.storageFrame.headRevision ?? headRevision;
    }
  }
  return headRevision;
}

function resolveMutationParentRevision_ACU(
  frame: TableStorageFrameV2_ACU,
  parentChainChat: any[],
  isolationKey: string,
  explicit?: string | null,
): string | null {
  if (explicit !== undefined) return explicit;
  if (typeof frame.headRevision === 'string' && frame.headRevision.length > 0) {
    return frame.headRevision;
  }
  // 必须用写前候选历史：replacement 会先 purge 范围内增量，原始 chat 仍残留
  // 即将删除的 headRevision。若在这里回退到原始 chat，新 entry 会把已裁掉的
  // commitRevision 当成 parent（#18 问题二的反向：dangling parent）。
  const latestHead = getLatestTableStorageHeadRevisionV2_ACU(parentChainChat, isolationKey);
  return latestHead && latestHead.length > 0 ? latestHead : null;
}

function isImportDataReplaceBootstrap_ACU(
  source: TableMutationSourceV2_ACU | undefined,
  operations: TableMutationOperationV2_ACU[],
): boolean {
  if (source !== 'import' || operations.length === 0) return false;
  return operations.every(operation => (
    operation?.kind === 'data_replace'
    && operation.data
    && typeof operation.data === 'object'
    && !Array.isArray(operation.data)
  ));
}


/**
 * 按楼层正序收集同一隔离键下全部 full checkpoint 的 message index。
 *
 * 同一隔离键下同一时刻只能存在一个 full checkpoint（见 persistTableMutationLogV2Core_ACU
 * 的不变量注释）：回放只认最后一个 full checkpoint，多出来的基线会让它之前的
 * 所有增量失效。本原语用于显式计数与断言该不变量，供 convergence / recovery / compaction
 * 等写入路径共用，避免各路径各自重复扫描。
 *
 * @param maxMessageIndex 只统计该楼层及之前；缺省为聊天末尾。
 */
export function collectV2FullCheckpointIndices_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  maxMessageIndex?: number,
  visitFrame?: (frame: TableStorageFrameV2_ACU, index: number) => void,
): number[] {
  if (!Array.isArray(chat) || chat.length === 0) return [];
  const upperBound = maxMessageIndex === undefined
    ? chat.length - 1
    : Math.max(-1, Math.min(chat.length - 1, Math.floor(maxMessageIndex)));
  const indices: number[] = [];
  for (let i = 0; i <= upperBound; i += 1) {
    const tagData = readIsolatedTagData_ACU(chat[i], isolationKey);
    if (!isV2TagData_ACU(tagData)) continue;
    visitFrame?.(tagData.storageFrame, i);
    if (tagData.storageFrame.checkpoint?.kind === 'full') indices.push(i);
  }
  return indices;
}

/**
 * 断言同一隔离键下至多存在一个 full checkpoint（单根不变量）。
 *
 * 违反时返回带全部索引与各自 reason 的失败信息，便于事故复盘直接定位是哪些
 * 楼层、以什么理由写了多余基线；命中不变量时返回 null。
 */
export function assertSingleActiveFullCheckpointV2_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  context: string,
): string | null {
  const indices = collectV2FullCheckpointIndices_ACU(chat, isolationKey);
  if (indices.length <= 1) return null;
  const detail = indices.map(index => {
    const tagData = readIsolatedTagData_ACU(chat?.[index], isolationKey);
    const checkpoint = isV2TagData_ACU(tagData) ? tagData.storageFrame.checkpoint : undefined;
    return `#${index}(${checkpoint?.reason ?? 'unknown'})`;
  }).join('、');
  return `V2 ${context} 违反单根不变量：同一隔离键下存在 ${indices.length} 个 full checkpoint（${detail}），回放只认最后一个，多余基线会使之前增量失效。`;
}

/**
 * S2-4：初始化（reason:'init'）full checkpoint 的统一写入口。
 *
 * 之前 template-state-reset 在调用方手工拼装 storageFrame 直接赋给消息，
 * frame 协议散落且没有单根断言。此入口把「frame 拼装 + 单根不变量校验」收敛到
 * persist 层：写入后若同一隔离键下存在多个 full checkpoint，立即抛错（调用方
 * 的事务快照回滚会撤销本次赋值），不允许半写状态落盘。
 *
 * 注意：只负责写 frame，不改 TavernDB_ACU_Identity、不保存聊天——这些仍由
 * 调用方在其事务语义内完成。目标楼同一消息上其他隔离键的数据原样保留。
 */
export function writeInitFullCheckpointFrameV2_ACU(options: {
  chat: any[];
  targetIndex: number;
  isolationKey: string;
  checkpoint: TableCheckpointV2_ACU;
}): void {
  const { chat, targetIndex, isolationKey, checkpoint } = options;
  const target = Array.isArray(chat) ? chat[targetIndex] : undefined;
  if (!target || target.is_user) {
    throw new Error(`初始化 checkpoint 写入目标无效：楼层 #${targetIndex} 不存在或不是 AI 楼层。`);
  }
  if (checkpoint?.kind !== 'full' || checkpoint.reason !== 'init') {
    throw new Error(`初始化 checkpoint 写入口只接受 reason:'init' 的 full checkpoint（收到 kind=${checkpoint?.kind}, reason=${(checkpoint as any)?.reason}）。`);
  }
  target.TavernDB_ACU_IsolatedData = {
    ...(target.TavernDB_ACU_IsolatedData || {}),
    [isolationKey]: { _acu_storage_version: 2, storageFrame: { version: 2, checkpoint, logEntries: [] } },
  };
  const violation = assertSingleActiveFullCheckpointV2_ACU(chat, isolationKey, 'init_reset');
  if (violation) throw new Error(violation);
  const mirrorViolation = assertSummaryVectorMirrorFrameInvariantsV2_ACU(chat, isolationKey, 'init_reset');
  if (mirrorViolation) throw new Error(mirrorViolation);
}

function findLatestFullCheckpoint_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  visitFrame?: (frame: TableStorageFrameV2_ACU, index: number) => void,
): { message: any; index: number; checkpoint: TableCheckpointV2_ACU } | null {
  if (!Array.isArray(chat) || chat.length === 0) return null;
  const indices = collectV2FullCheckpointIndices_ACU(chat, isolationKey, undefined, visitFrame);
  if (indices.length === 0) return null;
  const index = indices[indices.length - 1];
  const tagData = readIsolatedTagData_ACU(chat[index], isolationKey);
  return { message: chat[index], index, checkpoint: tagData.storageFrame.checkpoint };
}

function findLatestReplayRootMessageIndex_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
): number | null {
  const fullCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey);
  return fullCheckpoint?.index ?? null;
}

function isReplayWriteTargetAllowed_ACU(target: number, root: number | null, ownerMessageIndex?: number): boolean {
  return ownerMessageIndex === undefined
    ? root === null || target >= root
    : target === root && ownerMessageIndex <= target;
}

function isFillSource_ACU(source: TableMutationSourceV2_ACU): boolean {
  return source === 'auto_fill' || source === 'manual_fill' || source === 'group_fill';
}

function correctionOwner_ACU(source: TableMutationSourceV2_ACU | undefined, requested: number, root: number | null) {
  return source && isFillSource_ACU(source) && root !== null && requested < root ? requested : undefined;
}
export function assertWriteTargetNotBeforeReplayRoot_ACU(options: {
  chat: any[];
  isolationKey: string;
  targetMessageIndex: number;
  source?: TableMutationSourceV2_ACU;
  ownerMessageIndex?: number;
}): { allow: true; reason?: never; targetMessageIndex?: number } | { allow: false; reason: string; targetMessageIndex: number; latestFullCheckpointIndex: number } {
  const { chat, isolationKey, targetMessageIndex, ownerMessageIndex } = options;
  if (!Number.isInteger(targetMessageIndex) || targetMessageIndex < 0) return { allow: true };
  const latestRootIndex = findLatestReplayRootMessageIndex_ACU(chat, isolationKey);
  const owner = ownerMessageIndex ?? correctionOwner_ACU(options.source, targetMessageIndex, latestRootIndex);
  const target = owner !== undefined && ownerMessageIndex === undefined ? latestRootIndex! : targetMessageIndex;
  if (isReplayWriteTargetAllowed_ACU(target, latestRootIndex, owner)) {
    return target === targetMessageIndex ? { allow: true } : { allow: true, targetMessageIndex: target };
  }
  return {
    allow: false,
    reason: `写目标不符合 V2 回放根约束：targetMessageIndex=${targetMessageIndex}, latestReplayRootIndex=${latestRootIndex}。`,
    targetMessageIndex,
    latestFullCheckpointIndex: latestRootIndex ?? -1,
  };
}


function getLogEntriesAfterLatestCheckpoint_ACU(chat: any[], isolationKey: string): TableMutationLogEntryV2_ACU[] {
  const latestCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey);
  const latestCheckpointIndex = latestCheckpoint?.index ?? -1;
  const entries: TableMutationLogEntryV2_ACU[] = [];
  for (let i = Math.max(0, latestCheckpointIndex); i < chat.length; i += 1) {
    const tagData = readIsolatedTagData_ACU(chat[i], isolationKey);
    if (isV2TagData_ACU(tagData)) {
      entries.push(...(tagData.storageFrame.logEntries || []));
    }
  }
  return entries;
}

export function collectCheckpointGenerationStatusV2_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  currentData?: TableDataObject_ACU | null,
): TableCheckpointGenerationStatus_ACU {
  const config = resolveCheckpointGenerationConfig_ACU();
  const safeChat = Array.isArray(chat) ? chat : [];
  const latestCheckpoint = findLatestFullCheckpoint_ACU(safeChat, isolationKey);
  const previousEntries = getLogEntriesAfterLatestCheckpoint_ACU(safeChat, isolationKey);
  const previousOperations = previousEntries.flatMap(entry => entry.operations || []);
  const fullCheckpointSource = currentData || latestCheckpoint?.checkpoint?.data || {};
  const fullCheckpointBytes = Math.max(1, safeJsonByteLength_ACU(fullCheckpointSource));
  const cumulativeOperationBytes = safeJsonByteLength_ACU(previousOperations);
  const cumulativeOperationCount = countOperationUnits_ACU(previousOperations);

  return {
    ...(latestCheckpoint ? {
      latestCheckpointMessageIndex: latestCheckpoint.index,
      latestCheckpointAiFloor: countAiFloor_ACU(safeChat, latestCheckpoint.index),
    } : {}),
    entryCountAfterCheckpoint: previousEntries.length,
    cumulativeOperationBytes,
    cumulativeOperationCount,
    fullCheckpointBytes,
    nextWriteKind: latestCheckpoint ? 'incremental' : 'full',
    config,
  };
}

function normalizeKeys_ACU(keys: string[] | null | undefined, data?: TableDataObject_ACU): string[] {
  if (!Array.isArray(keys)) return [];
  return [...new Set(keys.filter(key => typeof key === 'string' && key.startsWith('sheet_') && (!data || Boolean(data[key]))))];
}

function collectScopedAfterDataSheetKeys_ACU(options: PersistTableMutationV2Options_ACU): string[] | null {
  const keys = new Set<string>();
  const addKeys = (values: unknown): void => {
    if (!Array.isArray(values)) return;
    values.forEach(value => {
      if (typeof value === 'string' && value.startsWith('sheet_')) keys.add(value);
    });
  };
  addKeys(options.filledSheetKeys);
  addKeys(options.candidateChangedSheetKeys);
  if (options.newColumnProgress) addKeys(Object.keys(options.newColumnProgress));
  addKeys(options.groupKeys);
  addKeys(options.replaceExistingIncremental?.targetSheetKeys);

  for (const operation of options.operations || []) {
    if (!operation || typeof operation !== 'object') return null;
    switch (operation.kind) {
      case 'sql_sheet_batch':
      case 'row_upsert':
      case 'row_delete':
      case 'meta_update':
      case 'sheet_schema_migrate':
      case 'sheet_replace': {
        const sheetKey = operation.sheetKey;
        if (typeof sheetKey !== 'string' || !sheetKey.startsWith('sheet_')) return null;
        keys.add(sheetKey);
        break;
      }
      case 'data_replace':
      case 'sql_batch':
      case 'table_edit_dsl':
      default:
        // 未知 operation 不能因“碰巧带 sheetKey”就被推断为单表语义。
        return null;
    }
  }
  return [...keys];
}

function clonePersistAfterData_ACU(
  options: PersistTableMutationV2Options_ACU,
  requiresFullSnapshot: boolean,
): TableDataObject_ACU {
  if (requiresFullSnapshot) return deepClone_ACU(options.afterData);
  const sheetKeys = collectScopedAfterDataSheetKeys_ACU(options);
  if (sheetKeys === null) return deepClone_ACU(options.afterData);
  const projected: TableDataObject_ACU = {} as TableDataObject_ACU;
  if (Object.prototype.hasOwnProperty.call(options.afterData, 'mate')) {
    (projected as any).mate = deepClone_ACU((options.afterData as any).mate);
  }
  sheetKeys.forEach(sheetKey => {
    if (Object.prototype.hasOwnProperty.call(options.afterData, sheetKey)) {
      (projected as any)[sheetKey] = deepClone_ACU((options.afterData as any)[sheetKey]);
    }
  });
  return projected;
}

function normalizeOperations_ACU(
  operations: TableMutationOperationV2_ACU[] | null | undefined,
  afterData: TableDataObject_ACU,
  source: TableMutationSourceV2_ACU,
  allowImportDataReplaceFallback: boolean,
): TableMutationOperationV2_ACU[] {
  if (Array.isArray(operations) && operations.length > 0) {
    return deepClone_ACU(operations);
  }
  if (source === 'import' && allowImportDataReplaceFallback) {
    return [{
      kind: 'data_replace',
      data: deepClone_ACU(afterData),
      reason: 'import',
    }];
  }
  return [];
}

function appendRecoveryBackupEntry_ACU(
  tagData: Record<string, any>,
  backup: TableV2RecoveryBackup_ACU,
): void {
  if (isObjectRecord_ACU(tagData.recoveryBackup)) {
    const history = Array.isArray(tagData.recoveryBackupHistory)
      ? [...tagData.recoveryBackupHistory]
      : [];
    history.push(backup);
    tagData.recoveryBackupHistory = history;
    return;
  }
  tagData.recoveryBackup = backup;
}

function archiveSameFloorTransitionCheckpoints_ACU(
  tagData: unknown,
  sourceMessageIndex: number,
  createdAt: number,
): void {
  if (!isObjectRecord_ACU(tagData)) return;
  const hasCompat = tagData.compatTransitionCheckpoint !== undefined && tagData.compatTransitionCheckpoint !== null;
  const hasSpv79 = tagData.spv79TransitionCheckpoint !== undefined && tagData.spv79TransitionCheckpoint !== null;
  if (!hasCompat && !hasSpv79) return;
  appendRecoveryBackupEntry_ACU(tagData, {
    version: 1,
    createdAt,
    recoveryKind: 'current_table_archive',
    sourceMessageIndex,
    ...(hasCompat ? { compatTransitionCheckpoint: deepClone_ACU(tagData.compatTransitionCheckpoint) } : {}),
    ...(hasSpv79 ? { spv79TransitionCheckpoint: deepClone_ACU(tagData.spv79TransitionCheckpoint) } : {}),
  });
  delete tagData.compatTransitionCheckpoint;
  delete tagData.spv79TransitionCheckpoint;
}

function getOrInitV2Frame_ACU(
  isolatedData: Record<string, any>,
  isolationKey: string,
  sourceMessageIndex: number | null = null,
): TableStorageFrameV2_ACU {
  const tagData = isolatedData[isolationKey];
  if (isV2TagData_ACU(tagData)) {
    return tagData.storageFrame;
  }

  const nextTagData: any = {
    storageFrame: {
      version: 2,
      logEntries: [],
    },
    _acu_storage_version: 2,
  };

  if (isObjectRecord_ACU(tagData)) {
    for (const key of [
      'recoveryBackup',
      'recoveryBackupHistory',
      'migrationAuditBackup',
      'mixedStorageDecisionBackup',
      'spv79TransitionCheckpoint',
      'compatTransitionCheckpoint',
      'manualRefillSessionV1',
      'summaryVectorIndexState',
      'summaryVectorIndexManifest',
    ] as const) {
      if (tagData[key] !== undefined) {
        nextTagData[key] = tagData[key];
      }
    }
    const existingMirror = tagData.storageFrame?.summaryVectorIndexFrame;
    if (existingMirror !== undefined && existingMirror !== null && typeof existingMirror === 'object') {
      nextTagData.storageFrame.summaryVectorIndexFrame = existingMirror;
    }
    if (tagData.storageFrame !== undefined) {
      appendRecoveryBackupEntry_ACU(nextTagData, {
        version: 1,
        createdAt: Date.now(),
        recoveryKind: 'current_table_archive',
        sourceMessageIndex,
        storageFrame: deepClone_ACU(tagData.storageFrame) as TableStorageFrameV2_ACU,
      });
    }
  }

  isolatedData[isolationKey] = nextTagData;
  return nextTagData.storageFrame;
}

function isObjectRecord_ACU(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type TemplateCommitStorageState_ACU =
  | { kind: 'pristine_without_checkpoint' }
  | { kind: 'existing_full_checkpoint'; checkpoint: { message: any; index: number; checkpoint: TableCheckpointV2_ACU } }
  | { kind: 'legacy_persisted_data'; details: string[] }
  | { kind: 'orphan_v2_artifacts'; details: string[] }
  | {
    kind: 'template_only_root';
    checkpoint: { message: any; index: number; checkpoint: TableCheckpointV2_ACU };
    details: string[];
  };

/**
 * 判定单个 Sheet 是否为 header-only（最多表头行，不含数据行）。
 * 与 chat-service 的 isSafeHeaderOnlyResetCheckpoint_ACU 等价判定保持一致，
 * 但这里以 isObjectRecord_ACU 先做结构保护，避免畸形结构被误判为 header-only。
 */
function sheetIsHeaderOnly_ACU(sheet: unknown): boolean {
  if (!isObjectRecord_ACU(sheet)) return false;
  const content = (sheet as { content?: unknown }).content;
  if (!Array.isArray(content)) return false;
  return content.length <= 1;
}

/**
 * 判定 frame 是否携带「真实后缀 replay artifact」。
 *
 * 「真实后缀」= 不属于该 frame 自身 checkpoint 的 replay 证据：
 * - per-sheet checkpoint 带 timeline → 后续补挂的收敛锚点/rebase
 * - per-sheet checkpoint / headRevision 但该 frame 无自有 full checkpoint → 悬空 artifact
 * - intrinsic（随自有 full checkpoint 一起写入、无 timeline 的 per-sheet；
 *   自有 full checkpoint 下的 headRevision）→ 不算
 *
 * 本函数是 persist 层 template_only_root 判定（条件 6/7）与 chat-service 追平
 * preflight（hasV2ReplayArtifact_ACU）的**唯一**判定来源。两层各自实现会漂移出
 * 「persist 认为可降级、preflight 认为 blocked」的夹缝，故此处导出共用。
 */
export function frameHasSuffixReplayArtifact_ACU(frame: TableStorageFrameV2_ACU): boolean {
  if (frameHasSheetTimelineArtifacts_ACU(frame)) return true;
  if ((frame.logEntries || []).length > 0) return true;
  if (frame.manualRefillProgress !== undefined) return true;
  const hasOwnFullCheckpoint = frame.checkpoint?.kind === 'full';
  for (const checkpoint of Object.values(frame.perSheetCheckpoints || {})) {
    if (!hasOwnFullCheckpoint) return true; // 无根却有单表锚点 = 悬空 artifact
    if ((checkpoint as TableSheetCheckpointV2_ACU)?.timeline !== undefined) return true; // 补挂 = 真实后缀
  }
  const hr = frame.headRevision;
  const hasHeadRevision = hr !== undefined && hr !== null && (typeof hr !== 'string' || hr.length > 0);
  if (hasHeadRevision && !hasOwnFullCheckpoint) return true;
  return false;
}

/**
 * template_only_root 七项判定：
 * 1. 全聊天该 isolationKey 下 full checkpoint 数量恰为 1
 * 2. checkpoint.reason ∈ {'init', 'migration'}
 * 3. validateCanonicalCheckpoint_ACU(checkpoint).valid === true
 * 4. header-only：checkpoint.data 中每个 sheet_* 的 content.length <= 1
 * 5. 该 frame logEntries.length === 0
 * 6. 该 frame 的所有 perSheetCheckpoints 均为 intrinsic（无 timeline 且 data.content.length <= 1）
 * 7. 该 checkpoint 之后不存在任何携带真实后缀 artifact 的 frame
 */
function classifyAsTemplateOnlyRoot_ACU(
  chat: any[],
  isolationKey: string,
  checkpoint: { message: any; index: number; checkpoint: TableCheckpointV2_ACU },
  frame: TableStorageFrameV2_ACU,
): { kind: 'template_only_root'; checkpoint: { message: any; index: number; checkpoint: TableCheckpointV2_ACU }; details: string[] } | null {
  const details: string[] = [];
  // 条件 1：唯一 full checkpoint
  const fullIndices = collectV2FullCheckpointIndices_ACU(chat, isolationKey);
  if (fullIndices.length !== 1) {
    details.push(`full_checkpoint_count=${fullIndices.length}`);
    return null;
  }
  if (fullIndices[0] !== checkpoint.index) {
    details.push(`latest_full_checkpoint_index=${fullIndices[0]} !== ${checkpoint.index}`);
    return null;
  }
  // 条件 2：reason ∈ {init, migration}
  if (!['init', 'migration'].includes(checkpoint.checkpoint.reason)) {
    details.push(`reason=${checkpoint.checkpoint.reason}`);
    return null;
  }
  // 条件 3：canonical 校验
  if (!validateCanonicalCheckpoint_ACU(checkpoint.checkpoint).valid) {
    details.push('canonical_invalid');
    return null;
  }
  // 条件 4：checkpoint.data header-only
  const data = checkpoint.checkpoint.data;
  if (!isObjectRecord_ACU(data)) {
    details.push('checkpoint_data_not_object');
    return null;
  }
  const sheetKeys = Object.keys(data).filter(key => key.startsWith('sheet_'));
  if (sheetKeys.length === 0) {
    details.push('no_sheet_keys');
    return null;
  }
  if (sheetKeys.some(key => !sheetIsHeaderOnly_ACU(data[key]))) {
    details.push('checkpoint_has_data_rows');
    return null;
  }
  // 条件 5：logEntries 为空
  if (!Array.isArray(frame.logEntries) || frame.logEntries.length > 0) {
    details.push('log_entries_non_empty');
    return null;
  }
  // 条件 6：perSheetCheckpoints 全部 intrinsic
  if (frameHasSheetTimelineArtifacts_ACU(frame)) {
    details.push('sheet_timeline_events_non_empty');
    return null;
  }
  const perSheet = frame.perSheetCheckpoints || {};
  if (!isObjectRecord_ACU(perSheet)) {
    details.push('per_sheet_checkpoints_malformed');
    return null;
  }
  for (const sheetKey of Object.keys(perSheet)) {
    const sheetCheckpoint = perSheet[sheetKey] as TableSheetCheckpointV2_ACU;
    if (!isObjectRecord_ACU(sheetCheckpoint)) {
      details.push(`per_sheet_${sheetKey}_malformed`);
      return null;
    }
    if (sheetCheckpoint.timeline !== undefined) {
      details.push(`per_sheet_${sheetKey}_has_timeline`);
      return null;
    }
    if (!sheetIsHeaderOnly_ACU(sheetCheckpoint.data)) {
      details.push(`per_sheet_${sheetKey}_has_data_rows`);
      return null;
    }
  }
  // 条件 7：该 checkpoint 之后不存在任何携带真实后缀 artifact 的 frame
  for (let index = checkpoint.index + 1; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (!isV2TagData_ACU(tagData)) continue;
    if (frameHasSuffixReplayArtifact_ACU(tagData.storageFrame)) {
      details.push(`suffix_artifact_after_root=${index}`);
      return null;
    }
  }
  return { kind: 'template_only_root', checkpoint, details };
}

function classifyTemplateCommitStorageState_ACU(
  chat: any[],
  isolationKey: string,
): TemplateCommitStorageState_ACU {
  const legacyDetails: string[] = [];
  const v2FrameWithoutCheckpointDetails: string[] = [];
  const orphanDetails: string[] = [];
  let latestCheckpoint: { message: any; index: number; checkpoint: TableCheckpointV2_ACU } | null = null;
  const isolationConfig = {
    enabled: settings_ACU.dataIsolationEnabled,
    code: settings_ACU.dataIsolationCode,
  };

  for (let index = 0; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_user) continue;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (isLegacyV1TagData_ACU(tagData) || hasLegacyTopLevelTableData_ACU(message, isolationConfig)) {
      legacyDetails.push(`message#${index}`);
      continue;
    }
    if (isV2TagData_ACU(tagData)) {
      if (tagData.storageFrame.checkpoint?.kind === 'full') {
        latestCheckpoint = { message, index, checkpoint: tagData.storageFrame.checkpoint };
      } else {
        v2FrameWithoutCheckpointDetails.push(`message#${index}: V2 storage frame has no full checkpoint`);
      }
      continue;
    }
    if (hasV2HistoryMarker_ACU(tagData)) {
      orphanDetails.push(`message#${index}: malformed V2 storage marker`);
    }
  }

  if (legacyDetails.length > 0) return { kind: 'legacy_persisted_data', details: legacyDetails };
  if (latestCheckpoint) {
    // 只保留“最新”的 full checkpoint 作为候选：若存在多个，classifyAsTemplateOnlyRoot_ACU
    // 会在条件 1（唯一性）拒绝，从而维持 existing_full_checkpoint 语义。
    const isolatedContainer = readIsolatedDataContainer_ACU(latestCheckpoint.message);
    const frame = isolatedContainer?.[isolationKey]?.storageFrame;
    if (isObjectRecord_ACU(frame)) {
      const templateOnlyRoot = classifyAsTemplateOnlyRoot_ACU(chat, isolationKey, latestCheckpoint, frame);
      if (templateOnlyRoot) return templateOnlyRoot;
    }
    return { kind: 'existing_full_checkpoint', checkpoint: latestCheckpoint };
  }
  if (v2FrameWithoutCheckpointDetails.length > 0) {
    return { kind: 'orphan_v2_artifacts', details: [...v2FrameWithoutCheckpointDetails, ...orphanDetails] };
  }
  if (orphanDetails.length > 0) return { kind: 'orphan_v2_artifacts', details: orphanDetails };
  return { kind: 'pristine_without_checkpoint' };
}

function classifyTemplateCommitStorageStateAfterDeletedSheets_ACU(
  chat: any[],
  isolationKey: string,
  deletedSheetKeys: string[],
): TemplateCommitStorageState_ACU {
  if (deletedSheetKeys.length === 0) return classifyTemplateCommitStorageState_ACU(chat, isolationKey);
  const simulatedChat = deepClone_ACU(chat);
  for (const message of simulatedChat) {
    if (message && !message.is_user) purgeSheetKeysFromMessage_ACU(message, deletedSheetKeys);
  }
  return classifyTemplateCommitStorageState_ACU(simulatedChat, isolationKey);
}

/**
 * 将「template_only_root」降级为 scope-only 状态。
 *
 * 背景：旧版 V2 可视化编辑器在 pristine 会话中无条件写 full checkpoint（header-only），
 * 在聊天末尾立起回放根，导致后续追平撞上「write target precedes the latest full checkpoint」
 * fail-fast（F2）。Task 1 只防新增，本函数修复既存：把这种可证明安全的 header-only init/migration
 * 根从聊天中移除，恢复为无 checkpoint 的 scope-only 拓扑。
 *
 * 安全性保障：
 * - 仅当 classifyTemplateCommitStorageState_ACU 判定为 template_only_root（7 项条件全满足）才执行
 * - 降级前后做 replay 指纹比对（fail-closed）：降级后每张表的 content 必须与原 checkpoint header-only
 *   content 等价，不等价则拒绝、零写入
 * - 原 frame 完整备份到 recoveryBackup（recoveryKind: 'demoted_template_only_root'）
 * - saveChatToHostStrict_ACU 失败则完整还原内存并返回失败
 *
 * 返回值契约（调用方必须依赖字段，不得匹配 reason 文案）：
 * - { ok: true, demoted: true }
 *     确实存在可降级 root 且已移除并落盘。
 * - { ok: false, demoted: false, noReplayRoot: true }
 *     聊天中不存在 full checkpoint（空聊天 / pristine / 悬空 artifact），
 *     replay 无根，结构零冲突。降级无事可做，**不构成任何写入阻断理由**：
 *     调用方应继续 scope-only 提交（scope-only 本身不写 storage frame）。
 * - { ok: false, demoted: false, noReplayRoot 缺省/false }
 *     聊天中存在回放根但无法安全移除，或状态危险（真实数据根 / legacy 漂移）。
 *     残留根会在 replay 中重建旧结构、与新模板 scope 冲突，
 *     调用方必须 fail-closed 中止，零写入。
 *
 * 注意：本函数是「机会性清理」，不是保存的前置条件。禁止调用方把
 * 「降级没做成」等同于「保存不允许」——那会让最正常的 pristine 会话
 * 永久无法保存模板（历史缺陷即此）。
 */
/**
 * 判断当前隔离域是否严格属于「demoteTemplateOnlyRootToScopeOnly 正常降级留下的空壳聊天」，
 * 仅同时满足以下全部 4 个条件才返回 true（其余任何情况返回 false，继续拒绝隐式建根）：
 * 1. 整个聊天没有任何存档点（full checkpoint）或过渡根；
 * 2. 存在 V2 帧，且全部 V2 帧都是干净空壳（无 checkpoint、无 headRevision、无 logEntries、
 *    无 perSheetCheckpoints、无 sheetTimelineEvents、无 manualRefillProgress、无 manualRefillSessionV1）；
 * 3. 当前隔离域没有任何旧版 V1 表格数据；
 * 4. 全部 V2 空壳帧均来自 demoted_template_only_root 降级。
 */
export function isDemotedTemplateOnlyEmptyShellChatV2_ACU(
  chat: any[] | null | undefined,
  isolationKey: string,
  isolationConfig: IsolationConfig_ACU = {
    enabled: Boolean(settings_ACU?.dataIsolationEnabled),
    code: String(settings_ACU?.dataIsolationCode || ''),
  },
): boolean {
  if (!Array.isArray(chat) || chat.length === 0) return false;
  if (hasAnyV2Checkpoint_ACU(chat, isolationKey)) return false;
  if (findLatestTransitionCheckpoint_ACU(chat, isolationKey) !== null) return false;
  if (hasUnanchoredReplayArtifactsForChatV2_ACU(chat, isolationKey)) return false;

  let v2FrameCount = 0;
  for (let messageIndex = 0; messageIndex < chat.length; messageIndex += 1) {
    const message = chat[messageIndex];
    if (!message || message.is_user) continue;
    if (inspectIsolatedDataContainer_ACU(message).status === 'corrupt') return false;
    if (hasLegacyTopLevelTableData_ACU(message, isolationConfig)) return false;
    const tagData = readIsolatedTagData_ACU(message, isolationKey) as any;
    if (!tagData || typeof tagData !== 'object') continue;
    if (isLegacyV1TagData_ACU(tagData)) return false;
    if (!isV2TagData_ACU(tagData)) {
      if (hasV2TableHistoryEvidence_ACU(tagData)) return false;
      continue;
    }
    const frame = tagData.storageFrame as Record<string, any>;
    if (frame.checkpoint !== undefined) return false;
    if (frame.headRevision !== undefined) return false;
    if (!Array.isArray(frame.logEntries) || frame.logEntries.length > 0) return false;
    if (frame.perSheetCheckpoints !== undefined) return false;
    if (frame.sheetTimelineEvents !== undefined || frameHasSheetTimelineArtifacts_ACU(frame as TableStorageFrameV2_ACU)) return false;
    if (frame.manualRefillProgress !== undefined) return false;
    if (frame.manualRefillSessionV1 !== undefined) return false;
    if (tagData.recoveryBackup?.recoveryKind !== 'demoted_template_only_root') return false;
    v2FrameCount += 1;
  }

  return v2FrameCount > 0;
}

export async function demoteTemplateOnlyRootToScopeOnly_ACU(options: {
  isolationKey?: string;
  requestId?: string;
} = {}): Promise<{ ok: boolean; reason?: string; demoted?: boolean; noReplayRoot?: boolean }> {
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const initialChat = getChatArray_ACU();
  const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
  try {
    return await runTableWriteTransaction_ACU({
      source: 'system_cleanup',
      reason: 'demoteTemplateOnlyRootToScopeOnly',
      isolationKey,
      writeSet: [{ kind: 'all' }],
      maintenanceMode: 'exclusive',
    }, async () => {
      const chat = getChatArray_ACU();
      if (!Array.isArray(chat) || chat.length === 0) {
        // 空聊天没有任何 frame，replay 无根：属「无需清理」，不是失败。
        return {
          ok: false,
          demoted: false,
          noReplayRoot: true,
          reason: '聊天记录为空，不存在任何回放根，无需降级。',
        };
      }
      if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
        return {
          ok: false,
          demoted: false,
          reason: 'template_only_root 降级等锁期间聊天已切换，已取消写入。',
        };
      }
      const storageState = classifyTemplateCommitStorageState_ACU(chat, isolationKey);
      if (storageState.kind !== 'template_only_root') {
        // 判据是「聊天里有没有 full checkpoint（回放根）」，不是「降级动作是否适用」：
        // - 无根 → replay 退化为模板临时基线，scope-only 不写 frame，结构零冲突 → 放行
        // - 有根但不可安全移除 → 残留根会重建旧结构 → fail-closed
        const noReplayRoot = storageState.kind === 'pristine_without_checkpoint'
          || storageState.kind === 'orphan_v2_artifacts';
        if (storageState.kind === 'orphan_v2_artifacts') {
          // 悬空 artifact 不阻止模板保存（无 full checkpoint，scope-only 不写 frame），
          // 但会让后续追平 preflight blocked，留痕以便事故复盘。
          logWarn_ACU(`[V2 Persist] 无回放根可降级，但检测到悬空 V2 artifact: isolationKey=${isolationKey}, details=${storageState.details.join(', ')}。`);
        }
        return {
          ok: false,
          demoted: false,
          noReplayRoot,
          reason: storageState.kind === 'existing_full_checkpoint'
            ? '检测到含真实数据或后缀 artifact 的 full checkpoint，无法安全移除回放根，拒绝降级，零写入。'
            : storageState.kind === 'legacy_persisted_data'
              ? `检测到 legacy 表格数据（${storageState.details.join(', ')}）与 pristine 判定冲突，拒绝降级，零写入。`
              : `当前状态为 ${storageState.kind}，不存在需要降级的回放根。`,
        };
      }

      const { message: rootMessage, index: rootIndex, checkpoint: rootCheckpoint } = storageState.checkpoint;
      const isolatedContainer = readIsolatedDataContainer_ACU(rootMessage) || {};
      const tagData = isolatedContainer[isolationKey] as any;
      if (!isV2TagData_ACU(tagData) || !isObjectRecord_ACU(tagData.storageFrame)) {
        return { ok: false, demoted: false, reason: 'template_only_root 帧结构异常，拒绝降级，零写入。' };
      }
      const sourceFrame = tagData.storageFrame as TableStorageFrameV2_ACU;
      const backupFrame = deepClone_ACU(sourceFrame);

      // 构造候选聊天：移除该 frame 的 checkpoint / perSheetCheckpoints / headRevision。
      const candidateChat = deepClone_ACU(chat);
      const candidateContainer = readIsolatedDataContainer_ACU(candidateChat[rootIndex]) || {};
      // 写 recoveryBackup 必须放在「整条移除」判空之前：正常路径 frame 降级为
      // {version:2, logEntries:[]} 标准空帧（tagData 保留，backup 随 tagData 落盘）；
      // 仅畸形空壳（连 logEntries 都没有）才在下方整条移除 tagData，此时 backup 无处
      // 安放，fail-closed 拒绝降级。先写 backup 消除对判空顺序的依赖。
      const backupTagData = candidateContainer[isolationKey];
      if (!backupTagData || typeof backupTagData !== 'object' || !isObjectRecord_ACU(backupTagData.storageFrame)) {
        return { ok: false, demoted: false, reason: 'template_only_root 降级候选 tagData 缺失，拒绝写入，零写入。' };
      }
      backupTagData.recoveryBackup = {
        version: 1,
        createdAt: Date.now(),
        recoveryKind: 'demoted_template_only_root',
        sourceMessageIndex: rootIndex,
        storageFrame: backupFrame,
      } satisfies TableV2RecoveryBackup_ACU;
      const candidateTagData = candidateContainer[isolationKey] as any;
      if (!isV2TagData_ACU(candidateTagData) || !isObjectRecord_ACU(candidateTagData.storageFrame)) {
        return { ok: false, demoted: false, reason: 'template_only_root 候选帧结构异常，拒绝降级，零写入。' };
      }
      const candidateFrame = candidateTagData.storageFrame as TableStorageFrameV2_ACU;
      delete candidateFrame.checkpoint;
      delete candidateFrame.perSheetCheckpoints;
      delete candidateFrame.sheetTimelineEvents;
      delete candidateFrame.headRevision;
      const candidateRemainingKeys = Object.keys(candidateFrame);
      const candidateIsEmptyFrame = candidateRemainingKeys.length === 0
        || (candidateRemainingKeys.length === 1 && candidateRemainingKeys[0] === 'version');
      if (candidateIsEmptyFrame) {
        delete candidateContainer[isolationKey];
        if (Object.keys(candidateContainer).length === 0) delete candidateChat[rootIndex].TavernDB_ACU_IsolatedData;
        else candidateChat[rootIndex].TavernDB_ACU_IsolatedData = candidateContainer;
      } else {
        candidateChat[rootIndex].TavernDB_ACU_IsolatedData = candidateContainer;
      }

      // 降级后候选回放结果。
      // 正常降级形态的候选帧是干净空帧（{version:2, logEntries:[]}）：
      // hasUnanchoredReplayArtifacts_ACU 判定为 false，replay 引擎在
      // storage-frame-v2-replay.ts 直接返回 null（连 temporary baseline 分支都到不了）。
      // 此时回退到 resolveHeaderOnlyTemplateSnapshot_ACU —— 降级后聊天无 full
      // checkpoint，模板临时基线（scope/全局模板派生）正是其唯一结构来源，
      // 与计划「候选回放退化为模板临时基线」的口径一致。
      // 异常候选（replay 实际产出兼容修复）仍 fail-closed，不回退。
      let replayAfter;
      try {
        replayAfter = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
          updateRuntimeState: false,
          compatibilityMode: 'disabled',
        });
      } catch (error: any) {
        return { ok: false, demoted: false, reason: `template_only_root 降级后候选 replay 校验失败：${error?.message || String(error)}` };
      }
      if (!replayAfter) {
        const templateBaseline = resolveHeaderOnlyTemplateSnapshot_ACU(chat, isolationKey);
        if (!templateBaseline) {
          return { ok: false, demoted: false, reason: 'template_only_root 降级后候选 replay 无法校验，且当前模板基线不可得，拒绝降级，零写入。' };
        }
        replayAfter = { data: templateBaseline, baseKind: 'temporary_template_baseline' };
      }
      if (replayAfter.requiresCheckpointConvergence || replayAfter.compatibilityRepairs?.length) {
        return { ok: false, demoted: false, reason: 'template_only_root 降级后候选 replay 仍依赖兼容修复，拒绝降级，零写入。' };
      }

      // 指纹比对（fail-closed）：候选回放的每张表 content 必须与原 checkpoint 的
      // header-only content 等价。降级后无 full checkpoint，回放退化为模板临时基线
      // （resolveHeaderOnlyTemplateSnapshot_ACU 由 guide 派生），因此不能拿“降级前
      // replay vs 降级后 replay”直接比（两者来源不同）；正确口径是候选回放的 content
      // 逐表与原 checkpoint 的 header-only 结构投影等价。投影只保留表集合与作用域
      // 结构字段（uid/name/orderNo/表头行/DDL 物理列），排除 updateConfig、
      // exportConfig、sourceData.note 等非结构配置——仅改配置不再被误报为结构
      // 不一致（P0 缺陷修复）。
      const afterFingerprint = getTableDataFingerprint_ACU(projectHeaderOnlyReplayComparableData_ACU(replayAfter.data));
      const expectedFingerprint = getTableDataFingerprint_ACU(projectHeaderOnlyReplayComparableData_ACU(rootCheckpoint.data as TableDataObject_ACU));
      if (afterFingerprint !== expectedFingerprint) {
        const diffDetails = diffHeaderOnlyReplayStructures_ACU(rootCheckpoint.data as TableDataObject_ACU, replayAfter.data);
        const detailText = diffDetails.length > 0 ? `（${diffDetails.join('; ')}）` : '';
        return { ok: false, demoted: false, reason: `template_only_root 降级后候选 replay 与原 checkpoint 表结构不一致，已拒绝写入；请先到「数据管理」页导出原始数据帧备份后再排查。${detailText}` };
      }

      // 真实写回：直接应用候选的最终容器形态，避免在真实对象上重复判空造成双写不一致。
      // 正常路径（frame 降级为 {version:2, logEntries:[]} 标准空帧）保留 tagData，
      // recoveryBackup 随 tagData 一起落盘；仅畸形空壳才整条移除 tagData。
      if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
        return {
          ok: false,
          demoted: false,
          reason: 'template_only_root 降级写入前聊天已切换，已取消写入。',
        };
      }
      const hadRootIsolated = Object.prototype.hasOwnProperty.call(rootMessage, 'TavernDB_ACU_IsolatedData');
      const previousRootIsolated = rootMessage.TavernDB_ACU_IsolatedData;
      const hadRootIdentity = Object.prototype.hasOwnProperty.call(rootMessage, 'TavernDB_ACU_Identity');
      const previousRootIdentity = rootMessage.TavernDB_ACU_Identity;
      const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: chat,
        afterChat: candidateChat,
        isolationKey,
        policy: 'invalidate_only',
        targetIndex: rootIndex,
      });
      const candidateFinalContainer = candidateChat[rootIndex].TavernDB_ACU_IsolatedData;
      const rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
      try {
        if (candidateFinalContainer === undefined) delete rootMessage.TavernDB_ACU_IsolatedData;
        else rootMessage.TavernDB_ACU_IsolatedData = candidateFinalContainer;
        writeMessageIdentity_ACU(rootMessage, {
          enabled: settings_ACU.dataIsolationEnabled,
          code: settings_ACU.dataIsolationCode,
        });

        logDebug_ACU(`[V2 Persist] template_only_root 降级完成: requestId=${options.requestId || 'unknown'}, rootIndex=${rootIndex}, reason=${rootCheckpoint.reason}, fingerprint=${afterFingerprint}。`);
        await saveChatToHostStrict_ACU();
        return { ok: true, demoted: true };
      } catch (saveError) {
        if (isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
          rollbackSwipePatches();
          if (hadRootIsolated) rootMessage.TavernDB_ACU_IsolatedData = previousRootIsolated;
          else delete rootMessage.TavernDB_ACU_IsolatedData;
          if (hadRootIdentity) rootMessage.TavernDB_ACU_Identity = previousRootIdentity;
          else delete rootMessage.TavernDB_ACU_Identity;
        }
        throw saveError;
      }
    });
  } catch (error: any) {
    return { ok: false, demoted: false, reason: error?.message || String(error) };
  }
}



function isPlainObjectRecord_ACU(value: unknown): value is Record<string, any> {
  if (!isObjectRecord_ACU(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function logEntryConflictsWithSheetCheckpoint_ACU(entry: TableMutationLogEntryV2_ACU, sheetKey: string): boolean {
  if ([...(entry.filledSheetKeys || []), ...(entry.changedSheetKeys || []), ...(entry.groupKeys || [])].includes(sheetKey)) {
    return true;
  }

  for (const operation of entry.operations || []) {
    if (operation.kind === 'data_replace' || operation.kind === 'sql_batch' || operation.kind === 'table_edit_dsl') {
      return true;
    }
    if ('sheetKey' in operation && operation.sheetKey === sheetKey) {
      return true;
    }
  }

  return (entry.patches || []).some(patch => patch.sheetKey === sheetKey);
}

function getValidatedFrameLastLogSeq_ACU(frame: TableStorageFrameV2_ACU): number {
  let previousSeq = -1;
  for (const [index, entry] of frame.logEntries.entries()) {
    const seq = entry?.seq;
    if (!Number.isInteger(seq) || seq < 0) {
      throw new Error(`V2 当前楼层模板提交包含非法 log seq: index=${index}, seq=${String(seq)}。`);
    }
    if (seq <= previousSeq) {
      throw new Error(`V2 当前楼层模板提交要求 log seq 唯一且严格递增: previous=${previousSeq}, current=${seq}。`);
    }
    previousSeq = seq;
  }
  return Math.max(0, previousSeq);
}

/**
 * 同楼新模板事件的基线序号：取剩余日志尾与同楼已有 timeline 事件最大 afterSeq 的较大值。
 * 手动重填等操作删减日志后，旧事件可能保留大于剩余日志尾的 afterSeq；新事件与新日志必须排在
 * 已有事件之后，且不得改写旧事件序号。
 */
function getValidatedFrameTimelineBaseSeq_ACU(frame: TableStorageFrameV2_ACU): number {
  const lastLogSeq = getValidatedFrameLastLogSeq_ACU(frame);
  let maxExistingAfterSeq = 0;
  for (const record of getFrameSheetCheckpointRecords_ACU(frame)) {
    const afterSeq = record.checkpoint?.timeline?.afterSeq;
    if (Number.isInteger(afterSeq) && (afterSeq as number) > maxExistingAfterSeq) {
      maxExistingAfterSeq = afterSeq as number;
    }
  }
  return Math.max(lastLogSeq, maxExistingAfterSeq);
}

/**
 * 同楼新日志/事件的基线序号：除现有日志尾与同楼 timeline 事件外，
 * 还必须高于同楼过渡存档的 cutoff.seq，避免 storageFrame 缺失或重建后
 * 新写入序号 <= cutoff.seq 被回放跳过。
 */
function getFrameMutationBaseSeq_ACU(
  frame: TableStorageFrameV2_ACU,
  chat: any[],
  isolationKey: string,
  messageIndex: number,
  tagData?: unknown,
): number {
  let baseSeq = getValidatedFrameTimelineBaseSeq_ACU(frame);
  const transition = findLatestTransitionCheckpoint_ACU(chat, isolationKey, messageIndex);
  if (transition && transition.checkpoint.cutoff.messageIndex === messageIndex
    && Number.isInteger(transition.checkpoint.cutoff.seq) && transition.checkpoint.cutoff.seq > baseSeq) {
    baseSeq = transition.checkpoint.cutoff.seq;
  }
  if (isObjectRecord_ACU(tagData)) {
    for (const key of ['compatTransitionCheckpoint', 'spv79TransitionCheckpoint'] as const) {
      const cutoff = (tagData[key] as any)?.cutoff;
      if (cutoff && cutoff.messageIndex === messageIndex && Number.isInteger(cutoff.seq) && cutoff.seq > baseSeq) {
        baseSeq = cutoff.seq;
      }
    }
  }
  return baseSeq;
}

function checkpointDataContainsSheet_ACU(checkpoint: TableCheckpointV2_ACU | null | undefined, sheetKey: string): boolean {
  return Boolean(checkpoint?.data && Object.prototype.hasOwnProperty.call(checkpoint.data, sheetKey));
}

function recordContainsSheet_ACU(value: unknown, sheetKey: string): boolean {
  return isObjectRecord_ACU(value) && Object.prototype.hasOwnProperty.call(value, sheetKey);
}

function hasV2HistoryMarker_ACU(tagData: unknown): boolean {
  return hasV2TableHistoryEvidence_ACU(tagData);
}

const CHECKPOINT_REASONS_FOR_INTRODUCTION_HISTORY_ACU = new Set([
  'init', 'periodic', 'manual', 'schema_change', 'compaction', 'import', 'migration', 'integrity_repair',
]);

function isFiniteNonNegativeNumber_ACU(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFiniteNonNegativeInteger_ACU(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

/**
 * 结构性全局 replay operation：按类型定义就没有 sheetKey
 * （TableSqlBatchOperationV2_ACU / TableEditDslOperationV2_ACU）。
 *
 * 它们对"目标表是否存在过"既不能证明也不能证伪，属于归属未知，
 * 必须与"scoped kind 缺 sheetKey"（真结构畸形）区分开。
 */
const HISTORY_GLOBAL_ARTIFACT_KINDS_ACU = new Set<string>(['sql_batch', 'table_edit_dsl']);

function isStringArray_ACU(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function eventIsValidForIntroductionHistory_ACU(value: unknown): boolean {
  return value === undefined || (
    isObjectRecord_ACU(value)
    && isStringArray_ACU(value.filledSheetKeys)
    && isStringArray_ACU(value.changedSheetKeys)
    && (value.groupKeys === undefined || isStringArray_ACU(value.groupKeys))
    && (value.requestId === undefined || typeof value.requestId === 'string')
    && (value.batchId === undefined || typeof value.batchId === 'string')
    && (value.error === undefined || typeof value.error === 'string')
  );
}

function sheetScheduleSummaryIsValidForIntroductionHistory_ACU(summary: unknown): boolean {
  return summary === undefined || (
    isObjectRecord_ACU(summary)
    && (summary.lastFilledAiFloor === undefined || isFiniteNonNegativeInteger_ACU(summary.lastFilledAiFloor))
    && (summary.lastImportBaselineAiFloor === undefined || isFiniteNonNegativeInteger_ACU(summary.lastImportBaselineAiFloor))
    && (summary.introductionFloor === undefined || isFiniteNonNegativeInteger_ACU(summary.introductionFloor))
    && (summary.lastChangedAiFloor === undefined || isFiniteNonNegativeInteger_ACU(summary.lastChangedAiFloor))
  );
}

function scheduleSummaryIsValidForIntroductionHistory_ACU(value: unknown): boolean {
  return value === undefined || (
    isObjectRecord_ACU(value)
    && Object.values(value).every(summary => isObjectRecord_ACU(summary)
      && sheetScheduleSummaryIsValidForIntroductionHistory_ACU(summary))
  );
}

function manualRefillProgressIsValidForIntroductionHistory_ACU(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isObjectRecord_ACU(value) || value.kind !== 'manual_refill') return false;
  const legacyStatus = value.status === 'in_progress' || value.status === 'complete';
  const commonFieldsAreValid = isStringArray_ACU(value.selectedSheetKeys)
    && Array.isArray(value.contextMessageIndices) && value.contextMessageIndices.every(Number.isInteger)
    && ['originalStartMessageIndex', 'targetMessageIndex', 'batchSize', 'completedUntilMessageIndex', 'updatedAt']
      .every(key => isFiniteNonNegativeNumber_ACU(value[key]))
    && (value.completedSheetMessageIndexByKey === undefined || (
      isObjectRecord_ACU(value.completedSheetMessageIndexByKey)
      && Object.values(value.completedSheetMessageIndexByKey).every(Number.isInteger)
    ));
  if (!commonFieldsAreValid) return false;
  if (value.version === undefined) return legacyStatus;
  return value.version === 2
    && ['planned', 'collecting', 'committing', 'committed', 'stopped', 'failed', 'sync_pending', 'complete'].includes(value.status)
    && typeof value.runId === 'string' && value.runId.length > 0
    && (value.mode === 'refill' || value.mode === 'catch_up')
    && isFiniteNonNegativeNumber_ACU(value.targetAiFloor)
    && typeof value.planSignature === 'string'
    && ['waveIndex', 'bucketIndex', 'totalWaves', 'totalBuckets'].every(key => isFiniteNonNegativeInteger_ACU(value[key]))
    && (value.lastError === undefined || typeof value.lastError === 'string');
}

function timelineIsValidForIntroductionHistory_ACU(value: unknown): boolean {
  return value === undefined || (
    isObjectRecord_ACU(value)
    && (value.kind === 'sheet_introduction' || value.kind === 'sheet_rebase'
      || value.kind === 'sheet_reveal' || value.kind === 'sheet_hide')
    && Number.isInteger(value.activateAtMessageIndex) && value.activateAtMessageIndex >= 0
    && Number.isInteger(value.afterSeq) && value.afterSeq >= 0
  );
}

function sheetIsValidForIntroductionHistory_ACU(value: unknown): boolean {
  return isObjectRecord_ACU(value)
    && typeof value.uid === 'string'
    && typeof value.name === 'string'
    && isObjectRecord_ACU(value.sourceData)
    && Array.isArray(value.content)
    && value.content.every(row => Array.isArray(row) && row.every(cell => cell === null || typeof cell === 'string'))
    && isObjectRecord_ACU(value.updateConfig)
    && isObjectRecord_ACU(value.exportConfig)
    && typeof value.orderNo === 'number' && Number.isFinite(value.orderNo);
}

function schemaDescriptorIsValidForIntroductionHistory_ACU(value: unknown, version: 1 | 2): boolean {
  if (!isObjectRecord_ACU(value)
    || value.descriptorVersion !== version
    || !['uid', 'tableName', 'ddl', 'normalizedSql', 'tableSuffix'].every(key => typeof value[key] === 'string')
    || !Array.isArray(value.headers) || !value.headers.every(header => header === null || typeof header === 'string')
    || !isStringArray_ACU(value.tableConstraints)
    || !Array.isArray(value.columns)
  ) return false;

  return value.columns.every(column => isObjectRecord_ACU(column)
    && isFiniteNonNegativeInteger_ACU(column.index)
    && ['physicalName', 'displayHeader', 'normalizedDefinition'].every(key => typeof column[key] === 'string')
    && (version === 1 || column.defaultExpression === null || typeof column.defaultExpression === 'string'));
}

function migrationIsValidForIntroductionHistory_ACU(operation: Record<string, any>): boolean {
  if (typeof operation.sheetKey !== 'string'
    || ![1, 2].includes(operation.contractVersion)
    || typeof operation.beforeSchemaDigest !== 'string'
    || typeof operation.targetSchemaDigest !== 'string'
    || !schemaDescriptorIsValidForIntroductionHistory_ACU(operation.beforeSchema, operation.contractVersion)
    || !schemaDescriptorIsValidForIntroductionHistory_ACU(operation.targetSchema, operation.contractVersion)
  ) return false;

  if (operation.contractVersion === 1) {
    return Array.isArray(operation.columnChanges)
      && operation.columnChanges.every(change => isObjectRecord_ACU(change)
        && ['rename_display', 'add', 'drop'].includes(change.kind)
        && typeof change.physicalName === 'string'
        && ((change.kind === 'rename_display' && typeof change.fromHeader === 'string' && typeof change.toHeader === 'string')
          || (change.kind === 'add' && typeof change.header === 'string' && isFiniteNonNegativeInteger_ACU(change.index))
          || (change.kind === 'drop' && typeof change.header === 'string' && isFiniteNonNegativeInteger_ACU(change.index))))
      && isObjectRecord_ACU(operation.migrationPolicy)
      && typeof operation.migrationPolicy.destructiveChangeConfirmed === 'boolean';
  }

  return Array.isArray(operation.physicalColumnMappings)
    && operation.physicalColumnMappings.every(mapping => isObjectRecord_ACU(mapping)
      && typeof mapping.fromPhysicalName === 'string' && typeof mapping.toPhysicalName === 'string')
    && isObjectRecord_ACU(operation.fills)
    && Array.isArray(operation.conversions)
    && operation.conversions.every(conversion => isObjectRecord_ACU(conversion)
      && typeof conversion.fromPhysicalName === 'string'
      && typeof conversion.toPhysicalName === 'string'
      && isObjectRecord_ACU(conversion.policy)
      && ['identity', 'stringify', 'integer_strict', 'real_strict'].includes(conversion.policy.kind))
    && isObjectRecord_ACU(operation.dryRun)
    && ['convertedRowCount', 'failedRowCount', 'lossyRowCount'].every(key => isFiniteNonNegativeInteger_ACU(operation.dryRun[key]))
    && isObjectRecord_ACU(operation.migrationPolicy)
    && typeof operation.migrationPolicy.destructiveChangeConfirmed === 'boolean'
    && typeof operation.migrationPolicy.lossyConversionConfirmed === 'boolean';
}

function logEntryIsValidForIntroductionHistory_ACU(value: unknown): value is Record<string, any> {
  // 只校验容器可遍历性。这个判定回答的问题是"能否从这条 entry 读出目标表证据"，
  // 而 seq / entryId / createdAt / source / aiFloor / revision 等 envelope 字段
  // 与"目标表是否存在过"无关：用无关字段的畸形去否定目标表的存在性判断，会让
  // 一条坏 entry 永久污染该 isolationKey 下所有表的 evidence（现场 reason 只是
  // 换个字符串）。envelope 字段改由诊断日志记录，不参与 fail-closed。
  return isObjectRecord_ACU(value)
    && Array.isArray(value.operations)
    && (value.patches === undefined || Array.isArray(value.patches));
}

function checkpointCoreIsValidForIntroductionHistory_ACU(value: unknown): value is TableCheckpointV2_ACU {
  // 表是否存在过只看表数据与表键；scheduleSummary / event / manualRefillProgress / createdAt / reason
  // 属于附属元数据，损坏时仅记录诊断日志，不得作为存在性判定的阻断条件。
  return isObjectRecord_ACU(value)
    && value.kind === 'full'
    && isObjectRecord_ACU(value.data);
}

function warnInvalidCheckpointAuxiliaryFields_ACU(value: Record<string, any>, messageIndex: number): void {
  const invalidFields: string[] = [];
  if (!isFiniteNonNegativeNumber_ACU(value.createdAt)) invalidFields.push('createdAt');
  if (typeof value.reason !== 'string' || !CHECKPOINT_REASONS_FOR_INTRODUCTION_HISTORY_ACU.has(value.reason)) invalidFields.push('reason');
  if (!scheduleSummaryIsValidForIntroductionHistory_ACU(value.scheduleSummary)) invalidFields.push('scheduleSummary');
  if (!eventIsValidForIntroductionHistory_ACU(value.event)) invalidFields.push('event');
  if (!manualRefillProgressIsValidForIntroductionHistory_ACU(value.manualRefillProgress)) invalidFields.push('manualRefillProgress');
  if (invalidFields.length > 0) {
    logWarn_ACU(
      `[V2 Persist] introduction_history_checkpoint_auxiliary_invalid: messageIndex=${messageIndex}, fields=${invalidFields.join(',')}`,
    );
  }
}

function sheetCheckpointCoreIsValidForIntroductionHistory_ACU(sheetKey: string, checkpoint: unknown): checkpoint is TableSheetCheckpointV2_ACU {
  return sheetKey.startsWith('sheet_')
    && isObjectRecord_ACU(checkpoint)
    && checkpoint.kind === 'sheet_full'
    && checkpoint.sheetKey === sheetKey
    && isObjectRecord_ACU(checkpoint.data)
    && timelineIsValidForIntroductionHistory_ACU(checkpoint.timeline);
}

function warnInvalidSheetCheckpointAuxiliaryFields_ACU(
  sheetKey: string,
  checkpoint: Record<string, any>,
  messageIndex: number,
): void {
  const invalidFields: string[] = [];
  if (!isFiniteNonNegativeNumber_ACU(checkpoint.createdAt)) invalidFields.push('createdAt');
  if (typeof checkpoint.reason !== 'string' || !CHECKPOINT_REASONS_FOR_INTRODUCTION_HISTORY_ACU.has(checkpoint.reason)) invalidFields.push('reason');
  if (!sheetScheduleSummaryIsValidForIntroductionHistory_ACU(checkpoint.scheduleSummary)) invalidFields.push('scheduleSummary');
  if (!eventIsValidForIntroductionHistory_ACU(checkpoint.event)) invalidFields.push('event');
  if (!manualRefillProgressIsValidForIntroductionHistory_ACU(checkpoint.manualRefillProgress)) invalidFields.push('manualRefillProgress');
  if (checkpoint.baseRevision !== undefined && checkpoint.baseRevision !== null && typeof checkpoint.baseRevision !== 'string') invalidFields.push('baseRevision');
  if (invalidFields.length > 0) {
    logWarn_ACU(
      `[V2 Persist] introduction_history_sheet_checkpoint_auxiliary_invalid: messageIndex=${messageIndex}, sheetKey=${sheetKey}, fields=${invalidFields.join(',')}`,
    );
  }
}

function warnInvalidFrameAuxiliaryFields_ACU(frame: Record<string, any>, messageIndex: number): void {
  if (frame.manualRefillProgress !== undefined && !manualRefillProgressIsValidForIntroductionHistory_ACU(frame.manualRefillProgress)) {
    logWarn_ACU(
      `[V2 Persist] introduction_history_frame_auxiliary_invalid: messageIndex=${messageIndex}, fields=manualRefillProgress`,
    );
  }
}

function operationContainsOrCannotDisproveSheet_ACU(operation: unknown, sheetKey: string): boolean {
  if (!isObjectRecord_ACU(operation)) return true;
  switch (operation.kind) {
    case 'data_replace':
      return !isObjectRecord_ACU(operation.data) || recordContainsSheet_ACU(operation.data, sheetKey);
    case 'sql_sheet_batch':
      return typeof operation.sheetKey !== 'string'
        || !isStringArray_ACU(operation.statements)
        || (operation.params !== undefined && (!Array.isArray(operation.params)
          || !operation.params.every(params => Array.isArray(params)
            && params.every(value => value === null || typeof value === 'string' || typeof value === 'number'))))
        || (operation.tableName !== undefined && typeof operation.tableName !== 'string')
        || (operation.reason !== undefined && !['manual_crud', 'import', 'system'].includes(operation.reason))
        || operation.sheetKey === sheetKey;
    case 'sheet_replace':
      return typeof operation.sheetKey !== 'string'
        || !sheetIsValidForIntroductionHistory_ACU(operation.sheet)
        || !['manual_crud', 'import', 'system'].includes(operation.reason)
        || operation.sheetKey === sheetKey;
    case 'sheet_schema_migrate':
      return !migrationIsValidForIntroductionHistory_ACU(operation) || operation.sheetKey === sheetKey;
    case 'row_upsert':
      return typeof operation.sheetKey !== 'string'
        || typeof operation.rowId !== 'string'
        || !Array.isArray(operation.cells) || !operation.cells.every(value => value === null || typeof value === 'string')
        || operation.sheetKey === sheetKey;
    case 'row_delete':
      return typeof operation.sheetKey !== 'string'
        || typeof operation.rowId !== 'string'
        || operation.sheetKey === sheetKey;
    case 'meta_update':
      return typeof operation.sheetKey !== 'string'
        || !isObjectRecord_ACU(operation.meta)
        || operation.sheetKey === sheetKey;
    // sql_batch and table_edit_dsl are global replay operations; all unknown
    // kinds are future or malformed persisted contracts and must fail closed.
    default:
      return true;
  }
}

function patchContainsOrCannotDisproveSheet_ACU(patch: unknown, sheetKey: string): boolean {
  if (!isObjectRecord_ACU(patch)) return true;
  switch (patch.kind) {
    case 'sheet_replace':
      return typeof patch.sheetKey !== 'string'
        || !sheetIsValidForIntroductionHistory_ACU(patch.sheet)
        || !['schema_change', 'unstable_row_id', 'raw_sql_export', 'import', 'fallback'].includes(patch.reason)
        || patch.sheetKey === sheetKey;
    case 'row_upsert':
      return typeof patch.sheetKey !== 'string'
        || typeof patch.rowId !== 'string'
        || !Array.isArray(patch.cells) || !patch.cells.every(value => value === null || typeof value === 'string')
        || patch.sheetKey === sheetKey;
    case 'row_delete':
      return typeof patch.sheetKey !== 'string'
        || typeof patch.rowId !== 'string'
        || patch.sheetKey === sheetKey;
    case 'meta_update':
      return typeof patch.sheetKey !== 'string'
        || !isObjectRecord_ACU(patch.meta)
        || patch.sheetKey === sheetKey;
    default:
      return true;
  }
}

/**
 * Introduction shards can only represent genuinely new tables. This scans the
 * persisted V2 history rather than trusting the final replay state, because a
 * later data_replace may have removed a table that existed earlier.
 */
type IntroductionHistoryEvidence_ACU = {
  /**
   * - present：历史里有归属目标表的可验证证据，表确实存在过。
   * - absent：历史可完整证伪，目标表从未存在。
   * - may_exist：仅存在归属未知的全局 artifact（sql_batch / table_edit_dsl），
   *   既不能证明也不能证伪。调用方须按"可能存在过"处理，不得直接当作全新表。
   * - indeterminate：
   *   - indeterminateScope='at_or_after_root'：当前回放根及之后存在结构损坏，必须拦截；
   *   - indeterminateScope='before_root_target_corrupt'：当前回放根之前存在明确指向目标表的坏记录，
   *     换模板引入时若无其他可信恢复来源则拦截；填表补建表直接拦截。
   */
  status: 'absent' | 'present' | 'indeterminate' | 'may_exist';
  sheetKey: string;
  messageIndex?: number;
  artifactKind?: 'frame' | 'checkpoint' | 'per_sheet_checkpoint' | 'operation' | 'patch';
  reason?: string;
  indeterminateScope?: 'at_or_after_root' | 'before_root_target_corrupt';
  preRootTargetCorruption?: {
    messageIndex: number;
    artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']>;
    reason: string;
  };
};

function resolveSheetDisplayNameForError_ACU(
  sheetKey: string,
  sheetData?: unknown,
  guideData?: Record<string, any> | null,
): string | undefined {
  const fromSheet = isObjectRecord_ACU(sheetData) && typeof sheetData.name === 'string' ? sheetData.name.trim() : '';
  if (fromSheet) return fromSheet;
  const guideSheet = isObjectRecord_ACU(guideData) ? guideData[sheetKey] : undefined;
  const fromGuide = isObjectRecord_ACU(guideSheet) && typeof guideSheet.name === 'string' ? guideSheet.name.trim() : '';
  return fromGuide || undefined;
}

function buildV2HistoryBlockDetail_ACU(
  chat: any[],
  params: {
    code: V2HistoryBlockDetail_ACU['code'];
    sheetKey: string;
    sheetName?: string;
    messageIndex?: number;
    artifactKind?: V2HistoryBlockDetail_ACU['artifactKind'];
    reason: string;
    indeterminateScope?: V2HistoryBlockDetail_ACU['indeterminateScope'];
  },
): V2HistoryBlockDetail_ACU {
  const messageIndex = typeof params.messageIndex === 'number' && Number.isInteger(params.messageIndex) && params.messageIndex >= 0
    ? params.messageIndex
    : undefined;
  const aiFloor = messageIndex !== undefined ? countAiFloor_ACU(chat, messageIndex) : undefined;
  return {
    code: params.code,
    sheetKey: params.sheetKey,
    ...(params.sheetName ? { sheetName: params.sheetName } : {}),
    ...(messageIndex !== undefined ? { messageIndex } : {}),
    ...(aiFloor !== undefined ? { aiFloor } : {}),
    ...(params.artifactKind ? { artifactKind: params.artifactKind } : {}),
    ...(params.indeterminateScope ? { indeterminateScope: params.indeterminateScope } : {}),
    reason: params.reason,
  };
}

function formatV2HistoryBlockErrorMessage_ACU(detail: V2HistoryBlockDetail_ACU, prefix?: string): string {
  const head = prefix || `V2 ${detail.code}`;
  const parts: string[] = [`sheetKey=${detail.sheetKey}`];
  if (detail.sheetName) parts.push(`sheetName=${detail.sheetName}`);
  parts.push(`messageIndex=${detail.messageIndex ?? 'unknown'}`);
  if (detail.aiFloor !== undefined) parts.push(`aiFloor=${detail.aiFloor}`);
  if (detail.artifactKind) parts.push(`artifact=${detail.artifactKind}`);
  parts.push(`reason=${detail.reason}`);
  return `${head}: ${parts.join(', ')}.`;
}

function extractLogEntriesForPreRootScan_ACU(rawLogEntries: unknown): { entries: unknown[]; isMalformed: boolean } {
  if (Array.isArray(rawLogEntries)) return { entries: rawLogEntries, isMalformed: false };
  // 旧版单对象 logEntries（与 isReplayableV2TagData_ACU 保持一致）：普通对象且含 operations 或 patches 时按单元素数组扫描。
  if (isObjectRecord_ACU(rawLogEntries) && ('operations' in rawLogEntries || 'patches' in rawLogEntries)) {
    return { entries: [rawLogEntries], isMalformed: false };
  }
  return { entries: [], isMalformed: rawLogEntries !== undefined };
}

function findFallbackScheduleSummaryForReveal_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
  allowedKeys: ReadonlySet<string>,
  preferredHideCheckpoint?: unknown,
  currentSheetCheckpoint?: unknown,
): Record<string, any> | undefined {
  const currentAiFloor = countAiFloor_ACU(chat, maxMessageIndex);
  const { transitionRef } = resolveV2ReplayRoot_ACU(chat, isolationKey, maxMessageIndex);
  const minMessageIndex = transitionRef ? transitionRef.checkpoint.cutoff.messageIndex + 1 : 0;

  const pickValidForAllowedKeys = (checkpoint: unknown, requireKeyMatch: boolean): Record<string, any> | undefined => {
    if (!isObjectRecord_ACU(checkpoint)) return undefined;
    if (requireKeyMatch && (typeof checkpoint.sheetKey !== 'string' || !allowedKeys.has(checkpoint.sheetKey))) {
      return undefined;
    }
    return sanitizeSheetScheduleSummaryV2_ACU(checkpoint.scheduleSummary, {
      maxAiFloor: currentAiFloor,
      dropEmpty: true,
    });
  };

  if (maxMessageIndex >= minMessageIndex) {
    const fromPreferred = pickValidForAllowedKeys(preferredHideCheckpoint, true);
    if (fromPreferred) return fromPreferred;
    const fromCurrent = pickValidForAllowedKeys(currentSheetCheckpoint, true);
    if (fromCurrent) return fromCurrent;
  }

  for (let messageIndex = maxMessageIndex; messageIndex >= minMessageIndex; messageIndex -= 1) {
    const tagData = readIsolatedTagData_ACU(chat[messageIndex], isolationKey);
    const frame = (tagData as any)?.storageFrame;
    if (!isObjectRecord_ACU(frame)) continue;
    try {
      const records = getFrameSheetCheckpointRecords_ACU(frame as unknown as TableStorageFrameV2_ACU);
      for (let i = records.length - 1; i >= 0; i -= 1) {
        const cp = records[i]?.checkpoint;
        if (!isObjectRecord_ACU(cp) || typeof cp.sheetKey !== 'string' || !allowedKeys.has(cp.sheetKey)) continue;
        const summary = pickValidForAllowedKeys(cp, true);
        if (summary) return summary;
      }
    } catch {
      // 忽略无法解析的 timeline 集合，继续向前查找。
    }
    if (isObjectRecord_ACU(frame.perSheetCheckpoints)) {
      for (const key of allowedKeys) {
        const cp = (frame.perSheetCheckpoints as Record<string, unknown>)[key];
        const summary = pickValidForAllowedKeys(cp, true);
        if (summary) return summary;
      }
    }
  }
  return undefined;
}

function normalizeExcludedHiddenSheetKeys_ACU(keys?: readonly string[]): ReadonlySet<string> | undefined {
  if (!Array.isArray(keys) || keys.length === 0) return undefined;
  const set = new Set<string>();
  for (const key of keys) {
    if (typeof key === 'string' && key.startsWith('sheet_')) set.add(key);
  }
  return set.size > 0 ? set : undefined;
}

function findLogicalHistorySheetKeys_ACU(
  data: unknown,
  sheetKey: string,
  definition?: Sheet_ACU,
  excludedSheetKeys?: ReadonlySet<string>,
): string[] {
  if (!isObjectRecord_ACU(data)) return [];
  const entries = Object.entries(data).filter(
    ([key, sheet]) => key.startsWith('sheet_') && isObjectRecord_ACU(sheet) && !excludedSheetKeys?.has(key),
  );
  if (!definition) return entries.filter(([key]) => key === sheetKey).map(([key]) => key);
  const name = canonicalizeDisplayName_ACU(definition.name);
  const exact = entries.filter(([, sheet]) => name && canonicalizeDisplayName_ACU((sheet as Sheet_ACU).name) === name);
  if (exact.length) return exact.map(([key]) => key);
  const identities = new Set(collectSheetIdentityCanonicals_ACU(definition));
  const related = entries.filter(([, sheet]) => collectSheetIdentityCanonicals_ACU(sheet as Sheet_ACU).some(value => identities.has(value)));
  // 别名只作改名兼容证据：命中多个不同当前名时不能据此认领任一历史表。
  if (new Set(related.map(([, sheet]) => canonicalizeDisplayName_ACU((sheet as Sheet_ACU).name))).size > 1) {
    return related.filter(([key]) => key === sheetKey).map(([key]) => key);
  }
  return related.map(([key]) => key);
}

function readExplicitSheetKeyAliases_ACU(definition?: Sheet_ACU): string[] {
  const raw = (definition?.sourceData as unknown as Record<string, unknown> | undefined)?.tableAliases;
  if (!Array.isArray(raw)) return [];
  return raw
    .map(value => (typeof value === 'string' ? value.trim() : ''))
    .filter(value => value.startsWith('sheet_'));
}

export function collectCurrentTableArchiveBackups_ACU(tagData: unknown): TableV2RecoveryBackup_ACU[] {
  if (!isObjectRecord_ACU(tagData)) return [];
  const results: TableV2RecoveryBackup_ACU[] = [];
  const pushIfArchive = (candidate: unknown): void => {
    if (isObjectRecord_ACU(candidate) && candidate.recoveryKind === 'current_table_archive') {
      results.push(candidate as TableV2RecoveryBackup_ACU);
    }
  };
  pushIfArchive(tagData.recoveryBackup);
  if (Array.isArray(tagData.recoveryBackupHistory)) {
    for (const item of tagData.recoveryBackupHistory) pushIfArchive(item);
  }
  return results;
}

function collectAggregatedHistorySheets_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
): Record<string, Sheet_ACU> {
  const aggregated: Record<string, Sheet_ACU> = {};
  const recordSheet = (key: unknown, rawSheet: unknown): void => {
    if (typeof key !== 'string' || !key.startsWith('sheet_') || !isObjectRecord_ACU(rawSheet)) return;
    const prev = aggregated[key];
    const nextName = typeof rawSheet.name === 'string' ? rawSheet.name.trim() : '';
    const prevName = typeof prev?.name === 'string' ? prev.name.trim() : '';
    const mergedAliases = new Set<string>();
    const absorbAliases = (sheet: any): void => {
      const aliases = sheet?.sourceData?.tableAliases;
      if (Array.isArray(aliases)) {
        for (const alias of aliases) {
          const text = typeof alias === 'string' ? alias.trim() : '';
          if (text) mergedAliases.add(text);
        }
      }
    };
    absorbAliases(prev);
    absorbAliases(rawSheet);
    if (prevName && nextName && canonicalizeDisplayName_ACU(prevName) !== canonicalizeDisplayName_ACU(nextName)) {
      mergedAliases.add(prevName);
    }
    const baseSheet = (nextName ? rawSheet : (prev || rawSheet)) as Sheet_ACU;
    aggregated[key] = {
      ...baseSheet,
      sourceData: {
        ...(isObjectRecord_ACU(baseSheet.sourceData) ? baseSheet.sourceData : {}),
        ...(mergedAliases.size > 0 ? { tableAliases: [...mergedAliases] } : {}),
      } as Sheet_ACU['sourceData'],
    };
  };
  const recordDataMap = (data: unknown): void => {
    if (!isObjectRecord_ACU(data)) return;
    for (const [key, sheet] of Object.entries(data)) recordSheet(key, sheet);
  };
  const recordFrame = (frame: unknown): void => {
    if (!isObjectRecord_ACU(frame)) return;
    recordDataMap((frame.checkpoint as any)?.data);
    if (isObjectRecord_ACU(frame.perSheetCheckpoints)) {
      for (const [key, checkpoint] of Object.entries(frame.perSheetCheckpoints)) {
        recordSheet(key, (checkpoint as any)?.data);
      }
    }
    if (Array.isArray(frame.sheetTimelineEvents)) {
      for (const event of frame.sheetTimelineEvents) {
        recordSheet((event as any)?.checkpoint?.sheetKey, (event as any)?.checkpoint?.data);
      }
    }
    const { entries } = extractLogEntriesForPreRootScan_ACU(frame.logEntries);
    for (const entry of entries) {
      if (!isObjectRecord_ACU(entry)) continue;
      for (const artifact of [
        ...(Array.isArray(entry.operations) ? entry.operations : []),
        ...(Array.isArray(entry.patches) ? entry.patches : []),
      ]) {
        if (!isObjectRecord_ACU(artifact)) continue;
        if (artifact.kind === 'data_replace') recordDataMap(artifact.data);
        else if (artifact.kind === 'sheet_replace') recordSheet(artifact.sheetKey, artifact.sheet);
      }
    }
  };

  const upperBound = Math.min(chat.length - 1, maxMessageIndex);
  for (let index = 0; index <= upperBound; index += 1) {
    const tagData = readIsolatedTagData_ACU(chat[index], isolationKey);
    recordFrame(tagData?.storageFrame);
    for (const backup of collectCurrentTableArchiveBackups_ACU(tagData)) {
      recordFrame(backup.storageFrame);
      recordDataMap((backup.compatTransitionCheckpoint as any)?.data);
      recordDataMap((backup.spv79TransitionCheckpoint as any)?.data);
    }
  }
  return aggregated;
}

function collectLogicalHistorySheetKeys_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
  sheetKey: string,
  definition?: Sheet_ACU,
  precomputedAggregatedSheets?: Record<string, Sheet_ACU>,
  excludedSheetKeys?: ReadonlySet<string>,
): Set<string> {
  const keys = new Set([sheetKey]);
  for (const explicitKey of readExplicitSheetKeyAliases_ACU(definition)) {
    if (!excludedSheetKeys?.has(explicitKey)) keys.add(explicitKey);
  }
  if (!definition) return keys;
  // 先聚合全历史各表再一次性匹配，确保 findLogicalHistorySheetKeys_ACU 的
  // 精确名优先与多现名歧义去重生效，避免逐条单表 absorb 混入别表 key。
  const aggregated = precomputedAggregatedSheets ?? collectAggregatedHistorySheets_ACU(chat, isolationKey, maxMessageIndex);
  findLogicalHistorySheetKeys_ACU(aggregated, sheetKey, definition, excludedSheetKeys).forEach(key => keys.add(key));
  return keys;
}

function collectTargetPhysicalTableNames_ACU(
  sheetKey: string,
  relatedKeys: ReadonlySet<string>,
  definition?: Sheet_ACU,
  aggregatedSheets?: Record<string, Sheet_ACU>,
): Set<string> {
  const names = new Set<string>();
  const addNormalized = (raw: unknown): void => {
    if (typeof raw !== 'string') return;
    const decoded = decodeSqlIdentifier_ACU(raw).trim().toLowerCase();
    if (decoded) names.add(decoded);
  };
  const addFromDisplayName = (rawName: unknown, fallbackKey: string): void => {
    if (typeof rawName !== 'string' || !rawName.trim()) return;
    addNormalized(resolvePhysicalTableName_ACU({ name: rawName } as Sheet_ACU, fallbackKey));
  };

  if (definition) {
    addFromDisplayName(definition.name, sheetKey);
    const ddl = (definition.sourceData as unknown as Record<string, unknown> | undefined)?.ddl;
    if (typeof ddl === 'string' && ddl.trim()) addNormalized(parseDDLTableName(ddl));
    const aliases = (definition.sourceData as unknown as Record<string, unknown> | undefined)?.tableAliases;
    if (Array.isArray(aliases)) {
      for (const alias of aliases) {
        const text = typeof alias === 'string' ? alias.trim() : '';
        if (!text) continue;
        if (text.startsWith('sheet_')) {
          addNormalized(text);
          addNormalized(resolvePhysicalTableName_ACU(undefined, text));
        } else {
          addFromDisplayName(text, sheetKey);
          if (/^["`\[]?[A-Za-z_][A-Za-z0-9_]*["`\]]?$/.test(text)) addNormalized(text);
        }
      }
    }
  }
  for (const key of relatedKeys) {
    addNormalized(key);
    const matchedSheet = aggregatedSheets?.[key];
    if (matchedSheet) {
      addFromDisplayName(matchedSheet.name, key);
      const ddl = (matchedSheet.sourceData as unknown as Record<string, unknown> | undefined)?.ddl;
      if (typeof ddl === 'string' && ddl.trim()) addNormalized(parseDDLTableName(ddl));
    }
  }
  return names;
}

function extractSqlTableNamesFromStatement_ACU(sql: string): string[] {
  // 去除注释与单引号字符串，避免把正文里的词误判成表名。
  let cleaned = '';
  let index = 0;
  while (index < sql.length) {
    const ch = sql[index];
    const next = sql[index + 1];
    if (ch === '-' && next === '-') {
      index += 2;
      while (index < sql.length && sql[index] !== '\n' && sql[index] !== '\r') index += 1;
      cleaned += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2);
      index = end < 0 ? sql.length : end + 2;
      cleaned += ' ';
      continue;
    }
    if (ch === "'") {
      index += 1;
      while (index < sql.length) {
        if (sql[index] !== "'") index += 1;
        else if (sql[index + 1] === "'") index += 2;
        else { index += 1; break; }
      }
      cleaned += ' ';
      continue;
    }
    cleaned += ch;
    index += 1;
  }

  const ident = '(?:"(?:[^"]|"")+"|`(?:[^`]|``)+`|\\[(?:[^\\]]|\\]\\])+\\]|[A-Za-z_\\u0080-\\uFFFF][A-Za-z0-9_$\\u0080-\\uFFFF]*)';
  const qualified = `(?:${ident}\\s*\\.\\s*)?(${ident})`;
  const pattern = new RegExp(`\\b(?:INSERT(?:\\s+OR\\s+[A-Z]+)?\\s+INTO|REPLACE\\s+INTO|UPDATE(?:\\s+OR\\s+[A-Z]+)?|DELETE\\s+FROM|ALTER\\s+TABLE|DROP\\s+TABLE(?:\\s+IF\\s+EXISTS)?|CREATE(?:\\s+(?:TEMP|TEMPORARY))?\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?|FROM|JOIN)\\s+${qualified}`, 'gi');
  const found: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(cleaned)) !== null) {
    const tableName = decodeSqlIdentifier_ACU(match[1]).trim().toLowerCase();
    if (tableName) found.push(tableName);
  }
  return found;
}

function artifactMatchesTargetPhysicalTableName_ACU(
  artifact: Record<string, any>,
  targetPhysicalNames?: ReadonlySet<string>,
): boolean {
  if (!targetPhysicalNames || targetPhysicalNames.size === 0) return false;
  const matchesRawName = (raw: unknown): boolean => {
    if (typeof raw !== 'string' || !raw.trim()) return false;
    const decoded = decodeSqlIdentifier_ACU(raw).trim().toLowerCase();
    if (decoded && targetPhysicalNames.has(decoded)) return true;
    const resolved = resolvePhysicalTableName_ACU({ name: raw } as Sheet_ACU, '').toLowerCase();
    return Boolean(resolved && targetPhysicalNames.has(resolved));
  };

  if (artifact.kind === 'sql_sheet_batch') {
    if (matchesRawName(artifact.tableName)) return true;
    if (Array.isArray(artifact.statements)) {
      for (const stmt of artifact.statements) {
        if (typeof stmt !== 'string') continue;
        if (extractSqlTableNamesFromStatement_ACU(stmt).some(name => targetPhysicalNames.has(name))) {
          return true;
        }
      }
    }
    return false;
  }

  if (artifact.kind === 'sheet_schema_migrate') {
    if (isObjectRecord_ACU(artifact.beforeSchema)) {
      if (matchesRawName(artifact.beforeSchema.tableName)) return true;
      if (typeof artifact.beforeSchema.ddl === 'string' && matchesRawName(parseDDLTableName(artifact.beforeSchema.ddl))) return true;
    }
    if (isObjectRecord_ACU(artifact.targetSchema)) {
      if (matchesRawName(artifact.targetSchema.tableName)) return true;
      if (typeof artifact.targetSchema.ddl === 'string' && matchesRawName(parseDDLTableName(artifact.targetSchema.ddl))) return true;
    }
    return false;
  }

  return false;
}

function introductionHistoryEvidence_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
  sheetKey: string,
  relatedKeys: ReadonlySet<string> = new Set([sheetKey]),
  targetPhysicalTableNames?: ReadonlySet<string>,
  excludedSheetKeys?: ReadonlySet<string>,
): IntroductionHistoryEvidence_ACU {
  const absent = (): IntroductionHistoryEvidence_ACU => ({ status: 'absent', sheetKey });
  const indeterminate = (
    messageIndex: number,
    artifactKind: IntroductionHistoryEvidence_ACU['artifactKind'],
    reason: string,
    indeterminateScope: 'at_or_after_root' | 'before_root_target_corrupt',
  ): IntroductionHistoryEvidence_ACU => ({
    status: 'indeterminate',
    sheetKey,
    messageIndex,
    artifactKind,
    reason,
    indeterminateScope,
  });

  // 回放起点与 deriveSheetLifecycleFromFramesV2_ACU / loadTableStateFromFramesV2DetailedCore_ACU
  // 共用同一套 resolveV2ReplayRoot_ACU，确保根前与根后边界完全一致。
  const { transitionRef, rootMessageIndex } = resolveV2ReplayRoot_ACU(chat, isolationKey, maxMessageIndex);
  const clampedMax = Math.min(chat.length - 1, maxMessageIndex);

  let firstPresent: { messageIndex: number; artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']> } | null = null;
  const notePresent = (
    messageIndex: number,
    artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']>,
  ): void => {
    if (firstPresent === null) firstPresent = { messageIndex, artifactKind };
  };

  let firstUnattributableGlobal: { messageIndex: number; artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']> } | null = null;
  const noteUnattributableGlobal = (
    messageIndex: number,
    artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']>,
  ): void => {
    if (firstUnattributableGlobal === null) firstUnattributableGlobal = { messageIndex, artifactKind };
  };

  let firstPreRootTargetCorruption: {
    messageIndex: number;
    artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']>;
    reason: string;
  } | null = null;
  const notePreRootTargetCorruption = (
    messageIndex: number,
    artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']>,
    reason: string,
  ): void => {
    if (firstPreRootTargetCorruption === null) {
      firstPreRootTargetCorruption = { messageIndex, artifactKind, reason };
    }
    logWarn_ACU(
      `[V2 Persist] introduction_history_pre_root_target_corrupt: sheetKey=${sheetKey}, messageIndex=${messageIndex}, artifact=${artifactKind}, reason=${reason}`,
    );
  };

  const warnPreRootDiagnostic = (messageIndex: number, artifactKind: string, detail: string): void => {
    logWarn_ACU(
      `[V2 Persist] introduction_history_pre_root_diagnostic: sheetKey=${sheetKey}, messageIndex=${messageIndex}, artifact=${artifactKind}, detail=${detail}`,
    );
  };

  const inspectPreRootArtifact = (
    artifact: unknown,
    messageIndex: number,
    artifactKind: 'operation' | 'patch',
    containsOrCannotDisprove: (artifact: unknown, targetKey: string) => boolean,
  ): void => {
    if (!isObjectRecord_ACU(artifact)) {
      warnPreRootDiagnostic(messageIndex, artifactKind, '记录非对象，无法判断归属');
      return;
    }
    if (artifact.kind === 'data_replace') {
      if (!isObjectRecord_ACU(artifact.data)) {
        warnPreRootDiagnostic(messageIndex, artifactKind, 'data_replace 缺少对象 data，无法判断归属');
        return;
      }
      if ([...relatedKeys].some(key => recordContainsSheet_ACU(artifact.data, key))) {
        notePresent(messageIndex, artifactKind);
      }
      return;
    }
    if (HISTORY_GLOBAL_ARTIFACT_KINDS_ACU.has(artifact.kind as string)) {
      if ('sheetKey' in artifact) {
        if (typeof artifact.sheetKey === 'string' && relatedKeys.has(artifact.sheetKey)) {
          notePreRootTargetCorruption(messageIndex, artifactKind, '回放起点之前存在指向目标表的异常全局操作');
        } else {
          warnPreRootDiagnostic(messageIndex, artifactKind, `全局操作携带非目标 sheetKey=${String(artifact.sheetKey)}`);
          // 带非目标 sheetKey 或 null 的全局操作仍具全局影响风险，不得比合法全局操作更宽松。
          noteUnattributableGlobal(messageIndex, artifactKind);
        }
        return;
      }
      noteUnattributableGlobal(messageIndex, artifactKind);
      return;
    }
    if (typeof artifact.sheetKey === 'string' && excludedSheetKeys?.has(artifact.sheetKey)) {
      // 明确归属协调层已排除的隐藏表（如 SQLite 同音表名任务表与人物表共用物理名 renwubiao）：
      // 不得凭物理表名相同将其历史记录算到新表头上。
      return;
    }
    const matchesByPhysicalName = artifactMatchesTargetPhysicalTableName_ACU(artifact, targetPhysicalTableNames);
    if (typeof artifact.sheetKey !== 'string') {
      if (matchesByPhysicalName) {
        notePreRootTargetCorruption(
          messageIndex,
          artifactKind,
          artifactKind === 'operation' ? '回放起点之前存在按物理表名指向目标表的损坏 operation' : '回放起点之前存在按物理表名指向目标表的损坏 patch',
        );
        return;
      }
      warnPreRootDiagnostic(messageIndex, artifactKind, `缺少字符串 sheetKey（kind=${String(artifact.kind)}），无法判断归属`);
      return;
    }
    if (!relatedKeys.has(artifact.sheetKey) && !matchesByPhysicalName) {
      // 明确归属其他表且物理表名未命中目标表：即便结构损坏也属无关坏记录，仅记诊断继续扫描。
      const evidence = scopedHistoryArtifactEvidence_ACU(artifact, sheetKey, containsOrCannotDisprove);
      if (evidence === 'indeterminate') {
        warnPreRootDiagnostic(messageIndex, artifactKind, `无关表 ${artifact.sheetKey} 的 ${String(artifact.kind)} 记录损坏`);
      }
      return;
    }
    const evidence = scopedHistoryArtifactEvidence_ACU(artifact, artifact.sheetKey, containsOrCannotDisprove);
    if (evidence === 'present') {
      notePresent(messageIndex, artifactKind);
    } else if (evidence === 'indeterminate') {
      notePreRootTargetCorruption(
        messageIndex,
        artifactKind,
        artifactKind === 'operation' ? '回放起点之前存在指向目标表的损坏 operation' : '回放起点之前存在指向目标表的损坏 patch',
      );
    }
  };

  // 若过渡根生效，过渡根数据本身就是回放起点的权威状态。
  if (transitionRef && [...relatedKeys].some(key => recordContainsSheet_ACU(transitionRef.checkpoint.data, key))) {
    notePresent(transitionRef.messageIndex, 'checkpoint');
  }

  // ── 阶段 1（ROOT）：先完整检查当前回放起点及之后的所有帧 ──
  // 起点及之后任何表数据或归属的结构损坏都必须立即拦截，不得因更早命中 present 而漏检。
  for (let messageIndex = Math.max(0, rootMessageIndex); messageIndex <= clampedMax; messageIndex += 1) {
    const rawIsolatedData = chat[messageIndex]?.TavernDB_ACU_IsolatedData;
    const isolatedDataFieldType = rawIsolatedData === undefined || rawIsolatedData === null
      ? 'absent'
      : typeof rawIsolatedData === 'string'
        ? 'string'
        : isObjectRecord_ACU(rawIsolatedData)
          ? 'object'
          : 'invalid';
    logDebug_ACU(`[V2 Persist] introduction_history_evidence_field_type: messageIndex=${messageIndex},isolatedDataFieldType=${isolatedDataFieldType}`);
    if (isolatedDataFieldType !== 'object') {
      logWarn_ACU(`[V2 Persist] introduction_history_evidence_field_type_unusual: messageIndex=${messageIndex}, isolatedDataFieldType=${isolatedDataFieldType}`);
    }
    const containerInspection = inspectIsolatedDataContainer_ACU(chat[messageIndex]);
    if (containerInspection.status === 'corrupt') {
      return indeterminate(messageIndex, 'frame', containerInspection.reason, 'at_or_after_root');
    }
    const tagData = readIsolatedTagData_ACU(chat[messageIndex], isolationKey);
    if (!hasV2HistoryMarker_ACU(tagData)) continue;

    const frame = tagData.storageFrame as unknown;
    const isTransitionCutoffMessage = Boolean(
      transitionRef && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(messageIndex, transitionRef.checkpoint),
    );

    if (!isObjectRecord_ACU(frame) || frame.version !== 2 || !Array.isArray(frame.logEntries)) {
      if (isTransitionCutoffMessage) {
        // 过渡根所在楼层的旧 frame 已被过渡根截断吸收；只记诊断不拦截。
        warnPreRootDiagnostic(messageIndex, 'frame', '过渡根截断楼层的 storage frame 无法解析');
        continue;
      }
      return indeterminate(messageIndex, 'frame', 'V2 storage frame 无法解析', 'at_or_after_root');
    }
    warnInvalidFrameAuxiliaryFields_ACU(frame, messageIndex);

    if (!isTransitionCutoffMessage) {
      if (frame.checkpoint !== undefined) {
        if (!checkpointCoreIsValidForIntroductionHistory_ACU(frame.checkpoint)) {
          return indeterminate(messageIndex, 'checkpoint', 'full checkpoint 表数据无法验证', 'at_or_after_root');
        }
        warnInvalidCheckpointAuxiliaryFields_ACU(frame.checkpoint as Record<string, any>, messageIndex);
        if ([...relatedKeys].some(key => checkpointDataContainsSheet_ACU(frame.checkpoint as TableCheckpointV2_ACU, key))) {
          notePresent(messageIndex, 'checkpoint');
        }
      }
      if (frame.perSheetCheckpoints !== undefined && !isObjectRecord_ACU(frame.perSheetCheckpoints)) {
        return indeterminate(messageIndex, 'per_sheet_checkpoint', 'per-sheet checkpoint map 无法解析', 'at_or_after_root');
      }
      if (frame.sheetTimelineEvents !== undefined) {
        try {
          const records = getFrameSheetCheckpointRecords_ACU(frame as unknown as TableStorageFrameV2_ACU);
          for (const record of records.filter(record => record.ordinal !== undefined)) {
            const checkpoint = record.checkpoint;
            if (!isObjectRecord_ACU(checkpoint) || typeof checkpoint.sheetKey !== 'string') {
              return indeterminate(messageIndex, 'per_sheet_checkpoint', 'timeline event 归属无法解析', 'at_or_after_root');
            }
            if (!relatedKeys.has(checkpoint.sheetKey)) continue;
            if (!checkpoint.timeline || !sheetCheckpointCoreIsValidForIntroductionHistory_ACU(checkpoint.sheetKey, checkpoint)) {
              return indeterminate(messageIndex, 'per_sheet_checkpoint', '目标 timeline checkpoint 无法验证', 'at_or_after_root');
            }
            warnInvalidSheetCheckpointAuxiliaryFields_ACU(checkpoint.sheetKey, checkpoint as Record<string, any>, messageIndex);
            notePresent(messageIndex, 'per_sheet_checkpoint');
          }
        } catch {
          return indeterminate(messageIndex, 'per_sheet_checkpoint', 'timeline event 集合无法解析', 'at_or_after_root');
        }
      }
      for (const relatedCheckpointKey of relatedKeys) {
        if (!recordContainsSheet_ACU(frame.perSheetCheckpoints, relatedCheckpointKey)) continue;
        const checkpoint = (frame.perSheetCheckpoints as Record<string, unknown>)[relatedCheckpointKey];
        if (!sheetCheckpointCoreIsValidForIntroductionHistory_ACU(relatedCheckpointKey, checkpoint)) {
          return indeterminate(messageIndex, 'per_sheet_checkpoint', '目标 sheet checkpoint 无法验证', 'at_or_after_root');
        }
        warnInvalidSheetCheckpointAuxiliaryFields_ACU(relatedCheckpointKey, checkpoint as Record<string, any>, messageIndex);
        notePresent(messageIndex, 'per_sheet_checkpoint');
      }
    }

    for (const entry of frame.logEntries) {
      if (!logEntryIsValidForIntroductionHistory_ACU(entry)) {
        if (isTransitionCutoffMessage) {
          warnPreRootDiagnostic(messageIndex, 'operation', '过渡根截断楼层的 mutation log entry 无法验证');
          continue;
        }
        logWarn_ACU(`[V2 Persist] introduction_history_entry_invalid: messageIndex=${messageIndex}, entrySeq=${String((entry as any)?.seq)}`);
        return indeterminate(messageIndex, 'operation', 'mutation log entry 无法验证', 'at_or_after_root');
      }

      const rawSeq = (entry as any)?.seq;
      const hasNativeIntegerSeq = typeof rawSeq === 'number' && Number.isInteger(rawSeq);
      if (transitionRef && messageIndex === transitionRef.checkpoint.cutoff.messageIndex && !hasNativeIntegerSeq) {
        logWarn_ACU(`[V2 Persist] introduction_history_transition_cutoff_entry_missing_seq: messageIndex=${messageIndex}, rawSeq=${String(rawSeq)}`);
        return indeterminate(messageIndex, 'operation', '过渡根截断楼层的 mutation log entry 缺少整数 seq，无法判断先后', 'at_or_after_root');
      }
      for (const [operationIndex, operation] of entry.operations.entries()) {
        const afterCutoff = !transitionRef
          || messageIndex > transitionRef.checkpoint.cutoff.messageIndex
          || isAfterSpv79TransitionCutoff_ACU(messageIndex, rawSeq as number, operationIndex, transitionRef.checkpoint);
        if (!afterCutoff) {
          inspectPreRootArtifact(operation, messageIndex, 'operation', operationContainsOrCannotDisproveSheet_ACU);
          continue;
        }
        const operationKey = operation?.kind === 'data_replace'
          ? [...relatedKeys].find(key => recordContainsSheet_ACU(operation.data, key)) ?? sheetKey
          : typeof operation?.sheetKey === 'string' && relatedKeys.has(operation.sheetKey) ? operation.sheetKey : sheetKey;
        const operationEvidence = scopedHistoryArtifactEvidence_ACU(operation, operationKey, operationContainsOrCannotDisproveSheet_ACU);
        if (operationEvidence === 'present') notePresent(messageIndex, 'operation');
        else if (operationEvidence === 'unattributable_global') noteUnattributableGlobal(messageIndex, 'operation');
        else if (operationEvidence === 'indeterminate') {
          logWarn_ACU(`[V2 Persist] introduction_history_operation_indeterminate: messageIndex=${messageIndex}, entrySeq=${String(entry.seq)}, operationIndex=${operationIndex}`);
          return indeterminate(messageIndex, 'operation', '目标相关 operation 无法验证', 'at_or_after_root');
        }
      }

      if (entry.patches === undefined) continue;
      if (!Array.isArray(entry.patches)) {
        if (isTransitionCutoffMessage) {
          warnPreRootDiagnostic(messageIndex, 'patch', '过渡根截断楼层的 patch 列表无法解析');
          continue;
        }
        return indeterminate(messageIndex, 'patch', 'patch 列表无法解析', 'at_or_after_root');
      }
      for (const [patchIndex, patch] of entry.patches.entries()) {
        const afterCutoff = !transitionRef
          || messageIndex > transitionRef.checkpoint.cutoff.messageIndex
          || isAfterSpv79TransitionCutoff_ACU(messageIndex, rawSeq as number, patchIndex, transitionRef.checkpoint);
        if (!afterCutoff) {
          inspectPreRootArtifact(patch, messageIndex, 'patch', patchContainsOrCannotDisproveSheet_ACU);
          continue;
        }
        const patchKey = typeof patch?.sheetKey === 'string' && relatedKeys.has(patch.sheetKey) ? patch.sheetKey : sheetKey;
        const patchEvidence = scopedHistoryArtifactEvidence_ACU(patch, patchKey, patchContainsOrCannotDisproveSheet_ACU);
        if (patchEvidence === 'present') notePresent(messageIndex, 'patch');
        else if (patchEvidence === 'unattributable_global') noteUnattributableGlobal(messageIndex, 'patch');
        else if (patchEvidence === 'indeterminate') {
          logWarn_ACU(`[V2 Persist] introduction_history_patch_indeterminate: messageIndex=${messageIndex}, entrySeq=${String(entry.seq)}, patchIndex=${patchIndex}`);
          return indeterminate(messageIndex, 'patch', '目标相关 patch 无法验证', 'at_or_after_root');
        }
      }
    }
  }

  const scanPreRootFrameEvidence = (frame: unknown, messageIndex: number): void => {
    if (!isObjectRecord_ACU(frame)) {
      warnPreRootDiagnostic(messageIndex, 'frame', 'storageFrame 非对象，无法判断归属');
      return;
    }
    if (frame.version !== 2) {
      warnPreRootDiagnostic(messageIndex, 'frame', `storageFrame.version=${String(frame.version)} 与 V2 标记不一致，无法判断归属`);
    }
    warnInvalidFrameAuxiliaryFields_ACU(frame, messageIndex);

    if (frame.checkpoint !== undefined) {
      if (checkpointCoreIsValidForIntroductionHistory_ACU(frame.checkpoint)) {
        warnInvalidCheckpointAuxiliaryFields_ACU(frame.checkpoint as Record<string, any>, messageIndex);
        if ([...relatedKeys].some(key => checkpointDataContainsSheet_ACU(frame.checkpoint as TableCheckpointV2_ACU, key))) {
          notePresent(messageIndex, 'checkpoint');
        }
      } else if (isObjectRecord_ACU(frame.checkpoint) && isObjectRecord_ACU((frame.checkpoint as Record<string, unknown>).data)) {
        const checkpointData = (frame.checkpoint as Record<string, unknown>).data;
        if ([...relatedKeys].some(key => recordContainsSheet_ACU(checkpointData, key))) {
          notePreRootTargetCorruption(messageIndex, 'checkpoint', '回放起点之前存在指向目标表的异常 checkpoint（kind 非 full）');
        } else {
          warnPreRootDiagnostic(messageIndex, 'checkpoint', `根前 checkpoint kind=${String((frame.checkpoint as Record<string, unknown>).kind)} 非 full 且不含目标表`);
        }
      } else {
        warnPreRootDiagnostic(messageIndex, 'checkpoint', '根前 full checkpoint 缺少对象 data，无法判断归属');
      }
    }

    if (frame.perSheetCheckpoints !== undefined) {
      if (!isObjectRecord_ACU(frame.perSheetCheckpoints)) {
        warnPreRootDiagnostic(messageIndex, 'per_sheet_checkpoint', '根前 perSheetCheckpoints 非对象，无法判断归属');
      } else {
        for (const relatedCheckpointKey of relatedKeys) {
          if (!recordContainsSheet_ACU(frame.perSheetCheckpoints, relatedCheckpointKey)) continue;
          const checkpoint = (frame.perSheetCheckpoints as Record<string, unknown>)[relatedCheckpointKey];
          if (sheetCheckpointCoreIsValidForIntroductionHistory_ACU(relatedCheckpointKey, checkpoint)) {
            warnInvalidSheetCheckpointAuxiliaryFields_ACU(relatedCheckpointKey, checkpoint as Record<string, any>, messageIndex);
            notePresent(messageIndex, 'per_sheet_checkpoint');
          } else {
            notePreRootTargetCorruption(messageIndex, 'per_sheet_checkpoint', '回放起点之前存在指向目标表的损坏 sheet checkpoint');
          }
        }
      }
    }

    if (frame.sheetTimelineEvents !== undefined) {
      if (!Array.isArray(frame.sheetTimelineEvents)) {
        warnPreRootDiagnostic(messageIndex, 'per_sheet_checkpoint', '根前 sheetTimelineEvents 非数组，无法判断归属');
      } else {
        for (const event of frame.sheetTimelineEvents) {
          const checkpoint = isObjectRecord_ACU(event) ? event.checkpoint : undefined;
          if (!isObjectRecord_ACU(checkpoint) || typeof checkpoint.sheetKey !== 'string') {
            warnPreRootDiagnostic(messageIndex, 'per_sheet_checkpoint', '根前 timeline event 缺少归属 sheetKey');
            continue;
          }
          if (!relatedKeys.has(checkpoint.sheetKey)) continue;
          if (checkpoint.timeline && sheetCheckpointCoreIsValidForIntroductionHistory_ACU(checkpoint.sheetKey, checkpoint)) {
            warnInvalidSheetCheckpointAuxiliaryFields_ACU(checkpoint.sheetKey, checkpoint as Record<string, any>, messageIndex);
            notePresent(messageIndex, 'per_sheet_checkpoint');
          } else {
            notePreRootTargetCorruption(messageIndex, 'per_sheet_checkpoint', '回放起点之前存在指向目标表的损坏 timeline checkpoint');
          }
        }
      }
    }

    const preRootEntries = extractLogEntriesForPreRootScan_ACU(frame.logEntries);
    if (preRootEntries.isMalformed) {
      warnPreRootDiagnostic(messageIndex, 'frame', '根前 logEntries 非数组且非旧版单对象日志，无法遍历日志');
      return;
    }

    for (const entry of preRootEntries.entries) {
      if (!isObjectRecord_ACU(entry)) {
        warnPreRootDiagnostic(messageIndex, 'operation', '根前 mutation log entry 非对象，无法判断归属');
        continue;
      }
      if (Array.isArray(entry.operations)) {
        for (const operation of entry.operations) {
          inspectPreRootArtifact(operation, messageIndex, 'operation', operationContainsOrCannotDisproveSheet_ACU);
        }
      } else {
        warnPreRootDiagnostic(messageIndex, 'operation', '根前 mutation log entry.operations 非数组，无法判断归属');
      }
      if (entry.patches !== undefined) {
        if (Array.isArray(entry.patches)) {
          for (const patch of entry.patches) {
            inspectPreRootArtifact(patch, messageIndex, 'patch', patchContainsOrCannotDisproveSheet_ACU);
          }
        } else {
          warnPreRootDiagnostic(messageIndex, 'patch', '根前 mutation log entry.patches 非数组，无法判断归属');
        }
      }
    }
  };

  // ── 阶段 2（Pre-root）：扫描当前回放起点之前的历史记录 ──
  // 无关坏记录、或损坏到无法判断归属的记录只记诊断并继续查找；
  // 完好记录证明目标表曾存在时记录 present；明确指向目标表的坏记录记入 preRootTargetCorruption。
  const preRootUpperBound = Math.min(clampedMax, rootMessageIndex - 1);
  for (let messageIndex = 0; messageIndex <= preRootUpperBound; messageIndex += 1) {
    const rawIsolatedData = chat[messageIndex]?.TavernDB_ACU_IsolatedData;
    const isolatedDataFieldType = rawIsolatedData === undefined || rawIsolatedData === null
      ? 'absent'
      : typeof rawIsolatedData === 'string'
        ? 'string'
        : isObjectRecord_ACU(rawIsolatedData)
          ? 'object'
          : 'invalid';
    logDebug_ACU(`[V2 Persist] introduction_history_evidence_field_type: messageIndex=${messageIndex},isolatedDataFieldType=${isolatedDataFieldType}`);
    if (isolatedDataFieldType !== 'object') {
      logWarn_ACU(`[V2 Persist] introduction_history_evidence_field_type_unusual: messageIndex=${messageIndex}, isolatedDataFieldType=${isolatedDataFieldType}`);
    }
    const containerInspection = inspectIsolatedDataContainer_ACU(chat[messageIndex]);
    if (containerInspection.status === 'corrupt') {
      warnPreRootDiagnostic(messageIndex, 'frame', containerInspection.reason);
      continue;
    }
    const tagData = readIsolatedTagData_ACU(chat[messageIndex], isolationKey);
    if (!hasV2HistoryMarker_ACU(tagData)) continue;

    scanPreRootFrameEvidence(tagData.storageFrame, messageIndex);
  }

  // ── 阶段 2B（已建档备份证据保留）：扫描 current_table_archive 留存的原帧与过渡根备份 ──
  // 防止以当前表格建立新存档替换目标楼层 storageFrame 或移除过渡根后，把旧表存在证据或
  // 明确指向旧表的损坏记录移出视野，导致后续换模板把旧表误当成新空表。按根前规则扫描，
  // 因此无关表的旧坏帧与非目标表记录仅记诊断，不会误拦真正的新表引入。
  for (let messageIndex = 0; messageIndex <= clampedMax; messageIndex += 1) {
    const tagData = readIsolatedTagData_ACU(chat[messageIndex], isolationKey);
    const archiveBackups = collectCurrentTableArchiveBackups_ACU(tagData);
    for (const backup of archiveBackups) {
      if (backup.storageFrame !== undefined) {
        scanPreRootFrameEvidence(backup.storageFrame, messageIndex);
      }
      const compatData = (backup.compatTransitionCheckpoint as any)?.data;
      if (isObjectRecord_ACU(compatData) && [...relatedKeys].some(key => recordContainsSheet_ACU(compatData, key))) {
        notePresent(messageIndex, 'checkpoint');
      }
      const spv79Data = (backup.spv79TransitionCheckpoint as any)?.data;
      if (isObjectRecord_ACU(spv79Data) && [...relatedKeys].some(key => recordContainsSheet_ACU(spv79Data, key))) {
        notePresent(messageIndex, 'checkpoint');
      }
    }
  }

  if (firstPresent !== null) {
    return {
      status: 'present',
      sheetKey,
      messageIndex: firstPresent.messageIndex,
      artifactKind: firstPresent.artifactKind,
      ...(firstPreRootTargetCorruption ? { preRootTargetCorruption: firstPreRootTargetCorruption } : {}),
    };
  }
  if (firstPreRootTargetCorruption !== null) {
    return indeterminate(
      firstPreRootTargetCorruption.messageIndex,
      firstPreRootTargetCorruption.artifactKind,
      firstPreRootTargetCorruption.reason,
      'before_root_target_corrupt',
    );
  }
  if (firstUnattributableGlobal !== null) {
    const note = firstUnattributableGlobal as { messageIndex: number; artifactKind: NonNullable<IntroductionHistoryEvidence_ACU['artifactKind']> };
    logDebug_ACU(`[V2 Persist] introduction_history_may_exist: sheetKey=${sheetKey}, messageIndex=${note.messageIndex}, artifact=${note.artifactKind || 'unknown'}。`);
    return {
      status: 'may_exist',
      sheetKey,
      messageIndex: note.messageIndex,
      artifactKind: note.artifactKind,
      reason: '仅存在归属未知的全局 artifact，无法证明或证伪目标表存在',
    };
  }
  return absent();
}

function scopedHistoryArtifactEvidence_ACU(
  artifact: unknown,
  sheetKey: string,
  containsOrCannotDisprove: (artifact: unknown, sheetKey: string) => boolean,
): 'absent' | 'present' | 'indeterminate' | 'unattributable_global' {
  const indeterminateWithDiagnostics = (branch: number, failedField: string): 'indeterminate' => {
    const artifactKind = isObjectRecord_ACU(artifact) ? String((artifact as any).kind) : typeof artifact;
    const hasSheetKey = isObjectRecord_ACU(artifact) && typeof (artifact as any).sheetKey === 'string';
    logWarn_ACU(
      `[V2 Persist] scoped_history_artifact_indeterminate: branch=${branch}, artifactKind=${artifactKind}, hasSheetKey=${hasSheetKey}, sheetKeyMatchesTarget=${hasSheetKey && (artifact as any).sheetKey === sheetKey}, failedField=${failedField}`,
    );
    return 'indeterminate';
  };
  if (!isObjectRecord_ACU(artifact)) return indeterminateWithDiagnostics(1, 'artifact');
  if (artifact.kind === 'data_replace') {
    if (!isObjectRecord_ACU(artifact.data)) return indeterminateWithDiagnostics(2, 'data');
    return recordContainsSheet_ACU(artifact.data, sheetKey) ? 'present' : 'absent';
  }
  // sql_batch / table_edit_dsl 是全局 replay operation，按类型定义就没有 sheetKey
  // （见 storage-frame-v2-types.ts）。它们既不能证明也不能证伪目标表存在过，
  // 属于"归属未知"而不是"结构畸形"。原实现把两者混进同一个 indeterminate，
  // 导致任何一条合法全局 operation 让该 isolationKey 下所有表的 evidence 永久失效。
  //
  // 但只有"符合类型定义（不带 sheetKey）"的全局 artifact 才算归属未知。
  // 全局 kind 却携带 sheetKey 属于伪造归属 / 契约违规：它声称自己定位到某个表，
  // 而该 kind 的 replay 语义是全局的，两者矛盾且无法判定真实影响面，必须 fail-closed。
  if (HISTORY_GLOBAL_ARTIFACT_KINDS_ACU.has(artifact.kind as string)) {
    if ('sheetKey' in artifact) {
      return indeterminateWithDiagnostics(7, 'global_kind_with_forged_sheetKey');
    }
    logDebug_ACU(
      `[V2 Persist] scoped_history_artifact_unattributable_global: artifactKind=${String(artifact.kind)}, targetSheetKey=${sheetKey}`,
    );
    return 'unattributable_global';
  }
  if (typeof artifact.sheetKey !== 'string') return indeterminateWithDiagnostics(3, 'sheetKey');
  if (artifact.sheetKey !== sheetKey) {
    // 这些 mutation/patch 是严格按 sheetKey 定位的；另一个 sheet 的局部损坏
    // 不能伪造目标表曾存在的证据。未知 kind 仍保持 fail-closed。
    // sql_sheet_batch 必须在此列：它是新填表写入的首选形态（见 storage-frame-v2-types.ts:230），
    // sheetKey 为必填，且 buildSqlSheetBatchOperations_ACU 只在该 statement 只涉及单表时才产出
    // （多表命中走 ambiguousStatements，见 sql-table-service.ts:773-778），
    // 即 sheetKey 就是它的完整影响面。漏列会让任意一张表的历史填表写入，
    // 把同 isolationKey 下其他表的 evidence 永久变成 indeterminate。
    if (artifact.kind === 'sql_sheet_batch') {
      // 别表 sql_sheet_batch 仍须结构合法才可证伪目标表：畸形结构（statements 非字符串数组等）
      // 无法判定真实影响面，必须保持 fail-closed（与既有测试契约一致）。
      const structureIsValid = Array.isArray(artifact.statements)
        && artifact.statements.every(statement => typeof statement === 'string');
      if (!structureIsValid) return indeterminateWithDiagnostics(4, 'kind_unknown_or_unscoped');
      return 'absent';
    }
    if (['sheet_replace', 'sheet_schema_migrate', 'row_upsert', 'row_delete', 'meta_update'].includes(artifact.kind)) {
      return 'absent';
    }
    return indeterminateWithDiagnostics(4, 'kind_unknown_or_unscoped');
  }
  if (!containsOrCannotDisprove(artifact, sheetKey)) return 'absent';
  // 归属明确的 mutation/patch：只要结构可验证（statements/params/tableName 等），
  // 它就是该表"曾存在"的铁证，reason 等标注字段不参与"能否证伪"判定。
  // 旧版本手动重填等路径可能写出非当前白名单的 reason（如 manual_refill），
  // 这些值不影响表是否存在过；只有结构畸形才保持 fail-closed。
  if (artifact.kind === 'sql_sheet_batch') {
    const structureIsValid = typeof artifact.sheetKey === 'string'
      && Array.isArray(artifact.statements)
      && artifact.statements.every(statement => typeof statement === 'string')
      && (artifact.params === undefined
        || (Array.isArray(artifact.params)
          && artifact.params.every(params => Array.isArray(params)
            && params.every(value => value === null || typeof value === 'string' || typeof value === 'number'))))
      && (artifact.tableName === undefined || typeof artifact.tableName === 'string');
    return structureIsValid ? 'present' : indeterminateWithDiagnostics(5, 'sql_sheet_batch_structure');
  }
  // 其余归属明确的 kind：用哨兵区分"目标表证据确凿"与"字段无法验证"。
  // 哨兵只对会随 sheetKey 变化的字段敏感；reason 等标注字段不得让合法
  // 本表 operation 退化为 indeterminate（否则历史手动填表会被误判为不可验证）。
  return containsOrCannotDisprove(artifact, '__acu_history_evidence_sentinel__')
    ? indeterminateWithDiagnostics(6, 'sentinel_unfalsifiable')
    : 'present';
}
/**
 * 定位 reveal 数据来源（语义1：恢复"离开时最新状态"）。
 *
 * 关键数据安全约束：不取任何单一 checkpoint 的静态快照（可能是中间态/过期态），
 * 而是从 target.index 向前逐楼层做 bounded replay，找到该 sheet 仍可见的"最高楼层"，
 * 其 replay 结果即为该表最后一次可见时的完整状态。当前 frame 的精确同 key checkpoint
 * 仅在 bounded replay 找不到来源时作为同楼层回退；调用方必须在收敛重写前传入其副本。
 */
type RevealSourceResolution_ACU =
  | { status: 'resolved'; sheetData: Sheet_ACU; sheetKey?: string; sourceSheetKeys?: string[]; sourceKind: 'bounded_replay' | 'current_sheet_checkpoint'; messageIndex: number }
  | { status: 'not_found' }
  | { status: 'indeterminate'; reason: string; messageIndex?: number };

async function resolveRevealSource_ACU(
  chat: any[],
  isolationKey: string,
  maxMessageIndex: number,
  sheetKey: string,
  preferredHideCheckpoint?: unknown,
  currentSheetCheckpoint?: unknown,
  logical?: {
    definition: Sheet_ACU;
    lifecycle: TableSheetLifecycleProjectionV2_ACU;
    mode?: 'reveal' | 'introduction';
    excludedSheetKeys?: ReadonlySet<string>;
  },
): Promise<RevealSourceResolution_ACU> {
  const excludedSheetKeys = logical?.excludedSheetKeys;
  const isIntroductionMode = logical?.mode === 'introduction';
  const hasDefinitionIdentity = Boolean(logical?.definition && collectSheetIdentityCanonicals_ACU(logical.definition).length > 0);
  const matchesIntroductionIdentity = (candidateKey: string, candidateData: unknown): boolean => {
    if (!isIntroductionMode || !hasDefinitionIdentity || !logical?.definition) return true;
    return findLogicalHistorySheetKeys_ACU({ [candidateKey]: candidateData }, candidateKey, logical.definition, excludedSheetKeys).length > 0;
  };

  if (logical) {
    const hiddenData = {} as TableDataObject_ACU;
    for (const key of logical.lifecycle.hiddenSheetKeys) {
      if (excludedSheetKeys?.has(key)) continue;
      const entry = logical.lifecycle.statusBySheetKey[key];
      if (entry?.status === 'hidden' && entry.restoreSourceData) hiddenData[key] = entry.restoreSourceData;
    }
    if (!isIntroductionMode) {
      // 显式 reveal：协调层已认领目标表键，优先按该表键直接恢复。
      if (Object.prototype.hasOwnProperty.call(hiddenData, sheetKey)) {
        return {
          status: 'resolved',
          sheetKey,
          sourceSheetKeys: [sheetKey],
          sheetData: deepClone_ACU(hiddenData[sheetKey]) as Sheet_ACU,
          sourceKind: 'current_sheet_checkpoint',
          messageIndex: logical.lifecycle.statusBySheetKey[sheetKey]?.lastTimelineMessageIndex ?? maxMessageIndex,
        };
      }
      // 若目标表键本身在 lifecycle 中处于 hidden（例如缺 restoreSourceData），不改匹配其他同名隐藏表，
      // 交由下方按该精确表键回退查找；仅当调用方传入未在 lifecycle 中登记的模板键时才按名查找。
      const exactLifecycleEntry = logical.lifecycle.statusBySheetKey[sheetKey];
      if (exactLifecycleEntry?.status !== 'hidden') {
        const keys = findLogicalHistorySheetKeys_ACU(hiddenData, sheetKey, logical.definition, excludedSheetKeys);
        if (keys.length) {
          const chosenKey = pickLatestHiddenSheetKey_ACU(keys, logical.lifecycle.statusBySheetKey)!;
          return {
            status: 'resolved',
            sheetKey: chosenKey,
            sourceSheetKeys: [chosenKey],
            sheetData: deepClone_ACU(hiddenData[chosenKey]) as Sheet_ACU,
            sourceKind: 'current_sheet_checkpoint',
            messageIndex: logical.lifecycle.statusBySheetKey[chosenKey]?.lastTimelineMessageIndex ?? maxMessageIndex,
          };
        }
      }
    } else {
      // introduction（含未经过协调层的直接提交）：先按名称和别名匹配未排除的隐藏表，
      // 多张时选最近隐藏的那张；名称和别名都对不上时，不得仅凭表键相同就恢复。
      const keys = findLogicalHistorySheetKeys_ACU(hiddenData, sheetKey, logical.definition, excludedSheetKeys);
      if (keys.length) {
        const chosenKey = pickLatestHiddenSheetKey_ACU(keys, logical.lifecycle.statusBySheetKey)!;
        return {
          status: 'resolved',
          sheetKey: chosenKey,
          sourceSheetKeys: [chosenKey],
          sheetData: deepClone_ACU(hiddenData[chosenKey]) as Sheet_ACU,
          sourceKind: 'current_sheet_checkpoint',
          messageIndex: logical.lifecycle.statusBySheetKey[chosenKey]?.lastTimelineMessageIndex ?? maxMessageIndex,
        };
      }
    }
  }
  // 优先使用生命周期派生指向的最后 hide checkpoint：hide 语义保证 checkpoint.data 保留
  // 离开 active 状态前的完整数据，且当前 frame 的精确同 key checkpoint 已通过 created/seq
  // 校验。仅在缺少可信 hide checkpoint 时才退回逐边界 bounded replay（兼容旧历史）。
  if (!excludedSheetKeys?.has(sheetKey) && isObjectRecord_ACU(preferredHideCheckpoint) && (preferredHideCheckpoint as any).sheetKey === sheetKey) {
    const timeline = (preferredHideCheckpoint as any).timeline;
    const data = (preferredHideCheckpoint as any).data;
    if (isObjectRecord_ACU(timeline) && timeline.kind === 'sheet_hide' && isObjectRecord_ACU(data)) {
      if (matchesIntroductionIdentity(sheetKey, data)) {
        return {
          status: 'resolved',
          sheetKey,
          sourceSheetKeys: [sheetKey],
          sheetData: deepClone_ACU(data) as Sheet_ACU,
          sourceKind: 'current_sheet_checkpoint',
          messageIndex: maxMessageIndex,
        };
      }
    }
    // 候选 hide checkpoint 结构非法：不得静默降级，继续走 bounded replay 验证，若仍找不到则 indeterminate。
  }
  let replayFailureCount = 0;
  let firstFailedBoundary: number | undefined;
  for (let boundary = maxMessageIndex; boundary >= 0; boundary -= 1) {
    const tagData = readIsolatedTagData_ACU(chat[boundary], isolationKey);
    if (!hasV2HistoryMarker_ACU(tagData)) continue;
    let replayed: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> = null;
    try {
      replayed = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
        maxMessageIndex: boundary,
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
    } catch {
      // 该边界 replay 失败不代表更早边界不可用；继续向前寻找可信可见状态。
      replayFailureCount += 1;
      if (firstFailedBoundary === undefined) firstFailedBoundary = boundary;
      continue;
    }
    const keys = replayed ? findLogicalHistorySheetKeys_ACU(replayed.data, sheetKey, logical?.definition, excludedSheetKeys) : [];
    if (keys.length && replayed) {
      const restored = Object.fromEntries(keys.map(key => [key, deepClone_ACU(replayed.data[key])])) as TableDataObject_ACU;
      mergeLegacySheetIdentities_ACU(restored, [sheetKey]);
      const sourceKey = Object.keys(restored)[0];
      const candidate = restored[sourceKey];
      if (isObjectRecord_ACU(candidate)) {
        return {
          status: 'resolved',
          sheetKey: sourceKey,
          sourceSheetKeys: keys,
          sheetData: deepClone_ACU(candidate) as Sheet_ACU,
          sourceKind: 'bounded_replay',
          messageIndex: boundary,
        };
      }
      return { status: 'indeterminate', reason: `bounded replay 返回了非对象 sheet：messageIndex=${boundary}`, messageIndex: boundary };
    }
  }
  if (!excludedSheetKeys?.has(sheetKey)
    && isObjectRecord_ACU(currentSheetCheckpoint)
    && (currentSheetCheckpoint.sheetKey === undefined || currentSheetCheckpoint.sheetKey === sheetKey)) {
    const checkpointData = currentSheetCheckpoint.data;
    if (isObjectRecord_ACU(checkpointData)) {
      if (matchesIntroductionIdentity(sheetKey, checkpointData)) {
        return {
          status: 'resolved',
          sheetKey,
          sourceSheetKeys: [sheetKey],
          sheetData: deepClone_ACU(checkpointData) as Sheet_ACU,
          sourceKind: 'current_sheet_checkpoint',
          messageIndex: maxMessageIndex,
        };
      }
    } else {
      return { status: 'indeterminate', reason: '当前目标 sheet checkpoint 缺少对象 data', messageIndex: maxMessageIndex };
    }
  }
  if (replayFailureCount > 0) {
    return { status: 'indeterminate', reason: `无法完成 ${replayFailureCount} 个 bounded replay 边界`, messageIndex: firstFailedBoundary };
  }
  return { status: 'not_found' };
}



const VALID_MANUAL_REFILL_SESSION_STATUSES_ACU = new Set(['in_progress', 'stopped', 'failed', 'completed']);

/**
 * 校验 tagData.manualRefillSessionV1 最小持久化契约；
 * 读路径与写路径共用同一口径，避免把损坏元数据静默伪装为空状态。
 */
export function validateManualRefillSessionStateV1_ACU(
  value: unknown,
): { valid: true; session: ManualRefillSessionStateV1_ACU } | { valid: false; error: string } {
  if (!isObjectRecord_ACU(value)) {
    return { valid: false, error: 'manualRefillSessionV1 必须是对象。' };
  }
  if (value.version !== 1 || value.kind !== 'manual_refill_session') {
    return { valid: false, error: 'manualRefillSessionV1 缺少合法 version=1 或 kind=manual_refill_session。' };
  }
  if (typeof value.runId !== 'string' || value.runId.trim().length === 0) {
    return { valid: false, error: 'manualRefillSessionV1 缺少有效 runId。' };
  }
  if (typeof value.isolationKey !== 'string') {
    return { valid: false, error: 'manualRefillSessionV1 缺少字符串 isolationKey。' };
  }
  if (typeof value.status !== 'string' || !VALID_MANUAL_REFILL_SESSION_STATUSES_ACU.has(value.status)) {
    return { valid: false, error: `manualRefillSessionV1 status 非法：${String(value.status)}。` };
  }
  if (!Array.isArray(value.rangeIndices) || value.rangeIndices.length === 0
    || !value.rangeIndices.every(idx => Number.isInteger(idx) && idx >= 0)) {
    return { valid: false, error: 'manualRefillSessionV1 rangeIndices 必须是非空非负整数数组。' };
  }
  if (!Array.isArray(value.targetSheetKeys) || value.targetSheetKeys.length === 0
    || !value.targetSheetKeys.every(key => typeof key === 'string' && key.startsWith('sheet_'))) {
    return { valid: false, error: 'manualRefillSessionV1 targetSheetKeys 必须是非空 sheet_* 字符串数组。' };
  }
  if (typeof value.templateFingerprint !== 'string' || value.templateFingerprint.trim().length === 0) {
    return { valid: false, error: 'manualRefillSessionV1 缺少有效 templateFingerprint。' };
  }
  if (!Number.isInteger(value.batchSize) || value.batchSize < 1) {
    return { valid: false, error: 'manualRefillSessionV1 batchSize 必须是正整数。' };
  }
  if (!isObjectRecord_ACU(value.perSheetProgress)) {
    return { valid: false, error: 'manualRefillSessionV1 perSheetProgress 必须是对象。' };
  }
  for (const [sheetKey, progress] of Object.entries(value.perSheetProgress)) {
    if (!sheetKey.startsWith('sheet_') || !isObjectRecord_ACU(progress)) {
      return { valid: false, error: `manualRefillSessionV1 perSheetProgress[${sheetKey}] 结构非法。` };
    }
    if (!Number.isInteger(progress.lastCommittedMessageIndex) || progress.lastCommittedMessageIndex < -1) {
      return { valid: false, error: `manualRefillSessionV1 perSheetProgress[${sheetKey}].lastCommittedMessageIndex 非法。` };
    }
    if (!Number.isInteger(progress.committedBatchCount) || progress.committedBatchCount < 0) {
      return { valid: false, error: `manualRefillSessionV1 perSheetProgress[${sheetKey}].committedBatchCount 非法。` };
    }
    if (typeof progress.updatedAt !== 'number' || !Number.isFinite(progress.updatedAt)) {
      return { valid: false, error: `manualRefillSessionV1 perSheetProgress[${sheetKey}].updatedAt 非法。` };
    }
  }
  if (value.lastError !== undefined && typeof value.lastError !== 'string') {
    return { valid: false, error: 'manualRefillSessionV1 lastError 必须是字符串。' };
  }
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)
    || typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) {
    return { valid: false, error: 'manualRefillSessionV1 createdAt/updatedAt 必须是有限时间戳。' };
  }
  return { valid: true, session: value as ManualRefillSessionStateV1_ACU };
}

function isValidManualRefillSessionStateV1_ACU(value: unknown): value is ManualRefillSessionStateV1_ACU {
  return validateManualRefillSessionStateV1_ACU(value).valid;
}

function validateSheetCheckpointInput_ACU(
  options: PersistTableSheetCheckpointV2Options_ACU,
): { createdAt: number; reason: TableCheckpointV2_ACU['reason'] } | { error: string } {
  if (typeof options.sheetKey !== 'string' || !options.sheetKey.startsWith('sheet_')) {
    return { error: 'V2 sheet checkpoint requires a sheetKey beginning with "sheet_".' };
  }
  if (!isObjectRecord_ACU(options.sheetData)) {
    return { error: `V2 sheet checkpoint requires object sheetData for ${options.sheetKey}.` };
  }
  if (!options.reason) {
    return { error: 'V2 sheet checkpoint requires an explicit checkpoint reason.' };
  }
  const createdAt = options.createdAt ?? Date.now();
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    return { error: 'V2 sheet checkpoint requires a finite non-negative createdAt.' };
  }
  return { createdAt, reason: options.reason };
}

// 更正按根帧有效表头编码。旧表没有的列保留同一行的原值；不能定位的来源列不能静默丢掉。
function alignCorrectionRows_ACU(
  operations: TableMutationOperationV2_ACU[], afterData: TableDataObject_ACU, boundary: TableDataObject_ACU,
): void {
  const mappings = new Map<string, (row: (string | null)[]) => (string | null)[]>();
  for (const op of operations) {
    if (op.kind !== 'row_upsert' && op.kind !== 'sheet_replace') continue;
    const key = op.sheetKey;
    const target = boundary[key] as Sheet_ACU;
    const source = op.kind === 'sheet_replace' ? op.sheet : afterData[key] as Sheet_ACU;
    if (!target || !source) continue;
    let project = mappings.get(key);
    if (!project) {
      if (JSON.stringify(source.content[0]) === JSON.stringify(target.content[0])) continue;
      const physical = (sheet: Sheet_ACU) => parseDDLColumnInfos_ACU(sheet.sourceData?.ddl || '').map(column => column.sqlName);
      // 存档 DDL 已声明但旧表头漏列，SQLite 的整表替换会补齐这些物理列；不能投影回残缺表头。
      const storedColumns = physical(target);
      if (op.kind === 'sheet_replace' && target.content[0].length < storedColumns.length
        && source.content[0].length === storedColumns.length
        && JSON.stringify(physical(source)) === JSON.stringify(storedColumns)) continue;
      const indices = matchSheetColumnsByName_ACU(target, source, storedColumns, physical(source), true);
      if (source.content[0].some((_, i) => !indices.includes(i))) throw new Error(`更正记录无法对齐存档列：${key}`);
      const rows = new Map(target.content.slice(1).map(row => [row[0], row]));
      project = row => indices.map((index, i) => index < 0 ? rows.get(row[0])?.[i] ?? null : row[index]);
      mappings.set(key, project);
    }
    if (op.kind === 'row_upsert') op.cells = project(op.cells);
    else op.sheet = { ...target, content: [target.content[0], ...source.content.slice(1).map(project)] };
  }
}

async function persistTableMutationLogV2Core_ACU(
  options: PersistTableMutationV2Options_ACU,
): Promise<{ saved: boolean; messageIndex?: number; entry?: TableMutationLogEntryV2_ACU; error?: string; historyBlock?: V2HistoryBlockDetail_ACU }> {
  let materialCheckpointAnchor: number | null = null;
  const chat = options.chatView?.chat ?? getChatArray_ACU();
  if (!chat || chat.length === 0) {
    return { saved: false, error: 'chat history is empty' };
  }

  const requested = findTargetAiMessage_ACU(chat, options.targetMessageIndex);
  if (!requested) {
    return { saved: false, error: 'no AI message found' };
  }

  const preparationChatIdentity = getActiveChatStorageIdentity_ACU(chat);
  assertTableFillRequestCurrent_ACU(options, requested.index, chat);
  options.transactionContext?.assertFresh?.('persistTableMutationLogV2:before_persist');
  if (!chat[requested.index] || chat[requested.index] !== requested.message || requested.message.is_user) {
    return { saved: false, error: 'target AI message changed before persist; abort stale table write.' };
  }

  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const replacementValidation = normalizeIncrementalReplacement_ACU(options.replaceExistingIncremental, requested.index, chat);
  if (replacementValidation && 'error' in replacementValidation) {
    return { saved: false, error: replacementValidation.error };
  }
  const replacement = replacementValidation as { targetMessageIndices: number[]; targetSheetKeys: string[] } | null;
  let hasExistingCheckpoint = hasAnyV2Checkpoint_ACU(chat, isolationKey, requested.index);
  const hasCheckpointAnywhere = hasAnyV2Checkpoint_ACU(chat, isolationKey);
  const requiresFullAfterData = !hasCheckpointAnywhere
    || (options.source === 'import' && (!Array.isArray(options.operations) || options.operations.length === 0));
  const afterData = clonePersistAfterData_ACU(options, requiresFullAfterData);
  const normalization = normalizeCanonicalTableRows_ACU(afterData);
  if (normalization.errors.length > 0) {
    return { saved: false, error: `V2 operation log snapshot 行标识不合法：${formatCanonicalRowIssues_ACU(normalization.errors)}` };
  }
  if (normalization.removedRows.length > 0) {
    return { saved: false, error: `V2 operation log snapshot 包含空 row_id 行，拒绝静默删除：${formatCanonicalRowIssues_ACU(normalization.removedRows)}` };
  }
  const filledSheetKeys = normalizeKeys_ACU(options.filledSheetKeys, afterData);
  const candidateChangedSheetKeys = normalizeKeys_ACU(options.candidateChangedSheetKeys, afterData);
  // 「本次是否首次初始化」必须看整个聊天，而不是只看目标楼层之前。
  // 对更早楼层填表（追平/重填）时，锚点可能位于更晚的楼层；
  // 只看之前会误判为首次初始化，从而又写一个 init full checkpoint，
  // 于是聊天里出现两个初始基线，回放只认最后一个，前面楼层的数据全部失效。
  const hasExistingV2Frame = hasAnyV2Frame_ACU(chat, isolationKey, requested.index);
  const operations = normalizeOperations_ACU(options.operations, afterData, options.source, hasExistingCheckpoint);
  const effectiveChangedSheetKeys = candidateChangedSheetKeys;
  const hasMetadataOnlyFillEvent = filledSheetKeys.length > 0 || (Array.isArray(options.groupKeys) && options.groupKeys.length > 0);
  const hasProgress = !!options.manualRefillProgress || !!options.newColumnProgress;
  const isProgressOnly = operations.length === 0 && !hasMetadataOnlyFillEvent && hasProgress;
  // 复用定位完整存档的遍历，只取本批涉及表的最新补列记录。
  const progressKeys = options.newColumnProgress ? Object.keys(options.newColumnProgress)
    : options.source === 'auto_fill' ? filledSheetKeys : [];
  const latestColumns = new Map<string, import('./new-column-fill').NewColumnFill_ACU[]>();
  const columnSchemas = new Map<string, Sheet_ACU>();
  const catchUp = options.manualRefillProgress?.mode === 'catch_up' && options.manualRefillProgress.status === 'committed';
  const sessions = new Map<number, ManualRefillSessionStateV1_ACU>();
  const renamed = new Map<string, string>();
  const introductions = new Set<string>();
  const latestFullCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey, progressKeys.length || catchUp ? (frame, index) => {
    if (catchUp) {
      const session = readIsolatedTagData_ACU(chat[index], isolationKey)?.manualRefillSessionV1;
      if (session && isValidManualRefillSessionStateV1_ACU(session)) sessions.set(index, session);
      if (index > requested.index && frame.sheetTimelineEvents) {
        for (const { checkpoint: cp } of frame.sheetTimelineEvents) {
          if (cp.timeline?.kind === 'sheet_rebase' && cp.commitBatchId) renamed.set(cp.sheetKey, cp.data.name);
          if (cp.timeline?.kind === 'sheet_introduction' && cp.commitBatchId) introductions.add(cp.sheetKey);
        }
      }
    }
    if (!frame.newColumnProgress && !frame.checkpoint?.scheduleSummary) return;
    // 无记录新表从首楼正常追平时没有补列批次，补锚仍需知道哪些列来自后续加列。
    for (const key of catchUp && !options.newColumnProgress ? filledSheetKeys : progressKeys) {
      const columns = frame.newColumnProgress?.[key] ?? frame.checkpoint?.scheduleSummary?.[key]?.newColumns;
      if (Array.isArray(columns)) latestColumns.set(key, mergeNewColumnProgress_ACU(latestColumns.get(key), columns));
      if (options.source === 'auto_fill' && !options.newColumnProgress && columns?.some(column => column.autoPending)) {
        const cp = getLatestFrameSheetCheckpoint_ACU(frame, key);
        if (cp?.timeline?.kind === 'sheet_rebase' && cp.reason === 'schema_change') columnSchemas.set(key, cp.data);
      }
    }
  } : undefined);
  const latestReplayRootIndex = latestFullCheckpoint?.index ?? null;
  const fill = isFillSource_ACU(options.source);
  const ownerMessageIndex = correctionOwner_ACU(options.source, requested.index, latestReplayRootIndex);
  const correction = ownerMessageIndex !== undefined;
  const target = correction ? latestFullCheckpoint! : requested;
  if (correction) hasExistingCheckpoint = true;
  const writesReplayArtifact = operations.length > 0 || hasMetadataOnlyFillEvent || hasProgress || replacement !== null;
  // 阶段 F：单目标 persist 内部两次同 boundary 冷 replay 的去重证据。
  // provisional convergence 校验（hasExistingCheckpoint 分支）与 append 前的 active
  // sheet state 校验都用 maxMessageIndex=target.index + updateRuntimeState:false，
  // boundary 与选项完全一致；两者之间 chat 只读不改（写入全部落在 cloneIsolatedData_ACU
  // 派生的候选帧与 replacementIsolatedDataByMessageIndex 上），headRevision digest 不变，
  // 因此第二次可复用第一次结果，省一整轮冷回放。
  //
  // 只在两次调用必定同时触发时才创建证据：hasExistingCheckpoint 为真必然
  // hasCheckpointAnywhere 为真 → shouldCheckpoint 为假 → 必走 shouldAppendLogEntry 分支。
  // 否则传 null：只写不读时 replay 仍会为写回付一次全表 deepClone —— 纯亏（阶段 G1 已实证）。
  //
  // 语义等价性：evidence 仅在无 compatibilityRepairs 且无 requiresCheckpointConvergence 时
  // 写入，故命中时第二处的 repairs 判定与冷回放同为空集；有 repair 时不写证据、第二处自然冷回放。
  const bothBoundaryReplaysWillRun = hasExistingCheckpoint
    && writesReplayArtifact
    && operations.some(operation => typeof (operation as any)?.sheetKey === 'string'
      && (operation as any).sheetKey.startsWith('sheet_'));
  const boundaryReplayEvidence = bothBoundaryReplaysWillRun
    ? ({} as import('./v2-replay-session').V2ReplayEvidence_ACU)
    : null;
  if (writesReplayArtifact && !isReplayWriteTargetAllowed_ACU(target.index, latestReplayRootIndex, ownerMessageIndex)) {
    return {
      saved: false,
      error: `V2 write target precedes the latest full checkpoint and would never replay: targetMessageIndex=${target.index}, latestFullCheckpointIndex=${latestReplayRootIndex}.`,
    };
  }
  const hasUnanchoredArtifacts = !hasCheckpointAnywhere
    && hasUnanchoredReplayArtifactsForChatV2_ACU(chat, isolationKey);
  let temporaryBaselineUpgrade = false;
  if (hasUnanchoredArtifacts && !isProgressOnly) {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      maxMessageIndex: target.index,
      updateRuntimeState: false,
      yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
      ...(options.performanceRunId ? { performanceRunId: options.performanceRunId } : {}),
      ...(options.performanceParentSpanId
        ? { performanceParentSpanId: options.performanceParentSpanId }
        : {}),
      allowTemporaryTemplateBaseline: true,
      compatibilityMode: 'disabled',
    });
    if (!replay || replay.baseKind !== 'temporary_template_baseline'
      || replay.requiresCheckpointConvergence || replay.compatibilityRepairs?.length) {
      return { saved: false, error: 'V2 boundary_replay_failed: 无锚点 artifacts 无法从当前聊天模板建立安全临时基线，已拒绝自动升级。' };
    }
    if (!await verifyTemporaryBaselineUpgrade_ACU(replay.data, operations, afterData)) {
      return { saved: false, error: 'V2 boundary_after_data_mismatch: 临时基线回放与本次 afterData 不一致，已拒绝建立 full checkpoint。' };
    }
    temporaryBaselineUpgrade = true;
  }
  const replacementIsolatedDataByMessageIndex = replacement
    ? (options.preserveReadableExistingIncremental === true
      ? await buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(
        chat,
        isolationKey,
        replacement.targetMessageIndices,
        replacement.targetSheetKeys,
        afterData,
      )
      : buildReplacementPurgedIsolatedDataOverrides_ACU(
        chat,
        isolationKey,
        replacement.targetMessageIndices,
        replacement.targetSheetKeys,
        afterData,
      ))
    : new Map<number, Record<string, any>>();
  const aiFloor = countAiFloor_ACU(chat, requested.index);
  // 加列前的批次只把表头放到存档，绝不前移当前行。与行操作共用候选、校验和回滚。
  const rootIndex = latestFullCheckpoint?.index;
  if (rootIndex !== undefined && progressKeys.length) {
    const original = readIsolatedTagData_ACU(chat[rootIndex], isolationKey).storageFrame as TableStorageFrameV2_ACU;
    for (const key of progressKeys) {
      const columns = options.newColumnProgress?.[key] ?? latestColumns.get(key)?.filter(column => column.autoPending);
      const source = columnSchemas.get(key) ?? afterData[key] as Sheet_ACU | undefined;
      const stored = getLatestFrameSheetCheckpoint_ACU(original, key)?.data ?? original.checkpoint?.data[key] as Sheet_ACU | undefined;
      if (!source || !stored || !columns?.length) continue;
      const additions = source.content[0].filter((name): name is string => !!name && !stored.content[0].includes(name)
        && columns.some(column => column.header === name && column.addedAiFloor > aiFloor));
      if (!additions.length) continue;
      const structure = appendCorrectionColumns_ACU(stored, source, additions);
      const next = replacementIsolatedDataByMessageIndex.get(rootIndex) ?? cloneIsolatedData_ACU(chat[rootIndex]);
      const root = getOrInitV2Frame_ACU(next, isolationKey, rootIndex);
      appendFrameSheetTimelineEvents_ACU(root, [{
        kind: 'sheet_full', reason: 'schema_change', createdAt: Date.now(), sheetKey: key, data: deepClone_ACU(structure),
        timeline: { kind: 'sheet_rebase', activateAtMessageIndex: rootIndex, afterSeq: getValidatedFrameTimelineBaseSeq_ACU(root) },
      }]);
      replacementIsolatedDataByMessageIndex.set(rootIndex, next);
    }
  }
  const preWriteChat = replacementIsolatedDataByMessageIndex.size > 0
    ? buildCandidateChatWithIsolatedDataOverrides_ACU(chat, replacementIsolatedDataByMessageIndex)
    : chat;
  // A temporary sheet anchor is derived from the current template, not from
  // persisted evidence. Before accepting another write, replace that dependency
  // with the *pre-write* replay state in the same candidate commit. Using
  // `afterData` here would capture the current operation and then append it a
  // second time, so the checkpoint must come from the replay before this call
  // mutates the frame.
  let provisionalConvergenceReplay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> | null = null;
  if (hasExistingCheckpoint && writesReplayArtifact) {
    let replay;
    try {
      replay = await loadTableStateFromFramesV2Detailed_ACU(preWriteChat, isolationKey, {
        maxMessageIndex: target.index,
        updateRuntimeState: false,
        yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
        ...(boundaryReplayEvidence ? { replayEvidence: boundaryReplayEvidence } : {}),
        ...(options.performanceRunId ? { performanceRunId: options.performanceRunId } : {}),
        ...(options.performanceParentSpanId
          ? { performanceParentSpanId: options.performanceParentSpanId }
          : {}),
      });
      if (options.newColumnProgress && operations.length && progressKeys.some(key =>
        options.newColumnProgress![key].some(c => c.completedAiFloor === aiFloor && c.addedAiFloor > aiFloor))) {
        if (!replay) throw new Error('补列无法验证目标楼层的行。');
        // 模型基底含未来行；这里只允许在实际写入边界上更新已有行的新列。
        const projections = new Map<string, Map<string | null, (string | null)[]>>();
        const projected: TableMutationOperationV2_ACU[] = [];
        for (const op of operations) {
          if (op.kind !== 'row_upsert') throw new Error('补列只允许更新已有行。');
          const key = op.sheetKey;
          const sheet = replay.data[key] as Sheet_ACU | undefined;
          if (!sheet) continue;
          let rows = projections.get(key);
          if (!rows) {
            rows = new Map(sheet.content.slice(1).map(row => [row[0], row]));
            projections.set(key, rows);
          }
          const previous = rows.get(op.rowId);
          if (!previous) continue;
          const cells = [...previous];
          const source = afterData[key] as Sheet_ACU;
          for (const column of options.newColumnProgress[key] ?? []) {
            if (column.completedAiFloor !== aiFloor) continue;
            const from = source.content[0].indexOf(column.header);
            const to = sheet.content[0].indexOf(column.header);
            if (from <= 0 || to <= 0) throw new Error(`补列无法对齐目标楼层的列：${column.header}`);
            cells[to] = op.cells[from];
          }
          if (cells.some((cell, i) => cell !== previous[i])) projected.push({ ...op, cells });
        }
        operations.splice(0, operations.length, ...projected);
      } else if ((correction || columnSchemas.size && replacementIsolatedDataByMessageIndex.has(rootIndex!)) && replay) alignCorrectionRows_ACU(operations, afterData, replay.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { saved: false, error: `V2 写入前无法验证 provisional replay：${message}` };
    }
    if (replay?.requiresCheckpointConvergence || replay?.compatibilityRepairs?.length) {
      // F2：Tier-1 宽容回放结果不是严格可写历史，也没有可收敛的 temporary_sheet_anchor
      // 模型（provisional 收敛依赖 repairs 定位锚点数据），必须拒绝写入并交由受阻操作处的就地修复处理。
      if (replay?.baseKind === 'compat_tolerant_replay') {
        return { saved: false, error: buildCompatReadonlyWriteRejectionMessage_ACU('V2 写入前', replay) };
      }
      if (!replay || !replay.compatibilityRepairs?.length
        || hasStructuralReplayCompatibilityRepairs_ACU(replay.compatibilityRepairs)) {
        return { saved: false, error: 'V2 写入前检测到结构性 replay repair，不能自动收敛或继续写入。' };
      }
      provisionalConvergenceReplay = replay;
    }
  }
  if (!manualRefillProgressIsValidForIntroductionHistory_ACU(options.manualRefillProgress)) {
    return { saved: false, error: 'V2 manualRefillProgress 格式无效，已拒绝写入。' };
  }
  if (options.manualRefillSessionV1 !== undefined && options.manualRefillSessionV1 !== null
    && !isValidManualRefillSessionStateV1_ACU(options.manualRefillSessionV1)) {
    return { saved: false, error: 'V2 manualRefillSessionV1 格式无效，已拒绝写入。' };
  }
  if (isProgressOnly && !hasExistingCheckpoint) {
    return {
      saved: false,
      error: 'V2 manualRefillProgress-only write requires an existing full checkpoint anchor.',
    };
  }
  // `hasExistingV2Frame` only proves that a V2 envelope exists; it does not
  // establish which later write is entitled to choose the one global replay
  // anchor. In particular, a historical catch-up bucket can otherwise turn an
  // earlier empty V2 frame into a migration-labelled checkpoint at whichever
  // bucket happens to commit first.
  //
  // Import keeps its established data_replace bootstrap path. A genuine
  // legacy-to-V2 migration never reaches this function: it writes a checkpoint
  // together with migrationProvenance in storage-v2-migration.ts.
  const isDemotedTemplateShell = isDemotedTemplateOnlyEmptyShellChatV2_ACU(chat, isolationKey, {
    enabled: Boolean(settings_ACU?.dataIsolationEnabled),
    code: String(settings_ACU?.dataIsolationCode || ''),
  });
  const usesImplicitMigrationCheckpoint = !hasCheckpointAnywhere
    && !temporaryBaselineUpgrade
    && options.checkpointReason === undefined
    && options.source !== 'import'
    && hasExistingV2Frame
    && !isDemotedTemplateShell;
  if (usesImplicitMigrationCheckpoint) {
    return { saved: false, error: 'V2 storage contains frames but no full checkpoint anchor; refusing to create an implicit migration checkpoint at the current write target. Retry from manual catch-up or template switch to run in-place recovery, or export raw data frames backup first.' };
  }
  const initialCheckpointReason: TableCheckpointV2_ACU['reason'] = temporaryBaselineUpgrade
    ? 'integrity_repair'
    : (options.checkpointReason || (hasExistingV2Frame && !isDemotedTemplateShell ? 'migration' : 'init'));
  // 同一隔离键下同一时刻只能存在一个 full checkpoint。
  //
  // 只要整个聊天已经有 full checkpoint，本次写入就只能追加增量，
  // 即使目标楼层在那个 checkpoint 之前也一样。回放只认最后一个 full checkpoint，
  // 多出来的基线会让它之前的所有增量失效（表现为「只有最后一层有数据」）。
  //
  // 这条对所有 source 一致：导入只可能带来「现有没有的表」，
  // 同一张表的差异只是列，新增列按空处理，不需要另立基线。
  const importDataReplaceBootstrap = isImportDataReplaceBootstrap_ACU(options.source, operations);
  const shouldCheckpoint = !hasCheckpointAnywhere
    && !isProgressOnly
    && (temporaryBaselineUpgrade
      || initialCheckpointReason === 'init'
      || initialCheckpointReason === 'migration'
      || initialCheckpointReason === 'import');
  if (shouldCheckpoint && operations.length > 0 && !temporaryBaselineUpgrade && !importDataReplaceBootstrap) {
    return { saved: false, error: 'V2 初始 full checkpoint 不接受 operations；请仅提交 afterData 快照。' };
  }

  const targetExistingTagData = cloneIsolatedData_ACU(target.message)?.[isolationKey];
  const targetExistingFrame = isV2TagData_ACU(targetExistingTagData)
    ? deepClone_ACU(targetExistingTagData.storageFrame)
    : null;
  const isolatedData = replacementIsolatedDataByMessageIndex.get(target.index)
    ?? cloneIsolatedData_ACU(target.message) as Record<string, any>;
  const frame = getOrInitV2Frame_ACU(isolatedData, isolationKey, target.index);
  const currentWriteSet = options.writeSet ?? options.transactionContext?.writeSet;
  const revisionWriteSet = options.revisionWriteSet;
  const requestedBaseRevision = options.baseRevision !== undefined
    ? options.baseRevision
    : options.transactionContext?.baseRevision;

  if (operations.length === 0 && !hasMetadataOnlyFillEvent && !hasProgress && options.source !== 'import' && hasExistingCheckpoint) {
    return { saved: false, error: `V2 operation log requires explicit operations for source=${options.source}; snapshot diff fallback is not allowed.` };
  }

  if (options.forceCheckpoint && !shouldCheckpoint) {
    logWarn_ACU(`[V2 Persist] 单一保留边界 checkpoint 策略已忽略非初次 forceCheckpoint：reason=${options.checkpointReason || 'unspecified'}, source=${options.source}`);
  }

  // 跳层时正常填表可能写在加列楼之前。消费实际提交表的自动资格，
  // 补列则只合并本次准入的列，进度随候选帧一起保存或回滚。
  for (const key of progressKeys) {
    const updates = options.newColumnProgress?.[key];
    const latest = latestColumns.get(key);
    if (!updates && !latest?.some(column => column.autoPending)) continue;
    const columns = latest ? latest.map(column => updates
      ? updates.find(update => update.header === column.header) ?? column
      : { ...column, autoPending: false }) : updates!;
    (frame.newColumnProgress ??= {})[key] = deepClone_ACU(columns);
  }
  if (options.manualRefillProgress) {
    frame.manualRefillProgress = deepClone_ACU(options.manualRefillProgress);
  }
  if (options.manualRefillSessionV1 !== undefined) {
    const tagData = isolatedData[isolationKey];
    if (tagData && typeof tagData === 'object' && !Array.isArray(tagData)) {
      const session = options.manualRefillSessionV1;
      const last = session?.rangeIndices[session.rangeIndices.length - 1];
      if (!session || (correction && last === requested.index
        && session.targetSheetKeys.every(key => session.perSheetProgress[key]?.lastCommittedMessageIndex === last))) {
        delete tagData.manualRefillSessionV1;
      } else {
        tagData.manualRefillSessionV1 = deepClone_ACU(options.manualRefillSessionV1);
      }
    }
  }
  const shouldAppendLogEntry = operations.length > 0 || hasMetadataOnlyFillEvent;
  const now = Date.now();
  let entry: TableMutationLogEntryV2_ACU | undefined;

  // 临时补锚收敛：把 replay 期间的 compatibility 锚点固化为根帧 per-sheet checkpoint。
  // 锚点只依赖当前模板（未持久化），所以必须在写入前用同一候选提交里 *写入前* 的
  // replay state 固化它；afterData 会捕获本次操作并二次追加。
  //
  // 不变量：同一隔离键同一时刻只有一个 full checkpoint。既有 full 是回放根，
  // 这里只能往 latestFullCheckpoint.index 那层写 per-sheet 锚点（untimed），
  // 绝不写第二个 full —— 否则回放根被抢占，旧根之前的全部增量失效。
  if (provisionalConvergenceReplay) {
    const invariantViolation = assertSingleActiveFullCheckpointV2_ACU(
      chat,
      isolationKey,
      'persistTableMutationLogV2:single_target_convergence',
    );
    if (invariantViolation) return { saved: false, error: invariantViolation };
    if (!latestFullCheckpoint) {
      return { saved: false, error: 'V2 临时补锚收敛缺少既有 full checkpoint 根，已拒绝。' };
    }
    const anchorData = resolveConvergenceAnchorSheetData_ACU(
      chat,
      isolationKey,
      provisionalConvergenceReplay.compatibilityRepairs || [],
    );
    if (anchorData.error) {
      return { saved: false, error: anchorData.error };
    }
    const recoveryBackup: TableV2RecoveryBackup_ACU = {
      version: 1,
      createdAt: now,
      recoveryKind: 'temporary_sheet_anchor_convergence',
      sourceMessageIndex: target.index,
      storageFrame: targetExistingFrame || frame,
    };
    const tagData = isolatedData[isolationKey];
    if (tagData && typeof tagData === 'object' && !Array.isArray(tagData)) {
      (tagData as Record<string, any>).recoveryBackup = recoveryBackup;
    }

    if (latestFullCheckpoint.index !== target.index) {
      // 既有 full 在更早楼层：锚点必须落在那层（回放根），而不是当前目标层。
      const rootIsolatedData = cloneIsolatedData_ACU(latestFullCheckpoint.message) as Record<string, any>;
      const rootFrame = getOrInitV2Frame_ACU(rootIsolatedData, isolationKey, latestFullCheckpoint.index);
      const rootWrite = writeSheetAnchorCheckpointsToFrame_ACU(
        rootFrame,
        anchorData.bySheetKey,
        now,
        undefined, // 根帧锚点不接续任何 revision；untimed 在 state 初始化后立即生效
        { messageIndex: latestFullCheckpoint.index, aiFloor: countAiFloor_ACU(chat, latestFullCheckpoint.index), isolationKey },
      );
      if (rootWrite.ok === false) {
        return { saved: false, error: rootWrite.error };
      }
      replacementIsolatedDataByMessageIndex.set(latestFullCheckpoint.index, rootIsolatedData);
    } else {
      // 既有 full 就在当前目标层：直接在本次候选帧上写锚点。
      const write = writeSheetAnchorCheckpointsToFrame_ACU(
        frame,
        anchorData.bySheetKey,
        now,
        requestedBaseRevision,
        { messageIndex: target.index, aiFloor, isolationKey },
      );
      if (write.ok === false) {
        return { saved: false, error: write.error };
      }
    }
  }


  if (shouldCheckpoint) {
    const checkpointRevision = createTableCheckpointRevisionV2_ACU();
    const checkpointEvent = {
      // 导入只建立独立调度基线，不伪造实际填表完成事件。
      filledSheetKeys: importDataReplaceBootstrap ? [] : filledSheetKeys,
      changedSheetKeys: effectiveChangedSheetKeys,
      groupKeys: importDataReplaceBootstrap ? [] : (options.groupKeys || []),
      requestId: options.requestId,
      batchId: options.batchId,
      error: options.error,
    };
    const scheduleSummary = sanitizeScheduleSummaryMapV2_ACU(
      collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: target.index }),
    );
    if (importDataReplaceBootstrap && operations.some(operation => operation.kind === 'data_replace' && operation.reason === 'checkpoint_fallback')) {
      for (const sheetKey of Object.keys(afterData).filter(key => key.startsWith('sheet_'))) {
        scheduleSummary[sheetKey] = { ...scheduleSummary[sheetKey], lastImportBaselineAiFloor: aiFloor };
        // 真实导入接管同键表，追平不能再按旧加入层从首楼补齐。
        delete scheduleSummary[sheetKey].introductionFloor;
      }
    }
    const checkpointResult = buildCanonicalFullCheckpoint_ACU({
      createdAt: now,
      reason: initialCheckpointReason,
      data: afterData,
      scheduleSummary,
      event: checkpointEvent,
      context: { messageIndex: target.index, aiFloor, isolationKey },
    });
    if (!checkpointResult.checkpoint) {
      return { saved: false, error: checkpointResult.error };
    }
    frame.checkpoint = checkpointResult.checkpoint;
    materialCheckpointAnchor = target.index;
    frame.headRevision = checkpointRevision;
    frame.logEntries = [];
    delete frame.perSheetCheckpoints;
    delete frame.sheetTimelineEvents;
    if (temporaryBaselineUpgrade && targetExistingFrame) {
      const recoveryBackup: TableV2RecoveryBackup_ACU = {
        version: 1,
        createdAt: now,
        recoveryKind: 'temporary_template_baseline_upgrade',
        sourceMessageIndex: target.index,
        storageFrame: targetExistingFrame,
      };
      const tagData = isolatedData[isolationKey];
      if (tagData && typeof tagData === 'object' && !Array.isArray(tagData)) {
        tagData.recoveryBackup = recoveryBackup;
      }
    }
    logDebug_ACU(`[V2 Persist] 写入 full checkpoint: messageIndex=${target.index}, revision=${checkpointRevision}, sheets=${Object.keys(afterData).filter(k => k.startsWith('sheet_')).length}`);
    if (importDataReplaceBootstrap) {
      const parentRevision = resolveMutationParentRevision_ACU(frame, preWriteChat, isolationKey);
      entry = appendMutationLogEntry_ACU(frame, {
        seq: 1,
        createdAt: now,
        source: options.source,
        targetMessageIndex: target.index,
        aiFloor,
        filledSheetKeys: [],
        changedSheetKeys: effectiveChangedSheetKeys,
        groupKeys: [],
        requestId: options.requestId,
        batchId: options.batchId,
        error: options.error,
        operations,
        baseRevision: requestedBaseRevision ?? parentRevision,
        parentRevision,
        writeSet: currentWriteSet,
      });
      logDebug_ACU(`[V2 Persist] 初始 import checkpoint 追加 data_replace log: messageIndex=${target.index}, seq=${entry.seq}, revision=${entry.commitRevision}`);
    }
  } else if (shouldAppendLogEntry) {
    // 目标表必须在追加 operation 前的 active replay state 中真实存在。仅仅曾在历史
    // checkpoint 出现过不够：sheet_hide / data_replace 都可能已将它移出 active state；
    // compatibility temporary anchor 也不是可供新写入依赖的持久化锚点。
    const operationSheetKeys = [...new Set(
      operations
        .map(operation => (operation as any)?.sheetKey)
        .filter((sheetKey: unknown): sheetKey is string => typeof sheetKey === 'string' && sheetKey.startsWith('sheet_')),
    )];
    if (operationSheetKeys.length > 0) {
      let replayBeforeAppend;
      try {
        replayBeforeAppend = await loadTableStateFromFramesV2Detailed_ACU(preWriteChat, isolationKey, {
          maxMessageIndex: target.index,
          updateRuntimeState: false,
          yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
          ...(boundaryReplayEvidence ? { replayEvidence: boundaryReplayEvidence } : {}),
          ...(options.performanceRunId ? { performanceRunId: options.performanceRunId } : {}),
          ...(options.performanceParentSpanId
            ? { performanceParentSpanId: options.performanceParentSpanId }
            : {}),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { saved: false, error: `V2 无法确认 operation 执行前的 active sheet state，已拒绝写入：${message}` };
      }
      // 已在当前候选 frame 写入 full checkpoint 的 provisional replay 不再是
      // "compatibility-only"：再追加 header shard 会制造冗余 timeline，且让本次
      // operation 对不必要的第二个锚点产生依赖。
      const compatibilityOnlySheetKeys = provisionalConvergenceReplay
        ? new Set<string>()
        : new Set((replayBeforeAppend?.compatibilityRepairs || []).map(repair => repair.sheetKey));
      {
        const missingSheetKeys = operationSheetKeys.filter(
          sheetKey => Boolean((afterData as any)[sheetKey])
            && (!Object.prototype.hasOwnProperty.call(replayBeforeAppend?.data || {}, sheetKey)
              || compatibilityOnlySheetKeys.has(sheetKey)),
        );
        // 同名不同 key 的新表在这里以锚点进入历史是模板演进的正常结果：严格回放会在
        // 锚点应用时按名把旧 key 的数据并入（storage-frame-v2-replay.ts
        // mergeSameNameSheetIdentitiesForReplay_ACU），因此不在写入口拒绝。
        const introduced: TableSheetCheckpointV2_ACU[] = [];
        // 重填早于「A 改名 B、新建 A」时，未来楼层保留着该批的空引入和改名。
        // 给新 A 补锚前同时带上这次改名的表头，否则旧 A 会接管新 A 的首批写入。
        // 只复制结构，不前移 B 的行、填写记录或其它批次；旧楼层的事件原样保留。
        // 追平新表在改名楼以前首次落盘：同键原表只让出旧名，不能把它的旧行并进新表。
        if (catchUp && missingSheetKeys.length && replayBeforeAppend) {
          const names = new Set(missingSheetKeys.map(key => canonicalizeDisplayName_ACU((afterData[key] as Sheet_ACU).name)));
          for (const [key, value] of Object.entries(replayBeforeAppend.data)) {
            if (!key.startsWith('sheet_')) continue;
            const previous = value as Sheet_ACU;
            const current = renamed.get(key);
            if (!current || !names.has(canonicalizeDisplayName_ACU(previous.name))
              || canonicalizeDisplayName_ACU(previous.name) === canonicalizeDisplayName_ACU(current)) continue;
            introduced.push({
              kind: 'sheet_full', reason: 'schema_change', createdAt: now, sheetKey: key,
              data: deepClone_ACU({ ...previous, name: current, content: [previous.content[0]] }),
              timeline: { kind: 'sheet_rebase', activateAtMessageIndex: target.index, afterSeq: getValidatedFrameTimelineBaseSeq_ACU(frame) },
            });
          }
        }
        const refill = options.manualRefillSessionV1;
        if (refill && missingSheetKeys.length) {
          for (const index of refill.rangeIndices) {
            if (index <= target.index) continue;
            const later = readIsolatedTagData_ACU(chat[index], isolationKey)?.storageFrame;
            const events = later?.sheetTimelineEvents;
            if (!Array.isArray(events)) continue;
            for (const { checkpoint: incoming } of events) {
              if (!incoming?.commitBatchId || incoming.timeline?.kind !== 'sheet_introduction'
                || !missingSheetKeys.includes(incoming.sheetKey) || incoming.data?.content?.length !== 1) continue;
              for (const { checkpoint: peer } of events) {
                if (peer?.commitBatchId !== incoming.commitBatchId || peer.timeline?.kind !== 'sheet_rebase') continue;
                const previous = replayBeforeAppend?.data[peer.sheetKey] as Sheet_ACU | undefined;
                if (!previous || canonicalizeDisplayName_ACU(previous.name) !== canonicalizeDisplayName_ACU(incoming.data.name)
                  || canonicalizeDisplayName_ACU(previous.name) === canonicalizeDisplayName_ACU(peer.data.name)) continue;
                introduced.push({
                  kind: 'sheet_full', reason: 'schema_change', createdAt: now, sheetKey: peer.sheetKey,
                  data: deepClone_ACU({ ...peer.data, content: [peer.data.content[0]] }),
                  timeline: { kind: 'sheet_rebase', activateAtMessageIndex: target.index, afterSeq: getValidatedFrameTimelineBaseSeq_ACU(frame) },
                });
              }
            }
          }
        }
        const refillBatch = introduced.length ? generateCommitBatchId_ACU() : undefined;
        for (const cp of introduced) cp.commitBatchId = refillBatch;
        for (const sheetKey of missingSheetKeys) {
          // 锚点只提供表结构，必须裁成 header-only：
          // 本次增量会自行写入数据行，若锚点带上同样的行，回放时会主键冲突
          // （UNIQUE constraint failed）。
          const anchorSheet = deepClone_ACU((afterData as any)[sheetKey]) as Sheet_ACU;
          if (Array.isArray(anchorSheet?.content) && anchorSheet.content.length > 0) {
            anchorSheet.content = [deepClone_ACU(anchorSheet.content[0])];
          }
          const sheetCheckpointResult = buildCanonicalSheetCheckpoint_ACU({
            createdAt: now,
            reason: 'schema_change',
            sheetKey,
            data: anchorSheet,
            event: { filledSheetKeys: [], changedSheetKeys: [sheetKey], groupKeys: [] },
            baseRevision: requestedBaseRevision,
            context: { messageIndex: target.index, aiFloor, isolationKey },
          });
          if (!sheetCheckpointResult.checkpoint) {
            return { saved: false, error: sheetCheckpointResult.error };
          }
          const aggregatedHistory = collectAggregatedHistorySheets_ACU(chat, isolationKey, target.index);
          const relatedKeys = collectLogicalHistorySheetKeys_ACU(chat, isolationKey, target.index, sheetKey, anchorSheet, aggregatedHistory);
          const targetPhysicalNames = collectTargetPhysicalTableNames_ACU(sheetKey, relatedKeys, anchorSheet, aggregatedHistory);
          const historyEvidence = introductionHistoryEvidence_ACU(chat, isolationKey, target.index, sheetKey, relatedKeys, targetPhysicalNames);
          if (historyEvidence.status === 'indeterminate') {
            const historyBlock = buildV2HistoryBlockDetail_ACU(chat, {
              code: 'history_indeterminate',
              sheetKey,
              sheetName: resolveSheetDisplayNameForError_ACU(sheetKey, anchorSheet),
              messageIndex: historyEvidence.messageIndex,
              artifactKind: historyEvidence.artifactKind,
              indeterminateScope: historyEvidence.indeterminateScope,
              reason: historyEvidence.reason || '历史记录无法验证',
            });
            return {
              saved: false,
              error: formatV2HistoryBlockErrorMessage_ACU(historyBlock, 'V2 sheet introduction history is indeterminate'),
              historyBlock,
            };
          }
          // 本路径两条分支写的是同一个 header-only 锚点，replay 对
          // introduction / rebase / reveal 的数据应用完全一致
          // （storage-frame-v2-replay.ts:837-843），可见性判定也只区分 hide
          // （同文件 209 行）。因此这里的 kind 只是生命周期标注：
          // may_exist（仅有归属未知的全局 artifact）按"可能存在过"取 reveal，
          // 既不阻断写入，也不宣称该表是全新表。
          const timelineKind = !introductions.has(sheetKey)
            && (historyEvidence.status === 'present' || historyEvidence.status === 'may_exist')
            ? 'sheet_reveal' as const
            : 'sheet_introduction' as const;
          // 引入锚点已提供结构。若该表的首个操作就是整表替换，只记初始行，
          // 避免回放时清除后来补到加入层之前的行。同批后续替换仍按整表覆盖。
          if (timelineKind === 'sheet_introduction') {
            // 本次引入已带上最终表头；与补列 rebase 同样登记前移列，不推进补填进度。
            if (catchUp && introductions.has(sheetKey)) {
              const added = latestColumns.get(sheetKey)?.filter(column => column.addedAiFloor > aiFloor
                && anchorSheet.content[0].includes(column.header));
              if (added?.length) (frame.newColumnProgress ??= {})[sheetKey] = deepClone_ACU(added);
            }
            const index = operations.findIndex(op => 'sheetKey' in op && op.sheetKey === sheetKey);
            const initial = operations[index];
            if (initial?.kind === 'sheet_replace') {
              const rows = initial.sheet.content.slice(1).map(cells => ({
                kind: 'row_upsert' as const, sheetKey, rowId: String(cells[0]), cells,
              }));
              operations.splice(index, 1, ...rows);
            }
          }
          // timeline 决定回放时该表在本楼何时进入 state：必须早于本次追加的增量，且不得早于同楼已有事件。
          introduced.push({
            ...sheetCheckpointResult.checkpoint,
            ...(correction ? { scheduleSummary: { lastFilledAiFloor: aiFloor } } : {}),
            ...(refillBatch ? { commitBatchId: refillBatch } : {}),
            timeline: {
              kind: timelineKind,
              activateAtMessageIndex: target.index,
              afterSeq: getValidatedFrameTimelineBaseSeq_ACU(frame),
            },
          });
        }
        if (introduced.length > 0) {
          appendFrameSheetTimelineEvents_ACU(frame, introduced);
          logDebug_ACU(`[V2 Persist] 为本楼缺失的目标表补写 per-sheet checkpoint：${introduced.map(c => c.sheetKey).join('、')}（messageIndex=${target.index}）。`);
          // 兜底保护：首次引入的新表其 per-sheet 锚点被裁为 header-only；若本次针对该表的
          // operations 仅由行级增量（row_upsert/row_delete）构成（例如基于内存模板种子行做的
          // 差分），且未能覆盖 afterData 中的全部行，则仅将该新表升级为 sheet_replace，
          // 确保种子行与所有数据行在严格回放中零丢失。
          for (const sheetKey of missingSheetKeys) {
            const afterSheet = (afterData as any)[sheetKey] as Sheet_ACU | undefined;
            if (!afterSheet || !Array.isArray(afterSheet.content) || afterSheet.content.length <= 1) continue;
            const sheetOps = operations.filter(op => (op as any)?.sheetKey === sheetKey);
            if (sheetOps.length === 0) continue;
            const onlyRowLevelOps = sheetOps.every(op => op.kind === 'row_upsert' || op.kind === 'row_delete');
            if (!onlyRowLevelOps) continue;
            const coveredRowIds = new Set<string>();
            for (const op of sheetOps) {
              if (op.kind === 'row_upsert') coveredRowIds.add(String(op.rowId ?? '').trim());
              else if (op.kind === 'row_delete') coveredRowIds.delete(String(op.rowId ?? '').trim());
            }
            const missingRows = afterSheet.content.slice(1).some(row => {
              const rowId = Array.isArray(row) ? String(row[0] ?? '').trim() : '';
              return !rowId || !coveredRowIds.has(rowId);
            });
            if (missingRows) {
              const filtered = operations.filter(op => (op as any)?.sheetKey !== sheetKey);
              filtered.push({
                kind: 'sheet_replace',
                sheetKey,
                sheet: deepClone_ACU(afterSheet),
                reason: 'system',
              });
              operations.splice(0, operations.length, ...filtered);
              logDebug_ACU(`[V2 Persist] 新引入表 ${sheetKey} 含未覆盖的初始行，已自动回退为 sheet_replace 保底。`);
            }
          }
        }
      }
    }
    const nextSeq = getFrameMutationBaseSeq_ACU(frame, preWriteChat, isolationKey, target.index, isolatedData[isolationKey]) + 1;
    const parentRevision = resolveMutationParentRevision_ACU(frame, preWriteChat, isolationKey, options.parentRevision);
    entry = appendMutationLogEntry_ACU(frame, {
      seq: nextSeq,
      createdAt: now,
      source: options.source,
      targetMessageIndex: target.index,
      ownerMessageIndex,
      aiFloor,
      filledSheetKeys,
      changedSheetKeys: effectiveChangedSheetKeys,
      groupKeys: options.groupKeys || [],
      requestId: options.requestId,
      batchId: options.batchId,
      error: options.error,
      operations,
      baseRevision: requestedBaseRevision ?? parentRevision,
      parentRevision,
      writeSet: currentWriteSet,
    });
    logDebug_ACU(`[V2 Persist] 追加 operation log entry: messageIndex=${target.index}, seq=${entry.seq}, revision=${entry.commitRevision}, operations=${operations.length}`);
  }

  if (!shouldAppendLogEntry && !shouldCheckpoint && options.manualRefillProgress) {
    logDebug_ACU(`[V2 Persist] 仅更新 manualRefillProgress，不追加 mutation entry: messageIndex=${target.index}`);
  }

  replacementIsolatedDataByMessageIndex.set(target.index, isolatedData);
  // 追平与重填共用同一批末前沿；覆盖后不能再从较早帧复活旧会话。
  if (sessions.size) {
    const active = [...sessions.values()].sort((a,b) => b.updatedAt - a.updatedAt)[0];
    const end = active.rangeIndices[active.rangeIndices.length - 1];
    const covered = active.targetSheetKeys.filter(key => filledSheetKeys.includes(key)
      && requested.index > (active.perSheetProgress[key]?.lastCommittedMessageIndex ?? -1));
    if (covered.length) {
      const next = deepClone_ACU(active);
      next.updatedAt = Date.now();
      for (const key of covered) next.perSheetProgress[key] = {
        lastCommittedMessageIndex: Math.min(end, requested.index), updatedAt: next.updatedAt,
        committedBatchCount: (active.perSheetProgress[key]?.committedBatchCount ?? 0) + 1,
      };
      if (next.targetSheetKeys.every(key => next.perSheetProgress[key]?.lastCommittedMessageIndex === end)) {
        for (const [index, session] of sessions) {
          if (session.runId !== active.runId) continue;
          const slot = replacementIsolatedDataByMessageIndex.get(index) ?? cloneIsolatedData_ACU(chat[index]);
          delete slot[isolationKey].manualRefillSessionV1;
          replacementIsolatedDataByMessageIndex.set(index, slot);
        }
      } else isolatedData[isolationKey].manualRefillSessionV1 = next;
    }
  }
  const start = options.transactionContext?.batchStartMessageIndex ?? requested.index;
  const reachedRoot = fill && (!isProgressOnly || options.newColumnProgress) && rootIndex !== undefined
    && start <= rootIndex && rootIndex <= requested.index;
  const rootSlot = reachedRoot ? replacementIsolatedDataByMessageIndex.get(rootIndex!) ?? cloneIsolatedData_ACU(chat[rootIndex!]) : undefined;
  const rootFrame = rootSlot?.[isolationKey]?.storageFrame as TableStorageFrameV2_ACU | undefined;
  const mergeCorrections = rootFrame?.checkpoint && (rootFrame.logEntries.some(log => log.ownerMessageIndex !== undefined)
    || rootFrame.sheetTimelineEvents?.some(({ checkpoint: cp }) => !cp.commitBatchId && cp.timeline?.kind === 'sheet_rebase'
      && cp.reason === 'schema_change' && rootFrame.newColumnProgress?.[cp.sheetKey]?.some(column => cp.data.content[0].includes(column.header))));
  if (temporaryBaselineUpgrade || provisionalConvergenceReplay) {
    const candidateChat = buildCandidateChatWithIsolatedDataOverrides_ACU(chat, replacementIsolatedDataByMessageIndex);
    const candidateValidationError = temporaryBaselineUpgrade
      ? await validateTemporaryBaselineUpgradeCandidate_ACU(
        candidateChat,
        isolationKey,
        target.index,
        afterData,
      )
      : await validateProvisionalConvergenceCandidate_ACU(
        candidateChat,
        isolationKey,
        target.index,
      );
    if (candidateValidationError) {
      return { saved: false, error: candidateValidationError };
    }
    options.transactionContext?.assertFresh?.('persistTableMutationLogV2:before_boundary_checkpoint_save');
  } else if (mergeCorrections || (!shouldCheckpoint && entry && operations.length > 0)) {
    // 写时严格探针：普通增量追加后，候选历史在目标楼层边界必须严格可回放。
    // 追平 / 早期楼层写入的 operations 由 live 基底生成，回放却叠加在 ≤ 目标楼层的
    // 历史上；两者不一致的 entry 一旦落盘，整个聊天历史只能走兼容宽容回放，之后
    // 所有写路径都会被门闸拒绝——必须在这里拦住。
    const candidateChat = buildCandidateChatWithIsolatedDataOverrides_ACU(chat, replacementIsolatedDataByMessageIndex);
    const validated = await validateAppendedOperationsReplayCandidate_ACU(
      candidateChat,
      isolationKey,
      target.index,
      entry ? [{ messageIndex: target.index, seq: entry.seq }] : [],
      'V2 写入时',
    );
    if (typeof validated === 'string') return { saved: false, error: validated };
    // 严格试放已包含新引入表及同楼旧日志，直接吸收这一层，不能再执行两遍。
    if (mergeCorrections && rootFrame && rootSlot && rootIndex !== undefined) {
      // 跨根批的行仍归批末，合并只吸收存档帧自身，不能将批末行提前写入。
      const data = target.index === rootIndex ? validated : (await loadTableStateFromFramesV2Detailed_ACU(candidateChat, isolationKey, {
        maxMessageIndex: rootIndex, updateRuntimeState: false, compatibilityMode: 'disabled', backgroundFixation: 'skip',
      }))?.data;
      if (!data) return { saved: false, error: '无法回放存档层，未合并更正记录。' };
      const ref = { frame: rootFrame, messageIndex: rootIndex, aiFloor: aiFloor - chat.slice(rootIndex + 1, requested.index + 1).filter(m => m && !m.is_user).length };
      const scheduleSummary = collectReplayRootSchedule_ACU(preWriteChat, isolationKey, {
        frameRefs: [ref], checkpointRef: ref, rootMessageIndex: rootIndex, transitionRef: null,
      });
      rootFrame.checkpoint = { ...rootFrame.checkpoint!, data, scheduleSummary };
      delete rootFrame.checkpoint.event;
      rootFrame.logEntries = [];
      // 已生效的快照不能覆盖合并后的行；隐藏表仍须保留恢复数据。
      const hidden = getFrameSheetCheckpointRecords_ACU(rootFrame).map(record => record.checkpoint)
        .filter(cp => cp.timeline?.kind === 'sheet_hide' && !data[cp.sheetKey]);
      delete rootFrame.perSheetCheckpoints;
      delete rootFrame.sheetTimelineEvents;
      appendFrameSheetTimelineEvents_ACU(rootFrame, hidden);
      replacementIsolatedDataByMessageIndex.set(rootIndex, rootSlot);
    }
    options.transactionContext?.assertFresh?.('persistTableMutationLogV2:before_appended_operations_save');
  }
  {
    const persistCandidateChat = buildCandidateChatWithIsolatedDataOverrides_ACU(chat, replacementIsolatedDataByMessageIndex);
    const mirrorViolation = assertSummaryVectorMirrorFrameInvariantsV2_ACU(
      persistCandidateChat,
      isolationKey,
      'persistTableMutationLogV2',
    );
    if (mirrorViolation) return { saved: false, error: mirrorViolation };
  }
  // 所有异步候选校验结束后，在第一笔聊天帧变更之前复核请求与目标。
  assertTableFillRequestCurrent_ACU(options, requested.index);
  if (!options.chatView && (getChatArray_ACU() !== chat || getActiveChatStorageIdentity_ACU(chat) !== preparationChatIdentity)) {
    throw new Error('目标聊天已切换，已拒绝旧的表格保存。');
  }
  options.transactionContext?.assertFresh?.('persistTableMutationLogV2:after_replay');
  // 插件可重建同楼层的消息对象；数据与身份字段统一写到该楼层当前对象。
  target.message = chat[target.index];
  if (options.chatView) {
    for (const [index, nextIsolatedData] of replacementIsolatedDataByMessageIndex) {
      chat[index].TavernDB_ACU_IsolatedData = nextIsolatedData;
    }
    options.chatView.onFramesPersisted?.(options.targetMessageIndex, [...replacementIsolatedDataByMessageIndex.keys()]);
    return { saved: true, messageIndex: target.index, entry };
  }
  const commitChatIdentity = getActiveChatStorageIdentity_ACU(chat);
  const floorIdentities = chat.map((message, index) => buildChatFloorIdentity_ACU(message, index));
  const previousMessageState = [...replacementIsolatedDataByMessageIndex.keys()].map(messageIndex => {
    const message = chat[messageIndex];
    return {
      message,
      messageIndex,
      hadIsolatedData: Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_IsolatedData'),
      isolatedData: message.TavernDB_ACU_IsolatedData,
      isolatedContent: JSON.stringify(message.TavernDB_ACU_IsolatedData),
      hadIdentity: Object.prototype.hasOwnProperty.call(message, 'TavernDB_ACU_Identity'),
      identity: message.TavernDB_ACU_Identity,
    };
  });
  const swipeCandidateChat = buildCandidateChatWithIsolatedDataOverrides_ACU(chat, replacementIsolatedDataByMessageIndex);
  const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
    beforeChat: chat,
    afterChat: swipeCandidateChat,
    isolationKey,
    policy: 'sync_or_invalidate',
    source: options.source,
    swipeBody: correction ? undefined : options.swipeBody,
    mergedCheckpoint: mergeCorrections ? rootFrame?.checkpoint : undefined,
    targetIndex: target.index,
  });
  const swipePatchedIndices = new Set(swipePatches.map(patch => patch.messageIndex));
  const materialCheckpointSync = materialCheckpointAnchor === null
    ? null
    : beginMaterialCheckpointSyncTracked_ACU(chat, materialCheckpointAnchor);
  const materialChangedKeysByIndex = new Map<number, string[]>();
  if (materialCheckpointSync) {
    for (const item of materialCheckpointSync.changedFields) {
      const existingKeys = materialChangedKeysByIndex.get(item.index) || [];
      if (!existingKeys.includes(item.field)) existingKeys.push(item.field);
      materialChangedKeysByIndex.set(item.index, existingKeys);
    }
  }
  let stagedFields: Array<{ index: number; key: string; existed: boolean; content: string | undefined }> = [];
  const findReadbackConflict = (): string | null => {
    if (getChatArray_ACU() !== chat) return 'chat_ref';
    const currentChatIdentity = getActiveChatStorageIdentity_ACU(chat);
    if (currentChatIdentity !== commitChatIdentity) {
      return `chat_identity(before=${commitChatIdentity},after=${currentChatIdentity})`;
    }
    if (chat.length < floorIdentities.length) {
      return `floor_length(before=${floorIdentities.length},after=${chat.length})`;
    }
    for (let index = 0; index < floorIdentities.length; index += 1) {
      const actualIdentity = buildChatFloorIdentity_ACU(chat[index], index);
      if (actualIdentity !== floorIdentities[index]) {
        return `floor_identity(index=${index},before=${floorIdentities[index]},after=${actualIdentity})`;
      }
    }
    for (const field of stagedFields) {
      const message = chat[field.index];
      if (!message || typeof message !== 'object') {
        return `staged_field_missing_floor(index=${field.index},key=${field.key})`;
      }
      const currentValue = message[field.key];
      const currentContent = JSON.stringify(currentValue);
      if (field.content === undefined) {
        if (currentValue !== undefined) {
          return `staged_field(index=${field.index},key=${field.key},expected=absent,actual=present)`;
        }
      } else if (!Object.prototype.hasOwnProperty.call(message, field.key) || currentContent !== field.content) {
        return `staged_field(index=${field.index},key=${field.key})`;
      }
    }
    return null;
  };
  const captureStagedFields = (): typeof stagedFields => chat.flatMap((message, index) => {
    if (!message || typeof message !== 'object') return [];
    const keys: string[] = replacementIsolatedDataByMessageIndex.has(index)
      ? ['TavernDB_ACU_IsolatedData', 'TavernDB_ACU_Identity'] : [];
    if (swipePatchedIndices.has(index)) keys.push(NATIVE_SWIPE_TABLE_FIELD_ACU);
    const materialKeys = materialChangedKeysByIndex.get(index);
    if (materialKeys) keys.push(...materialKeys);
    return keys.map(key => ({ index, key, existed: Object.prototype.hasOwnProperty.call(message, key),
      content: JSON.stringify(message[key]) }));
  });
  let rollbackSwipePatches: (() => void) | null = null;
  try {
    for (const [messageIndex, nextIsolatedData] of replacementIsolatedDataByMessageIndex) {
      chat[messageIndex].TavernDB_ACU_IsolatedData = nextIsolatedData;
    }
    rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
    writeMessageIdentity_ACU(target.message, {
      enabled: settings_ACU.dataIsolationEnabled,
      code: settings_ACU.dataIsolationCode,
    });
    stagedFields = captureStagedFields();
    const generationBeforeSave = getTableReplayGeneration_ACU();
    // 临时基线升级会替换 orphan frame、清空日志并写 recoveryBackup，必须确认宿主真实落盘。
    if (options.strictSave || replacement || temporaryBaselineUpgrade || provisionalConvergenceReplay) {
      // 首个 full checkpoint 或临时基线升级是回放根，落盘后回读目标楼确认。
      await saveChatToHostStrict_ACU(shouldCheckpoint || temporaryBaselineUpgrade
        ? { verifyFields: [{ messageIndex: target.index, field: 'TavernDB_ACU_IsolatedData' }] } : {});
    } else {
      // 自动填表热路径：经合并调度器存盘（运行窗口内延迟+尾随补存，窗口外行为与直接存盘等价）。
      await saveChatToHostCoalesced_ACU();
    }
    assertTableFillRequestCurrent_ACU(options, requested.index);
    const readbackConflict = findReadbackConflict();
    if (readbackConflict) {
      throw new Error(`table mutation save readback conflict: chat, floor identity or private fields changed. (${readbackConflict})`);
    }
    // 本次保存与帧复核均通过：保存前截取的最新回放快照改记到新代次（未替换的帧仍逐帧校验）。
    absorbOwnTableSave_ACU(generationBeforeSave);
  } catch (error) {
    // 同一聊天可重建楼层对象；发生冲突时只撤销原对象上仍属于本次写入的字段，绝不按下标写新聊天。
    if (previousMessageState.some(state => JSON.stringify(state.isolatedData) !== state.isolatedContent)) throw error;
    const conflict = findReadbackConflict() !== null;
    if (!conflict) materialCheckpointSync?.rollback();
    for (const state of previousMessageState) {
      const message = conflict ? state.message : chat[state.messageIndex];
      const stillStaged = (key: string) => !conflict || stagedFields.some(field =>
        field.index === state.messageIndex && field.key === key
        && field.existed === Object.prototype.hasOwnProperty.call(message, key)
        && field.content === JSON.stringify(message[key]));
      if ((!conflict || message.TavernDB_ACU_IsolatedData === replacementIsolatedDataByMessageIndex.get(state.messageIndex))
        && stillStaged('TavernDB_ACU_IsolatedData')) {
        if (state.hadIsolatedData) message.TavernDB_ACU_IsolatedData = state.isolatedData;
        else delete message.TavernDB_ACU_IsolatedData;
      }
      if (state.messageIndex === target.index && stillStaged('TavernDB_ACU_Identity')) {
        if (state.hadIdentity) message.TavernDB_ACU_Identity = state.identity;
        else delete message.TavernDB_ACU_Identity;
      }
    }
    if (!conflict) rollbackSwipePatches?.();
    throw error;
  }
  return { saved: true, messageIndex: target.index, entry };
}

export async function persistTableMutationLogV2_ACU(
  options: PersistTableMutationV2Options_ACU,
): Promise<{ saved: boolean; messageIndex?: number; entry?: TableMutationLogEntryV2_ACU; error?: string; historyBlock?: V2HistoryBlockDetail_ACU }> {
  const performanceSpan = startRuntimePerformanceSpan_ACU('v2-persist-mutation-log', {
    runId: options.performanceRunId,
    parentSpanId: options.performanceParentSpanId,
    settings: settings_ACU,
    metrics: {
      targetMessageIndex: options.targetMessageIndex,
      operationCount: Array.isArray(options.operations) ? options.operations.length : 0,
      changedSheetCount: Array.isArray(options.candidateChangedSheetKeys) ? options.candidateChangedSheetKeys.length : 0,
      source: options.source,
      strictSave: options.strictSave === true,
      replacement: Boolean(options.replaceExistingIncremental),
    },
  });
  if (!options.transactionContext) {
    const result = { saved: false, error: 'V2 operation log write requires TableWriteTransactionContext; direct unsafe writes are not allowed.' };
    performanceSpan.end({ success: false });
    return result;
  }
  // manual catch-up provisional bridge 写入准入（t5）：
  // 存在 active bridge 时，任何 V2 写入都必须携带匹配的 runId 且目标早于原 full 边界，
  // 否则视为无关写入（自动更新/CRUD/导入/其他 run）直接阻断，不能混入 provisional 时间线。
  // 不用全局布尔：每次写入都基于 live chat 重新读取 bridge 校验。
  try {
    const chat = options.chatView?.chat ?? getChatArray_ACU();
    const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
    const bridge = readActiveProvisionalBridge_ACU(chat, isolationKey);
    if (bridge) {
      const targetIndex = options.targetMessageIndex ?? -1;
      const auth = authorizeManualCatchUpBucketWrite_ACU(
        bridge,
        options.manualCatchUpRunId,
        targetIndex,
        getActiveChatStorageIdentity_ACU(chat),
        isolationKey,
      );
      if (!auth.ok) {
        const result = { saved: false, error: `provisional bridge 写入被拒绝：${(auth as { ok: false; error: string }).error}` };
        performanceSpan.end({ success: false });
        return result;
      }
    }
  } catch (bridgeCheckError) {
    const result = { saved: false, error: `provisional bridge 准入检查失败：${bridgeCheckError instanceof Error ? bridgeCheckError.message : String(bridgeCheckError)}` };
    performanceSpan.end({ success: false });
    return result;
  }
  try {
    const hasPerformanceContext = Boolean(options.performanceRunId || options.performanceParentSpanId);
    const coreOptions = hasPerformanceContext
      ? { ...options, performanceParentSpanId: performanceSpan.id }
      : options;
    const result = options.assumeCommitLock
      ? await persistTableMutationLogV2Core_ACU(coreOptions)
      : await options.transactionContext.runCommit(() => persistTableMutationLogV2Core_ACU(coreOptions), options.revisionWriteSet);
    performanceSpan.end({ success: result.saved });
    if (!options.chatView && result.saved && result.entry) {
      scheduleSummaryVectorMirrorFlushAfterPersist_ACU({
        changedSheetKeys: result.entry.changedSheetKeys,
        writeSet: result.entry.writeSet,
        reason: `persist:${result.entry.source || 'table_entry'}`,
      });
    }
    return result;
  } catch (error) {
    performanceSpan.end({ success: false });
    throw error;
  }
}

function validateBatchOperationScope_ACU(
  targetIndex: number,
  operations: TableMutationOperationV2_ACU[],
  changedSheetKeys: string[],
): string | null {
  const changedKeys = new Set(changedSheetKeys);
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object') return `V2 batch write target ${targetIndex} has an invalid operation.`;
    if (operation.kind === 'data_replace' || operation.kind === 'sql_batch' || operation.kind === 'table_edit_dsl') {
      return `V2 batch write target ${targetIndex} contains unsupported unscoped operation: ${operation.kind}.`;
    }
    const sheetKey = typeof (operation as any).sheetKey === 'string' ? (operation as any).sheetKey.trim() : '';
    if (!sheetKey || !changedKeys.has(sheetKey)) {
      return `V2 batch write target ${targetIndex} operation scope is outside changed sheet keys.`;
    }
  }
  return null;
}

function mergeBatchTargetsByMessageIndex_ACU(
  targets: PersistTableMutationLogBatchTargetV2_ACU[],
  afterData: TableDataObject_ACU,
): Map<number, PersistTableMutationLogBatchTargetV2_ACU> | { error: string } {
  const targetByIndex = new Map<number, PersistTableMutationLogBatchTargetV2_ACU>();
  for (const target of targets) {
    const targetIndex = Number(target?.targetMessageIndex);
    if (!Number.isInteger(targetIndex)) return { error: `V2 batch write target index is invalid: ${targetIndex}.` };
    if (!Array.isArray(target.operations) || target.operations.length === 0) {
      return { error: `V2 batch write target ${targetIndex} has no operations.` };
    }
    const normalizedKeys = normalizeKeys_ACU(target.changedSheetKeys, afterData);
    if (normalizedKeys.length === 0) return { error: `V2 batch write target ${targetIndex} has no valid changed sheet keys.` };
    const scopeError = validateBatchOperationScope_ACU(targetIndex, target.operations, normalizedKeys);
    if (scopeError) return { error: scopeError };
    const existing = targetByIndex.get(targetIndex);
    if (!existing) {
      targetByIndex.set(targetIndex, {
        targetMessageIndex: targetIndex,
        operations: deepClone_ACU(target.operations),
        changedSheetKeys: normalizedKeys,
      });
      continue;
    }
    existing.operations.push(...deepClone_ACU(target.operations));
    existing.changedSheetKeys = [...new Set([...existing.changedSheetKeys, ...normalizedKeys])].sort();
  }
  return targetByIndex;
}



async function persistTableMutationLogBatchV2Core_ACU(
  options: PersistTableMutationLogBatchV2Options_ACU,
): Promise<{ saved: boolean; messageIndices?: number[]; error?: string }> {
  const chat = getChatArray_ACU();
  if (!Array.isArray(chat) || chat.length === 0) return { saved: false, error: 'chat history is empty' };
  if (!Array.isArray(options.targets) || options.targets.length === 0) return { saved: false, error: 'V2 batch write requires at least one target.' };

  const preparationChatIdentity = getActiveChatStorageIdentity_ACU(chat);
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const latestCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey);
  const latestReplayRootIndex = latestCheckpoint?.index ?? null;
  if (latestReplayRootIndex === null) return { saved: false, error: 'V2 batch write requires an existing replay checkpoint anchor.' };
  options.transactionContext?.assertFresh?.('persistTableMutationLogBatchV2:before_persist');

  const mergedTargets = mergeBatchTargetsByMessageIndex_ACU(options.targets, options.afterData);
  if ('error' in mergedTargets) return { saved: false, error: mergedTargets.error };
  const targetByIndex = mergedTargets;
  const changedSheetKeys = new Set<string>();
  for (const [targetIndex, target] of targetByIndex) {
    if (!Number.isInteger(targetIndex) || !isReplayWriteTargetAllowed_ACU(targetIndex, latestReplayRootIndex) || !chat[targetIndex] || chat[targetIndex].is_user) {
      return { saved: false, error: `V2 batch write target is invalid or precedes replay checkpoint: ${targetIndex}.` };
    }
    target.changedSheetKeys.forEach(sheetKey => changedSheetKeys.add(sheetKey));
  }

  const convergenceTargetIndex = Math.min(...targetByIndex.keys());
  let provisionalConvergenceReplay: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> | null = null;
  try {
    const replay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, {
      maxMessageIndex: convergenceTargetIndex,
      updateRuntimeState: false,
      yieldBudgetMs: PERSIST_REPLAY_YIELD_BUDGET_MS_ACU,
    });
    if (replay?.requiresCheckpointConvergence || replay?.compatibilityRepairs?.length) {
      // F2：同单写入门——宽容回放结果不是严格可写历史，直接拒绝 batch 写入。
      if (replay?.baseKind === 'compat_tolerant_replay') {
        return { saved: false, error: buildCompatReadonlyWriteRejectionMessage_ACU('V2 batch 写入前', replay) };
      }
      if (!replay?.compatibilityRepairs?.length
        || hasStructuralReplayCompatibilityRepairs_ACU(replay.compatibilityRepairs)) {
        return { saved: false, error: 'V2 batch 写入前检测到结构性 replay repair，不能自动收敛或继续写入。' };
      }
      provisionalConvergenceReplay = replay;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { saved: false, error: `V2 batch 写入前无法验证 provisional replay：${message}` };
  }

  const candidateChat = deepClone_ACU(chat);
  const appendedEntries: Array<{ messageIndex: number; seq: number }> = [];
  for (const [targetIndex, target] of targetByIndex) {
    const message = candidateChat[targetIndex];
    let isolatedData = cloneIsolatedData_ACU(message) as Record<string, any>;
    let tagData = isolatedData[isolationKey];
    if (!isV2TagData_ACU(tagData)) return { saved: false, error: `V2 batch write target ${targetIndex} has no V2 storage frame.` };
    let frame = tagData.storageFrame as TableStorageFrameV2_ACU;
    if (provisionalConvergenceReplay && targetIndex === convergenceTargetIndex) {
      const invariantViolation = assertSingleActiveFullCheckpointV2_ACU(
        chat,
        isolationKey,
        'persistTableMutationLogBatchV2:convergence',
      );
      if (invariantViolation) return { saved: false, error: invariantViolation };
      // 同一隔离键同一时刻只有一个 full checkpoint：convergence 只允许在既有 full
      // 根帧（latestCheckpoint.index）写 per-sheet 锚点，绝不写第二个 full。
      const anchorData = resolveConvergenceAnchorSheetData_ACU(
        chat,
        isolationKey,
        provisionalConvergenceReplay.compatibilityRepairs || [],
      );
      if (anchorData.error) {
        return { saved: false, error: anchorData.error };
      }
      const rootMessage = candidateChat[latestCheckpoint.index];
      if (!rootMessage) {
        return { saved: false, error: `V2 batch 收敛缺少既有 full checkpoint 根消息（index=${latestCheckpoint.index}），已拒绝。` };
      }
      const rootIsolatedData = cloneIsolatedData_ACU(rootMessage) as Record<string, any>;
      const rootFrame = getOrInitV2Frame_ACU(rootIsolatedData, isolationKey, latestCheckpoint.index);
      const rootWrite = writeSheetAnchorCheckpointsToFrame_ACU(
        rootFrame,
        anchorData.bySheetKey,
        Date.now(),
        undefined,
        { messageIndex: latestCheckpoint.index, aiFloor: countAiFloor_ACU(candidateChat, latestCheckpoint.index), isolationKey },
      );
      if (rootWrite.ok === false) {
        return { saved: false, error: rootWrite.error };
      }
      // recoveryBackup 必须备份收敛前的原始帧（不含锚点），证据不掺入本次修改。
      const previousFrame = deepClone_ACU(frame);
      rootMessage.TavernDB_ACU_IsolatedData = rootIsolatedData;
      if (latestCheckpoint.index === targetIndex) {
        // 根帧就是当前目标：锚点与本次 log entry 必须落在同一 isolatedData 拷贝上，
        // 否则落盘时 isolatedData 覆盖会把锚点丢弃。
        isolatedData = rootIsolatedData;
        tagData = isolatedData[isolationKey];
        frame = tagData.storageFrame as TableStorageFrameV2_ACU;
      }
      // 目标帧只保留 recoveryBackup 证据，checkpoint/perSheetCheckpoints 不被改写。
      (tagData as Record<string, any>).recoveryBackup = {
        version: 1,
        createdAt: Date.now(),
        recoveryKind: 'temporary_sheet_anchor_convergence',
        sourceMessageIndex: targetIndex,
        storageFrame: previousFrame,
      } satisfies TableV2RecoveryBackup_ACU;
    }
    const nextSeq = getFrameMutationBaseSeq_ACU(frame, candidateChat, isolationKey, targetIndex, tagData) + 1;
    const entryId = generateEntryId_ACU();
    const parentRevision = resolveMutationParentRevision_ACU(frame, candidateChat, isolationKey);
    const entry: TableMutationLogEntryV2_ACU = {
      seq: nextSeq,
      entryId,
      createdAt: Date.now(),
      source: options.source,
      targetMessageIndex: targetIndex,
      aiFloor: countAiFloor_ACU(candidateChat, targetIndex),
      filledSheetKeys: [],
      changedSheetKeys: target.changedSheetKeys,
      groupKeys: [],
      requestId: options.requestId,
      batchId: options.batchId,
      operations: deepClone_ACU(target.operations),
      baseRevision: options.transactionContext?.baseRevision ?? parentRevision,
      parentRevision,
      commitRevision: buildCommitRevision_ACU(nextSeq, entryId),
      writeSet: options.transactionContext?.writeSet,
    };
    frame.logEntries = [...(frame.logEntries || []), entry];
    frame.headRevision = entry.commitRevision;
    appendedEntries.push({ messageIndex: targetIndex, seq: entry.seq });
    message.TavernDB_ACU_IsolatedData = isolatedData;
    writeMessageIdentity_ACU(message, {
      enabled: settings_ACU.dataIsolationEnabled,
      code: settings_ACU.dataIsolationCode,
    });
  }
  const targetMessageIndices = [...targetByIndex.keys()].sort((a, b) => a - b);
  const operationCount = [...targetByIndex.values()].reduce((sum, target) => sum + target.operations.length, 0);
  logDebug_ACU(
    `[V2 Persist] batch candidate 写入准备完成（已移除 afterData 相等性阻断）: source=${options.source}, targetMessageIndex=${targetMessageIndices.join(',')}, operations=${operationCount}, targets=${targetByIndex.size}, changedSheets=${changedSheetKeys.size}`,
  );

  if (provisionalConvergenceReplay) {
    const candidateValidationError = await validateProvisionalConvergenceCandidate_ACU(
      candidateChat,
      isolationKey,
      convergenceTargetIndex,
    );
    if (candidateValidationError) return { saved: false, error: candidateValidationError };
    options.transactionContext?.assertFresh?.('persistTableMutationLogBatchV2:before_convergence_save');
  } else if (operationCount > 0) {
    // 写时严格探针（同单写路径）：batch 追加的 entries 在最大目标楼层边界必须严格可回放，
    // 否则拒绝落盘，避免写出只能兼容读取的历史。
    const validated = await validateAppendedOperationsReplayCandidate_ACU(
      candidateChat,
      isolationKey,
      Math.max(...targetMessageIndices),
      appendedEntries,
      'V2 batch 写入时',
    );
    if (typeof validated === 'string') return { saved: false, error: validated };
    options.transactionContext?.assertFresh?.('persistTableMutationLogBatchV2:before_appended_operations_save');
  }

  {
    const mirrorViolation = assertSummaryVectorMirrorFrameInvariantsV2_ACU(
      candidateChat,
      isolationKey,
      'persistTableMutationLogBatchV2',
    );
    if (mirrorViolation) return { saved: false, error: mirrorViolation };
  }

  if (getChatArray_ACU() !== chat || getActiveChatStorageIdentity_ACU(chat) !== preparationChatIdentity) {
    throw new Error('目标聊天已切换，已拒绝旧的批量表格保存。');
  }
  for (const index of targetByIndex.keys()) {
    if (!chat[index] || chat[index].is_user) throw new Error('批量保存目标已变化，已拒绝旧结果。');
  }
  options.transactionContext?.assertFresh?.('persistTableMutationLogBatchV2:after_replay');
  // convergence 会把锚点写入根帧（latestCheckpoint.index）；若根帧不是 batch target，
  // 必须把根帧一并纳入原子落盘集合，否则锚点只在内存候选里、落盘即丢失。
  const persistIndices = provisionalConvergenceReplay && !targetByIndex.has(latestCheckpoint.index)
    ? [...targetByIndex.keys(), latestCheckpoint.index]
    : [...targetByIndex.keys()];
  const snapshots = persistIndices.map(index => ({
    index,
    message: chat[index],
    hadIsolatedData: Object.prototype.hasOwnProperty.call(chat[index], 'TavernDB_ACU_IsolatedData'),
    isolatedData: chat[index].TavernDB_ACU_IsolatedData,
    hadIdentity: Object.prototype.hasOwnProperty.call(chat[index], 'TavernDB_ACU_Identity'),
    identity: chat[index].TavernDB_ACU_Identity,
  }));
  const operationScopeBeforeSave = captureChatOperationScope_ACU(chat, isolationKey);
  const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
    beforeChat: chat,
    afterChat: candidateChat,
    isolationKey,
    policy: 'sync_or_invalidate',
    source: options.source,
  });
  let rollbackSwipePatches: (() => void) | null = null;
  try {
    for (const { index } of snapshots) {
      chat[index].TavernDB_ACU_IsolatedData = candidateChat[index].TavernDB_ACU_IsolatedData;
      if (Object.prototype.hasOwnProperty.call(candidateChat[index], 'TavernDB_ACU_Identity')) {
        chat[index].TavernDB_ACU_Identity = candidateChat[index].TavernDB_ACU_Identity;
      } else {
        delete chat[index].TavernDB_ACU_Identity;
      }
    }
    rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
    const generationBeforeSave = getTableReplayGeneration_ACU();
    await saveChatToHostStrict_ACU();
    absorbOwnTableSave_ACU(generationBeforeSave);
  } catch (error) {
    if (isPersistOperationChatCurrent_ACU(chat, operationScopeBeforeSave)) {
      rollbackSwipePatches?.();
    }
    for (const snapshot of snapshots) {
      if (snapshot.hadIsolatedData) snapshot.message.TavernDB_ACU_IsolatedData = snapshot.isolatedData;
      else delete snapshot.message.TavernDB_ACU_IsolatedData;
      if (snapshot.hadIdentity) snapshot.message.TavernDB_ACU_Identity = snapshot.identity;
      else delete snapshot.message.TavernDB_ACU_Identity;
    }
    throw error;
  }

  return { saved: true, messageIndices: [...targetByIndex.keys()].sort((left, right) => left - right) };
}

export async function persistTableMutationLogBatchV2_ACU(
  options: PersistTableMutationLogBatchV2Options_ACU,
): Promise<{ saved: boolean; messageIndices?: number[]; error?: string }> {
  if (!options.transactionContext) {
    return { saved: false, error: 'V2 batch operation log write requires TableWriteTransactionContext; direct unsafe writes are not allowed.' };
  }
  const result = options.assumeCommitLock
    ? await persistTableMutationLogBatchV2Core_ACU(options)
    : await options.transactionContext.runCommit(
      () => persistTableMutationLogBatchV2Core_ACU(options),
      options.revisionWriteSet,
    );
  if (result.saved) {
    const changedSheetKeys = [...new Set(
      (options.targets || []).flatMap((target) => Array.isArray(target.changedSheetKeys) ? target.changedSheetKeys : []),
    )];
    scheduleSummaryVectorMirrorFlushAfterPersist_ACU({
      changedSheetKeys,
      writeSet: options.transactionContext?.writeSet,
      reason: `persist_batch:${options.source || 'table_entry'}`,
    });
  }
  return result;
}

async function persistTableSheetCheckpointV2Core_ACU(
  options: PersistTableSheetCheckpointV2Options_ACU,
): Promise<{ saved: boolean; messageIndex?: number; checkpoint?: TableSheetCheckpointV2_ACU; error?: string }> {
  const validation = validateSheetCheckpointInput_ACU(options);
  if ('error' in validation) return { saved: false, error: validation.error };
  const normalizedSheetData = deepClone_ACU(options.sheetData);
  const normalization = normalizeCanonicalTableRows_ACU({ [options.sheetKey]: normalizedSheetData });
  if (normalization.errors.length > 0) {
    return { saved: false, error: `V2 sheet checkpoint 行标识不合法：${formatCanonicalRowIssues_ACU(normalization.errors)}` };
  }
  if (normalization.removedRows.length > 0) {
    return { saved: false, error: `V2 sheet checkpoint 包含空 row_id 行，拒绝静默删除：${formatCanonicalRowIssues_ACU(normalization.removedRows)}` };
  }

  const chat = getChatArray_ACU();
  if (!chat || chat.length === 0) {
    return { saved: false, error: 'chat history is empty' };
  }
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const latestFullCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey);
  const latestReplayRootIndex = latestFullCheckpoint?.index ?? null;
  if (latestReplayRootIndex === null) {
    return { saved: false, error: 'V2 sheet checkpoint requires an existing full checkpoint anchor.' };
  }

  const target = findTargetAiMessage_ACU(chat, options.targetMessageIndex);
  if (!target) {
    return { saved: false, error: 'no AI message found' };
  }
  if (!isReplayWriteTargetAllowed_ACU(target.index, latestReplayRootIndex)) {
    return { saved: false, error: `V2 sheet checkpoint target precedes the latest full checkpoint and would never replay: targetMessageIndex=${target.index}, latestFullCheckpointIndex=${latestReplayRootIndex}.` };
  }

  options.transactionContext?.assertFresh?.('persistTableSheetCheckpointV2:before_persist');
  if (!chat[target.index] || chat[target.index] !== target.message || target.message.is_user) {
    return { saved: false, error: 'target AI message changed before persist; abort stale sheet checkpoint write.' };
  }

  const isolatedData = cloneIsolatedData_ACU(target.message) as Record<string, any>;
  const frame = getOrInitV2Frame_ACU(isolatedData, isolationKey, target.index);
  const conflictingEntry = (frame.logEntries || []).find(entry => logEntryConflictsWithSheetCheckpoint_ACU(entry, options.sheetKey));
  if (conflictingEntry) {
    return {
      saved: false,
      error: `V2 sheet checkpoint cannot be inserted before an existing target-sheet log entry: sheetKey=${options.sheetKey}, entryId=${conflictingEntry.entryId}.`,
    };
  }

  const existingCheckpoint = frame.perSheetCheckpoints?.[options.sheetKey];
  if (existingCheckpoint && Number(existingCheckpoint.createdAt) > validation.createdAt) {
    return {
      saved: false,
      error: `V2 sheet checkpoint cannot replace a newer checkpoint: sheetKey=${options.sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${validation.createdAt}.`,
    };
  }

  const scheduleSummary = sanitizeSheetScheduleSummaryV2_ACU(
    collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: target.index })[options.sheetKey],
  );
  const checkpointResult = buildCanonicalSheetCheckpoint_ACU({
    createdAt: validation.createdAt,
    reason: validation.reason,
    sheetKey: options.sheetKey,
    data: normalizedSheetData,
    ...(scheduleSummary ? { scheduleSummary } : {}),
    ...(options.event ? { event: options.event } : {}),
    ...(options.manualRefillProgress ? { manualRefillProgress: options.manualRefillProgress } : {}),
    baseRevision: options.baseRevision !== undefined ? options.baseRevision : options.transactionContext?.baseRevision,
    context: { messageIndex: target.index, isolationKey },
  });
  if (!checkpointResult.checkpoint) return { saved: false, error: checkpointResult.error };
  const checkpoint = checkpointResult.checkpoint;

  const hadIsolatedData = Object.prototype.hasOwnProperty.call(target.message, 'TavernDB_ACU_IsolatedData');
  const previousIsolatedData = target.message.TavernDB_ACU_IsolatedData;
  const hadIdentity = Object.prototype.hasOwnProperty.call(target.message, 'TavernDB_ACU_Identity');
  const previousIdentity = target.message.TavernDB_ACU_Identity;
  frame.perSheetCheckpoints = {
    ...(frame.perSheetCheckpoints || {}),
    [options.sheetKey]: checkpoint,
  };
  const operationScopeBeforeSave = captureChatOperationScope_ACU(chat, isolationKey);
  const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
    beforeChat: chat,
    afterChat: buildCandidateChatWithIsolatedDataOverrides_ACU(chat, new Map([[target.index, isolatedData]])),
    isolationKey,
    policy: 'invalidate_only',
    targetIndex: target.index,
  });
  let rollbackSwipePatches: (() => void) | null = null;
  try {
    target.message.TavernDB_ACU_IsolatedData = isolatedData;
    rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
    writeMessageIdentity_ACU(target.message, {
      enabled: settings_ACU.dataIsolationEnabled,
      code: settings_ACU.dataIsolationCode,
    });
    await saveChatToHost_ACU();
  } catch (error) {
    if (isPersistOperationChatCurrent_ACU(chat, operationScopeBeforeSave)) {
      rollbackSwipePatches?.();
    }
    if (hadIsolatedData) {
      target.message.TavernDB_ACU_IsolatedData = previousIsolatedData;
    } else {
      delete target.message.TavernDB_ACU_IsolatedData;
    }
    if (hadIdentity) {
      target.message.TavernDB_ACU_Identity = previousIdentity;
    } else {
      delete target.message.TavernDB_ACU_Identity;
    }
    throw error;
  }
  logDebug_ACU(`[V2 Persist] 写入单表 checkpoint: messageIndex=${target.index}, sheetKey=${options.sheetKey}, createdAt=${checkpoint.createdAt}`);
  return { saved: true, messageIndex: target.index, checkpoint };
}

/**
 * Persists normalized sheet snapshots after load-time removal of empty row_id rows.
 * This deliberately updates only per-sheet checkpoints: guide, scope, root checkpoint,
 * operation log and independent data outside the target frame remain untouched.
 */
export async function persistNullRowCleanupShards_ACU(
  options: PersistNullRowCleanupShardsOptions_ACU,
): Promise<PersistNullRowCleanupShardsResult_ACU> {
  const requestedEntries = Object.entries(options.sheetDataByKey || {})
    .filter(([sheetKey]) => sheetKey.startsWith('sheet_'));
  if (requestedEntries.length === 0) return { status: 'skipped_no_changes' };

  const sheetKeys = requestedEntries.map(([sheetKey]) => sheetKey);
  if (new Set(sheetKeys).size !== sheetKeys.length) {
    return { status: 'skipped_invalid_data', error: 'null-row cleanup contains duplicate sheetKey.' };
  }

  const createdAt = options.createdAt ?? Date.now();
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    return { status: 'skipped_invalid_data', error: 'null-row cleanup requires a finite non-negative createdAt.' };
  }

  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const initialChat = getChatArray_ACU();
  const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
  try {
    return await runTableWriteTransaction_ACU({
      source: 'system_cleanup',
      reason: 'persistNullRowCleanupShards',
      isolationKey,
      writeSet: sheetKeys.map(sheetKey => ({ kind: 'schema' as const, sheetKey })),
      maintenanceMode: 'exclusive',
    }, async (transactionContext) => transactionContext.runCommit(async () => {
      const chat = getChatArray_ACU();
      if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
        return { status: 'failed', error: '空 row_id 清理等锁期间聊天已切换，已取消写入。' };
      }
      const target = findTargetAiMessage_ACU(chat, undefined);
      if (!target) return { status: 'skipped_no_target' };

      const latestFullCheckpoint = findLatestFullCheckpoint_ACU(chat, isolationKey);
      const latestReplayRootIndex = latestFullCheckpoint?.index ?? null;
      if (latestReplayRootIndex === null) return { status: 'skipped_no_anchor' };
      if (!isReplayWriteTargetAllowed_ACU(target.index, latestReplayRootIndex)) {
        return {
          status: 'failed',
          error: `null-row cleanup target precedes full checkpoint: targetMessageIndex=${target.index}, latestFullCheckpointIndex=${latestReplayRootIndex}.`,
        };
      }

      transactionContext.assertFresh?.('persistNullRowCleanupShards:before_commit');
      if (chat[target.index] !== target.message || target.message.is_user) {
        return { status: 'failed', error: 'target AI message changed before null-row cleanup persist.' };
      }

      const normalizedSheets = new Map<string, Sheet_ACU>();
      for (const [sheetKey, sourceSheet] of requestedEntries) {
        if (!isObjectRecord_ACU(sourceSheet)) {
          return { status: 'skipped_invalid_data', error: `null-row cleanup requires object sheetData: ${sheetKey}.` };
        }
        const sheetData = deepClone_ACU(sourceSheet);
        const normalization = normalizeCanonicalTableRows_ACU({ [sheetKey]: sheetData });
        if (normalization.errors.length > 0) {
          return { status: 'skipped_invalid_data', error: `null-row cleanup sheet 行标识不合法：${formatCanonicalRowIssues_ACU(normalization.errors)}` };
        }
        if (!Array.isArray(sheetData.content?.[0]) || sheetData.content[0][0] !== 'row_id') {
          return { status: 'skipped_invalid_data', error: `null-row cleanup sheet 缺少 row_id 表头：${sheetKey}.` };
        }
        normalizedSheets.set(sheetKey, sheetData);
      }

      const targetTagData = readIsolatedTagData_ACU(target.message, isolationKey);
      if (!isV2TagData_ACU(targetTagData)) {
        return { status: 'skipped_no_v2_target' };
      }

      const isolatedData = cloneIsolatedData_ACU(target.message) as Record<string, any>;
      const frame = isolatedData[isolationKey]?.storageFrame;
      if (!isV2TagData_ACU(isolatedData[isolationKey]) || !frame) {
        return { status: 'failed', error: 'target V2 frame changed while preparing null-row cleanup persist.' };
      }
      const scheduleSummaryBySheet = collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: target.index });
      const checkpoints: TableSheetCheckpointV2_ACU[] = [];
      for (const sheetKey of sheetKeys) {
        const conflictingEntry = (frame.logEntries || []).find((entry: TableMutationLogEntryV2_ACU) => logEntryConflictsWithSheetCheckpoint_ACU(entry, sheetKey));
        if (conflictingEntry) {
          return { status: 'failed', error: `null-row cleanup conflicts with target-sheet log entry: sheetKey=${sheetKey}, entryId=${conflictingEntry.entryId}.` };
        }
        const existingCheckpoint = frame.perSheetCheckpoints?.[sheetKey];
        if (existingCheckpoint && Number(existingCheckpoint.createdAt) > createdAt) {
          return { status: 'failed', error: `null-row cleanup cannot replace newer checkpoint: sheetKey=${sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${createdAt}.` };
        }
        const scheduleSummary = scheduleSummaryBySheet[sheetKey];
        checkpoints.push({
          kind: 'sheet_full',
          createdAt,
          reason: 'integrity_repair',
          sheetKey,
          data: normalizedSheets.get(sheetKey)!,
          ...(scheduleSummary ? { scheduleSummary: deepClone_ACU(scheduleSummary) } : {}),
          event: { filledSheetKeys: [], changedSheetKeys: [sheetKey] },
          baseRevision: transactionContext.baseRevision,
        });
      }

      const hadIsolatedData = Object.prototype.hasOwnProperty.call(target.message, 'TavernDB_ACU_IsolatedData');
      const previousIsolatedData = target.message.TavernDB_ACU_IsolatedData;
      const hadIdentity = Object.prototype.hasOwnProperty.call(target.message, 'TavernDB_ACU_Identity');
      const previousIdentity = target.message.TavernDB_ACU_Identity;
      let rollbackSwipePatches: (() => void) | null = null;
      if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
        return { status: 'failed', error: '空 row_id 清理写入前聊天已切换，已取消写入。' };
      }
      try {
        frame.perSheetCheckpoints = {
          ...(frame.perSheetCheckpoints || {}),
          ...Object.fromEntries(checkpoints.map(checkpoint => [checkpoint.sheetKey, checkpoint])),
        };
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
          beforeChat: chat,
          afterChat: buildCandidateChatWithIsolatedDataOverrides_ACU(chat, new Map([[target.index, isolatedData]])),
          isolationKey,
          policy: 'invalidate_only',
          targetIndex: target.index,
        });
        target.message.TavernDB_ACU_IsolatedData = isolatedData;
        rollbackSwipePatches = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
        writeMessageIdentity_ACU(target.message, {
          enabled: settings_ACU.dataIsolationEnabled,
          code: settings_ACU.dataIsolationCode,
        });
        await saveChatToHostStrict_ACU();
        logDebug_ACU(`[V2 Persist] 空 row_id 自愈 shard 已保存: messageIndex=${target.index}, checkpoints=${checkpoints.length}, isolationKey=${isolationKey}`);
        return { status: 'persisted', messageIndex: target.index, checkpoints };
      } catch (error: any) {
        const primaryError = error?.message || String(error);
        if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
          return { status: 'failed', error: `${primaryError}；期间聊天已切换，未改动当前聊天内存且未执行补偿保存` };
        }
        rollbackSwipePatches?.();
        if (hadIsolatedData) target.message.TavernDB_ACU_IsolatedData = previousIsolatedData;
        else delete target.message.TavernDB_ACU_IsolatedData;
        if (hadIdentity) target.message.TavernDB_ACU_Identity = previousIdentity;
        else delete target.message.TavernDB_ACU_Identity;
        try {
          await saveChatToHostStrict_ACU();
        } catch (rollbackError: any) {
          return { status: 'failed', error: `${primaryError}；回滚保存也失败：${rollbackError?.message || String(rollbackError)}` };
        }
        return { status: 'failed', error: primaryError };
      }
    }, result => result.status === 'persisted'
      ? sheetKeys.map(sheetKey => ({ kind: 'schema' as const, sheetKey }))
      : []));
  } catch (error: any) {
    return { status: 'failed', error: error?.message || String(error) };
  }
}

function templateSheetPersistentProjection_ACU(sheet: Sheet_ACU): Record<string, unknown> {
  return {
    uid: sheet.uid,
    name: sheet.name,
    orderNo: sheet.orderNo,
    content: sheet.content,
    sourceData: sheet.sourceData,
    updateConfig: sheet.updateConfig,
    exportConfig: sheet.exportConfig,
  };
}

function canonicalJson_ACU(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson_ACU).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson_ACU(record[key])}`).join(',')}}`;
}

function templatePersistentProjectionMatches_ACU(
  baselineData: TableDataObject_ACU,
  candidateData: TableDataObject_ACU,
): boolean {
  const project = (data: TableDataObject_ACU): Record<string, unknown> => Object.fromEntries(
    Object.keys(data)
      .filter(key => key.startsWith('sheet_'))
      .sort()
      .map(key => [key, templateSheetPersistentProjection_ACU(data[key] as Sheet_ACU)]),
  );
  return canonicalJson_ACU(project(baselineData)) === canonicalJson_ACU(project(candidateData));
}

/**
 * Persists a chat template selection when reconciliation has proved that no
 * sheet-level storage mutation is necessary. This deliberately remains a
 * separate API: the structural commit entry point must keep rejecting empty
 * change sets so accidental lost migrations cannot be reported as success.
 */
export async function commitCurrentFloorTemplateScopeOnly_ACU(
  options: CommitCurrentFloorTemplateScopeOnlyOptions_ACU,
): Promise<CommitCurrentFloorTemplateChangesResult_ACU> {
  if (!options.guideData || typeof options.guideData !== 'object' || Array.isArray(options.guideData)) {
    return { saved: false, error: 'scope-only 模板提交必须提供有效的 guideData。' };
  }
  if (options.pristineOverride !== true) {
    if (!options.baselineData || !options.candidateData
      || !templatePersistentProjectionMatches_ACU(options.baselineData, options.candidateData)) {
      return { saved: false, error: 'scope-only 模板提交要求 baseline 与 candidate 的持久化 Sheet 投影完全一致。' };
    }
  }
  const createdAt = options.createdAt ?? Date.now();
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    return { saved: false, error: 'scope-only 模板提交 requires a finite non-negative createdAt.' };
  }
  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const initialChat = getChatArray_ACU();
  const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
  try {
    return await runTableWriteTransaction_ACU({
      source: 'template_assistant',
      reason: options.reason || 'commitCurrentFloorTemplateScopeOnly',
      isolationKey,
      writeSet: [{ kind: 'all' }],
      maintenanceMode: 'exclusive',
    }, async transactionContext => transactionContext.runCommit(async () => {
      const chat = getChatArray_ACU();
      if (!Array.isArray(chat) || chat.length === 0) throw new Error('chat history is empty');
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      transactionContext.assertFresh?.('commitCurrentFloorTemplateScopeOnly:before_commit');
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      const previousScopeContainer = cloneOptionalJson_ACU(peekChatScopedConfigContainer_ACU(chat));
      const previousGuideContainer = cloneOptionalJson_ACU(peekChatSheetGuideContainer_ACU(chat));
      let refreshedRootSnapshot: {
        message: Record<string, any>;
        hadIsolatedData: boolean;
        isolatedData: unknown;
        hadIdentity: boolean;
        identity: unknown;
      } | null = null;
      try {
        // pristineOverride 场景下（会话仅有无数据行的 header-only init checkpoint），
        // 若只更新 guide/scope 却把旧 header-only full checkpoint 留在聊天帧里，
        // 后续 reloadStorageProvider() 会优先回放旧 checkpoint，把刚导入的新表/新列静默覆盖掉。
        // 在同一次原子保存里用新模板的表头快照刷新该 header-only full checkpoint，
        // 既保留 index=0 锚点避免后续写入触发无锚点拒绝，又确保回放与最新模板一致。
        if (options.pristineOverride === true && isObjectRecord_ACU(options.templateSource)) {
          const storageState = classifyTemplateCommitStorageState_ACU(chat, isolationKey);
          if (storageState.kind === 'template_only_root') {
            const { message: rootMessage, index: rootIndex } = storageState.checkpoint;
            const liveContainer = readIsolatedDataContainer_ACU(rootMessage);
            const liveTagData = liveContainer?.[isolationKey] as any;
            if (isV2TagData_ACU(liveTagData) && isObjectRecord_ACU(liveTagData.storageFrame)) {
              const refreshedCheckpointData = deepClone_ACU(options.templateSource) as Record<string, any>;
              const refreshedSheetKeys = Object.keys(refreshedCheckpointData).filter(key => key.startsWith('sheet_')).sort();
              const allSheetsValidHeaderOnly = refreshedSheetKeys.length > 0 && refreshedSheetKeys.every(sheetKey => {
                const sheet = refreshedCheckpointData[sheetKey];
                return isObjectRecord_ACU(sheet) && Array.isArray(sheet.content) && Array.isArray(sheet.content[0]) && sheet.content[0][0] === 'row_id';
              });
              if (allSheetsValidHeaderOnly) {
                for (const sheetKey of refreshedSheetKeys) {
                  const sheet = refreshedCheckpointData[sheetKey] as Sheet_ACU;
                  sheet.content = [deepClone_ACU(sheet.content[0])];
                  delete (sheet as any).seedRows;
                }
                const checkpointResult = buildCanonicalFullCheckpoint_ACU({
                  createdAt,
                  reason: 'init',
                  data: refreshedCheckpointData as TableDataObject_ACU,
                  event: { filledSheetKeys: [], changedSheetKeys: refreshedSheetKeys, groupKeys: [] },
                  context: { messageIndex: rootIndex, aiFloor: countAiFloor_ACU(chat, rootIndex), isolationKey },
                });
                if (checkpointResult.checkpoint) {
                  refreshedRootSnapshot = {
                    message: rootMessage,
                    hadIsolatedData: Object.prototype.hasOwnProperty.call(rootMessage, 'TavernDB_ACU_IsolatedData'),
                    isolatedData: cloneOptionalJson_ACU(rootMessage.TavernDB_ACU_IsolatedData),
                    hadIdentity: Object.prototype.hasOwnProperty.call(rootMessage, 'TavernDB_ACU_Identity'),
                    identity: cloneOptionalJson_ACU(rootMessage.TavernDB_ACU_Identity),
                  };
                  const nextContainer = cloneIsolatedData_ACU(rootMessage) as Record<string, any>;
                  const nextFrame = nextContainer[isolationKey].storageFrame as TableStorageFrameV2_ACU;
                  nextFrame.checkpoint = checkpointResult.checkpoint;
                  delete nextFrame.perSheetCheckpoints;
                  delete nextFrame.sheetTimelineEvents;
                  nextFrame.logEntries = [];
                  nextFrame.headRevision = buildCommitRevision_ACU('checkpoint', generateEntryId_ACU());
                  rootMessage.TavernDB_ACU_IsolatedData = nextContainer;
                  writeMessageIdentity_ACU(rootMessage, {
                    enabled: settings_ACU.dataIsolationEnabled,
                    code: settings_ACU.dataIsolationCode,
                  });
                  logDebug_ACU(`[V2 Persist] scope-only pristine 提交同步刷新 header-only template_only_root: rootIndex=${rootIndex}, sheets=${refreshedSheetKeys.length}, isolationKey=${isolationKey}`);
                }
              }
            }
          }
        }
        const guideUpdated = setChatSheetGuideDataForIsolationKey_ACU(isolationKey, options.guideData, {
          reason: options.reason || 'chat_template_scope_only',
          syncTemplateScope: true,
          templateSource: options.templateSource,
          presetName: options.presetName,
          source: options.source,
          updatedAt: createdAt,
        });
        if (!guideUpdated) throw new Error('scope-only 模板提交无法写入 guideData 与 template scope。');
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        await saveChatToHostStrict_ACU();
        return { saved: true, mode: 'scope_only' as const };
      } catch (error: any) {
        const primaryError = error?.message || String(error);
        if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
          throw new Error(`${primaryError}；期间聊天已切换，未改动当前聊天内存且未执行补偿保存`);
        }
        if (refreshedRootSnapshot) {
          if (refreshedRootSnapshot.hadIsolatedData) refreshedRootSnapshot.message.TavernDB_ACU_IsolatedData = refreshedRootSnapshot.isolatedData;
          else delete refreshedRootSnapshot.message.TavernDB_ACU_IsolatedData;
          if (refreshedRootSnapshot.hadIdentity) refreshedRootSnapshot.message.TavernDB_ACU_Identity = refreshedRootSnapshot.identity;
          else delete refreshedRootSnapshot.message.TavernDB_ACU_Identity;
        }
        setChatScopedConfigContainer_ACU(chat, previousScopeContainer);
        setChatSheetGuideContainer_ACU(chat, previousGuideContainer);
        try {
          await saveChatToHostStrict_ACU();
        } catch (rollbackError: any) {
          throw new Error(`${primaryError}；回滚保存也失败：${rollbackError?.message || String(rollbackError)}`);
        }
        throw error;
      }
    }, []));
  } catch (error: any) {
    return { saved: false, error: error?.message || String(error) };
  }
}

function assertValidTemplateMetaUpdate_ACU(operation: Record<string, any>, sheetKey: string): void {
  if (!isPlainObjectRecord_ACU(operation.meta)) {
    throw new Error(`当前楼层模板提交 meta_update.meta 必须是普通对象：${sheetKey}。`);
  }
  const allowedKeys = new Set(['name', 'orderNo', 'sourceData', 'updateConfig', 'exportConfig']);
  if (Object.keys(operation.meta).some(key => !allowedKeys.has(key))) {
    throw new Error(`当前楼层模板提交 meta_update 包含非法字段：${sheetKey}。`);
  }
  if (operation.meta.name !== undefined && typeof operation.meta.name !== 'string') {
    throw new Error(`当前楼层模板提交 meta_update.name 无效：${sheetKey}。`);
  }
  if (operation.meta.orderNo !== undefined && (typeof operation.meta.orderNo !== 'number' || !Number.isFinite(operation.meta.orderNo))) {
    throw new Error(`当前楼层模板提交 meta_update.orderNo 无效：${sheetKey}。`);
  }
  for (const key of ['sourceData', 'updateConfig', 'exportConfig'] as const) {
    if (operation.meta[key] !== undefined && !isPlainObjectRecord_ACU(operation.meta[key])) {
      throw new Error(`当前楼层模板提交 meta_update.${key} 必须是普通对象：${sheetKey}。`);
    }
  }
  if (operation.meta.sourceData && Object.prototype.hasOwnProperty.call(operation.meta.sourceData, 'ddl')) {
    throw new Error(`当前楼层模板提交禁止 meta_update 修改 sourceData.ddl：${sheetKey}。`);
  }
}

async function assertValidInitialTemplateSnapshot_ACU(
  data: Record<string, any>,
  guideData: Record<string, any>,
  storageMode: StorageMode,
): Promise<void> {
  const mate = data.mate;
  if (!isPlainObjectRecord_ACU(mate) || typeof mate.type !== 'string' || mate.type.length === 0) {
    throw new Error('V2 首次模板提交的 templateSource.mate 无效。');
  }
  if (mate.version !== undefined && (!Number.isFinite(mate.version) || mate.version < 0)) {
    throw new Error('V2 首次模板提交的 templateSource.mate.version 无效。');
  }
  if (mate.updateConfigUiSentinel !== undefined && !Number.isFinite(mate.updateConfigUiSentinel)) {
    throw new Error('V2 首次模板提交的 templateSource.mate.updateConfigUiSentinel 无效。');
  }
  mate.version = mate.version ?? 1;
  mate.updateConfigUiSentinel = mate.updateConfigUiSentinel ?? 0;
  mate.globalInjectionConfig = ensureGlobalInjectionConfigDefaults_ACU(mate.globalInjectionConfig);

  const invalidRootKey = Object.keys(data).find(key => key !== 'mate' && !key.startsWith('sheet_'));
  if (invalidRootKey) {
    throw new Error(`V2 首次模板提交的 templateSource 包含非法根字段：${invalidRootKey}。`);
  }
  const sheetKeys = Object.keys(data).filter(key => key.startsWith('sheet_')).sort();
  if (sheetKeys.length === 0) {
    throw new Error('V2 首次模板提交的 templateSource 不包含任何 Sheet。');
  }
  const normalizedGuideData = normalizeGuideData_ACU(deepClone_ACU(guideData));
  if (!normalizedGuideData) {
    throw new Error('V2 首次模板提交的 guideData 无法规范化。');
  }
  const guideSheetKeys = Object.keys(normalizedGuideData).filter(key => key.startsWith('sheet_')).sort();
  if (sheetKeys.length !== guideSheetKeys.length || sheetKeys.some((key, index) => key !== guideSheetKeys[index])) {
    throw new Error('V2 首次模板提交的 templateSource 与 guideData 的 Sheet 集合不一致。');
  }

  for (const sheetKey of sheetKeys) {
    const sheet = data[sheetKey];
    if (!sheetIsValidForIntroductionHistory_ACU(sheet)) {
      throw new Error(`V2 首次模板提交的 templateSource 包含无效 Sheet：${sheetKey}。`);
    }
    if (sheet.content.length === 0 || sheet.content[0].length === 0 || sheet.content[0][0] !== 'row_id') {
      throw new Error(`V2 首次模板提交的 templateSource Sheet 缺少 row_id 表头：${sheetKey}。`);
    }
    if (storageMode === 'sqlite') {
      if (!String(sheet.sourceData.ddl || '').trim()) {
        sheet.sourceData.ddl = generateDDL(sheet as Sheet_ACU, sheet.uid || sheetKey);
      }
      const ddlValidation = validateDDLTextAgainstHeaders_ACU(sheet.sourceData.ddl, sheet.content[0]);
      if (!ddlValidation.valid) {
        throw new Error(`V2 首次模板提交的 templateSource Sheet DDL 无法 strict hydrate：${sheetKey}：${ddlValidation.message}`);
      }
      try {
        createSheetInsertPlan(sheet as Sheet_ACU);
      } catch (error: any) {
        throw new Error(`V2 首次模板提交的 templateSource Sheet 无法 hydrate：${sheetKey}：${error?.message || String(error)}`);
      }
    }
  }
  if (storageMode === 'sqlite') {
    try {
      // 持久化契约校验路径：这里刻意保持严格（不传 allowRuntimeDdlFallback）。
      // 若在此降级，非法显式 DDL 会以全 TEXT fallback schema 进入权威 V2 快照，
      // 后续读取得到的是与用户编写 DDL 不符的结构，且损坏点离修改点很远。
      // 运行时注入/协调路径（template-state-reset / chat-template-reconciler）才允许降级。
      await hydrateTableDataStrict_ACU(data);
    } catch (error: any) {
      throw new Error(`V2 首次模板提交的完整 templateSource 无法通过 SQLite strict hydrate：${error?.message || String(error)}`);
    }
  }
}

const TEMPLATE_DELETE_MESSAGE_FIELDS_ACU = [
  'TavernDB_ACU_IsolatedData',
  'TavernDB_ACU_Identity',
  'TavernDB_ACU_IndependentData',
  'TavernDB_ACU_Data',
  'TavernDB_ACU_SummaryData',
  'TavernDB_ACU_ModifiedKeys',
  'TavernDB_ACU_UpdateGroupKeys',
] as const;

type TemplateDeleteMessageSnapshot_ACU = {
  message: Record<string, any>;
  fields: Map<string, { hadValue: boolean; value: unknown }>;
};

function normalizeDeletedTemplateSheetKeys_ACU(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error('当前楼层模板提交的 deletedSheetKeys 必须为数组。');
  const keys = value.map(key => String(key || ''));
  if (keys.some(key => !key.startsWith('sheet_'))) throw new Error('当前楼层模板提交包含非法 deletedSheetKey。');
  if (new Set(keys).size !== keys.length) throw new Error('当前楼层模板提交不能包含重复 deletedSheetKey。');
  return keys;
}

function snapshotTemplateDeleteMessages_ACU(chat: unknown[], deepCloneValues: boolean): TemplateDeleteMessageSnapshot_ACU[] {
  const snapshots: TemplateDeleteMessageSnapshot_ACU[] = [];
  for (const message of chat) {
    if (!message || (message as any).is_user || typeof message !== 'object') continue;
    const messageRecord = message as Record<string, any>;
    snapshots.push({
      message: messageRecord,
      fields: new Map(TEMPLATE_DELETE_MESSAGE_FIELDS_ACU.map(field => [field, {
        hadValue: Object.prototype.hasOwnProperty.call(messageRecord, field),
        value: deepCloneValues ? cloneOptionalJson_ACU(messageRecord[field]) : messageRecord[field],
      }])),
    });
  }
  return snapshots;
}

function restoreTemplateDeleteMessageSnapshots_ACU(snapshots: TemplateDeleteMessageSnapshot_ACU[]): void {
  for (const snapshot of snapshots) {
    for (const [field, previous] of snapshot.fields) {
      if (previous.hadValue) snapshot.message[field] = previous.value;
      else delete snapshot.message[field];
    }
  }
}

function assertValidTemplateSheetChanges_ACU(sheetChanges: TemplateSheetChange_ACU[], deletedSheetKeys: string[]): void {
  if (sheetChanges.length === 0 && deletedSheetKeys.length === 0) {
    throw new Error('当前楼层模板提交必须至少包含一个 sheet change 或 deletedSheetKey。');
  }
  const sheetKeys = sheetChanges.map(change => String(change?.sheetKey || ''));
  if (sheetKeys.some(sheetKey => !sheetKey.startsWith('sheet_'))) {
    throw new Error('当前楼层模板提交包含非法 sheetKey。');
  }
  if (new Set(sheetKeys).size !== sheetKeys.length) {
    throw new Error('当前楼层模板提交不能包含重复 sheetKey。');
  }
  if (sheetKeys.some(sheetKey => deletedSheetKeys.includes(sheetKey))) {
    throw new Error('当前楼层模板提交不能同时删除和变更同一 sheetKey。');
  }
  for (const change of sheetChanges) {
    if (change.kind === 'introduction' || change.kind === 'rebase' || change.kind === 'reveal' || change.kind === 'hide') {
      if (!isObjectRecord_ACU(change.sheetData)) throw new Error(`当前楼层模板提交缺少可恢复 Sheet：${change.sheetKey}。`);
      continue;
    }
    if (change.kind !== 'operations' || !isObjectRecord_ACU(change.targetSheetData) || !Array.isArray(change.operations) || change.operations.length === 0) {
      throw new Error(`当前楼层模板提交 operations action 无效：${change.sheetKey}。`);
    }
    let migrationCount = 0;
    let metaUpdateCount = 0;
    for (const operation of change.operations) {
      if (!operation || (operation.kind !== 'sheet_schema_migrate' && operation.kind !== 'meta_update') || operation.sheetKey !== change.sheetKey) {
        throw new Error(`当前楼层模板提交包含不允许或归属错误的 operation：${change.sheetKey}。`);
      }
      if (operation.kind === 'sheet_schema_migrate') {
        migrationCount += 1;
        if (!migrationIsValidForIntroductionHistory_ACU(operation as Record<string, any>)) {
          throw new Error(`当前楼层模板提交包含畸形 sheet_schema_migrate：${change.sheetKey}。`);
        }
      }
      if (operation.kind === 'meta_update') {
        metaUpdateCount += 1;
        assertValidTemplateMetaUpdate_ACU(operation, change.sheetKey);
      }
    }
    if (migrationCount > 1 || metaUpdateCount > 1 || (migrationCount === 1 && change.operations[0].kind !== 'sheet_schema_migrate')) {
      throw new Error(`当前楼层模板提交 operation 顺序或数量无效：${change.sheetKey}。`);
    }
  }
}

/**
 * 在当前最新 AI 楼层原子写入模板结构变更。
 *
 * 单表 checkpoint API 自带宿主保存，不能用于这里；本函数先完成所有内存写入，
 * 再严格保存一次，失败时恢复 storage frame、guide 与 template scope。
 */
export async function commitCurrentFloorTemplateChanges_ACU(
  options: CommitCurrentFloorTemplateChangesOptions_ACU,
): Promise<CommitCurrentFloorTemplateChangesResult_ACU> {
  if (!options.guideData || typeof options.guideData !== 'object' || Array.isArray(options.guideData)) {
    return { saved: false, error: '当前楼层模板提交必须提供有效的 guideData。' };
  }
  const requestedChanges = Array.isArray(options.sheetChanges) ? options.sheetChanges : [];
  let deletedSheetKeys: string[];
  try {
    deletedSheetKeys = normalizeDeletedTemplateSheetKeys_ACU(options.deletedSheetKeys);
    assertValidTemplateSheetChanges_ACU(requestedChanges, deletedSheetKeys);
  } catch (error: any) {
    return { saved: false, error: error?.message || String(error) };
  }
  const sheetKeys = [...new Set([...requestedChanges.map(change => change.sheetKey), ...deletedSheetKeys])];
  const storageMode = options.storageMode === 'native' ? 'native' : 'sqlite';
  const createdAt = options.createdAt ?? Date.now();
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    return { saved: false, error: '当前楼层模板提交 requires a finite non-negative createdAt.' };
  }

  const isolationKey = options.isolationKey ?? getCurrentIsolationKey_ACU();
  const writeSet = sheetKeys.map(sheetKey => ({ kind: 'schema' as const, sheetKey }));
  const initialChat = getChatArray_ACU();
  const operationScope = captureChatOperationScope_ACU(initialChat, isolationKey);
  try {
    return await runTableWriteTransaction_ACU({
    source: 'template_assistant',
    reason: options.reason || 'commitCurrentFloorTemplateChanges',
    isolationKey,
    writeSet,
    maintenanceMode: 'exclusive',
    baseRevision: options.baseRevision,
  }, async (transactionContext) => transactionContext.runCommit(async () => {
    const chat = getChatArray_ACU();
    if (!Array.isArray(chat) || chat.length === 0) {
      throw new Error('chat history is empty');
    }
    assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);

    const latestAiTarget = findTargetAiMessage_ACU(chat, undefined);
    const target = findTargetAiMessage_ACU(chat, options.targetMessageIndex);
    if (!latestAiTarget || !target) {
      throw new Error('当前聊天不存在可提交的 AI 楼层。');
    }
    if (target.index !== latestAiTarget.index) {
      throw new Error(`当前楼层模板提交只能写入最新 AI 楼层：requested=${target.index}, latest=${latestAiTarget.index}。`);
    }

    let storageState = classifyTemplateCommitStorageState_ACU(chat, isolationKey);
    if (storageState.kind === 'legacy_persisted_data') {
      const storageStateAfterDeletedSheets = classifyTemplateCommitStorageStateAfterDeletedSheets_ACU(chat, isolationKey, deletedSheetKeys);
      if (storageStateAfterDeletedSheets.kind === 'legacy_persisted_data') {
        throw new Error(`当前楼层模板提交检测到 legacy 持久化数据，必须先完成迁移：${storageStateAfterDeletedSheets.details.join(', ')}。`);
      }
      storageState = storageStateAfterDeletedSheets;
    }
    if (storageState.kind === 'orphan_v2_artifacts') {
      throw new Error(`当前楼层模板提交检测到缺少 full checkpoint 的 V2 存储痕迹，已拒绝覆盖：${storageState.details.join(', ')}。`);
    }
    const latestFullCheckpoint = storageState.kind === 'existing_full_checkpoint'
      ? storageState.checkpoint
      : null;
    if (latestFullCheckpoint && !isReplayWriteTargetAllowed_ACU(target.index, latestFullCheckpoint.index)) {
      throw new Error(`V2 当前楼层模板提交目标早于最近 full checkpoint：targetMessageIndex=${target.index}, latestFullCheckpointIndex=${latestFullCheckpoint.index}。`);
    }

    transactionContext.assertFresh?.('commitCurrentFloorTemplateChanges:before_commit');
    assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
    if (chat[target.index] !== target.message || target.message.is_user) {
      throw new Error('target AI message changed before template commit; abort stale table write.');
    }

    if (storageState.kind === 'pristine_without_checkpoint') {
      if (!isObjectRecord_ACU(options.templateSource)) {
        throw new Error('预填表模板提交必须提供完整有效的 templateSource。');
      }
      const templateSnapshot = deepClone_ACU(options.templateSource);
      // 这条分支不做增量删除：checkpoint 完全由 templateSource 重建，且此时没有任何
      // 历史楼层数据需要回溯清理。因此删除只要求「被删表确实已不在新快照里」，
      // 快照仍保留该表说明调用方状态不一致，必须拒绝而不是静默放行。
      const staleDeletedSheetKeys = deletedSheetKeys.filter(sheetKey => sheetKey in templateSnapshot);
      if (staleDeletedSheetKeys.length > 0) {
        throw new Error(`预填表模板提交的 templateSource 仍包含已删除 Sheet：${staleDeletedSheetKeys.join(', ')}。`);
      }
      await assertValidInitialTemplateSnapshot_ACU(templateSnapshot, options.guideData, storageMode);
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      for (const change of requestedChanges) {
        // hide 的语义就是把该表从活跃模板中移除，因此它不会出现在新的 templateSource
        // 快照里；这里要求快照包含它会让「隐藏表 + 无 checkpoint」的切换直接失败。
        if (change.kind === 'hide') continue;
        const snapshotSheet: unknown = templateSnapshot[change.sheetKey];
        if (!isObjectRecord_ACU(snapshotSheet) || !Array.isArray(snapshotSheet.content)) {
          throw new Error(`预填表模板提交的 templateSource 缺少变更 Sheet：${change.sheetKey}。`);
        }
        const expectedSheet = deepClone_ACU(change.kind === 'operations' ? change.targetSheetData : change.sheetData);
        const expectedNormalization = normalizeCanonicalTableRows_ACU({ [change.sheetKey]: expectedSheet });
        if (expectedNormalization.errors.length > 0) {
          throw new Error(`预填表模板提交目标 Sheet 行标识不合法：${formatCanonicalRowIssues_ACU(expectedNormalization.errors)}`);
        }
        if (storageMode === 'sqlite') {
          if (!expectedSheet.sourceData || typeof expectedSheet.sourceData !== 'object') expectedSheet.sourceData = {} as any;
          if (!String(expectedSheet.sourceData.ddl || '').trim()) {
            expectedSheet.sourceData.ddl = generateDDL(expectedSheet, expectedSheet.uid || change.sheetKey);
          }
        }
        if (canonicalJson_ACU(templateSheetPersistentProjection_ACU(snapshotSheet as Sheet_ACU)) !== canonicalJson_ACU(templateSheetPersistentProjection_ACU(expectedSheet))) {
          throw new Error(`预填表模板提交的 templateSource 与目标 Sheet 不一致：${change.sheetKey}。`);
        }
      }
      const previousScopeContainer = cloneOptionalJson_ACU(peekChatScopedConfigContainer_ACU(chat));
      const previousGuideContainer = cloneOptionalJson_ACU(peekChatSheetGuideContainer_ACU(chat));
      const messageSnapshots = snapshotTemplateDeleteMessages_ACU(chat, true);
      let rollbackMaterialCheckpoint: (() => void) | null = null;
      let rollbackSwipePatchesPreFill: (() => void) | null = null;
      try {
        const checkpointData = deepClone_ACU(templateSnapshot);
        const checkpointSheets = Object.keys(checkpointData).filter(key => key.startsWith('sheet_')).sort();
        const activeTransition = findLatestTransitionCheckpoint_ACU(chat, isolationKey, target.index);
        for (const sheetKey of checkpointSheets) {
          const sheet = checkpointData[sheetKey] as Sheet_ACU;
          sheet.content = [deepClone_ACU(sheet.content[0])];
        }
        const remappedTransitionKeysByTarget = new Map<string, string[]>();
        const hiddenTransitionCheckpoints: TableSheetCheckpointV2_ACU[] = [];
        if (activeTransition?.checkpoint.data && isObjectRecord_ACU(activeTransition.checkpoint.data)) {
          const transitionMergeState = deepClone_ACU(activeTransition.checkpoint.data) as Record<string, any>;
          const transitionIdentities = new Set<string>();
          for (const [key, sheet] of Object.entries(transitionMergeState)) {
            if (!key.startsWith('sheet_') || !isObjectRecord_ACU(sheet)) continue;
            for (const id of collectSheetIdentityCanonicals_ACU(sheet as Sheet_ACU)) transitionIdentities.add(id);
          }
          for (const sheetKey of checkpointSheets) {
            if (transitionMergeState[sheetKey]) continue;
            const tplSheet = checkpointData[sheetKey] as Sheet_ACU;
            if (collectSheetIdentityCanonicals_ACU(tplSheet).some(id => transitionIdentities.has(id))) {
              transitionMergeState[sheetKey] = deepClone_ACU(tplSheet);
            }
          }
          const transitionMerge = mergeLegacySheetIdentities_ACU(
            transitionMergeState as TableDataObject_ACU,
            checkpointSheets,
          );
          for (const remap of transitionMerge.remaps) {
            const list = remappedTransitionKeysByTarget.get(remap.toKey) || [];
            list.push(remap.fromKey);
            remappedTransitionKeysByTarget.set(remap.toKey, list);
          }
          for (const sheetKey of checkpointSheets) {
            const transitionSheet = transitionMergeState[sheetKey];
            if (isObjectRecord_ACU(transitionSheet) && Array.isArray(transitionSheet.content) && transitionSheet.content.length > 1) {
              const reconciled = reconcileRevealedSheetWithTemplate_ACU(
                deepClone_ACU(transitionSheet) as Sheet_ACU,
                checkpointData[sheetKey] as Sheet_ACU,
                sheetKey,
                storageMode,
              ).sheet;
              reconciled.uid = sheetKey;
              checkpointData[sheetKey] = reconciled;
              if (storageMode === 'sqlite') createSheetInsertPlan(reconciled);
            }
          }
          const checkpointSheetSet = new Set(checkpointSheets);
          const deletedSet = new Set(deletedSheetKeys);
          const aiFloor = countAiFloor_ACU(chat, target.index);
          for (const [extraKey, extraSheet] of Object.entries(transitionMergeState)) {
            if (!extraKey.startsWith('sheet_') || checkpointSheetSet.has(extraKey) || deletedSet.has(extraKey)) continue;
            if (!isObjectRecord_ACU(extraSheet) || !Array.isArray(extraSheet.content) || extraSheet.content.length === 0) {
              const sheetLabel = resolveSheetDisplayNameForError_ACU(
                extraKey,
                isObjectRecord_ACU(extraSheet) ? (extraSheet as Sheet_ACU) : undefined,
                options.guideData,
              );
              throw new Error(`预填表模板提交无法为过渡存档中的未声明表「${sheetLabel}」（${extraKey}）建立隐藏存档：表结构不完整。`);
            }
            const extraSchedule = sanitizeSheetScheduleSummaryV2_ACU(
              activeTransition.checkpoint.scheduleSummary?.[extraKey],
              { maxAiFloor: aiFloor, dropEmpty: true },
            );
            const hideCpResult = buildCanonicalSheetCheckpoint_ACU({
              createdAt,
              reason: 'schema_change',
              sheetKey: extraKey,
              data: deepClone_ACU(extraSheet) as Sheet_ACU,
              ...(extraSchedule ? { scheduleSummary: deepClone_ACU(extraSchedule) } : {}),
              event: { filledSheetKeys: [], changedSheetKeys: [extraKey], groupKeys: [] },
              baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
              context: { messageIndex: target.index, aiFloor, isolationKey },
            });
            if (!hideCpResult.checkpoint) {
              const sheetLabel = resolveSheetDisplayNameForError_ACU(extraKey, extraSheet as Sheet_ACU, options.guideData);
              throw new Error(`预填表模板提交无法为过渡存档中的未声明表「${sheetLabel}」（${extraKey}）建立隐藏存档：${hideCpResult.error}`);
            }
            hiddenTransitionCheckpoints.push({
              ...hideCpResult.checkpoint,
              timeline: {
                kind: 'sheet_hide',
                activateAtMessageIndex: target.index,
                afterSeq: 0,
              },
            });
          }
        }
        const transitionScheduleSummary = activeTransition?.checkpoint.scheduleSummary
          ? sanitizeScheduleSummaryMapV2_ACU(
            Object.fromEntries(
              checkpointSheets.flatMap((sheetKey) => {
                const candidateKeys = [sheetKey, ...(remappedTransitionKeysByTarget.get(sheetKey) || [])];
                const merged: Record<string, number> = {};
                for (const candidateKey of candidateKeys) {
                  const entry = activeTransition.checkpoint.scheduleSummary?.[candidateKey];
                  if (!entry || typeof entry !== 'object') continue;
                  for (const field of ['lastFilledAiFloor', 'lastChangedAiFloor', 'lastImportBaselineAiFloor', 'introductionFloor'] as const) {
                    const value = entry[field];
                    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
                      merged[field] = merged[field] === undefined ? value : Math.max(merged[field], value);
                    }
                  }
                }
                return Object.keys(merged).length > 0 ? [[sheetKey, merged]] : [];
              }),
            ),
            { maxAiFloor: countAiFloor_ACU(chat, target.index), dropEmptyEntries: true },
          )
          : undefined;
        const checkpointResult = buildCanonicalFullCheckpoint_ACU({
          createdAt,
          reason: 'init',
          data: checkpointData as TableDataObject_ACU,
          ...(transitionScheduleSummary && Object.keys(transitionScheduleSummary).length > 0 ? { scheduleSummary: transitionScheduleSummary } : {}),
          event: { filledSheetKeys: [], changedSheetKeys: checkpointSheets, groupKeys: [] },
          context: { messageIndex: target.index, aiFloor: countAiFloor_ACU(chat, target.index), isolationKey },
        });
        if (!checkpointResult.checkpoint) throw new Error(checkpointResult.error);

        const initialSheetCheckpoints: TableSheetCheckpointV2_ACU[] = [];
        for (const sheetKey of checkpointSheets) {
          const sheetSchedule = transitionScheduleSummary?.[sheetKey];
          const sheetCheckpointResult = buildCanonicalSheetCheckpoint_ACU({
            createdAt,
            reason: 'schema_change',
            sheetKey,
            data: checkpointData[sheetKey] as Sheet_ACU,
            ...(sheetSchedule ? { scheduleSummary: deepClone_ACU(sheetSchedule) } : {}),
            event: { filledSheetKeys: [], changedSheetKeys: [sheetKey], groupKeys: [] },
            baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
            context: { messageIndex: target.index, aiFloor: countAiFloor_ACU(chat, target.index), isolationKey },
          });
          if (!sheetCheckpointResult.checkpoint) throw new Error(sheetCheckpointResult.error);
          initialSheetCheckpoints.push(sheetCheckpointResult.checkpoint);
        }

        const isolatedData = cloneIsolatedData_ACU(target.message) as Record<string, any>;
        const frame = getOrInitV2Frame_ACU(isolatedData, isolationKey, target.index);
        archiveSameFloorTransitionCheckpoints_ACU(isolatedData[isolationKey], target.index, createdAt);
        frame.checkpoint = checkpointResult.checkpoint;
        frame.perSheetCheckpoints = Object.fromEntries(initialSheetCheckpoints.map(checkpoint => [checkpoint.sheetKey, checkpoint]));
        delete frame.sheetTimelineEvents;
        if (hiddenTransitionCheckpoints.length > 0) {
          appendFrameSheetTimelineEvents_ACU(frame, hiddenTransitionCheckpoints);
        }
        frame.logEntries = [];
        frame.headRevision = buildCommitRevision_ACU('checkpoint', generateEntryId_ACU());
        const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
          beforeChat: chat,
          afterChat: buildCandidateChatWithIsolatedDataOverrides_ACU(chat, new Map([[target.index, isolatedData]])),
          isolationKey,
          policy: 'invalidate_only',
          source: 'template_assistant',
          targetIndex: target.index,
        });
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        target.message.TavernDB_ACU_IsolatedData = isolatedData;
        rollbackSwipePatchesPreFill = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
        writeMessageIdentity_ACU(target.message, {
          enabled: settings_ACU.dataIsolationEnabled,
          code: settings_ACU.dataIsolationCode,
        });
        const guideUpdated = setChatSheetGuideDataForIsolationKey_ACU(isolationKey, options.guideData, {
          reason: options.reason || 'visualizer_v2_template_only',
          syncTemplateScope: true,
          templateSource: templateSnapshot,
          presetName: options.presetName,
          source: options.source,
          updatedAt: createdAt,
        });
        if (!guideUpdated) throw new Error('预填表模板提交无法原子写入 guideData 与 template scope。');
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        rollbackMaterialCheckpoint = beginMaterialCheckpointSync_ACU(chat, target.index);
        await saveChatToHostStrict_ACU();
        return { saved: true, mode: 'v2_commit', messageIndex: target.index, checkpoints: initialSheetCheckpoints, removedNullRowCount: 0 };
      } catch (error: any) {
        const primaryError = error?.message || String(error);
        if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
          throw new Error(`${primaryError}；期间聊天已切换，未改动当前聊天内存且未执行补偿保存`);
        }
        rollbackMaterialCheckpoint?.();
        rollbackSwipePatchesPreFill?.();
        restoreTemplateDeleteMessageSnapshots_ACU(messageSnapshots);
        setChatScopedConfigContainer_ACU(chat, previousScopeContainer);
        setChatSheetGuideContainer_ACU(chat, previousGuideContainer);
        try {
          await saveChatToHostStrict_ACU();
        } catch (rollbackError: any) {
          throw new Error(`${primaryError}；回滚保存也失败：${rollbackError?.message || String(rollbackError)}`);
        }
        throw error;
      }
    }

    // 目标楼层缺合法 V2 frame 时按 getOrInitV2Frame_ACU 语义初始化空 frame。
    // 但必须区分"缺 frame"（可初始化）与"frame 畸形"（必须先修复）：
    // 有 V2 历史 marker（hasV2TableHistoryEvidence_ACU=true）却非合法 V2，
    // 说明是损坏的存储痕迹，绝不能当作缺 frame 静默初始化覆盖。
    const targetTagData = readIsolatedTagData_ACU(target.message, isolationKey);
    if (targetTagData !== null
      && !isV2TagData_ACU(targetTagData)
      && hasV2TableHistoryEvidence_ACU(targetTagData)) {
      throw new Error('当前楼层模板提交检测到目标 AI 楼层存在损坏的 V2 storage frame；请先完成修复迁移。');
    }

    const messageSnapshots = snapshotTemplateDeleteMessages_ACU(chat, deletedSheetKeys.length > 0);
    const previousScopeContainer = cloneOptionalJson_ACU(peekChatScopedConfigContainer_ACU(chat));
    const previousGuideContainer = cloneOptionalJson_ACU(peekChatSheetGuideContainer_ACU(chat));
    let primarySaveAttempted = false;
    let sharedStateMutated = false;
    let convergenceRootSnapshot: { message: any; hadIsolatedData: boolean; isolatedData: unknown } | null = null;
    let convergenceRootOverride: { index: number; isolatedData: Record<string, any> } | null = null;
    let purgedMessageCount = 0;
    let hardDeleteCheckpointCreated = false;
    let rollbackMaterialCheckpoint: (() => void) | null = null;
    let rollbackSwipePatchesMain: (() => void) | null = null;

    try {
    const introductionSheets = new Map<string, Sheet_ACU>();
    const rebaseSheets = new Map<string, Sheet_ACU>();
    const revealSheets = new Map<string, Sheet_ACU>();
    const hideSheetKeys = new Set<string>();
    const targetNames = new Map<string, string>();
    let removedNullRowCount = 0;
    for (const change of requestedChanges) {
      if (change.kind === 'hide') {
        hideSheetKeys.add(change.sheetKey);
        continue;
      }
      const targetSheetData = deepClone_ACU(change.kind === 'operations' ? change.targetSheetData : change.sheetData);
      targetNames.set(change.sheetKey, targetSheetData.name);
      // introduction 允许两种形态：header-only 空壳（首次填表前可改结构），
      // 或模板自带数据的整表（作者已定义初始格式，引入时即落盘）。
      if (change.kind === 'introduction' && !Array.isArray(targetSheetData.content?.[0])) {
        throw new Error(`V2 sheet introduction requires a header row: sheetKey=${change.sheetKey}.`);
      }
      const normalization = normalizeCanonicalTableRows_ACU({ [change.sheetKey]: targetSheetData });
      removedNullRowCount += normalization.removedRows.length;
      if (normalization.errors.length > 0) {
        throw new Error(`V2 当前楼层模板提交行标识不合法：${formatCanonicalRowIssues_ACU(normalization.errors)}`);
      }
      const headers = targetSheetData.content?.[0];
      if (!Array.isArray(headers) || headers[0] !== 'row_id') {
        throw new Error(`V2 当前楼层模板提交缺少 row_id 表头：${change.sheetKey}。`);
      }
      if (storageMode === 'sqlite') {
        if (!targetSheetData.sourceData || typeof targetSheetData.sourceData !== 'object') targetSheetData.sourceData = {} as any;
        if (!String(targetSheetData.sourceData.ddl || '').trim()) {
          targetSheetData.sourceData.ddl = generateDDL(targetSheetData, targetSheetData.uid || change.sheetKey);
        }
        const ddlValidation = validateDDLTextAgainstHeaders_ACU(targetSheetData.sourceData.ddl, headers);
        if (!ddlValidation.valid) {
          throw new Error(`V2 当前楼层模板提交 DDL 无法 strict hydrate：${change.sheetKey}：${ddlValidation.message}`);
        }
        createSheetInsertPlan(targetSheetData);
      }
      if (change.kind === 'introduction') introductionSheets.set(change.sheetKey, targetSheetData);
      else if (change.kind === 'rebase') rebaseSheets.set(change.sheetKey, targetSheetData);
      else if (change.kind === 'reveal') revealSheets.set(change.sheetKey, targetSheetData);
    }

    let isolatedData = cloneIsolatedData_ACU(target.message) as Record<string, any>;
    // 缺 frame 时由 getOrInitV2Frame_ACU 初始化空 frame（version:2, logEntries:[]），
    // 保留既有 summaryVectorIndexState / summaryVectorIndexManifest。
    const frame = getOrInitV2Frame_ACU(isolatedData, isolationKey, target.index);
    if (!isV2TagData_ACU(isolatedData[isolationKey])) {
      throw new Error('目标 V2 storage frame 在模板提交准备期间发生变化。');
    }
    const activeReplay = await loadTableStateFromFramesV2Detailed_ACU(chat, isolationKey, { maxMessageIndex: target.index, updateRuntimeState: false });
    assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
    if (!activeReplay) {
      throw new Error('V2 当前楼层模板提交无法解析 active full checkpoint replay state。');
    }
    // 收敛会清空候选 frame 的 per-sheet checkpoints；先按目标 key 捕获不可变副本，
    // 仅供同楼层 reveal 在 bounded replay 找不到可见来源时使用。
    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: target.index });
    const aggregatedHistorySheets = collectAggregatedHistorySheets_ACU(chat, isolationKey, target.index);
    const relatedKeysBySheet = new Map<string, Set<string>>();
    const excludedHiddenKeysBySheet = new Map<string, ReadonlySet<string>>();
    const targetPhysicalNamesBySheet = new Map<string, Set<string>>();
    const revealCheckpointSources = new Map<string, unknown>();
    for (const change of requestedChanges.filter(item => item.kind === 'introduction' || item.kind === 'reveal')) {
      if (change.kind !== 'introduction' && change.kind !== 'reveal') continue;
      let excludedHiddenKeys = change.kind === 'introduction'
        ? normalizeExcludedHiddenSheetKeys_ACU(change.excludedHiddenSheetKeys)
        : undefined;
      if (change.kind === 'introduction') {
        // 提交层 introduction 兜底：仍在用且当前显示名不同的表，绝不得仅凭旧别名被新表改绑；
        // 当前名完全相同的旧键表不在此排除，沿用现有行为。
        const incomingCanonicalName = canonicalizeDisplayName_ACU(change.sheetData?.name);
        const activeDifferentNameKeys: string[] = [];
        for (const [activeKey, activeSheet] of Object.entries(activeReplay.data)) {
          if (!activeKey.startsWith('sheet_') || activeKey === change.sheetKey || !isObjectRecord_ACU(activeSheet)) continue;
          // 同批改名后，不能再把改名前的表当成新表的历史来源。
          const activeCanonicalName = canonicalizeDisplayName_ACU(targetNames.get(activeKey) ?? (activeSheet as Sheet_ACU).name);
          if (!incomingCanonicalName || activeCanonicalName !== incomingCanonicalName) {
            activeDifferentNameKeys.push(activeKey);
          }
        }
        if (activeDifferentNameKeys.length > 0) {
          excludedHiddenKeys = new Set<string>([...(excludedHiddenKeys || []), ...activeDifferentNameKeys]);
        }
      }
      if (excludedHiddenKeys) excludedHiddenKeysBySheet.set(change.sheetKey, excludedHiddenKeys);
      const relatedKeys = collectLogicalHistorySheetKeys_ACU(
        chat, isolationKey, target.index, change.sheetKey, change.sheetData, aggregatedHistorySheets, excludedHiddenKeys,
      );
      relatedKeysBySheet.set(change.sheetKey, relatedKeys);
      targetPhysicalNamesBySheet.set(
        change.sheetKey,
        collectTargetPhysicalTableNames_ACU(change.sheetKey, relatedKeys, change.sheetData, aggregatedHistorySheets),
      );
      const checkpoint = getLatestFrameSheetCheckpoint_ACU(frame, change.sheetKey);
      if (checkpoint !== undefined) revealCheckpointSources.set(change.sheetKey, deepClone_ACU(checkpoint));
    }
    if (activeReplay.requiresCheckpointConvergence || activeReplay.compatibilityRepairs?.length) {
      // F2：同 persist 写前门——宽容回放结果不是严格可写历史，模板提交直接失败。
      if (activeReplay.baseKind === 'compat_tolerant_replay') {
        const compatError = new Error(`V2 当前楼层模板提交检测到聊天历史仅可经兼容宽容回放读出（严格回放失败：${activeReplay.legacyToleranceDiagnosis?.strictError || '未知错误'}），不能继续写入；请重新发起模板操作以在当前操作处修复历史，或先到「数据管理」页导出原始数据帧备份。`) as Error & { archiveEligible?: boolean };
        compatError.archiveEligible = true;
        throw compatError;
      }
      if (!activeReplay.compatibilityRepairs?.length
        || hasStructuralReplayCompatibilityRepairs_ACU(activeReplay.compatibilityRepairs)) {
        const affectedSheetKeys = [...new Set((activeReplay.compatibilityRepairs || []).map(repair => repair.sheetKey))];
        const repairError = new Error(
          `V2 当前楼层模板提交检测到结构性 replay repair，不能自动收敛或继续写入：${affectedSheetKeys.join('、') || '未知 Sheet'}。`,
        ) as Error & { archiveEligible?: boolean };
        repairError.archiveEligible = true;
        throw repairError;
      }
      const invariantViolation = assertSingleActiveFullCheckpointV2_ACU(
        chat,
        isolationKey,
        'commitCurrentFloorTemplateChanges_ACU:convergence',
      );
      if (invariantViolation) throw new Error(invariantViolation);
      if (!latestFullCheckpoint) {
        throw new Error('V2 当前楼层模板提交收敛缺少既有 full checkpoint 根，已拒绝。');
      }
      const anchorData = resolveConvergenceAnchorSheetData_ACU(
        chat,
        isolationKey,
        activeReplay.compatibilityRepairs || [],
      );
      if (anchorData.error) {
        throw new Error(anchorData.error);
      }
      // 同一隔离键同一时刻只有一个 full checkpoint：convergence 只在既有 full 根帧
      // 写 per-sheet 锚点（untimed），绝不第二个 full，否则回放根被抢占。
      // recoveryBackup 必须备份收敛前的原始帧（不含锚点），证据不掺入本次修改。
      const previousFrame = deepClone_ACU(frame);
      const rootIsolatedData = latestFullCheckpoint.index === target.index
        ? isolatedData
        : cloneIsolatedData_ACU(chat[latestFullCheckpoint.index]) as Record<string, any>;
      const rootFrame = getOrInitV2Frame_ACU(rootIsolatedData, isolationKey, latestFullCheckpoint.index);
      const rootWrite = writeSheetAnchorCheckpointsToFrame_ACU(
        rootFrame,
        anchorData.bySheetKey,
        createdAt,
        undefined,
        { messageIndex: latestFullCheckpoint.index, aiFloor: countAiFloor_ACU(chat, latestFullCheckpoint.index), isolationKey },
      );
      if (rootWrite.ok === false) {
        throw new Error(rootWrite.error);
      }
      if (latestFullCheckpoint.index !== target.index) {
        // 根帧不在当前目标：先保留在内存候选覆写中，待候选回放核对通过后再与目标帧一起挂回真实消息。
        convergenceRootOverride = { index: latestFullCheckpoint.index, isolatedData: rootIsolatedData };
      } else {
        // 根帧即目标帧：锚点已写入 frame（isolatedData 同一对象），无需额外挂回。
        isolatedData = rootIsolatedData;
      }
      const tagData = isolatedData[isolationKey];
      if (!isV2TagData_ACU(tagData)) {
        throw new Error('V2 当前楼层模板提交在 provisional 收敛准备期间缺少有效 storage frame。');
      }
      tagData.recoveryBackup = {
        version: 1,
        createdAt,
        recoveryKind: 'temporary_sheet_anchor_convergence',
        sourceMessageIndex: target.index,
        storageFrame: previousFrame,
      } satisfies TableV2RecoveryBackup_ACU;
      logDebug_ACU(`[V2 Persist] 当前楼层模板提交已在既有 full 根帧收敛 provisional Sheet 补锚：messageIndex=${target.index}, rootIndex=${latestFullCheckpoint.index}。`);

    }
    const activeReplayState = activeReplay.data;
    const revealLookupChat = convergenceRootOverride
      ? buildCandidateChatWithIsolatedDataOverrides_ACU(
        chat,
        new Map<number, unknown>([[convergenceRootOverride.index, convergenceRootOverride.isolatedData]]),
      )
      : chat;
    const checkpoints: TableSheetCheckpointV2_ACU[] = [];
    const commitBatchId = generateCommitBatchId_ACU();
    const currentAiFloor = countAiFloor_ACU(chat, target.index);
    const scheduleSummaryBySheet = sanitizeScheduleSummaryMapV2_ACU(
      collectScheduleSummaryFromFramesV2_ACU(chat, isolationKey, { maxMessageIndex: target.index }),
    );
    const columnChanges: Array<{ key: string; before: Sheet_ACU; after: Sheet_ACU; operations: TableMutationOperationV2_ACU[] }> = [];
    const targetFrameLastLogSeq = getFrameMutationBaseSeq_ACU(frame, chat, isolationKey, target.index, isolatedData[isolationKey]);
    // reveal 目标集合：包括显式 reveal change，以及"introduction 但历史存在(active 无)"自动转 reveal 的 sheetKey。
    const revealDataBySheet = new Map<string, Sheet_ACU>();
    const revealKeyBySheet = new Map<string, string>();
    const revealSourceMessageIndexBySheet = new Map<string, number>();
    const revealFallbackScheduleBySheet = new Map<string, Record<string, any>>();
    for (const change of requestedChanges.filter(item => item.kind === 'introduction')) {
      // 是否“仍活跃”只由 replay 后的 active state 判定。
      //
      // perSheetCheckpoints 只是历史痕迹：表可能经由 hide、data_replace 或早期删除逻辑
      // 离开 active state，却仍留下一个没有 hide timeline 的 sheet checkpoint。
      // 把这种痕迹当作“仍活跃”，会让重新切回带该表的模板时走不到下面的唤醒分支，
      // 被误判成“重复引入”直接拒绝。历史里存在过的表由 history evidence 分支负责唤醒。
      const activeHas = Object.prototype.hasOwnProperty.call(activeReplayState, change.sheetKey);
      const relatedKeys = relatedKeysBySheet.get(change.sheetKey) ?? new Set([change.sheetKey]);
      const excludedHiddenKeys = excludedHiddenKeysBySheet.get(change.sheetKey);
      const targetPhysicalNames = targetPhysicalNamesBySheet.get(change.sheetKey);
      const sheetName = resolveSheetDisplayNameForError_ACU(change.sheetKey, change.sheetData, options.guideData);
      const historyEvidence = introductionHistoryEvidence_ACU(
        chat, isolationKey, target.index, change.sheetKey, relatedKeys, targetPhysicalNames, excludedHiddenKeys,
      );
      logDebug_ACU(`[V2 Persist] introduction_lifecycle_decision: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, activeHas=${activeHas}, history=${historyEvidence.status}, indeterminateScope=${historyEvidence.indeterminateScope || 'none'}, historyMessageIndex=${historyEvidence.messageIndex ?? 'none'}, historyArtifact=${historyEvidence.artifactKind || 'none'}。`);
      if (activeHas) {
        // 仍活跃：既非全新，也非可恢复的隐藏表。绝不能让模板 introduction 覆盖活数据。
        // 正常的 stale plan 应先被 baseRevision 拦截；保留这里作为跨入口/异常状态的最终保险。
        logDebug_ACU(`[V2 Persist] active_introduction_conflict: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, messageIndex=${target.index}, baseRevision=${options.baseRevision ?? transactionContext.baseRevision ?? 'unknown'}。`);
        throw new Error(
          `V2 active_introduction_conflict: 当前模板计划尝试将仍在使用的表作为新表引入，已拒绝覆盖已有数据：sheetKey=${change.sheetKey}，requestId=${options.requestId || 'unknown'}。请重新读取当前表格后重试。`,
        );
      }
      // ROOT 节点：当前回放起点及之后的结构损坏必须立即停止且零写入。
      if (historyEvidence.status === 'indeterminate' && historyEvidence.indeterminateScope !== 'before_root_target_corrupt') {
        const detail = buildV2HistoryBlockDetail_ACU(chat, {
          code: 'history_indeterminate',
          sheetKey: change.sheetKey,
          sheetName,
          messageIndex: historyEvidence.messageIndex,
          artifactKind: historyEvidence.artifactKind,
          indeterminateScope: 'at_or_after_root',
          reason: historyEvidence.reason || '当前回放起点及之后存在损坏的历史记录',
        });
        logDebug_ACU(`[V2 Persist] history_indeterminate: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, sheetName=${detail.sheetName || ''}, messageIndex=${detail.messageIndex ?? 'unknown'}, artifact=${detail.artifactKind || 'unknown'}, reason=${detail.reason}。`);
        throw new V2HistoryBlockError_ACU(formatV2HistoryBlockErrorMessage_ACU(detail), detail);
      }
      const isPreRootTargetCorrupt = historyEvidence.status === 'indeterminate'
        && historyEvidence.indeterminateScope === 'before_root_target_corrupt';
      if (historyEvidence.status === 'present' || historyEvidence.status === 'may_exist' || isPreRootTargetCorrupt) {
        // present：历史确实曾有该表（可恢复的隐藏表）。
        // before_root_target_corrupt：回放起点之前存在明确指向目标表的坏记录，先检查是否已有
        //   其他可信恢复来源（如隐藏快照）；找不到可信恢复来源时必须拦截，不得当作新空表。
        // may_exist：只有归属未知的全局 artifact（sql_batch / table_edit_dsl），
        //   无法证明也无法证伪。只有 bounded replay 在全部历史边界都找不到该表可见数据时，
        //   才可安全回落 introduction。
        const preferredHideCheckpoint = getLatestFrameSheetCheckpoint_ACU(frame, change.sheetKey);
        const revealSource = await resolveRevealSource_ACU(
          revealLookupChat,
          isolationKey,
          target.index,
          change.sheetKey,
          preferredHideCheckpoint,
          revealCheckpointSources.get(change.sheetKey),
          { definition: change.sheetData, lifecycle, mode: 'introduction', excludedSheetKeys: excludedHiddenKeys },
        );
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        if (revealSource.status === 'resolved') {
          // 能定位到可信历史可见数据 → 恢复旧表及其进度。
          logDebug_ACU(`[V2 Persist] reveal_source_resolved: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, sourceKind=${revealSource.sourceKind}, sourceMessageIndex=${revealSource.messageIndex}。`);
          revealDataBySheet.set(change.sheetKey, revealSource.sheetData);
          const resolvedSheetKey = revealSource.sheetKey ?? change.sheetKey;
          revealKeyBySheet.set(change.sheetKey, resolvedSheetKey);
          if (typeof revealSource.messageIndex === 'number' && Number.isInteger(revealSource.messageIndex)) {
            revealSourceMessageIndexBySheet.set(change.sheetKey, revealSource.messageIndex);
          }
          const provenKeys = new Set<string>([resolvedSheetKey, ...(revealSource.sourceSheetKeys || [])]);
          const fallbackSchedule = findFallbackScheduleSummaryForReveal_ACU(
            chat,
            isolationKey,
            target.index,
            provenKeys,
            preferredHideCheckpoint,
            revealCheckpointSources.get(change.sheetKey),
          );
          if (fallbackSchedule) revealFallbackScheduleBySheet.set(resolvedSheetKey, fallbackSchedule);
          continue;
        }
        if (isPreRootTargetCorrupt) {
          const detail = buildV2HistoryBlockDetail_ACU(chat, {
            code: 'history_indeterminate',
            sheetKey: change.sheetKey,
            sheetName,
            messageIndex: historyEvidence.messageIndex,
            artifactKind: historyEvidence.artifactKind,
            indeterminateScope: 'before_root_target_corrupt',
            reason: historyEvidence.reason || '回放起点之前存在指向目标表的损坏记录且无可信恢复来源',
          });
          logDebug_ACU(`[V2 Persist] history_indeterminate: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, sheetName=${detail.sheetName || ''}, messageIndex=${detail.messageIndex ?? 'unknown'}, artifact=${detail.artifactKind || 'unknown'}, reason=${detail.reason}。`);
          throw new V2HistoryBlockError_ACU(formatV2HistoryBlockErrorMessage_ACU(detail), detail);
        }
        if (revealSource.status === 'indeterminate') {
          const detail = buildV2HistoryBlockDetail_ACU(chat, {
            code: 'reveal_source_indeterminate',
            sheetKey: change.sheetKey,
            sheetName,
            messageIndex: revealSource.messageIndex ?? historyEvidence.messageIndex ?? target.index,
            reason: revealSource.reason,
          });
          logDebug_ACU(`[V2 Persist] reveal_source_indeterminate: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, historyMessageIndex=${detail.messageIndex ?? 'unknown'}, reason=${detail.reason}。`);
          throw new V2HistoryBlockError_ACU(formatV2HistoryBlockErrorMessage_ACU(detail), detail);
        }
        // revealSource.status === 'not_found'
        if (historyEvidence.status === 'present') {
          // 完好记录证明目标表曾存在，但找不到可信数据：必须拦截，不得当成新空表。
          const detail = buildV2HistoryBlockDetail_ACU(chat, {
            code: 'reveal_source_missing',
            sheetKey: change.sheetKey,
            sheetName,
            messageIndex: historyEvidence.messageIndex,
            artifactKind: historyEvidence.artifactKind,
            reason: '历史记录表明该表曾存在，但无法定位可信恢复来源，已拒绝当作新空表写入',
          });
          logDebug_ACU(`[V2 Persist] reveal_source_missing: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, historyMessageIndex=${detail.messageIndex ?? 'unknown'}。`);
          throw new V2HistoryBlockError_ACU(formatV2HistoryBlockErrorMessage_ACU(detail), detail);
        }
        // may_exist + not_found：bounded replay 已扫过全部历史边界且该表从未可见，
        // 说明那条全局 artifact 并未真的建立过该表。此时按全新表 introduction 处理
        // 不会覆盖任何真实数据，落到下面的 introduction 分支。
        logDebug_ACU(`[V2 Persist] may_exist_falls_back_to_introduction: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, historyMessageIndex=${historyEvidence.messageIndex ?? 'unknown'}。`);
      }
      // 真正全新表：走 introduction。
      const existingCheckpoint = frame.perSheetCheckpoints?.[change.sheetKey];
      if (existingCheckpoint && Number(existingCheckpoint.createdAt) > createdAt) {
        throw new Error(`V2 sheet checkpoint cannot replace a newer checkpoint: sheetKey=${change.sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${createdAt}.`);
      }
      const scheduleSummary = sanitizeSheetScheduleSummaryV2_ACU(scheduleSummaryBySheet[change.sheetKey], {
        maxAiFloor: currentAiFloor,
        dropEmpty: true,
      }) ?? {};
      const baseline = introductionBaselineAiFloor_ACU(currentAiFloor, target.index, latestFullCheckpoint?.index, scheduleSummary);
      if (baseline) {
        scheduleSummary.lastImportBaselineAiFloor = baseline;
        // 同次删表会改建完整存档，需另存加入层；单表快照仍由引入事件标识。
        scheduleSummaryBySheet[change.sheetKey] = { ...scheduleSummary, introductionFloor: baseline };
      }
      checkpoints.push({
        kind: 'sheet_full',
        createdAt,
        reason: 'schema_change',
        commitBatchId,
        sheetKey: change.sheetKey,
        data: introductionSheets.get(change.sheetKey)!,
        ...(Object.keys(scheduleSummary).length ? { scheduleSummary: deepClone_ACU(scheduleSummary) } : {}),
        event: { filledSheetKeys: [], changedSheetKeys: [change.sheetKey] },
        timeline: {
          kind: 'sheet_introduction' as const,
          activateAtMessageIndex: target.index,
          afterSeq: targetFrameLastLogSeq,
        },
        baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
      });
    }

    // 显式 reveal change：恢复"离开时最新可信数据"。
    // 协调器只带模板结构（可能是 header-only 空壳），数据恢复必须以历史为准：
    // 优先使用生命周期派生的最后 hide checkpoint（data 保留退出前完整数据），
    // 缺失时退回逐边界 bounded replay（兼容旧历史）；两者都不可信才 fail-closed；
    // 仅当历史上完全不存在该表（not_found）时才回退 caller 的模板结构（语义同 introduction）。
    for (const change of requestedChanges.filter(item => item.kind === 'reveal')) {
      const sheetName = resolveSheetDisplayNameForError_ACU(change.sheetKey, change.sheetData, options.guideData);
      const preferredHideCheckpoint = getLatestFrameSheetCheckpoint_ACU(frame, change.sheetKey);
      const revealSource = await resolveRevealSource_ACU(
        revealLookupChat,
        isolationKey,
        target.index,
        change.sheetKey,
        preferredHideCheckpoint,
        revealCheckpointSources.get(change.sheetKey),
        { definition: change.sheetData, lifecycle, mode: 'reveal' },
      );
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      if (revealSource.status === 'resolved') {
        logDebug_ACU(`[V2 Persist] reveal_source_resolved: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, sourceKind=${revealSource.sourceKind}, sourceMessageIndex=${revealSource.messageIndex}。`);
        revealDataBySheet.set(change.sheetKey, revealSource.sheetData);
        const resolvedSheetKey = revealSource.sheetKey ?? change.sheetKey;
        revealKeyBySheet.set(change.sheetKey, resolvedSheetKey);
        if (typeof revealSource.messageIndex === 'number' && Number.isInteger(revealSource.messageIndex)) {
          revealSourceMessageIndexBySheet.set(change.sheetKey, revealSource.messageIndex);
        }
        const provenKeys = new Set<string>([resolvedSheetKey, ...(revealSource.sourceSheetKeys || [])]);
        const fallbackSchedule = findFallbackScheduleSummaryForReveal_ACU(
          chat,
          isolationKey,
          target.index,
          provenKeys,
          preferredHideCheckpoint,
          revealCheckpointSources.get(change.sheetKey),
        );
        if (fallbackSchedule) revealFallbackScheduleBySheet.set(resolvedSheetKey, fallbackSchedule);
        continue;
      }
      if (revealSource.status === 'indeterminate') {
        const detail = buildV2HistoryBlockDetail_ACU(chat, {
          code: 'reveal_source_indeterminate',
          sheetKey: change.sheetKey,
          sheetName,
          messageIndex: revealSource.messageIndex ?? target.index,
          reason: revealSource.reason,
        });
        logDebug_ACU(`[V2 Persist] reveal_source_indeterminate: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, messageIndex=${detail.messageIndex ?? 'unknown'}, reason=${detail.reason}。`);
        throw new V2HistoryBlockError_ACU(formatV2HistoryBlockErrorMessage_ACU(detail), detail);
      }
      // not_found：历史上从未见过该表。显式 reveal 通常由协调器在 hidden 生命周期下生成，
      // 理论上不应走到这里；但为兼容异常/旧历史，回退 caller 模板结构（等价 introduction）。
      logDebug_ACU(`[V2 Persist] reveal_source_missing_fallback: requestId=${options.requestId || 'unknown'}, sheetKey=${change.sheetKey}, 使用 caller 模板结构作为全新表。`);
      revealDataBySheet.set(change.sheetKey, revealSheets.get(change.sheetKey)!);
    }

    // 统一写入 reveal checkpoint（timeline: sheet_reveal，回放语义同 rebase）。
    for (const [requestedKey, revealData] of revealDataBySheet) {
      const sheetKey = revealKeyBySheet.get(requestedKey) ?? requestedKey;
      const isAlreadyActive = Object.prototype.hasOwnProperty.call(activeReplayState, sheetKey);
      if (sheetKey === requestedKey && isAlreadyActive) {
        throw new Error(`V2 sheet reveal requires a hidden sheet: sheetKey=${sheetKey} 仍存在于 active checkpoint state。`);
      }
      const revealTemplateStructure = revealSheets.get(requestedKey) ?? introductionSheets.get(requestedKey);
      if (isAlreadyActive && sheetKey !== requestedKey) {
        const activeSheet = activeReplayState[sheetKey] as Sheet_ACU | undefined;
        const activeName = canonicalizeDisplayName_ACU(activeSheet?.name);
        const requestedName = canonicalizeDisplayName_ACU(revealTemplateStructure?.name ?? revealData.name);
        if (!activeName || !requestedName || activeName !== requestedName) {
          throw new Error(`V2 sheet introduction 拒绝仅凭旧别名改绑到仍在用的不同名表：requestedKey=${requestedKey}, activeKey=${sheetKey}。`);
        }
      }
      const existingCheckpoint = frame.perSheetCheckpoints?.[sheetKey];
      if (existingCheckpoint && Number(existingCheckpoint.createdAt) > createdAt) {
        throw new Error(`V2 sheet checkpoint cannot replace a newer checkpoint: sheetKey=${sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${createdAt}.`);
      }
      // reveal 后列级再协调（S1-4）：恢复的是"离开时最新状态"，休眠期间模板可能已演进
      // （加列/减列/改名）。落盘前把恢复数据 rebase 到当前模板列集——匹配列继承数据、
      // 新列按契约填充、模板缺失列进尾部隐藏列（列级休眠，数据不删）。
      // not_found 回退时 revealData 就是模板结构本身（同一对象引用），无需再协调。
      let effectiveRevealData = revealData;
      if (revealTemplateStructure && revealTemplateStructure !== revealData) {
        const hiddenValidation = validateHiddenRestoreSourceSheet_ACU(revealData, sheetKey, storageMode);
        if (!hiddenValidation.valid) {
          const reason = `reveal 恢复数据不合法（${sheetKey}）：${hiddenValidation.reason}`;
          const detail = buildV2HistoryBlockDetail_ACU(chat, {
            code: 'reveal_source_indeterminate',
            sheetKey,
            sheetName: resolveSheetDisplayNameForError_ACU(sheetKey, revealTemplateStructure, options.guideData),
            messageIndex: revealSourceMessageIndexBySheet.get(requestedKey) ?? target.index,
            reason,
          });
          logDebug_ACU(`[V2 Persist] reveal_source_invalid_data: requestId=${options.requestId || 'unknown'}, sheetKey=${detail.sheetKey}, messageIndex=${detail.messageIndex ?? 'unknown'}, reason=${detail.reason}。`);
          throw new V2HistoryBlockError_ACU(reason, detail);
        }
        // 旧隐藏表自身已单独校验完好，此处异常属于与新模板的表头/DDL/结构冲突，
        // 原样抛出具体结构错误，不归入 reveal_source_indeterminate。
        const rebase = reconcileRevealedSheetWithTemplate_ACU(revealData, revealTemplateStructure, sheetKey, storageMode);
        effectiveRevealData = rebase.sheet;
        columnChanges.push({ key: sheetKey, before: revealData, after: effectiveRevealData, operations: [] });
        // 与其他 targetSheetData 同一关卡：协调结果必须能构造合法 hydrate 映射。
        if (storageMode === 'sqlite') createSheetInsertPlan(effectiveRevealData);
        logDebug_ACU(`[V2 Persist] reveal_rebase: requestId=${options.requestId || 'unknown'}, sheetKey=${sheetKey}, inherited=${rebase.audit.inheritedColumns.length}, added=${rebase.audit.addedColumns.length}, hidden=${rebase.audit.hiddenColumns.length}, changed=${rebase.changed}。`);
      }
      if (requestedKey !== sheetKey) {
        effectiveRevealData.sourceData = { ...effectiveRevealData.sourceData,
          tableAliases: [...new Set([...(effectiveRevealData.sourceData?.tableAliases || []), requestedKey])],
        };
      }
      const primaryScheduleSummary = sanitizeSheetScheduleSummaryV2_ACU(scheduleSummaryBySheet[sheetKey], {
        maxAiFloor: currentAiFloor,
        dropEmpty: true,
      });
      const scheduleSummary = primaryScheduleSummary ?? revealFallbackScheduleBySheet.get(sheetKey);
      checkpoints.push({
        kind: 'sheet_full',
        createdAt,
        reason: 'schema_change',
        commitBatchId,
        sheetKey,
        data: effectiveRevealData,
        ...(scheduleSummary ? { scheduleSummary: deepClone_ACU(scheduleSummary) } : {}),
        event: { filledSheetKeys: [], changedSheetKeys: [sheetKey] },
        timeline: {
          kind: Object.prototype.hasOwnProperty.call(activeReplayState, sheetKey) ? 'sheet_rebase' as const : 'sheet_reveal' as const,
          activateAtMessageIndex: target.index,
          afterSeq: targetFrameLastLogSeq,
        },
        baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
      });
    }

    for (const change of requestedChanges.filter(item => item.kind === 'rebase')) {
      if (
        !Object.prototype.hasOwnProperty.call(activeReplayState, change.sheetKey)
      ) {
        throw new Error(`V2 sheet rebase requires an existing sheet: sheetKey=${change.sheetKey} is absent from the active checkpoint state.`);
      }
      if (deletedSheetKeys.includes(change.sheetKey)) {
        throw new Error(`V2 sheet rebase 不能与删除同一 sheetKey 组合：${change.sheetKey}。`);
      }
      const existingCheckpoint = frame.perSheetCheckpoints?.[change.sheetKey];
      if (existingCheckpoint && Number(existingCheckpoint.createdAt) > createdAt) {
        throw new Error(`V2 sheet checkpoint cannot replace a newer checkpoint: sheetKey=${change.sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${createdAt}.`);
      }
      const scheduleSummary = sanitizeSheetScheduleSummaryV2_ACU(scheduleSummaryBySheet[change.sheetKey]);
      checkpoints.push({
        kind: 'sheet_full',
        createdAt,
        reason: 'schema_change',
        commitBatchId,
        sheetKey: change.sheetKey,
        data: rebaseSheets.get(change.sheetKey)!,
        ...(scheduleSummary ? { scheduleSummary: deepClone_ACU(scheduleSummary) } : {}),
        event: { filledSheetKeys: [], changedSheetKeys: [change.sheetKey] },
        timeline: {
          kind: 'sheet_rebase' as const,
          activateAtMessageIndex: target.index,
          afterSeq: targetFrameLastLogSeq,
        },
        baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
      });
    }

    // hide：将当前可见的表标记隐藏，数据完整保留在 checkpoint.data，不 purge。
    for (const sheetKey of hideSheetKeys) {
      if (deletedSheetKeys.includes(sheetKey)) {
        throw new Error(`V2 sheet hide 不能与删除同一 sheetKey 组合：${sheetKey}。`);
      }
      // hide 的语义是"当前可见 → 隐藏"：activeReplayState 中的当前数据就是权威来源，
      // 直接 O(1) 取用，避免对每次 hide 都做逐边界 bounded replay（阶段7：性能收敛）。
      // 仅当 active 无该表（异常状态）时才退回逐边界查找并验证。
      let hideSource: RevealSourceResolution_ACU;
      const activeSheetData = (activeReplayState as Record<string, unknown>)[sheetKey];
      if (isObjectRecord_ACU(activeSheetData)) {
        hideSource = {
          status: 'resolved',
          sheetData: deepClone_ACU(activeSheetData) as Sheet_ACU,
          sourceKind: 'bounded_replay',
          messageIndex: target.index,
        };
      } else {
        hideSource = await resolveRevealSource_ACU(revealLookupChat, isolationKey, target.index, sheetKey);
      }
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      if (hideSource.status === 'indeterminate') {
        throw new Error(`V2 sheet hide 数据来源无法确认：sheetKey=${sheetKey}，reason=${hideSource.reason}。`);
      }
      if (hideSource.status === 'not_found') {
        throw new Error(`V2 sheet hide 无法定位待隐藏表的当前数据：sheetKey=${sheetKey}。`);
      }
      const existingCheckpoint = frame.perSheetCheckpoints?.[sheetKey];
      if (existingCheckpoint && Number(existingCheckpoint.createdAt) > createdAt) {
        throw new Error(`V2 sheet checkpoint cannot replace a newer checkpoint: sheetKey=${sheetKey}, existingCreatedAt=${existingCheckpoint.createdAt}, requestedCreatedAt=${createdAt}.`);
      }
      const scheduleSummary = sanitizeSheetScheduleSummaryV2_ACU(scheduleSummaryBySheet[sheetKey]);
      const hideSourcePresetName = typeof options.hideSourcePresetName === 'string' && options.hideSourcePresetName.trim().length > 0
        ? options.hideSourcePresetName
        : undefined;
      checkpoints.push({
        kind: 'sheet_full',
        createdAt,
        reason: 'schema_change',
        commitBatchId,
        sheetKey,
        data: hideSource.sheetData,
        ...(scheduleSummary ? { scheduleSummary: deepClone_ACU(scheduleSummary) } : {}),
        // S3-4 休眠溯源：记录休眠前活跃的预设名，供生命周期投影展示「来源模板」。
        // 可选附加字段，checkpoint 校验与回放对未知字段宽容，历史数据缺失时展示层回退「未记录」。
        ...(hideSourcePresetName ? { hideSourcePresetName } : {}),
        event: { filledSheetKeys: [], changedSheetKeys: [sheetKey] },
        timeline: {
          kind: 'sheet_hide' as const,
          activateAtMessageIndex: target.index,
          // 只有本次确实追加日志时才越过该日志；纯模板提交使用现有日志尾。
          afterSeq: targetFrameLastLogSeq + (requestedChanges.some(change => change.kind === 'operations' && change.operations.length > 0) ? 1 : 0),
        },
        baseRevision: options.baseRevision !== undefined ? options.baseRevision : transactionContext.baseRevision,
      });
    }


    // 统一清理本次新写入 checkpoint 中与同模板其他活跃表当前名、表键或 uid 冲突的旧别名，
    // 防止同模板两张表在回放时被 supersedeSameNameSheetForReplay_ACU 误合并；绝不修改旧记录。
    const postCommitActiveSheets = {} as TableDataObject_ACU;
    for (const [key, sheet] of Object.entries(activeReplayState)) {
      if (!key.startsWith('sheet_') || !isObjectRecord_ACU(sheet)) continue;
      if (hideSheetKeys.has(key) || deletedSheetKeys.includes(key)) continue;
      postCommitActiveSheets[key] = deepClone_ACU(sheet) as Sheet_ACU;
    }
    for (const cp of checkpoints) {
      if (cp.timeline?.kind === 'sheet_hide') continue;
      if (cp.sheetKey.startsWith('sheet_') && isObjectRecord_ACU(cp.data)) {
        postCommitActiveSheets[cp.sheetKey] = cp.data;
      }
    }
    for (const change of requestedChanges) {
      if (change.kind === 'operations' && change.sheetKey.startsWith('sheet_') && isObjectRecord_ACU(change.targetSheetData)) {
        postCommitActiveSheets[change.sheetKey] = change.targetSheetData;
      }
    }
    stripConflictingTableAliasesForTemplate_ACU(postCommitActiveSheets);

    // 同一楼层上 hide / rebase 先于 reveal / introduction 落入事件流：
    // 离开或已清理冲突别名的表先更新，避免后续 reveal/introduction 回放时撞上过时别名。
    const timelineOrderRank = (cp: TableSheetCheckpointV2_ACU): number => {
      switch (cp.timeline?.kind) {
        case 'sheet_hide': return 0;
        case 'sheet_rebase': return 1;
        case 'sheet_reveal': return 2;
        case 'sheet_introduction': return 3;
        default: return 4;
      }
    };
    checkpoints.sort((left, right) => timelineOrderRank(left) - timelineOrderRank(right));

    // 过渡根整层吸收 cutoff 楼的单表事件，只有带操作游标的后续日志能在同楼继续写。
    // 走现有建档重试，让引入/隐藏等事件落在可见的完整存档上；不影响纯日志或后续楼层。
    if (checkpoints.length > 0 && deletedSheetKeys.length === 0
      && (activeReplay.baseKind === 'compat_transition_checkpoint' || activeReplay.baseKind === 'spv79_transition_checkpoint')) {
      const transition = findLatestTransitionCheckpoint_ACU(chat, isolationKey, target.index);
      if (transition && !isFrameArtifactAfterSpv79TransitionCutoff_ACU(target.index, transition.checkpoint)) {
        throw Object.assign(new Error('当前楼层的过渡存档会覆盖新表事件，需先以当前表格建立完整存档。'), { archiveEligible: true });
      }
    }

    const operationChanges = requestedChanges.filter((change): change is Extract<TemplateSheetChange_ACU, { kind: 'operations' }> => change.kind === 'operations');
    for (const change of requestedChanges) {
      if (change.kind !== 'rebase' && change.kind !== 'operations') continue;
      const before = activeReplayState[change.sheetKey] as Sheet_ACU;
      const after = change.kind === 'rebase' ? change.sheetData : change.targetSheetData;
      if (!before || canonicalJson_ACU(before.content[0]) === canonicalJson_ACU(after.content[0])) continue;
      columnChanges.push({ key: change.sheetKey, before, after, operations: change.kind === 'operations' ? change.operations : [] });
    }
    if (columnChanges.length) {
      const history = resolveTableHistoryStatesFromChat_ACU(chat, columnChanges.map(({ key }) => ({
        sheetKey: key, isolationKey, isSummaryTable: false, settings: settings_ACU,
      })));
      for (const { key, before, after, operations } of columnChanges) {
        const previous = history.get(key);
        const columns = reconcileNewColumns_ACU(before, after, storageMode === 'sqlite', operations,
          previous?.newColumns ?? [], currentAiFloor, previous?.introductionFloor ?? 0,
          previous?.lastCompletedAiFloor ?? 0);
        if (columns.length || previous?.newColumns?.length) (frame.newColumnProgress ??= {})[key] = columns;
      }
    }
    for (const key of deletedSheetKeys) {
      if (frame.newColumnProgress?.[key] || scheduleSummaryBySheet[key]?.newColumns) (frame.newColumnProgress ??= {})[key] = [];
    }
    const operations = operationChanges.flatMap(change => change.operations.map(operation => deepClone_ACU(operation)));

    const entryOptions: AppendMutationLogEntryOptions_ACU | undefined = operations.length === 0 ? undefined : (() => {
      const seq = targetFrameLastLogSeq + 1;
      const parentRevision = frame.headRevision ?? null;
      return {
        seq,
        createdAt,
        source: 'template_assistant' as const,
        targetMessageIndex: target.index,
        aiFloor: countAiFloor_ACU(chat, target.index),
        filledSheetKeys: [] as string[],
        changedSheetKeys: operationChanges.map(change => change.sheetKey),
        groupKeys: [] as string[],
        operations,
        baseRevision: options.baseRevision !== undefined ? options.baseRevision : (transactionContext.baseRevision ?? parentRevision),
        parentRevision,
        writeSet,
      };
    })();

      // 所有异步准备完成后，在第一次内存写入前重新核验当前活动聊天与取消状态。
      assertTemplateCommitChatContext_ACU(chat, options);
      const sheetKeyRedirects: SheetKeyRedirect_ACU[] = [...revealKeyBySheet]
        .filter(([requestedKey, sheetKey]) => requestedKey !== sheetKey)
        .map(([requestedKey, sheetKey]) => ({ requestedKey, sheetKey, uid: revealDataBySheet.get(requestedKey)?.uid }));
      const redirectedGuideData = redirectSheetKeys_ACU(options.guideData, sheetKeyRedirects);
      const redirectedTemplateSource = redirectSheetKeys_ACU(options.templateSource, sheetKeyRedirects);
      const existingScopeStateForCandidate = getCurrentChatTemplateScopeState_ACU({ chat, isolationKey });
      const willSyncTemplateScopeForCandidate = options.syncTemplateScope === true
        || existingScopeStateForCandidate?.mode === 'chat_override'
        || existingScopeStateForCandidate?.mode === 'preset_link';
      const candidateTemplateSnapshotOverride = willSyncTemplateScopeForCandidate
        ? (redirectedTemplateSource || existingScopeStateForCandidate?.templateStr || redirectedGuideData)
        : undefined;
      let persistedCheckpoints = checkpoints;
      const candidateOverrides = new Map<number, unknown>([[target.index, isolatedData]]);
      if (convergenceRootOverride) {
        candidateOverrides.set(convergenceRootOverride.index, convergenceRootOverride.isolatedData);
      }
      if (deletedSheetKeys.length > 0) {
        // data_replace 是完整历史状态，不能靠从旧 payload 局部删除 key 来伪造历史。
        // 最新楼层改写为删除后的完整 checkpoint，使更早的整库替换不再参与当前 replay。
        const terminalData = isObjectRecord_ACU(options.templateSource)
          ? deepClone_ACU(options.templateSource as TableDataObject_ACU)
          : deepClone_ACU(activeReplayState);
        deletedSheetKeys.forEach(sheetKey => delete (terminalData as Record<string, unknown>)[sheetKey]);
        const terminalScheduleSummary = sanitizeScheduleSummaryMapV2_ACU(
          Object.fromEntries(
            Object.entries(scheduleSummaryBySheet).filter(([sheetKey]) => !deletedSheetKeys.includes(sheetKey)),
          ),
        );
        const terminalCheckpoint = buildCanonicalFullCheckpoint_ACU({
          createdAt,
          reason: 'schema_change',
          data: terminalData,
          scheduleSummary: terminalScheduleSummary,
          event: {
            filledSheetKeys: [],
            changedSheetKeys: [...new Set([
              ...requestedChanges.map(change => change.sheetKey),
              ...deletedSheetKeys,
            ])],
            groupKeys: [],
          },
          context: { messageIndex: target.index, aiFloor: countAiFloor_ACU(chat, target.index), isolationKey },
        });
        if (!terminalCheckpoint.checkpoint) throw new Error(terminalCheckpoint.error);
        archiveSameFloorTransitionCheckpoints_ACU(isolatedData[isolationKey], target.index, createdAt);
        frame.checkpoint = terminalCheckpoint.checkpoint;
        frame.logEntries = [];
        delete frame.perSheetCheckpoints;
        delete frame.sheetTimelineEvents;
        frame.headRevision = buildCommitRevision_ACU('checkpoint', generateEntryId_ACU());
        persistedCheckpoints = [];
        hardDeleteCheckpointCreated = true;

        const candidateChat = deepClone_ACU(chat);
        for (const message of candidateChat) {
          if (message && !message.is_user) purgeSheetKeysFromMessage_ACU(message, deletedSheetKeys);
        }
        if (convergenceRootOverride && candidateChat[convergenceRootOverride.index]) {
          candidateChat[convergenceRootOverride.index].TavernDB_ACU_IsolatedData = convergenceRootOverride.isolatedData;
        }
        candidateChat[target.index].TavernDB_ACU_IsolatedData = isolatedData;
        const candidateValidationError = await validateHardDeleteCandidate_ACU(
          candidateChat, isolationKey, target.index, deletedSheetKeys, terminalData,
        );
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        if (candidateValidationError) throw new Error(candidateValidationError);
        if (activeReplay.requiresCheckpointConvergence || activeReplay.compatibilityRepairs?.length) {
          const convergenceError = await validateProvisionalConvergenceCandidate_ACU(
            candidateChat,
            isolationKey,
            target.index,
          );
          if (convergenceError) throw new Error(convergenceError);
          transactionContext.assertFresh?.('commitCurrentFloorTemplateChanges:before_convergence_save');
        }
      } else {
        appendFrameSheetTimelineEvents_ACU(frame, checkpoints);
        if (entryOptions) appendMutationLogEntry_ACU(frame, entryOptions);

        const candidateChat = buildCandidateChatWithIsolatedDataOverrides_ACU(chat, candidateOverrides);
        if (activeReplay.requiresCheckpointConvergence || activeReplay.compatibilityRepairs?.length) {
          const convergenceError = await validateProvisionalConvergenceCandidate_ACU(
            candidateChat,
            isolationKey,
            target.index,
          );
          assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
          if (convergenceError) throw new Error(convergenceError);
          transactionContext.assertFresh?.('commitCurrentFloorTemplateChanges:before_convergence_save');
        }
        const revealSourceBySheetKey = new Map<string, Sheet_ACU>();
        for (const [requestedKey, sourceSheet] of revealDataBySheet) {
          const resolvedKey = revealKeyBySheet.get(requestedKey) ?? requestedKey;
          revealSourceBySheetKey.set(resolvedKey, sourceSheet);
        }
        const candidateReplayCheckError = await validateTemplateCommitCandidateReplay_ACU({
          candidateChat,
          isolationKey,
          targetMessageIndex: target.index,
          beforeActiveState: activeReplayState,
          beforeLifecycle: lifecycle,
          checkpoints,
          requestedChanges,
          hideSheetKeys,
          revealSourceBySheetKey,
          guideData: redirectedGuideData,
          templateSnapshotOverride: candidateTemplateSnapshotOverride,
        });
        assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
        if (candidateReplayCheckError) throw new Error(candidateReplayCheckError);
      }
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      const swipeBeforeChat = chat.map(message => (message && typeof message === 'object'
        ? { ...message, TavernDB_ACU_IsolatedData: cloneOptionalJson_ACU(message.TavernDB_ACU_IsolatedData) }
        : message));
      sharedStateMutated = true;
      if (convergenceRootOverride) {
        const rootMessage = chat[convergenceRootOverride.index];
        convergenceRootSnapshot = {
          message: rootMessage,
          hadIsolatedData: Object.prototype.hasOwnProperty.call(rootMessage, 'TavernDB_ACU_IsolatedData'),
          isolatedData: rootMessage.TavernDB_ACU_IsolatedData,
        };
        rootMessage.TavernDB_ACU_IsolatedData = convergenceRootOverride.isolatedData;
      }
      purgedMessageCount = deletedSheetKeys.length === 0 ? 0 : messageSnapshots.reduce((count, snapshot) => (
        purgeSheetKeysFromMessage_ACU(snapshot.message, deletedSheetKeys) ? count + 1 : count
      ), 0);
      target.message.TavernDB_ACU_IsolatedData = isolatedData;
      // isolatedData 在异步准备前已克隆；重新挂回目标消息后必须同步应用删除，
      // 否则会把刚刚从真实消息清理掉的目标 frame 旧快照覆盖回来。
      if (deletedSheetKeys.length > 0) purgeSheetKeysFromMessage_ACU(target.message, deletedSheetKeys);
      const swipePatches = planNativeSwipeStateReconcileForWrite_ACU({
        beforeChat: swipeBeforeChat,
        afterChat: chat,
        isolationKey,
        policy: 'invalidate_only',
        source: 'template_assistant',
        targetIndex: target.index,
      });
      rollbackSwipePatchesMain = applyNativeSwipeStatePatches_ACU(chat, swipePatches);
      writeMessageIdentity_ACU(target.message, {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
      });
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      const guideUpdated = setChatSheetGuideDataForIsolationKey_ACU(isolationKey, redirectedGuideData, {
        reason: options.reason || 'visualizer_v2_schema_change',
        syncTemplateScope: options.syncTemplateScope === true,
        templateSource: redirectedTemplateSource,
        presetName: options.presetName,
        source: options.source,
        updatedAt: createdAt,
      });
      if (!guideUpdated) throw new Error('当前楼层模板提交无法写入 guideData。');
      assertTemplateCommitChatContext_ACU(initialChat, options, operationScope);
      if (hardDeleteCheckpointCreated) rollbackMaterialCheckpoint = beginMaterialCheckpointSync_ACU(chat, target.index);
      primarySaveAttempted = true;
      await saveChatToHostStrict_ACU();
      logDebug_ACU(`[V2 Persist] 当前楼层模板提交完成: requestId=${options.requestId || 'unknown'}, messageIndex=${target.index}, checkpoints=${checkpoints.length}, checkpointTimelines=${checkpoints.map(checkpoint => `${checkpoint.sheetKey}:${checkpoint.timeline?.kind || 'none'}@${checkpoint.timeline?.afterSeq ?? 'none'}`).join(',') || 'none'}, operations=${operations.length}, baseRevision=${options.baseRevision ?? transactionContext.baseRevision ?? 'unknown'}, commitRevision=${frame.headRevision ?? 'unknown'}, isolationKey=${isolationKey}`);
      return {
        saved: true,
        mode: 'v2_commit',
        messageIndex: target.index,
        checkpoints: persistedCheckpoints,
        ...(sheetKeyRedirects.length > 0 ? { sheetKeyRedirects } : {}),
        removedNullRowCount,
        ...(deletedSheetKeys.length > 0 ? { deletedSheetKeys, purgedMessageCount, hardDeleteCheckpointCreated } : {}),
      };
    } catch (error: any) {
      const primaryError = error?.message || String(error);
      if (!isPersistOperationChatCurrent_ACU(initialChat, operationScope)) {
        throw new Error(`${primaryError}；期间聊天已切换，未改动当前聊天内存且未执行补偿保存`);
      }
      rollbackMaterialCheckpoint?.();
      rollbackSwipePatchesMain?.();
      if (sharedStateMutated) {
        restoreTemplateDeleteMessageSnapshots_ACU(messageSnapshots);
        if (convergenceRootSnapshot) {
          if (convergenceRootSnapshot.hadIsolatedData) convergenceRootSnapshot.message.TavernDB_ACU_IsolatedData = convergenceRootSnapshot.isolatedData;
          else delete convergenceRootSnapshot.message.TavernDB_ACU_IsolatedData;
        }
        setChatScopedConfigContainer_ACU(chat, previousScopeContainer);
        setChatSheetGuideContainer_ACU(chat, previousGuideContainer);
      }
      if (primarySaveAttempted) {
        try {
          await saveChatToHostStrict_ACU();
        } catch (rollbackError: any) {
          throw new Error(`${primaryError}；回滚保存也失败：${rollbackError?.message || String(rollbackError)}`);
        }
      }
      throw error;
    }
  }, writeSet));
  } catch (error: any) {
    if (error instanceof V2HistoryBlockError_ACU) {
      return { saved: false, error: error.message, historyBlock: error.historyBlock };
    }
    const message = error?.message || String(error);
    if (/runtime revision conflict/i.test(message)) {
      logDebug_ACU(`[V2 Persist] stale_revision_conflict: requestId=${options.requestId || 'unknown'}, baseRevision=${options.baseRevision ?? 'unknown'}。`);
      return { saved: false, error: `V2 stale_revision_conflict: ${message}` };
    }
    return {
      saved: false,
      error: message,
      ...(error && typeof error === 'object' && (error as { archiveEligible?: unknown }).archiveEligible === true
        ? { archiveEligible: true }
        : {}),
    };
  }
}

export async function persistTableSheetCheckpointV2_ACU(
  options: PersistTableSheetCheckpointV2Options_ACU,
): Promise<{ saved: boolean; messageIndex?: number; checkpoint?: TableSheetCheckpointV2_ACU; error?: string }> {
  if (!options.transactionContext) {
    return { saved: false, error: 'V2 sheet checkpoint write requires TableWriteTransactionContext; direct unsafe writes are not allowed.' };
  }
  if (options.assumeCommitLock) return persistTableSheetCheckpointV2Core_ACU(options);
  return options.transactionContext.runCommit(() => persistTableSheetCheckpointV2Core_ACU(options), []);
}
