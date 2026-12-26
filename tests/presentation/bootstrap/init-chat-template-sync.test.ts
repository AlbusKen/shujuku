// @vitest-environment jsdom
/**
 * tests/presentation/bootstrap/init-chat-template-sync.test.ts
 *
 * R11：验证页面刷新直入聊天（走 initWithChatId 而非 CHAT_CHANGED）时：
 * - resetScriptStateForNewChat_ACU 内部调用 loadSettings_ACU() 将 TABLE_TEMPLATE_ACU 重置为全局模板后，
 *   initWithChatId 必须在刷新表格数据前调用 applyTemplateScopeForCurrentChat_ACU() 恢复当前聊天模板；
 * - 过程中不写聊天、不弹窗、不触发保存。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  listeners: new Map<string, Array<(...args: any[]) => any>>(),
  api: {
    chat: [{ is_user: false, mes: 'hello' }] as any[],
    chatId: 'chat-refresh-9-tables',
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
  callOrder: [] as string[],
  currentChatKey: 'chat-refresh-9-tables',
  applyTemplateScope: vi.fn(),
  saveChat: vi.fn(),
  showToastr: vi.fn(),
  resetScript: vi.fn(),
  loadPreset: vi.fn(),
  refreshMergedWithUI: vi.fn(),
}));

vi.mock('../../../src/shared/host-api', () => ({ SillyTavern_API_ACU: m.api, jQuery_API_ACU: vi.fn(() => ({ length: 0 })) }));
vi.mock('../../../src/shared/env', () => ({ topLevelWindow_ACU: { AutoCardUpdaterAPI: { _notifyTableUpdate: vi.fn() } } }));
vi.mock('../../../src/presentation/theme/toast', () => ({ showToastr_ACU: (...args: any[]) => m.showToastr(...args) }));
vi.mock('../../../src/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/utils')>()),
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
  applyTemplateScopeForCurrentChat_ACU: (...args: any[]) => {
    m.callOrder.push('applyTemplateScope');
    return m.applyTemplateScope(...args);
  },
  loadSettings_ACU: vi.fn(),
}));
vi.mock('../../../src/service/worldbook/injection-engine', () => ({
  resetScriptStateForNewChat_ACU: (...args: any[]) => {
    m.callOrder.push('resetScript');
    return m.resetScript(...args);
  },
}));
vi.mock('../../../src/service/agent/agent-worldbook-takeover', () => ({
  resetPlotAgentWorldbookSessionSnapshot_ACU: vi.fn(),
}));
vi.mock('../../../src/service/agent/agent-worldbook-config-meta', () => ({
  loadAgentWorldbookRuntimeControl_ACU: vi.fn(async () => {}),
  getAgentWorldbookRuntimeRevision_ACU: vi.fn(() => 1),
}));
vi.mock('../../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: vi.fn(),
  disposeStorageProvider: vi.fn(),
  getRuntimeLifecycleEpoch_ACU: vi.fn(() => 1),
  hydrateStorageProviderFromSnapshot_ACU: vi.fn(),
}));
vi.mock('../../../src/service/table/storage-mode', () => ({
  isSqliteMode: vi.fn(() => false),
}));
vi.mock('../../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: (...args: any[]) => {
    m.callOrder.push('refreshMerged');
    return m.refreshMergedWithUI(...args);
  },
}));
vi.mock('../../../src/service/fill-mode/fill-mode-reconcile', () => ({
  reconcileCurrentChatFillModeOnOpen_ACU: vi.fn(async () => ({ record: null })),
}));
vi.mock('../../../src/service/table/table-v2-recovery-service', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../../src/service/chat/checkpoint-delete-guard', () => ({
  captureCheckpointVaultForCurrentChat_ACU: vi.fn(),
  installCheckpointDeleteGuard_ACU: vi.fn(),
}));
vi.mock('../../../src/service/chat/material-checkpoint-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/service/chat/material-checkpoint-sync')>()),
  installMaterialCheckpointScheduler_ACU: vi.fn(),
}));
vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => m.api.chat,
  saveChatToHost_ACU: (...args: any[]) => m.saveChat(...args),
  forceFlushChatSave_ACU: vi.fn(async () => {}),
}));
vi.mock('../../../src/shared/chat-runtime-reload-signal', () => ({
  notifyChatRuntimeReloaded_ACU: vi.fn(),
}));
vi.mock('../../../src/service/continuation/continuation-runtime', () => ({
  getContinuationRuntime_ACU: vi.fn(),
}));
vi.mock('../../../src/service/continuation/host-generation-bridge-registry', () => ({
  getContinuationHostGenerationBridge_ACU: () => null,
}));
vi.mock('../../../src/service/simulation/simulation-runtime', () => ({
  createWorldSimulationCompletionIntentForCurrentChat_ACU: vi.fn(),
  getWorldSimulationRuntime_ACU: vi.fn(),
}));
vi.mock('../../../src/service/plot/plot-logic', () => ({
  markPlotIntercept_ACU: vi.fn(),
  shouldSkipPlotIntercept_ACU: vi.fn(() => false),
}));
vi.mock('../../../src/service/plot/plot-orchestrator', () => ({
  orchestrateTavernHelperHook_ACU: vi.fn(),
  orchestrateAfterCommandsStrategy1_ACU: vi.fn(),
  orchestrateAfterCommandsStrategy2_ACU: vi.fn(),
}));
vi.mock('../../../src/service/runtime/plot-runtime/plot-history-preset', () => ({
  flushPlotPendingSave_ACU: vi.fn(),
}));
vi.mock('../../../src/service/runtime/plot-runtime/plot-entry', () => ({
  isPlotPlanningInFlight_ACU: () => false,
}));
vi.mock('../../../src/presentation/components/plot-planning-ui', () => ({
  runOptimizationLogicWithUI_ACU: vi.fn(),
  abortActivePlotPlanning_ACU: vi.fn(),
}));
vi.mock('../../../src/presentation/components/summary-vector-index-ui', () => ({
  processSummaryVectorIndexBeforeGenerationWithUI_ACU: vi.fn(),
  shouldRebuildSummaryVectorIndexWithUI_ACU: vi.fn(),
  rebuildCurrentSummaryVectorIndexWithUI_ACU: vi.fn(),
}));
vi.mock('../../../src/service/vector/summary-vector-index-cache-service', () => ({
  preloadSummaryVectorIndexCacheForCurrentChat_ACU: vi.fn(),
}));
vi.mock('../../../src/service/vector/summary-vector-index-flush-queue', () => ({
  restoreSummaryVectorIndexFlushQueueForCurrentChat_ACU: vi.fn(),
}));
vi.mock('../../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => false,
  getVectorPipelinePlanForCurrentChat_ACU: () => null,
}));
vi.mock('../../../src/service/vector/summary-vector-index-realign-state', () => ({
  markSummaryVectorIndexDirtyForRealign_ACU: vi.fn(),
}));

import { mainInitialize_ACU } from '../../../src/presentation/bootstrap/init';

describe('R11：initWithChatId 启动/刷新恢复同步聊天模板', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    m.listeners.clear();
    m.callOrder = [];
    m.api.chat = [{ is_user: false, mes: '开场白' }];
    m.api.chatId = 'chat-refresh-9-tables';
    m.currentChatKey = 'chat-refresh-9-tables';
    m.resetScript.mockImplementation(async (name: string) => {
      m.currentChatKey = name;
    });
    m.loadPreset.mockResolvedValue(undefined);
    m.refreshMergedWithUI.mockResolvedValue({ mergedData: {}, degraded: false, scopeChanged: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('页面刷新直入有消息聊天（initWithChatId）应在 resetScript 后、refreshMerged 前重新应用聊天模板作用域，且无保存或额外弹窗', async () => {
    mainInitialize_ACU();
    m.showToastr.mockClear();

    await vi.advanceTimersByTimeAsync(1100);

    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
    expect(m.callOrder.indexOf('resetScript')).toBeLessThan(m.callOrder.indexOf('applyTemplateScope'));
    expect(m.callOrder.indexOf('applyTemplateScope')).toBeLessThan(m.callOrder.indexOf('refreshMerged'));
    expect(m.saveChat).not.toHaveBeenCalled();
    expect(m.showToastr).not.toHaveBeenCalled();
  });

  it('R12：initWithChatId 两个 await 期间收到 CHAT_CHANGED 切换聊天时，旧启动链路不得调用 applyTemplateScopeForCurrentChat_ACU', async () => {
    let resolveLoadPreset: (() => void) | null = null;
    m.loadPreset.mockImplementationOnce(() => new Promise<void>(resolve => {
      resolveLoadPreset = resolve;
    }));

    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolveLoadPreset).toBeTypeOf('function');

    // 启动期间用户切到另一个聊天（CHAT_CHANGED 更新 autoFillChatEpoch 与 currentChatFileIdentifier）
    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0];
    expect(chatChangedHandler).toBeTypeOf('function');
    m.api.chatId = 'chat-other-B';
    m.api.chat = [{ is_user: false, mes: '聊天B开场白' }];
    await chatChangedHandler!('chat-other-B');

    // 旧 initWithChatId('chat-refresh-9-tables') 的 loadPreset 此时才完成
    resolveLoadPreset!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // 在 CHAT_CHANGED 的 1200ms 延迟回调到期前，旧 initWithChatId 不得调用 applyTemplateScopeForCurrentChat_ACU
    expect(m.applyTemplateScope).not.toHaveBeenCalled();

    // 1200ms 后由新聊天的 CHAT_CHANGED 延迟回调正常应用模板
    await vi.advanceTimersByTimeAsync(1200);
    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
  });

  it('initWithChatId 两个 await 期间按宿主真实顺序切聊天清空（chatId 变为 B 且 chat 原地清空）时，不调用 applyTemplateScopeForCurrentChat_ACU', async () => {
    let resolveLoadPreset: (() => void) | null = null;
    m.loadPreset.mockImplementationOnce(() => new Promise<void>(resolve => {
      resolveLoadPreset = resolve;
    }));

    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolveLoadPreset).toBeTypeOf('function');

    // 真实酒馆 1.13.5 切换阶段 1：chatId 变为 B 的同时 chat 原地清空（无 await 间隔）
    m.api.chatId = 'chat-other-B';
    m.api.chat.length = 0;
    resolveLoadPreset!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(m.applyTemplateScope).not.toHaveBeenCalled();
  });

  it('initWithChatId 两个 await 期间按宿主真实顺序填入 B（CHAT_CHANGED 尚未到达）或单聊改名后，仍正常调用 applyTemplateScopeForCurrentChat_ACU', async () => {
    // 场景 1：A->B 阶段 2（chat 已原地填入 B 且 chatId 已是 B，但 CHAT_CHANGED 尚未到达）
    let resolveLoadPreset1: (() => void) | null = null;
    m.loadPreset.mockImplementationOnce(() => new Promise<void>(resolve => {
      resolveLoadPreset1 = resolve;
    }));

    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolveLoadPreset1).toBeTypeOf('function');

    m.api.chatId = 'chat-other-B';
    m.api.chat.splice(0, m.api.chat.length, { is_user: false, mes: '聊天B开场白' });
    resolveLoadPreset1!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);

    // 场景 2：单聊改名后 CHAT_CHANGED 尚未到达（chatId 已是新名，chat 仍是原聊天内容）
    m.applyTemplateScope.mockClear();
    m.api.chatId = 'chat-rename-src';
    m.api.chat = [{ is_user: false, mes: '原聊天开场白' }];
    m.currentChatKey = 'chat-rename-src';
    let resolveLoadPreset2: (() => void) | null = null;
    m.loadPreset.mockImplementationOnce(() => new Promise<void>(resolve => {
      resolveLoadPreset2 = resolve;
    }));

    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolveLoadPreset2).toBeTypeOf('function');

    m.api.chatId = 'chat-rename-dst';
    resolveLoadPreset2!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
  });

  it('CHAT_CHANGED 1200ms 延迟回调到期时宿主 chatId 暂时为空（如 getCharacters 刷新期间）仍正常加载并套用模板', async () => {
    mainInitialize_ACU();
    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0];
    expect(chatChangedHandler).toBeTypeOf('function');

    m.api.chatId = 'chat-A';
    m.api.chat = [{ is_user: false, mes: '聊天A开场白' }];
    await chatChangedHandler!('chat-A');

    // getCharacters() 期间 characters 被短暂清空导致 getCurrentChatId() 临时返回空，之后不再发 CHAT_CHANGED
    await vi.advanceTimersByTimeAsync(1100);
    m.api.chatId = '';
    await vi.advanceTimersByTimeAsync(200);

    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
    expect(m.refreshMergedWithUI).toHaveBeenCalledTimes(1);
  });

  it('聊天名为带尾随空格（chat-A.jsonl ）时，initWithChatId 与 CHAT_CHANGED 两条加载路径均正常套用模板', async () => {
    const trailingSpaceName = 'chat-A.jsonl ';
    m.resetScript.mockImplementation(async (name: string) => {
      // 对齐生产 resetScriptStateForNewChat_ACU：_set_currentChatFileIdentifier_ACU(cleanChatName_ACU(chatFileName))
      m.currentChatKey = String(name).replace(/\.jsonl$/, '').replace(/\.json$/, '');
    });

    // 路径 1：initWithChatId
    m.api.chatId = trailingSpaceName;
    m.api.chat = [{ is_user: false, mes: '尾随空格聊天开场白' }];
    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1100);
    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);

    // 路径 2：CHAT_CHANGED 1200ms 延迟回调
    m.applyTemplateScope.mockClear();
    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0];
    expect(chatChangedHandler).toBeTypeOf('function');
    await chatChangedHandler!(trailingSpaceName);
    await vi.advanceTimersByTimeAsync(1300);
    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
  });

  it.each([
    'backup.jsonl.jsonl',
    'save.json.json',
    'archive.jsonl.json',
  ])('双后缀聊天名（%s）时，initWithChatId 与 CHAT_CHANGED 均正常套用模板', async (chatName) => {
    m.resetScript.mockImplementation(async (name: string) => {
      m.currentChatKey = String(name).replace(/\.jsonl$/, '').replace(/\.json$/, '');
    });

    m.api.chatId = chatName;
    m.api.chat = [{ is_user: false, mes: `${chatName} 开场白` }];
    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1100);
    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);

    m.applyTemplateScope.mockClear();
    const chatChangedHandler = m.listeners.get('CHAT_CHANGED')?.[0];
    expect(chatChangedHandler).toBeTypeOf('function');
    await chatChangedHandler!(chatName);
    await vi.advanceTimersByTimeAsync(1300);
    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
  });

  it('R14：initWithChatId 聊天名带前导空格时，仍正常调用 applyTemplateScopeForCurrentChat_ACU', async () => {
    m.api.chatId = '  chat-leading-space.jsonl';
    m.api.chat = [{ is_user: false, mes: '带前导空格聊天开场白' }];
    m.resetScript.mockImplementation(async (name: string) => {
      // 对齐生产 resetScriptStateForNewChat_ACU：_set_currentChatFileIdentifier_ACU(cleanChatName_ACU(chatFileName))
      m.currentChatKey = String(name).replace(/\.jsonl$/, '').replace(/\.json$/, '');
    });

    mainInitialize_ACU();
    await vi.advanceTimersByTimeAsync(1100);

    expect(m.applyTemplateScope).toHaveBeenCalledTimes(1);
  });
});
