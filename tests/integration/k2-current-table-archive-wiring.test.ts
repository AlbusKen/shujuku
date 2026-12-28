/**
 * K2（步骤 3B-2）：以当前表格建立新存档接入换模板、可视化保存、手动填表、手动追平
 *
 * 覆盖：
 * 1. 自然复现：表格显示正常但操作前检查不通过（9 层兼容宽容回放、替换锚点后有日志）
 * 2. 自然复现：操作前检查通过，但模板切换模式判定为 blocked（旧版单对象 logEntries）
 * 3. 自然复现：操作前检查与切换模式均通过，但提交时历史检查被拦（patches-only 触发 at_or_after_root history_indeterminate）
 * 4. 整个操作最多改写一次历史（显式操作级状态传递，非模块级全局标记）与事后轻提示 / 失败如实说明
 * 5. 提交时必须保留拦截的两类情况（根前指向目标表的坏记录 before_root_target_corrupt；完好记录证明表存在但无可信数据 reveal_source_missing），
 *    以及操作前检查触发建档后再换模板仍不会把旧表当成新空表
 * 6. 可视化编辑器保存模板的两条分支（mate-only 与结构保存）、重新获取 baseRevision、草稿保护与基线不一致拦截
 * 7. K3 情形保持拦截且零写入（界面不一致、归并覆盖不同内容、部分读不出、全部读不出/只剩旧备份；文案不含「终止」）
 * 8. 手动填表、手动追平接入建档与成功后轻提示（有 N 条旧记录读不出，已留备份）；写后检查仍不通过停止不循环
 * 9. 自动填表不改写历史、不弹窗
 * 10. 期间切换聊天保护：新聊天的消息、运行时和界面均不变，如实说明原聊天是否已保存
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k2-chat-a',
    hostChatId: 'k2-chat-a',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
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
      autoUpdateThreshold: 1,
      autoUpdateBatchSize: 5,
      autoUpdateEnabled: true,
      vectorMemoryEnabled: false,
      apiMode: 'custom',
      apiConfig: { useMainApi: false, url: 'http://localhost', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: 'prompt' }],
      currentTemplatePresetName: '',
      templatePresets: {} as Record<string, any>,
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const callCustomOpenAI = vi.fn(async () => '<tableEdit>\ninsertRow(0, {"0": "AI新物品"})\n</tableEdit>');
  const refreshMergedDataAndNotify = vi.fn(async () => ({ degraded: false }));

  return {
    state,
    saveChatToHostStrict,
    reloadStorageProvider,
    callCustomOpenAI,
    refreshMergedDataAndNotify,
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
    saveChatToHost_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    saveChatToHostStrict_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
    getCurrentChatId_ACU: () => h.state.chatKey,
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
    get TABLE_TEMPLATE_ACU() { return h.state.tableTemplate; },
    _set_TABLE_TEMPLATE_ACU: vi.fn((next: string) => { h.state.tableTemplate = next; }),
    get allChatMessages_ACU() { return h.state.chat; },
    get coreApisAreReady_ACU() { return true; },
    get isAutoUpdatingCard_ACU() { return false; },
    _set_isAutoUpdatingCard_ACU: vi.fn(),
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

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.state.storageMode,
  isSqliteMode: () => h.state.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-storage-strategy', async importOriginal => ({
  pendingRuntimeReloadError_ACU: (await importOriginal<typeof import('../../src/service/table/table-storage-strategy')>()).pendingRuntimeReloadError_ACU,
  reloadStorageProvider: (...args: any[]) => h.reloadStorageProvider(...args),
  didSqliteFallbackAfterReload_ACU: () => false,
  getActiveStorageProvider: () => null,
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: (...args: any[]) => h.refreshMergedDataAndNotify(...args),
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

vi.mock('../../src/service/vector/summary-vector-index-rebuild-service', () => ({
  rebuildCurrentSummaryVectorIndexNow_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  ensureSummaryVectorMirrorAfterTableFill_ACU: vi.fn(async () => ({ success: true, skipped: true, indexedRowCount: 0, skippedRowCount: 0, chunkCount: 0, errors: [] })),
  snapshotSummaryVectorMirrorExcludingRowsNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
  publishSummaryVectorMirrorRowRemovalSnapshotNow_ACU: vi.fn(async () => ({ ok: true, skipped: true })),
}));

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate || null,
  };
});

vi.mock('../../src/service/settings/settings-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/settings/settings-service')>();
  return {
    ...actual,
    applyTemplateScopeForCurrentChat_ACU: vi.fn(() => ({ mode: 'chat_override' })),
    saveSettings_ACU: vi.fn(),
  };
});

import { buildStableSheetKeyCandidate_ACU } from '../../src/shared/sheet-identity';
import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  validateCurrentChatTableRecovery_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  assertSingleActiveFullCheckpointV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import {
  createV2HistoryRewriteState_ACU,
  prepareV2Recovery_ACU,
} from '../../src/service/table/table-v2-recovery-service';
import { resolveTemplateSwitchMode_ACU } from '../../src/service/table/template-switch-mode-resolver';
import {
  applyChatTemplateSnapshotWithReconciliation_ACU,
} from '../../src/service/template/template-preset-service';
import {
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processUpdatesBatch_ACU,
} from '../../src/service/table/update-orchestrator';
import {
  ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU,
} from '../../src/presentation-v2/composables/useTemplateRecoveryGuard';
import { runFollowGlobalTemplateFlow_ACU } from '../../src/presentation-v2/composables/templateFollowGlobalFlow';
import { setCurrentChatTemplateScopeState_ACU } from '../../src/service/template/chat-scope';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(name = '背包', rows: any[][] = [['1', '铁剑']], extras: Record<string, any> = {}) {
  return {
    uid: extras.uid || 'inv',
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: { ...(extras.sourceData || {}) },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo: extras.orderNo ?? 0,
    ...extras,
    ...(extras.sourceData ? { sourceData: { ...extras.sourceData } } : {}),
  };
}

function makeTableData(rows: any[][] = [['1', '铁剑']], extraSheets: Record<string, any> = {}) {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_0: makeSheet('背包', rows),
    ...extraSheets,
  } as any;
}

function aiMsg(storageFrame: any, tagExtras: Record<string, any> = {}, msgExtras: Record<string, any> = {}) {
  return {
    is_user: false,
    mes: 'AI reply',
    TavernDB_ACU_IsolatedData: {
      '': {
        _acu_storage_version: 2,
        ...(storageFrame !== undefined ? { storageFrame } : {}),
        ...tagExtras,
      },
    },
    ...msgExtras,
  };
}

function buildLegacySingletonLogChat(withPreRootCorrupt = false) {
  const messages: any[] = [];
  if (withPreRootCorrupt) {
    messages.push(aiMsg({ version: 2, logEntries: 'corrupt-pre-root-entry' }));
  }
  const offset = messages.length;
  messages.push(
    aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    }),
    aiMsg({
      version: 2,
      logEntries: {
        seq: 1,
        entryId: 'legacy-singleton-log',
        createdAt: 2,
        source: 'manual_fill',
        targetMessageIndex: offset + 1,
        aiFloor: offset + 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '钢盾'] }],
      },
    }),
  );
  return messages;
}

function buildPatchesOnlyLogChat() {
  return [
    aiMsg({
      version: 2,
      checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
      logEntries: [],
    }),
    aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: 'legacy-patches-only',
        createdAt: 2,
        source: 'manual_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        patches: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '银盾'] }],
      }],
    }),
  ];
}

function buildNineLayerCompatChat(withPreRootCorruptFrame = false) {
  const messages: any[] = [];
  if (withPreRootCorruptFrame) {
    messages.push(aiMsg({ version: 2, logEntries: 'corrupt-pre-root-entry' }));
  }
  const rootOffset = messages.length;
  messages.push(aiMsg({
    version: 2,
    checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
    logEntries: [],
  }));
  for (let i = 1; i <= 9; i += 1) {
    messages.push(aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: `legacy-meta-ddl-${i}`,
        createdAt: i + 1,
        source: 'manual_fill',
        targetMessageIndex: rootOffset + i,
        aiFloor: rootOffset + i + 1,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [
          { kind: 'meta_update', sheetKey: 'sheet_0', meta: { sourceData: { ddl: 'CREATE TABLE inv (row_id INTEGER PRIMARY KEY, name TEXT);' } } },
          { kind: 'row_upsert', sheetKey: 'sheet_0', rowId: String(i + 1), cells: [String(i + 1), `道具${i}`] },
        ],
      }],
    }));
  }
  return messages;
}

function buildReplacementAnchorChat() {
  return [
    aiMsg({
      version: 2,
      logEntries: [{
        seq: 0,
        entryId: 'fallback-anchor',
        createdAt: 1,
        source: 'system',
        targetMessageIndex: 0,
        aiFloor: 1,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'data_replace', data: makeTableData([['1', '铁剑']]), reason: 'checkpoint_fallback' }],
      }],
    }),
    aiMsg({
      version: 2,
      logEntries: [{
        seq: 1,
        entryId: 'after-anchor-upsert',
        createdAt: 2,
        source: 'manual_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: ['sheet_0'],
        changedSheetKeys: ['sheet_0'],
        groupKeys: [],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '秘银甲'] }],
      }],
    }),
  ];
}

function findSheetByName(data: Record<string, any> | null | undefined, name: string): any {
  if (!data) return undefined;
  return Object.entries(data)
    .filter(([key]) => key.startsWith('sheet_'))
    .map(([, value]) => value)
    .find(sheet => sheet?.name === name);
}

function resetHarness() {
  clearLiveReplayCache_ACU();
  setActivePinia(createPinia());
  __resetToastStoreForTests();
  h.state.chatKey = 'k2-chat-a';
  h.state.hostChatId = 'k2-chat-a';
  h.state.isolationKey = '';
  h.state.storageMode = 'native';
  h.state.chat = [];
  h.state.currentJsonTableData = null;
  h.state.tableTemplate = JSON.stringify(makeTableData([]));
  h.state.settings.manualUpdateContextDepth = 5;
  h.state.settings.manualUpdateBatchSize = 5;
  h.saveChatToHostStrict.mockReset();
  h.saveChatToHostStrict.mockResolvedValue(undefined);
  h.reloadStorageProvider.mockReset();
  h.reloadStorageProvider.mockResolvedValue({ ok: true, degraded: false });
  h.callCustomOpenAI.mockReset();
  h.callCustomOpenAI.mockResolvedValue('<tableEdit>\ninsertRow(0, {"0": "AI新物品"})\n</tableEdit>');
  h.refreshMergedDataAndNotify.mockReset();
  h.refreshMergedDataAndNotify.mockResolvedValue({ degraded: false });
}

describe('K2 自然复现与换模板 / 可视化保存 / 手动填表 / 手动追平接入', () => {
  beforeEach(resetHarness);

  it('自然复现 1（操作前检查不通过且无旧恢复计划）：9 层兼容回放显示正常时，操作前守卫自动建档且不弹损坏提示，原操作可继续', async () => {
    h.state.chat = buildNineLayerCompatChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    expect(displayed?.data.sheet_0.content).toHaveLength(11);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' })).success).toBe(false);
    expect((await prepareV2Recovery_ACU({ chat: h.state.chat, isolationKey: '' })).planId).toBeUndefined();

    const dialog = useDialogStore();
    const rewriteState = createV2HistoryRewriteState_ACU();
    const guardResult = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template', { rewriteState });

    expect(guardResult).toEqual({ success: true, dataWasReset: false });
    expect(rewriteState.rewriteUsed).toBe(true);
    expect(rewriteState.rewriteKind).toBe('current_table_archive');
    expect(dialog.active).toBeNull();
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'k2-after-precheck')).toBeNull();
    expect((await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' })).success).toBe(true);
  });

  it('自然复现 2（操作前检查通过但切换模式判定为 blocked）：旧版单对象日志换模板自动建档、重读基线与版本并成功引入新表，且有旧坏记录时返回轻提示', async () => {
    h.state.chat = buildLegacySingletonLogChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' })).toEqual({ success: true });
    expect(resolveTemplateSwitchMode_ACU(h.state.chat, '')).toMatchObject({ mode: 'blocked' });

    const rewriteState = createV2HistoryRewriteState_ACU();
    const targetTemplate = makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '主线']], { uid: 'quest', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_switch_singleton',
      presetName: '新预设',
      rewriteState,
    });

    expect(result.saved).toBe(true);
    expect(rewriteState.rewriteUsed).toBe(true);
    expect(rewriteState.unreadableOldRecordCount).toBe(1);
    expect((result as any).currentTableArchiveNotice).toContain('有 1 条旧记录读不出，已留备份');
    const after = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(after?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '钢盾']]);
    expect(findSheetByName(after?.data, '任务')?.name).toBe('任务');
  });

  it('自然复现 3（操作前检查与切换模式均通过，但提交时历史检查被拦）：patches-only 触发 at_or_after_root history_indeterminate 时自动建档并成功提交', async () => {
    h.state.chat = buildPatchesOnlyLogChat();
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    expect(await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' })).toEqual({ success: true });
    expect(resolveTemplateSwitchMode_ACU(h.state.chat, '')).toEqual({ mode: 'inherit' });

    const rewriteState = createV2HistoryRewriteState_ACU();
    const targetTemplate = makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_switch_patches_only',
      presetName: '任务预设',
      rewriteState,
    });

    expect(result.saved).toBe(true);
    expect(rewriteState.rewriteUsed).toBe(true);
    const after = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(after?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '银盾']]);
    expect(findSheetByName(after?.data, '任务')?.name).toBe('任务');
  });

  it('整个操作最多改写一次历史：操作前已消耗改写机会时，提交时再次被拦绝不再改写，停止并如实说明历史已改写并留有备份', async () => {
    h.state.chat = buildPatchesOnlyLogChat();
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    const chatBefore = JSON.stringify(h.state.chat);

    // 显式传入已消耗的操作级改写状态（模拟操作前已改写过一次）
    const usedState = createV2HistoryRewriteState_ACU();
    usedState.rewriteUsed = true;
    usedState.rewriteKind = 'current_table_archive';

    const targetTemplate = makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '初始任务']], { uid: 'quest', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_budget_exhausted',
      presetName: '预算已用尽',
      rewriteState: usedState,
    });

    expect(result.saved).toBe(false);
    expect(result.error).toContain('历史已以当前表格建立新存档并留有备份');
    expect(result.error).toContain('未完成');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('跟随全局流程：共用一次改写机会且有旧记录读不出时，仅在跟随全局成功后轻提示一次', async () => {
    h.state.chat = buildNineLayerCompatChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    const globalTemplate = makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '全局任务']], { uid: 'quest', orderNo: 1 }),
    });
    h.state.tableTemplate = JSON.stringify(globalTemplate);
    // 标记当前聊天存在 chat_override，使跟随全局会执行协调提交
    setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: '旧聊天预设',
      templateStr: JSON.stringify(makeTableData([])),
    }, { chat: h.state.chat, isolationKey: '' });

    const dialogStore = useDialogStore();
    const toast = useToastStore();
    const ok = await runFollowGlobalTemplateFlow_ACU({ dialogStore, toast });

    expect(ok).toBe(true);
    expect(dialogStore.active).toBeNull();
    const infoNotices = toast.items.filter(item => item.kind === 'info' && item.text.includes('有 1 条旧记录读不出，已留备份'));
    expect(infoNotices).toHaveLength(1);
    const after = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(findSheetByName(after?.data, '任务')?.name).toBe('任务');
  });

  it('原操作建档后失败时：不弹出成功轻提示，如实说明历史已建立新存档并留有备份、但原操作未完成', async () => {
    h.state.chat = buildNineLayerCompatChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    // 构造一个会触发安全拦截的旧表，使得操作前建档成功后、提交换模板失败
    const oldStableKey = buildStableSheetKeyCandidate_ACU('失落旧表')!;
    const tailFrame = h.state.chat[h.state.chat.length - 1].TavernDB_ACU_IsolatedData[''].storageFrame;
    tailFrame.logEntries.push({
      seq: 2,
      entryId: 'lost-old-sheet-trace',
      createdAt: 99,
      source: 'manual_fill',
      targetMessageIndex: h.state.chat.length - 1,
      aiFloor: h.state.chat.length,
      filledSheetKeys: [oldStableKey],
      changedSheetKeys: [oldStableKey],
      groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: oldStableKey, rowId: '1', cells: ['1', '曾存在'] }],
    });
    const globalTemplate = makeTableData([], {
      [oldStableKey]: makeSheet('失落旧表', [], { uid: 'lost_old', orderNo: 1 }),
    });
    h.state.tableTemplate = JSON.stringify(globalTemplate);
    setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: '旧聊天预设',
      templateStr: JSON.stringify(makeTableData([])),
    }, { chat: h.state.chat, isolationKey: '' });

    const dialogStore = useDialogStore();
    const toast = useToastStore();
    const ok = await runFollowGlobalTemplateFlow_ACU({ dialogStore, toast });

    expect(ok).toBe(false);
    // 原操作失败：不得展示成功轻提示
    expect(toast.items.some(item => item.kind === 'info' && item.text.includes('有 1 条旧记录读不出，已留备份'))).toBe(false);
    // 必须如实说明历史已改写并留有备份、但跟随全局未完成
    expect(toast.items.some(item => item.kind === 'error' && item.text.includes('历史已以当前表格建立新存档并留有备份') && item.text.includes('未完成'))).toBe(true);
  });

  it('安全边界 A：提交时遇到「根前坏记录明确指向目标表且无可信来源」必须保持拦截、零写入，且带结构化 indeterminateScope', async () => {
    const oldStableKey = buildStableSheetKeyCandidate_ACU('旧秘密表')!;
    expect(oldStableKey).toBeTruthy();
    h.state.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'pre-root-target-corrupt',
          createdAt: 1,
          source: 'manual_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: [oldStableKey],
          changedSheetKeys: [oldStableKey],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: oldStableKey, rowId: 12345, cells: ['1', '坏行'] }],
        }],
      }),
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
    ];
    h.state.currentJsonTableData = makeTableData([['1', '铁剑']]);
    const chatBefore = JSON.stringify(h.state.chat);

    const targetTemplate = makeTableData([], {
      [oldStableKey]: makeSheet('旧秘密表', [], { uid: 'old_secret', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_pre_root_corrupt_block',
      presetName: '旧表预设',
    });

    expect(result.saved).toBe(false);
    expect((result as any).historyBlock).toMatchObject({
      code: 'history_indeterminate',
      indeterminateScope: 'before_root_target_corrupt',
      sheetKey: oldStableKey,
    });
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('安全边界 B：提交时遇到「完好记录证明目标表曾存在但无可信数据」必须保持拦截、零写入', async () => {
    const oldStableKey = buildStableSheetKeyCandidate_ACU('旧任务表')!;
    h.state.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'pre-root-present-no-source',
          createdAt: 1,
          source: 'manual_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: [oldStableKey],
          changedSheetKeys: [oldStableKey],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: oldStableKey, rowId: '1', cells: ['1', '曾存在'] }],
        }],
      }),
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [],
      }),
    ];
    h.state.currentJsonTableData = makeTableData([['1', '铁剑']]);
    const chatBefore = JSON.stringify(h.state.chat);

    const targetTemplate = makeTableData([], {
      [oldStableKey]: makeSheet('旧任务表', [], { uid: 'old_quest', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_reveal_missing_block',
      presetName: '旧表预设',
    });

    expect(result.saved).toBe(false);
    expect((result as any).historyBlock).toMatchObject({
      code: 'reveal_source_missing',
      sheetKey: oldStableKey,
    });
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('安全边界 C：操作前检查触发建档后（含目标楼层原帧携带旧表存在证据），再换模板引入旧表仍保持拦截，绝不当成新空表', async () => {
    const oldStableKey = buildStableSheetKeyCandidate_ACU('旧痕迹表')!;
    const messages = buildNineLayerCompatChat(false);
    const tailFrame = messages[messages.length - 1].TavernDB_ACU_IsolatedData[''].storageFrame;
    tailFrame.logEntries.push({
      seq: 2,
      entryId: 'tail-old-sheet-trace',
      createdAt: 99,
      source: 'manual_fill',
      targetMessageIndex: messages.length - 1,
      aiFloor: messages.length,
      filledSheetKeys: [oldStableKey],
      changedSheetKeys: [oldStableKey],
      groupKeys: [],
      operations: [
        { kind: 'row_upsert', sheetKey: oldStableKey, rowId: '1', cells: ['1', '历史痕迹'] },
      ],
    });
    h.state.chat = messages;
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    // 先由操作前检查触发建档（替换了末楼 storageFrame，原帧进入 recoveryBackup）
    const guardResult = await ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    expect(guardResult).toEqual({ success: true, dataWasReset: false });

    // 建档后再换模板引入旧痕迹表：必须保持拦截（不得把旧表当成新空表写入）
    const saveCallsAfterArchive = h.saveChatToHostStrict.mock.calls.length;
    const targetTemplate = makeTableData([], {
      [oldStableKey]: makeSheet('旧痕迹表', [], { uid: 'old_trace', orderNo: 1 }),
    });
    const switchResult = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_after_archive_old_sheet',
      presetName: '引入旧表',
    });

    expect(switchResult.saved).toBe(false);
    expect(['reveal_source_missing', 'history_indeterminate', 'reveal_source_indeterminate']).toContain((switchResult as any).historyBlock?.code);
    expect(h.saveChatToHostStrict.mock.calls.length).toBe(saveCallsAfterArchive);
  });

  it('可视化编辑器保存模板两条分支（mate-only 与结构保存）：自动建档、刷新版本、保留草稿，且草稿基线不一致时停止并保留草稿', async () => {
    // 分支 1：mate-only 遇到旧版单对象日志（switchMode === blocked）+ 根前坏记录
    h.state.chat = buildLegacySingletonLogChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData.mate = {
      ...store.tempData.mate,
      globalInjectionConfig: {
        readableEntryPlacement: { position: 'before_character_definition', depth: 6, order: 99981 },
        wrapperPlacement: { position: 'before_character_definition', depth: 2, order: 99980 },
      },
    };
    store.setDirty(true);

    const mateSaved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(mateSaved).toBe(true);
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'vz-mate')).toBeNull();
    expect(useToastStore().items.some(item => item.kind === 'info' && item.text.includes('有 1 条旧记录读不出，已留备份'))).toBe(true);

    // 分支 2：结构保存（新增表）遇到 patches-only（提交时 at_or_after_root history_indeterminate）
    resetHarness();
    h.state.chat = buildPatchesOnlyLogChat();
    const displayed2 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed2!.data));

    const store2 = useVisualizerStore();
    store2.loadSnapshot(JSON.parse(JSON.stringify(displayed2!.data)), ['sheet_0']);
    store2.tempData.sheet_quest = makeSheet('任务', [['1', '新任务']], { uid: 'quest', orderNo: 1 });
    store2.sheetOrder.push('sheet_quest');
    store2.setDirty(true);

    const structSaved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(structSaved).toBe(true);
    const replayed2 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replayed2?.data.sheet_0.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '银盾']]);
    expect(replayed2?.data.sheet_quest.name).toBe('任务');

    // 分支 3：建档后草稿所依据的 templateBaseData 与当前表格不一致 -> 停止并保留用户草稿
    resetHarness();
    h.state.chat = buildPatchesOnlyLogChat();
    const displayed3 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed3!.data));

    const store3 = useVisualizerStore();
    // 故意构造一个过期的草稿基线（只有铁剑，缺银盾），而当前表格已有铁剑+银盾
    const staleBase = makeTableData([['1', '铁剑']]);
    store3.loadSnapshot(staleBase, ['sheet_0']);
    store3.tempData.sheet_draft = makeSheet('用户草稿表', [['1', '草稿内容']], { uid: 'draft', orderNo: 1 });
    store3.sheetOrder.push('sheet_draft');
    store3.setDirty(true);

    const mismatchSaved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(mismatchSaved).toBe(false);
    // 草稿绝对没有被覆盖或丢弃
    expect(store3.tempData.sheet_draft?.name).toBe('用户草稿表');
    expect(store3.tempData.sheet_draft?.content).toEqual([['row_id', '名称'], ['1', '草稿内容']]);
    expect(useToastStore().items.some(item => item.kind === 'error' && item.text.includes('与编辑器草稿所依据的基线不一致'))).toBe(true);
  });

  it('K3 情形保持拦截且零写入（不含「终止」）：界面不一致、归并覆盖不同内容、部分读不出、只剩旧备份', async () => {
    // 1) 界面表格与重新回放不一致
    h.state.chat = buildNineLayerCompatChat(false);
    h.state.currentJsonTableData = makeTableData([['1', '界面被改过的铁剑']]);
    const chatBefore1 = JSON.stringify(h.state.chat);
    const dialog1 = useDialogStore();
    const pending1 = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template');
    await vi.waitFor(() => expect(dialog1.active).not.toBeNull());
    expect(dialog1.active!.message).toContain('背包');
    expect(dialog1.active!.message).toContain('不一致');
    expect(dialog1.active!.message).not.toContain('终止');
    dialog1.cancelActive();
    await expect(pending1).resolves.toEqual({ success: false, dataWasReset: false });
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore1);

    // 2) 归并覆盖过不同内容
    resetHarness();
    const conflictData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_legacy: makeSheet('背包', [['1', '旧剑']], { uid: 'bag1', orderNo: 0 }),
      sheet_beibao: makeSheet('背包', [['1', '新剑']], { uid: 'bag2', orderNo: 1 }),
    } as any;
    h.state.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: conflictData }, logEntries: [] }),
      aiMsg({
        version: 2,
        logEntries: {
          seq: 1,
          entryId: 'legacy-singleton-conflict',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_beibao'],
          changedSheetKeys: ['sheet_beibao'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_beibao', rowId: '2', cells: ['2', '木盾'] }],
        },
      }),
    ];
    const displayedConflict = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayedConflict!.data));
    const chatBefore2 = JSON.stringify(h.state.chat);
    const conflictSwitch = await applyChatTemplateSnapshotWithReconciliation_ACU(makeTableData([], {
      sheet_quest: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
    }), { source: 'test_k3_conflict' });
    expect(conflictSwitch.saved).toBe(false);
    expect(conflictSwitch.error).toContain('背包');
    expect(conflictSwitch.error).not.toContain('终止');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore2);

    // 3) 部分读不出（根后无法归属坏帧）
    resetHarness();
    h.state.chat = [
      aiMsg({ version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) }, logEntries: [] }),
      aiMsg({ version: 2, logEntries: null }),
    ];
    h.state.currentJsonTableData = makeTableData([['1', '铁剑']]);
    const chatBefore3 = JSON.stringify(h.state.chat);
    const partialSwitch = await applyChatTemplateSnapshotWithReconciliation_ACU(makeTableData([], {
      sheet_quest: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
    }), { source: 'test_k3_partial' });
    expect(partialSwitch.saved).toBe(false);
    expect(partialSwitch.error).toContain('#1');
    expect(partialSwitch.error).not.toContain('其他表完好');
    expect(partialSwitch.error).not.toContain('终止');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore3);

    // 4) 全部读不出且只剩旧备份（无常规恢复计划，仅 recoveryBackupHistory 留有旧备份）
    resetHarness();
    h.state.chat = [
      {
        is_user: false,
        mes: '损坏帧但留有旧备份历史',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: 'corrupt' },
            recoveryBackupHistory: [{
              version: 1,
              createdAt: 10,
              recoveryKind: 'repaired_full_checkpoint',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: makeTableData([['1', '旧备份剑']]) },
                logEntries: [],
              },
            }],
          },
        },
      },
    ];
    h.state.currentJsonTableData = makeTableData([]);
    const chatBefore4 = JSON.stringify(h.state.chat);
    const onlyBackupSwitch = await applyChatTemplateSnapshotWithReconciliation_ACU(makeTableData([], {
      sheet_quest: makeSheet('任务', [], { uid: 'quest', orderNo: 1 }),
    }), { source: 'test_k3_only_backup' });
    expect(onlyBackupSwitch.saved).toBe(false);
    expect(onlyBackupSwitch.error).toContain('旧备份');
    expect(onlyBackupSwitch.error).not.toContain('终止');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore4);
  });

  it('手动追平与手动填表：无旧恢复计划但表格可读时自动建档并继续，且含根前坏记录时返回轻提示', async () => {
    // 手动追平：9 层兼容宽容回放 + 1 条根前坏记录 + 末尾未填 AI 楼
    const messages = buildNineLayerCompatChat(true);
    messages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = messages;
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const catchUpResult = await orchestrateManualCatchUp_ACU(['sheet_0'], h.refreshMergedDataAndNotify, {
      executionSnapshot: { sheetKeys: ['sheet_0'] },
    });

    expect(catchUpResult.success).toBe(true);
    expect(catchUpResult.unreadableOldRecordCount).toBe(1);
    expect(catchUpResult.currentTableArchiveNotice).toContain('有 1 条旧记录读不出，已留备份');
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'catchup-after')).toBeNull();

    // 手动填表 A（增量填表 clearBeforeUpdate=false）：9 层兼容宽容回放 + 1 条根前坏记录 + 末尾新 AI 回复（无旧恢复计划）-> 自动建档继续，成功后返回轻提示
    resetHarness();
    const manualCompatMessages = buildNineLayerCompatChat(true);
    manualCompatMessages.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = manualCompatMessages;
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const displayedManualCompat = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayedManualCompat!.data));

    const processBatchCompat = vi.fn(async () => ({ success: true }));
    const manualCompatResult = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchCompat, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: false });

    expect(manualCompatResult.error).toBeUndefined();
    expect(manualCompatResult.success).toBe(true);
    expect(manualCompatResult.unreadableOldRecordCount).toBe(1);
    expect(manualCompatResult.currentTableArchiveNotice).toContain('有 1 条旧记录读不出，已留备份');
    expect(h.callCustomOpenAI).toHaveBeenCalled();
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'manual-compat-after')).toBeNull();

    // 手动填表 B1（增量填表 clearBeforeUpdate=false）：无完整存档但表格能正常显示（替换锚点 + 增量日志 + 末尾新 AI 回复）-> 自动建档后继续增量填表
    resetHarness();
    const incrementalAnchorChat = buildReplacementAnchorChat();
    incrementalAnchorChat.push({ is_user: false, mes: '最新未填 AI 回复' });
    h.state.chat = incrementalAnchorChat;
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const displayedManualInc = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayedManualInc!.data));

    const processBatchInc = vi.fn(async () => ({ success: true }));
    const manualIncResult = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchInc, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: false });

    expect(manualIncResult.error).toBeUndefined();
    expect(manualIncResult.success).toBe(true);
    expect(h.callCustomOpenAI).toHaveBeenCalled();
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'manual-inc-after')).toBeNull();

    // 手动填表 B2（部分表重填 clearBeforeUpdate=true）：无完整存档但表格能正常显示（替换锚点含两张表），仅重填 sheet_0 -> 先建档保留未选表 sheet_1 与备份，再重填成功
    resetHarness();
    h.state.settings.manualUpdateContextDepth = 5;
    h.state.settings.manualUpdateBatchSize = 5;
    const twoSheetData = makeTableData([['1', '铁剑']], {
      sheet_1: makeSheet('同伴', [['1', '艾莉丝']], { uid: 'ally', orderNo: 1 }),
    });
    h.state.tableTemplate = JSON.stringify(makeTableData([], {
      sheet_1: makeSheet('同伴', [], { uid: 'ally', orderNo: 1 }),
    }));
    h.state.chat = [
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 0,
          entryId: 'fallback-anchor-2sheets',
          createdAt: 1,
          source: 'system',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: ['sheet_0', 'sheet_1'],
          changedSheetKeys: ['sheet_0', 'sheet_1'],
          groupKeys: [],
          operations: [{ kind: 'data_replace', data: twoSheetData, reason: 'checkpoint_fallback' }],
        }],
      }),
      aiMsg({
        version: 2,
        logEntries: [{
          seq: 1,
          entryId: 'after-anchor-upsert-2sheets',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 1,
          aiFloor: 2,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_0', rowId: '2', cells: ['2', '秘银甲'] }],
        }],
      }),
    ];
    const displayedTwoSheet = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayedTwoSheet!.data));

    const processBatchRefill = vi.fn(async () => ({ success: true }));
    const manualRefillResult = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchRefill, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: true });

    expect(manualRefillResult.error).toBeUndefined();
    expect(manualRefillResult.success).toBe(true);
    expect(h.callCustomOpenAI).toHaveBeenCalled();
    expect(assertSingleActiveFullCheckpointV2_ACU(h.state.chat, '', 'manual-refill-after')).toBeNull();
    const replayedAfterRefill = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    // 未选中的 sheet_1 必须因先建档而被完整保留，不被模板空根抹掉
    expect(replayedAfterRefill?.data.sheet_1?.content).toEqual([['row_id', '名称'], ['1', '艾莉丝']]);
  });

  it('手动重填零根边界：合法清理后零根中间态不被误拦；表格为空且只剩旧备份或零根帧结构损坏时保持拦截且零写入', async () => {
    // 1) 手动重填清理后的合法零根中间态（空壳帧 + headRevision: null，无旧备份、无可读基底）-> 放行并成功
    h.state.settings.manualUpdateContextDepth = 5;
    h.state.settings.manualUpdateBatchSize = 5;
    h.state.chat = [
      aiMsg({ version: 2, headRevision: null, logEntries: [] }),
      { is_user: false, mes: 'AI 回复 2' },
    ];
    setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: '当前聊天模板',
      templateStr: JSON.stringify(makeTableData([])),
    }, { isolationKey: '' });
    h.state.currentJsonTableData = makeTableData([]);
    const processBatchClean = vi.fn(async () => ({ success: true }));
    const cleanZeroRootResult = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchClean, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: true });
    expect(cleanZeroRootResult.error).toBeUndefined();
    expect(cleanZeroRootResult.success).toBe(true);
    expect(h.callCustomOpenAI).toHaveBeenCalled();

    // 2) 表格为空、只剩带数据的旧备份时手动重填（clearBeforeUpdate=true，K3 场景）-> 保持拦截且零写入
    resetHarness();
    h.state.chat = [
      {
        is_user: false,
        mes: '空壳帧但留有带数据的旧备份',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 10,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: makeTableData([['1', '旧备份剑']]) },
                logEntries: [],
              },
            },
          },
        },
      },
    ];
    h.state.currentJsonTableData = makeTableData([]);
    const chatBeforeBackup = JSON.stringify(h.state.chat);
    const processBatchBackup = vi.fn(async () => ({ success: true }));
    const onlyBackupRefill = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchBackup, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: true });
    expect(onlyBackupRefill.success).toBe(false);
    expect(onlyBackupRefill.error).not.toContain('终止');
    expect(processBatchBackup).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBeforeBackup);

    // 3) 零根且帧结构损坏（logEntries 非数组，K3 场景）-> 手动重填保持拦截且零写入
    resetHarness();
    h.state.chat = [
      aiMsg({ version: 2, logEntries: 'corrupt-zero-root' }),
    ];
    h.state.currentJsonTableData = makeTableData([]);
    const chatBeforeCorrupt = JSON.stringify(h.state.chat);
    const processBatchCorrupt = vi.fn(async () => ({ success: true }));
    const corruptRefill = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchCorrupt, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: true });
    expect(corruptRefill.success).toBe(false);
    expect(corruptRefill.error).not.toContain('终止');
    expect(processBatchCorrupt).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBeforeCorrupt);
  });

  it('手动重填遇到零根但存在无法读出的表格历史痕迹时，保持拦截且零写入（K3）', async () => {
    h.state.chat = [
      aiMsg({
        version: 2,
        headRevision: 'rev-orphan-log',
        logEntries: [{
          seq: 1,
          entryId: 'orphan-inc-1',
          createdAt: 2,
          source: 'ai_update',
          operations: [{
            kind: 'row_insert',
            sheetKey: 'sheet_0',
            rowId: '99',
            row: ['99', '无法脱离基底回放的孤儿增量'],
          }],
        }],
      }),
    ];
    setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: '当前聊天模板',
      templateStr: JSON.stringify(makeTableData([])),
    }, { isolationKey: '' });
    h.state.currentJsonTableData = makeTableData([]);
    const chatBeforeOrphanLog = JSON.stringify(h.state.chat);
    const processBatchOrphanLog = vi.fn(async () => ({ success: true }));
    const orphanLogRefill = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchOrphanLog, async () => {
      await h.refreshMergedDataAndNotify();
    }, { clearBeforeUpdate: true });
    expect(orphanLogRefill.success).toBe(false);
    expect(orphanLogRefill.error).not.toContain('终止');
    expect(processBatchOrphanLog).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBeforeOrphanLog);
  });

  it('只剩带数据旧备份时：增量手动填表与手动重填两条路径都保持拦截且零写入（留给 K3）', async () => {
    h.state.chat = [
      {
        is_user: false,
        mes: '空壳帧但留有带数据的旧备份',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
            recoveryBackup: {
              version: 1,
              createdAt: 10,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: makeTableData([['1', '旧备份剑']]) },
                logEntries: [],
              },
            },
          },
        },
      },
    ];
    h.state.currentJsonTableData = makeTableData([]);
    const chatBefore = JSON.stringify(h.state.chat);
    const processBatchIncremental = vi.fn(async () => ({ success: true }));

    // 增量手动填表（非 clearBeforeUpdate）：不得自动从旧备份还原，必须拦截且零写入
    const incrementalResult = await orchestrateManualUpdate_ACU(['sheet_0'], processBatchIncremental, async () => {
      await h.refreshMergedDataAndNotify();
    });
    expect(incrementalResult.success).toBe(false);
    expect(incrementalResult.error).not.toContain('终止');
    expect(processBatchIncremental).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('可视化保存优先保留已有恢复计划：1 层可固化兼容历史走既有免确认恢复计划，不跳过恢复计划直接建档', async () => {
    h.state.chat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeTableData([['1', '铁剑']]) },
        logEntries: [{
          seq: 1,
          entryId: 'single-layer-dup-row',
          createdAt: 2,
          source: 'manual_fill',
          targetMessageIndex: 0,
          aiFloor: 1,
          filledSheetKeys: ['sheet_0'],
          changedSheetKeys: ['sheet_0'],
          groupKeys: [],
          operations: [{
            kind: 'sheet_replace',
            sheetKey: 'sheet_0',
            reason: 'manual_crud',
            sheet: makeSheet('背包', [['1', '铁剑'], ['1', '重复行']]),
          }],
        }],
      }),
      { is_user: false, mes: 'AI 回复 2（供模板变更落盘于过渡根之后）' },
    ];
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    // 确认该聊天存在免确认恢复计划（compatTransitionCheckpoint）
    const planSummary = await prepareV2Recovery_ACU({ chat: h.state.chat, isolationKey: '' });
    expect(planSummary.status).toBe('recoverable_compat_tolerant_replay');
    expect(planSummary.requiresConfirmation).toBe(false);

    const store = useVisualizerStore();
    store.loadSnapshot(JSON.parse(JSON.stringify(displayed!.data)), ['sheet_0']);
    store.tempData.sheet_quest = makeSheet('任务', [['1', '新任务']], { uid: 'quest', orderNo: 1 });
    store.sheetOrder.push('sheet_quest');
    store.setDirty(true);

    const saved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(saved).toBe(true);
    // 应通过现有恢复计划（过渡根）修复，而不是绕过恢复计划写入 current_table_archive
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].compatTransitionCheckpoint).toBeDefined();
    expect(h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint?.archiveProvenance?.kind).not.toBe('current_table_archive');
    const after = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(after?.data.sheet_quest?.name).toBe('任务');
  });

  it('自动填表：遇到场景 3（9 层兼容回放）不改写历史、不弹窗', async () => {
    h.state.chat = buildNineLayerCompatChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    const chatBefore = JSON.stringify(h.state.chat);
    const dialog = useDialogStore();

    const processBatch = vi.fn(async () => ({ success: true }));
    const autoResult = await processUpdatesBatch_ACU([h.state.chat.length - 1], 'auto', { targetSheetKeys: ['sheet_0'] }, processBatch);

    expect(autoResult.success).toBe(false);
    expect(dialog.active).toBeNull();
    expect(processBatch).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('期间切换聊天保护：建档保存期间切换聊天时，新聊天消息、运行时和界面均不变，并如实说明原聊天已保存', async () => {
    h.state.chat = buildLegacySingletonLogChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const newChat = [
      aiMsg({
        version: 2,
        checkpoint: { kind: 'full', createdAt: 100, reason: 'init', data: makeTableData([['1', '新聊天的剑']]) },
        logEntries: [],
      }),
    ];
    const newChatSnapshot = JSON.stringify(newChat);
    const newChatRuntime = makeTableData([['1', '新聊天的剑']]);

    // 模拟在建档保存落盘完成之际切到新聊天 B
    h.saveChatToHostStrict.mockImplementationOnce(async () => {
      h.state.chatKey = 'k2-chat-b';
      h.state.hostChatId = 'k2-chat-b';
      h.state.chat = newChat;
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(newChatRuntime));
    });

    const targetTemplate = makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '不应写入新聊天']], { uid: 'quest', orderNo: 1 }),
    });
    const result = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
      source: 'test_chat_switch_during_archive',
      presetName: '新预设',
    });

    expect(result.saved).toBe(false);
    expect(result.error).toContain('原聊天的新存档已保存');
    expect(result.error).toContain('未写入当前聊天');
    // 新聊天的消息与运行时完全未被改动
    expect(JSON.stringify(newChat)).toBe(newChatSnapshot);
    expect(h.state.currentJsonTableData).toEqual(newChatRuntime);
  });

  it('建档后写后重新检查仍不通过时立即停止并说明，不循环重试也不二次改写', async () => {
    const replayMod = await import('../../src/service/table/storage-frame-v2-replay');
    h.state.chat = buildNineLayerCompatChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    // 模拟建档后的严格复检仍失败（且不再循环重试）
    const origLoad = replayMod.loadTableStateFromFramesV2Detailed_ACU;
    let strictCheckAfterCommit = false;
    const saveCallsBefore = h.saveChatToHostStrict.mock.calls.length;
    h.saveChatToHostStrict.mockImplementationOnce(async () => {
      strictCheckAfterCommit = true;
    });
    const spy = vi.spyOn(replayMod, 'validateCurrentChatTableRecovery_ACU').mockImplementation(async (opts?: any) => {
      if (strictCheckAfterCommit) {
        return { success: false, error: '写后复检仍检测到未收敛异常' };
      }
      return { success: false, error: '操作前严格回放失败' };
    });
    try {
      const dialog = useDialogStore();
      const rewriteState = createV2HistoryRewriteState_ACU();
      const pending = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template', { rewriteState });
      await vi.waitFor(() => expect(dialog.active).not.toBeNull());
      expect(dialog.active!.title).toContain('重新检查未通过');
      expect(dialog.active!.dangerMessage).toContain('已停止重试');
      expect(dialog.active!.message).not.toContain('终止');
      dialog.submitActive();
      const guardResult = await pending;
      expect(guardResult).toEqual({ success: false, dataWasReset: false });
      expect(rewriteState.rewriteUsed).toBe(true);
      // 最多改写一次（只触发一次建档保存，绝不二次改写）
      expect(h.saveChatToHostStrict.mock.calls.length - saveCallsBefore).toBe(1);
    } finally {
      spy.mockRestore();
      void origLoad;
    }
  });

  it('跟随全局经过破坏性确认再次提交时仍共用同一 rewriteState，取消确认时如实说明已改写且不弹成功轻提示', async () => {
    const reconcilerMod = await import('../../src/service/template/chat-template-reconciler');
    // 构造 9 层兼容 + 1 条根前坏记录，首次协调返回破坏性删列 blocker 触发确认框
    h.state.chat = buildNineLayerCompatChat(true);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));
    h.state.tableTemplate = JSON.stringify(makeTableData([], {
      sheet_quest: makeSheet('任务', [['1', '全局任务']], { uid: 'quest', orderNo: 1 }),
    }));
    setCurrentChatTemplateScopeState_ACU({
      mode: 'chat_override',
      presetName: '旧聊天预设',
      templateStr: JSON.stringify(makeTableData([])),
    }, { isolationKey: '' });

    const origReconcile = reconcilerMod.reconcileChatTemplate_ACU;
    const reconcileSpy = vi.spyOn(reconcilerMod, 'reconcileChatTemplate_ACU').mockImplementation(async (input: any) => {
      if (!input?.destructiveChangeConfirmed) {
        return {
          candidateData: input.baselineData,
          sheetChanges: [],
          deletedSheetKeys: [],
          blockers: ['删除列「名称」需要显式确认。'],
          audit: [],
        } as any;
      }
      return origReconcile(input);
    });
    try {
      const dialogStore = useDialogStore();
      const toast = useToastStore();
      const pending = runFollowGlobalTemplateFlow_ACU({ dialogStore, toast });
      // 应弹出破坏性模板变更确认框，而非损坏修复弹窗
      await vi.waitFor(() => expect(dialogStore.active?.title).toBe('确认破坏性模板变更'));
      const saveCallsAfterArchive = h.saveChatToHostStrict.mock.calls.length;
      expect(saveCallsAfterArchive).toBe(1);
      // 用户取消破坏性确认：不弹成功轻提示，如实提示历史已改写并留有备份
      dialogStore.cancelActive();
      const ok = await pending;
      expect(ok).toBe(false);
      expect(toast.items.some(item => item.kind === 'info' && item.text.includes('有 1 条旧记录读不出'))).toBe(false);
      expect(toast.items.some(item => item.kind === 'warning' && item.text.includes('历史已改写并留有备份'))).toBe(true);
      expect(h.saveChatToHostStrict.mock.calls.length).toBe(saveCallsAfterArchive);
    } finally {
      reconcileSpy.mockRestore();
    }
  });

  it('已改写历史后再返回 blockers 时：保留 blockers 原文供界面识别破坏性确认，且 error 说明已改写并留有备份', async () => {
    const reconcilerMod = await import('../../src/service/template/chat-template-reconciler');
    h.state.chat = buildLegacySingletonLogChat(false);
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const origReconcile = reconcilerMod.reconcileChatTemplate_ACU;
    let mode: 'destructive' | 'non_confirmable' = 'destructive';
    const reconcileSpy = vi.spyOn(reconcilerMod, 'reconcileChatTemplate_ACU').mockImplementation(async (input: any) => {
      if (mode === 'destructive') {
        return {
          candidateData: input.baselineData,
          sheetChanges: [],
          deletedSheetKeys: [],
          blockers: ['删除列「名称」需要显式确认。'],
          audit: [],
        } as any;
      }
      if (mode === 'non_confirmable') {
        return {
          candidateData: input.baselineData,
          sheetChanges: [],
          deletedSheetKeys: [],
          blockers: ['多张模板表无法唯一区分对应原表。'],
          audit: [],
        } as any;
      }
      return origReconcile(input);
    });
    try {
      const rewriteState = createV2HistoryRewriteState_ACU();
      const targetTemplate = makeTableData([], {
        sheet_new: makeSheet('新表', [], { uid: 'new_tbl', orderNo: 1 }),
      });

      // 1) 破坏性 blocker：blockers 原文必须保持不变（界面靠正则识别），error 必须说明历史已改写并留有备份
      const destructiveRes = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
        source: 'test_destructive_blocker_after_rewrite',
        presetName: '测试预设',
        rewriteState,
      });
      expect(rewriteState.rewriteUsed).toBe(true);
      expect(destructiveRes.saved).toBe(false);
      expect(destructiveRes.blockers).toEqual(['删除列「名称」需要显式确认。']);
      expect(destructiveRes.blockers?.some((b: string) => /删除(?:表|列).+需要显式确认/.test(b))).toBe(true);
      expect(destructiveRes.error).toContain('留有备份');
      expect(destructiveRes.error).toContain('未完成');
      expect(destructiveRes.error).not.toContain('终止');

      // 2) 不可确认 blocker（沿用已消耗的 rewriteState）：error 同样说明历史已改写并留有备份
      mode = 'non_confirmable';
      const nonConfirmableRes = await applyChatTemplateSnapshotWithReconciliation_ACU(targetTemplate, {
        source: 'test_non_confirmable_blocker_after_rewrite',
        presetName: '测试预设',
        rewriteState,
      });
      expect(nonConfirmableRes.saved).toBe(false);
      expect(nonConfirmableRes.blockers).toEqual(['多张模板表无法唯一区分对应原表。']);
      expect(nonConfirmableRes.error).toContain('留有备份');
      expect(nonConfirmableRes.error).toContain('未完成');
      expect(nonConfirmableRes.error).not.toContain('终止');
    } finally {
      reconcileSpy.mockRestore();
    }
  });

  it('受阻提示表名格式：useTemplateRecoveryGuard 与 template-preset-service 在受阻时显示表名而非只有原始键', async () => {
    const recoveryMod = await import('../../src/service/table/table-v2-recovery-service');
    // 构造界面表格含 sheet_0（「背包」），但 assessment 仅带 sheetKey 不带 sheetName
    h.state.chat = buildLegacySingletonLogChat(false);
    h.state.currentJsonTableData = makeTableData([['1', '铁剑']]);

    const blockedAssessment = {
      status: 'partial_unreadable' as const,
      isolationKey: '',
      requiresConfirmation: false,
      hasRestorableRecoveryBackup: false,
      unreadableOldRecords: [],
      unreadableSheets: [{
        sheetKey: 'sheet_0',
        messageIndex: 1,
        aiFloor: 2,
        attributable: true,
        reason: '该楼层增量无法回放',
      }],
      runtimeDiffs: [],
      conflictingIdentityMerges: [],
      rowIdRepairCount: 0,
      message: '部分表读不出。',
    };
    const archiveSpy = vi.spyOn(recoveryMod, 'tryAutoEstablishCurrentTableArchive_ACU').mockResolvedValue({
      outcome: 'blocked',
      assessment: blockedAssessment,
    });
    try {
      // 1) template-preset-service 受阻返回
      const serviceRes = await applyChatTemplateSnapshotWithReconciliation_ACU(makeTableData([]), {
        source: 'test_table_label_service',
        presetName: '测试预设',
        rewriteState: createV2HistoryRewriteState_ACU(),
      });
      expect(serviceRes.saved).toBe(false);
      expect(serviceRes.error).toContain('涉及表格：「背包」（sheet_0）');
      expect(serviceRes.error).toContain('「背包」（sheet_0）：该楼层增量无法回放');

      // 2) useTemplateRecoveryGuard 操作前受阻弹窗（K3B 接入后弹出与界面不一致选择，仍显示表名「背包」而非仅原始键）
      h.state.chat = buildNineLayerCompatChat(false);
      const dialogStore = useDialogStore();
      const guardPending = ensureTemplateRecoveryOrDeleteCurrentIsolationData_ACU(null, 'switch-template', {
        rewriteState: createV2HistoryRewriteState_ACU(),
      });
      await vi.waitFor(() => expect(dialogStore.active?.title).toBe('聊天记录与当前界面表格不一致'));
      const dialogMessage = dialogStore.active?.message || '';
      expect(dialogMessage).toContain('「背包」');
      expect(dialogMessage).toContain('不一致');
      dialogStore.cancelActive();
      const guardRes = await guardPending;
      expect(guardRes.success).toBe(false);
    } finally {
      archiveSpy.mockRestore();
    }
  });

  it('手动追平建档后在请求返回时切聊，必须如实说明原聊天历史已保存而非误报未写入', async () => {
    const origChat = buildNineLayerCompatChat(false);
    // 追加未填回复，确保建档后仍有普通追平请求。
    origChat.push({ is_user: false, mes: 'AI 未填楼层' });
    h.state.chat = origChat;
    const displayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, backgroundFixation: 'skip' });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(displayed!.data));

    const otherChat = [{ is_user: false, mes: '聊天 B 首条消息' }];
    const otherChatBefore = JSON.stringify(otherChat);
    const savedChats: any[][] = [];
    h.saveChatToHostStrict.mockImplementation(async () => {
      savedChats.push(structuredClone(h.state.chat));
    });
    h.callCustomOpenAI.mockImplementationOnce(async () => {
      const response = '<tableEdit>\ninsertRow(0, {"0": "AI新物品"})\n</tableEdit>';
      h.state.chatKey = 'k2-chat-b';
      h.state.hostChatId = 'k2-chat-b';
      h.state.chat = otherChat;
      return response;
    });

    const res = await orchestrateManualCatchUp_ACU(['sheet_0'], async () => {
      await h.refreshMergedDataAndNotify();
    });
    expect(h.callCustomOpenAI).toHaveBeenCalledOnce();
    expect(res.success).toBe(false);
    expect(res.error).toContain('已保存');
    expect(res.error).not.toContain('终止');
    expect(JSON.stringify(otherChat)).toBe(otherChatBefore);
    expect(savedChats).toHaveLength(1);
    expect(savedChats[0]).toEqual(origChat);
    expect(savedChats[0].some(message => message.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup)).toBe(true);
    expect(res.dataCommitted).toBe(false);
  });
});
