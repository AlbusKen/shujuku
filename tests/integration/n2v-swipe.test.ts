// @vitest-environment jsdom
import {readFileSync, writeFileSync, rmSync} from 'node:fs';
const files=new Set<string>(); afterEach(()=>{for(const f of files)rmSync(f,{force:true});files.clear();});
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { _set_SillyTavern_API_ACU, SillyTavern_API_ACU } from '../../src/shared/host-api';
import { _set_currentChatFileIdentifier_ACU, currentJsonTableData_ACU, settings_ACU } from '../../src/service/runtime/state-manager';
import { disposeStorageProvider, initStorageProvider } from '../../src/service/table/table-storage-strategy';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { assertWriteTargetNotBeforeReplayRoot_ACU, commitCurrentFloorTemplateChanges_ACU, persistTableMutationLogV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { buildAutoUpdatePlan_ACU } from '../../src/service/table/update-scheduler';
import { planNativeSwipeStateReconcileForWrite_ACU, readSwipeArchive_ACU } from '../../src/service/table/native-swipe-archive';
import { captureNativeSwipeTableIntent_ACU, registerNativeSwipeTableCandidate_ACU, restoreNativeSwipeTableCandidate_ACU } from '../../src/service/table/native-swipe-table';
import { clearLiveReplayCache_ACU, collectScheduleSummaryFromFramesV2_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import * as profiles from '../../src/data/repositories/profile-repo';

const originalApi = SillyTavern_API_ACU;
const sheet = (name: string, rows: string[][] = []) => ({
  uid: `sheet_${name}`, name, content: [['row_id', 'value'], ...rows],
  sourceData: { ddl: `CREATE TABLE ${name} (row_id INTEGER PRIMARY KEY, value TEXT);` },
  updateConfig: {}, exportConfig: {}, orderNo: name === 'alpha' ? 0 : 1,
});
const upsert = (sheetKey: string, cells: string[]) => ({ kind: 'row_upsert' as const, sheetKey, rowId: cells[0], cells });
const frame = (chat: any[], floor = 100) => chat[floor].TavernDB_ACU_IsolatedData?.['']?.storageFrame;
const slot = (storageFrame: any) => ({ '': { _acu_storage_version: 2, storageFrame } });

function setup(storageMode: 'native' | 'sqlite') {
  setActivePinia(createPinia());
  Object.assign(settings_ACU, { storageMode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true });
  const chatId = crypto.randomUUID();
  _set_currentChatFileIdentifier_ACU(chatId);
  const chat: any[] = Array.from({ length: 161 }, (_, index) => ({ is_user: index === 0, mes: `楼层 ${index}` }));
  const data = { mate: { type: 'acu', version: 1 }, sheet_beta: sheet('beta', [['1', 'old']]) };
  chat[100].TavernDB_ACU_IsolatedData = slot({ version: 2, checkpoint: { kind: 'full', reason: 'compaction', createdAt: 1, data }, logEntries: [] });
  vi.spyOn(profiles, 'readProfileTemplateFromStorage_ACU').mockReturnValue(JSON.stringify(data));
  const file = `tests/integration/.n2v-swipe-${process.pid}-${storageMode}.json`; files.add(file); writeFileSync(file,JSON.stringify(chat));
  const saveChat = vi.fn(async () => { writeFileSync(file,JSON.stringify(chat)); });
  _set_SillyTavern_API_ACU({ chat, chatId, getCurrentChatId: () => chatId, saveChat, chatMetadata: {} } as any);
  async function fill(index: number, key: 'alpha' | 'beta', rows: string[][], catchUp = false) {
    const sheetKey = `sheet_${key}`;
    return persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: index, targetSnapshot: captureAiMessageSnapshot_ACU(chat, index),
      afterData: { ...data, [sheetKey]: sheet(key, rows) } as any, strictSave: true,
      manualRefillProgress: catchUp ? {
        kind: 'manual_refill', version: 2, mode: 'catch_up', status: 'committed', runId: 'catch-up',
        selectedSheetKeys: [sheetKey], contextMessageIndices: [20, 100], originalStartMessageIndex: 20,
        targetMessageIndex: 100, targetAiFloor: 100, batchSize: 1, completedUntilMessageIndex: index,
        planSignature: 'catch-up', waveIndex: 0, bucketIndex: index === 20 ? 0 : 1, totalWaves: 1, totalBuckets: 2, updatedAt: index,
      } : undefined,
      operations: [upsert(sheetKey, rows[rows.length - 1])], filledSheetKeys: [sheetKey], candidateChangedSheetKeys: [sheetKey],
      transactionContext: { writeSet: [{ kind: 'sheet', sheetKey }], baseRevision: null, assertFresh: () => {}, runCommit: async task => task() },
    });
  }
  async function cold() {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    chat.splice(0, chat.length, ...JSON.parse(readFileSync(file,'utf8')));
    await initStorageProvider();
    return currentJsonTableData_ACU;
  }
  return { chat, chatId, fill, cold, saveChat, disk: () => JSON.parse(readFileSync(file,'utf8')) };
}

afterEach(() => {
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  vi.restoreAllMocks();
  _set_SillyTavern_API_ACU(originalApi);
});

describe.each(['native', 'sqlite'] as const)('%s 存档更正', mode => {

  async function setupCandidates() {
    const context = setup(mode);
    const { chat, chatId, fill } = context;
    chat.length = 101;
    const root = chat[100];
    frame(chat).checkpoint.reason = 'init';
    const scope = { chatKey: chatId, isolationKey: '', isCurrent: () => true };
    Object.assign(root, { mes: 'B', swipes: ['B'], swipe_id: 0 });
    expect((await fill(100, 'beta', [['1', 'B']])).saved).toBe(true);
    const other = structuredClone(root.TavernDB_ACU_IsolatedData['']);
    root.swipe_id = 1;
    const intent = captureNativeSwipeTableIntent_ACU(chat, 100);
    expect(intent).not.toBeNull();
    root.swipes.push('A');
    root.mes = 'A';
    expect(await registerNativeSwipeTableCandidate_ACU(scope, intent!)).toBe('updated');
    return { ...context, scope, other };
  }

  it('准入、导入哨兵、拒绝普通早写并保持磁盘',async()=>{
    const {chat,cold,saveChat}=setup(mode);
    const allowed=(targetMessageIndex:number,ownerMessageIndex?:number)=>assertWriteTargetNotBeforeReplayRoot_ACU({chat,isolationKey:'',targetMessageIndex,ownerMessageIndex}).allow;
    expect([allowed(-1),allowed(99),allowed(100),allowed(101),allowed(99,20),allowed(100,20),allowed(101,20)]).toEqual([true,false,true,true,false,true,false]);
    const result=await persistTableMutationLogV2_ACU({source:'manual_crud',targetMessageIndex:20,targetSnapshot:captureAiMessageSnapshot_ACU(chat,20),
      afterData:{...frame(chat).checkpoint.data,sheet_beta:sheet('beta',[['1','wrong']])},strictSave:true,
      operations:[upsert('sheet_beta',['1','wrong'])],filledSheetKeys:[],candidateChangedSheetKeys:['sheet_beta'],
      transactionContext:{writeSet:[{kind:'sheet',sheetKey:'sheet_beta'}],baseRevision:null,assertFresh:()=>{},runCommit:async task=>task()}});
    expect(result.saved).toBe(false); expect(result.error).toContain('precedes'); expect(saveChat).not.toHaveBeenCalled();
    expect((await cold())?.sheet_beta.content[1]).toEqual(['1','old']);expect(saveChat).not.toHaveBeenCalled();
  });
  it.each(['合并后仅改进度','清空旧更正且换存档'])('非合并、非新增更正不应命中例外：%s',async kind=>{
    const {chat,cold,fill}=await setupCandidates();
    expect((await fill(20,'beta',[['1','early']],true)).saved).toBe(true);
    if(kind==='合并后仅改进度'){
      expect((await fill(100,'beta',[['1','merged']],true)).saved).toBe(true);
      expect((await fill(100,'beta',[['2','next']])).saved).toBe(true);
    }
    await cold(); const afterChat=structuredClone(chat);
    if(kind==='合并后仅改进度') frame(afterChat).manualRefillProgress.completedUntilMessageIndex=40;
    else {frame(afterChat).logEntries=[];frame(afterChat).checkpoint.data.sheet_beta.content[1][1]='other';}
    const result=planNativeSwipeStateReconcileForWrite_ACU({beforeChat:chat,afterChat,isolationKey:'',targetIndex:100,policy:'sync_or_invalidate',source:'manual_crud'});
    console.log('SWIPE',mode,kind,result.map(r=>r.action));
    expect(result).toMatchObject([{messageIndex:100,action:'invalidated'}]);
  });
  it('合并过的帧不能凭与共同起点不同就放行普通追加', async () => {
    const { chat, fill } = await setupCandidates();
    expect((await fill(20, 'beta', [['1', 'early']], true)).saved).toBe(true);
    expect((await fill(100, 'beta', [['1', 'merged']], true)).saved).toBe(true);
    const beforeChat = structuredClone(chat);
    expect((await fill(100, 'beta', [['2', 'next']])).saved).toBe(true);
    const afterChat = structuredClone(beforeChat);
    frame(afterChat).logEntries = structuredClone(frame(chat).logEntries);
    frame(afterChat).manualRefillProgress.completedUntilMessageIndex = 40;
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'manual_crud',
    })).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it('合并后再普通追加，真实纯进度提交不应继续同步候选',async()=>{
    const {chat,cold,fill,disk}=await setupCandidates();
    expect((await fill(20,'beta',[['1','early']],true)).saved).toBe(true);
    expect((await fill(100,'beta',[['1','merged']],true)).saved).toBe(true);
    expect((await fill(100,'beta',[['2','next']])).saved).toBe(true);
    const afterData=await cold(); expect(readSwipeArchive_ACU(chat,100,'')).not.toBeNull();
    const result=await persistTableMutationLogV2_ACU({source:'manual_fill',targetMessageIndex:100,targetSnapshot:captureAiMessageSnapshot_ACU(chat,100),
      afterData:afterData!,strictSave:true,operations:[],filledSheetKeys:[],candidateChangedSheetKeys:[],
      manualRefillProgress:{...frame(chat).manualRefillProgress,status:'complete',updatedAt:Date.now()},
      transactionContext:{writeSet:[],baseRevision:null,assertFresh:()=>{},runCommit:async task=>task()}});
    expect(result.saved,result.error).toBe(true); const saved=await cold();
    expect(saved?.sheet_beta.content.slice(1)).toEqual([['1','merged'],['2','next']]);
    expect(frame(disk()).manualRefillProgress.status).toBe('complete');
    expect(readSwipeArchive_ACU(disk(),100,'')===null).toBe(true);
  });
});
