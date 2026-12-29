import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  chat: [] as any[],
  chatId: 'real-boundary-refill-chat',
  isolationKey: '',
  currentJsonTableData: null as any,
  isAutoUpdating: false,
  wasStopped: false,
  settings: {
    autoUpdateEnabled: true,
    apiMode: 'custom',
    apiConfig: { useMainApi: true, url: '', model: '' },
    tavernProfile: '',
    autoUpdateThreshold: 3,
    updateBatchSize: 2,
    skipUpdateFloors: 1,
    manualUpdateContextDepth: 0,
    manualUpdateBatchSize: 1,
    maxConcurrentGroups: 1,
    tableMaxRetries: 1,
    autoUpdateTokenThreshold: 0,
    tableFillMinResponseLength: 0,
    toastMuteEnabled: false,
    dataIsolationEnabled: false,
    dataIsolationCode: '',
    tableApiPresetOverridesByName: {},
  } as any,
  saveChatStrict: vi.fn(),
  loadAllChatMessages: vi.fn(),
  updateReadableLorebook: vi.fn(),
  callCustomOpenAI: vi.fn(),
  prepareAIInput: vi.fn(),
  parseAndApplyTableEditsToData: vi.fn(),
  clearManualRefillSheetDataInRange: vi.fn(),
  establishManualRefillTemplateRoot: vi.fn(),
  commitManualRefillSheetSnapshot: vi.fn(),
  persistTablesToChatMessage: vi.fn(),
  reloadStorageProvider: vi.fn(),
  snapshotSummaryVectorMirrorExcludingRowsNow: vi.fn(),
  publishSummaryVectorMirrorRowRemovalSnapshotNow: vi.fn(),
  rebuildCurrentSummaryVectorIndexNow: vi.fn(),
  setCurrentJsonTableDataImpl: null as null | ((v: any) => void),
}));

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
    isSummaryOrOutlineTable_ACU: vi.fn((name: any) => name === '纪要表'),
    parseTableTemplateJson_ACU: vi.fn(() => ({
      mate: { type: 'acu' },
      sheet_0: { uid: 'sheet_0', name: '纪要表', updateConfig: { groupId: 0 }, exportConfig: {}, sourceData: {}, orderNo: 0, content: [['row_id', '编码索引', '事件']] },
      sheet_1: { uid: 'sheet_1', name: '角色表', updateConfig: { groupId: 1 }, exportConfig: {}, sourceData: {}, orderNo: 1, content: [['row_id', '姓名']] },
    })),
  };
});

vi.mock('../../../src/shared/ui-surface-registry', () => ({
  showUiSurfaceToast_ACU: vi.fn(),
  getUiSurface_ACU: vi.fn(() => null),
  registerUiSurface_ACU: vi.fn(),
  resetUiSurfaceRegistryForTests_ACU: vi.fn(),
}));

vi.mock('../../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.settings; },
    get currentJsonTableData_ACU() { return h.currentJsonTableData; },
    get currentChatFileIdentifier_ACU() { return h.chatId; },
    get isAutoUpdatingCard_ACU() { return h.isAutoUpdating; },
    get wasStoppedByUser_ACU() { return h.wasStopped; },
    get coreApisAreReady_ACU() { return true; },
    get pendingFinalGenerationGreenlights_ACU() { return []; },
    _set_isAutoUpdatingCard_ACU: vi.fn((v: any) => { h.isAutoUpdating = v; }),
    _set_wasStoppedByUser_ACU: vi.fn((v: any) => { h.wasStopped = v; }),
    _set_manualExtraHint_ACU: vi.fn(),
    _set_currentJsonTableData_ACU: vi.fn((v: any) => {
      if (h.setCurrentJsonTableDataImpl) {
        h.setCurrentJsonTableDataImpl(v);
        return;
      }
      h.currentJsonTableData = v;
    }),
    getCurrentIsolationKey_ACU: vi.fn(() => h.isolationKey),
  };
});

vi.mock('../../../src/data/storage/chat-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: vi.fn(() => h.chatId),
  };
});

vi.mock('../../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: vi.fn(() => h.chat),
    saveChatToHostStrict_ACU: (...args: any[]) => h.saveChatStrict(...args),
    saveChatToHost_ACU: vi.fn().mockResolvedValue(undefined),
    saveChatToHostCoalesced_ACU: vi.fn().mockResolvedValue(undefined),
    openChatSaveCoalescing_ACU: vi.fn(),
    closeChatSaveCoalescing_ACU: vi.fn(),
    forceFlushChatSave_ACU: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../../../src/service/chat/chat-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/chat/chat-service')>();
  return {
    ...actual,
    getChatArray_ACU: vi.fn(() => h.chat),
    clearManualRefillSheetDataInRange_ACU: (...args: any[]) => h.clearManualRefillSheetDataInRange(...args),
    establishManualRefillTemplateRoot_ACU: (...args: any[]) => h.establishManualRefillTemplateRoot(...args),
    commitManualRefillSheetSnapshotInRangeAtomic_ACU: (...args: any[]) => h.commitManualRefillSheetSnapshot(...args),
    readManualRefillSession_ACU: vi.fn(() => ({ status: 'none' })),
    ensureV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn().mockResolvedValue({ success: true, changed: false, skipped: true }),
    shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn(() => false),
  };
});

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: (...args: any[]) => h.loadAllChatMessages(...args),
  updateReadableLorebookEntry_ACU: (...args: any[]) => h.updateReadableLorebook(...args),
}));

vi.mock('../../../src/service/ai/prompt-builder', () => ({
  callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
  prepareAIInput_ACU: (...args: any[]) => h.prepareAIInput(...args),
  parseAndApplyTableEdits_ACU: (...args: any[]) => h.parseAndApplyTableEditsToData(...args),
  parseAndApplyTableEditsToData_ACU: (...args: any[]) => h.parseAndApplyTableEditsToData(...args),
  RetryableAiResponseError_ACU: class RetryableAiResponseError_ACU extends Error {},
}));

vi.mock('../../../src/service/table/table-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/table-service')>();
  return {
    ...actual,
    checkIfFirstTimeInit_ACU: vi.fn().mockResolvedValue(false),
    ensureLegacyStorageMigratedBeforeWrite_ACU: vi.fn().mockResolvedValue({ success: true, migrated: false }),
    persistTablesToChatMessage_ACU: (...args: any[]) => h.persistTablesToChatMessage(...args),
    saveIndependentTableToChatHistory_ACU: vi.fn().mockResolvedValue({ saved: true }),
  };
});

vi.mock('../../../src/service/table/storage-mode', () => ({
  isSqliteMode: vi.fn(() => false),
  getCurrentStorageMode: vi.fn(() => 'native'),
}));

vi.mock('../../../src/service/table/table-storage-strategy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/table-storage-strategy')>();
  return {
    ...actual,
    reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
    ensureStorageProviderReady_ACU: vi.fn().mockResolvedValue({ mode: 'native', isReady: () => true }),
  };
});

vi.mock('../../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  rebuildCurrentSummaryVectorIndexNow_ACU: (...args: any[]) => h.rebuildCurrentSummaryVectorIndexNow(...args),
  ensureSummaryVectorMirrorAfterTableFill_ACU: vi.fn().mockResolvedValue({ attempted: false, skipped: true, reason: 'vector_data_present' }),
  snapshotSummaryVectorMirrorExcludingRowsNow_ACU: (...args: any[]) => h.snapshotSummaryVectorMirrorExcludingRowsNow(...args),
  publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU: (...args: any[]) => h.publishSummaryVectorMirrorRowRemovalSnapshotNow(...args),
}));

vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  scheduleSummaryVectorMirrorFlushAfterPersist_ACU: vi.fn(),
  enqueueSummaryVectorIndexFlush_ACU: vi.fn().mockResolvedValue({ queued: true, scopeKey: 'scope' }),
}));

vi.mock('../../../src/service/settings/settings-readers', () => ({
  getCurrentWorldbookConfig_ACU: vi.fn(() => ({ summaryVectorIndexModeEnabled: true, summaryVectorMirrorEnabled: true })),
}));

vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: vi.fn(() => true),
}));

vi.mock('../../../src/service/summary/merge-logic', () => ({
  checkAutoMergeTrigger_ACU: vi.fn(() => ({ shouldTrigger: false })),
  prepareAutoMergeBatches_ACU: vi.fn(),
  executeAutoMergeBatch_ACU: vi.fn(),
  finalizeAutoMerge_ACU: vi.fn(),
}));

import { buildCanonicalFullCheckpoint_ACU } from '../../../src/service/table/canonical-checkpoint-builder';
import { loadTableStateFromFramesV2Detailed_ACU } from '../../../src/service/table/storage-frame-v2-replay';
import { _resetTableWriteTransactionLocksForTest_ACU } from '../../../src/service/table/table-write-transaction';
import { orchestrateManualUpdate_ACU, processGroupedRuntimeChunk_ACU } from '../../../src/service/table/update-orchestrator';

function makeRealBoundaryChat(includePostFloor: boolean) {
  const sheet0 = {
    uid: 'sheet_0',
    name: '纪要表',
    updateConfig: { groupId: 0 },
    exportConfig: {},
    sourceData: {},
    orderNo: 0,
    content: [['row_id', '编码索引', '事件'], ['1', 'AM0001', '原事件1']],
  };
  const sheet1 = {
    uid: 'sheet_1',
    name: '角色表',
    updateConfig: { groupId: 1 },
    exportConfig: {},
    sourceData: {},
    orderNo: 1,
    content: [['row_id', '姓名'], ['1', '主角']],
  };
  const fullCheckpoint = buildCanonicalFullCheckpoint_ACU({
    createdAt: 1000,
    reason: 'manual',
    data: { mate: { type: 'acu' }, sheet_0: sheet0, sheet_1: sheet1 } as any,
    event: { filledSheetKeys: ['sheet_0', 'sheet_1'], changedSheetKeys: ['sheet_0', 'sheet_1'], groupKeys: [] },
    context: { messageIndex: 4, aiFloor: 3, isolationKey: '', reason: 'manual' },
  });
  if (!fullCheckpoint.checkpoint) {
    throw new Error(`构造正式 full checkpoint 失败：${fullCheckpoint.error}`);
  }
  const outOfRangeMirror = {
    version: 3,
    sourceTableKey: 'sheet_0',
    checkpoint: {
      kind: 'vector_full',
      createdAt: 1000,
      reason: 'initial',
      sourceTableKey: 'sheet_0',
      tableCheckpointFingerprint: 'fp-old',
      embedding: { endpointFingerprint: 'ep', model: 'm', dimension: 2, sourceTextVersion: 2 },
      rowCount: 1,
      vectorRevision: 'rev-keep',
      manifestRef: { manifestHash: 'm1', path: '/m1.json', byteLength: 10 },
      packRefs: [{ packHash: 'p1', path: '/p1.json', chunkCount: 1, byteLength: 10 }],
    },
    logEntries: [],
  };
  const floor0Before = {
    '': {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        logEntries: [{
          seq: 1, entryId: 'pre-0', createdAt: 1, source: 'auto_fill', targetMessageIndex: 0, aiFloor: 1,
          filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '1', cells: ['1', 'AM0001', '原0楼事件'] }],
        }],
      },
    },
  };
  const floor2Before = {
    '': {
      _acu_storage_version: 2,
      storageFrame: {
        version: 2,
        logEntries: [{
          seq: 1, entryId: 'pre-2', createdAt: 2, source: 'auto_fill', targetMessageIndex: 2, aiFloor: 2,
          filledSheetKeys: ['sheet_0'], changedSheetKeys: ['sheet_0'], groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', 'AM0002', '原2楼事件'] }],
        }],
      },
    },
  };
  const chat: any[] = [
    { is_user: false, mes: 'AI回复1', TavernDB_ACU_IsolatedData: JSON.parse(JSON.stringify(floor0Before)) },
    { is_user: true, mes: '用户2' },
    { is_user: false, mes: 'AI回复3', TavernDB_ACU_IsolatedData: JSON.parse(JSON.stringify(floor2Before)) },
    { is_user: true, mes: '用户4' },
    {
      is_user: false,
      mes: 'AI回复5（正式 full checkpoint 根）',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            checkpoint: fullCheckpoint.checkpoint,
            logEntries: [],
            summaryVectorIndexFrame: JSON.parse(JSON.stringify(outOfRangeMirror)),
          },
        },
      },
    },
  ];
  if (includePostFloor) {
    chat.push({ is_user: true, mes: '用户6' });
    chat.push({ is_user: false, mes: 'AI回复7（边界后楼层）' });
  }
  return {
    chat,
    floor0Before,
    floor2Before,
    outOfRangeMirror,
    initialRuntimeData: { mate: { type: 'acu' }, sheet_0: JSON.parse(JSON.stringify(sheet0)), sheet_1: JSON.parse(JSON.stringify(sheet1)) },
  };
}

describe('手动重填：普通批次提交失败不改写存档', () => {

  beforeEach(() => {
    vi.clearAllMocks();
    _resetTableWriteTransactionLocksForTest_ACU();
    h.chat.length = 0;
    h.chatId = 'real-boundary-refill-chat';
    h.isolationKey = '';
    h.isAutoUpdating = false;
    h.wasStopped = false;
    h.setCurrentJsonTableDataImpl = null;
    h.settings.skipUpdateFloors = 1;
    h.settings.manualUpdateContextDepth = 0;
    h.settings.manualUpdateBatchSize = 1;
    h.settings.maxConcurrentGroups = 1;
    h.saveChatStrict.mockReset().mockResolvedValue(undefined);
    h.loadAllChatMessages.mockReset().mockResolvedValue(undefined);
    h.updateReadableLorebook.mockReset().mockResolvedValue(undefined);
    h.prepareAIInput.mockReset().mockResolvedValue({ tableDataText: '模拟上下文' });
    h.callCustomOpenAI.mockReset().mockResolvedValue('<tableEdit>sheet_0</tableEdit>');
    const nextId = (content: any[][]) => String(Math.max(0, ...content.slice(1).map((r) => Number(r?.[0]) || 0)) + 1);
    h.parseAndApplyTableEditsToData.mockReset().mockImplementation((_resp: string, tableData: any) => {
      if (tableData?.sheet_0) {
        const id = nextId(tableData.sheet_0.content);
        tableData.sheet_0.content.push([id, `AM000${id}`, `重填新事件${id}`]);
        return { success: true, modifiedKeys: ['sheet_0'], appliedEdits: 1 };
      }
      return { success: false, modifiedKeys: [], appliedEdits: 0 };
    });
    h.clearManualRefillSheetDataInRange.mockReset().mockResolvedValue(0);
    h.establishManualRefillTemplateRoot.mockReset().mockResolvedValue({ success: true, changed: false, targetMessageIndex: -1 });
    h.commitManualRefillSheetSnapshot.mockReset().mockResolvedValue({ success: true, changed: true, clearedCount: 1, checkpointCount: 1, targetMessageIndex: 4 });
    h.persistTablesToChatMessage.mockReset().mockResolvedValue({ saved: true, messageIndex: 6 });
    h.reloadStorageProvider.mockReset().mockResolvedValue({ ok: true, degraded: false, source: 'merged' });
    h.snapshotSummaryVectorMirrorExcludingRowsNow.mockReset().mockResolvedValue({ kind: 'none' });
    h.publishSummaryVectorMirrorRowRemovalSnapshotNow.mockReset().mockResolvedValue({
      success: true, skipped: false, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [],
    });
    h.rebuildCurrentSummaryVectorIndexNow.mockReset().mockResolvedValue({
      success: true, skipped: false, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [],
    });
  });

  it.each(['成功', '模型失败', '提交失败', '并发写入'])('纪要重填延迟安装：范围内有向量索引帧，%s', async outcome => {
    const { chat, initialRuntimeData, outOfRangeMirror } = makeRealBoundaryChat(false);
    h.chat.push(...chat);
    h.currentJsonTableData = initialRuntimeData;
    h.settings.skipUpdateFloors = 0;
    h.settings.manualUpdateBatchSize = 3;
    const service = await vi.importActual<typeof import('../../../src/service/chat/chat-service')>('../../../src/service/chat/chat-service');
    h.clearManualRefillSheetDataInRange.mockImplementationOnce(service.clearManualRefillSheetDataInRange_ACU);
    h.snapshotSummaryVectorMirrorExcludingRowsNow.mockResolvedValueOnce({ kind: 'invalidate', sourceTableKey: 'sheet_0' });
    h.publishSummaryVectorMirrorRowRemovalSnapshotNow.mockImplementationOnce(async () => {
      delete h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame;
      return { success: true };
    });
    if (outcome === '模型失败') h.callCustomOpenAI.mockRejectedValue(new Error(outcome));
    if (outcome === '提交失败') h.persistTablesToChatMessage.mockResolvedValueOnce({ saved: false, error: outcome });
    if (outcome === '并发写入') {
      h.callCustomOpenAI.mockImplementationOnce(async () => {
        h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_1.content[1][1] = '外部修改';
        return '<tableEdit>sheet_0</tableEdit>';
      });
    }

    const result = await orchestrateManualUpdate_ACU(['sheet_0'], vi.fn(), vi.fn(), { clearBeforeUpdate: true });
    expect(h.callCustomOpenAI, result.error).toHaveBeenCalled();
    if (outcome === '成功') {
      expect(result.success, result.error).toBe(true);
      expect(h.persistTablesToChatMessage).toHaveBeenCalledWith(expect.objectContaining({ strictSave: true }));
      expect(h.publishSummaryVectorMirrorRowRemovalSnapshotNow).toHaveBeenCalledTimes(1);
      expect(h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toBeUndefined();
    } else {
      expect(result.success).toBe(false);
      expect(result.error).toContain(outcome === '并发写入' ? '范围内的表格已变化' : outcome);
      expect(h.publishSummaryVectorMirrorRowRemovalSnapshotNow).not.toHaveBeenCalled();
      expect(h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toEqual(outOfRangeMirror);
      if (outcome === '并发写入') {
        expect(h.persistTablesToChatMessage).not.toHaveBeenCalled();
        expect(h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_1.content[1][1]).toBe('外部修改');
      }
    }
  });

  it.each(['拒绝提交', '提交抛错'] as const)('%s：首个更正失败，后续批次不执行，零保存且磁盘不变', async failure => {
    const { chat, floor0Before, floor2Before, outOfRangeMirror, initialRuntimeData } = makeRealBoundaryChat(true);
    h.chat.push(...chat);
    h.currentJsonTableData = initialRuntimeData;
    const before = JSON.stringify(h.chat);
    const refs = [...h.chat];
    let disk = before;
    h.saveChatStrict.mockImplementation(async () => { disk = JSON.stringify(h.chat); });
    h.persistTablesToChatMessage.mockImplementationOnce(async () => {
      if (failure === '提交抛错') throw new Error(failure);
      return { saved: false, error: failure };
    });
    // 直接从重填的普通批次入口开始，排除范围预清理与恢复各自的保存。
    const result = await processGroupedRuntimeChunk_ACU([{
      key: 'refill', groupId: 0, indices: [0, 2, 4, 6], batchSize: 2,
      sheetKeys: ['sheet_0'], requestOptions: null,
    }], 'manual_independent', {
      buildManualRefillSession: bucket => ({
        version: 1, kind: 'manual_refill_session', status: 'in_progress', runId: 'refill',
        isolationKey: '', rangeIndices: [0, 2, 4, 6], targetSheetKeys: ['sheet_0'],
        batchSize: 2, templateFingerprint: 'fixture', createdAt: 1, updatedAt: 2,
        perSheetProgress: { sheet_0: { lastCommittedMessageIndex: bucket.saveTargetIndex, committedBatchCount: 1, updatedAt: 2 } },
      }),
    });
    expect(result).toMatchObject({ success: false, committedBucketCount: 0, failedGroups: ['refill'] });
    expect(result.error).toContain(failure);
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
    expect(h.persistTablesToChatMessage).toHaveBeenCalledTimes(1);
    expect(h.persistTablesToChatMessage).toHaveBeenCalledWith(expect.objectContaining({
      targetMessageIndex: 2, manualRefillSessionV1: expect.objectContaining({ runId: 'refill' }),
      operations: [
        expect.objectContaining({ kind: 'sheet_replace', sheetKey: 'sheet_0', sheet: expect.objectContaining({ content: initialRuntimeData.sheet_0.content }) }),
        expect.objectContaining({ kind: 'row_upsert', sheetKey: 'sheet_0' }),
      ],
    }));
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(disk).toBe(before);
    expect(JSON.stringify(h.chat)).toBe(before);
    refs.forEach((message, index) => expect(h.chat[index]).toBe(message));
    expect(h.chat[0].TavernDB_ACU_IsolatedData).toEqual(floor0Before);
    expect(h.chat[2].TavernDB_ACU_IsolatedData).toEqual(floor2Before);
    expect(h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toEqual(outOfRangeMirror);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(JSON.parse(disk), '', {
      maxMessageIndex: 4, updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    });
    expect(replayed?.data.sheet_0.content).toEqual(initialRuntimeData.sheet_0.content);
  });
  it('必改2：真实首批更正保存成功、运行时发布失败：聊天保留新数据、不写回旧数据、计入已提交、停止后续批次、重载运行时且文案如实', async () => {
    const { chat, initialRuntimeData } = makeRealBoundaryChat(true);
    h.chat.push(...chat);
    h.currentJsonTableData = initialRuntimeData;
    h.settings.skipUpdateFloors = 0;
    h.settings.manualUpdateBatchSize = 2;

    h.clearManualRefillSheetDataInRange.mockImplementationOnce(async () => {
      h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries = [];
      h.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries = [];
      return 2;
    });
    h.snapshotSummaryVectorMirrorExcludingRowsNow.mockResolvedValueOnce({ kind: 'invalidate', sourceTableKey: 'sheet_0' });
    h.publishSummaryVectorMirrorRowRemovalSnapshotNow.mockImplementationOnce(async () => {
      delete h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame;
      return { success: true, skipped: false, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] };
    });
    const real = await vi.importActual<typeof import('../../../src/service/table/table-service')>('../../../src/service/table/table-service');
    h.persistTablesToChatMessage.mockImplementationOnce(opts => real.persistTablesToChatMessage_ACU({ ...opts, strictSave: true }));
    const mockRefreshData = vi.fn().mockResolvedValue(undefined);
    let disk = '';
    h.saveChatStrict.mockImplementation(async () => { disk = JSON.stringify(h.chat); });
    h.setCurrentJsonTableDataImpl = (v: any) => {
      if (v?.sheet_0?.content?.some((row: any[]) => String(row?.[2] || '').startsWith('重填新事件'))) {
        throw new Error('runtime head publish boom');
      }
      h.currentJsonTableData = v;
    };

    const result = await orchestrateManualUpdate_ACU(
      ['sheet_0'],
      vi.fn().mockResolvedValue({ success: true }),
      mockRefreshData,
      { clearBeforeUpdate: true },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('数据已保存到聊天');
    // 首批更正已成功写入聊天（仅调用 1 次 saveChatStrict），绝不能走零提交恢复写回旧数据
    expect(h.saveChatStrict).toHaveBeenCalledTimes(1);
    // 首批更正已计入已提交，且停止后续边界后批次
    expect(result.committedBucketCount).toBeGreaterThan(0);
    expect(result.dataCommitted).toBe(true);
    expect(h.persistTablesToChatMessage).toHaveBeenCalledTimes(1);
    expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
    // 聊天中保留首批更正后的新数据（真实 replay 验证），范围外旧索引未写回，范围内旧清理未被还原
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(JSON.parse(disk), '', {
      maxMessageIndex: 4,
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data?.sheet_0?.content?.some((row: any[]) => String(row?.[2] || '').startsWith('重填新事件'))).toBe(true);
    expect(h.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries).toEqual([]);
    expect(h.chat[4].TavernDB_ACU_IsolatedData[''].storageFrame.summaryVectorIndexFrame).toBeUndefined();
    // 从聊天重新加载运行时
    expect(h.loadAllChatMessages).toHaveBeenCalled();
    expect(mockRefreshData).toHaveBeenCalled();
    // 文案如实说明数据已保存、运行时刷新失败，不得声称已恢复旧数据
    expect(result.error).toContain('运行时刷新失败');
    expect(result.error).not.toContain('已恢复清理前的');
  });
});
