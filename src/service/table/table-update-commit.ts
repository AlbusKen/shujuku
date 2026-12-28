import type { TableDataObject_ACU } from '../../shared/models/table-data';
import { assertTableFillRequestCurrent_ACU, type TableFillRequestGuard_ACU } from './table-fill-request-guard';
import { TableFillTargetStaleError_ACU } from '../../data/gateways/chat-message-snapshot';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { chatOperationScopeMatches_ACU, type ChatOperationScopeSnapshot_ACU } from '../runtime/chat-operation-scope';
import type { ITableStorageProvider, SqlMutationResult } from '../../shared/table-storage-provider';
import { logError_ACU, logWarn_ACU } from '../../shared/utils';
import { notifyTableDataUpdated_ACU } from '../../shared/table-data-update-signal';
import { currentChatFileIdentifier_ACU, currentJsonTableData_ACU, getCurrentIsolationKey_ACU, _set_currentJsonTableData_ACU } from '../runtime/state-manager';
import { ensureLegacyStorageMigratedBeforeWrite_ACU, persistTablesToChatMessage_ACU } from './table-service';
import { ensureStorageProviderReady_ACU, getActiveStorageProvider, isSqliteRuntimeReadyForCurrentChat_ACU, reloadStorageProvider } from './table-storage-strategy';
import { runTableWriteTransaction_ACU, type TableWriteTransactionContext_ACU } from './table-write-transaction';
import { ensureNoActiveProvisionalBridgeForCurrentScope_ACU } from './manual-catch-up-provisional-bridge';
import { isAppendedOperationsWriteRejection_ACU, isCompatReadonlyWriteRejection_ACU } from './storage-frame-v2-replay';
import type { ReplaceExistingIncrementalOptions_ACU } from './storage-frame-v2-persist';
import type { ManualRefillProgressV2_ACU, ManualRefillSessionStateV1_ACU, TableCheckpointV2_ACU, TableMutationOperationV2_ACU, TableMutationSourceV2_ACU, TableWriteConflictUnitV2_ACU } from './storage-frame-v2-types';
import {
  rebindSqlMutationIdentifiers_ACU,
  SqliteWasmRecoveryAbortedError_ACU,
  SqliteWasmRecoveryBlockedError_ACU,
} from './sql-table-service';
import {
  extractPendingSheetKeysFromWriteSet_ACU,
  hasRuntimeOnlyPendingSheets_ACU,
  markRuntimeOnlyPendingSheets_ACU,
  runRegisteredRuntimeOnlyPendingFlush_ACU,
} from './runtime-only-pending-state';
import { notifyHybridAlgoRecallTagCompletenessAfterFill_ACU } from '../fill-mode/recall-tag-health';

export interface TableUpdateCommitApplyContext_ACU {
  transactionContext: TableWriteTransactionContext_ACU;
  workingData: TableDataObject_ACU | null;
  bindSqlWriteProvider: (provider: ITableStorageProvider) => void;
}

export interface TableUpdateCommitPersistOverride_ACU {
  /**
   * 在表格快照写入聊天前暂存同一聊天保存周期内的附属状态。
   * 若后续持久化失败，rollback 会在释放表锁前执行，避免表格与附属状态分叉。
   */
  beforePersist?: (tableData: TableDataObject_ACU) => Promise<{ rollback?: () => void | Promise<void> } | void> | { rollback?: () => void | Promise<void> } | void;
  targetMessageIndex?: number;
  targetSheetKeys?: string[] | null;
  updateGroupKeys?: string[] | null;
  trackingSheetKeys?: string[] | null;
  trackAsUpdate?: boolean;
  operations?: TableMutationOperationV2_ACU[];
  revisionWriteSet?: TableWriteConflictUnitV2_ACU[];
  forceCheckpoint?: boolean;
  checkpointReason?: TableCheckpointV2_ACU['reason'];
  manualRefillProgress?: ManualRefillProgressV2_ACU;
  manualRefillSessionV1?: ManualRefillSessionStateV1_ACU | null;
  replaceExistingIncremental?: ReplaceExistingIncrementalOptions_ACU;
  preserveReadableExistingIncremental?: boolean;
  strictSave?: boolean;
}

export type TableUpdateCommitErrorCategory_ACU = 'model' | 'infrastructure' | 'precondition';

export interface TableUpdateCommitApplyResult_ACU<T> {
  success: boolean;
  value?: T;
  tableData?: TableDataObject_ACU;
  mutationResult?: SqlMutationResult;
  persist?: TableUpdateCommitPersistOverride_ACU;
  error?: string;
  errorCategory?: TableUpdateCommitErrorCategory_ACU;
}

export interface RunTableUpdateCommitOptions_ACU extends TableFillRequestGuard_ACU {
  batchStartMessageIndex?: number;
  applyRefillCleanup?: () => () => void;
  newColumnProgress?: import('./new-column-fill').NewColumnProgress_ACU;
  source: TableMutationSourceV2_ACU;
  reason: string;
  chatKey?: string;
  writeSet: TableWriteConflictUnitV2_ACU[];
  revisionWriteSet?: TableWriteConflictUnitV2_ACU[];
  isolationKey?: string;
  baseRevision?: string | null;
  /** apply 已在事务外构建结果且不读取 workingData 时，可跳过事务工作副本克隆。 */
  workingDataMode?: 'clone' | 'none';
  initialData?: TableDataObject_ACU | null;
  targetMessageIndex: number;
  targetSheetKeys: string[] | null;
  updateGroupKeys?: string[] | null;
  trackingSheetKeys?: string[] | null;
  trackAsUpdate?: boolean;
  operations?: TableMutationOperationV2_ACU[];
  manualRefillProgress?: ManualRefillProgressV2_ACU;
  manualRefillSessionV1?: ManualRefillSessionStateV1_ACU | null;
  replaceExistingIncremental?: ReplaceExistingIncrementalOptions_ACU;
  preserveReadableExistingIncremental?: boolean;
  strictSave?: boolean;
  /** manual catch-up provisional bridge run 的 runId；透传给 V2 persist 做准入校验。 */
  manualCatchUpRunId?: string;
  performanceRunId?: string;
  performanceParentSpanId?: string;
  /**
   * 旧契约：跳过聊天 V2 frame 写入（sql-api/table-crud-api 的 skipChatSave）。仍走 bridge gate 与 legacy 迁移。
   * 外部来源（manual_crud / raw_sql_*）的 skipChatSave 提交会登记为「运行时未落盘变更」，
   * 由下一次普通持久化提交或填表开始前统一写回聊天。
   */
  skipChatSave?: boolean;
  /** 写回提交携带登记时的聊天归属，不再递归触发写回。 */
  pendingScope?: ChatOperationScopeSnapshot_ACU;
  /**
   * 提交语义判别联合（计划 5.3）。
   *
   * - 缺省或 'persist_v2'：普通持久化提交，写聊天 V2 frame 并推进 tracking/checkpoint。
   * - 'stage_only'：隔离 stage-only 提交。复用现有 apply（AI 响应收集、表白名单、SQL 重绑定、
   *   row_id 分配、编辑解析、表级校验），但最终只更新 run-scoped 的隔离 working snapshot：
   *   - 不调用 persistTablesToChatMessage_ACU；
   *   - 不推进 tracking / manualRefillProgress / summary vector flush；
   *   - 跳过 bridge gate 与 ensureLegacyStorageMigratedBeforeWrite_ACU（后者可能写聊天迁移帧）；
   *   - 成功只更新 runtime 快照（_set_currentJsonTableData_ACU）。
   * 允许恢复 bucket 前 runtime snapshot（快照保存在调用方 staging runner）。
   */
  commitMode?: 'persist_v2' | 'stage_only';
}

export interface RunTableUpdateCommitResult_ACU<T> {
  success: boolean;
  aborted?: boolean;
  diagnosticCode?: 'table_fill_target_stale';
  value?: T;
  tableData?: TableDataObject_ACU;
  mutationResult?: SqlMutationResult;
  saved?: boolean;
  messageIndex?: number;
  error?: string;
  errorCategory?: TableUpdateCommitErrorCategory_ACU;
}

class TableUpdateCommitError_ACU extends Error {
  constructor(message: string, readonly category: TableUpdateCommitErrorCategory_ACU) {
    super(message);
    this.name = 'TableUpdateCommitError';
  }
}

function cloneTableData_ACU(data: TableDataObject_ACU): TableDataObject_ACU {
  return JSON.parse(JSON.stringify(data));
}

/**
 * 原则：回放宽容、写入严格。persist 拒绝写入时按"谁的错"分类，决定调用方能否重试：
 * - 写时严格探针拒绝中，若表现为表/列结构不匹配（has no column named / no such table / no such column）
 *   或早期楼层增量导致后续楼层冲突（导致后续楼层 #N 无法严格回放）→ 'precondition'：
 *   根因是 live/历史结构或后续楼层历史不兼容，重试 AI 只会继续撞墙，必须立刻停止重试。
 * - 其余写时严格探针拒绝（典型是 AI 重复插行撞 UNIQUE）→ 'model'：是这份 AI 结果的问题，
 *   历史没被写坏，chunk 级重试会把错误反馈给模型重新生成。
 * - 兼容只读门闸拒绝（聊天历史本身只能宽容回放）→ 'precondition'：重试 AI 修不好历史，
 *   必须在手动操作处就地修复；不重试，避免浪费 AI 调用。
 * - 其余 → 'infrastructure'。
 */
const WRITE_GUARD_NON_RETRYABLE_PATTERN_ACU = /\bhas no column named\b|\bno such table\b|\bno such column\b|导致后续楼层\s*#\d+\s*无法严格回放/i;

export function classifyPersistRejection_ACU(error: string | undefined): TableUpdateCommitErrorCategory_ACU {
  const message = typeof error === 'string' ? error : '';
  if (isAppendedOperationsWriteRejection_ACU(error)) {
    return WRITE_GUARD_NON_RETRYABLE_PATTERN_ACU.test(message) ? 'precondition' : 'model';
  }
  if (isCompatReadonlyWriteRejection_ACU(error)) return 'precondition';
  if (
    message.includes('结构性 replay repair')
    || message.includes('no full checkpoint anchor')
    || message.includes('目标聊天已切换')
    || message.includes('target AI message changed')
  ) {
    return 'precondition';
  }
  return 'infrastructure';
}

/**
 * Final persistence boundary: reject malformed row identities without repairing
 * data. Identity allocation belongs to the row creation path; repairing here
 * would hide the origin of a corrupt row and could change persisted semantics.
 */
function assertPersistableRowIdentities_ACU(
  data: TableDataObject_ACU,
  reason: string,
  targetSheetKeys?: string[] | null,
): void {
  const scopedKeys = Array.isArray(targetSheetKeys) && targetSheetKeys.length > 0 ? new Set(targetSheetKeys) : null;
  for (const [sheetKey, sheet] of Object.entries(data)) {
    if (!sheetKey.startsWith('sheet_')) continue;
    if (scopedKeys && !scopedKeys.has(sheetKey)) continue;
    const content = (sheet as any)?.content;
    if (!Array.isArray(content) || content.length === 0) continue;
    const headers = content[0];
    if (!Array.isArray(headers) || String(headers[0] ?? '') !== 'row_id') {
      throw new Error(`[TableUpdateCommit] ${reason}: sheetKey=${sheetKey} 缺少 row_id 首列表头。`);
    }
    const rowIds = new Set<string>();
    for (let rowIndex = 1; rowIndex < content.length; rowIndex += 1) {
      const row = content[rowIndex];
      if (!Array.isArray(row)) {
        throw new Error(`[TableUpdateCommit] ${reason}: sheetKey=${sheetKey}, rowIndex=${rowIndex} 不是数组行。`);
      }
      const rowId = String(row[0] ?? '').trim();
      if (!rowId) {
        throw new Error(`[TableUpdateCommit] ${reason}: sheetKey=${sheetKey}, rowIndex=${rowIndex} 的 row_id 为空。`);
      }
      if (rowIds.has(rowId)) {
        throw new Error(`[TableUpdateCommit] ${reason}: sheetKey=${sheetKey}, rowIndex=${rowIndex} 的 row_id 重复：${rowId}。`);
      }
      rowIds.add(rowId);
    }
  }
}

/**
 * 外部变更来源：开放 API 的 CRUD/SQL 与可视化编辑器/SQL 控制台。
 * 这些来源的 skipChatSave 提交会登记为「运行时未落盘变更」，由下一次普通持久化提交写回聊天。
 * 外部写入不受 AI 填表状态限制，冲突判断由调用方自行负责。
 */
const EXTERNAL_MUTATION_SOURCES_ACU: ReadonlySet<TableMutationSourceV2_ACU> = new Set([
  'manual_crud',
  'raw_sql_mutation',
  'raw_sql_batch',
]);

const FILL_SOURCES_ACU: ReadonlySet<TableMutationSourceV2_ACU> = new Set([
  'auto_fill',
  'manual_fill',
  'group_fill',
]);

function resolvePendingScope_ACU(options: RunTableUpdateCommitOptions_ACU): { chatKey: string; isolationKey: string } {
  return {
    chatKey: String(options.chatKey ?? currentChatFileIdentifier_ACU ?? ''),
    isolationKey: String(options.isolationKey ?? getCurrentIsolationKey_ACU() ?? ''),
  };
}

/**
 * skipChatSave 的外部写入只改了 live runtime：登记受影响的表，等下一次普通持久化写入
 * 或填表开始前统一物化进聊天，否则这些行永远不会进入楼层帧与填表基底。
 */
function markRuntimeOnlyPendingAfterSkipChatSave_ACU(
  options: RunTableUpdateCommitOptions_ACU,
  revisionWriteSet: TableWriteConflictUnitV2_ACU[] | undefined,
  tableData: TableDataObject_ACU,
  operations?: TableMutationOperationV2_ACU[],
): void {
  if (!EXTERNAL_MUTATION_SOURCES_ACU.has(options.source)) return;
  // SQL 的实际写后像优先于执行前推断的写集。整库替换必须保留 all，才能在写回时识别已删除的表。
  if (operations?.some(op => op.kind === 'data_replace')) {
    markRuntimeOnlyPendingSheets_ACU(resolvePendingScope_ACU(options), { all: true, sheetKeys: [] });
    return;
  }
  const changed = operations?.flatMap(op => 'sheetKey' in op ? [op.sheetKey] : []);
  const candidate = extractPendingSheetKeysFromWriteSet_ACU(revisionWriteSet ?? options.writeSet);
  const sheetKeys = changed?.length ? changed : candidate.all
    ? Object.keys(tableData).filter(key => key.startsWith('sheet_')) : candidate.sheetKeys;
  if (sheetKeys.length) markRuntimeOnlyPendingSheets_ACU(resolvePendingScope_ACU(options), { all: false, sheetKeys });
}

/**
 * 写回失败时保留登记，阻止依赖聊天基底的填表。
 */
async function flushRuntimeOnlyPendingBeforeCommit_ACU(options: RunTableUpdateCommitOptions_ACU): Promise<void> {
  if (options.skipChatSave || options.pendingScope) return;
  try {
    const result = await runRegisteredRuntimeOnlyPendingFlush_ACU(resolvePendingScope_ACU(options), options.reason);
    if (result.error) throw new Error(result.error);
  } catch (error) {
    // 外部操作以 live runtime 为准；填表依赖聊天基底，不能继续使用写回前的旧行。
    if (FILL_SOURCES_ACU.has(options.source)) {
      throw new TableUpdateCommitError_ACU(`未落盘改动写回聊天失败，已停止填表：${String(error)}`, 'precondition');
    }
    logError_ACU(`[TableUpdateCommit] ${options.reason}: 运行时未落盘变更写回聊天失败，继续本次提交。`, error);
  }
}

/**
 * 当前聊天与隔离域仍有未落盘登记，且活跃 SQLite provider 处于 wasm 崩溃待恢复态时，
 * 跳过失败后的冷加载，保留待恢复态，由下一次操作经 ensureStorageProviderReady_ACU 恢复。
 * hasRuntimeOnlyPendingSheets_ACU 会将空 chatKey 与 'current-chat' 统一归一化，
 * 与 resolvePendingScope_ACU 及 SqlTableService 保持同一口径。
 */
function shouldSkipReloadForUnpersistedWasmCrash_ACU(options: RunTableUpdateCommitOptions_ACU): boolean {
  if (options.chatView) return false;
  const currentScope = {
    chatKey: String(currentChatFileIdentifier_ACU ?? ''),
    isolationKey: String(getCurrentIsolationKey_ACU() ?? ''),
  };
  if (!hasRuntimeOnlyPendingSheets_ACU(currentScope)) return false;
  const activeProvider = getActiveStorageProvider();
  return Boolean(
    activeProvider
    && activeProvider.mode === 'sqlite'
    && typeof activeProvider.hasPendingWasmCrashRecovery_ACU === 'function'
    && activeProvider.hasPendingWasmCrashRecovery_ACU(),
  );
}

function assertExpectedCommitScope_ACU(options: RunTableUpdateCommitOptions_ACU, phase: string): void {
  assertTableFillRequestCurrent_ACU(options, options.targetMessageIndex);
  if (options.chatKey === undefined && options.isolationKey === undefined) return;
  const currentChatKey = String(currentChatFileIdentifier_ACU || 'current-chat');
  const expectedChatKey = String(options.chatKey ?? currentChatKey);
  const currentIsolationKey = String(getCurrentIsolationKey_ACU() || '');
  const expectedIsolationKey = String(options.isolationKey ?? currentIsolationKey);
  if (currentChatKey !== expectedChatKey || currentIsolationKey !== expectedIsolationKey) {
    throw new TableUpdateCommitError_ACU(
      `[TableUpdateCommit] ${options.reason}: ${phase} 检测到聊天已切换，已拒绝提交。请在当前聊天重新执行填表。`,
      'precondition',
    );
  }
}

export async function runTableUpdateCommit_ACU<T>(
  options: RunTableUpdateCommitOptions_ACU,
  apply: (context: TableUpdateCommitApplyContext_ACU) => Promise<TableUpdateCommitApplyResult_ACU<T>> | TableUpdateCommitApplyResult_ACU<T>,
): Promise<RunTableUpdateCommitResult_ACU<T>> {
  let requiresRuntimeReload = false;
  try {
    assertExpectedCommitScope_ACU(options, '提交前');
    const commitMode = options.commitMode ?? 'persist_v2';
    if (commitMode === 'stage_only') {
      // stage-only：不进入聊天写入路径。跳过 bridge gate 与 legacy 迁移——迁移可能写聊天帧，
      // 且 staging 运行期间不应推进持久化拓扑。scope 复检已在函数入口执行。
      return await runTableWriteTransaction_ACU({
        source: options.source,
        reason: options.reason,
        chatKey: options.chatKey,
        isolationKey: options.isolationKey ?? getCurrentIsolationKey_ACU(),
        writeSet: options.writeSet,
        baseRevision: options.baseRevision,
        workingDataMode: options.workingDataMode,
        initialData: options.initialData !== undefined ? options.initialData : currentJsonTableData_ACU,
      }, async (transactionContext, workingData) => {
        let commitRevisionWriteSet = options.revisionWriteSet;
        return transactionContext.runCommit(async () => {
          assertExpectedCommitScope_ACU(options, 'stage 应用前');
          // 暂存不写聊天，只校验实例，不接管发布回调。
          const applied = await apply({ transactionContext, workingData, bindSqlWriteProvider: assertCurrentSqlWriteProvider_ACU });
          if (!applied.success || !applied.tableData) {
            throw new TableUpdateCommitError_ACU(applied.error || `${options.reason}: stage apply failed`, applied.errorCategory || 'infrastructure');
          }
          assertExpectedCommitScope_ACU(options, 'stage 发布前');
          commitRevisionWriteSet = applied.persist?.revisionWriteSet ?? options.revisionWriteSet;
          _set_currentJsonTableData_ACU(cloneTableData_ACU(applied.tableData));
          return {
            success: true,
            value: applied.value,
            tableData: applied.tableData,
            mutationResult: applied.mutationResult,
            saved: false,
            messageIndex: undefined as number | undefined,
          };
        }, () => commitRevisionWriteSet);
      });
    }
    // 普通表写入前统一恢复门：残留 provisional bridge 先自动 finalize/rollback。
    // catch-up 自身携带 runId 时跳过——该 bridge 正是本次 run 建立的，不能提前汇合。
    if (!options.chatView) {
      if (!options.manualCatchUpRunId) {
        const bridgeGate = await ensureNoActiveProvisionalBridgeForCurrentScope_ACU({
          chatKey: options.chatKey,
          isolationKey: options.isolationKey ?? getCurrentIsolationKey_ACU(),
        });
        if (!bridgeGate.ok) {
          return {
            success: false,
            error: (bridgeGate as { ok: false; error: string }).error,
            errorCategory: 'precondition',
          };
        }
      }
      const migration = await ensureLegacyStorageMigratedBeforeWrite_ACU(options.reason);
      if (!migration.success) {
        return {
          success: false,
          error: migration.error || '旧存储迁移失败，已阻止本次写入。',
          errorCategory: 'infrastructure',
        };
      }
      if (migration.migrated) {
        const reloadResult = await reloadStorageProvider();
        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
          const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
          logError_ACU(`[TableUpdateCommit] ${options.reason}: 旧存储迁移后运行时重载失败或降级：${reloadReason}`, reloadResult);
          return {
            success: false,
            error: `旧存储迁移后运行时重载失败：${reloadReason}`,
            errorCategory: 'infrastructure',
          };
        }
      }
      assertExpectedCommitScope_ACU(options, '迁移后');
      await flushRuntimeOnlyPendingBeforeCommit_ACU(options);
      assertExpectedCommitScope_ACU(options, '未落盘变更写回后');
    }

    return await runTableWriteTransaction_ACU({
      source: options.source,
      reason: options.reason,
      chatKey: options.chatKey,
      isolationKey: options.isolationKey ?? getCurrentIsolationKey_ACU(),
      writeSet: options.writeSet,
      baseRevision: options.baseRevision,
      workingDataMode: options.workingDataMode,
      initialData: options.initialData !== undefined ? options.initialData : currentJsonTableData_ACU,
    }, async (transactionContext, workingData) => {
      let commitRevisionWriteSet = options.revisionWriteSet;
      return transactionContext.runCommit(async () => {
        let rollbackBeforePersist: (() => void | Promise<void>) | undefined;
        let undoCleanup: (() => void) | undefined;
        // ensure 可能重建实例，必须由实际写入方在执行前绑定。编号同步不得覆盖首次发布的写前像。
        let provider: ITableStorageProvider | undefined;
        let chat: ReturnType<typeof getChatArray_ACU> | undefined;
        let before: TableDataObject_ACU | null | undefined;
        const bindSqlWriteProvider = (current: ITableStorageProvider) => {
          assertCurrentSqlWriteProvider_ACU(current);
          if (!current.getSqlDisplayData_ACU) return;
          provider = current;
          chat = getChatArray_ACU();
          provider.onSqlWritePublished_ACU = data => {
            if (before === undefined) before = data;
          };
        };
        try {
          assertExpectedCommitScope_ACU(options, '应用前');
          const applied = await apply({ transactionContext, workingData, bindSqlWriteProvider });
          // 旧同步 SQL provider 没有写前像接口，成功执行的 mutation 只能走原冷重载兜底。
          requiresRuntimeReload = !options.chatView && !!applied.mutationResult && !applied.mutationResult.errors.length
            && !provider && !getActiveStorageProvider()?.getSqlDisplayData_ACU;
          assertExpectedCommitScope_ACU(options, '应用后');
          if (!applied.success || !applied.tableData) {
            throw new TableUpdateCommitError_ACU(applied.error || `${options.reason}: update apply failed`, applied.errorCategory || 'infrastructure');
          }

          let saved = true;
          let messageIndex: number | undefined;
          const persistOptions = applied.persist || {};
          const revisionWriteSet = persistOptions.revisionWriteSet ?? options.revisionWriteSet;
          const targetSheetKeys = persistOptions.targetSheetKeys !== undefined ? persistOptions.targetSheetKeys : options.targetSheetKeys;
          const operations = persistOptions.operations ?? options.operations;
          commitRevisionWriteSet = revisionWriteSet;
          // detached chatView 提交时允许调用支持视图隔离的 beforePersist（如飞行模式 hiddenRowIds 写入 WeakMap）。
          const staged = persistOptions.beforePersist
            ? await persistOptions.beforePersist(applied.tableData)
            : undefined;
          if (staged && typeof staged.rollback === 'function') {
            rollbackBeforePersist = staged.rollback;
          }
          // SQL 未改变数据时不提交空日志；填表进度仍走原提交入口。
          if (operations?.length === 0 && applied.mutationResult && EXTERNAL_MUTATION_SOURCES_ACU.has(options.source)) {
            commitRevisionWriteSet = [];
          } else if (!options.skipChatSave) {
            assertExpectedCommitScope_ACU(options, '持久化前');
            if (options.pendingScope && !chatOperationScopeMatches_ACU(options.pendingScope)) {
              throw new TableUpdateCommitError_ACU('持久化前聊天已切换，已拒绝写回未落盘改动。', 'precondition');
            }
            assertPersistableRowIdentities_ACU(applied.tableData, options.reason, targetSheetKeys);
            undoCleanup = options.applyRefillCleanup?.();
            const saveResult = await persistTablesToChatMessage_ACU({
              targetMessageIndex: persistOptions.targetMessageIndex ?? options.targetMessageIndex,
              signal: options.signal,
              targetSnapshot: options.targetSnapshot,
              ...(options.chatView ? { chatView: options.chatView } : {}),
              ...(options.swipeBody ? { swipeBody: options.swipeBody } : {}),
              targetSheetKeys,
              updateGroupKeys: persistOptions.updateGroupKeys !== undefined ? persistOptions.updateGroupKeys : (options.updateGroupKeys ?? null),
              trackingSheetKeys: persistOptions.trackingSheetKeys !== undefined ? persistOptions.trackingSheetKeys : (options.trackingSheetKeys ?? []),
              tableData: applied.tableData,
              trackAsUpdate: persistOptions.trackAsUpdate ?? options.trackAsUpdate ?? false,
              source: options.source,
              operations,
              revisionWriteSet,
              forceCheckpoint: persistOptions.forceCheckpoint,
              checkpointReason: persistOptions.checkpointReason,
              newColumnProgress: options.newColumnProgress,
              manualRefillProgress: persistOptions.manualRefillProgress ?? options.manualRefillProgress,
              ...((persistOptions.manualRefillSessionV1 !== undefined || options.manualRefillSessionV1 !== undefined)
                ? { manualRefillSessionV1: persistOptions.manualRefillSessionV1 !== undefined ? persistOptions.manualRefillSessionV1 : options.manualRefillSessionV1 }
                : {}),
              replaceExistingIncremental: persistOptions.replaceExistingIncremental ?? options.replaceExistingIncremental,
              ...((persistOptions.preserveReadableExistingIncremental ?? options.preserveReadableExistingIncremental) === true
                ? { preserveReadableExistingIncremental: true }
                : {}),
              strictSave: undoCleanup ? true : persistOptions.strictSave ?? options.strictSave,
              manualCatchUpRunId: options.manualCatchUpRunId,
              performanceRunId: options.performanceRunId,
              performanceParentSpanId: options.performanceParentSpanId,
              assumeCommitLock: true,
              transactionContext: options.batchStartMessageIndex === undefined ? transactionContext
                : Object.assign({}, transactionContext, { batchStartMessageIndex: options.batchStartMessageIndex }),
            });
            saved = saveResult.saved;
            messageIndex = saveResult.messageIndex;
            if (!saveResult.saved) {
              throw new TableUpdateCommitError_ACU(
                saveResult.error || `${options.reason}: persist failed`,
                classifyPersistRejection_ACU(saveResult.error),
              );
            }
            undoCleanup = undefined;
            requiresRuntimeReload = false;
          } else if (!options.chatView) {
            markRuntimeOnlyPendingAfterSkipChatSave_ACU(options, revisionWriteSet, applied.tableData, operations);
          }

          if (!options.chatView) {
            try {
              _set_currentJsonTableData_ACU(cloneTableData_ACU(applied.tableData));
              notifyTableDataUpdated_ACU({ reason: options.reason, persisted: !options.skipChatSave && saved });
            } catch (error) {
              if (!options.manualRefillSessionV1 || options.skipChatSave || !saved) throw error;
              // 事务已经落盘：不能再恢复写前像、索引或清理前的数据。
              return { success: false, saved, messageIndex, value: applied.value, errorCategory: 'infrastructure' as const,
                error: `数据已保存到聊天，但运行时刷新失败：${String(error)}` };
            }
            if (saved) {
              try {
                notifyHybridAlgoRecallTagCompletenessAfterFill_ACU({
                  source: options.source,
                  tableData: applied.tableData,
                  targetSheetKeys,
                });
              } catch (checkError) {
                logWarn_ACU('[TableUpdateCommit] 日常填表召回标签完整性检查异常（已忽略）:', checkError);
              }
            }
          }
          return {
            success: true,
            value: applied.value,
            tableData: applied.tableData,
            mutationResult: applied.mutationResult,
            saved,
            messageIndex,
          };
        } catch (error) {
          undoCleanup?.();
          try {
            if (rollbackBeforePersist) await rollbackBeforePersist();
          } catch (rollbackError) {
            logError_ACU('[TableUpdateCommit] 附属状态撤销失败：', rollbackError);
          }
          if (before !== undefined && provider) {
            // 只在同一个活跃聊天恢复。失败实例在锁内销毁，下次 ensure 再初始化或阻止覆盖 pending。
            try {
              assertCurrentSqlWriteProvider_ACU(provider);
              if (chat !== getChatArray_ACU()) throw new Error('保存期间聊天已替换');
              if (before === null) {
                provider.clearRuntimeData();
              } else {
                _set_currentJsonTableData_ACU(cloneTableData_ACU(before));
                const restored = await provider.replaceAllData!(before);
                if (!restored.success) throw new Error(restored.error || 'replaceAllData failed');
                assertCurrentSqlWriteProvider_ACU(provider);
              }
            } catch (restoreError) {
              provider.dispose();
              throw new SqliteWasmRecoveryBlockedError_ACU(
                `${options.reason}: ${String(error)}；SQLite 写前状态恢复失败：${String(restoreError)}`, restoreError,
              );
            }
          } else if (!options.chatView && options.signal && getActiveStorageProvider()?.hasPendingWasmCrashRecovery_ACU?.()) {
            requiresRuntimeReload = true;
          }
          throw error;
        } finally {
          if (provider) provider.onSqlWritePublished_ACU = undefined;
        }
      }, () => options.chatView ? [] : commitRevisionWriteSet);
    });
  } catch (error: any) {
    const isWasmRecoveryPreconditionStop = error instanceof SqliteWasmRecoveryAbortedError_ACU
      || error instanceof SqliteWasmRecoveryBlockedError_ACU;
    const skipReloadForUnpersistedWasmCrash = requiresRuntimeReload
      && !isWasmRecoveryPreconditionStop
      && shouldSkipReloadForUnpersistedWasmCrash_ACU(options);
    let reloadFailureDetail = '';
    if (skipReloadForUnpersistedWasmCrash) {
      reloadFailureDetail = '（存在未写入聊天的改动，已停止重新载入以免覆盖）';
      logWarn_ACU(
        `[TableUpdateCommit] ${options.reason} skipped runtime reload after wasm crash because unpersisted runtime-only changes remain pending.`,
      );
    } else if (requiresRuntimeReload && !isWasmRecoveryPreconditionStop) {
      try {
        const reloadResult = await reloadStorageProvider();
        if (reloadResult && (!reloadResult.ok || reloadResult.degraded)) {
          const reloadReason = [reloadResult.failureCode, reloadResult.error].filter(Boolean).join(': ') || '存储运行时重载失败或已降级';
          reloadFailureDetail = `（回滚后运行时重载失败/降级：${reloadReason}）`;
          logError_ACU(`[TableUpdateCommit] ${options.reason} runtime reload degraded/failed after persistence failure: ${reloadReason}`, reloadResult);
        }
      } catch (reloadError) {
        logError_ACU(`[TableUpdateCommit] ${options.reason} failed to reload runtime after persistence failure:`, reloadError);
      }
    }
    const baseMessage = error?.message || String(error);
    const message = reloadFailureDetail ? `${baseMessage}${reloadFailureDetail}` : baseMessage;
    if (error?.name === 'AbortError') {
      return { success: false, aborted: true, error: message, errorCategory: 'precondition' };
    }
    if (error instanceof TableFillTargetStaleError_ACU) {
      return { success: false, error: message, errorCategory: 'precondition', diagnosticCode: error.code };
    }
    if (isWasmRecoveryPreconditionStop) {
      return { success: false, error: message, errorCategory: 'precondition' };
    }
    const errorCategory: TableUpdateCommitErrorCategory_ACU = error instanceof TableUpdateCommitError_ACU
      ? error.category
      : 'infrastructure';
    logError_ACU(`[TableUpdateCommit] ${options.reason} failed:`, error);
    return {
      success: false,
      error: message,
      errorCategory,
    };
  }
}

/** 只用于 live SQL 写入：宿主可能先于 CHAT_CHANGED 切聊，ready 的旧引擎不能参与本次计算。 */
export function assertCurrentSqlWriteProvider_ACU(provider: ITableStorageProvider): void {
  if (provider.mode === 'sqlite' && (provider !== getActiveStorageProvider()
    || !isSqliteRuntimeReadyForCurrentChat_ACU(getChatArray_ACU(), getCurrentIsolationKey_ACU()))) {
    throw new TableUpdateCommitError_ACU('当前聊天的 SQLite 运行时尚未就绪，已拒绝写入。', 'precondition');
  }
}

export interface RunSqliteRuntimeMutationCommitOptions_ACU<T> extends Omit<RunTableUpdateCommitOptions_ACU, 'operations'> {
  sql: string;
  params?: (string | number | null)[];
  validate?: (input: { mutationResult: SqlMutationResult; tableData: TableDataObject_ACU }) => string | null;
  mapValue: (input: { mutationResult: SqlMutationResult; tableData: TableDataObject_ACU }) => T;
}

export async function runSqliteRuntimeMutationCommit_ACU<T>(
  options: RunSqliteRuntimeMutationCommitOptions_ACU<T>,
): Promise<RunTableUpdateCommitResult_ACU<T>> {
  return runTableUpdateCommit_ACU(options, async ({ workingData, bindSqlWriteProvider }) => {
    const provider = await ensureStorageProviderReady_ACU();
    bindSqlWriteProvider(provider);
    assertExpectedCommitScope_ACU(options, 'SQL 应用前');
    const runtimeData = (workingData || currentJsonTableData_ACU) as TableDataObject_ACU | null;
    const runtimeSql = runtimeData && !provider.executeMutationRecoverable_ACU
      ? rebindSqlMutationIdentifiers_ACU([options.sql], runtimeData)[0]
      : options.sql;
    const recoveryOptions = { expectedChatKey: options.chatKey, expectedIsolationKey: options.isolationKey };
    const { operations, ...mutationResult } = typeof provider.executeMutationRecoverable_ACU === 'function'
      ? await provider.executeMutationRecoverable_ACU(runtimeSql, options.params, recoveryOptions)
      : provider.executeMutation(runtimeSql, options.params);
    assertExpectedCommitScope_ACU(options, 'SQL 应用后');
    if (mutationResult.errors?.length) {
      return { success: false, error: mutationResult.errors.join(', '), mutationResult };
    }
    const tableData = mutationResult.tableData ?? provider.getCurrentDataStrict_ACU?.();
    if (!tableData || !operations) throw new Error('SQLite provider 未返回本次写入结果。');
    const validationError = options.validate?.({ mutationResult, tableData: tableData as TableDataObject_ACU });
    if (validationError) {
      return { success: false, error: validationError, mutationResult, tableData: tableData as TableDataObject_ACU };
    }
    return {
      success: true,
      value: options.mapValue({ mutationResult, tableData: tableData as TableDataObject_ACU }),
      tableData,
      mutationResult,
      persist: { operations },
    };
  });
}
