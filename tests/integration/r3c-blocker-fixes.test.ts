/**
 * R3C 联合复核四类阻断修复回归测试（native 与 sqlite 双模式，均跑真实写盘与严格冷回放）
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'r3c-test-chat',
    hostChatId: 'r3c-test-chat',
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
  const prepareAIInput = vi.fn(async () => ({ messages: [{ role: 'user', content: 'test' }] }));
  const callCustomOpenAI = vi.fn(async () => '<tableEdit><!--\n--></tableEdit>');
  return { state, saveChatToHostStrict, callCustomOpenAI, prepareAIInput };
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
  buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU,
  persistTableMutationLogV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import {
  commitStagedSheetsAtFullBoundaryAtomic_ACU,
  detectPreBoundaryCheckpointConflicts_ACU,
  hasBoundaryExistingRowsConflict_ACU,
  readOriginalFullFrameFingerprint_ACU,
} from '../../src/service/table/table-fill-boundary-staging';
import {
  executeAutoFillStagingGroups_ACU,
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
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
  extra?: { groupId?: number; batchSize?: number; headers?: string[]; ddl?: string; columnIds?: string[] },
) {
  const headers = extra?.headers ?? ['row_id', '名称'];
  const ddl = extra?.ddl ?? `CREATE TABLE ${uid} (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT -- 名称\n);`;
  return {
    uid,
    name,
    content: [headers, ...rows],
    sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '', ddl },
    ...(extra?.columnIds ? { columnIds: [...extra.columnIds] } : {}),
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
  h.state.chatKey = `r3c-${mode}-${Math.random().toString(36).slice(2, 6)}`;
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

/** 与生产 settings-ui-trigger.ts 一致：SQLite 普通组不走 processGroupedUpdates，走 processUpdates_ACU */
async function runAutoFillProductionWiring() {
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

describe('R3D 存档前补填从存档表起步', () => {
  async function setupBoundary(bag: ReturnType<typeof makeSheet>, oldBag?: ReturnType<typeof makeSheet>) {
    const data = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0),
      sheet_bag: bag,
    };
    const tpl = { ...data, sheet_status: makeSheet('sheet_status', '状态') };
    h.state.tableTemplate = JSON.stringify(tpl);
    setChatSheetGuideDataForIsolationKey_ACU('', structuredClone(tpl), {
      reason: 'init', syncTemplateScope: true, templateSource: structuredClone(tpl),
    });
    h.state.chat = [makeAiMsg('第一层'), makeAiMsg('第二层'), makeAiMsg('存档')];
    if (oldBag) {
      h.state.chat[0].TavernDB_ACU_IsolatedData = { '': { storageVersion: 2, storageFrame: {
        version: 2, headRevision: 'old', logEntries: [{
          seq: 1, entryId: 'old', commitRevision: 'old', createdAt: 10, source: 'auto_fill',
          targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: ['sheet_status', 'sheet_bag'],
          changedSheetKeys: ['sheet_status', 'sheet_bag'],
          operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: { ...data, sheet_bag: oldBag } }],
        }],
      } } };
      h.state.chat[2].TavernDB_ACU_IsolatedData = { '': { storageVersion: 2, storageFrame: {
        version: 2, headRevision: 'new', logEntries: [], checkpoint: {
          kind: 'full', createdAt: 20, reason: 'manual', data: structuredClone(data),
          scheduleSummary: { sheet_status: { lastCompletedAiFloor: 3 }, sheet_bag: { lastCompletedAiFloor: 1 } },
          event: { filledSheetKeys: ['sheet_status'], changedSheetKeys: [] },
        },
      } } };
    } else {
      expect((await persistFloor({
        targetMessageIndex: 2, afterData: data, operations: [], filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_status'], rev: 'seed',
      })).saved).toBe(true);
    }
    h.state.currentJsonTableData = structuredClone(data);
    clearLiveReplayCache_ACU();
    if (h.state.storageMode === 'sqlite') {
      await initStorageProvider();
      await reloadStorageProvider();
    }
    h.saveChatToHostStrict.mockClear();
  }

  function insert(name: string) {
    return h.state.storageMode === 'sqlite'
      ? `<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('${name}');\n--></tableEdit>`
      : `<tableEdit><!--\ninsertRow(1, {"0": "${name}"})\n--></tableEdit>`;
  }

  for (const mode of ['native', 'sqlite'] as const) {
    for (const action of ['追平', '自动'] as const) {
      it.each([1, 2])(`${mode} ${action} 批次 %i：种子行与每批 AI 行全部保留`, async batchSize => {
        resetAll(mode, batchSize);
        const bag = makeSheet('sheet_bag', '背包', [['1', '种子']], 1, { batchSize });
        await setupBoundary(bag);
        let n = 0;
        h.callCustomOpenAI.mockImplementation(async () => insert(`AI${++n}`));
        const result = action === '追平' ? await runCatchUp(['sheet_bag']) : await runAutoFillProductionWiring();
        if ('res' in result) {
          expect(result.dialogs).toEqual([]);
          expect(result.res.success).toBe(true);
        } else expect(result.autoRes.success).toBe(true);
        expect(h.saveChatToHostStrict).toHaveBeenCalled();
        expect(result.coldErr).toBeNull();
        expect(n).toBe(Math.ceil(2 / batchSize) + 1);
        const expected = [...bag.content, ...Array.from({ length: n }, (_, i) => [String(i + 2), `AI${i + 1}`])];
        expect(result.coldData.sheet_bag.content).toEqual(expected);
        expect(result.coldData.sheet_status.content.slice(1)).toEqual([['1', '健康']]);
        h.prepareAIInput.mock.calls.forEach((args: any[], i) => {
          expect(args[3].tableData.sheet_bag.content).toEqual(expected.slice(0, i + 2));
        });
      });
    }
    const oldDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT,\n  qty TEXT\n);';
    const rows = [['1', '原有']];
    const make = (data: string[][], headers?: string[], ddl?: string) =>
      makeSheet('sheet_bag', '背包', data, 1, { batchSize: 1, headers, ddl });
    const changed = makeSheet('sheet_bag', '行囊', rows, 1, { batchSize: 1, columnIds: ['row_id', 'new_name'] });
    Object.assign(changed.sourceData, { columnAliases: { name: ['旧名称'] } });
    const cases = [
      ['空表删列', make([], ['row_id', '名称', '数量'], oldDdl), make([])],
      ['空表改列名', make([], ['row_id', '旧名'], oldDdl.replace('name TEXT,\n  qty TEXT', 'old_name TEXT')), make([])],
      ['元数据更新', make(rows), changed],
    ] as const;
    const blank = make(rows, ['row_id', '']);
    const duplicates = make([['1', '原有', '保留']], ['row_id', '名称', '名称'], '');
    const nativeCases = [['空列头', blank, blank], ['重复列名', duplicates, duplicates]] as const;
    for (const [title, old, live] of [...cases, ...(mode === 'native' ? nativeCases : [])]) {
      it(`${mode} ${title}：照常补填并保留存档表`, async () => {
        resetAll(mode, 1);
        await setupBoundary(live, old);
        h.callCustomOpenAI.mockResolvedValueOnce(insert('补填'));
        const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
        expect(dialogs).toEqual([]);
        expect(res.success, res.error).toBe(true);
        expect(h.saveChatToHostStrict).toHaveBeenCalled();
        expect(coldErr).toBeNull();
        expect(h.callCustomOpenAI).toHaveBeenCalledTimes(2);
        const aiRow = [String(live.content.length), '补填', ...live.content[0].slice(2).map(() => '')];
        expect(coldData.sheet_bag.content).toEqual([...live.content, aiRow]);
        expect(coldData.sheet_status.content.slice(1)).toEqual([['1', '健康']]);
        expect(coldData.sheet_bag.name).toEqual(live.name);
        expect(coldData.sheet_bag.sourceData.ddl).toEqual(live.sourceData.ddl);
        if (live === changed) {
          expect(coldData.sheet_bag.columnIds).toEqual(changed.columnIds);
          expect(coldData.sheet_bag.sourceData.columnAliases).toEqual({ name: ['旧名称'] });
        }
        expect((h.prepareAIInput.mock.calls[0] as any[])[3].tableData.sheet_bag.content).toEqual(live.content);
      });
    }
  }
});

describe('R3C 阻断 1：暂存段撞号与汇合保护', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`跨存档暂存段追平撞号 (${mode})：存档后有手动新增 row_id=1 时，存档前 AI 行与手动行都保留`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, { batchSize: 1 }),
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, { batchSize: 1 }),
      };
      const afterManualIdx2 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '手动红药']], 1, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 存档前待填'),
        makeAiMsg('AI 2 完整存档（背包空）'),
        makeAiMsg('AI 3 存档后手动新增 row_id=1'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_status'],
        rev: 'b1-catchup-1',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: afterManualIdx2,
        operations: mode === 'sqlite'
          ? [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_bag',
              tableName: 'sheet_bag',
              statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (1, '手动红药')"],
            }]
          : [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '手动红药'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b1-catchup-2',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterManualIdx2));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        if (callIdx === 1) {
          return mode === 'sqlite'
            ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('存档前AI古剑');\n--></tableEdit>"
            : '<tableEdit><!--\ninsertRow(1, {"0": "存档前AI古剑"})\n--></tableEdit>';
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const rows = coldData?.sheet_bag?.content?.slice(1) || [];
      const names = rows.map((r: any[]) => r[1]);
      expect(names).toContain('存档前AI古剑');
      expect(names).toContain('手动红药');
      expect(rows.length).toBe(2);
      expect(new Set(rows.map((r: any[]) => String(r[0]))).size).toBe(2);
    });

    it(`跨存档暂存段自动填表撞号 (${mode})：存档后有手动新增 row_id=1 时，存档前 AI 行与手动行都保留`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, { batchSize: 1 }),
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, { batchSize: 1 }),
      };
      const afterManualIdx2 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '手动红药']], 1, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 存档前待填'),
        makeAiMsg('AI 2 完整存档（背包空）'),
        makeAiMsg('AI 3 存档后手动新增 row_id=1'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_status'],
        rev: 'b1-auto-1',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 2,
        afterData: afterManualIdx2,
        operations: mode === 'sqlite'
          ? [{
              kind: 'sql_sheet_batch',
              sheetKey: 'sheet_bag',
              tableName: 'sheet_bag',
              statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (1, '手动红药')"],
            }]
          : [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '手动红药'] }],
        filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b1-auto-2',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(afterManualIdx2));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let bagCalls = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        bagCalls += 1;
        if (bagCalls === 1) {
          return mode === 'sqlite'
            ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('自动AI古剑');\n--></tableEdit>"
            : '<tableEdit><!--\ninsertRow(1, {"0": "自动AI古剑"})\n--></tableEdit>';
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { autoRes, coldData, coldErr } = await runAutoFillProductionWiring();
      expect(autoRes.success).toBe(true);
      expect(coldErr).toBeNull();
      const rows = coldData?.sheet_bag?.content?.slice(1) || [];
      const names = rows.map((r: any[]) => r[1]);
      expect(names).toContain('自动AI古剑');
      expect(names).toContain('手动红药');
      expect(rows.length).toBe(2);
      expect(new Set(rows.map((r: any[]) => String(r[0]))).size).toBe(2);
    });
  }

  it('commitStagedSheetsAtFullBoundaryAtomic_ACU 最后一道保护：暂存新增行被后续同号新增行覆盖时不得返回成功；既有行的正常修改和删除不误报', async () => {
    resetAll('native', 5);
    const tpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
    };
    const fullAtIdx1 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['10', '旧剑'], ['20', '旧甲']], 0),
    };
    const afterSuffixIdx2 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['10', '升级剑'], ['1', '后续手动红药']], 0),
    };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [
      makeAiMsg('AI 1 存档前'),
      makeAiMsg('AI 2 完整存档'),
      makeAiMsg('AI 3 后续改10、删20、新增1'),
    ];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
      reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
    });
    expect((await persistFloor({
      targetMessageIndex: 1,
      afterData: fullAtIdx1,
      operations: [],
      filledSheetKeys: [],
      changedSheetKeys: [],
      rev: 'guard-1',
    })).saved).toBe(true);
    expect((await persistFloor({
      targetMessageIndex: 2,
      afterData: afterSuffixIdx2,
      operations: [
        { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '10', cells: ['10', '升级剑'] },
        { kind: 'row_delete', sheetKey: 'sheet_bag', rowId: '20' },
        { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '后续手动红药'] },
      ],
      filledSheetKeys: [],
      changedSheetKeys: ['sheet_bag'],
      rev: 'guard-2',
      source: 'manual_crud',
    })).saved).toBe(true);
    clearLiveReplayCache_ACU();

    const chatBeforeCollision = JSON.stringify(h.state.chat);
    const fp = readOriginalFullFrameFingerprint_ACU(h.state.chat, '', 1);
    // 1) 撞号场景：stagedSnapshot 新增了 row_id='1'，会被后续 row_id='1' 覆盖 -> 必须拒绝且零改动
    const collidingRes = await commitStagedSheetsAtFullBoundaryAtomic_ACU('run-collide', {
      chatKey: h.state.chatKey,
      isolationKey: '',
      originalFullIndex: 1,
      originalFullFingerprint: fp,
      stagedSnapshot: {
        sheet_bag: makeSheet('sheet_bag', '背包', [['10', '旧剑'], ['20', '旧甲'], ['1', '撞号AI古剑']], 0),
      },
      targetSheetKeys: ['sheet_bag'],
    });
    expect(collidingRes.ok).toBe(false);
    expect(JSON.stringify(h.state.chat)).toBe(chatBeforeCollision);

    // 2) 正常场景：stagedSnapshot 新增未撞号的 row_id='30'，后续楼层对既有行 10 修改、20 删除 -> 不得误报，冷回放全部保留
    const safeRes = await commitStagedSheetsAtFullBoundaryAtomic_ACU('run-safe', {
      chatKey: h.state.chatKey,
      isolationKey: '',
      originalFullIndex: 1,
      originalFullFingerprint: fp,
      stagedSnapshot: {
        sheet_bag: makeSheet('sheet_bag', '背包', [['10', '旧剑'], ['20', '旧甲'], ['30', '不撞号AI古剑']], 0),
      },
      targetSheetKeys: ['sheet_bag'],
    });
    expect(safeRes.ok).toBe(true);
    const cold = await coldReplayStrict();
    const rows = cold?.data?.sheet_bag?.content?.slice(1) || [];
    expect(rows).toEqual([
      ['10', '升级剑'],
      ['30', '不撞号AI古剑'],
      ['1', '后续手动红药'],
    ]);
  });
});

describe('R3C 阻断 3：SQLite 普通自动填表与 executeCardUpdateCore_ACU 撞号', () => {
  it('SQLite 普通自动填表（生产接线走 processUpdates_ACU → executeCardUpdateCore_ACU）：早批 AI 新增与晚楼手动 row_id=1 不撞号，两行都保留', async () => {
    resetAll('sqlite', 1);
    const tpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }),
    };
    const d0 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }),
    };
    const d2 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '晚楼手动红药']], 0, { batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [
      makeAiMsg('AI 1 初始空存档'),
      makeAiMsg('AI 2 早批待填'),
      makeAiMsg('AI 3 晚楼手动新增 row_id=1'),
    ];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
      reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
    });
    expect((await persistFloor({
      targetMessageIndex: 0,
      afterData: d0,
      operations: [],
      filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b3-sql-0',
    })).saved).toBe(true);
    expect((await persistFloor({
      targetMessageIndex: 2,
      afterData: d2,
      operations: [{
        kind: 'sql_sheet_batch',
        sheetKey: 'sheet_bag',
        tableName: 'sheet_bag',
        statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (1, '晚楼手动红药')"],
      }],
      filledSheetKeys: [],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b3-sql-2',
      source: 'manual_crud',
    })).saved).toBe(true);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
    clearLiveReplayCache_ACU();
    await initStorageProvider();
    await reloadStorageProvider();

    let callIdx = 0;
    h.callCustomOpenAI.mockImplementation(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('早批AI古剑');\n--></tableEdit>";
      }
      return '<tableEdit><!--\n--></tableEdit>';
    });

    const { autoRes, coldData, coldErr } = await runAutoFillProductionWiring();
    expect(autoRes.success).toBe(true);
    expect(coldErr).toBeNull();
    const rows = coldData?.sheet_bag?.content?.slice(1) || [];
    const names = rows.map((r: any[]) => r[1]);
    expect(names).toContain('早批AI古剑');
    expect(names).toContain('晚楼手动红药');
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r: any[]) => String(r[0]))).size).toBe(2);
  });

  it('Native processUpdates_ACU → executeCardUpdateCore_ACU 非 SQL 分支：早批 AI 新增与晚楼手动 row_id=1 不撞号，两行都保留', async () => {
    resetAll('native', 1);
    const tpl = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }),
    };
    const d0 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize: 1 }),
    };
    const d2 = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '晚楼手动红药']], 0, { batchSize: 1 }),
    };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [
      makeAiMsg('AI 1 初始空存档'),
      makeAiMsg('AI 2 早批待填'),
      makeAiMsg('AI 3 晚楼手动新增 row_id=1'),
    ];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
      reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
    });
    expect((await persistFloor({
      targetMessageIndex: 0,
      afterData: d0,
      operations: [],
      filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b3-nat-0',
    })).saved).toBe(true);
    expect((await persistFloor({
      targetMessageIndex: 2,
      afterData: d2,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '1', cells: ['1', '晚楼手动红药'] }],
      filledSheetKeys: [],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b3-nat-2',
      source: 'manual_crud',
    })).saved).toBe(true);
    h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
    clearLiveReplayCache_ACU();

    let callIdx = 0;
    h.callCustomOpenAI.mockImplementation(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return '<tableEdit><!--\ninsertRow(0, {"0": "早批AI古剑"})\n--></tableEdit>';
      }
      return '<tableEdit><!--\n--></tableEdit>';
    });

    const batchRes = await processUpdates_ACU([1, 2], 'auto_standard', {
      targetSheetKeys: ['sheet_bag'],
      batchSize: 1,
    });
    expect(batchRes.success).toBe(true);
    const cold = await coldReplayStrict();
    const rows = cold?.data?.sheet_bag?.content?.slice(1) || [];
    const names = rows.map((r: any[]) => r[1]);
    expect(names).toContain('早批AI古剑');
    expect(names).toContain('晚楼手动红药');
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r: any[]) => String(r[0]))).size).toBe(2);
  });
});

describe('R3D 多语句裁剪', () => {
  const good = "INSERT INTO sheet_bag (row_id, name, qty) VALUES (2, '手动行', '2')";
  const bad = "INSERT INTO sheet_bag (row_id, absent) VALUES (99, '坏')";
  const ambiguous = bad.replace('absent', 'old_value');
  const other = "INSERT INTO sheet_bag (row_id, name, qty) VALUES (3, '另一行', '3')";
  const initial = [['1', '已有', '1']];
  const manual = ['2', '手动行', '2'];
  async function setup(kind: string, statements: string[]) {
    resetAll('native');
    const bag = makeSheet('sheet_bag', '背包', initial, 0, {
      headers: ['row_id', '名称', '数量'],
      ddl: 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);',
    });
    // 存档给数量声明的旧列名与新模板中名称的物理列名冲突。
    Object.assign(bag.sourceData, { columnAliases: { qty: ['old_value'] } });
    const data = { mate: { type: 'chatSheets', version: 1 }, sheet_bag: bag };
    const tpl = { ...data, sheet_bag: { ...bag, content: [bag.content[0]],
      sourceData: { ...bag.sourceData, ddl: bag.sourceData.ddl.replace('name TEXT', 'old_value TEXT') } } };
    h.state.chat = [makeAiMsg('存档'), makeAiMsg('手动写入与坏 SQL')];
    h.state.tableTemplate = JSON.stringify(tpl);
    setChatSheetGuideDataForIsolationKey_ACU('', structuredClone(tpl), {
      reason: 'init', syncTemplateScope: true, templateSource: structuredClone(tpl),
    });
    expect((await persistFloor({
      targetMessageIndex: 0, afterData: data, operations: [], filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'], rev: 'r3d-base',
    })).saved).toBe(true);
    h.state.currentJsonTableData = structuredClone(data);
    h.state.currentJsonTableData.sheet_bag.content.push(manual);
    const field = kind === 'patch' ? 'patches' : 'operations';
    const operation = kind === 'sql_sheet_batch'
      ? { kind, sheetKey: 'sheet_bag', tableName: 'sheet_bag', statements }
      : { kind: 'sql_batch', statements };
    h.state.chat[1].TavernDB_ACU_IsolatedData = { '': { storageVersion: 2, storageFrame: {
      version: 2, headRevision: 'r3d-mixed', logEntries: [{
        seq: 1, entryId: 'mixed', commitRevision: 'r3d-mixed', createdAt: 20, source: 'manual_crud',
        parentRevision: h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.headRevision,
        targetMessageIndex: 1, aiFloor: 2, filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], [field]: [operation],
      }],
    } } };
    h.callCustomOpenAI.mockResolvedValue('<tableEdit><!--\ninsertRow(0, {"0": "补填", "1": "4"})\n--></tableEdit>');
    h.saveChatToHostStrict.mockClear();
    clearLiveReplayCache_ACU();
    return field;
  }
  for (const [kind, statements, kept] of [
    ['sql_sheet_batch', [good, ambiguous], [good]],
    ['sql_sheet_batch', ['', good, ambiguous, other], ['', good, other]],
    ['sql_sheet_batch', ['', good, bad, other], ['', good, other]],
    ['sql_batch', ['', good, bad, other], ['', good, other]],
    ['sql_batch', [`${good}; ${other}`, bad], [`${good}; ${other}`]],
    ['patch', ['', good, bad, other], ['', good, other]],
  ] as Array<[string, string[], string[]]>) {
    it(`${kind} ${statements.length} 条，${statements.includes(ambiguous) ? '重绑' : '执行'}失败只去坏句`, async () => {
      const field = await setup(kind, statements);
      if (statements.includes(ambiguous)) {
        await expect(coldReplayStrict()).rejects.toMatchObject({ cause: { code: 'SQL_COLUMN_ALIAS_AMBIGUOUS_ACU' } });
      }
      const purged = await buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(h.state.chat, '', [1], ['sheet_bag']);
      expect(purged.get(1)?.[''].storageFrame.logEntries[0]?.[field]?.[0]?.statements).toEqual(kept);
      const { res, dialogs, coldErr, coldData } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toEqual([]);
      expect(res.success, res.error).toBe(true);
      expect(h.saveChatToHostStrict).toHaveBeenCalled();
      expect(coldErr).toBeNull();
      const rows = [...initial, manual];
      if (kept.join(';').includes(other)) rows.push(['3', '另一行', '3']);
      expect(coldData.sheet_bag.content.slice(1)).toEqual([...rows, [String(rows.length + 1), '补填', '4']]);
    });
  }
  it('批次级错误没有语句序号，不删除任何语句，自动填表不得报成功', async () => {
    await setup('sql_sheet_batch', [good, other]);
    const { SqliteEngine } = await import('../../src/data/sqlite/sqlite-engine');
    const original = SqliteEngine.prototype.runBatch;
    const run = vi.spyOn(SqliteEngine.prototype, 'runBatch').mockImplementation(function (this: InstanceType<typeof SqliteEngine>, statements, params) {
      if (statements.some(statement => statement.includes('手动行'))) throw new Error('批次无法提交');
      return original.call(this, statements, params);
    });
    const before = structuredClone(h.state.chat);
    try {
      expect((await buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(h.state.chat, '', [1], ['sheet_bag'])).size).toBe(0);
      // 计划收尾的 refreshData 同样会收到回放错误，沿用生产入口的失败路径。
      await expect(runAutoFillProductionWiring()).rejects.toThrow('批次无法提交');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      const { res, dialogs } = await runCatchUp(['sheet_bag']);
      expect(res.success).toBe(false);
      expect(dialogs).toHaveLength(1);
      expect(h.state.chat).toEqual(before);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    } finally { run.mockRestore(); }
    expect(((await coldReplayStrict())?.data?.sheet_bag as any).content.slice(1)).toEqual([...initial, manual, ['3', '另一行', '3']]);
  });
});

describe('R3C 阻断 4：坏日志裁剪与兼容保留', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`4A 兼容可读的手动 sql_sheet_batch 不得裁掉 (${mode})：手动追平走新存档保留手动行不弹窗；自动填表不得丢行报成功`, async () => {
      const setupMissingTableCompatChat = async () => {
        resetAll(mode, 5);
        const tpl = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_status: makeSheet('sheet_status', '状态', [], 0),
          sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
        };
        // 完整存档仅含 sheet_status，不含 sheet_bag
        const fullWithoutBag = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0),
        };
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [
          makeAiMsg('AI 1 完整存档（无背包表）'),
          makeAiMsg('AI 2 手动写入背包 sql_sheet_batch'),
        ];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
          reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
        });
        expect((await persistFloor({
          targetMessageIndex: 0,
          afterData: fullWithoutBag,
          operations: [],
          filledSheetKeys: ['sheet_status'],
          changedSheetKeys: ['sheet_status'],
          rev: 'b4a-0',
        })).saved).toBe(true);
        // 在消息 1 手工放入依赖 temporary_sheet_anchor 才能读出的手动 sql_sheet_batch
        h.state.chat[1].TavernDB_ACU_IsolatedData = {
          '': {
            storageVersion: 2,
            storageFrame: {
              version: 2,
              headRevision: 'b4a-manual-1',
              logEntries: [{
                seq: 1,
                entryId: 'b4a-manual-entry',
                commitRevision: 'b4a-manual-1',
                parentRevision: h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.headRevision,
                createdAt: 100,
                source: 'manual_crud',
                targetMessageIndex: 1,
                aiFloor: 2,
                filledSheetKeys: [],
                changedSheetKeys: ['sheet_bag'],
                operations: [{
                  kind: 'sql_sheet_batch',
                  sheetKey: 'sheet_bag',
                  tableName: 'sheet_bag',
                  statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (1, '兼容可读手动宝石')"],
                }],
              }],
            },
          },
        };
        clearLiveReplayCache_ACU();
        const compatRead = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
          updateRuntimeState: false,
          backgroundFixation: 'skip',
        });
        expect(compatRead?.data?.sheet_bag?.content?.slice(1).map((r: any[]) => r[1])).toContain('兼容可读手动宝石');
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(compatRead!.data));
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
      };

      // 1) 手动追平：不弹窗、成功、严格冷回放通过且保留「兼容可读手动宝石」与 AI 新增行
      await setupMissingTableCompatChat();
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('追平AI新盾');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "追平AI新盾"})\n--></tableEdit>'
      ));
      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const catchUpNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(catchUpNames).toContain('兼容可读手动宝石');
      expect(catchUpNames).toContain('追平AI新盾');

      // 2) 自动填表：按设计 4.5 不改写历史，能安全写入则保留手动行且冷回放通过，否则停止且不丢行
      await setupMissingTableCompatChat();
      h.prepareAIInput.mockImplementationOnce(async () => ({ messages: [{ role: 'user', content: 'test' }] }));
      // 只让 sheet_bag 处于待填状态（给 sheet_status 打上 AI 2 已填记录，或仅针对目标表响应）
      const ai2Frame = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      ai2Frame.logEntries[0].filledSheetKeys = ['sheet_status'];
      clearLiveReplayCache_ACU();
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('自动AI新盾');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "自动AI新盾"})\n--></tableEdit>'
      ));
      const auto = await runAutoFillProductionWiring();
      if (auto.autoRes.success) {
        expect(auto.coldErr).toBeNull();
        const autoNames = (auto.coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(autoNames).toContain('兼容可读手动宝石');
        expect(autoNames).toContain('自动AI新盾');
      } else {
        // 停止时不得删掉原手动行
        clearLiveReplayCache_ACU();
        const afterCompat = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
          updateRuntimeState: false,
          backgroundFixation: 'skip',
        });
        const afterNames = (afterCompat?.data?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
        expect(afterNames).toContain('兼容可读手动宝石');
      }
    });

    it(`4B-1 旧格式 entry.patches 目标表损坏 (${mode})：只裁目标表坏 patch，保留同条其他表 patch 与可读手动修改`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 1),
      };
      const d1Good = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康'], ['2', '同条状态补丁']], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '可读手动盾']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 完整存档'), makeAiMsg('AI 2 含旧 patches 损坏与可读修改')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b4b1-0',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: d1Good,
        operations: [
          { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '可读手动盾'] },
        ],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'b4b1-1',
        source: 'manual_crud',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d1Good));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      // 模拟加载完成后出现旧格式 patches 记录：含其他表好 patch + 目标表坏 patch
      const frame = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame.logEntries.push({
        seq: 2,
        entryId: 'legacy-patches-entry',
        commitRevision: 'b4b1-legacy-patches',
        parentRevision: frame.headRevision,
        createdAt: 200,
        source: 'auto_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        patches: [
          { kind: 'row_upsert', sheetKey: 'sheet_status', rowId: '2', cells: ['2', '同条状态补丁'] },
          { kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '99', cells: 'BROKEN_PATCH_CELLS' },
        ],
      });
      frame.headRevision = 'b4b1-legacy-patches';
      clearLiveReplayCache_ACU();
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('新AI药水');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "新AI药水"})\n--></tableEdit>'
      ));

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const bagNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      const statusNames = (coldData?.sheet_status?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(bagNames).toContain('铁剑');
      expect(bagNames).toContain('可读手动盾');
      expect(bagNames).toContain('新AI药水');
      expect(statusNames).toContain('同条状态补丁');
    });

    it(`4B-2 多表 sql_batch 部分语句损坏 (${mode})：只去掉目标表坏语句，保留其他表语句及同批目标表可读语句`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 1),
      };
      const d1Good = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康'], ['2', '其他表完好状态']], 0),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '同批可读手动盾']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 完整存档'), makeAiMsg('AI 2 含多表 sql_batch 部分损坏')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b4b2-0',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d1Good));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      // 先在 SQLite 运行时注入预期可读状态（若为 sqlite），模拟加载后坏语句落帧
      const sqlBatchOp = {
        kind: 'sql_batch',
        statements: [
          "INSERT INTO sheet_status (row_id, name) VALUES (2, '其他表完好状态')",
          "INSERT INTO sheet_bag (row_id, name) VALUES (2, '同批可读手动盾')",
          "INSERT INTO sheet_bag (row_id, bad_nonexistent_col) VALUES (99, '坏语句')",
        ],
      };
      // 先写一条完好语句建立内存，再替换成含坏语句的多表 sql_batch
      h.state.chat[1].TavernDB_ACU_IsolatedData = {
        '': {
          storageVersion: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b4b2-1',
            logEntries: [{
              seq: 1,
              entryId: 'b4b2-mixed-sql-batch',
              commitRevision: 'b4b2-1',
              parentRevision: h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.headRevision,
              createdAt: 200,
              source: 'auto_fill',
              targetMessageIndex: 1,
              aiFloor: 2,
              filledSheetKeys: [],
              changedSheetKeys: ['sheet_status', 'sheet_bag'],
              operations: [sqlBatchOp],
            }],
          },
        },
      };
      if (mode === 'sqlite') {
        // 先让 live SQLite 处于「仅包含完好语句」的运行时状态（模拟 2c3 场景）
        const { getActiveStorageProvider } = await import('../../src/service/table/table-storage-strategy');
        const active = getActiveStorageProvider();
        if (active && 'loadFromData' in active) {
          await (active as any).loadFromData(JSON.parse(JSON.stringify(d1Good)));
        }
      }
      clearLiveReplayCache_ACU();
      h.callCustomOpenAI.mockImplementation(async () => (
        mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('新AI长矛');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "新AI长矛"})\n--></tableEdit>'
      ));

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      const bagNames = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      const statusNames = (coldData?.sheet_status?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(statusNames).toContain('其他表完好状态');
      expect(bagNames).toContain('铁剑');
      expect(bagNames).toContain('同批可读手动盾');
      expect(bagNames).toContain('新AI长矛');
    });
  }

  it('4C 超过 64 条坏日志时按目标楼层实际记录数裁剪并结束，且保留可读行', async () => {
    resetAll('native', 5);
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
      sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '手动保留盾']], 0),
    };
    h.state.tableTemplate = JSON.stringify(tpl);
    h.state.chat = [makeAiMsg('AI 1 完整存档'), makeAiMsg('AI 2 含 70 条坏日志')];
    setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
      reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
    });
    expect((await persistFloor({
      targetMessageIndex: 0,
      afterData: d0,
      operations: [],
      filledSheetKeys: ['sheet_bag'],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b4c-0',
    })).saved).toBe(true);
    expect((await persistFloor({
      targetMessageIndex: 1,
      afterData: d1,
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '手动保留盾'] }],
      filledSheetKeys: [],
      changedSheetKeys: ['sheet_bag'],
      rev: 'b4c-1',
      source: 'manual_crud',
    })).saved).toBe(true);
    const frame = h.state.chat[1].TavernDB_ACU_IsolatedData[''].storageFrame;
    for (let i = 0; i < 70; i += 1) {
      frame.logEntries.push({
        seq: 2 + i,
        entryId: `bad-${i}`,
        commitRevision: `b4c-bad-${i}`,
        parentRevision: frame.headRevision,
        createdAt: 200 + i,
        source: 'auto_fill',
        targetMessageIndex: 1,
        aiFloor: 2,
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: String(100 + i), cells: 'BAD' }],
      });
      frame.headRevision = `b4c-bad-${i}`;
    }
    clearLiveReplayCache_ACU();

    const overrides = await buildUnreadableOnlyPurgedIsolatedDataOverrides_ACU(
      h.state.chat,
      '',
      [1],
      ['sheet_bag'],
    );
    expect(overrides.size).toBe(1);
    const candidateChat = h.state.chat.map((m, idx) => (
      overrides.has(idx) ? { ...m, TavernDB_ACU_IsolatedData: overrides.get(idx) } : m
    ));
    const replayed = await loadTableStateFromFramesV2Detailed_ACU(candidateChat, '', {
      updateRuntimeState: false,
      compatibilityMode: 'disabled',
      backgroundFixation: 'skip',
    });
    const names = (replayed?.data?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
    expect(names).toEqual(['铁剑', '手动保留盾']);
  });
});

describe('R3C 阻断 2：存档内容判断、列对齐汇合与手动重填回归', () => {
  it('detectPreBoundaryCheckpointConflicts_ACU & hasBoundaryExistingRowsConflict_ACU：无法可靠对齐的表头变更按已有内容处理', () => {
    // 删列或无别名的未知列名改名 -> 无法可靠对齐，必须按已有内容处理避免覆盖
    const oldSheet = makeSheet('sheet_bag', '背包', [['1', '铁剑', '2']], 0, {
      headers: ['row_id', '名称', '数量'],
      ddl: 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT,\n  qty TEXT\n);',
    });
    const renamedUnknownColSheet = makeSheet('sheet_bag', '背包', [['1', '铁剑', '2']], 0, {
      headers: ['row_id', '名称', '完全未知新列名'],
      ddl: 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY,\n  name TEXT,\n  unknown_col TEXT\n);',
    });
    expect(hasBoundaryExistingRowsConflict_ACU(oldSheet, renamedUnknownColSheet)).toBe(true);
  });

  for (const mode of ['native', 'sqlite'] as const) {
    it(`2.1 存档只有模板种子行 (${mode})：照常补填存档前楼层，写盘冷回放通过`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 1, { batchSize: 1 }),
      };
      const fullWithSeedOnly = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 1, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 存档前待补'),
        makeAiMsg('AI 2 完整存档（背包仅含模板种子行）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullWithSeedOnly,
        operations: [],
        filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_status'],
        rev: 'b2-seed-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullWithSeedOnly));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        if (callIdx === 1) {
          return mode === 'sqlite'
            ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('补填AI法杖');\n--></tableEdit>"
            : '<tableEdit><!--\ninsertRow(1, {"0": "补填AI法杖"})\n--></tableEdit>';
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      // 存档前楼层必须被补填（非跳过），AI 产出的行落盘且冷回放一致
      expect(callIdx).toBeGreaterThanOrEqual(2);
      const names = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names).toContain('补填AI法杖');
      expect(coldData.sheet_bag.content.slice(1)).toEqual([['1', '模板种子剑'], ['2', '补填AI法杖']]);
    });

    it(`2.2 改表加空列 (${mode})：照常补填存档前楼层，汇合后保留新列头/DDL/行数据`, async () => {
      resetAll(mode, 1);
      const oldDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);';
      const newDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT, -- 数量\n  note TEXT -- 备注\n);';
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量', '备注'], ddl: newDdl,
        }),
      };
      const d0Old = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '1']], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量'], ddl: oldDdl,
        }),
      };
      const d2NewColEmpty = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '1', '']], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量', '备注'], ddl: newDdl,
        }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 旧结构已填'),
        makeAiMsg('AI 2 存档前待补'),
        makeAiMsg('AI 3 完整存档（加空列「备注」）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0Old,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b2-addcol-0',
      })).saved).toBe(true);
      // 在消息 2 放一个新结构完整存档（由改表/换模板产生），并降级消息 0 为历史回退基底
      const oldFrame0 = h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
      oldFrame0.logEntries = [{
        seq: 1,
        entryId: 'demoted-0',
        commitRevision: oldFrame0.headRevision,
        createdAt: 10,
        source: 'auto_fill',
        targetMessageIndex: 0,
        aiFloor: 1,
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: JSON.parse(JSON.stringify(d0Old)) }],
      }];
      delete oldFrame0.checkpoint;
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          storageVersion: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b2-addcol-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2NewColEmpty)),
              scheduleSummary: { sheet_status: { lastCompletedAiFloor: 3 }, sheet_bag: { lastCompletedAiFloor: 1 } },
              event: { filledSheetKeys: ['sheet_status'], changedSheetKeys: [] },
            },
            logEntries: [],
          },
        },
      };
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2NewColEmpty));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        if (callIdx === 1) {
          return mode === 'sqlite'
            ? "<tableEdit><!--\nINSERT INTO sheet_bag (name, qty) VALUES ('存档前AI盾', '2');\n--></tableEdit>"
            : '<tableEdit><!--\ninsertRow(1, {"0": "存档前AI盾", "1": "2"})\n--></tableEdit>';
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      // 存档前 AI 2 必须被补填（未误跳过）
      expect(callIdx).toBeGreaterThanOrEqual(2);
      // 汇合后必须保留新列头「备注」，不得盖回 3 列旧结构
      expect(coldData?.sheet_bag?.content?.[0]).toEqual(['row_id', '名称', '数量', '备注']);
      const rows = coldData?.sheet_bag?.content?.slice(1) || [];
      expect(rows).toEqual(expect.arrayContaining([
        ['1', '铁剑', '1', ''],
        expect.arrayContaining(['存档前AI盾', '2', mode === 'sqlite' ? null : '']),
      ]));
      expect(rows.every((r: any[]) => r.length === 4)).toBe(true);
    });

    it(`2.3 改表加有值的列 (${mode})：识别为已有新内容，跳过存档前楼层并保留该列值`, async () => {
      resetAll(mode, 1);
      const oldDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);';
      const newDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT, -- 数量\n  note TEXT -- 备注\n);';
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量', '备注'], ddl: newDdl,
        }),
      };
      const d0Old = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '1']], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量'], ddl: oldDdl,
        }),
      };
      const d2NewColFilled = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '1', '祖传神器']], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量', '备注'], ddl: newDdl,
        }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 旧结构已填'),
        makeAiMsg('AI 2 存档前待补'),
        makeAiMsg('AI 3 完整存档（加列并填写备注）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0Old,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b2-addcolval-0',
      })).saved).toBe(true);
      const oldFrame0 = h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
      oldFrame0.logEntries = [{
        seq: 1,
        entryId: 'demoted-0',
        commitRevision: oldFrame0.headRevision,
        createdAt: 10,
        source: 'auto_fill',
        targetMessageIndex: 0,
        aiFloor: 1,
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: JSON.parse(JSON.stringify(d0Old)) }],
      }];
      delete oldFrame0.checkpoint;
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          storageVersion: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b2-addcolval-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2NewColFilled)),
              scheduleSummary: { sheet_status: { lastCompletedAiFloor: 3 }, sheet_bag: { lastCompletedAiFloor: 1 } },
              event: { filledSheetKeys: ['sheet_status'], changedSheetKeys: [] },
            },
            logEntries: [],
          },
        },
      };
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2NewColFilled));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        return mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name, qty, note) VALUES ('存档后AI披风', '1', '新装备');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "存档后AI披风", "1": "1", "2": "新装备"})\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      // 跳过存档前 AI 2，只调 1 次 AI（针对 AI 3）
      expect(callIdx).toBe(1);
      expect(coldData?.sheet_bag?.content?.[0]).toEqual(['row_id', '名称', '数量', '备注']);
      const rows = coldData?.sheet_bag?.content?.slice(1) || [];
      expect(rows).toEqual(expect.arrayContaining([
        ['1', '铁剑', '1', '祖传神器'],
        expect.arrayContaining(['存档后AI披风', '1', '新装备']),
      ]));
    });

    it(`2.4 改表只调换列顺序 (${mode})：照常补填存档前楼层，汇合后保留新列序且行数据列对齐正确`, async () => {
      resetAll(mode, 1);
      const oldDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);';
      const reorderedDdl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  qty TEXT, -- 数量\n  name TEXT -- 名称\n);';
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, {
          batchSize: 1, headers: ['row_id', '数量', '名称'], ddl: reorderedDdl,
        }),
      };
      const d0Old = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑', '5']], 1, {
          batchSize: 1, headers: ['row_id', '名称', '数量'], ddl: oldDdl,
        }),
      };
      const d2Reordered = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '5', '铁剑']], 1, {
          batchSize: 1, headers: ['row_id', '数量', '名称'], ddl: reorderedDdl,
        }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 旧列序已填'),
        makeAiMsg('AI 2 存档前待补'),
        makeAiMsg('AI 3 完整存档（调换「数量」「名称」列序）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0Old,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b2-reorder-0',
      })).saved).toBe(true);
      const oldFrame0 = h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
      oldFrame0.logEntries = [{
        seq: 1,
        entryId: 'demoted-0',
        commitRevision: oldFrame0.headRevision,
        createdAt: 10,
        source: 'auto_fill',
        targetMessageIndex: 0,
        aiFloor: 1,
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: JSON.parse(JSON.stringify(d0Old)) }],
      }];
      delete oldFrame0.checkpoint;
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          storageVersion: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b2-reorder-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2Reordered)),
              scheduleSummary: { sheet_status: { lastCompletedAiFloor: 3 }, sheet_bag: { lastCompletedAiFloor: 1 } },
              event: { filledSheetKeys: ['sheet_status'], changedSheetKeys: [] },
            },
            logEntries: [],
          },
        },
      };
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2Reordered));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        if (callIdx === 1) {
          // native 指令用提示中的实际列序寻址，而非假设始终使用旧表头。
          const headers = (h.prepareAIInput.mock.calls[0] as any[])[3].tableData.sheet_bag.content[0].slice(1);
          const values = { [headers.indexOf('名称')]: '回蓝药', [headers.indexOf('数量')]: '9' };
          return mode === 'sqlite'
            ? "<tableEdit><!--\nINSERT INTO sheet_bag (name, qty) VALUES ('回蓝药', '9');\n--></tableEdit>"
            : `<tableEdit><!--\ninsertRow(1, ${JSON.stringify(values)})\n--></tableEdit>`;
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      expect(callIdx).toBeGreaterThanOrEqual(2);
      // 汇合后必须保留新列序 ['row_id', '数量', '名称']，且「回蓝药」的列值已正确重排为 ['9', '回蓝药']
      expect(coldData?.sheet_bag?.content?.[0]).toEqual(['row_id', '数量', '名称']);
      const rows = coldData?.sheet_bag?.content?.slice(1) || [];
      expect(rows).toEqual(expect.arrayContaining([
        ['1', '5', '铁剑'],
        [expect.any(String), '9', '回蓝药'],
      ]));
    });

    it(`2.5 改动种子行 (${mode})：识别为已有内容，跳过存档前楼层并保留改动后的种子行`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 1, { batchSize: 1 }),
      };
      const fullModifiedSeed = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '魔改种子剑']], 1, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 存档前'),
        makeAiMsg('AI 2 完整存档（用户改过种子行）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullModifiedSeed,
        operations: [],
        filledSheetKeys: ['sheet_status'],
        changedSheetKeys: ['sheet_status'],
        rev: 'b2-modseed-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullModifiedSeed));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        return mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('存档后新弓');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "存档后新弓"})\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      // 跳过 AI 1，仅填 AI 2（1 次 AI 调用）
      expect(callIdx).toBe(1);
      const names = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names).toContain('魔改种子剑');
      expect(names).toContain('存档后新弓');
    });

    it(`2.6 删除种子行 (${mode})：存档前已持久化种子行、存档中删掉后识别为已有内容，不复活已删种子行`, async () => {
      resetAll(mode, 1);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 1, { batchSize: 1 }),
      };
      const d0WithSeed = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '模板种子剑']], 1, { batchSize: 1 }),
      };
      const d2DeletedSeed = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_status: makeSheet('sheet_status', '状态', [['1', '健康']], 0, { batchSize: 1 }),
        sheet_bag: makeSheet('sheet_bag', '背包', [], 1, { batchSize: 1 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [
        makeAiMsg('AI 1 持久化含种子行'),
        makeAiMsg('AI 2 存档前待补'),
        makeAiMsg('AI 3 完整存档（用户删掉了种子行）'),
      ];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0WithSeed,
        operations: [],
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        rev: 'b2-delseed-0',
      })).saved).toBe(true);
      const oldFrame0 = h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame;
      oldFrame0.logEntries = [{
        seq: 1,
        entryId: 'demoted-0',
        commitRevision: oldFrame0.headRevision,
        createdAt: 10,
        source: 'auto_fill',
        targetMessageIndex: 0,
        aiFloor: 1,
        filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: JSON.parse(JSON.stringify(d0WithSeed)) }],
      }];
      delete oldFrame0.checkpoint;
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          storageVersion: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b2-delseed-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2DeletedSeed)),
              scheduleSummary: { sheet_status: { lastCompletedAiFloor: 3 }, sheet_bag: { lastCompletedAiFloor: 1 } },
              event: { filledSheetKeys: ['sheet_status'], changedSheetKeys: [] },
            },
            logEntries: [],
          },
        },
      };
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2DeletedSeed));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }

      let callIdx = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        callIdx += 1;
        return mode === 'sqlite'
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('存档后短刀');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(1, {"0": "存档后短刀"})\n--></tableEdit>';
      });

      const { res, dialogs, coldData, coldErr } = await runCatchUp(['sheet_bag']);
      expect(dialogs).toHaveLength(0);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      expect(callIdx).toBe(1);
      const names = (coldData?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names).not.toContain('模板种子剑');
      expect(names).toContain('存档后短刀');
    });

    it(`回归：手动重填结果不变 (${mode})：重新填写所选表并写盘冷回放一致`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
      };
      const d0 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '旧铁剑']], 0),
      };
      const d1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '旧铁剑'], ['2', '手动旧盾']], 0),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), {
        reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)),
      });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_bag'],
        changedSheetKeys: ['sheet_bag'],
        rev: 'refill-0',
      })).saved).toBe(true);
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: d1,
        operations: mode === 'sqlite'
          ? [{ kind: 'sql_sheet_batch', sheetKey: 'sheet_bag', tableName: 'sheet_bag', statements: ["INSERT INTO sheet_bag (row_id, name) VALUES (2, '手动旧盾')"] }]
          : [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '手动旧盾'] }],
        filledSheetKeys: [],
        changedSheetKeys: ['sheet_bag'],
        rev: 'refill-1',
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
          ? "<tableEdit><!--\nINSERT INTO sheet_bag (name) VALUES ('重填新剑');\n--></tableEdit>"
          : '<tableEdit><!--\ninsertRow(0, {"0": "重填新剑"})\n--></tableEdit>'
      ));

      const refillRes = await orchestrateManualUpdate_ACU(
        ['sheet_bag'],
        (indices, updateMode, opts) => processUpdates_ACU(indices, updateMode, opts),
        async () => { await refreshMergedDataAndNotify_ACU(); },
        { clearBeforeUpdate: true },
      );
      expect(refillRes.success).toBe(true);
      const cold = await coldReplayStrict();
      const names = (cold?.data?.sheet_bag?.content?.slice(1) || []).map((r: any[]) => r[1]);
      expect(names).toEqual(['重填新剑']);
    });
  }
});
