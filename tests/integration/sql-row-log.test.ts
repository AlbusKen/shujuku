import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const host = vi.hoisted(() => ({
  chat: [] as any[], metadata: {}, id: '', template: '', disk: '',
  save: vi.fn(async () => { host.disk = JSON.stringify(host.chat); }),
}));
vi.mock('../../src/shared/host-api', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/shared/host-api')>(),
  SillyTavern_API_ACU: {
    get chat() { return host.chat; }, get chatMetadata() { return host.metadata; },
    get chatId() { return host.id; }, getCurrentChatId: () => host.id,
    saveChat: host.save, saveMetadata: vi.fn(),
  },
}));
vi.mock('../../src/data/gateways/chat-gateway', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/data/gateways/chat-gateway')>(),
  saveChatToHost_ACU: host.save, saveChatToHostCoalesced_ACU: host.save, saveChatToHostStrict_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/data/repositories/profile-repo')>(),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/service/worldbook/pipeline', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/service/worldbook/pipeline')>(),
  updateReadableLorebookEntry_ACU: vi.fn(), loadAllChatMessages_ACU: vi.fn(),
}));

import { buildDefaultExportConfig_ACU } from '../../src/service/worldbook/injection-engine-config';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json';
import { settings_ACU, _set_currentChatFileIdentifier_ACU, _set_currentJsonTableData_ACU, currentJsonTableData_ACU } from '../../src/service/runtime/state-manager';
import { applyTemplateScopeForCurrentChat_ACU } from '../../src/service/settings/settings-service';
import { disposeStorageProvider, getActiveStorageProvider, getStorageProvider, initStorageProvider, ensureStorageProviderReady_ACU, reloadStorageProvider, switchStorageMode } from '../../src/service/table/table-storage-strategy';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { captureTableRuntimeRevisionForWriteSet_ACU } from '../../src/service/table/table-write-transaction';
import { applyUnifiedGroupFillResponses_ACU, orchestrateManualUpdate_ACU, processUpdatesBatch_ACU } from '../../src/service/table/update-orchestrator';
import * as state from '../../src/service/runtime/state-manager';
import * as prompt from '../../src/service/ai/prompt-builder';
import { resolveTableHistoryStateFromChat_ACU } from '../../src/service/table/table-history';
import { applyParameterizedSqlMutationToTableDataSnapshot_ACU, applySqlEditsToTableDataSnapshot_ACU, buildSqlRowChanges_ACU } from '../../src/service/table/sql-table-service';
import { createTableCrudApi } from '../../src/presentation/bootstrap/api-groups/table-crud-api';
import { createSqlApi } from '../../src/presentation/bootstrap/api-groups/sql-api';
import { useSqlConsole } from '../../src/presentation-v2/composables/useSqlConsole';
import { flushRuntimeOnlyPendingChanges_ACU } from '../../src/service/table/runtime-only-pending-flush';
import { SillyTavern_API_ACU } from '../../src/shared/host-api';
import { readRuntimeOnlyPendingSheets_ACU } from '../../src/service/table/runtime-only-pending-state';
import { SyncBridge } from '../../src/data/sqlite/sync-bridge';
import { assertCurrentSqlWriteProvider_ACU } from '../../src/service/table/table-update-commit';

function sheet(name: string, rows: string[][], orderNo: number, type = 'TEXT') {
  return {
    uid: `sheet_${name}`, name, orderNo, content: [['row_id', 'value'], ...rows],
    sourceData: { ddl: `CREATE TABLE ${name} (row_id INTEGER PRIMARY KEY, value ${type});` },
    updateConfig: { contextDepth: 5, updateFrequency: 1, batchSize: 1, skipFloors: 0, groupId: -1 }, exportConfig: buildDefaultExportConfig_ACU(name),
  };
}
function data() {
  return {
    mate: { type: 'acu', version: 1 },
    sheet_alpha: sheet('alpha', [['1', 'old']], 0),
    sheet_beta: sheet('beta', [['2', '007'], ['1', '42']], 1, 'INTEGER'),
  };
}
const ctx = { getApi: () => ({ _notifyTableUpdate: vi.fn() }) } as any;
const crud = createTableCrudApi(ctx);
const sql = createSqlApi(ctx);
const target = { tableName: 'alpha', rowIndex: 1, skipNotify: true, skipRefresh: true };
const batch = "UPDATE alpha SET value='first'; UPDATE beta SET value=99 WHERE row_id=1";
const subquery = 'UPDATE alpha SET value=(SELECT value FROM beta WHERE row_id=1)';
const upsert = (value: string, id = '1', sheetKey = 'sheet_alpha') => ({ kind: 'row_upsert', sheetKey, rowId: id, cells: [id, value] });
const entries = (disk: string) => JSON.parse(disk).flatMap((m: any) => m.TavernDB_ACU_IsolatedData?.['']?.storageFrame?.logEntries ?? []);

async function open(storageMode: 'native' | 'sqlite', legacy = false, initial = data(), expectedFirstRow = ['1', legacy ? 'legacy' : 'old']) {
  setActivePinia(createPinia());
  host.id = `row-log-${storageMode}-${crypto.randomUUID()}`;
  host.metadata = {};
  Object.assign(settings_ACU, { storageMode, dataIsolationEnabled: false, dataIsolationCode: '', silentModeEnabled: true });
  _set_currentChatFileIdentifier_ACU(host.id);
  host.template = JSON.stringify(initial);
  _set_TABLE_TEMPLATE_ACU(host.template);
  const logEntries = legacy ? [{ seq: 1, createdAt: 2, source: 'manual_crud', operations: [{
    kind: 'sql_sheet_batch', sheetKey: 'sheet_alpha', tableName: 'alpha', statements: ["UPDATE alpha SET value='legacy'"], reason: 'manual_crud',
  }] }] : [];
  host.chat = [{ is_user: false, mes: 'root', TavernDB_ACU_IsolatedData: { '': {
    _acu_storage_version: 2, storageFrame: { version: 2, checkpoint: { kind: 'full', createdAt: 1, reason: 'init', data: initial }, logEntries },
  } } }, { is_user: false, mes: 'next' }];
  applyTemplateScopeForCurrentChat_ACU();
  await initStorageProvider();
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1]).toEqual(expectedFirstRow);
  host.disk = JSON.stringify(host.chat);
  host.save.mockClear();
}
afterEach(() => { vi.restoreAllMocks(); disposeStorageProvider(); clearLiveReplayCache_ACU(); });

async function expectColdReplay() {
  const display = structuredClone(currentJsonTableData_ACU);
  disposeStorageProvider();
  clearLiveReplayCache_ACU();
  host.chat = JSON.parse(host.disk);
  const replay = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
  for (const key of ['sheet_alpha', 'sheet_beta']) expect(replay?.data?.[key].content, key).toEqual(display?.[key].content);
  return replay!.data;
}

describe.each(['native', 'sqlite'] as const)('%s 行记录落盘与冷回放', mode => {
  it.each([
    ['updateCell', () => crud.updateCell({ ...target, column: 'value', value: 'new' }), upsert('new')],
    ['updateRow', () => crud.updateRow({ ...target, data: { value: 'new' } }), upsert('new')],
    ['insertRow', () => crud.insertRow({ ...target, data: { value: 'new' } }), upsert('new', '2')],
    ['deleteRow', () => crud.deleteRow(target), { kind: 'row_delete', sheetKey: 'sheet_alpha', rowId: '1' }],
  ] as const)('%s', async (_, write, operation) => {
    await open(mode);
    expect(await write()).toBe(_ === 'insertRow' ? 2 : true);
    expect(entries(host.disk).flatMap((e: any) => e.operations)).toEqual([operation]);
    await expectColdReplay();
  });

  it('AI 分组填表', async () => {
    await open(mode);
    const baseSnapshot = structuredClone(currentJsonTableData_ACU)!;
    const tableEditText = mode === 'sqlite' ? "INSERT INTO alpha (value) VALUES ('ai')" : 'insertRow(0, {"0":"ai"})';
    const result = await applyUnifiedGroupFillResponses_ACU([{
      success: true, attempt: 1, tableEditText, aiResponse: `<tableEdit>\n<!--\n${tableEditText}\n-->\n</tableEdit>`,
      job: { groupKey: 'a', groupId: 1, batchNumber: 1, saveTargetIndex: 1, targetSheetKeys: ['sheet_alpha'],
        updateMode: 'auto_standard', messagesForContext: [], baseSnapshot, isImportMode: false },
    }] as any, baseSnapshot, { saveTargetIndex: 1, updateMode: 'auto_standard', isImportMode: false });
    expect(result.success, result.error).toBe(true);
    const ops = entries(host.disk).flatMap((e: any) => e.operations);
    if (mode === 'sqlite') expect(ops).toEqual([upsert('ai', '2')]);
    else expect(ops).toMatchObject([{ kind: 'sheet_replace', sheetKey: 'sheet_alpha', sheet: { content: [['row_id', 'value'], ['1', 'old'], ['2', 'ai']] } }]);
    await expectColdReplay();
  });

  it('旧 SQL 记录后接新行记录', async () => {
    await open(mode, true);
    const old = entries(host.disk);
    expect(await crud.updateCell({ ...target, column: 'value', value: 'new' })).toBe(true);
    expect(entries(host.disk).slice(0, 1)).toEqual(old);
    expect(entries(host.disk)[1].operations).toEqual([upsert('new')]);
    await expectColdReplay();
  });
});

// 外部 SQL 只由 SQLite 执行；同一份落盘结果必须能由两种存储模式独立冷读。
describe.each(['native', 'sqlite'] as const)('%s 冷读：SQL 写入的显示顺序与聊天归属', readMode => {
  it('AI 纪要自动编号后向重排列的旁表追加，cells 仍按显示表头落盘', async () => {
    const initial = data();
    initial.sheet_alpha.content = [['row_id', '数量', '名称'], ['1', '23', '饼干']];
    initial.sheet_alpha.sourceData.ddl = `CREATE TABLE alpha (
      row_id INTEGER PRIMARY KEY, -- 行号
      name TEXT, -- 名称
      qty TEXT -- 数量
    );`;
    initial.sheet_beta = sheet('纪要表', [], 1);
    initial.sheet_beta.uid = 'sheet_beta';
    initial.sheet_beta.content = [['row_id', '编码索引', '概览']];
    initial.sheet_beta.sourceData.ddl = `CREATE TABLE chronicle ( -- 纪要表
      row_id INTEGER PRIMARY KEY, -- 行号
      code_index TEXT, -- 编码索引
      summary TEXT NOT NULL -- 概览
    );`;
    await open('sqlite', false, initial, ['1', '23', '饼干']);
    const provider = await ensureStorageProviderReady_ACU();
    const sync = vi.spyOn(provider, 'syncSheetRowsFromData_ACU');
    const baseSnapshot = structuredClone(currentJsonTableData_ACU)!;
    const tableEditText = "INSERT INTO chronicle(summary) VALUES ('第一回初遇')";
    const ai = await applyUnifiedGroupFillResponses_ACU([{
      success: true, attempt: 1, tableEditText, aiResponse: `<tableEdit>${tableEditText}</tableEdit>`,
      job: { groupKey: 'a', groupId: 1, batchNumber: 1, saveTargetIndex: 1, targetSheetKeys: ['sheet_beta'],
        updateMode: 'auto_standard', messagesForContext: [], baseSnapshot, isImportMode: false },
    }] as any, baseSnapshot, { saveTargetIndex: 1, updateMode: 'auto_standard', isImportMode: false });
    expect(ai.success, ai.error).toBe(true);
    expect(sync).toHaveBeenCalled();
    sync.mockRestore();
    const written = await sql.executeSqlBatch({ sql: "INSERT INTO alpha VALUES(2,'花','5')", skipNotify: true });
    expect(written.success, written.errors.join()).toBe(true);
    const op = entries(host.disk).at(-1).operations;
    Object.assign(settings_ACU, { storageMode: readMode });
    const cold = await expectColdReplay();
    expect(cold.sheet_alpha.content).toEqual([['row_id', '数量', '名称'], ['1', '23', '饼干'], ['2', '5', '花']]);
    expect(op).toEqual([{ kind: 'row_upsert', sheetKey: 'sheet_alpha', rowId: '2', cells: ['2', '5', '花'] }]);
  });

  it('同步指定表的行后，旁表保留存档行序和整数表示', async () => {
    await open('sqlite');
    const provider = await ensureStorageProviderReady_ACU();
    const display = structuredClone(currentJsonTableData_ACU)!;
    provider.syncSheetRowsFromData_ACU!(display, ['sheet_alpha']);
    const written = await sql.executeSqlMutation({ sql: 'UPDATE beta SET value=99 WHERE row_id=1', skipNotify: true });
    expect(written.errors).toEqual([]);
    Object.assign(settings_ACU, { storageMode: readMode });
    const cold = await expectColdReplay();
    expect(cold.sheet_beta.content).toEqual([['row_id', 'value'], ['2', '007'], ['1', '99']]);
    expect(entries(host.disk).flatMap((entry: any) => entry.operations)).toEqual([upsert('99', '1', 'sheet_beta')]);
  });

  it.each([false, true])('切聊后 provider 未重载（CHAT_CHANGED 已通知=%s），拒绝用旧引擎写入', async notified => {
    await open('sqlite');
    expect((await ensureStorageProviderReady_ACU()).isReady()).toBe(true);
    const next = data();
    next.sheet_alpha.content[1][1] = 'newchat';
    host.id = crypto.randomUUID();
    host.chat = JSON.parse(host.disk);
    host.chat[0].TavernDB_ACU_IsolatedData[''].storageFrame.checkpoint.data = next;
    host.disk = JSON.stringify(host.chat);
    if (notified) {
      _set_currentChatFileIdentifier_ACU(host.id);
      _set_currentJsonTableData_ACU(structuredClone(next));
    }
    const write = { sql: "UPDATE alpha SET value=value || '-edit'", skipNotify: true };
    const single = await sql.executeSqlMutation(write);
    const multiple = await sql.executeSqlBatch(write);
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    Object.assign(settings_ACU, { storageMode: readMode });
    host.chat = JSON.parse(host.disk);
    _set_currentChatFileIdentifier_ACU(host.id);
    const cold = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(cold?.data?.sheet_alpha.content[1]).toEqual(['1', 'newchat']);
    expect(single.errors.join()).toContain('聊天');
    expect(multiple.errors.join()).toContain('聊天');
    expect(entries(host.disk)).toEqual([]);
    expect(host.save).not.toHaveBeenCalled();
  });
});

it('executeSqlBatch 两表只保存一次', async () => {
  await open('sqlite');
  expect(await sql.executeSqlBatch({ sql: batch, skipNotify: true })).toMatchObject({ success: true, appliedEdits: 2 });
  expect(host.save).toHaveBeenCalledTimes(1);
  expect(entries(host.disk)).toHaveLength(1);
  expect(entries(host.disk)[0].operations).toEqual([upsert('first'), upsert('99', '1', 'sheet_beta')]);
  await expectColdReplay();
});
it('executeSqlBatch 宿主保存失败两表均不落盘', async () => {
  await open('sqlite');
  const before = host.disk;
  host.save.mockRejectedValueOnce(new Error('disk full'));
  expect(await sql.executeSqlBatch({ sql: batch, skipNotify: true })).toMatchObject({ success: false });
  expect(host.disk).toBe(before);
  expect(entries(JSON.stringify(host.chat))).toEqual([]);
});
it('executeSqlMutation 子查询只记计算后的值，不改读表格式和顺序', async () => {
  await open('sqlite');
  expect(await sql.executeSqlMutation({ sql: subquery, skipNotify: true })).toMatchObject({ changes: 1, errors: [] });
  expect(entries(host.disk)[0].operations).toEqual([upsert('42')]);
  const cold = await expectColdReplay();
  expect(cold.sheet_beta.content).toEqual(data().sheet_beta.content);
});
it('SQL 控制台', async () => {
  await open('sqlite');
  const console = useSqlConsole();
  console.sqlText.value = "UPDATE alpha SET value='console'";
  await console.executeCurrent();
  expect(console.result.value).toMatchObject({ kind: 'mutation', changes: 1 });
  expect(entries(host.disk)[0].operations).toEqual([upsert('console')]);
  await expectColdReplay();
});
it('零行和同值 SQL 不追加记录', async () => {
  await open('sqlite');
  const revision = () => captureTableRuntimeRevisionForWriteSet_ACU([{ kind: 'all' }]);
  const before = revision();
  expect(await sql.executeSqlMutation({ sql: 'DELETE FROM alpha WHERE row_id=?', params: [99], skipNotify: true })).toMatchObject({ changes: 0, errors: [], saved: true, messageIndex: undefined });
  expect(await sql.executeSqlBatch({ sql: 'UPDATE beta SET value=value', skipNotify: true })).toMatchObject({ success: true, appliedEdits: 1, modifiedKeys: [], saved: true, messageIndex: undefined });
  expect(revision()).toBe(before);
  expect(host.save).not.toHaveBeenCalled();
  expect(entries(host.disk)).toEqual([]);
  await expectColdReplay();
});
it('快照批量、参数化执行仅记录有实际变化的表', async () => {
  const input = data() as any;
  const first = await applySqlEditsToTableDataSnapshot_ACU(`${subquery}; UPDATE beta SET value=value`, input);
  expect(first.modifiedKeys).toEqual(['sheet_alpha']);
  expect(first.operations).toEqual([upsert('42')]);
  expect(first.workingData?.sheet_beta.content).toEqual(input.sheet_beta.content);
  const next = await applyParameterizedSqlMutationToTableDataSnapshot_ACU('DELETE FROM alpha WHERE row_id=?', [1], input);
  expect(next.operations).toEqual([{ kind: 'row_delete', sheetKey: 'sheet_alpha', rowId: '1' }]);
  expect(next.workingData?.sheet_beta.content).toEqual(input.sheet_beta.content);
});

function withCascade() {
  const input = data();
  input.sheet_beta = sheet('beta', [['1', '1']], 1, 'INTEGER REFERENCES alpha(row_id) ON DELETE CASCADE');
  return input;
}

it('外部 DELETE 同时记录外键级联删除的两张表', async () => {
  await open('sqlite', false, withCascade());
  const result = await sql.executeSqlMutation({ sql: 'DELETE FROM alpha WHERE row_id=1', skipNotify: true });
  expect(result.errors).toEqual([]);
  expect(entries(host.disk)[0].operations).toEqual([
    { kind: 'row_delete', sheetKey: 'sheet_alpha', rowId: '1' },
    { kind: 'row_delete', sheetKey: 'sheet_beta', rowId: '1' },
  ]);
  await expectColdReplay();
});

it.each(['DELETE FROM alpha WHERE row_id=1', 'DELETE FROM unknown_table WHERE row_id=1'])('AI 不允许直接或级联越权：%s', async tableEditText => {
  await open('sqlite', false, withCascade());
  const baseSnapshot = structuredClone(currentJsonTableData_ACU)!;
  const result = await applyUnifiedGroupFillResponses_ACU([{
    success: true, attempt: 1, tableEditText, aiResponse: `<tableEdit>${tableEditText}</tableEdit>`,
    job: { groupKey: 'a', groupId: 1, batchNumber: 1, saveTargetIndex: 1, targetSheetKeys: ['sheet_alpha'],
      updateMode: 'auto_standard', messagesForContext: [], baseSnapshot, isImportMode: false },
  }] as any, baseSnapshot, { saveTargetIndex: 1, updateMode: 'auto_standard', isImportMode: false,
    templateScope: { sheetKeys: new Set(['sheet_alpha']), sheets: { sheet_alpha: baseSnapshot.sheet_alpha } },
  });
  expect(result.success).toBe(false);
  expect(result.errorCategory).toBe('model');
  expect(result.error).toContain(tableEditText.includes('unknown_table') ? '无法识别的目标表「unknown_table」' : 'sheet_beta');
  expect(entries(host.disk)).toEqual([]);
  const runtime = (await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!();
  expect(runtime.sheet_alpha.content[1]).toEqual(['1', 'old']);
  expect(runtime.sheet_beta.content[1]).toEqual(['1', '1']);
});

it.each(['executeSqlMutation', 'executeSqlBatch'] as const)('%s 执行时崩溃重试不复用旧引擎的前像', async method => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  const engine = (provider as any).engine;
  engine.run("UPDATE beta SET value=55 WHERE row_id=1");
  const crash = () => { throw new WebAssembly.RuntimeError('memory access out of bounds'); };
  vi.spyOn(engine, 'runBatchWithFinalize').mockImplementationOnce(crash);
  vi.spyOn(engine, method === 'executeSqlMutation' ? 'run' : 'runBatch').mockImplementationOnce(crash);
  const result = await sql[method]({ sql: subquery, skipNotify: true });
  expect(result.errors).toEqual([]);
  expect((provider as any).engine).not.toBe(engine);
  expect(entries(host.disk)[0].operations).toEqual([upsert('42')]);
  await expectColdReplay();
});

it.each([
  ['DROP TABLE beta', ['sheet_alpha']],
  ['CREATE TABLE gamma(row_id INTEGER PRIMARY KEY, value TEXT)', ['sheet_alpha', 'sheet_beta', 'sheet_gamma']],
] as const)('外部 SQL 表集合变化仅记 data_replace：%s', async (statement, keys) => {
  await open('sqlite');
  const result = await sql.executeSqlBatch({ sql: statement, skipNotify: true });
  expect(result.errors).toEqual([]);
  const display = structuredClone(currentJsonTableData_ACU)!;
  expect(Object.keys(display).filter(key => key.startsWith('sheet_')).sort()).toEqual(keys);
  expect(entries(host.disk).flatMap((e: any) => e.operations)).toEqual([{ kind: 'data_replace', data: display, reason: 'manual_crud' }]);
  disposeStorageProvider();
  for (const storageMode of ['native', 'sqlite']) {
    Object.assign(settings_ACU, { storageMode });
    clearLiveReplayCache_ACU();
    host.chat = JSON.parse(host.disk);
    const replay = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    expect(replay?.data).toEqual(display);
  }
});

it('CREATE 后可继续写入新表，冷启动仍一致', async () => {
  await open('sqlite');
  const created = await sql.executeSqlMutation({ sql: 'CREATE TABLE gamma(row_id INTEGER PRIMARY KEY, value TEXT)', skipNotify: true });
  expect(created.errors).toEqual([]);
  const written = await sql.executeSqlMutation({ sql: "INSERT INTO gamma VALUES(1,'continued')", skipNotify: true });
  expect(written.errors).toEqual([]);
  expect(entries(host.disk)[1].operations).toEqual([upsert('continued', '1', 'sheet_gamma')]);
  const cold = await expectColdReplay();
  expect(cold.sheet_gamma.content).toEqual([['row_id', 'value'], ['1', 'continued']]);
});

it('严格导出前像发生 WASM 崩溃，恢复后重取前像，只有一条净变更', async () => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  const spy = vi.spyOn(provider, 'getCurrentDataStrict_ACU').mockImplementationOnce(() => {
    throw new WebAssembly.RuntimeError('memory access out of bounds');
  });
  try {
    const result = await sql.executeSqlMutation({ sql: "UPDATE alpha SET value='recovered'", skipNotify: true });
    expect(result.errors).toEqual([]);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(entries(host.disk)[0].operations).toEqual([upsert('recovered')]);
    await expectColdReplay();
  } finally { spy.mockRestore(); }
});

it('没有严格导出能力时拒绝写入，不用 canonical 视图冒充 SQL 前像', async () => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  const spy = vi.spyOn(provider, 'getCurrentDataStrict_ACU').mockReturnValueOnce(undefined as any);
  try {
    const result = await sql.executeSqlMutation({ sql: "UPDATE alpha SET value='wrong'", skipNotify: true });
    expect(result.errors.join()).toMatch(/导出|export/);
    expect(entries(host.disk)).toEqual([]);
    expect(provider.getCurrentDataStrict_ACU!().sheet_alpha.content[1]).toEqual(['1', 'old']);
  } finally { spy.mockRestore(); }
});

it('全表差分开销：20 表、每表 500 行，只修改 1 行', () => {
  const input: any = { mate: { type: 'acu', version: 1 } };
  for (let i = 0; i < 20; i++) input[`sheet_${i}`] = sheet(`table_${i}`, Array.from({ length: 500 }, (_, j) => [String(j+1), `物品${j}`]), i);
  const after = structuredClone(input);
  after.sheet_0.content[1][1] = 'changed';
  const start = performance.now();
  for (let i = 0; i < 10; i++) {
    expect(buildSqlRowChanges_ACU(input, input, after).operations).toEqual([upsert('changed', '1', 'sheet_0')]);
  }
  console.info(`20×500 行全表差分平均 ${(performance.now() - start) / 10} ms`);
});

const create = (name: string) => `CREATE TABLE ${name}(row_id INTEGER PRIMARY KEY, value TEXT)`;
const execute = (text: string) => sql.executeSqlBatch({ sql: text, skipNotify: true });
const pending = "UPDATE alpha SET value='pending'; ";

async function checkColdDdl() {
  const display = structuredClone(currentJsonTableData_ACU)!;
  for (const storageMode of ['native', 'sqlite']) {
    disposeStorageProvider();
    clearLiveReplayCache_ACU();
    host.chat = JSON.parse(host.disk);
    Object.assign(settings_ACU, { storageMode });
    const replay = await loadTableStateFromFramesV2Detailed_ACU(host.chat, '', { updateRuntimeState: false, compatibilityMode: 'disabled' });
    // 初始化会补齐 mate 中的全局注入配置；逐张比较完整表对象（包括元数据）。
    const sheets = (value: object) => Object.fromEntries(Object.entries(value).filter(([key]) => key.startsWith('sheet_')));
    expect(sheets(replay!.data), storageMode).toEqual(sheets(display));
  }
  const loaded = await initStorageProvider();
  expect(loaded.degraded, loaded.error).toBeFalsy();
  expect((await ensureStorageProviderReady_ACU()).mode).toBe('sqlite');
}

it.each([
  ['sheet_alpha', "INSERT INTO sheet_alpha VALUES (2,'belongs-to-new')"],
  ['sheet_alpha', "INSERT OR REPLACE INTO sheet_alpha VALUES (1,'wrong-table')"],
  ['old_alias', "REPLACE INTO old_alias VALUES (1,'wrong-table')"],
  ['alpha', "INSERT INTO alpha VALUES (2,'wrong-table')"],
  ['al_pha', "INSERT INTO al_pha VALUES (2,'wrong-table')"],
])('CREATE 冲突 %s：%s', async (name, insert) => {
  const initial = data();
  Object.assign(initial.sheet_alpha.sourceData, { tableAliases: ['old_alias'] });
  await open('sqlite', false, initial);
  const result = await execute(pending + create(name) + '; ' + insert);
  expect(result.success).toBe(false);
  expect(result.errors.join()).toContain(name);
  expect(host.save).not.toHaveBeenCalled();
  expect(currentJsonTableData_ACU?.sheet_alpha.content).toEqual(initial.sheet_alpha.content);
  await checkColdDdl();
});

it.each(['no_id', 'no_id_row', 'hydrate'])('CREATE rollback %s 保留之前未保存的写入', async name => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  const prev = await sql.executeSqlMutation({ sql: "UPDATE alpha SET value='unsaved'", skipNotify: true, skipChatSave: true });
  expect(prev.errors).toEqual([]);
  const before = structuredClone(currentJsonTableData_ACU);
  const ddl = name === 'hydrate' ? create('gamma') : `CREATE TABLE ${name}(value TEXT)`
    + (name === 'no_id_row' ? "; INSERT INTO no_id_row VALUES('abc')" : '');
  const spy = vi.spyOn(SyncBridge.prototype, 'loadFromTableData');
  if (name === 'hydrate') spy.mockImplementationOnce(() => { throw new Error('N1V hydrate failure'); });
  try {
    const result = await sql.executeSqlBatch({ sql: pending + ddl, skipNotify: true, skipChatSave: true });
    expect(result.success).toBe(false);
    if (name === 'hydrate') expect(result.errors.join()).toContain('N1V hydrate failure');
  } finally { spy.mockRestore(); }
  expect(host.save).not.toHaveBeenCalled();
  expect(currentJsonTableData_ACU).toEqual(before);
  expect(await ensureStorageProviderReady_ACU()).toBe(provider);
  expect(provider.getCurrentDataStrict_ACU!().sheet_alpha.content[1]).toEqual(['1', 'unsaved']);
});

it.each(['CREATE', 'ALTER'])('%s 保留显示列序、行序、格式和新列 DDL', async kind => {
  const initial = data();
  initial.sheet_alpha.content = [['row_id', '数量', '名称'], ['1', '23', '饼干']];
  initial.sheet_alpha.sourceData.ddl = 'CREATE TABLE alpha (\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT, -- 名称\n  qty TEXT -- 数量\n);';
  await open('sqlite', false, initial, ['1', '23', '饼干']);
  const before = structuredClone(currentJsonTableData_ACU)!;
  const result = await execute(kind === 'CREATE' ? create('gamma') + "; INSERT INTO gamma VALUES(1,'ok')"
    : "ALTER TABLE alpha ADD COLUMN extra TEXT; UPDATE alpha SET extra='value-in-extra'");
  expect(result.errors).toEqual([]);
  expect(currentJsonTableData_ACU?.sheet_beta).toEqual(before.sheet_beta);
  if (kind === 'CREATE') {
    expect(currentJsonTableData_ACU?.sheet_alpha).toEqual(before.sheet_alpha);
    expect(currentJsonTableData_ACU?.sheet_gamma.content[1]).toEqual(['1', 'ok']);
    expect(result.modifiedKeys).toEqual(['sheet_gamma']);
  } else {
    expect(currentJsonTableData_ACU?.sheet_alpha.content).toEqual([['row_id', '数量', '名称', 'extra'], ['1', '23', '饼干', 'value-in-extra']]);
    expect(entries(host.disk)[0].operations[0].sheet.sourceData.ddl).toContain('extra');
  }
  await checkColdDdl();
  if (kind === 'ALTER') expect(sql.executeSqlQuery('SELECT * FROM alpha')?.rows[0]?.extra).toBe('value-in-extra');
});

it('DROP 模板表后继续写入，冷读表集合一致', async () => {
  await open('sqlite');
  expect((await execute('DROP TABLE beta')).errors).toEqual([]);
  const next = await sql.executeSqlMutation({ sql: "UPDATE alpha SET value='next'", skipNotify: true });
  expect(next.errors).toEqual([]);
  expect(currentJsonTableData_ACU?.sheet_beta).toBeUndefined();
  await checkColdDdl();
});

it.each([
  'CREATE UNIQUE INDEX unique_alpha ON alpha(value)',
  'CREATE VIEW alpha_view AS SELECT * FROM alpha',
  'CREATE TRIGGER t AFTER UPDATE ON alpha BEGIN DELETE FROM beta; END',
])('快照无法保存的结构整批拒绝：%s', async ddl => {
  await open('sqlite');
  const result = await execute(pending + ddl);
  expect(result.success).toBe(false);
  expect(result.errors.join()).toMatch(/保存/);
  expect(host.save).not.toHaveBeenCalled();
  expect((await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!().sheet_alpha.content[1]).toEqual(['1', 'old']);
  await checkColdDdl();
});

it('500 层聊天写入作用域校验只访问首层', async () => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  host.chat.length = 500;
  let reads = 0;
  for (let i = 1; i < 500; i++) Object.defineProperty(host.chat, i, { get() { reads++; return {}; } });
  const count = 10000;
  const start = performance.now();
  for (let i = 0; i < count; i++) assertCurrentSqlWriteProvider_ACU(provider);
  console.info(`500 层作用域校验均耗时 ${(performance.now() - start) / count} ms`);
  expect(reads).toBe(0);
});

it('控制台 ALTER ADD 后写新列，SQLite 真正重启可查询', async () => {
  await open('sqlite');
  const ui = useSqlConsole();
  ui.sqlText.value = 'ALTER TABLE alpha ADD COLUMN extra TEXT';
  await ui.executeCurrent();
  expect(ui.result.value.kind).toBe('mutation');
  expect((await execute("UPDATE alpha SET extra='written'")).errors).toEqual([]);
  await checkColdDdl();
  expect(sql.executeSqlQuery('SELECT extra FROM alpha')?.rows[0]?.extra).toBe('written');
});

it('控制台拒绝全角分号后的独立索引，回滚前面的 UPDATE', async () => {
  await open('sqlite');
  const ui = useSqlConsole();
  ui.sqlText.value = "UPDATE alpha SET value='bad'； CREATE INDEX i ON alpha(value)";
  await ui.executeCurrent();
  expect(ui.result.value).toMatchObject({ kind: 'error', error: expect.stringMatching(/保存/) });
  expect(host.save).not.toHaveBeenCalled();
  await checkColdDdl();
});

it('DROP 之后显式 CREATE 同名表并插入，不能先补旧模板', async () => {
  await open('sqlite');
  expect((await execute('DROP TABLE beta')).errors).toEqual([]);
  expect((await execute(create('beta') + "; INSERT INTO beta VALUES (1,'fresh')")).errors).toEqual([]);
  await checkColdDdl();
  expect(sql.executeSqlQuery('SELECT value FROM beta')?.rows[0]?.value).toBe('fresh');
});

it('同批别名冲突必须发生在第一条 SQL 执行前', async () => {
  await open('sqlite');
  const result = await execute("UPDATE missing SET value='bad'; CREATE TABLE main.sheet_alpha(row_id INTEGER PRIMARY KEY, value TEXT)");
  expect(result.errors.join()).toContain('sheet_alpha');
  expect(host.save).not.toHaveBeenCalled();
});

it('独立 CREATE TABLE IF NOT EXISTS 物理表已存在时仍为空操作', async () => {
  await open('sqlite');
  expect(await execute('CREATE TABLE IF NOT EXISTS alpha(row_id INTEGER PRIMARY KEY, other TEXT)')).toMatchObject({ success: true, modifiedKeys: [] });
  expect(host.save).not.toHaveBeenCalled();
});

const mixedDdl = `${create('gamma')}; INSERT INTO gamma VALUES(1,'add'); ALTER TABLE alpha ADD COLUMN extra TEXT; UPDATE alpha SET extra='hello'; DROP TABLE beta`;

async function writeSql(path: string, text: string) {
  if (path === 'batch') return (await execute(text)).errors;
  if (path === 'mutation') return (await sql.executeSqlMutation({ sql: text, skipNotify: true })).errors;
  const ui = useSqlConsole();
  ui.sqlText.value = text;
  await ui.executeCurrent();
  return ui.result.value.kind === 'mutation' ? [] : [ui.result.value.error];
}

describe.each(['batch', 'mutation', 'console'])('外部 SQL 事务与词法 %s', path => {
  it('真实网关拒绝保存后恢复原库，下次 CREATE 不带入失败的变更', async () => {
    await open('sqlite');
    const gateway = await vi.importActual<typeof import('../../src/data/gateways/chat-gateway')>('../../src/data/gateways/chat-gateway');
    const baseline = structuredClone(currentJsonTableData_ACU);
    host.save.mockImplementationOnce(() => gateway.saveChatToHostCoalesced_ACU()).mockRejectedValueOnce(new Error('actual host rejected'));
    expect((await writeSql(path, mixedDdl)).join()).toContain('actual host rejected');
    expect(entries(host.disk)).toEqual([]);
    expect(entries(JSON.stringify(host.chat))).toEqual([]);
    expect(currentJsonTableData_ACU).toEqual(baseline);
    const active = (await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!();
    expect(active.sheet_gamma).toBeUndefined();
    expect(active.sheet_beta).toBeDefined();
    expect((await execute(create('delta'))).errors).toEqual([]);
    expect(currentJsonTableData_ACU?.sheet_gamma).toBeUndefined();
    expect(currentJsonTableData_ACU?.sheet_beta).toEqual(baseline!.sheet_beta);
    await checkColdDdl();
  });

  it.each([
    ["UPDATE alpha SET value='one' -- note; DROP TABLE beta", 'one'],
    ["UPDATE alpha SET value='one'; -- note; UPDATE beta SET value=99", 'one'],
    ["UPDATE alpha SET value='one' －－ note; DROP TABLE beta", 'one'],
    ["UPDATE alpha SET value='one' -- note; CREATE TABLE gamma(row_id INTEGER PRIMARY KEY, value TEXT)", 'one'],
    ["UPDATE alpha SET /* reader's note; DELETE FROM beta */ value='甲；（乙）'", '甲；（乙）'],
    ["UPDATE alpha SET value='模型<!--（隐）-->；原文'';--'", "模型<!--（隐）-->；原文';--"],
  ])('只执行注释以外的 SQL，字面量不改写：%s', async (text, value) => {
    await open('sqlite');
    expect(await writeSql(path, text)).toEqual([]);
    expect(currentJsonTableData_ACU?.sheet_alpha.content[1]).toEqual(['1', value]);
    expect(currentJsonTableData_ACU?.sheet_gamma).toBeUndefined();
    expect(currentJsonTableData_ACU?.sheet_beta?.content).toEqual(data().sheet_beta.content);
    await checkColdDdl();
  });

  it.each([false, true])('中文物理列提交前验证，空表=%s', async empty => {
    const d = data();
    if (empty) d.sheet_beta = sheet('beta', [], 1);
    await open('sqlite', false, d);
    const result = await writeSql(path, 'ALTER TABLE beta ADD COLUMN 备注 TEXT');
    expect(result.join()).toMatch(/备注.*重建/);
    expect(host.save).not.toHaveBeenCalled();
    await checkColdDdl();
  });

  it('临时库的表不进入快照，整批拒绝', async () => {
    await open('sqlite');
    const errors = await writeSql(path, pending + create('temp.gamma'));
    expect(errors.join()).toContain('保存');
    expect(currentJsonTableData_ACU?.sheet_alpha.content[1]).toEqual(['1', 'old']);
    await checkColdDdl();
  });

  it('合法表名 vacuumlog 不被内部表前缀过滤', async () => {
    await open('sqlite');
    expect(await writeSql(path, pending + create('vacuumlog') + "; INSERT INTO vacuumlog VALUES(1,'dust')")).toEqual([]);
    expect(currentJsonTableData_ACU?.sheet_vacuumlog?.content[1]).toEqual(['1', 'dust']);
    await checkColdDdl();
    expect(sql.executeSqlQuery('SELECT * FROM vacuumlog')?.rows[0]?.value).toBe('dust');
  });
});

it.each([mixedDdl, 'DROP TABLE beta', create('gamma'), pending + create('gamma'), 'ALTER TABLE alpha ADD COLUMN extra TEXT'])('skipChatSave 结构写回保留最终表集合和原格式：%s', async text => {
  await open('sqlite');
  const before = structuredClone(currentJsonTableData_ACU)!;
  const result = await sql.executeSqlBatch({ sql: text, skipNotify: true, skipChatSave: true });
  expect(result.errors).toEqual([]);
  expect(host.save).not.toHaveBeenCalled();
  const post = structuredClone(currentJsonTableData_ACU)!;
  (await ensureStorageProviderReady_ACU()).getCurrentData();
  expect(await writeSql('mutation', "UPDATE alpha SET value='normal'")).toEqual([]);
  expect(currentJsonTableData_ACU?.sheet_gamma).toEqual(post.sheet_gamma);
  expect(currentJsonTableData_ACU?.sheet_beta).toEqual(post.sheet_beta && before.sheet_beta);
  expect(entries(host.disk)[0].operations[0].kind).toBe(text.startsWith('ALTER') ? 'sheet_replace' : 'data_replace');
  await checkColdDdl();
});

it('未保存成功的 DML 不随下次 CREATE 写入，早先成功的 skipChatSave 仍在', async () => {
  await open('sqlite');
  expect((await sql.executeSqlMutation({ sql: "UPDATE alpha SET value='unsaved'", skipChatSave: true, skipNotify: true })).errors).toEqual([]);
  host.save.mockRejectedValueOnce(new Error('pending flush rejected')).mockRejectedValueOnce(new Error('write rejected'));
  expect((await execute("UPDATE alpha SET value='failed'")).success).toBe(false);
  const live = (await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!();
  expect(live.sheet_alpha.content[1]).toEqual(['1', 'unsaved']);
  expect((await execute(create('delta'))).errors).toEqual([]);
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1]).toEqual(['1', 'unsaved']);
  await checkColdDdl();
});

it('快照与参数化入口共用分句，保留字面量和包装内的注释边界', async () => {
  const value = '甲<!--（乙）-->；';
  const text = `<!-- UPDATE alpha SET /* reader's */ value='${value}' -- note; DELETE FROM beta\n-->`;
  const snapshot = await applySqlEditsToTableDataSnapshot_ACU(text, data() as any);
  expect(snapshot.operations).toEqual([upsert(value)]);
  const parameterized = await applyParameterizedSqlMutationToTableDataSnapshot_ACU(text, [], data() as any);
  expect(parameterized.operations).toEqual(snapshot.operations);
});

// N1V3：使用真实 SQLite、保存入口和冷回放，只在宿主/恢复边界注入错误。
const rejectedUpdate = "UPDATE alpha SET value='rejected'";
const rejectedBeta = 'UPDATE beta SET value=99 WHERE row_id=1';
const skipAlpha = () => sql.executeSqlBatch({ sql: pending, skipNotify: true, skipChatSave: true });
const pendingSheets = () => readRuntimeOnlyPendingSheets_ACU({ chatKey: host.id, isolationKey: '' });

function fillSql(tableEditText: string, targetSheetKeys: string[], signal?: AbortSignal) {
  const baseSnapshot = structuredClone(currentJsonTableData_ACU)!;
  return applyUnifiedGroupFillResponses_ACU([{
    success: true, attempt: 1, tableEditText, aiResponse: `<tableEdit>${tableEditText}</tableEdit>`,
    job: { groupKey: 'a', groupId: 1, batchNumber: 1, saveTargetIndex: 1, targetSheetKeys,
      updateMode: 'auto_standard', messagesForContext: [], baseSnapshot, isImportMode: false },
  }] as any, baseSnapshot, { saveTargetIndex: 1, updateMode: 'auto_standard', isImportMode: false, signal });
}

it.each(['＊／', '*／', '＊/', 'plain'])('R3 SQLite block control %s', async marker => {
  await open('sqlite');
  const engine = (await ensureStorageProviderReady_ACU() as any).engine;
  const text = `UPDATE alpha SET value='safe' /* note ${marker} ; DROP TABLE beta; -- */`;
  engine.run('BEGIN');
  let reference: string[];
  try {
    engine.run(text);
    reference = engine.getTableNames();
    expect(reference).toContain('beta');
    expect(engine.query('SELECT value FROM alpha').values).toEqual([['safe']]);
  } finally { engine.run('ROLLBACK'); }
  expect((await execute(text)).errors).toEqual([]);
  expect((await ensureStorageProviderReady_ACU() as any).engine.getTableNames()).toEqual(reference);
  const replay = await expectColdReplay();
  expect(replay.sheet_alpha.content[1][1]).toBe('safe');
  expect(replay.sheet_beta.content).toEqual(data().sheet_beta.content);
});

it.each(['batch', 'mutation', 'console'])('R3 fullwidth in ASCII comment %s', async path => {
  await open('sqlite');
  expect(await writeSql(path, "UPDATE alpha SET value='safe' /* 注释内 ＊／ ; DROP TABLE beta; -- */")).toEqual([]);
  expect((await ensureStorageProviderReady_ACU() as any).engine.getTableNames()).toContain('beta');
  expect((await expectColdReplay()).sheet_beta.content).toEqual(data().sheet_beta.content);
});

it('R3 全角块注释两端统一为 ASCII，后续语句正常执行', async () => {
  await open('sqlite');
  expect((await execute("UPDATE alpha SET value='a' ／＊ ; DROP TABLE beta; ＊／; UPDATE alpha SET value='b'")).errors).toEqual([]);
  const replay = await expectColdReplay();
  expect(replay.sheet_alpha.content[1][1]).toBe('b');
  expect(replay.sheet_beta.content).toEqual(data().sheet_beta.content);
});

async function expectCleanNextReplace() {
  const physical = (await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!();
  expect.soft(physical.sheet_alpha.content[1][1]).toBe('old');
  expect.soft(physical.sheet_beta).toBeDefined();
  expect((await execute(create('delta'))).errors).toEqual([]);
  expect(currentJsonTableData_ACU?.sheet_delta).toBeDefined();
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1][1]).toBe('old');
  expect(currentJsonTableData_ACU?.sheet_beta?.content).toEqual(data().sheet_beta.content);
  await checkColdDdl();
}

describe.each(['DROP TABLE beta', rejectedUpdate])('R3 保存失败 %s', text => {
  it.each(['false', 'throw', 'bridge'])('restore %s', async mode => {
    await open('sqlite');
    const provider = await ensureStorageProviderReady_ACU();
    const restore = vi.spyOn(provider, 'replaceAllData');
    host.save.mockImplementationOnce(async () => {
      if (mode === 'false') restore.mockResolvedValueOnce({ success: false, error: 'restore failed', modifiedKeys: [], appliedEdits: 0 });
      if (mode === 'throw') restore.mockRejectedValueOnce(new Error('restore threw'));
      if (mode === 'bridge') vi.spyOn(SyncBridge.prototype, 'loadFromTableData').mockImplementationOnce(() => { throw new Error('restore bridge failed'); });
      throw new Error('save failed');
    });
    const result = await execute(text);
    expect(restore).toHaveBeenCalledOnce();
    restore.mockRestore();
    expect(result.success).toBe(false);
    expect(host.save).toHaveBeenCalledOnce();
    expect(entries(host.disk)).toEqual([]);
    expect(entries(JSON.stringify(host.chat))).toEqual([]);
    expect.soft(provider.isReady()).toBe(false);
    await expectCleanNextReplace();
  });

  it.each(['scope changed', 'array changed', 'clean chat after host switch'])('%s', async mode => {
    await open('sqlite');
    const gateway = await vi.importActual<typeof import('../../src/data/gateways/chat-gateway')>('../../src/data/gateways/chat-gateway');
    const initialId = host.id, original = host.disk, originalChat = host.chat;
    const provider = await ensureStorageProviderReady_ACU();
    const restore = vi.spyOn(provider, 'replaceAllData');
    const real = mode === 'clean chat after host switch';
    if (real) host.save.mockImplementationOnce(() => gateway.saveChatToHostCoalesced_ACU());
    host.save.mockImplementationOnce(async () => {
      if (mode !== 'array changed') host.id = crypto.randomUUID();
      if (real) host.chat = [{ is_user: false, mes: 'other chat' }];
      if (mode === 'array changed') host.chat = JSON.parse(host.disk);
      throw new Error('chat switched');
    });
    const result = await execute(text);
    host.id = initialId;
    host.chat = real ? JSON.parse(host.disk) : originalChat;
    if (real) clearLiveReplayCache_ACU();
    expect(result.success).toBe(false);
    expect(host.save).toHaveBeenCalledTimes(real ? 2 : 1);
    expect(restore).not.toHaveBeenCalled();
    expect(host.disk).toBe(original);
    expect.soft(entries(JSON.stringify(host.chat))).toEqual([]);
    expect.soft(provider.isReady()).toBe(false);
    if (real) host.save.mockImplementationOnce(() => gateway.saveChatToHostCoalesced_ACU());
    await expectCleanNextReplace();
  });
});

it.each(['AI', 'AI-signal', 'actual gateway', 'external'])('R3 prior unrelated change %s', async mode => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  expect((await skipAlpha()).errors).toEqual([]);
  expect(host.save).not.toHaveBeenCalled();
  const gateway = await vi.importActual<typeof import('../../src/data/gateways/chat-gateway')>('../../src/data/gateways/chat-gateway');
  const real = () => gateway.saveChatToHostCoalesced_ACU();
  if (mode === 'actual gateway') host.save.mockImplementationOnce(real);
  host.save.mockRejectedValueOnce(new Error('flush rejected'));
  if (mode === 'external') host.save.mockRejectedValueOnce(new Error('write rejected'));
  const result = mode === 'external' ? await execute(rejectedBeta)
    : await fillSql(rejectedBeta, ['sheet_beta'], mode === 'AI-signal' ? new AbortController().signal : undefined);
  expect.soft(result.success).toBe(false);
  if (mode !== 'external') expect.soft(result.error).toContain('flush rejected');
  expect.soft(host.save).toHaveBeenCalledTimes(mode === 'AI' || mode === 'AI-signal' ? 1 : 2);
  expect.soft(entries(host.disk)).toEqual([]);
  expect.soft(entries(JSON.stringify(host.chat))).toEqual([]);
  expect.soft(pendingSheets()).not.toBeNull();
  const physical = provider.getCurrentDataStrict_ACU!();
  expect.soft(physical.sheet_alpha.content[1][1]).toBe('pending');
  expect.soft(physical.sheet_beta.content.find((row: any) => row[0] === '1')[1]).toBe('42');
  if (mode === 'actual gateway') host.save.mockImplementationOnce(real);
  expect(await writeSql('mutation', 'UPDATE beta SET value=56 WHERE row_id=2')).toEqual([]);
  const replay = await expectColdReplay();
  expect(replay.sheet_alpha.content[1][1]).toBe('pending');
  expect(replay.sheet_beta.content).toEqual([['row_id', 'value'], ['2', '56'], ['1', '42']]);
});

it.each(['false', 'throw', 'bridge'])('R3 restore pending %s：保留登记和显示，拒绝冷加载及后续写入', async mode => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  expect((await skipAlpha()).errors).toEqual([]);
  const before = structuredClone(currentJsonTableData_ACU);
  const registered = pendingSheets();
  expect(registered).not.toBeNull();
  const restore = vi.spyOn(provider, 'replaceAllData');
  host.save.mockRejectedValueOnce(new Error('flush rejected')).mockImplementationOnce(async () => {
    if (mode === 'false') restore.mockResolvedValueOnce({ success: false, error: 'restore failed', modifiedKeys: [], appliedEdits: 0 });
    if (mode === 'throw') restore.mockRejectedValueOnce(new Error('restore threw'));
    if (mode === 'bridge') vi.spyOn(SyncBridge.prototype, 'loadFromTableData').mockImplementationOnce(() => { throw new Error('restore failed'); });
    throw new Error('save rejected');
  });
  const result = await execute(rejectedBeta);
  expect(restore).toHaveBeenCalledOnce();
  restore.mockRestore();
  expect(result.success).toBe(false);
  expect.soft(provider.isReady()).toBe(false);
  expect.soft(currentJsonTableData_ACU).toEqual(before);
  const next = await execute(create('delta'));
  expect.soft(next.success).toBe(false);
  expect.soft(next.errors.join()).toContain('未落盘');
  expect.soft(pendingSheets()).toEqual(registered);
  expect.soft(currentJsonTableData_ACU).toEqual(before);
  expect.soft(host.save).toHaveBeenCalledTimes(2);
  expect.soft(entries(host.disk)).toEqual([]);
  expect(entries(JSON.stringify(host.chat))).toEqual([]);
});

function numberedData() {
  const initial = data();
  Object.assign(initial.sheet_beta, { name: '纪要表', content: [['row_id', '编码索引', '概览'], ['1', '', '旧事']],
    sourceData: { ddl: `CREATE TABLE chronicle ( -- 纪要表
      row_id INTEGER PRIMARY KEY, -- 行号
      code_index TEXT, -- 编码索引
      summary TEXT NOT NULL -- 概览
    );` } });
  return initial;
}

it.each(['existing', 'first'])('R3 numbering outside target %s', async mode => {
  const initial = numberedData();
  await open('sqlite', false, initial);
  if (mode === 'first') {
    delete host.chat[0].TavernDB_ACU_IsolatedData;
    host.disk = JSON.stringify(host.chat);
    clearLiveReplayCache_ACU();
  }
  const provider = await ensureStorageProviderReady_ACU();
  const ref = provider.getSqlDisplayData_ACU!(), pristine = structuredClone(ref);
  const sync = vi.spyOn(provider, 'syncSheetRowsFromData_ACU');
  const result = await fillSql("UPDATE alpha SET value='abc'", ['sheet_alpha']);
  expect(result.success, result.error).toBe(true);
  const live = provider.getCurrentDataStrict_ACU!();
  const replay = await expectColdReplay();
  expect(replay.sheet_alpha.content[1][1]).toBe('abc');
  expect(live.sheet_beta.content).toEqual(replay.sheet_beta.content);
  expect(ref).toEqual(pristine);
  if (mode === 'existing') expect(live.sheet_beta.content).toEqual(initial.sheet_beta.content);
  else {
    expect(sync).toHaveBeenCalled();
    expect(live.sheet_beta.content[1][1]).toBeTruthy();
  }
});

it('R3 numbering save failure disk isolation', async () => {
  const initial = numberedData();
  await open('sqlite', false, initial);
  const provider = await ensureStorageProviderReady_ACU();
  const ref = provider.getSqlDisplayData_ACU!()!, pristine = structuredClone(ref);
  const sync = vi.spyOn(provider, 'syncSheetRowsFromData_ACU');
  const restore = vi.spyOn(provider, 'replaceAllData');
  host.save.mockRejectedValueOnce(new Error('AI save failed'));
  const ai = await fillSql("INSERT INTO chronicle(summary) VALUES ('前尘')", ['sheet_beta']);
  expect(ai.success).toBe(false);
  expect(sync).toHaveBeenCalledOnce();
  expect.soft(sync.mock.calls[0][0].sheet_beta.content[1]).not.toBe(ref.sheet_beta.content[1]);
  expect.soft(ref).toEqual(pristine);
  expect.soft(restore.mock.calls[0]?.[0]).toBe(ref);
  const live = (await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!();
  expect(live.sheet_beta.content).toEqual(initial.sheet_beta.content);
  expect(await writeSql('mutation', "UPDATE alpha SET value='other'")).toEqual([]);
  expect((await expectColdReplay()).sheet_beta.content).toEqual(initial.sheet_beta.content);
});

it.each(['container', 'identity', 'reused-array', 'same-chat-container', 'same-chat-identity'])('R3 保存失败只撤销原消息上本次写入的字段：%s', async mode => {
  await open('sqlite');
  const original = host.chat[1];
  original.TavernDB_ACU_Identity = 'old identity';
  const nextMessage = { is_user: false, mes: 'another chat', TavernDB_ACU_Identity: 'new identity' };
  let replacement: any;
  host.save.mockImplementationOnce(async () => {
    if (mode.endsWith('container')) {
      // 保留同样的操作和 revision，宿主仅在另一隔离槽写入新内容。
      replacement = { ...structuredClone(original.TavernDB_ACU_IsolatedData), other: { note: 'host write' } };
      original.TavernDB_ACU_IsolatedData = replacement;
    }
    if (mode.endsWith('identity')) original.TavernDB_ACU_Identity = 'host identity';
    if (mode.startsWith('same-chat')) throw new Error('host save rejected');
    host.id = crypto.randomUUID();
    if (mode === 'reused-array') host.chat[1] = nextMessage;
    else host.chat = [{ is_user: false, mes: 'another root' }, nextMessage];
    throw new Error('host save rejected');
  });
  const result = await execute(rejectedUpdate);
  expect(result.success).toBe(false);
  expect(host.save).toHaveBeenCalledOnce();
  expect(entries(host.disk)).toEqual([]);
  if (!mode.startsWith('same-chat')) expect(host.chat[1]).toEqual({ is_user: false, mes: 'another chat', TavernDB_ACU_Identity: 'new identity' });
  expect(original.TavernDB_ACU_IsolatedData).toBe(replacement);
  if (mode.endsWith('container')) expect(replacement.other).toEqual({ note: 'host write' });
  expect(original.TavernDB_ACU_Identity).toBe(mode.endsWith('identity') ? 'host identity' : 'old identity');
});

const skipSql = (text: string) => sql.executeSqlBatch({ sql: text, skipNotify: true, skipChatSave: true });
const addExtra = 'ALTER TABLE alpha ADD COLUMN extra TEXT';

it.each(['mutation', 'batch'])('R4 pending ALTER common column %s', async path => {
  await open('sqlite');
  expect((await skipSql(addExtra)).errors).toEqual([]);
  const provider = await ensureStorageProviderReady_ACU();
  const restore = vi.spyOn(provider, 'replaceAllData');
  host.save.mockRejectedValueOnce(new Error('flush refused'));
  const errors = await writeSql(path, "UPDATE alpha SET value='new'");
  expect(errors.join()).toContain('不可严格回放');
  expect(restore).toHaveBeenCalledOnce();
  expect(await ensureStorageProviderReady_ACU()).toBe(provider);
  expect(provider.executeQuery('SELECT value, extra FROM alpha').values).toEqual([['old', null]]);
  expect(pendingSheets()?.sheetKeys).toEqual(['sheet_alpha']);
});

it.each(['mutation', 'batch'])('R4 unrelated pending DML survives common column %s', async path => {
  await open('sqlite');
  expect((await skipSql('UPDATE beta SET value=88 WHERE row_id=1')).errors).toEqual([]);
  expect((await skipSql(addExtra)).errors).toEqual([]);
  const beta = async () => (await ensureStorageProviderReady_ACU()).executeQuery('SELECT value FROM beta WHERE row_id=1').values[0][0];
  expect(await beta()).toBe(88);
  host.save.mockRejectedValueOnce(new Error('flush refused'));
  expect((await writeSql(path, "UPDATE alpha SET value='edit'")).length).toBeGreaterThan(0);
  expect.soft(await beta()).toBe(88);
  expect(await writeSql('mutation', 'UPDATE beta SET value=55 WHERE row_id=2')).toEqual([]);
  const replay = await expectColdReplay();
  expect(replay.sheet_beta.content).toEqual([['row_id', 'value'], ['2', '55'], ['1', '88']]);
  expect(replay.sheet_alpha.content[0]).toContain('extra');
});

it.each(['deferred refresh', 'gateway'])('R4 native %s prior pending survives', async mode => {
  await open('native');
  const provider = await ensureStorageProviderReady_ACU();
  const cell = (tableName: string, value: string, skipChatSave = false) => crud.updateCell({ ...target, tableName, colIdentifier: 'value', value, skipChatSave });
  expect(await cell('alpha', 'pending', true)).toBe(true);
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1][1]).toBe('pending');
  const registered = pendingSheets();
  expect(registered).not.toBeNull();
  const gateway = await vi.importActual<typeof import('../../src/data/gateways/chat-gateway')>('../../src/data/gateways/chat-gateway');
  for (const reason of ['flush refused', 'native write refused']) {
    if (mode === 'gateway') host.save.mockImplementationOnce(() => gateway.saveChatToHostCoalesced_ACU());
    host.save.mockRejectedValueOnce(new Error(reason));
  }
  expect(await cell(mode === 'gateway' ? 'beta' : 'alpha', 'rejected')).toBe(false);
  expect(host.save).toHaveBeenCalledTimes(mode === 'gateway' ? 4 : 2);
  expect(entries(JSON.stringify(host.chat))).toEqual([]);
  expect.soft(await ensureStorageProviderReady_ACU()).toBe(provider);
  expect.soft(currentJsonTableData_ACU?.sheet_alpha.content[1][1]).toBe('pending');
  expect(pendingSheets()).toEqual(registered);
  expect(await cell('beta', '66')).toBe(true);
  expect((await expectColdReplay()).sheet_alpha.content[1][1]).toBe('pending');
});

describe.each(['mutation', 'batch'])('R5 %s', path => {
  async function refuseAndReplay(reason: string, next: string) {
    const disk = host.disk;
    host.save.mockRejectedValueOnce(new Error(reason));
    expect((await writeSql(path, rejectedUpdate)).join()).toContain(reason);
    expect(host.disk).toBe(disk);
    expect(getActiveStorageProvider()?.onSqlWritePublished_ACU).toBeUndefined();
    expect(await writeSql(next, "UPDATE alpha SET value=value||'-ok'")).toEqual([]);
    const replay = await expectColdReplay();
    expect(replay.sheet_beta.content).toEqual(data().sheet_beta.content);
    expect(replay.sheet_alpha.content[1][1]).toBe('old-ok');
  }

  it('double refusal durable', async () => {
    await open('sqlite');
    const disk = host.disk;
    const provider = await ensureStorageProviderReady_ACU();
    const restore = vi.spyOn(provider, 'replaceAllData').mockRejectedValueOnce(new Error('restore refused'));
    host.save.mockRejectedValueOnce(new Error('first refused'));
    expect((await execute(rejectedBeta)).errors.join()).toContain('first refused');
    expect(restore).toHaveBeenCalledOnce();
    expect(host.disk).toBe(disk);
    expect(provider.isReady()).toBe(false);
    await refuseAndReplay('second refused', 'mutation');
  });

  it('lazy provider durable', async () => {
    await open('sqlite');
    disposeStorageProvider();
    expect(getStorageProvider().isReady()).toBe(false);
    await refuseAndReplay('lazy refused', 'batch');
  });

  it('cold replay after refused write', async () => {
    await open('sqlite');
    (await ensureStorageProviderReady_ACU()).clearRuntimeData();
    await refuseAndReplay('refused by host', 'mutation');
  });
});

it('R5 AI 填表在 ensure 换实例后保存失败，不污染下一次写入', async () => {
  await open('sqlite');
  const previous = await ensureStorageProviderReady_ACU();
  previous.dispose();
  host.save.mockRejectedValueOnce(new Error('fill refused'));
  const result = await fillSql(rejectedUpdate, ['sheet_alpha']);
  expect(result.error).toContain('fill refused');
  expect(getActiveStorageProvider()).not.toBe(previous);
  expect(await writeSql('mutation', "UPDATE alpha SET value=value||'-ok'")).toEqual([]);
  expect((await expectColdReplay()).sheet_alpha.content[1][1]).toBe('old-ok');
});

it('F4 无 chatId 时按首楼识别登记，拒绝异聊并允许原聊天写回', async () => {
  const api = SillyTavern_API_ACU as any;
  const id = Object.getOwnPropertyDescriptor(api, 'chatId')!;
  const getId = api.getCurrentChatId;
  delete api.getCurrentChatId;
  delete api.chatId;
  try {
    await open('sqlite');
    expect((await skipAlpha()).errors).toEqual([]);
    const registered = pendingSheets();
    host.chat[0].mes = '另一聊天';
    expect((await flushRuntimeOnlyPendingChanges_ACU('wrong')).flushed).toBe(false);
    expect(host.save).not.toHaveBeenCalled();
    expect(pendingSheets()).toEqual(registered);
    host.chat[0] = { ...host.chat[0], mes: 'root' };
    expect((await flushRuntimeOnlyPendingChanges_ACU('original')).flushed).toBe(true);
    expect(pendingSheets()).toBeNull();
    expect((await expectColdReplay()).sheet_alpha.content[1][1]).toBe('pending');
  } finally {
    Object.defineProperty(api, 'chatId', id);
    api.getCurrentChatId = getId;
  }
});

it.each(['写回前', '锁排队期间'])('F4 %s切换到同名异路径聊天不保存、不清登记', async phase => {
  await open('sqlite');
  expect((await skipAlpha()).errors).toEqual([]);
  const original = host.id;
  const registered = pendingSheets();
  expect(registered?.sheetKeys).toEqual(['sheet_alpha']);
  const disk = host.disk;
  const changeHost = () => {
    host.id = `other/${original}.jsonl`;
    host.chat = JSON.parse(disk);
  };
  let flushing!: ReturnType<typeof flushRuntimeOnlyPendingChanges_ACU>;
  if (phase === '锁排队期间') {
    const tx = await import('../../src/service/table/table-write-transaction');
    const transactions = vi.spyOn(tx, 'runTableWriteTransaction_ACU');
    await tx.runTableWriteTransaction_ACU({ source: 'system_reload', reason: 'maintenance', writeSet: [{ kind: 'all' }], maintenanceMode: 'exclusive' }, async () => {
      flushing = flushRuntimeOnlyPendingChanges_ACU('queued');
      await vi.waitFor(() => expect(transactions.mock.calls.some(([entry]) => entry.reason === 'runtime_only_flush:queued')).toBe(true));
      changeHost();
    });
  } else {
    changeHost();
    flushing = flushRuntimeOnlyPendingChanges_ACU('immediate');
  }
  const result = await flushing;
  expect.soft(result.flushed).toBe(false);
  expect.soft(result.error).toBeTruthy();
  expect.soft(host.save).not.toHaveBeenCalled();
  expect.soft(host.disk).toBe(disk);
  expect.soft(host.chat).toEqual(JSON.parse(disk));
  expect(readRuntimeOnlyPendingSheets_ACU({ chatKey: original, isolationKey: '' })).toEqual(registered);
});

it('R5 switch sqlite to native pending：拒绝并保留未落盘改动', async () => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  expect((await skipAlpha()).errors).toEqual([]);
  const registered = pendingSheets();
  expect(registered).not.toBeNull();
  settings_ACU.storageMode = 'native';
  const result = await switchStorageMode('native');
  expect(result).toMatchObject({ switched: false, activeMode: 'sqlite' });
  expect(result.error).toMatch(/重试保存.*刷新页面.*放弃/);
  settings_ACU.storageMode = result.activeMode!;
  expect(await ensureStorageProviderReady_ACU()).toBe(provider);
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1][1]).toBe('pending');
  expect(pendingSheets()).toEqual(registered);
  expect(await writeSql('mutation', 'UPDATE beta SET value=67 WHERE row_id=1')).toEqual([]);
  expect((await expectColdReplay()).sheet_alpha.content[1][1]).toBe('pending');
});

it.each(['ready', 'blocked'])('R4 %s pending host reload cannot silently discard', async mode => {
  await open('sqlite');
  const provider = await ensureStorageProviderReady_ACU();
  expect((await skipAlpha()).errors).toEqual([]);
  const registered = pendingSheets();
  expect(registered).not.toBeNull();
  if (mode === 'blocked') {
    host.save.mockRejectedValueOnce(new Error('flush refused')).mockImplementationOnce(async () => {
      vi.spyOn(provider, 'replaceAllData').mockRejectedValueOnce(new Error('restore refused'));
      throw new Error('write refused');
    });
    expect((await execute(rejectedBeta)).success).toBe(false);
    expect(provider.isReady()).toBe(false);
  }
  const reload = await reloadStorageProvider();
  expect.soft(reload.ok).toBe(false);
  expect.soft(reload.error).toMatch(/重试保存.*刷新页面.*放弃/);
  expect(pendingSheets()).toEqual(registered);
  const next = await execute('UPDATE beta SET value=55 WHERE row_id=1');
  if (mode === 'blocked') {
    expect(next.success).toBe(false);
    expect(pendingSheets()).toEqual(registered);
  } else {
    expect(next.success).toBe(true);
    expect((await expectColdReplay()).sheet_alpha.content[1][1]).toBe('pending');
  }
});

it.each([false, true])('R4 主动重载仅在明确确认后放弃待保存数据：%s', async confirmed => {
  await open('sqlite');
  expect((await skipAlpha()).errors).toEqual([]);
  const confirmDiscard = vi.fn(async () => confirmed);
  const reload = await reloadStorageProvider({ confirmDiscard });
  expect(confirmDiscard).toHaveBeenCalledOnce();
  expect(reload.ok).toBe(confirmed);
  expect(pendingSheets() === null).toBe(confirmed);
  expect(currentJsonTableData_ACU?.sheet_alpha.content[1][1]).toBe(confirmed ? 'old' : 'pending');
});

it('R4 scheduler flush refused refill', async () => {
  const initial = data();
  initial.sheet_alpha.updateConfig.groupId = initial.sheet_beta.updateConfig.groupId = 1;
  await open('sqlite', false, initial);
  state._set_allChatMessages_ACU(host.chat);
  state._set_coreApisAreReady_ACU(true);
  state._set_wasStoppedByUser_ACU(false);
  Object.assign(settings_ACU, { manualUpdateContextDepth: 1, manualUpdateBatchSize: 1, tableMaxRetries: 3, autoUpdateTokenThreshold: 0,
    skipUpdateFloors: 0, retainRecentLayers: 10, vectorMemoryEnabled: false, tableApiPreset: '', tableApiPresetOverridesByName: {}, maxConcurrentGroups: 1,
    apiMode: 'custom', apiConfig: { useMainApi: false, url: 'https://example.invalid', apiKey: 'test', model: 'test' }, charCardPrompt: [{ role: 'system', content: '填表' }] });
  expect((await skipAlpha()).errors).toEqual([]);
  const progress = () => resolveTableHistoryStateFromChat_ACU(host.chat, { sheetKey: 'sheet_alpha', isolationKey: '', settings: settings_ACU, isSummaryTable: false }).lastCompletedAiFloor;
  const before = progress();
  vi.spyOn(prompt, 'prepareAIInput_ACU').mockResolvedValue({ messages: [{ role: 'user', content: 'test' }] } as any);
  const ai = vi.spyOn(prompt, 'callCustomOpenAI_ACU').mockResolvedValue('<tableEdit><!--\n--></tableEdit>' as any);
  const run = vi.fn(async () => ({ success: true } as any));
  const process = (indices: number[], mode: string, options: any) => processUpdatesBatch_ACU(indices, mode, options, run);
  const save = host.save.getMockImplementation();
  host.save.mockRejectedValue(new Error('refill flush refused'));
  try {
    const result = await orchestrateManualUpdate_ACU(['sheet_alpha'], process, async () => {
      (await ensureStorageProviderReady_ACU()).getCurrentData();
    }, { clearBeforeUpdate: true });
    expect.soft(result.success).toBe(false);
    expect.soft(result.error).toContain('未落盘改动写回聊天失败');
    expect.soft(result.error).toMatch(/重试保存.*刷新页面.*放弃/);
    expect.soft(host.save).toHaveBeenCalledOnce();
    expect.soft(ai).not.toHaveBeenCalled();
    expect.soft(run).not.toHaveBeenCalled();
    expect.soft(pendingSheets()).not.toBeNull();
    expect.soft((await ensureStorageProviderReady_ACU()).getCurrentDataStrict_ACU!().sheet_alpha.content[1][1]).toBe('pending');
    expect(progress()).toBe(before);
    expect(entries(JSON.stringify(host.chat))).toEqual([]);
  } finally {
    host.save.mockImplementation(save!);
  }
});
