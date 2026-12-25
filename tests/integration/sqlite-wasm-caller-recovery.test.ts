// @vitest-environment node
/**
 * tests/integration/sqlite-wasm-caller-recovery.test.ts
 * 步骤 2C 真实调用方端到端恢复测试：
 * 1. table-fill-staging-session.applyBucket（detached staging 暂存批次崩溃，保留前序暂存批次，数据不重复）
 * 2. runSqliteRuntimeMutationCommit_ACU（非编排器写入调用方崩溃后重建重试一次，只写入一次）
 * 3. 有未写入聊天的 skipChatSave 运行时改动时崩溃：可验证时可靠带回，漂移/缺失时停止报错不静默丢失
 * 4. 同步路径（executeQuery）崩溃后，下一次操作经 ensureStorageProviderReady_ACU 自动恢复，无需刷新页面
 * 5. await 重建期间切换聊天，新聊天零改动
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  initSqlJs: vi.fn(),
  currentJsonTableData: null as any,
  chatFileIdentifier: 'chat-alpha',
  isolationKey: 'iso-alpha',
  storageMode: 'sqlite' as 'sqlite' | 'native',
  chat: [
    { is_user: true, mes: '开场' },
    { is_user: false, mes: 'AI 回复 1' },
  ] as any[],
  persistedData: null as any,
  persistCalls: [] as any[],
  mergeAll: vi.fn(),
  loadOrCreate: vi.fn(),
  publishNameMapper: vi.fn(() => true),
  publishEmptySchema: vi.fn(() => true),
  releaseNameMapper: vi.fn(() => true),
  createOwnerToken: vi.fn((label: string) => ({ id: Math.random(), label })),
  lockSettings: { value: { storageMode: 'sqlite', tableUpdateLocks: {}, specialIndexLocks: {} } as any },
}));

vi.mock('sql.js/dist/sql-wasm.js', () => ({
  default: (...args: any[]) => h.initSqlJs(...args),
}));

vi.mock('../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  hashUserInput_ACU: vi.fn((text: string) => (text ? 'mock-ddl-digest' : '')),
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  parseTableTemplateJson_ACU: vi.fn(() => null),
  stripSeedRowsFromTemplate_ACU: vi.fn((obj: any) => obj),
}));

vi.mock('../../src/shared/table-data-update-signal', () => ({
  notifyTableDataUpdated_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return h.currentJsonTableData; },
  _set_currentJsonTableData_ACU: vi.fn((v: any) => { h.currentJsonTableData = v; }),
  _set_independentTableStates_ACU: vi.fn(),
  get settings_ACU() { return h.lockSettings.value; },
  get currentChatFileIdentifier_ACU() { return h.chatFileIdentifier; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => h.chat,
}));

vi.mock('../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: vi.fn(),
}));

vi.mock('../../src/service/table/storage-mode', () => ({
  getCurrentStorageMode: () => h.storageMode,
  isSqliteMode: () => h.storageMode === 'sqlite',
}));

vi.mock('../../src/service/table/table-service', () => ({
  saveIndependentTableToChatHistory_ACU: vi.fn().mockResolvedValue({ saved: true, messageIndex: 1 }),
  ensureLegacyStorageMigratedBeforeWrite_ACU: vi.fn().mockResolvedValue({ success: true, migrated: false }),
  loadOrCreateJsonTableFromChatHistory_ACU: (...args: any[]) => h.loadOrCreate(...args),
  persistTablesToChatMessage_ACU: vi.fn(async (input: any) => {
    h.persistCalls.push(JSON.parse(JSON.stringify(input)));
    h.persistedData = JSON.parse(JSON.stringify(input.tableData));
    return { saved: true, messageIndex: input.targetMessageIndex >= 0 ? input.targetMessageIndex : 1 };
  }),
}));

vi.mock('../../src/service/table/manual-catch-up-provisional-bridge', () => ({
  ensureNoActiveProvisionalBridgeForCurrentScope_ACU: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock('../../src/service/fill-mode/recall-tag-health', () => ({
  notifyHybridAlgoRecallTagCompletenessAfterFill_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/helpers-data-merge', () => ({
  mergeAllIndependentTables_ACU: (...args: any[]) => h.mergeAll(...args),
  seedGreetingLocalDataFromTemplate_ACU: vi.fn().mockResolvedValue(false),
}));

vi.mock('../../src/service/runtime/helpers-table-lock', () => ({
  getTableLockIdentitiesForSheet_ACU: vi.fn(() => ({ hasAny: false, rowIds: new Set(), colNames: new Set() })),
  applySpecialIndexSequenceToSummaryTables_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/template-vars/name-mapper', () => ({
  createNameMapperOwnerToken_ACU: h.createOwnerToken,
  publishGlobalNameMapperForDDLs_ACU: h.publishNameMapper,
  publishGlobalNameMapperEmptySchema_ACU: h.publishEmptySchema,
  releaseGlobalNameMapperForOwner_ACU: h.releaseNameMapper,
}));

vi.mock('../../src/service/template/chat-scope', () => ({
  getEffectiveSeedRowsForSheet_ACU: vi.fn(() => []),
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  shouldUseInitialSeedRows_ACU: vi.fn(() => false),
  ensureStableRowIdsForSheetContent_ACU: vi.fn((content: any) => content),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn((source: any) => source),
}));

vi.mock('../../src/service/template/template-preset-service', () => ({
  getTemplatePreset_ACU: vi.fn(() => null),
}));

vi.mock('../../src/shared/json-helpers', () => ({
  safeJsonParse_ACU: vi.fn((str: string, fallback: any) => {
    try { return JSON.parse(str); } catch { return fallback; }
  }),
}));

import { resetSqliteRuntimeCacheForTests_ACU } from '../../src/data/sqlite/sqlite-engine';
import {
  clearRuntimeOnlyPendingSheets_ACU,
  hasRuntimeOnlyPendingSheets_ACU,
  markRuntimeOnlyPendingSheets_ACU,
  registerRuntimeOnlyPendingFlusher_ACU,
} from '../../src/service/table/runtime-only-pending-state';
import {
  disposeStorageProvider,
  ensureStorageProviderReady_ACU,
  getActiveStorageProvider,
  isStorageRuntimeReadyForSyncRead_ACU,
} from '../../src/service/table/table-storage-strategy';
import { runSqliteRuntimeMutationCommit_ACU } from '../../src/service/table/table-update-commit';
import { createTableFillStagingSession_ACU } from '../../src/service/table/table-fill-staging-session';
import { createTableFillStagingRunContext_ACU } from '../../src/service/table/table-fill-boundary-staging';

let realSqlJsPromise: Promise<any> | null = null;
async function getRealSqlJs() {
  if (!realSqlJsPromise) {
    realSqlJsPromise = vi.importActual<any>('sql.js/dist/sql-wasm.js').then((mod) => {
      const initFn = typeof mod === 'function' ? mod : mod.default;
      return initFn();
    });
  }
  return realSqlJsPromise;
}

async function createWrappedRealRuntime(hooks?: {
  onRun?: (sql: string, params?: any) => void;
  onExec?: (sql: string, params?: any) => void;
}) {
  const realSql = await getRealSqlJs();
  const Database = function (this: any, data?: Uint8Array) {
    const inner = data ? new realSql.Database(data) : new realSql.Database();
    return {
      run(sql: string, params?: any) {
        hooks?.onRun?.(sql, params);
        return inner.run(sql, params);
      },
      exec(sql: string, params?: any) {
        hooks?.onExec?.(sql, params);
        return inner.exec(sql, params);
      },
      getRowsModified() {
        return inner.getRowsModified();
      },
      export() {
        return inner.export();
      },
      close() {
        inner.close();
      },
    };
  } as any;
  return {
    Database,
    stackSave: realSql.stackSave,
    stackRestore: realSql.stackRestore,
  };
}

function createTableData(rows: string[][]) {
  return {
    mate: { type: 'acu' as const, version: 1 },
    sheet_items: {
      uid: 'items',
      name: '物品表',
      sourceData: {
        ddl: 'CREATE TABLE wupinbiao ( -- 物品表\n  row_id INTEGER PRIMARY KEY, -- 行号\n  name TEXT NOT NULL -- 名称\n);',
      },
      content: [
        ['row_id', '名称'],
        ...rows,
      ],
      updateConfig: {},
      exportConfig: {},
      orderNo: 0,
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.initSqlJs.mockReset();
  disposeStorageProvider();
  resetSqliteRuntimeCacheForTests_ACU();
  clearRuntimeOnlyPendingSheets_ACU();
  registerRuntimeOnlyPendingFlusher_ACU(null);
  h.currentJsonTableData = null;
  h.chatFileIdentifier = 'chat-alpha';
  h.isolationKey = 'iso-alpha';
  h.storageMode = 'sqlite';
  h.lockSettings.value = { storageMode: 'sqlite', tableUpdateLocks: {}, specialIndexLocks: {} };
  h.persistedData = createTableData([['1', '初始铁剑']]);
  h.persistCalls = [];
  h.mergeAll.mockImplementation(async () => JSON.parse(JSON.stringify(h.persistedData)));
  h.loadOrCreate.mockImplementation(async () => ({
    loaded: true,
    source: 'merged',
    data: JSON.parse(JSON.stringify(h.persistedData)),
  }));
});

afterEach(() => {
  disposeStorageProvider();
  resetSqliteRuntimeCacheForTests_ACU();
  clearRuntimeOnlyPendingSheets_ACU();
});

describe('2C 真实调用方 wasm 崩溃恢复', () => {
  it('暂存批次执行中崩溃：从该次 staging 基底+已暂存批次重建并重试一次，前序暂存仍在，数据不重复，不读当前聊天', async () => {
    // 当前聊天已有完全不同的新数据，证明 staging 绝不用当前聊天最新数据替代
    h.persistedData = createTableData([['99', '当前聊天最新数据_不应混入']]);

    let crashOnBucket2 = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (crashOnBucket2 && sql.includes('暂存批次2物品')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const historicalBase = createTableData([['1', '历史基底物品']]);
    const run = createTableFillStagingRunContext_ACU({
      runId: 'run-staging-2c',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      storageMode: 'sqlite',
      targetSheetKeys: ['sheet_items'],
      originalFullIndex: 10,
      templateFingerprint: 'tpl-2c',
    });
    const session = createTableFillStagingSession_ACU(run);

    // 批次 1 正常暂存
    const r1 = await session.applyBucket({
      historicalBase,
      saveTargetIndex: 1,
      updateMode: 'standard',
      sqlTexts: ["INSERT INTO wupinbiao (name) VALUES ('暂存批次1物品');"],
    });
    expect(r1.ok).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    // 批次 2 执行中遭遇 wasm 崩溃：应重建并只重试一次，且保留批次 1 暂存数据
    crashOnBucket2 = true;
    const r2 = await session.applyBucket({
      historicalBase,
      saveTargetIndex: 1,
      updateMode: 'standard',
      sqlTexts: ["INSERT INTO wupinbiao (name) VALUES ('暂存批次2物品');"],
    });

    expect(r2.ok).toBe(true);
    if (r2.ok) {
      const rows = r2.tableData.sheet_items.content.slice(1);
      expect(rows.map((row: any[]) => row[1])).toEqual(['历史基底物品', '暂存批次1物品', '暂存批次2物品']);
    }
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    // detached staging 绝不读取当前聊天
    expect(h.mergeAll).not.toHaveBeenCalled();

    await session.discard();
  });

  it('非编排器写入调用方（runSqliteRuntimeMutationCommit_ACU）崩溃后重建并重试一次，只持久化写入一次且数据不重复', async () => {
    let crashArmed = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql, params) => {
        if (crashArmed && (sql.includes('新法杖') || (Array.isArray(params) && params.includes('新法杖')))) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    await ensureStorageProviderReady_ACU();
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    crashArmed = true;
    const commitResult = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'test_caller_recovery',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: 1,
      targetSheetKeys: ['sheet_items'],
      sql: 'INSERT INTO wupinbiao (row_id, name) VALUES (?, ?)',
      params: [2, '新法杖'],
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });

    expect(commitResult.success).toBe(true);
    expect(commitResult.saved).toBe(true);
    expect(commitResult.value).toBe(1);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    // 持久化只调用了一次，且结果含 2 行、无重复
    expect(h.persistCalls).toHaveLength(1);
    const rows = commitResult.tableData!.sheet_items.content.slice(1);
    expect(rows.map((row: any[]) => row[1])).toEqual(['初始铁剑', '新法杖']);
  });

  it('存在未写入聊天的 skipChatSave 运行时改动时崩溃：可验证基底时可靠带回，绝不静默丢失', async () => {
    let crashOnThirdRow = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql, params) => {
        if (crashOnThirdRow && (sql.includes('第三行物品') || (Array.isArray(params) && params.includes('第三行物品')))) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    await ensureStorageProviderReady_ACU();

    // 1. 先做一次 skipChatSave=true 的外部写入（仅改 live runtime，聊天里仍只有 '初始铁剑'）
    const skipSaveResult = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'skip_save_write',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: -1,
      targetSheetKeys: ['sheet_items'],
      skipChatSave: true,
      sql: 'INSERT INTO wupinbiao (row_id, name) VALUES (?, ?)',
      params: [2, '未落盘护符'],
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });
    expect(skipSaveResult.success).toBe(true);
    expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: 'chat-alpha', isolationKey: 'iso-alpha' })).toBe(true);
    expect(h.persistCalls).toHaveLength(0);

    // 2. 紧接着再做一次 skipChatSave=true 写入，执行中触发 wasm 崩溃
    crashOnThirdRow = true;
    const secondWrite = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'skip_save_write_2',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: -1,
      targetSheetKeys: ['sheet_items'],
      skipChatSave: true,
      sql: 'INSERT INTO wupinbiao (row_id, name) VALUES (?, ?)',
      params: [3, '第三行物品'],
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });

    expect(secondWrite.success).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    // 聊天里一直只有初始铁剑，但未落盘的 '未落盘护符' 被可靠带回，没有静默丢失
    const rows = secondWrite.tableData!.sheet_items.content.slice(1);
    expect(rows.map((row: any[]) => row[1])).toEqual(['初始铁剑', '未落盘护符', '第三行物品']);
    expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: 'chat-alpha', isolationKey: 'iso-alpha' })).toBe(true);
  });

  it('存在未写入聊天的运行时改动但无法验证崩溃前基底时，停止重建并说明原因，不得静默丢失', async () => {
    let crashArmed = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (crashArmed && sql.includes('触发崩溃')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    await ensureStorageProviderReady_ACU();
    // 模拟外部绕过 SqlTableService 改了内存视图并登记了未落盘改动
    const externallyMutatedView = createTableData([['1', '初始铁剑'], ['2', '外部未落盘行']]);
    h.currentJsonTableData = externallyMutatedView;
    markRuntimeOnlyPendingSheets_ACU(
      { chatKey: 'chat-alpha', isolationKey: 'iso-alpha' },
      { all: false, sheetKeys: ['sheet_items'] },
    );

    crashArmed = true;
    const res = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'blocked_on_unverifiable_unpersisted',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: -1,
      targetSheetKeys: ['sheet_items'],
      skipChatSave: true,
      sql: "INSERT INTO wupinbiao (row_id, name) VALUES (3, '触发崩溃')",
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/尚未写入聊天|未落盘/);
    // 绝没有用聊天旧数据静默覆盖 currentJsonTableData，也没有写坏聊天
    expect(h.currentJsonTableData).toBe(externallyMutatedView);
    expect(h.persistCalls).toHaveLength(0);
    expect(hasRuntimeOnlyPendingSheets_ACU({ chatKey: 'chat-alpha', isolationKey: 'iso-alpha' })).toBe(true);
  });

  it('未接入可恢复入口的同步路径崩溃后，下一次操作自动重建并正常工作，无需刷新页面', async () => {
    let crashSyncQuery = false;
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (crashSyncQuery && sql.includes('SYNC_READ_CRASH')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const provider1 = await ensureStorageProviderReady_ACU();
    expect(isStorageRuntimeReadyForSyncRead_ACU()).toBe(true);

    // 同步路径 executeQuery 遭遇 wasm 崩溃
    crashSyncQuery = true;
    expect(() => provider1.executeQuery("SELECT * FROM wupinbiao WHERE name = 'SYNC_READ_CRASH'")).toThrow(
      'memory access out of bounds',
    );
    expect(provider1.isReady()).toBe(false);
    expect(isStorageRuntimeReadyForSyncRead_ACU()).toBe(false);

    // 不刷新页面，直接发起下一次正常操作：自动重建并成功
    const nextCommit = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'next_op_after_sync_crash',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: 1,
      targetSheetKeys: ['sheet_items'],
      sql: "INSERT INTO wupinbiao (row_id, name) VALUES (2, '恢复后新物品')",
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });

    expect(nextCommit.success).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(isStorageRuntimeReadyForSyncRead_ACU()).toBe(true);
    const activeProvider = getActiveStorageProvider()!;
    expect(activeProvider.executeQuery('SELECT name FROM wupinbiao ORDER BY row_id').values).toEqual([
      ['初始铁剑'],
      ['恢复后新物品'],
    ]);
  });

  it('有未落盘 skipChatSave 改动时，同步路径崩溃后下一次操作自动重建仍带回未落盘改动', async () => {
    let crashSyncQuery = false;
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (crashSyncQuery && sql.includes('SYNC_WITH_PENDING')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const provider1 = await ensureStorageProviderReady_ACU();
    const skipWrite = await runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'skip_save_before_sync_crash',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: -1,
      targetSheetKeys: ['sheet_items'],
      skipChatSave: true,
      sql: "INSERT INTO wupinbiao (row_id, name) VALUES (2, '同步崩溃前未落盘物品')",
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });
    expect(skipWrite.success).toBe(true);

    // 同步路径 executeQuery 崩溃
    crashSyncQuery = true;
    expect(() => provider1.executeQuery("SELECT * FROM wupinbiao WHERE name = 'SYNC_WITH_PENDING'")).toThrow(
      'memory access out of bounds',
    );
    expect(provider1.isReady()).toBe(false);

    // 下一次操作经 ensureStorageProviderReady_ACU 自动恢复，必须带回未落盘改动
    const recoveredProvider = await ensureStorageProviderReady_ACU();
    expect(recoveredProvider.isReady()).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(recoveredProvider.executeQuery('SELECT name FROM wupinbiao ORDER BY row_id').values).toEqual([
      ['初始铁剑'],
      ['同步崩溃前未落盘物品'],
    ]);
  });

  it('真实写入调用方 await 重建期间切换聊天：中止写入，新聊天零改动', async () => {
    let crashArmed = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (crashArmed && sql.includes('旧聊天待写物品')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2Deferred = createDeferred<any>();
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    await ensureStorageProviderReady_ACU();
    crashArmed = true;

    const pendingCommit = runSqliteRuntimeMutationCommit_ACU({
      source: 'raw_sql_mutation',
      reason: 'switch_chat_during_await',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      writeSet: [{ kind: 'sheet', sheetKey: 'sheet_items' }],
      targetMessageIndex: 1,
      targetSheetKeys: ['sheet_items'],
      sql: "INSERT INTO wupinbiao (row_id, name) VALUES (2, '旧聊天待写物品')",
      mapValue: ({ mutationResult }) => mutationResult.changes,
    });

    // 等待进入重建 await 窗口
    await new Promise(resolve => setTimeout(resolve, 10));

    // 用户切换到新聊天 chat-beta
    const newChatData = createTableData([['10', '新聊天固有物品']]);
    h.chatFileIdentifier = 'chat-beta';
    h.currentJsonTableData = newChatData;
    h.publishNameMapper.mockClear();

    rt2Deferred.resolve(rt2);
    const result = await pendingCommit;

    expect(result.success).toBe(false);
    expect(result.errorCategory).toBe('precondition');
    // 新聊天零改动：未落盘聊天、未覆写新聊天视图、未发布旧聊天 NameMapper
    expect(h.persistCalls).toHaveLength(0);
    expect(h.currentJsonTableData).toBe(newChatData);
    expect(h.publishNameMapper).not.toHaveBeenCalled();
  });

  it('staging applyBucket await 重建期间切换聊天：返回 precondition 中止，不污染 overlay 和新聊天', async () => {
    let crashArmed = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (crashArmed && sql.includes('暂存切聊物品')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2Deferred = createDeferred<any>();
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    const historicalBase = createTableData([['1', '历史基底物品']]);
    const run = createTableFillStagingRunContext_ACU({
      runId: 'run-staging-switch',
      chatKey: 'chat-alpha',
      isolationKey: 'iso-alpha',
      storageMode: 'sqlite',
      targetSheetKeys: ['sheet_items'],
      originalFullIndex: 10,
      templateFingerprint: 'tpl-switch',
    });
    const session = createTableFillStagingSession_ACU(run);

    crashArmed = true;
    const pendingBucket = session.applyBucket({
      historicalBase,
      saveTargetIndex: 1,
      updateMode: 'standard',
      sqlTexts: ["INSERT INTO wupinbiao (name) VALUES ('暂存切聊物品');"],
    });

    await new Promise(resolve => setTimeout(resolve, 10));
    const newChatData = createTableData([['20', '新聊天数据']]);
    h.chatFileIdentifier = 'chat-beta';
    h.currentJsonTableData = newChatData;
    h.publishNameMapper.mockClear();

    rt2Deferred.resolve(rt2);
    const result = await pendingBucket;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCategory).toBe('precondition');
    }
    expect(h.currentJsonTableData).toBe(newChatData);
    expect(h.publishNameMapper).not.toHaveBeenCalled();
    expect(h.persistCalls).toHaveLength(0);
    await session.discard();
  });
});
