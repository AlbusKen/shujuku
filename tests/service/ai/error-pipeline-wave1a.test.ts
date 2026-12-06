import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abortWithReason_ACU } from '../../../src/shared/abort-signal';
import {
  AgentApiHttpError_ACU,
  isRetryableAiRequestError_ACU,
} from '../../../src/service/ai/api-call';
import { normalizeProviderStream_ACU } from '../../../src/service/ai/custom-api-protocol';
import { readFetchChatTurn_ACU } from '../../../src/service/ai/native-tool';
import { sendCustomApiRequest_ACU } from '../../../src/service/ai/custom-api-transport';
import { fetchAvailableModels_ACU } from '../../../src/service/ai/ai-service';
import { clearLogs, getAllLogs } from '../../../src/shared/log-buffer';

describe('Wave 1-A AI error pipeline unit tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearLogs();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('isRetryableAiRequestError_ACU 支持从消息中的 HTTP 状态码兜底判定可重试性', () => {
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 401 unauthorized'))).toBe(false);
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 403 forbidden'))).toBe(false);
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 404 model not found'))).toBe(false);
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 400 bad request'))).toBe(false);
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 429 rate limited'))).toBe(true);
    expect(isRetryableAiRequestError_ACU(new Error('API 请求失败: HTTP 503 service unavailable'))).toBe(true);
    expect(isRetryableAiRequestError_ACU(new AgentApiHttpError_ACU(401, 'bad key'))).toBe(false);
    expect(isRetryableAiRequestError_ACU(new AgentApiHttpError_ACU(502, 'bad gateway'))).toBe(true);
  });

  it('custom-api-protocol 流式上游错误保留 json.error 的 type / code / message 明细', () => {
    const sse = `data: ${JSON.stringify({
      type: 'error',
      error: { type: 'rate_limit_error', code: 'insufficient_quota', message: 'Quota exceeded for model' },
    })}\n\n`;
    expect(() => normalizeProviderStream_ACU(sse, 'openai_responses'))
      .toThrow(/直连 API 流返回上游错误（type=rate_limit_error, code=insufficient_quota）：Quota exceeded for model/);

    const failedSse = `data: ${JSON.stringify({
      type: 'response.failed',
      response: { error: { code: 'server_error', message: 'Upstream crashed' } },
    })}\n\n`;
    expect(() => normalizeProviderStream_ACU(failedSse, 'openai_responses'))
      .toThrow(/code=server_error.*Upstream crashed/);
  });

  it('custom-api-transport 识别 HTML 200 响应体并抛出明确代理/网关错误而非 SyntaxError', async () => {
    const htmlBody = '<!DOCTYPE html><html><head><title>Cloudflare Access</title></head><body>Blocked</body></html>';
    const fetchSpy = vi.fn(async () => new Response(htmlBody, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(sendCustomApiRequest_ACU({
      sendViaTavern: false,
      customApiFormat: 'openai_compat',
      url: 'https://proxy.example/v1',
      apiKey: 'k',
      model: 'gpt-4o',
    }, { model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] }))
      .rejects.toThrow(/HTML.*Cloudflare Access/);
  });

  it('native-tool 透传 signal.reason（TimeoutError），上游错误含「返回上游错误」，非 stop 保留 finish_reason', async () => {
    const controller = new AbortController();
    const timeoutErr = Object.assign(new Error('API 请求超时（30 秒）'), { name: 'TimeoutError' });
    abortWithReason_ACU(controller, timeoutErr);
    await expect(readFetchChatTurn_ACU({
      headers: { get: () => 'application/json' },
      json: async () => ({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
    }, false, controller.signal, true)).rejects.toMatchObject({ name: 'TimeoutError' });

    await expect(readFetchChatTurn_ACU({
      headers: { get: () => 'application/json' },
      json: async () => ({ error: { type: 'api_error', code: 'overloaded', message: 'Overloaded' } }),
    }, false, null, true)).rejects.toThrow(/返回上游错误.*type=api_error.*Overloaded/);

    await expect(readFetchChatTurn_ACU({
      headers: { get: () => 'application/json' },
      json: async () => ({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }),
    }, false, null, true)).rejects.toThrow(/finish_reason=content_filter/);
  });

  it('ai-service fetchAvailableModels_ACU 在 errorJson.error 为对象时不拼出 [object Object]', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: { type: 'invalid_request_error', code: 'invalid_api_key', message: 'Incorrect API key provided' },
    }), { status: 401, statusText: 'Unauthorized', headers: { 'Content-Type': 'application/json' } })));

    const res = await fetchAvailableModels_ACU('https://api.example/v1', 'bad-key', { sendViaTavern: false });
    expect(res.success).toBe(false);
    expect(res.error).not.toContain('[object Object]');
    expect(res.error).toContain('invalid_api_key');
    expect(res.error).toContain('Incorrect API key provided');
  });

  it('api-call throwApiHttpError_ACU 保留响应体摘要及 providerBody（通过 callAIWithResolvedPreset_ACU 端到端验证）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: { type: 'authentication_error', code: 'invalid_key', message: 'API key expired' },
    }), { status: 401, headers: { 'Content-Type': 'application/json' } })));

    const { callAIWithResolvedPreset_ACU } = await import('../../../src/service/ai/api-call');
    let caught: any;
    try {
      await callAIWithResolvedPreset_ACU(
        [{ role: 'user', content: 'hello' }],
        {
          apiMode: 'custom',
          tavernProfile: '',
          apiConfig: {
            url: 'https://api.example/v1',
            apiKey: 'k',
            model: 'gpt-4o',
            useMainApi: false,
            sendViaTavern: false,
            max_tokens: 100,
            temperature: 0.7,
            bodyParams: '',
            excludeBodyParams: '',
            requestHeaders: '',
          } as any,
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AgentApiHttpError_ACU);
    expect(caught.status).toBe(401);
    expect(caught.message).toContain('401');
    expect(caught.message).toContain('API key expired');
    expect(caught.providerBody).toContain('API key expired');
    expect(getAllLogs().length).toBeGreaterThanOrEqual(0);
  });
});
