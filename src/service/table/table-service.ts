// ═══════════════════════════════════════════════════════════════
// service/table/table-service.ts — 表格数据操作 service 层
// 从 data/repositories/table-repo.ts 迁入（消除 data 层越权）
// ═══════════════════════════════════════════════════════════════

import { getChatArray_ACU, saveChatToHost_ACU } from '../../data/gateways/chat-gateway';
import { assertTableFillRequestCurrent_ACU, type TableFillRequestGuard_ACU } from './table-fill-request-guard';
import { logDebug_ACU, logError_ACU, logWarn_ACU, parseTableTemplateJson_ACU } from '../../shared/utils';
import { getUiSurface_ACU, showUiSurfaceToast_ACU } from '../../shared/ui-surface-registry';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU, settings_ACU, _set_currentJsonTableData_ACU } from '../runtime/state-manager';
import { captureChatOperationScope_ACU, chatOperationScopeMatches_ACU, isSameChatWithChangedIsolation_ACU, normalizeChatIdentityForMatch_ACU } from '../runtime/chat-operation-scope';
import { applyTemplateScopeForCurrentChat_ACU } from '../settings/settings-service';
import {
  attachSeedRowsToCurrentDataFromGuide_ACU,
  buildChatSheetGuideDataFromData_ACU,
  buildChatSheetGuideDataFromTemplateObj_ACU,
  ensureChatSheetGuideSeeded_ACU,
  getChatSheetGuideDataForIsolationKey_ACU,
  getSortedSheetKeys_ACU,
  sanitizeTemplateSnapshotForChat_ACU,
  setChatSheetGuideDataForIsolationKey_ACU,
} from '../template/chat-scope';
import { prepareStableSheetIdentities_ACU } from '../../shared/sheet-identity';
import { deleteAllGeneratedEntries_ACU } from '../worldbook/pipeline';
import { consumeLastMergeSourceInventory_ACU, mergeAllIndependentTablesDetailed_ACU, mergeAllIndependentTablesLegacyV1_ACU } from '../runtime/helpers-remaining';
import { readIsolatedTagData_ACU, readLegacyIndependentData_ACU, isLegacyMatchForIsolation_ACU } from '../../data/repositories/chat-message-data-repo';
import { isV2TagData_ACU, resolveTableStorageStrategy_ACU } from './storage-strategy-resolver';
import { isDemotedTemplateOnlyEmptyShellChatV2_ACU, persistTableMutationLogV2_ACU, type ReplaceExistingIncrementalOptions_ACU } from './storage-frame-v2-persist';
import { migrateLegacyStorageToV2OnLoad_ACU } from './storage-v2-migration';
import type { ManualRefillProgressV2_ACU, ManualRefillSessionStateV1_ACU, TableCheckpointV2_ACU, TableMutationOperationV2_ACU, TableMutationSourceV2_ACU, TableWriteConflictUnitV2_ACU } from './storage-frame-v2-types';
import type { TableWriteTransactionContext_ACU } from './table-write-transaction';
import type { TableDataObject_ACU } from '../../shared/models/table-data';

export interface TableChatPersistOptions_ACU extends TableFillRequestGuard_ACU {
  targetMessageIndex?: number;
  targetSheetKeys?: string[] | null;
  updateGroupKeys?: string[] | null;
  /**
   * 只把这些 sheet 记录为“本轮已更新”。
   * targetSheetKeys 决定保存哪些表；trackingSheetKeys 决定哪些表推进自动更新门禁。
   * 未传时沿用 targetSheetKeys，保持旧调用兼容。
   */
  trackingSheetKeys?: string[] | null;
  /**
   * 显式声明本次实际物化并完成填充的表。传入时优先于
   * trackAsUpdate/updateGroupKeys，避免把结构或元数据变更伪造为 filled。
   */
  filledSheetKeys?: string[] | null;
  tableData?: TableDataObject_ACU | null;
  trackAsUpdate?: boolean;
  source?: TableMutationSourceV2_ACU;
  requestId?: string;
  batchId?: string;
  operations?: TableMutationOperationV2_ACU[];
  baseRevision?: string | null;
  revisionWriteSet?: TableWriteConflictUnitV2_ACU[];
  forceCheckpoint?: boolean;
  checkpointReason?: TableCheckpointV2_ACU['reason'];
  manualRefillProgress?: ManualRefillProgressV2_ACU;
  manualRefillSessionV1?: ManualRefillSessionStateV1_ACU | null;
  /** 在本次 V2 entry 写入前替换指定 bucket 的历史增量。 */
  replaceExistingIncremental?: ReplaceExistingIncrementalOptions_ACU;
  /** 配合 replaceExistingIncremental 使用：true 时仅裁剪读不出的目标表损坏日志，保留可读记录。 */
  preserveReadableExistingIncremental?: boolean;
  /** 调用方已处于 transactionContext.runCommit 临界区内时使用，避免嵌套 commit 锁。 */
  assumeCommitLock?: boolean;
  /** 对破坏性复合写入要求宿主真实保存；默认保持历史宽松保存语义。 */
  strictSave?: boolean;
  /** manual catch-up provisional bridge run 的 runId；透传给 V2 persist 做准入校验。 */
  manualCatchUpRunId?: string;
  performanceRunId?: string;
  performanceParentSpanId?: string;
  transactionContext?: TableWriteTransactionContext_ACU;
}

const TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU = 'Table persistence requires table update commit model; direct unsafe writes are not allowed.';

/**
 * 当前隔离区尚无任何持久表身份（storage strategy = empty）时，在首次填表前按显示名为
 * 生效模板分配稳定 key，并以与初始 seed checkpoint 相同的语义写入 guide/scope
 * （chat_override）。与用户消息条数无关；已稳定或分配有诊断时保持原样，不新增拒绝条件。
 * 返回 true 表示身份已改写，调用方须重载运行时后再规划填表。
 */
async function pinStableSheetIdentitiesForPristineChat_ACU(reason: string, isolationKey: string): Promise<boolean> {
  try {
    const templateObj = parseTableTemplateJson_ACU({ stripSeedRows: false });
    const identity = prepareStableSheetIdentities_ACU(templateObj);
    if (identity.keyMap.size === 0) {
      const details = [...identity.malformedSheetKeys, ...identity.diagnostics.map(item => `${item.code}: ${item.originalName || '(空表名)'}`)].join('；');
      if (details) logWarn_ACU(`[PristineIdentity] ${reason}: 无法分配稳定表 key，沿用模板 key：${details}`);
      return false;
    }
    if (![...identity.keyMap].some(([from, to]) => from !== to)) return false;

    // guide 构建会补齐顺序号；先构建再取快照，使 scope 模板与 guide 顺序一致。
    const guideData = buildChatSheetGuideDataFromTemplateObj_ACU(identity.data, { stripSeedRows: false });
    const templateSnapshot = sanitizeTemplateSnapshotForChat_ACU(identity.data);
    if (!guideData || !templateSnapshot?.templateStr) {
      logWarn_ACU(`[PristineIdentity] ${reason}: 稳定身份模板快照不可用，沿用模板 key。`);
      return false;
    }
    const pinned = setChatSheetGuideDataForIsolationKey_ACU(isolationKey, guideData, {
      reason: `${reason}:pristine_identity`,
      syncTemplateScope: true,
      templateSource: templateSnapshot.templateStr,
      source: 'pristine_identity',
    });
    if (!pinned) {
      logWarn_ACU(`[PristineIdentity] ${reason}: guide/scope 写入失败，沿用模板 key。`);
      return false;
    }
    applyTemplateScopeForCurrentChat_ACU();
    try {
      await saveChatToHost_ACU();
    } catch (error) {
      logWarn_ACU(`[PristineIdentity] ${reason}: 保存聊天失败，稳定身份将随后续表格提交一并保存：`, error);
    }
    logDebug_ACU(`[PristineIdentity] ${reason}: 已为无持久身份聊天分配稳定表 key（tables=${identity.keyMap.size}）。`);
    return true;
  } catch (error) {
    logWarn_ACU(`[PristineIdentity] ${reason}: 稳定身份准备失败，沿用模板 key：`, error);
    return false;
  }
}

export async function ensureLegacyStorageMigratedBeforeWrite_ACU(reason = 'table_write', {
  pinPristineIdentity = false,
}: { pinPristineIdentity?: boolean } = {}): Promise<{
  success: boolean;
  migrated?: boolean;
  /** 无持久身份聊天已改写为稳定表身份；调用方须重载运行时。 */
  identityPinned?: boolean;
  data?: TableDataObject_ACU | null;
  error?: string;
}> {
  const chat = getChatArray_ACU();
  if (!Array.isArray(chat) || chat.length === 0) return { success: true, migrated: false };

  const isolationKey = getCurrentIsolationKey_ACU();
  const initialScope = captureChatOperationScope_ACU(chat, isolationKey);
  const isScopeCurrent = (): boolean => {
    const liveChat = getChatArray_ACU();
    return liveChat === chat
      && chatOperationScopeMatches_ACU(initialScope, liveChat, getCurrentIsolationKey_ACU());
  };
  const isolationConfig = {
    enabled: settings_ACU.dataIsolationEnabled,
    code: settings_ACU.dataIsolationCode,
  };
  const strategy = resolveTableStorageStrategy_ACU(chat, isolationKey, isolationConfig);
  if (strategy.mode === 'empty') {
    const identityPinned = pinPristineIdentity && await pinStableSheetIdentitiesForPristineChat_ACU(reason, isolationKey);
    if (pinPristineIdentity && !isScopeCurrent()) {
      return {
        success: false,
        migrated: false,
        ...(identityPinned ? { identityPinned: true } : {}),
        error: identityPinned
          ? '原聊天已写入稳定表身份，但期间已切换聊天，已跳过触发当前聊天重载。'
          : '分配稳定表身份期间已切换聊天，已跳过触发当前聊天重载。',
      };
    }
    return { success: true, migrated: false, ...(identityPinned ? { identityPinned: true } : {}) };
  }
  if (strategy.mode !== 'legacy-v1') return { success: true, migrated: false };

  logWarn_ACU(`[LegacyMigrationGate] ${reason}: detected legacy-v1 before write, migrating first. reason=${strategy.reason}${strategy.warning ? `; warning=${strategy.warning}` : ''}`);
  const mergedLegacyData = await mergeAllIndependentTablesLegacyV1_ACU();
  const sourceInventory = consumeLastMergeSourceInventory_ACU();
  if (!isScopeCurrent()) {
    return { success: false, error: '旧存储迁移准备期间已切换聊天，已取消迁移。' };
  }
  if (!mergedLegacyData || !Object.keys(mergedLegacyData).some(k => k.startsWith('sheet_'))) {
    return { success: false, error: '旧存储迁移失败：无法从 legacy-v1 合并出有效表格数据。' };
  }

  const migrationResult = await migrateLegacyStorageToV2OnLoad_ACU({
    data: mergedLegacyData,
    isolationKey,
    isolationConfig,
    skipUpdateFloors: settings_ACU.skipUpdateFloors,
    sourceInventory,
  });
  if (!migrationResult.migrated) {
    if (migrationResult.committedToOriginalChat) {
      if (migrationResult.scopeChanged || !isScopeCurrent()) {
        return {
          success: false,
          migrated: true,
          error: '原聊天的旧存储迁移已保存，但期间已切换聊天，当前聊天未被改动。',
        };
      }
      return {
        success: false,
        migrated: true,
        error: `原聊天的旧存储迁移已保存，但后续校验未通过: ${migrationResult.error || '请重新加载当前聊天并核对数据'}`,
      };
    }
    return { success: false, error: `旧存储迁移到 V2 失败: ${migrationResult.error || '未执行迁移'}` };
  }
  if (!isScopeCurrent()) {
    return {
      success: false,
      migrated: true,
      error: '原聊天的旧存储迁移已保存，但期间已切换聊天，当前聊天未被改动。',
    };
  }
  if (!migrationResult.data) {
    return { success: false, error: '旧存储迁移到 V2 失败: 迁移成功结果缺少修复后的表格数据。' };
  }

  const postStrategy = resolveTableStorageStrategy_ACU(chat, isolationKey, isolationConfig);
  if (postStrategy.mode === 'legacy-v1') {
    return { success: false, error: `旧存储迁移后仍检测到 legacy-v1: ${postStrategy.reason}` };
  }

  const migratedData = migrationResult.data;
  _set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(migratedData)) as TableDataObject_ACU);
  return { success: true, migrated: true, data: migratedData };
}

export async function persistTablesToChatMessage_ACU(
  options: TableChatPersistOptions_ACU = {},
): Promise<{ saved: boolean; messageIndex?: number; error?: string }> {
  if (!options.transactionContext || options.assumeCommitLock !== true) {
    logError_ACU(TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU);
    return { saved: false, error: TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU };
  }
  return persistTablesToChatMessageWithLockOption_ACU(options);
}

async function persistTablesToChatMessageWithLockOption_ACU(
  options: TableChatPersistOptions_ACU = {},
): Promise<{ saved: boolean; messageIndex?: number; error?: string }> {
  const {
    targetMessageIndex = -1,
    targetSheetKeys = null,
    updateGroupKeys = null,
    trackingSheetKeys,
    filledSheetKeys: explicitFilledSheetKeys,
    tableData: explicitTableData,
    trackAsUpdate = true,
    source,
    requestId,
    batchId,
    operations,
    revisionWriteSet,
    forceCheckpoint,
    checkpointReason,
    manualRefillProgress,
    manualRefillSessionV1,
    replaceExistingIncremental,
    preserveReadableExistingIncremental,
    assumeCommitLock,
    strictSave,
    manualCatchUpRunId,
    performanceRunId,
    performanceParentSpanId,
    transactionContext,
  } = options;

  const effectiveTableData = explicitTableData !== undefined ? explicitTableData : currentJsonTableData_ACU;
  if (!effectiveTableData) {
    logError_ACU('Save aborted: currentJsonTableData_ACU is null.');
    return { saved: false, error: 'currentJsonTableData is null' };
  }

  const currentIsolationKey = getCurrentIsolationKey_ACU();

  const persistCore = async () => {
    const chat = options.chatView?.chat ?? getChatArray_ACU();
    assertTableFillRequestCurrent_ACU(options, targetMessageIndex, chat);
    if (!chat || chat.length === 0) {
      logError_ACU('Save failed: Chat history is empty.');
      return { saved: false, error: 'chat history is empty' };
    }

    let strategy = resolveTableStorageStrategy_ACU(chat, currentIsolationKey, {
      enabled: settings_ACU.dataIsolationEnabled,
      code: settings_ACU.dataIsolationCode,
    });

    if (strategy.mode === 'legacy-v1') {
      if (options.chatView) return { saved: false, error: '请先将旧聊天表格迁移到 V2。' };
      const migration = await ensureLegacyStorageMigratedBeforeWrite_ACU('persistTablesToChatMessage');
      if (!migration.success) {
        const message = migration.error || 'legacy-v1 table storage migration failed before write.';
        logError_ACU(message);
        return { saved: false, error: message };
      }
      strategy = resolveTableStorageStrategy_ACU(chat, currentIsolationKey, {
        enabled: settings_ACU.dataIsolationEnabled,
        code: settings_ACU.dataIsolationCode,
      });
      if (strategy.mode === 'legacy-v1') {
        const message = `legacy-v1 table storage still detected after migration: ${strategy.reason}`;
        logError_ACU(message);
        return { saved: false, error: message };
      }
    }

    let keysToSave: string[] = Array.isArray(targetSheetKeys)
      ? targetSheetKeys.filter((sheetKey): sheetKey is string => typeof sheetKey === 'string' && sheetKey.length > 0)
      : getSortedSheetKeys_ACU(effectiveTableData);
    keysToSave = [...new Set(keysToSave.filter(sheetKey => Boolean(effectiveTableData[sheetKey])))];

    const changedCandidateKeys = Array.isArray(trackingSheetKeys)
      ? trackingSheetKeys.filter((sheetKey): sheetKey is string => typeof sheetKey === 'string' && sheetKey.length > 0)
      : keysToSave;
    const trackingKeySet = new Set(
      changedCandidateKeys.filter(sheetKey => Boolean(effectiveTableData[sheetKey]))
    );
    const metadataOnlyUpdateGroupKeys = Array.isArray(updateGroupKeys)
      ? [...new Set(updateGroupKeys.filter(sheetKey => typeof sheetKey === 'string' && Boolean(effectiveTableData[sheetKey])))]
      : [];
    const filledSheetKeys = explicitFilledSheetKeys !== undefined
      ? [...new Set((explicitFilledSheetKeys || []).filter(sheetKey => typeof sheetKey === 'string' && Boolean(effectiveTableData[sheetKey])))]
      : (trackAsUpdate ? metadataOnlyUpdateGroupKeys : []);

    try {
      const existingGuide = getChatSheetGuideDataForIsolationKey_ACU(currentIsolationKey);
      if (!options.chatView && (!existingGuide || !Object.keys(existingGuide).some(k => k.startsWith('sheet_')))) {
        const templateObjForSeed = parseTableTemplateJson_ACU({ stripSeedRows: false });
        const guideData = buildChatSheetGuideDataFromData_ACU(effectiveTableData, {
          preserveSeedRowsFromGuideData: null,
          seedRowsFromTemplateObj: templateObjForSeed,
        });
        if (guideData && Object.keys(guideData).some(k => k.startsWith('sheet_'))) {
          setChatSheetGuideDataForIsolationKey_ACU(currentIsolationKey, guideData, { reason: 'first_fill' });
          logDebug_ACU(`[SheetGuide] Created chat sheet guide for tag [${currentIsolationKey || '无标签'}] (tables=${Object.keys(guideData).filter(k => k.startsWith('sheet_')).length}).`);
        }
      }
    } catch (e) {
      logWarn_ACU('[SheetGuide] Failed to create sheet guide on first fill:', e);
    }

    const persistSource = source || (metadataOnlyUpdateGroupKeys.length > 0 ? 'group_fill' : 'system');
    // empty 只表示聊天里还没有 V2 帧。首次真实填表才剥 operations、写 init 快照。
    // Checkpoint 恢复/导入同样会在 clear 之后走到 empty，但必须保留 data_replace，
    // 否则落盘只剩 reason=init、logEntries=[]，F5 一旦剥空 checkpoint.data 就无法回放。
    const isDemotedTemplateEmptyShell = strategy.mode === 'v2' && isDemotedTemplateOnlyEmptyShellChatV2_ACU(chat, currentIsolationKey, {
      enabled: settings_ACU.dataIsolationEnabled,
      code: settings_ACU.dataIsolationCode,
    });
    const treatAsEmptyBootstrap = (strategy.mode === 'empty' || isDemotedTemplateEmptyShell) && persistSource !== 'import';
    const persistedOperations = treatAsEmptyBootstrap ? [] : operations;
    const persistV2InTransaction = async (transactionContext: TableWriteTransactionContext_ACU) => {
      const result = await persistTableMutationLogV2_ACU({
        targetMessageIndex,
        signal: options.signal,
        targetSnapshot: options.targetSnapshot,
        ...(options.chatView ? { chatView: options.chatView } : {}),
        ...(options.swipeBody ? { swipeBody: options.swipeBody } : {}),
        source: persistSource,
        afterData: effectiveTableData,
        operations: persistedOperations,
        filledSheetKeys,
        candidateChangedSheetKeys: [...trackingKeySet],
        groupKeys: metadataOnlyUpdateGroupKeys,
        requestId,
        batchId,
        forceCheckpoint: forceCheckpoint === true || treatAsEmptyBootstrap,
        checkpointReason: checkpointReason || (treatAsEmptyBootstrap ? 'init' : undefined),
        manualRefillProgress,
        ...(manualRefillSessionV1 !== undefined ? { manualRefillSessionV1 } : {}),
        replaceExistingIncremental,
        ...(preserveReadableExistingIncremental === true ? { preserveReadableExistingIncremental: true } : {}),
        isolationKey: currentIsolationKey,
        revisionWriteSet,
        assumeCommitLock,
        strictSave,
        manualCatchUpRunId,
        performanceRunId,
        performanceParentSpanId,
        transactionContext,
      });

      return { saved: result.saved, messageIndex: result.messageIndex, error: result.error };
    };

    if (!transactionContext || assumeCommitLock !== true) {
      logError_ACU(TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU);
      return { saved: false, error: TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU };
    }

    transactionContext.assertFresh?.('persistTablesToChatMessage:before_v2_persist');

    return persistV2InTransaction(transactionContext);
  };

  return persistCore();
}


/**
 * @deprecated 旧兼容写入口已收口禁用。所有表格写入必须走 runTableUpdateCommit_ACU。
 */
export async function saveIndependentTableToChatHistory_ACU(
  _targetMessageIndex = -1,
  _targetSheetKeys: string[] | null = null,
  _updateGroupKeys: string[] | null = null,
  _skipPostRefresh = false,
  _trackingSheetKeys: string[] | null = _targetSheetKeys,
  _source?: TableMutationSourceV2_ACU,
  _requestId?: string,
  _batchId?: string,
  _transactionContext?: TableWriteTransactionContext_ACU,
  _operations?: TableMutationOperationV2_ACU[],
  _revisionWriteSet?: TableWriteConflictUnitV2_ACU[],
): Promise<{ saved: boolean; messageIndex?: number; error?: string }> {
  logError_ACU(TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU);
  return { saved: false, error: TABLE_PERSIST_COMMIT_MODEL_REQUIRED_ACU };
}

/**
 * 检查当前聊天是否为首次初始化（无任何已有表格数据）。
 */
export async function checkIfFirstTimeInit_ACU(chat = getChatArray_ACU()): Promise<boolean> {
  if (!chat || chat.length === 0) return true;

  const currentIsolationKey = getCurrentIsolationKey_ACU();

  for (let i = chat.length - 1; i >= 0; i--) {
    const message = chat[i];
    if (message.is_user) continue;

    const tagData = readIsolatedTagData_ACU(message, currentIsolationKey) as any;
    if (isV2TagData_ACU(tagData)) {
      const checkpointData = tagData.storageFrame?.checkpoint?.data;
      if (checkpointData && Object.keys(checkpointData).some(k => k.startsWith('sheet_'))) {
        return false;
      }
      const hasV2SheetOperation = (tagData.storageFrame?.logEntries || []).some((entry: any) =>
        Array.isArray(entry?.operations) && entry.operations.some((operation: any) => {
          if (operation?.kind === 'sheet_replace') return typeof operation.sheetKey === 'string' && operation.sheetKey.startsWith('sheet_');
          if (operation?.kind === 'sheet_schema_migrate') return typeof operation.sheetKey === 'string' && operation.sheetKey.startsWith('sheet_');
          if (operation?.kind === 'row_upsert' || operation?.kind === 'row_delete' || operation?.kind === 'meta_update') return typeof operation.sheetKey === 'string' && operation.sheetKey.startsWith('sheet_');
          if (operation?.kind === 'data_replace') return operation.data && Object.keys(operation.data).some((k: string) => k.startsWith('sheet_'));
          if (operation?.kind === 'sql_sheet_batch') return typeof operation.sheetKey === 'string' && operation.sheetKey.startsWith('sheet_') && Array.isArray(operation.statements) && operation.statements.length > 0;
          if (operation?.kind === 'sql_batch') return Array.isArray(operation.statements) && operation.statements.length > 0;
          return false;
        })
      );
      if (hasV2SheetOperation) return false;
    }
    if (tagData?.independentData && Object.keys(tagData.independentData).some(k => k.startsWith('sheet_'))) {
      return false;
    }

    const isolationConfig = { enabled: settings_ACU.dataIsolationEnabled, code: settings_ACU.dataIsolationCode };
    if (isLegacyMatchForIsolation_ACU(message, isolationConfig)) {
      const legacyIndep = readLegacyIndependentData_ACU(message);
      if (legacyIndep && Object.keys(legacyIndep).some(k => k.startsWith('sheet_'))) {
        return false;
      }
    }
  }

  return true;
}

/**
 * 从模板初始化数据库到内存（不写聊天记录）。
 * 返回 { initialized: boolean, error?: string }
 */
async function initializeJsonTableInChatHistory_ACU(
  isScopeCurrent?: () => boolean,
): Promise<{ initialized: boolean; scopeChanged?: boolean; error?: string }> {
  if (isScopeCurrent && !isScopeCurrent()) {
    return { initialized: false, scopeChanged: true };
  }
  logDebug_ACU('No database found in chat history. Initializing a new one from template.');

  try {
    const parsedTemplate = parseTableTemplateJson_ACU({ stripSeedRows: true });
    if (isScopeCurrent && !isScopeCurrent()) {
      return { initialized: false, scopeChanged: true };
    }
    _set_currentJsonTableData_ACU(parsedTemplate);
    logDebug_ACU('Successfully initialized database in memory.');
  } catch (error) {
    logError_ACU('Failed to parse template and initialize database in memory:', error);
    if (!isScopeCurrent || isScopeCurrent()) {
      _set_currentJsonTableData_ACU(null);
    }
    return { initialized: false, error: '从模板解析数据库失败，请检查模板格式。' };
  }
  if (!currentJsonTableData_ACU) {
    return { initialized: false, error: '从模板解析数据库失败，请检查模板格式。' };
  }

  logDebug_ACU('Database initialized in memory. It will be saved to chat history on the first update.');

  try {
    const guideData = await ensureChatSheetGuideSeeded_ACU({ reason: 'init_chat_seedrows' });
    if (isScopeCurrent && !isScopeCurrent()) {
      logDebug_ACU('[TableService] 初始化等待指导表种子期间聊天或隔离标识已切换，停止挂载种子与清理世界书。');
      return { initialized: false, scopeChanged: true };
    }
    if (guideData) {
      attachSeedRowsToCurrentDataFromGuide_ACU(guideData);
    }
  } catch (e) {
    if (isScopeCurrent && !isScopeCurrent()) {
      return { initialized: false, scopeChanged: true };
    }
    logWarn_ACU('[SheetGuide] Failed to ensure sheet guide during initialization:', e);
  }

  if (isScopeCurrent && !isScopeCurrent()) {
    return { initialized: false, scopeChanged: true };
  }

  try {
    await deleteAllGeneratedEntries_ACU();
    logDebug_ACU('Deleted all generated lorebook entries during initialization.');
  } catch (deleteError) {
    logWarn_ACU('Failed to delete generated lorebook entries during initialization:', deleteError);
  }

  if (isScopeCurrent && !isScopeCurrent()) {
    return { initialized: false, scopeChanged: true };
  }

  return { initialized: true };
}

/**
 * 从聊天记录加载或创建表格数据到内存。
 * 返回 { loaded: boolean, source: 'merged'|'initialized'|'empty', scopeChanged?: boolean, error?: string }
 * 注意：不再内部调用 refreshMergedDataAndNotify，调用方按需自行刷新。
 * 加载期间内存表被置空；写入方经 waitForJsonTableLoadIdle_ACU 等待加载结束后再解析目标表。
 */
export type JsonTableLoadResult_ACU = {
  loaded: boolean;
  source: 'merged' | 'initialized' | 'empty';
  /** 加载或初始化等待期间聊天/隔离标识已切换，已提前停止且未改写当前聊天状态。 */
  scopeChanged?: boolean;
  error?: string;
  /** 本轮当前聊天回放得到的 canonical 快照，供 SQLite hydrate 显式使用。 */
  data?: TableDataObject_ACU | null;
};

let jsonTableLoadFlight_ACU: Promise<JsonTableLoadResult_ACU> | null = null;

function launchJsonTableLoadFlight_ACU(allowIsolationFollowup: boolean): Promise<JsonTableLoadResult_ACU> {
  let flight!: Promise<JsonTableLoadResult_ACU>;
  flight = loadOrCreateJsonTableFromChatHistoryCore_ACU(allowIsolationFollowup, () => jsonTableLoadFlight_ACU === flight)
    .finally(() => {
      if (jsonTableLoadFlight_ACU === flight) jsonTableLoadFlight_ACU = null;
    });
  jsonTableLoadFlight_ACU = flight;
  return flight;
}

export function loadOrCreateJsonTableFromChatHistory_ACU(): Promise<JsonTableLoadResult_ACU> {
  return launchJsonTableLoadFlight_ACU(true);
}

/** 同步检查当前是否有聊天表格加载在途。 */
export function isJsonTableLoadInFlight_ACU(): boolean {
  return jsonTableLoadFlight_ACU !== null;
}

/** 等待进行中的聊天表格加载（含其间新发起的加载）全部结束；加载失败不向等待方抛出。 */
export async function waitForJsonTableLoadIdle_ACU(): Promise<void> {
  let flight: Promise<JsonTableLoadResult_ACU> | null = jsonTableLoadFlight_ACU;
  while (flight) {
    await flight.catch((): undefined => undefined);
    flight = jsonTableLoadFlight_ACU;
  }
}

async function loadOrCreateJsonTableFromChatHistoryCore_ACU(
  allowIsolationFollowup = true,
  isLatestFlight: () => boolean = () => true,
): Promise<JsonTableLoadResult_ACU> {
  const chat = getChatArray_ACU();
  const initialScope = captureChatOperationScope_ACU(chat, getCurrentIsolationKey_ACU());
  const normalizedHostId = initialScope.storageIdentity && initialScope.storageIdentity !== '__host_without_chat_id__'
    ? normalizeChatIdentityForMatch_ACU(initialScope.storageIdentity)
    : '';
  const normalizedRuntimeId = normalizeChatIdentityForMatch_ACU(initialScope.chatKey);
  if (normalizedHostId && normalizedRuntimeId && normalizedHostId !== normalizedRuntimeId) {
    logDebug_ACU(`[TableService] 加载入口检测到宿主聊天标识("${normalizedHostId}")与运行时标识("${normalizedRuntimeId}")不一致，跳过本次加载以避免半切换串写。`);
    return { loaded: false, source: 'empty', scopeChanged: true };
  }
  const isScopeCurrent = (): boolean => {
    const liveChat = getChatArray_ACU();
    return liveChat === chat
      && chatOperationScopeMatches_ACU(initialScope, liveChat, getCurrentIsolationKey_ACU());
  };
  const finishScopeChanged = (): JsonTableLoadResult_ACU => {
    // 仍在同一聊天中、仅切换了隔离标识时，宿主不会触发 CHAT_CHANGED；
    // 若尚无更新的加载航班接管，最多自动补做一次面向新隔离标识的加载，避免开头置空后停在空表。
    const liveChat = getChatArray_ACU();
    if (
      allowIsolationFollowup
      && isLatestFlight()
      && liveChat === chat
      && isSameChatWithChangedIsolation_ACU(initialScope, liveChat, getCurrentIsolationKey_ACU())
    ) {
      logDebug_ACU('[TableService] 同聊天仅切换隔离标识，已为新隔离标识派发单次后续加载。');
      const followupScope = captureChatOperationScope_ACU(liveChat, getCurrentIsolationKey_ACU());
      const notifyFollowupFailureIfBlank = (message: string) => {
        const currentLiveChat = getChatArray_ACU();
        if (
          currentLiveChat !== chat
          || !chatOperationScopeMatches_ACU(followupScope, currentLiveChat, getCurrentIsolationKey_ACU())
          || isJsonTableLoadInFlight_ACU()
          || currentJsonTableData_ACU
        ) {
          return;
        }
        showUiSurfaceToast_ACU({
          kind: 'error',
          text: `表格数据加载失败：${message}`,
          action: {
            label: '打开数据管理',
            onClick: async () => { await getUiSurface_ACU()?.openSettings?.('data-mgmt'); },
          },
        });
      };
      void launchJsonTableLoadFlight_ACU(false).then(
        (followupResult) => {
          if (!followupResult.loaded && !followupResult.scopeChanged && followupResult.error) {
            logError_ACU('[TableService] 同聊天切换隔离标识后的自动补载失败:', followupResult.error);
            notifyFollowupFailureIfBlank(followupResult.error);
          }
        },
        (followupError) => {
          const message = followupError instanceof Error ? followupError.message : String(followupError || '未知错误');
          logError_ACU('[TableService] 同聊天切换隔离标识后的自动补载异常:', followupError);
          notifyFollowupFailureIfBlank(message);
        },
      );
    }
    return { loaded: false, source: 'empty', scopeChanged: true };
  };

  _set_currentJsonTableData_ACU(null);
  logDebug_ACU('Attempting to load database from chat history...');

  applyTemplateScopeForCurrentChat_ACU();
  if (!chat || chat.length === 0) {
    logDebug_ACU('Chat history is empty. Initializing new database.');
    const initResult = await initializeJsonTableInChatHistory_ACU(isScopeCurrent);
    if (initResult.scopeChanged || !isScopeCurrent()) {
      return finishScopeChanged();
    }
    return {
      loaded: initResult.initialized,
      source: 'initialized',
      error: initResult.error,
      data: currentJsonTableData_ACU as TableDataObject_ACU | null,
    };
  }

  const mergeResult = await mergeAllIndependentTablesDetailed_ACU();
  if (mergeResult.scopeChanged || !isScopeCurrent()) {
    logDebug_ACU('[TableService] 合并加载等待期间聊天或隔离标识已切换，停止覆盖当前聊天运行时与初始化。');
    return finishScopeChanged();
  }
  const mergedData = mergeResult.data;

  if (mergedData) {
    const canonicalData = JSON.parse(JSON.stringify(mergedData)) as TableDataObject_ACU;
    _set_currentJsonTableData_ACU(canonicalData);
    logDebug_ACU('Database content successfully merged (tag-aware) and loaded into memory.');
    return { loaded: true, source: 'merged', data: canonicalData };
  }

  logDebug_ACU('No database found for current tag in chat history. Initializing a new one.');
  const initResult = await initializeJsonTableInChatHistory_ACU(isScopeCurrent);
  if (initResult.scopeChanged || !isScopeCurrent()) {
    return finishScopeChanged();
  }
  return {
    loaded: initResult.initialized,
    source: 'initialized',
    error: initResult.error,
    data: currentJsonTableData_ACU as TableDataObject_ACU | null,
  };
}
