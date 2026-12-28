import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  wasStopped: false,
  chatKey: 'chat-a',
  isolationKey: 'isolation-a',
  tableData: { sheet_0: {} } as Record<string, any> | null,
  executePlan: vi.fn(),
  logSkip: vi.fn(),
  contentGenerationActive: false,
  sqlite: true,
  showToast: vi.fn(),
  beginTask: vi.fn(),
  updateTask: vi.fn(),
  endTask: vi.fn(),
  grouped: vi.fn(),
  staging: vi.fn(),
  refreshCommittedWorldbook: vi.fn(),
  abortRequests: vi.fn(),
  notifyTableFillStart: vi.fn(),
  notifyTableUpdate: vi.fn(),
  hasActiveTemplateReconcile: vi.fn(() => false),
  waitForTemplateReconcile: vi.fn(async () => {}),
  isStorageBusyOrUnready: vi.fn(() => false),
  ensureStorageReady: vi.fn(async () => ({})),
  isJsonTableLoadInFlight: vi.fn(() => false),
  waitForJsonTableLoadIdle: vi.fn(async () => {}),
  buildPlan: vi.fn(() => ({ tablesToUpdate: [{ sheetKey: 'sheet_0' }], updateGroups: { group_1: {} } })),
  getChat: vi.fn(() => [{ is_user: true }, { is_user: false }]),
  preCheck: null as { canProceed: boolean; reason?: string; code?: string } | null,
  schedulingPending: 0,
  refillSwipe: vi.fn(),
}));

vi.mock('../../../src/presentation/components/plot-editors', () => ({
  getCharCardPromptFromUI_ACU: vi.fn(), isAutoUpdatingCard_ACU: false,
  renderPromptSegments_ACU: vi.fn(), get wasStoppedByUser_ACU() { return m.wasStopped; },
  _set_isAutoUpdatingCard_ACU: vi.fn(),
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  NEW_MESSAGE_DEBOUNCE_DELAY_ACU: 500, abortAllActiveRequests_ACU: m.abortRequests,
  hasActiveContentGeneration_ACU: () => m.contentGenerationActive,
  allChatMessages_ACU: [], coreApisAreReady_ACU: true,
  get currentChatFileIdentifier_ACU() { return m.chatKey; },
  get currentJsonTableData_ACU() { return m.tableData; }, getCurrentIsolationKey_ACU: vi.fn(() => m.isolationKey),
  lastTotalAiMessages_ACU: 1, settings_ACU: { autoUpdateEnabled: true, maxConcurrentGroups: 1, silentModeEnabled: true },
  _set_coreApisAreReady_ACU: vi.fn(), _set_lastTotalAiMessages_ACU: vi.fn(),
  _set_manualExtraHint_ACU: vi.fn(), _set_wasStoppedByUser_ACU: vi.fn(),
  _begin_autoFillScheduling_ACU: () => { m.schedulingPending += 1; },
  _end_autoFillScheduling_ACU: () => { m.schedulingPending = Math.max(0, m.schedulingPending - 1); },
}));
vi.mock('../../../src/service/table/update-scheduler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/table/update-scheduler')>();
  return {
  ...actual,
  checkAutoUpdatePreConditions_ACU: vi.fn((...args: Parameters<typeof actual.checkAutoUpdatePreConditions_ACU>) => m.preCheck ?? actual.checkAutoUpdatePreConditions_ACU(...args)),

  buildAutoUpdatePlan_ACU: (...args: any[]) => m.buildPlan(...args),
  executeAutoUpdatePlan_ACU: (...args: any[]) => m.executePlan(...args),
  };
});
vi.mock('../../../src/service/chat/chat-service', () => ({ getChatArray_ACU: (...args: any[]) => m.getChat(...args), saveChatToHost_ACU: vi.fn() }));
vi.mock('../../../src/shared/runtime-performance', () => ({ startRuntimePerformanceSpan_ACU: vi.fn(() => ({ id: 'span', end: vi.fn() })) }));
vi.mock('../../../src/shared/trigger-diagnostics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/trigger-diagnostics')>();
  return {
    ...actual,
    logAutoFillSkip_ACU: (...args: any[]) => m.logSkip(...args),
    logAutoFillStage_ACU: vi.fn(),
  };
});
vi.mock('../../../src/service/template/chat-scope', () => ({ getSortedSheetKeys_ACU: vi.fn(() => ['sheet_0']) }));
vi.mock('../../../src/service/template/template-preset-service', () => ({
  hasActiveChatTemplateReconciliation_ACU: (...args: any[]) => m.hasActiveTemplateReconcile(...args),
  waitForActiveChatTemplateReconciliation_ACU: (...args: any[]) => m.waitForTemplateReconcile(...args),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({ isSqliteMode: () => m.sqlite }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: m.showToast }));
vi.mock('../../../src/shared/notice-hub', () => ({ beginNoticeTask_ACU: m.beginTask }));
vi.mock('../../../src/presentation/components/status-display', () => ({
  syncManualUpdateButtonAvailability_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/update-status-display', () => ({ updateCardUpdateStatusDisplay_ACU: vi.fn() }));
vi.mock('../../../src/shared/utils', () => ({ logDebug_ACU: vi.fn(), logError_ACU: vi.fn(), logWarn_ACU: vi.fn(), isSummaryOrOutlineTable_ACU: vi.fn() }));
vi.mock('../../../src/service/worldbook/pipeline', () => ({ loadAllChatMessages_ACU: vi.fn(), updateReadableLorebookEntry_ACU: vi.fn() }));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  getStorageProvider: vi.fn(() => ({ getCurrentData: vi.fn() })),
  ensureStorageProviderReady_ACU: (...args: any[]) => m.ensureStorageReady(...args),
  isStorageRuntimeBusyOrUnready_ACU: (...args: any[]) => m.isStorageBusyOrUnready(...args),
}));
vi.mock('../../../src/service/table/table-service', () => ({
  isJsonTableLoadInFlight_ACU: (...args: any[]) => m.isJsonTableLoadInFlight(...args),
  waitForJsonTableLoadIdle_ACU: (...args: any[]) => m.waitForJsonTableLoadIdle(...args),
}));
vi.mock('../../../src/shared/env', () => ({
  topLevelWindow_ACU: {
    AutoCardUpdaterAPI: {
      _notifyTableFillStart: (...args: any[]) => m.notifyTableFillStart(...args),
      _notifyTableUpdate: (...args: any[]) => m.notifyTableUpdate(...args),
    },
  },
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-config', () => ({ purgeOldLayerData_ACU: vi.fn() }));
vi.mock('../../../src/service/table/update-orchestrator', () => ({
  processGroupedRuntimeChunk_ACU: m.grouped,
  executeAutoFillStagingGroups_ACU: m.staging,
  refreshCommittedWorldbook_ACU: m.refreshCommittedWorldbook,
}));
vi.mock('../../../src/service/table/native-swipe-table', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/service/table/native-swipe-table')>(),
  refillNativeSwipeTableCandidate_ACU: (...args: any[]) => m.refillSwipe(...args),
}));

import { formatNativeSwipeUnsupportedNotice_ACU } from '../../../src/service/table/native-swipe-table';
import { logWarn_ACU } from '../../../src/shared/utils';

async function settleMicrotasks() { await Promise.resolve(); await Promise.resolve(); }

describe('triggerAutomaticUpdateIfNeeded_ACU 逐次串行调度', () => {
  beforeEach(() => {
    m.wasStopped = false;
    m.contentGenerationActive = false;
    m.chatKey = 'chat-a';
    m.isolationKey = '';
    m.tableData = { sheet_0: {} };
    m.sqlite = true;
    m.showToast.mockReset();
    m.updateTask.mockReset();
    m.endTask.mockReset();
    m.beginTask.mockReset().mockReturnValue({ update: m.updateTask, end: m.endTask });
    m.grouped.mockReset();
    m.staging.mockReset();
    m.refreshCommittedWorldbook.mockReset().mockResolvedValue([]);
    m.abortRequests.mockReset();
    m.notifyTableFillStart.mockReset();
    m.notifyTableUpdate.mockReset();
    m.hasActiveTemplateReconcile.mockReset().mockReturnValue(false);
    m.waitForTemplateReconcile.mockReset().mockResolvedValue(undefined);
    m.isStorageBusyOrUnready.mockReset().mockReturnValue(false);
    m.ensureStorageReady.mockReset().mockResolvedValue({});
    m.isJsonTableLoadInFlight.mockReset().mockReturnValue(false);
    m.waitForJsonTableLoadIdle.mockReset().mockResolvedValue(undefined);
    m.executePlan.mockReset();
    m.logSkip.mockReset();
    m.buildPlan.mockReset();
    m.getChat.mockReset();
    m.getChat.mockReturnValue([{ is_user: true }, { is_user: false }]);
    m.preCheck = null;
  });

  it('自动开关关闭时记录原因且不执行填表', async () => {
    m.preCheck = { canProceed: false, reason: 'Auto update is disabled via settings.', code: 'auto_update_disabled' };
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    await triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    expect(m.logSkip).toHaveBeenCalledWith('preconditions_failed', expect.objectContaining({
      preconditionReason: 'auto_update_disabled',
    }));
    // fail-closed：前置检查失败时只记录一次 skip，不构建也不执行更新计划。
    expect(m.logSkip).toHaveBeenCalledTimes(1);
    expect(m.buildPlan).not.toHaveBeenCalled();
    expect(m.executePlan).not.toHaveBeenCalled();
  });

  it('自动入口最终世界书刷新失败时只报告告警，不重跑计划或误报提交失败', async () => {
    const message = '表格已保存，但世界书刷新失败：FINAL_WORLD_BOOK_FAILED';
    const postCommitWarnings = [{ code: 'worldbook_sync_failed', message }];
    m.buildPlan.mockReturnValue({ tablesToUpdate: [{ sheetKey: 'sheet_0' }], updateGroups: { group_1: {} } });
    m.refreshCommittedWorldbook.mockResolvedValueOnce(postCommitWarnings);
    m.executePlan.mockImplementationOnce(async (_plan, _settings, _setUpdating, ops) => {
      const result = await ops.refreshData();
      expect(result).toEqual({ postCommitWarnings });
      return { success: true, failedGroups: 0, errors: [], postCommitWarnings };
    });
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    await triggerAutomaticUpdateIfNeeded_ACU();
    expect(m.executePlan).toHaveBeenCalledTimes(1);
    expect(m.refreshCommittedWorldbook).toHaveBeenCalledTimes(1);
    expect(m.refreshCommittedWorldbook).toHaveBeenCalledWith({ sheet_0: {} });
    expect(m.showToast.mock.calls).toEqual([['warning', message]]);
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it('使用实时聊天调度，无实际请求时静默，普通与跨边界填表首次调用才显示进度', async () => {
    const chat = [{ is_user: false }];
    m.getChat.mockReturnValue(chat);
    m.sqlite = false;
    m.executePlan.mockResolvedValue({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false });
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');

    await triggerAutomaticUpdateIfNeeded_ACU();
    expect(m.beginTask).not.toHaveBeenCalled();
    expect(m.showToast).not.toHaveBeenCalled();

    for (const sqlite of [false, true]) {
      m.sqlite = sqlite;
      const taskCount = m.beginTask.mock.calls.length;
      const runner = m.grouped;
      runner.mockImplementationOnce(async (_groups, _mode, options) => {
        options.onProgress({ phase: 'preparing' });
        expect(m.beginTask).toHaveBeenCalledTimes(taskCount);
        options.onProgress({ phase: 'calling_ai', attempt: 1, maxRetries: 1 });
        expect(m.beginTask).toHaveBeenCalledTimes(taskCount + 1);
        options.onProgress({ phase: 'calling_ai', attempt: 2, maxRetries: 2 });
        expect(m.beginTask).toHaveBeenCalledTimes(taskCount + 1);
        const action = m.beginTask.mock.calls[taskCount][1].action;
        expect(action.label).toBe('终止');
        action.run();
        expect(options.abortController.signal.aborted).toBe(true);
        return { success: true, failedGroups: [] };
      });
      m.executePlan.mockImplementationOnce(async (_plan, _settings, _setUpdating, ops) => {
        expect(ops.processStagingGroupedUpdates).toBeUndefined();
        const execute = ops.processGroupedUpdates;
        await execute([], 'auto_independent', {});
        return { failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false };
      });
      await triggerAutomaticUpdateIfNeeded_ACU();
      expect(m.endTask).toHaveBeenCalledTimes(taskCount + 1);
    }

    expect(m.buildPlan).toHaveBeenCalledWith(chat, expect.any(Object), expect.any(Object), '', expect.any(Object));
    expect(m.executePlan).toHaveBeenCalledTimes(3);
    expect(m.abortRequests).toHaveBeenCalledTimes(2);
    expect(m.showToast.mock.calls.some(call => call[0] === 'info')).toBe(false);
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it('没有到期表时仍按需返回，不强制执行填表', async () => {
    m.buildPlan.mockReturnValue({ tablesToUpdate: [], updateGroups: {} });
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');

    await Promise.all([
      triggerAutomaticUpdateIfNeeded_ACU(),
      triggerAutomaticUpdateIfNeeded_ACU(),
      triggerAutomaticUpdateIfNeeded_ACU(),
    ]);

    expect(m.logSkip).toHaveBeenCalledWith('no_tables_due', expect.objectContaining({ aiFloorCount: 1 }));
    expect(m.executePlan).not.toHaveBeenCalled();
    expect(m.beginTask).not.toHaveBeenCalled();
    expect(m.showToast).not.toHaveBeenCalled();
  });

  it('执行中到达多个触发时逐次按 FIFO 执行，不合并也不并发', async () => {
    let releaseFirst!: () => void;
    let releaseFollowUp!: () => void;
    m.executePlan
      .mockImplementationOnce(() => new Promise(resolve => { releaseFirst = () => resolve({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false }); }))
      .mockImplementationOnce(() => new Promise(resolve => { releaseFollowUp = () => resolve({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false }); }))
      .mockResolvedValue({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false });

    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const first = triggerAutomaticUpdateIfNeeded_ACU({ runId: 'first' });
    await settleMicrotasks();
    const second = triggerAutomaticUpdateIfNeeded_ACU({ runId: 'second' });
    const third = triggerAutomaticUpdateIfNeeded_ACU({ runId: 'third' });
    expect(m.executePlan).toHaveBeenCalledTimes(1);

    releaseFirst();
    await first;
    await settleMicrotasks();
    expect(m.executePlan).toHaveBeenCalledTimes(2);
    releaseFollowUp();
    await Promise.all([second, third]);
    expect(m.executePlan).toHaveBeenCalledTimes(3);
    expect(m.buildPlan.mock.calls.map(call => call[4].runId)).toEqual(['first', 'second', 'third']);
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it('当前请求停止并失败时仍执行已接收的后续调度', async () => {
    let releaseFirst!: () => void;
    const error = new Error('当前填表已终止');
    m.executePlan.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      releaseFirst = () => reject(error);
    })).mockResolvedValue({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false });

    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const first = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    const second = triggerAutomaticUpdateIfNeeded_ACU();
    m.wasStopped = true;

    const rejected = expect(first).rejects.toThrow(error);
    releaseFirst();
    await rejected;
    await second;

    expect(m.executePlan).toHaveBeenCalledTimes(2);
    expect(m.logSkip).toHaveBeenCalledWith('execution_failed', expect.objectContaining({ stage: 'dispatch' }));
    expect(m.logSkip).toHaveBeenCalledTimes(1);
  });

  it.each(['chat', 'isolation', 'array', 'epoch'] as const)('正文接收任务等待期间 %s 变化，不在新作用域执行', async changed => {
    let releaseFirst!: () => void;
    let epoch = 0;
    m.executePlan.mockImplementationOnce(() => new Promise(resolve => {
      releaseFirst = () => resolve({ failedGroups: 0, errors: [], autoMergeTriggered: false, autoMergeSuccess: false });
    }));
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const first = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    const queued = triggerAutomaticUpdateIfNeeded_ACU(undefined, {
      eventType: 'CHARACTER_MESSAGE_RENDERED', messageId: 1,
      chatKey: m.chatKey, isolationKey: m.isolationKey,
      isCurrentChat: () => epoch === 0,
    });
    if (changed === 'chat') m.chatKey = 'chat-b';
    if (changed === 'isolation') m.isolationKey = 'another-isolation';
    if (changed === 'array') m.getChat.mockReturnValue([{ is_user: false }]);
    if (changed === 'epoch') ++epoch;

    releaseFirst();
    await Promise.all([first, queued]);

    expect(m.executePlan).toHaveBeenCalledOnce();
    expect(m.buildPlan).toHaveBeenCalledOnce();
    expect(m.logSkip).toHaveBeenCalledExactlyOnceWith('chat_changed', expect.objectContaining({
      eventType: 'CHARACTER_MESSAGE_RENDERED', chatKey: 'chat-a', isolationKey: '', stage: 'dequeue',
    }));
  });
  it('消息交付后的填表不依赖生成计数，残留上下文不阻断执行', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    m.contentGenerationActive = true;
    m.executePlan.mockResolvedValue({ failedGroups: 0, errors: [] });
    await triggerAutomaticUpdateIfNeeded_ACU(undefined, { eventType: 'MESSAGE_RECEIVED', messageId: 1 });
    expect(m.buildPlan).toHaveBeenCalledOnce();
    expect(m.executePlan).toHaveBeenCalledOnce();
    expect(m.beginTask).not.toHaveBeenCalled();
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it.each(['重新生成', '删楼', '停止生成'])('%s 作废已排队的旧填表任务，不阻断后续新通知', async action => {
    const { triggerAutomaticUpdateIfNeeded_ACU, cancelPendingAutoFillEvent_ACU, captureAutoFillEventScope_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    let releaseFirst!: () => void;
    m.executePlan.mockImplementationOnce(() => new Promise(resolve => {
      releaseFirst = () => resolve({ failedGroups: 0, errors: [] });
    })).mockResolvedValue({ failedGroups: 0, errors: [] });
    const first = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    const oldScope = captureAutoFillEventScope_ACU();
    const queued = triggerAutomaticUpdateIfNeeded_ACU(undefined, { eventType: action, isCurrentEvent: oldScope });
    cancelPendingAutoFillEvent_ACU();
    expect(oldScope()).toBe(false);
    releaseFirst();
    await Promise.all([first, queued]);
    expect(m.buildPlan).toHaveBeenCalledOnce();
    expect(m.executePlan).toHaveBeenCalledOnce();
    expect(m.logSkip).toHaveBeenCalledExactlyOnceWith('generation_changed', expect.objectContaining({ stage: 'dequeue' }));
    expect(m.abortRequests).not.toHaveBeenCalled();
    await triggerAutomaticUpdateIfNeeded_ACU();
    expect(m.executePlan).toHaveBeenCalledTimes(2);
  });

  it('出队前聊天重载作废代次，不执行旧任务', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU, cancelPendingAutoFillEvent_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const queued = triggerAutomaticUpdateIfNeeded_ACU();
    cancelPendingAutoFillEvent_ACU();
    await queued;
    expect(m.buildPlan).not.toHaveBeenCalled();
    expect(m.executePlan).not.toHaveBeenCalled();
    expect(m.logSkip).toHaveBeenCalledExactlyOnceWith('generation_changed', expect.objectContaining({ stage: 'dequeue' }));
  });

  it('接收时捕获的旧作用域在入队前已失效，不重新建立填表任务', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU, captureAutoFillEventScope_ACU, cancelPendingAutoFillEvent_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const oldScope = captureAutoFillEventScope_ACU();
    cancelPendingAutoFillEvent_ACU();
    await triggerAutomaticUpdateIfNeeded_ACU(undefined, { isCurrentEvent: oldScope });
    expect(m.buildPlan).not.toHaveBeenCalled();
    expect(m.executePlan).not.toHaveBeenCalled();
    expect(m.logSkip).toHaveBeenCalledExactlyOnceWith('generation_changed', expect.objectContaining({ stage: 'enqueue' }));
  });

  it.each(['processUpdates', 'processGroupedUpdates', 'sqliteGroupedUpdates'] as const)('%s 委托前删楼使任务失效，不启动新请求且不全局取消', async operation => {
    const { triggerAutomaticUpdateIfNeeded_ACU, cancelPendingAutoFillEvent_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    m.sqlite = operation !== 'processGroupedUpdates';
    m.executePlan.mockImplementationOnce(async (_plan, _settings, _setUpdating, ops, _performance, controller) => {
      cancelPendingAutoFillEvent_ACU();
      const result = await ops[operation === 'sqliteGroupedUpdates' ? 'processGroupedUpdates' : operation]([], 'auto_independent', {});
      if (operation === 'processUpdates') expect(result).toBe(false);
      else expect(result).toEqual({ success: false, aborted: true, failedGroups: [] });
      expect(controller.signal.aborted).toBe(true);
      return { failedGroups: 0, errors: [], aborted: true };
    });
    await triggerAutomaticUpdateIfNeeded_ACU();
    expect(m.grouped).not.toHaveBeenCalled();
    expect(m.staging).not.toHaveBeenCalled();
    expect(m.beginTask).not.toHaveBeenCalled();
    expect(m.abortRequests).not.toHaveBeenCalled();
    expect(m.logSkip).toHaveBeenCalledWith('generation_changed', expect.objectContaining({ stage: expect.stringMatching(/^process_/) }));
  });

  it('模板协调在途（新聊天首次建表 rekey 窗口）时等待协调收敛后再构建更新计划', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const reconciledData = { sheet_rekeyed_1: { name: '重要人物表' } };
    let reconciling = true;
    let releaseReconcile!: () => void;
    m.tableData = { sheet_old_0: { name: '重要人物表' } };
    m.hasActiveTemplateReconcile.mockImplementation(() => reconciling);
    m.waitForTemplateReconcile.mockImplementation(() => new Promise<void>(resolve => {
      releaseReconcile = () => {
        reconciling = false;
        m.tableData = reconciledData;
        resolve();
      };
    }));
    m.buildPlan.mockImplementation((_chat: any, data: any) => (
      data?.sheet_rekeyed_1
        ? { tablesToUpdate: [{ sheetKey: 'sheet_rekeyed_1' }], updateGroups: { group_1: {} } }
        : { tablesToUpdate: [], updateGroups: {} }
    ));
    m.executePlan.mockResolvedValue({ success: true, failedGroups: 0, errors: [] });

    const run = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    expect(m.waitForTemplateReconcile).toHaveBeenCalledTimes(1);
    expect(m.buildPlan).not.toHaveBeenCalled();

    releaseReconcile();
    await run;

    expect(m.buildPlan).toHaveBeenCalledWith(expect.any(Array), reconciledData, expect.any(Object), '', expect.any(Object));
    expect(m.executePlan).toHaveBeenCalledTimes(1);
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it('SQLite 运行时重载将内存表临时置空时等待重载完成后再调度，不误判 no_tables_due', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    const hydratedData = { sheet_0: { name: '重要人物表' } };
    let reloading = true;
    let releaseReload!: () => void;
    m.sqlite = true;
    m.tableData = null;
    m.isStorageBusyOrUnready.mockImplementation(() => reloading);
    m.isJsonTableLoadInFlight.mockImplementation(() => reloading);
    m.ensureStorageReady.mockImplementation(() => new Promise(resolve => {
      releaseReload = () => {
        reloading = false;
        m.tableData = hydratedData;
        resolve({});
      };
    }));
    m.buildPlan.mockImplementation((_chat: any, data: any) => (
      data?.sheet_0
        ? { tablesToUpdate: [{ sheetKey: 'sheet_0' }], updateGroups: { group_1: {} } }
        : { tablesToUpdate: [], updateGroups: {} }
    ));
    m.executePlan.mockResolvedValue({ success: true, failedGroups: 0, errors: [] });

    const run = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    expect(m.ensureStorageReady).toHaveBeenCalledTimes(1);
    expect(m.buildPlan).not.toHaveBeenCalled();

    releaseReload();
    await run;

    expect(m.buildPlan).toHaveBeenCalledWith(expect.any(Array), hydratedData, expect.any(Object), '', expect.any(Object));
    expect(m.executePlan).toHaveBeenCalledTimes(1);
    expect(m.logSkip).not.toHaveBeenCalled();
  });

  it('等待模板协调或存储重载期间发生重生成/切聊天时直接中止，不再构建计划', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU, cancelPendingAutoFillEvent_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    let reconciling = true;
    let releaseReconcile!: () => void;
    m.hasActiveTemplateReconcile.mockImplementation(() => reconciling);
    m.waitForTemplateReconcile.mockImplementation(() => new Promise<void>(resolve => {
      releaseReconcile = () => {
        reconciling = false;
        resolve();
      };
    }));

    const run = triggerAutomaticUpdateIfNeeded_ACU();
    await settleMicrotasks();
    cancelPendingAutoFillEvent_ACU();
    releaseReconcile();
    await run;

    expect(m.buildPlan).not.toHaveBeenCalled();
    expect(m.executePlan).not.toHaveBeenCalled();
    expect(m.logSkip).toHaveBeenCalledExactlyOnceWith('generation_changed', expect.objectContaining({
      stage: 'template_reconcile_wait',
    }));
  });

  it('自动填表进入执行阶段时仅触发一次 _notifyTableFillStart 通知', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    m.sqlite = false;
    m.buildPlan.mockReturnValue({ tablesToUpdate: [{ sheetKey: 'sheet_0' }], updateGroups: { group_1: {} } });
    m.grouped.mockImplementationOnce(async (_groups: any, _mode: any, options: any) => {
      options.onProgress({ phase: 'calling_ai', attempt: 1, maxRetries: 1 });
      return { success: true, failedGroups: [] };
    });
    m.executePlan.mockImplementationOnce(async (_plan: any, _settings: any, setUpdating: any, ops: any) => {
      setUpdating(true);
      await ops.processGroupedUpdates([], 'auto_independent', {});
      setUpdating(false);
      return { success: true, failedGroups: 0, errors: [] };
    });

    await triggerAutomaticUpdateIfNeeded_ACU();

    expect(m.notifyTableFillStart).toHaveBeenCalledTimes(1);
  });

  it('自动填表入队起至调度结束全程持有 schedulingPending 占位，防止外部扩展在 fill-mode 准备期撞窗', async () => {
    const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
    m.schedulingPending = 0;
    let releasePlan!: () => void;
    let seenDuringExecute = 0;
    m.executePlan.mockImplementationOnce(async () => {
      seenDuringExecute = m.schedulingPending;
      await new Promise<void>(resolve => { releasePlan = resolve; });
      return { success: true, failedGroups: 0, errors: [] };
    });

    const run = triggerAutomaticUpdateIfNeeded_ACU();
    expect(m.schedulingPending).toBe(1);
    await settleMicrotasks();
    expect(seenDuringExecute).toBe(1);
    releasePlan();
    await run;
    expect(m.schedulingPending).toBe(0);
  });

  describe('原生 Swipe 重填分支', () => {
    const nativeSwipe = { index: 1, message: { is_user: false }, slot: 1, previousBody: 'A' };

    it.each(['unsupported_archive_stale', 'unsupported_candidate_not_registered'] as const)('拒绝原因 %s 按共享文案提示', async reason => {
      m.refillSwipe.mockReset().mockResolvedValueOnce(reason);
      const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
      await triggerAutomaticUpdateIfNeeded_ACU(undefined, { nativeSwipe });
      expect(m.refillSwipe).toHaveBeenCalledOnce();
      expect(m.executePlan).not.toHaveBeenCalled();
      expect(m.showToast).toHaveBeenCalledExactlyOnceWith('info', formatNativeSwipeUnsupportedNotice_ACU(reason), '数据库');
    });

    it('普通异常透传原因并记录错误对象', async () => {
      const error = new Error('请先保存表格改动，再切换 Swipe。');
      m.refillSwipe.mockReset().mockRejectedValueOnce(error);
      const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
      await triggerAutomaticUpdateIfNeeded_ACU(undefined, { nativeSwipe });
      expect(logWarn_ACU).toHaveBeenCalledWith('[Swipe] 本次 Swipe 填表未完成。', error);
      expect(m.showToast).toHaveBeenCalledExactlyOnceWith(
        'warning', '本次 Swipe 填表未完成，请确认当前候选和表格。原因：请先保存表格改动，再切换 Swipe。', '数据库');
    });

    it('AbortError 静默', async () => {
      vi.mocked(logWarn_ACU).mockClear();
      m.refillSwipe.mockReset().mockRejectedValueOnce(new DOMException('Swipe 候选已变更。', 'AbortError'));
      const { triggerAutomaticUpdateIfNeeded_ACU } = await import('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger');
      await triggerAutomaticUpdateIfNeeded_ACU(undefined, { nativeSwipe });
      expect(m.showToast).not.toHaveBeenCalled();
      expect(logWarn_ACU).not.toHaveBeenCalled();
    });
  });

});
