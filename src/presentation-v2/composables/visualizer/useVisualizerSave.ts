import { TABLE_ORDER_FIELD_ACU } from '../../../shared/constants';
import { topLevelWindow_ACU } from '../../../shared/env';
import { notifyTemplateRuntimeCommitted_ACU } from '../../../shared/template-runtime-change';
import {
  applySheetOrderNumbers_ACU,
  ensureSheetOrderNumbers_ACU,
  isSummaryOrOutlineTable_ACU,
  logDebug_ACU,
  logWarn_ACU,
  parseTableTemplateJson_ACU,
} from '../../../shared/utils';
import {
  isDefaultTemplatePresetSelection_ACU,
  normalizeTemplatePresetSelectionValue_ACU,
} from '../../../shared/template-preset-utils';
import { getChatArray_ACU } from '../../../service/chat/chat-service';
import {
  currentJsonTableData_ACU,
  getCurrentIsolationKey_ACU,
  settings_ACU,
  _set_currentJsonTableData_ACU,
} from '../../../service/runtime/state-manager';
import {
  applySummaryIndexSequenceToTable_ACU,
  deleteTableLocksForSheet_ACU,
  getSummaryIndexColumnIndex_ACU,
  saveTableLocksForSheet_ACU,
  setSpecialIndexLockEnabled_ACU,
} from '../../../service/runtime/helpers-remaining';
import { getCurrentWorldbookConfig_ACU } from '../../../service/settings/settings-readers';
import { isVectorPipelineEnabledForCurrentChat_ACU } from '../../../service/fill-mode/fill-mode-gate';

import { runTableUpdateCommit_ACU } from '../../../service/table/table-update-commit';
import {
  getLatestAiMessageIndexFromChat_ACU,
  resolveTableHistoryStateFromChat_ACU,
} from '../../../service/table/table-history';
import { isSqliteMode } from '../../../service/table/storage-mode';
import { commitCurrentFloorTemplateChanges_ACU, commitCurrentFloorTemplateScopeOnly_ACU, demoteTemplateOnlyRootToScopeOnly_ACU, isHistoryBlockEligibleForCurrentTableArchive_ACU } from '../../../service/table/storage-frame-v2-persist';
import { loadTableStateFromFramesV2Detailed_ACU, validateCurrentChatTableRecovery_ACU } from '../../../service/table/storage-frame-v2-replay';
import {
  createV2HistoryRewriteState_ACU,
  decoratePostRewriteFailureError_ACU,
  flushCurrentTableArchiveSuccessNotice_ACU,
  formatCurrentTableArchiveBlockedMessage_ACU,
  tryAutoEstablishCurrentTableArchive_ACU,
  type V2HistoryRewriteState_ACU,
} from '../../../service/table/table-v2-recovery-service';
import { captureTableRuntimeRevisionForWriteSet_ACU } from '../../../service/table/table-write-transaction';
import { preflightSchemaMigrations_ACU } from '../../../service/table/schema-migration-preflight';
import { resolveTemplateSwitchMode_ACU } from '../../../service/table/template-switch-mode-resolver';
import type { TableDataObject_ACU } from '../../../shared/models/table-data';
import { normalizeCanonicalTableRows_ACU } from '../../../shared/canonical-row-normalizer';
import { reloadStorageProvider } from '../../../service/table/table-storage-strategy';
import { applyTemplateScopeForCurrentChat_ACU } from '../../../service/settings/settings-service';
import {
  buildChatSheetGuideDataFromData_ACU,
  getChatSheetGuideDataForIsolationKey_ACU,
  getSortedSheetKeys_ACU,
  materializeDataFromSheetGuide_ACU,
  sanitizeTemplateSnapshotForChat_ACU,
} from '../../../service/template/chat-scope';
import { stripConflictingTableAliasesForTemplate_ACU } from '../../../service/template/chat-template-reconciler';
import { projectV2ReplayDataForDisplay_ACU } from '../../../service/runtime/v2-display-projection';
import { generateDDL, validateDDLTextAgainstHeaders_ACU } from '../../../data/sqlite/schema-mapper';
import {
  applyTemplatePresetToCurrent_ACU,
  getTemplatePreset_ACU,
  resolveActiveTemplatePresetName_ACU,
  upsertTemplatePreset_ACU,
} from '../../../service/template/template-preset-service';
import {
  ensureExportConfigDefaults_ACU,
  ensureGlobalInjectionConfigDefaults_ACU,
  getGlobalInjectionConfigFromData_ACU,
  purgeSheetKeysFromChatHistoryHard_ACU,
} from '../../../service/worldbook/injection-engine';
import { refreshMergedDataAndNotify_ACU, updateReadableLorebookEntry_ACU } from '../../../service/worldbook/pipeline';
import { enqueueSummaryVectorIndexFlush_ACU } from '../../../service/vector/summary-vector-index-flush-queue';
import { deleteCurrentSummaryVectorIndexFromChat_ACU } from '../../../service/vector/summary-vector-index-chat-service';
import {
  applyVisualizerPendingDataOps_ACU,
  hasVisualizerPendingDataOps_ACU,
  replaceVisualizerTemporaryRowIds_ACU,
} from '../../../service/visualizer/visualizer-data-ops';
import { useToastStore } from '../../stores/toast-store';
import { formatTemplateOperationError_ACU } from '../template-operation-error';
import {
  captureCurrentRecoveryScope_ACU,
  currentRecoveryScopeMatches_ACU,
  ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
  runUnreadableRecoveryChoiceFlow_ACU,
} from '../useTemplateRecoveryGuard';
import {
  extractTemplateSheetDefinitionsForChoice_ACU,
  isEvidenceOnlyHistoryBlockLike_ACU,
} from '../useUnreadableRecoveryChoiceFlow';
import type { V2HistoryBlockDetail_ACU } from '../../../service/table/storage-frame-v2-persist';
import { useVisualizerStore, type VisualizerLockDraft, type VisualizerSaveTarget } from '../../stores/visualizer-store';

export interface VisualizerSaveInteractions {
  requestGlobalPresetName?: (defaultName: string) => string | null | Promise<string | null>;
  confirmOverwriteGlobalPreset?: (presetName: string) => boolean | Promise<boolean>;
  confirmDestructiveSchemaChange?: (summary: VisualizerDestructiveSchemaChangeSummary) => boolean | Promise<boolean>;
  requestSchemaMigrationChoice?: (summary: VisualizerSchemaMigrationChoiceSummary) => string | null | Promise<string | null>;
}

export interface VisualizerSchemaMigrationChoiceSummary {
  sheetKey: string;
  message: string;
  choices: Array<{ id: string; label: string }>;
  /** Rebase keeps the candidate Sheet authoritative when no historical mapping is desired. */
  rebaseChoiceId: string;
}

export interface VisualizerDestructiveSchemaChangeSummary {
  sheets: Array<{
    sheetKey: string;
    tableName: string;
    droppedColumns: Array<{ physicalName: string; displayHeader: string; index: number }>;
    affectedRowCount: number;
  }>;
}

type GlobalTemplateSaveResult =
  | { status: 'saved'; presetName: string }
  | { status: 'unchanged' }
  | { status: 'cancelled' }
  | { status: 'draft_changed' }
  | {
    status: 'scope_switched';
    presetWritten: boolean;
    presetName?: string;
    applied: boolean;
    originalChatChanged?: boolean;
  };

function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function applySpecialIndexSequenceFromDrafts(
  data: Record<string, any>,
  lockDrafts: Record<string, VisualizerLockDraft>,
): void {
  Object.keys(data || {}).forEach(sheetKey => {
    if (!sheetKey.startsWith('sheet_')) return;
    const table = data[sheetKey];
    if (!table || !isSummaryOrOutlineTable_ACU(String(table.name || ''))) return;
    if (lockDrafts[sheetKey]?.specialIndexLocked === false) return;
    const colIndex = getSummaryIndexColumnIndex_ACU(table);
    if (colIndex < 0) return;
    applySummaryIndexSequenceToTable_ACU(table, colIndex);
  });
}

function buildOrderedData(
  tempData: Record<string, any> | null,
  sheetOrder: string[],
  lockDrafts: Record<string, VisualizerLockDraft>,
  options: {
    /** When false, preserve existing orderNo values (sparse holes allowed). Default true. */
    renumberOrder?: boolean;
    /** When false, skip summary special-index rewrite that mutates content. Default true. */
    applySpecialIndex?: boolean;
  } = {},
): Record<string, any> {
  const source = tempData || { mate: { type: 'chatSheets', version: 1 } };
  const orderedData: Record<string, any> = {};
  Object.keys(source).forEach(key => {
    if (!key.startsWith('sheet_')) orderedData[key] = cloneData(source[key]);
  });
  sheetOrder.forEach(key => {
    if (source[key]) orderedData[key] = cloneData(source[key]);
  });
  const renumberOrder = options.renumberOrder !== false;
  const applySpecialIndex = options.applySpecialIndex !== false;
  if (renumberOrder) applySheetOrderNumbers_ACU(orderedData, sheetOrder);
  if (applySpecialIndex) applySpecialIndexSequenceFromDrafts(orderedData, lockDrafts);
  return orderedData;
}

function saveLockDrafts(drafts: Record<string, VisualizerLockDraft>, tempData: Record<string, any> | null): void {
  Object.entries(drafts || {}).forEach(([sheetKey, draft]) => {
    if (!sheetKey) return;
    // 草稿索引指向编辑器工作副本：以它为上下文把索引解析为身份键（row_id/列名）后存储。
    saveTableLocksForSheet_ACU(sheetKey, {
      rows: new Set(draft.rows || []),
      cols: new Set(draft.cols || []),
      cells: new Set(draft.cells || []),
    }, tempData?.[sheetKey]?.content);
    setSpecialIndexLockEnabled_ACU(sheetKey, draft.specialIndexLocked !== false);
  });
}

type VisualizerTemplateChanges_ACU = {
  addedSheetKeys: string[];
  schemaChangedSheetKeys: string[];
  metadataChangedSheetKeys: string[];
  deletedSheetKeys: string[];
  mateChanged: boolean;
};

function sortForComparison_ACU(value: any): any {
  if (Array.isArray(value)) return value.map(sortForComparison_ACU);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value).sort().reduce<Record<string, any>>((result, key) => {
    result[key] = sortForComparison_ACU(value[key]);
    return result;
  }, {});
}

function sameTemplateValue_ACU(left: any, right: any): boolean {
  return JSON.stringify(sortForComparison_ACU(left)) === JSON.stringify(sortForComparison_ACU(right));
}

function projectSheetSchema_ACU(sheet: any): Record<string, any> {
  return {
    uid: sheet?.uid,
    headers: Array.isArray(sheet?.content?.[0]) ? cloneData(sheet.content[0]) : [],
    ddl: sheet?.sourceData?.ddl || '',
  };
}

function projectSheetPersistentMetadata_ACU(sheet: any): Record<string, any> {
  const sourceData = cloneData(sheet?.sourceData || {});
  delete sourceData.ddl;
  const metadata: Record<string, any> = { sourceData };
  if (sheet?.name !== undefined) metadata.name = sheet.name;
  if (sheet?.orderNo !== undefined) metadata.orderNo = sheet.orderNo;
  if (sheet?.updateConfig !== undefined) metadata.updateConfig = cloneData(sheet.updateConfig);
  if (sheet?.exportConfig !== undefined) metadata.exportConfig = cloneData(sheet.exportConfig);
  return metadata;
}

/**
 * mate 级持久化投影。
 * 只纳入「用户可在编辑器中修改」的 mate 字段：
 * - globalInjectionConfig：全局注入位置配置（唯一 UI 入口）
 * 刻意排除：
 * - type / version：结构常量，由 sanitize / ensure 链路补齐，纳入会产生伪变更
 * - updateConfigUiSentinel：由持久层补齐（storage-frame-v2-persist.ts:3145），
 *   UI 侧写的是 sheet.updateConfig.uiSentinel，与 mate 无关
 * 两侧都必须过 ensureGlobalInjectionConfigDefaults_ACU 规范化，
 * 否则「基线未含该字段 + 草稿已被 ensureWriteBack 写入默认值」会被误判为变更。
 */
function projectTemplateMateProjection_ACU(data: Record<string, any> | null): Record<string, any> {
  return {
    globalInjectionConfig: ensureGlobalInjectionConfigDefaults_ACU(
      cloneData(data?.mate?.globalInjectionConfig ?? null),
    ),
  };
}

function classifyVisualizerTemplateChanges_ACU(
  baseData: Record<string, any> | null,
  nextData: Record<string, any>,
): VisualizerTemplateChanges_ACU {
  const baseKeys = Object.keys(baseData || {}).filter(key => key.startsWith('sheet_'));
  const nextKeys = Object.keys(nextData || {}).filter(key => key.startsWith('sheet_'));
  const addedSheetKeys = nextKeys.filter(key => !baseKeys.includes(key));
  const deletedSheetKeys = baseKeys.filter(key => !nextKeys.includes(key));
  const schemaChangedSheetKeys = nextKeys.filter(key => baseData?.[key]
    && !sameTemplateValue_ACU(projectSheetSchema_ACU(baseData[key]), projectSheetSchema_ACU(nextData[key])));
  const metadataChangedSheetKeys = nextKeys.filter(key => baseData?.[key]
    && !sameTemplateValue_ACU(projectSheetPersistentMetadata_ACU(baseData[key]), projectSheetPersistentMetadata_ACU(nextData[key])));
  const mateChanged = !sameTemplateValue_ACU(
    projectTemplateMateProjection_ACU(baseData),
    projectTemplateMateProjection_ACU(nextData),
  );
  return { addedSheetKeys, schemaChangedSheetKeys, metadataChangedSheetKeys, deletedSheetKeys, mateChanged };
}

function prepareTemplateSheetsForCommit_ACU(
  data: Record<string, any>,
  sheetKeys: string[],
): { removedNullRowCount: number } {
  const scopedData = Object.fromEntries(sheetKeys.map(sheetKey => [sheetKey, data[sheetKey]]));
  const normalization = normalizeCanonicalTableRows_ACU(scopedData);
  if (normalization.errors.length > 0) {
    throw new Error(`模板保存被拒绝：存在无法自动合并的 row_id 问题。`);
  }
  for (const sheetKey of sheetKeys) {
    const sheet = data[sheetKey];
    const headers = sheet?.content?.[0];
    if (!sheet || !Array.isArray(headers) || headers[0] !== 'row_id') {
      throw new Error(`模板保存被拒绝：${sheetKey} 缺少 row_id 表头。`);
    }
    if (!sheet.sourceData || typeof sheet.sourceData !== 'object') sheet.sourceData = {};
    if (!String(sheet.sourceData.ddl || '').trim()) sheet.sourceData.ddl = generateDDL(sheet, sheet.uid || sheetKey);
    const ddlValidation = validateDDLTextAgainstHeaders_ACU(sheet.sourceData.ddl, headers);
    if (!ddlValidation.valid) throw new Error(`模板保存被拒绝：${sheetKey} 的 DDL 无法 strict hydrate：${ddlValidation.message}`);
  }
  return { removedNullRowCount: normalization.removedRows.length };
}

async function saveGlobalTemplateSnapshot(
  orderedData: Record<string, any>,
  interactions: VisualizerSaveInteractions,
  context: {
    isScopeCurrent: () => boolean;
    isDraftUnchanged: () => boolean;
    rewriteState: V2HistoryRewriteState_ACU;
  },
): Promise<GlobalTemplateSaveResult> {
  const templateObj: Record<string, any> = {};
  Object.keys(orderedData || {}).forEach(key => {
    if (!key.startsWith('sheet_')) templateObj[key] = cloneData(orderedData[key]);
  });
  if (!templateObj.mate || typeof templateObj.mate !== 'object') {
    templateObj.mate = { type: 'chatSheets', version: 1 };
  }
  if (!templateObj.mate.type) templateObj.mate.type = 'chatSheets';
  if (!Number.isFinite(templateObj.mate.version)) templateObj.mate.version = 1;
  templateObj.mate.globalInjectionConfig = getGlobalInjectionConfigFromData_ACU(orderedData, {
    ensureWriteBack: true,
  });

  const orderedSheetKeys = getSortedSheetKeys_ACU(orderedData, { ignoreChatGuide: true });
  orderedSheetKeys.forEach(key => {
    const currentTable = orderedData?.[key];
    if (!currentTable || typeof currentTable !== 'object') return;
    const templateTable = cloneData(currentTable);
    if (Array.isArray(templateTable.content) && templateTable.content.length > 1) {
      templateTable.content = [templateTable.content[0]];
    }
    templateTable[TABLE_ORDER_FIELD_ACU] = currentTable[TABLE_ORDER_FIELD_ACU];
    templateObj[key] = templateTable;
  });

  ensureSheetOrderNumbers_ACU(templateObj, {
    baseOrderKeys: orderedSheetKeys,
    forceRebuild: false,
  });

  const isolationKey = getCurrentIsolationKey_ACU();
  const activePresetName = normalizeTemplatePresetSelectionValue_ACU(
    resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey }),
  );
  let finalGlobalPresetName = activePresetName;
  if (isDefaultTemplatePresetSelection_ACU(finalGlobalPresetName)) {
    const promptedName = interactions.requestGlobalPresetName
      ? await interactions.requestGlobalPresetName('新模板预设')
      : null;
    if (!context.isScopeCurrent()) {
      return { status: 'scope_switched', presetWritten: false, applied: false };
    }
    if (!promptedName) return { status: 'cancelled' };
    if (!context.isDraftUnchanged()) return { status: 'draft_changed' };
    finalGlobalPresetName = normalizeTemplatePresetSelectionValue_ACU(String(promptedName).trim());
  } else {
    const confirmed = interactions.confirmOverwriteGlobalPreset
      ? await interactions.confirmOverwriteGlobalPreset(finalGlobalPresetName)
      : false;
    if (!context.isScopeCurrent()) {
      return { status: 'scope_switched', presetWritten: false, applied: false };
    }
    if (!confirmed) return { status: 'cancelled' };
    if (!context.isDraftUnchanged()) return { status: 'draft_changed' };
  }
  if (!finalGlobalPresetName) return { status: 'cancelled' };
  if (!context.isScopeCurrent()) {
    return { status: 'scope_switched', presetWritten: false, applied: false };
  }
  if (!context.isDraftUnchanged()) return { status: 'draft_changed' };

  const preparedSnapshot = sanitizeTemplateSnapshotForChat_ACU(templateObj);
  // 比较对象是「目标预设自身」的 templateStr，而不是全局 profile 串：
  // 目标预设不存在（新建场景）视为有变化，必须落库。
  const targetPresetStr = getTemplatePreset_ACU(finalGlobalPresetName)?.templateStr || '';
  if (!preparedSnapshot?.templateStr) {
    throw new Error('无法生成模板快照。');
  }
  if (targetPresetStr && preparedSnapshot.templateStr === targetPresetStr) return { status: 'unchanged' };
  const presetSaved = upsertTemplatePreset_ACU(finalGlobalPresetName, preparedSnapshot.templateStr);
  if (!presetSaved) throw new Error('无法写入全局预设库。');

  let applied: Awaited<ReturnType<typeof applyTemplatePresetToCurrent_ACU>>;
  try {
    applied = await applyTemplatePresetToCurrent_ACU(finalGlobalPresetName, {
      source: 'visualizer_v2_save_to_global',
      updateGlobal: true,
      save: true,
      persistChatScope: false,
      rewriteState: context.rewriteState,
    });
  } catch (error) {
    const rawError = error instanceof Error ? error.message : String(error || '模板快照应用失败。');
    const errObj = error && typeof error === 'object' ? (error as Record<string, any>) : null;
    if (!context.isScopeCurrent() || errObj?.scopeSwitched === true) {
      return {
        status: 'scope_switched',
        presetWritten: true,
        presetName: finalGlobalPresetName,
        applied: errObj?.globalTemplateSaved === true,
        originalChatChanged: Boolean(
          errObj?.committedToOriginalChat === true
          || context.rewriteState.rewriteUsed
          || rawError.includes('原聊天的模板变更已保存'),
        ),
      };
    }
    throw new Error(
      decoratePostRewriteFailureError_ACU(
        context.rewriteState,
        `全局预设「${finalGlobalPresetName}」已写入预设库，但尚未应用到当前生效模板：${rawError}`,
        '全局模板应用',
      ),
    );
  }
  const appliedObj = applied && typeof applied === 'object' ? (applied as Record<string, any>) : null;
  const applySucceeded = Boolean(applied)
    && !(appliedObj && 'saved' in appliedObj && appliedObj.saved === false);
  const globalTemplateSaved = appliedObj && typeof appliedObj.globalTemplateSaved === 'boolean'
    ? appliedObj.globalTemplateSaved
    : applySucceeded;
  const rawError = appliedObj && typeof appliedObj.error === 'string'
    ? appliedObj.error
    : '';
  const committedToOriginalChat = Boolean(
    appliedObj?.committedToOriginalChat === true
    || appliedObj?.reconciledCurrentChat === true
    || rawError.includes('原聊天的模板变更已保存'),
  );
  const hasExplicitScopeMeta = Boolean(
    appliedObj
    && ('committedToOriginalChat' in appliedObj
      || 'reconciledCurrentChat' in appliedObj
      || 'globalTemplateSaved' in appliedObj
      || 'scopeSwitched' in appliedObj),
  );
  if (!context.isScopeCurrent() || appliedObj?.scopeSwitched === true) {
    return {
      status: 'scope_switched',
      presetWritten: true,
      presetName: finalGlobalPresetName,
      applied: globalTemplateSaved,
      originalChatChanged: hasExplicitScopeMeta
        ? (committedToOriginalChat || context.rewriteState.rewriteUsed)
        : (globalTemplateSaved || context.rewriteState.rewriteUsed || committedToOriginalChat),
    };
  }
  // S1-3：inherit_global 聊天下全局切换经协调器，失败（含破坏性 blockers）时
  // 全局预设名/生效模板未变，抛错让保存流程按失败收尾，并如实说明预设已写入预设库。
  if (!applySucceeded) {
    const errorDetail = rawError || '模板快照应用失败。';
    if (committedToOriginalChat && !globalTemplateSaved) {
      const mergedMessage = errorDetail.includes('原聊天的模板变更已保存')
        ? `全局预设「${finalGlobalPresetName}」已写入预设库，但尚未应用为全局模板；${errorDetail}`
        : `全局预设「${finalGlobalPresetName}」已写入预设库，但尚未应用为全局模板；原聊天的模板变更已保存（保留为原聊天独立覆盖），失败原因：${errorDetail}`;
      throw new Error(
        decoratePostRewriteFailureError_ACU(
          context.rewriteState,
          mergedMessage,
          '全局模板应用',
        ),
      );
    }
    throw new Error(
      decoratePostRewriteFailureError_ACU(
        context.rewriteState,
        `全局预设「${finalGlobalPresetName}」已写入预设库，但尚未应用到当前生效模板：${errorDetail}`,
        '全局模板应用',
      ),
    );
  }
  return { status: 'saved', presetName: finalGlobalPresetName };
}

async function saveCurrentDataToChat(
  sheetKeysToSave: string[],
  deletedSheetKeys: string[],
): Promise<'memory-only' | 'saved'> {
  const chat = getChatArray_ACU();
  if (!chat.length) return 'memory-only';

  const isolationKey = getCurrentIsolationKey_ACU();
  const allSheetKeys = sheetKeysToSave.filter(key => !!currentJsonTableData_ACU?.[key]);
  const latestAiIndex = getLatestAiMessageIndexFromChat_ACU(chat);
  const bucketByIndex: Record<number, string[]> = {};

  allSheetKeys.forEach(key => {
    const table = currentJsonTableData_ACU?.[key];
    const history = resolveTableHistoryStateFromChat_ACU(chat, {
      sheetKey: key,
      isSummaryTable: table ? isSummaryOrOutlineTable_ACU(table.name) : false,
      isolationKey,
      settings: settings_ACU,
    });
    const idx = history.latestDataMessageIndex !== -1
      ? history.latestDataMessageIndex
      : latestAiIndex;
    if (idx === -1) return;
    if (!bucketByIndex[idx]) bucketByIndex[idx] = [];
    bucketByIndex[idx].push(key);
  });

  if (Object.keys(bucketByIndex).length === 0 && latestAiIndex !== -1) {
    bucketByIndex[latestAiIndex] = [...allSheetKeys];
  }
  if (Object.keys(bucketByIndex).length === 0) return 'memory-only';

  for (const [indexStr, keys] of Object.entries(bucketByIndex)) {
    const idx = Number.parseInt(indexStr, 10);
    if (Number.isNaN(idx)) continue;
    const writeSet = keys.map(sheetKey => ({ kind: 'sheet' as const, sheetKey }));
    const commitResult = await runTableUpdateCommit_ACU<null>({
      source: 'manual_crud',
      reason: 'visualizer_v2_save',
      isolationKey,
      writeSet,
      revisionWriteSet: writeSet,
      initialData: currentJsonTableData_ACU as any,
      targetMessageIndex: idx,
      targetSheetKeys: keys,
      updateGroupKeys: null,
      trackingSheetKeys: [],
      trackAsUpdate: false,
      operations: keys
        .filter(sheetKey => Boolean((currentJsonTableData_ACU as any)?.[sheetKey]))
        .map(sheetKey => ({ kind: 'sheet_replace' as const, sheetKey, sheet: (currentJsonTableData_ACU as any)[sheetKey], reason: 'manual_crud' as const })),
    }, () => ({
      success: true,
      value: null,
      tableData: currentJsonTableData_ACU as any,
      mutationResult: { changes: keys.length, errors: [] },
    }));
    if (!commitResult.success) {
      logWarn_ACU('[ACU-V2 Visualizer] save commit failed:', commitResult.error);
    }
  }

  if (deletedSheetKeys.length > 0) {
    const result = await purgeSheetKeysFromChatHistoryHard_ACU(deletedSheetKeys);
    if (result?.changed && isSqliteMode()) {
      try {
        await reloadStorageProvider();
      } catch (error) {
        logWarn_ACU('[ACU-V2 Visualizer] reloadStorageProvider failed:', error);
      }
    }
  }

  await refreshMergedDataAndNotify_ACU();

  const sourceTableKey = allSheetKeys.find(sheetKey => {
    const table = currentJsonTableData_ACU?.[sheetKey];
    return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name || ''));
  });
  if (sourceTableKey && isVectorPipelineEnabledForCurrentChat_ACU()) {
    try {
      await enqueueSummaryVectorIndexFlush_ACU({
        sourceTableKey,
        reason: 'visualizer_v2_save',
      });
    } catch (error) {
      logWarn_ACU('[ACU-V2 Visualizer] summary vector index queue failed:', error);
    }
  }

  try {
    (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
  } catch (error) {
    logDebug_ACU('[ACU-V2 Visualizer] table update notification skipped:', error);
  }

  return 'saved';
}

export function useVisualizerSave(interactions: VisualizerSaveInteractions = {}) {
  const visualizer = useVisualizerStore();
  const toastStore = useToastStore();

  function captureVisualizerDraftSnapshot() {
    return {
      tempData: cloneData(visualizer.tempData),
      sheetOrder: [...visualizer.sheetOrder],
      templateBaseData: cloneData(visualizer.templateBaseData),
      templateBaseSheetOrder: [...visualizer.templateBaseSheetOrder],
      deletedSheetKeys: [...visualizer.deletedSheetKeys],
      tableLockDrafts: cloneData(visualizer.tableLockDrafts),
      pendingLockChanges: cloneData(visualizer.pendingLockChanges),
      lockDirty: visualizer.lockDirty,
    };
  }

  async function runSaving(task: () => Promise<boolean>): Promise<boolean> {
    if (visualizer.isSaving) return false;
    visualizer.setSaving(true);
    try {
      return await task();
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存失败，请查看控制台日志。';
      logWarn_ACU('[ACU-V2 Visualizer] save failed:', error);
      toastStore.error(message, { muteable: false });
      return false;
    } finally {
      visualizer.setSaving(false);
    }
  }

  async function saveDataToCurrentMessage(): Promise<boolean> {
    return runSaving(async () => {
      const deletedSheetKeys = [...new Set((visualizer.deletedSheetKeys || [])
        .filter(key => typeof key === 'string' && key.startsWith('sheet_')),
      )];
      const hasDataChanges = hasVisualizerPendingDataOps_ACU(visualizer);
      if (hasDataChanges && deletedSheetKeys.length > 0) {
        toastStore.error('行数据增量与整表删除无法原子提交；请分别保存行数据和删表操作。', { muteable: false });
        return false;
      }
      const hasLockChanges = visualizer.lockDirty;
      const result = hasDataChanges
        ? await applyVisualizerPendingDataOps_ACU(visualizer)
        : { success: true, changed: false };
      if (!result.success) {
        toastStore.error(result.error || '数据保存失败。', { muteable: false });
        return false;
      }
      if (!result.changed && deletedSheetKeys.length === 0 && !hasLockChanges) {
        // 数据路径不负责模板层配置。若检测到仅存在 mate 级配置变更（如全局注入配置），
        // 给出可执行指引，而非误导性的「没有需要保存的」。
        const mateChanged = classifyVisualizerTemplateChanges_ACU(
          visualizer.templateBaseData,
          visualizer.tempData,
        ).mateChanged;
        toastStore.info(
          mateChanged
            ? '全局注入配置属于模板层，请使用「保存模板到当前聊天」保存。'
            : '没有需要保存的数据、锁或删表增量。',
          { muteable: false });
        return false;
      }
      if (deletedSheetKeys.length > 0) {
        const purgeResult = await purgeSheetKeysFromChatHistoryHard_ACU(deletedSheetKeys);
        if (purgeResult?.changed && isSqliteMode()) {
          try {
            await reloadStorageProvider();
          } catch (error) {
            logWarn_ACU('[ACU-V2 Visualizer] reloadStorageProvider failed after sheet purge:', error);
          }
        }
      }
      if (hasLockChanges) saveLockDrafts(visualizer.tableLockDrafts, visualizer.tempData);
      try {
        // 阶段 E：行数据保存路径复用 applyVisualizerPendingDataOps_ACU 已完成的
        // post-save canonical replay 结果，避免 merged refresh 内部再整链 replay 一次
        // （普通保存由四轮收敛为三轮）。删表等结构操作不携带 canonicalData，
        // 保持冷路径全量刷新。
        await refreshMergedDataAndNotify_ACU({ canonicalData: result.canonicalData || null });
      } catch (error: any) {
        if (visualizer.pendingDataOps?.committed) {
          throw new Error(`数据已持久化，但本地运行时刷新失败：${error?.message || String(error)}`);
        }
        throw error;
      }
      const sourceTableKey = (result.changedSheetKeys || []).find((sheetKey: string) => {
        const table = currentJsonTableData_ACU?.[sheetKey];
        return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name || ''));
      });
      if (sourceTableKey && isVectorPipelineEnabledForCurrentChat_ACU()) {
        await enqueueSummaryVectorIndexFlush_ACU({
          sourceTableKey,
          reason: 'visualizer_v2_save',
        });
      }
      replaceVisualizerTemporaryRowIds_ACU(visualizer, result.insertedRowIds || {});
      try {
        (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
      } catch {}
      visualizer.markSaved('data');
      toastStore.success(
        deletedSheetKeys.length > 0 ? '数据增量、锁设置与删表清理已保存到当前消息。'
          : result.changed && hasLockChanges ? '数据增量与锁设置已保存到当前消息。'
            : result.changed ? '数据增量已保存到当前消息。'
            : '表格锁设置已保存。',
        { muteable: false },
      );
      return true;
    });
  }

function normalizeSheetContentForBaselineComparison_ACU(sheet: unknown): unknown[][] {
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return [];
  const content = (sheet as { content?: unknown }).content;
  if (!Array.isArray(content)) return [];
  return content.map((row, rowIndex) => {
    if (!Array.isArray(row)) return [];
    return row.map((cell, colIndex) => {
      if (rowIndex > 0 && colIndex === 0 && cell !== null && cell !== undefined) {
        return String(cell).trim();
      }
      return cell ?? null;
    });
  });
}

function normalizeDdlForBaselineComparison_ACU(sheet: unknown): string {
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return '';
  const ddl = (sheet as { sourceData?: { ddl?: unknown } }).sourceData?.ddl;
  return typeof ddl === 'string' ? ddl.replace(/\r\n/g, '\n').trim() : '';
}

const EMPTY_PROMPT_SOURCE_DATA_KEYS_ACU = ['note', 'initNode', 'insertNode', 'updateNode', 'deleteNode'] as const;
const UPDATE_CONFIG_UI_SENTINEL_FIELDS_ACU = [
  'contextDepth',
  'updateFrequency',
  'batchSize',
  'skipFloors',
  'sendLatestRows',
  'groupId',
] as const;

function normalizeSheetMetadataForBaselineComparison_ACU(sheet: any): Record<string, any> {
  const sheetName = String(sheet?.name || '').trim();
  const sourceData: Record<string, any> = sheet?.sourceData && typeof sheet.sourceData === 'object' && !Array.isArray(sheet.sourceData)
    ? cloneData(sheet.sourceData)
    : {};
  delete sourceData.ddl;
  for (const promptKey of EMPTY_PROMPT_SOURCE_DATA_KEYS_ACU) {
    if (sourceData[promptKey] === '') delete sourceData[promptKey];
  }
  if (Array.isArray(sourceData.tableAliases) && sourceData.tableAliases.length === 0) {
    delete sourceData.tableAliases;
  }
  if (Array.isArray(sourceData.hiddenPhysicalColumns) && sourceData.hiddenPhysicalColumns.length === 0) {
    delete sourceData.hiddenPhysicalColumns;
  }

  const updateConfig: Record<string, any> = sheet?.updateConfig && typeof sheet.updateConfig === 'object' && !Array.isArray(sheet.updateConfig)
    ? cloneData(sheet.updateConfig)
    : {};
  delete updateConfig.uiSentinel;
  for (const field of UPDATE_CONFIG_UI_SENTINEL_FIELDS_ACU) {
    if (updateConfig[field] === undefined || updateConfig[field] === null || updateConfig[field] === -1) {
      delete updateConfig[field];
    }
  }
  if (updateConfig.sendRowsSqlTemplate === '') delete updateConfig.sendRowsSqlTemplate;

  const normalizedExport = ensureExportConfigDefaults_ACU(sheet?.exportConfig, sheetName);
  const exportConfig = {
    ...normalizedExport,
    injectIntoWorldbook: (normalizedExport as any).injectIntoWorldbook !== false,
  };

  return { sourceData, updateConfig, exportConfig };
}

function compareVisualizerDraftBaselineWithReplay_ACU(
  templateBaseData: Record<string, any> | null | undefined,
  currentReplayData: Record<string, any> | null | undefined,
): string[] {
  const baseObj = templateBaseData && typeof templateBaseData === 'object' && !Array.isArray(templateBaseData)
    ? templateBaseData
    : null;
  const replayObj = currentReplayData && typeof currentReplayData === 'object' && !Array.isArray(currentReplayData)
    ? currentReplayData
    : null;
  const baseKeys = baseObj ? Object.keys(baseObj).filter(key => key.startsWith('sheet_')).sort() : [];
  const replayKeys = replayObj ? Object.keys(replayObj).filter(key => key.startsWith('sheet_')).sort() : [];
  // 两边都没有表时视为一致
  if (baseKeys.length === 0 && replayKeys.length === 0) return [];
  if (baseKeys.length > 0 && !replayObj) return ['当前表格'];

  const allKeys = [...new Set([...baseKeys, ...replayKeys])].sort();
  const mismatchedKeys = new Set<string>();
  const mismatches: string[] = [];
  const addSheetMismatch = (key: string): void => {
    if (mismatchedKeys.has(key)) return;
    mismatchedKeys.add(key);
    const baseSheet = baseObj?.[key];
    const replaySheet = replayObj?.[key];
    const label = String(baseSheet?.name || replaySheet?.name || key).trim() || key;
    mismatches.push(`「${label}」（${key}）`);
  };

  const sharedKeys: string[] = [];
  for (const key of allKeys) {
    const baseSheet = baseObj?.[key];
    const replaySheet = replayObj?.[key];
    if (!baseSheet || !replaySheet) {
      addSheetMismatch(key);
      continue;
    }
    sharedKeys.push(key);
    if (String(baseSheet.name || '').trim() !== String(replaySheet.name || '').trim()) {
      addSheetMismatch(key);
      continue;
    }
    const baseRows = normalizeSheetContentForBaselineComparison_ACU(baseSheet);
    const replayRows = normalizeSheetContentForBaselineComparison_ACU(replaySheet);
    if (JSON.stringify(baseRows) !== JSON.stringify(replayRows)) {
      addSheetMismatch(key);
      continue;
    }
    if (normalizeDdlForBaselineComparison_ACU(baseSheet) !== normalizeDdlForBaselineComparison_ACU(replaySheet)) {
      addSheetMismatch(key);
      continue;
    }
    if (!sameTemplateValue_ACU(
      normalizeSheetMetadataForBaselineComparison_ACU(baseSheet),
      normalizeSheetMetadataForBaselineComparison_ACU(replaySheet),
    )) {
      addSheetMismatch(key);
    }
  }

  // 顺序比较仅检查严格相对顺序反转：loadSnapshot 会将稀疏/缺失的 orderNo 稠密重编为 0..N-1，
  // 仅比较双方均有有限 orderNo 时的相对顺序，避免稀疏/缺失/相等 orderNo 误拦正常保存。
  for (let i = 0; i < sharedKeys.length; i += 1) {
    const keyA = sharedKeys[i];
    const baseOrderA = Number(baseObj?.[keyA]?.[TABLE_ORDER_FIELD_ACU]);
    const replayOrderA = Number(replayObj?.[keyA]?.[TABLE_ORDER_FIELD_ACU]);
    if (!Number.isFinite(baseOrderA) || !Number.isFinite(replayOrderA)) continue;
    for (let j = i + 1; j < sharedKeys.length; j += 1) {
      const keyB = sharedKeys[j];
      const baseOrderB = Number(baseObj?.[keyB]?.[TABLE_ORDER_FIELD_ACU]);
      const replayOrderB = Number(replayObj?.[keyB]?.[TABLE_ORDER_FIELD_ACU]);
      if (!Number.isFinite(baseOrderB) || !Number.isFinite(replayOrderB)) continue;
      const inverted = (replayOrderA < replayOrderB && baseOrderA > baseOrderB)
        || (replayOrderA > replayOrderB && baseOrderA < baseOrderB);
      if (inverted) {
        addSheetMismatch(keyA);
        addSheetMismatch(keyB);
      }
    }
  }

  if (baseKeys.length > 0 && replayKeys.length > 0 && !sameTemplateValue_ACU(
    projectTemplateMateProjection_ACU(baseObj),
    projectTemplateMateProjection_ACU(replayObj),
  )) {
    mismatches.push('全局注入配置');
  }
  return mismatches;
}

  async function saveTemplateToCurrentChat(): Promise<boolean> {
    return runSaving(async () => {
      const scopeBefore = captureCurrentRecoveryScope_ACU();
      const rewriteState = createV2HistoryRewriteState_ACU();
      const initialDraftSnapshot = captureVisualizerDraftSnapshot();
      const isScopeCurrent = (): boolean => currentRecoveryScopeMatches_ACU(scopeBefore);
      const ensureDraftUnchangedBeforeCommit = (): boolean => {
        if (sameTemplateValue_ACU(initialDraftSnapshot, captureVisualizerDraftSnapshot())) {
          return true;
        }
        toastStore.warning(
          decoratePostRewriteFailureError_ACU(
            rewriteState,
            '编辑器草稿在保存等待期间已变化，已保留最新草稿并停止提交，请核对后重新保存。',
            '模板保存',
          ),
          { muteable: false, durationMs: 6000 },
        );
        return false;
      };
      const notifyVisualizerScopeSwitched = (savedToOriginal: boolean): false => {
        toastStore.warning(
          savedToOriginal
            ? '原聊天的历史改写或模板变更已保存，但期间已切换聊天，已停止继续保存（未写入当前聊天）。'
            : '保存期间已切换聊天，已取消模板保存（未写入当前聊天）。',
          { muteable: false, durationMs: 6000 },
        );
        return false;
      };
      const resolveRuntimeTableDataForVisualizerArchive = (): TableDataObject_ACU => {
        if (currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object'
          && !Array.isArray(currentJsonTableData_ACU)
          && Object.keys(currentJsonTableData_ACU).some(key => key.startsWith('sheet_'))) {
          return currentJsonTableData_ACU as TableDataObject_ACU;
        }
        if (visualizer.templateBaseData && typeof visualizer.templateBaseData === 'object'
          && !Array.isArray(visualizer.templateBaseData)
          && Object.keys(visualizer.templateBaseData).some(key => key.startsWith('sheet_'))) {
          return visualizer.templateBaseData as TableDataObject_ACU;
        }
        return { mate: { type: 'chatSheets', version: 1 } } as TableDataObject_ACU;
      };
      const verifyVisualizerDraftBaselineAfterRewrite = async (isolationKey: string): Promise<'ok' | 'mismatch' | 'switched'> => {
        let replayed: Awaited<ReturnType<typeof loadTableStateFromFramesV2Detailed_ACU>> = null;
        try {
          replayed = await loadTableStateFromFramesV2Detailed_ACU(getChatArray_ACU(), isolationKey, {
            updateRuntimeState: false,
            compatibilityMode: 'disabled',
            allowTemporaryTemplateBaseline: false,
            backgroundFixation: 'skip',
          });
        } catch {
          replayed = null;
        }
        if (!isScopeCurrent()) {
          notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
          return 'switched';
        }
        const sheetGuideData = getChatSheetGuideDataForIsolationKey_ACU(isolationKey);
        const projectedReplayData = replayed?.data
          ? projectV2ReplayDataForDisplay_ACU(replayed.data as Record<string, any>, {
            sheetGuideData,
            materializeGuide: materializeDataFromSheetGuide_ACU,
            getSortedKeys: getSortedSheetKeys_ACU,
            logWarnings: false,
          }).data
          : null;
        const mismatches = compareVisualizerDraftBaselineWithReplay_ACU(
          visualizer.templateBaseData as Record<string, any> | null,
          projectedReplayData,
        );
        if (mismatches.length > 0) {
          toastStore.error(
            decoratePostRewriteFailureError_ACU(
              rewriteState,
              `当前表格与编辑器草稿所依据的基线不一致（${mismatches.join('、')}），已保留您的草稿并停止保存，请重新载入核对后再试。`,
              '模板保存',
            ),
            { muteable: false },
          );
          return 'mismatch';
        }
        return 'ok';
      };
      const tryArchiveInVisualizer = async (
        isolationKey: string,
        triggerReason: string,
        options: {
          isSwitchModeBlock?: boolean;
          historyBlock?: V2HistoryBlockDetail_ACU | null;
          templateSheetDefinitions?: Record<string, any> | null;
        } = {},
      ): Promise<{ switchMode: ReturnType<typeof resolveTemplateSwitchMode_ACU> } | null> => {
        if (!isScopeCurrent()) {
          notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
          return null;
        }
        if (rewriteState.rewriteUsed) {
          toastStore.error(
            decoratePostRewriteFailureError_ACU(
              rewriteState,
              options.isSwitchModeBlock ? `模板保存已阻止：${triggerReason}` : triggerReason,
              '模板保存',
            ),
            { muteable: false },
          );
          return null;
        }
        const runtimeTableData = resolveRuntimeTableDataForVisualizerArchive();
        const extraDataForChoice = {
          ...(visualizer.templateBaseData && typeof visualizer.templateBaseData === 'object' ? visualizer.templateBaseData : {}),
          ...(options.templateSheetDefinitions && typeof options.templateSheetDefinitions === 'object' ? options.templateSheetDefinitions : {}),
        };
        const templateDefsForChoice = extractTemplateSheetDefinitionsForChoice_ACU(
          options.templateSheetDefinitions,
          visualizer.templateBaseData as Record<string, any> | null,
        );
        let dataWasResetByChoice = false;

        // 命中 flow-evidence（曾存在表无可信数据 / 根前目标表损坏）：不走自动建档，直接进入共用选择流程。
        if (isEvidenceOnlyHistoryBlockLike_ACU(options.historyBlock)) {
          const choiceResult = await runUnreadableRecoveryChoiceFlow_ACU({
            actionText: '保存当前聊天模板',
            isolationKey,
            scopeBefore,
            rewriteState,
            runtimeTableData,
            extraTableData: extraDataForChoice,
            templateSheetDefinitions: templateDefsForChoice,
            historyBlock: options.historyBlock,
            showOutcomeFeedback: true,
            toastStore,
          });
          if (!isScopeCurrent()) {
            notifyVisualizerScopeSwitched(
              rewriteState.rewriteUsed
              || choiceResult.status === 'committed'
              || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat),
            );
            return null;
          }
          if (choiceResult.status === 'cancelled' || choiceResult.status === 'stopped') {
            return null;
          }
          if (choiceResult.status === 'error_fallback' || choiceResult.status === 'not_needed') {
            toastStore.error(
              decoratePostRewriteFailureError_ACU(rewriteState, triggerReason, '模板保存'),
              { muteable: false },
            );
            return null;
          }
          dataWasResetByChoice = choiceResult.dataWasReset;
        } else {
          // 先检查严格回放预检：若严格回放本身未通过，交由统一恢复守卫处理（已有免确认/需确认
          // 恢复计划时保持现有流程，无计划时守卫内直接以当前表格建立新存档或进入共用选择流程），并共享同一改写状态。
          const precheck = await validateCurrentChatTableRecovery_ACU({ chat: getChatArray_ACU(), isolationKey });
          if (!isScopeCurrent()) {
            notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
            return null;
          }
          if (!precheck.success) {
            const guardResult = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(
              extraDataForChoice,
              'save-template',
              { rewriteState, runtimeTableData },
            );
            if (!isScopeCurrent()) {
              notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
              return null;
            }
            if (!guardResult.success) return null;
            dataWasResetByChoice = guardResult.dataWasReset;
          } else {
            const archiveAttempt = await tryAutoEstablishCurrentTableArchive_ACU({
              chat: getChatArray_ACU(),
              isolationKey,
              runtimeTableData,
              scopeBefore,
              rewriteState,
            });
            if (archiveAttempt.outcome === 'scope_switched') {
              notifyVisualizerScopeSwitched(archiveAttempt.committedToOriginalChat);
              return null;
            }
            if (archiveAttempt.outcome === 'rewrite_budget_exhausted') {
              toastStore.error(
                decoratePostRewriteFailureError_ACU(
                  rewriteState,
                  options.isSwitchModeBlock ? `模板保存已阻止：${triggerReason}` : triggerReason,
                  '模板保存',
                ),
                { muteable: false },
              );
              return null;
            }
            if (archiveAttempt.outcome === 'blocked') {
              const choiceResult = await runUnreadableRecoveryChoiceFlow_ACU({
                actionText: '保存当前聊天模板',
                isolationKey,
                scopeBefore,
                rewriteState,
                runtimeTableData,
                extraTableData: extraDataForChoice,
                templateSheetDefinitions: templateDefsForChoice,
                historyBlock: options.historyBlock,
                showOutcomeFeedback: true,
                toastStore,
              });
              if (!isScopeCurrent()) {
                notifyVisualizerScopeSwitched(
                  rewriteState.rewriteUsed
                  || choiceResult.status === 'committed'
                  || (choiceResult.status === 'stopped' && choiceResult.committedToOriginalChat),
                );
                return null;
              }
              if (choiceResult.status === 'committed') {
                dataWasResetByChoice = choiceResult.dataWasReset;
              } else if (choiceResult.status === 'cancelled' || choiceResult.status === 'stopped') {
                return null;
              } else {
                const detail = formatCurrentTableArchiveBlockedMessage_ACU(archiveAttempt.assessment, {
                  actionText: '保存当前聊天模板',
                  fallbackError: triggerReason,
                  extraTableData: extraDataForChoice,
                });
                toastStore.error(
                  options.isSwitchModeBlock ? `模板保存已阻止：${triggerReason}\n${detail}` : detail,
                  { muteable: false },
                );
                return null;
              }
            } else if (archiveAttempt.outcome === 'committed_postcondition_failed') {
              toastStore.error(
                `历史已以当前表格建立新存档并留有备份，但运行时重载失败，已保留您的草稿并停止保存：${archiveAttempt.commit.error || '未知错误'}`,
                { muteable: false },
              );
              return null;
            } else if (archiveAttempt.outcome === 'commit_failed') {
              toastStore.error(
                `尝试以当前表格建立新存档失败，原记录与草稿已保留：${archiveAttempt.commit.error || '未知错误'}`,
                { muteable: false },
              );
              return null;
            }
          }
        }
        // 写后重新检查：仍不通过就停止并说明，不循环重试。
        const recheck = await validateCurrentChatTableRecovery_ACU({ chat: getChatArray_ACU(), isolationKey });
        if (!isScopeCurrent()) {
          notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
          return null;
        }
        if (!recheck.success) {
          toastStore.error(
            `历史已以当前表格建立新存档并留有备份，但重新检查仍未通过，已保留草稿并停止保存（不再重复改写）：${'error' in recheck ? recheck.error : '未知错误'}`,
            { muteable: false },
          );
          return null;
        }
        const recheckedSwitchMode = resolveTemplateSwitchMode_ACU(getChatArray_ACU(), isolationKey);
        if (recheckedSwitchMode.mode === 'blocked') {
          toastStore.error(
            `历史已以当前表格建立新存档并留有备份，但模板保存仍被拦截，已保留草稿并停止保存（不再重复改写）：${recheckedSwitchMode.reason}`,
            { muteable: false },
          );
          return null;
        }
        if (!ensureDraftUnchangedBeforeCommit()) return null;
        if (!dataWasResetByChoice && recheckedSwitchMode.mode !== 'pristine') {
          const baselineCheck = await verifyVisualizerDraftBaselineAfterRewrite(isolationKey);
          if (baselineCheck !== 'ok') return null;
          if (!ensureDraftUnchangedBeforeCommit()) return null;
        }
        return { switchMode: recheckedSwitchMode };
      };

      const commitMateOnlyTemplateChange = async (options: { hasPendingLocks: boolean }): Promise<boolean> => {
        const guideIsolationKey = getCurrentIsolationKey_ACU();
        // 1. fail-closed 前置：模板基线必须存在且包含 sheet，否则无法证明 sheet 投影一致。
        const hasSheetBaseline = visualizer.templateBaseData
          && Object.keys(visualizer.templateBaseData).some(key => key.startsWith('sheet_'));
        if (!hasSheetBaseline) {
          toastStore.error('模板基线缺失，无法安全保存全局配置；请重新载入当前聊天后重试。', { muteable: false });
          return false;
        }
        // 2. 构建 guideData（复用现有写法，含 preserveSeedRowsFromGuideData 与 seedRowsFromTemplateObj）。
        //    跳过 prepareTemplateSheetsForCommit_ACU：mate-only 没有变更 sheet，无需 DDL strict 校验。
        const existingGuide = getChatSheetGuideDataForIsolationKey_ACU(guideIsolationKey);
        const guideData = buildChatSheetGuideDataFromData_ACU(orderedData, {
          preserveSeedRowsFromGuideData: existingGuide,
          seedRowsFromTemplateObj: parseTableTemplateJson_ACU({ stripSeedRows: false }),
          orderedKeys: [...visualizer.sheetOrder],
        });
        if (!guideData || !Object.keys(guideData).some(key => key.startsWith('sheet_'))) {
          throw new Error('无法为当前模板结构生成聊天指导表。');
        }
        // 3. switchMode 分流。
        let switchMode = resolveTemplateSwitchMode_ACU(getChatArray_ACU(), guideIsolationKey);
        logDebug_ACU(`[ACU-V2 Visualizer] saveTemplateToCurrentChat mate-only 分流: mode=${switchMode.mode}${switchMode.mode === 'blocked' ? `, reason=${switchMode.reason}` : ''}。`);
        if (switchMode.mode === 'blocked') {
          const archiveOk = await tryArchiveInVisualizer(guideIsolationKey, switchMode.reason, { isSwitchModeBlock: true });
          if (!archiveOk) return false;
          switchMode = archiveOk.switchMode;
        }
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
        let commitResult;
        if (switchMode.mode === 'pristine') {
          // pristine 会话：与既有 pristine 分支完全一致的三态判定，不得简化为按 reason 文案匹配。
          const demotion = await demoteTemplateOnlyRootToScopeOnly_ACU({
            isolationKey: guideIsolationKey,
            requestId: `visualizer_v2_save:${guideIsolationKey}`,
          });
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || Boolean(demotion?.demoted));
          if (!ensureDraftUnchangedBeforeCommit()) return false;
          if (!demotion.ok && demotion.noReplayRoot === true) {
            logDebug_ACU(`[ACU-V2 Visualizer] 聊天无回放根，跳过降级直接 scope-only：${demotion.reason}`);
          } else if (!demotion.ok) {
            toastStore.error(
              decoratePostRewriteFailureError_ACU(rewriteState, `模板保存被降级预检阻止：${demotion.reason || '仅模板根帧降级失败。'}`, '全局注入配置保存'),
              { muteable: false },
            );
            return false;
          }
          // 注意：与既有非-mate pristine 分支不同，此处**不得**传 pristineOverride: true。
          // 既有 pristine 分支传 true 是因为其基线可能为空对象（无 sheet），投影校验必然失败；
          // 而 mate-only 的 fail-closed 前置已强制要求基线存在 sheet（hasSheetBaseline），
          // 因此投影校验可正常执行。传 pristineOverride: true 会掩盖 R2 场景
          // （摘要索引锁静默改写数据行导致的 sheet 投影漂移），把「无法证明仅 mate 变化」
          // 的状态伪装成保存成功。计划 :77 与风险 R2 明确禁止此行为。
          commitResult = await commitCurrentFloorTemplateScopeOnly_ACU({
            isolationKey: guideIsolationKey,
            baselineData: visualizer.templateBaseData as any,
            candidateData: orderedData as any,
            guideData,
            templateSource: cloneData(orderedData),
            presetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }),
            source: 'visualizer_v2_save',
            reason: 'visualizer_v2_template_mate_only',
            pristineOverride: false,
          });
        } else {
          // inherit 模式：直接走 scope-only（不得改走结构提交，它会因空 sheetChanges 拒绝）。
          commitResult = await commitCurrentFloorTemplateScopeOnly_ACU({
            isolationKey: guideIsolationKey,
            baselineData: visualizer.templateBaseData as any,
            candidateData: orderedData as any,
            guideData,
            templateSource: cloneData(orderedData),
            presetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }),
            source: 'visualizer_v2_save',
            reason: 'visualizer_v2_template_mate_only',
            pristineOverride: false,
          });
        }
        if (!isScopeCurrent()) {
          return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || commitResult.saved === true);
        }
        // 5. 失败处理：投影不一致时追加可执行指引。
        if (!commitResult.saved) {
          const errorText = commitResult.error || '全局配置保存失败。';
          const projectionMismatch = errorText.includes('scope-only 模板提交要求 baseline 与 candidate 的持久化 Sheet 投影完全一致');
          const baseMessage = projectionMismatch
            ? `${errorText}存在未提交的表内容差异，请先保存数据到当前消息，再保存全局配置。`
            : errorText;
          toastStore.error(
            decoratePostRewriteFailureError_ACU(rewriteState, baseMessage, '全局注入配置保存'),
            { muteable: false },
          );
          return false;
        }
        // 6. 成功后置（顺序与既有成功路径一致）。
        try {
          applyTemplateScopeForCurrentChat_ACU();
        } catch (error) {
          logWarn_ACU('[ACU-V2 Visualizer] mate-only commit saved but applyTemplateScopeForCurrentChat failed:', error);
          toastStore.error('模板已保存，但模板作用域运行时同步失败；请重新载入当前聊天后重试。', { muteable: false });
        }
        try {
          _set_currentJsonTableData_ACU(cloneData(orderedData));
        } catch (error) {
          logWarn_ACU('[ACU-V2 Visualizer] mate-only commit saved but runtime data synchronization failed:', error);
          toastStore.error('全局配置已保存，但运行时数据同步失败；请重新载入当前聊天后重试。', { muteable: false });
        }
        let lockSaveFailed = false;
        if (options.hasPendingLocks) {
          try {
            saveLockDrafts(visualizer.tableLockDrafts, visualizer.tempData);
          } catch (error) {
            lockSaveFailed = true;
            logWarn_ACU('[ACU-V2 Visualizer] mate-only commit saved but lock drafts failed:', error);
            toastStore.error('全局配置已保存，但表格锁定设置未保存；请重试保存。', { muteable: false });
          }
        }
        if (isSqliteMode()) {
          try {
            await reloadStorageProvider();
          } catch (error) {
            if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
            logWarn_ACU('[ACU-V2 Visualizer] mate-only commit saved but reloadStorageProvider failed:', error);
            toastStore.error('全局配置已保存，但 SQLite 运行时刷新失败；请重新载入当前聊天后重试。', { muteable: false });
          }
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
        }
        try {
          await refreshMergedDataAndNotify_ACU();
        } catch (error) {
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
          logWarn_ACU('[ACU-V2 Visualizer] mate-only commit saved but refreshMergedDataAndNotify failed:', error);
          toastStore.error('全局配置已保存，但合并数据刷新失败；请重新载入当前聊天后重试。', { muteable: false });
        }
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
        try {
          (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
        } catch {}
        if (lockSaveFailed && (visualizer.lockDirty || visualizer.pendingLockChanges.length > 0)) {
          visualizer.markTemplateSavedWithPendingLocks();
        } else {
          visualizer.markSaved('template-chat');
        }
        notifyTemplateRuntimeCommitted_ACU();
        toastStore.success(
          options.hasPendingLocks
            ? '全局注入配置与表格锁定设置已保存到当前聊天。'
            : '全局注入配置已保存到当前聊天。',
          { muteable: false },
        );
        flushCurrentTableArchiveSuccessNotice_ACU(rewriteState, notice => {
          toastStore.info(notice, { muteable: false, durationMs: 6000, alwaysShowContent: true });
        });
        return true;
      };
      if (hasVisualizerPendingDataOps_ACU(visualizer)) {
        toastStore.error('存在未保存的数据增量；本次是模板保存，已阻止混合提交。', { muteable: false });
        return false;
      }
      const orderedData = buildOrderedData(visualizer.tempData, visualizer.sheetOrder, visualizer.tableLockDrafts, {
        renumberOrder: false,
        applySpecialIndex: false,
      });
      // 旧名已被另一张表占用时，原表须在新表 introduction 之前更新身份。
      // 同批 rebase 会先于 introduction 回放，单独的 meta_update 日志则在其后。
      const sanitizedAliasKeys = stripConflictingTableAliasesForTemplate_ACU(orderedData as TableDataObject_ACU);
      const changes = classifyVisualizerTemplateChanges_ACU(
        visualizer.templateBaseData,
        orderedData,
      );
      const changedSheetKeys = [...new Set([
        ...changes.addedSheetKeys,
        ...changes.schemaChangedSheetKeys,
        ...changes.metadataChangedSheetKeys,
      ])];
      const deletedSheetKeys = [...changes.deletedSheetKeys];
      const deletedSummarySheetKeys = deletedSheetKeys.filter(sheetKey => {
        const table = visualizer.templateBaseData?.[sheetKey];
        return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name));
      });
      const hasRemainingSummarySheet = Object.keys(orderedData).some(sheetKey => sheetKey.startsWith('sheet_')
        && !!orderedData[sheetKey]?.name && isSummaryOrOutlineTable_ACU(String(orderedData[sheetKey].name)));
      if (changedSheetKeys.length === 0 && deletedSheetKeys.length === 0) {
        if (!changes.mateChanged) {
          // 无 mate 变更时，保持原语义：锁优先，其余提示无变化
          if (visualizer.pendingLockChanges.length > 0 || visualizer.lockDirty) {
            saveLockDrafts(visualizer.tableLockDrafts, visualizer.tempData);
            visualizer.markSaved('template-chat');
            toastStore.success('表格锁定设置已保存。', { muteable: false });
            return true;
          }
          toastStore.info('模板结构没有变化。', { muteable: false });
          return false;
        }
        // mate-only（可叠加锁变更）→ 走 scope-only 通道。
        return await commitMateOnlyTemplateChange({
          hasPendingLocks: visualizer.lockDirty || visualizer.pendingLockChanges.length > 0,
        });
      }
      const guideIsolationKey = getCurrentIsolationKey_ACU();
      const captureTemplateBaseRevision = (): string | null => captureTableRuntimeRevisionForWriteSet_ACU(
        [...new Set([...changedSheetKeys, ...deletedSheetKeys])]
          .map(sheetKey => ({ kind: 'schema' as const, sheetKey })),
        { isolationKey: guideIsolationKey },
      );
      let baseRevision = captureTemplateBaseRevision();
      let schemaOperations: any[] = [];
      const rebaseSheetKeys = new Set(sanitizedAliasKeys);
      if (changes.schemaChangedSheetKeys.length > 0 && visualizer.templateBaseData) {
        const preflightSnapshot = {
          tempData: cloneData(visualizer.tempData),
          sheetOrder: [...visualizer.sheetOrder],
          templateBaseData: cloneData(visualizer.templateBaseData),
          templateBaseSheetOrder: [...visualizer.templateBaseSheetOrder],
          deletedSheetKeys: [...visualizer.deletedSheetKeys],
          tableLockDrafts: cloneData(visualizer.tableLockDrafts),
          pendingLockChanges: cloneData(visualizer.pendingLockChanges),
          lockDirty: visualizer.lockDirty,
        };
        const schemaMigrationIntents: Record<string, any> = {};
        const requestedRebaseSheetKeys = new Set<string>();
        let preflight = await preflightSchemaMigrations_ACU({
          baselineData: visualizer.templateBaseData as any,
          candidateData: orderedData as any,
          destructiveChangeConfirmed: false,
        });
        const choiceDecisions = () => (preflight.decisions || []).filter(decision => decision.status === 'needs_choice');
        if (preflight.blockers.length > 0 && choiceDecisions().length > 0) {
          const decisions = choiceDecisions();
          const onlyChoiceBlockers = decisions.length === preflight.blockers.length
            && decisions.every(decision => Array.isArray(decision.choices) && decision.choices.length > 0);
          if (onlyChoiceBlockers && interactions.requestSchemaMigrationChoice) {
            for (const decision of decisions) {
              const rebaseChoiceId = `rebase:${decision.sheetKey}`;
              const selectedId = await interactions.requestSchemaMigrationChoice({
                sheetKey: decision.sheetKey,
                message: decision.message || '请选择该 Sheet 的历史列映射。',
                choices: (decision.choices || []).map(choice => ({ id: choice.id, label: choice.label })),
                rebaseChoiceId,
              });
              if (!selectedId) {
                if (rewriteState.rewriteUsed) {
                  toastStore.warning(
                    decoratePostRewriteFailureError_ACU(rewriteState, '已取消表结构迁移选择。', '模板保存'),
                    { muteable: false, durationMs: 6000 },
                  );
                }
                return false;
              }
              if (selectedId === rebaseChoiceId) {
                requestedRebaseSheetKeys.add(decision.sheetKey);
                continue;
              }
              const selected = (decision.choices || []).find(choice => choice.id === selectedId);
              if (!selected) {
                toastStore.error(`表结构迁移返回了无效选择：${decision.sheetKey}。`, { muteable: false });
                return false;
              }
              schemaMigrationIntents[decision.sheetKey] = cloneData(selected.intent);
            }
            const currentChoiceSnapshot = {
              tempData: cloneData(visualizer.tempData), sheetOrder: [...visualizer.sheetOrder],
              templateBaseData: cloneData(visualizer.templateBaseData), templateBaseSheetOrder: [...visualizer.templateBaseSheetOrder],
              deletedSheetKeys: [...visualizer.deletedSheetKeys], tableLockDrafts: cloneData(visualizer.tableLockDrafts),
              pendingLockChanges: cloneData(visualizer.pendingLockChanges), lockDirty: visualizer.lockDirty,
            };
            if (!sameTemplateValue_ACU(preflightSnapshot, currentChoiceSnapshot)) {
              toastStore.warning('模板结构在表结构迁移选择期间已变化；请重新保存。', { muteable: false });
              return false;
            }
            preflight = await preflightSchemaMigrations_ACU({
              baselineData: visualizer.templateBaseData as any, candidateData: orderedData as any,
              intents: schemaMigrationIntents,
              rebaseSheetKeys: [...requestedRebaseSheetKeys],
              destructiveChangeConfirmed: false,
            });
          }
        }
        if (preflight.blockers.length > 0) {
          const confirmationIssues = preflight.issues || [];
          const onlyDestructiveDropConfirmation = confirmationIssues.length > 0
            && confirmationIssues.length === preflight.blockers.length
            && confirmationIssues.every(issue => issue.code === 'DESTRUCTIVE_COLUMN_DROP_CONFIRMATION_REQUIRED');
          if (!onlyDestructiveDropConfirmation) {
            toastStore.error(
              decoratePostRewriteFailureError_ACU(
                rewriteState,
                `模板结构未通过表结构迁移预检：${preflight.blockers.join('；')}`,
                '模板保存',
              ),
              { muteable: false },
            );
            return false;
          }
          const confirmed = interactions.confirmDestructiveSchemaChange
            ? await interactions.confirmDestructiveSchemaChange({
              sheets: confirmationIssues.map(issue => ({
                sheetKey: issue.sheetKey,
                tableName: issue.tableName,
                droppedColumns: issue.droppedColumns.map(column => ({ ...column })),
                affectedRowCount: issue.affectedRowCount,
              })),
            })
            : false;
          if (!confirmed) {
            if (rewriteState.rewriteUsed) {
              toastStore.warning(
                decoratePostRewriteFailureError_ACU(rewriteState, '已取消破坏性表结构变更确认。', '模板保存'),
                { muteable: false, durationMs: 6000 },
              );
            }
            return false;
          }
          const currentConfirmationSnapshot = {
            tempData: cloneData(visualizer.tempData),
            sheetOrder: [...visualizer.sheetOrder],
            templateBaseData: cloneData(visualizer.templateBaseData),
            templateBaseSheetOrder: [...visualizer.templateBaseSheetOrder],
            deletedSheetKeys: [...visualizer.deletedSheetKeys],
            tableLockDrafts: cloneData(visualizer.tableLockDrafts),
            pendingLockChanges: cloneData(visualizer.pendingLockChanges),
            lockDirty: visualizer.lockDirty,
          };
          if (!sameTemplateValue_ACU(preflightSnapshot, currentConfirmationSnapshot)) {
            toastStore.warning('模板结构在危险确认期间已变化；请重新保存。', { muteable: false });
            return false;
          }
          preflight = await preflightSchemaMigrations_ACU({
            baselineData: visualizer.templateBaseData as any,
            candidateData: orderedData as any,
            intents: schemaMigrationIntents,
            rebaseSheetKeys: [...requestedRebaseSheetKeys],
            destructiveChangeConfirmed: true,
          });
          if (preflight.blockers.length > 0) {
            toastStore.error(`模板结构未通过已确认的表结构迁移预检：${preflight.blockers.join('；')}`, { muteable: false });
            return false;
          }
        }
        // 每个 schema-changed Sheet 必须恰有一个可持久化 action：migration operation 或 rebase。
        // 不允许“schema 变了但既没有 migration 也没有 rebase”的静默放行。
        const operationKeys = preflight.operations.map(operation => String(operation?.sheetKey || ''));
        const preflightChangedKeys = [...preflight.changedSheetKeys].sort();
        const expectedSchemaKeys = [...changes.schemaChangedSheetKeys].sort();
        // 兼容旧 preflight 返回值：没有 applyModes 时，operation 自然就是 migration。
        // 新契约中 applyModes 必须和 operation 的归属一致；不能把 rebase 和 migration
        // 同时用于一个 Sheet，更不能让未声明的 mode 绕过 action 校验。
        const declaredApplyModes = preflight.applyModes || {};
        const applyModes: Record<string, 'migration' | 'rebase'> = { ...declaredApplyModes };
        for (const sheetKey of operationKeys) {
          if (!applyModes[sheetKey]) applyModes[sheetKey] = 'migration';
        }
        const actionKeys = Object.keys(applyModes).sort();
        const operationKeysUnique = new Set(operationKeys).size === operationKeys.length;
        const operationModesAreMigration = operationKeys.every(sheetKey => applyModes[sheetKey] === 'migration');
        const modesAreSupported = Object.values(applyModes).every(mode => mode === 'migration' || mode === 'rebase');
        const actionValid = operationKeysUnique
          && operationModesAreMigration
          && modesAreSupported
          && sameTemplateValue_ACU(preflightChangedKeys, expectedSchemaKeys)
          && actionKeys.length === expectedSchemaKeys.length
          && new Set(actionKeys).size === actionKeys.length
          && actionKeys.every(sheetKey => expectedSchemaKeys.includes(sheetKey));
        if (!actionValid) {
          toastStore.error('模板结构预检未为每个变更表返回迁移或重建基线操作，已拒绝保存。', { muteable: false });
          return false;
        }
        for (const [sheetKey, mode] of Object.entries(applyModes)) {
          if (mode === 'rebase') rebaseSheetKeys.add(sheetKey);
        }
        schemaOperations = preflight.operations.map(operation => cloneData(operation));
        const currentPreflightSnapshot = {
          tempData: cloneData(visualizer.tempData),
          sheetOrder: [...visualizer.sheetOrder],
          templateBaseData: cloneData(visualizer.templateBaseData),
          templateBaseSheetOrder: [...visualizer.templateBaseSheetOrder],
          deletedSheetKeys: [...visualizer.deletedSheetKeys],
          tableLockDrafts: cloneData(visualizer.tableLockDrafts),
          pendingLockChanges: cloneData(visualizer.pendingLockChanges),
          lockDirty: visualizer.lockDirty,
        };
        if (!sameTemplateValue_ACU(preflightSnapshot, currentPreflightSnapshot)) {
          toastStore.warning('模板结构在表结构迁移预检期间已变化；请重新保存。', { muteable: false });
          return false;
        }
      }
      const existingGuide = getChatSheetGuideDataForIsolationKey_ACU(guideIsolationKey);
      const guideData = buildChatSheetGuideDataFromData_ACU(orderedData, {
        preserveSeedRowsFromGuideData: existingGuide,
        seedRowsFromTemplateObj: parseTableTemplateJson_ACU({ stripSeedRows: false }),
        orderedKeys: [...visualizer.sheetOrder],
      });
      if (!guideData || !Object.keys(guideData).some(key => key.startsWith('sheet_'))) {
        throw new Error('无法为当前模板结构生成聊天指导表。');
      }
      const preparation = prepareTemplateSheetsForCommit_ACU(orderedData, changedSheetKeys);
      const templateScopeSource = cloneData(orderedData);
      // 整表 rebase 保存当前行；聊天模板用于重填时建根，只能继承指导表的种子行。
      // 同时删表时，提交层还会用 templateSource 构造完整存档，不能在此裁掉其数据。
      if (sanitizedAliasKeys.size && !deletedSheetKeys.length) {
        for (const key of sanitizedAliasKeys) {
          // 分次保存时上次聊天模板已含运行时行，不得再从它把这些行推断成种子。
          if (existingGuide?.[key] && !Array.isArray(existingGuide[key].seedRows)) delete guideData[key].seedRows;
          templateScopeSource[key].content = [templateScopeSource[key].content[0], ...(guideData[key]?.seedRows || [])];
        }
      }
      const schemaOperationBySheetKey = new Map(schemaOperations.map(operation => [operation.sheetKey, operation]));
      const sheetChanges = changedSheetKeys.map(sheetKey => {
        if (changes.addedSheetKeys.includes(sheetKey)) {
          return { kind: 'introduction' as const, sheetKey, sheetData: orderedData[sheetKey] };
        }
        if (rebaseSheetKeys.has(sheetKey)) {
          // rebase 以编辑器候选整表作为新边界快照；不伪造空 migration operation。
          return { kind: 'rebase' as const, sheetKey, sheetData: orderedData[sheetKey] };
        }
        const operations: any[] = [];
        const schemaOperation = schemaOperationBySheetKey.get(sheetKey);
        if (schemaOperation) operations.push(schemaOperation);
        if (changes.metadataChangedSheetKeys.includes(sheetKey)) {
          operations.push({
            kind: 'meta_update' as const,
            sheetKey,
            meta: projectSheetPersistentMetadata_ACU(orderedData[sheetKey]),
          });
        }
        if (operations.length === 0) {
          throw new Error(`模板保存缺少可持久化的变更 operation：${sheetKey}。`);
        }
        return {
          kind: 'operations' as const,
          sheetKey,
          targetSheetData: orderedData[sheetKey],
          operations,
        };
      });
      // 会话级模板提交分流（与 template-preset-service 的 pristine 策略对齐）：
      // - pristine / template_only_root：空数据会话，模板结构只落聊天级 guide + scope，
      //   绝不写 storage frame（零 full checkpoint），避免在聊天末尾立起回放根导致
      //   后续追平撞 fail-fast。
      // - inherit：有实质数据，走 commitCurrentFloorTemplateChanges_ACU（原有语义）。
      // - blocked：状态无法判定或已损坏，fail-closed 阻止（K2 先尝试以当前表格建档）。
      if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
      let switchMode = resolveTemplateSwitchMode_ACU(getChatArray_ACU(), guideIsolationKey);
      logDebug_ACU(`[ACU-V2 Visualizer] saveTemplateToCurrentChat 分流: mode=${switchMode.mode}${switchMode.mode === 'blocked' ? `, reason=${switchMode.reason}` : ''}, deletedSheetKeys=${deletedSheetKeys.join(',') || 'none'}, changedSheetKeys=${changedSheetKeys.join(',') || 'none'}。`);
      if (switchMode.mode === 'blocked') {
        const archiveOk = await tryArchiveInVisualizer(guideIsolationKey, switchMode.reason, {
          isSwitchModeBlock: true,
          templateSheetDefinitions: orderedData as Record<string, any>,
        });
        if (!archiveOk) return false;
        switchMode = archiveOk.switchMode;
        baseRevision = captureTemplateBaseRevision();
      }
      if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
      let commitResult;
      if (switchMode.mode === 'pristine') {
        // pristine 会话的模板保存只写聊天级 guide + template scope（见
        // commitCurrentFloorTemplateScopeOnly_ACU + pristineOverride），不写任何
        // storage frame。因此这里唯一需要防的是「聊天里残留的回放根会在 replay 中
        // 重建旧结构、与新模板 scope 冲突」。
        //
        // 降级是机会性清理，不是保存的前置条件：
        // - noReplayRoot: true → 聊天无 full checkpoint，结构零冲突，直接继续 scope-only
        // - 其余 ok: false → 有根但清不掉，或状态危险，fail-closed 阻止，零写入
        //
        // 不得改回按 reason 文案匹配，也不得把「降级没做成」当作「保存不允许」：
        // 两者任一都会让最正常的 pristine 会话永久无法保存模板（历史缺陷即此）。
        const demotion = await demoteTemplateOnlyRootToScopeOnly_ACU({
          isolationKey: guideIsolationKey,
          requestId: `visualizer_v2_save:${guideIsolationKey}`,
        });
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || Boolean(demotion?.demoted));
        if (!ensureDraftUnchangedBeforeCommit()) return false;
        if (!demotion.ok && demotion.noReplayRoot === true) {
          logDebug_ACU(`[ACU-V2 Visualizer] 聊天无回放根，跳过降级直接 scope-only：${demotion.reason}`);
        } else if (!demotion.ok) {
          toastStore.error(
            decoratePostRewriteFailureError_ACU(rewriteState, `模板保存被降级预检阻止：${demotion.reason || '仅模板根帧降级失败。'}`, '模板保存'),
            { muteable: false },
          );
          return false;
        }
        const scopeOnlyBaseline = visualizer.templateBaseData && Object.keys(visualizer.templateBaseData).length > 0
          ? visualizer.templateBaseData
          : orderedData;
        commitResult = await commitCurrentFloorTemplateScopeOnly_ACU({
          isolationKey: guideIsolationKey,
          baselineData: scopeOnlyBaseline as any,
          candidateData: orderedData as any,
          guideData,
          templateSource: templateScopeSource,
          presetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }),
          source: 'visualizer_v2_save',
          reason: 'visualizer_v2_template_scope_only',
          pristineOverride: true,
        });
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || commitResult.saved === true);
        if (!commitResult.saved) {
          toastStore.error(
            decoratePostRewriteFailureError_ACU(rewriteState, commitResult.error || '模板/结构保存失败。', '模板保存'),
            { muteable: false },
          );
          return false;
        }
        // scope-only 不处理 deletedSheetKeys 硬删除：pristine 定义为无实质数据，但可能
        // 存在空 V2 frame 痕迹。删除后若残留 frame 痕迹，用 purge 清理；失败仅 warning，
        // 不回滚 scope-only（结构已正确，残留痕迹不影响回放）。
        if (deletedSheetKeys.length > 0) {
          try {
            const purgeResult = await purgeSheetKeysFromChatHistoryHard_ACU(deletedSheetKeys);
            if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
            if (purgeResult?.changed && isSqliteMode()) {
              await reloadStorageProvider();
              if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
            }
          } catch (error) {
            if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
            logWarn_ACU('[ACU-V2 Visualizer] scope-only 模板保存后 deletedSheetKeys 痕迹清理失败:', error);
            toastStore.error('模板已保存，但已删除表的存储痕迹清理失败；请重新载入当前聊天后重试。', { muteable: false });
          }
        }
      } else {
        const executeStructuralCommit = () => commitCurrentFloorTemplateChanges_ACU({
          isolationKey: guideIsolationKey,
          sheetChanges,
          deletedSheetKeys,
          guideData,
          syncTemplateScope: true,
          templateSource: templateScopeSource,
          presetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }),
          // 休眠溯源（S3-4）：结构编辑在当前模板内进行，被 hide 的表的来源模板即当前活跃预设。
          hideSourcePresetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }) || undefined,
          source: 'visualizer_v2_save',
          reason: 'visualizer_v2_schema_change',
          baseRevision,
        });
        commitResult = await executeStructuralCommit();
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || commitResult.saved === true);
        const commitHistoryBlock = (commitResult as { historyBlock?: V2HistoryBlockDetail_ACU }).historyBlock ?? null;
        const commitEligibleForArchive = Boolean(
          isHistoryBlockEligibleForCurrentTableArchive_ACU(commitHistoryBlock)
          || (commitResult as any).archiveEligible === true,
        );
        const commitEligibleForEvidenceChoice = Boolean(
          !commitEligibleForArchive
          && isEvidenceOnlyHistoryBlockLike_ACU(commitHistoryBlock)
          && !rewriteState.rewriteUsed,
        );
        if (!commitResult.saved && (commitEligibleForArchive || commitEligibleForEvidenceChoice)) {
          const archiveOk = await tryArchiveInVisualizer(
            guideIsolationKey,
            formatTemplateOperationError_ACU(
              { ...commitResult, rewriteState, actionLabel: '模板保存' },
              '模板/结构保存失败。',
            ),
            {
              historyBlock: commitHistoryBlock,
              templateSheetDefinitions: orderedData as Record<string, any>,
            },
          );
          if (!archiveOk) return false;
          switchMode = archiveOk.switchMode;
          baseRevision = captureTemplateBaseRevision();
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed);
          if (switchMode.mode === 'pristine') {
            const scopeOnlyBaseline = visualizer.templateBaseData && Object.keys(visualizer.templateBaseData).length > 0
              ? visualizer.templateBaseData
              : orderedData;
            commitResult = await commitCurrentFloorTemplateScopeOnly_ACU({
              isolationKey: guideIsolationKey,
              baselineData: scopeOnlyBaseline as any,
              candidateData: orderedData as any,
              guideData,
              templateSource: templateScopeSource,
              presetName: resolveActiveTemplatePresetName_ACU({ fallbackToGlobal: true, isolationKey: guideIsolationKey }),
              source: 'visualizer_v2_save',
              reason: 'visualizer_v2_template_scope_only',
              pristineOverride: true,
            });
          } else {
            commitResult = await executeStructuralCommit();
          }
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(rewriteState.rewriteUsed || commitResult.saved === true);
        }
        if (!commitResult.saved) {
          const formatted = formatTemplateOperationError_ACU(
            { ...commitResult, rewriteState, actionLabel: '模板保存' },
            '模板/结构保存失败。',
          );
          toastStore.error(
            decoratePostRewriteFailureError_ACU(rewriteState, formatted, '模板保存'),
            { muteable: false },
          );
          return false;
        }
      }
      logDebug_ACU(`[ACU-V2 Visualizer] saveTemplateToCurrentChat 提交完成: mode=${switchMode.mode}, commitMode=${commitResult.mode || 'unknown'}, deletedSheetKeys=${deletedSheetKeys.join(',') || 'none'}。`);
      try {
        applyTemplateScopeForCurrentChat_ACU();
      } catch (error) {
        logWarn_ACU('[ACU-V2 Visualizer] template commit saved but applyTemplateScopeForCurrentChat failed:', error);
        toastStore.error('模板已保存，但模板作用域运行时同步失败；请重新载入当前聊天后重试。', { muteable: false });
      }
      try {
        _set_currentJsonTableData_ACU(cloneData(orderedData));
      } catch (error) {
        logWarn_ACU('[ACU-V2 Visualizer] template commit saved but runtime data synchronization failed:', error);
        toastStore.error('模板已保存，但运行时数据同步失败；请重新载入当前聊天后重试。', { muteable: false });
      }
      for (const sheetKey of deletedSheetKeys) {
        delete visualizer.tableLockDrafts[sheetKey];
      }
      visualizer.pendingLockChanges = visualizer.pendingLockChanges.filter(change => !deletedSheetKeys.includes(String(change?.sheetKey || '')));
      try {
        for (const sheetKey of deletedSheetKeys) deleteTableLocksForSheet_ACU(sheetKey);
      } catch (error) {
        logWarn_ACU('[ACU-V2 Visualizer] template commit saved but deleted-sheet lock cleanup failed:', error);
        toastStore.error('模板已保存，但已删除表的锁定状态清理失败；请重新载入当前聊天后重试。', { muteable: false });
      }
      let lockSaveFailed = false;
      const hasPendingLocks = visualizer.lockDirty || visualizer.pendingLockChanges.length > 0;
      if (hasPendingLocks) try {
        saveLockDrafts(visualizer.tableLockDrafts, visualizer.tempData);
      } catch (error) {
        lockSaveFailed = true;
        logWarn_ACU('[ACU-V2 Visualizer] template commit saved but lock drafts failed:', error);
        toastStore.error('模板已保存，但表格锁定设置未保存；请重试保存。', { muteable: false });
      }
      if (isSqliteMode()) {
        try {
          await reloadStorageProvider();
        } catch (error) {
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
          logWarn_ACU('[ACU-V2 Visualizer] template commit saved but reloadStorageProvider failed:', error);
          toastStore.error('模板已保存，但 SQLite 运行时刷新失败；请重新载入当前聊天后重试。', { muteable: false });
        }
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
      }
      if (deletedSummarySheetKeys.length > 0) {
        try {
          const sourceTableKey = Object.keys(orderedData).find((sheetKey) => {
            const table = orderedData[sheetKey];
            return !!table?.name && isSummaryOrOutlineTable_ACU(String(table.name));
          });
          if (sourceTableKey && isVectorPipelineEnabledForCurrentChat_ACU()) {
            await enqueueSummaryVectorIndexFlush_ACU({ sourceTableKey, reason: 'visualizer_v2_template_sheet_delete' });
          } else if (!hasRemainingSummarySheet) {
            await deleteCurrentSummaryVectorIndexFromChat_ACU();
          }
        } catch (error) {
          if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
          logWarn_ACU('[ACU-V2 Visualizer] template commit saved but summary vector index cleanup failed:', error);
          toastStore.error('模板已保存，但摘要向量索引清理失败；请重新载入当前聊天后重试。', { muteable: false });
        }
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
      }
      try {
        await refreshMergedDataAndNotify_ACU();
      } catch (error) {
        if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
        logWarn_ACU('[ACU-V2 Visualizer] template commit saved but refreshMergedDataAndNotify failed:', error);
        toastStore.error('模板已保存，但合并数据刷新失败；请重新载入当前聊天后重试。', { muteable: false });
      }
      if (!isScopeCurrent()) return notifyVisualizerScopeSwitched(true);
      try {
        (topLevelWindow_ACU as any).AutoCardUpdaterAPI?._notifyTableUpdate?.();
      } catch {}
      // markSaved 从工作副本建立下次保存的基线，不能把已经清除的旧名带回去。
      for (const key of sanitizedAliasKeys) {
        const source = visualizer.tempData?.[key]?.sourceData;
        if (!source) continue;
        if (orderedData[key].sourceData.tableAliases) source.tableAliases = orderedData[key].sourceData.tableAliases;
        else delete source.tableAliases;
      }
      if (lockSaveFailed && (visualizer.lockDirty || visualizer.pendingLockChanges.length > 0)) {
        visualizer.markTemplateSavedWithPendingLocks();
      } else {
        visualizer.markSaved('template-chat');
      }
      notifyTemplateRuntimeCommitted_ACU();
      const removedCount = preparation.removedNullRowCount + ((commitResult as any)?.removedNullRowCount || 0);
      const scopeOnlyMessage = switchMode.mode !== 'inherit' && commitResult.mode === 'scope_only'
        ? '（模板结构已同步到聊天配置，未写入任何数据帧）'
        : '';
      toastStore.success(
        removedCount > 0
          ? `模板/结构已保存到当前聊天${scopeOnlyMessage}，已删除 ${deletedSheetKeys.length} 张表并移除 ${removedCount} 条缺少 row_id 的数据行。`
          : deletedSheetKeys.length > 0
            ? `模板/结构已保存到当前聊天${scopeOnlyMessage}，已删除 ${deletedSheetKeys.length} 张表。`
            : `模板/结构已保存到当前聊天${scopeOnlyMessage}。`,
        { muteable: false });
      flushCurrentTableArchiveSuccessNotice_ACU(rewriteState, notice => {
        toastStore.info(notice, { muteable: false, durationMs: 6000, alwaysShowContent: true });
      });
      return true;
    });
  }

  async function saveTemplateToGlobal(): Promise<boolean> {
    return runSaving(async () => {
      if (hasVisualizerPendingDataOps_ACU(visualizer)) {
        toastStore.error('存在未保存的数据增量；本次是模板保存，已阻止混合提交。', { muteable: false });
        return false;
      }
      const scopeBefore = captureCurrentRecoveryScope_ACU();
      const rewriteState = createV2HistoryRewriteState_ACU();
      const initialDraftSnapshot = captureVisualizerDraftSnapshot();
      const isScopeCurrent = (): boolean => currentRecoveryScopeMatches_ACU(scopeBefore);
      const isDraftUnchanged = (): boolean => sameTemplateValue_ACU(initialDraftSnapshot, captureVisualizerDraftSnapshot());
      const notifyGlobalScopeSwitched = (detail: {
        presetWritten: boolean;
        presetName?: string;
        applied: boolean;
        originalChatChanged?: boolean;
      }): false => {
        const presetLabel = detail.presetName ? `「${detail.presetName}」` : '';
        let message: string;
        if (detail.presetWritten && detail.applied) {
          message = detail.originalChatChanged
            ? `全局预设${presetLabel}已写入并应用，原聊天相关历史或配置已保存，但期间已切换聊天，已停止更新当前聊天锁定设置与界面（未改动当前聊天）。`
            : `全局预设${presetLabel}已写入并应用，但期间已切换聊天，已停止更新当前聊天锁定设置与界面（未改动当前聊天）。`;
        } else if (detail.presetWritten) {
          message = detail.originalChatChanged
            ? `全局预设${presetLabel}已写入预设库，原聊天的历史改写或模板变更已保存，但期间已切换聊天且应用未完成（未改动当前聊天）。`
            : `全局预设${presetLabel}已写入预设库，但期间已切换聊天且尚未应用到当前生效模板（未改动当前聊天）。`;
        } else {
          message = detail.originalChatChanged
            ? '原聊天的相关设置已保存，但期间已切换聊天，已停止继续保存（未改动当前聊天）。'
            : '保存期间已切换聊天，已取消全局模板保存（未写入预设库，未改动当前聊天）。';
        }
        toastStore.warning(message, { muteable: false, durationMs: 6000 });
        return false;
      };

      const orderedData = buildOrderedData(visualizer.tempData, visualizer.sheetOrder, visualizer.tableLockDrafts, {
        renumberOrder: false,
        applySpecialIndex: false,
      });
      const globalTemplateResult = await saveGlobalTemplateSnapshot(orderedData, interactions, {
        isScopeCurrent,
        isDraftUnchanged,
        rewriteState,
      });
      if (globalTemplateResult.status === 'cancelled') return false;
      if (globalTemplateResult.status === 'draft_changed') {
        toastStore.warning('编辑器草稿在确认等待期间已变化，已保留最新草稿并取消全局模板保存。', { muteable: false, durationMs: 6000 });
        return false;
      }
      if (globalTemplateResult.status === 'scope_switched') {
        return notifyGlobalScopeSwitched(globalTemplateResult);
      }
      if (!isScopeCurrent()) {
        return notifyGlobalScopeSwitched({
          presetWritten: globalTemplateResult.status === 'saved',
          presetName: globalTemplateResult.status === 'saved' ? globalTemplateResult.presetName : undefined,
          applied: globalTemplateResult.status === 'saved',
          originalChatChanged: rewriteState.rewriteUsed,
        });
      }

      const presetWritten = globalTemplateResult.status === 'saved';
      const presetName = globalTemplateResult.status === 'saved' ? globalTemplateResult.presetName : undefined;
      saveLockDrafts(visualizer.tableLockDrafts, visualizer.tempData);
      if (isSqliteMode()) {
        try {
          await reloadStorageProvider();
        } catch (error) {
          if (!isScopeCurrent()) {
            return notifyGlobalScopeSwitched({
              presetWritten,
              presetName,
              applied: presetWritten,
              originalChatChanged: true,
            });
          }
          const rawError = error instanceof Error ? error.message : String(error || 'SQLite 运行时重载失败。');
          const baseMessage = presetWritten
            ? `全局预设「${presetName}」已写入并应用，但 SQLite 运行时重载失败：${rawError}`
            : rawError;
          throw new Error(decoratePostRewriteFailureError_ACU(rewriteState, baseMessage, '全局模板保存'));
        }
        if (!isScopeCurrent()) {
          return notifyGlobalScopeSwitched({
            presetWritten,
            presetName,
            applied: presetWritten,
            originalChatChanged: true,
          });
        }
      }
      try {
        await refreshMergedDataAndNotify_ACU();
      } catch (error) {
        if (!isScopeCurrent()) {
          return notifyGlobalScopeSwitched({
            presetWritten,
            presetName,
            applied: presetWritten,
            originalChatChanged: true,
          });
        }
        const rawError = error instanceof Error ? error.message : String(error || '合并数据刷新失败。');
        const baseMessage = presetWritten
          ? `全局预设「${presetName}」已写入并应用，但界面合并数据刷新失败：${rawError}`
          : rawError;
        throw new Error(decoratePostRewriteFailureError_ACU(rewriteState, baseMessage, '全局模板保存'));
      }
      if (!isScopeCurrent()) {
        return notifyGlobalScopeSwitched({
          presetWritten,
          presetName,
          applied: presetWritten,
          originalChatChanged: true,
        });
      }
      visualizer.recordGlobalTemplateSaved();
      if (globalTemplateResult.status === 'saved') {
        toastStore.success(`模板/结构已保存到全局预设：${globalTemplateResult.presetName}。`, { muteable: false });
        flushCurrentTableArchiveSuccessNotice_ACU(rewriteState, notice => {
          toastStore.info(notice, { muteable: false, durationMs: 6000, alwaysShowContent: true });
        });
      } else {
        toastStore.info('全局模板无变化。', { muteable: false });
      }
      return true;
    });
  }

  return {
    saveDataToCurrentMessage,
    saveTemplateToCurrentChat,
    saveTemplateToGlobal,
    saveToChat: saveDataToCurrentMessage,
    saveToGlobal: saveTemplateToGlobal,
  };
}
