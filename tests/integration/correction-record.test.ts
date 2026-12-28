import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { _set_SillyTavern_API_ACU, SillyTavern_API_ACU } from '../../src/shared/host-api';
import { _set_currentChatFileIdentifier_ACU, currentJsonTableData_ACU, settings_ACU } from '../../src/service/runtime/state-manager';
import { disposeStorageProvider, initStorageProvider } from '../../src/service/table/table-storage-strategy';
import { captureAiMessageSnapshot_ACU } from '../../src/data/gateways/chat-message-snapshot';
import { assertWriteTargetNotBeforeReplayRoot_ACU, persistTableMutationLogV2_ACU } from '../../src/service/table/storage-frame-v2-persist';
import { clearLiveReplayCache_ACU, collectScheduleSummaryFromFramesV2_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';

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
  let disk = JSON.stringify(chat);
  const saveChat = vi.fn(async () => { disk = JSON.stringify(chat); });
  _set_SillyTavern_API_ACU({ chat, chatId, getCurrentChatId: () => chatId, saveChat, chatMetadata: {} } as any);
  async function fill(index: number, key: 'alpha' | 'beta', rows: string[][]) {
    const sheetKey = `sheet_${key}`;
    return persistTableMutationLogV2_ACU({
      source: 'group_fill', targetMessageIndex: index, targetSnapshot: captureAiMessageSnapshot_ACU(chat, index),
      afterData: { ...data, [sheetKey]: sheet(key, rows) } as any, strictSave: true,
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
  return { chat, fill, cold, saveChat, disk: () => JSON.parse(disk) };
}

afterEach(() => {
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  _set_SillyTavern_API_ACU(originalApi);
});

it('普通写入不得早于存档，更正只允许写到存档且所属楼不得晚于它', () => {
  const { chat } = setup('native');
  const allowed = (targetMessageIndex: number, ownerMessageIndex?: number) =>
    assertWriteTargetNotBeforeReplayRoot_ACU({ chat, isolationKey: '', targetMessageIndex, ownerMessageIndex }).allow;
  expect(allowed(99)).toBe(false);
  expect(allowed(100)).toBe(true);
  expect(allowed(101)).toBe(true);
  expect(allowed(99, 20)).toBe(false);
  expect(allowed(100, 20)).toBe(true);
  expect(allowed(100, 101)).toBe(false);
  expect(allowed(101, 20)).toBe(false);
});

describe.each(['native', 'sqlite'] as const)('%s 存档更正', mode => {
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
