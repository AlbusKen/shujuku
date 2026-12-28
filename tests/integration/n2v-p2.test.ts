// @vitest-environment jsdom

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import * as sessionApi from '../../src/service/table/table-fill-staging-session';
import * as staging from '../../src/service/table/table-fill-boundary-staging';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { createPinia, setActivePinia } from 'pinia';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { buildAutoUpdatePlan_ACU, executeAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import { purgeOldLayerData_ACU } from '../../src/service/chat/chat-service';
import { orchestrateManualUpdate_ACU, prepareManualCatchUpPlan_ACU, orchestrateManualCatchUp_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU, executeCardUpdateCore_ACU } from '../../src/service/table/update-orchestrator';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU } from '../../src/service/template/template-preset-service';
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

  const disk = 'tests/integration/.p2nv2-' + mode + '-' + process.pid + '.json';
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
  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;
  it.each(['reject','switch','success'])('a: 单帧候选和较晚进度 %s', async kind => {
    const {mate} = await seed(18,19);
    advance(20);
    const a = sheet('A', true), b = sheet('B');
    Object.assign(a.updateConfig,{updateFrequency:1, skipFloors:2});
    await applyTemplate({mate,sheet_a:a,sheet_b:b});
    await coldStart();
    advance(21);
    expect(auto().tablesToUpdate.map(t=>t.indices)).toEqual([[18]]);
    await writeChat();
    const old = host.chat;
    const before = JSON.stringify(old.slice(18,20));
    const fresh = Array.from({length:21},(_,i)=>({is_user:false,mes:'new '+i}));
    const newBaseline = JSON.stringify(fresh);
    host.respond.mockResolvedValue(edit('updateRow(0,0,{"0":"更改"})',"UPDATE sheet_a SET name='更改' WHERE row_id=1;"));
    let paired = false;
    host.save.mockClear().mockImplementation(async () => {
      if (JSON.stringify(old.slice(18,20)).includes('更改') && JSON.stringify(old[18]).includes('"autoPending":false')) {
        paired = true;
        if (kind === 'reject') throw Error('AUDIT_DISK_FAIL');
        if (kind === 'switch') {
          host.id='other'; host.chat=fresh;
          runtime._set_currentChatFileIdentifier_ACU(host.id);
          runtime._set_allChatMessages_ACU(fresh);
          return;
        }
      }
      await writeChat();
    });
    const result=await runAuto();
    if(kind==='success') console.log('FRAME_DETAIL',mode,JSON.stringify(old[19].TavernDB_ACU_IsolatedData[''].storageFrame.sheetTimelineEvents.map(({checkpoint:e}:any)=>({kind:e.timeline?.kind,reason:e.reason,rows:e.data?.content,summary:e.scheduleSummary}))));
    console.log('PAIRED', mode,kind,paired,host.save.mock.calls.length,result.success,result.errors);
    console.log('PAIR_STATE',mode,kind,JSON.stringify({hist:history(keys[0]),row:(runtime.currentJsonTableData_ACU as any)?.sheet_a?.content?.[1],frames:old.slice(18,20).map(m=>Object.keys(m.TavernDB_ACU_IsolatedData?.['']?.storageFrame||{}))}));
    expect(paired).toBe(true);
    expect(result.success).toBe(kind==='success');
    if(kind==='switch') {
      expect(JSON.stringify(fresh)).toBe(newBaseline);
      expect(host.chat).toBe(fresh);
      host.id='new-column-fill'; runtime._set_currentChatFileIdentifier_ACU(host.id); await coldStart();
      expect((await replay()).sheet_a.content[1][1]).toBe('原值'); expect(history(keys[0]).newColumns![0].autoPending).toBe(true);
      return;
    }
    if(kind==='reject') expect(JSON.stringify(old.slice(18,20))).toEqual(before);
    await coldStart();
    console.log('DISK_STATE',mode,kind,JSON.stringify({hist:history(keys[0]),row:(await replay()).sheet_a.content[1],auto:auto().tablesToUpdate.map(t=>t.indices)}));
    if(kind==='success') {
      expect.soft(history(keys[0]).lastCompletedAiFloor).toBe(19);
      expect.soft(auto().tablesToUpdate.map(t=>t.indices)).toEqual([]);
      if(auto().tablesToUpdate.length){
        const again=await runAuto(); await coldStart();
        console.log('REPEATED',mode,again.success,JSON.stringify(floors()),history(keys[0]).lastCompletedAiFloor);
      }
    }
    expect.soft((await replay()).sheet_a.content[1][1]).toBe(kind==='success'?'更改':'原值');
    expect(history(keys[0]).newColumns![0].autoPending).toBe(kind!=='success');
  });
  async function cross() {
    host.chat.length=0;
    advance(3);
    const data = { mate: {type:'chatSheets',version:1}, sheet_a:sheet('A'),sheet_b:sheet('B'),sheet_c:{...sheet('C'),orderNo:2} };
    data.sheet_b.updateConfig.groupId=2;
    host.template=JSON.stringify(data);
    _set_TABLE_TEMPLATE_ACU(host.template);
    data.sheet_c.content.push(['1','anchor']);
    const root=buildCanonicalFullCheckpoint_ACU({data:data as any,reason:'init',createdAt:Date.now(),scheduleSummary:{}});
    writeInitFullCheckpointFrameV2_ACU({chat:host.chat,targetIndex:1,isolationKey:'',checkpoint:root.checkpoint!});
    await writeChat();
    await coldStart();
    runtime.settings_ACU.manualUpdateBatchSize=3;
  }
  function terminal() {
    const records:any[]=[];
    JSON.stringify(host.chat,(k,v)=>{if(v?.mode==='catch_up' && v?.kind==='manual_refill')records.push(v);return v;});
    const t=records.at(-1); return t && {status:t.status,bucketIndex:t.bucketIndex,totalBuckets:t.totalBuckets,completedSheetMessageIndexByKey:t.completedSheetMessageIndexByKey};
  }
  it.each([[3,0],[3,2],[2,0],[2,2],[2,3],[2,4]])('d: 两组跨根，批量 %i 停止请求号 %i', async (size,stop) => {
    await cross();
    runtime.settings_ACU.manualUpdateBatchSize=size; const count=size===3?2:4;
    const controller = new AbortController();
    const spy=vi.spyOn(staging,'commitStagedSheetsAtFullBoundaryAtomic_ACU');
    const originalSession=sessionApi.createTableFillStagingSession_ACU;
    const stageCalls:any[]=[];
    vi.spyOn(sessionApi,'createTableFillStagingSession_ACU').mockImplementation((...args)=>{
      const s=originalSession(...args);
      const apply=s.applyBucket.bind(s);
      vi.spyOn(s,'applyBucket').mockImplementation(input=>{
        stageCalls.push([input.saveTargetIndex,spy.mock.calls.length]);
        return apply(input);
      });
      return s;
    });
    const calls:string[]=[];
    const boundaryCounts:number[]=[];
    host.respond.mockImplementation(async (arg:any,_:any,opt:any)=>{
      const key=opt.targetSheetKeys[0];
      const label=key+arg.floors.join('');
      calls.push(label);
      boundaryCounts.push(spy.mock.calls.length);
      if(calls.length===stop) controller.abort();
      return edit(arg.floors.map((n:number)=>`insertRow(${keys.indexOf(key)},{"0":"${key}${n}"})`).join('\n'),arg.floors.map((n:number)=>`INSERT INTO ${key}(name) VALUES('${key}${n}');`).join('\n'));
    });
    const result=await catchUp(controller);
    await coldStart();
    const progress=terminal();
    if(stop) expect(result.outcome).toBe('stopped');
    expect(progress.totalBuckets).toBe(count); expect(stageCalls).toEqual([]); expect(spy).not.toHaveBeenCalled();
    console.log('CROSS',mode,stop,JSON.stringify({calls,boundaryCounts,stageCalls,success:result.success,outcome:result.outcome,error:result.error,count:result.committedBucketCount,progress,rows:keys.map(k=>(runtime.currentJsonTableData_ACU as any)[k].content),plan:(await prepareManualCatchUpPlan_ACU(keys)).plan?.waves.map(w=>[w.messageIndices,w.sheetKeys])}));
    if(stop) {
      const resumed=await catchUp();
      await coldStart();
      console.log('RESUME',mode,stop,JSON.stringify({calls,boundaryCounts,success:resumed.success,error:resumed.error,progress:terminal(),rows:keys.map(k=>(runtime.currentJsonTableData_ACU as any)[k].content)}));
      expect(resumed.success).toBe(true);
      expect(result.committedBucketCount).toBe(stop-1); expect(calls.length).toBe(stop+resumed.committedBucketCount); expect(terminal().totalBuckets).toBe(resumed.committedBucketCount);
    } else {
      expect(boundaryCounts).toEqual(Array(count).fill(0));
      expect(stageCalls).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
      expect(result.committedBucketCount).toBe(count);
      expect(progress.completedSheetMessageIndexByKey).toEqual({sheet_a:2,sheet_b:2});
      expect(progress.totalBuckets).toBe(count);
    }
    for(const k of keys) expect.soft((await replay())[k].content.slice(1).map((r:string[])=>r[1])).toEqual([k+'1',k+'2',k+'3']);
  });
});
