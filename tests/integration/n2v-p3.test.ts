// @vitest-environment jsdom

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { createPinia, setActivePinia } from 'pinia';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import * as replayApi from '../../src/service/table/storage-frame-v2-replay';
import { applySqlEditsToTableDataSnapshot_ACU } from '../../src/service/table/sql-table-service';
import { orchestrateManualUpdate_ACU, prepareManualCatchUpPlan_ACU, orchestrateManualCatchUp_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU, executeCardUpdateCore_ACU } from '../../src/service/table/update-orchestrator';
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

describe.each(['native', 'sqlite'] as const)('P2NV3 (%s)', mode => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    host.id = 'new-column-fill';
    host.save.mockReset().mockImplementation(writeChat);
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

  afterEach(() => { disposeStorageProvider(); rmSync(disk, { force: true }); vi.restoreAllMocks(); });

  const disk = 'tests/integration/.p2nv3-' + mode + '-' + process.pid + '.json';
  async function writeChat() { writeFileSync(disk, JSON.stringify(host.chat)); }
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
  async function init(last = 19, both = false, editor = false, endFloor = 21) {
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
    advance(endFloor);
    await writeChat();
    host.respond.mockResolvedValue(empty);
  }
  const auto = () => buildAutoUpdatePlan_ACU(host.chat, runtime.currentJsonTableData_ACU!, runtime.settings_ACU, '');
  const catchUp = (abortController?: AbortController) => orchestrateManualCatchUp_ACU(keys, refresh, { abortController });
  const floors = () => host.respond.mock.calls.map(call => call[0].floors);
  async function runAuto() {
    return executeAutoUpdatePlan_ACU(auto(), runtime.settings_ACU, () => {}, {
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(indices, type, options,
        (messages, index, kind, silent, targetKeys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress)),
      purgeOldLayerData: async () => {}, loadAllChatMessages: async () => {}, refreshData: async () => { if (host.id !== 'other') await refresh(); },
    } as any);
  }
  async function coldStart() {
    disposeStorageProvider();
    host.chat = JSON.parse(readFileSync(disk, 'utf8'));
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
  }
  const frame = (i = 19) => host.chat[i]?.TavernDB_ACU_IsolatedData?.['']?.storageFrame;
  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;
  const put = (v: string) => edit(`insertRow(0,{"0":"${v}"})`, `INSERT INTO sheet_a(name) VALUES('${v}');`);
  const names = (data: any) => data.sheet_a?.content.slice(1).map((r: string[]) => r[1]);
  const plan = () => auto().tablesToUpdate.map(t => [t.sheetKey, t.indices, t.newColumns?.[0].header]);
  const pending = () => history('sheet_a').newColumns;
  const manual = async (clearBeforeUpdate: boolean, target = ['sheet_a'], depth=1) => {
    runtime.settings_ACU.manualUpdateContextDepth = depth;
    return orchestrateManualUpdate_ACU(target, (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, selected, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, selected, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate });
  };

  it.each(['same','hidden','extra','paired','rebase','same-extra','rebase-extra','same-rebase-extra','later'])('reveal %s', async kind => {
    const {mate} = await seed();
    if(kind.startsWith('same')||kind==='later') advance(20);
    await applyTemplate({ mate, sheet_b: sheet('B') });
    expect((await replay()).sheet_a).toBeUndefined();
    advance(kind==='later'?21:20);
    await applyTemplate({ mate, sheet_a: sheet('A',kind.endsWith('extra') && !kind.includes('rebase')), sheet_b:sheet('B',kind==='paired') });
    if(kind.includes('rebase')) {
      const changed = sheet('A',kind.endsWith('extra')); changed.sourceData.note='metadata';
      await applyTemplate({ mate, sheet_a:changed, sheet_b:sheet('B') });
    }
    await writeChat(); await coldStart();
    const data = await replay();
    expect(names(data)).toEqual(['原值','保留']);
    const events = () => frame(kind==='later'?20:19)?.sheetTimelineEvents?.map((e:any)=>[e.checkpoint.sheetKey,e.checkpoint.timeline.kind]);
    const original = events();
    const beforePending = pending();
    if (kind.endsWith('extra')) {
      expect(data.sheet_a.content[0]).toEqual(['row_id','名称','备注']);
      expect(beforePending?.[0].autoPending).toBe(true);
    }
    const writes:any[]=[];
    host.save.mockImplementation(async()=>{writes.push(events()); await writeChat();});
    host.respond.mockResolvedValue(put('复核'));
    const result = await manual(true, kind==='paired'?keys:['sheet_a']);
    await coldStart();
    const after = await replay();
    advance(21);
    console.log('AUDIT reveal',mode,kind,JSON.stringify({original,writes,result:result.success,error:result.error,rows:after.sheet_a?.content,b:after.sheet_b?.content,plan:plan(),progress:pending()}));
    expect(result.success,result.error).toBe(true);
    if (kind.includes('rebase')) expect(original).toContainEqual(['sheet_a','sheet_rebase']);
    expect.soft(after.sheet_a.content[0]).toEqual(data.sheet_a.content[0]);
    expect.soft(names(after)).toEqual(['原值','保留','复核']);
    expect.soft(after.sheet_b.content).toEqual(data.sheet_b.content);
    if (kind.endsWith('extra')) {
      expect.soft(pending()).toEqual(beforePending);
      expect.soft(plan()).toEqual([['sheet_a',[18,19,20],'备注']]);
    }
  });

  it.each([false,true])('unreadable pre-base switch=%s', async switched => {
    await init(19,false,false,20);
    await writeChat(); await coldStart();
    const data = await replay(), before = pending();
    const old = host.chat, diskBefore = readFileSync(disk,'utf8'), oldBefore = JSON.stringify(old);
    const other = [{is_user:false,mes:'other'}], otherBefore=JSON.stringify(other);
    const original = replayApi.loadTableStateFromFramesV2Detailed_ACU;
    let injected = 0;
    const spy = vi.spyOn(replayApi,'loadTableStateFromFramesV2Detailed_ACU').mockImplementation(async (...args) => {
      if(args[2]?.maxMessageIndex===18 && new Error().stack?.includes('chat-service.ts') && !injected) {
        injected++;
        if(switched) {
          host.id='other'; host.chat=other;
          runtime._set_currentChatFileIdentifier_ACU(host.id);
          runtime._set_allChatMessages_ACU(other);
        }
        return null;
      }
      return original(...args);
    });
    host.save.mockClear();
    const result = await manual(true);
    spy.mockRestore();
    if(!switched) {
      await coldStart(); console.log('AUDIT fault',mode,result.success,result.error,JSON.stringify((await replay()).sheet_a.content));
      host.chat=old; runtime._set_allChatMessages_ACU(old);
    }
    expect(injected).toBe(1);
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(host.respond).not.toHaveBeenCalled();
    if(switched) expect(host.save).not.toHaveBeenCalled();
    expect(JSON.stringify(other)).toBe(otherBefore);
    expect(host.chat).toBe(switched?other:old);
    expect(JSON.stringify(old)).toBe(oldBefore);
    expect(readFileSync(disk,'utf8')).toBe(diskBefore);
    host.id='new-column-fill'; runtime._set_currentChatFileIdentifier_ACU(host.id);
    await coldStart();
    expect(pending()).toEqual(before);
    expect(await replay()).toEqual(data);
  });
  it.each([[20,true],[20,false],[21,true],[21,false]] as const)('editor manual floor=%i clear=%s',async(floor,clear)=>{
    await init(19,false,true,floor); await coldStart();
    expect((await replay()).sheet_a.content[0]).toEqual(['row_id','名称','备注']);
    const before=pending();
    expect(before?.[0]).toMatchObject({header:'备注',autoPending:true});
    const structure=()=>({events:frame()?.sheetTimelineEvents?.map((e:any)=>e.checkpoint.timeline.kind),ops:frame()?.logEntries?.flatMap((e:any)=>e.operations.map((o:any)=>o.kind))});
    const initial=structure(), saves:any[]=[];
    host.save.mockImplementation(async()=>{saves.push(structure());await writeChat();});
    host.respond.mockResolvedValue(put('本次'));
    const result = await manual(clear);
    await coldStart();
    expect(result.success,result.error).toBe(true);
    const after=await replay();
    advance(21);
    console.log('EDITOR',mode,floor,clear,JSON.stringify({initial,saves,after:after.sheet_a.content,plan:plan(),pending:pending()}));
    expect.soft(after.sheet_a.content[0]).toEqual(['row_id','名称','备注']);
    expect(names(after)).toEqual(['原值','保留','本次']);
    expect.soft(pending()).toEqual(before);
    expect.soft(plan()).toEqual([['sheet_a',[18,19,20],'备注']]);
  });
});
