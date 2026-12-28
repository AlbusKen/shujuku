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
  prepareAIInput_ACU: async (chat: any[]) => ({ floors: chat.map(m => Number(m.mes)), messages: [{ role: 'user', content: '填表' }] }),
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
const disk = `tests/integration/.correction-resume-${process.pid}.json`;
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
      processUpdates: processUpdates_ACU, processGroupedUpdates: (groups, mode, opts) => host.id === 'other' ? Promise.resolve({success:false,aborted:true,failedGroups:[]}) : processGroupedRuntimeChunk_ACU(groups,mode,opts),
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

  async function fresh160() {
    await seed(100,160);
    const a=sheet('A'), b=sheet('B'), c=sheet('C');
    a.updateConfig.updateFrequency=b.updateConfig.updateFrequency=0;
    c.updateConfig.batchSize=runtime.settings_ACU.manualUpdateBatchSize=10;
    runtime.settings_ACU.manualUpdateContextDepth=160;
    await template({sheet_a:a,sheet_b:b,sheet_c:c}); await cold();
    respondByFloor();
  }
  it('决定6 实数100/160 自动只填加入之后',async()=>{
    await fresh160();
    expect(buildAutoUpdatePlan_ACU(host.chat,runtime.currentJsonTableData_ACU!,runtime.settings_ACU,'').tablesToUpdate).toEqual([]);
    const root=structuredClone(frame(100)); advance(162);
    const out=await automatic();
    expect(out.success).toBe(true); const after=await cold();
    expect(requests()).toEqual([['sheet_c',[161,162]]]);
    expect(values(after.sheet_c)).toEqual(['sheet_c-161','sheet_c-162']);
    expect(frame(100)).toEqual(root);
  });
  it('决定6 自动已填后追平只填后续',async()=>{
    await fresh160(); const root=structuredClone(frame(100)); advance(162);
    expect((await automatic()).success).toBe(true); await cold(); advance(164);
    expect((await catchUp(['sheet_c'])).success).toBe(true);
    const after=await cold();
    expect(requests()).toEqual([['sheet_c',[161,162]],['sheet_c',[163,164]]]);
    expect(values(after.sheet_c)).toEqual([161,162,163,164].map(i=>`sheet_c-${i}`));
    expect(frame(100)).toEqual(root);
  });
  it.each([false,true])('决定6 无记录追平自首楼开始，停止续跑=%s',async stop=>{
    await fresh160();
    const floors=Array.from({length:160},(_,i)=>i+1);
    const peers=()=>['sheet_a','sheet_b'].map(k=>[runtime.currentJsonTableData_ACU![k],history(k).lastCompletedAiFloor]);
    const before=structuredClone(peers());
    const plan=(await prepareManualCatchUpPlan_ACU(['sheet_c'])).plan;
    expect(plan?.waves.flatMap(w=>w.messageIndices)).toEqual(floors.map(f=>f-1));
    const roots:any[]=[];
    host.save.mockImplementation(async()=>{write(); roots.push(frame(100,read()));});
    if(stop){
      expect((await catchUp(['sheet_c'],respondByFloor(3))).outcome).toBe('stopped');
      expect(values((await cold()).sheet_c)).toEqual(floors.slice(0,20).map(i=>`sheet_c-${i}`));
      host.respond.mockClear(); respondByFloor();
    }
    const result=await catchUp(['sheet_c']); expect(result.success,result.error).toBe(true);
    const after=await cold();
    expect(requests().flatMap(r=>r[1])).toEqual(floors.slice(stop?20:0));
    expect(values(after.sheet_c)).toEqual(floors.map(i=>`sheet_c-${i}`));
    expect(peers()).toEqual(before);
    const at90=roots.findIndex(f=>f.logEntries.length===9);
    expect(at90).toBeGreaterThanOrEqual(0);
    expect(roots[at90].logEntries.map((e:any)=>e.ownerMessageIndex)).toEqual([9,19,29,39,49,59,69,79,89]);
    expect(roots[at90+1].logEntries).toEqual([]);
    expect(values(roots[at90+1].checkpoint.data.sheet_c)).toEqual(floors.slice(0,100).map(i=>`sheet_c-${i}`));
    for(let i=110;i<=160;i+=10)expect(frame(i).logEntries[0].targetMessageIndex).toBe(i-1);
  });
  it.each([false, true])('重填会话落后于持久化批末，续跑不重复，冷启动=%s', async restart => {
    await fresh160();
    const run = (resumeSession: boolean) => orchestrateManualUpdate_ACU(['sheet_c'], processUpdates_ACU, refresh, {
      clearBeforeUpdate: true, resumeSession, onProgress: e => {
        if (!resumeSession && e.phase === 'preparing' && requests().length === 2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    expect((await run(false)).success).toBe(false);
    runtime._set_wasStoppedByUser_ACU(false);
    const session = host.chat[99].TavernDB_ACU_IsolatedData[''].manualRefillSessionV1;
    expect(session.perSheetProgress.sheet_c.lastCommittedMessageIndex).toBe(19);
    session.perSheetProgress.sheet_c.lastCommittedMessageIndex = 9;
    session.perSheetProgress.sheet_c.committedBatchCount = 1;
    write();
    if (restart) await cold();
    const result = await run(true);
    expect(result.success, result.error).toBe(true);
    const floors = Array.from({ length: 160 }, (_, i) => i + 1);
    expect(requests().flatMap(r => r[1])).toEqual(floors);
    expect(values((await cold()).sheet_c)).toEqual(floors.map(i => `sheet_c-${i}`));
  });

  it.each(['不停','手动','追平'])('决定6 实数100/160 手动重填续跑=%s',async step=>{
    await fresh160(); const snaps:any[]=[];
    host.save.mockImplementation(async()=>{write(); snaps.push(read());});
    const run=(resumeSession=false)=>orchestrateManualUpdate_ACU(['sheet_c'],processUpdates_ACU,refresh,{
      clearBeforeUpdate:true,resumeSession,onProgress:e=>{
        if(step!=='不停'&&!resumeSession&&e.phase==='preparing'&&requests().length===2) runtime._set_wasStoppedByUser_ACU(true);
      },
    });
    const out=await run(); runtime._set_wasStoppedByUser_ACU(false);
    expect(out.success,out.error).toBe(step==='不停');
    const all=Array.from({length:160},(_,i)=>`sheet_c-${i+1}`);
    if(step!=='不停') {
      const partial=await cold(); expect(values(partial.sheet_c)).toEqual(all.slice(0,20));
      expect(history('sheet_c').lastCompletedAiFloor).toBe(20);
      const resumed=step==='手动'?await run(true):await catchUp(['sheet_c']);

      expect(resumed.success,resumed.error).toBe(true);
    }
    const after=await cold();
    expect(values(after.sheet_c)).toEqual(all);
    expect(requests().flatMap(r=>r[1])).toEqual(Array.from({length:160},(_,i)=>i+1));
    const at90=snaps.find(c=>frame(100,c).logEntries.length===9);
    expect(frame(100,at90).logEntries).toMatchObject(Array.from({length:9},(_,i)=>({targetMessageIndex:99,ownerMessageIndex:10*i+9})));

    const at100=snaps.find(c=>frame(100,c).checkpoint.data.sheet_c?.content.length===101);
    if(step==='追平') expect.soft(frame(100).logEntries.filter((e:any)=>e.ownerMessageIndex!==undefined).map((e:any)=>e.ownerMessageIndex)).toEqual([]);
    else { expect(at100).toBeDefined(); expect(frame(100,at100).logEntries).toEqual([]); }
    for(const [,batch] of requests()) {const i=batch.at(-1); if(i>100) expect(frame(i).logEntries[0]).toMatchObject({targetMessageIndex:i-1});}

    if(step==='追平') {
      const length=requests().length; const stale=await run(true); const reread=await cold();

      expect.soft(requests()).toHaveLength(length);
      expect.soft(values(reread.sheet_c).length).toBe(160);
    }
  });
  it.each(['删除','重新生成'])('规则3 普通批次 %s 批末层',async action=>{
    await seed(10,14); respondByFloor(); const result=await catchUp(['sheet_a']);
    expect(result.success,result.error).toBe(true); const final=await cold();
    expect(values(final.sheet_a)).toEqual(['原值','保留','sheet_a-11','sheet_a-12','sheet_a-13','sheet_a-14']);
    expect(frame(14).logEntries[0].targetMessageIndex).toBe(13);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(14);
    host.chat.pop(); if(action==='重新生成') host.chat.push({is_user:false,mes:'新回复'});
    write(); const dropped=await cold();
    expect(values(dropped.sheet_a)).toEqual(['原值','保留','sheet_a-11','sheet_a-12']);
    expect(history('sheet_a').lastCompletedAiFloor).toBe(12);
  });
  it.each(['追平','自动','重填'])('第二批请求中切聊 %s',async action=>{
    await seed(3,4,false); const old=host.chat, fresh=structuredClone(old), freshBefore=JSON.stringify(fresh);
    const id=host.id; let last:any;
    host.respond.mockImplementation(async ({floors},_,{targetSheetKeys:[key]})=>{
      if(requests().length===2){
        last=read(); host.id='other'; host.chat=fresh;
        runtime._set_currentChatFileIdentifier_ACU(host.id); runtime._set_allChatMessages_ACU(fresh);
      }
      return insert(key,floors.map((n:number)=>`${key}-${n}`));
    });
    runtime.settings_ACU.manualUpdateContextDepth=4;
    const result=action==='追平'?await catchUp(['sheet_a']):action==='自动'?await automatic():await orchestrateManualUpdate_ACU(['sheet_a'],processUpdates_ACU,refresh,{clearBeforeUpdate:true});
    host.id=id;runtime._set_currentChatFileIdentifier_ACU(id);
    expect(last).toBeDefined(); expect(result.success).toBe(false);
    expect(JSON.stringify(fresh)).toBe(freshBefore); expect(read()).toEqual(last);
    const saved=await cold(); expect(values(saved.sheet_a)).toEqual(['sheet_a-1','sheet_a-2']);
  });
  it.each(['模板','编辑器'])('跨结构多批：不隐藏，范围中途%s加列不能吃掉前一批',async kind=>{
    await seed(); advance(21);
    if(kind==='模板') await template({sheet_a:sheet('A',true),sheet_b:sheet('B')});
    else {
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey='sheet_a'; useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
    }
    advance(22);write();await cold();respondByFloor();
    runtime.settings_ACU.manualUpdateContextDepth=3;runtime.settings_ACU.manualUpdateBatchSize=1;
    const out=await orchestrateManualUpdate_ACU(['sheet_a'],processUpdates_ACU,refresh,{clearBeforeUpdate:true});
    const after=await cold();
    expect(out.success,out.error).toBe(true);
    expect(values(after.sheet_a)).toEqual(['原值','保留','sheet_a-20','sheet_a-21','sheet_a-22']);
    expect(after.sheet_a.content[0]).toEqual(['row_id','名称','备注']);
  });
  it('首个请求切聊，原聊天无已提交批次不能丢原行',async()=>{
    await seed(3,4,true);
    const old=host.chat, fresh=structuredClone(old), untouched=JSON.stringify(fresh),id=host.id;
    runtime.settings_ACU.manualUpdateContextDepth=4;
    host.respond.mockImplementation(async()=>{
      host.id='other';host.chat=fresh;runtime._set_currentChatFileIdentifier_ACU('other');runtime._set_allChatMessages_ACU(fresh);
      return insert('sheet_a',['不应提交']);
    });
    const result=await orchestrateManualUpdate_ACU(['sheet_a'],processUpdates_ACU,refresh,{clearBeforeUpdate:true});
    host.id=id;runtime._set_currentChatFileIdentifier_ACU(id);
    expect(host.respond).toHaveBeenCalledOnce(); expect(result.success).toBe(false);
    expect(result.committedBucketCount??0).toBe(0); expect(JSON.stringify(fresh)).toBe(untouched);
    const after=await cold();
    expect(values(after.sheet_a)).toEqual(['原值','保留']);
  });
  it('同层加列，手动从1楼开始重填不丢列',async()=>{
    await seed(10,21); await template({sheet_a:sheet('A',true),sheet_b:sheet('B')});
    const before=await cold();expect(before.sheet_a.content[0]).toContain('备注');
    runtime.settings_ACU.manualUpdateContextDepth=21;runtime.settings_ACU.manualUpdateBatchSize=2;respondByFloor();
    const result=await orchestrateManualUpdate_ACU(['sheet_a'],processUpdates_ACU,refresh,{clearBeforeUpdate:true});
    const after=await cold();
    expect(result.success,result.error).toBe(true); expect(values(after.sheet_a)).toEqual(Array.from({length:21},(_,i)=>`sheet_a-${i+1}`));
    expect(after.sheet_a.content[0]).toEqual(before.sheet_a.content[0]);
  });
  it('重填在存档前开始，单批跨根时保留整批归属、合并以前更正',async()=>{
    await seed(10,16);runtime.settings_ACU.manualUpdateContextDepth=16;runtime.settings_ACU.manualUpdateBatchSize=4;
    respondByFloor();const result=await orchestrateManualUpdate_ACU(['sheet_a'],processUpdates_ACU,refresh,{clearBeforeUpdate:true});
    expect(result.success,result.error).toBe(true);const after=await cold();
    expect(values(after.sheet_a)).toEqual(Array.from({length:16},(_,i)=>`sheet_a-${i+1}`));
    expect(requests().map(r=>r[1].at(-1))).toEqual([4,8,12,16]);
    expect(frame(12).logEntries[0].targetMessageIndex).toBe(11);
    expect(frame(10).logEntries.map((e:any)=>e.ownerMessageIndex)).toEqual([]);
  });
});
