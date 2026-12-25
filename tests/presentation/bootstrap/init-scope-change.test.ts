// @vitest-environment jsdom
/**
 * tests/presentation/bootstrap/init-scope-change.test.ts
 * 验证 R2A 问题 5：init.ts 两条链路（CHAT_CHANGED 延迟刷新、initWithChatId）
 * 遇到 scopeChanged 时的正确行为：
 * - 不走冷 reloadStorageProvider；
 * - 不向 reconcileCurrentChatFillModeOnOpen_ACU 传 tableLoaded:true；
 * - 不继续向量预热；
 * - initWithChatId 后面与本次加载结果无关的收尾初始化照常完成；
 * - A→B→A 快速切回时，旧 A1 的延迟回调跳过，由最新的 A2 延迟回调为 A 填充数据。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  listeners: new Map<string, Array<(...args: any[]) => any>>(),
  api: {
    chat: [{ is_user: false, mes: 'hello' }] as any[],
    chatId: 'chat-A',
    eventTypes: {
      CHAT_CHANGED: 'CHAT_CHANGED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      MESSAGE_EDITED: 'MESSAGE_EDITED',
      MESSAGE_UPDATED: 'MESSAGE_UPDATED',
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      CHARACTER_MESSAGE_RENDERED: 'CHARACTER_MESSAGE_RENDERED',
      GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
      GENERATION_STARTED: 'GENERATION_STARTED',
      GENERATION_ENDED: 'GENERATION_ENDED',
      GENERATION_STOPPED: 'GENERATION_STOPPED',
    },
    eventSource: {
      on: vi.fn((event: string, fn: (...args: any[]) => any) => {
        const list = m.listeners.get(event) ?? [];
        list.push(fn);
        m.listeners.set(event, list);
      }),
      makeFirst: vi.fn(),
      makeLast: vi.fn(),
      emit: vi.fn(),
    },
  } as any,
  currentChatKey: 'chat-A',
  isSqlite: true,
  refreshMergedWithUI: vi.fn(),
  reloadStorageProvider: vi.fn(),
  hydrateSnapshot: vi.fn(),
  disposeStorageProvider: vi.fn(),
  reconcileFillMode: vi.fn(),
  preloadVector: vi.fn(),
  restoreFlushQueue: vi.fn(),
  captureVault: vi.fn(),
  notifyReloaded: vi.fn(),
  resetScript: vi.fn(),
  loadPreset: vi.fn(),
  ensureNoBridge: vi.fn(),
}));

vi.mock('../../../src/shared/host-api', () => ({ SillyTavern_API_ACU: m.api, jQuery_API_ACU: vi.fn(() => ({ length: 0 })) }));
vi.mock('../../../src/shared/env', () => ({ topLevelWindow_ACU: { AutoCardUpdaterAPI: { _notifyTableUpdate: vi.fn() } } }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: vi.fn() }));
vi.mock('../../../src/shared/utils', () => ({
  cleanChatName_ACU: vi.fn((name: string) => String(name || '').trim()),
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-connect', () => ({
  attemptToLoadCoreApis_ACU: vi.fn(() => true),
  handleContentOptimizationEvent_ACU: vi.fn(),
  cancelPendingContentOptimizationEvent_ACU: vi.fn(),
  captureContentOptimizationEventScope_ACU: () => () => true,
}));
vi.mock('../../../src/presentation/triggers/settings-ui-sync/settings-ui-trigger', () => ({
  triggerAutomaticUpdateIfNeeded_ACU: vi.fn(),
  cancelPendingAutoFillEvent_ACU: vi.fn(),
  captureAutoFillEventScope_ACU: () => () => true,
}));
vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  ensureInitialSeedCheckpoint_ACU: vi.fn(),
  handleChatCompletionReady_ACU: vi.fn(),
  loadPresetAndCleanCharacterData_ACU: (...args: any[]) => m.loadPreset(...args),
}));
vi.mock('../../../src/service/runtime/state-manager', () => ({
  chatMutationDebounceTimer_ACU: null,
  _set_chatMutationDebounceTimer_ACU: vi.fn(),
  _set_wasStoppedByUser_ACU: vi.fn(),
  generationGate_ACU: { activeGenerations: [], generationSeq: 0 },
  hasActiveContentGeneration_ACU: () => false,
  get currentChatFileIdentifier_ACU() { return m.currentChatKey; },
  currentJsonTableData_ACU: null,
  getCurrentIsolationKey_ACU: () => '',
  isAutoUpdatingCard_ACU: false,
  autoFillSchedulingPendingCount_ACU: 0,
  discardLatestGenerationContext_ACU: vi.fn(),
  discardGenerationContextBySeq_ACU: vi.fn(),
  clearUserSendIntent_ACU: vi.fn(),
  markUserSendIntent_ACU: vi.fn(),
  isProcessing_Plot_ACU: false,
  isQuietLikeGeneration_ACU: () => false,
  isRecentUserSendIntent_ACU: vi.fn(),
  loopState_ACU: { isLooping: false },
  recordGenerationContext_ACU: vi.fn(),
  recordLastUserSend_ACU: vi.fn(),
  settings_ACU: { plotSettings: {} },
  consumeGenerationContextForEnded_ACU: vi.fn(),
  evaluatePlotForGeneration_ACU: vi.fn(),
  shouldProcessPlotForGeneration_ACU: vi.fn(() => false),
  shouldProcessSummaryVectorIndexForGeneration_ACU: vi.fn(() => false),
  _set_allChatMessages_ACU: vi.fn(),
  _set_currentChatFileIdentifier_ACU: vi.fn((v: string) => { m.currentChatKey = v; }),
  _set_currentJsonTableData_ACU: vi.fn(),
  _set_independentTableStates_ACU: vi.fn(),
  acquirePlotProcessing_ACU: vi.fn(() => null),
  releasePlotProcessing_ACU: vi.fn(),
  _set_lastTotalAiMessages_ACU: vi.fn(),
  _set_tempPlotToSave_ACU: vi.fn(),
}));
vi.mock('../../../src/service/settings/settings-service', () => ({
  applyTemplateScopeForCurrentChat_ACU: vi.fn(),
  loadSettings_ACU: vi.fn(),
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  resetScriptStateForNewChat_ACU: (...args: any[]) => m.resetScript(...args),
}));
vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({
  resetPlotAgentWorldbookSessionSnapshot_ACU: vi.fn(),
}));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({
  loadAgentWorldbookRuntimeControl_ACU: vi.fn(async () => {}),
  getAgentWorldbookRuntimeRevision_ACU: vi.fn(() => 1),
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: (...args: any[]) => m.reloadStorageProvider(...args),
  disposeStorageProvider: (...args: any[]) => m.disposeStorageProvider(...args),
  getRuntimeLifecycleEpoch_ACU: vi.fn(() => 1),
  hydrateStorageProviderFromSnapshot_ACU: (...args: any[]) => m.hydrateSnapshot(...args),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({
  isSqliteMode: vi.fn(() => m.isSqlite),
}));
vi.mock('../../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: (...args: any[]) => m.refreshMergedWithUI(...args),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
  reconcileCurrentChatFillModeOnOpen_ACU: (...args: any[]) => m.reconcileFillMode(...args),
}));
vi.mock('../../../src/service/vector/summary-vector-index-cache-service', () => ({
  preloadSummaryVectorIndexCacheForCurrentChat_ACU: (...args: any[]) => m.preloadVector(...args),
}));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU: (...args: any[]) => m.restoreFlushQueue(...args),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => true,
  getVectorPipelinePlanForCurrentChat_ACU: () => null,
}));
vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  captureCheckpointVaultForCurrentChat_ACU: (...args: any[]) => m.captureVault(...args),
  installCheckpointDeleteGuard_ACU: vi.fn(),
}));
vi.mock('../../../src/shared/chat-runtime-reload-signal', () => ({
  notifyChatRuntimeReloaded_ACU: (...args: any[]) => m.notifyReloaded(...args),
}));
vi.mock('../../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: (...args: any[]) => m.ensureNoBridge(...args),
}));
vi.mock('../../../src/service/table/storage-frame-v2-replay', () => ({
  bumpTableReplayGeneration_ACU: vi.fn(),
}));
vi.mock('../../../src/data/gateways/chat-gateway', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/chat-gateway')>();
  return {
    ...actual,
    forceFlushChatSave_ACU: vi.fn(async () => {}),
    saveChatToHost_ACU: vi.fn(async () => {}),
  };
});

describe('R2A 问题5：init.ts 两条链路遇 scopeChanged 与快速切回', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    m.listeners.clear();
    m.api.chat = [{ is_user: false, mes: 'hello' }];
    m.api.chatId = 'chat-A';
    m.currentChatKey = 'chat-A';
    m.isSqlite = true;
    m.refreshMergedWithUI.mockResolvedValue({
      mergedData: null,
      fromTemplateFallback: false,
      integrityFixed: false,
      removedNullRowCount: 0,
      canonicalIssues: [],
      degraded: false,
      nullRowCleanupPersisted: 'skipped_no_changes',
      scopeChanged: true,
    });
    m.reloadStorageProvider.mockResolvedValue({ ok: true, degraded: false });
    m.hydrateSnapshot.mockResolvedValue({ ok: true, degraded: false });
    m.reconcileFillMode.mockResolvedValue({ record: null });
    m.preloadVector.mockResolvedValue({ success: true, skipped: false, chunkCount: 0 });
    m.restoreFlushQueue.mockResolvedValue(0);
    m.resetScript.mockImplementation(async (name: string) => { m.currentChatKey = name; });
    m.loadPreset.mockResolvedValue(undefined);
    m.ensureNoBridge.mockResolvedValue({ ok: true });
    document.body.innerHTML = '<button id="send_but"></button><textarea id="send_textarea"></textarea>';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  it('CHAT_CHANGED 延迟刷新收到 scopeChanged 时，不走冷 reload、不传 tableLoaded:true、不继续向量预热', async () => {
    const { mainInitialize_ACU } = await import('../../../src/presentation/bootstrap/init');
    await mainInitialize_ACU();

    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0];
    expect(chatChangedHandler).toBeTypeOf('function');

    await chatChangedHandler!('chat-A');
    await vi.advanceTimersByTimeAsync(1200);

    expect(m.refreshMergedWithUI).toHaveBeenCalledTimes(1);
    expect(m.reloadStorageProvider).not.toHaveBeenCalled();
    expect(m.reconcileFillMode).not.toHaveBeenCalled();
    expect(m.preloadVector).not.toHaveBeenCalled();
    expect(m.restoreFlushQueue).not.toHaveBeenCalled();
  });

  it('initWithChatId 收到 scopeChanged 时，不走冷 reload、不传 tableLoaded:true，但后续不依赖本次加载的初始化照常完成', async () => {
    const { mainInitialize_ACU } = await import('../../../src/presentation/bootstrap/init');
    await mainInitialize_ACU();

    // 触发 1000ms startupFallbackTimer -> initWithChatId('chat-A')
    await vi.advanceTimersByTimeAsync(1000);

    expect(m.refreshMergedWithUI).toHaveBeenCalledTimes(1);
    expect(m.reloadStorageProvider).not.toHaveBeenCalled();
    expect(m.reconcileFillMode).not.toHaveBeenCalled();
    // 后续与本次加载结果无关的收尾初始化照常完成
    expect(m.captureVault).toHaveBeenCalledTimes(1);
    expect(m.notifyReloaded).toHaveBeenCalledWith('chat-A');
  });

  it('CHAT_CHANGED A→B→A 快速切回时，A1 旧定时器跳过，只由最新 A2 延迟回调为 A 填充数据', async () => {
    m.refreshMergedWithUI.mockResolvedValue({
      mergedData: { mate: {}, sheet_a: { name: 'A表', content: [['row_id', '名'], ['1', '值']] } },
      fromTemplateFallback: false,
      integrityFixed: false,
      removedNullRowCount: 0,
      canonicalIssues: [],
      degraded: false,
      nullRowCleanupPersisted: 'skipped_no_changes',
    });

    const { mainInitialize_ACU } = await import('../../../src/presentation/bootstrap/init');
    await mainInitialize_ACU();
    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0]!;

    // t=0: 进入 A1
    await chatChangedHandler('chat-A');
    // t=200: 快速切到 B
    await vi.advanceTimersByTimeAsync(200);
    await chatChangedHandler('chat-B');
    // t=400: 快速切回 A2
    await vi.advanceTimersByTimeAsync(200);
    await chatChangedHandler('chat-A');

    // t=1200: A1 旧定时器到期，必须跳过不触发刷新
    await vi.advanceTimersByTimeAsync(800);
    expect(m.refreshMergedWithUI).not.toHaveBeenCalled();

    // t=1600: A2 新定时器到期，为 A 正常加载填充数据
    await vi.advanceTimersByTimeAsync(400);
    expect(m.refreshMergedWithUI).toHaveBeenCalledTimes(1);
    expect(m.hydrateSnapshot).toHaveBeenCalledTimes(1);
    expect(m.reconcileFillMode).toHaveBeenCalledWith({ tableLoaded: true });
    expect(m.notifyReloaded).toHaveBeenCalledWith('chat-A');
  });
});
