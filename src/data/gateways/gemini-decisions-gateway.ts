/**
 * data/gateways/gemini-decisions-gateway.ts — Google Gemini Decisions API HTTP 网关
 *
 * 协议规范：
 * - POST https://generativelanguage.googleapis.com/v1beta/decisions（支持自定义反代基址）
 * - 认证请求头：x-goog-api-key（不混入酒馆宿主 CSRF 等请求头，防止 CORS 预检失败与令牌泄露）
 * - 使用 `score` 题型（4 档 rubric → 连续期望分 [0, 3]，0 输出 token）
 * - 严格按唯一 question ID 对齐并校验响应（scoreChecked），禁止按顺序猜对齐或放过缺失/越界/拒答项
 */
import { runTakeoverRequest_ACU } from '../../shared/takeover-control';
import {
  abortWithReason_ACU,
  getAbortReason_ACU,
  runWithAbortSignal_ACU,
  throwIfAborted_ACU,
} from '../../shared/abort-signal';

export const GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU =
  'https://generativelanguage.googleapis.com/v1beta/decisions';
export const GEMINI_DECISIONS_DEFAULT_MODEL_ACU = 'gemini-decision-2';
export const GEMINI_DECISIONS_MIN_SCORE_ACU = 0;
export const GEMINI_DECISIONS_MAX_SCORE_ACU = 3;
export const GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU = 2.0;
export const GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU = 15_000;
export const GEMINI_DECISIONS_MIN_TIMEOUT_MS_ACU = 3_000;
export const GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU = 60_000;

export interface GeminiDecisionsScoreQuestion_ACU {
  id: string;
  instructions: string;
  criteria: readonly string[];
}

export interface GeminiDecisionsScoreAnswer_ACU {
  id: string;
  score: number;
  confidence?: number;
}

export interface GeminiDecisionsUsage_ACU {
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalTokens?: number;
}

export interface GeminiDecisionsScoreBatchRequest_ACU {
  endpoint: string;
  apiKey: string;
  model: string;
  input: string;
  questions: readonly GeminiDecisionsScoreQuestion_ACU[];
  batchLabel?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GeminiDecisionsScoreBatchResult_ACU {
  answersById: Record<string, GeminiDecisionsScoreAnswer_ACU>;
  usage?: GeminiDecisionsUsage_ACU;
}

/**
 * 规范化 Gemini Decisions API 端点：
 * - 允许留空回退官方默认端点；
 * - 仅接受 http / https 协议；
 * - 若传入反代根路径或 /v1beta 基址，自动补齐 /v1beta/decisions 或 /decisions。
 */
export function normalizeGeminiDecisionsEndpoint_ACU(rawEndpoint?: string): string {
  const trimmed = String(rawEndpoint ?? '').trim();
  const candidate = trimmed || GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('决策模型 API 端点格式无效，请填写合法的 http/https 地址。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('决策模型 API 端点必须使用 http 或 https 协议。');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath) {
    parsed.pathname = '/v1beta/decisions';
  } else if (/\/decisions$/i.test(cleanPath)) {
    parsed.pathname = cleanPath;
  } else if (/\/v1(?:beta)?$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/decisions`;
  } else {
    parsed.pathname = `${cleanPath}/v1beta/decisions`;
  }
  return parsed.toString();
}

/**
 * 构建浏览器直连 Gemini Decisions API 的请求头。
 * 绝不混入酒馆宿主请求头（如 X-CSRF-Token），避免 CORS 预检失败及凭证泄露。
 */
export function buildGeminiDecisionsHeaders_ACU(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const key = String(apiKey ?? '').trim();
  if (key) {
    headers['x-goog-api-key'] = key;
  }
  return headers;
}

function normalizeTimeoutMs_ACU(timeoutMs?: number): number {
  const parsed = Number(timeoutMs);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU;
  }
  return Math.min(GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU, Math.max(500, Math.floor(parsed)));
}

/**
 * 严格按唯一 question ID 对齐并校验 Gemini Decisions API 的 score 响应（scoreChecked）。
 * - 拒绝缺失 ID、未知/多余 ID、非 score 类型、拒答/错误字段、非有限数值、越界分数。
 */
export function parseAndValidateGeminiDecisionsAnswers_ACU(
  payload: unknown,
  questions: readonly GeminiDecisionsScoreQuestion_ACU[],
  batchLabel = 'batch',
): GeminiDecisionsScoreBatchResult_ACU {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`决策模型响应根结构非法（${batchLabel}）。`);
  }
  const root = payload as Record<string, unknown>;
  if (root.error) {
    const errMsg =
      typeof root.error === 'object' && root.error !== null && 'message' in root.error
        ? String((root.error as { message?: unknown }).message || '上游返回错误')
        : String(root.error);
    throw new Error(`决策模型上游返回错误（${batchLabel}）：${errMsg}`);
  }
  const rawAnswers = root.answers;
  if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
    throw new Error(`决策模型响应缺少 answers 映射（${batchLabel}）。`);
  }
  const answerMap = rawAnswers as Record<string, unknown>;
  const expectedById = new Map<string, GeminiDecisionsScoreQuestion_ACU>();
  for (const question of questions) {
    expectedById.set(question.id, question);
  }

  for (const key of Object.keys(answerMap)) {
    if (!expectedById.has(key)) {
      throw new Error(`决策模型响应包含未请求的题目 ID「${key}」（${batchLabel}），已拒绝该批结果。`);
    }
  }

  const answersById: Record<string, GeminiDecisionsScoreAnswer_ACU> = {};
  for (const question of questions) {
    if (!Object.prototype.hasOwnProperty.call(answerMap, question.id)) {
      throw new Error(`决策模型响应缺少题目 ID「${question.id}」（${batchLabel}），已拒绝该批结果。`);
    }
    const rawItem = answerMap[question.id];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new Error(`决策模型题目「${question.id}」结果结构非法（${batchLabel}）。`);
    }
    const item = rawItem as Record<string, unknown>;
    if (item.error || item.refusal) {
      throw new Error(`决策模型题目「${question.id}」返回拒答或错误（${batchLabel}）。`);
    }
    if (item.type !== undefined && item.type !== 'score') {
      throw new Error(
        `决策模型题目「${question.id}」类型异常（期望 score，实际 ${String(item.type)}，${batchLabel}）。`,
      );
    }
    const score = Number(item.score);
    const maxScore = Math.max(GEMINI_DECISIONS_MIN_SCORE_ACU, question.criteria.length - 1);
    if (!Number.isFinite(score) || score < GEMINI_DECISIONS_MIN_SCORE_ACU || score > maxScore) {
      throw new Error(
        `决策模型题目「${question.id}」分值越界或非数值（${String(item.score)}，允许 [0, ${maxScore}]，${batchLabel}）。`,
      );
    }
    const confidence = Number(item.confidence);
    answersById[question.id] = {
      id: question.id,
      score,
      ...(Number.isFinite(confidence) ? { confidence } : {}),
    };
  }

  let usage: GeminiDecisionsUsage_ACU | undefined;
  if (root.usage && typeof root.usage === 'object' && !Array.isArray(root.usage)) {
    const rawUsage = root.usage as Record<string, unknown>;
    const totalInputTokens = Number(rawUsage.total_input_tokens ?? rawUsage.totalInputTokens);
    const totalOutputTokens = Number(rawUsage.total_output_tokens ?? rawUsage.totalOutputTokens);
    const totalTokens = Number(rawUsage.total_tokens ?? rawUsage.totalTokens);
    usage = {
      ...(Number.isFinite(totalInputTokens) ? { totalInputTokens } : {}),
      ...(Number.isFinite(totalOutputTokens) ? { totalOutputTokens } : {}),
      ...(Number.isFinite(totalTokens) ? { totalTokens } : {}),
    };
  }

  return { answersById, ...(usage ? { usage } : {}) };
}

/**
 * 调用 Google Gemini Decisions API 对一批 score 题目进行评分。
 */
export async function requestGeminiDecisionsScoreBatch_ACU(
  request: GeminiDecisionsScoreBatchRequest_ACU,
): Promise<GeminiDecisionsScoreBatchResult_ACU> {
  const batchLabel = String(request.batchLabel || 'batch').trim() || 'batch';
  const endpoint = normalizeGeminiDecisionsEndpoint_ACU(request.endpoint);
  const apiKey = String(request.apiKey ?? '').trim();
  const model = String(request.model ?? '').trim() || GEMINI_DECISIONS_DEFAULT_MODEL_ACU;
  if (!apiKey) {
    throw new Error('决策模型 API Key 未配置。');
  }
  if (!Array.isArray(request.questions) || request.questions.length === 0) {
    return { answersById: {} };
  }

  const questionsMap: Record<string, { type: 'score'; instructions: string; criteria: string[] }> = {};
  for (const question of request.questions) {
    const id = String(question.id || '').trim();
    if (!id) {
      throw new Error(`决策模型请求包含空题目 ID（${batchLabel}）。`);
    }
    if (Object.prototype.hasOwnProperty.call(questionsMap, id)) {
      throw new Error(`决策模型请求包含重复题目 ID「${id}」（${batchLabel}）。`);
    }
    if (!Array.isArray(question.criteria) || question.criteria.length < 2) {
      throw new Error(`决策模型题目「${id}」缺少有效的评分档位 criteria（${batchLabel}）。`);
    }
    questionsMap[id] = {
      type: 'score',
      instructions: String(question.instructions || ''),
      criteria: question.criteria.map((c: string) => String(c)),
    };
  }

  const payload = {
    model,
    input: String(request.input || ''),
    questions: questionsMap,
  };

  const timeoutMs = normalizeTimeoutMs_ACU(request.timeoutMs);

  return runTakeoverRequest_ACU(async () => {
    throwIfAborted_ACU(request.signal);
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => abortWithReason_ACU(controller, getAbortReason_ACU(request.signal));
    request.signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      let response: Response;
      let rawBody: string;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: buildGeminiDecisionsHeaders_ACU(apiKey),
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        throwIfAborted_ACU(controller.signal);
        rawBody = await runWithAbortSignal_ACU(controller.signal, () => response.text());
        throwIfAborted_ACU(controller.signal);
      } catch (error: any) {
        throwIfAborted_ACU(request.signal);
        if (timedOut || controller.signal.aborted || error?.name === 'AbortError') {
          throw new Error(`决策模型评分超时（${timeoutMs}ms，${batchLabel}），已中断。`);
        }
        throw new Error(
          `决策模型评分网络失败（${batchLabel}）：${error?.message || String(error || '未知错误')}`,
        );
      }

      if (!response.ok) {
        const snippet = String(rawBody || response.statusText || '').slice(0, 300);
        throw new Error(`决策模型请求失败（${batchLabel}）: ${response.status} ${snippet}`);
      }

      let parsedPayload: unknown;
      try {
        parsedPayload = JSON.parse(rawBody);
      } catch {
        throw new Error(
          `决策模型响应不是合法 JSON（${batchLabel}，前 200 字符：${rawBody.slice(0, 200)}）。`,
        );
      }

      return parseAndValidateGeminiDecisionsAnswers_ACU(parsedPayload, request.questions, batchLabel);
    } finally {
      request.signal?.removeEventListener('abort', onExternalAbort);
      clearTimeout(timer);
    }
  });
}
