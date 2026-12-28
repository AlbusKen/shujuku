// @vitest-environment jsdom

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
  let disk = JSON.stringify(chat);
  const saveChat = vi.fn(async () => { disk = JSON.stringify(chat); });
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
    chat.splice(0, chat.length, ...JSON.parse(disk));
    await initStorageProvider();
    return currentJsonTableData_ACU;
  }
  return { chat, chatId, fill, cold, saveChat, disk: () => JSON.parse(disk) };
}

afterEach(() => {
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  vi.restoreAllMocks();
  _set_SillyTavern_API_ACU(originalApi);
});

it('普通写入不得早于存档，更正只允许写到存档且所属楼不得晚于它', () => {
  const { chat } = setup('native');
  const allowed = (targetMessageIndex: number, ownerMessageIndex?: number) =>
    assertWriteTargetNotBeforeReplayRoot_ACU({ chat, isolationKey: '', targetMessageIndex, ownerMessageIndex }).allow;
  expect(allowed(-1)).toBe(true);
  expect(allowed(Number.NaN)).toBe(true);
  expect(allowed(99)).toBe(false);
  expect(allowed(100)).toBe(true);
  expect(allowed(101)).toBe(true);
  expect(allowed(99, 20)).toBe(false);
  expect(allowed(100, 20)).toBe(true);
  expect(allowed(100, 101)).toBe(false);
  expect(allowed(101, 20)).toBe(false);
});

function history(chat: any[], sheetKey: string) {
  return resolveTableHistoryStateFromChat_ACU(chat, { sheetKey, isolationKey: '', settings: settings_ACU, isSummaryTable: false });
}

function timeline(chat: any[], kind: string, data: ReturnType<typeof sheet>, lastFilledAiFloor?: number) {
  const events = frame(chat).sheetTimelineEvents ??= [];
  events.push({ ordinal: events.length, checkpoint: {
    kind: 'sheet_full', reason: 'schema_change', createdAt: 2, sheetKey: data.uid, data,
    timeline: { kind, activateAtMessageIndex: 100, afterSeq: 0 },
    ...(lastFilledAiFloor ? { scheduleSummary: { lastFilledAiFloor } } : {}),
  } });
}

describe.each(['native', 'sqlite'] as const)('%s 存档更正', mode => {
  it('存档列无法对齐时返回失败，零保存，磁盘与冷读均不变', async () => {
    const { chat, fill, saveChat, cold, disk } = setup(mode);
    Object.assign(frame(chat).checkpoint.data.sheet_beta, {
      content: [['row_id', 'unknown'], ['1', 'keep']],
      sourceData: { ddl: 'CREATE TABLE beta (row_id INTEGER PRIMARY KEY, unknown TEXT);' },
    });
    await saveChat();
    const before = disk();
    const original = structuredClone((await cold())?.sheet_beta.content);
    saveChat.mockClear();
    await expect(fill(20, 'beta', [['1', 'wrong']])).resolves.toMatchObject({
      saved: false, error: expect.stringContaining('更正记录无法对齐存档列：sheet_beta'),
    });
    expect(chat).toEqual(before);
    expect(disk()).toEqual(before);
    expect((await cold())?.sheet_beta.content).toEqual(original);
    expect(saveChat).not.toHaveBeenCalled();
  });

  it('存档层引入新表，合并前后及冷启动仍从 101 楼开始', async () => {
    const { chat, fill, cold } = setup(mode);
    timeline(chat, 'sheet_introduction', sheet('gamma'));
    const check = () => expect(history(chat, 'sheet_gamma')).toMatchObject({
      lastCompletedAiFloor: 100, lastImportBaselineAiFloor: 100, lastTrackedUpdateAiFloor: 0, introductionFloor: 100,
    });
    expect((await fill(20, 'beta', [['1', 'early']])).saved).toBe(true);
    check();
    expect((await fill(100, 'beta', [['1', 'merged']])).saved).toBe(true);
    check();
    const data = await cold();
    check();
    const auto = buildAutoUpdatePlan_ACU(chat, data!, { autoUpdateFrequency: 1 }, '');
    expect(auto.tablesToUpdate.find(item => item.sheetKey === 'sheet_gamma')?.allIndices).toEqual(chat.slice(101).map((_, i) => i + 101));
  });

  it('同楼改名、旧键写入后合并，填写进度仍属于同名表的当前键', async () => {
    const { chat, fill, cold } = setup(mode);
    frame(chat).checkpoint.data.sheet_current = sheet('current', [['1', 'keep']]);
    timeline(chat, 'sheet_rebase', { ...sheet('renamed'), uid: 'sheet_current' }, 10);
    timeline(chat, 'sheet_introduction', { ...sheet('renamed'), uid: 'sheet_legacy' }, 30);
    const check = () => {
      const summary = collectScheduleSummaryFromFramesV2_ACU(chat, '');
      expect(summary.sheet_current?.lastFilledAiFloor).toBe(30);
      expect(summary.sheet_legacy).toBeUndefined();
      expect(history(chat, 'sheet_current').lastCompletedAiFloor).toBe(30);
    };
    expect((await fill(20, 'beta', [['1', 'early']])).saved).toBe(true);
    check();
    expect((await fill(100, 'beta', [['1', 'merged']])).saved).toBe(true);
    check();
    const data = await cold();
    check();
    expect(data?.sheet_current.name).toBe('renamed');
    expect(data?.sheet_current.content[1]).toEqual(['1', 'keep']);
  });

  it('合并后冷读仍可从隐藏快照恢复行与进度', async () => {
    const { chat, fill, cold } = setup(mode);
    timeline(chat, 'sheet_hide', sheet('gamma', [['1', 'hidden']]), 30);
    expect((await fill(20, 'beta', [['1', 'early']])).saved).toBe(true);
    expect((await fill(100, 'beta', [['1', 'merged']])).saved).toBe(true);
    expect((await cold())?.sheet_gamma).toBeUndefined();
    const reveal = await commitCurrentFloorTemplateChanges_ACU({
      storageMode: mode, isolationKey: '', guideData: { sheet_gamma: sheet('gamma'), sheet_beta: sheet('beta') },
      sheetChanges: [{ kind: 'reveal', sheetKey: 'sheet_gamma', sheetData: sheet('gamma') as any }],
    });
    expect(reveal.saved, reveal.error).toBe(true);
    expect((await cold())?.sheet_gamma.content[1]).toEqual(['1', 'hidden']);
    expect(history(chat, 'sheet_gamma').lastCompletedAiFloor).toBe(30);
  });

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

  it('普通末楼写入仍按共同起点同步，首次附带追平进度不能借用更正例外', async () => {
    const { chat, fill, disk, other } = await setupCandidates();
    expect((await fill(100, 'beta', [['1', 'normal']])).saved).toBe(true);
    expect(readSwipeArchive_ACU(disk(), 100, '')?.entries[0].frames[100]).toEqual(other);
    expect(readSwipeArchive_ACU(disk(), 100, '')?.entries[1].frames[100]).toEqual(chat[100].TavernDB_ACU_IsolatedData['']);
    expect((await fill(100, 'beta', [['1', 'progress']], true)).saved).toBe(true);
    expect(readSwipeArchive_ACU(disk(), 100, '')).toBeNull();
  });

  it.each(['替换存档', '仅改进度'])('旧更正仍在末尾时，%s不能同步候选', async change => {
    const { chat, fill } = await setupCandidates();
    expect((await fill(20, 'beta', [['1', 'early']], true)).saved).toBe(true);
    const afterChat = structuredClone(chat);
    if (change === '替换存档') frame(afterChat).checkpoint.data.sheet_beta.content[1][1] = 'unrelated';
    else frame(afterChat).manualRefillProgress.completedUntilMessageIndex = 40;
    expect(planNativeSwipeStateReconcileForWrite_ACU({
      beforeChat: chat, afterChat, isolationKey: '', targetIndex: 100, policy: 'sync_or_invalidate', source: 'manual_crud',
    })).toMatchObject([{ messageIndex: 100, action: 'invalidated' }]);
  });

  it.each(['非末楼', '宿主仅剩单候选', '归档仅剩单候选'])('%s时，带追平进度的更正仍作废旧归档', async scenario => {
    const { chat, fill, disk, cold } = await setupCandidates();
    if (scenario === '非末楼') chat.push({ is_user: false, mes: '101' });
    if (scenario === '宿主仅剩单候选') Object.assign(chat[100], { swipes: ['A'], swipe_id: 0 });
    if (scenario === '归档仅剩单候选') readSwipeArchive_ACU(chat, 100, '')!.entries.shift();
    expect((await fill(20, 'beta', [['1', 'early']], true)).saved).toBe(true);
    expect(readSwipeArchive_ACU(disk(), 100, '')).toBeNull();
    expect((await cold())?.sheet_beta.content[1]).toEqual(['1', 'early']);
  });

  it.each([false, true])('末楼存档的候选归档在合并后冷启动仍可切回与再切，含追平进度=%s', async catchUp => {
    const { chat, fill, cold, other, scope } = await setupCandidates();
    const base = structuredClone(readSwipeArchive_ACU(chat, 100, '')!.base);
    expect((await fill(20, 'beta', [['1', 'early']], catchUp)).saved).toBe(true);
    expect((await cold())?.sheet_beta.content[1]).toEqual(['1', 'early']);
    expect(readSwipeArchive_ACU(chat, 100, '')?.base).toEqual(base);
    expect(readSwipeArchive_ACU(chat, 100, '')?.entries[1].frames[100]).toEqual(chat[100].TavernDB_ACU_IsolatedData['']);
    expect(readSwipeArchive_ACU(chat, 100, '')?.entries[0].frames[100]).toEqual(other);
    expect((await fill(100, 'beta', [['1', 'merged']], catchUp)).saved).toBe(true);
    expect((await cold())?.sheet_beta.content[1]).toEqual(['1', 'merged']);
    expect(readSwipeArchive_ACU(chat, 100, '')?.base).toEqual(base);
    expect(readSwipeArchive_ACU(chat, 100, '')?.entries[0].frames[100]).toEqual(other);
    expect(readSwipeArchive_ACU(chat, 100, '')?.entries[1].frames[100]).toEqual(chat[100].TavernDB_ACU_IsolatedData['']);
    expect((await fill(100, 'beta', [['2', 'next']])).saved).toBe(true);
    expect((await cold())?.sheet_beta.content[2]).toEqual(['2', 'next']);
    expect(readSwipeArchive_ACU(chat, 100, '')?.entries[0].frames[100]).toEqual(other);
    for (const [slot, value] of [[0, 'B'], [1, 'merged']] as const) {
      Object.assign(chat[100], { mes: chat[100].swipes[slot], swipe_id: slot });
      expect(await restoreNativeSwipeTableCandidate_ACU(scope, 100)).toBe('updated');
      expect((await cold())?.sheet_beta.content[1]).toEqual(['1', value]);
      expect(currentJsonTableData_ACU?.sheet_beta.content[2]).toEqual(slot === 1 ? ['2', 'next'] : undefined);
    }
  });

  it('存档→更正→下一层按顺序生效，进度停在所属楼层而非存档楼层', async () => {
    const { chat, saveChat } = setup(mode);
    frame(chat).logEntries.push({ seq: 1, ownerMessageIndex: 20, targetMessageIndex: 100, aiFloor: 20,
      source: 'manual_fill', filledSheetKeys: ['sheet_beta'], changedSheetKeys: ['sheet_beta'], operations: [upsert('sheet_beta', ['1', 'corrected'])] });
    chat[101].TavernDB_ACU_IsolatedData = slot({ version: 2, logEntries: [{ seq: 1, source: 'manual_crud',
      operations: [upsert('sheet_beta', ['1', 'next'])] }] });
    const read = async (maxMessageIndex: number) => (await loadTableStateFromFramesV2Detailed_ACU(chat, '', {
      maxMessageIndex, updateRuntimeState: false, compatibilityMode: 'disabled',
    }))?.data.sheet_beta.content[1];
    expect(await read(100)).toEqual(['1', 'corrected']);
    expect(await read(101)).toEqual(['1', 'next']);
    expect(collectScheduleSummaryFromFramesV2_ACU(chat, '').sheet_beta.lastFilledAiFloor).toBe(20);
    expect(saveChat).not.toHaveBeenCalled();
  });

  it('100/160 新表逐批写入，抵达存档时一次保存合并所有表的更正，后续正常追加', async () => {
    const { chat, fill, cold, disk, saveChat } = setup(mode);
    const rows = [['1', 'first']];
    expect(await fill(20, 'alpha', rows)).toMatchObject({ saved: true, messageIndex: 100 });
    expect(frame(disk(), 20)).toBeUndefined();
    expect(frame(disk()).logEntries).toMatchObject([{ ownerMessageIndex: 20, aiFloor: 20, targetMessageIndex: 100 }]);
    expect(frame(disk()).checkpoint.data.sheet_alpha).toBeUndefined();
    expect((await cold())?.sheet_alpha.content).toEqual(sheet('alpha', rows).content);
    expect(resolveTableHistoryStateFromChat_ACU(chat, { sheetKey: 'sheet_alpha', isolationKey: '', settings: settings_ACU, isSummaryTable: false }).lastCompletedAiFloor).toBe(20);
    expect(await fill(40, 'beta', [['1', 'slow']])).toMatchObject({ saved: true, messageIndex: 100 });
    rows.push(['2', 'second']);
    expect(await fill(80, 'alpha', rows)).toMatchObject({ saved: true, messageIndex: 100 });
    expect(frame(disk()).logEntries.map((e: any) => e.ownerMessageIndex)).toEqual([20, 40, 80]);
    rows.push(['3', 'root']);
    expect(await fill(100, 'alpha', rows)).toMatchObject({ saved: true });
    expect(saveChat).toHaveBeenCalledTimes(4);
    const root = frame(disk());
    expect(root.logEntries).toEqual([]);
    expect(root.checkpoint.data.sheet_alpha.content).toEqual(sheet('alpha', rows).content);
    expect(root.checkpoint.data.sheet_beta.content).toEqual(sheet('beta', [['1', 'slow']]).content);
    expect(root.checkpoint.scheduleSummary).toMatchObject({ sheet_alpha: { lastFilledAiFloor: 100 }, sheet_beta: { lastFilledAiFloor: 40 } });
    rows.push(['4', 'tail']);
    expect(await fill(160, 'alpha', rows)).toMatchObject({ saved: true, messageIndex: 160 });
    expect(frame(disk(), 160).logEntries[0]).not.toHaveProperty('ownerMessageIndex');
    const data = await cold();
    expect(data?.sheet_alpha.content).toEqual(sheet('alpha', rows).content);
    expect(data?.sheet_beta.content).toEqual(sheet('beta', [['1', 'slow']]).content);
    expect(saveChat).toHaveBeenCalledTimes(5);
  });

  it('按存档列序补写旧表行，保留存档才有的列值', async () => {
    const { chat, fill, cold, disk } = setup(mode);
    Object.assign(frame(chat).checkpoint.data.sheet_beta, {
      content: [['row_id', 'extra', 'value'], ['1', 'keep', 'old']],
      sourceData: { ddl: 'CREATE TABLE beta (row_id INTEGER PRIMARY KEY, extra TEXT, value TEXT);' },
    });
    expect(await fill(20, 'beta', [['1', 'corrected']])).toMatchObject({ saved: true });
    expect(frame(disk()).logEntries[0].operations).toEqual([upsert('sheet_beta', ['1', 'keep', 'corrected'])]);
    expect((await cold())?.sheet_beta.content).toEqual([
      ['row_id', 'extra', 'value'], ['1', 'keep', 'corrected'],
    ]);
  });

  it('合并只吸收一次同楼旧 SQL，抵达存档批次新引入的表也能回放', async () => {
    const { chat, fill, cold, disk } = setup(mode);
    frame(chat).logEntries.push({ seq: 1, source: 'manual_crud', operations: [{
      kind: 'sql_sheet_batch', sheetKey: 'sheet_beta', tableName: 'beta',
      statements: ["UPDATE beta SET value=value || '!' WHERE row_id=1"],
    }] });
    expect((await fill(20, 'beta', [['2', 'kept']])).saved).toBe(true);
    expect((await fill(100, 'alpha', [['1', 'new']])).saved).toBe(true);
    expect(frame(disk()).checkpoint.data.sheet_alpha.content[1]).toEqual(['1', 'new']);
    const data = await cold();
    expect(data?.sheet_alpha.content[1]).toEqual(['1', 'new']);
    expect(data?.sheet_beta.content.slice(1)).toEqual([['1', 'old!'], ['2', 'kept']]);
  });

  it('合并保存失败时保留已提交更正和原存档', async () => {
    const { chat, fill, saveChat, disk } = setup(mode);
    expect((await fill(20, 'beta', [['1', 'kept']])).saved).toBe(true);
    const before = disk();
    saveChat.mockRejectedValueOnce(new Error('save failed'));
    await expect(fill(100, 'beta', [['1', 'lost']])).rejects.toThrow();
    expect(disk()).toEqual(before);
    expect(chat).toEqual(before);
  });
});
