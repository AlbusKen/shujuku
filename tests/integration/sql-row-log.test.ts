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
  getChatArray_ACU: () => host.chat, getChatLength_ACU: () => host.chat.length,
  saveChatToHost_ACU: host.save, saveChatToHostCoalesced_ACU: host.save, saveChatToHostStrict_ACU: host.save,
}));
vi.mock('../../src/data/repositories/profile-repo', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/data/repositories/profile-repo')>(),
  readProfileTemplateFromStorage_ACU: () => host.template,
}));
vi.mock('../../src/data/storage/chat-history', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/data/storage/chat-history')>(),
  getActiveChatStorageIdentity_ACU: () => host.id,
}));
vi.mock('../../src/service/worldbook/pipeline', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/service/worldbook/pipeline')>(),
  updateReadableLorebookEntry_ACU: vi.fn(), loadAllChatMessages_ACU: vi.fn(),
}));

import { buildDefaultExportConfig_ACU } from '../../src/service/worldbook/injection-engine-config';
import { _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json';
import { settings_ACU, _set_currentChatFileIdentifier_ACU, _set_currentJsonTableData_ACU, currentJsonTableData_ACU } from '../../src/service/runtime/state-manager';
import { applyTemplateScopeForCurrentChat_ACU } from '../../src/service/settings/settings-service';
import { disposeStorageProvider, initStorageProvider, ensureStorageProviderReady_ACU } from '../../src/service/table/table-storage-strategy';
import { clearLiveReplayCache_ACU, loadTableStateFromFramesV2Detailed_ACU } from '../../src/service/table/storage-frame-v2-replay';
import { captureTableRuntimeRevisionForWriteSet_ACU } from '../../src/service/table/table-write-transaction';
import { applyUnifiedGroupFillResponses_ACU } from '../../src/service/table/update-orchestrator';
import { applyParameterizedSqlMutationToTableDataSnapshot_ACU, applySqlEditsToTableDataSnapshot_ACU, buildSqlRowChanges_ACU } from '../../src/service/table/sql-table-service';
import { createTableCrudApi } from '../../src/presentation/bootstrap/api-groups/table-crud-api';
import { createSqlApi } from '../../src/presentation/bootstrap/api-groups/sql-api';
import { useSqlConsole } from '../../src/presentation-v2/composables/useSqlConsole';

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
afterEach(() => { disposeStorageProvider(); clearLiveReplayCache_ACU(); });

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
