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
import { applyUnifiedGroupFillResponses_ACU, prepareManualCatchUpPlan_ACU, orchestrateManualCatchUp_ACU, orchestrateManualUpdate_ACU, processGroupedRuntimeChunk_ACU, processUpdatesBatch_ACU, executeCardUpdateCore_ACU } from '../../src/service/table/update-orchestrator';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { applyChatTemplateSnapshotWithReconciliation_ACU, followGlobalTemplateForCurrentChat_ACU } from '../../src/service/template/template-preset-service';
import * as runtime from '../../src/service/runtime/state-manager';
import { buildCanonicalFullCheckpoint_ACU } from '../../src/service/table/canonical-checkpoint-builder';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { collectV2FullCheckpointIndices_ACU, persistTableMutationLogV2_ACU, writeInitFullCheckpointFrameV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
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
  const disk = `tests/integration/.correction-columns-${process.pid}-${mode}.json`;
  const writeChat = () => writeFileSync(disk, JSON.stringify(host.chat));
  const readChat = () => JSON.parse(readFileSync(disk, 'utf8'));
  const frame = (index: number) => host.chat[index].TavernDB_ACU_IsolatedData?.['']?.storageFrame;
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    host.chat = [{ is_user: false, mes: '初始数据' }];
    host.template = '';
    host.respond.mockReset();
    host.save.mockReset().mockImplementation(async () => writeChat());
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

  afterEach(() => { disposeStorageProvider(); rmSync(disk, { force: true }); });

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
  async function seed(last = 19, lastB = 19, rows?: string[][], rootFloor=19) {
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
    writeInitFullCheckpointFrameV2_ACU({ chat: host.chat, targetIndex: rootFloor-1, isolationKey: '', checkpoint: root.checkpoint });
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
      processGroupedUpdates: processGroupedRuntimeChunk_ACU,
      processUpdates: (indices: number[], type: string, options: any) => processUpdatesBatch_ACU(indices, type, options,
        (messages, index, kind, silent, targetKeys, request, progress, abort) =>
          executeCardUpdateCore_ACU(messages, index, false, kind, silent, targetKeys, request, abort ?? new AbortController(), progress)),
      purgeOldLayerData: async () => {}, loadAllChatMessages: async () => {}, refreshData: refresh,
    } as any);
  }
  async function coldStart(chat = JSON.parse(JSON.stringify(host.chat))) {
    disposeStorageProvider();
    host.chat = chat;
    runtime._set_allChatMessages_ACU(host.chat);
    runtime._set_currentJsonTableData_ACU(null);
    await refresh();
    expect((await reloadStorageProvider()).ok).toBe(true);
    expect(getCurrentProviderMode()).toBe(mode);
  }
  const edit = (native: string, sql: string) => `<tableEdit><!--\n${mode === 'sqlite' ? sql : native}\n--></tableEdit>`;
  it('同表先后加两列，删去非归属楼后旧宽度日志与两列补值均保留', async () => {
    const { mate } = await seed(10, 10, undefined, 10);
    advance(20);
    const data = await replay();
    const cells = ['1', '旧日志'];
    data.sheet_a.content[1] = cells;
    const saved = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 19, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 19),
      afterData: data, strictSave: true, filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved.saved, saved.error).toBe(true);
    await coldStart(readChat());
    advance(21);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B') });
    await coldStart(readChat());
    advance(23);
    const second = sheet('A', true);
    second.content[0].push('来源');
    second.sourceData.ddl = second.sourceData.ddl.replace(' -- 备注', ', -- 备注\n origin TEXT -- 来源');
    await applyTemplate({ mate, sheet_a: second, sheet_b: sheet('B') });
    await coldStart(readChat());
    runtime.settings_ACU.manualUpdateBatchSize = 2;
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(edit('updateRow(0,0,{"1":"甲","2":"乙"})',
      "UPDATE sheet_a SET memo='甲', origin='乙' WHERE row_id=1;"));
    const result = await catchUp();
    expect(result.success, result.error).toBe(true);
    const shifted = readChat();
    shifted.splice(10, 1);
    const strict = await loadTableStateFromFramesV2Detailed_ACU(shifted, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    });
    expect(strict?.data.sheet_a.content[1]).toEqual(['1', '旧日志', '甲', '乙']);
    expect(shifted[18].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0].operations[0].cells).toEqual(cells);
  });

  it('补列不能把20层对旧列的修改带回10层', async () => {
    const { mate } = await seed(10,10,undefined,10);
    await refresh();
    advance(20);
    const data = await replay();
    const cells = ['1','历史修改'];
    data.sheet_a.content[1] = cells;
    const saved = await persistTableMutationLogV2_ACU({
      source: 'manual_crud', targetMessageIndex: 19, targetSnapshot: captureAiMessageSnapshot_ACU(host.chat, 19),
      afterData: data, strictSave: true, filledSheetKeys: [], candidateChangedSheetKeys: ['sheet_a'],
      operations: [{ kind: 'row_upsert', sheetKey: 'sheet_a', rowId: '1', cells }],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey: 'sheet_a' }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
    expect(saved.saved, saved.error).toBe(true);
    await coldStart(readChat());
    advance(21);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B') });
    await coldStart(readChat());
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(edit('updateRow(0,0,{"1":"首批"})', "UPDATE sheet_a SET memo='首批' WHERE row_id=1;"));
    runtime.settings_ACU.manualUpdateBatchSize=2;
    const result = await catchUp();
    expect(result.success, result.error).toBe(true);
    const shifted = readChat();
    shifted.splice(10, 1); // 第 11 楼不是任何批次的归属楼层。
    const strictRead = () => loadTableStateFromFramesV2Detailed_ACU(shifted, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    });
    expect((await strictRead())?.data.sheet_a.content[1]).toEqual(['1', '历史修改', '首批']);
    // 原加列事件之后写入的坏行不能再借删楼后的物理楼号绕过行宽校验。
    const frameAtAddition = shifted[19].TavernDB_ACU_IsolatedData[''].storageFrame;
    const old = shifted[18].TavernDB_ACU_IsolatedData[''].storageFrame.logEntries[0];
    frameAtAddition.logEntries.push({
      ...structuredClone(old), entryId: 'bad-after-addition', seq: frameAtAddition.logEntries.length + 1,
      targetMessageIndex: 19, createdAt: Date.now(),
    });
    await expect(strictRead()).rejects.toThrow(/行宽不匹配/);

    await coldStart(readChat().slice(0, 20));
    const strict = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', {
      updateRuntimeState: false, compatibilityMode: 'disabled', skipSnapshotCache: true,
    });
    expect((strict?.data.sheet_a as any).content[1]).toEqual(['1', '历史修改', '首批']);
    expect(frame(19).logEntries[0].operations[0].cells).toEqual(cells);
    await coldStart(readChat().slice(0, 10));

    expect((await replay()).sheet_a.content[1]).toEqual(['1','原值','首批']);
  });
  async function root10(many=false) {
    const { mate } = await seed(10,10,undefined,10);
    // 直接在第十层建立真实存档，先正常追平到十九层，再于二十一层加列。

    if(many) for(let i=3;i<=10;i++) frame(9).checkpoint.data.sheet_a.content.push([String(i),'行'+i]);
    await refresh(); advance(19); writeChat();await coldStart(readChat());
    host.respond.mockResolvedValue(empty);
    const initial=await catchUp();expect(initial.success,initial.error).toBe(true); await coldStart(readChat());
    expect(history('sheet_a').lastCompletedAiFloor).toBe(19);host.respond.mockReset();advance(21);
    await applyTemplate({ mate, sheet_a: sheet('A', true), sheet_b: sheet('B') });
    await coldStart(readChat());
    host.respond.mockImplementation(async ({floors}) => {
      const id = floors.includes(1) ? 1 : floors.includes(12) ? 2 : 0;
      return id ? edit(`updateRow(0,${id-1},{"1":"填${id}"})`, `UPDATE sheet_a SET memo='填${id}' WHERE row_id=${id};`) : empty;
    });
  }
  it.each([2,3,4,5])('存档10，补列批量%i，跨过存档时应完成合并',async size=>{
    await root10(); runtime.settings_ACU.manualUpdateBatchSize=size;
    const out=await catchUp(); expect(out.success,out.error).toBe(true);
    await coldStart(readChat());

    expect((await replay()).sheet_a.content.slice(1).map((r:string[])=>r[2])).toEqual(['填1','填2']);
    expect(frame(9).logEntries).toEqual([]);
    expect(frame(9).checkpoint.data.sheet_a.content[1]).toEqual(['1','原值','填1']);
  });
  it.each(['删除','重新生成'])('规则3 补列末批 %s 批末层',async action=>{
    await root10(); runtime.settings_ACU.manualUpdateBatchSize=2;
    const stop = new AbortController(); const respond=host.respond.getMockImplementation()!;
    host.respond.mockImplementation(async (arg:any)=>{if(arg.floors[0]===13) stop.abort(); return respond(arg);});
    const out=await catchUp(stop); expect(out.outcome,out.error).toBe('stopped');
    await coldStart(readChat());
    expect(frame(11).newColumnProgress.sheet_a[0].completedAiFloor).toBe(12);
    expect((await replay()).sheet_a.content[2][2]).toEqual('填2');
    const chat=readChat();
    if(action==='删除') chat.splice(11,1); else chat[11]={is_user:false,mes:'新回复'};
    host.chat=chat; writeChat(); await coldStart(readChat());
    const rows=(await replay()).sheet_a.content;

    expect(rows[1][2]).toBe('填1');
    expect(rows[2][2]).not.toBe('填2');
    expect(history('sheet_a').newColumns![0].completedAiFloor).toBe(10);
  });
  it('早期批次全空且抵达根，结构也应合并',async()=>{
    await root10(); runtime.settings_ACU.manualUpdateBatchSize=2;
    host.respond.mockResolvedValue(empty);
    const result=await catchUp();expect(result.success,result.error).toBe(true);await coldStart(readChat());
    expect((await replay()).sheet_a.content[0]).toContain('备注');
    expect(frame(9).checkpoint.data.sheet_a.content[0]).toContain('备注');
    expect(frame(9).sheetTimelineEvents??[]).toHaveLength(0);
  });
  it.each(['模板','编辑器'])('删掉加列前非归属楼不应抹掉已合并的备注 %s',async source=>{
    if(source==='模板') await root10();
    else {
      await seed(10,10,undefined,10);

      await refresh(); advance(21);
      expect(await useVisualizerData().loadFromCurrentContext()).toBe(true);
      useVisualizerStore().currentSheetKey = 'sheet_a'; useVisualizerConfigEditing().addColumn('备注');
      expect(await useVisualizerSave().saveTemplateToCurrentChat()).toBe(true);
      await coldStart(readChat());
    }
    const {parseDDLColumnNames}=await import('../../src/data/sqlite/schema-mapper');
    const memo=parseDDLColumnNames((await replay()).sheet_a.sourceData.ddl)[2];
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(edit('updateRow(0,0,{"1":"已保存"})',`UPDATE sheet_a SET ${memo}='已保存' WHERE row_id=1;`));
    runtime.settings_ACU.manualUpdateBatchSize=2;
    const result=await catchUp();expect(result.success,result.error).toBe(true);await coldStart(readChat());
    expect(frame(9).checkpoint.data.sheet_a.content[1][2]).toBe('已保存');
    expect((await replay()).sheet_a.content[1][2]).toBe('已保存');
    host.chat.splice(19,1);writeChat();await coldStart(readChat());
    expect(frame(9).checkpoint.data.sheet_a.content[1][2]).toBe('已保存');
    expect((await replay()).sheet_a.content[1][2]).toBe('已保存');
  });
  it('第20层新增整行不能随备注回写到10层',async()=>{
    const {mate}=await seed(10,10,undefined,10);
    advance(20);

    const data=await replay(),cells=['3','后加'];data.sheet_a.content.push(cells);
    const saved=await persistTableMutationLogV2_ACU({source:'manual_crud',targetMessageIndex:19,targetSnapshot:captureAiMessageSnapshot_ACU(host.chat,19),
      afterData:data,strictSave:true,filledSheetKeys:[],candidateChangedSheetKeys:['sheet_a'],
      operations:[{kind:'row_upsert',sheetKey:'sheet_a',rowId:'3',cells}],
      transactionContext:{writeSet:[{kind:'sheet',sheetKey:'sheet_a'}],baseRevision:null,assertFresh:()=>{},runCommit:async task=>task()}});
    expect(saved.saved,saved.error).toBe(true); await coldStart(readChat());advance(21);
    await applyTemplate({mate,sheet_a:sheet('A',true),sheet_b:sheet('B')});await coldStart(readChat());
    host.respond.mockResolvedValue(empty).mockResolvedValueOnce(edit('updateRow(0,2,{"1":"首批"})',"UPDATE sheet_a SET memo='首批' WHERE row_id=3;"));
    runtime.settings_ACU.manualUpdateBatchSize=2;
    const result=await catchUp();expect(result.success,result.error).toBe(true);
    await coldStart(readChat().slice(0,10));
    expect((await replay()).sheet_a.content.slice(1).map((r:any[])=>r[1])).toEqual(['原值','保留']);
  });
  it('混合追平总批数与实际提交相同',async()=>{
    await root10(true); runtime.settings_ACU.manualUpdateBatchSize=2;
    // 每次都真实改表，排除空操作不计数这一旧约定。

    writeChat();await coldStart(readChat());expect((await replay()).sheet_a.content.length).toBe(11);
    host.respond.mockImplementation(async({floors})=>{const n=floors[0]; const id=Math.floor(n/2)+1; return n<=19?
      edit(`updateRow(0,${id-1},{"1":"填${id}"})`, `UPDATE sheet_a SET memo='填${id}' WHERE row_id=${id};`) :
      edit(`insertRow(0,{"0":"普通${n}"})`, `INSERT INTO sheet_a(name) VALUES('普通${n}');`);});
    const out=await catchUp();expect(out.success,out.error).toBe(true);await coldStart(readChat());
    const progress=frame(20).manualRefillProgress;

    expect(out.committedBucketCount).toBe(floors().length);
    expect(progress.totalBuckets).toBe(out.committedBucketCount);
  });
  it('决定5：逐层冷读11到20，删21，删末楼，重新生成末楼',async()=>{
    await root10();runtime.settings_ACU.manualUpdateBatchSize=2;const result=await catchUp();expect(result.success,result.error).toBe(true);
    const saved=readChat();
    for(let end=11;end<=21;end++) {
      const before=host.save.mock.calls.length;await coldStart(saved.slice(0,end));
      const rows=(await replay()).sheet_a.content;
      expect(rows.slice(0,2)).toEqual([['row_id','名称','备注'],['1','原值','填1']]);
      if(end>=12)expect(rows[2]).toEqual(['2','保留','填2']);
      expect(host.save.mock.calls.length).toBe(before);
    }
    await coldStart(saved.slice(0,20).concat({mes:'新回复',is_user:false}));
    expect((await replay()).sheet_a.content.slice(1).map((r:string[])=>r[2])).toEqual(['填1','填2']);
  });
  it('跳层早于原加列层，正常自动插入不能被加列快照清掉',async()=>{
    const {mate}=await seed(18,19); advance(20);
    const a=sheet('A',true);Object.assign(a.updateConfig,{updateFrequency:1,skipFloors:2});
    await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B')});await coldStart(readChat());advance(21);
    host.respond.mockResolvedValue(edit('insertRow(0,{"0":"新行"})',"INSERT INTO sheet_a(name) VALUES('新行');"));
    const result=await runAuto();expect(result.success,result.errors?.join()).toBe(true);await coldStart(readChat());
    expect((await replay()).sheet_a.content.slice(1).map((r:any[])=>r[1])).toEqual(['原值','保留','新行']);
  });
  it('跳层早于原加列层，正常自动删除不能被加列快照复活',async()=>{
    const {mate}=await seed(18,19); advance(20);
    const a=sheet('A',true);Object.assign(a.updateConfig,{updateFrequency:1,skipFloors:2});
    await applyTemplate({mate,sheet_a:a,sheet_b:sheet('B')});await coldStart(readChat());advance(21);
    host.respond.mockResolvedValue(edit('deleteRow(0,0)',"DELETE FROM sheet_a WHERE row_id=1;"));
    const result=await runAuto();expect(result.success,result.errors?.join()).toBe(true);await coldStart(readChat());
    const full = (await replay()).sheet_a.content.slice(1).map((r:any[])=>r[1]);
    await coldStart(readChat().slice(0,19));
    expect((await replay()).sheet_a.content.slice(1).map((r:any[])=>r[1])).toEqual(['保留']);
    expect(full).toEqual(['保留']);
  });
});
