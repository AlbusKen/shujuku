// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import * as storageStrategy from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v6-sqlite-catchup',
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
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(
  name: 'A' | 'B' | 'C',
  extraCols: Array<{ header: string; sql: string; def?: string }> = [],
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
    content: [['row_id', '名称', ...extraCols.map(c => c.header)]],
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

async function applyTemplate(tables: Record<string, any>) {
  const res = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(res.saved, res.error).toBe(true);
}

describe('N2V6 改法 3（SQLite 追平历史缺表补表头）native vs sqlite 一致性与对抗复核', () => {
  const activeDisks: string[] = [];

  async function initEnv(mode: 'native' | 'sqlite', tag: string) {
    storageStrategy.disposeStorageProvider();
    clearLiveReplayCache_ACU();
    const activeDisk = `tests/integration/.n2v6-catchup-${process.pid}-${mode}-${tag}.json`;
    activeDisks.push(activeDisk);
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v6-catchup-${mode}-${tag}`;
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

    const insertForTable = (tableData: Record<string, any>, key: string, names: string[], extraColVal?: string) => {
      const order = getSortedSheetKeys_ACU(tableData);
      const sheet = tableData[key];
      const ddl = sheet.sourceData.ddl;
      const sqlTable = parseDDLTableName(ddl);
      const cols = parseDDLColumnNames(ddl);
      const visibleCols = Array.isArray(sheet.content?.[0]) ? sheet.content[0].length : cols.length;
      const hasExtra = visibleCols > 2 && cols.length > 2 && extraColVal !== undefined;
      return `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
        ? (hasExtra
          ? `INSERT INTO ${sqlTable}(${cols[1]},${cols[2]}) VALUES('${name}','${extraColVal}');`
          : `INSERT INTO ${sqlTable}(${cols[1]}) VALUES('${name}');`)
        : (hasExtra
          ? `insertRow(${order.indexOf(key)},{"0":"${name}","1":"${extraColVal}"})`
          : `insertRow(${order.indexOf(key)},{"0":"${name}"})`)).join('\n')}\n--></tableEdit>`;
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

    const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    });

    return { write, cold, insertForTable, seedArchive, history };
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

  it('3-A1（真实写入路径，native vs sqlite 对照）：表在历史楼层尚未存在（12 楼新加空表 C，10 楼有存档），16 楼追平结果与严格冷启动双模式一致', async () => {
    const results: Record<'native' | 'sqlite', { floors: number[]; rows: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, '3a1');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(10, { sheet_a: a });
      advance(12);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_c: makeSheet('C') });
      await cold(true);
      advance(16);
      write();
      await cold(true);

      const requested: number[][] = [];
      runtime.settings_ACU.manualUpdateBatchSize = 4;
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        requested.push([...floors]);
        return insertForTable(tableData, key, floors.map((n: number) => `C-${n}`));
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      const final = await cold(true);
      results[mode] = { floors: requested.flat(), rows: values(final.sheet_c) };
    }
    expect(results.sqlite).toEqual(results.native);
    expect(results.sqlite.floors).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(results.sqlite.rows).toEqual(Array.from({ length: 16 }, (_, i) => `C-${i + 1}`));
  });

  it('3-A2（真实写入路径，native vs sqlite 对照）：已硬删除的表传入追平目标列表时，绝不能在历史楼层被凭空补出来写行', async () => {
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, '3a2');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A原']);
      b.content.push(['1', 'B原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼编辑器硬删 sheet_b
      advance(8);
      write();
      await cold(true);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerData().deleteSheet('sheet_b');
      expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
      await cold(true);

      advance(12);
      write();
      await cold(true);

      const seenTargets: string[] = [];
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys, tableData }) => {
        seenTargets.push(...targetSheetKeys);
        return insertForTable(tableData, targetSheetKeys[0], floors.map((n: number) => `A-${n}`));
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_b'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      expect(seenTargets).not.toContain('sheet_b');
      const final = await cold(true);
      expect(final.sheet_b).toBeUndefined();
      expect(values(final.sheet_a)).toContain('A-12');
    }
  });

  it('3-B（真实写入路径，native vs sqlite 对照）：表在 8..13 楼隐藏、14 楼恢复、16 楼一键追平（进度停在 6 楼），隐藏期间楼层行为与最终数据在 native 与 sqlite 必须一致且不丢行', async () => {
    const results: Record<'native' | 'sqlite', { floors: number[]; rows: string[]; ok: boolean; err?: string }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, '3b');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A原']);
      b.content.push(['1', 'B原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼隐藏 sheet_b
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 10、12 楼给 sheet_a 追平写入增量帧，使历史楼层存在后续变更（触发 SQLite isHistoricalBoundedSqlBucket）
      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      // 14 楼恢复 sheet_b
      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
      await cold(true);

      // 16 楼对 sheet_b 一键追平（sheet_b 最后填表在 6 楼，待追平 7..16，经过 8..13 隐藏期）
      advance(16);
      write();
      await cold(true);

      const requested: number[][] = [];
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        requested.push([...floors]);
        return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`));
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { floors: requested.flat(), rows: [], ok: false, err: out.error };
        continue;
      }
      const final = await cold(true);
      results[mode] = { floors: requested.flat(), rows: values(final.sheet_b), ok: true };
    }

    expect(results.native.ok, `native err=${results.native.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.floors).toEqual(results.native.floors);
    expect(results.sqlite.rows, `native=${JSON.stringify(results.native.rows)} sqlite=${JSON.stringify(results.sqlite.rows)}`).toEqual(results.native.rows);
    expect(results.sqlite.rows).toContain('B原');
    // 检查隐藏期间追平写的行没有在 14 楼 sheet_reveal 回放时被静默覆盖丢失
    for (let f = 7; f <= 16; f += 1) {
      expect(results.native.rows, `native missing B-${f}`).toContain(`B-${f}`);
      expect(results.sqlite.rows, `sqlite missing B-${f}`).toContain(`B-${f}`);
    }
  });

  it('3-C1（真实写入路径，native vs sqlite 对照）：12 楼新加 2 列表 C → 14 楼加第 3 列「备注」→ 16 楼一键追平 1..16（跨缺表层与加列前层），严格冷启动不得报行宽不匹配', async () => {
    const colMemo = { header: '备注', sql: 'memo', def: '默认' };
    const results: Record<'native' | 'sqlite', { headers: string[]; rows: any[][] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, '3c1');
      const a = makeSheet('A');
      a.content.push(['1', 'A原']);
      await seedArchive(10, { sheet_a: a });

      advance(12);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_c: makeSheet('C') });
      await cold(true);

      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_c: makeSheet('C', [colMemo]) });
      await cold(true);

      advance(16);
      write();
      await cold(true);

      runtime.settings_ACU.manualUpdateBatchSize = 2;
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `C-${n}`), `注-${floors[0]}`));
      const out = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(out.success, `${mode}: ${out.error}`).toBe(true);
      const final = await cold(true);
      results[mode] = { headers: final.sheet_c.content[0], rows: final.sheet_c.content.slice(1) };
    }
    expect(results.sqlite.headers).toEqual(['row_id', '名称', '备注']);
    expect(results.native.headers).toEqual(['row_id', '名称', '备注']);
    expect(results.sqlite.rows.map(r => r[1])).toEqual(results.native.rows.map(r => r[1]));
    expect(results.sqlite.rows.length).toBe(16);
  });

  it('3-C2（真实写入路径，native vs sqlite 对照）：6 楼存档(2列) → 8 楼隐藏 B → 14 楼恢复 B(2列) → 15 楼给 B 加第 3 列「备注」→ 16 楼追平 B（经 8..13 隐藏缺表且补表头为 3 列），严格冷启动不得报行宽不匹配且不丢行', async () => {
    const results: Record<'native' | 'sqlite', { ok: boolean; err?: string; headers?: string[]; rows?: string[] }> = {} as any;
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive } = await initEnv(mode, '3c2');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A原']);
      b.content.push(['1', 'B原']);
      await seedArchive(6, { sheet_a: a, sheet_b: b });

      // 8 楼隐藏 B
      advance(8);
      await applyTemplate({ sheet_a: makeSheet('A') });
      await cold(true);

      // 10、12 楼推进 A
      advance(12);
      write();
      await cold(true);
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
        insertForTable(tableData, key, floors.map((n: number) => `A-${n}`)));
      expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
      await cold(true);

      // 14 楼恢复 B（仍是 2 列）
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

      // 16 楼追平 B（会有补新列 1..6 + 正常追平 7..16，其中 8..13 为隐藏缺表期）
      advance(16);
      write();
      await cold(true);

      runtime.settings_ACU.manualUpdateBatchSize = 2;
      let newColBatchCalls = 0;
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        if (floors[0] <= 6) {
          newColBatchCalls += 1;
          if (newColBatchCalls > 1) return empty;
          const cols = parseDDLColumnNames(tableData[key].sourceData.ddl);
          const order = getSortedSheetKeys_ACU(tableData);
          return `<tableEdit><!--\n${mode === 'sqlite'
            ? `UPDATE ${parseDDLTableName(tableData[key].sourceData.ddl)} SET ${cols[2]}='补旧备注' WHERE row_id=1;`
            : `updateRow(${order.indexOf(key)},0,{"1":"补旧备注"})`}\n--></tableEdit>`;
        }
        return insertForTable(tableData, key, floors.map((n: number) => `B-${n}`), `注-${floors[0]}`);
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
      if (!out.success) {
        results[mode] = { ok: false, err: out.error };
        continue;
      }
      try {
        const final = await cold(true);
        results[mode] = { ok: true, headers: final.sheet_b.content[0], rows: values(final.sheet_b) };
      } catch (e: any) {
        results[mode] = { ok: false, err: e?.message || String(e) };
      }
    }

    expect(results.native.ok, `native err=${results.native.err}`).toBe(true);
    expect(results.sqlite.ok, `sqlite err=${results.sqlite.err}`).toBe(true);
    expect(results.sqlite.headers).toEqual(['row_id', '名称', '备注']);
    expect(results.sqlite.rows).toEqual(results.native.rows);
    expect(results.sqlite.rows).toContain('B原');
    expect(results.sqlite.rows).toContain('B-16');
  });

  it('3-D（真实写入路径，100/160 复核示例，双模式）：100 楼存档 → 110 楼加新表 C → 120 楼给 A 加列 → 160 楼自动填表不回补 C、一键追平补齐 C(1..160) 且中途停冷启动续跑不漏不重', async () => {
    for (const mode of ['native', 'sqlite'] as const) {
      const { write, cold, insertForTable, seedArchive, history } = await initEnv(mode, '3d-100-160');
      const a = makeSheet('A');
      const b = makeSheet('B');
      a.content.push(['1', 'A-百楼原']);
      b.content.push(['1', 'B-百楼原']);
      await seedArchive(100, { sheet_a: a, sheet_b: b });

      // 110 楼加入新表 C
      advance(110);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
      await cold(true);

      // 120 楼给 A 加新列
      advance(120);
      await applyTemplate({
        sheet_a: makeSheet('A', [{ header: '阶段', sql: 'stage', def: '初期' }]),
        sheet_b: makeSheet('B'),
        sheet_c: makeSheet('C'),
      });
      await cold(true);

      // 推进到 160 楼
      advance(160);
      write();
      const d160 = await cold(true);

      // 自动填表：C 不能回补 1..110，必须从 111 起（index 110）
      const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d160, { autoUpdateFrequency: 2, updateBatchSize: 20 }, '');
      const cAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_c');
      expect(cAuto).toBeDefined();
      expect(Math.min(...cAuto!.indices), `${mode} auto C min index`).toBe(110);

      // 一键追平 C：batchSize=20 -> 1..160 共 8 批；在第 6 批（已跨过 100 楼存档合并）中止，冷启动后再续跑
      runtime.settings_ACU.manualUpdateBatchSize = 20;
      const stop = new AbortController();
      const firstC: number[][] = [];
      host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        if (host.respond.mock.calls.length === 6) {
          stop.abort();
          return empty;
        }
        firstC.push([...floors]);
        return insertForTable(tableData, key, [`C-${floors[0]}-${floors[floors.length - 1]}`]);
      });
      const p1 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
      expect(p1.outcome, `${mode} p1 err=${p1.error}`).toBe('stopped');
      await cold(true);

      const resumedC: number[][] = [];
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) => {
        resumedC.push([...floors]);
        return insertForTable(tableData, key, [`C-${floors[0]}-${floors[floors.length - 1]}`]);
      });
      const p2 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(p2.success, `${mode} p2 err=${p2.error}`).toBe(true);

      const allCFloors = [...firstC.flat(), ...resumedC.flat()];
      expect(allCFloors, `${mode} C floors`).toEqual(Array.from({ length: 160 }, (_, i) => i + 1));
      const allBatches = [...firstC, ...resumedC];
      const final = await cold(true);
      expect(values(final.sheet_c)).toEqual(
        allBatches.map(floors => `C-${floors[0]}-${floors[floors.length - 1]}`),
      );
      expect(history('sheet_c').lastCompletedAiFloor).toBe(160);
    }
  });
});
