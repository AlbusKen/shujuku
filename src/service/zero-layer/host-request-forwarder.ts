import { getHostRequestHeaders_ACU } from '../../data/gateways/ai-gateway';
import {
  installHostGenerationInterceptor_ACU,
  type InterceptedHostRequest_ACU,
} from '../../data/gateways/host-generation-interceptor';
import { pristineFetch_ACU } from '../../data/gateways/pristine-fetch';
import { SillyTavern_API_ACU } from '../../shared/host-api';
import { getHostWindow } from '../../shared/runtime-env';
import { readFetchChatTurn_ACU } from '../ai/native-tool';

const CHAT_COMPLETION_GENERATE_URL_ACU = '/api/backends/chat-completions/generate';
const ZERO_LAYER_REQUEST_ID_ACU = '_acu_zero_layer_attempt_id';
const HTTP_ERROR_BODY_SUMMARY_LIMIT_ACU = 300;

export interface ZeroLayerCapturedPrompt_ACU {
  /** 宿主已装配的完整原始请求体（仅剥除内部认领字段，并已写入最终 stream）。 */
  readonly payload: Record<string, unknown>;
  /** 沿用宿主 fetch 的请求头（含 CSRF），并在缺失时补全 Content-Type。 */
  readonly headers: Record<string, string>;
  readonly streaming: boolean;
  /** 只读消息视图，与 payload.messages 同源。 */
  readonly messages: unknown[];
}

export interface ZeroLayerForwardOptions_ACU {
  readonly signal?: AbortSignal | null;
  readonly onPreview?: (body: string) => void;
}

export interface ZeroLayerRequestLease_ACU {
  readonly signal: AbortSignal;
  /** 历史兼容字段；正文路由始终走酒馆主 API，不再按该预设转发。 */
  readonly presetName?: string;
  isCurrent(): boolean;
  /** 发送许可须在 dispatching 严格保存并回读后取得。 */
  beforeDispatch(): Promise<void>;
  /** 接收完整正文并完成保存；回调成功不意味着宿主可继续入楼。 */
  commitReply(body: string): Promise<void>;
  /** 仅捕获宿主已装配的完整原始请求后立即放行，用于并发打标生成，不在锁内等待远端大模型。 */
  captureOnly?(captured: ZeroLayerCapturedPrompt_ACU): void;
  /** 仅展示累计正文；不取得保存或发布资格。 */
  preview?(body: string): void;
  endPreview?(): void;
  fail(error: unknown): Promise<void>;
}

export interface ZeroLayerRequestForwarderOptions_ACU {
  isActive(): boolean;
  beforeForward?(request: Pick<InterceptedHostRequest_ACU, 'bodyText' | 'signal'>): void;
  /** 必须同步认领本轮身份；独占期内返回 null 也会阻断原发送。 */
  claim(request: InterceptedHostRequest_ACU): ZeroLayerRequestLease_ACU | null;
}

function createAbortError_ACU(message = '零层回合已中止或聊天身份已变化。'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function assertCurrent_ACU(lease: ZeroLayerRequestLease_ACU, signal?: AbortSignal | null): void {
  if (lease.signal.aborted || signal?.aborted || !lease.isCurrent()) {
    throw createAbortError_ACU();
  }
}

/** 读取酒馆当前 Chat Completion 预设的真实流式开关（oai_settings.stream_openai）。 */
function readHostPresetStreaming_ACU(): boolean | undefined {
  try {
    const direct = (SillyTavern_API_ACU as { chatCompletionSettings?: { stream_openai?: unknown } } | undefined)
      ?.chatCompletionSettings?.stream_openai;
    if (typeof direct === 'boolean') return direct;
    const hostCtx = (getHostWindow() as {
      SillyTavern?: { getContext?: () => { chatCompletionSettings?: { stream_openai?: unknown } } };
    } | undefined)?.SillyTavern?.getContext?.();
    if (typeof hostCtx?.chatCompletionSettings?.stream_openai === 'boolean') {
      return hostCtx.chatCompletionSettings.stream_openai;
    }
    const ctx = (globalThis as {
      SillyTavern?: { getContext?: () => { chatCompletionSettings?: { stream_openai?: unknown } } };
    }).SillyTavern?.getContext?.();
    const fallback = ctx?.chatCompletionSettings?.stream_openai;
    return typeof fallback === 'boolean' ? fallback : undefined;
  } catch {
    return undefined;
  }
}

/** 与 SillyTavern openai.js 保持一致：o1 及 Workers AI JSON Schema 不开启流式。 */
function isHostStreamingDisallowedForPayload_ACU(payload: Record<string, unknown>): boolean {
  const source = payload.chat_completion_source;
  const model = payload.model;
  const isO1 = (source === 'openai' || source === 'azure_openai' || source === 'openrouter')
    && (model === 'o1' || model === 'o1-2024-12-17');
  const isWorkersAiJsonMode = source === 'workers_ai' && Boolean(payload.json_schema);
  return isO1 || isWorkersAiJsonMode;
}

function resolveRequestStreaming_ACU(
  payload: Record<string, unknown>,
  presetStreaming: boolean | undefined,
): boolean {
  if (payload.stream !== undefined && typeof payload.stream !== 'boolean') {
    throw new Error('酒馆最终请求的 stream 字段无效，数据库未发送请求。');
  }
  // SillyTavern 对 type === 'quiet' 强制 stream: false；零层正文改回跟随酒馆当前预设的 stream_openai。
  if (payload.type === 'quiet') {
    if (typeof presetStreaming === 'boolean') {
      return presetStreaming && !isHostStreamingDisallowedForPayload_ACU(payload);
    }
    return (payload.stream as boolean | undefined) ?? false;
  }
  if (typeof payload.stream === 'boolean') return payload.stream;
  return (presetStreaming ?? false) && !isHostStreamingDisallowedForPayload_ACU(payload);
}

/** 合并宿主请求头与拦截到的 fetch 请求头（后者优先，忽略大小写去重，确保 Content-Type）。 */
function buildForwardHeaders_ACU(requestHeaders?: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  const keyByLower = new Map<string, string>();
  const assign = (source?: Record<string, string>) => {
    if (!source) return;
    for (const [key, value] of Object.entries(source)) {
      if (typeof value !== 'string') continue;
      const lower = key.toLowerCase();
      const existing = keyByLower.get(lower);
      if (existing && existing !== key) delete result[existing];
      keyByLower.set(lower, key);
      result[key] = value;
    }
  };
  assign(getHostRequestHeaders_ACU());
  assign(requestHeaders);
  if (!keyByLower.has('content-type')) {
    result['Content-Type'] = 'application/json';
  }
  return result;
}

function buildCapturedRequest_ACU(
  payload: Record<string, unknown>,
  requestHeaders: Record<string, string> | undefined,
  presetStreaming: boolean | undefined,
): ZeroLayerCapturedPrompt_ACU {
  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    throw new Error('酒馆最终请求缺少消息，数据库未发送请求。');
  }
  const streaming = resolveRequestStreaming_ACU(payload, presetStreaming);
  const forwardedPayload = structuredClone(payload);
  delete forwardedPayload[ZERO_LAYER_REQUEST_ID_ACU];
  forwardedPayload.stream = streaming;
  return {
    payload: forwardedPayload,
    headers: buildForwardHeaders_ACU(requestHeaders),
    streaming,
    messages: forwardedPayload.messages as unknown[],
  };
}

function sanitizeHttpErrorBody_ACU(raw: string): string {
  const cleaned = raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > HTTP_ERROR_BODY_SUMMARY_LIMIT_ACU
    ? `${cleaned.slice(0, HTTP_ERROR_BODY_SUMMARY_LIMIT_ACU)}…`
    : cleaned;
}

async function createHttpError_ACU(response: Response): Promise<Error> {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch { /* 保留状态码报错 */ }
  const summary = sanitizeHttpErrorBody_ACU(rawText);
  const message = summary
    ? `酒馆主 API 请求失败: HTTP ${response.status} — ${summary}`
    : `酒馆主 API 请求失败: HTTP ${response.status}`;
  const error = new Error(message) as Error & { status?: number; providerBody?: string };
  error.status = response.status;
  if (summary) error.providerBody = summary;
  return error;
}

/**
 * 将已捕获的宿主生成请求体原样经 pristineFetch 转发到酒馆主 API 生成端点，
 * 采用假流式（流式接收期间内部完整缓冲，不向外推送半截正文，待输出完毕后再一次性返回）解析完整正文。
 * 串行正文转发与并发 Stage 2 复用同一出口。
 */
export async function forwardZeroLayerHostRequest_ACU(
  captured: ZeroLayerCapturedPrompt_ACU,
  options?: ZeroLayerForwardOptions_ACU,
): Promise<string> {
  const signal = options?.signal ?? null;
  if (signal?.aborted) throw createAbortError_ACU();
  const response = await pristineFetch_ACU(CHAT_COMPLETION_GENERATE_URL_ACU, {
    method: 'POST',
    headers: captured.headers,
    cache: 'no-cache',
    body: JSON.stringify(captured.payload),
    signal: signal ?? undefined,
  });
  if (signal?.aborted) throw createAbortError_ACU();
  if (!response.ok) {
    throw await createHttpError_ACU(response);
  }
  const parsed = await readFetchChatTurn_ACU(
    response,
    captured.streaming,
    signal,
    true,
    // 假流式：流式传输期间仅在内部完整缓冲，绝不中途触发半截预览/剧情加载。
    undefined,
    { allowCleanEofWithContent: true },
  );
  if (signal?.aborted) throw createAbortError_ACU();
  const body = parsed.turn.content.trim();
  if (!body) throw new Error('酒馆主 API 未返回有效正文。');
  if (options?.onPreview) {
    try { options.onPreview(body); }
    catch { /* 展示回调异常不影响完整正文返回与提交。 */ }
  }
  return body;
}

export function installZeroLayerRequestForwarder_ACU(options: ZeroLayerRequestForwarderOptions_ACU): () => void {
  return installHostGenerationInterceptor_ACU({
    isActive: options.isActive,
    beforeForward: options.beforeForward,
    rejectUnclaimed: true,
    claim(request) {
      const lease = options.claim(request);
      if (!lease) return null;
      // 流式设置在认领时冻结，不在异步读取 body 后漂移。
      const presetStreaming = readHostPresetStreaming_ACU();
      return () => forward_ACU(request, lease, presetStreaming);
    },
  });
}

async function forward_ACU(
  request: InterceptedHostRequest_ACU,
  lease: ZeroLayerRequestLease_ACU,
  presetStreaming: boolean | undefined,
): Promise<void> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  lease.signal.addEventListener('abort', abort, { once: true }); // arch-ok: AbortSignal 撤销发送租约，非 DOM 监听；finally 释放。
  request.signal?.addEventListener('abort', abort, { once: true }); // arch-ok: AbortSignal 传播宿主请求取消，非 DOM 监听；finally 释放。
  try {
    assertCurrent_ACU(lease, request.signal);
    const payload = await request.readPayload();
    assertCurrent_ACU(lease, request.signal);
    const captured = buildCapturedRequest_ACU(payload, request.headers, presetStreaming);
    // 并发打标捕获模式：仅抓取宿主已装配的完整原始请求后立即释放宿主，远端生成在锁外并发执行。
    if (typeof lease.captureOnly === 'function') {
      lease.captureOnly(captured);
      return;
    }
    await lease.beforeDispatch();
    assertCurrent_ACU(lease, request.signal);
    const body = await forwardZeroLayerHostRequest_ACU(captured, {
      signal: controller.signal,
      onPreview: text => {
        if (!controller.signal.aborted && !lease.signal.aborted && lease.isCurrent()) {
          lease.preview?.(text);
        }
      },
    });
    assertCurrent_ACU(lease, request.signal);
    await lease.commitReply(body);
  } catch (error) {
    // 即使失败回调自身出错，也保留本次请求的原始失败，原发送不会放行。
    try { await lease.fail(error); } catch { /* 保存失败保持恢复状态，不放行原发送。 */ }
    throw error;
  } finally {
    lease.endPreview?.();
    lease.signal.removeEventListener('abort', abort);
    request.signal?.removeEventListener('abort', abort);
  }
}
