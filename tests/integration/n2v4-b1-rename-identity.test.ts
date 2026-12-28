// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  persistTableMutationLogV2_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v4-b1-rename-identity',
  template: '',
  respond: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({
    floors: chat.map(m => Number(m.mes)),
    messages: [{ role: 'user', content: '填表' }],
  }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: {
    get chat() { return host.chat; },
    get chatId() { return host.id; },
    getCurrentChatId: () => host.id,
    saveChat: (...args: any[]) => host.save(...args),
    chatMetadata: {},
  },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save,
  saveChatToHostCoalesced_ACU: host.save,
  saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: async () => {},
  refreshMergedDataAndNotify_ACU: async () => {
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
}));

const mate = { type: 'chatSheets', version: 1 };
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(uid: string, name: string, orderNo: number, groupId = orderNo + 1, aliases?: string[]) {
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
      ...(aliases?.length ? { tableAliases: aliases } : {}),
    },
    updateConfig: { groupId, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
    exportConfig: {},
  };
}

async function replay(strict = false) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    ...(strict ? { compatibilityMode: 'disabled' as const } : {}),
  });
  expect(state).not.toBeNull();
  return state!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function applyTemplate(tables: Record<string, any>) {
  const res = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(res.saved, res.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('N2V4 B-1 改名/互换/改名链/别名与换键归并 (%s)', mode => {
  const disk = `tests/integration/.n2v4-b1-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v4-b1-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true,
      vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 12, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(strict = false) {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await storageStrategy.reloadStorageProvider()).ok).toBe(true);
    expect(storageStrategy.getCurrentProviderMode()).toBe(mode);
    return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
  }

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const insertForTable = (tableData: Record<string, any>, key: string, names: string[]) => {
    const order = getSortedSheetKeys_ACU(tableData);
    const sheet = tableData[key];
    const ddl = sheet.sourceData.ddl;
    const sqlTable = parseDDLTableName(ddl);
    const sqlCol = parseDDLColumnNames(ddl)[1];
    return `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
      ? `INSERT INTO ${sqlTable}(${sqlCol}) VALUES('${name}');`
      : `insertRow(${order.indexOf(key)},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;
  };

  async function seedTwoSheets(nameA = '甲表', nameB = '乙表', floor = 6) {
    advance(floor);
    const a = makeSheet('sheet_a', nameA, 0, 1);
    const b = makeSheet('sheet_b', nameB, 1, 2);
    a.content.push(['1', '甲数据1']);
    b.content.push(['1', '乙数据1']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: 1,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: floor }, sheet_b: { lastFilledAiFloor: floor } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: floor - 1, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
  }

  it('B-1A：两张表同一次保存互换名字（甲↔乙，编辑器保存），两表均保留各自持久键与数据、不得互相吞并', async () => {
    host.id += '-swap-editor';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    write();
    await cold();

    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('临时名');
    useVisualizerStore().selectSheet('sheet_b');
    useVisualizerConfigEditing().renameSheet('甲表');
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('乙表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const afterSwap = await cold(true);
    expect(Object.keys(afterSwap).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b']);
    expect(afterSwap.sheet_a.name).toBe('乙表');
    expect(afterSwap.sheet_b.name).toBe('甲表');
    expect(values(afterSwap.sheet_a)).toEqual(['甲数据1']);
    expect(values(afterSwap.sheet_b)).toEqual(['乙数据1']);
    expect(history('sheet_a').introductionFloor).toBeUndefined();
    expect(history('sheet_b').introductionFloor).toBeUndefined();

    // 互换后一键追平只追平 7..8 楼，不丢各自原数据
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `${key}-post-${n}`)));
    const out = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_b'], refresh);
    expect(out.success, out.error).toBe(true);
    const final = await cold(true);
    expect(final.sheet_a.name).toBe('乙表');
    expect(final.sheet_b.name).toBe('甲表');
    expect(values(final.sheet_a)).toEqual(['甲数据1', 'sheet_a-post-7', 'sheet_a-post-8']);
    expect(values(final.sheet_b)).toEqual(['乙数据1', 'sheet_b-post-7', 'sheet_b-post-8']);
  });

  // 经理裁定（用户 2026-12-28 确认）：手工拼帧，真实保存路径不会写出该形态（useVisualizerSave 1281、persist 6907-6926、reconciler 805-827 会清理冲突别名），不修。
  it.skip('B-1A-replay：同批次带旧别名的两表互换名字帧（甲↔乙）严格回放，不得互相吞并', async () => {
    host.id += '-swap-frame-replay';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    // 直接构造带 commitBatchId 与双向旧别名的合法 V2 互换帧，直接验证 supersedeSameNameSheetForReplay_ACU
    const batchId = 'batch-swap-ab';
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        storageFrame: {
          version: 2,
          headRevision: 'rev-swap-ab',
          logEntries: [],
          sheetTimelineEvents: [
            {
              ordinal: 0,
              checkpoint: {
                kind: 'sheet_full', reason: 'schema_change', createdAt: 2, commitBatchId: batchId,
                sheetKey: 'sheet_a',
                data: makeSheet('sheet_a', '乙表', 0, 1, ['甲表']),
                event: { filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [] },
                timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 7, afterSeq: 0 },
              },
            },
            {
              ordinal: 1,
              checkpoint: {
                kind: 'sheet_full', reason: 'schema_change', createdAt: 2, commitBatchId: batchId,
                sheetKey: 'sheet_b',
                data: makeSheet('sheet_b', '甲表', 1, 2, ['乙表']),
                event: { filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [] },
                timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 7, afterSeq: 0 },
              },
            },
          ],
        },
      },
    };
    write();
    const afterSwap = await cold(true);
    expect(Object.keys(afterSwap).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b']);
    expect(afterSwap.sheet_a.name).toBe('乙表');
    expect(afterSwap.sheet_b.name).toBe('甲表');
    expect(values(afterSwap.sheet_a)).toEqual(['甲数据1']);
    expect(values(afterSwap.sheet_b)).toEqual(['乙数据1']);
  });

  it('B-1B：同一次保存内链式改名（表1 A→B 且 表2 B→C，编辑器保存），表2不得被表1吞并', async () => {
    host.id += '-chain-editor';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('A表', 'B表', 6);
    advance(8);
    write();
    await cold();

    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_b');
    useVisualizerConfigEditing().renameSheet('C表');
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('B表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const after = await cold(true);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b']);
    expect(after.sheet_a.name).toBe('B表');
    expect(after.sheet_b.name).toBe('C表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
  });

  // 经理裁定（用户 2026-12-28 确认）：手工拼帧，真实保存路径不会写出该形态（useVisualizerSave 1281、persist 6907-6926、reconciler 805-827 会清理冲突别名），不修。
  it.skip('B-1B-replay：同批次带旧别名的链式改名帧（sheet_a A→B 且 sheet_b B→C）严格回放，表2不得被表1吞并', async () => {
    host.id += '-chain-frame-replay';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('A表', 'B表', 6);
    advance(8);
    const batchId = 'batch-chain-abc';
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        storageFrame: {
          version: 2,
          headRevision: 'rev-chain-abc',
          logEntries: [],
          sheetTimelineEvents: [
            {
              ordinal: 0,
              checkpoint: {
                kind: 'sheet_full', reason: 'schema_change', createdAt: 2, commitBatchId: batchId,
                sheetKey: 'sheet_a',
                data: makeSheet('sheet_a', 'B表', 0, 1, ['A表']),
                event: { filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [] },
                timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 7, afterSeq: 0 },
              },
            },
            {
              ordinal: 1,
              checkpoint: {
                kind: 'sheet_full', reason: 'schema_change', createdAt: 2, commitBatchId: batchId,
                sheetKey: 'sheet_b',
                data: makeSheet('sheet_b', 'C表', 1, 2, ['B表']),
                event: { filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [] },
                timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 7, afterSeq: 0 },
              },
            },
          ],
        },
      },
    };
    write();
    const after = await cold(true);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b']);
    expect(after.sheet_a.name).toBe('B表');
    expect(after.sheet_b.name).toBe('C表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
  });

  it('B-1C：单表多次改名链 A→B→C 后新建同名 A 与 B（编辑器保存），分别从首楼追平且原表保留 C 与历史行', async () => {
    host.id += '-abc-recreate';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('A表', '留存表', 6);

    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    // 第 8 楼：A表 → B表
    advance(8);
    write();
    await cold();
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('B表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 第 10 楼：B表 → C表，同时新建同名 A表 与 B表
    advance(10);
    write();
    await cold();
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('C表');
    useVisualizerData().addSheet('A表');
    const newKeyA = useVisualizerStore().currentSheetKey!;
    useVisualizerData().addSheet('B表');
    const newKeyB = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const beforeCatchUp = await cold(true);
    expect(beforeCatchUp.sheet_a.name).toBe('C表');
    expect(values(beforeCatchUp.sheet_a)).toEqual(['甲数据1']);
    expect(beforeCatchUp[newKeyA].name).toBe('A表');
    expect(beforeCatchUp[newKeyB].name).toBe('B表');

    // 对两张新建同名表从首楼追平（跨越第 6 楼存档合并）
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys, tableData }) =>
      `<tableEdit><!--\n${targetSheetKeys.flatMap((key: string) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)).split('\n').slice(1, -1)
      ).join('\n')}\n--></tableEdit>`);
    const out = await orchestrateManualCatchUp_ACU([newKeyA, newKeyB], refresh);
    expect(out.success, out.error).toBe(true);

    const final = await cold(true);
    expect(final.sheet_a.name).toBe('C表');
    expect(values(final.sheet_a)).toEqual(['甲数据1']);
    expect(final[newKeyA].name).toBe('A表');
    expect(final[newKeyB].name).toBe('B表');
    expect(values(final[newKeyA])).toEqual(Array.from({ length: 10 }, (_, i) => `${newKeyA}-${i + 1}`));
    expect(values(final[newKeyB])).toEqual(Array.from({ length: 10 }, (_, i) => `${newKeyB}-${i + 1}`));
  });

  it('B-1D：一次编辑器保存里对同表连续改名 A→B→C，历史归属与冷启动回放一致', async () => {
    host.id += '-multi-rename-once';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('A表', '乙表', 6);
    advance(8);
    write();
    await cold();

    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('B表');
    useVisualizerConfigEditing().renameSheet('C表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);

    const after = await cold(true);
    expect(after.sheet_a.name).toBe('C表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(history('sheet_a').introductionFloor).toBeUndefined();
    expect(history('sheet_a').lastCompletedAiFloor).toBe(6);
  });

  it('B-1E：旧存档无 commitBatchId 按别名归并 + 热路径换键归并（不经冷启动直接追平）不误伤', async () => {
    host.id += '-legacy-alias-rekey';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedTwoSheets('原名甲', '乙表', 6);

    // 1. 构造无 commitBatchId 的旧存档换键+别名 sheet_rebase 事件（模拟旧模板换键归并）
    advance(8);
    const frame8: any = {
      version: 2,
      headRevision: 'legacy-alias-merge',
      logEntries: [],
      sheetTimelineEvents: [{
        ordinal: 0,
        checkpoint: {
          kind: 'sheet_full',
          reason: 'schema_change',
          createdAt: 2,
          sheetKey: 'sheet_legacy_newkey',
          data: makeSheet('sheet_legacy_newkey', '新名甲', 0, 1, ['原名甲']),
          event: { filledSheetKeys: [], changedSheetKeys: ['sheet_legacy_newkey'], groupKeys: [] },
          timeline: { kind: 'sheet_rebase', activateAtMessageIndex: 7, afterSeq: 0 },
        },
      }],
    };
    host.chat[7].TavernDB_ACU_IsolatedData = { '': { storageFrame: frame8 } };
    write();
    const afterLegacy = await cold(true);
    // 旧键 sheet_a 必须按别名「原名甲」被归并，且原有行保留，不产生双表
    const keys = Object.keys(afterLegacy).filter(k => k.startsWith('sheet_'));
    expect(keys).toHaveLength(2);
    const mergedKey = keys.find(k => k !== 'sheet_b')!;
    expect(afterLegacy[mergedKey].name).toBe('新名甲');
    expect(values(afterLegacy[mergedKey])).toEqual(['甲数据1']);

    // 2. 热路径（不经冷启动）：再用新键 sheet_hot_rekey 同名归并「新名甲」并立刻一键追平
    advance(10);
    await applyTemplate({
      sheet_hot_rekey: makeSheet('sheet_hot_rekey', '新名甲', 0, 1),
      sheet_b: makeSheet('sheet_b', '乙表', 1, 2),
    });
    // 热路径不调用 cold()，直接读当前内存并追平
    const hotKeys = Object.keys(runtime.currentJsonTableData_ACU!).filter(k => k.startsWith('sheet_'));
    expect(hotKeys).toHaveLength(2);
    const hotMergedKey = hotKeys.find(k => k !== 'sheet_b')!;
    expect(values(runtime.currentJsonTableData_ACU![hotMergedKey])).toEqual(['甲数据1']);
    // 决定 6：换键归并不算新表，不得从第 1 楼回补，只能从上次进度 6 之后（7..10）填
    expect(history(hotMergedKey).introductionFloor).toBeUndefined();

    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `热追平-${n}`)));
    const caught = await orchestrateManualCatchUp_ACU([hotMergedKey], refresh);
    expect(caught.success, caught.error).toBe(true);
    expect(host.respond.mock.calls.flatMap(([input]) => input.floors)).toEqual([7, 8, 9, 10]);

    const final = await cold(true);
    expect(values(final[hotMergedKey])).toEqual(['甲数据1', '热追平-7', '热追平-8', '热追平-9', '热追平-10']);
    // 同时检查原有数据写入后再冷启动未丢失
    const d10 = await replay(true);
    d10[hotMergedKey].content.push(['99', '手工行']);
    const saved = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 9, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 9),
      afterData: d10 as any, strictSave: true,
      filledSheetKeys: [], candidateChangedSheetKeys: [hotMergedKey],
      operations: [{ kind: 'row_upsert', sheetKey: hotMergedKey, rowId: '99', cells: ['99', '手工行'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: hotMergedKey }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved.saved, saved.error).toBe(true);
    expect(values(await cold(true).then(d => d[hotMergedKey]))).toContain('手工行');
  });
});
