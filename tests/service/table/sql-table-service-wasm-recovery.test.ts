// @vitest-environment node
/**
 * tests/service/table/sql-table-service-wasm-recovery.test.ts
 * 步骤 2C：SqlTableService 与快照函数的 wasm 运行时崩溃重建、单次重试、
 * 已落盘批次不重放、并发只重建一次、重建期间切聊隔离与日志脱敏。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  initSqlJs: vi.fn(),
  currentJsonTableData: null as any,
  chatFileIdentifier: 'chat-alpha',
  isolationKey: 'iso-alpha',
  mergeAll: vi.fn(),
  publishNameMapper: vi.fn(() => true),
  publishEmptySchema: vi.fn(() => true),
  releaseNameMapper: vi.fn(() => true),
  createOwnerToken: vi.fn((label: string) => ({ id: Math.random(), label })),
  lockSettings: { value: { tableUpdateLocks: {}, specialIndexLocks: {} } as any },
}));

vi.mock('sql.js/dist/sql-wasm.js', () => ({
  default: (...args: any[]) => h.initSqlJs(...args),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  hashUserInput_ACU: vi.fn((text: string) => (text ? 'mock-ddl-digest' : '')),
  isSummaryOrOutlineTable_ACU: vi.fn(() => false),
  parseTableTemplateJson_ACU: vi.fn(() => null),
  stripSeedRowsFromTemplate_ACU: vi.fn((obj: any) => obj),
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentJsonTableData_ACU() { return h.currentJsonTableData; },
  _set_currentJsonTableData_ACU: vi.fn((v: any) => { h.currentJsonTableData = v; }),
  get settings_ACU() { return h.lockSettings.value; },
  get currentChatFileIdentifier_ACU() { return h.chatFileIdentifier; },
  getCurrentIsolationKey_ACU: () => h.isolationKey,
}));

vi.mock('../../../src/service/settings/settings-service', () => ({
  saveSettings_ACU: vi.fn(),
}));

vi.mock('../../../src/service/table/table-service', () => ({
  saveIndependentTableToChatHistory_ACU: vi.fn().mockResolvedValue({ saved: true, messageIndex: 5 }),
}));

vi.mock('../../../src/service/runtime/helpers-data-merge', () => ({
  mergeAllIndependentTables_ACU: (...args: any[]) => h.mergeAll(...args),
  seedGreetingLocalDataFromTemplate_ACU: vi.fn().mockResolvedValue(false),
}));

vi.mock('../../../src/service/runtime/template-vars/name-mapper', () => ({
  createNameMapperOwnerToken_ACU: h.createOwnerToken,
  publishGlobalNameMapperForDDLs_ACU: h.publishNameMapper,
  publishGlobalNameMapperEmptySchema_ACU: h.publishEmptySchema,
  releaseGlobalNameMapperForOwner_ACU: h.releaseNameMapper,
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getEffectiveSeedRowsForSheet_ACU: vi.fn(() => []),
  getCurrentChatTemplateScopeState_ACU: vi.fn(() => null),
  shouldUseInitialSeedRows_ACU: vi.fn(() => false),
  ensureStableRowIdsForSheetContent_ACU: vi.fn((content: any) => content),
  sanitizeTemplateSnapshotForChat_ACU: vi.fn((source: any) => source),
}));

vi.mock('../../../src/service/template/template-preset-service', () => ({
  getTemplatePreset_ACU: vi.fn(() => null),
}));

vi.mock('../../../src/shared/json-helpers', () => ({
  safeJsonParse_ACU: vi.fn((str: string, fallback: any) => {
    try { return JSON.parse(str); } catch { return fallback; }
  }),
}));

import { resetSqliteRuntimeCacheForTests_ACU } from '../../../src/data/sqlite/sqlite-engine';
import {
  applyParameterizedSqlMutationToTableDataSnapshot_ACU,
  applySqlEditsToTableDataSnapshot_ACU,
  SqliteWasmRecoveryAbortedError_ACU,
  SqlTableService,
} from '../../../src/service/table/sql-table-service';
import { logError_ACU, logWarn_ACU } from '../../../src/shared/utils';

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

/** 包装真实 sql.js 运行时，支持精确注入一次或多次 wasm 崩溃。 */
async function createWrappedRealRuntime(hooks?: {
  onRun?: (sql: string, params?: any) => void;
  onExec?: (sql: string, params?: any) => void;
  onClose?: () => void;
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
        try {
          hooks?.onClose?.();
        } finally {
          inner.close();
        }
      },
    };
  } as any;
  return {
    Database,
    stackSave: realSql.stackSave,
    stackRestore: realSql.stackRestore,
  };
}

function createPersistedTableData(rows: string[][]) {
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
  resetSqliteRuntimeCacheForTests_ACU();
  h.currentJsonTableData = null;
  h.chatFileIdentifier = 'chat-alpha';
  h.isolationKey = 'iso-alpha';
  h.mergeAll.mockReset();
});

afterEach(() => {
  resetSqliteRuntimeCacheForTests_ACU();
});

describe('SqlTableService 2C: wasm 崩溃后从聊天持久数据重建并只重试一次', () => {
  it('批次 1 已写入聊天、批次 2 遇 runBatch 包装的 wasm 崩溃：重建后只重试批次 2 一次，数据不重复且日志不含表格内容', async () => {
    const persistedAfterBatch1 = createPersistedTableData([['1', '绝密旧批次物品_BATCH1']]);
    h.mergeAll.mockResolvedValue(JSON.parse(JSON.stringify(persistedAfterBatch1)));

    let batch2CrashArmed = false;
    let batch2AttemptsOnFirstRuntime = 0;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (batch2CrashArmed && sql.includes('绝密新批次物品_BATCH2')) {
          batch2AttemptsOnFirstRuntime += 1;
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const service = new SqlTableService();
    const loadResult = await service.loadFromChat();
    expect(loadResult.error).toBeUndefined();
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    // 批次 2 执行：第一次在 runBatchWithFinalize 内触发 wasm 崩溃
    batch2CrashArmed = true;
    const recoverable = (service as any).applyEditsWithSystemRowIdsRecoverable_ACU;
    expect(typeof recoverable).toBe('function');

    const result = await recoverable.call(
      service,
      ["INSERT INTO wupinbiao (name) VALUES ('绝密新批次物品_BATCH2');"],
      'standard',
    );

    expect(result.success).toBe(true);
    expect(batch2AttemptsOnFirstRuntime).toBe(1);
    // 共享运行时重建一次（首次 + 重建 = 2）
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    // 从聊天持久数据重新回放一次（首次 loadFromChat + 崩溃恢复 = 2），未重放批次 1
    expect(h.mergeAll).toHaveBeenCalledTimes(2);

    // 数据准确：批次 1 有 1 条，批次 2 有 1 条，绝不重复
    const rows = result.tableData.sheet_items.content.slice(1);
    expect(rows).toHaveLength(2);
    expect(rows.map((r: any[]) => r[1])).toEqual(['绝密旧批次物品_BATCH1', '绝密新批次物品_BATCH2']);

    // 日志记录了崩溃、重建、重试结果，且不含表格内容
    const allLogs = [
      ...vi.mocked(logError_ACU).mock.calls,
      ...vi.mocked(logWarn_ACU).mock.calls,
    ].flat().map(String).join('\n');
    expect(allLogs).toContain('wasm');
    expect(allLogs).not.toContain('绝密旧批次物品_BATCH1');
    expect(allLogs).not.toContain('绝密新批次物品_BATCH2');

    service.dispose();
  });

  it('第二次仍崩溃时停止重试并抛出原始原因，绝不循环', async () => {
    const persisted = createPersistedTableData([['1', '铁剑']]);
    h.mergeAll.mockResolvedValue(JSON.parse(JSON.stringify(persisted)));

    const firstCrash = new WebAssembly.RuntimeError('memory access out of bounds');
    const secondCrash = new WebAssembly.RuntimeError('memory access out of bounds');
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (sql.includes('TRIGGER_CRASH')) throw firstCrash;
      },
    });
    const rt2 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (sql.includes('TRIGGER_CRASH')) throw secondCrash;
      },
    });
    const rt3 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2).mockResolvedValueOnce(rt3);

    const service = new SqlTableService();
    await service.loadFromChat();

    const executeQueryRecoverable = (service as any).executeQueryRecoverable_ACU;
    expect(typeof executeQueryRecoverable).toBe('function');

    await expect(
      executeQueryRecoverable.call(service, "SELECT * FROM wupinbiao WHERE name = 'TRIGGER_CRASH'"),
    ).rejects.toThrow('memory access out of bounds');

    // 只重建了 1 次（总计 2 次 initSqlJs），未进入第 3 次重建循环
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(service.isReady()).toBe(false);
    service.dispose();
  });

  it('普通 SQL 错误与行列越界不触发重建也不重试', async () => {
    const persisted = createPersistedTableData([['1', '铁剑']]);
    h.mergeAll.mockResolvedValue(JSON.parse(JSON.stringify(persisted)));

    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (sql.includes('ROW_OOB')) throw new RangeError('row index out of bounds');
      },
    });
    h.initSqlJs.mockResolvedValueOnce(rt1);

    const service = new SqlTableService();
    await service.loadFromChat();

    const executeQueryRecoverable = (service as any).executeQueryRecoverable_ACU;
    const applyRecoverable = (service as any).applyEditsWithSystemRowIdsRecoverable_ACU;
    expect(typeof executeQueryRecoverable).toBe('function');
    expect(typeof applyRecoverable).toBe('function');

    // 普通 SQL 错误（含欺骗性字面量）
    await expect(
      applyRecoverable.call(
        service,
        ["INSERT INTO nonexistent_tbl (name) VALUES ('memory access out of bounds');"],
        'standard',
      ),
    ).rejects.toThrow();

    // 行列越界 RangeError
    await expect(
      executeQueryRecoverable.call(service, "SELECT * FROM wupinbiao WHERE name = 'ROW_OOB'"),
    ).rejects.toThrow(RangeError);

    expect(h.initSqlJs).toHaveBeenCalledTimes(1);
    expect(h.mergeAll).toHaveBeenCalledTimes(1);
    expect(service.isReady()).toBe(true);
    service.dispose();
  });

  it('并发操作同时遇到崩溃时只重建一次', async () => {
    const persisted = createPersistedTableData([['1', '铁剑']]);
    h.mergeAll.mockResolvedValue(JSON.parse(JSON.stringify(persisted)));

    let armCrash = false;
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (armCrash && sql.includes('CONCURRENT_READ')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2Deferred = createDeferred<any>();
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    const service = new SqlTableService();
    await service.loadFromChat();
    armCrash = true;

    const executeQueryRecoverable = (service as any).executeQueryRecoverable_ACU;
    expect(typeof executeQueryRecoverable).toBe('function');

    const p1 = executeQueryRecoverable.call(service, "SELECT name FROM wupinbiao WHERE 'CONCURRENT_READ' = 'CONCURRENT_READ'");
    const p2 = executeQueryRecoverable.call(service, "SELECT name FROM wupinbiao WHERE 'CONCURRENT_READ' = 'CONCURRENT_READ'");
    const p3 = executeQueryRecoverable.call(service, "SELECT name FROM wupinbiao WHERE 'CONCURRENT_READ' = 'CONCURRENT_READ'");

    rt2Deferred.resolve(rt2);
    const results = await Promise.all([p1, p2, p3]);

    expect(results).toHaveLength(3);
    for (const r of results) {
      expect(r.values).toEqual([['铁剑']]);
    }
    // 共享运行时和聊天重建均只发生 1 次（总计 2 次 initSqlJs、2 次 mergeAll）
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(h.mergeAll).toHaveBeenCalledTimes(2);
    service.dispose();
  });

  it('重建期间切换聊天时，中止恢复且绝不把旧聊天数据载入或写入新聊天', async () => {
    const oldChatData = createPersistedTableData([['1', '旧聊天绝密物品_OLD_CHAT']]);
    h.mergeAll.mockResolvedValue(JSON.parse(JSON.stringify(oldChatData)));

    let armCrash = false;
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (armCrash && sql.includes('TRIGGER_SWITCH')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2Deferred = createDeferred<any>();
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    const service = new SqlTableService();
    await service.loadFromChat();
    armCrash = true;

    // 开始在 chat-alpha 上操作并触发崩溃与重建挂起
    const executeQueryRecoverable = (service as any).executeQueryRecoverable_ACU;
    expect(typeof executeQueryRecoverable).toBe('function');
    const pending = executeQueryRecoverable.call(service, "SELECT * FROM wupinbiao WHERE name = 'TRIGGER_SWITCH'");

    // 重建挂起期间用户切换到 chat-beta，并把新聊天的视图置为新聊天的数据
    const newChatView = createPersistedTableData([['10', '新聊天数据_NEW_CHAT']]);
    h.chatFileIdentifier = 'chat-beta';
    h.currentJsonTableData = newChatView;
    h.publishNameMapper.mockClear();

    rt2Deferred.resolve(rt2);
    await expect(pending).rejects.toThrow(/聊天|切换|aborted/i);

    // 旧聊天数据绝没有覆盖新聊天视图，也绝没有为新聊天发布旧聊天的 NameMapper
    expect(h.currentJsonTableData).toBe(newChatView);
    expect(h.publishNameMapper).not.toHaveBeenCalled();
    expect(service.isReady()).toBe(false);
    service.dispose();
  });

  it('applySqlEditsToTableDataSnapshot_ACU 遇 wasm 崩溃后重建并只重试一次且数据不重复', async () => {
    const baseData = createPersistedTableData([['1', '药水']]);
    let crashedOnce = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (!crashedOnce && sql.includes('盾牌')) {
          crashedOnce = true;
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const res = await applySqlEditsToTableDataSnapshot_ACU(
      "INSERT INTO wupinbiao (name) VALUES ('盾牌');",
      baseData as any,
    );

    expect(res.success).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    const rows = res.workingData!.sheet_items.content.slice(1);
    expect(rows).toHaveLength(2);
    expect(rows.map((r: any[]) => r[1])).toEqual(['药水', '盾牌']);
  });

  it('applySqlEditsToTableDataSnapshot_ACU 与 applyParameterizedSqlMutationToTableDataSnapshot_ACU：普通错误不重建，二次崩溃停止', async () => {
    const baseData = createPersistedTableData([['1', '药水']]);
    const rt1 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1);

    const badSqlRes = await applySqlEditsToTableDataSnapshot_ACU(
      "INSERT INTO nonexistent_tbl (name) VALUES ('memory access out of bounds');",
      baseData as any,
    );
    expect(badSqlRes.success).toBe(false);
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    // 二次仍崩溃：重建一次后停止，返回原始原因
    resetSqliteRuntimeCacheForTests_ACU();
    h.initSqlJs.mockReset();
    const crashRt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (sql.includes('UPDATE')) throw new WebAssembly.RuntimeError('memory access out of bounds');
      },
    });
    const crashRt2 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (sql.includes('UPDATE')) throw new WebAssembly.RuntimeError('memory access out of bounds');
      },
    });
    const unusedRt3 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(crashRt1).mockResolvedValueOnce(crashRt2).mockResolvedValueOnce(unusedRt3);

    const paramRes = await applyParameterizedSqlMutationToTableDataSnapshot_ACU(
      'UPDATE wupinbiao SET name = ? WHERE row_id = 1',
      ['强效药水'],
      baseData as any,
    );
    expect(paramRes.success).toBe(false);
    expect(paramRes.error).toContain('memory access out of bounds');
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
  });

  it('loadFromData 中 SyncBridge 丢失 cause 包装的 wasm 崩溃也能识别、重建并只重试一次', async () => {
    const baseData = createPersistedTableData([['1', '长弓']]);
    let crashedInHydrate = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (!crashedInHydrate && sql.includes('长弓')) {
          crashedInHydrate = true;
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const service = new SqlTableService();
    const loaded = await service.loadFromData(baseData as any);

    expect(loaded.error).toBeUndefined();
    expect(loaded.loaded).toBe(true);
    expect(service.isReady()).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(service.executeQuery('SELECT name FROM wupinbiao').values).toEqual([['长弓']]);
    service.dispose();
  });

  it('跨多个 SqlTableService 实例并发遇到崩溃时，共用 wasm 运行时只重建一次', async () => {
    const dataA = createPersistedTableData([['1', '物品A']]);
    const dataB = createPersistedTableData([['2', '物品B']]);
    let armCrash = false;
    const rt1 = await createWrappedRealRuntime({
      onExec: (sql) => {
        if (armCrash && sql.includes('CROSS_INSTANCE')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2Deferred = createDeferred<any>();
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    const serviceA = new SqlTableService({ isolatedRuntime: true });
    const serviceB = new SqlTableService({ isolatedRuntime: true });
    await Promise.all([serviceA.loadFromData(dataA as any), serviceB.loadFromData(dataB as any)]);
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    armCrash = true;
    const pA = serviceA.executeQueryRecoverable_ACU("SELECT name FROM wupinbiao WHERE 'CROSS_INSTANCE' = 'CROSS_INSTANCE'");
    const pB = serviceB.executeQueryRecoverable_ACU("SELECT name FROM wupinbiao WHERE 'CROSS_INSTANCE' = 'CROSS_INSTANCE'");

    rt2Deferred.resolve(rt2);
    const [rA, rB] = await Promise.all([pA, pB]);

    expect(rA.values).toEqual([['物品A']]);
    expect(rB.values).toEqual([['物品B']]);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    serviceA.dispose();
    serviceB.dispose();
  });

  it('在 mergeAllIndependentTables_ACU 回放挂起期间切换隔离域时，中止恢复且绝不写入新域', async () => {
    const oldData = createPersistedTableData([['1', '旧隔离域数据']]);
    const replayDeferred = createDeferred<any>();
    h.mergeAll.mockResolvedValueOnce(JSON.parse(JSON.stringify(oldData))).mockImplementationOnce(() => replayDeferred.promise);

    let armCrash = false;
    const rt1 = await createWrappedRealRuntime({
      onRun: (sql) => {
        if (armCrash && sql.includes('NEW_ROW')) {
          throw new WebAssembly.RuntimeError('memory access out of bounds');
        }
      },
    });
    const rt2 = await createWrappedRealRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const service = new SqlTableService();
    await service.loadFromChat();
    armCrash = true;

    const pending = service.executeMutationRecoverable_ACU("INSERT INTO wupinbiao (row_id, name) VALUES (2, 'NEW_ROW')");

    // 等待重建进入 mergeAllIndependentTables_ACU
    await new Promise(resolve => setTimeout(resolve, 10));
    const newIsoView = createPersistedTableData([['99', '新隔离域数据']]);
    h.isolationKey = 'iso-beta';
    h.currentJsonTableData = newIsoView;
    h.publishNameMapper.mockClear();

    replayDeferred.resolve(JSON.parse(JSON.stringify(oldData)));
    await expect(pending).rejects.toBeInstanceOf(SqliteWasmRecoveryAbortedError_ACU);
    expect(h.currentJsonTableData).toBe(newIsoView);
    expect(h.publishNameMapper).not.toHaveBeenCalled();
    expect(service.isReady()).toBe(false);
    service.dispose();
  });
});
