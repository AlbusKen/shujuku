// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import {
  executeCardUpdateCore_ACU,
  orchestrateManualCatchUp_ACU,
  processGroupedRuntimeChunk_ACU,
  processUpdatesBatch_ACU,
} from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { ensureChatSheetGuideSeeded_ACU, getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v7-catchup-seed-reveal',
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
const values = (table: any) => table.content.slice(1).map((row: any[]) => row[1]);
const rowIds = (table: any) => table.content.slice(1).map((row: any[]) => row[0]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(
  name: 'A' | 'B' | 'C',
  extraCols: Array<{ header: string; sql: string; def?: string }> = [],
  seedRows?: string[][],
) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = 'ABC'.indexOf(name);
  const colLines = [
    ' row_id INTEGER PRIMARY KEY, -- 行号',
    ` name TEXT${extraCols.length ? ',' : ''} -- 名称`,
    ...extraCols.map((c, idx) => ` ${c.sql} TEXT${c.def !== undefined ? ` DEFAULT '${c.def}'` : ''}${idx < extraCols.length - 1 ? ',' : ''} -- ${c.header}`),
  ];
  return {
    uid,
    name,
    orderNo,
    content: [['row_id', '名称', ...extraCols.map(c => c.header)], ...(seedRows ? seedRows.map(r => [...r]) : [])],
    sourceData: {
      note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n${colLines.join('\n')}\n);`,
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

async function applyTemplate(tables: Record<string, any>, dataMode: 'seed' | 'replace' | 'merge' = 'seed') {
  const res = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode, destructiveChangeConfirmed: true,
  });
  expect(res.saved, res.error).toBe(true);
}

describe('N2V7 重点 B（追平缺表只补表头 / seedRows / 隐藏恢复加列变体 / pendingColumns）对抗复核', () => {
  const activeDisks: string[] = [];

  async function initEnv(mode: 'native' | 'sqlite', tag: string) {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    const activeDisk = `tests/integration/.n2v7-seed-reveal-${process.pid}-${mode}-${tag}.json`;
    activeDisks.push(activeDisk);
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v7-seed-reveal-${mode}-${tag}`;
    host.template = '';
    host.respond.mockReset();
    const write = () => writeFileSync(activeDisk, JSON.stringify(host.chat));
    const read = () => JSON.parse(readFileSync(activeDisk, 'utf8'));
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true,
      vectorMemoryEnabled: false, tableMaxRetries: 1, retainRecentLayers: 2,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 16, maxConcurrentGroups: 1,
      autoUpdateEnabled: true, autoUpdateFrequency: 2, autoUpdateThreshold: 0,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });

    const cold = async (strict = false) => {
      storageStrategy.disposeStorageProvider();
      clearLiveReplayCache_ACU();
      host.chat = read();
      runtime._set_allChatMessages_ACU(host.chat);
      runtime._set_currentJsonTableData_ACU(null);
      await refresh();
      const reload = await storageStrategy.reloadStorageProvider();
      expect(reload.ok, reload.error).toBe(true);
      expect(storageStrategy.getCurrentProviderMode()).toBe(mode);
      return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
    };

    const insertForTable = (tableData: Record<string, any>, key: string, names: string[], extraColVals: string[] = []) => {
      const order = getSortedSheetKeys_ACU(tableData);
      const sheet = tableData[key];
      const ddl = sheet.sourceData.ddl;
      const sqlTable = parseDDLTableName(ddl);
      const cols = parseDDLColumnNames(ddl);
      const visibleCols = Array.isArray(sheet.content?.[0]) ? sheet.content[0].length : cols.length;
      const extraCount = Math.min(Math.max(0, visibleCols - 2), Math.max(0, cols.length - 2), extraColVals.length);
      return `<tableEdit><!--\n${names.map(name => {
        if (mode === 'sqlite') {
          const usedCols = [cols[1], ...cols.slice(2, 2 + extraCount)];
          const usedVals = [name, ...extraColVals.slice(0, extraCount)];
          return `INSERT INTO ${sqlTable}(${usedCols.join(',')}) VALUES(${usedVals.map(v => `'${v}'`).join(',')});`;
        }
        const obj: Record<string, string> = { '0': name };
        for (let i = 0; i < extraCount; i += 1) obj[String(i + 1)] = extraColVals[i];
        return `insertRow(${order.indexOf(key)},${JSON.stringify(obj)})`;
      }).join('\n')}\n--></tableEdit>`;
    };

    const seedArchive = async (floor: number, sheets: Record<string, any>) => {
      advance(floor);
      const data = { mate, ...sheets };
      host.template = JSON.stringify(data);
      _set_TABLE_TEMPLATE_ACU(host.template);
      const scheduleSummary: Record<string, any> = {};
      for (const key of Object.keys(sheets)) scheduleSummary[key] = { lastFilledAiFloor: floor };
      const root = buildCanonicalFullCheckpoint_ACU({ data: data as any, reason: 'init', createdAt: 1, scheduleSummary });
      if (!root.checkpoint) throw new Error(root.error);
      writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: floor - 1, isolationKey: '', checkpoint: root.checkpoint });
      write();
      await cold(true);
    };

    return { write, cold, insertForTable, seedArchive };
  }

  afterEach(() => {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    while (activeDisks.length > 0) {
      const file = activeDisks.pop();
      if (file) rmSync(file, { force: true });
    }
    vi.restoreAllMocks();
  });

  it('B-1a（跨存档层，native & sqlite）：带初始行(seedRows)的新表做一键追平（决定 6 从首楼补齐），初始行应当正好出现一次', async () => {
    const seedCountByMode: Record<'native' | 'sqlite', { rows: string[]; seedCount: number }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b1a-cross');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(6, { sheet_a: a });

      // 10 楼以 dataMode:'seed' 加入带初始行 ['1', '种子NPC'] 的新表 C
      advance(10);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_c: makeSheet('C', [], [['1', '种子NPC']]),
      }, 'seed');
      await cold(true);

      // 12 楼一键追平新表 C（1..12 跨过 6 楼存档）
      advance(12);
      write();
      await cold(true);

      runtime.settings_ACU.manualUpdateBatchSize = 2;
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `C-${n}`)));
      const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      const final = await cold(true);
      const rows = values(final.sheet_c);
      seedCountByMode[mode] = { rows, seedCount: rows.filter((v: string) => v === '种子NPC').length };
    }

    expect(seedCountByMode.native.seedCount, `native rows=${JSON.stringify(seedCountByMode.native.rows)}`).toBe(1);
    expect(seedCountByMode.sqlite.seedCount, `sqlite rows=${JSON.stringify(seedCountByMode.sqlite.rows)}`).toBe(1);
  });

  it('B-1b（不跨存档层但历史分批，native & sqlite）：1 楼存档、4 楼加带 seedRows 新表 C、6 楼分批追平，初始行应当正好出现一次', async () => {
    const seedCountByMode: Record<'native' | 'sqlite', { rows: string[]; seedCount: number }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b1b-nocross-multi');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(1, { sheet_a: a });

      advance(4);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_c: makeSheet('C', [], [['1', '种子NPC']]),
      }, 'seed');
      await cold(true);

      advance(6);
      write();
      await cold(true);

      runtime.settings_ACU.manualUpdateBatchSize = 2;
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `C-${n}`)));
      const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      const final = await cold(true);
      const rows = values(final.sheet_c);
      seedCountByMode[mode] = { rows, seedCount: rows.filter((v: string) => v === '种子NPC').length };
    }

    expect(seedCountByMode.native.seedCount, `native rows=${JSON.stringify(seedCountByMode.native.rows)}`).toBe(1);
    expect(seedCountByMode.sqlite.seedCount, `sqlite rows=${JSON.stringify(seedCountByMode.sqlite.rows)}`).toBe(1);
  });

  it('B-1c（不跨存档层单批落最新层，native & sqlite）：1 楼存档、4 楼加带 seedRows 新表 C、4 楼立即单批追平，初始行应当正好出现一次', async () => {
    const seedCountByMode: Record<'native' | 'sqlite', { rows: string[]; seedCount: number }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { cold, insertForTable, seedArchive } = await initEnv(mode, 'b1c-nocross-single');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(1, { sheet_a: a });

      advance(4);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_c: makeSheet('C', [], [['1', '种子NPC']]),
      }, 'seed');
      await cold(true);

      runtime.settings_ACU.manualUpdateBatchSize = 4;
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `C-${n}`)));
      const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      const final = await cold(true);
      const rows = values(final.sheet_c);
      seedCountByMode[mode] = { rows, seedCount: rows.filter((v: string) => v === '种子NPC').length };
    }

    expect(seedCountByMode.native.seedCount, `native rows=${JSON.stringify(seedCountByMode.native.rows)}`).toBe(1);
    expect(seedCountByMode.sqlite.seedCount, `sqlite rows=${JSON.stringify(seedCountByMode.sqlite.rows)}`).toBe(1);
  });

  it('B-1d（对照，native & sqlite）：正常初始化与新表第一次自动填表时，初始行(seedRows)照常写入且不重复', async () => {
    for (const mode of ['native', 'sqlite'] as const) {
      const runAuto = async () => executeAutoUpdatePlan_ACU(
        buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, ''),
        runtime.settings_ACU,
        () => {},
        {
          processGroupedUpdates: mode === 'native' ? processGroupedRuntimeChunk_ACU : undefined,
          processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(
            indices,
            type,
            options,
            (messages, index, kind, silent, targetKeys, request, progress, abort) =>
              executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress),
          ),
          purgeOldLayerData: async () => {},
          loadAllChatMessages: async () => {},
          refreshData: refresh,
        } as any,
      );

      // 1) 新表第一次自动填表（已有存档聊天下中途加新表 C，推进到 12 楼自动填表）
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b1d-autofill');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(6, { sheet_a: a });

      advance(10);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_c: makeSheet('C', [], [['1', '种子NPC']]),
      }, 'seed');
      await cold(true);

      advance(12);
      write();
      await cold(true);

      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-auto-${n}`)));
      const autoRes = await runAuto();
      expect(autoRes.success, `${mode}: ${JSON.stringify(autoRes)}`).toBe(true);
      const finalAuto = await cold(true);
      const cRows = values(finalAuto.sheet_c);
      expect(cRows.filter((v: string) => v === '种子NPC').length, `${mode} auto cRows=${JSON.stringify(cRows)}`).toBe(1);

      // 2) 全新聊天正常初始化（1 条用户消息 + 2 条 AI 消息，首填自动建表，带初始行）
      const env2 = await initEnv(mode, 'b1d-first-init');
      host.chat.push({ is_user: true, mes: '开局' });
      host.chat.push({ is_user: false, mes: '1' }, { is_user: false, mes: '2' });
      const initTpl = {
        mate,
        sheet_a: makeSheet('A', [], [['1', '初始A']]),
      };
      host.template = JSON.stringify(initTpl);
      _set_TABLE_TEMPLATE_ACU(host.template);
      await ensureChatSheetGuideSeeded_ACU({ reason: 'init_chat_seedrows' });
      env2.write();
      await storageStrategy.reloadStorageProvider();
      if (mode === 'native') runtime._set_currentJsonTableData_ACU(JSON.parse(JSON.stringify(initTpl)));
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        env2.insertForTable(tableData, key, floors.map((n: number) => `首填-${n}`)));
      const initRes = await runAuto();
      expect(initRes.success, `${mode} init: ${JSON.stringify(initRes)}`).toBe(true);
      const finalInit = await env2.cold(true);
      const aRows = values(finalInit.sheet_a);
      expect(aRows.filter((v: string) => v === '初始A').length, `${mode} init aRows=${JSON.stringify(aRows)}`).toBe(1);
    }
  });

  it('B-2a-2step（两步常见操作，native vs sqlite）：空表 B 隐藏后恢复（恢复快照仅表头）+ 一键追平（不加列），隐藏前 7 楼追平行不得丢失', async () => {
    const results: Record<'native' | 'sqlite', { ok: boolean; err?: string; rows?: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b2a-2step-header-reveal');
      const a = makeSheet('A');
      const b = makeSheet('B'); // 6 楼存档里 B 只有表头
      a.content.push(['1', 'A原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 步骤 1：隐藏后恢复（8 楼隐藏 B，10..12 楼推进 A，14 楼恢复 B）
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
      await cold(true);

      // 步骤 2：16 楼直接对 B 一键追平（不加列）
      advance(16);
      write();
      await cold(true);
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `B-${n}`)));
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { ok: false, err: out.error };
        continue;
      }
      const final = await cold(true);
      results[mode] = { ok: true, rows: values(final.sheet_b) };
    }

    expect(results.native.ok, `native err=${results.native.err} | sqlite ok=${results.sqlite.ok} err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.native.rows, `native=${JSON.stringify(results.native.rows)} sqlite=${JSON.stringify(results.sqlite.rows)}`).toContain('B-7');
    expect(results.sqlite.rows, `native=${JSON.stringify(results.native.rows)} sqlite=${JSON.stringify(results.sqlite.rows)}`).toContain('B-7');
  });

  it('B-2a（3-C2 变体 1：恢复快照只有表头，native vs sqlite）：隐藏→空表恢复→加列→追平，双模式冷启动表头/行身份/行顺序一致', async () => {
    const results: Record<'native' | 'sqlite', { ok: boolean; err?: string; headers?: string[]; ids?: string[]; rows?: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b2a-header-only-reveal');
      const a = makeSheet('A');
      const b = makeSheet('B'); // 6 楼存档里 B 只有表头（无初始数据行），因此隐藏和恢复快照都只有表头
      a.content.push(['1', 'A原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼隐藏 B
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 10..12 楼推进 A
      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      // 14 楼恢复 B（恢复快照只有表头）
      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
      await cold(true);

      // 15 楼编辑器给 B 加第 3 列「备注」
      advance(15);
      write();
      await cold(true);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().selectSheet('sheet_b');
      useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
      await cold(true);

      // 16 楼追平 B（7..16 经 8..13 隐藏期 + 14 楼空表头恢复）
      advance(16);
      write();
      await cold(true);
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      const requested: number[][] = [];
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        requested.push([...floors]);
        if (floors[0] <= 6) return empty;
        return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), [`注-${floors[0]}`]);
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { ok: false, err: `${out.error} requested=${JSON.stringify(requested)}` };
        continue;
      }
      try {
        const final = await cold(true);
        results[mode] = {
          ok: true,
          headers: final.sheet_b.content[0],
          ids: rowIds(final.sheet_b),
          rows: values(final.sheet_b),
          err: `requested=${JSON.stringify(requested)}`,
        };
      } catch (e: any) {
        results[mode] = { ok: false, err: e?.message || String(e) };
      }
    }

    expect(results.native.ok, `native err=${results.native.err} | sqlite ok=${results.sqlite.ok} err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.headers).toEqual(['row_id', '名称', '备注']);
    expect(results.sqlite.headers).toEqual(results.native.headers);
    expect(results.sqlite.rows).toEqual(results.native.rows);
    expect(results.sqlite.ids).toEqual(results.native.ids);
    for (let f = 7; f <= 16; f += 1) {
      expect(results.native.rows, `native missing B-${f} (${results.native.err})`).toContain(`B-${f}`);
      expect(results.sqlite.rows, `sqlite missing B-${f} (${results.sqlite.err})`).toContain(`B-${f}`);
    }
  });

  it('B-2b（3-C2 变体 2：恢复后再隐藏一次再恢复，native vs sqlite）：表头/行身份/行顺序双模式一致', async () => {
    const results: Record<'native' | 'sqlite', { ok: boolean; err?: string; headers?: string[]; ids?: string[]; rows?: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b2b-rehide');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A原']);
      b.content.push(['1', 'B原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼第一次隐藏 B
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 10..12 楼推进 A
      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      // 14 楼第一次恢复 B
      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
      await cold(true);

      // 15 楼给 B 加第 3 列「备注」
      advance(15);
      write();
      await cold(true);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().selectSheet('sheet_b');
      useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
      await cold(true);

      // 16 楼再次隐藏 B
      advance(16);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 17 楼再次恢复 B（带「备注」列）
      advance(17);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_b: makeSheet('B', [{ header: '备注', sql: 'memo' }]),
      });
      await cold(true);

      // 18 楼追平 B
      advance(18);
      write();
      await cold(true);
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      let newColCalls = 0;
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        if (floors[0] <= 6) {
          newColCalls += 1;
          if (newColCalls > 1) return empty;
          const cols = parseDDLColumnNames(tableData[key].sourceData.ddl);
          const order = getSortedSheetKeys_ACU(tableData);
          return `<tableEdit><!--\n${mode === 'sqlite'
            ? `UPDATE ${parseDDLTableName(tableData[key].sourceData.ddl)} SET ${cols[2]}='补旧备注' WHERE row_id=1;`
            : `updateRow(${order.indexOf(key)},0,{"1":"补旧备注"})`}\n--></tableEdit>`;
        }
        return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), [`注-${floors[0]}`]);
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { ok: false, err: out.error };
        continue;
      }
      try {
        const final = await cold(true);
        results[mode] = {
          ok: true,
          headers: final.sheet_b.content[0],
          ids: rowIds(final.sheet_b),
          rows: values(final.sheet_b),
        };
      } catch (e: any) {
        results[mode] = { ok: false, err: e?.message || String(e) };
      }
    }

    expect(results.native.ok, `native err=${results.native.err} | sqlite ok=${results.sqlite.ok} err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.headers).toEqual(['row_id', '名称', '备注']);
    expect(results.sqlite.headers).toEqual(results.native.headers);
    expect(results.sqlite.rows).toEqual(results.native.rows);
    expect(results.sqlite.ids).toEqual(results.native.ids);
    expect(results.sqlite.rows).toContain('B原');
    expect(results.sqlite.rows).toContain('B-18');
  });

  it('B-2c（3-C2 变体 3：加两列，其中一列在隐藏期间删掉，native vs sqlite）：表头/行身份/行顺序双模式一致且删掉的列不复活', async () => {
    const results: Record<'native' | 'sqlite', { ok: boolean; err?: string; headers?: string[]; ids?: string[]; rows?: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b2c-add2-del1-hidden');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A原']);
      b.content.push(['1', 'B原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼隐藏 B
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 10..12 推进 A
      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      // 14 楼恢复 B（2 列）
      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
      await cold(true);

      // 15 楼给 B 加两列「备注1」「备注2」
      advance(15);
      write();
      await cold(true);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().selectSheet('sheet_b');
      useVisualizerConfigEditing().addColumn('备注1');
      useVisualizerConfigEditing().addColumn('备注2');
      expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
      await cold(true);

      // 16 楼隐藏 B
      advance(16);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 17 楼恢复 B，但在隐藏期间删掉了「备注2」（只剩 row_id, 名称, 备注1）
      advance(17);
      await applyTemplate({
        sheet_a: makeSheet('A'),
        sheet_b: makeSheet('B', [{ header: '备注1', sql: 'memo1' }]),
      });
      await cold(true);

      // 18 楼追平 B
      advance(18);
      write();
      await cold(true);
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      let newColCalls = 0;
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        if (floors[0] <= 6) {
          newColCalls += 1;
          if (newColCalls > 1) return empty;
          const cols = parseDDLColumnNames(tableData[key].sourceData.ddl);
          const order = getSortedSheetKeys_ACU(tableData);
          return `<tableEdit><!--\n${mode === 'sqlite'
            ? `UPDATE ${parseDDLTableName(tableData[key].sourceData.ddl)} SET ${cols[2]}='补旧备注1' WHERE row_id=1;`
            : `updateRow(${order.indexOf(key)},0,{"1":"补旧备注1"})`}\n--></tableEdit>`;
        }
        return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), [`注1-${floors[0]}`]);
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { ok: false, err: out.error };
        continue;
      }
      try {
        const final = await cold(true);
        results[mode] = {
          ok: true,
          headers: final.sheet_b.content[0],
          ids: rowIds(final.sheet_b),
          rows: values(final.sheet_b),
        };
      } catch (e: any) {
        results[mode] = { ok: false, err: e?.message || String(e) };
      }
    }

    expect(results.native.ok, `native err=${results.native.err} | sqlite ok=${results.sqlite.ok} err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.headers).toEqual(['row_id', '名称', '备注1']);
    expect(results.native.headers).toEqual(['row_id', '名称', '备注1']);
    expect(results.sqlite.rows).toEqual(results.native.rows);
    expect(results.sqlite.ids).toEqual(results.native.ids);
    expect(results.sqlite.rows).toContain('B原');
    expect(results.sqlite.rows).toContain('B-18');
  });

  it.each(['native', 'sqlite'] as const)('B-3a（真实写入路径，%s）：sheet_reveal 同层带新列→追平前移进存档→编辑器真正删列→再隐藏→再恢复，已删列不得复活', async mode => {
    const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b3a-real-delete-col');
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', 'A原']);
    b.content.push(['1', 'B原']);
    await seedArchive(6, { sheet_a: a, sheet_b: b });

    // 8 楼隐藏 B
    advance(8);
    await applyTemplate({ sheet_a: makeSheet('A') });
    await cold(true);

    // 10..12 推进 A
    advance(12);
    write();
    await cold(true);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
    expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
    await cold(true);

    // 14 楼恢复 B 并同层带新列「备注」（写入 sheet_reveal + newColumnProgress）
    advance(14);
    await applyTemplate({
      sheet_a: makeSheet('A'),
      sheet_b: makeSheet('B', [{ header: '备注', sql: 'memo' }]),
    });
    await cold(true);

    // 15 楼追平 B，使「备注」前移并合并进 6 楼存档
    advance(15);
    write();
    await cold(true);
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    let newColCalls = 0;
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      if (floors[0] <= 6) {
        newColCalls += 1;
        if (newColCalls > 1) return empty;
        const cols = parseDDLColumnNames(tableData[key].sourceData.ddl);
        const order = getSortedSheetKeys_ACU(tableData);
        return `<tableEdit><!--\n${mode === 'sqlite'
          ? `UPDATE ${parseDDLTableName(tableData[key].sourceData.ddl)} SET ${cols[2]}='旧备注' WHERE row_id=1;`
          : `updateRow(${order.indexOf(key)},0,{"1":"旧备注"})`}\n--></tableEdit>`;
      }
      return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), [`注-${floors[0]}`]);
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
    expect(out.success, `${mode}: ${out.error}`).toBe(true);
    const d15 = await cold(true);
    expect(d15.sheet_b.content[0]).toEqual(['row_id', '名称', '备注']);

    // 16 楼通过可视化编辑器真正删掉「备注」列（index 1 对应第 2 个数据列）
    advance(16);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_b');
    useVisualizerConfigEditing().deleteColumn(1);
    expect(
      await useVisualizerSave({ confirmDestructiveSchemaChange: () => true }).saveTemplateToCurrentChat(),
      useToastStore().items.map(i => i.text).join('；'),
    ).toBe(true);
    const d16 = await cold(true);
    expect(d16.sheet_b.content[0]).toEqual(['row_id', '名称']);

    // 17 楼隐藏 B，18 楼恢复 B（2 列）
    advance(17);
    await applyTemplate({ sheet_a: makeSheet('A') });
    await cold(true);
    advance(18);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
    const d18 = await cold(true);
    expect(d18.sheet_b.content[0], `${mode}: 恢复时已删掉的「备注」列被复活`).toEqual(['row_id', '名称']);
  });

  it.each(['native', 'sqlite'] as const)('B-3b（replay 2532-2545 探针，含手工构造 17 楼 2 列 sheet_reveal 快照，%s）：sheet_reveal 带新列前移后 pendingColumns 未消费，后续 2 列 sheet_reveal 会复活已删列', async mode => {
    const { write, cold, insertForTable, seedArchive } = await initEnv(mode, 'b3b-pending-col-leak');
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', 'A原']);
    b.content.push(['1', 'B原']);
    await seedArchive(6, { sheet_a: a, sheet_b: b });

    advance(8);
    await applyTemplate({ sheet_a: makeSheet('A') });
    await cold(true);

    advance(12);
    write();
    await cold(true);
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
    expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
    await cold(true);

    // 14 楼真实 sheet_reveal 同层带新列「备注」
    advance(14);
    await applyTemplate({
      sheet_a: makeSheet('A'),
      sheet_b: makeSheet('B', [{ header: '备注', sql: 'memo' }]),
    });
    await cold(true);

    // 15 楼追平前移进 6 楼存档
    advance(15);
    write();
    await cold(true);
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    let newColCalls = 0;
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
      if (floors[0] <= 6) {
        newColCalls += 1;
        if (newColCalls > 1) return empty;
        const cols = parseDDLColumnNames(tableData[key].sourceData.ddl);
        const order = getSortedSheetKeys_ACU(tableData);
        return `<tableEdit><!--\n${mode === 'sqlite'
          ? `UPDATE ${parseDDLTableName(tableData[key].sourceData.ddl)} SET ${cols[2]}='旧备注' WHERE row_id=1;`
          : `updateRow(${order.indexOf(key)},0,{"1":"旧备注"})`}\n--></tableEdit>`;
      }
      return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), [`注-${floors[0]}`]);
    });
    expect((await orchestrateManualCatchUp_ACU(['sheet_b'], refresh)).success).toBe(true);
    await cold(true);

    // 16 楼隐藏 B
    advance(16);
    await applyTemplate({ sheet_a: makeSheet('A') });
    await cold(true);

    // 17 楼恢复 B；手工将 17 楼的 sheet_reveal 快照裁剪为真正删掉「备注」的 2 列快照，直接检验 replay 2532-2545
    advance(17);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
    const frame17 = host.chat[16].TavernDB_ACU_IsolatedData[''].storageFrame;
    for (const ev of frame17.sheetTimelineEvents || []) {
      if (ev.checkpoint?.sheetKey === 'sheet_b' && ev.checkpoint.timeline?.kind === 'sheet_reveal') {
        const clean2Col = makeSheet('B');
        ev.checkpoint.data.content = ev.checkpoint.data.content.map((row: any[]) => row.slice(0, 2));
        ev.checkpoint.data.sourceData.ddl = clean2Col.sourceData.ddl;
        delete ev.checkpoint.data.sourceData.hiddenColumns;
      }
    }
    write();
    const d17 = await cold(true);
    expect(d17.sheet_b.content[0], `${mode}: replay 2532-2545 将 2 列 sheet_reveal 中已删掉的「备注」复活`).toEqual(['row_id', '名称']);
  });
});
