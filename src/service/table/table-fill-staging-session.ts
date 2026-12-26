import type { SqlTableApplyScope_ACU } from '../../shared/table-storage-provider';
import type { RuntimeEffectiveSchema_ACU } from '../../data/sqlite/sync-bridge';
import { getRuntimeEffectiveSchema_ACU } from '../../shared/ddl-utils';
import type { TableDataObject_ACU } from '../../shared/models/table-data';
import { logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { applySpecialIndexSequenceToSummaryTables_ACU } from '../runtime/helpers-table-lock';
import { parseAndApplyTableEditsToData_ACU } from '../ai/prompt-builder';
import { getCurrentStorageMode, isSqliteMode } from './storage-mode';
import { createDetachedSqlTableService_ACU } from './table-storage-strategy';
import { SqliteWasmRecoveryAbortedError_ACU, type SqlTableService } from './sql-table-service';
import {
  assembleBucketWorkingView_ACU,
  mergeTargetOverlayFromBucket_ACU,
  type TableFillStagingRunContext_ACU,
  type TableFillTargetOverlay_ACU,
} from './table-fill-boundary-staging';

export interface StagingBucketInput_ACU {
  historicalBase: Record<string, any>;
  saveTargetIndex?: number;
  logicalTarget?: import('../zero-layer/timeline').ZeroLayerFloorRef_ACU & { kind: 'logical' };
  updateMode: string;
  sqlTexts?: string[];
  dslResponses?: Array<{ aiResponse: string; targetSheetKeys: readonly string[] }>;
  /** 调用方已在隔离副本上应用 DSL 时，直接收口 overlay，不再二次应用。 */
  appliedTableData?: Record<string, any>;
  /** 本批实际填写的目标表键；传入时仅更新这些表的 overlay，不把其他表从旧基底拷入暂存。 */
  targetSheetKeys?: readonly string[];
  sqlApplyScope?: SqlTableApplyScope_ACU;
}

export type StagingBucketResult_ACU =
  | { ok: true; overlay: TableFillTargetOverlay_ACU; tableData: Record<string, any> }
  | { ok: false; error: string; errorCategory: 'model' | 'infrastructure' | 'precondition' };

export interface TableFillStagingSession_ACU {
  applyBucket(input: StagingBucketInput_ACU): Promise<StagingBucketResult_ACU>;
  getTargetOverlay(): TableFillTargetOverlay_ACU;
  discard(): Promise<void>;
}

export function createTableFillStagingSession_ACU(
  run: TableFillStagingRunContext_ACU,
  assertCurrent?: () => void,
): TableFillStagingSession_ACU {
  let discarded = false;
  let detachedProvider: SqlTableService | null = null;

  const assertScope = (phase: string): StagingBucketResult_ACU | null => {
    if (discarded) {
      return { ok: false, error: `staging session 已释放，拒绝 ${phase}。`, errorCategory: 'precondition' };
    }
    try { assertCurrent?.(); }
    catch { return { ok: false, error: 'staging session 租约已失效。', errorCategory: 'precondition' }; }
    if (run.storageMode && run.storageMode !== getCurrentStorageMode()) {
      return { ok: false, error: 'staging session 存储模式已变化。', errorCategory: 'precondition' };
    }
    if (String(currentChatFileIdentifier_ACU || '') !== String(run.chatKey || '')
      || String(getCurrentIsolationKey_ACU() || '') !== String(run.isolationKey || '')) {
      return { ok: false, error: `staging session ${phase} 检测到聊天已切换。`, errorCategory: 'precondition' };
    }
    return null;
  };

  const releaseDetached = async (): Promise<void> => {
    if (!detachedProvider) return;
    try {
      detachedProvider.dispose();
    } catch (error) {
      logWarn_ACU('[TableFillStagingSession] 释放 detached SQLite 失败。', error);
    }
    detachedProvider = null;
  };

  return {
    getTargetOverlay() {
      return run.overlay;
    },
    async discard() {
      discarded = true;
      await releaseDetached();
    },
    async applyBucket(input: StagingBucketInput_ACU): Promise<StagingBucketResult_ACU> {
      const scopeError = assertScope('applyBucket');
      if (scopeError) return scopeError;
      if (run.logicalTarget) {
        if (input.saveTargetIndex !== undefined || JSON.stringify(input.logicalTarget) !== JSON.stringify(run.logicalTarget)) {
          return { ok: false, error: 'staging session 逻辑楼层身份不匹配。', errorCategory: 'precondition' };
        }
      } else if (input.logicalTarget || !Number.isSafeInteger(input.saveTargetIndex) || input.saveTargetIndex! < 0) {
        return { ok: false, error: 'staging session 物理目标下标无效。', errorCategory: 'precondition' };
      }
      const bucketTargetSheetKeys = Array.isArray(input.targetSheetKeys)
        ? input.targetSheetKeys.filter(sheetKey => run.targetSheetKeys.includes(sheetKey))
        : undefined;
      const mergeOverlay = (data: Record<string, any>) => {
        const stale = assertScope('mergeOverlay');
        if (stale?.ok === false) throw new Error(stale.error);
        return mergeTargetOverlayFromBucket_ACU(
          run.overlay,
          data,
          input.saveTargetIndex ?? null,
          input.logicalTarget,
          bucketTargetSheetKeys,
        );
      };
      const workingView = assembleBucketWorkingView_ACU(input.historicalBase, run.overlay);
      try {
        if (input.appliedTableData && typeof input.appliedTableData === 'object') {
          run.overlay = mergeOverlay(input.appliedTableData);
          return { ok: true, overlay: run.overlay, tableData: input.appliedTableData };
        }
        if (isSqliteMode() && Array.isArray(input.sqlTexts) && input.sqlTexts.length > 0) {
          await releaseDetached();
          detachedProvider = createDetachedSqlTableService_ACU();
          const loaded = await detachedProvider.loadFromData(workingView as TableDataObject_ACU);
          if (loaded.error || !detachedProvider.isReady()) {
            await releaseDetached();
            return {
              ok: false,
              error: loaded.error || 'staging detached SQLite 未能就绪。',
              errorCategory: 'infrastructure',
            };
          }
          const stale = assertScope('afterLoad');
          if (stale) { await releaseDetached(); return stale; }
          const parseResult = typeof detachedProvider.applyEditsWithSystemRowIdsRecoverable_ACU === 'function'
            ? await detachedProvider.applyEditsWithSystemRowIdsRecoverable_ACU(
              input.sqlTexts,
              input.updateMode,
              input.sqlApplyScope,
              {
                expectedChatKey: String(run.chatKey || ''),
                expectedIsolationKey: String(run.isolationKey || ''),
                fallbackData: workingView as TableDataObject_ACU,
              },
            )
            : detachedProvider.applyEditsWithSystemRowIds(
              input.sqlTexts,
              input.updateMode,
              input.sqlApplyScope,
            );
          const staleAfterApply = assertScope('afterApply');
          if (staleAfterApply) { await releaseDetached(); return staleAfterApply; }
          if (!parseResult?.success || !parseResult.tableData) {
            await releaseDetached();
            return {
              ok: false,
              error: parseResult?.error || 'staging SQL 执行失败。',
              errorCategory: 'model',
            };
          }
          const tableData = parseResult.tableData as Record<string, any>;
          const targetScopedView: Record<string, any> = {};
          for (const sheetKey of (bucketTargetSheetKeys ?? run.targetSheetKeys)) {
            if (tableData[sheetKey] && typeof tableData[sheetKey] === 'object') {
              if (run.overlay.preBoundaryBaseBySheet?.[sheetKey]) {
                // SELECT * 按物理列序导出；建表映射按 DDL 顺序给出唯一的工作视图下标。
                // 只有两边所有列都已映射时才还原，列不齐时直接沿用 SQLite 的完整导出。
                const exported = tableData[sheetKey];
                const schema = getRuntimeEffectiveSchema_ACU(exported) as RuntimeEffectiveSchema_ACU | undefined;
                const mappings = schema?.columnMap.mappings;
                const original = workingView[sheetKey];
                const header = original.content[0];
                const content = exported.content;
                if (mappings && mappings.length === header.length && mappings.length === content[0].length) {
                  content[0] = header;
                  if (mappings.some(({ sourceIndex }, i) => sourceIndex !== i)) {
                    for (let i = 1; i < content.length; i++) {
                      const row = content[i].slice();
                      mappings.forEach(({ sourceIndex }, j) => { content[i][sourceIndex] = row[j]; });
                    }
                  }
                  tableData[sheetKey] = { ...original, content };
                }
              }
              targetScopedView[sheetKey] = tableData[sheetKey];
            }
          }
          applySpecialIndexSequenceToSummaryTables_ACU(targetScopedView);
          run.overlay = mergeOverlay(tableData);
          await releaseDetached();
          logDebug_ACU(`[TableFillStagingSession] SQLite bucket 已累积 overlay：runId=${run.runId}, target=${input.saveTargetIndex}, sheets=${run.targetSheetKeys.join('、')}`);
          return { ok: true, overlay: run.overlay, tableData };
        }

        let workingTableData = JSON.parse(JSON.stringify(workingView));
        if (Array.isArray(input.dslResponses)) {
          for (const response of input.dslResponses) {
            const parseResult: any = parseAndApplyTableEditsToData_ACU(
              response.aiResponse,
              workingTableData,
              input.updateMode,
              false,
            );
            const parseSuccess = typeof parseResult === 'object' && parseResult !== null ? parseResult.success : !!parseResult;
            if (!parseSuccess) {
              return {
                ok: false,
                error: (parseResult && typeof parseResult.error === 'string' && parseResult.error)
                  ? parseResult.error
                  : 'staging DSL 应用失败。',
                errorCategory: 'model',
              };
            }
            if (parseResult?.workingData) workingTableData = parseResult.workingData;
            const parsedKeys: string[] = Array.isArray(parseResult?.modifiedKeys) ? parseResult.modifiedKeys : [];
            const unauthorized = parsedKeys.filter(sheetKey => !run.targetSheetKeys.includes(sheetKey));
            if (unauthorized.length > 0) {
              return {
                ok: false,
                error: `staging DSL 越权修改了非目标表（${unauthorized.join(', ')}）。`,
                errorCategory: 'model',
              };
            }
          }
        }
        run.overlay = mergeOverlay(workingTableData);
        logDebug_ACU(`[TableFillStagingSession] native bucket 已累积 overlay：runId=${run.runId}, target=${input.saveTargetIndex}, sheets=${run.targetSheetKeys.join('、')}`);
        return { ok: true, overlay: run.overlay, tableData: workingTableData };
      } catch (error: any) {
        await releaseDetached();
        const isPreconditionAbort = error instanceof SqliteWasmRecoveryAbortedError_ACU;
        return {
          ok: false,
          error: error?.message || String(error),
          errorCategory: isPreconditionAbort ? 'precondition' : 'infrastructure',
        };
      }
    },
  };
}
