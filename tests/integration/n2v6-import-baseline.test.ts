// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import {
  buildCurrentTableCheckpoint_ACU,
  restoreTableCheckpointToLatestAi_ACU,
} from '../../src/service/table/table-checkpoint-transfer';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { importTableJsonThroughCommit_ACU } from '../../src/service/table/table-import-service';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v6-import-baseline',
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
    get chatMetadata() { return host.chatMetadata; },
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
const empty = '<tableEdit><!--\n--></tableEdit>';
const frameAt = (floor: number) => host.chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(name: 'A' | 'B' | 'C') {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = 'ABC'.indexOf(name);
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
    },
    updateConfig: { groupId: orderNo + 1, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 },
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

describe.each(['native', 'sqlite'] as const)('N2V6 改法 1（导入起点/加入层与压缩）对抗复核 (%s)', mode => {
  const disk = `tests/integration/.n2v6-baseline-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));
  let caseSeq = 0;

  beforeEach(() => {
    caseSeq += 1;
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v6-baseline-${mode}-${caseSeq}`;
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
      vectorMemoryEnabled: false, tableMaxRetries: 1, retainRecentLayers: 2,
      manualUpdateBatchSize: 4, manualUpdateContextDepth: 16, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  async function cold(strict = false) {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    const reload = await reloadStorageProvider();
    expect(reload.ok, reload.error).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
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

  async function seedArchiveAt(floor = 10) {
    advance(floor);
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', '原A1']);
    b.content.push(['1', '原B1']);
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
    await cold(true);
  }

  async function addNewSheetAndDeleteBAt12() {
    await seedArchiveAt(10);
    advance(12);
    write();
    await cold(true);

    const toasts = () => useToastStore().items.map(item => item.text).join('；');
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerData().deleteSheet('sheet_b');
    useVisualizerData().addSheet('新表C');
    const newKeyC = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);
    expect(frameAt(12)?.checkpoint?.kind).toBe('full');
    expect(frameAt(12)?.checkpoint?.scheduleSummary?.[newKeyC]?.introductionFloor).toBe(12);
    expect(frameAt(12)?.checkpoint?.scheduleSummary?.[newKeyC]?.lastImportBaselineAiFloor).toBe(12);
    return newKeyC;
  }

  it('1-A（真实写入路径）：12 楼同次「新增新表 + 硬删他表」生成完整存档 → 压缩清掉 12 楼之前及 12 楼 → 新楼层触发自动填表不得回头从首楼补齐', async () => {
    const newKeyC = await addNewSheetAndDeleteBAt12();

    // retainRecentLayers=2, buffer=20 -> 36 楼时 anchor 在 35-21=14（floor 15），12 楼及之前将被彻底清掉
    advance(36);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(10)).toBeUndefined();
    expect(frameAt(12)).toBeUndefined();

    // 推进到 38 楼，触发自动填表计划
    advance(38);
    write();
    const d38 = await cold(true);
    const cHist = history(newKeyC);
    expect(cHist.introductionFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.lastImportBaselineAiFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.lastCompletedAiFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);

    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d38, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === newKeyC);
    expect(cAuto).toBeDefined();
    // 索引 0-based：12 楼是 index 11，12 楼之后应从 floor 13（index 12）起，绝不能从 floor 1（index 0）补齐
    expect(Math.min(...cAuto!.indices), `auto indices=${JSON.stringify(cAuto!.indices)}`).toBe(12);
    expect(cAuto!.indices.length).toBe(38 - 12);
  });

  it('1-B（真实写入路径）：同一场景（12 楼同次加表+删表 → 压缩清掉 12 楼）换成一键追平，无记录新表必须从首楼补齐且中途停续跑不漏不重', async () => {
    const newKeyC = await addNewSheetAndDeleteBAt12();

    advance(36);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(12)).toBeUndefined();

    advance(38);
    write();
    await cold(true);

    runtime.settings_ACU.manualUpdateBatchSize = 6;
    const stop = new AbortController();
    const firstFloors: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (host.respond.mock.calls.length === 3) {
        stop.abort();
        return empty;
      }
      firstFloors.push([...floors]);
      return insertForTable(tableData, newKeyC, floors.map((n: number) => `C-${n}`));
    });
    const p1 = await orchestrateManualCatchUp_ACU([newKeyC], refresh, { abortController: stop });
    expect(p1.outcome, p1.error).toBe('stopped');
    await cold(true);

    const resumedFloors: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      resumedFloors.push([...floors]);
      return insertForTable(tableData, newKeyC, floors.map((n: number) => `C-${n}`));
    });
    const p2 = await orchestrateManualCatchUp_ACU([newKeyC], refresh);
    expect(p2.success, p2.error).toBe(true);

    const allRequested = [...firstFloors.flat(), ...resumedFloors.flat()];
    expect(allRequested, `first=${JSON.stringify(firstFloors)} resumed=${JSON.stringify(resumedFloors)}`).toEqual(
      Array.from({ length: 38 }, (_, i) => i + 1),
    );
    const final = await cold(true);
    expect(values(final[newKeyC]).length).toBe(38);
    expect(history(newKeyC).lastCompletedAiFloor).toBe(38);
  });

  it('1-C（真实写入路径）：12 楼同次加表+删表，压缩前已填过 13..16 楼，压缩清掉 12 楼后自动填表与一键追平均从 17 起且不清空旧数据', async () => {
    const newKeyC = await addNewSheetAndDeleteBAt12();

    // 推进到 16 楼并给新表填过 13..16（通过真实自动/追平先补或先填）
    advance(16);
    write();
    await cold(true);
    // 用追平把 1..16 都填满，或者先模拟填到 16 楼（真实追平写入路径）
    runtime.settings_ACU.manualUpdateBatchSize = 4;
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) =>
      insertForTable(tableData, newKeyC, floors.map((n: number) => `pre-${n}`)));
    expect((await orchestrateManualCatchUp_ACU([newKeyC], refresh)).success).toBe(true);
    await cold(true);
    expect(history(newKeyC).lastTrackedUpdateAiFloor).toBe(16);

    // 推进到 40 楼并压缩清掉 12 楼（保留 2 + 20 缓冲 = 22，anchor=floor 19，12 楼和 16 楼都进入新完整存档）
    advance(40);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(12)).toBeUndefined();
    expect(frameAt(16)).toBeUndefined();

    // 自动填表：应从 17 起（index 16）
    const d40 = await cold(true);
    const cHist = history(newKeyC);
    expect(cHist.lastTrackedUpdateAiFloor).toBe(16);
    expect(cHist.lastCompletedAiFloor).toBe(16);
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d40, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === newKeyC);
    expect(cAuto).toBeDefined();
    expect(Math.min(...cAuto!.indices)).toBe(16);

    // 一键追平：也必须从 17 起，不得回头补 1..16
    const requested: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      requested.push([...floors]);
      return insertForTable(tableData, newKeyC, floors.map((n: number) => `post-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU([newKeyC], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested.flat()).toEqual(Array.from({ length: 24 }, (_, i) => i + 17));
    const final = await cold(true);
    expect(values(final[newKeyC])).toContain('pre-16');
    expect(values(final[newKeyC])).toContain('post-40');
  });

  it('1-D1（真实写入路径 — Checkpoint 导入）：真实导入楼层恰好等于新表加入层（12 楼），导入起点不得误判为加入层，一键追平不回补 1..12', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);
    expect(history('sheet_c').introductionFloor).toBe(12);

    // 先通过真实存储 provider 放入待导出数据并导出合法 Checkpoint 文件，再回滚回 12 楼空表态后用 Checkpoint 真实导入
    const cur = await replay(true);
    cur.sheet_c.content.push(['1', '导入C1']);
    runtime._set_currentJsonTableData_ACU(cur);
    const { getStorageProvider } = await import('../../src/service/table/table-storage-strategy');
    await getStorageProvider().replaceAllData?.(cur as any);
    const cp = buildCurrentTableCheckpoint_ACU();
    await cold(true);
    const restored = await restoreTableCheckpointToLatestAi_ACU(cp);
    expect(restored.success, restored.error).toBe(true);
    await cold(true);

    // 推进到 16 楼
    advance(16);
    write();
    const d16 = await cold(true);
    const cHist = history('sheet_c');
    expect(cHist.lastImportBaselineAiFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.introductionFloor, `cHist=${JSON.stringify(cHist)}`).toBeUndefined();

    // 自动填表与一键追平都必须从 13 起，不回补 1..12
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d16, { autoUpdateFrequency: 1, updateBatchSize: 4 }, '');
    const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');
    expect(Math.min(...cAuto!.indices)).toBe(12);

    const requested: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      requested.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested.flat()).toEqual([13, 14, 15, 16]);
    const final = await cold(true);
    expect(values(final.sheet_c)).toEqual(['导入C1', 'C-13', 'C-14', 'C-15', 'C-16']);
  });

  it('1-D2（真实写入路径 — JSON 导入）：已有存档聊天下，12 楼加入新表 C 并在同 12 楼用 JSON 导入数据，一键追平不回补 1..12', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);
    expect(history('sheet_c').introductionFloor).toBe(12);

    // 在同一 12 楼执行真实 JSON 导入（importTableJsonThroughCommit_ACU）
    const cur = await replay(true);
    cur.sheet_c.content.push(['1', 'JSON导入C1']);
    const imported = await importTableJsonThroughCommit_ACU(JSON.stringify(cur));
    expect(imported.success, imported.error).toBe(true);
    await cold(true);

    // 推进到 16 楼
    advance(16);
    write();
    await cold(true);
    const cHist = history('sheet_c');

    const requested: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      requested.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested.flat(), `cHist=${JSON.stringify(cHist)}`).toEqual([13, 14, 15, 16]);
    expect(cHist.lastImportBaselineAiFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.introductionFloor, `cHist=${JSON.stringify(cHist)}`).toBeUndefined();
    const final = await cold(true);
    expect(values(final.sheet_c)).toContain('JSON导入C1');
  });
});
