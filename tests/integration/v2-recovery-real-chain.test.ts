/**
 * 步骤 3（I）复核项 2、3、4、6 真实链路集成测试
 *
 * 严格约束：
 * - 第 3、6 条与旧备份还原用例不 mock validateCurrentChatTableRecovery_ACU、
 *   prepareV2Recovery_ACU、commitPreparedV2Recovery_ACU 与回放函数，全部走真实引擎链路。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'chat-real-a',
    hostChatId: 'chat-real-a',
    isolationKey: '',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
    settings: {
      storageMode: 'native',
      dataIsolationEnabled: false,
      dataIsolationCode: '',
      skipUpdateFloors: 0,
      manualUpdateContextDepth: 5,
      manualUpdateBatchSize: 5,
      vectorMemoryEnabled: false,
      apiMode: 'custom',
      apiConfig: { useMainApi: false, url: 'http://localhost', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: 'prompt' }],
    } as Record<string, any>,
    chatTemplateScopeState: null as any,
    globalTemplateWritable: true,
    globalTemplateWriteError: '全局模板当前只读（配置读取未就绪）。',
  };
  const saveChatStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const callCustomOpenAI = vi.fn(async () => '<tableEdit>\ninsertRow(0, {"0": "钢剑"})\n</tableEdit>');
  return { state, saveChatStrict, reloadStorageProvider, callCustomOpenAI };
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

function makeFullFrame(data: Record<string, any>, reason = 'init', createdAt = 1) {
  return {
    version: 2,
    headRevision: `rev-${createdAt}`,
    checkpoint: { kind: 'full', createdAt, reason, data },
    logEntries: [],
  };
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
    _set_TABLE_TEMPLATE_ACU: vi.fn((next: string) => { h.state.tableTemplate = next; }),
    get allChatMessages_ACU() { return h.state.chat; },
  };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
    },
  };
});

vi.mock('../../src/data/gateways/chat-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    getChatArray_ACU: () => h.state.chat,
    saveChatToHost_ACU: h.saveChatStrict,
    saveChatToHostStrict_ACU: h.saveChatStrict,
    getCurrentChatId_ACU: () => h.state.chatKey,
  };
});

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.state.settings.storageMode,
  isSqliteMode: () => h.state.settings.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
  didSqliteFallbackAfterReload_ACU: () => false,
  getActiveStorageProvider: () => null,
}));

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

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    assertProfileTemplateWritable_ACU: vi.fn(() => {
      if (!h.state.globalTemplateWritable) {
        throw new Error(h.state.globalTemplateWriteError);
      }
    }),
    saveCurrentProfileTemplate_ACU: vi.fn(),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  h.state.chatKey = 'chat-real-a';
  h.state.hostChatId = 'chat-real-a';
  h.state.isolationKey = '';
  h.state.chatTemplateScopeState = null;
  h.state.globalTemplateWritable = true;
  const baseData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet() };
  h.state.tableTemplate = JSON.stringify(baseData);
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(baseData));
  h.state.chat = [
    {
      is_user: false,
      mes: 'AI 1',
      TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(baseData) } },
    },
    { is_user: false, mes: 'AI 2' },
  ];
  setActivePinia(createPinia());
});

describe('复核项 3（真实链路）：demoteTemplateOnlyRootToScopeOnly 空壳帧不被误判损坏', () => {
  it('空壳帧 { version: 2, logEntries: [] } + demoted_template_only_root：换模板验证直接通过，不弹旧备份还原', async () => {
    const { validateCurrentChatTableRecovery_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');

    const headerOnlyData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1,
              recoveryKind: 'demoted_template_only_root',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(headerOnlyData, 'template_only', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const chatBefore = JSON.stringify(h.state.chat);

    const validation = await validateCurrentChatTableRecovery_ACU();
    expect(validation).toEqual({ success: true });

    const guard = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    expect(guard).toEqual({ success: true, dataWasReset: false });
    expect(useDialogStore().active).toBeNull();
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('完整入口实测（自动填表）：真实 demoteTemplateOnlyRootToScopeOnly 后走自动填表可写入、重载保留且仅有一个完整存档点', async () => {
    const {
      demoteTemplateOnlyRootToScopeOnly_ACU,
      collectV2FullCheckpointIndices_ACU,
    } = await import('../../src/service/table/storage-frame-v2-persist');
    const { loadTableStateFromFramesV2Detailed_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const { processUpdatesBatch_ACU, executeCardUpdateCore_ACU } = await import('../../src/service/table/update-orchestrator');

    const headerOnlyData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称']]) };
    h.state.tableTemplate = JSON.stringify(headerOnlyData);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(headerOnlyData));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1（开场白）',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
      },
      { is_user: true, mes: '玩家行动' },
      { is_user: false, mes: 'AI 2（获得钢剑）' },
    ];

    // 1. 走真实 demoteTemplateOnlyRootToScopeOnly_ACU 降级生成空壳聊天
    const demoted = await demoteTemplateOnlyRootToScopeOnly_ACU({ isolationKey: '' });
    expect(demoted.ok).toBe(true);
    expect(demoted.demoted).toBe(true);
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame).toEqual({ version: 2, logEntries: [] });
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackup.recoveryKind).toBe('demoted_template_only_root');

    // 2. 走真实自动填表入口（仅模拟模型返回 insertRow）
    h.saveChatStrict.mockClear();
    const fillRes = await processUpdatesBatch_ACU(
      [2],
      'auto',
      { targetSheetKeys: ['sheet_0'] },
      (messagesToUse, saveTargetIndex, updateMode, isSilentMode, targetSheetKeys, requestOptions, progressContext, abortController) =>
        executeCardUpdateCore_ACU(
          messagesToUse,
          saveTargetIndex,
          false,
          updateMode,
          isSilentMode,
          targetSheetKeys,
          requestOptions,
          abortController ?? new AbortController(),
          progressContext,
        ),
    );
    expect(fillRes.success, `fillRes=${JSON.stringify(fillRes)}`).toBe(true);

    // 3. 刷新重载后数据仍在，且全聊天只有一个完整存档点
    const fullRoots = collectV2FullCheckpointIndices_ACU(h.state.chat, '');
    expect(fullRoots).toHaveLength(1);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data?.sheet_0?.content?.some((row: any[]) => row[1] === '钢剑')).toBe(true);
  });

  it('完整入口实测（手动追平）：真实 demoteTemplateOnlyRootToScopeOnly 后走手动追平可写入且不弹旧备份还原，重载后仅有一个完整存档点', async () => {
    const {
      demoteTemplateOnlyRootToScopeOnly_ACU,
      collectV2FullCheckpointIndices_ACU,
    } = await import('../../src/service/table/storage-frame-v2-persist');
    const { loadTableStateFromFramesV2Detailed_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');

    const headerOnlyData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称']]) };
    h.state.tableTemplate = JSON.stringify(headerOnlyData);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(headerOnlyData));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1（开场白）',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
      },
      { is_user: true, mes: '玩家行动' },
      { is_user: false, mes: 'AI 2（获得钢剑）' },
    ];

    const demoted = await demoteTemplateOnlyRootToScopeOnly_ACU({ isolationKey: '' });
    expect(demoted.ok).toBe(true);
    expect(demoted.demoted).toBe(true);

    const confirmV2Recovery = vi.fn(async () => true);
    const result = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery,
    });
    expect(confirmV2Recovery).not.toHaveBeenCalled();
    expect(result.success).toBe(true);

    const fullRoots = collectV2FullCheckpointIndices_ACU(h.state.chat, '');
    expect(fullRoots).toHaveLength(1);
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data?.sheet_0?.content?.some((row: any[]) => row[1] === '钢剑')).toBe(true);
  });

  it('非 demoted_template_only_root 空壳（手动重填清理遗留、带 headRevision、带日志、混有旧版数据）仍被拒绝建立隐式存档点', async () => {
    const {
      isDemotedTemplateOnlyEmptyShellChatV2_ACU,
      persistTableMutationLogV2_ACU,
    } = await import('../../src/service/table/storage-frame-v2-persist');
    const headerOnlyData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称']]) };
    const makeTx = () => ({
      transactionId: 'tx-neg-probe',
      chatKey: h.state.chatKey,
      isolationKey: '',
      source: 'group_fill',
      baseRevision: null,
      writeSet: [{ kind: 'all' }],
      runCommit: async (fn: any) => fn(),
      assertFresh: vi.fn(),
    } as any);

    const cases: Array<{ label: string; tagData: Record<string, any>; extraMsgFields?: Record<string, any> }> = [
      {
        label: '手动重填清理留下的空壳（非 demoted_template_only_root）',
        tagData: {
          _acu_storage_version: 2,
          storageFrame: { version: 2, logEntries: [] },
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
            sourceMessageIndex: 0,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
      },
      {
        label: '带 headRevision 的空壳帧',
        tagData: {
          _acu_storage_version: 2,
          storageFrame: { version: 2, headRevision: 'rev-leftover', logEntries: [] },
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'demoted_template_only_root',
            sourceMessageIndex: 0,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
      },
      {
        label: '带 logEntries 的帧',
        tagData: {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            logEntries: [{
              seq: 1,
              entryId: 'e-1',
              createdAt: 1,
              source: 'group_fill',
              targetMessageIndex: 0,
              aiFloor: 1,
              filledSheetKeys: ['sheet_0'],
              changedSheetKeys: ['sheet_0'],
              groupKeys: [],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '1', cells: ['1', '木剑'] }],
            }],
          },
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'demoted_template_only_root',
            sourceMessageIndex: 0,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
      },
      {
        label: '混有旧版 V1 顶层表格数据的空壳帧',
        tagData: {
          _acu_storage_version: 2,
          storageFrame: { version: 2, logEntries: [] },
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'demoted_template_only_root',
            sourceMessageIndex: 0,
            storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
          },
        },
        extraMsgFields: {
          TavernDB_ACU_IndependentData: { sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '旧版木剑']]) },
        },
      },
    ];

    for (const item of cases) {
      h.state.chat = [
        { is_user: false, mes: 'AI 1', ...(item.extraMsgFields || {}), TavernDB_ACU_IsolatedData: { '': item.tagData } },
        { is_user: false, mes: 'AI 2' },
      ];
      expect(isDemotedTemplateOnlyEmptyShellChatV2_ACU(h.state.chat, ''), item.label).toBe(false);
      const probe = await persistTableMutationLogV2_ACU({
        targetMessageIndex: 1,
        source: 'group_fill',
        afterData: headerOnlyData,
        operations: [],
        filledSheetKeys: ['sheet_0'],
        candidateChangedSheetKeys: ['sheet_0'],
        isolationKey: '',
        strictSave: true,
        assumeCommitLock: true,
        transactionContext: makeTx(),
      });
      expect(probe.saved, item.label).toBe(false);
      expect(probe.error, item.label).not.toContain('Please run V2 recovery diagnostics');
    }
  });

  it('真实链路：有实质无锚点内容且含旧恢复备份（recoverable_from_recovery_backup），取消零写入，确认后重建并通过真实复检', async () => {
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { validateCurrentChatTableRecovery_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');

    const backupData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-orphaned', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(backupData, 'init', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const chatBefore = JSON.stringify(h.state.chat);
    const dialog = useDialogStore();

    // 取消：零写入，chat 与 save 次数完全不变
    const cancelTask = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
    dialog.cancelActive();
    await expect(cancelTask).resolves.toEqual({ success: false, dataWasReset: false });
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

    // 确认：走真实 commitPreparedV2Recovery_ACU 写入，并通过真实 validateCurrentChatTableRecovery_ACU 复检
    const confirmTask = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
    dialog.submitActive('restore_backup');
    await expect(confirmTask).resolves.toEqual({ success: true, dataWasReset: false });
    expect(h.saveChatStrict).toHaveBeenCalledTimes(1);
    await expect(validateCurrentChatTableRecovery_ACU()).resolves.toEqual({ success: true });
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
  });
});

describe('复核项 6（真实链路）：多完整存档点未受阻时不改写历史', () => {
  it('双健康 full checkpoint（#0、#2）：真实换模板路径（validate + commitCurrentFloorTemplateChanges）不拒绝、不改写原双根', async () => {
    const { validateCurrentChatTableRecovery_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const { commitCurrentFloorTemplateChanges_ACU } = await import('../../src/service/table/storage-frame-v2-persist');
    const dataV1 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataV2 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑'], ['2', '盾牌']]) };
    const newSheet = makeSheet('任务表', [['row_id', '任务名']]);
    newSheet.uid = 'quest';
    newSheet.orderNo = 1;

    h.state.chat = [
      { is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(dataV1, 'init', 1) } } },
      { is_user: false, mes: 'AI 2' },
      { is_user: false, mes: 'AI 3', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(dataV2, 'compaction', 2) } } },
      { is_user: false, mes: 'AI 4' },
    ];

    // 1. validateCurrentChatTableRecovery_ACU 对健康双根放行，不触发收敛改写
    await expect(validateCurrentChatTableRecovery_ACU()).resolves.toEqual({ success: true });

    // 2. 真实 commitCurrentFloorTemplateChanges_ACU 在末楼引入新表成功且保留原有双根
    const commitRes = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_quest', sheetData: newSheet }],
      deletedSheetKeys: [],
      guideData: { mate: { type: 'chatSheets', version: 1 }, sheet_0: dataV2.sheet_0, sheet_quest: newSheet },
      syncTemplateScope: false,
      source: 'test_multi_root',
      reason: 'test_multi_root',
    });
    expect(commitRes.saved).toBe(true);
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
    expect(h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
  });

  it('双健康 full checkpoint（#0、#2）：追平目标在末根之后（#3 > #2）时不改写历史', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataV1 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataV2 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑'], ['2', '盾牌']]) };
    const frame2 = makeFullFrame(dataV2, 'compaction', 2) as any;
    frame2.checkpoint.scheduleSummary = { sheet_0: { lastFilledAiFloor: 3 } };

    h.state.currentJsonTableData = JSON.parse(JSON.stringify(dataV2));
    h.state.chat = [
      { is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(dataV1, 'init', 1) } } },
      { is_user: false, mes: 'AI 2' },
      { is_user: false, mes: 'AI 3', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame2 } } },
      { is_user: false, mes: 'AI 4' },
    ];
    const frame0Before = JSON.stringify(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame);

    await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });

    // 目标在末根 #2 之后（仅追平 #3），未触发多余根降级，#0 full checkpoint 原样保留
    expect(JSON.stringify(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame)).toBe(frame0Before);
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
    expect(h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
  });

  it('双健康 full checkpoint（#0、#2）：追平目标早于末根（#1 < #2）时受阻并就地收敛为单根', async () => {
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataV1 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataV2 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑'], ['2', '盾牌']]) };
    const frame0 = makeFullFrame(dataV1, 'init', 1) as any;
    frame0.checkpoint.scheduleSummary = { sheet_0: { lastFilledAiFloor: 1 } };
    const frame2 = makeFullFrame(dataV2, 'compaction', 2) as any;
    frame2.checkpoint.scheduleSummary = { sheet_0: { lastFilledAiFloor: 1 } };

    h.state.currentJsonTableData = JSON.parse(JSON.stringify(dataV2));
    h.state.chat = [
      { is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame0 } } },
      { is_user: false, mes: 'AI 2' },
      { is_user: false, mes: 'AI 3', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: frame2 } } },
      { is_user: false, mes: 'AI 4' },
    ];

    await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });

    // 目标 #1 早于末根 #2：触发了冗余多根收敛，#0 降级（无 checkpoint），仅保留 #2 唯一 full checkpoint
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint).toBeUndefined();
    expect(h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
  });
});

describe('复核项 2（真实链路）：diagnoseV2Recovery 入口捕获 chatKey，复用同数组引用切换聊天时拒绝提交', () => {
  it('diagnoseV2Recovery_ACU 内部 await 期间同一数组对象原地切换 chatKey 后，commit 拒绝提交且零保存', async () => {
    const replayMod = await import('../../src/service/table/storage-frame-v2-replay');
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');

    const dataV1 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataV2 = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑'], ['2', '盾牌']]) };
    // 双 full checkpoint 路径内部有 await loadTableStateFromFramesV2Detailed_ACU
    h.state.chat = [
      { is_user: false, mes: 'AI 1', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(dataV1, 'init', 1) } } },
      { is_user: false, mes: 'AI 2', TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2, storageFrame: makeFullFrame(dataV2, 'compaction', 2) } } },
    ];
    const origLoad = replayMod.loadTableStateFromFramesV2Detailed_ACU;
    let switchedDuringAwait = false;
    const spy = vi.spyOn(replayMod, 'loadTableStateFromFramesV2Detailed_ACU').mockImplementation(async (...args: any[]) => {
      const res = await (origLoad as any)(...args);
      if (!switchedDuringAwait) {
        switchedDuringAwait = true;
        // 模拟酒馆复用同一数组引用，但当前聊天标识已经切换为 chat-real-b
        h.state.chatKey = 'chat-real-b';
      }
      return res;
    });
    try {
      const summary = await prepareV2Recovery_ACU();
      expect(summary.planId).toBeTruthy();
      const commitRes = await commitPreparedV2Recovery_ACU(summary.planId!);
      expect(commitRes.status).toBe('commit_failed_rolled_back');
      expect(commitRes.error).toContain('作用域已变化');
      expect(commitRes.error).not.toContain('请重新诊断');
      expect(h.saveChatStrict).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('复核项 4：全局预设切换共用判断与可写性前置门禁', () => {
  it('doesGlobalTemplateSwitchAffectCurrentChat_ACU 准确区分 preset_link / chat_override / 空聊天 / 跟随全局', async () => {
    const mod = await import('../../src/service/template/template-preset-service') as any;
    const chatScope = await import('../../src/service/template/chat-scope');
    expect(typeof mod.doesGlobalTemplateSwitchAffectCurrentChat_ACU).toBe('function');
    expect(typeof mod.canWriteCurrentProfileTemplate_ACU).toBe('function');

    // 1. 跟随全局 + 非空聊天 -> true
    expect(mod.doesGlobalTemplateSwitchAffectCurrentChat_ACU(h.state.chat)).toBe(true);

    // 2. 空聊天 -> false
    expect(mod.doesGlobalTemplateSwitchAffectCurrentChat_ACU([])).toBe(false);

    // 3. chat_override -> false
    chatScope.setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: 'P1',
      templateStr: h.state.tableTemplate,
      isolationKey: '',
    }, { chat: h.state.chat, isolationKey: '' });
    expect(mod.doesGlobalTemplateSwitchAffectCurrentChat_ACU(h.state.chat)).toBe(false);

    // 4. preset_link -> false
    chatScope.setCurrentChatTemplateScopeState_ACU({
      mode: 'preset_link',
      presetName: 'P1',
      isolationKey: '',
    }, { chat: h.state.chat, isolationKey: '' });
    expect(mod.doesGlobalTemplateSwitchAffectCurrentChat_ACU(h.state.chat)).toBe(false);

    // 5. 全局模板不可写检查
    h.state.globalTemplateWritable = false;
    expect(mod.canWriteCurrentProfileTemplate_ACU()).toMatchObject({
      writable: false,
      error: h.state.globalTemplateWriteError,
    });
    h.state.globalTemplateWritable = true;
    expect(mod.canWriteCurrentProfileTemplate_ACU()).toEqual({ writable: true });
  });
});

describe('复核项 1（真实链路）：从旧备份还原的筛选、冲突阻断、备份保留与增量重填防复活', () => {
  it('空表头备份（#0）与含 2 行数据备份（#1）并存：排除空备份，还原 #1 的 2 行数据并保留原 recoveryBackup', async () => {
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const headerOnlyData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称']]) };
    const realData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑'], ['2', '玄铁盾']]),
    };
    const originalBackup1 = {
      version: 1,
      createdAt: 1700000002000,
      recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
      sourceMessageIndex: 1,
      storageFrame: makeFullFrame(realData, 'init', 2),
    };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(headerOnlyData, 'init', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-1', logEntries: [] },
            recoveryBackup: JSON.parse(JSON.stringify(originalBackup1)),
          },
        },
      },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.status).toBe('recoverable_from_recovery_backup');
    expect(summary.requiresConfirmation).toBe(false);
    expect(summary.sourceMessageIndex).toBe(1);
    expect(summary.planId).toBeTruthy();

    const commitRes = await commitPreparedV2Recovery_ACU(summary.planId!);
    expect(commitRes.status).toBe('committed');
    const restoredTag1 = h.state.chat[1].TavernDB_ACU_IsolatedData[''];
    expect(restoredTag1.storageFrame.checkpoint.kind).toBe('full');
    expect(restoredTag1.storageFrame.checkpoint.data.sheet_0.content).toEqual([
      ['row_id', '名称'],
      ['1', '龙牙剑'],
      ['2', '玄铁盾'],
    ]);
    // 关键：原 recoveryBackup 必须完整保留，不能被空壳帧覆盖
    expect(restoredTag1.recoveryBackup).toEqual(originalBackup1);
  });

  it('只有降级备份（demoted_template_only_root）时不生成还原计划，且普通手动填表成功、仅建唯一 init 存档点、不复活旧模板表', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const { collectV2FullCheckpointIndices_ACU } = await import('../../src/service/table/storage-frame-v2-persist');
    const { loadTableStateFromFramesV2Detailed_ACU } = await import('../../src/service/table/storage-frame-v2-replay');
    const {
      orchestrateManualUpdate_ACU,
      processUpdatesBatch_ACU,
      executeCardUpdateCore_ACU,
    } = await import('../../src/service/table/update-orchestrator');
    const deprecatedTemplateData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_old_deprecated: makeSheet('已废弃旧表', [['row_id', '名称'], ['1', '示例行']]),
    };
    const currentTemplateData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_0: makeSheet('新背包', [['row_id', '名称']]),
    };
    h.state.tableTemplate = JSON.stringify(currentTemplateData);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(currentTemplateData));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'demoted_template_only_root',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(deprecatedTemplateData, 'template_only', 1),
            },
          },
        },
      },
      { is_user: true, mes: '玩家行动' },
      { is_user: false, mes: 'AI 2（获得钢剑）' },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.planId).toBeUndefined();
    expect(summary.status).not.toBe('recoverable_from_recovery_backup');

    // 普通手动填表（clearBeforeUpdate: false）走完整真实入口：成功、建立唯一 init 存档点、重载保留新数据、不复活废弃旧表
    const realProcessBatch = (indices: number[], mode: string, options: any) => processUpdatesBatch_ACU(
      indices,
      mode,
      options,
      (messagesToUse, saveTargetIndex, updateMode, isSilentMode, targetSheetKeys, requestOptions, progressContext, abortController) =>
        executeCardUpdateCore_ACU(
          messagesToUse,
          saveTargetIndex,
          false,
          updateMode,
          isSilentMode,
          targetSheetKeys,
          requestOptions,
          abortController ?? new AbortController(),
          progressContext,
        ),
    );
    const manualRes = await orchestrateManualUpdate_ACU(['sheet_0'], realProcessBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(manualRes.success, `manualRes=${JSON.stringify(manualRes)}`).toBe(true);
    const fullRoots = collectV2FullCheckpointIndices_ACU(h.state.chat, '');
    expect(fullRoots).toHaveLength(1);
    const cp = h.state.chat[fullRoots[0]].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint;
    expect(cp.reason).toBe('init');
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data?.sheet_0?.content?.some((row: any[]) => row[1] === '钢剑')).toBe(true);
    expect(replayed?.data?.sheet_old_deprecated).toBeUndefined();
  });

  it('两份内容不同的数据备份并存时停止，不按时间猜测，并列出各备份楼层与时间提示导出备份', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataB = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '金剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataA, 'init', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-1', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000009000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 1,
              storageFrame: makeFullFrame(dataB, 'init', 2),
            },
          },
        },
      },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.status).toBe('unrecoverable');
    expect(summary.planId).toBeUndefined();
    expect(summary.message).toContain('#0');
    expect(summary.message).toContain('#1');
    expect(summary.message).toContain('导出');
    expect(summary.message).toMatch(/2023|1700000001000/);
    expect(summary.message).toMatch(/2023|1700000009000/);
  });

  it('同楼层或隔离域内存在 logEntries / perSheetCheckpoints / sheetTimelineEvents 时不生成还原计划，说明楼层与原因', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'rev-0',
              logEntries: [{
                seq: 1,
                entryId: 'e-1',
                createdAt: 10,
                source: 'group_fill',
                targetMessageIndex: 0,
                aiFloor: 1,
                filledSheetKeys: ['sheet_0'],
                changedSheetKeys: ['sheet_0'],
                groupKeys: [],
                operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', row: ['2', '盾牌'] }],
              }],
            },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataA, 'init', 1),
            },
          },
        },
      },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.planId).toBeUndefined();
    expect(summary.status).toBe('unrecoverable');
    expect(summary.message).toContain('#0');
    expect(summary.message).toMatch(/logEntries|增量/);
  });

  it('唯一有效数据备份（仅剩 headRevision）可还原且原 recoveryBackup 完整保留', async () => {
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const originalBackup = {
      version: 1,
      createdAt: 1700000005000,
      recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
      sourceMessageIndex: 0,
      storageFrame: makeFullFrame(dataA, 'init', 1),
    };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-only', logEntries: [] },
            recoveryBackup: JSON.parse(JSON.stringify(originalBackup)),
          },
        },
      },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.status).toBe('recoverable_from_recovery_backup');
    expect(summary.requiresConfirmation).toBe(false);
    expect(summary.planId).toBeTruthy();

    const commitRes = await commitPreparedV2Recovery_ACU(summary.planId!);
    expect(commitRes.status).toBe('committed');
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackup).toEqual(originalBackup);
  });

  it('多份内容完全相同的干净完整备份并存时可正常还原并保留原备份', async () => {
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const sameData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const backup1 = {
      version: 1,
      createdAt: 1700000006000,
      recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
      sourceMessageIndex: 1,
      storageFrame: makeFullFrame(sameData, 'init', 2),
    };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(sameData, 'init', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-1', logEntries: [] },
            recoveryBackup: JSON.parse(JSON.stringify(backup1)),
          },
        },
      },
    ];

    const summary = await prepareV2Recovery_ACU();
    expect(summary.status).toBe('recoverable_from_recovery_backup');
    expect(summary.requiresConfirmation).toBe(false);
    expect(summary.planId).toBeTruthy();

    const commitRes = await commitPreparedV2Recovery_ACU(summary.planId!);
    expect(commitRes.status).toBe('committed');
    expect(h.state.chat[1].TavernDB_ACU_IsolatedData[''].recoveryBackup).toEqual(backup1);
  });

  it('第三轮复核 1：备份帧自带 logEntries / perSheetCheckpoints / sheetTimelineEvents 或 discardedPrefixFrames 非空时不生成计划，返回 unrecoverable', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };

    const variants: Array<{ label: string; backup: Record<string, any> }> = [
      {
        label: '备份帧自带 logEntries',
        backup: {
          version: 1,
          createdAt: 1700000001000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            ...makeFullFrame(dataA, 'init', 1),
            logEntries: [{
              seq: 1,
              entryId: 'bk-log-1',
              createdAt: 2,
              source: 'group_fill',
              targetMessageIndex: 0,
              aiFloor: 1,
              filledSheetKeys: ['sheet_0'],
              changedSheetKeys: ['sheet_0'],
              groupKeys: [],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '较新物品'] }],
            }],
          },
        },
      },
      {
        label: '备份帧自带 perSheetCheckpoints',
        backup: {
          version: 1,
          createdAt: 1700000001000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            ...makeFullFrame(dataA, 'init', 1),
            perSheetCheckpoints: { sheet_0: { createdAt: 2, sheetData: dataA.sheet_0 } },
          },
        },
      },
      {
        label: '备份帧自带 sheetTimelineEvents',
        backup: {
          version: 1,
          createdAt: 1700000001000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: {
            ...makeFullFrame(dataA, 'init', 1),
            sheetTimelineEvents: [{ kind: 'sheet_hidden', sheetKey: 'sheet_0', createdAt: 2 }],
          },
        },
      },
      {
        label: 'backup.discardedPrefixFrames 非空',
        backup: {
          version: 1,
          createdAt: 1700000001000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 0,
          storageFrame: makeFullFrame(dataA, 'init', 1),
          discardedPrefixFrames: [{ messageIndex: 0, storageFrame: makeFullFrame(dataA, 'init', 0) }],
        },
      },
    ];

    for (const v of variants) {
      h.state.chat = [
        {
          is_user: false,
          mes: 'AI 1',
          TavernDB_ACU_IsolatedData: {
            '': {
              _acu_storage_version: 2,
              storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
              recoveryBackup: v.backup,
            },
          },
        },
      ];
      const summary = await prepareV2Recovery_ACU();
      expect(summary.status, v.label).toBe('unrecoverable');
      expect(summary.planId, v.label).toBeUndefined();
      expect(summary.message, v.label).toContain('#0');
      expect(summary.message, v.label).toContain('导出原始数据帧备份');
    }
  });

  it('第三轮复核 2：无完整存档点但带实质数据（或存档点结构不完整）的较新备份不被静默跳过，阻止误还原旧备份', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const oldData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '旧铁剑']]) };

    const badNewerBackups: Array<{ label: string; backup: Record<string, any> }> = [
      {
        label: '较新备份无 checkpoint 但带 logEntries',
        backup: {
          version: 1,
          createdAt: 1700000009000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 1,
          storageFrame: {
            version: 2,
            logEntries: [{
              seq: 1,
              entryId: 'newer-log',
              createdAt: 9,
              source: 'group_fill',
              targetMessageIndex: 1,
              aiFloor: 2,
              filledSheetKeys: ['sheet_0'],
              changedSheetKeys: ['sheet_0'],
              groupKeys: [],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '新神器'] }],
            }],
          },
        },
      },
      {
        label: '较新备份存档点结构不完整（kind=partial）',
        backup: {
          version: 1,
          createdAt: 1700000009000,
          recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
          sourceMessageIndex: 1,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'partial', createdAt: 9, data: oldData },
            logEntries: [],
          },
        },
      },
    ];

    for (const item of badNewerBackups) {
      h.state.chat = [
        {
          is_user: false,
          mes: 'AI 1',
          TavernDB_ACU_IsolatedData: {
            '': {
              _acu_storage_version: 2,
              storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
              recoveryBackup: {
                version: 1,
                createdAt: 1700000001000,
                recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
                sourceMessageIndex: 0,
                storageFrame: makeFullFrame(oldData, 'init', 1),
              },
            },
          },
        },
        {
          is_user: false,
          mes: 'AI 2',
          TavernDB_ACU_IsolatedData: {
            '': {
              _acu_storage_version: 2,
              storageFrame: { version: 2, headRevision: 'rev-1', logEntries: [] },
              recoveryBackup: item.backup,
            },
          },
        },
      ];
      const summary = await prepareV2Recovery_ACU();
      expect(summary.status, item.label).toBe('unrecoverable');
      expect(summary.planId, item.label).toBeUndefined();
      expect(summary.message, item.label).toContain('#1');
      expect(summary.message, item.label).toContain('导出原始数据帧备份');
    }
  });

  it('第三轮复核 3：旧备份还原前直接扫描原始 chat，命中过渡根 / 损坏容器或畸形 V2 / 旧版 V1 数据时返回 unrecoverable', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const { isDemotedTemplateOnlyEmptyShellChatV2_ACU } = await import('../../src/service/table/storage-frame-v2-persist');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const makeBackupMsg = () => ({
      is_user: false,
      mes: 'AI 1',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
          recoveryBackup: {
            version: 1,
            createdAt: 1700000001000,
            recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
            sourceMessageIndex: 0,
            storageFrame: makeFullFrame(dataA, 'init', 1),
          },
        },
      },
    });

    // (a) 存在过渡根（compatTransitionCheckpoint）
    h.state.chat = [
      makeBackupMsg(),
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 10,
              tolerances: [],
              cutoff: { messageIndex: 1, seq: 0, operationIndex: -1 },
              data: dataA,
            },
          },
        },
      },
    ];
    let summary = await prepareV2Recovery_ACU();
    expect(summary.status, '过渡根').toBe('unrecoverable');
    expect(summary.planId, '过渡根').toBeUndefined();
    expect(summary.message, '过渡根').toContain('#1');

    // (b) 存在损坏 IsolatedData 容器
    h.state.chat = [
      makeBackupMsg(),
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: 'corrupted-not-an-object',
      },
    ];
    summary = await prepareV2Recovery_ACU();
    expect(summary.status, '损坏容器').toBe('unrecoverable');
    expect(summary.planId, '损坏容器').toBeUndefined();
    expect(summary.message, '损坏容器').toContain('#1');

    // (c) 存在 V2 痕迹但不是合法 V2 帧
    h.state.chat = [
      makeBackupMsg(),
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: 'broken-not-array' },
          },
        },
      },
    ];
    summary = await prepareV2Recovery_ACU();
    expect(summary.status, '畸形 V2 帧').toBe('unrecoverable');
    expect(summary.planId, '畸形 V2 帧').toBeUndefined();
    expect(summary.message, '畸形 V2 帧').toContain('#1');

    // (d) 存在旧版 V1 数据（顶层 & isolated independentData）
    h.state.chat = [
      makeBackupMsg(),
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IndependentData: { sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '旧版数据']]) },
      },
    ];
    summary = await prepareV2Recovery_ACU();
    expect(summary.status, '旧版 V1 顶层数据').toBe('unrecoverable');
    expect(summary.planId, '旧版 V1 顶层数据').toBeUndefined();
    expect(summary.message, '旧版 V1 顶层数据').toContain('#1');

    h.state.chat = [
      makeBackupMsg(),
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            independentData: { sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '旧版隔离数据']]) },
          },
        },
      },
    ];
    summary = await prepareV2Recovery_ACU();
    expect(summary.status, '旧版 V1 隔离数据').toBe('unrecoverable');
    expect(summary.planId, '旧版 V1 隔离数据').toBeUndefined();
    expect(summary.message, '旧版 V1 隔离数据').toContain('#1');

    // (e) isDemotedTemplateOnlyEmptyShellChatV2_ACU 遇到损坏容器必须返回 false
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1,
              recoveryKind: 'demoted_template_only_root',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataA, 'template_only', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: 'corrupted-container',
      },
    ];
    expect(isDemotedTemplateOnlyEmptyShellChatV2_ACU(h.state.chat, '')).toBe(false);
  });

  it('第四轮复核 2：旧版 V1 顶层检查按入参 isolationKey 匹配，不受全局 settings 隔离配置干扰', async () => {
    const { prepareV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const dataBeta = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '冰剑']]) };
    const dataDefault = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '木剑']]) };

    // 全局隔离停留在 alpha
    h.state.settings.dataIsolationEnabled = true;
    h.state.settings.dataIsolationCode = 'alpha';
    h.state.isolationKey = 'alpha';

    // 1. 对 beta 诊断：alpha 的顶层 V1 数据不得误拦 beta 的唯一干净备份
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          beta: {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-beta', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataBeta, 'init', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_Identity: 'alpha',
        TavernDB_ACU_IndependentData: { sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', 'alpha旧数据']]) },
      },
    ];
    let summary = await prepareV2Recovery_ACU({ chat: h.state.chat, isolationKey: 'beta' });
    expect(summary.status, 'alpha V1 不应误拦 beta 备份').toBe('recoverable_from_recovery_backup');
    expect(summary.planId, 'alpha V1 不应误拦 beta 备份').toBeTruthy();

    // 2. beta 自己的顶层 V1 数据必须拦住 beta 的还原
    h.state.chat[1].TavernDB_ACU_Identity = 'beta';
    summary = await prepareV2Recovery_ACU({ chat: h.state.chat, isolationKey: 'beta' });
    expect(summary.status, 'beta 自身 V1 必须拦住 beta 备份').toBe('unrecoverable');
    expect(summary.planId, 'beta 自身 V1 必须拦住 beta 备份').toBeUndefined();
    expect(summary.message, 'beta 自身 V1 必须注明楼层').toContain('#1');

    // 3. 空标识 '' 下（即使全局在 alpha），没有 Identity 的顶层 V1 数据必须拦住空标识的还原
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-default', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataDefault, 'init', 1),
            },
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IndependentData: { sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '无标识旧数据']]) },
      },
    ];
    summary = await prepareV2Recovery_ACU({ chat: h.state.chat, isolationKey: '' });
    expect(summary.status, '空标识无 Identity V1 必须拦住').toBe('unrecoverable');
    expect(summary.planId, '空标识无 Identity V1 必须拦住').toBeUndefined();
    expect(summary.message, '空标识无 Identity V1 必须注明楼层').toContain('#1');

    // 复位 settings
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.isolationKey = '';
  });
});

describe('第四轮复核 1：手动填表被锚点预检阻断时向用户透出清晰原因、楼层与导出提示', () => {
  it('备份带增量内容而无计划：透出 summary.message 与导出提示，不含技术前缀与「终止」，零 AI 零写入', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: {
                ...makeFullFrame(dataA, 'init', 1),
                logEntries: [{
                  seq: 1,
                  entryId: 'bk-1',
                  createdAt: 2,
                  source: 'group_fill',
                  targetMessageIndex: 0,
                  aiFloor: 1,
                  filledSheetKeys: ['sheet_0'],
                  changedSheetKeys: ['sheet_0'],
                  groupKeys: [],
                  operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '较新物品'] }],
                }],
              },
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const chatBefore = JSON.stringify(h.state.chat);
    const processBatch = vi.fn(async () => ({ success: true }));

    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('#0');
    expect(result.error).toContain('logEntries');
    expect(result.error).toContain('导出原始数据帧备份');
    expect((result.error?.match(/导出原始数据帧备份/g) || []).length).toBe(1);
    expect(result.error).not.toContain('V2 orchestrateManualUpdate:anchor_preflight');
    expect(result.error).not.toContain('终止');
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('需要确认（孤立 data_replace）：透出 summary.message、说明不会自动执行、补齐楼层与导出提示，零 AI 零写入', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'rev-orphan',
              logEntries: [{
                seq: 1,
                entryId: 'orphan-1',
                createdAt: 2,
                source: 'system',
                targetMessageIndex: 0,
                aiFloor: 1,
                filledSheetKeys: ['sheet_0'],
                changedSheetKeys: ['sheet_0'],
                groupKeys: [],
                operations: [{ kind: 'data_replace', data: dataA, reason: 'checkpoint_fallback' }],
              }],
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const chatBefore = JSON.stringify(h.state.chat);
    const processBatch = vi.fn(async () => ({ success: true }));

    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('无锚点全量替换记录');
    expect(result.error).toContain('手动填表不会自动执行这项修复');
    expect(result.error).toContain('第 1 AI楼层');
    expect(result.error).toContain('#0');
    expect(result.error).toContain('导出原始数据帧备份');
    expect((result.error?.match(/导出原始数据帧备份/g) || []).length).toBe(1);
    expect(result.error).not.toContain('V2 orchestrateManualUpdate:anchor_preflight');
    expect(result.error).not.toContain('终止');
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('提交失败（commit_failed_rolled_back）：透出 commitResult.error、说明未保存更改、补齐楼层与导出提示，零 AI 且聊天未变', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataOld = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(dataA));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(dataOld, 'init', 1),
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(dataA, 'manual_refill', 2),
          },
        },
      },
    ];
    const chatBefore = JSON.stringify(h.state.chat);
    h.saveChatStrict.mockRejectedValueOnce(new Error('磁盘已满无法保存'));
    const processBatch = vi.fn(async () => ({ success: true }));

    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('磁盘已满无法保存');
    expect(result.error).toContain('未保存');
    expect(result.error).toContain('第 2 AI楼层');
    expect(result.error).toContain('#1');
    expect(result.error).toContain('导出原始数据帧备份');
    expect((result.error?.match(/导出原始数据帧备份/g) || []).length).toBe(1);
    expect(result.error).not.toContain('V2 orchestrateManualUpdate:anchor_preflight');
    expect(result.error).not.toContain('终止');
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('已保存但重新加载失败（committed_postcondition_failed）：明确提示「修复已保存，但后续检查或重新加载失败」并引导重载聊天，不说成未保存或已回滚', async () => {
    const recoveryMod = await import('../../src/service/table/table-v2-recovery-service');
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataOld = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(dataA));
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(dataOld, 'init', 1),
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(dataA, 'manual_refill', 2),
          },
        },
      },
    ];
    const spy = vi.spyOn(recoveryMod, 'commitPreparedV2Recovery_ACU').mockResolvedValueOnce({
      status: 'committed_postcondition_failed',
      planId: 'plan-postcond',
      error: 'SQLite 运行时重载失败',
    });
    const processBatch = vi.fn(async () => ({ success: true }));
    try {
      const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
        clearBeforeUpdate: false,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('修复已保存，但后续检查或重新加载失败');
      expect(result.error).toContain('SQLite 运行时重载失败');
      expect(result.error).toContain('重新加载当前聊天');
      expect(result.error).not.toContain('未保存');
      expect(result.error).not.toContain('已回滚');
      expect(result.error).not.toContain('导出原始数据帧备份');
      expect(result.error).not.toContain('终止');
      expect(processBatch).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('异常情形：透出具体异常原因与导出提示，不含技术前缀与「终止」', async () => {
    const recoveryMod = await import('../../src/service/table/table-v2-recovery-service');
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    const dataA = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-0', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(dataA, 'init', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const spy = vi.spyOn(recoveryMod, 'prepareV2Recovery_ACU').mockRejectedValueOnce(new Error('存储读取超时'));
    const processBatch = vi.fn(async () => ({ success: true }));
    try {
      const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
        clearBeforeUpdate: false,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('存储读取超时');
      expect(result.error).toContain('导出原始数据帧备份');
      expect(result.error).not.toContain('V2 orchestrateManualUpdate:anchor_preflight');
      expect(result.error).not.toContain('终止');
      expect(processBatch).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('复核项 2（1.2s 窗口与存储标识）：storageIdentity 立即生效、克隆重载不误停、新聊天首获标识区分', () => {
  it('1.2s 窗口：旧 chatKey 未更新但宿主 storageIdentity 已切换时，换模板守卫、追平、恢复提交均不写入', async () => {
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');
    const { orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');

    const backupData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    const makeBrokenChat = () => [
      {
        is_user: false,
        mes: 'AI 1',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-orphaned', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(backupData, 'init', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];

    // (a) 恢复提交：旧 chatKey 仍是 chat-real-a，同一数组引用，但宿主 storageIdentity 已切到 chat-real-b
    h.state.chat = makeBrokenChat();
    const prepared = await prepareV2Recovery_ACU();
    expect(prepared.planId).toBeTruthy();
    h.state.hostChatId = 'chat-real-b'; // chatKey 故意保持 'chat-real-a' 模拟 1200ms 延迟
    const commitRes = await commitPreparedV2Recovery_ACU(prepared.planId!);
    expect(commitRes.status).toBe('commit_failed_rolled_back');
    expect(commitRes.error).toContain('作用域已变化');
    expect(h.saveChatStrict).not.toHaveBeenCalled();

    // (b) 换模板守卫：弹窗期间 chatKey 未更新但 hostChatId 切到 chat-real-b -> 零写入
    h.state.hostChatId = 'chat-real-a';
    h.state.chat = makeBrokenChat();
    const dialog = useDialogStore();
    const guardTask = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
    h.state.hostChatId = 'chat-real-b'; // chatKey 仍为 'chat-real-a'
    dialog.submitActive('restore_backup');
    await expect(guardTask).resolves.toEqual({ success: false, dataWasReset: false });
    expect(h.saveChatStrict).not.toHaveBeenCalled();

    // (c) 手动追平：弹窗期间 chatKey 未更新但 hostChatId 切到 chat-real-b -> 停止、零写入、零 AI
    h.state.hostChatId = 'chat-real-a';
    h.state.chat = makeBrokenChat();
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery: async () => {
        h.state.hostChatId = 'chat-real-b'; // chatKey 仍为 'chat-real-a'
        return true;
      },
    });
    expect(catchUpRes.success).toBe(false);
    expect(catchUpRes.outcome).toBe('blocked');
    expect(h.saveChatStrict).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
  });

  it('同一聊天修复提交（克隆替换 chat 元素）并重载更换 chat 对象后，操作能继续不误停', async () => {
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');
    const backupData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1',
        send_date: '2026-12-25 10:00',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-orphaned', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(backupData, 'init', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
    const originalMsg0Ref = h.state.chat[0];
    const prevStorageMode = h.state.settings.storageMode;
    h.state.settings.storageMode = 'sqlite';
    // 模拟重载把整个 chat 数组换成深拷贝的新数组和新对象引用
    h.reloadStorageProvider.mockImplementationOnce(async () => {
      h.state.chat = JSON.parse(JSON.stringify(h.state.chat));
      return { ok: true, degraded: false };
    });

    try {
      const dialog = useDialogStore();
      const task = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
      await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
      dialog.submitActive('restore_backup');
      await expect(task).resolves.toEqual({ success: true, dataWasReset: false });
      expect(h.reloadStorageProvider).toHaveBeenCalledTimes(1);
      expect(h.state.chat[0]).not.toBe(originalMsg0Ref);
      expect(h.saveChatStrict).toHaveBeenCalledTimes(1);
    } finally {
      h.state.settings.storageMode = prevStorageMode;
    }
  });

  it('新聊天存储标识从空变为首个有效值时不误停，但真正切换到其他聊天时仍拦截', async () => {
    const scopeMod = await import('../../src/service/runtime/chat-operation-scope');
    h.state.chatKey = '';
    h.state.hostChatId = '';
    h.state.chat = [{ is_user: false, name: '艾莉丝', send_date: '2026-12-25 10:00', mes: '欢迎来到新冒险' }];

    const scopeBefore = scopeMod.captureChatOperationScope_ACU();
    expect(scopeBefore.storageIdentity).toBe('');

    // 1. 同一新聊天首次落盘获得首个有效标识（即使 chat[0] 已被克隆替换并写入 TavernDB_ACU_IsolatedData）-> 放行
    h.state.hostChatId = 'Alice - 2026-12-25';
    h.state.chatKey = 'Alice - 2026-12-25';
    h.state.chat = [{
      is_user: false,
      name: '艾莉丝',
      send_date: '2026-12-25 10:00',
      mes: '欢迎来到新冒险',
      TavernDB_ACU_IsolatedData: { '': { _acu_storage_version: 2 } },
    }];
    expect(scopeMod.chatOperationScopeMatches_ACU(scopeBefore)).toBe(true);

    // 2. 真正切换到另一个不同首楼的聊天（即使之前 storageIdentity 为空）-> 拦截
    h.state.hostChatId = 'Bob - 2026-12-24';
    h.state.chat = [{ is_user: false, name: '鲍勃', send_date: '2026-12-24 09:00', mes: '另一个聊天的开场白' }];
    expect(scopeMod.chatOperationScopeMatches_ACU(scopeBefore)).toBe(false);

    // 3. 空聊天（无首楼、标识为空）切到另一个已有消息的聊天 -> 拦截
    h.state.chatKey = '';
    h.state.hostChatId = '';
    h.state.chat = [];
    const emptyScope = scopeMod.captureChatOperationScope_ACU();
    h.state.hostChatId = 'ExistingChat - 1';
    h.state.chat = [{ is_user: false, name: '老角色', send_date: '2026-12-20 08:00', mes: '旧聊天' }];
    expect(scopeMod.chatOperationScopeMatches_ACU(emptyScope)).toBe(false);
  });
});

describe('步骤 4C：宿主保存期间切换聊天或隔离标识且保存成功（真实提交流程）', () => {
  const makeRecoverableBackupChat = () => {
    const backupData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    return [
      {
        is_user: false,
        mes: 'AI 1',
        send_date: '2026-12-25 10:00',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, headRevision: 'rev-orphaned', logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: makeFullFrame(backupData, 'init', 1),
            },
          },
        },
      },
      { is_user: false, mes: 'AI 2' },
    ];
  };

  /** 手动填表真正免确认恢复计划夹具：双完整存档收敛（#0 降级留备份、#1 保留为唯一完整存档且保留「龙牙剑」） */
  const makeRedundantFullCheckpointChat = () => {
    const oldData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '铁剑']]) };
    const latestData = { mate: { type: 'chatSheets', version: 1 }, sheet_0: makeSheet('背包', [['row_id', '名称'], ['1', '龙牙剑']]) };
    return [
      {
        is_user: false,
        mes: 'AI 1',
        send_date: '2026-12-25 10:00',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(oldData, 'init', 1),
          },
        },
      },
      {
        is_user: false,
        mes: 'AI 2',
        send_date: '2026-12-25 10:05',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: makeFullFrame(latestData, 'manual_refill', 2),
          },
        },
      },
    ];
  };

  it('保存等待期间切换聊天且保存成功：落盘已写入修复根，手动填表、换模板、手动追平均不再提示未保存', async () => {
    const { orchestrateManualUpdate_ACU, orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');
    const { useToastStore } = await import('../../src/presentation-v2/stores/toast-store');

    const resetToOriginalChat = (chatFactory: () => any[] = makeRecoverableBackupChat) => {
      h.state.chatKey = 'chat-real-a';
      h.state.hostChatId = 'chat-real-a';
      h.state.isolationKey = '';
      h.state.settings.dataIsolationEnabled = false;
      h.state.settings.dataIsolationCode = '';
      h.state.chat = chatFactory();
      h.reloadStorageProvider.mockClear();
      h.callCustomOpenAI.mockClear();
    };

    const installSwitchChatOnSave = () => {
      let persistedSnapshot: any[] | null = null;
      h.saveChatStrict.mockImplementationOnce(async () => {
        persistedSnapshot = JSON.parse(JSON.stringify(h.state.chat));
        // 模拟 SillyTavern 原地清空并加载新聊天
        h.state.chat.splice(0, h.state.chat.length, { is_user: false, mes: '新聊天 B 开场白', send_date: '2026-12-25 11:00' });
        h.state.hostChatId = 'chat-real-b';
        h.state.chatKey = 'chat-real-b';
      });
      return () => persistedSnapshot;
    };

    // (1) 手动填表入口（使用免确认重复完整存档收敛夹具）
    resetToOriginalChat(makeRedundantFullCheckpointChat);
    const getManualPersisted = installSwitchChatOnSave();
    const processBatch = vi.fn(async () => ({ success: true }));
    const manualRes = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(manualRes.success).toBe(false);
    expect(manualRes.error).toContain('原聊天的历史修复已保存');
    expect(manualRes.error).toContain('后续检查或重新加载失败');
    expect(manualRes.error).toContain('当前聊天未改动');
    expect(manualRes.error).not.toContain('未保存');
    expect(manualRes.error).not.toContain('已回滚');
    expect(manualRes.error).not.toContain('终止');
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint).toBeUndefined();
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.headRevision).toBe('redundant-full-downgraded');
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup?.recoveryKind).toBe('redundant_full_checkpoint_convergence');
    expect(getManualPersisted()?.[1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.kind).toBe('full');
    expect(getManualPersisted()?.[1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.data?.sheet_0?.content?.[1]?.[1]).toBe('龙牙剑');
    expect(h.state.chat).toEqual([{ is_user: false, mes: '新聊天 B 开场白', send_date: '2026-12-25 11:00' }]);
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();

    // (2) 换模板入口
    resetToOriginalChat();
    const getTemplatePersisted = installSwitchChatOnSave();
    const dialog = useDialogStore();
    const toast = useToastStore();
    toast.clear();
    const guardTask = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
    dialog.submitActive('restore_backup');
    await expect(guardTask).resolves.toEqual({ success: false, dataWasReset: false });
    const templateToast = toast.items[toast.items.length - 1];
    expect(templateToast?.kind).toBe('warning');
    expect(templateToast?.text).toContain('原聊天的历史修复已保存');
    expect(templateToast?.text).toContain('未写入当前聊天');
    expect(templateToast?.text).not.toContain('未保存');
    expect(getTemplatePersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();

    // (3) 手动追平入口
    resetToOriginalChat();
    const getCatchUpPersisted = installSwitchChatOnSave();
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery: async () => true,
    });
    expect(catchUpRes.success).toBe(false);
    expect(catchUpRes.outcome).toBe('blocked');
    expect(catchUpRes.error).toContain('原聊天的历史修复已保存');
    expect(catchUpRes.error).toContain('未写入当前聊天');
    expect(catchUpRes.error).not.toContain('未保存');
    expect(catchUpRes.error).not.toContain('原记录未改动');
    expect(getCatchUpPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();
  });

  it('保存等待期间切换隔离标识且保存成功：落盘已写入修复根，手动填表、换模板、手动追平均不再提示未保存', async () => {
    const { orchestrateManualUpdate_ACU, orchestrateManualCatchUp_ACU } = await import('../../src/service/table/update-orchestrator');
    const { ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU } = await import('../../src/presentation-v2/composables/useTemplateRecoveryGuard');
    const { useDialogStore } = await import('../../src/presentation-v2/stores/dialog-store');
    const { useToastStore } = await import('../../src/presentation-v2/stores/toast-store');

    const resetToOriginalScope = (chatFactory: () => any[] = makeRecoverableBackupChat) => {
      h.state.chatKey = 'chat-real-a';
      h.state.hostChatId = 'chat-real-a';
      h.state.isolationKey = '';
      h.state.settings.dataIsolationEnabled = false;
      h.state.settings.dataIsolationCode = '';
      h.state.chat = chatFactory();
      h.reloadStorageProvider.mockClear();
      h.callCustomOpenAI.mockClear();
    };

    const installSwitchIsolationOnSave = () => {
      let persistedSnapshot: any[] | null = null;
      h.saveChatStrict.mockImplementationOnce(async () => {
        persistedSnapshot = JSON.parse(JSON.stringify(h.state.chat));
        h.state.isolationKey = 'iso-beta';
        h.state.settings.dataIsolationEnabled = true;
        h.state.settings.dataIsolationCode = 'iso-beta';
      });
      return () => persistedSnapshot;
    };

    // (1) 手动填表入口（仅切换隔离标识，与切换聊天措辞区分；使用免确认重复完整存档收敛夹具）
    resetToOriginalScope(makeRedundantFullCheckpointChat);
    const getManualPersisted = installSwitchIsolationOnSave();
    const processBatch = vi.fn(async () => ({ success: true }));
    const manualRes = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });
    expect(manualRes.success).toBe(false);
    expect(manualRes.error).toContain('原隔离标识的历史修复已保存');
    expect(manualRes.error).toContain('后续检查或重新加载失败');
    expect(manualRes.error).toContain('当前隔离标识未改动');
    expect(manualRes.error).toContain('请切回原隔离标识核对数据后再试');
    expect(manualRes.error).not.toContain('当前聊天未改动');
    expect(manualRes.error).not.toContain('未保存');
    expect(manualRes.error).not.toContain('已回滚');
    expect(manualRes.error).not.toContain('终止');
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint).toBeUndefined();
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.headRevision).toBe('redundant-full-downgraded');
    expect(getManualPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup?.recoveryKind).toBe('redundant_full_checkpoint_convergence');
    expect(getManualPersisted()?.[1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.kind).toBe('full');
    expect(getManualPersisted()?.[1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.data?.sheet_0?.content?.[1]?.[1]).toBe('龙牙剑');
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();

    // (2) 换模板入口
    resetToOriginalScope();
    const getTemplatePersisted = installSwitchIsolationOnSave();
    const dialog = useDialogStore();
    const toast = useToastStore();
    toast.clear();
    const guardTask = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog.active?.title).toContain('当前表格为空，检测到旧备份'));
    dialog.submitActive('restore_backup');
    await expect(guardTask).resolves.toEqual({ success: false, dataWasReset: false });
    const templateToast = toast.items[toast.items.length - 1];
    expect(templateToast?.kind).toBe('warning');
    expect(templateToast?.text).toContain('原聊天的历史修复已保存');
    expect(templateToast?.text).toContain('未写入当前聊天');
    expect(templateToast?.text).not.toContain('未保存');
    expect(getTemplatePersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();

    // (3) 手动追平入口
    resetToOriginalScope();
    const getCatchUpPersisted = installSwitchIsolationOnSave();
    const catchUpRes = await orchestrateManualCatchUp_ACU(['sheet_0'], vi.fn(async () => ({ degraded: false })), {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
      confirmV2Recovery: async () => true,
    });
    expect(catchUpRes.success).toBe(false);
    expect(catchUpRes.outcome).toBe('blocked');
    expect(catchUpRes.error).toContain('原聊天的历史修复已保存');
    expect(catchUpRes.error).toContain('未写入当前聊天');
    expect(catchUpRes.error).not.toContain('未保存');
    expect(catchUpRes.error).not.toContain('原记录未改动');
    expect(getCatchUpPersisted()?.[0]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.checkpoint?.reason).toBe('integrity_repair');
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(h.reloadStorageProvider).not.toHaveBeenCalled();
  });

  it('步骤 4C-2：保存等待期间原地复用数组切聊天（含 1.2s chatKey 未更新窗口）且保存失败时，不把原聊天回滚进新聊天；仅切隔离标识时仍回滚', async () => {
    const { prepareV2Recovery_ACU, commitPreparedV2Recovery_ACU } = await import('../../src/service/table/table-v2-recovery-service');

    // 场景 A：SillyTavern 原地清空复用同一数组切到 chat-real-b，且 chatKey 仍在 1.2s 延迟未更新，随后 save 抛错
    h.state.chatKey = 'chat-real-a';
    h.state.hostChatId = 'chat-real-a';
    h.state.isolationKey = '';
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.chat = makeRecoverableBackupChat();
    const preparedA = await prepareV2Recovery_ACU();
    expect(preparedA.planId).toBeTruthy();

    const chatBMessages = [{ is_user: false, mes: '新聊天 B 真实内容', send_date: '2026-12-25 13:00' }];
    h.saveChatStrict.mockImplementationOnce(async () => {
      h.state.chat.splice(0, h.state.chat.length, ...JSON.parse(JSON.stringify(chatBMessages)));
      h.state.hostChatId = 'chat-real-b'; // chatKey 故意仍为 chat-real-a，模拟 1.2s 窗口
      throw new Error('保存超时');
    });

    const resA = await commitPreparedV2Recovery_ACU(preparedA.planId!);
    expect(resA.status).toBe('commit_failed_rolled_back');
    expect(resA.error).toContain('宿主保存失败');
    expect(resA.error).toContain('聊天已切换');
    expect(h.state.chat).toEqual(chatBMessages);

    // 场景 B：仅切换隔离标识（聊天未变），随后 save 抛错 -> 必须回滚原聊天内存
    h.state.chatKey = 'chat-real-a';
    h.state.hostChatId = 'chat-real-a';
    h.state.isolationKey = '';
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.chat = makeRecoverableBackupChat();
    const beforeSnapshot = JSON.parse(JSON.stringify(h.state.chat));
    const preparedB = await prepareV2Recovery_ACU();
    expect(preparedB.planId).toBeTruthy();

    h.saveChatStrict.mockImplementationOnce(async () => {
      h.state.isolationKey = 'iso-beta';
      h.state.settings.dataIsolationEnabled = true;
      h.state.settings.dataIsolationCode = 'iso-beta';
      throw new Error('保存被拒绝');
    });

    const resB = await commitPreparedV2Recovery_ACU(preparedB.planId!);
    expect(resB.status).toBe('commit_failed_rolled_back');
    expect(resB.error).toContain('已恢复内存聊天');
    expect(h.state.chat).toEqual(beforeSnapshot);
  });

  it('步骤 4C 复核修复：手动填表保存失败且期间切换聊天时，提示原聊天未保存、当前聊天未被改动并要求切回原聊天后再导出', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    h.state.chatKey = 'chat-real-a';
    h.state.hostChatId = 'chat-real-a';
    h.state.isolationKey = '';
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.chat = makeRedundantFullCheckpointChat();

    const chatBMessages = [{ is_user: false, mes: '新聊天 B 首楼', send_date: '2026-12-25 14:00' }];
    h.saveChatStrict.mockImplementationOnce(async () => {
      h.state.chat.splice(0, h.state.chat.length, ...JSON.parse(JSON.stringify(chatBMessages)));
      h.state.hostChatId = 'chat-real-b'; // chatKey 保持不变模拟 1.2s 延迟
      throw new Error('宿主写入中断');
    });

    const processBatch = vi.fn(async () => ({ success: true }));
    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('原聊天未保存更改');
    expect(result.error).toContain('当前聊天未被改动');
    expect(result.error).toContain('请切回原聊天后再');
    expect(result.error).not.toContain('请先到「数据管理」页导出');
    expect(result.error).not.toContain('终止');
    expect(h.state.chat).toEqual(chatBMessages);
    expect(processBatch).not.toHaveBeenCalled();
  });

  it('步骤 4C 复核修复：手动填表保存失败且仅切换隔离标识（聊天未变）时，回滚原聊天内存并区分提示切回原隔离标识', async () => {
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    h.state.chatKey = 'chat-real-a';
    h.state.hostChatId = 'chat-real-a';
    h.state.isolationKey = '';
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.chat = makeRedundantFullCheckpointChat();
    const beforeSnapshot = JSON.parse(JSON.stringify(h.state.chat));

    h.saveChatStrict.mockImplementationOnce(async () => {
      h.state.isolationKey = 'iso-beta';
      h.state.settings.dataIsolationEnabled = true;
      h.state.settings.dataIsolationCode = 'iso-beta';
      throw new Error('磁盘空间不足');
    });

    const processBatch = vi.fn(async () => ({ success: true }));
    const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
      clearBeforeUpdate: false,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('原隔离标识未保存更改');
    expect(result.error).toContain('当前隔离标识未被改动');
    expect(result.error).toContain('请切回原隔离标识后再');
    expect(result.error).not.toContain('当前聊天未被改动');
    expect(result.error).not.toContain('终止');
    expect(h.state.chat).toEqual(beforeSnapshot);
    expect(processBatch).not.toHaveBeenCalled();
  });

  it('步骤 4C 复核修复：未切换聊天或隔离标识但重载报错包含「已切换」字样时，不得被误判为作用域切换', async () => {
    const recoveryMod = await import('../../src/service/table/table-v2-recovery-service');
    const { orchestrateManualUpdate_ACU } = await import('../../src/service/table/update-orchestrator');
    h.state.chatKey = 'chat-real-a';
    h.state.hostChatId = 'chat-real-a';
    h.state.isolationKey = '';
    h.state.settings.dataIsolationEnabled = false;
    h.state.settings.dataIsolationCode = '';
    h.state.chat = makeRedundantFullCheckpointChat();

    const spy = vi.spyOn(recoveryMod, 'commitPreparedV2Recovery_ACU').mockResolvedValueOnce({
      status: 'committed_postcondition_failed',
      planId: 'plan-reload-wording',
      error: '存储运行时已切换到 native 模式，重载失败',
    });
    const processBatch = vi.fn(async () => ({ success: true }));
    try {
      const result = await orchestrateManualUpdate_ACU(['sheet_0'], processBatch, vi.fn(async () => undefined), {
        clearBeforeUpdate: false,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain('修复已保存，但后续检查或重新加载失败');
      expect(result.error).toContain('存储运行时已切换到 native 模式，重载失败');
      expect(result.error).toContain('请重新加载当前聊天核对数据后再试');
      expect(result.error).not.toContain('原聊天的历史修复已保存');
      expect(result.error).not.toContain('当前聊天未改动');
      expect(result.error).not.toContain('回到原聊天');
      expect(result.error).not.toContain('终止');
      expect(processBatch).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
