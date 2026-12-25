/**
 * 步骤 3（I）：手动追平、手动重填、自动填表与对外接口的 V2 恢复收敛测试
 *
 * 重点覆盖：
 * 1. 手动追平：免确认自动修复并重载重规划（修复先于 AI 调用）、需确认/旧备份还原弹窗（确认与取消零写入）、
 *    修复后表集合或追平范围变化则停止不静默扩大、弹窗期间切聊天零写入、committed_postcondition_failed 如实提示已保存、
 *    修复后仍不通过只修一次、无计划说明表名/楼层/原因与导出备份。
 * 2. 手动重填：从旧备份还原保持自动重建，不弹窗。
 * 3. 自动填表：遇到需修复历史不弹窗、不改写历史（含不触发后台固化）。
 * 4. 对外接口 prepareV2Recovery / commitV2Recovery 签名与确认选项保持兼容。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'chat-main',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    settings: {
      storageMode: 'native',
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      skipUpdateFloors: 0,
      manualUpdateContextDepth: 5,
      manualUpdateBatchSize: 5,
      autoUpdateThreshold: 1,
      autoUpdateBatchSize: 5,
      autoUpdateEnabled: true,
      vectorMemoryEnabled: false,
      apiMode: 'custom',
      apiConfig: { useMainApi: false, url: 'http://localhost', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: 'prompt' }],
    } as Record<string, any>,
    tableTemplate: '',
  };
  const callOrder: string[] = [];
  const saveChatToHostStrict = vi.fn(async () => {
    callOrder.push('save_chat');
  });
  const callCustomOpenAI = vi.fn(async () => {
    callOrder.push('call_ai');
    return '<tableEdit>\ninsertRow(0, {"0": "新铁剑"})\n</tableEdit>';
  });
  const reloadStorageProvider = vi.fn(async () => {
    callOrder.push('reload_storage');
    return { ok: true, degraded: false };
  });
  const prepareV2Recovery = vi.fn();
  const commitPreparedV2Recovery = vi.fn();
  const validateCurrentChatTableRecovery = vi.fn(async () => ({ success: true } as any));
  const loadTableStateFromFramesV2Detailed = vi.fn();
  const persistTableMutationLogV2 = vi.fn(async () => ({ saved: true, messageIndex: 1 }));
  const ensureManualCatchUpAnchorBeforeTarget = vi.fn(async () => ({ status: 'ready', checkpointMessageIndex: 0 }));

  return {
    state,
    callOrder,
    saveChatToHostStrict,
    callCustomOpenAI,
    reloadStorageProvider,
    prepareV2Recovery,
    commitPreparedV2Recovery,
    validateCurrentChatTableRecovery,
    loadTableStateFromFramesV2Detailed,
    persistTableMutationLogV2,
    ensureManualCatchUpAnchorBeforeTarget,
  };
});

function makeSheet(name = '背包', rows: any[][] = [['row_id', '名称'], ['1', '铁剑']]) {
  return {
    uid: 'inv',
    name,
    content: rows,
    sourceData: {},
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: 0,
  };
}

function makeFullFrame(data: Record<string, any>, extra: Record<string, any> = {}) {
  return {
    schemaVersion: 2,
    version: 2,
    headRevision: 'rev-1',
    checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data },
    logEntries: [],
    ...extra,
  };
}

function makeCatchUpChat(frameAt0: any, extraTagData: Record<string, any> = {}) {
  return [
    {
      is_user: false,
      mes: 'AI 1',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: frameAt0,
          ...extraTagData,
        },
      },
    },
    {
      is_user: false,
      mes: 'AI 2',
    },
  ];
}

vi.mock('../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn(),
    logWarn_ACU: vi.fn(),
    logError_ACU: vi.fn(),
    parseTableTemplateJson_ACU: vi.fn(() => JSON.parse(h.state.tableTemplate || '{}')),
  };
});

vi.mock('../../src/service/runtime/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/state-manager')>();
  return {
    ...actual,
    get settings_ACU() { return h.state.settings; },
    get currentJsonTableData_ACU() { return h.state.currentJsonTableData; },
    _set_currentJsonTableData_ACU: vi.fn((next: any) => { h.state.currentJsonTableData = next; }),
    get currentChatFileIdentifier_ACU() { return h.state.chatKey; },
    getCurrentIsolationKey_ACU: () => h.state.isolationKey,
    get isAutoUpdatingCard_ACU() { return false; },
    _set_isAutoUpdatingCard_ACU: vi.fn(),
    get coreApisAreReady_ACU() { return true; },
    get TABLE_TEMPLATE_ACU() { return h.state.tableTemplate; },
    get allChatMessages_ACU() { return h.state.chat; },
    get isManualUpdatingCard_ACU() { return false; },
    _set_isManualUpdatingCard_ACU: vi.fn(),
    get wasStoppedByUser_ACU() { return false; },
    _set_wasStoppedByUser_ACU: vi.fn(),
    get lastUserMessageId_ACU() { return -1; },
    _set_lastUserMessageId_ACU: vi.fn(),
    get activeManualRefillAbortController_ACU() { return null; },
    _set_activeManualRefillAbortController_ACU: vi.fn(),
  };
});

vi.mock('../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    saveChatToHost_ACU: h.saveChatToHostStrict,
    saveChatToHostStrict_ACU: h.saveChatToHostStrict,
    getCurrentChatId_ACU: () => h.state.chatKey,
  };
});

vi.mock('../../src/service/chat/chat-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/chat/chat-service')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
    ensureManualCatchUpAnchorBeforeTarget_ACU: (...args: any[]) => h.ensureManualCatchUpAnchorBeforeTarget(...args),
    readManualRefillSession_ACU: vi.fn(() => ({ status: 'none' })),
    shouldRotateV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn(() => false),
    ensureV2BoundaryCheckpointForRetainedBuffer_ACU: vi.fn(async () => ({ rotated: false })),
  };
});

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.state.storageMode,
  isSqliteMode: () => h.state.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
  didSqliteFallbackAfterReload_ACU: () => false,
  getActiveStorageProvider: () => null,
}));

vi.mock('../../src/service/table/table-v2-recovery-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/table-v2-recovery-service')>();
  return {
    ...actual,
    prepareV2Recovery_ACU: (...args: any[]) => h.prepareV2Recovery(...args),
    commitPreparedV2Recovery_ACU: (...args: any[]) => h.commitPreparedV2Recovery(...args),
  };
});

vi.mock('../../src/service/table/storage-frame-v2-replay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-replay')>();
  return {
    ...actual,
    loadTableStateFromFramesV2Detailed_ACU: (...args: any[]) => h.loadTableStateFromFramesV2Detailed(...args),
    validateCurrentChatTableRecovery_ACU: (...args: any[]) => h.validateCurrentChatTableRecovery(...args),
  };
});

vi.mock('../../src/service/table/table-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/table-service')>();
  return {
    ...actual,
    ensureLegacyStorageMigratedBeforeWrite_ACU: vi.fn(async () => ({ success: true, migrated: false, identityPinned: false })),
  };
});

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: vi.fn(async () => ({ degraded: false })),
}));

vi.mock('../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
    prepareAIInput_ACU: vi.fn(async () => ({ messages: [{ role: 'user', content: 'test' }] })),
  };
});

vi.mock('../../src/service/ai/ai-service', () => ({
  callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
  callCustomOpenAIWithAbort_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
}));

vi.mock('../../src/service/table/table-update-commit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/table-update-commit')>();
  return {
    ...actual,
    runTableUpdateCommit_ACU: vi.fn(async (_opts: any, apply: any) => {
      const applied = await apply({
        transactionContext: { runCommit: async (fn: any) => fn(), baseRevision: 'rev-1', assertFresh: vi.fn() },
        workingData: JSON.parse(JSON.stringify(h.state.currentJsonTableData || {})),
      });
      return { success: true, saved: true, tableData: applied?.tableData || h.state.currentJsonTableData, value: applied?.value };
    }),
  };
});

vi.mock('../../src/service/table/storage-frame-v2-persist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/storage-frame-v2-persist')>();
  return {
    ...actual,
    persistTableMutationLogV2_ACU: (...args: any[]) => h.persistTableMutationLogV2(...args),
  };
});

vi.mock('../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  establishProvisionalBridge_ACU: vi.fn(),
  finalizeProvisionalBridge_ACU: vi.fn(),
  rollbackProvisionalBridge_ACU: vi.fn(),
  recoverProvisionalBridgeSession_ACU: vi.fn(),
  hasActiveProvisionalBridgeAnywhere_ACU: vi.fn(() => false),
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn(async () => ({ ok: true, action: 'none' })),
  readActiveProvisionalBridge_ACU: vi.fn(() => null),
  authorizeManualCatchUpBucketWrite_ACU: vi.fn(() => ({ ok: true })),
  validateProvisionalBridge_ACU: vi.fn(() => ({ valid: true })),
  assertBridgeScopeMatchesLiveChat_ACU: vi.fn(() => ({ ok: true })),
}));

vi.mock('../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  rebuildCurrentSummaryVectorIndexNow_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  ensureSummaryVectorMirrorAfterTableFill_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  snapshotSummaryVectorMirrorExcludingRowsNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
  publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
}));

vi.mock('../../src/service/table/table-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/table/table-history')>();
  return {
    ...actual,
    resolveTableHistoryStateFromChat_ACU: vi.fn(() => ({
      lastCompletedAiFloor: 1,
      latestDataAiFloor: 1,
      latestDataMessageIndex: 0,
      latestAiMessageIndex: 1,
    })),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  h.prepareV2Recovery.mockReset();
  h.commitPreparedV2Recovery.mockReset();
  h.loadTableStateFromFramesV2Detailed.mockReset();
  h.callOrder.length = 0;
  h.state.chatKey = 'chat-main';
  h.state.isolationKey = '';
  h.state.storageMode = 'native';
  const baseData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet() };
  h.state.tableTemplate = JSON.stringify(baseData);
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(baseData));
  h.state.chat = makeCatchUpChat(makeFullFrame(baseData));
  h.validateCurrentChatTableRecovery.mockResolvedValue({ success: true });
  h.loadTableStateFromFramesV2Detailed.mockResolvedValue({
    baseKind: 'full_checkpoint',
    data: JSON.parse(JSON.stringify(baseData)),
    compatibilityRepairs: [],
    requiresCheckpointConvergence: false,
  });
  h.prepareV2Recovery.mockResolvedValue({
    status: 'unrecoverable_no_base',
    isolationKey: '',
    requiresConfirmation: false,
    message: '无可用恢复计划。',
  });
  h.commitPreparedV2Recovery.mockImplementation(async (planId: string) => {
    h.callOrder.push('commit_recovery');
    return { status: 'committed', planId };
  });
});

describe('步骤 3（I）：手动追平就地修复与安全边界', () => {
  it('免确认计划：在任何 AI 调用前自动修复、重载并重新规划后继续追平', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.loadTableStateFromFramesV2Detailed
      .mockResolvedValueOnce({
        baseKind: 'compat_tolerant_replay',
        data: baseData,
        legacyToleranceDiagnosis: { strictError: 'duplicate_row_id', tolerances: ['legacy_duplicate_row_ids'], identityRemaps: [] },
      })
      .mockResolvedValue({
        baseKind: 'full_checkpoint',
        data: baseData,
        compatibilityRepairs: [],
        requiresCheckpointConvergence: false,
      });
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-auto-catchup',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可自动固化兼容过渡根。',
    });

    const confirmV2Recovery = vi.fn(async () => true);
    const refreshData = vi.fn(async () => ({ degraded: false }));
    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], refreshData, {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery,
    } as any);

    // 免确认：不弹窗，先提交修复并重载，再调用 AI
    expect(confirmV2Recovery).not.toHaveBeenCalled();
    expect(h.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(h.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-auto-catchup', {});
    expect(h.reloadStorageProvider).toHaveBeenCalled();
    expect(h.callOrder.indexOf('commit_recovery')).toBeGreaterThanOrEqual(0);
    if (h.callOrder.includes('call_ai')) {
      expect(h.callOrder.indexOf('commit_recovery')).toBeLessThan(h.callOrder.indexOf('call_ai'));
    }
    expect(result.outcome).not.toBe('blocked');
  });

  it('从旧备份还原（recoverable_from_recovery_backup）在手动追平时必须弹窗：取消零写入零 AI，确认后提交', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    // 零根空帧 + recoveryBackup
    h.state.chat = makeCatchUpChat(
      { schemaVersion: 2, version: 2, headRevision: 'empty', logEntries: [] },
      { recoveryBackup: { recoveryKind: 'manual_refill_cleanup', storageFrame: makeFullFrame(baseData) } },
    );
    const chatBefore = JSON.stringify(h.state.chat);
    h.prepareV2Recovery.mockResolvedValue({
      planId: 'plan-from-backup',
      status: 'recoverable_from_recovery_backup',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '检测到恢复备份，可重建修复根。',
    });

    // 1. 取消 → 零写入、零 AI
    const cancelCb = vi.fn(async () => false);
    const cancelled = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery: cancelCb,
    } as any);

    expect(cancelCb).toHaveBeenCalledTimes(1);
    expect(cancelled.success).toBe(false);
    expect(cancelled.outcome).toBe('blocked');
    expect(h.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

    // 2. 确认 → 提交修复（模拟修复后补回 full checkpoint）
    h.commitPreparedV2Recovery.mockImplementationOnce(async (planId: string) => {
      h.callOrder.push('commit_recovery');
      h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame = makeFullFrame(baseData);
      return { status: 'committed', planId };
    });
    const confirmCb = vi.fn(async () => true);
    const confirmed = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery: confirmCb,
    } as any);

    expect(confirmCb).toHaveBeenCalledTimes(1);
    expect(h.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-from-backup', {});
    expect(confirmed.outcome).not.toBe('blocked');
  });

  it('修复后重新规划若追平范围扩大或表集合变化，停止并请用户重新确认，不得静默扩大范围，零 AI 调用', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const { resolveTableHistoryStateFromChat_ACU } = await import('../../src/service/table/table-history');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(baseData) } },
      },
      { is_user: false, mes: 'AI 2' },
      { is_user: false, mes: 'AI 3' },
    ];
    // 修复前：已填到第 2 楼（只追平第 3 楼）；修复后：历史回退到第 1 楼（追平扩大到第 2~3 楼）
    vi.mocked(resolveTableHistoryStateFromChat_ACU)
      .mockReturnValueOnce({ lastCompletedAiFloor: 2, latestDataAiFloor: 2, latestDataMessageIndex: 1, latestAiMessageIndex: 2 } as any)
      .mockReturnValue({ lastCompletedAiFloor: 1, latestDataAiFloor: 1, latestDataMessageIndex: 0, latestAiMessageIndex: 2 } as any);

    h.loadTableStateFromFramesV2Detailed
      .mockResolvedValueOnce({
        baseKind: 'compat_tolerant_replay',
        data: baseData,
        legacyToleranceDiagnosis: { strictError: 'dup', tolerances: [], identityRemaps: [] },
      })
      .mockResolvedValue({
        baseKind: 'full_checkpoint',
        data: baseData,
        compatibilityRepairs: [],
        requiresCheckpointConvergence: false,
      });
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-scope-expand',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可自动修复。',
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    } as any);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.diagnosticCode).toBe('catch_up_runtime_changed_after_confirmation');
    expect(result.error).toContain('重新确认');
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('弹窗期间切换聊天或隔离标识时停止提交，不写入其他聊天，零 AI 调用', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.loadTableStateFromFramesV2Detailed.mockResolvedValueOnce({
      baseKind: 'compat_tolerant_replay',
      data: baseData,
      legacyToleranceDiagnosis: { strictError: 'remap', tolerances: [], identityRemaps: [{ fromKey: 'sheet_old', toKey: 'sheet_0', canonicalName: '背包', overriddenRows: 1, appendedRows: 0 }] },
    });
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-chat-switch',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: true,
      message: '含身份归并，需确认。',
    });

    const confirmV2Recovery = vi.fn(async () => {
      h.state.chatKey = 'chat-other';
      return true;
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery,
    } as any);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(h.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('committed_postcondition_failed 时停止追平且如实说明已保存（不说成未改动），零 AI 调用', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.loadTableStateFromFramesV2Detailed.mockResolvedValueOnce({
      baseKind: 'compat_tolerant_replay',
      data: baseData,
      legacyToleranceDiagnosis: { strictError: 'dup', tolerances: [], identityRemaps: [] },
    });
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-postcond',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可自动修复。',
    });
    h.commitPreparedV2Recovery.mockResolvedValueOnce({
      status: 'committed_postcondition_failed',
      planId: 'plan-postcond',
      error: 'SQLite 重载失败',
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    } as any);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.error).toContain('已保存');
    expect(result.error).not.toContain('未改动');
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('修复后仍不通过时最多只修一次，停止不循环且零 AI 调用', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.loadTableStateFromFramesV2Detailed.mockResolvedValue({
      baseKind: 'compat_tolerant_replay',
      data: baseData,
      legacyToleranceDiagnosis: { strictError: 'persistent_error', tolerances: [], identityRemaps: [] },
    });
    h.prepareV2Recovery.mockResolvedValue({
      planId: 'plan-loop-guard',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '可自动修复。',
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    } as any);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(h.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(h.commitPreparedV2Recovery).toHaveBeenCalledTimes(1);
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('无恢复计划且当前表格不可读时停止并给出表名、楼层、原因与导出备份提示，零写入零 AI 调用', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.loadTableStateFromFramesV2Detailed
      .mockResolvedValueOnce({
        baseKind: 'compat_tolerant_replay',
        data: baseData,
        legacyToleranceDiagnosis: { strictError: 'hard_corruption', tolerances: [], identityRemaps: [] },
      })
      .mockResolvedValueOnce(null);
    h.prepareV2Recovery.mockResolvedValueOnce({
      status: 'unrecoverable',
      isolationKey: '',
      sourceMessageIndex: 0,
      affectedSheetKeys: ['sheet_0'],
      requiresConfirmation: false,
      message: '检测到结构损坏，无法自动修复。',
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    } as any);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.error).toContain('背包');
    expect(result.error).toContain('#0');
    expect(result.error).toContain('无法自动修复');
    expect(result.error).toContain('导出原始数据帧备份');
    expect(result.error).not.toContain('诊断 V2 数据恢复');
    expect(h.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('复核项 2：追平入口首个 await（ensureStrictlyReplayableHistory）期间切换聊天时停止，不调用修复也不调用 AI', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    h.loadTableStateFromFramesV2Detailed.mockImplementationOnce(async () => {
      h.state.chatKey = 'chat-switched-during-precheck';
      return { baseKind: 'compat_tolerant_replay', data: h.state.currentJsonTableData, legacyToleranceDiagnosis: { strictError: 'dup', tolerances: [], identityRemaps: [] } };
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.error).toContain('已切换聊天');
    expect(result.error).toContain('原记录未改动');
    expect(h.prepareV2Recovery).not.toHaveBeenCalled();
    expect(h.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('复核项 2：追平修复提交后在 reload 期间切换聊天时如实说明原聊天修复已保存且不写入当前聊天', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    h.loadTableStateFromFramesV2Detailed.mockResolvedValueOnce({
      baseKind: 'compat_tolerant_replay',
      data: h.state.currentJsonTableData,
      legacyToleranceDiagnosis: { strictError: 'dup', tolerances: [], identityRemaps: [] },
    });
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-switch-after-commit',
      status: 'recoverable_compat_tolerant_replay',
      isolationKey: '',
      sourceMessageIndex: 0,
      requiresConfirmation: false,
      message: '可自动固化。',
    });
    h.commitPreparedV2Recovery.mockResolvedValueOnce({ status: 'committed', planId: 'plan-switch-after-commit' });
    h.reloadStorageProvider.mockImplementationOnce(async () => {
      h.state.chatKey = 'chat-switched-after-commit';
      return { ok: true, degraded: false };
    });

    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('blocked');
    expect(result.error).toContain('原聊天的历史修复已保存');
    expect(result.error).toContain('未写入当前聊天');
    expect(result.error).not.toContain('原记录未改动');
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });
});

describe('步骤 3（I）：手动重填与自动填表边界', () => {
  it('手动重填遇到从旧备份还原（recoverable_from_recovery_backup）保持自动重建、不弹窗', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    h.state.chat = makeCatchUpChat(
      { schemaVersion: 2, version: 2, headRevision: 'empty', logEntries: [] },
      { recoveryBackup: { recoveryKind: 'manual_refill_cleanup', storageFrame: makeFullFrame(baseData) } },
    );
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'plan-refill-backup',
      status: 'recoverable_from_recovery_backup',
      isolationKey: '',
      sourceMessageIndex: 0,
      requiresConfirmation: false,
      message: '可从恢复备份自动重建。',
    });
    h.commitPreparedV2Recovery.mockImplementationOnce(async (planId: string) => {
      h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame = makeFullFrame(baseData);
      return { status: 'committed', planId };
    });

    const processBatch = vi.fn(async () => ({ success: true }));
    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined));

    expect(h.prepareV2Recovery).toHaveBeenCalledTimes(1);
    expect(h.commitPreparedV2Recovery).toHaveBeenCalledWith('plan-refill-backup');
    expect(result).toMatchObject({ success: true });
  });

  it('自动填表遇到需修复历史时不弹窗、不改写历史（backgroundFixation=skip），直接停止并说明原因', async () => {
    const { processUpdatesBatch_ACU } = await import('../../src/service/table/update-orchestrator');
    const baseData = JSON.parse(JSON.stringify(h.state.currentJsonTableData));
    const chatBefore = JSON.stringify(h.state.chat);
    h.loadTableStateFromFramesV2Detailed.mockResolvedValueOnce({
      baseKind: 'compat_tolerant_replay',
      data: baseData,
      legacyToleranceDiagnosis: { strictError: 'dup_row_id', tolerances: ['legacy_duplicate_row_ids'], identityRemaps: [] },
    });

    const processBatch = vi.fn(async () => ({ success: true }));
    const result = await processUpdatesBatch_ACU([1], 'auto', { targetSheetKeys: ['sheet_0'] }, processBatch);

    expect(result.success).toBe(false);
    expect(result.error).toContain('仅可经兼容宽容回放读出');
    expect(result.error).not.toContain('诊断 V2 数据恢复');
    // 关键：自动填表调用回放时必须传 backgroundFixation: 'skip'，避免后台改写历史
    const replayCallOptions = h.loadTableStateFromFramesV2Detailed.mock.calls[0]?.[2];
    expect(replayCallOptions?.backgroundFixation).toBe('skip');
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.prepareV2Recovery).not.toHaveBeenCalled();
    expect(h.commitPreparedV2Recovery).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });
});

describe('步骤 3（I）：对外接口 prepareV2Recovery / commitV2Recovery 保持兼容', () => {
  it('createDataAdminApi 保持 prepareV2Recovery 与 commitV2Recovery 签名及确认选项透传', async () => {
    const { createDataAdminApi } = await import('../../src/presentation/bootstrap/api-groups/data-admin-api');
    const api = createDataAdminApi({} as any);
    h.prepareV2Recovery.mockResolvedValueOnce({
      planId: 'ext-plan-1',
      status: 'recoverable_orphan_data_replace',
      isolationKey: '',
      requiresConfirmation: true,
      message: 'ok',
    });

    const prepared = await api.prepareV2Recovery();
    expect(prepared).toMatchObject({ planId: 'ext-plan-1', status: 'recoverable_orphan_data_replace' });

    const invalid = await api.commitV2Recovery('', {});
    expect(invalid).toMatchObject({ success: false });

    const committed = await api.commitV2Recovery('ext-plan-1', {
      confirmOrphanDataReplace: true,
      confirmCompatTolerantFixation: false,
    });
    expect(committed).toEqual({ status: 'committed', planId: 'ext-plan-1' });
    expect(h.commitPreparedV2Recovery).toHaveBeenCalledWith('ext-plan-1', {
      confirmOrphanDataReplace: true,
      confirmCompatTolerantFixation: false,
    });
  });
});
