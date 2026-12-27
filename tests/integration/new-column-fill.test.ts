// @vitest-environment jsdom

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import * as hostState from '../../src/data/gateways/host-state-gateway';
import { captureZeroLayerCarrier_ACU, physicalHistoryFingerprint_ACU } from '../../src/service/zero-layer/carrier-context';
import { ZERO_LAYER_CARRIER_FIELD_ACU, type ZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/model';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { createZeroLayerTableSettlement_ACU, computeAnchoredTableBackfill_ACU } from '../../src/service/zero-layer/table-settlement';
import { createPinia, setActivePinia } from 'pinia';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { prepareManualCatchUpPlan_ACU, orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU, executeCardUpdateCore_ACU } from '../../src/service/table/update-orchestrator';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU, followGlobalTemplateForCurrentChat_ACU } from '../../src/service/template/template-preset-service';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { collectV2FullCheckpointIndices_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';

const host = vi.hoisted(() => ({ chat: [] as any[], id: 'new-column-fill', template: '', respond: vi.fn(), save: vi.fn() }));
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
    // 首次仅设置模板时没有可回放的完整存档，沿用模板提交后的运行时数据。
    if (collectV2FullCheckpointIndices_ACU(host.chat, '').length) await refresh();
  },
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

async function applyTemplate(template: Record<string, any>) {
  const result = await applyChatTemplateSnapshotWithReconciliation_ACU(JSON.stringify(template), {
    presetName: '切换模板', dataMode: 'seed', destructiveChangeConfirmed: true,
  });
  expect(result.saved, result.error).toBe(true);
}

describe.each(['native', 'sqlite'] as const)('补新列 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockResolvedValue(undefined);
    runtime._set_wasStoppedByUser_ACU(false);
    Object.assign(runtime.settings_ACU, {
      manualUpdateContextDepth: 5, manualUpdateBatchSize: 3, tableMaxRetries: 1, autoUpdateTokenThreshold: 0, skipUpdateFloors: 0,
      retainRecentLayers: 2, vectorMemoryEnabled: false,
      tableApiPreset: '', tableApiPresetOverridesByName: {}, maxConcurrentGroups: 1,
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

  function history(sheetKey: string) {
    return resolveTableHistoryStateFromChat_ACU(host.chat, {
      sheetKey, isolationKey: '', settings: runtime.settings_ACU, isSummaryTable: false,
    });
  }

  const keys = ['sheet_a', 'sheet_b'];
  function sheet(name: string, extra = false) {
    const uid = `sheet_${name.toLowerCase()}`;
    return {
      uid, name, orderNo: name === 'A' ? 0 : 1,
      content: [['row_id', '名称', ...(extra ? ['备注'] : [])]],
      sourceData: { note: '', initNode: '', deleteNode: '', updateNode: '',
        ddl: `CREATE TABLE ${uid} (\n row_id INTEGER PRIMARY KEY, -- 行号\n name TEXT${extra ? ',' : ''} -- 名称\n${extra ? " memo TEXT DEFAULT '待补' -- 备注\n" : ''});` },
      updateConfig: { groupId: 1, updateFrequency: 3, batchSize: 3, skipFloors: 0, contextDepth: 5 }, exportConfig: {},
    };
  }
  function advance(floor: number) {
    while (host.chat.length < floor) host.chat.push({ is_user: false, mes: String(host.chat.length + 1) });
  }
  const empty = '<tableEdit><!--\n--></tableEdit>';
  async function seed(last = 19, lastB = 19, rows?: string[][]) {
    host.chat.length = 0;
    advance(19);
    const data = { mate: { type: 'chatSheets', version: 1 }, sheet_a: sheet('A'), sheet_b: sheet('B') };
    host.template = JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    for (const s of [data.sheet_a, data.sheet_b]) s.content.push(['1', '原值'], ['2', '保留']);
    if (rows) data.sheet_a.content.splice(1, 2, ...rows);
    const root = buildCanonicalFullCheckpoint_ACU({ data: data as any, reason: 'init', createdAt: Date.now(),
      scheduleSummary: { sheet_a: { lastFilledAiFloor: last }, sheet_b: { lastFilledAiFloor: lastB } } });
    if (!root.checkpoint) throw new Error(root.error);
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: 18, isolationKey: '', checkpoint: root.checkpoint });
    await refresh();
    return data;
  }
  async function init(last = 19, both = false, editor = false, floor = 21) {
    const data = await seed(last);
    advance(20);
    if (editor) {
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = keys[0];
      useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    } else {
      await applyTemplate({ mate: data.mate, sheet_a: sheet('A', true), sheet_b: sheet('B', both) });
    }
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    advance(floor);
    host.respond.mockResolvedValue(empty);
  }
  const auto = () => buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
  const catchUp = (abortController?: AbortController) => orchestrateManualCatchUp_ACU(keys, refresh, { abortController });
  const floors = () => host.respond.mock.calls.map(call => call[0].floors);
  async function runAuto() {
    return executeAutoUpdatePlan_ACU(auto(), runtime.settings_ACU, () => {}, {
      processGroupedUpdates: mode === 'native' ? processGroupedRuntimeChunk_ACU : undefined,
      processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(indices, type, options,
        (messages, index, kind, silent, targetKeys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress)),
      purgeOldLayerData: async () => {}, loadAllChatMessages: async () => {}, refreshData: refresh,
    } as any);
  }
  async function coldStart(disk?: string) {
    disposeStorageProvider();
    host.chat = JSON.parse(disk ? readFileSync(disk, 'utf8') : JSON.stringify(host.chat));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
  }
  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;
  function manual(clearBeforeUpdate: boolean, target = ['sheet_a']) {
    runtime.settings_ACU.manualUpdateContextDepth = 1;
    return orchestrateManualUpdate_ACU(target, (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, selected, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, selected, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate });
  }

  it.each([[false,20],[true,20],[false,21],[true,21]] as const)('手动填表 clear=%s 楼层=%i 保留结构和自动补列资格', async (clearBeforeUpdate, floor) => {
    await init(19, false, false, floor);
    await coldStart();
    const before = history('sheet_a').newColumns;
    host.respond.mockResolvedValue(edit('insertRow(0,{"0":"手动"})', "INSERT INTO sheet_a(name) VALUES('手动');"));
    const result = await manual(clearBeforeUpdate);
    await coldStart();
    expect(result.success, result.error).toBe(true);
    const rows = (await replay()).sheet_a.content;
    expect(rows.at(-1)[1]).toBe('手动');
    expect(rows.slice(1).map((row: string[]) => row[1])).toEqual(['原值', '保留', '手动']);
    expect.soft(rows[0]).toEqual(['row_id', '名称', '备注']);
    expect.soft(history('sheet_a').newColumns).toEqual(before);
    advance(21);
    expect(auto().tablesToUpdate.map(t => [t.sheetKey, t.indices])).toEqual([['sheet_a', [18, 19, 20]]]);
    expect(auto().tablesToUpdate[0].newColumns?.[0].header).toBe('备注');
  });

  describe('清理式重填起点结构', () => {
    const disk = `tests/integration/.refill-${mode}-${process.pid}.json`;
    const writeChat = async () => writeFileSync(disk, JSON.stringify(host.chat));
    afterEach(() => rmSync(disk, { force: true }));

    async function refill(extra: boolean, target = ['sheet_a']) {
      await writeChat();
      await coldStart(disk);
      const before = await replay();
      const pending = history('sheet_a').newColumns;
      expect(before.sheet_a.content.slice(1).map((row: string[]) => row[1])).toEqual(['原值', '保留']);
      if (extra) {
        expect(before.sheet_a.content[0]).toEqual(['row_id', '名称', '备注']);
        expect(pending?.[0]).toMatchObject({ header: '备注', autoPending: true });
      }
      host.save.mockImplementation(writeChat);
      host.respond.mockResolvedValue(edit('insertRow(0,{"0":"复核"})', "INSERT INTO sheet_a(name) VALUES('复核');"));
      const result = await manual(true, target);
      expect(result.success, result.error).toBe(true);
      await coldStart(disk);
      const after = await replay();
      expect.soft(after.sheet_a.content[0]).toEqual(before.sheet_a.content[0]);
      expect.soft(after.sheet_a.content.slice(1).map((row: string[]) => row[1])).toEqual(['原值', '保留', '复核']);
      expect.soft(after.sheet_b.content).toEqual(before.sheet_b.content);
      if (extra) {
        expect.soft(history('sheet_a').newColumns).toEqual(pending);
        advance(21);
        expect(auto().tablesToUpdate.map(t => [t.sheetKey, t.indices, t.newColumns?.[0].header]))
          .toEqual([['sheet_a', [18, 19, 20], '备注']]);
      }
    }

    it('编辑器加列', async () => {
      await init(19, false, true, 20);
      const frame = host.chat[19].TavernDB_ACU_IsolatedData[''].storageFrame;
      expect(frame.logEntries.flatMap((entry: any) => entry.operations)).toContainEqual(
        expect.objectContaining({ kind: 'sheet_schema_migrate', sheetKey: 'sheet_a' }));
      await refill(true);
    });

    it.each(['恢复', '恢复加列', '另一目标表加列', '恢复后重建', '恢复后重建加列', '存档后隐藏', '同层隐藏恢复加列'])(
      '隐藏表：%s', async scenario => {
        const { mate } = await seed();
        const paired = scenario === '另一目标表加列';
        const extra = !paired && scenario.endsWith('加列');
        const rebase = scenario.includes('重建');
        if (scenario === '存档后隐藏' || scenario === '同层隐藏恢复加列') advance(20);
        await applyTemplate({ mate, sheet_b: sheet('B') });
        expect((await replay()).sheet_a).toBeUndefined();
        advance(scenario === '存档后隐藏' ? 21 : 20);
        await applyTemplate({ mate, sheet_a: sheet('A', extra && !rebase), sheet_b: sheet('B', paired) });
        if (rebase) {
          const changed = sheet('A', extra);
          changed.sourceData.note = '更新说明';
          await applyTemplate({ mate, sheet_a: changed, sheet_b: sheet('B') });
        }
        const events = host.chat.at(-1).TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents;
        const changes = events.map(({ checkpoint }: any) => [checkpoint.sheetKey, checkpoint.timeline.kind]);
        expect(changes).toContainEqual(['sheet_a', 'sheet_reveal']);
        if (paired || rebase) expect(changes).toContainEqual([paired ? 'sheet_b' : 'sheet_a', 'sheet_rebase']);
        await refill(extra, paired ? keys : ['sheet_a']);
      });

    it('恢复表缺少范围前基底时停止，不改原数据与索引', async () => {
      const { mate } = await seed();
      await applyTemplate({ mate, sheet_b: sheet('B') });
      advance(20);
      await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B') });
      // 本楼恢复快照仍有行，但完整存档和隐藏记录都已缺失 A，不能用本楼行冒充范围前基底。
      const frame = (i: number) => host.chat[i].TavernDB_ACU_IsolatedData[''].storageFrame;
      delete frame(18).checkpoint.data.sheet_a;
      frame(18).sheetTimelineEvents = [];
      for (const i of [18, 19]) {
        frame(i).summaryVectorIndexFrame = { version: 3, sourceTableKey: 'sheet_a', logEntries: [] };
      }
      await writeChat();
      await coldStart(disk);
      const original = readFileSync(disk, 'utf8');
      const data = await replay();
      expect(data.sheet_a.content).toHaveLength(3);
      host.save.mockImplementation(writeChat);
      host.respond.mockResolvedValue(empty);
      const result = await manual(true);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/A.*基底|基底.*A/);
      expect(host.respond).not.toHaveBeenCalled();
      expect(JSON.stringify(host.chat)).toBe(original);
      expect(readFileSync(disk, 'utf8')).toBe(original);
      await coldStart(disk);
      expect(await replay()).toEqual(data);
    });
  });

  it.each([
    ['不存在表插入', 'insertRow(999,{"0":"新"})', "INSERT INTO missing(name) VALUES('新');"],
    ['仅插入', 'insertRow(0,{"0":"新"})', "INSERT INTO sheet_a(name) VALUES('新');"],
    ['不存在表更新', 'updateRow(999,0,{"1":"新"})', "UPDATE missing SET memo='新' WHERE row_id=1;"],
    ['越界更新', 'updateRow(0,999,{"1":"新"})', "UPDATE sheet_a SET memo='新' WHERE row_id=999;"],
  ])('全部无效：%s，自动保留资格，追平停在首批', async (_, native, sql) => {
    await init();
    const rows = (await replay()).sheet_a.content;
    const pending = { autoPending: true, completedAiFloor: 0 };
    host.respond.mockImplementation(async input => input.floors[0] === 20 ? empty : edit(native, sql));
    const result = await runAuto();
    await coldStart();
    expect.soft(result.success).toBe(false);
    expect.soft(history('sheet_a').newColumns?.[0]).toMatchObject(pending);
    expect.soft(auto().tablesToUpdate[0]?.newColumns).toBeDefined();
    host.respond.mockClear();
    const caught = await catchUp();
    await coldStart();
    expect.soft(caught.success).toBe(false);
    expect.soft(floors()).toEqual([[1, 2, 3]]);
    expect.soft(history('sheet_a').newColumns?.[0]).toMatchObject(pending);
    expect((await replay()).sheet_a.content).toEqual(rows);
  });
  it('有效更新混合无效指令仍写入，纯注释仍按空编辑推进', async () => {
    await init();
    host.respond.mockResolvedValueOnce(edit(
      'updateRow(999,0,{"1":"错"})\nupdateRow(0,999,{"1":"错"})\nupdateRow(0,0,{"1":"补"})',
      "UPDATE missing SET memo='错'; UPDATE sheet_a SET memo='错' WHERE row_id=999; UPDATE sheet_a SET memo='补' WHERE row_id=1;",
    ));
    expect((await runAuto()).success).toBe(true);
    await coldStart();
    expect((await replay()).sheet_a.content[1][2]).toBe('补');
    expect(history('sheet_a').newColumns?.[0].autoPending).toBe(false);
    host.respond.mockClear();
    host.respond.mockResolvedValue(edit('-- 无需填写', '-- 无需填写'));
    expect((await catchUp()).success).toBe(true);
    await coldStart();
    expect(floors()).toHaveLength(8);
    expect(history('sheet_a').newColumns?.[0].completedAiFloor).toBe(19);
  });
  it('补新列不把删末行后插入的值复制给原行', async () => {
    const { mate } = await seed(19, 19, [['1','甲'], ['2','乙'], ['3','丙']]);
    advance(20);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B') });
    await coldStart();
    advance(21);
    host.respond.mockResolvedValue(`<tableEdit><!--\n${mode === 'sqlite'
      ? "DELETE FROM sheet_a WHERE row_id=3; INSERT INTO sheet_a(name,memo) VALUES ('新人','新人值'); UPDATE sheet_a SET memo='已补' WHERE row_id=1;"
      : 'deleteRow(0,2)\ninsertRow(0,{"0":"新人","1":"新人值"})\nupdateRow(0,0,{"1":"已补"})'}\n--></tableEdit>`);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    await coldStart();
    expect((await replay()).sheet_a.content[1][2]).toBe('已补');
    expect((await replay()).sheet_a.content[3]).toEqual(['3','丙',mode === 'sqlite' ? '待补' : null]);
    expect(history('sheet_a').newColumns?.[0].autoPending).toBe(false);
  });
  it('滚动压缩保留中途加表楼层，补列只读加入后至原进度', async () => {
    const { mate } = await seed();
    advance(20);
    const c = sheet('C');
    c.content.push(['1', 'C']);
    const base = { mate, sheet_a: sheet('A'), sheet_b: sheet('B') };
    await applyTemplate({ ...base, sheet_c: c });
    await coldStart();
    expect(history('sheet_c').introductionFloor).toBe(20);
    host.respond.mockResolvedValue(empty);
    advance(22);
    expect((await runAuto()).success).toBe(true);
    await purgeOldLayerData_ACU();
    expect(collectV2FullCheckpointIndices_ACU(host.chat, '')).toEqual([20]);
    await coldStart();
    advance(23);
    expect((await runAuto()).success).toBe(true);
    expect(history('sheet_c').lastCompletedAiFloor).toBe(23);
    advance(24);
    await applyTemplate({ ...base, sheet_c: sheet('C', true) });
    await coldStart();
    host.respond.mockClear();
    const result = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(result.success, result.error).toBe(true);
    await coldStart();
    expect(floors()).toEqual([[21,22,23],[24]]);
    expect(history('sheet_c')).toMatchObject({ introductionFloor: 20, lastCompletedAiFloor: 24 });
  });
  it('跳层正常提交即消费自动补列资格', async () => {
    const { mate } = await seed(18, 18);
    advance(20);
    const a = sheet('A', true), b = sheet('B');
    for (const s of [a, b]) Object.assign(s.updateConfig, { updateFrequency: 2, skipFloors: 1 });
    await applyTemplate({ mate, sheet_a: a, sheet_b: b });
    await coldStart();
    advance(21);
    host.respond.mockResolvedValue(`<tableEdit><!--\n${mode === 'sqlite'
      ? "UPDATE sheet_a SET memo='正常' WHERE row_id=1;" : 'updateRow(0,0,{"1":"正常"})'}\n--></tableEdit>`);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    expect(floors()).toEqual([[19,20]]);
    expect(host.respond.mock.calls[0][2].targetSheetKeys).toEqual(keys);
    await coldStart();
    expect((await replay()).sheet_a.content[1][2]).toBe('正常');
    advance(22);
    expect(auto().tablesToUpdate).toEqual([]);
    expect(history('sheet_a').newColumns?.[0]).toMatchObject({ autoPending: false, completedAiFloor: 0 });
  });
  it('继承和显式选择同一预设时追平两个阶段均合组', async () => {
    await init(19, true);
    Object.assign(runtime.settings_ACU, { tableApiPreset: 'P1', tableApiPresetOverridesByName: { B: 'P1' } });
    await coldStart();
    const result = await catchUp();
    expect(result.success, result.error).toBe(true);
    await coldStart();
    expect(floors()).toEqual([[1,2,3],[4,5,6],[7,8,9],[10,11,12],[13,14,15],[16,17,18],[19],[20,21]]);
    for (const call of host.respond.mock.calls) expect(call[2].targetSheetKeys).toEqual(keys);
    for (const key of keys) expect(history(key).lastCompletedAiFloor).toBe(21);
  });
  it('正常追平执行遵守最大并发组数', async () => {
    const { mate } = await seed();
    advance(20);
    const b = sheet('B');
    b.updateConfig.groupId = 2;
    await applyTemplate({ mate, sheet_a: sheet('A'), sheet_b: b });
    await coldStart();
    advance(21);
    let active = 0, peak = 0;
    host.respond.mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 15));
      active--;
      return empty;
    });
    const result = await catchUp();
    expect(result.success, result.error).toBe(true);
    await coldStart();
    expect(floors()).toEqual([[20,21],[20,21]]);
    expect(peak).toBe(1);
    for (const key of keys) expect(history(key).lastCompletedAiFloor).toBe(21);
  });
  it('同楼重试只补旧列，不消费刚加的列', async () => {
    await init();
    expect(getCurrentProviderMode()).toBe(mode);
    host.respond.mockRejectedValueOnce(new Error('失败'));
    expect((await runAuto()).success).toBe(false);
    const a = sheet('A', true);
    a.content[0].push('地区');
    a.sourceData.ddl = a.sourceData.ddl.replace(' -- 备注', ', -- 备注\n region TEXT -- 地区');
    await applyTemplate({ mate: { type: 'chatSheets', version: 1 }, sheet_a: a, sheet_b: sheet('B') });
    await coldStart();
    host.respond.mockResolvedValue(`<tableEdit><!--\n${mode === 'sqlite'
      ? "UPDATE sheet_a SET memo='补', region='提前' WHERE row_id=1;" : 'updateRow(0,0,{"1":"补","2":"提前"})'}\n--></tableEdit>`);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    await coldStart();
    expect(host.respond.mock.calls[1][0].tableDataText).toContain('本次仅补新列：A：备注。');
    expect((await replay()).sheet_a.content[1]).toEqual(['1','原值','补',null]);
    expect(history('sheet_a').newColumns?.map(c => [c.header, c.autoPending])).toEqual([['备注',false],['地区',true]]);
  });
  it('21 层只补 A，22 层 A、B 正常共用一次请求', async () => {
    await init();
    expect(auto().tablesToUpdate.map(item => item.indices)).toEqual([[18, 19, 20]]);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    expect(floors()).toEqual([[19, 20, 21]]);
    expect(history(keys[0]).lastCompletedAiFloor).toBe(19);
    expect(auto().tablesToUpdate).toEqual([]);
    advance(22);
    expect(Object.values(auto().updateGroups).map(g => g.sheetKeys)).toEqual([keys]);
    await runAuto();
    expect(floors()).toEqual([[19, 20, 21], [20, 21, 22]]);
    advance(23);
    expect(auto().tablesToUpdate).toEqual([]);
  });
  it.each(['隐藏后恢复', '跟随全局'])('%s 带新列：自动只补一次，追平先补再正常填', async source => {
    const { mate } = await seed();
    const target = { mate, sheet_a: sheet('A', true), sheet_b: sheet('B') };
    if (source === '隐藏后恢复') {
      await applyTemplate({ mate, sheet_b: sheet('B') });
      expect((await replay()).sheet_a).toBeUndefined();
      advance(20);
      await applyTemplate(target);
    } else {
      await applyTemplate({ mate, sheet_a: sheet('A'), sheet_b: sheet('B') });
      advance(20);
      host.template = JSON.stringify(target);
      expect(await followGlobalTemplateForCurrentChat_ACU()).toMatchObject({ saved: true, mode: 'inherit_global' });
    }
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect((await replay()).sheet_a.content[0]).toEqual(['row_id', '名称', '备注']);
    expect(auto().tablesToUpdate).toEqual([]);
    advance(21);
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(`<tableEdit><!--\n${mode === 'sqlite'
      ? "UPDATE sheet_a SET memo='已补' WHERE row_id=1;" : 'updateRow(0,0,{"1":"已补"})'}\n--></tableEdit>`);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    expect(floors()).toEqual([[19, 20, 21]]);
    expect((await replay()).sheet_a.content[1]).toEqual(['1', '原值', '已补']);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(19);
    expect(auto().tablesToUpdate).toEqual([]);
    host.respond.mockClear();
    const caughtUp = await catchUp();
    expect(caughtUp.success, caughtUp.error).toBe(true);
    expect(floors()).toEqual([[1,2,3],[4,5,6],[7,8,9],[10,11,12],[13,14,15],[16,17,18],[19],[20,21]]);
    expect(host.respond.mock.calls.map(call => call[2].targetSheetKeys)).toEqual([
      ...Array.from({ length: 7 }, () => ['sheet_a']), keys,
    ]);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(21);
    expect((await prepareManualCatchUpPlan_ACU(keys)).plan?.waves).toEqual([]);
  });
  it('零层结算和锚点回填只按逻辑进度正常填表，不消费物理待补新列', async () => {
    await init();
    expect(auto().tablesToUpdate[0].newColumns).toBeDefined();
    const card = vi.spyOn(hostState, 'getCurrentCharacterCardKey_ACU').mockReturnValue('char:zero');
    const apiMode = runtime.settings_ACU.apiMode;
    try {
      runtime.settings_ACU.apiMode = 'custom';
      const context = captureZeroLayerCarrier_ACU();
      const data = await replay();
      const envelope: ZeroLayerEnvelope_ACU = {
        schemaVersion: 1, sessionId: 'session', carrierId: 'carrier', scope: context.scope,
        carrierSwipeId: 0, seedBody: host.chat[0].mes, activationMessageCount: host.chat.length,
        activationFingerprint: await physicalHistoryFingerprint_ACU(context.source),
        enabled: true, apiPresetName: '', revision: 1, activeBranchId: 'branch',
        branches: [{ branchId: 'branch', headTurnId: null }], turns: [{
          turnId: 'turn', branchId: 'branch', parentTurnId: null, attemptId: 'attempt', input: '玩家', body: '22',
          phase: 'response-durable', createdAt: 1, updatedAt: 1, errorCode: null,
          userFloor: { floorId: 'user', role: 'user', data: {} }, assistantFloor: { floorId: 'reply', role: 'assistant', data: {} },
          requiredEffects: ['table'], effectReceipts: [], tableInput: {
            chatKey: host.id, isolationKey: '', storageMode: mode, tableData: data, templateData: JSON.parse(host.template),
            completedAiFloorBySheetKey: { sheet_a: 19, sheet_b: 19 }, autoUpdateEnabled: true,
            scheduling: { autoUpdateFrequency: 3, skipUpdateFloors: 0, autoUpdateThreshold: 3, updateBatchSize: 3 },
          },
        }],
      };
      envelope.turns[0].tableInput!.templateData.sheet_a = sheet('A', true);
      host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = envelope;
      host.respond.mockResolvedValue(`<tableEdit><!--\n${mode === 'sqlite'
        ? "UPDATE sheet_a SET name='正常填' WHERE row_id=1;" : 'updateRow(0,0,{"0":"正常填"})'}\n--></tableEdit>`);
      const signal = new AbortController().signal;
      await createZeroLayerTableSettlement_ACU(new ZeroLayerStore_ACU())(envelope, 'turn', 'attempt', signal);
      const settled = host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU].turns[0].assistantFloor.data.table;
      expect(settled.completedAiFloorBySheetKey).toEqual({ sheet_a: 22, sheet_b: 22 });
      expect(settled.tableData.sheet_a.content[1][1]).toBe('正常填');
      expect(host.respond).toHaveBeenCalledTimes(1);
      const anchor: ZeroLayerEnvelope_ACU = structuredClone(host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU]);
      anchor.branches[0].headTurnId = 'turn';
      anchor.turns[0].phase = 'published';
      anchor.turns[0].tableBackfillStatus = 'pending';
      host.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = anchor;
      const result = await computeAnchoredTableBackfill_ACU(anchor, host.chat, 'turn', 'attempt', signal);
      expect(result.ok, result.ok ? '' : result.reason).toBe(true);
      if (result.ok) {
        expect(result.result.completedAiFloorBySheetKey).toEqual({ sheet_a: 22, sheet_b: 22 });
        expect(result.result.tableData.sheet_a.content[1][1]).toBe('正常填');
      }
      expect(host.respond.mock.calls.map(call => call[2].targetSheetKeys)).toEqual([keys, keys]);
      expect(history('sheet_a').lastCompletedAiFloor).toBe(19);
      expect(auto().tablesToUpdate[0].newColumns).toBeDefined();
    } finally {
      runtime.settings_ACU.apiMode = apiMode;
      card.mockRestore();
    }
  });
  it('编辑器保存加列能识别', async () => {
    await init(19, false, true);
    expect(auto().tablesToUpdate.map(t => t.indices)).toEqual([[18, 19, 20]]);
  });
  it('两张表共用请求，按 API 预设拆分', async () => {
    await init(19, true);
    expect(Object.values(auto().updateGroups).map(g => g.sheetKeys)).toEqual([keys]);
    const separate = buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, {
      ...runtime.settings_ACU, tableApiPresetOverridesByName: { B: '单独' },
    }, '');
    expect(Object.keys(separate.updateGroups)).toHaveLength(2);
    await runAuto();
    expect(floors()).toEqual([[19,20,21]]);
  });
  it('中途加入的表从加入后起补，起点、终点均切段', async () => {
    await init();
    const mate = { type: 'chatSheets', version: 1 };
    const c = sheet('C');
    c.content.push(['1', 'C']);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B'), sheet_c: c });
    await refresh();
    advance(24);
    const filled = await orchestrateManualCatchUp_ACU(['sheet_c'], refresh);
    expect(filled.success, filled.error).toBe(true);
    advance(25);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B', true), sheet_c: sheet('C', true) });
    await refresh();
    const plan = (await prepareManualCatchUpPlan_ACU([...keys,'sheet_c'])).plan!;
    expect(plan.waves.filter(w => w.newColumnBatch).map(w => [w.startAiFloor, w.endAiFloor, w.sheetKeys])).toEqual([
      [1,19,keys], [22,24,['sheet_c']],
    ]);
  });
  it('到期只正常填，成功后不再触发', async () => {
    await init(18);
    await runAuto();
    expect(floors()).toEqual([[19, 20, 21]]);
    advance(22);
    expect(auto().tablesToUpdate.map(t => t.sheetKey)).toEqual(['sheet_b']);
  });
  it('失败重试、跳层和禁用', async () => {
    await init();
    const config = (runtime.currentJsonTableData_ACU as any).sheet_a.updateConfig;
    config.updateFrequency = 0;
    expect(auto().tablesToUpdate).toEqual([]);
    config.updateFrequency = 5;
    config.skipFloors = 1;
    expect(auto().tablesToUpdate[0]?.indices).toEqual([15, 16, 17, 18, 19]);
    host.respond.mockRejectedValueOnce(new Error('失败'));
    expect((await runAuto()).success).toBe(false);
    advance(22);
    expect(auto().tablesToUpdate.some(item => item.sheetKey === 'sheet_a')).toBe(true);
  });
  it('追平先补 1～19，再 A、B 一起填 20～21，空格不再回补', async () => {
    await init();
    const result = await catchUp();
    expect(result.success, result.error).toBe(true);
    expect(floors()).toEqual([[1,2,3],[4,5,6],[7,8,9],[10,11,12],[13,14,15],[16,17,18],[19],[20,21]]);
    expect((await prepareManualCatchUpPlan_ACU(keys)).plan?.waves).toEqual([]);
  });
  it('停止后从未提交批续跑，各表终点分别切段', async () => {
    await init(17, true);
    const controller = new AbortController();
    host.respond.mockResolvedValueOnce(empty).mockImplementationOnce(async () => { controller.abort(); return empty; });
    await catchUp(controller);
    const plan = (await prepareManualCatchUpPlan_ACU(keys)).plan!;
    expect(plan.waves.map(w => [w.startAiFloor, w.endAiFloor, w.sheetKeys])).toEqual([
      [4,17,keys],[18,19,['sheet_b']],[18,19,['sheet_a']],[20,21,keys],
    ]);
  });
  it('只写已有行新列，默认值可补，不覆盖已填，不动旧楼', async () => {
    await init();
    const old = JSON.stringify(host.chat.slice(0, 20));
    host.respond.mockResolvedValueOnce(`<tableEdit><!--\n${mode === 'sqlite'
      ? "UPDATE sheet_a SET name='错', memo='新' WHERE row_id=1; DELETE FROM sheet_a WHERE row_id=2; INSERT INTO sheet_a(name) VALUES ('错');"
      : 'updateRow(0,0,{"0":"错","1":"新"})\ndeleteRow(0,1)\ninsertRow(0,{"0":"错"})'}\n--></tableEdit>`);
    const result = await runAuto();
    expect(result.success, result.errors?.join()).toBe(true);
    expect((await replay()).sheet_a.content.slice(1)).toEqual([['1','原值','新'],['2','保留',mode === 'sqlite' ? '待补' : null]]);
    expect(JSON.stringify(host.chat.slice(0, 20))).toBe(old);
    host.respond.mockResolvedValueOnce(`<tableEdit><!--\n${mode === 'sqlite' ? "UPDATE sheet_a SET memo='覆盖' WHERE row_id=1;" : 'updateRow(0,0,{"1":"覆盖"})'}\n--></tableEdit>`);
    await catchUp();
    expect((await replay()).sheet_a.content[1][2]).toBe('新');
  });
  it('新表、映射改名、减列不引入补新列请求', async () => {
    await init();
    const b = sheet('B');
    b.content[0][1] = '改名';
    b.sourceData.ddl = b.sourceData.ddl.replace('名称', '改名');
    Object.assign(b.sourceData, { columnAliases: { [mode === 'sqlite' ? 'name' : '改名']: ['名称'] } });
    await applyTemplate({ mate: { type: 'chatSheets', version: 1 }, sheet_a: sheet('A'), sheet_b: b, sheet_c: sheet('C', true) });
    await refresh();
    expect(auto().tablesToUpdate).toEqual([]);
  });
});
