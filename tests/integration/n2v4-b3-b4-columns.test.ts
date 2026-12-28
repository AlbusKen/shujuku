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
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  persistTableMutationLogV2_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU } from '../../src/service/table/update-orchestrator';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v4-b3-b4-columns',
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
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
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
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);

function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}

function makeSheet(
  name: 'A' | 'B' | 'C',
  extraCols: Array<{ header: string; sql: string; def: string }> = [],
) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = 'ABC'.indexOf(name);
  const colLines = [
    ' row_id INTEGER PRIMARY KEY, -- 行号',
    ` name TEXT${extraCols.length ? ',' : ''} -- 名称`,
    ...extraCols.map((c, idx) => ` ${c.sql} TEXT DEFAULT '${c.def}'${idx < extraCols.length - 1 ? ',' : ''} -- ${c.header}`),
  ];
  return {
    uid, name, orderNo,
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

describe.each(['native', 'sqlite'] as const)('N2V4 B-3/B-4 加列改名删列组合与综合口径 (%s)', mode => {
  const disk = `tests/integration/.n2v4-b3b4-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v4-b3b4-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 16, maxConcurrentGroups: 1,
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
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return strict ? replay(true) : (runtime.currentJsonTableData_ACU as Record<string, any>);
  }

  const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
    sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
  });

  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;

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
    a.content.push(['1', '原1'], ['2', '原2']);
    b.content.push(['1', 'B原']);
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

  it('B-3A：无记录新表先手动加2列行，再连续加第3列和第4列，中途停止并续跑从首楼追平，双模式冷启动严格回放通过', async () => {
    await seedArchiveAt(10);
    // 第 12 楼引入空新表 C（2 列）
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);

    // 手动加一条 2 列行（按决定 6 不算填表记录）
    const d12 = await replay(true);
    d12.sheet_c.content.push(['1', '手加旧宽度行']);
    const manualSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
      afterData: d12 as any, strictSave: true,
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_c'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '手加旧宽度行'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(manualSave.saved, manualSave.error).toBe(true);
    await cold(true);

    // 第 14 楼加第 3 列「备注」
    const col1 = { header: '备注', sql: 'memo', def: '待补1' };
    const col2 = { header: '来源', sql: 'origin', def: '待补2' };
    advance(14);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C', [col1]) });
    await cold(true);

    // 第 16 楼再加第 4 列「来源」
    advance(16);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C', [col1, col2]) });
    await cold(true);

    // 决定 6：尚无填表记录，一键追平从第 1 楼开始；先在第 2 批后中止（未合并态冷启动），再续跑至 16 楼
    runtime.settings_ACU.manualUpdateBatchSize = 4;
    const stop = new AbortController();
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (host.respond.mock.calls.length === 2) stop.abort();
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const first = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
    expect(first.outcome, first.error).toBe('stopped');

    // 未合并态冷启动严格回放不得因旧宽度 2 列行报错！
    const mid = await cold(true);
    expect(mid.sheet_c.content[0]).toEqual(['row_id', '名称', '备注', '来源']);
    expect(values(mid.sheet_c)).toContain('手加旧宽度行');
    expect(values(mid.sheet_c)).toContain('C-1');

    // 续跑至 16 楼并合并存档
    const resumedFloors: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      resumedFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const resumed = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(resumed.success, resumed.error).toBe(true);

    const final = await cold(true);
    expect(final.sheet_c.content[0]).toEqual(['row_id', '名称', '备注', '来源']);
    expect(values(final.sheet_c), `resumedFloors=${JSON.stringify(resumedFloors)}`).toContain('手加旧宽度行');
    for (let f = 1; f <= 16; f += 1) {
      expect(values(final.sheet_c), `missing C-${f}; resumedFloors=${JSON.stringify(resumedFloors)}; actual=${JSON.stringify(values(final.sheet_c))}`).toContain(`C-${f}`);
    }
    expect(frame(10).logEntries).toEqual([]);
    expect(history('sheet_c').lastCompletedAiFloor).toBe(16);
  });

  it('B-3B：无记录新表先手动加2列行，加第3列后再改新列列名，再从首楼追平并冷启动严格回放', async () => {
    host.id += '-b3-add-then-rename-col';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    await seedArchiveAt(10);

    // 第 12 楼引入空新表 C（2 列）并手动加一条 2 列行
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);
    const d12 = await replay(true);
    d12.sheet_c.content.push(['1', '旧宽行']);
    const manualSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
      afterData: d12 as any, strictSave: true,
      filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_c'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '旧宽行'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(manualSave.saved, manualSave.error).toBe(true);
    await cold(true);

    // 第 14 楼在编辑器加第 3 列「旧备注」
    advance(14);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().currentSheetKey = 'sheet_c';
    useVisualizerConfigEditing().addColumn('旧备注');
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    await cold(true);

    // 第 16 楼在编辑器把新列「旧备注」改名为「新详情」
    advance(16);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().currentSheetKey = 'sheet_c';
    useVisualizerConfigEditing().updateHeader(1, '新详情');
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    await cold(true);

    // 从首楼追平，中途停一次再续跑，验证未合并态和合并态的冷启动严格回放
    runtime.settings_ACU.manualUpdateBatchSize = 4;
    const stop = new AbortController();
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (host.respond.mock.calls.length === 2) stop.abort();
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `CR-${n}`));
    });
    const first = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
    expect(first.outcome, first.error).toBe('stopped');
    const mid = await cold(true);
    expect(mid.sheet_c.content[0]).toEqual(['row_id', '名称', '新详情']);
    expect(values(mid.sheet_c)).toContain('旧宽行');

    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) =>
      insertForTable(tableData, 'sheet_c', floors.map((n: number) => `CR-${n}`)));
    const resumed = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(resumed.success, resumed.error).toBe(true);

    const final = await cold(true);
    expect(final.sheet_c.content[0]).toEqual(['row_id', '名称', '新详情']);
    expect(values(final.sheet_c)).toContain('旧宽行');
    for (let f = 1; f <= 16; f += 1) expect(values(final.sheet_c)).toContain(`CR-${f}`);
    expect(frame(10).logEntries).toEqual([]);
  });

  it.each(['再删新列', '再删旧列', '改回原名'] as const)(
    'B-4：同一次保存改列名+加列后(%s)，补列追平并双模式冷启动严格回放',
    async variant => {
      host.id += `-b4-${variant}`;
      runtime._set_currentChatFileIdentifier_ACU(host.id);
      await seedArchiveAt(10);

      // 第 12 楼先加一列「旧备」
      advance(12);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a';
      useVisualizerConfigEditing().addColumn('旧备');
      expect(await useVisualizerSave({ confirmDestructiveSchemaChange: () => true }).saveTemplateToCurrentChat()).toBe(true);
      await cold(true);

      // 第 14 楼同一次保存：把「旧备」改名为「新备」并再加「备二」
      advance(14);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a';
      useVisualizerConfigEditing().updateHeader(1, '新备');
      useVisualizerConfigEditing().addColumn('备二');
      expect(await useVisualizerSave({ confirmDestructiveSchemaChange: () => true }).saveTemplateToCurrentChat()).toBe(true);
      await cold(true);

      // 第 16 楼再执行变体动作
      advance(16);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a';
      if (variant === '再删新列') {
        useVisualizerConfigEditing().deleteColumn(2); // 删除「备二」
      } else if (variant === '再删旧列') {
        useVisualizerConfigEditing().deleteColumn(1); // 删除「新备」
      } else {
        useVisualizerConfigEditing().updateHeader(1, '旧备'); // 把「新备」改回原名「旧备」
      }
      expect(await useVisualizerSave({ confirmDestructiveSchemaChange: () => true }).saveTemplateToCurrentChat()).toBe(true);
      const afterEdit = await cold(true);
      const ddlCols = parseDDLColumnNames(afterEdit.sheet_a.sourceData.ddl);

      host.respond.mockImplementation(async ({ floors }) => {
        if (!floors.includes(1)) return empty;
        if (variant === '改回原名') {
          return edit(
            'updateRow(0,0,{"1":"原名补1","2":"备二补1"})',
            `UPDATE sheet_a SET ${ddlCols[2]}='原名补1', ${ddlCols[3]}='备二补1' WHERE row_id=1;`,
          );
        }
        return edit(
          'updateRow(0,0,{"1":"余列补1"})',
          `UPDATE sheet_a SET ${ddlCols[2]}='余列补1' WHERE row_id=1;`,
        );
      });

      const out = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
      expect(out.success, out.error).toBe(true);
      const final = await cold(true);
      expect(frame(10).logEntries).toEqual([]);
      if (variant === '再删新列') {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '新备']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '余列补1']);
      } else if (variant === '再删旧列') {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '备二']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '余列补1']);
      } else {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '旧备', '备二']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '原名补1', '备二补1']);
      }
    },
  );

  it('综合口径：100/160 规模、中途停止续跑不漏不重 + 重填期间表结构变化', async () => {
    host.id += '-100-160-and-schema-change';
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    // 100 楼存档、160 楼最新，batchSize=20：新表在 120 楼加入，无填表记录 → 追平应覆盖 1..160（8 批，不漏不重）
    await seedArchiveAt(100);
    advance(120);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);
    advance(160);
    write();
    await cold(true);

    runtime.settings_ACU.manualUpdateBatchSize = 20;
    const seenFloors: number[] = [];
    const stop = new AbortController();
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      seenFloors.push(...floors);
      if (host.respond.mock.calls.length === 3) stop.abort(); // 在第 3 批后停止（已过 1..40，第 3 批被中止）
      return insertForTable(tableData, 'sheet_c', [`C-${floors[0]}-${floors[floors.length - 1]}`]);
    });
    const part1 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
    expect(part1.outcome, part1.error).toBe('stopped');
    await cold(true);

    const seenFloors2: number[] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      seenFloors2.push(...floors);
      return insertForTable(tableData, 'sheet_c', [`C-${floors[0]}-${floors[floors.length - 1]}`]);
    });
    const part2 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(part2.success, part2.error).toBe(true);
    const final = await cold(true);
    expect(frame(100).logEntries).toEqual([]);
    expect(history('sheet_c').lastCompletedAiFloor).toBe(160);
    // 验证 1..160 全部楼层按批覆盖且零漏零重（120 楼加入点切段）
    const cNames = values(final.sheet_c);
    expect(cNames).toEqual([
      'C-1-20', 'C-21-40', 'C-41-60', 'C-61-80',
      'C-81-100', 'C-101-119', 'C-120-139', 'C-140-159', 'C-160-160',
    ]);

    // 验证重填期间表结构变化（100..160 中 120 楼加入 C、140 楼给 A 加列后重填 A 101..160）
    await applyTemplate({
      sheet_a: makeSheet('A', [{ header: '扩展', sql: 'ext', def: '默认' }]),
      sheet_b: makeSheet('B'),
      sheet_c: makeSheet('C'),
    });
    await cold(true);
    runtime.settings_ACU.manualUpdateContextDepth = 60;
    runtime.settings_ACU.manualUpdateBatchSize = 30;
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) =>
      insertForTable(tableData, 'sheet_a', [`A重填-${floors[0]}-${floors[floors.length - 1]}`]));
    const refill = await orchestrateManualUpdate_ACU(['sheet_a'], processUpdates_ACU, refresh, { clearBeforeUpdate: true });
    expect(refill.success, refill.error).toBe(true);
    const afterRefill = await cold(true);
    expect(afterRefill.sheet_a.content[0]).toEqual(['row_id', '名称', '扩展']);
    expect(values(afterRefill.sheet_a)).toEqual(['原1', '原2', 'A重填-101-130', 'A重填-131-160']);
  });
});
