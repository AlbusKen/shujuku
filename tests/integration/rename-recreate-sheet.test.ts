// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDDLColumnNames, parseDDLTableName } from '../../src/data/sqlite/schema-mapper';
import { clearManualRefillSheetDataInRange_ACU, purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { disposeStorageProvider, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { executeCardUpdateCore_ACU, orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { getCurrentChatTemplateScopeState_ACU, getSortedSheetKeys_ACU } from '../../src/service/template/chat-scope';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { useToastStore } from '../../src/presentation-v2/stores/toast-store';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { collectV2FullCheckpointIndices_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'rename-recreate', template: '', respond: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
  TavernHelper_API_ACU: { getCharWorldbookNames: async () => ({ primary: null, additional: [] }) },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat,
  getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: vi.fn().mockResolvedValue(undefined),
  saveChatToHost_ACU: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat,
  updateReadableLorebookEntry_ACU: vi.fn().mockResolvedValue(undefined),
  getCombinedWorldbookContent_ACU: async () => '',
  refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

async function replay() {
  clearLiveReplayCache_ACU();
  const result = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true,
  });
  expect(result).not.toBeNull();
  return result!.data as Record<string, any>;
}

async function refresh() {
  runtime._set_currentJsonTableData_ACU(await replay());
}

async function save() {
  const saved = await useVisualizerSave().saveTemplateToCurrentChat();
  expect(saved, useToastStore().items.map(item => item.text).join('；')).toBe(true);
}

const oldRow = ['1', '原表', '旧行'];
function initSheet(name: string, rows: string[][]) {
  const store = useVisualizerStore();
  store.loadSnapshot({ mate: { type: 'chatSheets', version: 1 } });
  useVisualizerData().addSheet(name);
  const original = store.currentSheetKey!;
  host.template = JSON.stringify(store.tempData);
  _set_TABLE_TEMPLATE_ACU(host.template);
  const data = JSON.parse(host.template);
  data[original].content.push(...rows);
  const init = buildCanonicalFullCheckpoint_ACU({ data, reason: 'init', createdAt: Date.now() });
  if (!init.checkpoint) throw new Error(init.error);
  writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 0, isolationKey: '', checkpoint: init.checkpoint });
  return original;
}

async function openOriginalSheet() {
  const original = initSheet('A', [oldRow]);
  host.chat.push({ is_user: false, mes: '编辑前' });
  runtime._set_currentJsonTableData_ACU(await replay());
  expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
  return original;
}

function summarize(data: Record<string, any>) {
  return Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith('sheet_'))
    .map(([key, sheet]) => [key, { name: sheet.name, rows: sheet.content.slice(1) }]));
}

async function switchTemplate(template: Record<string, any>) {
  host.chat.push({ is_user: false, mes: '切换模板' });
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

async function renameAndAdd(separate: boolean) {
  const original = await openOriginalSheet();
  useVisualizerConfigEditing().renameSheet('B');
  if (separate) {
    await save();
    expect((await replay())[original].sourceData.tableAliases).toContain('A');
  }
  useVisualizerData().addSheet('A');
  const added = useVisualizerStore().currentSheetKey!;
  expect(added).not.toBe(original);
  await save();
  expect(useVisualizerStore().templateBaseData![original].sourceData.tableAliases).toBeUndefined();
  return { original, added };
}

async function appendRows(keys: string[]) {
  const store = useVisualizerStore();
  host.chat.push({ is_user: false, mes: '分别写入' });
  for (const key of keys) {
    store.selectSheet(key);
    const index = store.currentSheet!.content.length - 1;
    store.addRow();
    store.updateCell(index, 0, store.currentSheet!.name);
    store.updateCell(index, 1, '新行');
  }
  const saved = await useVisualizerSave().saveDataToCurrentMessage();
  expect(saved, useToastStore().items.map(item => item.text).join('；')).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('编辑器改名再新建同名表 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    Object.assign(runtime.settings_ACU, {
      manualUpdateContextDepth: 5, manualUpdateBatchSize: 5, skipUpdateFloors: 0,
      retainRecentLayers: 2, vectorMemoryEnabled: false, autoUpdateTokenThreshold: 0,
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
    runtime.settings_ACU.storageMode = mode;
    runtime.settings_ACU.dataIsolationEnabled = false;
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    clearLiveReplayCache_ACU();
  });

  afterEach(() => disposeStorageProvider());

  function advance(floor: number) {
    while (host.chat.length < floor) host.chat.push({ is_user: false, mes: `第${host.chat.length + 1}楼` });
  }

  function progress(sheetKey: string) {
    return resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    }).lastCompletedAiFloor;
  }

  async function fillOriginal() {
    const original = initSheet('甲表', []);
    advance(2);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    const ddl = (await replay())[original].sourceData.ddl;
    const insert = mode === 'sqlite'
      ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, '原表', '旧行');`
      : 'insertRow(0, {"0":"原表","1":"旧行"})';
    host.respond.mockResolvedValue(`<tableEdit><!--\n${insert}\n--></tableEdit>`);
    const result = await orchestrateManualCatchUp_ACU([original], refresh, {});
    expect(result.success, result.error).toBe(true);
    expect((await replay())[original].content.slice(1)).toEqual([oldRow]);
    expect(progress(original)).toBe(2);
    host.respond.mockReset();
    return original;
  }

  async function editAt(floor: number, key: string, rename: string | null, separate = false) {
    advance(floor);
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().selectSheet(key);
    if (rename) useVisualizerConfigEditing().renameSheet(rename);
    if (separate) await save();
    // 第三张表先以独立名称建草稿，再于同次保存前改名；编辑器的甲表候选键已被前两张占用。
    useVisualizerData().addSheet(rename === '丙表' ? '草稿' : rename ? '甲表' : '乙表');
    const added = useVisualizerStore().currentSheetKey!;
    expect(added).not.toBe(key);
    if (rename === '丙表') useVisualizerConfigEditing().renameSheet('甲表');
    await save();
    expect(progress(added)).toBe(floor);
    return added;
  }

  it.each(['同次保存', '分两次保存', '首批空', '仅首批插入', '自动', '连续改名', '只新增不同名'])('跨历史楼层填表：%s', async scenario => {
    const auto = scenario === '自动';
    const twice = scenario === '连续改名';
    const rename = scenario !== '只新增不同名';
    const original = await fillOriginal();
    const added = await editAt(auto ? 7 : 5, original, rename ? '乙表' : null, scenario === '分两次保存');
    const third = twice ? await editAt(7, added, '丙表') : null;
    advance(auto ? 8 : twice ? 9 : 7);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    const keys = third ? [original, added, third] : [original, added];
    expect(keys.map(progress)).toEqual(third ? [2, 5, 7] : [2, auto ? 7 : 5]);
    const calls = new Map<string, number>();
    host.respond.mockImplementation(async (_, __, { tableData, targetSheetKeys }) => {
      const order = getSortedSheetKeys_ACU(tableData);
      const statements = targetSheetKeys.map((key: string) => {
        const n = (calls.get(key) ?? 0) + 1;
        calls.set(key, n);
        const first = key === original && n === 1;
        if ((first && scenario === '首批空') || (!first && scenario === '仅首批插入')) return '';
        const label = `表${keys.indexOf(key)}`;
        const ddl = tableData[key].sourceData.ddl;
        return mode === 'sqlite'
          ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).slice(1).join(', ')}) VALUES ('${label}', '批${n}');`
          : `insertRow(${order.indexOf(key)}, {"0":"${label}","1":"批${n}"})`;
      });
      return `<tableEdit><!--\n${statements.join('\n')}\n--></tableEdit>`;
    });
    if (auto) {
      const plan = buildAutoUpdatePlan_ACU(host.chat, await replay(), { autoUpdateFrequency: 1, updateBatchSize: 3 }, '');
      const groups = Object.entries(plan.updateGroups).map(([key, group]) => ({ ...group, key, requestOptions: null }));
      expect(groups.map(group => group.indices)).toEqual([[2, 3, 4, 5, 6, 7], [7]]);
      const result = await processGroupedRuntimeChunk_ACU(groups, 'auto_independent', { replaceExistingIncremental: true, preserveReadableExistingIncremental: true, syncAfterCommit: false });
      expect(result.success, result.error).toBe(true);
    } else {
      runtime.settings_ACU.manualUpdateBatchSize = 2;
      const result = await orchestrateManualCatchUp_ACU(keys, refresh, {});
      expect(result.success, result.error).toBe(true);
    }
    const floors = keys.map(key => host.respond.mock.calls.flatMap(([input, , opts]) =>
      opts.targetSheetKeys.includes(key) ? [...input.messagesText.matchAll(/初始数据|第(\d+)楼/g)]
        .map(match => Number(match[1] ?? 1)) : []));
    // 决定 6：只有新建的空表追平从首楼补；改名原表接续第 2 楼，自动仍从加入后填。
    const covered = [2, auto ? 7 : 0, 0];
    expect(floors).toEqual(keys.map((_, i) => host.chat.slice(covered[i]).map((_, j) => covered[i] + 1 + j)));
    const expected = {
      [original]: { name: rename ? '乙表' : '甲表', rows: [oldRow] },
      [added]: { name: third ? '丙表' : rename ? '甲表' : '乙表', rows: [] as string[][] },
    };
    if (third) expected[third] = { name: '甲表', rows: [] };
    const newBatches = mode === 'native' ? [1, 2, 3, 4, 5] : [1, 2, 3, 4];
    const batches = scenario === '首批空' ? [[2, 3], newBatches] : scenario === '仅首批插入' ? [[1], []]
      : third ? [[1, 2, 3, 4], [...newBatches, newBatches.length + 1], [...newBatches, newBatches.length + 1]]
      : auto ? [[1, 2], [1]] : [[1, 2, 3], newBatches];
    keys.forEach((key, index) => {
      const rows = expected[key].rows;
      for (const n of batches[index]) rows.push([String(rows.length + 1), `表${index}`, `批${n}`]);
    });
    expect(summarize(await replay())).toEqual(expected);
    expect(keys.map(progress)).toEqual(keys.map(() => host.chat.length));
    disposeStorageProvider();
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    clearLiveReplayCache_ACU();
    const reloaded = await reloadStorageProvider();
    expect(reloaded.ok, reloaded.error).toBe(true);
    expect(summarize(runtime.currentJsonTableData_ACU!)).toEqual(expected);
    expect(keys.map(progress)).toEqual(keys.map(() => host.chat.length));
  });

  if (mode === 'sqlite') it('跨历史楼层填表：早期只选新甲时不按甲表旧名填入原表', async () => {
    const original = await fillOriginal();
    const added = await editAt(5, original, '乙表');
    advance(7);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    host.respond.mockResolvedValue('<tableEdit><!--\n--></tableEdit>');
    const result = await processGroupedRuntimeChunk_ACU([{
      key: 'new', groupId: -1, indices: [2, 3, 5, 6], batchSize: 2, sheetKeys: [added], requestOptions: null,
    }], 'auto_independent');
    expect(result.success, result.error).toBe(true);
    expect(host.respond.mock.calls.map(([, , opts]) => opts.targetSheetKeys)).toEqual([[added]]);
    expect([progress(original), progress(added)]).toEqual([2, 7]);
  });

  it('跨历史楼层填表：当前快照确有两张甲表，调用模型和写入前拦截', async () => {
    const original = await fillOriginal();
    const added = await editAt(5, original, null);
    advance(7);
    const data = await replay();
    data[added].name = data[original].name;
    runtime._set_currentJsonTableData_ACU(data);
    const before = structuredClone(host.chat);
    const plan = buildAutoUpdatePlan_ACU(host.chat, data, { autoUpdateFrequency: 1 }, '');
    const groups = Object.entries(plan.updateGroups).map(([key, group]) => ({ ...group, key, requestOptions: null }));
    const result = await processGroupedRuntimeChunk_ACU(groups, 'auto_independent', { replaceExistingIncremental: true, preserveReadableExistingIncremental: true, syncAfterCommit: false });
    expect(result.success).toBe(false);
    expect(result.error).toContain('无法区分「甲表」对应的多张表');
    expect(host.respond).not.toHaveBeenCalled();
    expect(host.chat).toEqual(before);
  });

  it('改名同时加列再新建原名表，原表的行按编辑器列结构保留', async () => {
    const original = await openOriginalSheet();
    const config = useVisualizerConfigEditing();
    config.renameSheet('B');
    config.addColumn('备注');
    useVisualizerData().addSheet('A');
    const added = useVisualizerStore().currentSheetKey!;
    await save();
    const data = await replay();
    expect(data[original].content).toEqual([['row_id', '列1', '列2', '备注'], [...oldRow, null]]);
    expect(data[added].content).toEqual([['row_id', '列1', '列2']]);
  });

  it('只改名保留旧名，换回原模板继承旧行', async () => {
    const original = await openOriginalSheet();
    useVisualizerConfigEditing().renameSheet('B');
    await save();
    expect((await replay())[original].sourceData.tableAliases).toContain('A');
    await switchTemplate(JSON.parse(host.template));
    expect(summarize(await replay())).toEqual({ [original]: { name: 'A', rows: [oldRow] } });
  });

  it.each(['分两次保存', '同一次保存'])('%s，冷回放仍按键保留各自名称和数据', async scenario => {
    const { original, added } = await renameAndAdd(scenario === '分两次保存');
    const data = await replay();
    expect(summarize(data)).toEqual({
      [original]: { name: 'B', rows: [oldRow] },
      [added]: { name: 'A', rows: [] },
    });
    expect(data[original].sourceData.tableAliases).toBeUndefined();
    const template = JSON.parse(JSON.stringify(data));
    template[original].content.splice(1);
    await appendRows([original, added]);
    const expected = {
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [['1', 'A', '新行']] },
    };
    expect(summarize(await replay())).toEqual(expected);
    await switchTemplate({ mate: template.mate, [original]: template[original] });
    expect(summarize(await replay())).toEqual({ [original]: expected[original] });
    await switchTemplate(template);
    expect(summarize(await replay())).toEqual(expected);
    for (let i = 0; i < 24; i++) host.chat.push({ is_user: false, mes: `后续 ${i}` });
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([host.chat.length - 2]);
    host.chat = JSON.parse(JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    expect(summarize(await replay())).toEqual(expected);
  });

  async function refill(keys: string[]) {
    await refresh();
    const data = await replay();
    const order = getSortedSheetKeys_ACU(data);
    const statements = keys.map(key => {
      const { sourceData: { ddl }, name } = data[key];
      return mode === 'sqlite'
        ? `INSERT INTO ${parseDDLTableName(ddl)} (${parseDDLColumnNames(ddl).join(', ')}) VALUES (1, '${name}', '重填');`
        : `insertRow(${order.indexOf(key)}, {"0":"${name}","1":"重填"})`;
    });
    host.respond.mockResolvedValue(`<tableEdit><!--\n${statements.join('\n')}\n--></tableEdit>`);
    const loaded = await reloadStorageProvider();
    expect(loaded.ok, loaded.error).toBe(true);
    const result = await orchestrateManualUpdate_ACU(keys, (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, keys, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, keys, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate: true });
    expect(result.success, result.error).toBe(true);
    expect(host.respond).toHaveBeenCalled();
  }

  it.each([false, true])('重填从改名前的楼层开始，仅重填 B，不丢新 A 的行（分次保存：%s）', async separate => {
    const { original, added } = await renameAndAdd(separate);
    await appendRows([original, added]);
    const template = JSON.parse(getCurrentChatTemplateScopeState_ACU().templateStr);
    expect(template[original].content).toEqual([['row_id', '列1', '列2']]);
    await refill([original]);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [['1', 'B', '重填']] },
      [added]: { name: 'A', rows: [['1', 'A', '新行']] },
    });
  });

  it('只预清理新 A 后，不应因丢失同批 introduction 令 B 恢复别名 A', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    await refresh();
    await clearManualRefillSheetDataInRange_ACU([0, 1, 2], [added]);
    const data = await replay();
    expect(data[original].sourceData.tableAliases).toBeUndefined();
    expect(summarize(data)).toEqual({
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [] },
    });
  });

  it.each(['可见', '分次保存', '隐藏'])('仅重填新 A，%s的 B 保留改名前后的行', async visibility => {
    const { original, added } = await renameAndAdd(visibility === '分次保存');
    const template = await replay();
    template[original].content.splice(1);
    await appendRows([original, added]);
    if (visibility === '隐藏') {
      await switchTemplate({ mate: template.mate, [added]: template[added] });
      expect(summarize(await replay())).toEqual({ [added]: { name: 'A', rows: [['1', 'A', '新行']] } });
    }
    const beforeCleanup = await replay();
    expect(beforeCleanup[added].content.slice(1)).toEqual([['1', 'A', '新行']]);
    await refill([added]);
    if (visibility === '隐藏') await switchTemplate(template);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [oldRow, ['2', 'B', '新行']] },
      [added]: { name: 'A', rows: [['1', 'A', '重填']] },
    });
  });

  it('同时重填两表，分别得到新内容', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    await refill([original, added]);
    expect(summarize(await replay())).toEqual({
      [original]: { name: 'B', rows: [['1', 'B', '重填']] },
      [added]: { name: 'A', rows: [['1', 'A', '重填']] },
    });
  });

  it('编辑器删除 B 并保存，不影响 A 的行', async () => {
    const { original, added } = await renameAndAdd(false);
    await appendRows([original, added]);
    useVisualizerStore().deleteSheet(original);
    await save();
    expect(summarize(await replay())).toEqual({ [added]: { name: 'A', rows: [['1', 'A', '新行']] } });
  });
});
