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
import { getV2ImportBaselineAiFloor_ACU } from '../../src/service/table/table-import-baseline';
import { importTableJsonThroughCommit_ACU } from '../../src/service/table/table-import-service';
import { disposeStorageProvider, getCurrentProviderMode, getStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import {
  executeCardUpdateCore_ACU,
  orchestrateManualCatchUp_ACU,
  orchestrateManualUpdate_ACU,
  processUpdatesBatch_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import {
  captureNativeSwipeTableIntent_ACU,
  registerNativeSwipeTableCandidate_ACU,
  restoreNativeSwipeTableCandidate_ACU,
} from '../../src/service/table/native-swipe-table';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v7-json-import',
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
const frameAt = (floor: number) => host.chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) {
    const num = host.chat.length + 1;
    host.chat.push({ is_user: false, mes: String(num), swipes: [String(num)], swipe_id: 0 });
  }
}

function makeSheet(name: string, uid?: string, orderNo = 0) {
  const key = uid || `sheet_${name.toLowerCase()}`;
  return {
    uid: key,
    name,
    orderNo,
    content: [['row_id', '名称']],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${key} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT -- 名称\n);`,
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

describe.each(['native', 'sqlite'] as const)('N2V7 重点 A（JSON 导入识别与跨操作对抗复核）(%s)', mode => {
  const disk = `tests/integration/.n2v7-json-import-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));
  let caseSeq = 0;

  beforeEach(() => {
    caseSeq += 1;
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v7-json-import-${mode}-${caseSeq}`;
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
    const a = makeSheet('A', 'sheet_a', 0);
    const b = makeSheet('B', 'sheet_b', 1);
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

  it('A-1a（真实写入路径）：重填 A 期间的清理与写入不得抹掉新表 C 的加入层，自动填表从加入层之后开始', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);
    expect(history('sheet_c').introductionFloor).toBe(12);

    advance(14);
    write();
    await cold(true);

    // 真实路径：手动重填 sheet_a
    const processUpdates = (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(
      indices,
      type,
      options,
      (messages, index, kind, silent, targetKeys, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress),
    );
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `重填A-${n}`)));
    const refillRes = await orchestrateManualUpdate_ACU(
      ['sheet_a'],
      processUpdates,
      refresh,
      { clearBeforeUpdate: true },
    );
    expect(refillRes.success, refillRes.error).toBe(true);
    const d14 = await cold(true);

    const cHist = history('sheet_c');
    expect(cHist.introductionFloor).toBe(12);
    expect(cHist.lastImportBaselineAiFloor).toBe(12);
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d14, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');
    expect(cAuto).toBeDefined();
    expect(Math.min(...cAuto!.indices)).toBe(12);
  });

  it('A-1b（手工拼帧补充）：checkpoint_fallback（无 import full checkpoint）、system、manual_crud 的 data_replace 都不得认作导入', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);
    const snapshot = await replay(true);

    // 手工拼帧补充：分别注入 3 种非 JSON 导入的 data_replace 日志，验证均不触发导入识别
    const cases: Array<{ source: any; reason: any }> = [
      { source: 'import', reason: 'checkpoint_fallback' },
      { source: 'system', reason: 'import' },
      { source: 'manual_crud', reason: 'import' },
    ];
    for (const c of cases) {
      const fakeChat = structuredClone(host.chat);
      const frame = fakeChat[11].TavernDB_ACU_IsolatedData[''].storageFrame;
      frame.logEntries = [
        ...(frame.logEntries || []),
        {
          seq: (frame.logEntries?.length || 0) + 10,
          createdAt: 99,
          source: c.source,
          aiFloor: 12,
          operations: [{ kind: 'data_replace', data: structuredClone(snapshot), reason: c.reason }],
        },
      ];
      expect(getV2ImportBaselineAiFloor_ACU(frame, 'sheet_c', 12), JSON.stringify(c)).toBe(0);
      const cHist = resolveTableHistoryStateFromChat_ACU(fakeChat, {
        sheetKey: 'sheet_c', isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
      });
      expect(cHist.introductionFloor, `case=${JSON.stringify(c)} hist=${JSON.stringify(cHist)}`).toBe(12);
      expect(cHist.lastImportBaselineAiFloor, `case=${JSON.stringify(c)}`).toBe(12);

      // 推进到 14 楼验证自动填表从加入层 12 之后（index 12 = floor 13）开始
      fakeChat.push({ is_user: false, mes: '13' }, { is_user: false, mes: '14' });
      const autoPlan = buildAutoUpdatePlan_ACU(fakeChat, snapshot, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
      const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');
      expect(cAuto, `case=${JSON.stringify(c)}`).toBeDefined();
      expect(Math.min(...cAuto!.indices), `case=${JSON.stringify(c)}`).toBe(12);
    }
  });

  it('A-2（真实写入路径）：JSON 导入只包含 A 表时，同层新加的 C 表仍然算新表（一键追平从首楼补齐，自动填表从 13 起）', async () => {
    await seedArchiveAt(10);
    advance(12);
    write();
    await cold(true);

    // 12 楼先做只含 sheet_a 的 JSON 导入
    const onlyA = { mate, sheet_a: makeSheet('A', 'sheet_a', 0) };
    onlyA.sheet_a.content.push(['1', '导入A1']);
    const imported = await importTableJsonThroughCommit_ACU(JSON.stringify(onlyA));
    expect(imported.success, imported.error).toBe(true);
    await cold(true);

    // 同 12 楼加入新表 C
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_c: makeSheet('C', 'sheet_c', 1),
    });
    await cold(true);

    advance(16);
    write();
    const d16 = await cold(true);

    const aHist = history('sheet_a');
    const cHist = history('sheet_c');
    expect(aHist.lastImportBaselineAiFloor).toBe(12);
    expect(aHist.introductionFloor).toBeUndefined();
    expect(cHist.introductionFloor).toBe(12);
    expect(cHist.lastImportBaselineAiFloor).toBe(12);

    // 自动填表：C 从 13 起（index 12）
    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d16, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');
    expect(Math.min(...cAuto!.indices)).toBe(12);

    // 一键追平：A 从 13 起，C 从首楼 1 起
    const seen: Record<string, number[]> = { sheet_a: [], sheet_c: [] };
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      seen[key].push(...floors);
      return insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_c'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(seen.sheet_a).toEqual([13, 14, 15, 16]);
    expect(seen.sheet_c).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it('A-3a（真实写入路径）：JSON 导入后再改名，导入起点跟着表身份走（追平不回补 1..12）', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);

    const cur = await replay(true);
    cur.sheet_c.content.push(['1', '导入C1']);
    expect((await importTableJsonThroughCommit_ACU(JSON.stringify(cur))).success).toBe(true);
    await cold(true);

    // 14 楼通过可视化编辑器改名 C -> C改名
    advance(14);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_c');
    useVisualizerStore().tempData!.sheet_c.name = 'C改名';
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    await cold(true);

    advance(16);
    write();
    await cold(true);
    const cHist = history('sheet_c');
    expect(cHist.lastImportBaselineAiFloor, `cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.introductionFloor, `cHist=${JSON.stringify(cHist)}`).toBeUndefined();

    const requested: number[] = [];
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      requested.push(...floors);
      return insertForTable(tableData, key, floors.map((n: number) => `C改-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested).toEqual([13, 14, 15, 16]);
    const final = await cold(true);
    expect(values(final.sheet_c)).toEqual(['导入C1', 'C改-13', 'C改-14', 'C改-15', 'C改-16']);
  });

  it('A-3b（真实写入路径）：JSON 导入后再换键归并，导入起点跟着表身份走（追平不回补 1..12）', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);

    const cur = await replay(true);
    cur.sheet_c.content.push(['1', '导入C1']);
    expect((await importTableJsonThroughCommit_ACU(JSON.stringify(cur))).success).toBe(true);
    await cold(true);

    // 14 楼应用换键后的模板（表名仍为 C，但模板键换成 sheet_c_rekey）
    advance(14);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c_rekey: makeSheet('C', 'sheet_c_rekey', 2),
    });
    const d14 = await cold(true);
    const activeCKey = Object.keys(d14).find(k => k.startsWith('sheet_') && d14[k].name === 'C')!;
    expect(activeCKey).toBeDefined();

    advance(16);
    write();
    await cold(true);
    const cHist = history(activeCKey);
    expect(cHist.lastImportBaselineAiFloor, `key=${activeCKey} cHist=${JSON.stringify(cHist)}`).toBe(12);
    expect(cHist.introductionFloor, `key=${activeCKey} cHist=${JSON.stringify(cHist)}`).toBeUndefined();

    const requested: number[] = [];
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      requested.push(...floors);
      return insertForTable(tableData, key, floors.map((n: number) => `C换键-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU([activeCKey], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested).toEqual([13, 14, 15, 16]);
  });

  it('A-4a（真实写入路径）：压缩删除 JSON 导入层（12 楼）后，导入起点必须保留且与 Checkpoint 导入压缩一致', async () => {
    // 路径 1：JSON 导入（含已有表 sheet_a 与新表 sheet_c）+ 压缩清掉 12 楼
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);

    const cur = await replay(true);
    cur.sheet_a.content.push(['2', 'JSON导入A2']);
    cur.sheet_c.content.push(['1', 'JSON导入C1']);
    expect((await importTableJsonThroughCommit_ACU(JSON.stringify(cur))).success).toBe(true);
    await cold(true);
    expect(history('sheet_a').lastImportBaselineAiFloor).toBe(12);
    expect(history('sheet_c').lastImportBaselineAiFloor).toBe(12);

    // 推进到 36 楼触发压缩：retainRecentLayers=2 + buffer=20 => 12 楼被彻底清掉
    advance(36);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(10)).toBeUndefined();
    expect(frameAt(12)).toBeUndefined();

    advance(38);
    write();
    const d38 = await cold(true);
    const jsonAHist = history('sheet_a');
    const jsonHist = history('sheet_c');
    const jsonAutoPlan = buildAutoUpdatePlan_ACU(host.chat, d38, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const jsonCAuto = jsonAutoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');

    const jsonCatchUpFloors: number[] = [];
    runtime.settings_ACU.manualUpdateBatchSize = 10;
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      jsonCatchUpFloors.push(...floors);
      return insertForTable(tableData, key, [`C-${floors[0]}-${floors[floors.length - 1]}`]);
    });
    const jsonOut = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(jsonOut.success, jsonOut.error).toBe(true);

    // 路径 2：Checkpoint 导入 + 压缩清掉 12 楼（对照组）
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = [];
    host.chatMetadata = {};
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);

    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);

    const curCp = await replay(true);
    curCp.sheet_a.content.push(['2', 'CP导入A2']);
    curCp.sheet_c.content.push(['1', 'CP导入C1']);
    runtime._set_currentJsonTableData_ACU(curCp);
    await getStorageProvider().replaceAllData?.(curCp as any);
    const cp = buildCurrentTableCheckpoint_ACU();
    await cold(true);
    expect((await restoreTableCheckpointToLatestAi_ACU(cp)).success).toBe(true);
    await cold(true);

    advance(36);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(12)).toBeUndefined();

    advance(38);
    write();
    const d38Cp = await cold(true);
    const cpAHist = history('sheet_a');
    const cpHist = history('sheet_c');
    const cpAutoPlan = buildAutoUpdatePlan_ACU(host.chat, d38Cp, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
    const cpCAuto = cpAutoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');

    const cpCatchUpFloors: number[] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      cpCatchUpFloors.push(...floors);
      return insertForTable(tableData, key, [`C-${floors[0]}-${floors[floors.length - 1]}`]);
    });
    const cpOut = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(cpOut.success, cpOut.error).toBe(true);

    // 断言 JSON 导入与 Checkpoint 导入压缩后的基线、自动填表、追平范围完全一致
    expect(jsonAHist.lastImportBaselineAiFloor, `jsonA=${JSON.stringify(jsonAHist)} cpA=${JSON.stringify(cpAHist)}`).toBe(12);
    expect(cpAHist.lastImportBaselineAiFloor).toBe(12);
    expect(jsonHist.lastImportBaselineAiFloor, `jsonHist=${JSON.stringify(jsonHist)} cpHist=${JSON.stringify(cpHist)}`).toBe(12);
    expect(cpHist.lastImportBaselineAiFloor).toBe(12);
    expect(Math.min(...jsonCAuto!.indices), `jsonAuto=${JSON.stringify(jsonCAuto?.indices)} cpAuto=${JSON.stringify(cpCAuto?.indices)}`).toBe(12);
    expect(jsonCatchUpFloors, `jsonCatchUp=${JSON.stringify(jsonCatchUpFloors)} cpCatchUp=${JSON.stringify(cpCatchUpFloors)}`).toEqual(cpCatchUpFloors);
    expect(jsonCatchUpFloors[0]).toBe(13);
  });

  it('A-4b（真实写入路径）：滑动或删除 JSON 导入层（12 楼）后，导入状态回退合理且冷启动一致', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({
      sheet_a: makeSheet('A', 'sheet_a', 0),
      sheet_b: makeSheet('B', 'sheet_b', 1),
      sheet_c: makeSheet('C', 'sheet_c', 2),
    });
    await cold(true);

    // 12 楼真实滑动与删除导入层测试
    const msg12 = host.chat[11];
    msg12.swipes = ['12-原'];
    msg12.swipe_id = 0;
    msg12.mes = '12-原';
    const scope = { chatKey: host.id, isolationKey: '', isCurrent: () => true };

    const cur = await replay(true);
    cur.sheet_c.content.push(['1', 'JSON导入C1']);
    expect((await importTableJsonThroughCommit_ACU(JSON.stringify(cur))).success).toBe(true);
    await cold(true);
    expect(history('sheet_c').lastImportBaselineAiFloor).toBe(12);
    expect(history('sheet_c').introductionFloor).toBeUndefined();

    // 切到新候选（12 楼发生过 import，归档为 invalidate_only；滑动不应损坏状态或复活错误归档）
    const intent = captureNativeSwipeTableIntent_ACU(host.chat, 11);
    msg12.swipes.push('12-新');
    msg12.swipe_id = 1;
    msg12.mes = '12-新';
    if (intent) {
      const regRes = await registerNativeSwipeTableCandidate_ACU(scope, intent);
      expect(['noop', 'updated', 'invalidated', 'skipped']).toContain(regRes);
    }
    const swipeResult = await restoreNativeSwipeTableCandidate_ACU(scope, 11);
    expect(['noop', 'updated', 'invalidated', 'skipped', 'unchanged']).toContain(swipeResult);

    // 真实删除导入所在层（12 楼整楼删除），退回到 10 楼存档态
    host.chat.splice(11, 1);
    write();
    const afterDelete = await cold(true);
    expect(afterDelete.sheet_c).toBeUndefined();
    expect(history('sheet_c').lastImportBaselineAiFloor).toBe(0);
    expect(history('sheet_c').introductionFloor).toBeUndefined();
  });

  it('A-5（真实写入路径）：未压缩下 JSON 导入与 Checkpoint 导入在历史进度、自动填表、一键追平与冷启动结果一致', async () => {
    const runFlow = async (kind: 'json' | 'checkpoint') => {
      disposeStorageProvider();
      clearLiveReplayCache_ACU();
      host.chat = [];
      host.chatMetadata = {};
      runtime._set_allChatMessages_ACU(host.chat);
      runtime._set_currentJsonTableData_ACU(null);

      await seedArchiveAt(10);
      advance(12);
      await applyTemplate({
        sheet_a: makeSheet('A', 'sheet_a', 0),
        sheet_b: makeSheet('B', 'sheet_b', 1),
        sheet_c: makeSheet('C', 'sheet_c', 2),
      });
      await cold(true);

      const cur = await replay(true);
      cur.sheet_c.content.push(['1', '导入C1']);
      if (kind === 'json') {
        expect((await importTableJsonThroughCommit_ACU(JSON.stringify(cur))).success).toBe(true);
      } else {
        runtime._set_currentJsonTableData_ACU(cur);
        await getStorageProvider().replaceAllData?.(cur as any);
        const cp = buildCurrentTableCheckpoint_ACU();
        await cold(true);
        expect((await restoreTableCheckpointToLatestAi_ACU(cp)).success).toBe(true);
      }
      await cold(true);

      advance(16);
      write();
      const d16 = await cold(true);
      const hist = history('sheet_c');
      const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d16, { autoUpdateFrequency: 2, updateBatchSize: 4 }, '');
      const autoIndices = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c')?.indices ?? [];

      const catchUpFloors: number[] = [];
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        catchUpFloors.push(...floors);
        return insertForTable(tableData, key, floors.map((n: number) => `C-${n}`));
      });
      expect((await orchestrateManualCatchUp_ACU(['sheet_c'], refresh)).success).toBe(true);
      const final = await cold(true);
      return {
        importBaseline: hist.lastImportBaselineAiFloor,
        introductionFloor: hist.introductionFloor,
        completed: hist.lastCompletedAiFloor,
        autoIndices,
        catchUpFloors,
        rows: values(final.sheet_c),
      };
    };

    const jsonRes = await runFlow('json');
    const cpRes = await runFlow('checkpoint');
    expect(jsonRes).toEqual(cpRes);
    expect(jsonRes.importBaseline).toBe(12);
    expect(jsonRes.introductionFloor).toBeUndefined();
    expect(jsonRes.catchUpFloors).toEqual([13, 14, 15, 16]);
    expect(jsonRes.rows).toEqual(['导入C1', 'C-13', 'C-14', 'C-15', 'C-16']);
  });
});
