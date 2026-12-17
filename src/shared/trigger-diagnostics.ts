import { logDebug_ACU, logError_ACU, logWarn_ACU } from './utils';
import { pushLog } from './log-buffer';

const AUTO_FILL_SKIP_ERROR_REASONS_ACU = new Set<AutoFillSkipReason_ACU>([
  'execution_failed',
  'request_failed',
  'input_preparation_failed',
  'commit_failed',
  'staging_runner_unavailable',
  'refresh_failed',
]);

const AUTO_FILL_SKIP_WARN_REASONS_ACU = new Set<AutoFillSkipReason_ACU>([
  'ambiguous_generated_ai_message',
  'generated_ai_message_not_materialized',
  'resolved_message_not_ai',
]);

export type AutoFillSkipReason_ACU =
  | 'quiet_or_background_generation'
  | 'user_aborted'
  | 'core_apis_not_ready'
  | 'empty_chat'
  | 'last_message_not_ai'
  | 'generated_ai_message_not_materialized'
  | 'ambiguous_generated_ai_message'
  | 'resolved_message_not_ai'
  | 'different_character'
  | 'message_evaluation_skipped'
  | 'chat_changed'
  | 'auto_update_coalesced'
  | 'preconditions_failed'
  | 'initial_chat_message'
  | 'untracked_generation'
  | 'generation_in_progress'
  | 'generation_changed'
  | 'generation_stopped'
  | 'zero_layer_owned_chat'
  | 'no_tables_due'
  | 'reply_below_threshold'
  | 'execution_failed'
  | 'request_failed'
  | 'input_preparation_failed'
  | 'commit_failed'
  | 'staging_runner_unavailable'
  | 'refresh_failed';

export interface AutoFillSkipContext_ACU {
  eventType?: string;
  messageId?: unknown;
  /** 事件锚点楼层号（宿主 GENERATION_ENDED 参数，不承诺是 AI 楼层） */
  eventMessageId?: unknown;
  chatKey?: string;
  isolationKey?: string;
  /** 防抖回调执行时的当前隔离键（用于区分“捕获时”与“执行时”） */
  liveIsolationKey?: string;
  lastGenerationType?: unknown;
  aiFloorCount?: number;
  /** 捕获时聊天数组长度 */
  capturedChatLength?: number;
  /** 捕获时 AI 楼层数 */
  capturedAiFloorCount?: number;
  /** 防抖回调执行时的聊天数组长度 */
  liveChatLength?: number;
  /** 防抖回调执行时的 AI 楼层数 */
  liveAiFloorCount?: number;
  /** 最终解析出的本轮 AI 楼层索引 */
  resolvedMessageIndex?: number;
  /** 解析阶段的候选楼层索引 */
  candidateIndexes?: number[];
  inFlight?: boolean;
  /** 前置检查失败分支的稳定原因码（来自 checkAutoUpdatePreConditions_ACU） */
  preconditionReason?: string;
  runId?: string;
  queueId?: number;
  stage?: string;
  groupCount?: number;
  sheetCount?: number;
  failedGroupCount?: number;
  batchNumber?: number;
  attempt?: number;
  replyLength?: number;
  threshold?: number;
  diagnosticCode?: string;
  errorCategory?: string;
  error?: string;
  message?: string;
  httpStatus?: number;
  apiMode?: string;
  apiSource?: 'current' | 'fixed' | 'snapshot';
  success?: boolean;
}

const TRIGGER_ERROR_MAX_LENGTH_ACU = 400;

function sanitizeTriggerErrorText_ACU(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED]')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > TRIGGER_ERROR_MAX_LENGTH_ACU
    ? `${text.slice(0, TRIGGER_ERROR_MAX_LENGTH_ACU)}…`
    : text;
}

function extractHttpStatusFromError_ACU(error: unknown, text: string): number | undefined {
  const numericCandidates = [
    (error as any)?.httpStatus,
    (error as any)?.status,
    (error as any)?.response?.status,
  ];
  for (const candidate of numericCandidates) {
    const num = Number(candidate);
    if (Number.isInteger(num) && num >= 400 && num <= 599) return num;
  }
  const match = text.match(/(?:API请求失败|HTTP(?:\/\d(?:\.\d)?)?|status(?:_code)?|httpStatus|状态码)\s*[:：=]?\s*([45]\d\d)\b/i);
  if (match) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num >= 400 && num <= 599) return num;
  }
  return undefined;
}

/** 从异常对象或错误文本提取脱敏后的 error 摘要与可选 httpStatus，供 Trigger skipped 等诊断日志保留真实报错原因。 */
export function extractAutoFillErrorDetails_ACU(error: unknown): Pick<AutoFillSkipContext_ACU, 'error' | 'httpStatus'> {
  if (error === null || error === undefined) return {};
  const rawMessage = typeof error === 'string'
    ? error
    : (error instanceof Error ? error.message : String((error as any)?.message ?? error ?? ''));
  const sanitized = sanitizeTriggerErrorText_ACU(rawMessage);
  const httpStatus = extractHttpStatusFromError_ACU(error, sanitized);
  return {
    ...(sanitized ? { error: sanitized } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
  };
}

export function logAutoFillSkip_ACU(
  reason: AutoFillSkipReason_ACU,
  context: AutoFillSkipContext_ACU = {},
): void {
  logTriggerSkip_ACU('[AutoFill]', reason, context);
}

export function logContentOptimizationSkip_ACU(
  reason: AutoFillSkipReason_ACU,
  context: AutoFillSkipContext_ACU = {},
): void {
  logTriggerSkip_ACU('[ContentOptimization]', reason, context);
}

/** 详细过程遵从 Debug 开关；仅挑选诊断字段，不序列化业务载荷。 */
export function logAutoFillStage_ACU(stage: string, context: AutoFillSkipContext_ACU = {}): void {
  logDebug_ACU('[AutoFill] Stage', { ...pickTriggerContext_ACU(context), stage });
}

function logTriggerSkip_ACU(
  source: string,
  reason: AutoFillSkipReason_ACU,
  context: AutoFillSkipContext_ACU,
): void {
  const detail = { reason, ...pickTriggerContext_ACU(context) };
  if (AUTO_FILL_SKIP_ERROR_REASONS_ACU.has(reason)) {
    logError_ACU(`${source} Trigger skipped`, detail);
    return;
  }
  if (AUTO_FILL_SKIP_WARN_REASONS_ACU.has(reason)) {
    logWarn_ACU(`${source} Trigger skipped`, detail);
    return;
  }
  if (source === '[AutoFill]') {
    pushLog('debug', ['[ACU]', `${source} Trigger skipped`, detail]);
    return;
  }
  logDebug_ACU(`${source} Trigger skipped`, detail);
}

function pickTriggerContext_ACU(context: AutoFillSkipContext_ACU): AutoFillSkipContext_ACU {
  const {
    eventType,
    messageId,
    eventMessageId,
    chatKey,
    isolationKey,
    liveIsolationKey,
    lastGenerationType,
    aiFloorCount,
    capturedChatLength,
    capturedAiFloorCount,
    liveChatLength,
    liveAiFloorCount,
    resolvedMessageIndex,
    candidateIndexes,
    inFlight,
    preconditionReason,
    runId, queueId, stage, groupCount, sheetCount, failedGroupCount,
    batchNumber, attempt, replyLength, threshold, diagnosticCode,
    errorCategory, error, message, httpStatus, apiMode, apiSource, success,
  } = context;
  const sanitizedError = error !== undefined ? sanitizeTriggerErrorText_ACU(error) : undefined;
  const sanitizedMessage = message !== undefined ? sanitizeTriggerErrorText_ACU(message) : undefined;
  const resolvedHttpStatus =
    typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599
      ? httpStatus
      : extractHttpStatusFromError_ACU(null, `${sanitizedError || ''} ${sanitizedMessage || ''}`);
  const picked: AutoFillSkipContext_ACU = {
    eventType,
    messageId,
    eventMessageId,
    chatKey,
    isolationKey,
    liveIsolationKey,
    lastGenerationType,
    aiFloorCount,
    capturedChatLength,
    capturedAiFloorCount,
    liveChatLength,
    liveAiFloorCount,
    resolvedMessageIndex,
    candidateIndexes,
    inFlight,
    preconditionReason,
    runId, queueId, stage, groupCount, sheetCount, failedGroupCount,
    batchNumber, attempt, replyLength, threshold, diagnosticCode,
    errorCategory,
    error: sanitizedError || undefined,
    message: sanitizedMessage || undefined,
    httpStatus: resolvedHttpStatus,
    apiMode, apiSource, success,
  };
  return Object.fromEntries(
    Object.entries(picked).filter(([, value]) => value !== undefined),
  ) as AutoFillSkipContext_ACU;
}
