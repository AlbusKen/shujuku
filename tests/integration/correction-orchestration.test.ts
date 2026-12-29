// @vitest-environment jsdom
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { processUpdates_ACU } from '../../src/presentation/triggers/update-process';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { establishCurrentTableArchive_ACU } from '../../src/service/table/table-v2-recovery-service';
import { orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, prepareManualCatchUpPlan_ACU, processGroupedRuntimeChunk_ACU } from '../../src/service/table/update-orchestrator';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { getSheetColumnProjection_ACU } from '../../src/shared/ddl-utils';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'correction-orchestration', template: '', respond: vi.fn(), save: vi.fn() }));
vi.mock('../../src/service/ai/prompt-builder', async original => ({
  ...(await original<typeof import('../../src/service/ai/prompt-builder')>()),
  callCustomOpenAI_ACU: host.respond,
  prepareAIInput_ACU: async (chat: any[], _mode: string, _keys: string[], options: any) => ({
    floors: chat.map(m => Number(m.mes)), messages: [{ role: 'user', content: '填表' }],
    rows: structuredClone(options.tableData?.sheet_a?.content),
  }),
}));
vi.mock('../../src/shared/host-api', async original => ({
  ...(await original<typeof import('../../src/shared/host-api')>()),
  SillyTavern_API_ACU: { getCurrentChatId: () => host.id, chatId: host.id },
}));
vi.mock('../../src/data/gateways/chat-gateway', async original => ({
  ...(await original<typeof import('../../src/data/gateways/chat-gateway')>()),
  getChatArray_ACU: () => host.chat, getCurrentChatId_ACU: () => host.id,
  saveChatToHostStrict_ACU: host.save, saveChatToHostCoalesced_ACU: host.save, saveChatToHost_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async original => ({
  ...(await original<typeof import('../../src/data/repositories/profile-repo')>()),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', () => ({
  loadAllChatMessages_ACU: async () => host.chat, getCombinedWorldbookContent_ACU: async () => '',
  updateReadableLorebookEntry_ACU: async () => {}, refreshMergedDataAndNotify_ACU: async () => refresh(),
}));

const mate = { type: 'chatSheets', version: 1 };
const disk = `tests/integration/.correction-orchestration-${process.pid}.json`;
const write = () => writeFileSync(disk, JSON.stringify(host.chat));
const read = () => JSON.parse(readFileSync(disk, 'utf8'));
const frame = (floor: number, chat = host.chat) => chat[floor - 1]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const values = (table: any) => table.content.slice(1).map((row: string[]) => row[1]);
const history = (sheetKey: string) => resolveTableHistoryStateFromChat_ACU(host.chat, {
  sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
});
function advance(floor: number) {
  while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
}
function sheet(name: 'A' | 'B' | 'C', extra = false) {
  const uid = `sheet_${name.toLowerCase()}`;
  const orderNo = 'ABC'.indexOf(name);
  return {
    name, uid, orderNo, content: [['row_id', '名称', ...(extra ? ['备注'] : [])]],
    sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '',
      ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT${extra ? ',' : ''} -- 名称\n${extra ? " memo TEXT DEFAULT '待补' -- 备注\n" : ''});` },
    updateConfig: { groupId: orderNo + 1, updateFrequency: 2, batchSize: 2, skipFloors: 0, contextDepth: 5 }, exportConfig: {},
  };
}
async function refresh() {
  clearLiveReplayCache_ACU();
  const state = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
    updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true,
  });
  expect(state).not.toBeNull();
  runtime._set_currentJsonTableData_ACU(state!.data);
}
async function template(tables: Record<string, ReturnType<typeof sheet>>) {
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify({ mate, ...tables }), {
    presetName: '测试模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('更正与重填编排 %s', mode => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    host.chat = [];
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => write());
    runtime._set_wasStoppedByUser_ACU(false);
    runtime._set_coreApisAreReady_ACU(true);
    runtime._set_currentChatFileIdentifier_ACU(host.id);
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    Object.assign(runtime.settings_ACU, {
      storageMode: mode, dataIsolationEnabled: false, vectorMemoryEnabled: false, tableMaxRetries: 1,
      manualUpdateBatchSize: 2, manualUpdateContextDepth: 1, maxConcurrentGroups: 1,
      autoUpdateTokenThreshold: 0, skipUpdateFloors: 0, tableApiPreset: '', tableApiPresetOverridesByName: {},
      apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' },
      charCardPrompt: [{ role: 'system', content: '填表' }],
    });
  });
  afterEach(() => { disposeStorageProvider(); rmSync(disk, { force: true }); });

  async function cold() {
    const saves = host.save.mock.calls.length;
    disposeStorageProvider();
    host.chat = read();
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
    expect(host.save).toHaveBeenCalledTimes(saves);
    return runtime.currentJsonTableData_ACU as Record<string, any>;
  }
  async function seed(root = 19, current = root, filled = true) {
    advance(current);
    const data = { mate, sheet_a: sheet('A'), sheet_b: sheet('B') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    if (filled) for (const table of [data.sheet_a, data.sheet_b]) table.content.push(['1', '原值'], ['2', '保留']);
    const created = buildCanonicalFullCheckpoint_ACU({ data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: filled ? { sheet_a: { lastFilledAiFloor: root }, sheet_b: { lastFilledAiFloor: root } } : {},
    });
    if (!created.checkpoint) throw Error(created.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: root - 1, isolationKey: '', checkpoint: created.checkpoint });
    write();
    await cold();
  }
  const insert = (key: string, names: string[]) => `<tableEdit><!--\n${names.map(name => mode === 'sqlite'
    ? `INSERT INTO ${key}(name) VALUES('${name}');`
    : `insertRow(${['sheet_a','sheet_b','sheet_c'].indexOf(key)},{"0":"${name}"})`).join('\n')}\n--></tableEdit>`;
  const catchUp = (keys: string[], abortController?: AbortController) => orchestrateManualCatchUp_ACU(keys, refresh, { abortController });
  const automatic = () => executeAutoUpdatePlan_ACU(
    buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, ''), runtime.settings_ACU, vi.fn(), {
      processUpdates: processUpdates_ACU, processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      loadAllChatMessages: async () => {}, purgeOldLayerData: async () => {}, refreshData: refresh,
    });
  const requests = () => host.respond.mock.calls.map(([input, , options]) => [options.targetSheetKeys[0], input.floors]);
  function respondByFloor(stop = 0) {
    const controller = new AbortController();
    host.respond.mockImplementation(async ({ floors }, _, { targetSheetKeys: [key] }) => {
      if (host.respond.mock.calls.length === stop) controller.abort();
      return insert(key, floors.map((n: number) => `${key}-${n}`));
    });
    return controller;
  }

  it.each([2, 3, 4])('两组追平第 %i 次请求停止，冷启动续填不漏不重且批次计数准确', async stop => {
    await seed(3, 4, false);
    const keys = ['sheet_a', 'sheet_b'];
    const result = await catchUp(keys, respondByFloor(stop));
    expect(result.outcome, result.error).toBe('stopped');
    expect(result.committedBucketCount).toBe(stop - 1);
    const partial = await cold();
    const committed = requests().slice(0, -1);
    expect(frame(4).manualRefillProgress).toMatchObject({ status: 'stopped', totalBuckets: 4, bucketIndex: stop - 2 });
    for (const key of keys) {
      expect(values(partial[key])).toEqual(committed.filter(([k]) => key === k).flatMap(([, ns]) => ns.map((n: number) => `${key}-${n}`)));
    }
    const interrupted = requests().at(-1);
    const resumed = await catchUp(keys);
    expect(resumed.success, resumed.error).toBe(true);
    const final = await cold();
    // 续跑按各表前沿重新分波，落后的另一组可以先执行。
    expect(requests().slice(stop).find(([key]) => key === interrupted![0])).toEqual(interrupted);
    expect(requests()).toHaveLength(5);
    expect(resumed.committedBucketCount).toBe(5 - stop);
    expect(frame(4).manualRefillProgress).toMatchObject({ totalBuckets: 5 - stop, bucketIndex: 4 - stop });
    for (const key of keys) {
      expect(values(final[key])).toEqual([1,2,3,4].map(n => `${key}-${n}`));
      expect(history(key).lastCompletedAiFloor).toBe(4);
    }
    expect((await prepareManualCatchUpPlan_ACU(keys)).plan?.waves).toEqual([]);
  });

  it('换模板新增空表的起点不受另一张表同时加列影响', async () => {
    await seed(10, 16);
    await template({ sheet_a: sheet('A', true), sheet_b: sheet('B'), sheet_c: sheet('C') });
    await cold();
    expect(history('sheet_c')).toMatchObject({ introductionFloor: 16, lastImportBaselineAiFloor: 16, lastCompletedAiFloor: 16 });
    advance(18);
    const plan = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
    expect(plan.tablesToUpdate.find(item => item.sheetKey === 'sheet_c')?.indices).toEqual([16, 17]);
    expect((await prepareManualCatchUpPlan_ACU(['sheet_c'])).plan?.waves.flatMap(w => w.messageIndices)).toEqual(Array.from({ length: 18 }, (_, i) => i));
  });

  async function addEmptyTableAt16() {
    await seed(10, 16);
    const a = sheet('A'), b = sheet('B');
    a.updateConfig.updateFrequency = b.updateConfig.updateFrequency = 0;
    const c = sheet('C');
    c.updateConfig.batchSize = runtime.settings_ACU.manualUpdateBatchSize = 1;
    await template({ sheet_a: a, sheet_b: b, sheet_c: c });
    const initial = await cold();
    expect(initial.sheet_c.content).toEqual([['row_id', '名称']]);
    return initial;
  }

  it.each(['追平', '自动'])('100/160 缩比：新空表%s，只有追平回补历史', async action => {
    const initial = await addEmptyTableAt16();
    expect(history('sheet_c').lastCompletedAiFloor).toBe(16);
    const floors = Array.from({ length: 18 }, (_, i) => i + 1);
    expect((await prepareManualCatchUpPlan_ACU(['sheet_c'])).plan?.waves.flatMap(w => w.messageIndices)).toEqual(floors.slice(0, 16).map(f => f - 1));
    expect(buildAutoUpdatePlan_ACU(host.chat, initial, runtime.settings_ACU, '').tablesToUpdate).toEqual([]);
    const root = structuredClone(frame(10));
    advance(18);
    respondByFloor();
    const result = action === '自动' ? await automatic() : await catchUp(['sheet_c']);
    expect(result.success).toBe(true);
    if (action === '自动') expect(requests()).toEqual([['sheet_c', [17]], ['sheet_c', [18]]]);
    else expect(requests()).toEqual(floors.map(f => ['sheet_c', [f]]));
    const final = await cold();
    if (action === '自动') expect(values(final.sheet_c)).toEqual(['sheet_c-17', 'sheet_c-18']);
    else expect(values(final.sheet_c)).toEqual(floors.map(f => `sheet_c-${f}`));
    expect(history('sheet_c').lastCompletedAiFloor).toBe(18);
    if (action === '自动') expect(frame(10)).toEqual(root);
    else expect(values(frame(10).checkpoint.data.sheet_c)).toEqual(floors.slice(0, 10).map(f => `sheet_c-${f}`));
    expect(final.sheet_a.content).toEqual(initial.sheet_a.content);
    for (const floor of [17, 18]) {
      expect(frame(floor).logEntries).toMatchObject([{ targetMessageIndex: floor - 1, filledSheetKeys: ['sheet_c'] }]);
      expect(frame(floor).logEntries[0]).not.toHaveProperty('ownerMessageIndex');
    }
    for (const maxMessageIndex of [9, 14, 15]) {
      const early = await loadTableStateFromFramesV2Detailed_ACU(read(), '', {
        maxMessageIndex, updateRuntimeState: false, skipSnapshotCache: true, compatibilityMode: 'disabled',
      });
      expect(early).not.toBeNull();
      if (action === '追平') expect(values(early!.data.sheet_c)).toEqual(floors.slice(0, maxMessageIndex + 1).map(f => `sheet_c-${f}`));
      else if (maxMessageIndex < 15) expect(early!.data.sheet_c).toBeUndefined();
      else expect(early!.data.sheet_c).toEqual(initial.sheet_c);
    }
  });

  it.each([false, true])('100/160 缩比：新空表从第 1 层手动重填，存档前更正、当层合并、之后普通写入，停止续填=%s', async stop => {
    const initial = await addEmptyTableAt16();
    const keys = ['sheet_c'];
    runtime.settings_ACU.manualUpdateContextDepth = 16;
    respondByFloor();
    const snaps: any[] = [];
    host.save.mockImplementation(async () => { write(); snaps.push(read()); });
    const run = (resumeSession: boolean) => orchestrateManualUpdate_ACU(keys, processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, resumeSession, onProgress: event => {
        if (stop && !resumeSession && event.phase === 'preparing' && requests().length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    const result = await run(false);
    runtime._set_wasStoppedByUser_ACU(false);
    expect(result.success, result.error).toBe(!stop);
    if (stop) {
      const partial = await cold();
      expect(values(partial.sheet_c)).toEqual(['sheet_c-1', 'sheet_c-2']);
      expect(history('sheet_c').lastCompletedAiFloor).toBe(2);
      expect(requests()).toEqual([['sheet_c', [1]], ['sheet_c', [2]]]);
      expect(frame(10).logEntries.map((entry: any) => entry.ownerMessageIndex)).toEqual([0, 1]);
      const resumed = await run(true);
      expect(resumed.success, resumed.error).toBe(true);
      expect(resumed.resumedFromSession).toBe(true);
    }
    const final = await cold();
    const batches = Array.from({ length: 16 }, (_, i) => ['sheet_c', [i + 1]]);
    expect(requests()).toEqual(batches);
    const first = snaps.find(chat => frame(10, chat).logEntries.length === 9);
    expect(first).toBeDefined();
    expect(frame(10, first).logEntries).toMatchObject(Array.from({ length: 9 }, (_, ownerMessageIndex) => ({ ownerMessageIndex, targetMessageIndex: 9 })));
    const merged = snaps.find(chat => frame(10, chat).checkpoint.data.sheet_c?.content.length === 11);
    expect(merged).toBeDefined();
    expect(frame(10, merged).logEntries).toEqual([]);
    const all = Array.from({ length: 16 }, (_, i) => `sheet_c-${i+1}`);
    expect(values(frame(10).checkpoint.data.sheet_c)).toEqual(all.slice(0,10));
    for (let floor = 11; floor <= 16; floor++) {
      const logs = frame(floor).logEntries;
      expect(logs).toMatchObject([{ targetMessageIndex: floor - 1, filledSheetKeys: keys }]);
      expect(logs[0]).not.toHaveProperty('ownerMessageIndex');
    }
    expect(values(final.sheet_c)).toEqual(all);
    expect(final.sheet_a.content).toEqual(initial.sheet_a.content);
    expect(history('sheet_c').lastCompletedAiFloor).toBe(16);
  });

  async function editor(rename: boolean, add: boolean) {
    expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
    useVisualizerStore().currentSheetKey = 'sheet_a';
    if (rename) useVisualizerConfigEditing().updateHeader(0, '新名');
    if (add) useVisualizerConfigEditing().addColumn('备注');
    expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    await refresh();
  }
  const target = ['sheet_a'];
  const manual = (clearBeforeUpdate: boolean) => orchestrateManualUpdate_ACU(target, processUpdates_ACU, refresh, { clearBeforeUpdate });
  async function refill(depth = 1) {
    write();
    const before = structuredClone(await cold());
    const progress = history('sheet_a').newColumns;
    runtime.settings_ACU.manualUpdateContextDepth = depth;
    runtime.settings_ACU.manualUpdateBatchSize = depth;
    host.respond.mockReset().mockResolvedValue(insert('sheet_a', ['重填']));
    const result = await manual(true);
    const after = await cold();
    expect(result.success, result.error).toBe(true);
    expect(after.sheet_b.content).toEqual(before.sheet_b.content);
    expect(after.sheet_a.content[0]).toEqual(before.sheet_a.content[0]);
    expect(values(after.sheet_a)).toEqual(['原值', '保留', '重填']);
    expect(history('sheet_a').newColumns).toEqual(progress);
    return after.sheet_a;
  }
  it.each(['加列', '改名', '改名并加列', '先填再加列', '先加列再填'])('编辑器%s后从同层重填，沿用可见列且不复活作废行', async kind => {
    await seed();
    advance(20);
    if (kind === '先加列再填') await editor(false, true);
    if (kind.startsWith('先')) {
      host.respond.mockResolvedValue(insert('sheet_a', ['作废']));
      const result = await manual(false);
      expect(result.success, result.error).toBe(true);
      expect(values((await cold()).sheet_a)).toEqual(['原值', '保留', '作废']);
    }
    if (kind !== '先加列再填') await editor(kind.includes('改名'), kind.includes('加列'));
    const table = await refill();
    const projection = getSheetColumnProjection_ACU(table);
    expect(projection.hiddenPhysicalColumns).toEqual([]);
    expect(projection.visibleColumns[0].header).toBe('row_id');
    const visible = projection.visibleColumns.slice(1).map(column => column.header);
    expect(visible).toEqual([kind.includes('改名') ? '新名' : '名称', ...(kind.includes('加列') ? ['备注'] : [])]);
    expect(table.content[0]).toEqual(['row_id', ...visible]);
  });
  it.each(['跨层恢复', '同层带列恢复', '隐藏后带列恢复再改模板'])('%s后重填保留隐藏前的行', async kind => {
    await seed();
    if (kind === '同层带列恢复') advance(20);
    await template({ sheet_b: sheet('B') });
    expect((await cold()).sheet_a).toBeUndefined();
    advance(20);
    const a = sheet('A', kind !== '跨层恢复');
    await template({ sheet_a: a, sheet_b: sheet('B') });
    if (kind === '隐藏后带列恢复再改模板') {
      a.sourceData.note = '修改描述';
      await template({ sheet_a: a, sheet_b: sheet('B') });
    }
    expect(values((await cold()).sheet_a)).toEqual(['原值', '保留']);
    await refill();
  });
  it.each(['模板加列', '编辑器加列', '中途恢复', '范围内隐藏再恢复'])('范围中间层%s后重填', async kind => {
    await seed();
    if (kind === '范围内隐藏再恢复') advance(20);
    if (kind.includes('恢复')) await template({ sheet_b: sheet('B') });
    advance(21);
    if (kind === '编辑器加列') await editor(false, true);
    else await template({ sheet_a: sheet('A', true), sheet_b: sheet('B') });
    advance(22);
    expect((await refill(3)).content[0]).toEqual(['row_id', '名称', '备注']);
  });
  it('重填最近三楼含普通完整存档：预检收敛旧存档后，提示和冷读保留范围前的行', async () => {
    await seed(4, 8);
    host.chat[7].TavernDB_ACU_IsolatedData = structuredClone(host.chat[3].TavernDB_ACU_IsolatedData);
    const latest = frame(8).checkpoint;
    latest.data.sheet_a.content.push(['3', '范围内作废']);
    latest.data.sheet_b.content.push(['3', '旁表保留']);
    write();
    await cold();
    runtime.settings_ACU.manualUpdateContextDepth = 3;
    runtime.settings_ACU.manualUpdateBatchSize = 3;
    host.respond.mockResolvedValue(insert('sheet_a', ['重填']));
    const result = await manual(true);
    expect(result.success, result.error).toBe(true);
    expect(host.respond.mock.calls[0][0].rows).toEqual([['row_id', '名称'], ['1', '原值'], ['2', '保留']]);
    const after = await cold();
    expect(values(after.sheet_a)).toEqual(['原值', '保留', '重填']);
    expect(values(after.sheet_b)).toEqual(['原值', '保留', '旁表保留']);
    expect(frame(4).checkpoint).toBeUndefined();
    expect(host.chat[3].TavernDB_ACU_IsolatedData[''].recoveryBackup.recoveryKind).toBe('redundant_full_checkpoint_convergence');
  });
  it.each(['模板', '编辑器'])('重填起点是当前表格存档，保留范围前数据与同层%s结构', async source => {
    await seed();
    advance(20);
    const b = sheet('B');
    b.sourceData.note = '建档';
    await template({ sheet_a: sheet('A'), sheet_b: b });
    const { commit } = await establishCurrentTableArchive_ACU({ confirmProceed: true });
    expect(commit?.targetMessageIndex).toBe(19);
    await cold();
    if (source === '编辑器') await editor(false, true);
    else await template({ sheet_a: sheet('A', true), sheet_b: b });
    expect(frame(20).checkpoint.archiveProvenance.kind).toBe('current_table_archive');
    expect((await refill()).content[0]).toEqual(['row_id', '名称', '备注']);
  });
  it('只能兼容读出的旧聊天仍可重填，保留范围前两行', async () => {
    await seed();
    advance(20);
    await template({ sheet_a: sheet('A', true), sheet_b: sheet('B') });
    advance(21);
    const b = sheet('B');
    b.sourceData.note = '变更';
    await template({ sheet_a: sheet('A', true), sheet_b: b });
    const duplicate = structuredClone((await cold()).sheet_a);
    duplicate.content.push([' 1 ', '重复']);
    frame(20).logEntries.push({ seq: 1, entryId: 'legacy', createdAt: 1, source: 'system', targetMessageIndex: 19, aiFloor: 20,
      filledSheetKeys: [], changedSheetKeys: target, groupKeys: [], operations: [
        { kind: 'sheet_replace', sheetKey: 'sheet_a', sheet: duplicate, reason: 'system' },
        { kind: 'sql_sheet_batch', sheetKey: 'sheet_a', tableName: 'sheet_a', reason: 'system',
          statements: ["UPDATE sheet_a SET name = '更新' WHERE row_id = 1"] },
      ] });
    clearLiveReplayCache_ACU();
    const opts = { maxMessageIndex: 19, updateRuntimeState: false, backgroundFixation: 'skip', skipSnapshotCache: true } as const;
    await expect(loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { ...opts, compatibilityMode: 'disabled' })).rejects.toThrow();
    expect((await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', opts))?.baseKind).toBe('compat_tolerant_replay');
    expect((await refill(2)).content[0]).toEqual(['row_id', '名称', '备注']);
  });
  it('恢复来源缺失时停止，不能让模板空壳覆盖已有行', async () => {
    await seed();
    await template({ sheet_b: sheet('B') });
    advance(20);
    await template({ sheet_a: sheet('A', true), sheet_b: sheet('B') });
    // 旧聊天只剩无行的隐藏证据；恢复快照包含本层数据，不能直接拿来当作范围前的行。
    const hide = frame(19).sheetTimelineEvents.find(({ checkpoint }: any) => checkpoint.timeline.kind === 'sheet_hide');
    hide.checkpoint.data.content.length = 1;
    delete frame(19).checkpoint.data.sheet_a;
    write();
    expect(values((await cold()).sheet_a)).toEqual(['原值', '保留']);
    const before = read();
    host.respond.mockResolvedValue(insert('sheet_a', ['不应请求']));
    const result = await manual(true);
    expect(result.success).toBe(false);
    expect(host.respond).not.toHaveBeenCalled();
    expect(read()).toEqual(before);
    expect(values((await cold()).sheet_a)).toEqual(['原值', '保留']);
  });
});
