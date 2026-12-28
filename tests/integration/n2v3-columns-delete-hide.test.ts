// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import {
  collectV2FullCheckpointIndices_ACU,
  writeInitFullCheckpointFrameV2_ACU,
} from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({
  chat: [] as any[],
  id: 'n2v3-columns-delete-hide',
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

describe.each(['native', 'sqlite'] as const)('N2V3 加列/删楼/隐藏组合 (%s)', mode => {
  const disk = `tests/integration/.n2v3-cols-del-hide-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.id = `n2v3-cols-del-hide-${mode}`;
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

  async function seedArchiveAt10() {
    advance(10);
    const a = makeSheet('A');
    const b = makeSheet('B');
    a.content.push(['1', '原1'], ['2', '原2']);
    b.content.push(['1', 'B原']);
    const data = { mate, sheet_a: a, sheet_b: b };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 10 }, sheet_b: { lastFilledAiFloor: 10 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
    write();
    await cold();
  }

  // =========================================================================
  // 组合 1：先加列再隐藏再恢复
  // =========================================================================

  it.each(['恢复后再补列', '补列后再隐藏恢复', '隐藏后带第二列恢复再补列'] as const)(
    '组合1（决定5+决定6+经理裁定4）：先加列再隐藏再恢复(%s)，冷启动严格回放不丢补列值',
    async scenario => {
      await seedArchiveAt10();
      // 第 12 楼加第 1 列「备注」
      advance(12);
      const col1 = { header: '备注', sql: 'memo', def: '待补' };
      const col2 = { header: '来源', sql: 'origin', def: '未知' };
      await applyTemplate({ sheet_a: makeSheet('A', [col1]), sheet_b: makeSheet('B') });
      await cold();

      if (scenario === '补列后再隐藏恢复') {
        host.respond.mockImplementation(async ({ floors }) => {
          if (floors.includes(1)) return edit('updateRow(0,0,{"1":"已补1"})', "UPDATE sheet_a SET memo='已补1' WHERE row_id=1;");
          if (floors.includes(5)) return edit('updateRow(0,1,{"1":"已补2"})', "UPDATE sheet_a SET memo='已补2' WHERE row_id=2;");
          return empty;
        });
        const filled = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
        expect(filled.success, filled.error).toBe(true);
        await cold(true);
        host.respond.mockReset();
      }

      // 第 14 楼隐藏 sheet_a
      advance(14);
      await applyTemplate({ sheet_b: makeSheet('B') });
      expect((await cold(true)).sheet_a).toBeUndefined();

      // 第 16 楼恢复 sheet_a（其中一分支同时再加第二列「来源」）
      advance(16);
      const revealCols = scenario === '隐藏后带第二列恢复再补列' ? [col1, col2] : [col1];
      await applyTemplate({ sheet_a: makeSheet('A', revealCols), sheet_b: makeSheet('B') });
      const revealed = await cold(true);
      expect(history('sheet_a').introductionFloor).toBeUndefined(); // 决定 6：隐藏后恢复不算新表

      if (scenario === '补列后再隐藏恢复') {
        expect(revealed.sheet_a.content[1]).toEqual(['1', '原1', '已补1']);
        expect(revealed.sheet_a.content[2]).toEqual(['2', '原2', '已补2']);
        return;
      }

      // 恢复后一键追平补列（跨存档第 10 楼写更正并合并，且需穿透第 14/16 楼的隐藏恢复！）
      host.respond.mockImplementation(async ({ floors }) => {
        if (floors.includes(1)) {
          return scenario === '隐藏后带第二列恢复再补列'
            ? edit('updateRow(0,0,{"1":"已补1","2":"源1"})', "UPDATE sheet_a SET memo='已补1', origin='源1' WHERE row_id=1;")
            : edit('updateRow(0,0,{"1":"已补1"})', "UPDATE sheet_a SET memo='已补1' WHERE row_id=1;");
        }
        if (floors.includes(5)) {
          return scenario === '隐藏后带第二列恢复再补列'
            ? edit('updateRow(0,1,{"1":"已补2","2":"源2"})', "UPDATE sheet_a SET memo='已补2', origin='源2' WHERE row_id=2;")
            : edit('updateRow(0,1,{"1":"已补2"})', "UPDATE sheet_a SET memo='已补2' WHERE row_id=2;");
        }
        return empty;
      });
      const out = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
      expect(out.success, out.error).toBe(true);

      const final = await cold(true);
      // 经理裁定 4：跨层写入以回放为准，第 16 楼恢复快照不得把更早楼层补好的列值抹回默认值！
      if (scenario === '隐藏后带第二列恢复再补列') {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '备注', '来源']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '已补1', '源1']);
        expect(final.sheet_a.content[2]).toEqual(['2', '原2', '已补2', '源2']);
      } else {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '备注']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '已补1']);
        expect(final.sheet_a.content[2]).toEqual(['2', '原2', '已补2']);
      }
      expect(frame(10).logEntries).toEqual([]);
    },
  );

  // =========================================================================
  // 组合 2：删掉存档层之前的一层后追平
  // =========================================================================

  it.each(['删前无更正', '删前已有更正'] as const)(
    '组合2（决定2+规则4/5）：删掉存档层之前的中间楼层后追平(%s)，已有更正保留且后续合并成功',
    async variant => {
      await seedArchiveAt10();
      advance(14);
      // 第 14 楼新增空表 sheet_c
      await applyTemplate({ sheet_a: makeSheet('A'), sheet_b: makeSheet('B'), sheet_c: makeSheet('C') });
      await cold();

      runtime.settings_ACU.manualUpdateBatchSize = 3;
      if (variant === '删前已有更正') {
        // 先追平 1 批（1..3 楼）在存档第 10 楼落下更正记录
        const stop = new AbortController();
        host.respond.mockImplementation(async ({ floors }) => {
          if (host.respond.mock.calls.length === 2) stop.abort();
          return edit(
            floors.map((n: number) => `insertRow(2,{"0":"C-${n}"})`).join('\n'),
            floors.map((n: number) => `INSERT INTO sheet_c(name) VALUES('C-${n}');`).join('\n'),
          );
        });
        const first = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh, { abortController: stop });
        expect(first.outcome, first.error).toBe('stopped');
        await cold(true);
        expect(frame(10).logEntries.length).toBe(1);
      }

      // 删除存档层之前的第 3 楼（index 2）；存档从 index 9 挪到 index 8
      host.chat.splice(2, 1);
      write();
      const afterDelete = await cold(true);
      expect(values(afterDelete.sheet_a)).toEqual(['原1', '原2']);
      if (variant === '删前已有更正') {
        // 决定 2：存档之前的中间层被删时，更正记录不动
        expect(frame(9).logEntries.length).toBe(1);
        expect(values(afterDelete.sheet_c)).toEqual(['C-1', 'C-2', 'C-3']);
      }

      // 删楼后再一键追平至末尾
      host.respond.mockReset().mockImplementation(async ({ floors }) => edit(
        floors.map((n: number) => `insertRow(2,{"0":"C续-${n}"})`).join('\n'),
        floors.map((n: number) => `INSERT INTO sheet_c(name) VALUES('C续-${n}');`).join('\n'),
      ));
      const resumed = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
      expect(resumed.success, resumed.error).toBe(true);

      const final = await cold(true);
      expect(values(final.sheet_a)).toEqual(['原1', '原2']);
      expect(values(final.sheet_b)).toEqual(['B原']);
      // 规则 5：合并后新存档位置（第 9 楼，index 8）不应残留更正记录
      expect(frame(9).logEntries).toEqual([]);
      if (variant === '删前已有更正') {
        expect(values(final.sheet_c).slice(0, 3)).toEqual(['C-1', 'C-2', 'C-3']);
        expect(values(final.sheet_c).length).toBeGreaterThan(3);
      } else {
        expect(values(final.sheet_c)).toHaveLength(13); // 14 - 1 删楼 = 13 楼
      }
      expect(history('sheet_c').lastCompletedAiFloor).toBe(13);
    },
  );

  // =========================================================================
  // 组合 3：编辑器改名和补列放在同一批
  // =========================================================================

  it.each(['表改名加列同批', '未补列改名再加列同批'] as const)(
    '组合3（决定5+决定6）：编辑器改名和加列放在同一次保存(%s)，随后一键追平补列并冷启动严格回放',
    async scenario => {
      await seedArchiveAt10();
      if (scenario === '未补列改名再加列同批') {
        // 先在第 12 楼加第 1 列「旧备注」（暂不补列）
        advance(12);
        expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
        useVisualizerStore().currentSheetKey = 'sheet_a';
        useVisualizerConfigEditing().addColumn('旧备注');
        expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
        await cold(true);
      }

      // 第 14 楼在编辑器同一次保存中完成「改名 + 加列」
      advance(14);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a';
      if (scenario === '表改名加列同批') {
        useVisualizerConfigEditing().renameSheet('A新表名');
        useVisualizerConfigEditing().addColumn('备注');
      } else {
        // 把未补的「旧备注」（数据列 index 1）改名为「新备注」，同次再加「备注二」
        useVisualizerConfigEditing().updateHeader(1, '新备注');
        useVisualizerConfigEditing().addColumn('备注二');
      }
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
      const afterEdit = await cold(true);
      expect(history('sheet_a').introductionFloor).toBeUndefined(); // 决定 6：改名不算新表

      const ddlCols = parseDDLColumnNames(afterEdit.sheet_a.sourceData.ddl);
      host.respond.mockImplementation(async ({ floors }) => {
        if (!floors.includes(1)) return empty;
        if (scenario === '表改名加列同批') {
          return edit(
            'updateRow(0,0,{"1":"表改名补1"})',
            `UPDATE sheet_a SET ${ddlCols[2]}='表改名补1' WHERE row_id=1;`,
          );
        }
        return edit(
          'updateRow(0,0,{"1":"新备补1","2":"备二补1"})',
          `UPDATE sheet_a SET ${ddlCols[2]}='新备补1', ${ddlCols[3]}='备二补1' WHERE row_id=1;`,
        );
      });

      const out = await orchestrateManualCatchUp_ACU(['sheet_a'], refresh);
      expect(out.success, out.error).toBe(true);

      const final = await cold(true);
      expect(frame(10).logEntries).toEqual([]); // 规则 5：存档层已合并
      if (scenario === '表改名加列同批') {
        expect(final.sheet_a.name).toBe('A新表名');
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '备注']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '表改名补1']);
      } else {
        expect(final.sheet_a.content[0]).toEqual(['row_id', '名称', '新备注', '备注二']);
        expect(final.sheet_a.content[1]).toEqual(['1', '原1', '新备补1', '备二补1']);
      }
      expect(values(final.sheet_b)).toEqual(['B原']);
    },
  );
});
