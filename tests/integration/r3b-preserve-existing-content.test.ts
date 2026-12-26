/**
 * R3B: 进度落后的表已有内容时保留并接着填（跨存档分流 + 非跨存档保留可读手动修改 + row_id 防撞）
 *
 * 覆盖 native 与 sqlite 双模式，均跑真实写盘与严格冷回放：
 * A. 跨完整存档：新增行、改动行、删除行各一例（同次含另一张正常待补表）、模板种子行/临时垫底不误判删除、
 *    存档前基底不可读按已有内容处理、自动填表真实入口（batchSize=1 与 >1）、建档后立即追平、
 *    无剩余楼层不调 AI 不报错、再次执行不空跑不重复提示。
 * B. 未跨存档：追平与自动填表保留待填楼层手动增/删/改、给 AI 的当前表格包含保留行、
 *    较早批次 AI 新增行与较晚楼层手动新增行 row_id 撞号、待填楼层同时含坏日志和可读手动修改、手动重填语义不变。
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'r3b-test-chat',
    hostChatId: 'r3b-test-chat',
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
      updateBatchSize: 5,
      autoUpdateThreshold: 1,
      autoUpdateFrequency: 1,
      autoUpdateBatchSize: 5,
      autoUpdateEnabled: true,
      maxConcurrentGroups: 2,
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
  const capturedPromptBaseSnapshots: Array<Record<string, any>> = [];
  const prepareAIInput = vi.fn(async (_msgs: any, _mode: any, _targetSheetKeys: any, opts: any) => {
    if (opts?.tableData) {
      capturedPromptBaseSnapshots.push(JSON.parse(JSON.stringify(opts.tableData)));
    }
    return { messages: [{ role: 'user', content: 'test' }] };
  });
  const callCustomOpenAI = vi.fn(async () => '<tableEdit><!--\n--></tableEdit>');
  return { state, saveChatToHostStrict, callCustomOpenAI, prepareAIInput, capturedPromptBaseSnapshots };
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
    prepareAIInput_ACU: (...args: any[]) => h.prepareAIInput(...args),
  };
});

vi.mock('../../src/data/repositories/profile-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repositories/profile-repo')>();
  return {
    ...actual,
    readProfileTemplateFromStorage_ACU: () => h.state.tableTemplate || null,
    saveCurrentProfileTemplate_ACU: vi.fn(),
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
    notify_ACU: vi.fn(),
    getNoticeHubSnapshot_ACU: vi.fn(() => ({ tasks: [], notices: [] })),
  };
});

vi.mock('../../src/presentation-v2/bootstrap/mount', () => ({
  openAcuV2App: vi.fn(async () => undefined),
  getAcuV2PiniaForBridge: vi.fn(() => null),
}));

import {
  clearLiveReplayCache_ACU,
  loadTableStateFromFramesV2Detailed_ACU,
} from '../../src/service/table/storage-frame-v2-replay';
import {
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import {
  detectPreBoundaryCheckpointConflicts_ACU,
  hasBoundaryExistingRowsConflict_ACU,
} from '../../src/service/table/table-fill-boundary-staging';
import {
  executeAutoFillStagingGroups_ACU,
  orchestrateManualCatchUp_ACU,
  processGroupedRuntimeChunk_ACU,
} from '../../src/service/table/update-orchestrator';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import {
  buildAutoUpdatePlan_ACU,
  executeAutoUpdatePlan_ACU,
} from '../../src/service/table/update-scheduler';
import { setChatSheetGuideDataForIsolationKey_ACU } from '../../src/service/template/chat-scope';
import {
  disposeStorageProvider,
  initStorageProvider,
  reloadStorageProvider,
} from '../../src/service/table/table-storage-strategy';
import { refreshMergedDataAndNotify_ACU } from '../../src/service/worldbook/pipeline';
import { runUnreadableRecoveryChoiceFlow_ACU } from '../../src/presentation-v2/composables/useUnreadableRecoveryChoiceFlow';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { useToastStore, __resetToastStoreForTests } from '../../src/presentation-v2/stores/toast-store';

function makeSheet(
  uid: string,
  name: string,
  rows: string[][] = [],
  orderNo = 0,
  extra?: { groupId?: number; batchSize?: number; headers?: string[]; ddl?: string },
) {
  const headers = extra?.headers ?? ['row_id', '名称'];
  const ddl = extra?.ddl ?? `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`;
  return {
    uid,
    name,
    content: [headers, ...rows],
    sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '', ddl },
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

function resetAll(mode: 'native' | 'sqlite', batchSize = 5) {
  disposeStorageProvider();
  setActivePinia(createPinia());
  const dialog = useDialogStore();
  vi.spyOn(dialog, 'alert').mockResolvedValue(undefined);
  vi.spyOn(dialog, 'confirm').mockResolvedValue(true);
  __resetToastStoreForTests();
  clearLiveReplayCache_ACU();
  h.capturedPromptBaseSnapshots.length = 0;
  h.state.chatKey = `r3b-${mode}-${Math.random().toString(36).slice(2, 6)}`;
  h.state.hostChatId = h.state.chatKey;
  h.state.isolationKey = '';
  h.state.storageMode = mode;
  h.state.settings.storageMode = mode;
  h.state.settings.skipUpdateFloors = 0;
  h.state.settings.manualUpdateBatchSize = batchSize;
  h.state.settings.updateBatchSize = batchSize;
  h.state.settings.autoUpdateBatchSize = batchSize;
  h.state.settings.autoUpdateThreshold = 1;
  h.state.settings.autoUpdateFrequency = 1;
  h.state.settings.maxConcurrentGroups = 2;
  h.state.chat = [];
  h.state.currentJsonTableData = null;
  h.state.tableTemplate = '';
  h.state.wasStoppedByUser = false;
  h.saveChatToHostStrict.mockReset();
  h.saveChatToHostStrict.mockResolvedValue(undefined);
  h.prepareAIInput.mockClear();
  h.callCustomOpenAI.mockReset();
  h.callCustomOpenAI.mockImplementation(async () => '<tableEdit><!--\n--></tableEdit>');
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

async function coldReplayStrict() {
  clearLiveReplayCache_ACU();
  return loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
    updateRuntimeState: false,
    compatibilityMode: 'disabled',
  });
}

function hasFillRecordAtMessage(msg: any, sheetKey: string): boolean {
  const frame = msg?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
  if (!frame) return false;
  if (frame.checkpoint?.event?.filledSheetKeys?.includes(sheetKey)) return true;
  if (frame.checkpoint?.event?.groupKeys?.includes(sheetKey)) return true;
  for (const entry of frame.logEntries || []) {
    if (entry?.filledSheetKeys?.includes(sheetKey) || entry?.groupKeys?.includes(sheetKey)) return true;
  }
  return false;
}

async function runCatchUp(targetKeys: string[], choiceValue: string | null = null) {
  const dialog = useDialogStore();
  const dialogs: Array<{ title: string; actions: string[]; message: string }> = [];
  vi.spyOn(dialog as any, 'choose').mockImplementation(async (opts: any) => {
    dialogs.push({
      title: String(opts?.title || ''),
      actions: (opts?.actions || []).map((a: any) => String(a.value)),
      message: String(opts?.message || ''),
    });
    return choiceValue;
  });
  const res = await orchestrateManualCatchUp_ACU(
    targetKeys,
    () => refreshMergedDataAndNotify_ACU() as any,
    {
      resolveUnreadableRecoveryChoice: (req: any) => runUnreadableRecoveryChoiceFlow_ACU({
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
  let coldData: any = null;
  let coldErr: string | null = null;
  try {
    coldData = (await coldReplayStrict())?.data;
  } catch (e: any) {
    coldErr = String(e?.message || e);
  }
  return { res, dialogs, coldData, coldErr };
}

async function runAutoFillRealEntry() {
  const plan = buildAutoUpdatePlan_ACU(h.state.chat, h.state.currentJsonTableData!, h.state.settings, '');
  const useGroupedAutoUpdates = h.state.storageMode !== 'sqlite';
  const autoRes = await executeAutoUpdatePlan_ACU(plan, h.state.settings, vi.fn(), {
    processUpdates: (indices, updateMode, opts) => processUpdates_ACU(indices, updateMode, opts),
    ...(useGroupedAutoUpdates
      ? {
          processGroupedUpdates: (groups, updateMode, opts) => processGroupedRuntimeChunk_ACU(groups, updateMode, opts),
        }
      : {}),
    processStagingGroupedUpdates: (groups, updateMode, opts) => executeAutoFillStagingGroups_ACU(groups, updateMode, {
      ...opts,
      boundary: plan.boundary,
    }),
    refreshData: async () => refreshMergedDataAndNotify_ACU() as any,
    loadAllChatMessages: async () => undefined,
    purgeOldLayerData: async () => undefined,
  });
  let coldData: any = null;
  let coldErr: string | null = null;
  try {
    coldData = (await coldReplayStrict())?.data;
  } catch (e: any) {
    coldErr = String(e?.message || e);
  }
  return { plan, autoRes, coldData, coldErr };
}

describe('R3B: 进度落后的表已有内容时保留并接着填', () => {
  it('detectPreBoundaryCheckpointConflicts_ACU：识别删除行，但不把模板种子行/临时垫底误判为删除；基底不可读且存档有行按已有内容处理', async () => {
    resetAll('native', 5);
    // 1) 模板含种子行，但存档前没有任何持久化帧，且存档中表为空 -> 不得误判为删除
    const tplWithSeed = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 0),
    };
    const emptyFull = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
    };
    h.state.tableTemplate = JSON.stringify(tplWithSeed);
    h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 空存档')];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tplWithSeed)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tplWithSeed)) });
    expect((await persistFloor({ targetMessageIndex: 1, afterData: emptyFull, operations: [], filledSheetKeys: [], changedSheetKeys: [], rev: 'seed-1' })).saved).toBe(true);
    const seedCheck = await detectPreBoundaryCheckpointConflicts_ACU({
      chat: h.state.chat,
      isolationKey: '',
      originalFullIndex: 1,
      firstPreIndexBySheetKey: { sheet_bag: 0 },
    });
    expect(seedCheck.conflicts).toEqual([]);

    // 2) 直接比较：存档前基底有行、存档中删掉该行 -> 识别为冲突
    expect(hasBoundaryExistingRowsConflict_ACU(
      makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '破盾']], 0),
      makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
    )).toBe(true);

    // 3) 存档前基底读不出（AI 1 坏帧），但存档里有行 -> 按已有内容处理
    resetAll('native', 5);
    const tpl = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [], 0) };
    const fullWithRow = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0) };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [
      {
        is_user: false,
        mes: 'AI 1 坏帧',
        TavernDB_ACU_IsolatedData: {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: 'bad-pre',
              logEntries: [{ seq: 1, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '9', cells: 'BAD' }] }],
            },
          },
        },
      },
      makeAiMsg('AI 2 待补'),
      makeAiMsg('AI 3 完整存档'),
    ];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
    h.state.chat[2].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'full-2',
          checkpoint: { kind: 'full', createdAt: 20, reason: 'manual', data: JSON.parse(JSON.stringify(fullWithRow)), event: { filledSheetKeys: [], changedSheetKeys: [] } },
          logEntries: [],
        },
      },
    };
    const unreadablePreCheck = await detectPreBoundaryCheckpointConflicts_ACU({
      chat: h.state.chat,
      isolationKey: '',
      originalFullIndex: 2,
      firstPreIndexBySheetKey: { sheet_bag: 1 },
    });
    expect(unreadablePreCheck.conflicts.map(c => c.sheetKey)).toEqual(['sheet_bag']);
  });

  for (const mode of ['native', 'sqlite'] as const) {
    it(`A1/A3/A4/A5/A6 跨存档新增行 (${mode})：sheet_bag 跳过存档前楼层保留「铁剑」接着填，sheet_quest 照常补填；跳过的楼层无填写记录，再次执行不空跑`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0 }),
        sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { groupId: 1 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 2, { groupId: 2 }),
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0 }),
        sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { groupId: 1 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 2, { groupId: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'a-add-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullAtIdx1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      let seq = 0;
      h.callCustomOpenAI.mockImplementation(async (_msgs: any, _mode: any, opts: any) => {
        seq += 1;
        const targetKeys: string[] = opts?.targetSheetKeys || [];
        if (targetKeys.includes('sheet_bag')) {
          return mode === 'sqlite'
            ? `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${10 + seq}, '新药水${seq}');\n--></tableEdit>`
            : `<tableEdit><!--\ninsertRow(0, {"0": "新药水${seq}"})\n--></tableEdit>`;
        }
        if (targetKeys.includes('sheet_quest')) {
          return mode === 'sqlite'
            ? `<tableEdit><!--\nINSERT INTO sheet_quest (row_id, name) VALUES (${10 + seq}, '补填任务${seq}');\n--></tableEdit>`
            : `<tableEdit><!--\ninsertRow(1, {"0": "补填任务${seq}"})\n--></tableEdit>`;
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_quest', 'sheet_ally']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      // sheet_bag 保留「铁剑」并接着填
      const bagNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(bagNames).toContain('铁剑');
      expect(bagNames.some((n: string) => n.startsWith('新药水'))).toBe(true);
      // sheet_quest 照常补填存档前与存档后
      const questNames = (coldData?.sheet_quest?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(questNames.length).toBeGreaterThanOrEqual(2);
      // sheet_ally 保留「莉莉」
      expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉']]);
      // 跳过的楼层（AI 1 / index 0）没有 sheet_bag 填写记录
      expect(hasFillRecordAtMessage(h.state.chat[0], 'sheet_bag')).toBe(false);
      // 轻提示/结果字段说明跳过了哪张表哪些楼层
      expect(res.skippedPreBoundaryFloors?.some(item => item.sheetKey === 'sheet_bag' && item.skippedAiFloors.includes(1))).toBe(true);
      expect(res.currentTableArchiveNotice).toContain('背包');
      expect(res.currentTableArchiveNotice).not.toContain('终止');

      // 再次执行：不调用 AI、不重复提示
      h.callCustomOpenAI.mockClear();
      const second = await runCatchUp(['sheet_bag', 'sheet_quest', 'sheet_ally']);
      expect(second.res.success).toBe(true);
      expect(second.res.outcome).toBe('no_work');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(second.res.skippedPreBoundaryFloors).toBeUndefined();
      expect(second.res.currentTableArchiveNotice).toBeUndefined();
    });

    it(`A1/A2 跨存档改动行与删除行 (${mode})：改动行保留且不回退，删除行不复活，另一张无变更表照常补填`, async () => {
      for (const variant of ['modified', 'deleted'] as const) {
        resetAll(mode, 5);
        const tpl = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0 }),
          sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { groupId: 1 }),
        };
        const d0 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '破盾']], 0, { groupId: 0 }),
          sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线1']], 1, { groupId: 1 }),
        };
        const bagAtFull = variant === 'modified'
          ? [['1', '精钢剑'], ['2', '破盾']]
          : [['1', '铁剑']];
        const d2 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', bagAtFull, 0, { groupId: 0 }),
          sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线1']], 1, { groupId: 1 }),
        };
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [makeAiMsg('AI 1 基底'), makeAiMsg('AI 2 未填'), makeAiMsg('AI 3 新存档'), makeAiMsg('AI 4 新回复')];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
        // AI 1 降级为 sheet_rebase（不触发多根收敛，直测单完整存档前有真实历史基底）
        h.state.chat[0].TavernDB_ACU_IsolatedData = {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: `var-${variant}-0`,
              logEntries: [],
              sheetTimelineEvents: [
                {
                  ordinal: 0,
                  checkpoint: {
                    kind: 'sheet_full', createdAt: 10, reason: 'manual', sheetKey: 'sheet_bag',
                    data: JSON.parse(JSON.stringify(d0.sheet_bag)),
                    event: { filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'] },
                    timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 0, afterSeq: 0 },
                  },
                },
                {
                  ordinal: 1,
                  checkpoint: {
                    kind: 'sheet_full', createdAt: 10, reason: 'manual', sheetKey: 'sheet_quest',
                    data: JSON.parse(JSON.stringify(d0.sheet_quest)),
                    event: { filledSheetKeys: ['sheet_quest'], changedSheetKeys: ['sheet_quest'] },
                    timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 0, afterSeq: 0 },
                  },
                },
              ],
            },
          },
        };
        // AI 3 (index 2) 唯一完整存档，sheet_bag 有改动/删除，但未标记已填
        h.state.chat[2].TavernDB_ACU_IsolatedData = {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: `var-${variant}-2`,
              checkpoint: {
                kind: 'full', createdAt: 20, reason: 'manual',
                data: JSON.parse(JSON.stringify(d2)),
                event: { filledSheetKeys: [], changedSheetKeys: [] },
              },
              logEntries: [],
            },
          },
        };
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
        clearLiveReplayCache_ACU();
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
        let seq = 0;
        h.callCustomOpenAI.mockImplementation(async (_msgs: any, _mode: any, opts: any) => {
          seq += 1;
          const targetKeys: string[] = opts?.targetSheetKeys || [];
          if (targetKeys.includes('sheet_bag')) {
            return mode === 'sqlite'
              ? `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${20 + seq}, '后续药水${seq}');\n--></tableEdit>`
              : `<tableEdit><!--\ninsertRow(0, {"0": "后续药水${seq}"})\n--></tableEdit>`;
          }
          return mode === 'sqlite'
            ? `<tableEdit><!--\nINSERT INTO sheet_quest (row_id, name) VALUES (${20 + seq}, '补填任务${seq}');\n--></tableEdit>`
            : `<tableEdit><!--\ninsertRow(1, {"0": "补填任务${seq}"})\n--></tableEdit>`;
        });

        const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_quest']);
        expect(dialogs).toHaveLength(0);
        expect(res.success).toBe(true);
        expect(coldErr).toBeNull();
        const bagNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        if (variant === 'modified') {
          expect(bagNames).toContain('精钢剑');
          expect(bagNames).not.toContain('铁剑');
        } else {
          expect(bagNames).toContain('铁剑');
          expect(bagNames).not.toContain('破盾');
        }
        expect(bagNames.some((n: string) => n.startsWith('后续药水'))).toBe(true);
        expect(hasFillRecordAtMessage(h.state.chat[1], 'sheet_bag')).toBe(false);
        const questNames = (coldData?.sheet_quest?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(questNames).toContain('主线1');
        expect(questNames.length).toBeGreaterThanOrEqual(3); // 主线1 + 存档前补填 + 存档后填表
      }
    });

    it(`A 自动填表真实入口 (${mode})：batchSize=1 与 >1 跨存档保留已有内容并接着填，无弹窗，再次执行不空跑`, async () => {
      for (const batchSize of [1, 3]) {
        resetAll(mode, batchSize);
        const tpl = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0, batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { groupId: 1, batchSize }),
        };
        const fullAtIdx1 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0, batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { groupId: 1, batchSize }),
        };
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
        expect((await persistFloor({
          targetMessageIndex: 1,
          afterData: fullAtIdx1,
          operations: [],
          filledSheetKeys: [],
          changedSheetKeys: [],
          rev: `auto-r3b-${batchSize}`,
        })).saved).toBe(true);
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullAtIdx1));
        clearLiveReplayCache_ACU();
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
        let seq = 0;
        h.callCustomOpenAI.mockImplementation(async (_msgs: any, _mode: any, opts: any) => {
          seq += 1;
          const targetKeys: string[] = opts?.targetSheetKeys || [];
          if (targetKeys.includes('sheet_bag')) {
            return mode === 'sqlite'
              ? `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${30 + seq}, '自动药水${seq}');\n--></tableEdit>`
              : `<tableEdit><!--\ninsertRow(0, {"0": "自动药水${seq}"})\n--></tableEdit>`;
          }
          return mode === 'sqlite'
            ? `<tableEdit><!--\nINSERT INTO sheet_quest (row_id, name) VALUES (${30 + seq}, '自动任务${seq}');\n--></tableEdit>`
            : `<tableEdit><!--\ninsertRow(1, {"0": "自动任务${seq}"})\n--></tableEdit>`;
        });

        const first = await runAutoFillRealEntry();
        expect(first.autoRes.success).toBe(true);
        expect(first.coldErr).toBeNull();
        const bagNames = (first.coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(bagNames).toContain('铁剑');
        expect(bagNames.some((n: string) => n.startsWith('自动药水'))).toBe(true);
        expect(hasFillRecordAtMessage(h.state.chat[0], 'sheet_bag')).toBe(false);
        const questNames = (first.coldData?.sheet_quest?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(questNames.length).toBeGreaterThanOrEqual(2);

        // 再次规划与执行：0 待填表、0 AI 调用
        h.callCustomOpenAI.mockClear();
        const secondPlan = buildAutoUpdatePlan_ACU(h.state.chat, first.coldData!, h.state.settings, '');
        expect(secondPlan.tablesToUpdate).toEqual([]);
      }
    });

    it(`B1/B3 未跨存档手动增删改 (${mode})：追平与自动填表保留待填楼层手动增/删/改，且给 AI 的表格包含保留行`, async () => {
      for (const batchSize of [1, 2]) {
        resetAll(mode, batchSize);
        const tpl = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize }),
        };
        const d0 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '旧甲']], 0, { batchSize }),
        };
        // AI 2 (idx 1): 手动改动 row 1 ('铁剑' -> '精钢剑') + 手动删除 row 2 ('旧甲') + 手动新增 row 3 ('手动盾')
        const d1 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '精钢剑'], ['3', '手动盾']], 0, { batchSize }),
        };
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [makeAiMsg('AI 1 已填'), makeAiMsg('AI 2 手动增删改'), makeAiMsg('AI 3 待填')];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
        expect((await persistFloor({
          targetMessageIndex: 0,
          afterData: d0,
          operations: [],
          filledSheetKeys: ['sheet_bag'],
          changedSheetKeys: ['sheet_bag'],
          rev: `b-crud-${batchSize}-0`,
        })).saved).toBe(true);
        expect((await persistFloor({
          targetMessageIndex: 1,
          afterData: d1,
          operations: [
            { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '精钢剑'] },
            { kind: 'row_delete', sheetKey: 'sheet_bag', rowId: '2' },
            { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: ['3', '手动盾'] },
          ],
          filledSheetKeys: [],
          changedSheetKeys: ['sheet_bag'],
          rev: `b-crud-${batchSize}-1`,
          source: 'manual_crud',
        })).saved).toBe(true);
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(d1));
        clearLiveReplayCache_ACU();
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
        let seq = 0;
        h.callCustomOpenAI.mockImplementation(async () => {
          seq += 1;
          return mode === 'sqlite'
            ? `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${40 + seq}, 'AI药水${seq}');\n--></tableEdit>`
            : `<tableEdit><!--\ninsertRow(0, {"0": "AI药水${seq}"})\n--></tableEdit>`;
        });

        const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
        expect(dialogs).toHaveLength(0);
        expect(res.success).toBe(true);
        expect(coldErr).toBeNull();
        // 给 AI 的第一批表格快照必须包含手动增删改后的结果
        const firstPromptBagRows = (h.capturedPromptBaseSnapshots[0]?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(firstPromptBagRows).toContain('精钢剑');
        expect(firstPromptBagRows).toContain('手动盾');
        expect(firstPromptBagRows).not.toContain('旧甲');
        // 冷回放保留手动增/删/改并叠加 AI 行
        const finalBagNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(finalBagNames).toContain('精钢剑');
        expect(finalBagNames).toContain('手动盾');
        expect(finalBagNames).not.toContain('铁剑');
        expect(finalBagNames).not.toContain('旧甲');
        expect(finalBagNames.some((n: string) => n.startsWith('AI药水'))).toBe(true);
      }
    });

    it(`B4 row_id 撞号 (${mode})：较早批次 AI 新增行与较晚楼层手动新增行 row_id 相同，两行均保留且冷回放成功`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize: 1 }),
      };
      // AI 3 (idx 2) 有手动新增 row_id='2' 的行，AI 2 (idx 1) 无帧；batchSize=1 先填 AI 2 再填 AI 3
      const d2 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '三楼手动盾']], 0, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 已填'), makeAiMsg('AI 2 无帧'), makeAiMsg('AI 3 手动 row_id=2')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_bag'],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b4-0',
      })).saved).toBe(true);
      const manualOp = mode === 'sqlite'
        ? { kind: 'sql_sheet_batch', sheetKey: 'sheet_bag', statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (2, '三楼手动盾')"] }
        : { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '三楼手动盾'] };
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: d2,
        operations: [manualOp],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b4-2',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      let seq = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        seq += 1;
        // 故意在 AI 2 试图插入 row_id=2（native insertRow 自动分配下一号也是 2）
        return mode === 'sqlite'
          ? `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (2, 'AI新增${seq}');\n--></tableEdit>`
          : `<tableEdit><!--\ninsertRow(0, {"0": "AI新增${seq}"})\n--></tableEdit>`;
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const finalRows = coldData?.sheet_bag?.content?.slice(1) || [];
      const finalNames = finalRows.map((r: any[]) => r[1]);
      expect(finalNames).toContain('铁剑');
      expect(finalNames).toContain('三楼手动盾');
      expect(finalNames).toContain('AI新增1');
      expect(finalNames).toContain('AI新增2');
      // 所有 row_id 互不重复
      const rowIds = finalRows.map((r: any[]) => String(r[0]));
      expect(new Set(rowIds).size).toBe(rowIds.length);
    });

    it(`B2 待填楼层同时有坏日志和可读手动修改 (${mode})：只裁坏日志、保留可读手动修改，冷回放成功`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
      };
      const d1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '可读手动盾']], 0),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 已填'), makeAiMsg('AI 2 可读手动 + 坏日志')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_bag'],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b2-mix-0',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: d1,
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '可读手动盾'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b2-mix-1',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      // 加载完成后，同一楼层追加一条无法读出的坏日志（模拟 2c3 场景：坏日志未进入内存）
      const frame = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame.logEntries.push({
        seq: 2,
        entryId: 'bad-entry-2',
        commitRevision: 'b2-mix-bad',
        parentRevision: frame.headRevision,
        createdAt: 200,
        source: 'auto_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '99', cells: 'BAD' }],
      });
      frame.headRevision = 'b2-mix-bad';
      clearLiveReplayCache_ACU();

      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (3, '新AI药水');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(0, {"0": "新AI药水"})\n--></tableEdit>'
      ));

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const finalNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(finalNames).toContain('铁剑');
      expect(finalNames).toContain('可读手动盾');
      expect(finalNames).toContain('新AI药水');
    });

    it(`A4 跳过后无剩余楼层 (${mode})：skipUpdateFloors 遮住存档楼层时，不调用 AI、不报失败、不写虚假填写记录`, async () => {
      resetAll(mode, 5);
      h.state.settings.skipUpdateFloors = 1;
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: { ...makeSheet('sheet_bag', '背包', [], 0), updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: -1, groupId: -1 } },
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: { ...makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0), updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 5, skipFloors: -1, groupId: -1 } },
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档（受 skipUpdateFloors=1 跳过）')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: [],
        changedSheetKeys: [],
        rev: 'a4-empty-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullAtIdx1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.callCustomOpenAI.mockClear();

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(res.outcome).toBe('no_work');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(hasFillRecordAtMessage(h.state.chat[0], 'sheet_bag')).toBe(false);
      expect(coldErr).toBeNull();
      expect(coldData?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);

      // 自动填表真实入口同样不调用 AI、不报错、不写虚假填写记录
      const auto = await runAutoFillRealEntry();
      expect(auto.autoRes.success).toBe(true);
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(hasFillRecordAtMessage(h.state.chat[0], 'sheet_bag')).toBe(false);
      expect(auto.coldErr).toBeNull();
      expect(auto.coldData?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
    });

    it(`B1 未跨存档自动填表 (${mode})：保留待填楼层手动增/删/改，AI 结果叠加其上，冷回放一致`, async () => {
      resetAll(mode, 2);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 2 }),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '旧甲']], 0, { batchSize: 2 }),
      };
      const d1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '精钢剑'], ['3', '手动盾']], 0, { batchSize: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 已填'), makeAiMsg('AI 2 手动增删改'), makeAiMsg('AI 3 待填')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d0, operations: [], filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'], rev: 'b1-auto-0' })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: d1,
        operations: [
          { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '精钢剑'] },
          { kind: 'row_delete', sheetKey: 'sheet_bag', rowId: '2' },
          { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '3', cells: ['3', '手动盾'] },
        ],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b1-auto-1',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (9, '自动新增药水');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(0, {"0": "自动新增药水"})\n--></tableEdit>'
      ));

      const auto = await runAutoFillRealEntry();
      expect(auto.autoRes.success).toBe(true);
      expect(auto.coldErr).toBeNull();
      const finalNames = (auto.coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(finalNames).toContain('精钢剑');
      expect(finalNames).toContain('手动盾');
      expect(finalNames).toContain('自动新增药水');
      expect(finalNames).not.toContain('旧甲');
      expect(finalNames).not.toContain('铁剑');
    });
  }
});
