// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { parseDDLColumnNames } from '../../src/data/sqlite/schema-mapper';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { collectV2FullCheckpointIndices_ACU, persistTableMutationLogV2_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { orchestrateManualCatchUp_ACU } from '../../src/service/table/update-orchestrator';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'n2w-columns-delete', template: '', respond: vi.fn(), save: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => Number(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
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
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  getCombinedWorldbookContent_ACU: async () => '',
  refreshMergedDataAndNotify_ACU: async () => {
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
}));

const mate = { type: 'chatSheets', version: 1 };
const empty = '<tableEdit><!--\n--></tableEdit>';

async function replay(strict = false) {
  clearLiveReplayCache_ACU();
  const result = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    ...(strict ? { compatibilityMode: 'disabled' as const } : {}),
  });
  expect(result).not.toBeNull();
  return result!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function applyTemplate(template: Record<string, any>) {
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('N2W 加列与删楼对抗 (%s)', mode => {
  const disk = `tests/integration/.n2w-columns-${process.pid}-${mode}.json`;
  const writeChat = () => writeFileSync(disk, JSON.stringify(host.chat));
  const readChat = () => JSON.parse(readFileSync(disk, 'utf8'));

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [];
    host.id = `n2w-columns-${mode}`;
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => writeChat());
    runtime._set_wasStoppedByUser_ACU(false);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false,
      manualUpdateContextDepth: 5, manualUpdateBatchSize: 5, tableMaxRetries: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, retainRecentLayers: 2, vectorMemoryEnabled: false,
      tableApiPreset: '', tableApiPresetOverridesByName: {}, maxConcurrentGroups: 1,
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    clearLiveReplayCache_ACU();
  });

  afterEach(() => {
    disposeStorageProvider();
    rmSync(disk, { force: true });
    vi.restoreAllMocks();
  });

  function makeSheet(name: 'A' | 'B', extraCols: Array<{ header: string; sql: string; def: string }> = []) {
    const uid = `sheet_${name.toLowerCase()}`;
    const colLines = [
      ' row_id INTEGER PRIMARY KEY, -- 行号',
      ` name TEXT${extraCols.length ? ',' : ''} -- 名称`,
      ...extraCols.map((c, idx) => ` ${c.sql} TEXT DEFAULT '${c.def}'${idx < extraCols.length - 1 ? ',' : ''} -- ${c.header}`),
    ];
    return {
      uid, name, orderNo: name === 'A' ? 0 : 1,
      content: [['row_id', '名称', ...extraCols.map(c => c.header)]],
      sourceData: {
        note: '', initNode: '', deleteNode: '', updateNode: '',
        ddl: `CREATE TABLE ${uid} (\n${colLines.join('\n')}\n);`,
      },
      updateConfig: { groupId: 1, updateFrequency: 3, batchSize: 3, skipFloors: 0, contextDepth: 5 },
      exportConfig: {},
    };
  }

  function advance(floor: number) {
    while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
  }

  async function coldStart(chat = readChat()) {
    disposeStorageProvider();
    host.chat = chat;
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    return replay(true);
  }

  async function seedArchiveAt10() {
    advance(10);
    const data = { mate, sheet_a: makeSheet('A'), sheet_b: makeSheet('B') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_a.content.push(['1', '保留行'], ['2', '待删行']);
    data.sheet_b.content.push(['1', 'B行']);
    const root = buildCanonicalFullCheckpoint_ACU({
      data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: 10 }, sheet_b: { lastFilledAiFloor: 10 } },
    });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 9, isolationKey: '', checkpoint: root.checkpoint });
    writeChat();
    await coldStart();
  }

  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;
  const catchUp = () => orchestrateManualCatchUp_ACU(['sheet_a'], refresh);

  async function editorEdit(opts: { renameFromIndex?: number; renameTo?: string; addCol?: string }) {
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().currentSheetKey = 'sheet_a';
    if (opts.renameFromIndex !== undefined && opts.renameTo) {
      useVisualizerConfigEditing().updateHeader(opts.renameFromIndex, opts.renameTo);
    }
    if (opts.addCol) {
      useVisualizerConfigEditing().addColumn(opts.addCol);
    }
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    await coldStart();
  }

  it.each(['template', 'editor'] as const)('先后加两列(%s)，中间删楼+删行，补好的两列值不丢、删掉的行不复活', async source => {
    await seedArchiveAt10();
    // 第 12 楼删除第 2 行（row_id=2），第 14 楼更新第 1 行（旧宽 2 列）
    advance(14);
    const d12 = await replay();
    d12.sheet_a.content = d12.sheet_a.content.filter((r: string[]) => r[0] !== '2');
    const delSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 11, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 11),
      afterData: d12 as any, strictSave: true, filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_delete', sheetKey: 'sheet_a', rowId: '2' }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(delSave.saved, delSave.error).toBe(true);
    await coldStart();

    const d14 = await replay();
    d14.sheet_a.content[1] = ['1', '改后名'];
    const updSave = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 13, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 13),
      afterData: d14 as any, strictSave: true, filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '改后名'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(updSave.saved, updSave.error).toBe(true);
    await coldStart();

    // 第 16 楼加第 1 列「备注一」
    advance(16);
    if (source === 'template') {
      await applyTemplate({ mate, sheet_a: makeSheet('A', [{ header: '备注一', sql: 'memo1', def: '缺1' }]), sheet_b: makeSheet('B') });
      await coldStart();
    } else {
      await editorEdit({ addCol: '备注一' });
    }

    // 第 17 楼写入一行 3 列宽（含「备注一」，尚无「备注二」）
    advance(17);
    const d17 = await replay();
    const row3Cells = ['3', '中插行', '中值1'];
    d17.sheet_a.content.push(row3Cells);
    const ins17 = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 16, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 16),
      afterData: d17 as any, strictSave: true, filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '3', cells: row3Cells }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(ins17.saved, ins17.error).toBe(true);
    await coldStart();

    // 第 19 楼加第 2 列「备注二」（中间第 18 楼是非归属楼层）
    advance(19);
    if (source === 'template') {
      await applyTemplate({
        mate,
        sheet_a: makeSheet('A', [
          { header: '备注一', sql: 'memo1', def: '缺1' },
          { header: '备注二', sql: 'memo2', def: '缺2' },
        ]),
        sheet_b: makeSheet('B'),
      });
      await coldStart();
    } else {
      await editorEdit({ addCol: '备注二' });
    }

    const ddlCols = parseDDLColumnNames((await replay()).sheet_a.sourceData.ddl);
    const col1Sql = ddlCols[2];
    const col2Sql = ddlCols[3];

    // 一键追平补齐两列
    host.respond.mockImplementation(async ({ floors }) => {
      if (floors.includes(1)) {
        return edit(
          'updateRow(0,0,{"1":"补1","2":"补2"})',
          `UPDATE sheet_a SET ${col1Sql}='补1', ${col2Sql}='补2' WHERE row_id=1;`,
        );
      }
      return empty;
    });
    const out = await catchUp();
    expect(out.success, out.error).toBe(true);

    // 冷启动严格回放
    const afterBackfill = await coldStart();
    expect(afterBackfill.sheet_a.content[0]).toEqual(['row_id', '名称', '备注一', '备注二']);
    // 删掉的第 2 行不能复活
    expect(afterBackfill.sheet_a.content.slice(1).map((r: string[]) => r[0])).toEqual(['1', '3']);
    // 第 1 行的两列补值都必须保留，且第 14 楼对旧列的修改仍在
    expect(afterBackfill.sheet_a.content[1]).toEqual(['1', '改后名', '补1', '补2']);

    // 删除加列前非归属楼层（第 15 楼，index 14）以及两列之间的非归属楼层（第 18 楼，index 17 -> 删 index 14 后为 index 16）
    const shifted = readChat();
    shifted.splice(17, 1); // 删第 18 楼（两列之间）
    shifted.splice(14, 1); // 删第 15 楼（加列1之前）
    const afterDelete = await coldStart(shifted);
    expect(afterDelete.sheet_a.content.slice(1).map((r: string[]) => r[0])).toEqual(['1', '3']);
    expect(afterDelete.sheet_a.content[1]).toEqual(['1', '改后名', '补1', '补2']);
  });

  it.each(['same_floor', 'separate_floors', 'rename_first'] as const)('编辑器加列与改名混在一起(%s)，补列后冷启动严格回放不丢值', async arrangement => {
    await seedArchiveAt10();
    advance(15);
    const d15 = await replay();
    d15.sheet_a.content[1] = ['1', '十五楼改'];
    const upd15 = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 14, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 14),
      afterData: d15 as any, strictSave: true, filledSheetKeys: ['sheet_a'], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '十五楼改'] }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(upd15.saved, upd15.error).toBe(true);
    await coldStart();

    advance(17);
    if (arrangement === 'same_floor') {
      await editorEdit({ renameFromIndex: 0, renameTo: '标题', addCol: '备注' });
    } else if (arrangement === 'rename_first') {
      await editorEdit({ renameFromIndex: 0, renameTo: '标题' });
      advance(18);
      await editorEdit({ addCol: '备注' });
    } else {
      await editorEdit({ addCol: '备注' });
      advance(18);
      await editorEdit({ renameFromIndex: 0, renameTo: '标题' });
    }

    const changed = readChat().at(-1).TavernDB_ACU_IsolatedData[''].storageFrame;
    expect(changed.newColumnProgress.sheet_a.map((c: any) => c.header)).toEqual(['备注']);
    const ddlCols = parseDDLColumnNames((await replay()).sheet_a.sourceData.ddl);
    const memoSql = ddlCols[2];
    host.respond.mockImplementation(async ({ floors }) => floors.includes(1)
      ? edit('updateRow(0,0,{"1":"已补备注"})', `UPDATE sheet_a SET ${memoSql}='已补备注' WHERE row_id=1;`)
      : empty);

    const out = await catchUp();
    expect(out.success, out.error).toBe(true);
    const final = await coldStart();
    // 去掉原改名与加列事件：存档应仅前移新增列，旧列仍按原名承接旧宽日志。
    const earlier = await coldStart(readChat().slice(0, 16));
    expect(earlier.sheet_a.content[0]).toEqual(['row_id', '名称', '备注']);
    expect(earlier.sheet_a.content[1]).toEqual(['1', '十五楼改', '已补备注']);
    expect(final.sheet_a.content[0]).toEqual(['row_id', '标题', '备注']);
    expect(final.sheet_a.content[1]).toEqual(['1', '十五楼改', '已补备注']);
  });

  it('行宽不一致时，仅放行存档更正新加且当时不存在的列；缺少已有列或加列后的短行必须拒绝', async () => {
    await seedArchiveAt10();
    // 给存档表本身先有一列「已有列」，共 3 列
    advance(14);
    await applyTemplate({
      mate,
      sheet_a: makeSheet('A', [{ header: '备注', sql: 'memo', def: '缺' }]),
      sheet_b: makeSheet('B'),
    });
    await coldStart();
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(
      edit('updateRow(0,0,{"1":"补上"})', "UPDATE sheet_a SET memo='补上' WHERE row_id=1;"),
    );
    expect((await catchUp()).success).toBe(true);
    await coldStart();

    // 1. 在第 12 楼（加列之前）注入仅 1 列的残缺行（连原有「名称」列都缺）-> 严格回放必须拒绝
    const chatMissingExisting = readChat();
    chatMissingExisting[11].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          logEntries: [{
            seq: 1, entryId: 'too-narrow-existing', createdAt: Date.now(), source: 'manual_crud',
            targetMessageIndex: 11, aiFloor: 12, filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [],
            operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1'] }],
          }],
        },
      },
    };
    await expect(loadTableStateFromFramesV2Detailed_ACU(chatMissingExisting, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    })).rejects.toThrow(/行宽不匹配/);

    // 2. 在第 14 楼（原加列事件之后）注入缺「备注」的 2 列短行 -> 严格回放必须拒绝
    const chatAfterAdd = readChat();
    const f14 = chatAfterAdd[13].TavernDB_ACU_IsolatedData[''].storageFrame;
    f14.logEntries.push({
      seq: (f14.logEntries.at(-1)?.seq ?? 0) + 1, entryId: 'too-narrow-after', createdAt: Date.now(), source: 'manual_crud',
      targetMessageIndex: 13, aiFloor: 14, filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells: ['1', '错宽'] }],
    });
    await expect(loadTableStateFromFramesV2Detailed_ACU(chatAfterAdd, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    })).rejects.toThrow(/行宽不匹配/);
  });
});
