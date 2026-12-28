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
  commitCurrentFloorTemplateChanges_ACU,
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
  chatMetadata: {} as Record<string, any>,
  id: 'n2v5-meta-update-rename',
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

async function replay(strict = false, maxMessageIndex?: number) {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false,
    backgroundFixation: 'skip',
    skipSnapshotCache: true,
    ...(strict ? { compatibilityMode: 'disabled' as const } : {}),
    ...(maxMessageIndex !== undefined ? { maxMessageIndex } : {}),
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

describe.each(['native', 'sqlite'] as const)('N2V5 改法 A（meta_update 改名）对抗复核 (%s)', mode => {
  const disk = `tests/integration/.n2v5-meta-${process.pid}-${mode}.json`;
  const write = () => writeFileSync(disk, JSON.stringify(host.chat));
  const read = () => JSON.parse(readFileSync(disk, 'utf8'));
  let caseSeq = 0;

  beforeEach(() => {
    caseSeq += 1;
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.chatMetadata = {};
    host.id = `n2v5-meta-${mode}-${caseSeq}`;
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
    const reload = await storageStrategy.reloadStorageProvider();
    expect(reload.ok, reload.error).toBe(true);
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

  it('A-1a（真实写入路径）：编辑器分三次同楼经临时名互换名字（产出 meta_update + sheet_rebase），冷启动与追平均完好', async () => {
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    write();
    await cold(true);

    const toasts = () => useToastStore().items.map(item => item.text).join('；');

    // 保存 1：甲表 -> 临时名（无别名冲突，编辑器真实写出 meta_update）
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('临时名');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    const f8After1 = frameAt(8);
    expect(f8After1.logEntries.flatMap((e: any) => e.operations || []).some((op: any) => op.kind === 'meta_update' && op.sheetKey === 'sheet_a')).toBe(true);

    // 保存 2（同楼）：乙表 -> 甲表（sheet_a 旧别名冲突转 sheet_rebase，sheet_b 写 meta_update）
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_b');
    useVisualizerConfigEditing().renameSheet('甲表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    // 保存 3（同楼）：临时名 -> 乙表
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('乙表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);

    const after = await cold(true);
    expect(Object.keys(after).filter(k => k.startsWith('sheet_')).sort()).toEqual(['sheet_a', 'sheet_b']);
    expect(after.sheet_a.name).toBe('乙表');
    expect(after.sheet_b.name).toBe('甲表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);

    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `${key}-f${n}`)));
    const caught = await orchestrateManualCatchUp_ACU(['sheet_a', 'sheet_b'], refresh);
    expect(caught.success, caught.error).toBe(true);
    const final = await cold(true);
    expect(values(final.sheet_a)).toEqual(['甲数据1', 'sheet_a-f7', 'sheet_a-f8']);
    expect(values(final.sheet_b)).toEqual(['乙数据1', 'sheet_b-f7', 'sheet_b-f8']);
  });

  it('A-1b（真实写入路径）：模板应用经临时名三步互换两表名，确认写出的是 sheet_rebase 而非 meta_update，冷启动与追平均完好', async () => {
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    write();
    await cold(true);

    // 模板协调对单次模板内冲突别名会 fail-closed；三步经临时名中转是模板应用的真实互换路径
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', '临时名', 0, 1, ['甲表']),
      sheet_b: makeSheet('sheet_b', '乙表', 1, 2),
    });
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', '临时名', 0, 1),
      sheet_b: makeSheet('sheet_b', '甲表', 1, 2, ['乙表']),
    });
    await applyTemplate({
      sheet_a: makeSheet('sheet_a', '乙表', 0, 1, ['临时名']),
      sheet_b: makeSheet('sheet_b', '甲表', 1, 2),
    });

    const f8 = frameAt(8);
    const timelineKinds = (f8.sheetTimelineEvents || []).map((e: any) => e.checkpoint?.timeline?.kind);
    expect(timelineKinds.length).toBeGreaterThanOrEqual(3);
    expect(timelineKinds.every((k: string) => k === 'sheet_rebase')).toBe(true);
    expect((f8.logEntries || []).flatMap((e: any) => e.operations || []).some((op: any) => op.kind === 'meta_update')).toBe(false);

    const after = await cold(true);
    expect(after.sheet_a.name).toBe('乙表');
    expect(after.sheet_b.name).toBe('甲表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
  });

  it('A-1c（真实提交入口 commitCurrentFloorTemplateChanges_ACU）：同批两个 meta_update 互换名字（甲↔乙）', async () => {
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    write();
    await cold(true);
    const cur = await replay(true);
    const targetA = { ...structuredClone(cur.sheet_a), name: '乙表' };
    const targetB = { ...structuredClone(cur.sheet_b), name: '甲表' };
    const swapGuide = { mate, sheet_a: makeSheet('sheet_a', '乙表', 0, 1), sheet_b: makeSheet('sheet_b', '甲表', 1, 2) };
    const swapCommit = await commitCurrentFloorTemplateChanges_ACU({
      isolationKey: '',
      sheetChanges: [
        { kind: 'operations', sheetKey: 'sheet_a', targetSheetData: targetA as any, operations: [{ kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: '乙表' } }] },
        { kind: 'operations', sheetKey: 'sheet_b', targetSheetData: targetB as any, operations: [{ kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: '甲表' } }] },
      ],
      guideData: swapGuide as any,
      syncTemplateScope: true,
      templateSource: swapGuide as any,
      source: 'visualizer_v2_save',
      reason: 'meta_update_swap',
    });
    expect(swapCommit.saved, `meta_update 互换提交失败: ${swapCommit.error}`).toBe(true);
    const afterSwap = await cold(true);
    expect(afterSwap.sheet_a.name).toBe('乙表');
    expect(afterSwap.sheet_b.name).toBe('甲表');
  });

  it('A-1d（[手工帧补充] 旧版无 sheet_rebase 的同帧 meta_update 互换与链式改名 A→B, B→C）', async () => {
    await seedTwoSheets('A表', 'B表', 6);
    advance(8);
    // 手工帧补充：旧版在单条 logEntry 中用两条 meta_update 完成链式改名（sheet_a: A→B, sheet_b: B→C）
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-legacy-meta-chain',
          logEntries: [{
            seq: 1,
            createdAt: 2,
            source: 'template_assistant',
            targetMessageIndex: 7,
            aiFloor: 8,
            filledSheetKeys: [],
            changedSheetKeys: ['sheet_a', 'sheet_b'],
            groupKeys: [],
            operations: [
              { kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: 'B表', sourceData: { tableAliases: ['A表'] } } },
              { kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: 'C表', sourceData: { tableAliases: ['B表'] } } },
            ],
          }],
        },
      },
    };
    write();
    const afterChain = await cold(true);
    expect(afterChain.sheet_a.name).toBe('B表');
    expect(afterChain.sheet_b.name).toBe('C表');
  });

  it('A-2a（真实写入路径）：目标名曾被「已隐藏」的表占用时，meta_update 改名不得被误跳过', async () => {
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    await applyTemplate({ sheet_a: makeSheet('sheet_a', '甲表', 0, 1) });
    await cold(true);

    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('乙表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    expect(frameAt(10).logEntries.flatMap((e: any) => e.operations || []).some((op: any) => op.kind === 'meta_update' && op.sheetKey === 'sheet_a')).toBe(true);

    const afterHidden = await cold(true);
    expect(afterHidden.sheet_a.name).toBe('乙表');
    expect(values(afterHidden.sheet_a)).toEqual(['甲数据1']);
  });

  it('A-2b（真实写入路径）：目标名曾被「已删除」的表占用时，meta_update 改名不得被误跳过', async () => {
    await seedTwoSheets('甲表', '乙表', 6);
    advance(8);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerData().deleteSheet('sheet_b');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    await cold(true);

    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('乙表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), useToastStore().items.map(i => i.text).join('；')).toBe(true);
    const afterDeleted = await cold(true);
    expect(afterDeleted.sheet_a.name).toBe('乙表');
    expect(values(afterDeleted.sheet_a)).toEqual(['甲数据1']);
  });

  it('A-3（真实写入路径 — B-1C 分步变体）：分三次编辑器保存 A→B(8楼) → B→C(10楼) → 新建 A/B(12楼)，追平跨越 10 楼带旧别名的 meta_update', async () => {
    await seedTwoSheets('A表', '留存表', 6);
    const toasts = () => useToastStore().items.map(item => item.text).join('；');

    // 8 楼：编辑器改名 A表 → B表（写出 meta_update，tableAliases=['A表']）
    advance(8);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('B表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 10 楼：编辑器改名 B表 → C表（尚未建新 A/B，写出 meta_update，name='C表', tableAliases=['A表','B表']）
    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('C表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 12 楼：编辑器新建同名空表 A表、B表
    advance(12);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerData().addSheet('A表');
    const newKeyA = useVisualizerStore().currentSheetKey!;
    useVisualizerData().addSheet('B表');
    const newKeyB = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 一键追平两张新表（batchSize=2，跨 6 楼合并 + 8/10 楼 meta_update + 12 楼 sheet_rebase）
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys, tableData }) =>
      `<tableEdit><!--\n${targetSheetKeys.flatMap((key: string) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)).split('\n').slice(1, -1),
      ).join('\n')}\n--></tableEdit>`);
    const out = await orchestrateManualCatchUp_ACU([newKeyA, newKeyB], refresh);
    expect(out.success, `分步改名链后追平失败: ${out.error}`).toBe(true);

    const final = await cold(true);
    expect(final.sheet_a.name).toBe('C表');
    expect(values(final.sheet_a)).toEqual(['甲数据1']);
    expect(final[newKeyA].name).toBe('A表');
    expect(final[newKeyB].name).toBe('B表');
    expect(values(final[newKeyA])).toEqual(Array.from({ length: 12 }, (_, i) => `${newKeyA}-${i + 1}`));
    expect(values(final[newKeyB])).toEqual(Array.from({ length: 12 }, (_, i) => `${newKeyB}-${i + 1}`));
  });

  it('A-4（真实写入路径）：被跳过的 meta_update 带有非冲突旧别名「祖名」，追平合并后截断到 7 楼与最终换回「祖名」模板仍能认回原表', async () => {
    await seedTwoSheets('祖名', '留存表', 6);
    const toasts = () => useToastStore().items.map(item => item.text).join('；');

    // 7 楼：祖名 → A表（meta_update 带 tableAliases=['祖名']）
    advance(7);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('A表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 10 楼：A表 → C表 同时新建同名 A表
    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('C表');
    useVisualizerData().addSheet('A表');
    const newKeyA = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 追平 newKeyA（6 楼前移 sheet_a=C表 + newKeyA=A表；7 楼 meta_update 被跳过并删了 sourceData.tableAliases）
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key], tableData }) =>
      insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)));
    const out = await orchestrateManualCatchUp_ACU([newKeyA], refresh);
    expect(out.success, out.error).toBe(true);

    // 检查 1：回放到第 7 楼（在 10 楼 sheet_rebase 之前），7 楼 meta_update 试图改名成已被 newKeyA 占用的「A表」被跳过，保留原名「祖名」
    const at7 = await replay(true, 6);
    expect(at7.sheet_a.name).toBe('祖名');

    // 检查 2：最终态在 12 楼用不同 key 的「祖名」模板切回，必须认回 sheet_a 且不丢失原行、不产生新表
    advance(12);
    await applyTemplate({
      sheet_rekey_origin: makeSheet('sheet_rekey_origin', '祖名', 0, 1),
      sheet_b: makeSheet('sheet_b', '留存表', 1, 2),
      [newKeyA]: makeSheet(newKeyA, 'A表', 2, 3),
    });
    const afterTemplate = await cold(true);
    const activeKeys = Object.keys(afterTemplate).filter(k => k.startsWith('sheet_'));
    expect(activeKeys).toHaveLength(3);
    expect(afterTemplate.sheet_a.name).toBe('祖名');
    expect(values(afterTemplate.sheet_a)).toEqual(['甲数据1']);
    expect(history('sheet_a').introductionFloor).toBeUndefined();
  });

  it('A-4b（真实写入路径）：A→过渡名(7楼) → 过渡名→B(8楼) → B→C并新建A/B(10楼)，追平跳过 8 楼 meta_update 后非冲突别名「过渡名」在 8 楼回放与 12 楼按别名换键时均不得丢失', async () => {
    await seedTwoSheets('A表', '留存表', 6);
    const toasts = () => useToastStore().items.map(item => item.text).join('；');

    // 7 楼：A表 → 过渡名
    advance(7);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('过渡名');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 8 楼：过渡名 → B表（meta_update 携带 tableAliases=['A表','过渡名']）
    advance(8);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('B表');
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 10 楼：B表 → C表 同时新建同名 A表、B表
    advance(10);
    write();
    await cold(true);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet('sheet_a');
    useVisualizerConfigEditing().renameSheet('C表');
    useVisualizerData().addSheet('A表');
    const newKeyA = useVisualizerStore().currentSheetKey!;
    useVisualizerData().addSheet('B表');
    const newKeyB = useVisualizerStore().currentSheetKey!;
    expect(await useVisualizerSave().saveTemplateToCurrentChat(), toasts()).toBe(true);
    await cold(true);

    // 追平两张新表
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys, tableData }) =>
      `<tableEdit><!--\n${targetSheetKeys.flatMap((key: string) =>
        insertForTable(tableData, key, floors.map((n: number) => `${key}-${n}`)).split('\n').slice(1, -1),
      ).join('\n')}\n--></tableEdit>`);
    const out = await orchestrateManualCatchUp_ACU([newKeyA, newKeyB], refresh);
    expect(out.success, out.error).toBe(true);

    // 12 楼用不同 key 的「过渡名」模板切回，必须按非冲突别名认回 sheet_a
    advance(12);
    await applyTemplate({
      sheet_rekey_mid: makeSheet('sheet_rekey_mid', '过渡名', 0, 1),
      sheet_b: makeSheet('sheet_b', '留存表', 1, 2),
      [newKeyA]: makeSheet(newKeyA, 'A表', 2, 3),
      [newKeyB]: makeSheet(newKeyB, 'B表', 3, 4),
    });
    const afterTemplate = await cold(true);
    expect(Object.keys(afterTemplate).filter(k => k.startsWith('sheet_'))).toHaveLength(4);
    expect(afterTemplate.sheet_a.name).toBe('过渡名');
    expect(values(afterTemplate.sheet_a)).toEqual(['甲数据1']);

    // 追平后回放截断到 8 楼：8 楼 meta_update 因目标名「B表」被占而跳过并删除了 sourceData.tableAliases，导致「过渡名」在 8 楼丢失
    const at8 = await replay(true, 7);
    expect(at8.sheet_a.name).toBe('过渡名');
  });

  it('A-5（[手工帧补充] 无 commitBatchId 旧存档额外合法改名形态）：跨楼让位链与同楼分 seq 改名序列', async () => {
    await seedTwoSheets('A表', 'B表', 6);
    advance(9);
    // 7 楼：无 commitBatchId，同楼分两个 seq 先让位再接手（seq=1: B→C, seq=2: A→B）
    host.chat[6].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-legacy-seq-12',
          logEntries: [
            {
              seq: 1, createdAt: 2, source: 'template_assistant', targetMessageIndex: 6, aiFloor: 7,
              filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [],
              operations: [{ kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: 'C表', sourceData: { tableAliases: ['B表'], note: 'seq1' } } }],
            },
            {
              seq: 2, createdAt: 3, source: 'template_assistant', targetMessageIndex: 6, aiFloor: 7,
              filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [],
              operations: [{ kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: 'B表', sourceData: { tableAliases: ['A表'], note: 'seq2' } } }],
            },
          ],
        },
      },
    };
    // 8 楼：无 commitBatchId，同表仅改 note 但 name 不变，重申 tableAliases
    host.chat[7].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-legacy-note',
          logEntries: [{
            seq: 1, createdAt: 4, source: 'template_assistant', targetMessageIndex: 7, aiFloor: 8,
            filledSheetKeys: [], changedSheetKeys: ['sheet_a'], groupKeys: [],
            operations: [{ kind: 'meta_update', sheetKey: 'sheet_a', meta: { name: 'B表', sourceData: { tableAliases: ['A表'], note: '更新注释' } } }],
          }],
        },
      },
    };
    // 9 楼：无 commitBatchId，sheet_b 接手空出的旧名「A表」
    host.chat[8].TavernDB_ACU_IsolatedData = {
      '': {
        _acu_storage_version: 2,
        storageFrame: {
          version: 2,
          headRevision: 'rev-legacy-take-a',
          logEntries: [{
            seq: 1, createdAt: 5, source: 'template_assistant', targetMessageIndex: 8, aiFloor: 9,
            filledSheetKeys: [], changedSheetKeys: ['sheet_b'], groupKeys: [],
            operations: [{ kind: 'meta_update', sheetKey: 'sheet_b', meta: { name: 'A表', sourceData: { tableAliases: ['B表', 'C表'] } } }],
          }],
        },
      },
    };
    write();

    const after = await cold(true);
    expect(after.sheet_a.name).toBe('B表');
    expect(after.sheet_a.sourceData.note).toBe('更新注释');
    expect(after.sheet_b.name).toBe('A表');
    expect(values(after.sheet_a)).toEqual(['甲数据1']);
    expect(values(after.sheet_b)).toEqual(['乙数据1']);
  });
});
