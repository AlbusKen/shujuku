/**
 * data/gateways/openai-decisions-gateway.ts — OpenAI-compatible Decisions API HTTP 网关
 *
 * 协议规范（兼容 OpenAI 官方 Decisions API 与 Nace Drex OpenAI-compatible Decisions）：
 * - POST https://api.openai.com/v1/decisions（支持自定义端点，如 https://console.nace.ai/v1/decisions）
 * - 认证请求头：Authorization: Bearer <apiKey>（不混入酒馆宿主 CSRF 等请求头，防止 CORS 预检失败与凭证泄露）
 * - questions 为数组，每题以唯一 `name` 标识，使用 `score` 题型与有序 `levels`（`{ label, description }`）
 * - answers 为数组，严格按唯一 `name` 对齐并校验缺失、重复、未知 ID、非 score 类型、拒答/错误、非有限值与越界分数
 */
import { runTakeoverRequest_ACU } from '../../shared/takeover-control';
import {
  abortWithReason_ACU,
  getAbortReason_ACU,
  runWithAbortSignal_ACU,
  throwIfAborted_ACU,
} from '../../shared/abort-signal';
import {
  GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU,
  GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU,
  GEMINI_DECISIONS_MIN_SCORE_ACU,
  type GeminiDecisionsScoreAnswer_ACU,
  type GeminiDecisionsScoreBatchRequest_ACU,
  type GeminiDecisionsScoreBatchResult_ACU,
  type GeminiDecisionsScoreQuestion_ACU,
  type GeminiDecisionsUsage_ACU,
} from './gemini-decisions-gateway';

export const OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU = 'https://api.openai.com/v1/decisions';
export const OPENAI_DECISIONS_DEFAULT_MODEL_ACU = 'gpt-6-luna';

export interface OpenAIDecisionsScoreLevel_ACU {
  label: string;
  description?: string;
}

/**
 * 规范化 OpenAI-compatible Decisions API 端点：
 * - 允许留空回退官方默认端点（https://api.openai.com/v1/decisions）；
 * - 仅接受 http / https 协议；
 * - 若传入服务商根路径或 /v1 基址（如 https://console.nace.ai/v1），自动补齐 /v1/decisions 或 /decisions。
 */
export function normalizeOpenAIDecisionsEndpoint_ACU(rawEndpoint?: string): string {
  const trimmed = String(rawEndpoint ?? '').trim();
  const candidate = trimmed || OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU;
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
    parsed.pathname = '/v1/decisions';
  } else if (/\/decisions$/i.test(cleanPath)) {
    parsed.pathname = cleanPath;
  } else if (/\/v1(?:beta)?$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/decisions`;
  } else {
    parsed.pathname = `${cleanPath}/v1/decisions`;
  }
  return parsed.toString();
}

/**
 * 构建浏览器直连 OpenAI-compatible Decisions API 的请求头。
 * 绝不混入酒馆宿主请求头（如 X-CSRF-Token），避免 CORS 预检失败及凭证泄露。
 */
export function buildOpenAIDecisionsHeaders_ACU(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const key = String(apiKey ?? '').trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

/**
 * 将现有有序四档 criteria 文本转换为 OpenAI-compatible Decisions API 的有序 `levels` 数组。
 * - 若包含中文/英文冒号（如「0 - 无关或纯寒暄：当前对话…」），拆分为 `{ label, description }`；
 * - 否则保留整段为 `{ label }`。
 */
export function convertCriteriaToOpenAIDecisionLevels_ACU(
  criteria: readonly string[],
): OpenAIDecisionsScoreLevel_ACU[] {
  return criteria.map((rawCriterion, index) => {
    const text = String(rawCriterion ?? '').trim();
    if (!text) {
      return { label: String(index) };
    }
    const separatorMatch = text.match(/[：:]/);
    if (separatorMatch && separatorMatch.index !== undefined && separatorMatch.index > 0) {
      const label = text.slice(0, separatorMatch.index).trim();
      const description = text.slice(separatorMatch.index + 1).trim();
      if (label && description) {
        return { label, description };
      }
    }
    return { label: text };
  });
}

function normalizeTimeoutMs_ACU(timeoutMs?: number): number {
  const parsed = Number(timeoutMs);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU;
  }
  return Math.min(GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU, Math.max(500, Math.floor(parsed)));
}

/**
 * 严格按唯一 `name` 对齐并校验 OpenAI-compatible Decisions API 的 score 响应数组。
 * - 拒绝非数组 answers、空 name、未知 name、重复 name、缺失 ID、非 score 类型、拒答/错误字段、非有限值、越界分数。
 */
export function parseAndValidateOpenAIDecisionsAnswers_ACU(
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
  if (!Array.isArray(rawAnswers)) {
    throw new Error(`决策模型响应缺少 answers 数组（${batchLabel}）。`);
  }

  const expectedById = new Map<string, GeminiDecisionsScoreQuestion_ACU>();
  for (const question of questions) {
    expectedById.set(question.id, question);
  }

  const answersById: Record<string, GeminiDecisionsScoreAnswer_ACU> = {};
  for (let i = 0; i < rawAnswers.length; i += 1) {
    const rawItem = rawAnswers[i];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new Error(`决策模型响应第 ${i + 1} 项结果结构非法（${batchLabel}）。`);
    }
    const item = rawItem as Record<string, unknown>;
    const name = String(item.name ?? '').trim();
    if (!name) {
      throw new Error(`决策模型响应第 ${i + 1} 项缺少题目 name（${batchLabel}），已拒绝该批结果。`);
    }
    const question = expectedById.get(name);
    if (!question) {
      throw new Error(`决策模型响应包含未请求的题目 ID「${name}」（${batchLabel}），已拒绝该批结果。`);
    }
    if (Object.prototype.hasOwnProperty.call(answersById, name)) {
      throw new Error(`决策模型响应包含重复题目 ID「${name}」（${batchLabel}），已拒绝该批结果。`);
    }
    if (item.error || item.refusal) {
      throw new Error(`决策模型题目「${name}」返回拒答或错误（${batchLabel}）。`);
    }
    if (item.type !== undefined && item.type !== 'score') {
      throw new Error(
        `决策模型题目「${name}」类型异常（期望 score，实际 ${String(item.type)}，${batchLabel}）。`,
      );
    }
    const score = Number(item.score);
    const maxScore = Math.max(GEMINI_DECISIONS_MIN_SCORE_ACU, question.criteria.length - 1);
    if (!Number.isFinite(score) || score < GEMINI_DECISIONS_MIN_SCORE_ACU || score > maxScore) {
      throw new Error(
        `决策模型题目「${name}」分值越界或非数值（${String(item.score)}，允许 [0, ${maxScore}]，${batchLabel}）。`,
      );
    }
    const confidence = Number(item.confidence);
    answersById[name] = {
      id: name,
      score,
      ...(Number.isFinite(confidence) ? { confidence } : {}),
    };
  }

  for (const question of questions) {
    if (!Object.prototype.hasOwnProperty.call(answersById, question.id)) {
      throw new Error(`决策模型响应缺少题目 ID「${question.id}」（${batchLabel}），已拒绝该批结果。`);
    }
  }

  let usage: GeminiDecisionsUsage_ACU | undefined;
  if (root.usage && typeof root.usage === 'object' && !Array.isArray(root.usage)) {
    const rawUsage = root.usage as Record<string, unknown>;
    const totalInputTokens = Number(
      rawUsage.input_tokens ?? rawUsage.total_input_tokens ?? rawUsage.totalInputTokens,
    );
    const totalOutputTokens = Number(
      rawUsage.output_tokens ?? rawUsage.total_output_tokens ?? rawUsage.totalOutputTokens,
    );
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
 * 调用 OpenAI-compatible Decisions API 对一批 score 题目进行评分。
 */
export async function requestOpenAIDecisionsScoreBatch_ACU(
  request: GeminiDecisionsScoreBatchRequest_ACU,
): Promise<GeminiDecisionsScoreBatchResult_ACU> {
  const batchLabel = String(request.batchLabel || 'batch').trim() || 'batch';
  const endpoint = normalizeOpenAIDecisionsEndpoint_ACU(request.endpoint);
  const apiKey = String(request.apiKey ?? '').trim();
  const model = String(request.model ?? '').trim() || OPENAI_DECISIONS_DEFAULT_MODEL_ACU;
  if (!apiKey) {
    throw new Error('决策模型 API Key 未配置。');
  }
  if (!Array.isArray(request.questions) || request.questions.length === 0) {
    return { answersById: {} };
  }

  const seenNames = new Set<string>();
  const questionsPayload: Array<{
    type: 'score';
    name: string;
    instructions: string;
    levels: OpenAIDecisionsScoreLevel_ACU[];
  }> = [];

  for (const question of request.questions) {
    const name = String(question.id || '').trim();
    if (!name) {
      throw new Error(`决策模型请求包含空题目 ID（${batchLabel}）。`);
    }
    if (seenNames.has(name)) {
      throw new Error(`决策模型请求包含重复题目 ID「${name}」（${batchLabel}）。`);
    }
    if (!Array.isArray(question.criteria) || question.criteria.length < 2) {
      throw new Error(`决策模型题目「${name}」缺少有效的评分档位 levels（${batchLabel}）。`);
    }
    seenNames.add(name);
    questionsPayload.push({
      type: 'score',
      name,
      instructions: String(question.instructions || ''),
      levels: convertCriteriaToOpenAIDecisionLevels_ACU(question.criteria),
    });
  }

  const payload = {
    model,
    input: String(request.input || ''),
    questions: questionsPayload,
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
          headers: buildOpenAIDecisionsHeaders_ACU(apiKey),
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

      return parseAndValidateOpenAIDecisionsAnswers_ACU(parsedPayload, request.questions, batchLabel);
    } finally {
      request.signal?.removeEventListener('abort', onExternalAbort);
      clearTimeout(timer);
    }
  });
}
