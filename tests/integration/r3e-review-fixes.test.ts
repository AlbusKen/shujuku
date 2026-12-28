/**
 * R3E 跨完整存档：真实提示词、暂存、写盘、冷回放，仅替代宿主和 AI 接口。
 *
 * @vitest-environment jsdom
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'r3e-'));
const chatPath = join(directory, 'chat.json');
afterEach(() => { disposeStorageProvider(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));


const h = vi.hoisted(() => {
  const state = {
    chatKey: 'r3e-test-chat',
    hostChatId: 'r3e-test-chat',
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
  const callCustomOpenAI = vi.fn(async (
    _input: { messagesText: string; tableDataText: string }, _signal: unknown, _options: { targetSheetKeys: string[] },
  ) => '<tableEdit><!--\n--></tableEdit>');
  return { state, saveChatToHostStrict, callCustomOpenAI };
});

vi.mock('../../src/shared/host-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/host-api')>();
  return {
    ...actual,
    SillyTavern_API_ACU: {
      getCurrentChatId: () => h.state.hostChatId,
      get chatId() { return h.state.hostChatId; },
      saveChat: () => h.saveChatToHostStrict(),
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
    saveChatToHost_ACU: () => h.saveChatToHostStrict(),
    saveChatToHostStrict_ACU: () => h.saveChatToHostStrict(),
    saveChatToHostCoalesced_ACU: () => h.saveChatToHostStrict(),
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
    prepareAIInput_ACU: vi.fn(actual.prepareAIInput_ACU),
    callCustomOpenAI_ACU: h.callCustomOpenAI,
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
import { loadAllChatMessages_ACU, refreshMergedDataAndNotify_ACU } from '../../src/service/worldbook/pipeline';
import { readManualRefillSession_ACU } from '../../src/service/chat/chat-service';
import { commitStagedSheetsAtFullBoundaryAtomic_ACU } from '../../src/service/table/table-fill-boundary-staging';
import * as chatRepo from '../../src/data/repositories/chat-message-data-repo';
import { useDialogStore } from '../../src/presentation-v2/stores/dialog-store';
import { prepareAIInput_ACU } from '../../src/service/ai/prompt-builder';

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

  clearLiveReplayCache_ACU();
  h.state.chatKey = `r3e-${mode}-${Math.random().toString(36).slice(2, 6)}`;
  h.state.hostChatId = h.state.chatKey;
  h.state.isolationKey = '';
  h.state.storageMode = mode;
  h.state.settings.storageMode = mode;
  vi.mocked(prepareAIInput_ACU).mockClear();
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
  h.saveChatToHostStrict.mockImplementation(async () => { writeFileSync(chatPath, JSON.stringify(h.state.chat)); });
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
/** 与生产 settings-ui-trigger.ts 一致：两种模式均走普通分组 */
async function runAutoFillProductionWiring() {
  const plan = buildAutoUpdatePlan_ACU(h.state.chat, h.state.currentJsonTableData!, h.state.settings, '');
  const autoRes = await executeAutoUpdatePlan_ACU(plan, h.state.settings, vi.fn(), {
    processUpdates: (indices, updateMode, opts) => processUpdates_ACU(indices, updateMode, opts),
    processGroupedUpdates: (groups, updateMode, opts) => processGroupedRuntimeChunk_ACU(groups, updateMode, opts),
    refreshData: async () => refreshMergedDataAndNotify_ACU() as any,
    loadAllChatMessages: async () => undefined,
    purgeOldLayerData: async () => undefined,
  });
  return autoRes;
}

const columns = ['row_id', '名称', '数量'];
const sideRows = [['1', '健康'], ['2', '清醒']];
const ddl = 'CREATE TABLE sheet_bag (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);';
const edit = (body = '') => `<tableEdit><!--\n${body}\n--></tableEdit>`;

function inventory(rows: string[][] = [], batchSize = 1, schema = ddl, headers = columns, name = '库存') {
  return makeSheet('sheet_bag', name, rows, 0, { batchSize, headers, ddl: schema });
}

async function setup(mode: 'native' | 'sqlite', bag: ReturnType<typeof inventory>, fullIndex = 1,
  floors = fullIndex + 1, template = bag) {
  resetAll(mode, bag.updateConfig.batchSize);
  const data = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_bag: bag,
    sheet_status: makeSheet('sheet_status', '状态', sideRows, 1),
  };
  const tpl = structuredClone({ ...data, sheet_bag: template });
  tpl.sheet_status.content.length = 1;
  h.state.tableTemplate = JSON.stringify(tpl);
  setChatSheetGuideDataForIsolationKey_ACU('', structuredClone(tpl), {
    reason: 'init', syncTemplateScope: true, templateSource: structuredClone(tpl),
  });
  h.state.chat = Array.from({ length: floors }, (_, i) => makeAiMsg(`第${i + 1}楼`));
  expect((await persistFloor({
    targetMessageIndex: fullIndex, afterData: data, operations: [],
    filledSheetKeys: ['sheet_status'], changedSheetKeys: ['sheet_status'], rev: 'full',
  })).saved).toBe(true);
  h.state.currentJsonTableData = structuredClone(data);
  clearLiveReplayCache_ACU();
  if (mode === 'sqlite') {
    await initStorageProvider();
    await reloadStorageProvider();
  }
  h.saveChatToHostStrict.mockClear();
  return data;
}

async function coldReplay() {
  expect(h.saveChatToHostStrict).toHaveBeenCalled();
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  h.state.chat = JSON.parse(readFileSync(chatPath, 'utf8'));
  const replay = await loadTableStateFromFramesV2Detailed_ACU(h.state.chat, '', {
    updateRuntimeState: false, compatibilityMode: 'disabled',
  });
  return replay!.data as Record<string, any>;
}

async function readDiskData() {
  const data = await coldReplay();
  expect(data.sheet_status.content).toEqual([['row_id', '名称'], ...sideRows]);
  return data;
}

async function readDisk(laterSheet?: ReturnType<typeof makeSheet>) {
  const data = await readDiskData();
  if (laterSheet) expect(data[laterSheet.uid].content).toEqual(laterSheet.content);
  return data.sheet_bag;
}

async function fill(action: '追平' | '自动') {
  return action === '追平'
    ? orchestrateManualCatchUp_ACU(['sheet_bag'], async () => { await refreshMergedDataAndNotify_ACU(); })
    : runAutoFillProductionWiring();
}

describe('R3E 1：SQLite 过存档保留 NULL', () => {
  for (const action of ['追平', '自动'] as const) {
    it(`${action}：UNIQUE 列未赋值时两条记录仍可重新加载`, async () => {
      await setup('sqlite', inventory([], 1, ddl.replace('qty TEXT', 'qty TEXT UNIQUE')));
      h.callCustomOpenAI.mockResolvedValueOnce(edit("INSERT INTO sheet_bag(name) VALUES ('苹果'),('梨');"));
      const result = await fill(action);
      expect((await readDisk()).content).toEqual([columns, ['1', '苹果', null], ['2', '梨', null]]);
      expect(result.success, JSON.stringify(result)).toBe(true);
    });

    it(`${action}：存档后 IS NULL 能更新存档前插入的行`, async () => {
      await setup('sqlite', inventory());
      h.callCustomOpenAI.mockResolvedValueOnce(edit("INSERT INTO sheet_bag(name,qty) VALUES ('苹果',NULL);"))
        .mockResolvedValueOnce(edit("UPDATE sheet_bag SET qty='0' WHERE qty IS NULL;"));
      const result = await fill(action);
      expect((await readDisk()).content).toEqual([columns, ['1', '苹果', '0']]);
      expect(result.success, JSON.stringify(result)).toBe(true);
    });
  }
});

describe('R3E 4：跨完整存档保留前段和后段', () => {
  function refill(resumeSession = false, targets = ['sheet_bag']) {
    return orchestrateManualUpdate_ACU(
      targets,
      (indices, mode, options) => processUpdates_ACU(indices, mode, options),
      async () => { await refreshMergedDataAndNotify_ACU(); },
      { clearBeforeUpdate: true, resumeSession },
    );
  }

  function response(...floors: number[]) {
    return edit(floors.map(n => h.state.storageMode === 'sqlite'
      ? `INSERT INTO sheet_bag(name,qty) VALUES ('饼${n}','${n}');`
      : `insertRow(0, {"0":"饼${n}", "1":"${n}"})`).join('\n'));
  }

  function coveredFloors(messagesText: string) {
    return Array.from(messagesText.matchAll(/第(\d+)楼/g), match => Number(match[1]));
  }

  function expected(count: number) {
    return [columns, ...Array.from({ length: count }, (_, i) => [String(i + 1), `饼${i + 1}`, String(i + 1)])];
  }

  for (const mode of ['native', 'sqlite'] as const) {
    it.each(['a 每批写入', 'b 仅后段写入', 'c 双组：两组均保留全部四行'] as const)(`${mode} 部分存档 %s`, async scenario => {
      resetAll(mode, 1);
      const grouped = scenario.startsWith('c');
      const onlyPost = scenario.startsWith('b');
      const bag = inventory();
      bag.updateConfig.groupId = 1;
      const gem = makeSheet('sheet_gem', '宝石', [], 1, { batchSize: 1, groupId: 2 });
      const other = makeSheet('sheet_status', '状态', sideRows, 2);
      const data = { mate: { type: 'chatSheets', version: 1 }, sheet_status: other };
      const template = {
        ...data, sheet_status: { ...other, content: [other.content[0]] },
        sheet_bag: bag, ...(grouped ? { sheet_gem: gem } : {}),
      };
      const targets = grouped ? ['sheet_bag', 'sheet_gem'] : ['sheet_bag'];
      h.state.tableTemplate = JSON.stringify(template);
      setChatSheetGuideDataForIsolationKey_ACU('', structuredClone(template), {
        reason: 'init', syncTemplateScope: true, templateSource: structuredClone(template),
      });
      h.state.chat = Array.from({ length: 4 }, (_, i) => makeAiMsg(`第${i + 1}楼`));
      expect((await persistFloor({
        targetMessageIndex: 3, afterData: data, operations: [],
        filledSheetKeys: ['sheet_status'], changedSheetKeys: ['sheet_status'], rev: 'partial',
      })).saved).toBe(true);
      const checkpoint = h.state.chat[3].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint;
      expect(checkpoint.kind).toBe('full');
      for (const key of targets) {
        expect(checkpoint.data[key]).toBeUndefined();
        checkpoint.scheduleSummary[key] = { lastFilledAiFloor: 2 };
      }
      h.state.currentJsonTableData = structuredClone({ ...template, sheet_status: other });
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.saveChatToHostStrict.mockClear();
      const calls = { sheet_bag: 0, sheet_gem: 0 };
      h.callCustomOpenAI.mockImplementation(async (_, __, { targetSheetKeys: keys }) => {
        const key = keys?.[0] as keyof typeof calls;
        const n = ++calls[key];
        if (onlyPost && n < 4) return edit();
        if (key === 'sheet_bag') return response(n);
        return edit(mode === 'sqlite'
          ? `INSERT INTO sheet_gem(name) VALUES ('石${n}');`
          : `insertRow(1, {"0":"石${n}"})`);
      });
      const result = await refill(false, targets);
      expect(result.success, result.error).toBe(true);
      const saved = await readDiskData();
      expect(calls.sheet_bag).toBe(4);
      expect(saved.sheet_bag.content).toEqual(onlyPost ? [columns, ['1', '饼4', '4']] : expected(4));
      if (grouped) {
        expect(calls.sheet_gem).toBe(4);
        expect(saved.sheet_gem.content).toEqual([
          ['row_id', '名称'], ['1', '石1'], ['2', '石2'], ['3', '石3'], ['4', '石4'],
        ]);
      }
    });

    it(`${mode} 汇合后首个后段批次停止：冷启动续跑只补存档所在楼层`, async () => {
      const template = inventory();
      await setup(mode, inventory([['1', '重填前', '8']]), 3, 4, template);
      h.state.settings.manualUpdateContextDepth = 4;
      let n = 0;
      h.callCustomOpenAI.mockImplementation(async () => {
        if (n === 3) {
          h.state.wasStoppedByUser = true;
          throw new DOMException('停止', 'AbortError');
        }
        return response(++n);
      });
      const stopped = await refill();
      expect(stopped.success).toBe(false);
      expect(stopped.committedBucketCount).toBe(3);
      const saved = await readDiskData();
      expect(saved.sheet_bag.content).toEqual(expected(3));
      h.state.currentJsonTableData = saved;
      h.state.wasStoppedByUser = false;
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
      h.callCustomOpenAI.mockImplementation(async () => response(++n));
      const resumed = await refill(true);
      expect(resumed.success, resumed.error).toBe(true);
      expect(n).toBe(4);
      expect((await readDisk()).content).toEqual(expected(4));
    });

    for (const batch of [1, 2]) {
      const batches = Math.ceil(4 / batch);
      it.each(['重填', '自动'] as const)(`${mode} 每批 ${batch} 楼 %s：四楼全部写入`, async action => {
        const template = inventory([], batch);
        const bag = action === '重填' ? inventory([['1', '重填前', '8']], batch) : template;
        await setup(mode, bag, 3, 4, template);
        let n = 0;
        h.callCustomOpenAI.mockImplementation(async ({ messagesText }) => { n++; return response(...coveredFloors(messagesText)); });
        const result = action === '重填' ? await refill() : await runAutoFillProductionWiring();
        expect(result.success, JSON.stringify(result)).toBe(true);
        expect(n).toBe(batches);
        expect((await readDisk()).content).toEqual(expected(4));
      });

      it(`${mode} 每批 ${batch} 楼：最后一批中止后续跑不丢前段`, async () => {
        // 第 4 楼为完整存档，存档起先成功一批，最后一楼停止，续跑只补最后一楼。
        const floors = 4 + batch;
        const template = inventory([], batch);
        const bag = inventory([['1', '重填前', '8']], batch);
        template.updateConfig.contextDepth = bag.updateConfig.contextDepth = floors;
        await setup(mode, bag, 3, floors, template);
        h.state.settings.manualUpdateContextDepth = floors;
        let n = 0;
        h.callCustomOpenAI.mockImplementation(async ({ messagesText }) => {
          if (n === batches) {
            h.state.wasStoppedByUser = true;
            throw new DOMException('停止', 'AbortError');
          }
          n++;
          return response(...coveredFloors(messagesText));
        });
        const stopped = await refill();
        expect(stopped.success).toBe(false);
        expect(n).toBe(batches);
        h.state.wasStoppedByUser = false;
        h.callCustomOpenAI.mockImplementation(async ({ messagesText }) => { n++; return response(...coveredFloors(messagesText)); });
        const resumed = await refill(true);
        expect(resumed.success, resumed.error).toBe(true);
        expect(resumed.resumedFromSession).toBe(true);
        expect(n).toBe(batches + 1);
        expect((await readDisk()).content).toEqual(expected(floors));
      });
    }
  }
});

describe('R3F 多组手动重填', () => {
  const keys = ['sheet_amber', 'sheet_blue', 'sheet_coral'];
  const header = ['row_id', '名称'];
  const old = [['1', '旧数据']];
  const root = 2;
  const tag = () => h.state.chat[root].TavernDB_ACU_IsolatedData[''];
  const rows = (key: string, floors: number[]) => [header, ...floors.map((n, i) => [String(i + 1), `${key}-${n}`])];

  async function grouped(mode: 'native' | 'sqlite', count: number, concurrency: number, floors = 4,
    layout: '跨根' | '全选' | '首楼存档' = '跨根', batchSize = 1) {
    resetAll(mode, batchSize);
    h.state.settings.manualUpdateContextDepth = floors;
    h.state.settings.maxConcurrentGroups = concurrency;
    const targets = keys.slice(0, count);
    const data: Record<string, any> = { mate: { type: 'chatSheets', version: 1 } };
    targets.forEach((key, i) => {
      data[key] = makeSheet(key, ['琥珀', '蓝宝石', '珊瑚'][i], old, i, { batchSize, groupId: i + 1 });
    });
    if (layout !== '全选') data.sheet_status = makeSheet('sheet_status', '状态', sideRows, count);
    const sheetKeys = Object.keys(data).filter(key => key.startsWith('sheet_'));
    const template = structuredClone(data);
    for (const key of sheetKeys) template[key].content.length = 1;
    h.state.tableTemplate = JSON.stringify(template);
    setChatSheetGuideDataForIsolationKey_ACU('', structuredClone(template), {
      reason: 'init', syncTemplateScope: true, templateSource: structuredClone(template),
    });
    h.state.chat = Array.from({ length: floors }, (_, i) => makeAiMsg(`第${i + 1}楼`));
    expect((await persistFloor({
      targetMessageIndex: layout === '首楼存档' ? 0 : root, afterData: data, operations: [],
      filledSheetKeys: data.sheet_status ? ['sheet_status'] : targets,
      changedSheetKeys: data.sheet_status ? ['sheet_status'] : targets, rev: 'full',
    })).saved).toBe(true);
    async function reload(saved: Record<string, any>) {
      h.state.currentJsonTableData = structuredClone(saved);
      clearLiveReplayCache_ACU();
      if (mode === 'sqlite') {
        await initStorageProvider();
        await reloadStorageProvider();
      }
    }
    await reload(data);
    h.saveChatToHostStrict.mockClear();
    vi.mocked(loadAllChatMessages_ACU).mockClear();
    const calls: string[] = [];
    function answer(intercept?: (key: string, floor: number) => string | undefined) {
      h.callCustomOpenAI.mockImplementation(async ({ messagesText }, _, { targetSheetKeys }) => {
        const key = targetSheetKeys[0];
        const floor = Number(messagesText.match(/\d+(?=楼)/g)!.at(-1));
        const value = `${key}-${floor}`;
        calls.push(value);
        return intercept?.(key, floor) ?? edit((messagesText.match(/\d+(?=楼)/g) as string[]).map(n => {
          const value = `${key}-${n}`;
          return mode === 'sqlite'
          ? `INSERT INTO ${key}(name) VALUES ('${value}');`
          : `insertRow(${targets.indexOf(key)}, {"0":"${value}"})`;
        }).join('\n'));
      });
    }
    answer();
    const run = (resumeSession = false, onProgress?: (event: { phase: string }) => void) =>
      orchestrateManualUpdate_ACU(
        targets, processUpdates_ACU, async () => { await refreshMergedDataAndNotify_ACU(); },
        { clearBeforeUpdate: true, resumeSession, executionSnapshot: { sheetKeys }, onProgress },
      );
    return { targets, calls, answer, run, reload };
  }

  function stop(): never {
    h.state.wasStoppedByUser = true;
    throw new DOMException('停止', 'AbortError');
  }

  describe('R3G 不走暂存的多组重填', () => {
    const floors = [1, 2, 3, 4, 5];

    async function startRefill({ run, targets }: Awaited<ReturnType<typeof grouped>>) {
      const contents = () => targets.map(key => structuredClone(h.state.currentJsonTableData![key].content));
      expect(contents()).toEqual(targets.map(() => [header, ...old]));
      const frames = (disk: string) => JSON.parse(disk).map((msg: any) => msg.TavernDB_ACU_IsolatedData);
      const before = frames(readFileSync(chatPath, 'utf8'));
      let beforeFirstCommit: unknown;
      let firstCommit = '';
      h.saveChatToHostStrict.mockImplementation(async () => {
        const saved = JSON.stringify(h.state.chat);
        if (!firstCommit && beforeFirstCommit && saved.includes(`${targets[0]}-1`)) firstCommit = saved;
        writeFileSync(chatPath, saved);
      });
      const result = await run(false, event => {
        if (event.phase === 'preparing') beforeFirstCommit ??= frames(readFileSync(chatPath, 'utf8'));
      });
      expect(result.success, result.error).toBe(true);
      expect(beforeFirstCommit).toEqual(before);
      const first = await loadTableStateFromFramesV2Detailed_ACU(JSON.parse(firstCommit), '', {
        updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
      });
      const saved = targets.map(key => (first!.data[key] as any)?.content ?? []);
      expect(JSON.stringify(saved)).not.toContain('旧数据');
      expect(JSON.stringify(saved)).toContain(`${targets[0]}-1`);
    }

    function checkPrompts(targets: string[]) {
      for (const [{ tableDataText, messagesText }, , { targetSheetKeys }] of h.callCustomOpenAI.mock.calls) {
        const first = Number(messagesText.match(/\d+(?=楼)/)![0]);
        expect(tableDataText).not.toContain('旧数据');
        expect(tableDataText).not.toContain('失败内容');
        for (const key of targets) {
          for (const n of floors) {
            if (!targetSheetKeys.includes(key) || n >= first) expect(tableDataText).not.toContain(`${key}-${n}`);
          }
        }
      }
    }

    async function checkFinal(targets: string[], expectedFloors = floors) {
      h.state.currentJsonTableData = null;
      const saved = await coldReplay();
      const counts = targets.map(key => saved[key].content.length - 1).join('/');
      for (const key of targets) expect(saved[key].content, `冷回放行数 ${counts}`).toEqual(rows(key, expectedFloors));
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
      return saved;
    }

    for (const mode of ['native', 'sqlite'] as const) {
      for (const batch of [1, 2]) {
        it.each([[2, 1], [2, 2], [3, 1], [3, 2]])(`${mode} 全选 %i 组并发 %i 每批 ${batch} 楼`, async (count, concurrency) => {
          const task = await grouped(mode, count, concurrency, 5, '全选', batch);
          const { targets, calls } = task;
          await startRefill(task);
          const ends = batch === 1 ? floors : [2, 4, 5];
          expect(calls.sort()).toEqual(targets.flatMap(key => ends.map(n => `${key}-${n}`)).sort());
          checkPrompts(targets);
          await checkFinal(targets);
        });
      }

      it(`${mode} 存档在首楼，旁表原样保留`, async () => {
        const task = await grouped(mode, 2, 1, 5, '首楼存档');
        const { targets } = task;
        await startRefill(task);
        checkPrompts(targets);
        const saved = await checkFinal(targets);
        expect(saved.sheet_status.content).toEqual([header, ...sideRows]);
      });

      it.each([0, 1])(`${mode} 全选，组索引 %i 中途停止后冷启动续跑`, async index => {
        const { targets, calls, answer, run, reload } = await grouped(mode, 2, 1, 5, '全选');
        answer((key, floor) => {
          if (key === targets[index] && floor === 3) stop();
        });
        const stopped = await run();
        expect(stopped.success).toBe(false);
        expect(stopped.committedBucketCount, stopped.error).toBe(index * 5 + 2);
        h.state.currentJsonTableData = null;
        const saved = await coldReplay();
        for (const [i, key] of targets.entries()) {
          expect(saved[key].content).toEqual(rows(key, i < index ? floors : i === index ? [1, 2] : []));
        }
        await reload(saved);
        h.state.wasStoppedByUser = false;
        calls.length = 0;
        answer();
        const resumed = await run(true);
        expect(resumed.success, resumed.error).toBe(true);
        expect(resumed.resumedFromSession).toBe(true);
        expect(calls).toEqual(targets.flatMap(key => floors.map(n => `${key}-${n}`)).slice(index * 5 + 2));
        checkPrompts(targets);
        await checkFinal(targets);
      });

      it.each(['格式错误', '越权'])(`${mode} 第二组首次响应%s，拒绝后重试不污染任一组`, async reason => {
        const { targets, calls, answer, run } = await grouped(mode, 2, 1, 5, '全选');
        answer((key, floor) => {
          if (key !== targets[1] || floor !== 3 || calls.length !== 8) return;
          if (reason === '格式错误') return '失败内容：缺少表格编辑标签';
          // SQLite 会保留混合响应中合法的语句；只返回越权语句，触发整批拒绝重试。
          return edit(mode === 'sqlite'
            ? `INSERT INTO sheet_amber(name) VALUES ('失败内容');`
            : `insertRow(1, {"0":"失败内容"})\ninsertRow(0, {"0":"失败内容"})`);
        });
        const result = await run();
        expect(result.success, result.error).toBe(true);
        expect(calls).toEqual(targets.flatMap((key, i) => (i ? [1, 2, 3, 3, 4, 5] : floors).map(n => `${key}-${n}`)));
        checkPrompts(targets);
        await checkFinal(targets);
      });
    }
  });

  it.each(['未传会话却新增会话', '已传会话却改其他字段', '已传会话却改会话内容'])('汇合拒绝：%s', async scenario => {
    const { targets } = await grouped('native', 2, 1);
    const session = {
      version: 1 as const, kind: 'manual_refill_session' as const, runId: 'r3f', isolationKey: '',
      status: 'in_progress' as const, rangeIndices: [0, 1, 2, 3], targetSheetKeys: targets,
      templateFingerprint: 'template', batchSize: 1, createdAt: 1, updatedAt: 2,
      perSheetProgress: { [keys[0]]: { lastCommittedMessageIndex: 1, committedBatchCount: 2, updatedAt: 2 } },
    };
    // 仅在汇合候选克隆装入根 tag 时注入越界改动，原聊天和实际校验、提交路径不替换。
    const read = chatRepo.readIsolatedDataContainer_ACU;
    const spy = vi.spyOn(chatRepo, 'readIsolatedDataContainer_ACU').mockImplementation(message => {
      const data = read(message);
      if (!data || h.state.chat.includes(message)) return data;
      return new Proxy(data, { set(target, prop, value) {
        if (scenario === '已传会话却改其他字段') value.extra = true;
        else value.manualRefillSessionV1 = { ...session, updatedAt: 3 };
        return Reflect.set(target, prop, value);
      } });
    });
    try {
      const result = await commitStagedSheetsAtFullBoundaryAtomic_ACU('r3f', {
        originalFullIndex: root, targetSheetKeys: [keys[0]],
        stagedSnapshot: { [keys[0]]: makeSheet(keys[0], '琥珀', [['1', '暂存']]) },
        ...(scenario.startsWith('已传') ? { manualRefillSessionV1: session } : {}),
      });
      expect(result).toMatchObject({ ok: false, diagnosticCode: 'candidate_write_surface_violation' });
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  for (const mode of ['native', 'sqlite'] as const) {
    it.each([[2, 1], [2, 2], [3, 1], [3, 2]])(`${mode} %i 组并发 %i：按并发组逐批提交`, async (count, concurrency) => {
      const { targets, calls, run } = await grouped(mode, count, concurrency);
      const result = await run();
      expect(result.success, result.error).toBe(true);
      const expectedCalls: string[] = [];
      for (let i = 0; i < targets.length; i += concurrency) {
        for (const floor of [1, 2, 3, 4]) {
          expectedCalls.push(...targets.slice(i, i + concurrency).map(key => `${key}-${floor}`));
        }
      }
      expect(calls).toEqual(expectedCalls);
      expect(loadAllChatMessages_ACU).toHaveBeenCalledTimes(2 + 2 * Math.ceil(count / concurrency));
      const saved = await readDiskData();
      for (const key of targets) expect(saved[key].content).toEqual(rows(key, [1, 2, 3, 4]));
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
    });

    it.each(['失败', '停止'])(`${mode} 第二组前段%s，保留已提交行和续跑进度`, async reason => {
      const { targets, calls, answer, run } = await grouped(mode, 2, 1);
      const mirror = { version: 1, sourceTableKey: keys[0], logEntries: [],
        checkpoint: { kind: 'vector_full', sourceTableKey: keys[0], rowCount: 1, vectorRevision: 'before' } };
      tag().storageFrame.summaryVectorIndexFrame = structuredClone(mirror);
      await h.saveChatToHostStrict();
      h.saveChatToHostStrict.mockClear();
      answer((key, floor) => {
        if (key === keys[1] && floor === 2) {
          if (reason === '停止') stop();
          throw new Error('第二组请求失败');
        }
      });
      const result = await run();
      expect(result.success).toBe(false);
      expect(result.error).toContain('已保留已完成批次');
      expect(result.committedBucketCount).toBe(5);
      expect(calls.slice(0, 6)).toEqual([1, 2, 3, 4].map(n => `${keys[0]}-${n}`).concat(`${keys[1]}-1`, `${keys[1]}-2`));
      expect(h.saveChatToHostStrict).toHaveBeenCalledTimes(6); // 预清理和五批提交
      const saved = await readDiskData();
      expect(saved[targets[0]].content).toEqual(rows(keys[0], [1, 2, 3, 4]));
      expect(saved[targets[1]].content).toEqual(rows(keys[1], [1]));
      expect(tag().storageFrame.summaryVectorIndexFrame).toBeUndefined();
      expect(readManualRefillSession_ACU(h.state.chat, '')).toMatchObject({ status: 'found', session: {
        perSheetProgress: { [keys[0]]: { committedBatchCount: 4 }, [keys[1]]: { committedBatchCount: 1 } },
      } });
    });

    it(`${mode} 全部前段空响应也能从存档冷启动续跑`, async () => {
      const { targets, calls, answer, run, reload } = await grouped(mode, 2, 1);
      answer((_, floor) => floor < 3 ? edit() : stop());
      const stopped = await run();
      expect(stopped.success).toBe(false);
      const saved = await readDiskData();
      expect(readManualRefillSession_ACU(h.state.chat, ''), stopped.error).toMatchObject({
        status: 'found', messageIndex: root, session: { runId: stopped.manualRefillSessionRunId },
      });
      await reload(saved);
      calls.length = 0;
      h.state.wasStoppedByUser = false;
      answer();
      const resumed = await run(true);
      expect(resumed.success, resumed.error).toBe(true);
      expect(calls).toEqual([`${keys[0]}-3`, `${keys[0]}-4`, ...[1, 2, 3, 4].map(n => `${keys[1]}-${n}`)]);
      const done = await readDiskData();
      expect(done[keys[0]].content).toEqual(rows(keys[0], [3, 4]));
      expect(done[keys[1]].content).toEqual(rows(keys[1], [1, 2, 3, 4]));
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
    });

    it(`${mode} 首组多批后第二组停止，续跑取最新进度且保留首组末行`, async () => {
      const { targets, calls, answer, run, reload } = await grouped(mode, 2, 1);
      answer((key, floor) => {
        if (key === keys[1] && floor === 3) stop();
      });
      const stopped = await run();
      expect(stopped.success).toBe(false);
      expect(stopped.committedBucketCount, stopped.error).toBe(6);
      const saved = await readDiskData();
      expect(saved[keys[0]].content).toEqual(rows(keys[0], [1, 2, 3, 4]));
      expect(saved[keys[1]].content).toEqual(rows(keys[1], [1, 2]));
      expect(readManualRefillSession_ACU(h.state.chat, '')).toMatchObject({
        status: 'found', messageIndex: root, allMessageIndices: [root, 3],
        session: { runId: stopped.manualRefillSessionRunId },
      });
      await reload(saved);
      calls.length = 0;
      h.state.wasStoppedByUser = false;
      answer();
      const resumed = await run(true);
      expect(resumed.success, resumed.error).toBe(true);
      expect(calls).toEqual([`${keys[1]}-3`, `${keys[1]}-4`]);
      const done = await readDiskData();
      for (const key of targets) expect(done[key].content).toEqual(rows(key, [1, 2, 3, 4]));
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
    });

    it.each(['首组两次更正', '首组后段已保存一批', '第二组前段空响应'])(`${mode} %s：停止后冷启动续跑`, async scenario => {
      const { targets, calls, answer, run, reload } = await grouped(mode, 2, 1);
      const partial = scenario === '首组后段已保存一批';
      const empty = scenario === '第二组前段空响应';
      answer((key, floor) => {
        if (key === keys[empty ? 1 : 0] && floor === (partial ? 4 : 3)) stop();
        if (key === keys[1] && empty) return edit();
      });
      const stopped = await run();
      expect(stopped.success).toBe(false);
      expect(stopped.dataCommitted, stopped.error).toBe(true);
      const saved = await readDiskData();
      const first = empty ? 4 : partial ? 3 : 2;
      expect(saved[keys[0]].content).toEqual(rows(keys[0], [1, 2, 3, 4].slice(0, first)));
      expect(saved[keys[1]].content).toEqual([header]);
      const session = readManualRefillSession_ACU(h.state.chat, '');
      expect(session).toMatchObject({ status: 'found', session: {
        runId: stopped.manualRefillSessionRunId, perSheetProgress: {
          [keys[0]]: { lastCommittedMessageIndex: first - 1, committedBatchCount: first },
          ...(empty ? { [keys[1]]: { lastCommittedMessageIndex: 1, committedBatchCount: 2 } } : {}),
        },
      } });
      if (session.status === 'found' && !empty) expect(session.session.perSheetProgress[keys[1]]).toBeUndefined();
      await reload(saved);
      h.state.wasStoppedByUser = false;
      calls.length = 0;
      answer();
      const resumed = await run(true);
      expect(resumed.success, resumed.error).toBe(true);
      expect(resumed.resumedFromSession).toBe(true);
      expect(calls).toEqual(targets.flatMap(key => [1, 2, 3, 4].map(n => `${key}-${n}`)).slice(first + (empty ? 2 : 0)));
      const done = await readDiskData();
      for (const key of targets) expect(done[key].content).toEqual(rows(key, empty && key === keys[1] ? [3, 4] : [1, 2, 3, 4]));
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
    });

    it(`${mode} 所有组仅前段，清除范围外存档的会话`, async () => {
      const { targets, run } = await grouped(mode, 2, 1, 3);
      h.state.settings.skipUpdateFloors = 1;
      const saves: any[] = [];
      h.saveChatToHostStrict.mockImplementation(async () => {
        saves.push(structuredClone(tag()));
        writeFileSync(chatPath, JSON.stringify(h.state.chat));
      });
      const result = await run();
      expect(result.success, result.error).toBe(true);
      expect(saves).toHaveLength(4);
      expect(saves[0].manualRefillSessionV1.runId).toBe(result.manualRefillSessionRunId);
      expect(tag().storageFrame.logEntries.map((e: any) => e.ownerMessageIndex)).toEqual([0, 1, 0, 1]);
      expect(tag().storageFrame.sheetTimelineEvents ?? []).toEqual([]);
      const saved = await readDiskData();
      for (const key of targets) expect(saved[key].content).toEqual(rows(key, [1, 2]));
      expect(saved.sheet_status.content).toEqual([header, ...sideRows]);
      expect(readManualRefillSession_ACU(h.state.chat, '').status).toBe('none');
    });

    it(`${mode} 非首楼全在存档前，范围前有无法回放的记录时不得用空表代替`, async () => {
      const { run } = await grouped(mode, 2, 1, 3);
      h.state.settings.skipUpdateFloors = 1;
      h.state.settings.manualUpdateContextDepth = 1;
      h.state.chat[0].TavernDB_ACU_IsolatedData = { '': {
        _acu_storage_version: 2,
        storageFrame: { version: 2, logEntries: [{
          seq: 1, entryId: 'broken-before-range', createdAt: 1, source: 'manual_crud',
          targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: [], changedSheetKeys: ['sheet_amber'], groupKeys: [],
          operations: [{ kind: 'row_upsert', sheetKey: 'sheet_amber', rowId: '1', cells: ['1'] }],
        }] },
      } };
      const before = JSON.stringify(h.state.chat);
      writeFileSync(chatPath, before);
      h.saveChatToHostStrict.mockClear();
      const result = await run();
      expect(result.success, result.error).toBe(false);
      expect(result.error).toContain('重填范围前');
      expect(h.callCustomOpenAI).not.toHaveBeenCalled();
      expect(h.saveChatToHostStrict).not.toHaveBeenCalled();
      expect(readFileSync(chatPath, 'utf8')).toBe(before);
      expect(JSON.stringify(h.state.chat)).toBe(before);
    });

    it(`${mode} 全在存档前停止续跑，基底替换只随各表第一批保存一次`, async () => {
      const { targets, run, answer, reload } = await grouped(mode, 2, 1, 3);
      h.state.settings.skipUpdateFloors = 1;
      answer((key, floor) => { if (key === targets[0] && floor === 2) stop(); });
      const stopped = await run();
      expect(stopped.committedBucketCount).toBe(1);
      const partial = await coldReplay();
      expect(partial[targets[0]].content).toEqual(rows(targets[0], [1]));
      expect(partial.sheet_status.content).toEqual([header, ...sideRows]);
      await reload(partial);
      h.state.wasStoppedByUser = false;
      answer();
      const resumed = await run(true);
      expect(resumed.success, resumed.error).toBe(true);
      const saved = await coldReplay();
      expect(saved.sheet_status.content).toEqual([header, ...sideRows]);
      for (const key of targets) {
        const ops = tag().storageFrame.logEntries.flatMap((e: any) => e.operations).filter((op: any) => op.sheetKey === key);
        expect(ops[0]).toMatchObject({ kind: 'sheet_replace', sheet: { content: [header] } });
        expect(ops.filter((op: any) => op.kind === 'sheet_replace' && op.sheet.content.length === 1)).toHaveLength(1);
        expect(saved[key].content).toEqual(rows(key, [1, 2]));
      }
    });
  }
});

const oldRows = [['1', '饼干', '23'], ['2', '苹果', '13']];
const flower = edit("INSERT INTO sheet_bag(name,qty) VALUES ('花','5');");

describe('R3E 2：暂存使用工作视图的 SQL 结构', () => {
  it.each(['追平', '自动'] as const)('%s：存档中改名、之后改回，按存档名执行补填', async action => {
    const current = inventory(oldRows);
    const renamed = inventory(oldRows, 1, ddl, columns, '新库存');
    Object.assign(renamed.sourceData, { tableAliases: ['库存'] });
    Object.assign(current.sourceData, { tableAliases: ['新库存'] });
    const data = await setup('sqlite', renamed, 2, 4, current);
    const afterData = { ...data, sheet_bag: current };
    h.state.chat[0].TavernDB_ACU_IsolatedData = { '': { storageVersion: 2, storageFrame: {
      version: 2, headRevision: 'old', logEntries: [{
        seq: 1, entryId: 'old', commitRevision: 'old', createdAt: 10, source: 'auto_fill',
        targetMessageIndex: 0, aiFloor: 1, filledSheetKeys: ['sheet_status', 'sheet_bag'],
        changedSheetKeys: ['sheet_status', 'sheet_bag'],
        operations: [{ kind: 'data_replace', reason: 'checkpoint_fallback', data: structuredClone(afterData) }],
      }],
    } } };
    const meta = { name: current.name, sourceData: { tableAliases: ['新库存'] } };
    const saved = await persistFloor({
      targetMessageIndex: 3, afterData, operations: [{ kind: 'meta_update', sheetKey: 'sheet_bag', meta }],
      filledSheetKeys: ['sheet_status'], changedSheetKeys: ['sheet_bag'], rev: 'rename-back', source: 'manual_crud',
    });
    expect(saved.saved, JSON.stringify(saved)).toBe(true);
    const reloaded = await readDisk();
    expect(reloaded.name).toBe('库存');
    expect(reloaded.content).toEqual([columns, ...oldRows]);
    h.state.currentJsonTableData = structuredClone(afterData);
    await initStorageProvider();
    await reloadStorageProvider();
    h.saveChatToHostStrict.mockClear();
    h.callCustomOpenAI.mockResolvedValueOnce(flower);
    const result = await fill(action);
    expect(result.success, JSON.stringify(result)).toBe(true);
    const bag = await readDisk();
    expect(bag.name).toBe('库存');
    expect(bag.content).toEqual([columns, ...oldRows, ['3', '花', '5']]);
    const input = vi.mocked(prepareAIInput_ACU).mock.calls[0][3]!;
    expect(input.tableData.sheet_bag.name).toBe('新库存');
    expect(input.sqlApplyScope?.templateData?.sheet_bag.name).toBe('新库存');
    expect(input.templateScope?.sheets.sheet_bag.name).toBe('新库存');
  });

  it('存档后引入的旁表不被提前填入或覆盖', async () => {
    const data = await setup('sqlite', inventory(oldRows), 1, 3);
    const later = makeSheet('sheet_later', '新增表', [['1', '手动行']], 2);
    h.state.chat[2].TavernDB_ACU_IsolatedData = { '': { storageVersion: 2, storageFrame: {
      version: 2, headRevision: 'later', logEntries: [], sheetTimelineEvents: [{
        ordinal: 0, checkpoint: {
          kind: 'sheet_full', createdAt: Date.now(), reason: 'schema_change', sheetKey: 'sheet_later', data: later,
          timeline: { kind: 'sheet_introduction', activateAtMessageIndex: 2, afterSeq: 0 },
        },
      }],
    } } };
    h.state.currentJsonTableData = structuredClone({ ...data, sheet_later: later });
    h.state.tableTemplate = JSON.stringify(h.state.currentJsonTableData);
    await reloadStorageProvider();
    h.callCustomOpenAI.mockResolvedValueOnce(flower);
    const result = await fill('追平');
    expect(result.success, JSON.stringify(result)).toBe(true);
    expect((await readDisk(later)).content).toEqual([columns, ...oldRows, ['3', '花', '5']]);
  });
});

describe('R3E 3：SQLite 导出物理列与存档列序不同', () => {
  it.each(['自动', '追平'] as const)('%s：原有行和新增行都按工作视图列序落盘', async action => {
    const headers = ['row_id', '数量', '名称'];
    const rows = [['1', '23', '饼干'], ['2', '13', '苹果']];
    const bag = inventory(rows, 1, ddl, headers);
    bag.columnIds = ['row_id', 'amount', 'item'];
    await setup('sqlite', bag);
    h.callCustomOpenAI.mockResolvedValueOnce(flower);
    const result = await fill(action);
    const saved = await readDisk();
    expect(saved.content).toEqual([headers, ...rows, ['3', '5', '花']]);
    expect(saved.columnIds).toEqual(bag.columnIds);
    expect(saved.sourceData.ddl).toEqual(ddl);
    expect(result.success, JSON.stringify(result)).toBe(true);
  });

  it('DDL 比存档多一列，保留 SQLite 导出的整张表', async () => {
    const rows = [['1', '饼干'], ['2', '苹果']];
    await setup('sqlite', inventory(rows, 1, ddl, ['row_id', '名称']));
    h.callCustomOpenAI.mockResolvedValueOnce(edit("INSERT INTO sheet_bag(name) VALUES ('花');"));
    const result = await runAutoFillProductionWiring();
    expect(result.success, JSON.stringify(result)).toBe(true);
    expect((await readDisk()).content).toEqual([
      columns, ['1', '饼干', null], ['2', '苹果', null], ['3', '花', null],
    ]);
  });
});
