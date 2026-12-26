/**
 * K3B 多余拦截清理回归测试（native 与 sqlite 双模式）：
 *
 * 1. 隐藏表记录损坏但本次操作不涉及该表：
 *    - validateCurrentChatTableRecovery_ACU 放行；
 *    - 换模板、跟随全局、保存模板、编辑器保存、手动填表、增量重填均不弹恢复选择弹窗。
 * 2. 本次操作真要恢复/重新引入损坏的隐藏表：
 *    - 换模板、跟随全局、编辑器保存均通过提交路径返回可识别受阻信息并进入统一选择流程；
 *    - 取消零写入；选择「该表从空表开始」后继续完成原操作，且再次执行不再因同一批旧记录重复拦截；
 *    - 保存模板（不涉及恢复隐藏表）保持基线成功、不弹窗。
 * 3. 坏记录落在待追平楼层内：
 *    - 手动追平预检不再对未裁剪原聊天做额外回放拦截（不弹选择弹窗）。
 * 4. 模板空根 + 带数据旧备份：
 *    - 换模板、跟随全局、保存模板、编辑器保存、手动追平、桌宠追平均不弹旧备份三选一，且不丢原备份；
 *    - 手动填表与增量重填保留旧备份三选一询问（取消零写入）。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'k3b-no-new-blocks-chat',
    hostChatId: 'k3b-no-new-blocks-chat',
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
      apiConfig: { useMainApi: false, url: 'http://localhost', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: 'prompt' }],
      currentTemplatePresetName: '默认预设',
      templatePresets: {} as Record<string, any>,
    } as Record<string, any>,
  };
  const saveChatToHostStrict = vi.fn(async () => undefined);
  const reloadStorageProvider = vi.fn(async () => ({ ok: true, degraded: false }));
  const callCustomOpenAI = vi.fn(async () => {
    if (state.storageMode === 'sqlite') {
      return '<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (99, \'药水\');\n--></tableEdit>';
    }
    return '<tableEdit><!--\ninsertRow(0, {"0": "药水"})\n--></tableEdit>';
  });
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
    TavernHelper_API_ACU: {
      createWorldbookReadGuard: vi.fn(async () => async () => undefined),
      getLorebookEntries: vi.fn(async () => []),
      setLorebookEntries: vi.fn(async () => undefined),
      createLorebookEntries: vi.fn(async () => undefined),
      deleteLorebookEntries: vi.fn(async () => undefined),
      getLorebooks: vi.fn(async () => ['test-lorebook']),
      getCharWorldbookNames: vi.fn(async () => ({ primary: 'test-lorebook', additional: [] })),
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

vi.mock('../../src/shared/defaults-json.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/defaults-json.js')>();
  return {
    ...actual,
    get TABLE_TEMPLATE_ACU() { return h.state.tableTemplate || actual.TABLE_TEMPLATE_ACU; },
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

vi.mock('../../src/service/ai/prompt-builder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/ai/prompt-builder')>();
  return {
    ...actual,
    callCustomOpenAI_ACU: (...args: any[]) => h.callCustomOpenAI(...args),
    prepareAIInput_ACU: vi.fn(async (_msgs?: any, _mode?: any, targetSheetKeys?: any) => ({
      messages: [{ role: 'user', content: 'test' }],
      targetSheetKeys: Array.isArray(targetSheetKeys) ? [...targetSheetKeys] : [],
    })),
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

vi.mock('../../src/data/gateways/character-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/gateways/character-gateway')>();
  return {
    ...actual,
    getCharLorebooks_ACU: vi.fn(async () => ({ primary: 'test-lorebook', additional: [] })),
    getCurrentCharacterWorldbookBinding_ACU: vi.fn(async () => ({
      primary: 'test-lorebook',
      additional: [],
      orderedNames: ['test-lorebook'],
      apiSource: 'getCharWorldbookNames',
    })),
  };
});

vi.mock('../../src/service/worldbook/worldbook-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/service/worldbook/worldbook-service')>();
  return {
    ...actual,
    getCombinedWorldbookContent_ACU: vi.fn(async () => ''),
    getCurrentCharPrimaryLorebook_ACU: vi.fn(async () => 'test-lorebook'),
    getLorebookEntries_ACU: vi.fn(async () => []),
  };
});

vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: vi.fn(async () => h.state.chat),
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
  getCombinedWorldbookContent_ACU: vi.fn(async () => ''),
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
    getNoticeHubSnapshot_ACU: vi.fn(() => ({ tasks: [], notices: [] })),
  };
});

vi.mock('../../src/presentation-v2/bootstrap/mount', () => ({
  openAcuV2App: vi.fn(async () => undefined),
  getAcuV2PiniaForBridge: vi.fn(() => null),
}));

import {
  applyCompatTransitionPlacementsToChat_ACU,
  buildCompatTransitionFixationPlan_ACU,
  clearLiveReplayCache_ACU,
  deriveSheetLifecycleFromFramesV2_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
  validateCurrentChatTableRecovery_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  clearManualRefillSheetDataInRange_ACU,
} from '../../src/service/chat/chat-service';
import {
  commitCurrentFloorTemplateChanges_ACU,
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import {
  executeAutoFillStagingGroups_ACU,
  executeCardUpdateCore_ACU,
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processGroupedRuntimeChunk_ACU,
  processUpdates_ACU,
  processUpdatesBatch_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { exportCurrentChatRawV2FramesBackup_ACU } from '../../src/service/table/table-v2-recovery-service';
import { upsertTemplatePreset_ACU } from '../../src/service/template/template-preset-service';
import { setChatSheetGuideDataForIsolationKey_ACU, setCurrentChatTemplateScopeState_ACU } from '../../src/service/template/chat-scope';
import {
  disposeStorageProvider,
  initStorageProvider,
  reloadStorageProvider,
} from '../../src/service/table/table-storage-strategy';
import { refreshMergedDataAndNotify_ACU } from '../../src/service/worldbook/pipeline';
import { useTableTemplatePresets } from '../../src/presentation-v2/composables/useTableTemplatePresets';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useDeskPetQuickActions } from '../../src/presentation-v2/composables/useDeskPetQuickActions';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../src/presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(
  uid: string,
  name: string,
  rows: any[][] = [],
  orderNo = 0,
  extra?: {
    headers?: string[];
    ddl?: string;
    groupId?: number;
    batchSize?: number;
    hiddenPhysicalColumns?: string[];
    columnAliases?: Record<string, string[]>;
  },
) {
  const headers = extra?.headers ?? ['row_id', '名称'];
  const ddl = extra?.ddl !== undefined
    ? extra.ddl
    : `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`;
  const sourceData: Record<string, any> = {
    note: '',
    initNode: '',
    deleteNode: '',
    updateNode: '',
    ddl,
  };
  if (extra?.hiddenPhysicalColumns) sourceData.hiddenPhysicalColumns = extra.hiddenPhysicalColumns;
  if (extra?.columnAliases) sourceData.columnAliases = extra.columnAliases;
  return {
    uid,
    name,
    content: [headers, ...rows],
    sourceData,
    updateConfig: {
      contextDepth: 5,
      updateFrequency: 1,
      batchSize: extra?.batchSize ?? 5,
      skipFloors: 0,
      groupId: extra?.groupId ?? -1,
    },
    exportConfig: {},
    orderNo,
  };
}

function makeAiMsg(mes: string) {
  return { is_user: false, mes } as Record<string, any>;
}

function resetAll(storageMode: 'native' | 'sqlite') {
  disposeStorageProvider();
  setActivePinia(createPinia());
  const dialog = useDialogStore();
  vi.spyOn(dialog, 'alert').mockResolvedValue(undefined);
  vi.spyOn(dialog, 'confirm').mockResolvedValue(true);
  __resetToastStoreForTests();
  clearLiveReplayCache_ACU();
  h.state.chatKey = `k3b-no-new-blocks-${storageMode}`;
  h.state.hostChatId = `k3b-no-new-blocks-${storageMode}`;
  h.state.isolationKey = '';
  h.state.storageMode = storageMode;
  h.state.settings.storageMode = storageMode;
  h.state.settings.manualUpdateContextDepth = 5;
  h.state.settings.manualUpdateBatchSize = 5;
  h.state.settings.updateBatchSize = 5;
  h.state.chat = [];
  h.state.currentJsonTableData = null;
  h.state.tableTemplate = '';
  h.state.wasStoppedByUser = false;
  h.state.settings.templatePresets = {};
  h.state.settings.currentTemplatePresetName = '默认预设';
  h.saveChatToHostStrict.mockClear();
  h.saveChatToHostStrict.mockImplementation(async () => undefined);
  h.reloadStorageProvider.mockClear();
  h.reloadStorageProvider.mockImplementation(async () => ({ ok: true, degraded: false }));
  h.callCustomOpenAI.mockClear();
  h.callCustomOpenAI.mockImplementation(async () => {
    if (h.state.storageMode === 'sqlite') {
      return '<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (99, \'药水\');\n--></tableEdit>';
    }
    return '<tableEdit><!--\ninsertRow(0, {"0": "药水"})\n--></tableEdit>';
  });
  h.notifyCalls.length = 0;
}

async function persistFloor(params: {
  targetMessageIndex: number;
  afterData: Record<string, any>;
  operations: any[];
  filledSheetKeys: string[];
  changedSheetKeys: string[];
  rev: string;
  source?: string;
}) {
  return persistTableMutationLogV2_ACU({
    targetMessageIndex: params.targetMessageIndex,
    isolationKey: '',
    source: (params.source ?? 'auto_fill') as any,
    afterData: JSON.parse(JSON.stringify(params.afterData)) as any,
    operations: params.operations,
    filledSheetKeys: params.filledSheetKeys,
    candidateChangedSheetKeys: params.changedSheetKeys,
    transactionContext: {
      baseRevision: params.rev,
      assertFresh: () => undefined,
      runCommit: async (commit: any) => commit(),
    },
  });
}

async function buildChatWithCorruptHiddenSheet(mode: 'native' | 'sqlite') {
  resetAll(mode);
  const initialData = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
    sheet_hidden: makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林']], 1),
  };
  h.state.tableTemplate = JSON.stringify(initialData);
  h.state.chat = [makeAiMsg('AI 1')];
  expect((await persistFloor({
    targetMessageIndex: 0,
    afterData: initialData,
    operations: [],
    filledSheetKeys: ['sheet_bag', 'sheet_hidden'],
    changedSheetKeys: ['sheet_bag', 'sheet_hidden'],
    rev: 'r1',
  })).saved).toBe(true);

  h.state.chat.push(makeAiMsg('AI 2'));
  const afterHideData = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
  };
  expect((await commitCurrentFloorTemplateChanges_ACU({
    isolationKey: '',
    sheetChanges: [{ kind: 'hide', sheetKey: 'sheet_hidden', sheetData: initialData.sheet_hidden as any }],
    guideData: afterHideData as any,
    templateSource: afterHideData as any,
    syncTemplateScope: false,
    hideSourcePresetName: '旧预设',
    source: 'test_hide',
    reason: 'hide_hidden',
    storageMode: mode,
  })).saved).toBe(true);

  h.state.chat.push(makeAiMsg('AI 3'));
  const afterFloor3 = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '药水']], 0),
  };
  expect((await persistFloor({
    targetMessageIndex: 2,
    afterData: afterFloor3,
    operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '药水'] }],
    filledSheetKeys: ['sheet_bag'],
    changedSheetKeys: ['sheet_bag'],
    rev: 'r3',
  })).saved).toBe(true);

  // 定点损坏 AI 2 隐藏事件的 checkpoint.data.content
  const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
  const hideEv = frame2.sheetTimelineEvents.find((ev: any) => ev.checkpoint?.timeline?.kind === 'sheet_hide');
  delete hideEv.checkpoint.data.content;

  h.state.chat.push(makeAiMsg('AI 4 待填剧情'));
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterFloor3));
  h.state.tableTemplate = JSON.stringify(afterFloor3);
  h.saveChatToHostStrict.mockClear();
  clearLiveReplayCache_ACU();
}

function buildEmptyRootWithBackupChat(mode: 'native' | 'sqlite') {
  resetAll(mode);
  const backupData = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '旧铁剑']], 0),
  };
  const emptyTemplate = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
  };
  h.state.tableTemplate = JSON.stringify(emptyTemplate);
  h.state.chat = [
    {
      is_user: false,
      mes: 'AI 1',
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'r-empty',
            checkpoint: { kind: 'full', createdAt: 2, reason: 'init', data: JSON.parse(JSON.stringify(emptyTemplate)) },
            logEntries: [],
          },
          recoveryBackup: {
            version: 1,
            createdAt: 1,
            recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
            sourceMessageIndex: 0,
            storageFrame: {
              version: 2,
              headRevision: 'r-backup',
              checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
              logEntries: [],
            },
          },
        },
      },
    },
    makeAiMsg('AI 2 待填楼层'),
  ];
  h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyTemplate));
  clearLiveReplayCache_ACU();
}

describe('R4：完整存档后有兼容过渡根', () => {
  let savedChat: any[];

  async function coldRead(expectedBase = 'full_checkpoint') {
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(savedChat, '', {
      updateRuntimeState: false, skipSnapshotCache: true, compatibilityMode: 'disabled',
    });
    expect(replay?.baseKind).toBe(expectedBase);
    return replay!.data;
  }

  async function buildChat(withOwner: boolean) {
    resetAll('native');
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const names = ['全局数据表', '纪要表', '背包物品表', '大总结', '任务与事件表', '选项表', '重要角色表', '主角技能表', '主角信息表'];
    const keys = ['sheet_quan_ju_shu_ju_biao', 'sheet_ji_yao_biao', 'sheet_bag', 'sheet_summary', 'sheet_task', 'sheet_choices', 'sheet_role', 'sheet_skill', 'sheet_player'];
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      ...Object.fromEntries(keys.map((key, i) => [key, makeSheet(key, names[i], [], i)])),
    };
    Object.assign(template, { sheet_ji_yao_biao: makeSheet(keys[1], names[1], [], 1, {
      headers: ['row_id', '编码索引', '纪要'],
      ddl: 'CREATE TABLE sheet_ji_yao_biao (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  code TEXT, -- 编码索引\n  note TEXT -- 纪要\n);',
    }) });
    h.state.tableTemplate = JSON.stringify(template);
    const initialData = JSON.parse(h.state.tableTemplate);
    initialData[keys[0]].content.push(['1', '大厅1']);
    initialData[keys[1]].content.push(['1', 'AM0001', '旧纪要']);
    h.state.chat = Array.from({ length: 7 }, (_, i) => ({ is_user: i % 2 === 1, mes: `message ${i}` }));
    expect((await persistFloor({ targetMessageIndex: 6, afterData: initialData, operations: [],
      filledSheetKeys: keys, changedSheetKeys: keys.slice(0, 2), rev: 'r4' })).saved).toBe(true);
    const owner = withOwner ? [keys[1]] : [];
    const entry = {
      seq: 1, entryId: 'post-bad-1', createdAt: 1700000003000, source: 'manual_update', targetMessageIndex: 8,
      aiFloor: 5, filledSheetKeys: owner, changedSheetKeys: owner, groupKeys: [],
      operations: [{ kind: 'corrupt_unknown_op_after_root', ...(withOwner ? { sheetKey: keys[1] } : {}) }],
    };
    h.state.chat.push({ is_user: true, mes: 'user' }, {
      ...makeAiMsg('AI 5'), TavernDB_ACU_IsolatedData: { '': {
        _acu_storage_version: 2, storageFrame: { version: 2, headRevision: 'r5', logEntries: [entry] },
      } },
    });
    const plan = await buildCompatTransitionFixationPlan_ACU(h.state.chat, '', { allowIdentityRemaps: false });
    if (!plan.ok) throw new Error(plan.reason);
    applyCompatTransitionPlacementsToChat_ACU(h.state.chat, '', plan.placements);
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    upsertTemplatePreset_ACU('trial-template-b', JSON.stringify({ ...template,
      sheet_ce_shi_xin_biao: makeSheet('sheet_ce_shi_xin_biao', '测试新表', [], 9),
    }));
    h.saveChatToHostStrict.mockClear();
    savedChat = JSON.parse(JSON.stringify(h.state.chat));
    h.saveChatToHostStrict.mockImplementation(async () => {
      savedChat = JSON.parse(JSON.stringify(h.state.chat));
    });
    return { keys, choose: vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null) };
  }

  function checkBackup() {
    const backup = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', savedChat).frames);
    expect(backup).toContain('corrupt_unknown_op_after_root');
    expect(backup).toContain('post-bad-1');
  }

  it.each([true, false])('D1/D4 换模板：旧行与新增表均可冷读，坏记录可导出，带归属=%s', async (owned) => {
    const { keys, choose } = await buildChat(owned);
    await useTableTemplatePresets().selectChatPreset('trial-template-b');
    expect(useToastStore().items.filter(item => item.kind === 'error')).toEqual([]);
    expect(useToastStore().items.filter(item => item.kind === 'info' && item.text.includes('已留备份'))).toHaveLength(1);
    expect(choose).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).toHaveBeenCalled();
    const data = await coldRead();
    expect(data[keys[0]].content.slice(1)).toEqual([['1', '大厅1']]);
    expect(data[keys[1]].content.slice(1)).toEqual([['1', 'AM0001', '旧纪要']]);
    expect(data.sheet_ce_shi_xin_biao.name).toBe('测试新表');
    checkBackup();
  });

  it('D2 手动重填：全选九表最近一层，连续填写、换模板及冷读', async () => {
    const { keys, choose } = await buildChat(true);
    for (const n of [14, 15]) {
      h.callCustomOpenAI.mockResolvedValue(`<tableEdit><!--\ninsertRow(0, {"0":"大厅${n}"})\ninsertRow(1, {"0":"AM0002","1":"纪要${n}"})\n--></tableEdit>`);
      const result = await orchestrateManualUpdate_ACU(keys,
        (indices, mode, options) => processUpdatesBatch_ACU(indices, mode, options,
          (messages, index, updateMode, silent, targets, request, progress, abort) =>
            executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request,
              abort ?? new AbortController(), progress)),
        async () => { await refreshMergedDataAndNotify_ACU(); }, { clearBeforeUpdate: true });
      expect(result.success, result.error).toBe(true);
      if (n === 14) expect(result.currentTableArchiveNotice).toContain('已留备份');
      else expect(result.currentTableArchiveNotice).toBeUndefined();
      expect(JSON.stringify(savedChat)).not.toContain('manualRefillSessionV1');
      const data = await coldRead();
      expect(data[keys[0]].content.map(row => row[1])).toEqual(['名称', '大厅1', `大厅${n}`]);
      expect(data[keys[1]].content.slice(1)).toEqual([['1', 'AM0001', '旧纪要'], ['2', 'AM0002', `纪要${n}`]]);
      checkBackup();
    }
    await useTableTemplatePresets().selectChatPreset('trial-template-b');
    expect(choose).not.toHaveBeenCalled();
    expect((await coldRead()).sheet_ce_shi_xin_biao.name).toBe('测试新表');
  });

  it.each(['追平', '自动'])('%s：同楼后续日志仍能直接写入过渡根，不丢旧行', async kind => {
    const { keys, choose } = await buildChat(true);
    h.callCustomOpenAI.mockResolvedValue('<tableEdit><!--\ninsertRow(0, {"0":"大厅7"})\n--></tableEdit>');
    const refreshData = async () => { await refreshMergedDataAndNotify_ACU(); };
    if (kind === '追平') {
      const result = await orchestrateManualCatchUp_ACU(keys, refreshData, {});
      expect(result.success, result.error).toBe(true);
      expect(result.currentTableArchiveNotice).toMatch(/旧记录读不出.*原记录.*可导出/);
      expect(result.currentTableArchiveNotice?.match(/旧记录读不出/g)).toHaveLength(1);
      const again = await orchestrateManualCatchUp_ACU(keys, refreshData, {});
      expect(again.outcome).toBe('no_work');
      expect(again.currentTableArchiveNotice).toBeUndefined();
    } else {
      const plan = buildAutoUpdatePlan_ACU(h.state.chat, h.state.currentJsonTableData!, h.state.settings, '');
      const result = await executeAutoUpdatePlan_ACU(plan, h.state.settings, vi.fn(), {
        processUpdates: processUpdates_ACU,
        processGroupedUpdates: processGroupedRuntimeChunk_ACU,
        processStagingGroupedUpdates: (groups, mode, opts) => executeAutoFillStagingGroups_ACU(groups, mode, {
          ...opts, boundary: plan.boundary,
        }),
        refreshData,
        loadAllChatMessages: async () => undefined,
        purgeOldLayerData: async () => undefined,
      });
      expect(result.success).toBe(true);
    }
    expect(choose).not.toHaveBeenCalled();
    expect(h.saveChatToHostStrict).toHaveBeenCalled();
    const data = await coldRead('compat_transition_checkpoint');
    expect(data[keys[0]].content.map(row => row[1])).toEqual(['名称', '大厅1', '大厅7']);
    expect(data[keys[1]].content.slice(1)).toEqual([['1', 'AM0001', '旧纪要']]);
    checkBackup();
  });

  it('正常聊天追平：不显示旧记录轻提示，不改写原存档', async () => {
    const { keys, choose } = await buildChat(true);
    delete h.state.chat[8].TavernDB_ACU_IsolatedData;
    clearLiveReplayCache_ACU();
    h.callCustomOpenAI.mockResolvedValue('<tableEdit><!--\ninsertRow(0, {"0":"大厅7"})\n--></tableEdit>');
    const result = await orchestrateManualCatchUp_ACU(keys,
      async () => { await refreshMergedDataAndNotify_ACU(); }, {});
    expect(result.success, result.error).toBe(true);
    expect(result.currentTableArchiveNotice).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
    expect(savedChat[6].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.kind).toBe('full');
    expect((await coldRead())[keys[0]].content.map(row => row[1])).toEqual(['名称', '大厅1', '大厅7']);
  });

  it.each(['取消', '保存失败'])('D2 重填前建档%s：零批次，原聊天完整保留', async kind => {
    const { keys } = await buildChat(true);
    const before = JSON.stringify(h.state.chat);
    const abort = new AbortController();
    if (kind === '取消') abort.abort();
    else h.saveChatToHostStrict.mockRejectedValueOnce(new Error('模拟保存失败'));
    const process = vi.fn();
    const result = await orchestrateManualUpdate_ACU(keys, process,
      async () => { await refreshMergedDataAndNotify_ACU(); },
      { clearBeforeUpdate: true, abortSignal: abort.signal });
    expect(result.success).toBe(false);
    if (kind === '取消') expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    else expect(result.error).toContain('模拟保存失败');
    expect(result.currentTableArchiveNotice).toBeUndefined();
    expect(process).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(before);
    expect(JSON.stringify(savedChat)).toBe(before);
  });

  it('D1 建档保存失败：原聊天完整回滚，不提示已留备份', async () => {
    await buildChat(true);
    const before = JSON.stringify(h.state.chat);
    h.saveChatToHostStrict.mockRejectedValueOnce(new Error('模拟保存失败'));
    await useTableTemplatePresets().selectChatPreset('trial-template-b');
    expect(useToastStore().items.some(item => item.kind === 'error' && item.text.includes('模拟保存失败'))).toBe(true);
    expect(useToastStore().items.some(item => item.kind === 'info' && item.text.includes('已留备份'))).toBe(false);
    expect(JSON.stringify(h.state.chat)).toBe(before);
    expect(JSON.stringify(savedChat)).toBe(before);
  });
});

describe.each(['native', 'sqlite'] as const)('R7 过渡存档重填 [%s]', mode => {
  const keys = ['sheet_bag', 'sheet_skill', 'sheet_role'];
  const saves: any[][] = [];
  const refresh = async () => { await refreshMergedDataAndNotify_ACU(); };

  async function setup(depth: number, batchSize: number, opts?: { staleInTransitionFloor?: boolean }) {
    resetAll(mode);
    h.state.settings.manualUpdateContextDepth = depth;
    h.state.settings.manualUpdateBatchSize = batchSize;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      ...Object.fromEntries(keys.map((key, i) => [key, makeSheet(key, ['背包', '技能', '角色'][i], [], i,
        { groupId: i + 1, batchSize })])),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const base = JSON.parse(h.state.tableTemplate);
    for (const key of keys) base[key].content.push(['1', `base-${key}`]);
    h.state.chat = [makeAiMsg('AI 1')];
    expect((await persistFloor({ targetMessageIndex: 0, afterData: base, operations: [],
      filledSheetKeys: keys, changedSheetKeys: keys, rev: 'r7' })).saved).toBe(true);
    for (let i = 1; i <= depth; i++) h.state.chat.push(makeAiMsg(`AI ${i + 1}`));
    const transitionLogEntries: any[] = [];
    if (opts?.staleInTransitionFloor) {
      transitionLogEntries.push({
        seq: 1, entryId: 'r7-stale', createdAt: 1700000002000, source: 'manual_update', targetMessageIndex: depth,
        aiFloor: depth + 1, filledSheetKeys: keys, changedSheetKeys: keys, groupKeys: [],
        operations: keys.map(key => ({ kind: 'row_upsert', sheetKey: key, rowId: '2', cells: ['2', `stale-${key}`] })),
      });
    }
    transitionLogEntries.push({
      seq: transitionLogEntries.length + 1, entryId: 'r7-bad', createdAt: 1700000003000, source: 'manual_update',
      targetMessageIndex: depth, aiFloor: depth + 1, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
      operations: [{ kind: 'bad_unknown' }],
    });
    h.state.chat[depth].TavernDB_ACU_IsolatedData = { '': {
      _acu_storage_version: 2, storageFrame: { version: 2, headRevision: 'bad', logEntries: transitionLogEntries },
    } };
    const plan = await buildCompatTransitionFixationPlan_ACU(h.state.chat, '', { allowIdentityRemaps: false });
    if (!plan.ok) throw new Error(plan.reason);
    applyCompatTransitionPlacementsToChat_ACU(h.state.chat, '', plan.placements);
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });
    return vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
  }

  function refill(selected: string[], label: string) {
    let n = 0;
    h.callCustomOpenAI.mockImplementation(async (dynamicContent?: any) => {
      const targets: string[] = dynamicContent?.targetSheetKeys?.length ? dynamicContent.targetSheetKeys : [selected[0]];
      const key = targets[0];
      n++;
      const edit = mode === 'sqlite'
        ? `INSERT INTO ${key} (row_id, name) VALUES (${10 + n}, '${label}${n}');`
        : `insertRow(${keys.indexOf(key)}, {"0":"${label}${n}"})`;
      return `<tableEdit><!--\n${edit}\n--></tableEdit>`;
    });
    return orchestrateManualUpdate_ACU(selected,
      (indices, update, options) => processUpdatesBatch_ACU(indices, update, options,
        (messages, index, updateMode, silent, targets, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request,
            abort ?? new AbortController(), progress)), refresh, { clearBeforeUpdate: true });
  }

  async function cold() {
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(saves.at(-1)!, '', {
      updateRuntimeState: false, skipSnapshotCache: true, compatibilityMode: 'disabled',
    });
    expect(replay?.baseKind).toBe('full_checkpoint');
    return replay!.data;
  }

  function checkSaves() {
    expect(saves.length).toBeGreaterThan(1);
    saves.forEach((chat, i) => {
      const frames = exportCurrentChatRawV2FramesBackup_ACU('', chat).frames;
      expect(JSON.stringify(chat).includes('bad_unknown'), `第 ${i + 1} 次保存`).toBe(true);
      expect(JSON.stringify(frames).includes('bad_unknown'), `第 ${i + 1} 次保存导出`).toBe(true);
    });
  }

  it.each([1, 2])('B1 全选三组重填后两层，逐次保存及导出保留坏记录，批大小 %i', async batch => {
    const choose = await setup(2, batch);
    const result = await refill(keys, 'REFILL');
    expect(result.success, result.error).toBe(true);
    expect(result.currentTableArchiveNotice).toContain('已留备份');
    expect(choose).not.toHaveBeenCalled();
    checkSaves();
    const data = await cold();
    for (const key of keys) expect(data[key].content.slice(1).map(row => row[1])).toEqual([
      `base-${key}`, ...Array(2 / batch).fill(expect.stringMatching(/^REFILL/)),
    ]);
  });

  it('B2 全选重填过渡存档所在楼层，清除范围内旧值且保留范围前旧行与坏记录备份', async () => {
    const choose = await setup(1, 1, { staleInTransitionFloor: true });
    const result = await refill(keys, 'FRESH');
    expect(result.success, result.error).toBe(true);
    expect(result.currentTableArchiveNotice).toContain('已留备份');
    expect(choose).not.toHaveBeenCalled();
    checkSaves();
    const data = await cold();
    for (const key of keys) {
      expect(data[key].content.slice(1).map(row => row[1])).toEqual([
        `base-${key}`, expect.stringMatching(/^FRESH/),
      ]);
      expect(JSON.stringify(data[key])).not.toContain(`stale-${key}`);
      expect(h.state.currentJsonTableData?.[key]?.content.slice(1).map((row: any[]) => row[1])).toEqual(
        data[key].content.slice(1).map(row => row[1]),
      );
    }
  });

  it('B2 部分选表重填过渡存档所在楼层，仅清除选中表旧值且保留未选表与坏记录备份', async () => {
    const choose = await setup(1, 1, { staleInTransitionFloor: true });
    const result = await refill(['sheet_bag'], 'FRESH');
    expect(result.success, result.error).toBe(true);
    expect(result.currentTableArchiveNotice).toContain('已留备份');
    expect(choose).not.toHaveBeenCalled();
    checkSaves();
    const data = await cold();
    expect(data.sheet_bag.content.slice(1).map(row => row[1])).toEqual([
      'base-sheet_bag', expect.stringMatching(/^FRESH/),
    ]);
    expect(JSON.stringify(data.sheet_bag)).not.toContain('stale-sheet_bag');
    expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((row: any[]) => row[1])).toEqual(
      data.sheet_bag.content.slice(1).map(row => row[1]),
    );
    for (const key of ['sheet_skill', 'sheet_role']) {
      expect(data[key].content.slice(1).map(row => row[1])).toEqual([`base-${key}`, `stale-${key}`]);
    }
  });
});

describe.each(['native', 'sqlite'] as const)('R10-1 过渡存档同楼缺失或损坏 storageFrame 写入 [%s]', mode => {
  const saves: any[][] = [];

  function makeTransitionTag(frameKind: 'missing' | 'corrupt_obj' | 'corrupt_str') {
    const oldData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '旧铁剑']], 0),
    };
    const tag: Record<string, any> = {
      compatTransitionCheckpoint: {
        version: 1,
        kind: 'compat_replay_transition',
        createdAt: 1700000001000,
        data: JSON.parse(JSON.stringify(oldData)),
        cutoff: { messageIndex: 0, seq: 3, operationIndex: 0 },
        scheduleSummary: { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } },
        tolerances: ['unknown_operation_kind_skipped:legacy_bad'],
      },
      recoveryBackup: {
        version: 1,
        createdAt: 1700000000100,
        recoveryKind: 'current_table_archive',
        sourceMessageIndex: 0,
        rawIsolatedData: 'existing_primary_backup_marker',
      },
      recoveryBackupHistory: [{
        version: 1,
        createdAt: 1700000000050,
        recoveryKind: 'current_table_archive',
        sourceMessageIndex: 0,
        rawIsolatedData: 'existing_history_backup_marker',
      }],
    };
    if (frameKind === 'corrupt_obj') {
      tag._acu_storage_version = 2;
      tag.storageFrame = { version: 2, logEntries: 'corrupt_log_entries_marker' };
    } else if (frameKind === 'corrupt_str') {
      tag.storageFrame = 'corrupt_storage_frame_str_marker';
    }
    return { tag, oldData };
  }

  it.each(['missing', 'corrupt_obj'] as const)('persistTableMutationLogV2_ACU 同楼新写入冷回放可见旧行与新行 (%s)', async (frameKind) => {
    resetAll(mode);
    const { tag, oldData } = makeTransitionTag(frameKind);
    h.state.tableTemplate = JSON.stringify({
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
    });
    h.state.chat = [{ ...makeAiMsg('AI 1'), TavernDB_ACU_IsolatedData: { '': tag } }];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(oldData));
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });

    const afterData = JSON.parse(JSON.stringify(oldData));
    afterData.sheet_bag.content.push(['2', '新药水']);
    const operations = mode === 'sqlite'
      ? [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_bag', statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (2, '新药水');"] }]
      : [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '新药水'] }];
    const res = await persistFloor({
      targetMessageIndex: 0,
      afterData,
      operations,
      filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'],
      rev: 'r10-1',
    });
    expect(res.saved, res.error).toBe(true);
    expect(saves.length).toBeGreaterThanOrEqual(1);
    const savedChat = saves.at(-1)!;
    expect(JSON.stringify(h.state.chat)).toBe(JSON.stringify(savedChat));

    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(savedChat, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.data?.sheet_bag?.content.slice(1)).toEqual([['1', '旧铁剑'], ['2', '新药水']]);

    const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', savedChat).frames);
    expect(exported).toContain('existing_primary_backup_marker');
    expect(exported).toContain('existing_history_backup_marker');
    expect(exported).toContain('unknown_operation_kind_skipped:legacy_bad');
    if (frameKind === 'corrupt_obj') {
      expect(exported).toContain('corrupt_log_entries_marker');
      const savedTag = savedChat[0].TavernDB_ACU_IsolatedData[''];
      const frameBackup = (savedTag.recoveryBackupHistory || []).find((b: any) => JSON.stringify(b).includes('corrupt_log_entries_marker'))
        ?? (JSON.stringify(savedTag.recoveryBackup || {}).includes('corrupt_log_entries_marker') ? savedTag.recoveryBackup : null);
      expect(frameBackup).toBeTruthy();
      expect(frameBackup.rawIsolatedData).toBeUndefined();
      expect(frameBackup.storageFrame).toEqual({ version: 2, logEntries: 'corrupt_log_entries_marker' });
      expect(frameBackup.sourceMessageIndex).toBe(0);
    }
  });

  it('R10-F5 损坏 storageFrame 经 getOrInitV2Frame_ACU 备份后，后续重填不多弹旧备份选择且数据不丢', async () => {
    resetAll(mode);
    const { tag, oldData } = makeTransitionTag('corrupt_obj');
    delete tag.recoveryBackup;
    delete tag.recoveryBackupHistory;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(template);
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    h.state.chat = [
      { ...makeAiMsg('AI 1'), TavernDB_ACU_IsolatedData: { '': tag } },
      makeAiMsg('AI 2'),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(oldData));
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });

    const afterData = JSON.parse(JSON.stringify(oldData));
    afterData.sheet_bag.content.push(['2', '过渡后新行']);
    const operations = mode === 'sqlite'
      ? [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_bag', statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (2, '过渡后新行');"] }]
      : [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '过渡后新行'] }];
    const persistRes = await persistFloor({
      targetMessageIndex: 0,
      afterData,
      operations,
      filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'],
      rev: 'r10-f5-0',
    });
    expect(persistRes.saved, persistRes.error).toBe(true);
    const backup = h.state.chat[0].TavernDB_ACU_IsolatedData[''].recoveryBackup;
    expect(backup.rawIsolatedData).toBeUndefined();
    expect(backup.storageFrame).toEqual({ version: 2, logEntries: 'corrupt_log_entries_marker' });
    expect(backup.sourceMessageIndex).toBe(0);

    h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterData));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    h.callCustomOpenAI.mockImplementation(async () => (
      mode === 'sqlite'
        ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (3, '重填新行');\n--></tableEdit>"
        : '<tableEdit><!--\ninsertRow(0, {"0":"重填新行"})\n--></tableEdit>'
    ));
    const refillRes = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      (indices, update, options) => processUpdatesBatch_ACU(
        indices,
        update,
        options,
        (messages, index, updateMode, silent, targets, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request, abort ?? new AbortController(), progress),
      ),
      async () => { await refreshMergedDataAndNotify_ACU(); },
      { clearBeforeUpdate: true },
    );
    expect(refillRes.success, refillRes.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();

    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(saves.at(-1)!, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.baseKind).toBe('full_checkpoint');
    expect(cold?.data?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(['旧铁剑', '过渡后新行', '重填新行']);
    expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames)).toContain('corrupt_log_entries_marker');
  });

  function setupEmptyTransitionChat(opts: {
    frameMode: 'no_frame' | 'empty_frame';
    withBackup: boolean;
    withSchedule?: boolean;
    marker: string;
    transitionOnLaterFloor?: boolean;
  }) {
    resetAll(mode);
    const emptyData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
    };
    const backupData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '备份旧铁剑']], 0, { groupId: 1, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(emptyData);
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const transitionIndex = opts.transitionOnLaterFloor ? 1 : 0;
    const transitionCheckpoint: Record<string, any> = {
      version: 1,
      kind: 'compat_replay_transition',
      createdAt: 1700000002000,
      data: JSON.parse(JSON.stringify(emptyData)),
      cutoff: { messageIndex: transitionIndex, seq: 1, operationIndex: 0 },
      tolerances: [`unknown_operation_kind_skipped:${opts.marker}`],
    };
    if (opts.withSchedule) {
      transitionCheckpoint.scheduleSummary = { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } };
    }
    const backupEntry = {
      version: 1,
      createdAt: 1700000001000,
      recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
      sourceMessageIndex: 0,
      storageFrame: {
        version: 2,
        headRevision: 'r-old-backup',
        checkpoint: { kind: 'full', createdAt: 1700000001000, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
        logEntries: [],
      },
    };
    if (opts.transitionOnLaterFloor) {
      const floor0Tag: Record<string, any> = opts.withBackup ? { recoveryBackup: backupEntry } : {};
      const floor1Tag: Record<string, any> = { compatTransitionCheckpoint: transitionCheckpoint };
      if (opts.frameMode === 'empty_frame') {
        floor1Tag._acu_storage_version = 2;
        floor1Tag.storageFrame = { version: 2, logEntries: [] };
      }
      h.state.chat = [
        { ...makeAiMsg('AI 1'), TavernDB_ACU_IsolatedData: { '': floor0Tag } },
        { ...makeAiMsg('AI 2'), TavernDB_ACU_IsolatedData: { '': floor1Tag } },
      ];
    } else {
      const tag: Record<string, any> = {
        compatTransitionCheckpoint: transitionCheckpoint,
        ...(opts.withBackup ? { recoveryBackup: backupEntry } : {}),
      };
      if (opts.frameMode === 'empty_frame') {
        tag._acu_storage_version = 2;
        tag.storageFrame = { version: 2, logEntries: [] };
      }
      h.state.chat = [{ ...makeAiMsg('AI 1'), TavernDB_ACU_IsolatedData: { '': tag } }];
    }
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(emptyData));
  }

  it.each([
    ['no_frame', true],
    ['empty_frame', true],
    ['no_frame', false],
    ['empty_frame', false],
  ] as const)(
    'R10-F8 空表头过渡存档 + 带数据旧备份 (%s, clearBeforeUpdate=%s)：弹出选择，取消零写入',
    async (frameMode, clearBeforeUpdate) => {
      setupEmptyTransitionChat({ frameMode, withBackup: true, marker: `empty_trans_${frameMode}` });
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      const before = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const choose = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      h.saveChatToHostStrict.mockClear();

      const res = await orchestrateManualUpdate_ACU(
        ['sheet_bag'],
        vi.fn(async () => ({ success: true, modifiedKeys: ['sheet_bag'], skipped: false })) as any,
        async () => { await refreshMergedDataAndNotify_ACU(); },
        {
          clearBeforeUpdate,
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(choose).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.cancelled).toBe(true);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(before);
    },
  );

  it.each(['restore_backup', 'blank_start_all'] as const)(
    'R10-F8-choice 空表头过渡存档 + 带数据旧备份，用户选择 %s 后填表完成，冷回放与导出正确',
    async (choice) => {
      const marker = `empty_trans_${choice}`;
      setupEmptyTransitionChat({
        frameMode: 'empty_frame',
        withBackup: true,
        marker,
        transitionOnLaterFloor: choice === 'restore_backup',
      });
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      const dialog = useDialogStore();
      const choose = vi.spyOn(dialog, 'choose').mockResolvedValue(choice);
      saves.length = 0;
      h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (2, '新填行');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(0, {"0":"新填行"})\n--></tableEdit>'
      ));

      const res = await orchestrateManualUpdate_ACU(
        ['sheet_bag'],
        (indices, update, options) => processUpdatesBatch_ACU(
          indices,
          update,
          options,
          (messages, index, updateMode, silent, targets, request, progress, abort) =>
            executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request, abort ?? new AbortController(), progress),
        ),
        async () => { await refreshMergedDataAndNotify_ACU(); },
        {
          clearBeforeUpdate: true,
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(choose).toHaveBeenCalledTimes(1);
      expect(res.success, res.error).toBe(true);
      expect(saves.length).toBeGreaterThanOrEqual(1);
      const savedChat = saves.at(-1)!;
      // 确认原位置的空过渡存档已被移除，不再作为回放根
      for (const msg of savedChat) {
        const tag = msg?.TavernDB_ACU_IsolatedData?.[''];
        expect(tag?.compatTransitionCheckpoint).toBeUndefined();
        expect(tag?.spv79TransitionCheckpoint).toBeUndefined();
      }
      clearLiveReplayCache_ACU();
      const cold = await loadTableStateFromFramesV2Detailed_ACU(savedChat, '', {
        updateRuntimeState: false,
        skipSnapshotCache: true,
        compatibilityMode: 'disabled',
      });
      expect(cold?.baseKind).toBe('full_checkpoint');
      if (choice === 'restore_backup') {
        expect(cold?.data?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(['备份旧铁剑', '新填行']);
      } else {
        expect(cold?.data?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(['新填行']);
      }
      const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', savedChat).frames);
      expect(exported).toContain('备份旧铁剑');
      expect(exported).toContain(marker);
    },
  );

  it('R10-F8-no-backup 空表头过渡存档但没有旧备份：不弹窗并正常完成重填', async () => {
    setupEmptyTransitionChat({ frameMode: 'empty_frame', withBackup: false, marker: 'empty_trans_no_backup' });
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const dialog = useDialogStore();
    const choose = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });
    h.callCustomOpenAI.mockImplementation(async () => (
      mode === 'sqlite'
        ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (1, '无备份新行');\n--></tableEdit>"
        : '<tableEdit><!--\ninsertRow(0, {"0":"无备份新行"})\n--></tableEdit>'
    ));

    const res = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      (indices, update, options) => processUpdatesBatch_ACU(
        indices,
        update,
        options,
        (messages, index, updateMode, silent, targets, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request, abort ?? new AbortController(), progress),
      ),
      async () => { await refreshMergedDataAndNotify_ACU(); },
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(res.success, res.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();
    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(saves.at(-1)!, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.baseKind).toBe('full_checkpoint');
    expect(cold?.data?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(['无备份新行']);
  });

  it('R10-F8-with-progress 空表头过渡存档带填表进度 + 有旧备份：弹出三选一，不落死路', async () => {
    setupEmptyTransitionChat({
      frameMode: 'empty_frame',
      withBackup: true,
      withSchedule: true,
      marker: 'empty_trans_with_progress',
    });
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const before = JSON.stringify(h.state.chat);
    const dialog = useDialogStore();
    const choose = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
    h.saveChatToHostStrict.mockClear();

    const res = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      vi.fn(async () => ({ success: true, modifiedKeys: ['sheet_bag'], skipped: false })) as any,
      async () => { await refreshMergedDataAndNotify_ACU(); },
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(choose).toHaveBeenCalledTimes(1);
    expect(res.success).toBe(false);
    expect(res.cancelled).toBe(true);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(before);
  });

  it('R10-F8b 空表头过渡存档但后续日志已写入数据行 + 旧备份：手动重填不弹窗并保留后续日志行', async () => {
    resetAll(mode);
    const emptyData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
    };
    const withPostLogData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '后续日志行']], 0, { groupId: 1, batchSize: 1 }),
    };
    const backupData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '备份旧铁剑']], 0, { groupId: 1, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(emptyData);
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    h.state.chat = [
      {
        ...makeAiMsg('AI 1'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-post-log',
              logEntries: [{
                seq: 2,
                entryId: 'e-post-2',
                createdAt: 1700000002500,
                source: 'auto_fill',
                targetMessageIndex: 0,
                aiFloor: 1,
                filledSheetKeys: ['sheet_bag'],
                changedSheetKeys: ['sheet_bag'],
                groupKeys: [],
                operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '后续日志行'] }],
              }],
            },
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 1700000002000,
              data: JSON.parse(JSON.stringify(emptyData)),
              cutoff: { messageIndex: 0, seq: 1, operationIndex: 0 },
              tolerances: ['unknown_operation_kind_skipped:empty_trans_post'],
            },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000001000,
              recoveryKind: 'rebuilt_full_checkpoint_from_manual_refill',
              sourceMessageIndex: 0,
              storageFrame: {
                version: 2,
                headRevision: 'r-old-backup',
                checkpoint: { kind: 'full', createdAt: 1700000001000, reason: 'init', data: JSON.parse(JSON.stringify(backupData)) },
                logEntries: [],
              },
            },
          },
        },
      },
      makeAiMsg('AI 2'),
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(withPostLogData));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const dialog = useDialogStore();
    const choose = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });
    h.callCustomOpenAI.mockImplementation(async () => (
      mode === 'sqlite'
        ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (2, '重填新行');\n--></tableEdit>"
        : '<tableEdit><!--\ninsertRow(0, {"0":"重填新行"})\n--></tableEdit>'
    ));

    const res = await orchestrateManualUpdate_ACU(
      ['sheet_bag'],
      (indices, update, options) => processUpdatesBatch_ACU(
        indices,
        update,
        options,
        (messages, index, updateMode, silent, targets, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, updateMode, silent, targets, request, abort ?? new AbortController(), progress),
      ),
      async () => { await refreshMergedDataAndNotify_ACU(); },
      {
        clearBeforeUpdate: true,
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(res.success, res.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();
    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(saves.at(-1)!, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.baseKind).toBe('full_checkpoint');
    expect(cold?.data?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(['后续日志行', '重填新行']);
  });

  it.each(['missing', 'corrupt_str'] as const)('commitCurrentFloorTemplateChanges_ACU 同楼初始化完整存档不丢旧行且新表可读 (%s)', async (frameKind) => {
    resetAll(mode);
    const { tag, oldData } = makeTransitionTag(frameKind);
    const nextTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_new: makeSheet('sheet_new', '新表', [], 1),
    };
    h.state.tableTemplate = JSON.stringify(nextTemplate);
    h.state.chat = [{ ...makeAiMsg('AI 1'), TavernDB_ACU_IsolatedData: { '': tag } }];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(oldData));
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });

    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_new', sheetData: nextTemplate.sheet_new as any }],
      guideData: nextTemplate as any,
      templateSource: nextTemplate as any,
      syncTemplateScope: false,
      source: 'test_template_init',
      reason: 'r10_transition_init',
      storageMode: mode,
    });
    expect(res.saved).toBe(true);
    expect(saves.length).toBeGreaterThanOrEqual(1);
    const savedChat = saves.at(-1)!;
    expect(JSON.stringify(h.state.chat)).toBe(JSON.stringify(savedChat));

    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(savedChat, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.baseKind).toBe('full_checkpoint');
    expect(cold?.data?.sheet_bag?.content.slice(1)).toEqual([['1', '旧铁剑']]);
    expect(cold?.data?.sheet_new?.name).toBe('新表');

    const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', savedChat).frames);
    expect(exported).toContain('existing_primary_backup_marker');
    expect(exported).toContain('existing_history_backup_marker');
    expect(exported).toContain('unknown_operation_kind_skipped:legacy_bad');
    if (frameKind === 'corrupt_str') {
      expect(exported).toContain('corrupt_storage_frame_str_marker');
    }
  });

  it('R10-F4 同楼模板初始化：过渡存档含同名不同 key 表与新模板未声明表，旧行与休眠表均不丢失', async () => {
    resetAll(mode);
    const oldData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_old_bag: makeSheet('sheet_old_bag', '背包', [['1', '旧铁剑']], 0),
      sheet_extra_old: makeSheet('sheet_extra_old', '旧任务', [['1', '隐藏旧任务']], 1),
    };
    const nextTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_new: makeSheet('sheet_new', '新表', [], 1),
    };
    (nextTemplate.sheet_bag.sourceData as any).tableAliases = ['sheet_old_bag'];
    h.state.tableTemplate = JSON.stringify(nextTemplate);
    h.state.chat = [{
      ...makeAiMsg('AI 1'),
      TavernDB_ACU_IsolatedData: {
        '': {
          compatTransitionCheckpoint: {
            version: 1,
            kind: 'compat_replay_transition',
            createdAt: 1700000001000,
            data: JSON.parse(JSON.stringify(oldData)),
            cutoff: { messageIndex: 0, seq: 2, operationIndex: 0 },
            scheduleSummary: {
              sheet_old_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
              sheet_extra_old: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
            },
            tolerances: ['unknown_operation_kind_skipped:f4_bad'],
          },
        },
      },
    }];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(oldData));
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => { saves.push(JSON.parse(JSON.stringify(h.state.chat))); });

    const res = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [
        { kind: 'introduction', sheetKey: 'sheet_new', sheetData: nextTemplate.sheet_new as any },
      ],
      guideData: nextTemplate as any,
      templateSource: nextTemplate as any,
      syncTemplateScope: false,
      source: 'test_template_f4',
      reason: 'r10_f4_transition_init',
      storageMode: mode,
    });
    expect(res.saved).toBe(true);
    const savedChat = saves.at(-1)!;
    clearLiveReplayCache_ACU();
    const cold = await loadTableStateFromFramesV2Detailed_ACU(savedChat, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(cold?.baseKind).toBe('full_checkpoint');
    expect(cold?.data?.sheet_bag?.content.slice(1)).toEqual([['1', '旧铁剑']]);
    expect(cold?.data?.sheet_old_bag).toBeUndefined();
    expect(cold?.data?.sheet_new?.name).toBe('新表');
    expect(cold?.data?.sheet_extra_old).toBeUndefined();

    const lifecycle = deriveSheetLifecycleFromFramesV2_ACU(savedChat, '');
    expect(lifecycle.statusBySheetKey.sheet_extra_old?.status).toBe('hidden');
    expect(lifecycle.statusBySheetKey.sheet_extra_old?.restoreSourceData?.content?.slice(1)).toEqual([['1', '隐藏旧任务']]);
    expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', savedChat).frames)).toContain('unknown_operation_kind_skipped:f4_bad');
  });
});

describe.each(['native', 'sqlite'] as const)('R10-2/3 重填边界与新旧表 key [%s]', mode => {
  const saves: any[][] = [];
  const refresh = async () => { await refreshMergedDataAndNotify_ACU(); };

  function runRefill(selected: string[], allKeys: string[], label: string) {
    let n = 0;
    h.callCustomOpenAI.mockImplementation(async (dynamicContent?: any) => {
      const targets: string[] = dynamicContent?.targetSheetKeys?.length ? dynamicContent.targetSheetKeys : [selected[0]];
      const key = targets[0];
      n += 1;
      const edit = mode === 'sqlite'
        ? `INSERT INTO ${key} (row_id, name) VALUES (${20 + n}, '${label}${n}');`
        : `insertRow(${allKeys.indexOf(key)}, {"0":"${label}${n}"})`;
      return `<tableEdit><!--\n${edit}\n--></tableEdit>`;
    });
    return orchestrateManualUpdate_ACU(
      selected,
      (indices, update, options) => processUpdatesBatch_ACU(
        indices,
        update,
        options,
        (messages, index, updateMode, silent, targets, request, progress, abort) =>
          executeCardUpdateCore_ACU(
            messages,
            index,
            false,
            updateMode,
            silent,
            targets,
            request,
            abort ?? new AbortController(),
            progress,
          ),
      ),
      refresh,
      { clearBeforeUpdate: true },
    );
  }

  async function coldRead() {
    clearLiveReplayCache_ACU();
    const replay = await loadTableStateFromFramesV2Detailed_ACU(saves.at(-1)!, '', {
      updateRuntimeState: false,
      skipSnapshotCache: true,
      compatibilityMode: 'disabled',
    });
    expect(replay?.baseKind).toBe('full_checkpoint');
    return replay!.data;
  }

  function installSaveCapture() {
    saves.length = 0;
    h.saveChatToHostStrict.mockImplementation(async () => {
      saves.push(JSON.parse(JSON.stringify(h.state.chat)));
    });
  }

  it('场景 1A：范围前有坏记录（兼容回放），重填首层保留范围前旧行、清本层旧值并完成', async () => {
    resetAll(mode);
    const keys = ['sheet_bag', 'sheet_skill'];
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
      sheet_skill: makeSheet('sheet_skill', '技能', [], 1, { groupId: 2, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const base = JSON.parse(h.state.tableTemplate);
    base.sheet_bag.content.push(['1', 'base-bag']);
    base.sheet_skill.content.push(['1', 'base-skill']);
    h.state.chat = [makeAiMsg('AI 1')];
    expect((await persistFloor({
      targetMessageIndex: 0, afterData: base, operations: [],
      filledSheetKeys: keys, changedSheetKeys: keys, rev: 'r10-1a-0',
    })).saved).toBe(true);
    // Floor 1 (before refill range): mid-bag + unknown bad op
    h.state.chat.push({
      ...makeAiMsg('AI 2'),
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'r10-1a-1',
            logEntries: [
              {
                seq: 1, entryId: 'mid-1a', createdAt: 1700000002000, source: 'manual_update',
                targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], groupKeys: [],
                operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', 'mid-bag'] }],
              },
              {
                seq: 2, entryId: 'bad-1a', createdAt: 1700000002500, source: 'manual_update',
                targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: 'corrupt_unknown_op_1a' }],
              },
            ],
          },
        },
      },
    });
    // Floor 2 (refill floor): stale row + transition checkpoint
    h.state.chat.push({
      ...makeAiMsg('AI 3'),
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'r10-1a-2',
            logEntries: [
              {
                seq: 1, entryId: 'stale-1a', createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 2, aiFloor: 3, filledSheetKeys: keys, changedSheetKeys: keys, groupKeys: [],
                operations: [
                  { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: ['3', 'stale-bag'] },
                  { kind: 'row_upsert', sheetKey: 'sheet_skill', rowId: '2', cells: ['2', 'stale-skill'] },
                ],
              },
            ],
          },
        },
      },
    });
    const plan = await buildCompatTransitionFixationPlan_ACU(h.state.chat, '', { allowIdentityRemaps: false });
    if (!plan.ok) throw new Error(plan.reason);
    applyCompatTransitionPlacementsToChat_ACU(h.state.chat, '', plan.placements);
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    installSaveCapture();

    const result = await runRefill(keys, keys, 'FRESH1A');
    expect(result.success, result.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();
    expect(result.currentTableArchiveNotice).toContain('已留备份');
    expect(result.currentTableArchiveNotice).not.toContain('终止');

    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'base-bag', 'mid-bag', expect.stringMatching(/^FRESH1A/),
    ]);
    expect(data.sheet_skill.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'base-skill', expect.stringMatching(/^FRESH1A/),
    ]);
    expect(JSON.stringify(data)).not.toContain('stale-bag');
    expect(JSON.stringify(data)).not.toContain('stale-skill');
    expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(
      data.sheet_bag.content.slice(1).map((r: any[]) => r[1]),
    );
    saves.forEach((chat, i) => {
      const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', chat).frames);
      expect(exported, `1A 第 ${i + 1} 次保存导出`).toContain('corrupt_unknown_op_1a');
    });
  });

  it('场景 1B：多楼层部分选表重填，保留范围前旧行与未选表', async () => {
    resetAll(mode);
    const keys = ['sheet_bag', 'sheet_skill'];
    h.state.settings.manualUpdateContextDepth = 2;
    h.state.settings.manualUpdateBatchSize = 1;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
      sheet_skill: makeSheet('sheet_skill', '技能', [], 1, { groupId: 2, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const base = JSON.parse(h.state.tableTemplate);
    base.sheet_bag.content.push(['1', 'base-bag']);
    base.sheet_skill.content.push(['1', 'base-skill']);
    h.state.chat = [makeAiMsg('AI 1')];
    expect((await persistFloor({
      targetMessageIndex: 0, afterData: base, operations: [],
      filledSheetKeys: keys, changedSheetKeys: keys, rev: 'r10-1b-0',
    })).saved).toBe(true);
    h.state.chat.push(makeAiMsg('AI 2'), {
      ...makeAiMsg('AI 3'),
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'r10-1b-bad',
            logEntries: [
              {
                seq: 1, entryId: 'stale-1b', createdAt: 1700000002000, source: 'manual_update',
                targetMessageIndex: 2, aiFloor: 3, filledSheetKeys: keys, changedSheetKeys: keys, groupKeys: [],
                operations: [
                  { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', 'stale-bag'] },
                  { kind: 'row_upsert', sheetKey: 'sheet_skill', rowId: '2', cells: ['2', 'stale-skill'] },
                ],
              },
              {
                seq: 2, entryId: 'bad-1b', createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 2, aiFloor: 3, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: 'bad_unknown_1b' }],
              },
            ],
          },
        },
      },
    });
    const plan = await buildCompatTransitionFixationPlan_ACU(h.state.chat, '', { allowIdentityRemaps: false });
    if (!plan.ok) throw new Error(plan.reason);
    applyCompatTransitionPlacementsToChat_ACU(h.state.chat, '', plan.placements);
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    installSaveCapture();

    const result = await runRefill(['sheet_bag'], keys, 'FRESH1B');
    expect(result.success, result.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();
    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'base-bag', expect.stringMatching(/^FRESH1B/), expect.stringMatching(/^FRESH1B/),
    ]);
    expect(data.sheet_skill.content.slice(1).map((r: any[]) => r[1])).toEqual(['base-skill', 'stale-skill']);
    expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames)).toContain('bad_unknown_1b');
  });

  it.each(['unanchored', 'empty_shell', 'corrupt_container'] as const)(
    '场景 2A/2C/1C：范围前有表格记录但读不出 (%s)，保留存档旧行且不弹窗',
    async (preRangeKind) => {
      resetAll(mode);
      const keys = ['sheet_bag'];
      h.state.settings.manualUpdateContextDepth = 1;
      h.state.settings.manualUpdateBatchSize = 1;
      const template = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(template);
      const transitionData = JSON.parse(h.state.tableTemplate);
      transitionData.sheet_bag.content.push(['1', 'pre-range-bag']);

      const floor0: Record<string, any> = makeAiMsg('AI 1');
      if (preRangeKind === 'unanchored') {
        floor0.TavernDB_ACU_IsolatedData = {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-unanchored',
              logEntries: [{
                seq: 1, entryId: 'unanchored-1', createdAt: 1700000001000, source: 'manual_update',
                targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], groupKeys: [],
                operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', 'pre-range-bag'] }],
              }],
            },
          },
        };
      } else if (preRangeKind === 'empty_shell') {
        floor0.TavernDB_ACU_IsolatedData = {
          '': {
            _acu_storage_version: 2,
            storageFrame: { version: 2, logEntries: [] },
          },
        };
      } else {
        floor0.TavernDB_ACU_IsolatedData = '{corrupt_container_2c';
      }

      const floor1: Record<string, any> = {
        ...makeAiMsg('AI 2'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-bad-2ac',
              logEntries: [{
                seq: 1, entryId: `bad-${preRangeKind}`, createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: `bad_op_${preRangeKind}` }],
              }],
            },
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 1700000003500,
              data: transitionData,
              cutoff: { messageIndex: 1, seq: 1, operationIndex: 0 },
              scheduleSummary: { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } },
              tolerances: [`unknown_operation_kind_skipped:bad_op_${preRangeKind}`],
            },
          },
        },
      };
      h.state.chat = [floor0, floor1];
      const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
      expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
      installSaveCapture();

      const result = await runRefill(keys, keys, 'FRESH2AC');
      expect(result.success, result.error).toBe(true);
      expect(choose).not.toHaveBeenCalled();
      expect(result.currentTableArchiveNotice).toBeTruthy();
      expect(result.currentTableArchiveNotice).not.toContain('终止');
      expect(result.currentTableArchiveNotice).toMatch(/保留.*旧/);

      const data = await coldRead();
      expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
        'pre-range-bag', expect.stringMatching(/^FRESH2AC/),
      ]);
      expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(
        data.sheet_bag.content.slice(1).map((r: any[]) => r[1]),
      );
      const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames);
      expect(exported).toContain(`bad_op_${preRangeKind}`);
      if (preRangeKind === 'corrupt_container') {
        expect(exported).toContain('{corrupt_container_2c');
      }
    },
  );

  it('场景 2B：范围前能读出，某表在过渡存档楼层才首次出现时不恢复该表旧行', async () => {
    resetAll(mode);
    const keys = ['sheet_bag', 'sheet_new'];
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const preTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', 'base-bag']], 0, { groupId: 1, batchSize: 1 }),
    };
    const fullTemplate = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
      sheet_new: makeSheet('sheet_new', '新表', [], 1, { groupId: 2, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(fullTemplate);
    h.state.chat = [makeAiMsg('AI 1')];
    expect((await persistFloor({
      targetMessageIndex: 0, afterData: preTemplate, operations: [],
      filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: 'r10-2b-0',
    })).saved).toBe(true);

    const transitionData = JSON.parse(h.state.tableTemplate);
    transitionData.sheet_bag.content.push(['1', 'base-bag'], ['2', 'stale-bag']);
    transitionData.sheet_new.content.push(['1', 'stale-new']);
    h.state.chat.push({
      ...makeAiMsg('AI 2'),
      TavernDB_ACU_IsolatedData: {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'r10-2b-bad',
            logEntries: [{
              seq: 1, entryId: 'bad-2b', createdAt: 1700000003000, source: 'manual_update',
              targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
              operations: [{ kind: 'bad_op_2b' }],
            }],
          },
          compatTransitionCheckpoint: {
            version: 1,
            kind: 'compat_replay_transition',
            createdAt: 1700000003500,
            data: transitionData,
            cutoff: { messageIndex: 1, seq: 1, operationIndex: 0 },
            scheduleSummary: {
              sheet_bag: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
              sheet_new: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
            },
            tolerances: ['unknown_operation_kind_skipped:bad_op_2b'],
          },
        },
      },
    });
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    installSaveCapture();

    const result = await runRefill(keys, keys, 'FRESH2B');
    expect(result.success, result.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();

    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'base-bag', expect.stringMatching(/^FRESH2B/),
    ]);
    expect(data.sheet_new.content.slice(1).map((r: any[]) => r[1])).toEqual([
      expect.stringMatching(/^FRESH2B/),
    ]);
    expect(JSON.stringify(data)).not.toContain('stale-new');
    expect(JSON.stringify(data)).not.toContain('stale-bag');
    expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames)).toContain('bad_op_2b');
  });

  it.each(['old_only', 'both_keys'] as const)(
    '场景 3：新旧两代 key 的同名表重填 (%s)，结果单表无重复行',
    async (keyMode) => {
      resetAll(mode);
      const keys = ['sheet_bag', 'sheet_skill'];
      h.state.settings.manualUpdateContextDepth = 1;
      h.state.settings.manualUpdateBatchSize = 1;
      const newTemplate = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
        sheet_skill: makeSheet('sheet_skill', '技能', [], 1, { groupId: 2, batchSize: 1 }),
      };
      (newTemplate.sheet_bag.sourceData as any).tableAliases = ['sheet_old_bag'];
      h.state.tableTemplate = JSON.stringify(newTemplate);

      const floor0Data: Record<string, any> = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_old_bag: makeSheet('sheet_old_bag', '背包', [['1', 'old-sword']], 0, { groupId: 1, batchSize: 1 }),
        sheet_skill: makeSheet('sheet_skill', '技能', [['1', 'base-skill']], 1, { groupId: 2, batchSize: 1 }),
      };
      if (keyMode === 'both_keys') {
        floor0Data.sheet_old_bag.content.push(['2', 'dup-row']);
        floor0Data.sheet_bag = makeSheet('sheet_bag', '背包', [['2', 'dup-row'], ['3', 'new-shield']], 0, { groupId: 1, batchSize: 1 });
        (floor0Data.sheet_bag.sourceData as any).tableAliases = ['sheet_old_bag'];
      }
      h.state.chat = [{
        ...makeAiMsg('AI 1'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r10-s3-0',
              checkpoint: {
                kind: 'full',
                createdAt: 1700000001000,
                reason: 'init',
                data: floor0Data,
                scheduleSummary: {
                  sheet_old_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
                  ...(keyMode === 'both_keys' ? { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } } : {}),
                  sheet_skill: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
                },
              },
              logEntries: [],
            },
          },
        },
      }];

      const transitionData = JSON.parse(h.state.tableTemplate);
      transitionData.sheet_bag.content.push(
        ['1', 'old-sword'],
        ...(keyMode === 'both_keys' ? [['2', 'dup-row'], ['3', 'new-shield']] : []),
        ['9', 'stale-bag'],
      );
      transitionData.sheet_skill.content.push(['1', 'base-skill'], ['9', 'stale-skill']);
      h.state.chat.push({
        ...makeAiMsg('AI 2'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r10-s3-bad',
              logEntries: [{
                seq: 1, entryId: `bad-s3-${keyMode}`, createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: `bad_op_s3_${keyMode}` }],
              }],
            },
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 1700000003500,
              data: transitionData,
              cutoff: { messageIndex: 1, seq: 1, operationIndex: 0 },
              scheduleSummary: {
                sheet_bag: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
                sheet_skill: { lastFilledAiFloor: 2, lastChangedAiFloor: 2 },
              },
              tolerances: [`unknown_operation_kind_skipped:bad_op_s3_${keyMode}`],
            },
          },
        },
      });

      const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
      expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
      installSaveCapture();

      const result = await runRefill(keys, keys, 'FRESH3');
      expect(result.success, result.error).toBe(true);
      expect(choose).not.toHaveBeenCalled();

      const data = await coldRead();
      const bagKeys = Object.keys(data).filter(k => k.startsWith('sheet_') && data[k]?.name === '背包');
      expect(bagKeys).toEqual(['sheet_bag']);
      expect(data.sheet_bag.uid).toBe('sheet_bag');
      expect(data.sheet_old_bag).toBeUndefined();
      const bagRows = data.sheet_bag.content.slice(1);
      const bagRowIds = bagRows.map((r: any[]) => String(r[0]));
      expect(new Set(bagRowIds).size).toBe(bagRowIds.length);
      const expectedBagNames = keyMode === 'both_keys'
        ? ['old-sword', 'dup-row', 'new-shield', expect.stringMatching(/^FRESH3/)]
        : ['old-sword', expect.stringMatching(/^FRESH3/)];
      expect(bagRows.map((r: any[]) => r[1])).toEqual(expectedBagNames);
      expect(data.sheet_skill.content.slice(1).map((r: any[]) => r[1])).toEqual([
        'base-skill', expect.stringMatching(/^FRESH3/),
      ]);
      expect(JSON.stringify(data)).not.toContain('stale-bag');
      expect(JSON.stringify(data)).not.toContain('stale-skill');
      expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(
        bagRows.map((r: any[]) => r[1]),
      );
      expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames)).toContain(`bad_op_s3_${keyMode}`);
    },
  );

  it.each(['partial', 'all'] as const)(
    'R10-F1 多楼层范围 + 范围前读不出 + 存档在非首楼 (%s)，冷回放不丢选中表与未选表',
    async (selectionMode) => {
      resetAll(mode);
      const keys = ['sheet_bag', 'sheet_skill'];
      h.state.settings.manualUpdateContextDepth = 2;
      h.state.settings.manualUpdateBatchSize = 1;
      const template = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
        sheet_skill: makeSheet('sheet_skill', '技能', [], 1, { groupId: 2, batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(template);
      const transitionData = JSON.parse(h.state.tableTemplate);
      transitionData.sheet_bag.content.push(['1', 'pre-bag']);
      transitionData.sheet_skill.content.push(['1', 'pre-skill']);

      const badOp = `bad_f1_${selectionMode}`;
      h.state.chat = [
        {
          ...makeAiMsg('AI 1'),
          TavernDB_ACU_IsolatedData: {
            '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
          },
        },
        makeAiMsg('AI 2'),
        {
          ...makeAiMsg('AI 3'),
          TavernDB_ACU_IsolatedData: {
            '': {
              _acu_storage_version: 2,
              storageFrame: {
                version: 2,
                headRevision: `r-f1-${selectionMode}`,
                logEntries: [{
                  seq: 1, entryId: `e-f1-${selectionMode}`, createdAt: 1700000003000, source: 'manual_update',
                  targetMessageIndex: 2, aiFloor: 3, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                  operations: [{ kind: badOp }],
                }],
              },
              compatTransitionCheckpoint: {
                version: 1,
                kind: 'compat_replay_transition',
                createdAt: 1700000003500,
                data: transitionData,
                cutoff: { messageIndex: 2, seq: 1, operationIndex: 0 },
                scheduleSummary: {
                  sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
                  sheet_skill: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 },
                },
                tolerances: [`unknown_operation_kind_skipped:${badOp}`],
              },
            },
          },
        },
      ];
      const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
      expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
      installSaveCapture();

      const selected = selectionMode === 'partial' ? ['sheet_bag'] : keys;
      const result = await runRefill(selected, keys, 'FRESHF1');
      expect(result.success, result.error).toBe(true);
      expect(choose).not.toHaveBeenCalled();
      expect(result.currentTableArchiveNotice).toMatch(/保留.*旧/);
      expect(result.currentTableArchiveNotice).not.toContain('终止');

      const data = await coldRead();
      expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
        'pre-bag', expect.stringMatching(/^FRESHF1/), expect.stringMatching(/^FRESHF1/),
      ]);
      if (selectionMode === 'partial') {
        expect(data.sheet_skill.content.slice(1).map((r: any[]) => r[1])).toEqual(['pre-skill']);
      } else {
        expect(data.sheet_skill.content.slice(1).map((r: any[]) => r[1])).toEqual([
          'pre-skill', expect.stringMatching(/^FRESHF1/), expect.stringMatching(/^FRESHF1/),
        ]);
      }
      expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(
        data.sheet_bag.content.slice(1).map((r: any[]) => r[1]),
      );
      expect(JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames)).toContain(badOp);
    },
  );

  it('R10-F2 清理范围含乱序索引与用户消息下标：不写到用户消息、不因乱序删掉刚写回的旧行', async () => {
    resetAll(mode);
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const archiveData = JSON.parse(h.state.tableTemplate);
    archiveData.sheet_bag.content.push(['1', 'pre-bag']);

    h.state.chat = [
      {
        ...makeAiMsg('AI 1'),
        TavernDB_ACU_IsolatedData: {
          '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
        },
      },
      { is_user: true, mes: 'User between' },
      makeAiMsg('AI 2'),
      {
        ...makeAiMsg('AI 3'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-f2',
              checkpoint: {
                kind: 'full',
                createdAt: 1700000004000,
                reason: 'manual',
                archiveProvenance: { version: 1, kind: 'current_table_archive' },
                data: archiveData,
              },
              logEntries: [],
            },
            recoveryBackup: {
              version: 1,
              createdAt: 1700000004000,
              recoveryKind: 'current_table_archive',
              sourceMessageIndex: 3,
              compatTransitionCheckpoint: {
                version: 1,
                kind: 'compat_replay_transition',
                createdAt: 1700000003500,
                data: archiveData,
                cutoff: { messageIndex: 3, seq: 1, operationIndex: 0 },
                tolerances: ['unknown_operation_kind_skipped:bad_f2'],
              },
            },
          },
        },
      },
    ];
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(archiveData));
    installSaveCapture();

    await clearManualRefillSheetDataInRange_ACU([1, 3, 2], ['sheet_bag']);
    expect(saves.length).toBe(1);
    const savedChat = saves[0];
    expect(savedChat[1].TavernDB_ACU_IsolatedData).toBeUndefined();
    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual(['pre-bag']);
  });

  it('R10-F3 三层批大小 1 重填：mergeBaseMaxMessageIndex 仅作下界，第二、三批能读到前批刚写入的行', async () => {
    resetAll(mode);
    const keys = ['sheet_bag'];
    h.state.settings.manualUpdateContextDepth = 3;
    h.state.settings.manualUpdateBatchSize = 1;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const transitionData = JSON.parse(h.state.tableTemplate);
    transitionData.sheet_bag.content.push(['1', 'pre-bag']);

    h.state.chat = [
      {
        ...makeAiMsg('AI 1'),
        TavernDB_ACU_IsolatedData: {
          '': { _acu_storage_version: 2, storageFrame: { version: 2, logEntries: [] } },
        },
      },
      makeAiMsg('AI 2'),
      makeAiMsg('AI 3'),
      {
        ...makeAiMsg('AI 4'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-f3',
              logEntries: [{
                seq: 1, entryId: 'e-f3', createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 3, aiFloor: 4, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: 'bad_f3_op' }],
              }],
            },
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 1700000003500,
              data: transitionData,
              cutoff: { messageIndex: 3, seq: 1, operationIndex: 0 },
              scheduleSummary: { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } },
              tolerances: ['unknown_operation_kind_skipped:bad_f3_op'],
            },
          },
        },
      },
    ];
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    installSaveCapture();

    const result = await runRefill(keys, keys, 'FRESHF3');
    expect(result.success, result.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();

    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'pre-bag', 'FRESHF31', 'FRESHF32', 'FRESHF33',
    ]);
    // 核对逐批持久化保存副本：第二批提交时已含第一批行，第三批提交时已含前两批行
    const progressiveSnapshots: string[][] = [];
    for (const saved of saves) {
      clearLiveReplayCache_ACU();
      const replay = await loadTableStateFromFramesV2Detailed_ACU(saved, '', {
        updateRuntimeState: false,
        skipSnapshotCache: true,
        compatibilityMode: 'disabled',
      });
      if (replay?.baseKind === 'full_checkpoint') {
        const names = replay.data.sheet_bag?.content.slice(1).map((r: any[]) => r[1]) || [];
        if (names.length > 1) progressiveSnapshots.push(names);
      }
    }
    expect(progressiveSnapshots).toContainEqual(['pre-bag', 'FRESHF31']);
    expect(progressiveSnapshots).toContainEqual(['pre-bag', 'FRESHF31', 'FRESHF32']);
    expect(progressiveSnapshots).toContainEqual(['pre-bag', 'FRESHF31', 'FRESHF32', 'FRESHF33']);
  });

  it('R10-F7 V7 原定义 1C：范围前楼 0 checkpoint.data 损坏为字符串，重填保留旧行且不弹窗', async () => {
    resetAll(mode);
    const keys = ['sheet_bag'];
    h.state.settings.manualUpdateContextDepth = 1;
    h.state.settings.manualUpdateBatchSize = 1;
    const template = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 1, batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(template);
    const transitionData = JSON.parse(h.state.tableTemplate);
    transitionData.sheet_bag.content.push(['1', 'pre-1c-bag']);

    h.state.chat = [
      {
        ...makeAiMsg('AI 1'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-1c-corrupt',
              checkpoint: {
                kind: 'full',
                createdAt: 1700000001000,
                reason: 'init',
                data: 'corrupt_checkpoint_data_string_1c',
              },
              logEntries: [],
            },
          },
        },
      },
      {
        ...makeAiMsg('AI 2'),
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'r-1c-bad',
              logEntries: [{
                seq: 1, entryId: 'e-1c-str', createdAt: 1700000003000, source: 'manual_update',
                targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: [], groupKeys: [],
                operations: [{ kind: 'bad_op_1c_str' }],
              }],
            },
            compatTransitionCheckpoint: {
              version: 1,
              kind: 'compat_replay_transition',
              createdAt: 1700000003500,
              data: transitionData,
              cutoff: { messageIndex: 1, seq: 1, operationIndex: 0 },
              scheduleSummary: { sheet_bag: { lastFilledAiFloor: 1, lastChangedAiFloor: 1 } },
              tolerances: ['unknown_operation_kind_skipped:bad_op_1c_str'],
            },
          },
        },
      },
    ];
    const loaded = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
    expect(loaded?.baseKind).toBe('compat_transition_checkpoint');
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(loaded!.data));
    if (mode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    const choose = vi.spyOn(useDialogStore(), 'choose').mockResolvedValue(null);
    installSaveCapture();

    const result = await runRefill(keys, keys, 'FRESH1C');
    expect(result.success, result.error).toBe(true);
    expect(choose).not.toHaveBeenCalled();
    expect(result.currentTableArchiveNotice).toMatch(/保留.*旧/);
    expect(result.currentTableArchiveNotice).not.toContain('终止');

    const data = await coldRead();
    expect(data.sheet_bag.content.slice(1).map((r: any[]) => r[1])).toEqual([
      'pre-1c-bag', expect.stringMatching(/^FRESH1C/),
    ]);
    expect(h.state.currentJsonTableData?.sheet_bag?.content.slice(1).map((r: any[]) => r[1])).toEqual(
      data.sheet_bag.content.slice(1).map((r: any[]) => r[1]),
    );
    const exported = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', saves.at(-1)!).frames);
    expect(exported).toContain('corrupt_checkpoint_data_string_1c');
    expect(exported).toContain('bad_op_1c_str');
  });
});

describe.each(['native', 'sqlite'] as const)('K3B 多余拦截清理 [%s]', (mode) => {
  beforeEach(() => {
    resetAll(mode);
  });

  it('1a. 隐藏表损坏但不涉及该表时：预检通过，换模板/跟随全局/保存模板/编辑器保存/手动填表/增量重填均不弹恢复选择', async () => {
    await buildChatWithCorruptHiddenSheet(mode);
    const val = await validateCurrentChatTableRecovery_ACU({ chat: h.state.chat, isolationKey: '' });
    expect(val.success).toBe(true);

    const unrelatedTpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_note: makeSheet('sheet_note', '笔记', [], 1),
    };

    // 换模板（不引入 sheet_hidden）
    {
      await buildChatWithCorruptHiddenSheet(mode);
      upsertTemplatePreset_ACU('无关新预设', JSON.stringify(unrelatedTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().selectChatPreset('无关新预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
    }

    // 跟随全局（不引入 sheet_hidden）
    {
      await buildChatWithCorruptHiddenSheet(mode);
      setCurrentChatTemplateScopeState_ACU({ mode: 'chat_override', presetName: '独立预设', templateStr: h.state.tableTemplate }, { isolationKey: '' });
      h.state.tableTemplate = JSON.stringify(unrelatedTpl);
      upsertTemplatePreset_ACU('全局无关预设', JSON.stringify(unrelatedTpl));
      h.state.settings.currentTemplatePresetName = '全局无关预设';
      h.saveChatToHostStrict.mockClear();
      const dialog = useDialogStore();
      vi.spyOn(dialog, 'confirm').mockResolvedValue(true);
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().followGlobalTemplate();
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.some(i => i.kind === 'success')).toBe(true);
    }

    // 编辑器保存（不引入 sheet_hidden）
    {
      await buildChatWithCorruptHiddenSheet(mode);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const vStore = useVisualizerStore();
      vStore.loadSnapshot(JSON.parse(JSON.stringify(h.state.currentJsonTableData)), ['sheet_bag']);
      vStore.addSheet('sheet_note', makeSheet('sheet_note', '笔记', [], 1) as any);
      const saved = await useVisualizerSave().saveTemplateToCurrentChat();
      expect(saved).toBe(true);
      expect(chooseSpy).not.toHaveBeenCalled();
    }

    // 手动重填 & 增量重填（不涉及 sheet_hidden）
    for (const clearBeforeUpdate of [true, false]) {
      await buildChatWithCorruptHiddenSheet(mode);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const processBatch = vi.fn(async () => ({ success: true, modifiedKeys: ['sheet_bag'], skipped: false }));
      const res = await orchestrateManualUpdate_ACU(
        ['sheet_bag'],
        processBatch as any,
        async () => undefined,
        {
          clearBeforeUpdate,
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(res.cancelled).toBeUndefined();
      if (mode === 'native') {
        expect(res.success).toBe(true);
      } else {
        // sqlite 测试桩未启动真实 sql.js provider，只验证已通过预检、未弹恢复选择且未因恢复受阻停止
        expect(String(res.error || '')).not.toContain('隐藏表');
      }
    }
  });

  it('1b. 重新引入损坏隐藏表时：换模板/跟随全局/编辑器保存均弹出选择（取消零写入，选空表开始后完成且不重复拦截）；保存模板仍不弹窗', async () => {
    const reintroTpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_hidden: makeSheet('sheet_hidden', '旧任务', [], 1),
    };

    // 换模板：先取消零写入，再选空表开始完成原操作，再次执行不重复拦截
    {
      await buildChatWithCorruptHiddenSheet(mode);
      upsertTemplatePreset_ACU('重引隐藏表预设', JSON.stringify(reintroTpl));
      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseCancel = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      await useTableTemplatePresets().selectChatPreset('重引隐藏表预设');
      expect(chooseCancel).toHaveBeenCalledTimes(1);
      expect(chooseCancel.mock.calls[0]?.[0]?.message).toContain('旧任务');
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

      chooseCancel.mockResolvedValueOnce('start_empty');
      await useTableTemplatePresets().selectChatPreset('重引隐藏表预设');
      expect(chooseCancel).toHaveBeenCalledTimes(2);
      expect(h.saveChatToHostStrict).toHaveBeenCalled();
      clearLiveReplayCache_ACU();
      const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(replayed?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '药水']]);
      expect(replayed?.data.sheet_hidden?.content).toEqual([['row_id', '名称']]);

      // 再次切换不再重复拦截
      chooseCancel.mockClear();
      await useTableTemplatePresets().selectChatPreset('重引隐藏表预设');
      expect(chooseCancel).not.toHaveBeenCalled();
    }

    // 跟随全局：弹出选择，取消零写入，选空表开始后完成
    {
      await buildChatWithCorruptHiddenSheet(mode);
      setCurrentChatTemplateScopeState_ACU({ mode: 'chat_override', presetName: '独立预设', templateStr: h.state.tableTemplate }, { isolationKey: '' });
      h.state.tableTemplate = JSON.stringify(reintroTpl);
      upsertTemplatePreset_ACU('全局重引预设', JSON.stringify(reintroTpl));
      h.state.settings.currentTemplatePresetName = '全局重引预设';
      h.saveChatToHostStrict.mockClear();
      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      vi.spyOn(dialog, 'confirm').mockResolvedValue(true);
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      await useTableTemplatePresets().followGlobalTemplate();
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

      chooseSpy.mockResolvedValueOnce('start_empty');
      await useTableTemplatePresets().followGlobalTemplate();
      expect(chooseSpy).toHaveBeenCalledTimes(2);
      expect(useToastStore().items.some(i => i.kind === 'success')).toBe(true);
    }

    // 编辑器保存：弹出选择，取消零写入，选空表开始后完成且再次保存不重复拦截
    {
      await buildChatWithCorruptHiddenSheet(mode);
      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      const vStore = useVisualizerStore();
      vStore.loadSnapshot(JSON.parse(JSON.stringify(h.state.currentJsonTableData)), ['sheet_bag']);
      vStore.addSheet('sheet_hidden', makeSheet('sheet_hidden', '旧任务', [], 1) as any);
      const savedCancel = await useVisualizerSave().saveTemplateToCurrentChat();
      expect(savedCancel).toBe(false);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(chooseSpy.mock.calls[0]?.[0]?.message).toContain('旧任务');
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

      chooseSpy.mockResolvedValueOnce('start_empty');
      const savedOk = await useVisualizerSave().saveTemplateToCurrentChat();
      expect(savedOk).toBe(true);
      expect(chooseSpy).toHaveBeenCalledTimes(2);
      clearLiveReplayCache_ACU();
      const replayed = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(replayed?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '药水']]);
      expect(replayed?.data.sheet_hidden?.content).toEqual([['row_id', '名称']]);
    }

    // 保存模板（另存为全局预设）：当前生效模板不含隐藏表，不弹窗、保持成功
    {
      await buildChatWithCorruptHiddenSheet(mode);
      const dialog = useDialogStore();
      vi.spyOn(dialog, 'prompt').mockResolvedValue('新保存预设');
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().saveGlobalAs();
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.some(i => i.kind === 'success')).toBe(true);
    }
  });

  it('2. 待追平楼层内日志损坏：基线会失败的形态弹选择（取消零写入，选最后可用内容后完整跑完写盘且不丢其他表/行、再次追平不重复询问）；基线能完成的形态不弹窗直接完成', async () => {
    const buildCorruptInPlannedChat = async () => {
      resetAll(mode);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const initialData = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
      };
      const afterFloor2 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('开场白'),
        makeAiMsg('AI 1 初始剧情'),
        makeAiMsg('AI 2 凯尔加入'),
        makeAiMsg('AI 3 获得药水'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'test_catchup_init',
        syncTemplateScope: true,
        templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: initialData,
        operations: [],
        filledSheetKeys: ['sheet_bag', 'sheet_ally'],
        changedSheetKeys: ['sheet_bag', 'sheet_ally'],
        rev: 'c1',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: afterFloor2,
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '凯尔'] }],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'c2',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 3,
        afterData: {
          ...afterFloor2,
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '待坏物品']], 0),
        },
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '待坏物品'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'c3',
      })).saved).toBe(true);
      h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'CORRUPT_CELLS';
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterFloor2));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterFloor2));
      }
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();
    };

    // 2A. 基线原本能端到端完成的形态（native 模式仅追平坏表 sheet_bag，首个 bucket 直接覆盖坏楼层 #3）：不弹窗且完整写盘不丢同伴表
    if (mode === 'native') {
      await buildCorruptInPlannedChat();
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const resDirect = await orchestrateManualCatchUp_ACU(
        ['sheet_bag'],
        () => refreshMergedDataAndNotify_ACU() as any,
        {
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(resDirect.success).toBe(true);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      clearLiveReplayCache_ACU();
      const directCold = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(directCold?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '药水']]);
      expect(directCold?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '莉莉'], ['2', '凯尔']]);
    }

    // 2B. 基线必然失败的形态（native 下全表追平导致 Wave 1 写 #2 撞后续坏楼层 #3；sqlite 下原聊天硬损坏导致运行时加载/写前校验失败）：
    //     必须弹出选择；取消零写入；选择「使用最后可用内容」后真正跑完 AI 与写盘，冷回放保留同伴表与新行，再次追平不再询问
    await buildCorruptInPlannedChat();
    const chatBefore = JSON.stringify(h.state.chat);
    const dialog = useDialogStore();
    const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);

    const cancelRes = await orchestrateManualCatchUp_ACU(
      ['sheet_bag', 'sheet_ally'],
      () => refreshMergedDataAndNotify_ACU() as any,
      {
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(chooseSpy).toHaveBeenCalledTimes(1);
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.cancelled).toBe(true);
    expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    expect(h.callCustomOpenAI).not.toHaveBeenCalled();
    expect(JSON.stringify(h.state.chat)).toBe(chatBefore);

    // 选择「使用最后可用内容」-> 建立新存档并完整跑完 AI + 写盘 + 冷回放
    chooseSpy.mockResolvedValueOnce('use_last_usable');
    const continueRes = await orchestrateManualCatchUp_ACU(
      ['sheet_bag', 'sheet_ally'],
      () => refreshMergedDataAndNotify_ACU() as any,
      {
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(chooseSpy).toHaveBeenCalledTimes(2);
    expect(continueRes.success).toBe(true);
    expect(h.callCustomOpenAI.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(h.saveChatToHostStrict.mock.calls.length).toBeGreaterThanOrEqual(2);
    clearLiveReplayCache_ACU();
    const coldAfter = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
    });
    expect(coldAfter?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '莉莉'], ['2', '凯尔']]);
    expect(coldAfter?.data.sheet_bag?.content.some((row: string[]) => row[1] === '铁剑')).toBe(true);
    expect(coldAfter?.data.sheet_bag?.content.some((row: string[]) => row[1] === '药水')).toBe(true);

    // 再新增一层未填 AI 回复后再次追平，不得再因同一批旧记录重复弹窗
    h.state.chat.push(makeAiMsg('AI 4 新剧情'));
    chooseSpy.mockClear();
    h.callCustomOpenAI.mockImplementationOnce(async () => '<tableEdit><!--\n--></tableEdit>');
    const secondRes = await orchestrateManualCatchUp_ACU(
      ['sheet_bag', 'sheet_ally'],
      () => refreshMergedDataAndNotify_ACU() as any,
      {
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    expect(chooseSpy).not.toHaveBeenCalled();
    expect(secondRes.success).toBe(true);
  });

  it('3. 模板空根 + 带数据旧备份：换模板/跟随全局/保存模板/两种追平不弹三选一且保留原备份；手动填表与增量重填保留三选一', async () => {
    const nextTpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_note: makeSheet('sheet_note', '笔记', [], 1),
    };

    // 换模板：不弹窗，且旧备份保留与基线一致
    {
      buildEmptyRootWithBackupChat(mode);
      upsertTemplatePreset_ACU('空根切换预设', JSON.stringify(nextTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().selectChatPreset('空根切换预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
      const backupJson = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', h.state.chat).frames);
      expect(backupJson).toContain('旧铁剑');
    }

    // 跟随全局：不弹窗，保留旧备份
    {
      buildEmptyRootWithBackupChat(mode);
      setCurrentChatTemplateScopeState_ACU({ mode: 'chat_override', presetName: '独立预设', templateStr: h.state.tableTemplate }, { isolationKey: '' });
      h.state.tableTemplate = JSON.stringify(nextTpl);
      upsertTemplatePreset_ACU('空根全局预设', JSON.stringify(nextTpl));
      h.state.settings.currentTemplatePresetName = '空根全局预设';
      const dialog = useDialogStore();
      vi.spyOn(dialog, 'confirm').mockResolvedValue(true);
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().followGlobalTemplate();
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.some(i => i.kind === 'success')).toBe(true);
      const backupJson = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', h.state.chat).frames);
      expect(backupJson).toContain('旧铁剑');
    }

    // 保存模板：不弹窗，保留旧备份
    {
      buildEmptyRootWithBackupChat(mode);
      h.state.tableTemplate = JSON.stringify(nextTpl);
      const dialog = useDialogStore();
      vi.spyOn(dialog, 'prompt').mockResolvedValue('空根新预设');
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().saveGlobalAs();
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.some(i => i.kind === 'success')).toBe(true);
      const backupJson = JSON.stringify(exportCurrentChatRawV2FramesBackup_ACU('', h.state.chat).frames);
      expect(backupJson).toContain('旧铁剑');
    }

    // 手动追平 & 桌宠追平：不弹旧备份三选一
    {
      buildEmptyRootWithBackupChat(mode);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await orchestrateManualCatchUp_ACU(
        ['sheet_bag'],
        async () => ({ degraded: false }),
        {
          executionSnapshot: { sheetKeys: ['sheet_bag'] },
          resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
            actionText: req.actionText,
            isolationKey: req.isolationKey,
            scopeBefore: req.scopeBefore,
            rewriteState: req.rewriteState,
            runtimeTableData: req.runtimeTableData,
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(chooseSpy).not.toHaveBeenCalled();
    }
    {
      buildEmptyRootWithBackupChat(mode);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const pet = useDeskPetQuickActions();
      await pet.requestCatchUp();
      if (pet.confirm.value) {
        await pet.acceptCatchUp();
        await vi.waitFor(() => expect(pet.busy.value).toBe(false), { timeout: 5000 }).catch(() => undefined);
      }
      expect(chooseSpy).not.toHaveBeenCalled();
    }

    // 手动填表与增量重填：仍保留三选一询问且取消零写入
    for (const clearBeforeUpdate of [true, false]) {
      buildEmptyRootWithBackupChat(mode);
      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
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
            dialogStore: dialog,
            toastStore: useToastStore(),
          }),
        },
      );
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect((chooseSpy.mock.calls[0]?.[0]?.actions || []).map((a: any) => a.value)).toEqual(['restore_backup', 'blank_start_all']);
      expect(res.cancelled).toBe(true);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }
  });

  it('4. 完好隐藏表遭遇新模板结构/DDL冲突：换模板与编辑器保存均不进入选择流程，返回具体结构错误且零写入、完好数据不丢', async () => {
    const buildIntactHiddenChat = async () => {
      resetAll(mode);
      const hiddenIntact = makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林', '高']], 1, {
        headers: ['row_id', '名称', '优先级'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  priority TEXT -- 优先级\n);',
      });
      const initData = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
        sheet_hidden: hiddenIntact,
      };
      h.state.tableTemplate = JSON.stringify(initData);
      h.state.chat = [makeAiMsg('AI 1')];
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: initData,
        operations: [],
        filledSheetKeys: ['sheet_bag', 'sheet_hidden'],
        changedSheetKeys: ['sheet_bag', 'sheet_hidden'],
        rev: 'ih-1',
      })).saved).toBe(true);
      h.state.chat.push(makeAiMsg('AI 2'));
      const afterHide = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
      };
      expect((await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [{ kind: 'hide', sheetKey: 'sheet_hidden', sheetData: hiddenIntact as any }],
        guideData: afterHide as any,
        templateSource: afterHide as any,
        syncTemplateScope: false,
        source: 'test_hide_intact',
        reason: 'hide_intact',
        storageMode: mode,
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterHide));
      h.state.tableTemplate = JSON.stringify(afterHide);
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
    };

    const conflictingHiddenSheetForSwitch = mode === 'sqlite'
      ? makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '名称', '说明'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);',
      })
      : makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '名称', 'Tag', 'tag'],
      });
    const conflictingHiddenSheetForVisualizer = mode === 'sqlite'
      ? makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '名称', '说明'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);',
      })
      : makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '名称', 'Tag', 'tag'],
        ddl: '',
      });

    // 4A. 换模板入口
    {
      await buildIntactHiddenChat();
      const chatBefore = JSON.stringify(h.state.chat);
      const conflictTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        [conflictingHiddenSheetForSwitch.uid]: conflictingHiddenSheetForSwitch,
      };
      upsertTemplatePreset_ACU('隐藏表结构冲突预设', JSON.stringify(conflictTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      await useTableTemplatePresets().selectChatPreset('隐藏表结构冲突预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
      const errors = useToastStore().items.filter(i => i.kind === 'error').map(i => i.text).join('\n');
      if (mode === 'sqlite') {
        expect(errors).toContain('DDL');
      } else {
        expect(errors).toMatch(/重复列|重复表头|重复|duplicate_canonical_column_name/);
      }
      const lc = deriveSheetLifecycleFromFramesV2_ACU(h.state.chat, '');
      expect(lc.statusBySheetKey.sheet_hidden?.restoreSourceData?.content).toEqual([
        ['row_id', '名称', '优先级'],
        ['1', '清理哥布林', '高'],
      ]);
    }

    // 4B. SQLite 额外验证重复 physical column（换模板）
    if (mode === 'sqlite') {
      await buildIntactHiddenChat();
      const chatBefore = JSON.stringify(h.state.chat);
      const dupPhysicalTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_hidden: makeSheet('sheet_hidden', '旧任务', [], 1, {
          headers: ['row_id', '名称', '说明A', '说明B'],
          ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  note TEXT, -- 说明A\n  NOTE TEXT -- 说明B\n);',
        }),
      };
      upsertTemplatePreset_ACU('隐藏表重复物理列冲突预设', JSON.stringify(dupPhysicalTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      await useTableTemplatePresets().selectChatPreset('隐藏表重复物理列冲突预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
      const errors = useToastStore().items.filter(i => i.kind === 'error').map(i => i.text).join('\n');
      expect(errors).toContain('physical column');
    }

    // 4C. 编辑器保存入口（直接触达 storage-frame-v2-persist.ts reveal 再协调）
    {
      await buildIntactHiddenChat();
      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      const vStore = useVisualizerStore();
      vStore.loadSnapshot(JSON.parse(JSON.stringify(h.state.currentJsonTableData)), ['sheet_bag']);
      vStore.addSheet('sheet_hidden', JSON.parse(JSON.stringify(conflictingHiddenSheetForVisualizer)));
      const saved = await useVisualizerSave().saveTemplateToCurrentChat();
      expect(saved).toBe(false);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
      const errors = useToastStore().items.filter(i => i.kind === 'error').map(i => i.text).join('\n');
      if (mode === 'sqlite') {
        expect(errors).toContain('DDL');
      } else {
        expect(errors).toMatch(/重复列|重复表头|重复|duplicate_canonical_column_name/);
      }
      const lc = deriveSheetLifecycleFromFramesV2_ACU(h.state.chat, '');
      expect(lc.statusBySheetKey.sheet_hidden?.restoreSourceData?.content).toEqual([
        ['row_id', '名称', '优先级'],
        ['1', '清理哥布林', '高'],
      ]);
    }

    // 4D. 直接验证 commitCurrentFloorTemplateChanges_ACU：完好隐藏表与新模板冲突不返回 historyBlock
    {
      await buildIntactHiddenChat();
      const chatBefore = JSON.stringify(h.state.chat);
      const nextGuide = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_hidden: JSON.parse(JSON.stringify(conflictingHiddenSheetForVisualizer)),
      };
      const directRes = await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [{ kind: 'introduction', sheetKey: 'sheet_hidden', sheetData: JSON.parse(JSON.stringify(conflictingHiddenSheetForVisualizer)) }],
        guideData: nextGuide as any,
        templateSource: nextGuide as any,
        syncTemplateScope: false,
        source: 'test_direct_conflict',
        reason: 'direct_conflict',
        storageMode: mode,
      });
      expect(directRes.saved).toBe(false);
      expect((directRes as any).historyBlock).toBeUndefined();
      expect(String(directRes.error || '')).toMatch(mode === 'sqlite' ? /DDL/ : /重复列|重复表头/);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }
  });

  it('5. 无名隐藏表不得静默认领：内容有效不认领；内容损坏按历史名核对，查不到名时位置键 sheet_数字 不认领、非位置键精确同键仅询问', async () => {
    const buildHiddenNamedSheetChat = async (hiddenKey: string, hiddenName: string) => {
      resetAll(mode);
      const oldSheet = makeSheet(hiddenKey, hiddenName, [['1', '亚瑟王']], 0);
      const initData = {
        mate: { type: 'chatSheets', version: 1 },
        [hiddenKey]: oldSheet,
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 1),
      };
      h.state.tableTemplate = JSON.stringify(initData);
      h.state.chat = [makeAiMsg('AI 1')];
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: initData,
        operations: [],
        filledSheetKeys: [hiddenKey, 'sheet_bag'],
        changedSheetKeys: [hiddenKey, 'sheet_bag'],
        rev: 'u-1',
      })).saved).toBe(true);
      h.state.chat.push(makeAiMsg('AI 2'));
      const afterHide = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
      };
      expect((await commitCurrentFloorTemplateChanges_ACU({
        isolationKey: '',
        sheetChanges: [{ kind: 'hide', sheetKey: hiddenKey, sheetData: oldSheet as any }],
        guideData: afterHide as any,
        templateSource: afterHide as any,
        syncTemplateScope: false,
        source: 'test_hide_unnamed',
        reason: 'hide_unnamed',
        storageMode: mode,
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterHide));
      h.state.tableTemplate = JSON.stringify(afterHide);
      h.saveChatToHostStrict.mockClear();
      clearLiveReplayCache_ACU();
    };

    // 5A. 内容有效但没有名称：按基线处理，不认领、不合并旧行、不弹窗
    {
      await buildHiddenNamedSheetChat('sheet_0', '角色信息');
      const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame2.sheetTimelineEvents[0].checkpoint.data.name = '';
      if (frame2.perSheetCheckpoints?.sheet_0?.data) {
        frame2.perSheetCheckpoints.sheet_0.data.name = '';
      }
      clearLiveReplayCache_ACU();

      const unrelatedTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: makeSheet('sheet_0', '地图列表', [], 0, {
          headers: ['row_id', '地点'],
          ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  place TEXT -- 地点\n);',
        }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      upsertTemplatePreset_ACU('无名有效隐藏表异名预设', JSON.stringify(unrelatedTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().selectChatPreset('无名有效隐藏表异名预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
      clearLiveReplayCache_ACU();
      const rep = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      const mapSheets = Object.entries(rep?.data || {})
        .filter(([k, v]: any) => k.startsWith('sheet_') && v?.name === '地图列表')
        .map(([k, v]: any) => ({ key: k, rows: v.content.slice(1) }));
      expect(mapSheets).toHaveLength(1);
      expect(mapSheets[0].rows).toEqual([]);
      expect(JSON.stringify(rep?.data || {})).not.toContain('亚瑟王');
    }

    // 5B-1. 内容损坏且无名，但其他历史记录有名称「角色信息」，与模板「地图列表」不一致 -> 不认领、不弹窗
    {
      await buildHiddenNamedSheetChat('sheet_0', '角色信息');
      const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame2.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
      if (frame2.perSheetCheckpoints?.sheet_0) {
        frame2.perSheetCheckpoints.sheet_0.data = { invalid: true };
      }
      clearLiveReplayCache_ACU();

      const diffNameTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: makeSheet('sheet_0', '地图列表', [], 0, {
          headers: ['row_id', '地点'],
          ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  place TEXT -- 地点\n);',
        }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      upsertTemplatePreset_ACU('无名损坏历史异名预设', JSON.stringify(diffNameTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().selectChatPreset('无名损坏历史异名预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
    }

    // 5B-2. 内容损坏且无名，其他历史记录有名称「角色信息」，与模板「角色信息」一致 -> 仅询问（取消零写入）
    {
      await buildHiddenNamedSheetChat('sheet_0', '角色信息');
      const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame2.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
      if (frame2.perSheetCheckpoints?.sheet_0) {
        frame2.perSheetCheckpoints.sheet_0.data = { invalid: true };
      }
      clearLiveReplayCache_ACU();

      const chatBefore = JSON.stringify(h.state.chat);
      const sameNameTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: makeSheet('sheet_0', '角色信息', [], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      upsertTemplatePreset_ACU('无名损坏历史同名预设', JSON.stringify(sameNameTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      await useTableTemplatePresets().selectChatPreset('无名损坏历史同名预设');
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }

    // 5C-1. 内容损坏且完全查不到名称，sheet_0 位置键 -> 不认领、不弹窗
    {
      await buildHiddenNamedSheetChat('sheet_0', '角色信息');
      delete h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_0;
      const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame2.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
      if (frame2.perSheetCheckpoints?.sheet_0) {
        frame2.perSheetCheckpoints.sheet_0.data = { invalid: true };
      }
      clearLiveReplayCache_ACU();

      const posKeyTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_0: makeSheet('sheet_0', '地图列表', [], 0, {
          headers: ['row_id', '地点'],
          ddl: 'CREATE TABLE sheet_0 (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  place TEXT -- 地点\n);',
        }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      upsertTemplatePreset_ACU('无名损坏位置键预设', JSON.stringify(posKeyTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      await useTableTemplatePresets().selectChatPreset('无名损坏位置键预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
    }

    // 5C-2. 内容损坏且完全查不到名称，非位置键 sheet_custom_secret 精确同键 -> 询问（取消零写入）
    {
      await buildHiddenNamedSheetChat('sheet_custom_secret', '旧秘闻');
      delete h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data.sheet_custom_secret;
      const frame2 = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame2.sheetTimelineEvents[0].checkpoint.data = { invalid: true };
      if (frame2.perSheetCheckpoints?.sheet_custom_secret) {
        frame2.perSheetCheckpoints.sheet_custom_secret.data = { invalid: true };
      }
      clearLiveReplayCache_ACU();

      const chatBefore = JSON.stringify(h.state.chat);
      const customKeyTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_custom_secret: makeSheet('sheet_custom_secret', '隐藏秘闻', [], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      upsertTemplatePreset_ACU('无名损坏非位置键预设', JSON.stringify(customKeyTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      await useTableTemplatePresets().selectChatPreset('无名损坏非位置键预设');
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }
  });
});

describe('K3B 多余拦截清理 [sqlite 运行时就绪与追平预检 2c1/2c2/2c3]', () => {
  beforeEach(() => {
    resetAll('sqlite');
  });

  const buildBaseTwoTableChat = async () => {
    const tpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
    };
    const d1 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
      sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1),
    };
    const d2 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
      sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
    };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3')];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
      reason: 'sqlite_2c_init',
      syncTemplateScope: true,
      templateSource: JSON.parse(JSON.stringify(tpl)),
    });
    expect((await persistFloor({
      targetMessageIndex: 0,
      afterData: d1,
      operations: [],
      filledSheetKeys: ['sheet_bag', 'sheet_ally'],
      changedSheetKeys: ['sheet_bag', 'sheet_ally'],
      rev: 's2c-1',
    })).saved).toBe(true);
    expect((await persistFloor({
      targetMessageIndex: 1,
      afterData: d2,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '凯尔'] }],
      filledSheetKeys: ['sheet_ally'],
      changedSheetKeys: ['sheet_ally'],
      rev: 's2c-2',
    })).saved).toBe(true);
    return { tpl, d1, d2 };
  };

  it('6. SQLite 追平预检区分 2c1（冷加载弹选择）、2c2（坏记录已进内存弹选择）、2c3（加载后才出现坏记录不弹窗并完成）', async () => {
    const runCatchUp = async (dialog: ReturnType<typeof useDialogStore>) => orchestrateManualCatchUp_ACU(
      ['sheet_bag'],
      () => refreshMergedDataAndNotify_ACU() as any,
      {
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );

    // 2c1: 冷加载遇到坏记录（SQLite 未就绪）-> 必须弹选择，取消零写入
    {
      resetAll('sqlite');
      const { d2 } = await buildBaseTwoTableChat();
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: { ...d2, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '盾']], 0) },
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '盾'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 's2c-3',
      })).saved).toBe(true);
      h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'BAD';
      await initStorageProvider();
      await reloadStorageProvider();
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      const res = await runCatchUp(dialog);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.cancelled).toBe(true);
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }

    // 2c2: 坏记录在损坏前已进入 SQLite 内存运行时（内存含「盾」，裁剪后回放不含「盾」，基线写盘后必报不一致）-> 必须弹选择，取消零写入
    {
      resetAll('sqlite');
      const { d2 } = await buildBaseTwoTableChat();
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: { ...d2, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '盾']], 0) },
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '盾'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 's2c-3',
      })).saved).toBe(true);
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      // 损坏已进入内存的那条 AI 3 日志
      h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'BAD';
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      const res = await runCatchUp(dialog);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.cancelled).toBe(true);
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }

    // 2c3: SQLite 运行时已干净加载就绪，之后 AI 3 才出现坏记录（未进入内存）-> 不弹窗并完整跑通写盘与冷回放
    {
      resetAll('sqlite');
      const { d2 } = await buildBaseTwoTableChat();
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
      // 加载完成后 AI 3 才出现一条坏日志（从未进入 SQLite 内存）
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 's2c-3-bad',
            logEntries: [{
              seq: 1,
              revision: 's2c-3-bad',
              parentRevision: null,
              createdAt: 100,
              source: 'auto_fill',
              targetMessageIndex: 2,
              aiFloor: 3,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_bag'],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: 'BAD' }],
            }],
          },
        },
      };
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(h.callCustomOpenAI).toHaveBeenCalledTimes(1);
      clearLiveReplayCache_ACU();
      const cold = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(cold?.data.sheet_bag?.content).toEqual([['row_id', '名称'], ['1', '铁剑'], ['2', '药水']]);
      expect(cold?.data.sheet_ally?.content).toEqual([['row_id', '名称'], ['1', '莉莉'], ['2', '凯尔']]);
    }

    // 2c4: SQLite 运行时虽为 ready 但属于其他聊天（未 dispose 即切聊天）-> 视为未就绪，仍弹选择且取消零写入
    {
      resetAll('sqlite');
      const { d2 } = await buildBaseTwoTableChat();
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      // 模拟运行时属于旧聊天，但当前聊天已切换为另一会话且 AI 3 存在坏日志
      h.state.chatKey = 'other-chat-after-load';
      h.state.hostChatId = 'other-chat-after-load';
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 's2c-4-bad',
            logEntries: [{
              seq: 1,
              revision: 's2c-4-bad',
              parentRevision: null,
              createdAt: 100,
              source: 'auto_fill',
              targetMessageIndex: 2,
              aiFloor: 3,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_bag'],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: 'BAD' }],
            }],
          },
        },
      };
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const chatBefore = JSON.stringify(h.state.chat);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValueOnce(null);
      const res = await runCatchUp(dialog);
      expect(chooseSpy).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.cancelled).toBe(true);
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
    }
  });

  it('7. 无坏记录的健康 SQLite 聊天追平：1c（行顺序/前导零整数）不弹窗并完成；1d2–1d5 不触发自动建档、不返回成功却丢行', async () => {
    const hydrateHealthy = async (fallbackData: any) => {
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      const rep = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false });
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(rep?.data ?? fallbackData));
      clearLiveReplayCache_ACU();
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();
    };
    const runCatchUp = async (targetKeys: string[], dialog: ReturnType<typeof useDialogStore>) => orchestrateManualCatchUp_ACU(
      targetKeys,
      () => refreshMergedDataAndNotify_ACU() as any,
      {
        resolveUnreadableRecoveryChoice: (req) => runUnreadableRecoveryChoiceFlow_ACU({
          actionText: req.actionText,
          isolationKey: req.isolationKey,
          scopeBefore: req.scopeBefore,
          rewriteState: req.rewriteState,
          runtimeTableData: req.runtimeTableData,
          dialogStore: dialog,
          toastStore: useToastStore(),
        }),
      },
    );
    const hasRecoveryBackupInChat = () => h.state.chat.some(m => Boolean(m?.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup));

    // 1c-row-order: 行顺序不同（checkpoint ['2','木盾'],['1','铁剑'] vs SQLite 导出按 row_id 升序）-> 不弹窗并完成
    {
      resetAll('sqlite');
      const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0) };
      const d1 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['2', '木盾']], 0) };
      const d2 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['2', '木盾'], ['1', '铁剑']], 0) };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3 未填')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: 'ro-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 1, afterData: d2, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '铁剑'] }], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: 'ro-2' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 2, afterData: d2, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '铁剑'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: 'ro-3', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d2);
      h.callCustomOpenAI.mockImplementation(async () => "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (3, '药水');\n--></tableEdit>");
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(hasRecoveryBackupInChat()).toBe(false);
      clearLiveReplayCache_ACU();
      const cold = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(cold?.data.sheet_bag?.content.slice(1).map((r: any[]) => r[1]).sort()).toEqual(['木盾', '药水', '铁剑'].sort());
    }

    // 1c-leading-zero-int: 整数列存 '01'（SQLite 规范化为 '1'）-> 不弹窗并完成
    {
      resetAll('sqlite');
      const headers = ['row_id', '名称', '数量'];
      const ddl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty INTEGER -- 数量\n);';
      const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { headers, ddl }) };
      const d1 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '01']], 0, { headers, ddl }) };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: 'lz-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 1, afterData: d1, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '铁剑', '01'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: 'lz-2', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d1);
      h.callCustomOpenAI.mockImplementation(async () => "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name, qty) VALUES (51, '药水', 3);\n--></tableEdit>");
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(hasRecoveryBackupInChat()).toBe(false);
    }

    // 1d2: batchSize=1，AI 2 与 AI 3 均有正常手动记录 -> 不触发建档、不弹窗、成功保留已有行并冷回放通过
    {
      resetAll('sqlite');
      h.state.settings.manualUpdateBatchSize = 1;
      h.state.settings.updateBatchSize = 1;
      const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }) };
      const d1 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize: 1 }) };
      const d2 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '二楼记录']], 0, { batchSize: 1 }) };
      const d3 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '二楼记录'], ['3', '三楼记录']], 0, { batchSize: 1 }) };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: '1d2-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 1, afterData: d2, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '二楼记录'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d2-2', source: 'manual_crud' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 2, afterData: d3, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: ['3', '三楼记录'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d2-3', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d3);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(hasRecoveryBackupInChat()).toBe(false);
      expect(res.success).toBe(true);
      clearLiveReplayCache_ACU();
      const cold1d2 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      const names1d2 = (cold1d2?.data?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names1d2).toContain('铁剑');
      expect(names1d2).toContain('二楼记录');
      expect(names1d2).toContain('三楼记录');
    }

    // 1d3: batchSize=2，AI 3（首片）与 AI 4（次片）均有正常手动记录 -> 不触发建档、不弹窗、成功保留已有行并冷回放通过
    {
      resetAll('sqlite');
      h.state.settings.manualUpdateBatchSize = 2;
      h.state.settings.updateBatchSize = 2;
      const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 2 }) };
      const d1 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize: 2 }) };
      const d3 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '三楼记录']], 0, { batchSize: 2 }) };
      const d4 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '三楼记录'], ['3', '四楼记录']], 0, { batchSize: 2 }) };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3'), makeAiMsg('AI 4')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: '1d3-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 2, afterData: d3, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '三楼记录'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d3-3', source: 'manual_crud' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 3, afterData: d4, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: ['3', '四楼记录'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d3-4', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d4);
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(hasRecoveryBackupInChat()).toBe(false);
      expect(res.success).toBe(true);
      clearLiveReplayCache_ACU();
      const cold1d3 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      const names1d3 = (cold1d3?.data?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names1d3).toContain('铁剑');
      expect(names1d3).toContain('三楼记录');
      expect(names1d3).toContain('四楼记录');
    }

    // 1d4: 多组并发（group 0 batchSize=1, group 1 batchSize=2），AI 2 与 AI 3 均有正常手动记录 -> 不触发建档、不弹窗、成功保留已有行并冷回放通过
    {
      resetAll('sqlite');
      h.state.settings.manualUpdateBatchSize = 2;
      h.state.settings.updateBatchSize = 2;
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0, batchSize: 1 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1, { groupId: 1, batchSize: 2 }),
      };
      const d1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0, batchSize: 1 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1, { groupId: 1, batchSize: 2 }),
      };
      const d3 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0, batchSize: 1 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1, { groupId: 1, batchSize: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_ally'], changedSheetKeys: ['sheet_bag', 'sheet_ally'], rev: '1d4-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 1, afterData: d1, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '铁剑'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d4-2', source: 'manual_crud' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 2, afterData: d3, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '凯尔'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_ally'], rev: '1d4-3', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d3);
      h.callCustomOpenAI.mockImplementation(async () => '<tableEdit><!--\n--></tableEdit>');
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag', 'sheet_ally'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(hasRecoveryBackupInChat()).toBe(false);
      expect(res.success).toBe(true);
      clearLiveReplayCache_ACU();
      const cold1d4 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(cold1d4?.data?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
      expect(cold1d4?.data?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
    }

    // 1d5: 多组同 batchSize=2，AI 3 有 sheet_bag 手动记录 -> 不触发建档、不弹窗、成功保留已有行并冷回放通过
    {
      resetAll('sqlite');
      h.state.settings.manualUpdateBatchSize = 2;
      h.state.settings.updateBatchSize = 2;
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0, batchSize: 2 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1, { groupId: 1, batchSize: 2 }),
      };
      const d1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0, batchSize: 2 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1, { groupId: 1, batchSize: 2 }),
      };
      const d3 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '手动盾']], 0, { groupId: 0, batchSize: 2 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1, { groupId: 1, batchSize: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_ally'], changedSheetKeys: ['sheet_bag', 'sheet_ally'], rev: '1d5-1' })).saved).toBe(true);
      expect((await persistFloor({ targetMessageIndex: 2, afterData: d3, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '手动盾'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: '1d5-3', source: 'manual_crud' })).saved).toBe(true);
      await hydrateHealthy(d3);
      h.callCustomOpenAI.mockImplementation(async () => '<tableEdit><!--\n--></tableEdit>');
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag', 'sheet_ally'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(hasRecoveryBackupInChat()).toBe(false);
      expect(res.success).toBe(true);
      clearLiveReplayCache_ACU();
      const cold1d5 = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
      expect(cold1d5?.data?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑'], ['2', '手动盾']]);
      expect(cold1d5?.data?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉']]);
    }

    // 2c3-sqlite-norm: 确有坏记录的 SQLite 聊天（AI 1 含倒序行 + 整数列 '01'），干净加载后 AI 3 出现坏日志 -> 按 row_id 与 SQLite 实际存储比对通过，不弹窗并完成
    {
      resetAll('sqlite');
      const headers = ['row_id', '名称', '数量'];
      const ddl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty INTEGER -- 数量\n);';
      const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { headers, ddl }) };
      const d1 = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['2', '木盾', '02'], ['1', '铁剑', '01']], 0, { headers, ddl }) };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: '2c3n-1' })).saved).toBe(true);
      await hydrateHealthy(d1);
      // 加载完成后 AI 2 出现一条坏日志（从未进入 SQLite 内存）
      h.state.chat[1].TavernDB_ACU_IsolatedData = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: '2c3n-bad',
            logEntries: [{
              seq: 1,
              revision: '2c3n-bad',
              parentRevision: null,
              createdAt: 100,
              source: 'auto_fill',
              targetMessageIndex: 1,
              aiFloor: 2,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_bag'],
              operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: 'BAD' }],
            }],
          },
        },
      };
      clearLiveReplayCache_ACU();
      h.callCustomOpenAI.mockImplementation(async () => "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name, qty) VALUES (3, '药水', 5);\n--></tableEdit>");
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue(null);
      const res = await runCatchUp(['sheet_bag'], dialog);
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(hasRecoveryBackupInChat()).toBe(false);
    }
  });

  it('8. 隐藏表自身行数据与表头完好但 DDL/投影滞后：checkC、3c、3d 无损恢复不弹窗；native 减列后切 SQLite 恢复不弹清空选择且完好数据不丢', async () => {
    const runRevealWithHiddenCheckpoint = async (hiddenSheet: any, revealTplSheet: any) => {
      resetAll('sqlite');
      const bagSheet = makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0);
      const afterHide = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: bagSheet };
      h.state.tableTemplate = JSON.stringify(afterHide);
      h.state.chat = [
        makeAiMsg('AI 1'),
        {
          is_user: false,
          mes: 'AI 2 历史隐藏表',
          TavernDB_ACU_IsolatedData: {
            '': {
              _acu_storage_version: 2,
              storageFrame: {
                version: 2,
                headRevision: 'rev-legacy-hide',
                checkpoint: {
                  kind: 'full',
                  createdAt: 10,
                  reason: 'init',
                  data: JSON.parse(JSON.stringify(afterHide)),
                  event: { filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'] },
                },
                logEntries: [],
                sheetTimelineEvents: [
                  {
                    ordinal: 0,
                    checkpoint: {
                      kind: 'sheet_full',
                      createdAt: 11,
                      reason: 'schema_change',
                      sheetKey: hiddenSheet.uid || 'sheet_hidden',
                      data: JSON.parse(JSON.stringify(hiddenSheet)),
                      event: { filledSheetKeys: [], changedSheetKeys: [hiddenSheet.uid || 'sheet_hidden'] },
                      timeline: { kind: 'sheet_hide', activateAtMessageIndex: 1, afterSeq: 0 },
                    },
                  },
                ],
              },
            },
          },
        },
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(afterHide)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(afterHide)) });
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterHide));
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      h.saveChatToHostStrict.mockClear();

      const nextTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        [revealTplSheet.uid || 'sheet_hidden']: revealTplSheet,
      };
      upsertTemplatePreset_ACU('恢复旧隐藏表预设', JSON.stringify(nextTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      await useTableTemplatePresets().selectChatPreset('恢复旧隐藏表预设');
      clearLiveReplayCache_ACU();
      const rep = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      return {
        chooseCalls: chooseSpy.mock.calls.length,
        errToasts: useToastStore().items.filter(i => i.kind === 'error').map(i => i.text),
        revealedContent: rep?.data?.sheet_hidden?.content,
      };
    };

    // 3c: DDL 缺少中文注释 -> SQLite 无损恢复，不弹窗
    {
      const hiddenNoComment = makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林']], 1, {
        headers: ['row_id', '任务名称'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY,\n  task_name TEXT\n);',
      });
      const revealTpl = makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '任务名称'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT -- 任务名称\n);',
      });
      const res = await runRevealWithHiddenCheckpoint(hiddenNoComment, revealTpl);
      expect(res.chooseCalls).toBe(0);
      expect(res.errToasts).toEqual([]);
      expect(res.revealedContent).toEqual([['row_id', '任务名称'], ['1', '清理哥布林']]);
    }

    // 3d: 表头已改名但 DDL 注释滞后（-- 旧任务名）-> SQLite 无损恢复，不弹窗
    {
      const hiddenStaleComment = makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林']], 1, {
        headers: ['row_id', '新任务名'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT -- 旧任务名\n);',
      });
      const revealTpl = makeSheet('sheet_hidden', '旧任务', [], 1, {
        headers: ['row_id', '新任务名'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT -- 新任务名\n);',
      });
      const res = await runRevealWithHiddenCheckpoint(hiddenStaleComment, revealTpl);
      expect(res.chooseCalls).toBe(0);
      expect(res.errToasts).toEqual([]);
      expect(res.revealedContent).toEqual([['row_id', '新任务名'], ['1', '清理哥布林']]);
    }

    // checkC: 真实入口 native 模式无注释 DDL 隐藏 -> 切 SQLite 模式恢复 -> 不弹窗且无损恢复
    {
      resetAll('native');
      const bag = makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0);
      const noCommentSheet = makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林']], 1, {
        headers: ['row_id', '任务名称'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY,\n  task_name TEXT\n);',
      });
      const initData = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: bag, sheet_hidden: noCommentSheet };
      h.state.tableTemplate = JSON.stringify(initData);
      h.state.chat = [makeAiMsg('AI 1')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(initData)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(initData)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: initData, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_hidden'], changedSheetKeys: ['sheet_bag', 'sheet_hidden'], rev: 'cc-1' })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(initData));
      h.state.chat.push(makeAiMsg('AI 2 native hide'));
      upsertTemplatePreset_ACU('隐藏旧任务', JSON.stringify({ mate: { type: 'chatSheets', version: 1 }, sheet_bag: bag }));
      await useTableTemplatePresets().selectChatPreset('隐藏旧任务');

      // 切换存储模式为 SQLite 并恢复
      disposeStorageProvider();
      h.state.storageMode = 'sqlite';
      h.state.settings.storageMode = 'sqlite';
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      h.saveChatToHostStrict.mockClear();

      const revealTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: bag,
        sheet_hidden: makeSheet('sheet_hidden', '旧任务', [], 1, {
          headers: ['row_id', '任务名称'],
          ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT -- 任务名称\n);',
        }),
      };
      upsertTemplatePreset_ACU('恢复旧任务', JSON.stringify(revealTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      await useTableTemplatePresets().selectChatPreset('恢复旧任务');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(useToastStore().items.filter(i => i.kind === 'error')).toEqual([]);
      clearLiveReplayCache_ACU();
      const repAfter = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
        updateRuntimeState: false,
        compatibilityMode: 'disabled',
      });
      expect(repAfter?.data.sheet_hidden?.content).toEqual([['row_id', '任务名称'], ['1', '清理哥布林']]);
    }

    // native 减列后（产生 native 隐藏列与未重写 DDL）隐藏，再切 SQLite 恢复：不弹「找不到可信旧数据」选择，零写入、报具体结构错误、完好数据不丢
    {
      resetAll('native');
      const bag = makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0);
      const init3Col = makeSheet('sheet_hidden', '旧任务', [['1', '清理哥布林', '高']], 1, {
        headers: ['row_id', '任务名称', '优先级'],
        ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT, -- 任务名称\n  prio TEXT -- 优先级\n);',
      });
      const initData = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: bag, sheet_hidden: init3Col };
      h.state.tableTemplate = JSON.stringify(initData);
      h.state.chat = [makeAiMsg('AI 1')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(initData)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(initData)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: initData, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_hidden'], changedSheetKeys: ['sheet_bag', 'sheet_hidden'], rev: 'nd-1' })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(initData));

      // native 减列 -> 产生尾部隐藏列「优先级」而 DDL 保留为 2 列
      h.state.chat.push(makeAiMsg('AI 2 drop col'));
      const dropColTpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: bag,
        sheet_hidden: makeSheet('sheet_hidden', '旧任务', [], 1, {
          headers: ['row_id', '任务名称'],
          ddl: 'CREATE TABLE sheet_hidden (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  task_name TEXT -- 任务名称\n);',
        }),
      };
      upsertTemplatePreset_ACU('原生减列预设', JSON.stringify(dropColTpl));
      await useTableTemplatePresets().selectChatPreset('原生减列预设');

      // native 隐藏
      h.state.chat.push(makeAiMsg('AI 3 hide'));
      upsertTemplatePreset_ACU('原生隐藏预设', JSON.stringify({ mate: { type: 'chatSheets', version: 1 }, sheet_bag: bag }));
      await useTableTemplatePresets().selectChatPreset('原生隐藏预设');

      // 切换存储模式为 SQLite 并尝试恢复
      disposeStorageProvider();
      h.state.storageMode = 'sqlite';
      h.state.settings.storageMode = 'sqlite';
      clearLiveReplayCache_ACU();
      await initStorageProvider();
      await reloadStorageProvider();
      h.saveChatToHostStrict.mockClear();
      const chatBefore = JSON.stringify(h.state.chat);

      upsertTemplatePreset_ACU('SQLite恢复减列表预设', JSON.stringify(dropColTpl));
      const dialog = useDialogStore();
      const chooseSpy = vi.spyOn(dialog, 'choose').mockResolvedValue('start_empty');
      await useTableTemplatePresets().selectChatPreset('SQLite恢复减列表预设');
      expect(chooseSpy).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
      expect(useToastStore().items.filter(i => i.kind === 'error').map(i => i.text).join('\n')).toContain('DDL');
      const lc = deriveSheetLifecycleFromFramesV2_ACU(h.state.chat, '');
      expect(lc.statusBySheetKey.sheet_hidden?.restoreSourceData?.content).toEqual([
        ['row_id', '任务名称', '优先级'],
        ['1', '清理哥布林', '高'],
      ]);
    }
  });
});
