// @vitest-environment jsdom
// Review-only P2NV4 cold-replay repros. Run only on the audit branch; not for merging.
// Fixture adapted from new-column-fill / P2NV3. All assertions describe the expected contract.

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { useVisualizerConfigEditing } from '../../src/presentation-v2/composables/visualizer/useVisualizerConfigEditing';
import { useVisualizerData } from '../../src/presentation-v2/composables/visualizer/useVisualizerData';
import { useVisualizerSave } from '../../src/presentation-v2/composables/visualizer/useVisualizerSave';
import { useVisualizerStore } from '../../src/presentation-v2/stores/visualizer-store';
import { createPinia, setActivePinia } from 'pinia';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeStorageProvider, getCurrentProviderMode, reloadStorageProvider } from '../../src/service/table/table-storage-strategy';
import * as replayApi from '../../src/service/table/storage-frame-v2-replay';
import { orchestrateManualUpdate_ACU, processUpdatesBatch_ACU, executeCardUpdateCore_ACU } from '../../src/service/table/update-orchestrator';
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

describe.each(['native', 'sqlite'] as const)('P2NV4 (%s)', mode => {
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

  const disk = 'tests/integration/.p2nv4-' + mode + '-' + process.pid + '.json';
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
  const floors = () => host.respond.mock.calls.map(call => call[0].floors);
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
  const pending = () => history('sheet_a').newColumns;
  const manual = async (clearBeforeUpdate: boolean, target = ['sheet_a'], depth=1) => {
    runtime.settings_ACU.manualUpdateContextDepth = depth;
    return orchestrateManualUpdate_ACU(target, (indices, update, options) =>
      processUpdatesBatch_ACU(indices, update, options, (messages, index, kind, silent, selected, request, progress, abort) =>
        executeCardUpdateCore_ACU(messages, index, false, kind, silent, selected, request, abort ?? new AbortController(), progress)),
    refresh, { clearBeforeUpdate });
  };

  const events=(n=19)=>frame(n)?.sheetTimelineEvents?.map((e:any)=>[e.checkpoint.sheetKey,e.checkpoint.timeline.kind]);
  const log=(label:string, obj:any)=>console.log('NV4',mode,label,JSON.stringify(obj));
  const lifecycle=()=>replayApi.deriveSheetLifecycleFromFramesV2_ACU(host.chat,'').statusBySheetKey.sheet_a;
  async function refill(label:string,depth=1,targets=['sheet_a'],response=put('复核')) {
    await writeChat(); await coldStart();
    const pre = await replay();
    const before = {rows:pre.sheet_a?.content,start:events(),mid:events(20),root:frame()?.checkpoint?.archiveProvenance?.kind,progress:pending()};
    host.respond.mockResolvedValue(response);
    const writes:any[]=[];
    host.save.mockImplementation(async()=>{
      writes.push([...[18,19,20].map(i=>[frame(i)?.checkpoint?.archiveProvenance?.kind||frame(i)?.checkpoint?.kind||'-',frame(i)?.checkpoint?.data.sheet_a?.content?.length,events(i)?.filter((e:any)=>e[0]==='sheet_a').map((e:any)=>e[1])])]);await writeChat();
    });
    const result=await manual(true,targets,depth);
    await coldStart();
    const after=await replay();
    log(label,{ok:result.success,err:result.error?.slice(-118),calls:floors(),rows:after.sheet_a?.content,c:after.sheet_c?.content,life:lifecycle()?.status,progress:pending()?.length});
    if(mode==='native'&&/hide-|B-|C-/.test(label))log('writes-'+label,{before,writes:writes.slice(0,2)});
    return {result,after,pre};
  }
  const verify=({result,after,pre}:any)=>{
    expect(result.success,result.error).toBe(true);
    expect.soft(after.sheet_a?.content[0]).toEqual(pre.sheet_a.content[0]);
    expect.soft(names(after)).toEqual([...names(pre),'复核']);
  };
  async function add(editor:boolean,mate:any) {
    if(editor){
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a';
      useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    } else await applyTemplate({mate,sheet_a:sheet('A',true),sheet_b:sheet('B')});
    await refresh();
    expect((await replay()).sheet_a.content[0]).toEqual(['row_id','名称','备注']);
  }
  it.each(['template','editor','reveal','hideReveal'])('middle %s',async kind=>{
    const {mate}=await seed();
    if(kind==='hideReveal') advance(20);
    if(['reveal','hideReveal'].includes(kind)) await applyTemplate({mate,sheet_b:sheet('B')});
    advance(21); await add(kind==='editor',mate); advance(22);
    verify(await refill('mid-'+kind,3));
  });
  it.each(['archive','archiveEditor','init','initEditor'])('full %s',async kind=>{
    const {mate}=await seed(); advance(20);
    if(kind.startsWith('init')){
      host.chat[19].TavernDB_ACU_IsolatedData=host.chat[18].TavernDB_ACU_IsolatedData;
      delete host.chat[18].TavernDB_ACU_IsolatedData;
      await refresh();
    } else {
      const b=sheet('B'); b.sourceData.note='建档';
      await applyTemplate({mate,sheet_b:b,sheet_a:sheet('A')});
      const {establishCurrentTableArchive_ACU}=await import('../../src/service/table/table-v2-recovery-service');
      const {assessment,commit}=await establishCurrentTableArchive_ACU({confirmProceed:true});
      log('archive',{assessment:assessment.status,commit:commit?.status,index:commit?.targetMessageIndex});
      expect(commit?.targetMessageIndex).toBe(19);
      await refresh();
    }
    await add(kind.endsWith('Editor'),mate);
    expect(frame().checkpoint.kind).toBe('full');
    const v=await refill('full-'+kind);
    expect(v.result.success,v.result.error).toBe(true);
    expect(v.after.sheet_a.content[0]).toEqual(v.pre.sheet_a.content[0]);
  });
  it.each(['target','peer','both'])('hide %s',async kind=>{
    const {mate}=await seed(); advance(20);
    await applyTemplate({mate,sheet_b:sheet('B')});
    expect(events()).toContainEqual(['sheet_a','sheet_hide']);
    expect(lifecycle()?.status).toBe('hidden');
    await refill('hide-'+kind,1,kind==='both'?keys:kind==='target'?['sheet_a']:['sheet_b'],empty);
    expect.soft((await replay()).sheet_a).toBeUndefined();
    expect.soft(lifecycle()?.status).toBe('hidden');
    expect(lifecycle()?.restoreSourceData?.content.slice(1).map(r=>r[1])).toEqual(['原值','保留']);
  });
  it.each([false,true])('intro add=%s',async extra=>{
    const {mate}=await seed(); advance(20);
    const c=sheet('C');c.orderNo=2;
    await applyTemplate({mate,sheet_b:sheet('B'),sheet_a:sheet('A'),sheet_c:c});
    if(extra)await applyTemplate({mate,sheet_b:sheet('B'),sheet_a:sheet('A'),sheet_c:{...sheet('C',true),orderNo:2}});
    expect(events()).toContainEqual(['sheet_c','sheet_introduction']);
    const {pre,after,result}=await refill('intro-'+extra,1,['sheet_c'],edit('insertRow(2,{"0":"复核"})',"INSERT INTO sheet_c(name) VALUES('复核');"));
    expect(result.success,result.error).toBe(true);
    expect(after.sheet_a.content).toEqual(pre.sheet_a.content);
    expect(after.sheet_c.content[0]).toEqual(pre.sheet_c.content[0]);
    expect(after.sheet_c.content.slice(1).map((r:string[])=>r[1])).toEqual(['复核']);
  });
  async function duplicate(n:number,k='sheet_b') {
    const duplicate=structuredClone((await replay())[k]);
    duplicate.content.push([' 1 ','重复']);
    const f=frame(n);
    f.logEntries.push({seq:1,entryId:'legacy',createdAt:Date.now(),source:'system',targetMessageIndex:n,aiFloor:n+1,
      filledSheetKeys:[],changedSheetKeys:[k],groupKeys:[],operations:[
        {kind:'sheet_replace',sheetKey:k,sheet:duplicate,reason:'system'},
        {kind:'sql_sheet_batch',sheetKey:k,tableName:k,reason:'system',statements:[`UPDATE ${k} SET name = '更新' WHERE row_id = 1`]},
      ]});
    clearLiveReplayCache_ACU();
  }
  async function diagnostic(n:number) {
    const load=async (disabled:boolean)=>{
      clearLiveReplayCache_ACU();
      try{return (await loadTableStateFromFramesV2Detailed_ACU(host.chat,'',{maxMessageIndex:n,updateRuntimeState:false,backgroundFixation:'skip',skipSnapshotCache:true,...(disabled?{compatibilityMode:'disabled' as const}:{})}))?.baseKind;}
      catch(e:any){return 'ERR '+e.message.slice(0,100);}
    };
    return [await load(true),await load(false)];
  }
  it.each(['editor','template','broken','hide'])('admin %s',async kind=>{
    const {mate}=await seed();advance(20);
    if(kind==='hide')await applyTemplate({mate,sheet_b:sheet('B')});
    else await add(kind==='editor',mate);
    if(kind==='broken')await duplicate(18);
    await writeChat();await coldStart();
    const {deleteLocalDataWithScope_ACU}=await import('../../src/service/chat/chat-service');
    const spy=vi.spyOn(replayApi,'loadTableStateFromFramesV2Detailed_ACU');
    const outcome=await deleteLocalDataWithScope_ACU('current',20,20,'range',['sheet_a']).catch(e=>({err:e.message}));
    const bounds=spy.mock.calls.map(a=>[a[2]?.maxMessageIndex,a[2]?.compatibilityMode]);spy.mockRestore();
    await coldStart();log('admin-'+kind,{outcome,bounds,rows:(await replay()).sheet_a?.content,life:lifecycle()?.status});
    expect(outcome).toMatchObject({deletedCount:1});
  });
  it.each(['base','editor','template','editorAll','templateAll'])('archiveB %s',async kind=>{
    const {mate}=await seed();advance(20);
    host.respond.mockResolvedValue(edit('insertRow(1,{"0":"B20"})',"INSERT INTO sheet_b(name) VALUES('B20');"));
    const out=await manual(false,['sheet_b']);
    expect(out.success,out.error).toBe(true);host.respond.mockReset();
    await coldStart();expect((await replay()).sheet_b.content[3][1]).toBe('B20');
    const {establishCurrentTableArchive_ACU}=await import('../../src/service/table/table-v2-recovery-service');
    const {commit}=await establishCurrentTableArchive_ACU({confirmProceed:true});
    expect(commit?.targetMessageIndex).toBe(19);await refresh();
    if(kind!=='base') await add(kind.startsWith('editor'),mate);
    expect(frame().checkpoint.archiveProvenance.kind).toBe('current_table_archive');
    const a19=await loadTableStateFromFramesV2Detailed_ACU(host.chat,'',{maxMessageIndex:18,updateRuntimeState:false,backgroundFixation:'skip'});
    expect(names(a19?.data)).toEqual(['原值','保留']);
    verify(await refill('B-'+kind,1,kind.endsWith('All')?keys:['sheet_a']));
  });
  it.each(['direct','transition','explicit'])('NV4regression compat %s',async kind=>{
    await init(19,false,false,20);
    const {mate}=await replay();
    advance(21);
    const b=sheet('B'); b.sourceData.note='21';
    await applyTemplate({mate,sheet_b:b,sheet_a:sheet('A',true)});
    expect(events(19)).toContainEqual(['sheet_a','sheet_rebase']);
    expect(events(20)).toContainEqual(['sheet_b','sheet_rebase']);
    await duplicate(19,'sheet_a');
    const ck=await diagnostic(19);
    expect(ck[0]).toMatch(/^ERR/);expect(ck[1]).toEqual('compat_tolerant_replay');
    if(kind==='transition'){
      await loadTableStateFromFramesV2Detailed_ACU(host.chat,'',{updateRuntimeState:false});
      await replayApi.flushPendingCompatTransitionFixations_ACU();
    }
    if(kind==='explicit'){
      const {establishCurrentTableArchive_ACU}=await import('../../src/service/table/table-v2-recovery-service');
      const {commit}=await establishCurrentTableArchive_ACU({confirmProceed:true});
      expect(commit?.targetMessageIndex).toBe(20);
    }
    log('check-'+kind,{before:await diagnostic(18),start:await diagnostic(19),end:await diagnostic(20)});
    runtime.settings_ACU.manualUpdateBatchSize=1;
    host.respond.mockResolvedValueOnce(put('20')).mockResolvedValueOnce(put('21'));
    const {result,after,pre}=await refill('new-compat-'+kind,2);
    expect(result.success,result.error).toBe(true);
    expect(names(after)).toEqual(['原值','保留','20','21']);
    expect(after.sheet_a.content[0]).toEqual(pre.sheet_a.content[0]);
  });
  it.each(['template','meta'])('NV4regression ended %s',async kind=>{
    const {mate}=await seed();advance(20);
    const a=sheet('A',kind==='template');a.sourceData.note='修改';
    await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B')});
    await applyTemplate({mate,sheet_b:sheet('B')});
    expect((await replay()).sheet_a).toBeUndefined();
    expect(events()).toContainEqual(['sheet_a','sheet_rebase']);
    expect(events()).toContainEqual(['sheet_a','sheet_hide']);
    advance(21);await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B')});
    expect(events(20)).toContainEqual(['sheet_a','sheet_reveal']);
    verify(await refill('end-'+kind,2));
  });
  it.each(['baseline','two','more','hide','both','metaPair'])('NV4intro %s',async kind=>{
    const {mate}=await seed(); advance(20);
    const c=sheet('C',kind==='two');c.orderNo=2;
    const a=sheet('A',kind==='both');
    await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B'),sheet_c:c});
    expect(events()).toContainEqual(['sheet_c','sheet_introduction']);
    if(kind==='more'||kind==='both'||kind.endsWith('Pair')) await applyTemplate({mate,sheet_b:sheet('B'),sheet_a:a,sheet_c:{...sheet('C',true),orderNo:2}});
    if(kind==='metaPair'){
      expect(events()).toContainEqual(['sheet_a','sheet_rebase']);
      expect(events()).toContainEqual(['sheet_c','sheet_rebase']);
      log('metaPair-events',events());
    }
    if(kind==='hide'){
      await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B')});
      await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B'),sheet_c:c});
    }
    const {pre,after,result}=await refill('C-'+kind,1,kind==='both'||kind.endsWith('Pair')?['sheet_c','sheet_a']:['sheet_c'],empty);
    expect(result.success,result.error).toBe(true);
    expect(pre.sheet_c.content.length).toBe(1);
    if(kind==='metaPair')expect(pre.sheet_c.content).toEqual([['row_id','名称','备注']]);
    expect(after.sheet_c.content).toEqual(pre.sheet_c.content);
    expect(after.sheet_a.content).toEqual(pre.sheet_a.content);
  });
  it.each(['rename','both','separate','beforeAdd','afterAdd'])('editorExtra %s',async kind=>{
    await seed();advance(20);
    const editor=async (rename:boolean,extra:boolean)=>{
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey=keys[0];
      if(rename)useVisualizerConfigEditing().updateHeader(0,'新名');
      if(extra)useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
      await refresh();
    };
    if(kind==='beforeAdd'||kind==='afterAdd') {
      if(kind==='afterAdd')await editor(false,true);
      host.respond.mockResolvedValue(put('作废'));
      const old =await manual(false);expect(old.success,old.error).toBe(true);
      host.respond.mockReset();await coldStart();expect(names(await replay())).toEqual(['原值','保留','作废']);
      if(kind==='beforeAdd')await editor(false,true);
    } else {
      await editor(true,kind==='both');
      if(kind==='separate')await editor(false,true);
    }
    log('e-pre-'+kind,{content:(await replay()).sheet_a.content,ops:frame()?.logEntries.flatMap((e:any)=>e.operations.map((o:any)=>o.kind)),ev:events()});
    const {pre,after,result}=await refill('e-'+kind);
    const {getSheetColumnProjection_ACU}=await import('../../src/shared/ddl-utils');
    const proj=getSheetColumnProjection_ACU(after.sheet_a);
    log('proj-'+kind,{visible:proj.visibleColumns.map(c=>c.header),hidden:proj.hiddenPhysicalColumns,ops:frame()?.logEntries.map((e:any)=>e.operations.map((o:any)=>o.kind))});
    expect(result.success,result.error).toBe(true);
    expect.soft(after.sheet_a.content[0]).toEqual(pre.sheet_a.content[0]);
    expect(names(after)).toEqual(['原值','保留','复核']);
  });
  it.each([1,3])('NV4mid step %i',async size=>{
    const {mate}=await seed();advance(20);
    await applyTemplate({mate,sheet_b:sheet('B')});
    advance(22);await add(false,mate); advance(23);
    expect(events(19)).toContainEqual(['sheet_a','sheet_hide']);
    expect(events(21)).toContainEqual(['sheet_a','sheet_reveal']);
    runtime.settings_ACU.manualUpdateBatchSize=size;
    host.respond.mockResolvedValueOnce(put('一')).mockResolvedValueOnce(put('二')).mockResolvedValueOnce(put('三'));
    const {result,pre,after}=await refill('step-'+size,3);
    expect(result.success,result.error).toBe(true);
    expect(names(after)).toEqual([...names(pre),'一',...(size===1?['二','三']:[])]);
  });

});
