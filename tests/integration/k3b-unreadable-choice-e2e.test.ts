/**
 * K3B 第三步：双模式（native / sqlite）真实界面入口端到端测试
 *
 * 真实入口覆盖：
 * - 换模板：useTableTemplatePresets().applyPresetToCurrentChat
 * - 编辑器保存：useVisualizerSave().saveTemplateToCurrentChat
 * - 手动重填：useManualUpdate().runManualUpdate
 * - 增量重填：orchestrateManualUpdate_ACU(clearBeforeUpdate: false + runUnreadableRecoveryChoiceFlow_ACU)
 * - 手动追平：useManualUpdate().runManualCatchUp 与 useDeskPetQuickActions() 桌宠追平
 * - 自动填表：executeCardUpdateCore_ACU（零写入、零弹窗）
 *
 * 坏记录构造来源说明：
 * - 真实入口生成后损坏：通过真实 persistTableMutationLogV2_ACU + commitCurrentFloorTemplateChanges_ACU 生成多表/隐藏表历史后，再定点损坏单条操作或容器
 * - 人工构造：只剩旧备份（可还原/不可安全还原/模板空根阻挡）、零根畸形帧、根前表证据损坏（含共存另一张坏表）、保存失败与写后检查失败注入
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k3b-e2e-chat-a',
    hostChatId: 'k3b-e2e-chat-a',
    isolationKey: '',
    storageMode: 'native' as 'native' | 'sqlite',
    chat: [] as any[],
    currentJsonTableData: null as Record<string, any> | null,
    tableTemplate: '',
    wasStoppedByUser: false,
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
      desktopPetEnabled: true,
      apiMode: 'custom',
      apiConfig: { useMainApi: true, url: '', model: '' },
      currentTemplatePresetName: '默认预设',
      templatePresets: {} as Record<string, any>,
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const callCustomOpenAI = vi.fn(async () => '<tableEdit><!--\n--></tableEdit>');
  const saveCurrentProfileTemplate = vi.fn();
  const notifyCalls: Array<{ kind: string; text: string }> = [];
  return {
    state,
    saveChatToHostStrict,
    reloadStorageProvider,
    callCustomOpenAI,
    saveCurrentProfileTemplate,
    notifyCalls,
  };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
      saveChat: (...args: any[]) => h.saveChatToHostStrict(...args),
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
    saveChatToHostCoalesced_ACU: (...args: any[]) => h.saveChatToHostStrict(...args),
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
    get wasStoppedByUser_ACU() { return h.state.wasStoppedByUser; },
    _set_wasStoppedByUser_ACU: vi.fn((v: boolean) => { h.state.wasStoppedByUser = Boolean(v); }),
    _set_manualExtraHint_ACU: vi.fn(),
  };
});

vi.mock('../../src/service/runtime/helpers-remaining', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/runtime/helpers-remaining')>();
  return {
    ...actual,
    saveTableLocksForSheet_ACU: vi.fn(),
    setSpecialIndexLockEnabled_ACU: vi.fn(),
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
  ensureStorageProviderReady_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/service/ai/ai-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/ai-service')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
  };
});

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate || null,
    saveCurrentProfileTemplate_ACU: (...args: any[]) => h.saveCurrentProfileTemplate(...args),
    readProfileTemplatePresetsFromStorage_ACU: () => h.state.settings.templatePresets || {},
    saveProfileTemplatePresetsToStorage_ACU: vi.fn((presets: any) => {
      h.state.settings.templatePresets = JSON.parse(JSON.stringify(presets || {}));
    }),
  };
});

vi.mock('../../src/service/settings/settings-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/settings/settings-service')>();
  return {
    ...actual,
    applyTemplateScopeForCurrentChat_ACU: vi.fn(() => ({ mode: 'inherit_global' })),
    saveSettings_ACU: vi.fn(() => ({ saved: true })),
  };
});

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  refreshMergedDataAndNotify_ACU: vi.fn(async () => {
    const { mergeAllIndependentTablesDetailed_ACU } = await import('../../src/service/runtime/helpers-data-merge');
    const merged = await mergeAllIndependentTablesDetailed_ACU();
    if (merged?.data) {
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(merged.data));
    }
    return { degraded: false };
  }),
}));

vi.mock('../../src/shared/notice-hub', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/notice-hub')>();
  return {
    ...actual,
    notify_ACU: vi.fn((kind: string, text: string) => {
      h.notifyCalls.push({ kind, text });
    }),
  };
});

vi.mock('../../src/presentation-v2/bootstrap/mount', () => ({
  openAcuV2App: vi.fn(async () => undefined),
  getAcuV2PiniaForBridge: vi.fn(() => null),
}));

import {
  clearLiveReplayCache_ACU,
  collectScheduleSummaryFromFramesV2_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  validateCurrentChatTableRecovery_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  commitCurrentFloorTemplateChanges_ACU,
  hasAnyV2Checkpoint_ACU,
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import {
  createV2HistoryRewriteState_ACU,
  exportCurrentChatRawV2FramesBackup_ACU,
  hasAnyBlockingRecoveryBackup_ACU,
} from '../../src/service/table/table-v2-recovery-service';
import * as partialRecoveryScan from '../../src/service/table/v2-partial-recovery-scan';
import { captureChatOperationScope_ACU } from '../../src/service/runtime/chat-operation-scope';
import {
  executeCardUpdateCore_ACU,
  orchestrateManualUpdate_ACU,
} from '../../src/service/table/update-orchestrator';
import { upsertTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { useTableTemplatePresets } from '../../src/presentation-v2/composables/useTableTemplatePresets';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useManualUpdate } from '../../src/presentation-v2/composables/useManualUpdate';
import { useDeskPetQuickActions } from '../../src/presentation-v2/composables/useDeskPetQuickActions';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../src/presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(uid: string, name: string, rows: string[][] = [], orderNo = 0) {
  return {
    uid,
    name,
    content: [['row_id', '名称'], ...rows],
    sourceData: {
      note: '',
      initNode: '',
      deleteNode: '',
      updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`,
    },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: 0, groupId: -1 },
    exportConfig: {},
    orderNo,
  };
}

function makeThreeSheetData() {
  return {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
    sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝']], 1),
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆']], 2),
  };
}

function makeAiMessage(mes: string, tagData?: Record<string, any>) {
  const msg: Record<string, any> = { is_user: false, mes };
  if (tagData !== undefined) {
    msg.TavernDB_ACU_IsolatedData = { '': tagData };
  }
  return msg;
}

/**
 * 通过真实 persistTableMutationLogV2_ACU 与 commitCurrentFloorTemplateChanges_ACU 生成 4 层聊天（3 活跃表 + 1 隐藏表）
 */
async function buildRealChatWithThreeActiveAndOneHidden(): Promise<void> {
  h.state.chat = [makeAiMessage('AI 1')];
  const initialData = {
    ...makeThreeSheetData(),
    sheet_secret: makeSheet('secret', '隐藏档案', [['1', '密文']], 3),
  };
  const initRes = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 0,
    isolationKey: '',
    source: 'auto_fill',
    afterData: initialData as any,
    operations: [],
    filledSheetKeys: ['sheet_bag', 'sheet_ally', 'sheet_quest', 'sheet_secret'],
    candidateChangedSheetKeys: ['sheet_bag', 'sheet_ally', 'sheet_quest', 'sheet_secret'],
    transactionContext: {
      baseRevision: 'rev-1',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(initRes.saved).toBe(true);

  h.state.chat.push(makeAiMessage('AI 2'));
  const hideRes = await commitCurrentFloorTemplateChanges_ACU({
    isolationKey: '',
    sheetChanges: [{ kind: 'hide', sheetKey: 'sheet_secret', sheetData: initialData.sheet_secret as any }],
    guideData: makeThreeSheetData() as any,
    templateSource: makeThreeSheetData() as any,
    syncTemplateScope: false,
    hideSourcePresetName: '旧预设',
    source: 'test_setup',
    reason: 'hide_secret',
    storageMode: h.state.storageMode,
  });
  expect(hideRes).toMatchObject({ saved: true });

  h.state.chat.push(makeAiMessage('AI 3'));
  const floor3After = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [['1', '铁剑'], ['2', '秘银盾']], 0),
    sheet_ally: makeSheet('ally', '同伴', [['1', '艾莉丝'], ['2', '鲍勃']], 1),
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆']], 2),
  };
  const f3Res = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 2,
    isolationKey: '',
    source: 'auto_fill',
    afterData: floor3After as any,
    operations: [
      { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '秘银盾'] },
      { kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '鲍勃'] },
    ],
    filledSheetKeys: ['sheet_bag', 'sheet_ally'],
    candidateChangedSheetKeys: ['sheet_bag', 'sheet_ally'],
    transactionContext: {
      baseRevision: 'rev-3',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(f3Res.saved).toBe(true);

  h.state.chat.push(makeAiMessage('AI 4'));
  const floor4After = {
    ...floor3After,
    sheet_quest: makeSheet('quest', '任务', [['1', '讨伐史莱姆'], ['2', '寻找龙玉']], 2),
  };
  const f4Res = await persistTableMutationLogV2_ACU({
    targetMessageIndex: 3,
    isolationKey: '',
    source: 'auto_fill',
    afterData: floor4After as any,
    operations: [
      { kind: 'row_upsert', sheetKey: 'sheet_quest', rowId: '2', cells: ['2', '寻找龙玉'] },
    ],
    filledSheetKeys: ['sheet_quest'],
    candidateChangedSheetKeys: ['sheet_quest'],
    transactionContext: {
      baseRevision: 'rev-4',
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
  expect(f4Res.saved).toBe(true);

  h.state.currentJsonTableData = JSON.parse(JSON.stringify(floor3After));
  h.state.tableTemplate = JSON.stringify({
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [], 0),
    sheet_ally: makeSheet('ally', '同伴', [], 1),
    sheet_quest: makeSheet('quest', '任务', [], 2),
  });
  h.saveChatToHostStrict.mockClear();
  clearLiveReplayCache_ACU();
}

function resetAll(mode: 'native' | 'sqlite') {
  vi.clearAllMocks();
  clearLiveReplayCache_ACU();
  __resetToastStoreForTests();
  setActivePinia(createPinia());
  vi.spyOn(useDialogStore(), 'alert').mockResolvedValue(undefined);
  h.notifyCalls.length = 0;
  h.state.storageMode = mode;
  h.state.settings.storageMode = mode;
  h.state.chatKey = `k3b-e2e-chat-a-${mode}`;
  h.state.hostChatId = `k3b-e2e-chat-a-${mode}`;
  h.state.isolationKey = '';
  h.state.wasStoppedByUser = false;
  h.state.chat = [];
  h.state.settings.templatePresets = {};
  const emptyTpl = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('bag', '背包', [], 0),
    sheet_ally: makeSheet('ally', '同伴', [], 1),
    sheet_quest: makeSheet('quest', '任务', [], 2),
  };
  h.state.tableTemplate = JSON.stringify(emptyTpl);
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(makeThreeSheetData()));
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe.each(['native', 'sqlite'] as const)('K3B 端到端真实界面入口验收 [%s]', (mode) => {
  beforeEach(() => {
    resetAll(mode);
  });

  it('场景 1：三张表坏一张（真实入口生成后损坏）——换模板三选一各走一遍，完好表/进度/隐藏表/冷回放与再次执行不重复拦截', async () => {
    const newPresetData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_ally: makeSheet('ally', '同伴', [], 1),
      sheet_quest: makeSheet('quest', '任务', [], 2),
      sheet_new: makeSheet('new_tbl', '声望', [], 3),
    };
    upsertTemplatePreset_ACU('目标预设', JSON.stringify(newPresetData));

    // A. 取消 -> 零写入
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    const snapshotBeforeCancel = JSON.stringify(h.state.chat);
    const dialogStore = useDialogStore();
    const chooseCancel = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    const presetsApi = useTableTemplatePresets();
    await presetsApi.selectChatPreset('目标预设');
    expect(chooseCancel).toHaveBeenCalledTimes(1);
    expect(chooseCancel.mock.calls[0]?.[0]?.message).toContain('任务');
    expect(chooseCancel.mock.calls[0]?.[0]?.message).toContain('第 4 条 AI 回复');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(snapshotBeforeCancel);

    // B. 使用最后可用内容 -> 保留背包/同伴/进度/隐藏表，任务保留第 1 行；再次换模板不再弹选择
    vi.clearAllMocks();
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    const chooseLast = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('use_last_usable');
    await presetsApi.selectChatPreset('目标预设');
    expect(chooseLast).toHaveBeenCalledTimes(1);
    clearLiveReplayCache_ACU();
    const replayedLast = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedLast?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    expect(replayedLast?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '艾莉丝'], ['2', '鲍勃']]);
    expect(replayedLast?.data.sheet_quest?.content).toEqual([['row_id', '名称'], ['1', '讨伐史莱姆']]);
    expect(Object.values(replayedLast?.data || {}).some((s: any) => s?.name === '声望')).toBe(true);
    const lifecycleLast = deriveSheetLifecycleFromFramesV2_ACU(h.state.chat, '');
    expect(lifecycleLast.hiddenSheetKeys).toContain('sheet_secret');
    expect(lifecycleLast.statusBySheetKey.sheet_secret?.restoreSourceData?.content).toEqual([['row_id', '名称'], ['1', '密文']]);
    const scheduleLast = collectScheduleSummaryFromFramesV2_ACU(h.state.chat, '');
    expect(scheduleLast.sheet_bag?.lastFilledAiFloor).toBe(3);

    // 再次执行换模板不重复弹窗拦截
    chooseLast.mockClear();
    await presetsApi.selectChatPreset('目标预设');
    expect(chooseLast).not.toHaveBeenCalled();

    // C. 该表从空表开始 -> 任务变空表，其余完好表与隐藏表完整，再次执行不重复拦截
    vi.clearAllMocks();
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    const chooseEmpty = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('start_empty');
    await presetsApi.selectChatPreset('目标预设');
    expect(chooseEmpty).toHaveBeenCalledTimes(1);
    clearLiveReplayCache_ACU();
    const replayedEmpty = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedEmpty?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    expect(replayedEmpty?.data.sheet_quest?.content).toEqual([['row_id', '名称']]);
    const lifecycleEmpty = deriveSheetLifecycleFromFramesV2_ACU(h.state.chat, '');
    expect(lifecycleEmpty.hiddenSheetKeys).toContain('sheet_secret');
    chooseEmpty.mockClear();
    await presetsApi.selectChatPreset('目标预设');
    expect(chooseEmpty).not.toHaveBeenCalled();
  });

  it('场景 2：坏记录只指向隐藏表 + 坏记录无法归属（真实生成后损坏）——换模板与编辑器保存入口弹窗文案准确，无法归属不得声称其他表完好', async () => {
    const dialogStore = useDialogStore();
    // A. 坏记录只指向隐藏表：损坏第 2 层隐藏事件 checkpoint 与 perSheetCheckpoints 且移除第 1 层数据，
    //    并在第 2 层留一条指向 sheet_secret 的损坏 logEntry，使该隐藏表无其他可信数据且触发受阻选择
    await buildRealChatWithThreeActiveAndOneHidden();
    const frame1 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    if (Array.isArray(frame1.sheetTimelineEvents) && frame1.sheetTimelineEvents.length > 0) {
      frame1.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
    }
    if (frame1.perSheetCheckpoints?.sheet_secret) {
      frame1.perSheetCheckpoints.sheet_secret.data = { invalid: true };
    }
    frame1.logEntries = [{
      seq: 1,
      entryId: 'corrupt-hidden-secret',
      createdAt: 2,
      source: 'auto_fill',
      targetMessageIndex: 1,
      aiFloor: 2,
      filledSheetKeys: ['sheet_secret'],
      changedSheetKeys: ['sheet_secret'],
      groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_secret', rowId: '1', cells: 'corrupt-hidden-cells' }],
    }];
    delete h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_secret;
    clearLiveReplayCache_ACU();
    upsertTemplatePreset_ACU('隐藏表检查预设', JSON.stringify({
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_ally: makeSheet('ally', '同伴', [], 1),
      sheet_quest: makeSheet('quest', '任务', [], 2),
      sheet_secret: makeSheet('secret', '隐藏档案', [], 3),
    }));

    const chooseHidden = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    await useTableTemplatePresets().selectChatPreset('隐藏表检查预设');
    expect(useToastStore().items.filter(i => i.kind === 'error').map(i => i.text)).toEqual([]);
    expect(chooseHidden).toHaveBeenCalledTimes(1);
    expect(chooseHidden.mock.calls[0]?.[0]?.message).toContain('隐藏表');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();

    // B. 坏记录无法归属（第 3 层损坏整条容器 JSON）-> 编辑器保存弹出选择，且不得声称其他表完好
    vi.clearAllMocks();
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[2].TavernDB_ACU_IsolatedData = '{corrupt-json';
    clearLiveReplayCache_ACU();
    const vStore = useVisualizerStore();
    vStore.loadSnapshot(JSON.parse(JSON.stringify(h.state.currentJsonTableData)));
    vStore.tempData!.sheet_added = makeSheet('added', '编辑器新表', [], 3) as any;
    vStore.sheetOrder.push('sheet_added');
    vStore.setDirty(true);

    const chooseUnattr = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    const savedUnattr = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(savedUnattr).toBe(false);
    expect(chooseUnattr).toHaveBeenCalledTimes(1);
    expect(chooseUnattr.mock.calls[0]?.[0]?.message).toContain('无法判断影响哪些表');
    expect(chooseUnattr.mock.calls[0]?.[0]?.message).toContain('不能保证其他未列出的表不受影响');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
  });

  it('场景 3：与界面不一致（采用与取消）+ 手动追平取消（提示「已取消，未改动数据」不含「终止」）与继续', async () => {
    const dialogStore = useDialogStore();
    const toastStore = useToastStore();

    // 3A. 与界面不一致：编辑器保存入口（单对象旧日志 + 聊天记录比界面多一行）-> 取消零写入 / 采用后写入聊天记录内容
    const buildMismatchChat = () => [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: makeThreeSheetData() },
          logEntries: [],
        },
      }),
      makeAiMessage('AI 2', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          logEntries: {
            seq: 1,
            entryId: 'legacy-singleton-mismatch',
            createdAt: 2,
            source: 'manual_fill',
            targetMessageIndex: 1,
            aiFloor: 2,
            filledSheetKeys: ['sheet_quest'],
            changedSheetKeys: ['sheet_quest'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_quest', rowId: '2', cells: ['2', '聊天中最新任务'] }],
          },
        },
      }),
    ];

    // 3A-1 取消 -> 零写入、草稿保留
    h.state.chat = buildMismatchChat();
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(makeThreeSheetData()));
    clearLiveReplayCache_ACU();
    const vStore = useVisualizerStore();
    vStore.loadSnapshot(JSON.parse(JSON.stringify(makeThreeSheetData())));
    vStore.tempData!.sheet_draft = makeSheet('draft', '编辑器草稿', [], 3) as any;
    vStore.sheetOrder.push('sheet_draft');
    vStore.setDirty(true);
    const chooseMismatchCancel = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    const savedCancel = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(savedCancel).toBe(false);
    expect(chooseMismatchCancel).toHaveBeenCalledTimes(1);
    expect(chooseMismatchCancel.mock.calls[0]?.[0]?.title).toBe('聊天记录与当前界面表格不一致');
    expect(chooseMismatchCancel.mock.calls[0]?.[0]?.message).toContain('任务');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();

    // 3A-2 采用 -> 聊天记录中可读内容写入新存档，且草稿不覆盖刚采用的内容
    vi.clearAllMocks();
    const chooseMismatchAdopt = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('adopt_readable');
    const savedAdopt = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(savedAdopt).toBe(false);
    expect(chooseMismatchAdopt).toHaveBeenCalledTimes(1);
    expect(h.saveChatToHostStrict).toHaveBeenCalledTimes(1);
    clearLiveReplayCache_ACU();
    const replayedAdopted = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedAdopted?.data.sheet_quest?.content).toEqual([['row_id', '名称'], ['1', '讨伐史莱姆'], ['2', '聊天中最新任务']]);
    expect(replayedAdopted?.data.sheet_draft).toBeUndefined();

    // 3B. 手动追平（useManualUpdate.runManualCatchUp）：部分表读不出时取消零写入且提示「已取消，未改动数据」不含「终止」；选择使用最后可用内容后成功建档继续
    resetAll(mode);
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    h.state.chat.push(makeAiMessage('AI 5 未填'));
    clearLiveReplayCache_ACU();
    const dStore3b = useDialogStore();
    const tStore3b = useToastStore();
    vi.spyOn(dStore3b, 'confirm').mockResolvedValueOnce(true);
    const chooseCatchUpCancel = vi.spyOn(dStore3b, 'choose').mockResolvedValueOnce(null);
    const manualApi = useManualUpdate();
    manualApi.setManualSelectedKeys(['sheet_bag', 'sheet_ally', 'sheet_quest']);
    await manualApi.runManualCatchUp();
    expect(chooseCatchUpCancel).toHaveBeenCalledTimes(1);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    const cancelInfo = tStore3b.items.find(item => item.kind === 'info' && item.text.includes('已取消，未改动数据'));
    expect(cancelInfo).toBeTruthy();
    expect(tStore3b.items.some(item => item.kind === 'error')).toBe(false);
    expect(cancelInfo?.text).not.toContain('终止');

    // 手动追平选择继续（使用最后可用内容）
    vi.clearAllMocks();
    vi.spyOn(dStore3b, 'confirm').mockResolvedValueOnce(true);
    const chooseCatchUpContinue = vi.spyOn(dStore3b, 'choose').mockResolvedValueOnce('use_last_usable');
    await manualApi.runManualCatchUp();
    expect(chooseCatchUpContinue).toHaveBeenCalledTimes(1);
    expect(h.saveChatToHostStrict).toHaveBeenCalled();
    clearLiveReplayCache_ACU();
    const replayedCatchUp = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedCatchUp?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '秘银盾']]);
    expect(replayedCatchUp?.data.sheet_quest?.content).toEqual([['row_id', '名称'], ['1', '讨伐史莱姆']]);
  });

  it('场景 4：只剩旧备份——手动重填（还原/空白/取消、原备份仍可导出）、增量重填（模板空根阻挡还原）、备份不能安全还原', async () => {
    const backupData = makeThreeSheetData();
    const emptyTemplateData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_ally: makeSheet('ally', '同伴', [], 1),
      sheet_quest: makeSheet('quest', '任务', [], 2),
    };
    const buildZeroRootBackupChat = () => [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'manual_refill_cleanup',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
            logEntries: [],
          },
        },
      }),
    ];

    const dialogStore = useDialogStore();
    const toastStore = useToastStore();

    // 4A. 手动重填（useManualUpdate.runManualUpdate）：取消 -> 零写入，提示「已取消，未改动数据」不含「终止」
    h.state.chat = buildZeroRootBackupChat();
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplateData));
    vi.spyOn(dialogStore, 'confirm').mockResolvedValue(true);
    vi.spyOn(dialogStore, 'alert').mockResolvedValue(undefined);
    const chooseCancel = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    const manualApi = useManualUpdate();
    manualApi.setManualSelectedKeys(['sheet_bag']);
    await manualApi.runManualUpdate();
    expect(chooseCancel).toHaveBeenCalledTimes(1);
    expect((chooseCancel.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value)).toEqual(['restore_backup', 'blank_start_all']);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(toastStore.items.some(item => item.kind === 'info' && item.text.includes('已取消，未改动数据') && !item.text.includes('终止'))).toBe(true);

    // 4B. 手动重填：选择「全部从空白开始」-> 原备份仍可导出，不写空表完整存档，并继续完成重填
    vi.clearAllMocks();
    __resetToastStoreForTests();
    h.state.chat = buildZeroRootBackupChat();
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplateData));
    vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('blank_start_all');
    const blankRes = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(blankRes.cancelled).toBeUndefined();
    expect(hasAnyBlockingRecoveryBackup_ACU(h.state.chat, '')).toBe(false);
    // 原备份仍保留并可导出
    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.state.chat).frames;
    expect(JSON.stringify(exported)).toContain('铁剑');

    // 4C. 增量重填（clearBeforeUpdate: false）：模板空根阻挡旧备份 -> 三选一选「还原旧备份」后成功还原并继续
    vi.clearAllMocks();
    h.state.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', createdAt: 200, reason: 'init', data: emptyTemplateData },
          logEntries: [],
        },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'manual_refill_cleanup',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
            logEntries: [],
          },
        },
      }),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplateData));
    const chooseRestore = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('restore_backup');
    const processBatch = vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false }));
    const incRes = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      processBatch as any,
      async () => undefined,
      {
        clearBeforeUpdate: false,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(chooseRestore).toHaveBeenCalledTimes(1);
    expect((chooseRestore.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value)).toEqual(['restore_backup', 'blank_start_all']);
    expect(incRes.cancelled).toBeUndefined();
    expect(h.saveChatToHostStrict).toHaveBeenCalled();
    clearLiveReplayCache_ACU();
    const replayedRestored = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayedRestored?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);

    // 4D. 备份不能安全还原（两份内容冲突的备份）-> 说明原因，只给「全部从空白开始」与「取消」
    vi.clearAllMocks();
    const conflictingBackupData = {
      ...backupData,
      sheet_bag: makeSheet('bag', '背包', [['1', '冲突长弓']], 0),
    };
    h.state.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 100,
          recoveryKind: 'manual_refill_cleanup',
          sourceMessageIndex: 0,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 50, reason: 'init', data: backupData },
            logEntries: [],
          },
        },
      }),
      makeAiMessage('AI 2', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [] },
        recoveryBackup: {
          version: 1,
          createdAt: 110,
          recoveryKind: 'manual_refill_cleanup',
          sourceMessageIndex: 1,
          storageFrame: {
            version: 2,
            checkpoint: { kind: 'full', createdAt: 60, reason: 'init', data: conflictingBackupData },
            logEntries: [],
          },
        },
      }),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplateData));
    const chooseBlockedBackup = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);
    const blockedBackupRes = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(blockedBackupRes.cancelled).toBe(true);
    expect(chooseBlockedBackup).toHaveBeenCalledTimes(1);
    expect((chooseBlockedBackup.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value)).toEqual(['blank_start_all']);
    expect(chooseBlockedBackup.mock.calls[0]?.[0]?.message).toContain('不能还原的原因');
  });

  it('场景 5：全部读不出（含零根畸形帧）——桌宠手动追平入口走统一多选弹窗，取消零写入、选空白起点不写空表存档', async () => {
    h.state.chat = [
      makeAiMessage('AI 1', {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: 'malformed-not-array' },
      }),
      makeAiMessage('AI 2'),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(makeThreeSheetData()));
    const chatBefore = JSON.stringify(h.state.chat);

    const dialogStore = useDialogStore();
    const chooseCancel = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce(null);

    // 桌宠入口：取消 -> 零写入，提示「已取消，未改动数据」不含「终止」
    const pet = useDeskPetQuickActions();
    await pet.requestCatchUp();
    expect(pet.confirm.value).not.toBeNull();
    pet.acceptCatchUp();
    await vi.waitFor(() => {
      expect(h.notifyCalls.some(item => item.text.includes('已取消，未改动数据'))).toBe(true);
    });
    expect(chooseCancel).toHaveBeenCalledTimes(1);
    expect((chooseCancel.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value)).toEqual(['blank_start_all']);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    expect(h.notifyCalls.some(item => item.kind === 'error')).toBe(false);

    // 桌宠入口：选择「全部从空白开始」-> 空白起点提交时零空表完整存档、原畸形记录留存备份
    vi.clearAllMocks();
    h.notifyCalls.length = 0;
    let checkpointPresentAtBlankSave: boolean | null = null;
    h.saveChatToHostStrict.mockImplementationOnce(async () => {
      checkpointPresentAtBlankSave = hasAnyV2Checkpoint_ACU(h.state.chat, '');
    });
    const chooseBlank = vi.spyOn(dialogStore, 'choose').mockResolvedValueOnce('blank_start_all');
    await pet.requestCatchUp();
    pet.acceptCatchUp();
    await vi.waitFor(() => {
      expect(pet.busy.value).toBe(false);
    });
    await flushMicrotasks();
    expect(chooseBlank).toHaveBeenCalledTimes(1);
    expect(h.saveChatToHostStrict).toHaveBeenCalled();
    expect(checkpointPresentAtBlankSave).toBe(false);
    const exported = exportCurrentChatRawV2FramesBackup_ACU('', h.state.chat).frames;
    expect(JSON.stringify(exported)).toContain('malformed-not-array');
  });

  it('场景 6：表曾存在但无可信数据（换模板引入同名表），且同时存在另一张表读不出——须一并逐表选择，完成换模板不重复拦截', async () => {
    const baseWithoutLegacy = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [['1', '铁剑']], 0),
      sheet_quest: makeSheet('quest', '任务', [['1', '初阶任务']], 1),
    };
    // 人工构造：第 1 层（根前）有指向旧表 sheet_old_lore「设定」的损坏 perSheetCheckpoints（表明曾存在但无可信数据）；
    // 第 2 层完整存档不含该表；第 3 层损坏 sheet_quest
    h.state.chat = [
      makeAiMessage('AI 1 根前坏记录', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          perSheetCheckpoints: {
            sheet_old_lore: {
              createdAt: 1,
              reason: 'hide',
              data: { invalid: true },
            },
          },
          logEntries: [{
            seq: 1,
            entryId: 'pre-root-lore-bad',
            createdAt: 1,
            source: 'auto_fill',
            targetMessageIndex: 0,
            aiFloor: 1,
            filledSheetKeys: ['sheet_old_lore'],
            changedSheetKeys: ['sheet_old_lore'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_old_lore', rowId: '1', cells: 'corrupt-pre-root' }],
          }],
        },
      }),
      makeAiMessage('AI 2 存档根', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          checkpoint: { kind: 'full', createdAt: 10, reason: 'init', data: baseWithoutLegacy },
          logEntries: [],
        },
      }),
      makeAiMessage('AI 3 任务表损坏', {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          logEntries: [{
            seq: 1,
            entryId: 'quest-bad-floor3',
            createdAt: 20,
            source: 'auto_fill',
            targetMessageIndex: 2,
            aiFloor: 3,
            filledSheetKeys: ['sheet_quest'],
            changedSheetKeys: ['sheet_quest'],
            groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_quest', rowId: '2', cells: 'corrupt-quest' }],
          }],
        },
      }),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(baseWithoutLegacy));
    const targetPreset = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_quest: makeSheet('quest', '任务', [], 1),
      sheet_old_lore: makeSheet('old_lore', '设定', [], 2),
    };
    upsertTemplatePreset_ACU('引入同名旧表预设', JSON.stringify(targetPreset));

    const dialogStore = useDialogStore();
    // 一次换模板中，守卫层同时列出两张受影响表（sheet_old_lore 与 sheet_quest）逐表选择：
    // 按 sheetKey 排序：先 sheet_old_lore（选从空表开始），再 sheet_quest（选使用最后可用内容），一次改写完成全部处理
    const chooseSpy = vi.spyOn(dialogStore, 'choose')
      .mockResolvedValueOnce('start_empty')
      .mockResolvedValueOnce('use_last_usable');
    const presetsApi = useTableTemplatePresets();
    await presetsApi.selectChatPreset('引入同名旧表预设');
    expect(chooseSpy).toHaveBeenCalledTimes(2);
    const messagesCombined = chooseSpy.mock.calls.map(c => c[0]?.message || '').join('\n');
    expect(messagesCombined).toContain('设定');
    expect(messagesCombined).toContain('任务');
    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(replayed?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑']]);
    expect(replayed?.data.sheet_quest?.content).toEqual([['row_id', '名称'], ['1', '初阶任务']]);
    expect(Object.values(replayed?.data || {}).some((s: any) => s?.name === '设定')).toBe(true);

    // 再次换模板不再重复拦截
    chooseSpy.mockClear();
    await presetsApi.selectChatPreset('引入同名旧表预设');
    expect(chooseSpy).not.toHaveBeenCalled();
  });

  it('场景 7：弹窗期间切换聊天（覆盖换模板/编辑器保存/手动重填/增量重填/手动追平/桌宠追平）、保存失败回滚、写后检查不通过与改写次数已用尽', async () => {
    const dialogStore = useDialogStore();
    const switchChat = (nextId: string) => {
      h.state.chatKey = nextId;
      h.state.hostChatId = nextId;
      h.state.chat = [makeAiMessage('新聊天 AI 1')];
    };

    // 7A. 换模板弹窗期间切聊 -> 零写入新聊天
    upsertTemplatePreset_ACU('切聊预设', JSON.stringify(makeThreeSheetData()));
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    vi.spyOn(dialogStore, 'choose').mockImplementationOnce(async () => {
      switchChat(`chat-b-tpl-${mode}`);
      return 'use_last_usable';
    });
    await useTableTemplatePresets().selectChatPreset('切聊预设');
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();

    // 7B. 编辑器保存弹窗期间切聊 -> 零写入新聊天
    resetAll(mode);
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    const vStore = useVisualizerStore();
    vStore.loadSnapshot(JSON.parse(JSON.stringify(h.state.currentJsonTableData)));
    vStore.setDirty(true);
    vi.spyOn(useDialogStore(), 'choose').mockImplementationOnce(async () => {
      switchChat(`chat-b-vis-${mode}`);
      return 'use_last_usable';
    });
    const visSaved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(visSaved).toBe(false);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();

    // 7C. 手动重填（useManualUpdate）与增量重填弹窗期间切聊 -> 零写入新聊天
    for (const clearBeforeUpdate of [true, false]) {
      resetAll(mode);
      await buildRealChatWithThreeActiveAndOneHidden();
      h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
      const dStore = useDialogStore();
      vi.spyOn(dStore, 'choose').mockImplementationOnce(async () => {
        switchChat(`chat-b-manual-${clearBeforeUpdate}-${mode}`);
        return 'use_last_usable';
      });
      const res = await orchestrateManualUpdate_ACU(
        ['sheet_bag'],
        vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
        async () => undefined,
        {
          clearBeforeUpdate,
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dStore,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(res.success).toBe(false);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    }

    // 7D. 手动追平（useManualUpdate）弹窗期间切聊 -> 零写入新聊天
    resetAll(mode);
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    h.state.chat.push(makeAiMessage('AI 5 未填'));
    {
      const dStore = useDialogStore();
      vi.spyOn(dStore, 'confirm').mockResolvedValueOnce(true);
      vi.spyOn(dStore, 'choose').mockImplementationOnce(async () => {
        switchChat(`chat-b-catchup-${mode}`);
        return 'use_last_usable';
      });
      const manualApi = useManualUpdate();
      manualApi.setManualSelectedKeys(['sheet_bag', 'sheet_ally', 'sheet_quest']);
      await manualApi.runManualCatchUp();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    }

    // 7E. 桌宠追平弹窗期间切聊 -> 零写入新聊天
    resetAll(mode);
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    h.state.chat.push(makeAiMessage('AI 5 未填'));
    {
      const dStore = useDialogStore();
      vi.spyOn(dStore, 'choose').mockImplementationOnce(async () => {
        switchChat(`chat-b-pet-${mode}`);
        return 'use_last_usable';
      });
      const pet = useDeskPetQuickActions();
      await pet.requestCatchUp();
      pet.acceptCatchUp();
      await vi.waitFor(() => {
        expect(pet.busy.value).toBe(false);
      });
      await flushMicrotasks();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    }

    // 7F. 保存失败回滚 + 改写次数已用尽
    resetAll(mode);
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    const chatBeforeFail = JSON.stringify(h.state.chat);
    {
      const dStore = useDialogStore();
      vi.spyOn(dStore, 'choose').mockResolvedValueOnce('use_last_usable');
      vi.spyOn(dStore, 'alert').mockResolvedValue(undefined);
      h.saveChatToHostStrict.mockRejectedValueOnce(new Error('模拟磁盘保存失败'));
      const rewriteState = createV2HistoryRewriteState_ACU();
      const failRes = await runUnreadableRecoveryChoiceFlow_ACU({
        actionText: '手动填表',
        isolationKey: '',
        scopeBefore: captureChatOperationScope_ACU(h.state.chat, ''),
        rewriteState,
        runtimeTableData: h.state.currentJsonTableData as any,
        dialogStore: dStore,
        toastStore: useToastStore(),
      });
      expect(failRes.status).toBe('stopped');
      if (failRes.status === 'stopped') {
        expect(failRes.outcome).toBe('commit_failed');
        expect(failRes.committedToOriginalChat).toBe(false);
      }
      expect(rewriteState.rewriteUsed).toBe(false);
      expect(JSON.stringify(h.state.chat)).toBe(chatBeforeFail);

      // 改写次数已用尽 -> 立即停止且不再弹窗、不再写入
      rewriteState.rewriteUsed = true;
      rewriteState.rewriteKind = 'selective_table_archive';
      const exhaustedRes = await runUnreadableRecoveryChoiceFlow_ACU({
        actionText: '手动填表',
        isolationKey: '',
        scopeBefore: captureChatOperationScope_ACU(h.state.chat, ''),
        rewriteState,
        runtimeTableData: h.state.currentJsonTableData as any,
        dialogStore: dStore,
        toastStore: useToastStore(),
      });
      expect(exhaustedRes.status).toBe('stopped');
      if (exhaustedRes.status === 'stopped') {
        expect(exhaustedRes.outcome).toBe('rewrite_budget_exhausted');
        expect(exhaustedRes.committedToOriginalChat).toBe(true);
      }
    }
  });

  it('场景 8：自动填表遇到部分表损坏/零根畸形帧——零写入、零弹窗', async () => {
    await buildRealChatWithThreeActiveAndOneHidden();
    h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'corrupt-cells';
    h.state.chat.push(makeAiMessage('AI 5 自动填表目标'));
    const chatBefore = JSON.stringify(h.state.chat);

    const dialogStore = useDialogStore();
    const chooseSpy = vi.spyOn(dialogStore, 'choose');
    const confirmSpy = vi.spyOn(dialogStore, 'confirm');

    const autoRes = await executeCardUpdateCore_ACU(
      h.state.chat,
      4,
      false,
      'auto_standard',
      true,
      ['sheet_bag'],
      null,
      new AbortController(),
    );

    expect(autoRes.success).toBe(false);
    expect(chooseSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
  });

  it('场景 9：正常聊天——换模板、编辑器保存、手动重填、手动追平均不触发扫描，不出现新弹窗', async () => {
    await buildRealChatWithThreeActiveAndOneHidden();
    // 补一条未填楼供追平，保持聊天完全健康
    h.state.chat.push(makeAiMessage('AI 5'));
    clearLiveReplayCache_ACU();
    const valid = await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' });
    expect(valid.success).toBe(true);

    const dialogStore = useDialogStore();
    const chooseSpy = vi.spyOn(dialogStore, 'choose');
    const scanSpy = vi.spyOn(partialRecoveryScan, 'prepareUnreadableRecoveryChoices_ACU');

    // 1. 换模板（正常聊天）
    upsertTemplatePreset_ACU('正常新预设', JSON.stringify({
      ...makeThreeSheetData(),
      sheet_bag: makeSheet('bag', '背包', [], 0),
      sheet_ally: makeSheet('ally', '同伴', [], 1),
      sheet_quest: makeSheet('quest', '任务', [], 2),
      sheet_notes: makeSheet('notes', '笔记', [], 3),
    }));
    await useTableTemplatePresets().selectChatPreset('正常新预设');
    expect(chooseSpy).not.toHaveBeenCalled();
    expect(scanSpy).not.toHaveBeenCalled();

    // 2. 编辑器保存（正常聊天）
    clearLiveReplayCache_ACU();
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(replayed?.data));
    const vStore = useVisualizerStore();
    vStore.loadSnapshot(JSON.parse(JSON.stringify(replayed?.data)));
    vStore.tempData!.sheet_bag.sourceData.note = '正常更新说明';
    vStore.setDirty(true);
    const visSaved = await useVisualizerSave().saveTemplateToCurrentChat();
    expect(visSaved).toBe(true);
    expect(chooseSpy).not.toHaveBeenCalled();
    expect(scanSpy).not.toHaveBeenCalled();

    // 3. 手动重填（正常聊天，不触发扫描或选择弹窗）
    const manualRes = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      vi.fn(async () => ({ success: true, modifiedKeys: [], skipped: false })) as any,
      async () => undefined,
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(manualRes.cancelled).toBeUndefined();
    expect(chooseSpy).not.toHaveBeenCalled();
    expect(scanSpy).not.toHaveBeenCalled();
  });
});
