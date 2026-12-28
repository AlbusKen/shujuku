// @vitest-environment node
/**
 * tests/integration/update-orchestrator-wasm-recovery.test.ts
 * 填表主流程（applyUnifiedGroupFillResponsesCore_ACU & executeCardUpdateCore_ACU）
 * 接入 SQLite wasm 越界恢复端到端测试（使用真实 SqlTableService + 真实 sql.js）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  initSqlJs: vi.fn(),
  currentJsonTableData: null as any,
  chatFileIdentifier: 'chat-alpha',
  isolationKey: 'iso-alpha',
  storageMode: 'sqlite' as 'sqlite' | 'native',
  wasStoppedByUser: false,
  chat: [
    { is_user: true, mes: '玩家进入铁匠铺' },
    { is_user: false, mes: '铁匠递给你一把新武器' },
  ] as any[],
  persistedData: null as any,
  persistCalls: [] as any[],
  mergeAll: vi.fn(),
  loadOrCreate: vi.fn(),
  checkIfFirstTimeInit: vi.fn(),
  ensureLegacyStorageMigrated: vi.fn(),
  persistTables: vi.fn(),
  ensureNoActiveProvisionalBridge: vi.fn(),
  callCustomOpenAI: vi.fn(),
  prepareAIInput: vi.fn(),
  publishNameMapper: vi.fn(() => true),
  publishEmptySchema: vi.fn(() => true),
  releaseNameMapper: vi.fn(() => true),
  createOwnerToken: vi.fn((label: string) => ({ id: Math.random(), label })),
  settings: {
    autoUpdateEnabled: true,
    apiMode: 'custom',
    apiConfig: { useMainApi: true, url: '', model: '' },
    tavernProfile: '',
    autoUpdateThreshold: 1,
    updateBatchSize: 2,
    skipUpdateFloors: 0,
    tableMaxRetries: 3,
    autoUpdateTokenThreshold: 0,
    tableFillMinResponseLength: 0,
    toastMuteEnabled: true,
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    tableApiPresetOverridesByName: {},
    storageMode: 'sqlite',
    tableUpdateLocks: {},
    specialIndexLocks: {},
    retainRecentLayers: 0,
  } as any,
}));

vi.mock('sql.js/dist/sql-wasm.js', () => ({
  default: (...args: any[]) => h.initSqlJs(...args),
}));

vi.mock('../../src/shared/abortable-delay', () => ({
  abortableDelay: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  hashUserInput_ACU: vi.fn((text: string) => (text ? 'mock-ddl-digest' : '')),
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  parseTableTemplateJson_ACU: vi.fn(() => JSON.parse(JSON.stringify(h.persistedData || createTableData([])))),
  stripSeedRowsFromTemplate_ACU: vi.fn((obj: any) => {
    const cloned = JSON.parse(JSON.stringify(obj));
    Object.keys(cloned || {}).filter(k => k.startsWith('sheet_')).forEach(k => {
      cloned[k].content = [cloned[k].content?.[0] || ['row_id']];
    });
    return cloned;
  }),
}));

vi.mock('../../src/shared/env', () => ({
  topLevelWindow_ACU: {},
}));

vi.mock('../../src/shared/ui-surface-registry', () => ({
  showUiSurfaceToast_ACU: vi.fn(),
  getUiSurface_ACU: vi.fn(() => null),
  registerUiSurface_ACU: vi.fn(),
  resetUiSurfaceRegistryForTests_ACU: vi.fn(),
}));

vi.mock('../../src/shared/table-data-update-signal', () => ({
  notifyTableDataUpdated_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  get settings_ACU() { return h.settings; },
  get currentJsonTableData_ACU() { return h.currentJsonTableData; },
  get currentChatFileIdentifier_ACU() { return h.chatFileIdentifier; },
  get isAutoUpdatingCard_ACU() { return false; },
  get wasStoppedByUser_ACU() { return h.wasStoppedByUser; },
  get coreApisAreReady_ACU() { return true; },
  get pendingFinalGenerationGreenlights_ACU() { return []; },
  independentTableStates_ACU: {},
  _set_isAutoUpdatingCard_ACU: vi.fn(),
  _set_wasStoppedByUser_ACU: vi.fn((v: boolean) => { h.wasStoppedByUser = v; }),
  _set_manualExtraHint_ACU: vi.fn(),
  _set_currentJsonTableData_ACU: vi.fn((v: any) => { h.currentJsonTableData = v; }),
  _set_independentTableStates_ACU: vi.fn(),
  abortAllActiveRequests_ACU: vi.fn(),
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));

vi.mock('../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.chat,
    saveChatToHostStrict_ACU: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: () => h.chat,
  clearTableDataAtFloors_ACU: vi.fn().mockResolvedValue(0),
  clearManualRefillIncrementalDataInRange_ACU: vi.fn().mockResolvedValue(0),
  clearManualRefillSheetDataInRange_ACU: vi.fn().mockResolvedValue(0),
  commitManualRefillSheetSnapshotInRangeAtomic_ACU: vi.fn().mockResolvedValue({ success: true, changed: true, clearedCount: 0, checkpointCount: 1, targetMessageIndex: 1 }),
  establishManualRefillTemplateRoot_ACU: vi.fn().mockResolvedValue({ success: true, changed: true, targetMessageIndex: 0 }),
  readManualRefillSession_ACU: vi.fn().mockReturnValue({ status: 'none' }),
  ensureManualCatchUpAnchorBeforeTarget_ACU: vi.fn().mockResolvedValue({ status: 'ready', checkpointMessageIndex: 0 }),
  ensureV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn().mockResolvedValue({ success: true, changed: false, skipped: true }),
  shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn(() => false),
}));

vi.mock('../../src/service/ai/prompt-builder', () => ({
  callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
  parseAndApplyTableEdits_ACU: vi.fn(() => ({ success: true, modifiedKeys: [] })),
  parseAndApplyTableEditsToData_ACU: vi.fn(() => ({ success: true, modifiedKeys: [] })),
  prepareAIInput_ACU: (...args: any[]) => h.prepareAIInput(...args),
  RetryableAiResponseError_ACU: class RetryableAiResponseError_ACU extends Error {
    readonly code = 'empty_or_invalid_api_response';
    constructor(message = 'API响应格式不正确或内容为空。') {
      super(message);
      this.name = 'RetryableAiResponseError';
    }
  },
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: vi.fn(),
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
}));

vi.mock('../../src/service/settings/settings-readers', () => ({
  getCurrentWorldbookConfig_ACU: vi.fn(() => ({ summaryVectorMirrorEnabled: false })),
}));

vi.mock('../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: vi.fn(() => false),
}));

vi.mock('../../src/service/fill-mode/recall-tag-health', () => ({
  notifyHybridAlgoRecallTagCompletenessAfterFill_ACU: vi.fn(),
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn().mockResolvedValue(undefined),
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/service/worldbook/read-context', () => ({
  createLorebookReadContext_ACU: vi.fn(() => ({ dispose: vi.fn() })),
}));

vi.mock('../../src/service/flight-mode/flight-mode-state', () => ({
  getCurrentFlightModeState_ACU: vi.fn(() => ({ enabled: false, hiddenRowIds: [], bigSummarySheetKey: '' })),
  stageFlightModeHiddenRowIds_ACU: vi.fn(() => null),
}));

vi.mock('../../src/service/flight-mode/flight-mode-hidden-rows', () => ({
  getHiddenChronicleRowIdsAfterBigSummaryInsert_ACU: vi.fn(() => null),
}));

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.storageMode,
  isSqliteMode: () => h.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-service', () => ({
  checkIfFirstTimeInit_ACU: (...args: any[]) => h.checkIfFirstTimeInit(...args),
  saveIndependentTableToChatHistory_ACU: vi.fn().mockResolvedValue({ saved: true, messageIndex: 1 }),
  ensureLegacyStorageMigratedBeforeWrite_ACU: (...args: any[]) => h.ensureLegacyStorageMigrated(...args),
  loadOrCreateJsonTableFromChatHistory_ACU: (...args: any[]) => h.loadOrCreate(...args),
  persistTablesToChatMessage_ACU: (...args: any[]) => h.persistTables(...args),
}));

vi.mock('../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: (...args: any[]) => h.ensureNoActiveProvisionalBridge(...args),
  recoverProvisionalBridgeSession_ACU: vi.fn().mockResolvedValue({ ok: true }),
  hasActiveProvisionalBridgeAnywhere_ACU: vi.fn(() => false),
  readActiveProvisionalBridge_ACU: vi.fn(() => null),
}));

vi.mock('../../src/service/runtime/helpers-data-merge', () => ({
  mergeAllIndependentTables_ACU: (...args: any[]) => h.mergeAll(...args),
  seedGreetingLocalDataFromTemplate_ACU: vi.fn().mockResolvedValue(false),
}));

vi.mock('../../src/service/runtime/helpers-table-lock', () => ({
  getTableLockIdentitiesForSheet_ACU: vi.fn(() => ({ hasAny: false, rowIds: new Set(), colNames: new Set() })),
  applySpecialIndexSequenceToSummaryTables_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/helpers-remaining', () => ({
  applySpecialIndexSequenceToSummaryTables_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/template-vars/name-mapper', () => ({
  createNameMapperOwnerToken_ACU: h.createOwnerToken,
  publishGlobalNameMapperForDDLs_ACU: h.publishNameMapper,
  publishGlobalNameMapperEmptySchema_ACU: h.publishEmptySchema,
  releaseGlobalNameMapperForOwner_ACU: h.releaseNameMapper,
  getGlobalNameMapperState_ACU: vi.fn(() => ({ status: 'bound', mapper: null })),
  translateSqlIdentifiers_ACU: vi.fn((sql: string) => sql),
}));

vi.mock('../../src/service/template/chat-scope', () => ({
  getEffectiveSeedRowsForSheet_ACU: vi.fn(() => []),
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  getGlobalTemplateSnapshotForCurrentProfile_ACU: vi.fn(() => ({
    templateObj: JSON.parse(JSON.stringify(h.persistedData || createTableData([]))),
  })),
  getChatSheetGuideDataForIsolationKey_ACU: vi.fn(() => null),
  buildGuidedBaseDataFromSheetGuide_ACU: vi.fn(() => null),
  resolveTemplateScope_ACU: vi.fn(() => null),
  filterSheetKeysByTemplateScope_ACU: (keys: string[], scope: any) => (scope ? keys.filter((k: string) => scope.sheetKeys.has(k)) : [...keys]),
  shouldUseInitialSeedRows_ACU: vi.fn(() => false),
  ensureStableRowIdsForSheetContent_ACU: vi.fn((content: any) => content),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn((source: any) => (source ? {
    templateObj: JSON.parse(JSON.stringify(source)),
    templateStr: JSON.stringify(source),
  } : null)),
  getSortedSheetKeys_ACU: (data: any) => (data ? Object.keys(data).filter((k: string) => k.startsWith('sheet_')).sort() : []),
}));

vi.mock('../../src/service/template/template-preset-service', () => ({
  getTemplatePreset_ACU: vi.fn(() => null),
}));

vi.mock('../../src/shared/json-helpers', () => ({
  safeJsonParse_ACU: vi.fn((str: string, fallback: any) => {
    try { return JSON.parse(str); } catch { return fallback; }
  }),
}));

vi.mock('../../src/service/vector/summary-vector-index-flush-queue', () => ({
  enqueueSummaryVectorIndexFlush_ACU: vi.fn().mockResolvedValue({ queued: false }),
}));

vi.mock('../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  ensureSummaryVectorMirrorAfterTableFill_ACU: vi.fn().mockResolvedValue({ attempted: false, skipped: true }),
  publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU: vi.fn().mockResolvedValue({ success: true }),
  rebuildCurrentSummaryVectorIndexNow_ACU: vi.fn().mockResolvedValue({ success: true }),
  snapshotSummaryVectorMirrorExcludingRowsNow_ACU: vi.fn().mockResolvedValue({ kind: 'none' }),
}));

vi.mock('../../src/service/vector/summary-vector-index-state-service', () => ({
  getAggregatedSummaryVectorIndexSnapshot_ACU: vi.fn(() => null),
}));

vi.mock('../../src/service/table/storage-frame-v2-persist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-persist')>();
  return {
    ...actual,
    assertWriteTargetNotBeforeReplayRoot_ACU: vi.fn(() => ({ allow: true })),
    hasAnyV2Checkpoint_ACU: vi.fn(() => true),
  };
});

vi.mock('../../src/service/table/storage-frame-v2-replay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-replay')>();
  return {
    ...actual,
    hasUnanchoredReplayArtifactsForChatV2_ACU: vi.fn(() => false),
    hasV2StateMutationsAfterMessageIndex_ACU: vi.fn(() => false),
  };
});

import { resetSqliteRuntimeCacheForTests_ACU } from '../../src/data/sqlite/sqlite-engine';
import {
  clearRuntimeOnlyPendingSheets_ACU,
  hasRuntimeOnlyPendingSheets_ACU,
  markRuntimeOnlyPendingSheets_ACU,
  registerRuntimeOnlyPendingFlusher_ACU,
} from '../../src/service/table/runtime-only-pending-state';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import {
  disposeStorageProvider,
  ensureStorageProviderReady_ACU,
  getActiveStorageProvider,
} from '../../src/service/table/table-storage-strategy';
import { runSqliteRuntimeMutationCommit_ACU } from '../../src/service/table/table-update-commit';
import { captureSqlTableApplyScope_ACU, SqlTableService } from '../../src/service/table/sql-table-service';
import {
  applyUnifiedGroupFillResponses_ACU,
  executeCardUpdateCore_ACU,
  processGroupedRuntimeChunk_ACU,
} from '../../src/service/table/update-orchestrator';

let realSqlJsPromise: Promise<any> | null = null;
async function getRealSqlJs() {
  if (!realSqlJsPromise) {
    realSqlJsPromise = vi.importActual<any>('sql.js/dist/sql-wasm.js').then((mod) => {
      const initFn = typeof mod === 'function' ? mod : mod.default;
      return initFn();
    });
  }
  return realSqlJsPromise;
}

async function createWrappedRealRuntime(hooks?: {
  onRun?: (sql: string, params?: any) => void;
  onExec?: (sql: string, params?: any) => void;
}) {
  const realSql = await getRealSqlJs();
  const Database = function (this: any, data?: Uint8Array) {
    const inner = data ? new realSql.Database(data) : new realSql.Database();
    return {
      run(sql: string, params?: any) {
        hooks?.onRun?.(sql, params);
        return inner.run(sql, params);
      },
      exec(sql: string, params?: any) {
        hooks?.onExec?.(sql, params);
        return inner.exec(sql, params);
      },
      getRowsModified() {
        return inner.getRowsModified();
      },
      export() {
        return inner.export();
      },
      close() {
        inner.close();
      },
    };
  } as any;
  return {
    Database,
    stackSave: realSql.stackSave,
    stackRestore: realSql.stackRestore,
  };
}

function createTableData(rows: string[][]) {
  return {
    mate: { type: 'acu' as const, version: 1 },
    sheet_items: {
      uid: 'items',
      name: '物品表',
      sourceData: {
        ddl: 'CREATE TABLE wupinbiao ( -- 物品表\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT NOT NULL -- 名称\n);',
      },
      content: [
        ['row_id', '名称'],
        ...rows,
      ],
      updateConfig: { groupId: 0 },
      exportConfig: {},
      orderNo: 0,
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function buildGroupFillResponse(sql: string, baseSnapshot: Record<string, any>, overrides?: Partial<any>) {
  const sqlApplyScope = captureSqlTableApplyScope_ACU({
    chat: h.chat,
    isolationKey: h.isolationKey,
    runtimeData: baseSnapshot as any,
    templateData: baseSnapshot as any,
  });
  return {
    job: {
      groupKey: 'group_0',
      groupId: 0,
      batchNumber: 1,
      targetSheetKeys: ['sheet_items'],
      messagesForContext: h.chat,
      saveTargetIndex: 1,
      updateMode: 'auto_standard',
      requestOptions: null,
      baseSnapshot,
      baseRevision: null,
      isImportMode: false,
      chatKey: h.chatFileIdentifier,
      isolationKey: h.isolationKey,
      sqlApplyScope,
      ...(overrides?.job || {}),
    },
    success: true,
    attempt: 1,
    aiResponse: `<tableEdit>\n<!--\n${sql}\n-->\n</tableEdit>`,
    tableEditText: sql,
    ...(overrides || {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.initSqlJs.mockReset();
  disposeStorageProvider();
  resetSqliteRuntimeCacheForTests_ACU();
  clearRuntimeOnlyPendingSheets_ACU();
  registerRuntimeOnlyPendingFlusher_ACU(null);
  h.currentJsonTableData = null;
  h.chatFileIdentifier = 'chat-alpha';
  h.isolationKey = 'iso-alpha';
  h.storageMode = 'sqlite';
  h.wasStoppedByUser = false;
  h.chat = [
    { is_user: true, mes: '玩家进入铁匠铺' },
    { is_user: false, mes: '铁匠递给你一把新武器' },
  ];
  h.persistedData = createTableData([['1', '初始铁剑']]);
  h.persistCalls = [];
  h.mergeAll.mockImplementation(async () => JSON.parse(JSON.stringify(h.persistedData)));
  h.loadOrCreate.mockImplementation(async () => ({
    loaded: true,
    source: 'merged',
    data: JSON.parse(JSON.stringify(h.persistedData)),
  }));
  h.checkIfFirstTimeInit.mockResolvedValue(false);
  h.ensureLegacyStorageMigrated.mockResolvedValue({ success: true, migrated: false });
  h.ensureNoActiveProvisionalBridge.mockResolvedValue({ ok: true, action: 'none' });
  h.persistTables.mockImplementation(async (input: any) => {
    h.persistCalls.push(JSON.parse(JSON.stringify(input)));
    h.persistedData = JSON.parse(JSON.stringify(input.tableData));
    return { saved: true, messageIndex: input.targetMessageIndex >= 0 ? input.targetMessageIndex : 1 };
  });
  h.prepareAIInput.mockResolvedValue({ tableDataText: '表格数据' });
  h.callCustomOpenAI.mockReset();
});

afterEach(() => {
  disposeStorageProvider();
  resetSqliteRuntimeCacheForTests_ACU();
  clearRuntimeOnlyPendingSheets_ACU();
});

describe('填表主流程 SQLite wasm 越界恢复集成测试（真实 SqlTableService）', () => {
  describe('路径 1：applyUnifiedGroupFillResponsesCore_ACU / processGroupedRuntimeChunk_ACU', () => {
    it('首次执行越界：重建后只重试一次并成功，只写入聊天一次且不重复写入行或日志', async () => {
      let crashOnInsert = false;
      let insertRunCount = 0;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('炎魔长剑')) {
            insertRunCount += 1;
            if (crashOnInsert) {
              throw new WebAssembly.RuntimeError('memory access out of bounds');
            }
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('炎魔长剑')) {
            insertRunCount += 1;
          }
        },
      });
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      const provider = await ensureStorageProviderReady_ACU();
      const baseSnapshot = provider.getCurrentData()!;
      crashOnInsert = true;

      const sql = "INSERT INTO wupinbiao (name) VALUES ('炎魔长剑');";
      const response = buildGroupFillResponse(sql, baseSnapshot);

      const result = await applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        sqlApplyScope: response.job.sqlApplyScope,
      });

      expect(result.success).toBe(true);
      expect(result.modifiedKeys).toEqual(['sheet_items']);
      expect(h.initSqlJs).toHaveBeenCalledTimes(2);
      expect(insertRunCount).toBe(2); // 首次崩溃 + 重建后重试一次
      expect(h.persistCalls).toHaveLength(1);
      const savedRows = h.persistCalls[0].tableData.sheet_items.content.slice(1);
      expect(savedRows.map((row: string[]) => row[1])).toEqual(['初始铁剑', '炎魔长剑']);
      expect(h.persistCalls[0].operations).toHaveLength(1);
      expect(h.persistCalls[0].operations[0]).toEqual({ kind: 'row_upsert', sheetKey: 'sheet_items', rowId: '2', cells: ['2', '炎魔长剑'] });
    });

    it('持续越界：只重试一次 SQL 并归 infrastructure，不再调用模型且零写入', async () => {
      let insertAttempts = 0;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('持续崩溃物品')) {
            insertAttempts += 1;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('持续崩溃物品')) {
            insertAttempts += 1;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt3 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2).mockResolvedValueOnce(rt3);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('持续崩溃物品');\n-->\n</tableEdit>");

      const chunkResult = await processGroupedRuntimeChunk_ACU(
        [{
          key: 'group_0',
          groupId: 0,
          indices: [1],
          batchSize: 1,
          sheetKeys: ['sheet_items'],
          requestOptions: null,
        }],
        'auto_standard',
        { abortController: new AbortController() },
      );

      expect(chunkResult.success).toBe(false);
      expect(chunkResult.aborted).not.toBe(true);
      expect(insertAttempts).toBe(2); // 首次 + 重建后仅重试一次
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1); // 绝不回灌、不再调用模型
      expect(h.persistCalls).toHaveLength(0);

      // 也直接校验 applyUnifiedGroupFillResponses_ACU 返回的 errorCategory === 'infrastructure'
      disposeStorageProvider();
      resetSqliteRuntimeCacheForTests_ACU();
      h.initSqlJs.mockReset();
      const rtA = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('直接持续崩溃')) throw new WebAssembly.RuntimeError('memory access out of bounds');
        },
      });
      const rtB = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('直接持续崩溃')) throw new WebAssembly.RuntimeError('memory access out of bounds');
        },
      });
      const rtC = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rtA).mockResolvedValueOnce(rtB).mockResolvedValueOnce(rtC);
      const provider2 = await ensureStorageProviderReady_ACU();
      const base2 = provider2.getCurrentData()!;
      const resp2 = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('直接持续崩溃');", base2);
      const directResult = await applyUnifiedGroupFillResponses_ACU([resp2], base2, {
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        sqlApplyScope: resp2.job.sqlApplyScope,
      });
      expect(directResult.success).toBe(false);
      expect(directResult.errorCategory).toBe('infrastructure');
      expect(h.persistCalls).toHaveLength(0);
    });

    it('重建期间切换聊天：中止恢复归 precondition，零写入且不污染新聊天内存数据', async () => {
      const rebuildDeferred = createDeferred<any>();
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('切聊旧物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockImplementationOnce(() => rebuildDeferred.promise);

      const provider = await ensureStorageProviderReady_ACU();
      const baseSnapshot = provider.getCurrentData()!;
      const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('切聊旧物品');", baseSnapshot);

      const applyPromise = applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
        signal: new AbortController().signal,
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: 'chat-alpha',
        isolationKey: 'iso-alpha',
        sqlApplyScope: response.job.sqlApplyScope,
      });

      // 等待进入 wasm 重建挂起态
      await vi.waitFor(() => expect(h.initSqlJs).toHaveBeenCalledTimes(2));

      // 模拟重建期间切换到新聊天 chat-beta，新聊天已设置自己的内存表格视图
      const newChatData = createTableData([['1', '新聊天专属物品']]);
      h.chatFileIdentifier = 'chat-beta';
      h.currentJsonTableData = JSON.parse(JSON.stringify(newChatData));

      rebuildDeferred.resolve(rt2);
      const result = await applyPromise;

      expect(result.success).toBe(false);
      expect(result.errorCategory).toBe('precondition');
      expect(h.persistCalls).toHaveLength(0);
      // 绝不用旧聊天的 baseSnapshot 覆盖新聊天的 currentJsonTableData_ACU
      expect(h.currentJsonTableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['新聊天专属物品']);
    });

    it('无法验证未落盘改动（Blocked）：归 precondition，零写入、不冷加载覆盖且不回灌模型', async () => {
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('未落盘阻断物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      const provider = await ensureStorageProviderReady_ACU();
      const baseSnapshot = JSON.parse(JSON.stringify(provider.getCurrentData()!));
      const loadOrCreateBefore = h.loadOrCreate.mock.calls.length;
      const mergeAllBefore = h.mergeAll.mock.calls.length;

      // 登记存在未落盘运行时改动，并制造外部未受控修改（指纹漂移）
      markRuntimeOnlyPendingSheets_ACU(
        { chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey },
        { all: false, sheetKeys: ['sheet_items'] },
      );
      const driftedData = createTableData([['1', '初始铁剑'], ['2', '未落盘的外部改动']]);
      h.currentJsonTableData = JSON.parse(JSON.stringify(driftedData));

      const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('未落盘阻断物品');", baseSnapshot);
      const result = await applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
        signal: new AbortController().signal,
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        sqlApplyScope: response.job.sqlApplyScope,
      });

      expect(result.success).toBe(false);
      expect(result.errorCategory).toBe('precondition');
      expect(result.error).toContain('未写入聊天');
      expect(h.persistCalls).toHaveLength(0);
      // 不冷加载覆盖
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
      // 不拿旧 baseSnapshot 覆盖未落盘的外部改动
      expect(h.currentJsonTableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始铁剑', '未落盘的外部改动']);
    });

    it('普通 SQL 错误：不触发运行时重建，保持 model 分类并回灌模型走原有重试', async () => {
      const rt1 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1);

      await ensureStorageProviderReady_ACU();
      // 第 1 次模型给出违反 NOT NULL 约束的 SQL（普通 SQL 错误），第 2 次修复成功
      h.callCustomOpenAI
        .mockResolvedValueOnce('<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES (NULL);\n-->\n</tableEdit>')
        .mockResolvedValueOnce("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('普通重试成功物品');\n-->\n</tableEdit>");

      const chunkResult = await processGroupedRuntimeChunk_ACU(
        [{
          key: 'group_0',
          groupId: 0,
          indices: [1],
          batchSize: 1,
          sheetKeys: ['sheet_items'],
          requestOptions: null,
        }],
        'auto_standard',
        { abortController: new AbortController() },
      );

      expect(chunkResult.success).toBe(true);
      expect(h.initSqlJs).toHaveBeenCalledTimes(1); // 未触发 wasm 运行时重建
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(2); // 走原有模型重试
      expect(h.persistCalls).toHaveLength(1);
      expect(h.persistCalls[0].tableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始铁剑', '普通重试成功物品']);
    });

    it('历史基底路径（useHistoricalBoundedSql）：首次越界使用 fallbackData: baseSnapshot 恢复，绝不混入当前聊天最新数据', async () => {
      // 当前聊天持久数据已是更新后的未来数据，绝不能被历史基底恢复路径读入
      h.persistedData = createTableData([['99', '未来楼层物品_不应混入']]);

      let crashHistoricalInsert = true;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashHistoricalInsert && sql.includes('历史楼层补填物品')) {
            crashHistoricalInsert = false;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      const historicalBase = createTableData([['1', '历史基底旧剑']]);
      const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('历史楼层补填物品');", historicalBase);
      const mergeAllBefore = h.mergeAll.mock.calls.length;

      const result = await applyUnifiedGroupFillResponses_ACU([response], historicalBase, {
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        sqlApplyScope: response.job.sqlApplyScope,
        useHistoricalBoundedSql: true,
      });

      expect(result.success).toBe(true);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore); // 独立实例用 fallbackData 恢复，不读 live 聊天
      expect(h.persistCalls).toHaveLength(1);
      const savedNames = h.persistCalls[0].tableData.sheet_items.content.slice(1).map((r: string[]) => r[1]);
      expect(savedNames).toEqual(['历史基底旧剑', '历史楼层补填物品']);
      expect(savedNames).not.toContain('未来楼层物品_不应混入');
    });

    it('await 之后取消（AbortController）：返回 aborted 且零写入', async () => {
      const rebuildDeferred = createDeferred<any>();
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('取消前物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockImplementationOnce(() => rebuildDeferred.promise);

      const provider = await ensureStorageProviderReady_ACU();
      const baseSnapshot = provider.getCurrentData()!;
      const abortController = new AbortController();
      const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('取消前物品');", baseSnapshot);

      const applyPromise = applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
        signal: abortController.signal,
        saveTargetIndex: 1,
        updateMode: 'auto_standard',
        isImportMode: false,
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        sqlApplyScope: response.job.sqlApplyScope,
      });

      await vi.waitFor(() => expect(h.initSqlJs).toHaveBeenCalledTimes(2));
      // 在重建完成后立刻取消，验证 await 之后写聊天前的有效性复核拦截写入
      abortController.abort();
      rebuildDeferred.resolve(rt2);

      const result = await applyPromise;
      expect(result.success).toBe(false);
      expect(result.aborted).toBe(true);
      expect(h.persistCalls).toHaveLength(0);
    });
  });

  describe('路径 2：executeCardUpdateCore_ACU', () => {
    it('首次执行越界：重建后只重试一次并成功，只写入聊天一次且不重复写入行', async () => {
      let crashOnInsert = false;
      let insertRunCount = 0;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡恢复长矛')) {
            insertRunCount += 1;
            if (crashOnInsert) {
              throw new WebAssembly.RuntimeError('memory access out of bounds');
            }
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡恢复长矛')) {
            insertRunCount += 1;
          }
        },
      });
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      await ensureStorageProviderReady_ACU();
      crashOnInsert = true;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡恢复长矛');\n-->\n</tableEdit>");

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(result.success).toBe(true);
      expect(result.modifiedKeys).toEqual(['sheet_items']);
      expect(h.initSqlJs).toHaveBeenCalledTimes(2);
      expect(insertRunCount).toBe(2);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.persistCalls).toHaveLength(1);
      const savedRows = h.persistCalls[0].tableData.sheet_items.content.slice(1);
      expect(savedRows.map((row: string[]) => row[1])).toEqual(['初始铁剑', '单卡恢复长矛']);
      expect(h.persistCalls[0].operations).toHaveLength(1);
    });

    it('持续越界（含 Aborted(...) 报错文本）：只重试一次并归 infrastructure（不误判为 aborted），不再调用模型且零写入', async () => {
      let insertAttempts = 0;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡持续崩溃')) {
            insertAttempts += 1;
            throw new WebAssembly.RuntimeError('Aborted(memory access out of bounds)');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡持续崩溃')) {
            insertAttempts += 1;
            throw new WebAssembly.RuntimeError('Aborted(memory access out of bounds)');
          }
        },
      });
      const rt3 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2).mockResolvedValueOnce(rt3);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡持续崩溃');\n-->\n</tableEdit>");

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(result.success).toBe(false);
      expect(result.aborted).not.toBe(true);
      expect(result.errorCategory).toBe('infrastructure');
      expect(insertAttempts).toBe(2);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.persistCalls).toHaveLength(0);
    });

    it('重建期间切换聊天：归 precondition，不再次调用模型且零写入', async () => {
      const rebuildDeferred = createDeferred<any>();
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡切聊物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockImplementationOnce(() => rebuildDeferred.promise);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡切聊物品');\n-->\n</tableEdit>");

      const runPromise = executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      await vi.waitFor(() => expect(h.initSqlJs).toHaveBeenCalledTimes(2));
      h.chatFileIdentifier = 'chat-gamma';
      rebuildDeferred.resolve(rt2);

      const result = await runPromise;
      expect(result.success).toBe(false);
      expect(result.errorCategory).toBe('precondition');
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.persistCalls).toHaveLength(0);
    });

    it('无法验证未落盘改动（Blocked）：归 precondition，不再调用模型，零写入且不冷加载覆盖', async () => {
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('单卡未落盘阻断')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      await ensureStorageProviderReady_ACU();
      const loadOrCreateBefore = h.loadOrCreate.mock.calls.length;
      const mergeAllBefore = h.mergeAll.mock.calls.length;

      markRuntimeOnlyPendingSheets_ACU(
        { chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey },
        { all: false, sheetKeys: ['sheet_items'] },
      );
      // 模拟在调用模型返回后、SQL 应用前发生外部未受控漂移
      h.callCustomOpenAI.mockImplementationOnce(async () => {
        h.currentJsonTableData = createTableData([['1', '初始铁剑'], ['2', '外部未落盘改动']]);
        return "<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡未落盘阻断');\n-->\n</tableEdit>";
      });

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(result.success).toBe(false);
      expect(result.errorCategory).toBe('precondition');
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.persistCalls).toHaveLength(0);
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
    });

    it('普通 SQL 错误：不触发重建，走原有 model 重试并成功', async () => {
      const rt1 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI
        .mockResolvedValueOnce('<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES (NULL);\n-->\n</tableEdit>')
        .mockResolvedValueOnce("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡普通重试成功');\n-->\n</tableEdit>");

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(result.success).toBe(true);
      expect(h.initSqlJs).toHaveBeenCalledTimes(1);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(2);
      expect(h.persistCalls).toHaveLength(1);
      expect(h.persistCalls[0].tableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始铁剑', '单卡普通重试成功']);
    });

    it('历史基底路径（historicalBoundedSql）：用 batchBaseSnapshot 作为 fallbackData 恢复且不混入当前聊天未来数据', async () => {
      h.persistedData = createTableData([['99', '未来楼层数据_不应混入']]);

      let crashHistoricalInsert = true;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashHistoricalInsert && sql.includes('单卡历史补填物品')) {
            crashHistoricalInsert = false;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      await ensureStorageProviderReady_ACU();
      const historicalBase = createTableData([['1', '历史楼层起点盾']]);
      const mergeAllBefore = h.mergeAll.mock.calls.length;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('单卡历史补填物品');\n-->\n</tableEdit>");

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
        {
          currentBatch: 1,
          totalBatches: 1,
          batchBaseSnapshot: historicalBase,
          historicalBoundedSql: true,
        },
      );

      expect(result.success).toBe(true);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
      expect(h.persistCalls).toHaveLength(1);
      const savedNames = h.persistCalls[0].tableData.sheet_items.content.slice(1).map((r: string[]) => r[1]);
      expect(savedNames).toEqual(['历史楼层起点盾', '单卡历史补填物品']);
      expect(savedNames).not.toContain('未来楼层数据_不应混入');
    });

    it('await 之后目标楼层被删除：assertTableFillRequestCurrent_ACU 拦截并零写入', async () => {
      const rebuildDeferred = createDeferred<any>();
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('目标变更物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockImplementationOnce(() => rebuildDeferred.promise);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('目标变更物品');\n-->\n</tableEdit>");

      const runPromise = executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      await vi.waitFor(() => expect(h.initSqlJs).toHaveBeenCalledTimes(2));
      // 重建期间目标 AI 楼层被删除，await 之后复核 assertTableFillRequestCurrent_ACU 拦截写入
      h.chat.pop();
      rebuildDeferred.resolve(rt2);

      const result = await runPromise;
      expect(result.success).toBe(false);
      expect(result.errorCategory).toBe('precondition');
      expect(result.diagnosticCode).toBe('table_fill_target_stale');
      expect(h.persistCalls).toHaveLength(0);
    });
  });

  describe('标识口径与方法缺失契约边界', () => {
    it('currentChatFileIdentifier_ACU 为空串时与 SqlTableService 同口径捕获，同聊越界重建不会误判切聊', async () => {
      h.chatFileIdentifier = '';
      let crashOnce = true;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashOnce && sql.includes('空标识同聊物品')) {
            crashOnce = false;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

      await ensureStorageProviderReady_ACU();
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('空标识同聊物品');\n-->\n</tableEdit>");

      const result = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(result.success).toBe(true);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      expect(h.persistCalls).toHaveLength(1);
      expect(h.persistCalls[0].tableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始铁剑', '空标识同聊物品']);
    });

    it('provider 缺少 applyEditsWithSystemRowIdsRecoverable_ACU 与 applyEditsWithSystemRowIds 两个方法时两条路径均报 infrastructure，不静默放行', async () => {
      const baseSnapshot = createTableData([['1', '初始铁剑']]);
      const brokenProvider = {
        mode: 'sqlite',
        isReady: () => true,
        getCurrentData: () => JSON.parse(JSON.stringify(baseSnapshot)),
      } as any;
      const active = vi.spyOn(storageStrategy, 'getActiveStorageProvider').mockReturnValue(brokenProvider);
      const ready = vi.spyOn(storageStrategy, 'isSqliteRuntimeReadyForCurrentChat_ACU').mockReturnValue(true);
      const spy = vi.spyOn(storageStrategy, 'ensureStorageProviderReady_ACU').mockResolvedValue(brokenProvider);
      try {
        const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('缺方法物品');", baseSnapshot);
        const unifiedResult = await applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
          saveTargetIndex: 1,
          updateMode: 'auto_standard',
          isImportMode: false,
          chatKey: h.chatFileIdentifier,
          isolationKey: h.isolationKey,
          sqlApplyScope: response.job.sqlApplyScope,
        });
        expect(unifiedResult.success).toBe(false);
        expect(unifiedResult.errorCategory).toBe('infrastructure');
        expect(h.persistCalls).toHaveLength(0);

        h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('缺方法单卡物品');\n-->\n</tableEdit>");
        const cardResult = await executeCardUpdateCore_ACU(
          h.chat,
          1,
          false,
          'auto_standard',
          false,
          ['sheet_items'],
          null,
          new AbortController(),
        );
        expect(cardResult.success).toBe(false);
        expect(cardResult.errorCategory).toBe('infrastructure');
        expect(h.persistCalls).toHaveLength(0);
      } finally {
        ready.mockRestore();
        active.mockRestore();
        spy.mockRestore();
      }
    });

    it('provider 仅提供同步 applyEditsWithSystemRowIds 时兼容回退原同步方法', async () => {
      const baseSnapshot = createTableData([['1', '初始铁剑']]);
      const updatedSnapshot = createTableData([['1', '初始铁剑'], ['2', '同步回退物品']]);
      const syncApply = vi.fn(() => ({
        success: true,
        modifiedKeys: ['sheet_items'],
        appliedEdits: 1,
        materializedSqlTexts: ["INSERT INTO wupinbiao (row_id, name) VALUES (2, '同步回退物品');"],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_items', rowId: '2', cells: ['2', '同步回退物品'] }],
        tableData: JSON.parse(JSON.stringify(updatedSnapshot)),
      }));
      const syncOnlyProvider = {
        mode: 'sqlite',
        isReady: () => true,
        getCurrentData: () => JSON.parse(JSON.stringify(baseSnapshot)),
        getCurrentDataStrict_ACU: () => structuredClone(baseSnapshot),
        applyEditsWithSystemRowIds: syncApply,
      } as any;
      const active = vi.spyOn(storageStrategy, 'getActiveStorageProvider').mockReturnValue(syncOnlyProvider);
      const ready = vi.spyOn(storageStrategy, 'isSqliteRuntimeReadyForCurrentChat_ACU').mockReturnValue(true);
      const spy = vi.spyOn(storageStrategy, 'ensureStorageProviderReady_ACU').mockResolvedValue(syncOnlyProvider);
      try {
        const response = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('同步回退物品');", baseSnapshot);
        const unifiedResult = await applyUnifiedGroupFillResponses_ACU([response], baseSnapshot, {
          saveTargetIndex: 1,
          updateMode: 'auto_standard',
          isImportMode: false,
          chatKey: h.chatFileIdentifier,
          isolationKey: h.isolationKey,
          sqlApplyScope: response.job.sqlApplyScope,
        });
        expect(unifiedResult.success).toBe(true);
        expect(syncApply).toHaveBeenCalledTimes(1);
        expect(h.persistCalls).toHaveLength(1);
      } finally {
        ready.mockRestore();
        active.mockRestore();
        spy.mockRestore();
      }
    });

    it('普通 live 路径不传 fallbackData，useHistoricalBoundedSql 与 chatView 路径传入 fallbackData: baseSnapshot 且 expectedChatKey/expectedIsolationKey 使用请求开始时的捕获值', async () => {
      const rt1 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1);
      const provider = await ensureStorageProviderReady_ACU();
      const baseSnapshot = provider.getCurrentData()!;

      const recoverableSpy = vi.spyOn(SqlTableService.prototype, 'applyEditsWithSystemRowIdsRecoverable_ACU');
      try {
        // 1. 普通 live 路径：不传 fallbackData
        const liveResp = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('live参数检查');", baseSnapshot);
        const liveRes = await applyUnifiedGroupFillResponses_ACU([liveResp], baseSnapshot, {
          saveTargetIndex: 1,
          updateMode: 'auto_standard',
          isImportMode: false,
          chatKey: 'chat-alpha',
          isolationKey: 'iso-alpha',
          sqlApplyScope: liveResp.job.sqlApplyScope,
        });
        expect(liveRes.success).toBe(true);
        const liveOpts = recoverableSpy.mock.calls[0]?.[3];
        expect(liveOpts).toEqual({
          expectedChatKey: 'chat-alpha',
          expectedIsolationKey: 'iso-alpha',
        });
        expect('fallbackData' in (liveOpts || {})).toBe(false);

        // 2. chatView 路径：传 fallbackData: baseSnapshot，且重建期间 chatView 失效时拦截、零写入
        recoverableSpy.mockClear();
        const chatViewSnapshot = createTableData([['1', 'swipe基底物品']]);
        let chatViewCurrent = true;
        const chatView = {
          chat: [
            { is_user: true, mes: 'swipe 上文' },
            { is_user: false, mes: 'swipe 候选回复' },
          ],
          assertCurrent() {
            if (!chatViewCurrent) throw new DOMException('swipe 视图已过期', 'AbortError');
          },
        };
        const rebuildDeferred = createDeferred<any>();
        let crashSwipe = true;
        const rtSwipe1 = await createWrappedRealRuntime({
          onRun: (sql) => {
            if (crashSwipe && sql.includes('swipe越界物品')) {
              crashSwipe = false;
              throw new WebAssembly.RuntimeError('memory access out of bounds');
            }
          },
        });
        const rtSwipe2 = await createWrappedRealRuntime();
        disposeStorageProvider();
        resetSqliteRuntimeCacheForTests_ACU();
        h.initSqlJs.mockReset()
          .mockResolvedValueOnce(rtSwipe1)
          .mockImplementationOnce(() => rebuildDeferred.promise);

        const swipeResp = buildGroupFillResponse("INSERT INTO wupinbiao (name) VALUES ('swipe越界物品');", chatViewSnapshot);
        const persistBefore = h.persistCalls.length;
        const swipePromise = applyUnifiedGroupFillResponses_ACU([swipeResp], chatViewSnapshot, {
          saveTargetIndex: 1,
          updateMode: 'auto_standard',
          isImportMode: false,
          chatKey: 'chat-alpha',
          isolationKey: 'iso-alpha',
          sqlApplyScope: swipeResp.job.sqlApplyScope,
          chatView,
        });

        await vi.waitFor(() => expect(h.initSqlJs).toHaveBeenCalledTimes(2));
        const swipeOpts = recoverableSpy.mock.calls[0]?.[3];
        expect(swipeOpts?.expectedChatKey).toBe('chat-alpha');
        expect(swipeOpts?.expectedIsolationKey).toBe('iso-alpha');
        expect(swipeOpts?.fallbackData).toBe(chatViewSnapshot);

        chatViewCurrent = false;
        rebuildDeferred.resolve(rtSwipe2);
        const swipeRes = await swipePromise;
        expect(swipeRes.success).toBe(false);
        expect(swipeRes.aborted).toBe(true);
        expect(h.persistCalls.length).toBe(persistBefore);
      } finally {
        recoverableSpy.mockRestore();
      }
    });
  });

  describe('未落盘改动 + 连续两次越界后的冷加载保护与后续恢复', () => {
    it('存在 skipChatSave 登记且写回尚未完成时，填表连续两次越界跳过冷加载、保留未落盘改动，且下一次操作可从健康快照恢复', async () => {
      let crashOnFill = false;
      let fillInsertAttempts = 0;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashOnFill && sql.includes('双越界填表物品')) {
            fillInsertAttempts += 1;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashOnFill && sql.includes('双越界填表物品')) {
            fillInsertAttempts += 1;
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt3 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockResolvedValueOnce(rt2)
        .mockResolvedValueOnce(rt3);

      await ensureStorageProviderReady_ACU();

      // 1. 外部 skipChatSave 写入并自动登记未落盘改动（聊天持久数据仍只有“初始铁剑”）
      const skipSaveResult = await runSqliteRuntimeMutationCommit_ACU({
        source: 'manual_crud',
        reason: 'external_skip_save_write',
        chatKey: h.chatFileIdentifier,
        isolationKey: h.isolationKey,
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
        targetMessageIndex: 1,
        targetSheetKeys: ['sheet_items'],
        skipChatSave: true,
        sql: "INSERT INTO wupinbiao (row_id, name) VALUES (2, '未落盘神剑')",
        mapValue: ({ mutationResult }) => mutationResult.changes,
      });
      expect(skipSaveResult.success).toBe(true);
      expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey })).toBe(true);
      expect(h.persistCalls).toHaveLength(0);

      // 2. 模拟提交前没有可落盘结果，保留登记，确保实际触发连续越界而非提前停止填表
      registerRuntimeOnlyPendingFlusher_ACU(async () => ({ flushed: false, sheetKeys: [] }));

      const loadOrCreateBefore = h.loadOrCreate.mock.calls.length;
      const mergeAllBefore = h.mergeAll.mock.calls.length;
      const providerBefore = getActiveStorageProvider();

      // 3. 触发填表主流程：第 1 次越界从健康快照重建成功，单次重试第 2 次再次越界
      crashOnFill = true;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('双越界填表物品');\n-->\n</tableEdit>");

      const fillResult = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(fillResult.success).toBe(false);
      expect(fillResult.aborted).not.toBe(true);
      expect(fillResult.errorCategory).toBe('infrastructure');
      expect(fillResult.error).toContain('存在未写入聊天的改动，已停止重新载入以免覆盖');
      expect(fillInsertAttempts).toBe(2);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1); // 不再调用模型
      expect(h.persistCalls).toHaveLength(0); // 聊天零写入
      // 未落盘改动与登记仍在，且没有调用冷加载
      expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey })).toBe(true);
      expect(h.currentJsonTableData.sheet_items.content.slice(1).map((r: string[]) => r[1])).toEqual(['初始铁剑', '未落盘神剑']);
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
      expect(getActiveStorageProvider()).toBe(providerBefore);
      expect(getActiveStorageProvider()?.hasPendingWasmCrashRecovery_ACU?.()).toBe(true);

      // 4. 下一次操作经 ensureStorageProviderReady_ACU 从健康快照恢复，未落盘改动仍在
      crashOnFill = false;
      const recoveredProvider = await ensureStorageProviderReady_ACU();
      expect(recoveredProvider).toBe(providerBefore);
      expect(recoveredProvider.isReady()).toBe(true);
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
      const queried = recoveredProvider.executeQuery('SELECT name FROM wupinbiao ORDER BY row_id');
      expect(queried.values.map(row => row[0])).toEqual(['初始铁剑', '未落盘神剑']);
    });

    it('聊天标识为空串（提交层传 current-chat）且存在未落盘登记时，连续两次越界同样跳过冷加载并可在后续操作恢复', async () => {
      h.chatFileIdentifier = '';
      let crashOnFill = false;
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashOnFill && sql.includes('空标识双越界物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (crashOnFill && sql.includes('空标识双越界物品')) {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
          }
        },
      });
      const rt3 = await createWrappedRealRuntime();
      h.initSqlJs
        .mockResolvedValueOnce(rt1)
        .mockResolvedValueOnce(rt2)
        .mockResolvedValueOnce(rt3);

      await ensureStorageProviderReady_ACU();

      const skipSaveResult = await runSqliteRuntimeMutationCommit_ACU({
        source: 'manual_crud',
        reason: 'external_skip_save_empty_chat',
        chatKey: 'current-chat',
        isolationKey: h.isolationKey,
        writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
        targetMessageIndex: 1,
        targetSheetKeys: ['sheet_items'],
        skipChatSave: true,
        sql: "INSERT INTO wupinbiao (row_id, name) VALUES (2, '空标识未落盘神剑')",
        mapValue: ({ mutationResult }) => mutationResult.changes,
      });
      expect(skipSaveResult.success).toBe(true);
      registerRuntimeOnlyPendingFlusher_ACU(async () => ({ flushed: false, sheetKeys: [] }));

      const loadOrCreateBefore = h.loadOrCreate.mock.calls.length;
      const mergeAllBefore = h.mergeAll.mock.calls.length;
      crashOnFill = true;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('空标识双越界物品');\n-->\n</tableEdit>");

      const fillResult = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );

      expect(fillResult.success).toBe(false);
      expect(fillResult.errorCategory).toBe('infrastructure');
      expect(fillResult.error).toContain('存在未写入聊天的改动，已停止重新载入以免覆盖');
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
      expect(h.mergeAll.mock.calls.length).toBe(mergeAllBefore);
      expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: '', isolationKey: h.isolationKey })).toBe(true);

      // 后续操作从健康快照恢复
      crashOnFill = false;
      const recoveredProvider = await ensureStorageProviderReady_ACU();
      const queried = recoveredProvider.executeQuery('SELECT name FROM wupinbiao ORDER BY row_id');
      expect(queried.values.map(row => row[0])).toEqual(['初始铁剑', '空标识未落盘神剑']);
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBefore);
    });

    it('无未落盘登记时持续越界仍触发原有重载，有未落盘登记且写回异常时停止填表，拒绝冷加载', async () => {
      // 1. 无未落盘登记 + 持续越界：现有重载行为不变（loadOrCreate 被重载触发一次）
      const rt1 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('无登记双越界')) throw new WebAssembly.RuntimeError('memory access out of bounds');
        },
      });
      const rt2 = await createWrappedRealRuntime({
        onRun: (sql) => {
          if (sql.includes('无登记双越界')) throw new WebAssembly.RuntimeError('memory access out of bounds');
        },
      });
      const rt3 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2).mockResolvedValueOnce(rt3);

      await ensureStorageProviderReady_ACU();
      const loadOrCreateBeforeNoPending = h.loadOrCreate.mock.calls.length;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('无登记双越界');\n-->\n</tableEdit>");
      const noPendingRes = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );
      expect(noPendingRes.success).toBe(false);
      expect(noPendingRes.errorCategory).toBe('infrastructure');
      expect(noPendingRes.error).not.toContain('已停止重新载入以免覆盖');
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBeforeNoPending + 1);

      // 2. 有未落盘登记，写回失败时不再使用旧聊天继续填表
      markRuntimeOnlyPendingSheets_ACU(
        { chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey },
        { all: false, sheetKeys: ['sheet_items'] },
      );
      registerRuntimeOnlyPendingFlusher_ACU(async () => {
        throw new Error('flush_failed_before_persist_error');
      });
      h.persistTables.mockResolvedValueOnce({ saved: false, error: 'host save failed' });
      const rt4 = await createWrappedRealRuntime();
      h.initSqlJs.mockResolvedValueOnce(rt4);
      const loadOrCreateBeforePersistFail = h.loadOrCreate.mock.calls.length;
      h.callCustomOpenAI.mockResolvedValue("<tableEdit>\n<!--\nINSERT INTO wupinbiao (name) VALUES ('持久化失败物品');\n-->\n</tableEdit>");

      const persistFailRes = await executeCardUpdateCore_ACU(
        h.chat,
        1,
        false,
        'auto_standard',
        false,
        ['sheet_items'],
        null,
        new AbortController(),
      );
      expect(persistFailRes.success).toBe(false);
      expect(persistFailRes.error).not.toContain('已停止重新载入以免覆盖');
      expect(persistFailRes.error).toContain('flush_failed_before_persist_error');
      expect(h.loadOrCreate.mock.calls.length).toBe(loadOrCreateBeforePersistFail);
      expect(h.persistTables).not.toHaveBeenCalled();
      expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: h.chatFileIdentifier, isolationKey: h.isolationKey })).toBe(true);
    });
  });
});
