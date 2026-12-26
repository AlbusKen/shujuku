/**
 * R3: 追平与自动填表跨过完整存档时丢行回归与修复验证
 *
 * 覆盖四类核心场景（native 与 sqlite 双模式，均跑写盘与冷回放）：
 * 1. 形态 A：单个完整存档（含既有行冲突保护 + 空表无冲突跨存档成功）
 * 2. 形态 B：两个完整存档，未在存档前填写的 sheet_ally 保持不变，sheet_bag 正确跨存档写入
 * 3. 自动填表：真实入口（buildAutoUpdatePlan_ACU + executeAutoUpdatePlan_ACU）与 executeAutoFillStagingGroups_ACU
 * 4. 建档后追平：单组 batchSize=1 与两组并发（保留已建存档与备份并明确报错，单选无冲突表可成功追平）
 * 5. 补充覆盖：三张表进度各不相同、批次大小 1 与 >1、切换聊天与保存失败完整回滚。
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = {
    chatKey: 'r3-test-chat',
    hostChatId: 'r3-test-chat',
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
  let nextInsertId = 50;
  const callCustomOpenAI = vi.fn(async () => {
    const id = nextInsertId++;
    if (state.storageMode === 'sqlite') {
      return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '药水${id}');\n--></tableEdit>`;
    }
    return `<tableEdit><!--\ninsertRow(0, {"0": "药水${id}"})\n--></tableEdit>`;
  });
  const resetInsertId = () => { nextInsertId = 50; };
  return { state, saveChatToHostStrict, callCustomOpenAI, resetInsertId };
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
    prepareAIInput_ACU: vi.fn(async () => ({ messages: [{ role: 'user', content: 'test' }] })),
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
  executeAutoFillStagingGroups_ACU,
  orchestrateManualCatchUp_ACU,
  processGroupedRuntimeChunk_ACU,
  processUpdates_ACU,
} from '../../src/service/table/update-orchestrator';
import {
  buildAutoUpdatePlan_ACU,
  executeAutoUpdatePlan_ACU,
} from '../../src/service/table/update-scheduler';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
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
  h.resetInsertId();
  h.state.chatKey = `r3-${mode}-${Math.random().toString(36).slice(2, 6)}`;
  h.state.hostChatId = h.state.chatKey;
  h.state.isolationKey = '';
  h.state.storageMode = mode;
  h.state.settings.storageMode = mode;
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
  h.callCustomOpenAI.mockReset();
  h.callCustomOpenAI.mockImplementation(async () => {
    const id = 50 + h.callCustomOpenAI.mock.calls.length;
    if (h.state.storageMode === 'sqlite') {
      return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '药水${id}');\n--></tableEdit>`;
    }
    return `<tableEdit><!--\ninsertRow(0, {"0": "药水${id}"})\n--></tableEdit>`;
  });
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

function buildScenario4Chat(mode: 'native' | 'sqlite', concurrentGroups: boolean) {
  resetAll(mode, 1);
  const bagExtra = concurrentGroups ? { groupId: 0, batchSize: 1 } : { batchSize: 1 };
  const allyExtra = concurrentGroups ? { groupId: 1, batchSize: 1 } : { batchSize: 1 };
  const tpl = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [], 0, bagExtra),
    sheet_ally: makeSheet('sheet_ally', '同伴', [], 1, allyExtra),
  };
  const d1 = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, bagExtra),
    sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1, allyExtra),
  };
  const d3 = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '坏日志盾']], 0, bagExtra),
    sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 1, allyExtra),
  };
  const d4 = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑'], ['2', '坏日志盾']], 0, bagExtra),
    sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1, allyExtra),
  };
  const runtimeVisible = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, bagExtra),
    sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1, allyExtra),
  };
  return { tpl, d1, d3, d4, runtimeVisible };
}

describe('R3: 跨完整存档暂存结算丢行回归与修复', () => {
  for (const mode of ['native', 'sqlite'] as const) {
    it(`形态 A-冲突保护 (${mode})：AI 2 完整存档中 sheet_bag 已有「铁剑」、sheet_ally 有「莉莉」「凯尔」，不静默覆盖既有行并保留原数据`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 唯一完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'a-conflict-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullAtIdx1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_ally']);
      expect(res.success).toBe(false);
      expect((res as any).diagnosticCode).toBe('boundary_existing_rows_conflict');
      expect(res.error).toContain('sheet_bag');
      expect(coldErr).toBeNull();
      expect(coldData?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
      expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
    });

    it(`形态 A-无冲突跨存档 (${mode})：AI 2 完整存档中 sheet_bag 为空、sheet_ally 有「莉莉」「凯尔」且已填，追平成功且 sheet_ally 不丢行`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const fullAtIdx1 = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 唯一完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullAtIdx1,
        operations: [],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'a-clean-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullAtIdx1));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_ally']);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
      expect(coldData?.sheet_bag?.content?.slice(1).map((r: any[]) => r[1])).toEqual(['药水51', '药水52', '药水53']);
      const allyHistory = resolveTableHistoryStateFromChat_ACU(h.state.chat, {
        sheetKey: 'sheet_ally',
        isSummaryTable: false,
        isolationKey: '',
        settings: h.state.settings,
      });
      expect(allyHistory.lastCompletedAiFloor).toBe(3);
    });

    it(`形态 B (${mode})：两个完整存档，sheet_ally 保持「莉莉」「凯尔」与进度不变，sheet_bag 正确跨存档写入`, async () => {
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const d0 = {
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
      h.state.chat = [makeAiMsg('AI 1 完整存档1'), makeAiMsg('AI 2 未填'), makeAiMsg('AI 3 完整存档2'), makeAiMsg('AI 4 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 0,
        afterData: d0,
        operations: [],
        filledSheetKeys: ['sheet_bag', 'sheet_ally'],
        changedSheetKeys: ['sheet_bag', 'sheet_ally'],
        rev: 'b-0',
      })).saved).toBe(true);
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'b-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2)),
              event: { filledSheetKeys: ['sheet_ally'], changedSheetKeys: ['sheet_ally'] },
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
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockClear();

      const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_ally']);
      expect(res.success).toBe(true);
      expect(coldErr).toBeNull();
      expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
      expect(coldData?.sheet_bag?.content?.slice(1).map((r: any[]) => r[1])).toEqual(['铁剑', '药水51', '药水52', '药水53']);
      const allyHistory = resolveTableHistoryStateFromChat_ACU(h.state.chat, {
        sheetKey: 'sheet_ally',
        isSummaryTable: false,
        isolationKey: '',
        settings: h.state.settings,
      });
      expect(allyHistory.lastCompletedAiFloor).toBe(4);
    });

    it(`自动填表 (${mode})：真实入口冲突保护不丢行 + 无冲突直调混合组不覆盖非暂存表`, async () => {
      // 1) 真实入口：存档已有未见行时不得静默清空并报成功
      resetAll(mode, 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1, { groupId: 1 }),
        sheet_quest: makeSheet('sheet_quest', '任务', [], 2, { groupId: 2 }),
      };
      const fullWithRows = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { groupId: 0 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1, { groupId: 1 }),
        sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线任务']], 2, { groupId: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullWithRows,
        operations: [],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'auto-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullWithRows));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.callCustomOpenAI.mockImplementation(async () => '<tableEdit><!--\n--></tableEdit>');
      const plan = buildAutoUpdatePlan_ACU(h.state.chat, h.state.currentJsonTableData!, h.state.settings, '');
      const autoRes = await executeAutoUpdatePlan_ACU(plan, h.state.settings, vi.fn(), {
        processUpdates: (indices, updateMode, opts) => processUpdates_ACU(indices, updateMode, opts),
        processGroupedUpdates: (groups, updateMode, opts) => processGroupedRuntimeChunk_ACU(groups, updateMode, opts),
        processStagingGroupedUpdates: (groups, updateMode, opts) => executeAutoFillStagingGroups_ACU(groups, updateMode, {
          ...opts,
          boundary: plan.boundary,
        }),
        refreshData: async () => refreshMergedDataAndNotify_ACU() as any,
        loadAllChatMessages: async () => undefined,
        purgeOldLayerData: async () => undefined,
      });
      const coldConflict = await coldReplayStrict();
      expect(autoRes.success).toBe(false);
      expect(coldConflict?.data?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
      expect(coldConflict?.data?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
      expect(coldConflict?.data?.sheet_quest?.content?.slice(1)).toEqual([['1', '主线任务']]);

      // 2) 直调 executeAutoFillStagingGroups_ACU 混合组（sheet_bag 跨存档无冲突，sheet_ally 仅边界后）：sheet_ally 不得被清空
      resetAll(mode, 5);
      const fullEmptyBag = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { groupId: 0 }),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1, { groupId: 1 }),
        sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线任务']], 2, { groupId: 2 }),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullEmptyBag,
        operations: [],
        filledSheetKeys: ['sheet_ally', 'sheet_quest'],
        changedSheetKeys: ['sheet_ally', 'sheet_quest'],
        rev: 'auto-mix-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullEmptyBag));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      let directAiCall = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        directAiCall += 1;
        if (directAiCall <= 2) {
          const id = 70 + directAiCall;
          if (mode === 'sqlite') {
            return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '自动药水${id}');\n--></tableEdit>`;
          }
          return `<tableEdit><!--\ninsertRow(0, {"0": "自动药水${id}"})\n--></tableEdit>`;
        }
        return '<tableEdit><!--\n--></tableEdit>';
      });
      const directRes = await executeAutoFillStagingGroups_ACU([
        { key: 'g0', groupId: 0, indices: [0, 1, 2], batchSize: 5, sheetKeys: ['sheet_bag'], requestOptions: null },
        { key: 'g1', groupId: 1, indices: [2], batchSize: 5, sheetKeys: ['sheet_ally'], requestOptions: null },
      ], 'auto_independent', {
        boundary: { fullCheckpointIndices: [1], requiresBoundaryStaging: true },
      });
      const coldDirect = await coldReplayStrict();
      expect(directRes.success).toBe(true);
      expect(coldDirect?.data?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
      expect(coldDirect?.data?.sheet_quest?.content?.slice(1)).toEqual([['1', '主线任务']]);
      expect(coldDirect?.data?.sheet_bag?.content?.slice(1).length).toBeGreaterThanOrEqual(1);

      // 3) 真实入口无冲突跨存档：sheet_bag 在存档处为空，sheet_ally 已有「莉莉」「凯尔」并已填，自动填表成功且不丢行
      resetAll(mode, 5);
      h.state.tableTemplate = JSON.stringify(tpl);
      h.state.chat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullEmptyBag,
        operations: [],
        filledSheetKeys: ['sheet_ally', 'sheet_quest'],
        changedSheetKeys: ['sheet_ally', 'sheet_quest'],
        rev: 'auto-clean-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullEmptyBag));
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      let realCleanCall = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        realCleanCall += 1;
        // 前两次为普通组 sheet_ally / sheet_quest（AI 3），返回空编辑；后续为 staging 组 sheet_bag，插入行
        if (realCleanCall <= 2) return '<tableEdit><!--\n--></tableEdit>';
        const id = 80 + realCleanCall;
        if (mode === 'sqlite') {
          return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '真实自动药水${id}');\n--></tableEdit>`;
        }
        return `<tableEdit><!--\ninsertRow(0, {"0": "真实自动药水${id}"})\n--></tableEdit>`;
      });
      const cleanPlan = buildAutoUpdatePlan_ACU(h.state.chat, h.state.currentJsonTableData!, h.state.settings, '');
      const cleanAutoRes = await executeAutoUpdatePlan_ACU(cleanPlan, h.state.settings, vi.fn(), {
        processUpdates: (indices, updateMode, opts) => processUpdates_ACU(indices, updateMode, opts),
        processGroupedUpdates: (groups, updateMode, opts) => processGroupedRuntimeChunk_ACU(groups, updateMode, opts),
        processStagingGroupedUpdates: (groups, updateMode, opts) => executeAutoFillStagingGroups_ACU(groups, updateMode, {
          ...opts,
          boundary: cleanPlan.boundary,
        }),
        refreshData: async () => refreshMergedDataAndNotify_ACU() as any,
        loadAllChatMessages: async () => undefined,
        purgeOldLayerData: async () => undefined,
      });
      const coldCleanAuto = await coldReplayStrict();
      expect(cleanAutoRes.success).toBe(true);
      expect(coldCleanAuto?.data?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
      expect(coldCleanAuto?.data?.sheet_quest?.content?.slice(1)).toEqual([['1', '主线任务']]);
      expect(coldCleanAuto?.data?.sheet_bag?.content?.slice(1).length).toBeGreaterThanOrEqual(1);
    });

    it(`建档后追平-单组与两组并发 (${mode})：选“使用最后可用内容”后保留新存档与「凯尔」并明确报错，单选无冲突表可继续成功追平`, async () => {
      for (const concurrentGroups of [false, true]) {
        const { tpl, d1, d3, d4, runtimeVisible } = buildScenario4Chat(mode, concurrentGroups);
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [makeAiMsg('AI 1 初始'), makeAiMsg('AI 2 未填'), makeAiMsg('AI 3 坏日志'), makeAiMsg('AI 4 手动凯尔'), makeAiMsg('AI 5 未填')];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
        expect((await persistFloor({ targetMessageIndex: 0, afterData: d1, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_ally'], changedSheetKeys: ['sheet_bag', 'sheet_ally'], rev: 's4-1' })).saved).toBe(true);
        expect((await persistFloor({ targetMessageIndex: 2, afterData: d3, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_bag', rowId: '2', cells: ['2', '坏日志盾'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_bag'], rev: 's4-3', source: 'manual_crud' })).saved).toBe(true);
        expect((await persistFloor({ targetMessageIndex: 3, afterData: d4, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_ally', rowId: '2', cells: ['2', '凯尔'] }], filledSheetKeys: [], changedSheetKeys: ['sheet_ally'], rev: 's4-4', source: 'manual_crud' })).saved).toBe(true);
        h.state.chat[2].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells = 'BAD';
        clearLiveReplayCache_ACU();
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(runtimeVisible));
        clearLiveReplayCache_ACU();
        h.saveChatToHostStrict.mockClear();
        h.callCustomOpenAI.mockClear();
        h.callCustomOpenAI.mockImplementation(async () => '<tableEdit><!--\n--></tableEdit>');

        // 1) 追平两张表：完成建档与备份，但因 sheet_ally 新存档含「凯尔」与存档前基底冲突，在边界汇合写入前明确报错，不覆盖「凯尔」
        const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_ally'], 'use_last_usable');
        expect(res.success).toBe(false);
        expect((res as any).diagnosticCode).toBe('boundary_existing_rows_conflict');
        expect(res.error).toContain('已以当前表格建立新存档并留有备份');
        expect(res.error).toContain('sheet_ally');
        expect(coldErr).toBeNull();
        expect(coldData?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
        expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
        expect(h.state.chat.some(m => Boolean(m?.TavernDB_ACU_IsolatedData?.['']?.recoveryBackup))).toBe(true);

        // 2) 建档后单选无冲突表 sheet_bag 追平：成功跨过新存档写入 AI 2..5，同时 sheet_ally 仍完整保留「莉莉」「凯尔」
        h.callCustomOpenAI.mockImplementation(async () => {
          const id = 90 + h.callCustomOpenAI.mock.calls.length;
          if (mode === 'sqlite') {
            return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '补填药水${id}');\n--></tableEdit>`;
          }
          return `<tableEdit><!--\ninsertRow(0, {"0": "补填药水${id}"})\n--></tableEdit>`;
        });
        const followUp = await runCatchUp(['sheet_bag'], null);
        expect(followUp.res.success).toBe(true);
        expect(followUp.coldErr).toBeNull();
        expect(followUp.coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
        expect(followUp.coldData?.sheet_bag?.content?.slice(1).map((r: any[]) => r[1])).toContain('铁剑');
        expect(followUp.coldData?.sheet_bag?.content?.slice(1).length).toBeGreaterThan(1);
      }
    });

    it(`三张表进度各不相同 + 批次大小 1 与 >1 (${mode})：多波跨存档暂存只写当批目标表，不覆盖其他表`, async () => {
      for (const batchSize of [1, 3]) {
        resetAll(mode, batchSize);
        const tpl = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [], 0, { batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [], 1, { batchSize }),
          sheet_ally: makeSheet('sheet_ally', '同伴', [], 2, { batchSize }),
        };
        const d0 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线1']], 1, { batchSize }),
          sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 2, { batchSize }),
        };
        const d1 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线1'], ['2', '支线2']], 1, { batchSize }),
          sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉']], 2, { batchSize }),
        };
        const d3 = {
          mate: { type: 'chatSheets', version: 1 },
          sheet_bag: makeSheet('sheet_bag', '背包', [['1', '铁剑']], 0, { batchSize }),
          sheet_quest: makeSheet('sheet_quest', '任务', [['1', '主线1'], ['2', '支线2']], 1, { batchSize }),
          sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 2, { batchSize }),
        };
        h.state.tableTemplate = JSON.stringify(tpl);
        h.state.chat = [makeAiMsg('AI 1'), makeAiMsg('AI 2'), makeAiMsg('AI 3'), makeAiMsg('AI 4 完整存档'), makeAiMsg('AI 5')];
        setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
        // AI 1: 三表初始已填（进度 1）
        expect((await persistFloor({ targetMessageIndex: 0, afterData: d0, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_quest', 'sheet_ally'], changedSheetKeys: ['sheet_bag', 'sheet_quest', 'sheet_ally'], rev: '3t-0' })).saved).toBe(true);
        // AI 2: 仅 sheet_quest 填写（进度 2，新增 支线2）
        expect((await persistFloor({ targetMessageIndex: 1, afterData: d1, operations: [{ kind: 'row_upsert', sheetKey: 'sheet_quest', rowId: '2', cells: ['2', '支线2'] }], filledSheetKeys: ['sheet_quest'], changedSheetKeys: ['sheet_quest'], rev: '3t-1' })).saved).toBe(true);
        // AI 4 (index 3): 第二个完整存档，仅 sheet_ally 标记已填（进度 4，新增 凯尔）
        h.state.chat[3].TavernDB_ACU_IsolatedData = {
          '': {
            _acu_storage_version: 2,
            storageFrame: {
              version: 2,
              headRevision: '3t-3',
              checkpoint: {
                kind: 'full',
                createdAt: 40,
                reason: 'manual',
                data: JSON.parse(JSON.stringify(d3)),
                event: { filledSheetKeys: ['sheet_ally'], changedSheetKeys: ['sheet_ally'] },
              },
              logEntries: [],
            },
          },
        };
        h.state.currentJsonTableData = JSON.parse(JSON.stringify(d3));
        clearLiveReplayCache_ACU();
        if (mode === 'sqlite') {
          await initStorageProvider();
          await reloadStorageProvider();
        }
        h.callCustomOpenAI.mockImplementation(async () => {
          const id = 60 + h.callCustomOpenAI.mock.calls.length;
          if (mode === 'sqlite') {
            return `<tableEdit><!--\nINSERT INTO sheet_bag (row_id, name) VALUES (${id}, '补填物${id}');\n--></tableEdit>`;
          }
          return `<tableEdit><!--\ninsertRow(0, {"0": "补填物${id}"})\n--></tableEdit>`;
        });

        const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_quest', 'sheet_ally']);
        expect(res.success).toBe(true);
        expect(coldErr).toBeNull();
        // sheet_ally 未在存档前填写，保持 莉莉 + 凯尔
        expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
        // sheet_quest 在 Wave 0 未填写（Wave 1 才开始），其 AI 2 的 支线2 绝不能被 Wave 0 从 AI 1 覆盖掉
        expect(coldData?.sheet_quest?.content?.slice(1)).toEqual([['1', '主线1'], ['2', '支线2']]);
        // sheet_bag 保留 铁剑 并写入跨存档补填结果
        expect(coldData?.sheet_bag?.content?.slice(1).map((r: any[]) => r[1])).toContain('铁剑');
        expect(coldData?.sheet_bag?.content?.slice(1).length).toBeGreaterThan(1);
      }
    });
  }

  it('切换聊天与保存失败时完整回滚，不写入新聊天且原聊天保持不变', async () => {
    // 1) 保存失败完整回滚（native，形态 B 场景在边界汇合严格保存时抛错）
    {
      resetAll('native', 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const d0 = {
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
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      // AI 1 降级数据 + AI 2 无帧 + AI 3 唯一完整存档（sheet_bag 滞后）
      expect((await persistFloor({ targetMessageIndex: 0, afterData: d0, operations: [], filledSheetKeys: ['sheet_bag', 'sheet_ally'], changedSheetKeys: ['sheet_bag', 'sheet_ally'], rev: 'rb-0' })).saved).toBe(true);
      // 手动将 AI 1 改为 sheet_rebase，AI 3 设为唯一 full checkpoint（不触发前置多根修复，直接测边界汇合保存失败）
      h.state.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame = {
        version: 2,
        headRevision: 'rb-0-deg',
        logEntries: [],
        sheetTimelineEvents: [
          {
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 10,
              reason: 'manual',
              sheetKey: 'sheet_bag',
              data: JSON.parse(JSON.stringify(d0.sheet_bag)),
              event: { filledSheetKeys: ['sheet_bag'], changedSheetKeys: ['sheet_bag'] },
              timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
          {
            ordinal: 1,
            checkpoint: {
              kind: 'sheet_full',
              createdAt: 10,
              reason: 'manual',
              sheetKey: 'sheet_ally',
              data: JSON.parse(JSON.stringify(d0.sheet_ally)),
              event: { filledSheetKeys: ['sheet_ally'], changedSheetKeys: ['sheet_ally'] },
              timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 0, afterSeq: 0 },
            },
          },
        ],
      };
      h.state.chat[2].TavernDB_ACU_IsolatedData = {
        '': {
          _acu_storage_version: 2,
          storageFrame: {
            version: 2,
            headRevision: 'rb-2',
            checkpoint: {
              kind: 'full',
              createdAt: 20,
              reason: 'manual',
              data: JSON.parse(JSON.stringify(d2)),
              event: { filledSheetKeys: ['sheet_ally'], changedSheetKeys: ['sheet_ally'] },
            },
            logEntries: [],
          },
        },
      };
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(d2));
      clearLiveReplayCache_ACU();
      const chatBefore = JSON.stringify(h.state.chat);
      h.saveChatToHostStrict.mockRejectedValue(new Error('模拟磁盘保存失败'));

      const { res, coldData, coldErr } = await runCatchUp(['sheet_bag', 'sheet_ally']);
      expect(res.success).toBe(false);
      expect(JSON.stringify(h.state.chat)).toBe(chatBefore);
      expect(coldErr).toBeNull();
      expect(coldData?.sheet_bag?.content?.slice(1)).toEqual([['1', '铁剑']]);
      expect(coldData?.sheet_ally?.content?.slice(1)).toEqual([['1', '莉莉'], ['2', '凯尔']]);
    }

    // 2) AI 调用期间切换聊天：不写入新聊天，原聊天不落盘脏数据
    {
      resetAll('native', 5);
      const tpl = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [], 1),
      };
      const fullEmptyBag = {
        mate: { type: 'chatSheets', version: 1 },
        sheet_bag: makeSheet('sheet_bag', '背包', [], 0),
        sheet_ally: makeSheet('sheet_ally', '同伴', [['1', '莉莉'], ['2', '凯尔']], 1),
      };
      h.state.tableTemplate = JSON.stringify(tpl);
      const origChat = [makeAiMsg('AI 1 无帧'), makeAiMsg('AI 2 完整存档'), makeAiMsg('AI 3 新回复')];
      h.state.chat = origChat;
      setChatSheetGuideDataForIsolationKey_ACU('', JSON.parse(JSON.stringify(tpl)), { reason: 'init', syncTemplateScope: true, templateSource: JSON.parse(JSON.stringify(tpl)) });
      expect((await persistFloor({
        targetMessageIndex: 1,
        afterData: fullEmptyBag,
        operations: [],
        filledSheetKeys: ['sheet_ally'],
        changedSheetKeys: ['sheet_ally'],
        rev: 'sw-1',
      })).saved).toBe(true);
      h.state.currentJsonTableData = JSON.parse(JSON.stringify(fullEmptyBag));
      clearLiveReplayCache_ACU();
      const origChatBefore = JSON.stringify(origChat);
      const otherChat = [makeAiMsg('新聊天 AI 1')];
      const otherChatBefore = JSON.stringify(otherChat);
      h.saveChatToHostStrict.mockClear();
      h.callCustomOpenAI.mockImplementationOnce(async () => {
        // AI 响应期间模拟用户切换到了另一场聊天
        h.state.chatKey = 'switched-other-chat';
        h.state.hostChatId = 'switched-other-chat';
        h.state.chat = otherChat;
        return '<tableEdit><!--\ninsertRow(0, {"0": "切聊后药水"})\n--></tableEdit>';
      });

      const res = await orchestrateManualCatchUp_ACU(
        ['sheet_bag', 'sheet_ally'],
        () => refreshMergedDataAndNotify_ACU() as any,
      );
      expect(res.success).toBe(false);
      expect(JSON.stringify(otherChat)).toBe(otherChatBefore);
      expect(JSON.stringify(origChat)).toBe(origChatBefore);
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    }
  });
});
