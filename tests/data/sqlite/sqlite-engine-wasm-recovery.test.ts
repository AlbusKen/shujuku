// @vitest-environment node
/**
 * tests/data/sqlite/sqlite-engine-wasm-recovery.test.ts
 * 步骤 2C：sql.js wasm 运行时崩溃识别、穿透包装、废弃所有实例与并发单飞重建
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const h = vi.hoisted(() => ({
  initSqlJs: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  logError_ACU: vi.fn(),
}));

vi.mock('sql.js/dist/sql-wasm.js', () => ({
  default: h.initSqlJs,
}));

import * as sqliteEngineModule from '../../../src/data/sqlite/sqlite-engine';
import { resetSqliteRuntimeCacheForTests_ACU, SqliteEngine } from '../../../src/data/sqlite/sqlite-engine';
import { logError_ACU, logWarn_ACU } from '../../../src/shared/utils';

interface FakeDbOptions {
  onRun?: (sql: string, params?: any) => void;
  onExec?: (sql: string, params?: any) => any[];
  onClose?: () => void;
  onExport?: () => Uint8Array;
}

function createFakeRuntime(options: FakeDbOptions = {}) {
  const dbInstances: any[] = [];
  const Database = vi.fn(function (this: any) {
    this.closed = false;
    this.run = vi.fn((sql: string, params?: any) => {
      options.onRun?.(sql, params);
    });
    this.exec = vi.fn((sql: string, params?: any) => {
      if (options.onExec) return options.onExec(sql, params);
      return [];
    });
    this.getRowsModified = vi.fn(() => 1);
    this.export = vi.fn(() => options.onExport ? options.onExport() : new Uint8Array([1, 2, 3]));
    this.close = vi.fn(() => {
      this.closed = true;
      options.onClose?.();
    });
    dbInstances.push(this);
  }) as any;
  const runtime: any = {
    Database,
    dbInstances,
    stackSave: vi.fn(() => 1024),
    stackRestore: vi.fn(),
  };
  return runtime;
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
  resetSqliteRuntimeCacheForTests_ACU();
  const wasm = readFileSync(join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
  (globalThis as any).__ACU_SQLITE_WASM_BASE64__ = wasm.toString('base64');
  (globalThis as any).__ACU_SQLITE_ENGINE__ = 'wasm';
});

afterEach(() => {
  resetSqliteRuntimeCacheForTests_ACU();
  delete (globalThis as any).__ACU_SQLITE_WASM_BASE64__;
  delete (globalThis as any).__ACU_SQLITE_ENGINE__;
  vi.restoreAllMocks();
});

describe('SqliteEngine 2C: wasm 运行时崩溃识别与共用运行时废弃重建', () => {
  it('精准识别直接与被包装的 wasm 崩溃，并拒绝普通 SQL 错误与行列越界', () => {
    const isCrash = (sqliteEngineModule as any).isSqliteWasmCrashError_ACU;
    const extractCause = (sqliteEngineModule as any).extractSqliteWasmCrashCause_ACU;
    expect(typeof isCrash).toBe('function');
    expect(typeof extractCause).toBe('function');

    const directWasm = new WebAssembly.RuntimeError('memory access out of bounds');
    expect(isCrash(directWasm)).toBe(true);
    expect(extractCause(directWasm)).toBe(directWasm);

    const wrappedWasm = new Error('第 2 条语句失败: INSERT INTO t VALUES (1) → memory access out of bounds');
    Object.defineProperty(wrappedWasm, 'cause', { value: directWasm, configurable: true });
    expect(isCrash(wrappedWasm)).toBe(true);
    expect(extractCause(wrappedWasm)).toBe(directWasm);

    const abortedErr = new Error('Aborted(OOM)');
    expect(isCrash(abortedErr)).toBe(true);

    // 普通 SQL 错误（包括 SQL 字面量包含 "memory access out of bounds"）不得触发
    const sqlUnique = new Error('UNIQUE constraint failed: items.code');
    const wrappedSqlWithDeceptiveText = new Error(
      "第 1 条语句失败: INSERT INTO t VALUES ('memory access out of bounds') → UNIQUE constraint failed: items.code",
    );
    Object.defineProperty(wrappedSqlWithDeceptiveText, 'cause', { value: sqlUnique, configurable: true });
    expect(isCrash(sqlUnique)).toBe(false);
    expect(isCrash(wrappedSqlWithDeceptiveText)).toBe(false);
    expect(isCrash(new Error('no such table: missing_tbl'))).toBe(false);
    expect(isCrash(new Error('near "memory access out of bounds": syntax error'))).toBe(false);

    // 行号、列号越界和 JS RangeError 不得触发
    expect(isCrash(new RangeError('Index out of bounds'))).toBe(false);
    expect(isCrash(new RangeError('Offset is outside the bounds of the DataView'))).toBe(false);
    expect(isCrash(new RangeError('Invalid array length'))).toBe(false);
    expect(isCrash(new Error('row index out of bounds: 5'))).toBe(false);
    expect(isCrash(new Error('column index out of bounds: 9'))).toBe(false);
    expect(isCrash(new Error('行号越界: row 5 out of bounds'))).toBe(false);
  });

  it('runBatch 包装错误保留原始 cause，遇 wasm 崩溃时废弃共用运行时及其上所有数据库实例，且 close 二次报错不掩盖原始错误', async () => {
    const wasmCrash = new WebAssembly.RuntimeError('memory access out of bounds');
    let shouldCrash = false;
    const rt1 = createFakeRuntime({
      onRun: (sql) => {
        if (shouldCrash && sql.includes('INSERT')) throw wasmCrash;
      },
      onClose: () => {
        throw new Error('close failed on corrupted wasm heap');
      },
    });
    const rt2 = createFakeRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockResolvedValueOnce(rt2);

    const engineA = new SqliteEngine();
    const engineB = new SqliteEngine();
    await Promise.all([engineA.init(), engineB.init()]);
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);
    expect(engineA.isReady).toBe(true);
    expect(engineB.isReady).toBe(true);

    shouldCrash = true;
    let caught: any = null;
    try {
      engineA.runBatch(["INSERT INTO t VALUES ('绝密敏感单元格_SECRET_ROW')"]);
    } catch (err) {
      caught = err;
    }

    // 原始原因未被 close 二次报错掩盖，且可穿透 runBatch 包装读取 cause
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toContain('第 1 条语句失败');
    expect(caught.cause).toBe(wasmCrash);
    expect((sqliteEngineModule as any).isSqliteWasmCrashError_ACU(caught)).toBe(true);

    // 共用运行时上的所有旧数据库实例均被立即废弃，不可继续使用
    expect(engineA.isReady).toBe(false);
    expect(engineB.isReady).toBe(false);
    expect(() => engineA.query('SELECT 1')).toThrow();
    expect(() => engineB.query('SELECT 1')).toThrow();

    // 崩溃日志不包含表格内容
    const allLogs = [
      ...vi.mocked(logError_ACU).mock.calls,
      ...vi.mocked(logWarn_ACU).mock.calls,
    ].flat().map(String).join('\n');
    expect(allLogs).not.toContain('绝密敏感单元格_SECRET_ROW');

    // 新实例重新初始化会重建新的共用运行时
    const engineC = new SqliteEngine();
    await engineC.init();
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(engineC.isReady).toBe(true);
    engineC.dispose();
  });

  it('query 遭遇 wasm 崩溃时，stackRestore 二次报错不得掩盖原始崩溃错误', async () => {
    const wasmCrash = new WebAssembly.RuntimeError('memory access out of bounds');
    const rt1 = createFakeRuntime({
      onExec: () => {
        throw wasmCrash;
      },
    });
    rt1.stackRestore.mockImplementation(() => {
      throw new Error('stackRestore corrupted');
    });
    h.initSqlJs.mockResolvedValueOnce(rt1);

    const engine = new SqliteEngine();
    await engine.init();

    let caught: unknown;
    try {
      engine.query("SELECT 'SECRET_CELL_QUERY' FROM t");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBe(wasmCrash);
    expect(engine.isReady).toBe(false);
  });

  it('并发遇到同一代运行时崩溃时，recoverSharedSqliteRuntimeAfterCrash_ACU 只重建一次', async () => {
    const recover = (sqliteEngineModule as any).recoverSharedSqliteRuntimeAfterCrash_ACU;
    expect(typeof recover).toBe('function');

    const rt1 = createFakeRuntime();
    const rt2Deferred = createDeferred<any>();
    const rt2 = createFakeRuntime();
    h.initSqlJs.mockResolvedValueOnce(rt1).mockImplementationOnce(() => rt2Deferred.promise);

    const engineA = new SqliteEngine();
    const engineB = new SqliteEngine();
    await Promise.all([engineA.init(), engineB.init()]);
    const gen1 = (engineA as any).getRuntimeGeneration_ACU();

    const crash = new WebAssembly.RuntimeError('memory access out of bounds');
    const p1 = recover(crash, gen1);
    const p2 = recover(crash, gen1);
    const p3 = recover(crash, gen1);

    rt2Deferred.resolve(rt2);
    const [g1, g2, g3] = await Promise.all([p1, p2, p3]);

    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
    expect(g1).toBeGreaterThan(gen1);
    expect(g2).toBe(g1);
    expect(g3).toBe(g1);

    // 迟到携带旧世代号的调用不再触发新一轮重建
    const g4 = await recover(crash, gen1);
    expect(g4).toBe(g1);
    expect(h.initSqlJs).toHaveBeenCalledTimes(2);
  });

  it('普通 SQL 错误与 RangeError 不废弃共用运行时，其他实例继续正常工作', async () => {
    const rt1 = createFakeRuntime({
      onRun: (sql) => {
        if (sql.includes('BAD_SQL')) throw new Error('UNIQUE constraint failed: t.id');
        if (sql.includes('RANGE_ERR')) throw new RangeError('Index out of bounds');
      },
    });
    h.initSqlJs.mockResolvedValueOnce(rt1);

    const engineA = new SqliteEngine();
    const engineB = new SqliteEngine();
    await Promise.all([engineA.init(), engineB.init()]);

    expect(() => engineA.runBatch(['INSERT INTO t VALUES (1) -- BAD_SQL'])).toThrow('第 1 条语句失败');
    expect(() => engineA.run('UPDATE t SET x = 1 -- RANGE_ERR')).toThrow(RangeError);

    expect(engineA.isReady).toBe(true);
    expect(engineB.isReady).toBe(true);
    expect(h.initSqlJs).toHaveBeenCalledTimes(1);

    engineA.dispose();
    engineB.dispose();
  });
});
