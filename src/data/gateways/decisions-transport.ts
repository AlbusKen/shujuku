/**
 * data/gateways/decisions-transport.ts — Decisions API 共享网络传输层
 *
 * 将 API 协议（Gemini Decisions / OpenAI-compatible Decisions）与网络传输方式解耦：
 * - `direct`（默认）：浏览器直连目标端点，仅发送 Content-Type 与上游鉴权头，不混入酒馆宿主请求头；
 * - `host_proxy`：经酒馆宿主 CORS 代理（`/proxy/<encodedUrl>`）转发，自动合并宿主 CSRF/会话头，
 *   保留上游鉴权头并携带同源凭证（`credentials: 'same-origin'`），兼容 SillyTavern（enableCorsProxy: true）
 *   与 TauriTavern（/proxy/ 路由）。
 *
 * 严格约束：
 * - 绝不在 `direct` 与 `host_proxy` 之间静默切换，避免重复请求与额外计费；
 * - 统一处理超时、AbortSignal、错误脱敏与宿主代理不可用时的明确提示。
 */
import { runTakeoverRequest_ACU } from '../../shared/takeover-control';
import {
  abortWithReason_ACU,
  getAbortReason_ACU,
  runWithAbortSignal_ACU,
  throwIfAborted_ACU,
} from '../../shared/abort-signal';
import { getHostRequestHeaders_ACU } from './ai-gateway';

export type DecisionsTransportMode_ACU = 'direct' | 'host_proxy';

export const DECISIONS_DEFAULT_TRANSPORT_MODE_ACU: DecisionsTransportMode_ACU = 'direct';

export class DecisionsApiHttpError_ACU extends Error {
  readonly stage: string;
  readonly status?: number;
  readonly transportMode: DecisionsTransportMode_ACU;
  readonly proxyUnavailable: boolean;

  constructor(
    message: string,
    options: {
      stage: string;
      status?: number;
      transportMode: DecisionsTransportMode_ACU;
      proxyUnavailable?: boolean;
    },
  ) {
    super(message);
    this.name = 'DecisionsApiHttpError_ACU';
    this.stage = options.stage;
    this.status = options.status;
    this.transportMode = options.transportMode;
    this.proxyUnavailable = Boolean(options.proxyUnavailable);
  }
}

/**
 * 脱敏决策模型错误文本，确保不会把上游 API Key、Bearer Token 或 x-goog-api-key 写入日志或提示。
 */
export function sanitizeDecisionErrorText_ACU(rawText: unknown, secretToRedact?: string): string {
  let text = String(rawText ?? '');
  const secret = String(secretToRedact ?? '').trim();
  if (secret) {
    text = text.split(secret).join('[REDACTED]');
  }
  text = text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]')
    .replace(/\b(?:AIza[0-9A-Za-z_-]{10,}|nace_sk_[0-9A-Za-z_-]{6,}|sk-[0-9A-Za-z_-]{8,})\b/g, '[REDACTED]')
    .replace(/(x-goog-api-key["'\s:=]+)[^\s"',;}{]+/gi, '$1[REDACTED]');
  return text;
}

/**
 * 构造酒馆宿主 CORS 代理地址（兼容 SillyTavern / TauriTavern 的 `/proxy/<encodedUrl>` 路由）。
 */
export function buildDecisionsProxyUrl_ACU(normalizedEndpoint: string): string {
  return `/proxy/${encodeURIComponent(normalizedEndpoint)}`;
}

/**
 * 根据请求方式解析最终 fetch URL。
 */
export function resolveDecisionsRequestUrl_ACU(
  normalizedEndpoint: string,
  transportMode: DecisionsTransportMode_ACU = DECISIONS_DEFAULT_TRANSPORT_MODE_ACU,
): string {
  return transportMode === 'host_proxy'
    ? buildDecisionsProxyUrl_ACU(normalizedEndpoint)
    : normalizedEndpoint;
}

/**
 * 根据请求方式构建最终请求头：
 * - `direct`：仅保留协议自身请求头（绝不混入宿主 CSRF 头，避免 CORS 预检失败与凭证泄露）；
 * - `host_proxy`：先读取酒馆宿主请求头（CSRF Token 等），再按大小写无关去重后覆写上游鉴权与 Content-Type。
 */
export function buildDecisionsTransportHeaders_ACU(
  upstreamHeaders: Record<string, string>,
  transportMode: DecisionsTransportMode_ACU = DECISIONS_DEFAULT_TRANSPORT_MODE_ACU,
): Record<string, string> {
  if (transportMode !== 'host_proxy') {
    return { ...upstreamHeaders };
  }

  const hostHeaders = getHostRequestHeaders_ACU();
  const upstreamLowerKeys = new Set(Object.keys(upstreamHeaders).map((k) => k.toLowerCase()));
  const merged: Record<string, string> = {};

  if (hostHeaders && typeof hostHeaders === 'object') {
    for (const [key, value] of Object.entries(hostHeaders)) {
      if (value === undefined || value === null) continue;
      if (upstreamLowerKeys.has(key.toLowerCase())) continue;
      merged[key] = String(value);
    }
  }

  for (const [key, value] of Object.entries(upstreamHeaders)) {
    merged[key] = value;
  }

  return merged;
}

function isLikelyHostProxyUnavailable_ACU(status: number, bodyText: string): boolean {
  if (status === 403 || status === 404 || status === 405 || status === 501) {
    return true;
  }
  const lower = String(bodyText || '').toLowerCase();
  return (
    lower.includes('cors proxy')
    || lower.includes('enablecorsproxy')
    || lower.includes('cannot post /proxy')
    || lower.includes('proxy is disabled')
  );
}

export interface ExecuteDecisionsJsonPostOptions_ACU {
  normalizedEndpoint: string;
  transportMode?: DecisionsTransportMode_ACU;
  upstreamHeaders: Record<string, string>;
  payload: unknown;
  batchLabel: string;
  timeoutMs: number;
  signal?: AbortSignal;
  secretToRedact?: string;
}

export interface ExecuteDecisionsJsonPostResult_ACU {
  parsedPayload: unknown;
  status: number;
  elapsedMs: number;
}

/**
 * 统一执行 Decisions API 的 JSON POST 请求（支持直连与酒馆宿主 `/proxy/` 代理）。
 */
export async function executeDecisionsJsonPost_ACU(
  options: ExecuteDecisionsJsonPostOptions_ACU,
): Promise<ExecuteDecisionsJsonPostResult_ACU> {
  const transportMode: DecisionsTransportMode_ACU =
    options.transportMode === 'host_proxy' ? 'host_proxy' : 'direct';
  const requestUrl = resolveDecisionsRequestUrl_ACU(options.normalizedEndpoint, transportMode);
  const headers = buildDecisionsTransportHeaders_ACU(options.upstreamHeaders, transportMode);
  const batchLabel = options.batchLabel;
  const timeoutMs = options.timeoutMs;
  const startedAt = Date.now();

  return runTakeoverRequest_ACU(async () => {
    throwIfAborted_ACU(options.signal);
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => abortWithReason_ACU(controller, getAbortReason_ACU(options.signal));
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      let response: Response;
      let rawBody: string;
      try {
        const fetchInit: RequestInit = {
          method: 'POST',
          headers,
          body: JSON.stringify(options.payload),
          signal: controller.signal,
          ...(transportMode === 'host_proxy' ? { credentials: 'same-origin' } : {}),
        };
        response = await fetch(requestUrl, fetchInit);
        throwIfAborted_ACU(controller.signal);
        rawBody = await runWithAbortSignal_ACU(controller.signal, () => response.text());
        throwIfAborted_ACU(controller.signal);
      } catch (error: any) {
        throwIfAborted_ACU(options.signal);
        if (timedOut || controller.signal.aborted || error?.name === 'AbortError') {
          throw new DecisionsApiHttpError_ACU(
            `决策模型评分超时（${timeoutMs}ms，${batchLabel}），已中断。`,
            { stage: batchLabel, transportMode },
          );
        }
        const safeErr = sanitizeDecisionErrorText_ACU(
          error?.message || String(error || '未知错误'),
          options.secretToRedact,
        );
        const hint =
          transportMode === 'host_proxy'
            ? '（酒馆宿主 CORS 代理请求异常，请确认宿主已启用 /proxy/ 代理且网络可达）'
            : '（若为浏览器跨域 CORS 限制，可在决策模型配置中将请求方式切换为「酒馆宿主代理」）';
        throw new DecisionsApiHttpError_ACU(
          `决策模型评分网络失败（${batchLabel}）：${safeErr}${hint}`,
          { stage: batchLabel, transportMode },
        );
      }

      if (!response.ok) {
        const snippet = sanitizeDecisionErrorText_ACU(
          String(rawBody || response.statusText || '').slice(0, 300),
          options.secretToRedact,
        );
        const proxyUnavailable =
          transportMode === 'host_proxy'
          && isLikelyHostProxyUnavailable_ACU(response.status, rawBody);
        const proxyHint = proxyUnavailable
          ? '（酒馆宿主 CORS 代理可能未启用或未放行该目标：SillyTavern 请在 config.yaml 中设置 enableCorsProxy: true；TauriTavern 请确认已授权该代理地址）'
          : '';
        throw new DecisionsApiHttpError_ACU(
          `决策模型请求失败（${batchLabel}）: HTTP ${response.status} ${snippet}${proxyHint}`,
          {
            stage: batchLabel,
            status: response.status,
            transportMode,
            proxyUnavailable,
          },
        );
      }

      let parsedPayload: unknown;
      try {
        parsedPayload = JSON.parse(rawBody);
      } catch {
        const safeSnippet = sanitizeDecisionErrorText_ACU(rawBody.slice(0, 200), options.secretToRedact);
        throw new DecisionsApiHttpError_ACU(
          `决策模型响应不是合法 JSON（${batchLabel}，HTTP ${response.status}，前 200 字符：${safeSnippet}）。`,
          { stage: batchLabel, status: response.status, transportMode },
        );
      }

      return {
        parsedPayload,
        status: response.status,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      };
    } finally {
      options.signal?.removeEventListener('abort', onExternalAbort);
      clearTimeout(timer);
    }
  });
}
