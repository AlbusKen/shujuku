/**
 * shared/log-buffer.ts — 日志缓冲区
 *
 * 零 DOM 依赖的内存日志存储。
 * Error 始终写入；API / Debug / Warn 仅在对应采集开关开启时写入。
 * presentation 层通过 subscribe 实时接收已写入的新日志并渲染到 UI。
 */

import { readApiLogEnabled, readWarnLogEnabled } from './v2-ui-state';

// ═══════════════════════════════════════════════════════════════
// 类型定义
// ═══════════════════════════════════════════════════════════════

export type LogLevel = 'api' | 'debug' | 'warn' | 'error';

export interface LogEntry {
  /** 自增 ID（用于去重和排序） */
  id: number;
  /** 时间戳（毫秒） */
  timestamp: number;
  /** 日志级别 */
  level: LogLevel;
  /** 模块标签（从消息中提取的 [xxx] 部分，如 "SQL"、"ORM"、"条件模板"） */
  tag: string;
  /** 完整的日志消息（所有 args 拼接后的字符串，已隔离原始 Error 堆栈） */
  message: string;
  /** 可选：从 Error 参数中提取的原始堆栈（与正文隔离，避免函数名污染错误提示匹配） */
  stack?: string;
}

export type LogSubscriber = (entry: LogEntry) => void;

// ═══════════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════════

/** 缓冲区最大容量 */
const MAX_BUFFER_SIZE = 2000;
/** 约 32 MiB UTF-16 正文；按整条淘汰，单条超限仍保留完整最新内容。 */
export const MAX_BUFFER_CHARACTERS_ACU = 16 * 1024 * 1024;
let _bufferCharacters = 0;

/** 未分类标签 */
const UNCATEGORIZED_TAG = '未分类';

// ═══════════════════════════════════════════════════════════════
// 内部状态
// ═══════════════════════════════════════════════════════════════

/** 日志缓冲区（环形数组） */
let _buffer: LogEntry[] = [];

/** 自增 ID 计数器 */
let _nextId = 1;

/** 订阅者列表 */
const _subscribers: Set<LogSubscriber> = new Set();

/** 已出现过的所有标签（供 UI 过滤器使用） */
const _knownTags: Set<string> = new Set();

/** debug 级别日志是否写入缓冲区（默认关闭，减少性能开销） */
let _debugLogEnabled = false;

/** warn 级别日志是否写入缓冲区（默认关闭，用户显式开启后才采集） */
let _warnLogEnabled = readWarnLogEnabled();

/** API 请求与回复独立采集，默认关闭；启动时恢复持久化设置。 */
let _apiLogEnabled = readApiLogEnabled();

// ═══════════════════════════════════════════════════════════════
// 公共 API
// ═══════════════════════════════════════════════════════════════

/**
 * 从日志参数中提取模块标签
 * 匹配第一个参数中的 [xxx] 格式，如 "[SQL]"、"[ORM]"、"[条件模板]"
 * 注意：第一个 arg 通常是 `[ACU]` 前缀（由 logDebug_ACU 等函数添加），
 * 模块标签在第二个 arg 中，格式为 "[模块名] 消息内容"
 */
export function extractTag(args: any[]): string {
  // args[0] 是 "[ACU]" 前缀，args[1] 开始是实际消息
  // 实际消息格式通常是 "[模块名] 消息内容" 或直接是消息内容
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (typeof arg === 'string') {
      const match = arg.match(/^\[([^\]]+)\]/);
      if (match) {
        return match[1];
      }
    }
  }
  // 如果 args[1] 不含标签，检查 args[0]（可能没有 ACU 前缀的情况）
  if (args.length > 0 && typeof args[0] === 'string') {
    const match = args[0].match(/^\[([^\]]+)\]/);
    if (match && match[1] !== 'ACU') {
      return match[1];
    }
  }
  return UNCATEGORIZED_TAG;
}

const ERROR_STRUCTURED_FIELDS_ACU = [
  'code',
  'status',
  'httpStatus',
  'providerCode',
  'kind',
  'diagnosticCode',
  'phase',
] as const;

/**
 * 剥离日志正文中的 JS/V8 堆栈帧（如 `at fn (file:line:col)`），
 * 避免堆栈里的函数名污染后续错误诊断正则匹配。
 */
export function stripLogStackTrace_ACU(message: string): string {
  if (typeof message !== 'string' || !message) return '';
  const cleanedLines = message
    .split(/\r?\n/)
    .filter((line) => !/^\s*at\s+\S+/.test(line) && !/^\s*@https?:\/\//.test(line));
  return cleanedLines
    .join('\n')
    .replace(/\s*\|\s*([A-Za-z_$][\w$]*Error(?::[^\n|]*)?)\s*(?=$|\s*\|)/g, (full, errHeader, offset, source) => {
      // 如果前面已经出现过相同错误头，说明这是拼接残留的 stack 首行，予以剥离
      const prefix = source.slice(0, offset);
      return prefix.includes(errHeader) ? '' : full;
    })
    .trim();
}

function collectErrorMetaParts_ACU(arg: any): string[] {
  const metaParts: string[] = [];
  for (const field of ERROR_STRUCTURED_FIELDS_ACU) {
    try {
      const value = arg?.[field];
      if (value !== undefined && value !== null && value !== '') {
        metaParts.push(`${field}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
      }
    } catch {
      // 忽略异常 getter，避免日志序列化失败
    }
  }
  return metaParts;
}

function collectErrorStacks_ACU(args: any[]): string | undefined {
  const stacks: string[] = [];
  const seen = new WeakSet<object>();

  const visit = (value: any): void => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);

    let maybeStack = '';
    try {
      maybeStack = typeof value.stack === 'string' ? value.stack.trim() : '';
    } catch {
      maybeStack = '';
    }
    if ((value instanceof Error || maybeStack) && maybeStack) {
      stacks.push(maybeStack);
    }

    try {
      if (value.cause !== undefined && value.cause !== null && typeof value.cause === 'object') {
        visit(value.cause);
      }
    } catch {
      // 忽略异常 cause getter
    }
  };

  for (const arg of args) {
    visit(arg);
  }
  return stacks.length > 0 ? stacks.join('\n--- caused by ---\n') : undefined;
}

function normalizeLogArg_ACU(arg: any, seen: WeakSet<object> = new WeakSet()): string {
  if (arg === null) return 'null';
  if (arg === undefined) return 'undefined';
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg);
  if (typeof arg === 'symbol') return String(arg);
  if (typeof arg === 'function') return `[Function ${arg.name || 'anonymous'}]`;

  if (typeof arg === 'object') {
    if (seen.has(arg)) return '[Circular]';
    seen.add(arg);
  }

  let maybeErrorName = '';
  let maybeErrorMessage = '';
  let maybeErrorStack = '';
  try {
    maybeErrorName = typeof arg?.name === 'string' ? arg.name : '';
    maybeErrorMessage = typeof arg?.message === 'string' ? arg.message : '';
    maybeErrorStack = typeof arg?.stack === 'string' ? arg.stack : '';
  } catch {
    return '[Unserializable log argument]';
  }

  // 仅当确实是 Error 实例或包含堆栈字段时走 Error 分支，避免普通对象带 .message 时剥光业务字段
  if (arg instanceof Error || maybeErrorStack) {
    const parts: string[] = [];
    const header = `${maybeErrorName || 'Error'}${maybeErrorMessage ? `: ${maybeErrorMessage}` : ''}`;
    parts.push(header);
    const metaParts = collectErrorMetaParts_ACU(arg);
    if (metaParts.length > 0) parts.push(metaParts.join(', '));
    try {
      if (arg?.cause !== undefined) {
        parts.push(`cause=${normalizeLogArg_ACU(arg.cause, seen)}`);
      }
    } catch {
      parts.push('cause=[Unserializable cause]');
    }
    return parts.join(' | ');
  }

  try {
    const json = JSON.stringify(arg, null, 0);
    if (json && json !== '{}') return json;
  } catch {
    // Fall through to structural fallback below.
  }

  try {
    const constructorName = arg?.constructor?.name && arg.constructor.name !== 'Object'
      ? arg.constructor.name
      : 'Object';
    const ownProperties = Object.getOwnPropertyNames(arg || {})
      .map((key) => `${key}=${normalizeLogArg_ACU(arg[key], seen)}`)
      .join(', ');
    if (ownProperties) return `${constructorName}{${ownProperties}}`;
    const stringValue = String(arg);
    return stringValue === '[object Object]' ? `${constructorName}{}` : stringValue;
  } catch {
    return '[Unserializable log argument]';
  }
}

/**
 * 将日志参数序列化为可读的消息字符串
 */
export function formatArgs(args: any[]): string {
  return args.map((arg) => normalizeLogArg_ACU(arg, new WeakSet())).join(' ');
}

/**
 * 设置 debug 级别日志是否写入缓冲区
 * 关闭时 debug 日志不会进入内存缓冲区，也不会通知订阅者，大幅减少性能开销
 */
export function setDebugLogEnabled(enabled: boolean): void {
  _debugLogEnabled = enabled;
}

/**
 * 获取 debug 级别日志是否启用
 */
export function isDebugLogEnabled(): boolean {
  return _debugLogEnabled;
}

/**
 * 设置 warn 级别日志是否启用。
 * logWarn_ACU 复用此状态控制 console.warn，pushLog 复用此状态控制缓冲写入与订阅通知。
 */
export function setWarnLogEnabled(enabled: boolean): void {
  _warnLogEnabled = enabled;
}

/**
 * 获取 warn 级别日志是否启用
 */
export function isWarnLogEnabled(): boolean {
  return _warnLogEnabled;
}

/** API 采集与 Debug / Warn 相互独立。 */
export function setApiLogEnabled(enabled: boolean): void {
  _apiLogEnabled = enabled;
}

export function isApiLogEnabled(): boolean {
  return _apiLogEnabled;
}

/**
 * 推送一条日志到缓冲区
 * 由 logDebug_ACU / logWarn_ACU / logError_ACU 调用
 * 当对应日志级别禁用时，debug / warn 日志会被跳过
 */
export function pushLog(level: LogLevel, args: any[]): void {
  // 可选日志级别禁用时直接跳过，避免噪声与不必要的序列化开销
  if (level === 'debug' && !_debugLogEnabled) return;
  if (level === 'warn' && !_warnLogEnabled) return;
  if (level === 'api' && !_apiLogEnabled) return;

  const tag = extractTag(args);
  _knownTags.add(tag);

  const stack = collectErrorStacks_ACU(args);
  const entry: LogEntry = {
    id: _nextId++,
    timestamp: Date.now(),
    level,
    tag,
    message: formatArgs(args),
    ...(stack ? { stack } : {}),
  };

  // 超过条数或正文预算时淘汰完整旧条目，不截断请求/回复。
  _buffer.push(entry);
  _bufferCharacters += entry.message.length + (entry.stack?.length || 0);
  while (_buffer.length > 1 &&
    (_buffer.length > MAX_BUFFER_SIZE || _bufferCharacters > MAX_BUFFER_CHARACTERS_ACU)) {
    const evicted = _buffer.shift()!;
    _bufferCharacters -= evicted.message.length + (evicted.stack?.length || 0);
  }

  // 通知所有订阅者
  for (const subscriber of _subscribers) {
    try {
      subscriber(entry);
    } catch {
      // 订阅者回调出错不影响日志系统
    }
  }
}

/**
 * 获取缓冲区中的所有日志（按时间顺序）
 */
export function getAllLogs(): LogEntry[] {
  return [..._buffer];
}

/**
 * 获取缓冲区中的日志数量
 */
export function getLogCount(): number {
  return _buffer.length;
}

/**
 * 清空缓冲区
 */
export function clearLogs(): void {
  _buffer = [];
  _bufferCharacters = 0;
  _knownTags.clear();
}

/**
 * 获取所有已知的模块标签（供 UI 过滤器使用）
 */
export function getKnownTags(): string[] {
  return [..._knownTags].sort();
}

/**
 * 订阅新日志事件
 * 返回取消订阅的函数
 */
export function subscribe(callback: LogSubscriber): () => void {
  _subscribers.add(callback);
  return () => {
    _subscribers.delete(callback);
  };
}

/**
 * 取消订阅
 */
export function unsubscribe(callback: LogSubscriber): void {
  _subscribers.delete(callback);
}

/**
 * 获取当前订阅者数量（调试用）
 */
export function getSubscriberCount(): number {
  return _subscribers.size;
}

/**
 * 重置整个日志系统（仅供测试使用）
 */
export function _resetForTesting(): void {
  _buffer = [];
  _bufferCharacters = 0;
  _nextId = 1;
  _subscribers.clear();
  _knownTags.clear();
  _debugLogEnabled = false;
  _warnLogEnabled = false;
  _apiLogEnabled = false;
}
