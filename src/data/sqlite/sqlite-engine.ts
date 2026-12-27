/**
 * data/sqlite/sqlite-engine.ts — SQLite 运行时引擎
 *
 * 管理 sql.js 的 Database 实例生命周期。
 * 职责：
 * - 初始化 sql.js（从 npm 包本地引入）
 * - 创建/销毁内存数据库
 * - 提供 query/run/runBatch 的薄封装
 * - 不涉及业务逻辑（业务逻辑在 sync-bridge.ts 和 schema-mapper.ts）
 */

// 引擎选择由构建开关 ACU_SQLITE_ENGINE 决定（rollup 把占位符替换为具体模块）：
//   wasm（默认）：sql.js/dist/sql-wasm.js + sql-wasm.wasm 以 base64 内联进单文件产物，
//                运行时解码为 wasmBinary 交给 emscripten（无外部 wasm fetch）；
//   asm（回滚）：sql.js/dist/sql-asm-memory-growth.js（纯 JS，无 wasm）。
import initSqlJs from '__ACU_SQLITE_ENGINE_IMPORT__';
import { logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { resolveSqlWasmUrl_ACU } from './sql-wasm-locator';

/** 列信息（PRAGMA table_info 返回的结构） */
export interface ColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: boolean;
  dflt_value: string | null;
  pk: boolean;
}

/** SELECT 查询结果 */
export interface QueryResult {
  columns: string[];
  values: SqlJsValueType[][];
}

/** 查询执行诊断选项 */
export interface SqliteQueryOptions_ACU {
  suppressErrorLog?: boolean;
}

/** INSERT/UPDATE/DELETE 执行结果 */
export interface MutationResult {
  changes: number;
}

/** 批量执行结果 */
export interface BatchResult<T = void> {
  totalChanges: number;
  finalizeResult?: T;
}

/**
 * SQLite 运行时（sql.js/wasm）不可用。
 * 语义边界：只表示「引擎起不来」，不表示 DDL/数据非法。
 * 上层据此分类与降级（如 T5 preflight、T6 改表助手环境失败），
 * 绝不能用文案匹配替代本类型判定。
 * 范式参考 sheet-identity.ts:48 PhysicalTableNameCollisionError_ACU。
 */
export class SqliteRuntimeUnavailableError_ACU extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SqliteRuntimeUnavailableError_ACU';
    this.cause = cause;
  }
}

/**
 * 模块级 sql.js 运行时单例与世代管理。
 * 每次回放都会 new SqliteEngine()；若运行时只挂在实例上，每个实例都会重新解码
 * 内联 wasm base64 并重新走 initSqlJs。运行时本身无状态（Database 才有状态），
 * 因此全进程共享一份：成功后永久复用，失败时清空 Promise 以便下次重试；
 * 仅当检测到 wasm 运行时崩溃（如 memory access out of bounds）时，废弃当前世代
 * 共用运行时及其上所有 Database 实例，并按世代单飞重建。
 */
interface SharedSqlJsRuntimeEntry_ACU {
  readonly generation: number;
  readonly runtime: SqlJsStatic;
  readonly engines: Set<SqliteEngine>;
  invalidated: boolean;
  crashCause?: unknown;
}

const EXCLUDED_NON_WASM_ERROR_NAMES_ACU = new Set([
  'RangeError',
  'TypeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
  'EvalError',
]);

/** 严格匹配纯 WebAssembly trap 或 Emscripten abort 原文（不含任意 "out of bounds" 子串）。 */
const STRICT_RAW_WASM_CRASH_MESSAGE_PATTERN_ACU = /^(?:Aborted\(|(?:RuntimeError:\s*)?(?:memory access out of bounds|out of bounds memory access|unreachable(?:\s+executed)?|table index is out of bounds|indirect call to null|indirect call signature mismatch|null function or function signature mismatch|integer divide by zero|integer overflow|float unrepresentable in integer range|call stack exhausted|wasm\s+function\s+signature\s+mismatch)$)/i;

const WASM_RUNTIME_ERROR_TRAP_HINT_PATTERN_ACU = /Aborted\(|memory access out of bounds|out of bounds memory access|unreachable|table index is out of bounds|indirect call|integer divide by zero|integer overflow|float unrepresentable|call stack exhausted|wasm/i;

const WASM_STACK_HINT_PATTERN_ACU = /wasm-function|\.wasm\b|wasm:\/\/wasm/i;

const RUN_BATCH_WRAPPED_MESSAGE_PATTERN_ACU = /^第\s+\d+\s+条语句失败:\s*[\s\S]*\s→\s(.+)$/;

function attachErrorCause_ACU<T extends Error>(error: T, cause: unknown): T {
  if (cause !== undefined && !('cause' in error)) {
    Object.defineProperty(error, 'cause', {
      value: cause,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return error;
}

function isNativeWebAssemblyRuntimeError_ACU(error: unknown): boolean {
  return typeof WebAssembly !== 'undefined'
    && typeof WebAssembly.RuntimeError === 'function'
    && error instanceof WebAssembly.RuntimeError;
}

function isExcludedStandardJsError_ACU(error: unknown): boolean {
  if (
    error instanceof RangeError
    || error instanceof TypeError
    || error instanceof SyntaxError
    || error instanceof ReferenceError
    || error instanceof URIError
    || error instanceof EvalError
  ) {
    return true;
  }
  if (error instanceof Error && EXCLUDED_NON_WASM_ERROR_NAMES_ACU.has(error.name)) {
    return true;
  }
  return false;
}

function isRawWasmCrashLeaf_ACU(error: unknown): boolean {
  if (isNativeWebAssemblyRuntimeError_ACU(error)) return true;
  if (isExcludedStandardJsError_ACU(error)) return false;

  if (typeof error === 'string') {
    return STRICT_RAW_WASM_CRASH_MESSAGE_PATTERN_ACU.test(error.trim());
  }
  if (!error || typeof error !== 'object') return false;

  const maybeError = error as { name?: unknown; message?: unknown; stack?: unknown };
  const name = typeof maybeError.name === 'string' ? maybeError.name : '';
  const message = typeof maybeError.message === 'string' ? maybeError.message.trim() : '';
  const stack = typeof maybeError.stack === 'string' ? maybeError.stack : '';

  if (EXCLUDED_NON_WASM_ERROR_NAMES_ACU.has(name)) return false;
  if (name === 'RuntimeError') {
    return WASM_RUNTIME_ERROR_TRAP_HINT_PATTERN_ACU.test(message) || WASM_STACK_HINT_PATTERN_ACU.test(stack);
  }
  if (error instanceof Error && name === 'Error') {
    return STRICT_RAW_WASM_CRASH_MESSAGE_PATTERN_ACU.test(message);
  }
  return false;
}

/**
 * 提取错误链中的原始 wasm 运行时崩溃原因。
 * - 优先沿 error.cause 穿透所有包装层，以原始底层错误为准；
 * - 绝不对普通 SQL 错误、约束冲突、行列越界或 JS RangeError 误报；
 * - 仅在无 cause 的单层 runBatch 遗留包装中检查 "→ " 右侧原始错误段（绝不匹配左侧 SQL 文本）。
 */
export function extractSqliteWasmCrashCause_ACU(error: unknown): unknown | null {
  if (error === null || error === undefined) return null;

  const chain: unknown[] = [];
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && current !== undefined && !visited.has(current)) {
    visited.add(current);
    chain.push(current);
    if (typeof current === 'object' && 'cause' in (current as Record<string, unknown>)) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }

  // 从最内层原始错误向外检查结构化 wasm 运行时崩溃。
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const node = chain[i];
    if (isNativeWebAssemblyRuntimeError_ACU(node)) return node;
  }

  const innermost = chain[chain.length - 1];
  if (isRawWasmCrashLeaf_ACU(innermost)) return innermost;

  // 若存在 cause 链，说明外层是包装器；内层原始错误不是 wasm 崩溃，则直接返回 null，
  // 绝不因外层 SQL 语句中含敏感字面量而误判。
  if (chain.length > 1) return null;

  // 兜底：无 cause 的单层 runBatch 包装文案，只检查 "→ " 之后的原始引擎错误段。
  if (error instanceof Error && !isExcludedStandardJsError_ACU(error)) {
    const wrappedMatch = error.message.match(RUN_BATCH_WRAPPED_MESSAGE_PATTERN_ACU);
    if (wrappedMatch) {
      const trailingReason = wrappedMatch[1].trim();
      if (STRICT_RAW_WASM_CRASH_MESSAGE_PATTERN_ACU.test(trailingReason)) {
        return error;
      }
    }
  }

  return null;
}

/** 判断错误（含包装后的 cause 链）是否属于 sql.js wasm 运行时崩溃。 */
export function isSqliteWasmCrashError_ACU(error: unknown): boolean {
  return extractSqliteWasmCrashCause_ACU(error) !== null;
}

/** 生成不含 SQL 与表格内容的脱敏错误摘要，用于崩溃/重建/重试日志。 */
export function formatSqliteWasmCrashReasonForLog_ACU(error: unknown): string {
  const cause = extractSqliteWasmCrashCause_ACU(error) ?? error;
  if (cause instanceof Error) {
    const name = cause.name || 'Error';
    const rawMsg = String(cause.message || '').trim();
    const wrappedMatch = rawMsg.match(RUN_BATCH_WRAPPED_MESSAGE_PATTERN_ACU);
    const safeMsg = (wrappedMatch ? wrappedMatch[1].trim() : rawMsg).slice(0, 120);
    return safeMsg ? `${name}: ${safeMsg}` : name;
  }
  if (typeof cause === 'string') return cause.trim().slice(0, 120) || 'unknown_string_error';
  return 'unknown_wasm_crash';
}

let sharedRuntimeGenerationSeq_ACU = 0;
let sharedSqlJsRuntimeEntry_ACU: SharedSqlJsRuntimeEntry_ACU | null = null;
let sharedSqlJsInitPromise_ACU: Promise<SharedSqlJsRuntimeEntry_ACU> | null = null;
let sharedSqlJsRecoveryFlight_ACU: {
  readonly failedGeneration: number;
  readonly promise: Promise<number>;
} | null = null;

/** 返回当前健康共用 sql.js 运行时的世代号（未初始化或已废弃时返回 0）。 */
export function getSharedSqliteRuntimeGeneration_ACU(): number {
  if (!sharedSqlJsRuntimeEntry_ACU || sharedSqlJsRuntimeEntry_ACU.invalidated) return 0;
  return sharedSqlJsRuntimeEntry_ACU.generation;
}

function buildSqliteInitConfig_ACU(): Parameters<typeof initSqlJs>[0] {
  const config: Parameters<typeof initSqlJs>[0] = {
    locateFile: (file: string) => resolveSqlWasmUrl_ACU(file),
  };
  // 注意：此处必须是字面量成员访问，rollup replace 才能精确替换并注入 base64。
  const inlineBase64 = (globalThis as any).__ACU_SQLITE_WASM_BASE64__;
  if (typeof inlineBase64 === 'string' && inlineBase64.length > 0) {
    try {
      config.wasmBinary = decodeInlineWasmBase64_ACU(inlineBase64);
      logDebug_ACU(`[SQLite引擎] 使用内联 wasmBinary (${config.wasmBinary.byteLength} bytes)`);
    } catch (e: any) {
      throw new SqliteRuntimeUnavailableError_ACU(
        `内联 wasm base64 解码失败: ${e?.message || String(e)}`,
        e,
      );
    }
    return config;
  }
  // 无内联常量：只有 asm 引擎（纯 JS）允许走 locateFile；wasm 引擎必须内联。
  const engineName = String((globalThis as any).__ACU_SQLITE_ENGINE__ ?? '').toLowerCase();
  if (engineName === 'wasm') {
    throw new SqliteRuntimeUnavailableError_ACU(
      'wasm 引擎缺少内联 wasm（globalThis.__ACU_SQLITE_WASM_BASE64__ 未注入）。' +
      '单文件产物必须由构建期注入 base64 wasm；请检查 rollup replace 配置。',
    );
  }
  return config;
}

async function initializeSharedRuntimeEntry_ACU(): Promise<SharedSqlJsRuntimeEntry_ACU> {
  if (sharedSqlJsRuntimeEntry_ACU && !sharedSqlJsRuntimeEntry_ACU.invalidated) {
    return sharedSqlJsRuntimeEntry_ACU;
  }

  // [6.7.2] 检测 sql.js 是否可用（CDN @require 可能加载失败）
  if (typeof initSqlJs !== 'function') {
    throw new SqliteRuntimeUnavailableError_ACU(
      'sql.js 引擎未加载：initSqlJs 函数不存在。' +
      '请检查构建产物是否正确打包 sql-wasm.js 与内联 wasm（base64），' +
      '或 CDN 是否可达。',
    );
  }

  if (!sharedSqlJsInitPromise_ACU) {
    sharedSqlJsInitPromise_ACU = (async () => {
      try {
        logDebug_ACU('[SQLite引擎] 正在初始化 sql.js...');
        const runtime = await initSqlJs(buildSqliteInitConfig_ACU());
        const entry: SharedSqlJsRuntimeEntry_ACU = {
          generation: ++sharedRuntimeGenerationSeq_ACU,
          runtime,
          engines: new Set<SqliteEngine>(),
          invalidated: false,
        };
        logDebug_ACU(`[SQLite引擎] sql.js 初始化成功 (generation=${entry.generation})`);
        return entry;
      } catch (e: any) {
        logError_ACU('[SQLite引擎] sql.js 初始化失败:', e?.message || String(e));
        // 仅「引擎起不来」抛结构化类型；SQL 语义错误（_ensureDb/query/run 抛出的）
        // 不得改类，仍按普通 Error 传播（语义边界见 SqliteRuntimeUnavailableError_ACU）。
        throw new SqliteRuntimeUnavailableError_ACU(
          `sql.js 初始化失败: ${e?.message || String(e)}`,
          e,
        );
      }
    })();
  }

  const pending = sharedSqlJsInitPromise_ACU;
  try {
    const entry = await pending;
    if (sharedSqlJsInitPromise_ACU === pending) {
      sharedSqlJsRuntimeEntry_ACU = entry;
      sharedSqlJsInitPromise_ACU = null;
    }
    return entry;
  } catch (error) {
    // 只清理本次失败的 Promise；若期间已被重置/替换，不覆盖新的初始化。
    if (sharedSqlJsInitPromise_ACU === pending) sharedSqlJsInitPromise_ACU = null;
    throw error;
  }
}

/**
 * 废弃已崩溃的共用 sql.js 运行时及其上的全部数据库实例。
 * 清理旧实例时的二次报错仅记日志，绝不抛出也不掩盖原始崩溃错误。
 */
export function invalidateSharedSqliteRuntime_ACU(
  cause: unknown,
  targetEntry?: SharedSqlJsRuntimeEntry_ACU | null,
): number {
  const entry = targetEntry ?? sharedSqlJsRuntimeEntry_ACU;
  if (!entry) {
    sharedSqlJsInitPromise_ACU = null;
    return 0;
  }
  if (entry.invalidated) return entry.generation;

  entry.invalidated = true;
  entry.crashCause = cause;
  if (sharedSqlJsRuntimeEntry_ACU === entry) {
    sharedSqlJsRuntimeEntry_ACU = null;
  }
  sharedSqlJsInitPromise_ACU = null;

  const engines = Array.from(entry.engines);
  entry.engines.clear();

  logError_ACU(
    `[SQLite引擎] 检测到 wasm 运行时崩溃，废弃共用运行时及所有数据库实例 (generation=${entry.generation}, instances=${engines.length}, reason=${formatSqliteWasmCrashReasonForLog_ACU(cause)})`,
  );

  for (const engine of engines) {
    engine._invalidateForRuntimeCrash_ACU(cause, entry.generation);
  }
  return entry.generation;
}

/**
 * 崩溃后单飞重建共用 sql.js 运行时。
 * 并发调用针对同一崩溃世代（或已升级到更新世代时）只重建一次。
 */
export async function recoverSharedSqliteRuntimeAfterCrash_ACU(
  cause: unknown,
  failedGeneration?: number,
): Promise<number> {
  const currentEntry = sharedSqlJsRuntimeEntry_ACU;
  if (
    failedGeneration !== undefined
    && currentEntry
    && !currentEntry.invalidated
    && currentEntry.generation > failedGeneration
  ) {
    logDebug_ACU(
      `[SQLite引擎] 共用运行时已由并发恢复升级到更新世代，复用现状 (failedGeneration=${failedGeneration}, currentGeneration=${currentEntry.generation})`,
    );
    return currentEntry.generation;
  }

  if (
    sharedSqlJsRecoveryFlight_ACU
    && (failedGeneration === undefined || sharedSqlJsRecoveryFlight_ACU.failedGeneration >= failedGeneration)
  ) {
    logDebug_ACU(
      `[SQLite引擎] 合并并发 wasm 运行时重建请求 (failedGeneration=${sharedSqlJsRecoveryFlight_ACU.failedGeneration})`,
    );
    return await sharedSqlJsRecoveryFlight_ACU.promise;
  }

  const effectiveFailedGen = failedGeneration ?? (currentEntry?.generation ?? sharedRuntimeGenerationSeq_ACU);
  if (currentEntry && (failedGeneration === undefined || currentEntry.generation <= failedGeneration)) {
    invalidateSharedSqliteRuntime_ACU(cause, currentEntry);
  } else {
    sharedSqlJsInitPromise_ACU = null;
  }

  const flightPromise = (async () => {
    logWarn_ACU(
      `[SQLite引擎] 开始重建 sql.js wasm 运行时 (failedGeneration=${effectiveFailedGen}, reason=${formatSqliteWasmCrashReasonForLog_ACU(cause)})`,
    );
    try {
      const nextEntry = await initializeSharedRuntimeEntry_ACU();
      logWarn_ACU(
        `[SQLite引擎] sql.js wasm 运行时重建成功 (previousGeneration=${effectiveFailedGen}, generation=${nextEntry.generation})`,
      );
      return nextEntry.generation;
    } catch (rebuildError) {
      logError_ACU(
        `[SQLite引擎] sql.js wasm 运行时重建失败 (failedGeneration=${effectiveFailedGen}, reason=${formatSqliteWasmCrashReasonForLog_ACU(rebuildError)})`,
      );
      throw rebuildError;
    }
  })();

  sharedSqlJsRecoveryFlight_ACU = {
    failedGeneration: effectiveFailedGen,
    promise: flightPromise,
  };
  try {
    return await flightPromise;
  } finally {
    if (sharedSqlJsRecoveryFlight_ACU?.promise === flightPromise) {
      sharedSqlJsRecoveryFlight_ACU = null;
    }
  }
}

/** 仅供测试隔离：清空模块级运行时缓存。 */
export function resetSqliteRuntimeCacheForTests_ACU(): void {
  if (sharedSqlJsRuntimeEntry_ACU) {
    const engines = Array.from(sharedSqlJsRuntimeEntry_ACU.engines);
    sharedSqlJsRuntimeEntry_ACU.engines.clear();
    sharedSqlJsRuntimeEntry_ACU.invalidated = true;
    for (const engine of engines) {
      engine.dispose();
    }
  }
  sharedSqlJsRuntimeEntry_ACU = null;
  sharedSqlJsInitPromise_ACU = null;
  sharedSqlJsRecoveryFlight_ACU = null;
  sharedRuntimeGenerationSeq_ACU = 0;
}

export class SqliteEngine {
  private db: SqlJsDatabase | null = null;
  private sqlJs: SqlJsStatic | null = null;
  private runtimeEntry: SharedSqlJsRuntimeEntry_ACU | null = null;
  private _invalidatedByCrash = false;
  private _lastWasmCrash: { cause: unknown; generation: number } | null = null;

  /** 是否已初始化且所属运行时未被废弃 */
  get isReady(): boolean {
    return this.db !== null && this.runtimeEntry !== null && !this.runtimeEntry.invalidated;
  }

  /** 当前实例绑定的共用运行时世代号（崩溃后回退到崩溃世代号）。 */
  getRuntimeGeneration_ACU(): number {
    return this.runtimeEntry?.generation ?? this._lastWasmCrash?.generation ?? 0;
  }

  /** 若本实例因 wasm 运行时崩溃被废弃，返回原始崩溃信息。 */
  getLastWasmCrashInfo_ACU(): { cause: unknown; generation: number } | null {
    return this._lastWasmCrash ? { ...this._lastWasmCrash } : null;
  }

  /**
   * 仅供共用运行时崩溃废弃路径调用：关闭旧 db（忽略二次报错）、解除绑定，
   * 确保旧实例不可继续使用且不掩盖原始错误。
   */
  _invalidateForRuntimeCrash_ACU(cause: unknown, generation: number): void {
    const staleDb = this.db;
    this.db = null;
    this.sqlJs = null;
    this.runtimeEntry = null;
    this._invalidatedByCrash = true;
    this._lastWasmCrash = { cause, generation };
    if (staleDb) {
      try {
        staleDb.close();
      } catch (closeErr) {
        logWarn_ACU(
          `[SQLite引擎] 废弃旧数据库实例时关闭失败（已忽略，不掩盖原始崩溃）: ${formatSqliteWasmCrashReasonForLog_ACU(closeErr)}`,
        );
      }
    }
  }

  private _handleWasmCrash_ACU(operation: string, error: unknown, entryOverride?: SharedSqlJsRuntimeEntry_ACU | null): void {
    const cause = extractSqliteWasmCrashCause_ACU(error) ?? error;
    const entry = entryOverride ?? this.runtimeEntry;
    // 若该世代运行时已被内层或并发调用废弃，严禁再无参废弃全局当前运行时（以免误杀新一代健康运行时）。
    if (entry?.invalidated || (!entry && this._invalidatedByCrash)) {
      return;
    }
    const generation = entry?.generation ?? this._lastWasmCrash?.generation ?? getSharedSqliteRuntimeGeneration_ACU();
    logWarn_ACU(
      `[SQLite引擎] ${operation} 触发 wasm 运行时崩溃 (generation=${generation}, reason=${formatSqliteWasmCrashReasonForLog_ACU(cause)})`,
    );
    if (entry) {
      invalidateSharedSqliteRuntime_ACU(cause, entry);
    } else {
      invalidateSharedSqliteRuntime_ACU(cause);
      this._invalidateForRuntimeCrash_ACU(cause, generation);
    }
  }

  /**
   * 初始化 sql.js 运行时（单一入口，init/loadFromBinary 共用）。
   * - 本实例或模块级已有未废弃运行时直接返回；
   * - 否则复用/创建模块级初始化 Promise，跨实例并发调用只初始化一次；
   * - 失败时把模块级 Promise 置 null 后重抛，保证下次可重试。
   */
  private async initializeRuntime(): Promise<SharedSqlJsRuntimeEntry_ACU> {
    if (this.runtimeEntry && !this.runtimeEntry.invalidated) {
      this.sqlJs = this.runtimeEntry.runtime;
      return this.runtimeEntry;
    }
    let entry = await initializeSharedRuntimeEntry_ACU();
    if (entry.invalidated) {
      entry = await initializeSharedRuntimeEntry_ACU();
    }
    this.runtimeEntry = entry;
    this.sqlJs = entry.runtime;
    return entry;
  }

  /**
   * 初始化 sql.js 并创建空的内存数据库
   * 如果已经初始化过，会先销毁旧实例再重建
   */
  async init(): Promise<void> {
    // 销毁旧实例（如果有）
    this.dispose();
    this._invalidatedByCrash = false;
    this._lastWasmCrash = null;

    // 统一走单一运行时初始化入口（并发安全 + 失败可重试，见 initializeRuntime）
    this.openEmptyDatabase(await this.initializeRuntime());
  }

  /** 在同步事务中用同一已就绪的 WASM 运行时验证候选库，不跨 await 暴露未提交数据。 */
  createSibling(): SqliteEngine {
    this._ensureDb();
    const sibling = new SqliteEngine();
    sibling.openEmptyDatabase(this.runtimeEntry!);
    return sibling;
  }

  private openEmptyDatabase(entry: SharedSqlJsRuntimeEntry_ACU): void {
    this.runtimeEntry = entry;
    this.sqlJs = entry.runtime;

    try {
      // 创建空的内存数据库
      this.db = new entry.runtime.Database();
      entry.engines.add(this);
      logDebug_ACU('[SQLite引擎] 内存数据库已创建');

      // 启用 WAL 模式（内存数据库下无实际效果，但保持语义一致）
      // 启用外键约束
      this.db.run('PRAGMA foreign_keys = ON;');
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('init', e, entry);
      } else {
        this.dispose();
      }
      throw e;
    }
  }

  /**
   * 执行 SELECT 查询，返回列名 + 结果集
   * @param sql SELECT 语句
   * @param params 参数绑定（可选）
   * @returns 查询结果（columns + values）
   * @throws 数据库未初始化或 SQL 语法错误时抛出
   */
  query(sql: string, params?: SqlJsBindParams, options: SqliteQueryOptions_ACU = {}): QueryResult {
    this._ensureDb();
    const entryBefore = this.runtimeEntry;
    // sql.js 1.14.1 的 Database.exec 每次 stackAlloc(4) 后不恢复栈指针；运行时为进程级单例，
    // 泄漏跨 Database 累积，约 33 万次查询后 wasm 越界。由此处配对 stackSave/stackRestore。
    const runtime = this.sqlJs as unknown as { stackSave?: () => number; stackRestore?: (pointer: number) => void } | null;
    let stackPointer: number | null = null;
    let wasmCrashed = false;
    try {
      stackPointer = typeof runtime?.stackSave === 'function' && typeof runtime.stackRestore === 'function'
        ? runtime.stackSave()
        : null;
      const results = this.db!.exec(sql, params);
      if (results.length === 0) {
        return { columns: [], values: [] };
      }
      // exec 可能返回多个结果集（多条 SELECT），只取第一个
      return {
        columns: results[0].columns,
        values: results[0].values,
      };
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        wasmCrashed = true;
        this._handleWasmCrash_ACU('query', e, entryBefore);
        throw e;
      }
      if (options.suppressErrorLog !== true) {
        const message = e?.message || String(e);
        // “no such table” 属于预期时序：新开卡/首次填表前，模板 SELECT 会先于建表执行
        // （建表仅在写操作触发，见 sql-table-service.ts executeMutation）。
        // 这类情况降级为 debug，避免刷 ERROR 噪音；语法错误、no such column 等仍按 ERROR 上报。
        if (/no such table/i.test(message)) {
          logDebug_ACU('[SQLite引擎] query 命中未建表（预期时序）:', sql.substring(0, 200), '| 错误:', message);
        } else {
          logError_ACU('[SQLite引擎] query 执行失败:', sql.substring(0, 200), '| 错误:', message);
        }
      }
      throw e;
    } finally {
      if (stackPointer !== null && !wasmCrashed) {
        try {
          runtime!.stackRestore!(stackPointer);
        } catch (restoreErr) {
          logWarn_ACU(
            `[SQLite引擎] query 恢复栈指针失败（已忽略，不掩盖原始错误）: ${formatSqliteWasmCrashReasonForLog_ACU(restoreErr)}`,
          );
        }
      }
    }
  }

  /**
   * 执行单条 INSERT/UPDATE/DELETE/CREATE TABLE 等语句
   * @param sql SQL 语句
   * @param params 参数绑定（可选）
   * @returns 受影响的行数
   * @throws 数据库未初始化或 SQL 语法错误时抛出
   */
  run(sql: string, params?: SqlJsBindParams): MutationResult {
    this._ensureDb();
    const entryBefore = this.runtimeEntry;
    try {
      this.db!.run(sql, params);
      return { changes: this.db!.getRowsModified() };
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('run', e, entryBefore);
        throw e;
      }
      logError_ACU('[SQLite引擎] run 执行失败:', sql.substring(0, 200), '| 错误:', e?.message || String(e));
      throw e;
    }
  }

  /**
   * 批量执行多条 SQL（整批事务，原子性）
   * 任何一条失败 → ROLLBACK 整个事务 → 抛出包含详细报错的 Error（保留原始 cause）
   * 报错信息格式："第 N 条语句失败: [原始SQL] → [SQLite错误信息]"
   * 上层重试循环捕获后，将报错注入 AI prompt 触发重写
   *
   * @param statements SQL 语句数组
   * @returns 所有语句的总受影响行数
   * @throws 任何一条语句失败时抛出，包含详细的错误定位信息与原始 cause
   */
  runBatch(statements: string[], paramsList?: (SqlJsBindParams | undefined)[]): BatchResult {
    this._ensureDb();
    if (statements.length === 0) return { totalChanges: 0 };
    const entryBefore = this.runtimeEntry;
    logDebug_ACU(`[SQLite引擎] runBatch: 执行 ${statements.length} 条语句`);

    let totalChanges = 0;
    try {
      this.db!.run('BEGIN TRANSACTION;');
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i].trim();
        if (!stmt) continue;
        try {
          this.db!.run(stmt, paramsList?.[i]);
          totalChanges += this.db!.getRowsModified();
        } catch (e: any) {
          const errMsg = e?.message || String(e);
          const wrapped = attachErrorCause_ACU(new Error(`第 ${i + 1} 条语句失败: ${stmt} → ${errMsg}`), e);
          if (isSqliteWasmCrashError_ACU(e)) {
            this._handleWasmCrash_ACU('runBatch', e, entryBefore);
            throw wrapped;
          }
          // 普通 SQL 错误：回滚事务
          try { this.db!.run('ROLLBACK;'); } catch (_) { /* 忽略回滚失败 */ }
          throw wrapped;
        }
      }
      this.db!.run('COMMIT;');
      logDebug_ACU(`[SQLite引擎] runBatch: 事务提交成功, 共影响 ${totalChanges} 行`);
      return { totalChanges };
    } catch (e: any) {
      // 如果是我们自己抛出的格式化错误，直接重新抛出
      if (e?.message && typeof e.message === 'string' && e.message.startsWith('第 ')) throw e;
      // 其他意外错误（如 BEGIN/COMMIT 失败）
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('runBatch', e, entryBefore);
        throw e;
      }
      try { this.db!.run('ROLLBACK;'); } catch (_) { /* 忽略 */ }
      throw e;
    }
  }

  /**
   * 批量执行并在 COMMIT 前运行同步 finalize。
   * finalize 可读取同一连接内尚未提交的数据；其抛错会回滚整个批次。
   */
  runBatchWithFinalize<T>(
    statements: string[],
    paramsList: (SqlJsBindParams | undefined)[] | undefined,
    finalize: () => T,
    prepare?: (statements: string[]) => string[],
  ): BatchResult<T> {
    this._ensureDb();
    if (statements.length === 0) {
      return { totalChanges: 0, finalizeResult: finalize() };
    }
    const entryBefore = this.runtimeEntry;
    logDebug_ACU(`[SQLite引擎] runBatchWithFinalize: 执行 ${statements.length} 条语句`);

    let totalChanges = 0;
    try {
      this.db!.run('BEGIN TRANSACTION;');
      if (prepare) statements = prepare(statements);
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i].trim();
        if (!stmt) continue;
        try {
          this.db!.run(stmt, paramsList?.[i]);
          totalChanges += this.db!.getRowsModified();
        } catch (e: any) {
          const errMsg = e?.message || String(e);
          // [阶段 E] 解析 UNIQUE 冲突，附冲突键、可能来源与建议动作，
          // 避免只返回“第 N 条语句失败”而无法定位根因。
          const uniqueMatch = errMsg.match(/UNIQUE constraint failed:\s*(.+)/i);
          if (uniqueMatch) {
            const conflictedColumns = uniqueMatch[1].trim();
            throw attachErrorCause_ACU(new Error(
              `第 ${i + 1} 条语句失败: ${stmt} → ${errMsg}；` +
              `冲突来源：当前表已有相同唯一键（${conflictedColumns}）的记录，或本批次前序语句已写入该键。` +
              `建议：检查是否重复插入同一业务键；若目标记录已存在请改为 UPDATE 更新既有行。`,
            ), e);
          }
          throw attachErrorCause_ACU(new Error(`第 ${i + 1} 条语句失败: ${stmt} → ${errMsg}`), e);
        }
      }

      const finalizeResult = finalize();
      this.db!.run('COMMIT;');
      logDebug_ACU(`[SQLite引擎] runBatchWithFinalize: 事务提交成功, 共影响 ${totalChanges} 行`);
      return { totalChanges, finalizeResult };
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('runBatchWithFinalize', e, entryBefore);
        throw e;
      }
      try { this.db!.run('ROLLBACK;'); } catch (_) { /* 忽略回滚失败 */ }
      throw e;
    }
  }

  /**
   * 获取所有用户表名（排除 sqlite 内部表和 _acu_ 前缀的系统表）
   * @returns 用户表名数组
   */
  getTableNames(): string[] {
    this._ensureDb();
    const result = this.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND lower(substr(name,1,7)) <> 'sqlite_' AND lower(substr(name,1,5)) <> '_acu_' ORDER BY name;"
    );
    return result.values.map(row => String(row[0]));
  }

  /**
   * 获取所有表名（包括 _acu_ 系统表，排除 sqlite 内部表）
   * @returns 所有表名数组
   */
  getAllTableNames(): string[] {
    this._ensureDb();
    const result = this.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"
    );
    return result.values.map(row => String(row[0]));
  }

  /**
   * 获取指定表的列信息（PRAGMA table_info）
   * @param tableName 表名
   * @returns 列信息数组
   * @throws 表不存在时返回空数组（不抛出）
   */
  getTableInfo(tableName: string): ColumnInfo[] {
    this._ensureDb();
    // 防止 SQL 注入：表名只允许字母、数字、下划线
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
      throw new Error(`非法表名: ${tableName}`);
    }
    const result = this.query(`PRAGMA table_info(${tableName});`);
    return result.values.map(row => ({
      cid: Number(row[0]),
      name: String(row[1]),
      type: String(row[2]),
      notnull: row[3] === 1,
      dflt_value: row[4] != null ? String(row[4]) : null,
      pk: row[5] === 1,
    }));
  }

  /**
   * 获取指定表的建表 DDL（从 sqlite_master 读取）
   * @param tableName 表名
   * @returns CREATE TABLE 语句，表不存在时返回 null
   */
  getTableDDL(tableName: string): string | null {
    this._ensureDb();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
      throw new Error(`非法表名: ${tableName}`);
    }
    const result = this.query(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name=?;",
      [tableName]
    );
    if (result.values.length === 0) return null;
    return String(result.values[0][0]);
  }

  /**
   * 销毁数据库实例，释放内存
   * 销毁后 isReady 变为 false，需要重新 init() 才能使用
   * 注意：不销毁健康的 sql.js 运行时本身——运行时初始化代价高且可复用，
   * 只有 db 实例随聊天切换销毁重建（复用运行时是有意行为）。
   */
  dispose(): void {
    if (this.runtimeEntry) {
      this.runtimeEntry.engines.delete(this);
      this.runtimeEntry = null;
    }
    this.sqlJs = null;
    if (this.db) {
      logDebug_ACU('[SQLite引擎] 正在销毁数据库实例...');
      try { this.db.close(); } catch (_) { /* 忽略关闭错误 */ }
      this.db = null;
    }
  }

  /**
   * 将整个数据库导出为二进制数据（用于持久化或调试）
   * @returns Uint8Array 格式的 SQLite 数据库文件
   */
  exportBinary(): Uint8Array {
    this._ensureDb();
    const entryBefore = this.runtimeEntry;
    try {
      return this.db!.export();
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('exportBinary', e, entryBefore);
      }
      throw e;
    }
  }

  /**
   * 从二进制数据恢复数据库（用于从持久化数据恢复）
   * @param data Uint8Array 格式的 SQLite 数据库文件
   */
  async loadFromBinary(data: Uint8Array): Promise<void> {
    logDebug_ACU(`[SQLite引擎] 从二进制数据恢复数据库 (${data.byteLength} bytes)`);
    // 统一走单一运行时初始化入口（T5：消除 loadFromBinary 独立 initSqlJs 旁路，
    // 确保与 init() 共用同一运行时与失败重试语义）
    this.dispose();
    this._invalidatedByCrash = false;
    this._lastWasmCrash = null;

    const entry = await this.initializeRuntime();
    this.runtimeEntry = entry;
    this.sqlJs = entry.runtime;
    try {
      this.db = new entry.runtime.Database(data);
      entry.engines.add(this);
      this.db.run('PRAGMA foreign_keys = ON;');
      logDebug_ACU('[SQLite引擎] 数据库恢复完成');
    } catch (e: any) {
      if (isSqliteWasmCrashError_ACU(e)) {
        this._handleWasmCrash_ACU('loadFromBinary', e, entry);
      } else {
        this.dispose();
      }
      throw e;
    }
  }

  /** 内部方法：确保数据库已初始化且所属运行时未崩溃废弃 */
  private _ensureDb(): void {
    if (this._invalidatedByCrash || (this.runtimeEntry && this.runtimeEntry.invalidated)) {
      throw new Error('SqliteEngine 所属 wasm 运行时已崩溃并废弃，旧实例不可继续使用，请重建后再试');
    }
    if (!this.db) {
      throw new Error('SqliteEngine 未初始化，请先调用 init()');
    }
  }
}

/**
 * 将 base64 字符串解码为 Uint8Array。
 * 优先使用全局 atob（浏览器/现代 Node）；缺失时用纯 JS 手动解码
 * （不依赖 Buffer，避免 tsconfig 未配 node 类型导致 tsc 报错）。
 * 一次性初始化调用，659KB 二进制解码为毫秒级，可接受。
 */
function decodeInlineWasmBase64_ACU(base64: string): Uint8Array {
  const globalAtob = (globalThis as any).atob as ((input: string) => string) | undefined;
  if (typeof globalAtob === 'function') {
    const binary = globalAtob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  // 纯 JS 手动解码（atob 缺失时）
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Map<string, number>();
  for (let i = 0; i < chars.length; i++) lookup.set(chars[i], i);
  const clean = base64.replace(/=+$/, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup.get(clean[i]) ?? 0;
    const b = lookup.get(clean[i + 1]) ?? 0;
    const c = lookup.get(clean[i + 2]) ?? 0;
    const d = lookup.get(clean[i + 3]) ?? 0;
    bytes.push((a << 2) | (b >> 4));
    if (i + 2 < clean.length) bytes.push(((b & 15) << 4) | (c >> 2));
    if (i + 3 < clean.length) bytes.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(bytes);
}

