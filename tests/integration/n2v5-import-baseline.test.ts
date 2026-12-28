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
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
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
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  chatMetadata: {} as Record<string, any>,
  id: 'n2v5-import-baseline',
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

describe.each(['native', 'sqlite'] as const)('N2V5 改法 B（table-import-baseline）对抗复核 (%s)', mode => {
  const disk = `tests/integration/.n2v5-baseline-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));
  let caseSeq = 0;

  beforeEach(() => {
    caseSeq += 1;
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v5-baseline-${mode}-${caseSeq}`;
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

  async function seedTrueImportAt(floor = 8) {
    advance(floor);
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', '导入A1']);
    b.content.push(['1', '导入B1']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const saved = await persistTableMutationLogV2_ACU({
      source: 'import',
      checkpointReason: 'import',
      targetMessageIndex: floor - 1,
      targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, floor - 1),
      afterData: data as any,
      strictSave: true,
      filledSheetKeys: [],
      candidateChangedSheetKeys: ['sheet_a', 'sheet_b'],
      operations: [{ kind: 'data_replace', data: data as any, reason: 'checkpoint_fallback' }],
      transactionContext: {
        writeSet: [{ kind: 'all' }],
        baseRevision: null,
        assertFresh: () => {},
        runCommit: async task => task(),
      },
    });
    expect(saved.saved, saved.error).toBe(true);
    await cold(true);
  }

  it('B-1a（真实写入路径）：真导入后改名、加列、隐藏再恢复，导入起点不得丢失，自动填表与追平不把 1..8 当无记录新表补齐', async () => {
    await seedTrueImportAt(8);
    expect(history('sheet_a').lastImportBaselineAiFloor).toBe(8);
    expect(history('sheet_a').introductionFloor).toBeUndefined();

    // 10 楼：编辑器改名 + 加列（纯 TEXT 列）
    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('A改名');
    useVisualizerConfigEditing().addColumn('备注');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    await cold(true);

    // 12 楼：模板隐藏 sheet_a；14 楼：模板恢复 sheet_a（保持与编辑器一致的 TEXT 列定义）
    advance(12);
    await applyTemplate({ sheet_b: makeSheet('B') });
    await cold(true);
    advance(14);
    const revealedA = {
      ...makeSheet('A', [{ header: '备注', sql: 'bei_zhu' }]),
      name: 'A改名',
    };
    await applyTemplate({ sheet_a: revealedA, sheet_b: makeSheet('B') });
    await cold(true);

    // 16 楼：检查导入起点仍在 8，自动填表不覆盖 1..8，一键追平对普通填表只从 9 起
    advance(16);
    write();
    const d16 = await cold(true);
    expect(history('sheet_a').lastImportBaselineAiFloor).toBe(8);
    expect(history('sheet_a').introductionFloor).toBeUndefined();

    const autoPlan = buildAutoUpdatePlan_ACU(host.chat, d16, { autoUpdateFrequency: 1, updateBatchSize: 4 }, '');
    const aAuto = autoPlan.tablesToUpdate.find(t => t.sheetKey === 'sheet_a');
    expect(aAuto).toBeDefined();
    // 若触发自动补新列，补列区间应以导入起点 8 为上限（不会当作普通填表把 1..8 全部插入新行）
    if (!aAuto!.newColumns) {
      expect(Math.min(...aAuto!.indices)).toBeGreaterThanOrEqual(8);
    }

    const normalFloors: number[][] = [];
    const newColFloors: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (floors[0] <= 8) {
        newColFloors.push([...floors]);
        if (newColFloors.length > 1) return empty;
        const ddlCols = parseDDLColumnNames(tableData.sheet_a.sourceData.ddl);
        const order = getSortedSheetKeys_ACU(tableData);
        return `<tableEdit><!--\n${mode === 'sqlite'
          ? `UPDATE sheet_a SET ${ddlCols[2]}='补备注1' WHERE row_id=1;`
          : `updateRow(${order.indexOf('sheet_a')},0,{"1":"补备注1"})`}\n--></tableEdit>`;
      }
      normalFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_a', floors.map((n: number) => `A-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
    expect(out.success, out.error).toBe(true);
    // 普通追平起点必须是 9（导入基线 8 未丢失），且新列已补值保留
    expect(normalFloors.flat()[0]).toBe(9);
    expect(normalFloors.flat()).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    const final = await cold(true);
    expect(final.sheet_a.name).toBe('A改名');
    expect(final.sheet_a.content[1]).toEqual(['1', '导入A1', '补备注1']);
    expect(values(final.sheet_a)).toContain('A-16');
  });

  it('B-1b（真实写入路径）：真导入后隐藏表 → 多层写入后压缩旧层清掉导入帧 → 恢复该表，导入起点不得丢失', async () => {
    await seedTrueImportAt(8);
    // 10 楼隐藏 sheet_b
    advance(10);
    await applyTemplate({ sheet_a: makeSheet('A') });
    await cold(true);

    // 推进到 25 楼并给 sheet_a 追平写入多层增量帧，使 purgeOldLayerData_ACU(retainRecentLayers=2) 真正清理掉 8 楼导入帧
    advance(25);
    write();
    await cold(true);
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) =>
      insertForTable(tableData, 'sheet_a', floors.map((n: number) => `A-${n}`)));
    expect((await orchestrateManualCatchUp_ACU(['sheet_a'], refresh)).success).toBe(true);
    await cold(true);

    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(8)).toBeUndefined();

    // 26 楼恢复 sheet_b
    advance(26);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B') });
    await cold(true);

    const bHist = history('sheet_b');
    expect(bHist.lastImportBaselineAiFloor).toBe(8);
    expect(bHist.introductionFloor).toBeUndefined();
    const requestedFloors: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      requestedFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_b', floors.map((n: number) => `B-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU(['sheet_b'], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requestedFloors.flat(), `bHist=${JSON.stringify(bHist)}`).toEqual(Array.from({ length: 18 }, (_, i) => i + 9));
  });

  it.each(['正好落根合并后停', '跨根合并后停'] as const)(
    'B-2（真实写入路径 — B-3A 变体：%s）：追平越过存档层、合并之后中途停止再续跑，不得漏楼也不得重楼',
    async variant => {
      await seedArchiveAt(10);
      advance(12);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
      await cold(true);

      // 手动加一条 2 列行（不算填表记录）
      const d12 = await replay(true);
      d12.sheet_c.content.push(['1', '手加旧宽行']);
      const manualSave = await persistTableMutationLogV2_ACU({
        source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
        afterData: d12 as any, strictSave: true,
        filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_c'],
        operations: [{ kind: 'row_upsert', sheetKey: 'sheet_c', rowId: '1', cells: ['1', '手加旧宽行'] }],
        transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_c' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
      });
      expect(manualSave.saved, manualSave.error).toBe(true);
      await cold(true);

      // 14 楼加第 3 列，16 楼加第 4 列，推进到 20 楼
      const col1 = { header: '备注', sql: 'memo', def: '待补1' };
      const col2 = { header: '来源', sql: 'origin', def: '待补2' };
      advance(14);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C', [col1]) });
      await cold(true);
      advance(16);
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C', [col1, col2]) });
      await cold(true);
      advance(20);
      write();
      await cold(true);

      // batchSize=5 时：批1=1..5，批2=6..10（正好落 10 楼合并），第 3 次调用时中止（合并已完成）
      // batchSize=4 时：批1=1..4，批2=5..8，批3=9..12（跨 10 楼合并），第 4 次调用时中止（合并已完成）
      runtime.settings_ACU.manualUpdateBatchSize = variant === '正好落根合并后停' ? 5 : 4;
      const stopAtCall = variant === '正好落根合并后停' ? 3 : 4;
      const stop = new AbortController();
      const firstFloors: number[][] = [];
      host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
        if (host.respond.mock.calls.length === stopAtCall) {
          stop.abort();
          return empty;
        }
        firstFloors.push([...floors]);
        return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
      });
      const first = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
      expect(first.outcome, first.error).toBe('stopped');

      // 确认合并确实发生在 10 楼存档层（更正日志已清空）
      await cold(true);
      expect(frameAt(10).logEntries).toEqual([]);

      // 续跑至 20 楼
      const resumedFloors: number[][] = [];
      host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
        resumedFloors.push([...floors]);
        return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
      });
      const resumed = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(resumed.success, resumed.error).toBe(true);

      const final = await cold(true);
      const allRequested = [...firstFloors.flat(), ...resumedFloors.flat()];
      expect(allRequested, `first=${JSON.stringify(firstFloors)} resumed=${JSON.stringify(resumedFloors)}`).toEqual(
        Array.from({ length: 20 }, (_, i) => i + 1),
      );
      expect(values(final.sheet_c)).toContain('手加旧宽行');
      for (let f = 1; f <= 20; f += 1) {
        expect(values(final.sheet_c)).toContain(`C-${f}`);
      }
      expect(history('sheet_c').lastCompletedAiFloor).toBe(20);
    },
  );

  it('B-3a（真实写入路径）：12 楼编辑器同次保存「新增空新表 + 硬删他表」，无记录新表追平必须从首楼补齐（不得跳过 1..12）', async () => {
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

    advance(16);
    write();
    await cold(true);

    runtime.settings_ACU.manualUpdateBatchSize = 4;
    const requested: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      requested.push([...floors]);
      return insertForTable(tableData, newKeyC, floors.map((n: number) => `C-${n}`));
    });
    const out = await orchestrateManualCatchUp_ACU([newKeyC], refresh);
    expect(out.success, out.error).toBe(true);
    expect(requested.flat(), `新表C 完整存档 scheduleSummary=${JSON.stringify(frameAt(12)?.checkpoint?.scheduleSummary)}`).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
  });

  it('B-3b（真实写入路径）：12 楼新增空新表、14 楼编辑器硬删他表生成完整存档，16 楼追平无记录新表必须覆盖 1..16 且中途停续跑不漏 5..12', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);

    // 14 楼编辑器硬删 sheet_b，生成 14 楼完整存档
    advance(14);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerData().deleteSheet('sheet_b');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    await cold(true);

    advance(16);
    write();
    await cold(true);

    runtime.settings_ACU.manualUpdateBatchSize = 4;
    const stop = new AbortController();
    const firstFloors: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (host.respond.mock.calls.length === 2) {
        stop.abort();
        return empty;
      }
      firstFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const p1 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
    expect(p1.outcome, `firstFloors=${JSON.stringify(firstFloors)} scheduleSummary=${JSON.stringify(frameAt(14)?.checkpoint?.scheduleSummary)} err=${p1.error}`).toBe('stopped');
    await cold(true);

    const resumedFloors: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      resumedFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const p2 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(p2.success, p2.error).toBe(true);
    expect([...firstFloors.flat(), ...resumedFloors.flat()]).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
  });

  it('B-3c（真实写入路径）：12 楼新增空新表 → 26 楼压缩旧层真正清掉旧根并建新完整存档 → 28 楼追平新表（停在第 1 批后冷启动续跑）不漏不重', async () => {
    await seedArchiveAt(10);
    advance(12);
    await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
    await cold(true);

    advance(26);
    write();
    await cold(true);
    await purgeOldLayerData_ACU();
    await cold(true);
    expect(frameAt(10)).toBeUndefined();

    advance(28);
    write();
    await cold(true);

    runtime.settings_ACU.manualUpdateBatchSize = 4;
    const stop = new AbortController();
    const firstFloors: number[][] = [];
    host.respond.mockImplementation(async ({ floors }, _, { tableData }) => {
      if (host.respond.mock.calls.length === 2) {
        stop.abort();
        return empty;
      }
      firstFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const p1 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
    expect(p1.outcome, p1.error).toBe('stopped');
    await cold(true);

    const resumedFloors: number[][] = [];
    host.respond.mockReset().mockImplementation(async ({ floors }, _, { tableData }) => {
      resumedFloors.push([...floors]);
      return insertForTable(tableData, 'sheet_c', floors.map((n: number) => `C-${n}`));
    });
    const p2 = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(p2.success, p2.error).toBe(true);
    expect([...firstFloors.flat(), ...resumedFloors.flat()]).toEqual(
      Array.from({ length: 28 }, (_, i) => i + 1),
    );
  });

  it('B-4（[手工帧补充] 旧聊天形态）：仅在单表结构快照（reason=schema_change）保存真实导入基线 8，改法 B 是否导致丢失导入起点', async () => {
    // 手工帧补充：模拟旧聊天——根存档只含 sheet_a，sheet_b 在 10 楼以单表快照（reason=schema_change，非 import）
    // 继承早年真实导入基线 lastImportBaselineAiFloor=8（原导入帧已不在）
    advance(12);
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', 'A原']);
    b.content.push(['1', '早年导入B行']);
    host.template = JSON.stringify({ mate, sheet_a: a, sheet_b: b });
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: { mate, sheet_a: a } as any,
      reason: 'compaction',
      createdAt: 1,
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 6 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    host.chat[5].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: { version: 2, checkpoint: root.checkpoint, logEntries: [] },
      },
    };
    host.chat[9].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-legacy-sheet-import',
          logEntries: [],
          sheetTimelineEvents: [{
            ordinal: 0,
            checkpoint: {
              kind: 'sheet_full',
              reason: 'schema_change',
              createdAt: 2,
              sheetKey: 'sheet_b',
              data: b,
              scheduleSummary: { lastImportBaselineAiFloor: 8 },
              event: { filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [] },
              timeline: { kind: 'sheet_reveal', activateAtMessageIndex: 9, afterSeq: 0 },
            },
          }],
        },
      },
    };
    write();
    await cold(true);

    // 若改法 B 忽略非 import reason 的单表快照，则此处 lastImportBaselineAiFloor 会退化为 0
    expect(history('sheet_b').lastImportBaselineAiFloor).toBe(8);
    expect(history('sheet_b').lastCompletedAiFloor).toBe(8);
  });
});
