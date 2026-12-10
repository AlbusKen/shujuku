// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const hostEventSource = {
    on(event: string, fn: (...args: any[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener(event: string, fn: (...args: any[]) => void) {
      listeners.get(event)?.delete(fn);
    },
    emit(event: string, ...args: any[]) {
      for (const fn of listeners.get(event) ?? []) fn(...args);
    },
    clear() {
      listeners.clear();
    },
  };
  return {
    chat: [] as Record<string, unknown>[],
    chatId: 'chat-main-api-1',
    characterKey: 'char-main-api-1',
    hostWindow: {
      fetch: vi.fn() as any,
      location: { href: 'https://tavern.local/', origin: 'https://tavern.local' },
      document: { getElementById: () => null },
    } as Record<string, any>,
    sillyTavern: {
      chatCompletionSettings: { stream_openai: false } as Record<string, unknown>,
      getRequestHeaders: vi.fn(() => ({ 'X-CSRF-Token': 'host-csrf-default', 'Content-Type': 'application/json' })),
      eventSource: hostEventSource,
      eventTypes: {
        GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
        CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
        CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
        CHAT_CHANGED: 'CHAT_CHANGED',
        MESSAGE_DELETED: 'MESSAGE_DELETED',
        MESSAGE_SWIPED: 'MESSAGE_SWIPED',
        GENERATION_STOPPED: 'GENERATION_STOPPED',
      },
    } as Record<string, any>,
    settings: {
      apiPresets: [],
      streamingEnabled: false,
      plotSettings: { enabled: false },
    } as Record<string, any>,
    invokeHostGeneration: vi.fn(),
    getApiConfigByPreset: vi.fn(() => {
      throw new Error('正文请求不应再解析数据库预设');
    }),
    callAIWithResolvedPreset: vi.fn(() => {
      throw new Error('正文请求不应再调用 callAIWithResolvedPreset_ACU');
    }),
    hostEventSource,
  };
});

vi.mock('../../src/shared/runtime-env', () => ({
  getHostWindow: () => mocks.hostWindow,
}));

vi.mock('../../src/shared/host-api', () => ({
  get SillyTavern_API_ACU() {
    return mocks.sillyTavern;
  },
}));

vi.mock('../../src/data/gateways/ai-gateway', () => ({
  getHostRequestHeaders_ACU: () => mocks.sillyTavern.getRequestHeaders(),
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mocks.chat,
  readChatFromHostStrict_ACU: async () => structuredClone(mocks.chat),
  saveChatToHostStrict_ACU: async () => undefined,
  HostChatSaveNotStartedError_ACU: class extends Error {},
}));

vi.mock('../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterCardKey_ACU: () => mocks.characterKey,
}));

vi.mock('../../src/data/storage/chat-history', () => ({
  getActiveChatStorageIdentity_ACU: () => mocks.chatId,
  getChatScopedConfigField_ACU: () => null,
}));

vi.mock('../../src/service/table/table-write-transaction', () => ({
  runChatWriteExclusiveWithTableWrites_ACU: async <T>(work: () => Promise<T>) => work(),
}));

vi.mock('../../src/service/zero-layer/table-state', () => ({
  captureZeroLayerTableInput_ACU: () => ({
    chatKey: mocks.chatId,
    isolationKey: '',
    storageMode: 'native' as const,
    tableData: { mate: { type: 'chatSheets', version: 1 } },
    templateData: { mate: { type: 'chatSheets', version: 1 } },
    completedAiFloorBySheetKey: {},
    autoUpdateEnabled: true,
  }),
}));

vi.mock('../../src/service/zero-layer/bridge-runner', () => ({
  synchronizeZeroLayerBridge_ACU: async (store: any, envelope: any) => {
    const cur = structuredClone(envelope);
    const branch = cur.branches.find((b: any) => b.branchId === cur.activeBranchId);
    if (!branch.bridge || branch.bridge.phase !== 'reconciled') {
      const next = await store.commit({
        type: 'begin-bridge',
        sourceFingerprint: envelope.activationFingerprint,
      }, cur.revision);
      let rev = next.revision;
      const stages = ['table-baseline', 'continuation-baseline', 'simulation-baseline', 'activated', 'reconciled'] as const;
      let latest = next;
      for (const phase of stages) {
        latest = await store.commit({
          type: 'advance-bridge',
          phase,
          sourceFingerprint: envelope.activationFingerprint,
        }, rev);
        rev = latest.revision;
      }
      return latest;
    }
    return envelope;
  },
}));

vi.mock('../../src/service/zero-layer/checkpoint-runner', () => ({
  synchronizeZeroLayerCheckpoints_ACU: async (_store: any, envelope: any) => envelope,
}));

vi.mock('../../src/data/gateways/zero-layer-generation-gateway', () => ({
  requireZeroLayerHostGeneration_ACU: () => mocks.sillyTavern,
  invokeZeroLayerHostGeneration_ACU: (...args: unknown[]) => mocks.invokeHostGeneration(...args),
}));

vi.mock('../../src/service/zero-layer/host-generation', () => ({
  isZeroLayerHostInvocation_ACU: () => false,
  getZeroLayerHostContext_ACU: () => mocks.sillyTavern,
  requireZeroLayerHostGeneration_ACU: () => mocks.sillyTavern,
}));

vi.mock('../../src/service/zero-layer/feature-policy', () => ({
  isZeroLayerFeatureEnabled_ACU: () => true,
  assertZeroLayerFeatureEnabled_ACU: () => undefined,
}));

vi.mock('../../src/service/ai/api-call', () => ({
  getApiConfigByPreset_ACU: (...args: unknown[]) => mocks.getApiConfigByPreset(...args),
  callAIWithResolvedPreset_ACU: (...args: unknown[]) => mocks.callAIWithResolvedPreset(...args),
  requireResolvedApiPreset_ACU: vi.fn(),
  assertResolvedPresetDirectTransport_ACU: vi.fn(),
}));

vi.mock('../../src/service/runtime/state-manager', () => ({
  settings_ACU: mocks.settings,
  currentJsonTableData_ACU: { mate: { type: 'chatSheets', version: 1 } },
  getCurrentIsolationKey_ACU: () => '',
}));

vi.mock('../../src/service/simulation/simulation-runtime', () => ({
  getWorldSimulationRuntime_ACU: () => ({
    handleLogicalCompletion: async () => undefined,
    stop: async () => undefined,
  }),
}));

vi.mock('../../src/presentation/components/zero-layer-stable-view', () => ({
  ZeroLayerStableView_ACU: class {
    isMounted = true;
    mount = vi.fn(async () => undefined);
    resync = vi.fn(async () => undefined);
    dispose = vi.fn(() => { this.isMounted = false; });
    setBusy = vi.fn();
    isSourceCurrent = vi.fn(() => true);
    bindGameFrame = vi.fn();
  },
}));

vi.mock('../../src/presentation/theme/toast', () => ({
  showToastr_ACU: vi.fn(),
}));

import { INTERNAL_GENERATION_FETCH_ACU } from '../../src/data/gateways/host-generation-interceptor';
import {
  installZeroLayerRequestForwarder_ACU,
  type ZeroLayerRequestLease_ACU,
} from '../../src/service/zero-layer/host-request-forwarder';
import { ZERO_LAYER_CARRIER_FIELD_ACU, ZERO_LAYER_SCHEMA_VERSION_ACU, type ZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/model';
import { physicalHistoryFingerprint_ACU, physicalHistorySnapshot_ACU } from '../../src/service/zero-layer/carrier-context';
import { emptyZeroLayerContinuation_ACU } from '../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU } from '../../src/service/zero-layer/simulation-store';
import { ZeroLayerRuntime_ACU } from '../../src/service/zero-layer/runtime';
import { ZeroLayerSession_ACU } from '../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { setZeroLayerEnabledForPage_ACU } from '../../src/presentation/bootstrap/zero-layer-bootstrap';

function makeJsonCompletionResponse(content: string, finishReason = 'stop'): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { role: 'assistant', content }, finish_reason: finishReason }],
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSseCompletionResponse(chunks: string[], includeDone = true): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${chunk}\n\n`));
      }
      if (includeDone) {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      }
      controller.close();
    },
  }), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function seedEnabledEnvelope(apiPresetName: string): Promise<ZeroLayerEnvelope_ACU> {
  mocks.chat = [{ mes: '序幕：旧哨站的风雪', is_user: false, is_system: false, swipe_id: 0 }];
  const fp = await physicalHistoryFingerprint_ACU(physicalHistorySnapshot_ACU(mocks.chat));
  const envelope: ZeroLayerEnvelope_ACU = {
    schemaVersion: ZERO_LAYER_SCHEMA_VERSION_ACU,
    sessionId: 'sess-main-api-1',
    carrierId: 'car-main-api-1',
    scope: { chatId: mocks.chatId, characterKey: mocks.characterKey },
    carrierSwipeId: 0,
    seedBody: '序幕：旧哨站的风雪',
    activationFingerprint: fp,
    activationMessageCount: 1,
    enabled: true,
    apiPresetName,
    revision: 1,
    activeBranchId: 'br-main',
    branches: [{
      branchId: 'br-main',
      headTurnId: null,
      continuation: emptyZeroLayerContinuation_ACU(),
      simulation: emptyZeroLayerSimulation_ACU(),
    }],
    turns: [],
  };
  mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] = structuredClone(envelope);
  return envelope;
}

describe('零层步骤 3：进正文请求原样转发到酒馆主 API', () => {
  let releaseForwarder: (() => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hostEventSource.clear();
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: false };
    mocks.sillyTavern.getRequestHeaders.mockReturnValue({
      'X-CSRF-Token': 'host-csrf-default',
      'Content-Type': 'application/json',
    });
    mocks.settings.apiPresets = [];
    delete mocks.settings.lastZeroLayerApiPreset;
    mocks.hostWindow.fetch = vi.fn();
  });

  afterEach(() => {
    releaseForwarder?.();
    releaseForwarder = null;
  });

  it('原样转发全部宿主请求字段、仅删除内部认领字段并保留宿主请求头（含 CSRF）', async () => {
    const received: Array<{ url: unknown; init: any }> = [];
    const baseFetch = vi.fn(async (url: unknown, init?: any) => {
      received.push({ url, init });
      return makeJsonCompletionResponse('营地篝火重新燃起。');
    });
    mocks.hostWindow.fetch = baseFetch;
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: false };

    const lease: ZeroLayerRequestLease_ACU = {
      signal: new AbortController().signal,
      presetName: 'legacy-deleted-preset',
      isCurrent: () => true,
      beforeDispatch: vi.fn(async () => undefined),
      commitReply: vi.fn(async () => undefined),
      preview: vi.fn(),
      endPreview: vi.fn(),
      fail: vi.fn(async () => undefined),
    };
    releaseForwarder = installZeroLayerRequestForwarder_ACU({
      isActive: () => true,
      claim: () => lease,
    });

    const rawBody = {
      messages: [
        { role: 'system', content: '你是导演' },
        { role: 'user', content: '点燃篝火' },
      ],
      model: 'claude-3-7-sonnet',
      chat_completion_source: 'claude',
      reverse_proxy: 'https://proxy.example/v1',
      proxy_password: 'secret-proxy-password',
      custom_url: 'https://custom.example/v1',
      custom_include_headers: 'X-Custom: 1',
      custom_include_body: 'extra: true',
      custom_exclude_body: '- stop',
      custom_prompt_post_processing: 'merge',
      temperature: 0.9,
      top_p: 0.95,
      max_tokens: 2048,
      reasoning_effort: 'medium',
      type: 'quiet',
      stream: false,
      vendor_extension: { nested: [1, 2, 3] },
      _acu_zero_layer_attempt_id: 'attempt-internal-123',
    };

    await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: {
        'X-CSRF-Token': 'csrf-from-host-fetch',
        'X-Custom-Trace': 'trace-42',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(rawBody),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/api/backends/chat-completions/generate');
    expect(received[0].init[INTERNAL_GENERATION_FETCH_ACU]).toBe(true);
    expect(received[0].init.headers).toEqual({
      'X-CSRF-Token': 'csrf-from-host-fetch',
      'X-Custom-Trace': 'trace-42',
      'Content-Type': 'application/json',
    });

    const forwarded = JSON.parse(received[0].init.body);
    const { _acu_zero_layer_attempt_id: _removed, ...expectedPayload } = rawBody;
    expect(forwarded).toEqual(expectedPayload);
    expect('_acu_zero_layer_attempt_id' in forwarded).toBe(false);

    expect(lease.beforeDispatch).toHaveBeenCalledBefore(baseFetch);
    expect(lease.commitReply).toHaveBeenCalledWith('营地篝火重新燃起。');
    expect(lease.fail).not.toHaveBeenCalled();
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
    expect(mocks.getApiConfigByPreset).not.toHaveBeenCalled();
    expect(mocks.callAIWithResolvedPreset).not.toHaveBeenCalled();
  });

  it('流式跟随酒馆当前预设 stream_openai：quiet 请求被宿主强制 stream:false 时覆盖为 true 并透传预览与终态校验', async () => {
    const receivedBodies: Record<string, unknown>[] = [];
    mocks.hostWindow.fetch = vi.fn(async (_url: unknown, init?: any) => {
      receivedBodies.push(JSON.parse(init.body));
      return makeSseCompletionResponse([
        JSON.stringify({ choices: [{ delta: { content: '第一段' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '，第二段。' }, finish_reason: 'stop' }] }),
      ]);
    });
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const previews: string[] = [];
    const lease: ZeroLayerRequestLease_ACU = {
      signal: new AbortController().signal,
      isCurrent: () => true,
      beforeDispatch: vi.fn(async () => undefined),
      commitReply: vi.fn(async () => undefined),
      preview: body => { previews.push(body); },
      endPreview: vi.fn(),
      fail: vi.fn(async () => undefined),
    };
    releaseForwarder = installZeroLayerRequestForwarder_ACU({
      isActive: () => true,
      claim: () => lease,
    });

    await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'user', content: '观察营地' }],
        type: 'quiet',
        stream: false,
        _acu_zero_layer_attempt_id: 'attempt-stream-1',
      }),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(receivedBodies).toHaveLength(1);
    expect(receivedBodies[0].stream).toBe(true);
    expect(previews).toContain('第一段，第二段。');
    expect(lease.commitReply).toHaveBeenCalledWith('第一段，第二段。');
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
  });

  it('流式响应缺少完整终态时按 requireComplete:true 拒绝，不调用 commitReply', async () => {
    mocks.hostWindow.fetch = vi.fn(async () => makeSseCompletionResponse([
      JSON.stringify({ choices: [{ delta: { content: '被截断的正文' } }] }),
    ], false));
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const lease: ZeroLayerRequestLease_ACU = {
      signal: new AbortController().signal,
      isCurrent: () => true,
      beforeDispatch: vi.fn(async () => undefined),
      commitReply: vi.fn(async () => undefined),
      preview: vi.fn(),
      endPreview: vi.fn(),
      fail: vi.fn(async () => undefined),
    };
    releaseForwarder = installZeroLayerRequestForwarder_ACU({
      isActive: () => true,
      claim: () => lease,
    });

    await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'user', content: '探索' }],
        type: 'quiet',
        stream: false,
        _acu_zero_layer_attempt_id: 'attempt-incomplete-1',
      }),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(lease.commitReply).not.toHaveBeenCalled();
    expect(lease.fail).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('完整终态'),
    }));
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
  });

  it('取消语义：流式读取期间中止 lease.signal 时触发 fail 且不提交正文，宿主只收到 AbortError', async () => {
    const controller = new AbortController();
    const encoder = new TextEncoder();
    mocks.hostWindow.fetch = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      async start(streamController) {
        streamController.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '半截内容' } }] })}\n\n`));
        controller.abort();
        await new Promise(resolve => setTimeout(resolve, 10));
        streamController.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '后续' }, finish_reason: 'stop' }] })}\n\n`));
        streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
        streamController.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const lease: ZeroLayerRequestLease_ACU = {
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted,
      beforeDispatch: vi.fn(async () => undefined),
      commitReply: vi.fn(async () => undefined),
      preview: vi.fn(),
      endPreview: vi.fn(),
      fail: vi.fn(async () => undefined),
    };
    releaseForwarder = installZeroLayerRequestForwarder_ACU({
      isActive: () => true,
      claim: () => lease,
    });

    await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'user', content: '撤退' }],
        type: 'quiet',
        stream: false,
        _acu_zero_layer_attempt_id: 'attempt-abort-1',
      }),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(lease.commitReply).not.toHaveBeenCalled();
    expect(lease.fail).toHaveBeenCalledTimes(1);
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
  });

  it('并发路径 Stage 2 与 previewOnly 共用主 API 转发函数，旧档 apiPresetName 不影响路由', async () => {
    await seedEnabledEnvelope('old-deleted-preset-name');
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const forwardedCalls: Array<{ url: unknown; init: any }> = [];
    mocks.hostWindow.fetch = vi.fn(async (url: unknown, init?: any) => {
      forwardedCalls.push({ url, init });
      return makeSseCompletionResponse([
        JSON.stringify({ choices: [{ delta: { content: '事件开篇：' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '警钟响彻哨站。' }, finish_reason: 'stop' }] }),
      ]);
    });

    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    try {
      mocks.invokeHostGeneration.mockImplementationOnce(async (quietPrompt: string) => {
        const msgs: Array<Record<string, unknown>> = [{ role: 'user', content: quietPrompt }];
        runtime.session.bindPrompt({ chat: msgs });
        const settingsPayload: Record<string, unknown> = {
          messages: msgs,
          model: 'st-main-model',
          chat_completion_source: 'custom',
          custom_url: 'https://st-main.local/v1',
          temperature: 0.7,
          max_tokens: 1500,
          type: 'quiet',
          stream: false,
          extra_host_field: 'preserved',
        };
        runtime.session.bindSettings(settingsPayload);
        // 模拟宿主发送 /api/backends/chat-completions/generate，被零层拦截器认领并捕获后抛出 AbortError
        await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'X-CSRF-Token': 'stage1-csrf', 'Content-Type': 'application/json' },
          body: JSON.stringify(settingsPayload),
        })).rejects.toMatchObject({ name: 'AbortError' });
      });

      const previews: string[] = [];
      const result = await runtime.submitConcurrent('前往西侧围墙查看', {
        previewOnly: true,
        dbAssist: { plot: false, hybridRecall: false },
        onPreview: text => previews.push(text),
      });

      expect(result.ok).toBe(true);
      expect(result.committed).toBe(false);
      expect(result.body).toBe('事件开篇：警钟响彻哨站。');
      expect(previews.some(text => text.includes('警钟响彻哨站'))).toBe(true);

      // Stage 1 捕获时未发出网络请求；Stage 2 锁外经 pristineFetch 发往主 API 生成端点
      expect(forwardedCalls).toHaveLength(1);
      expect(forwardedCalls[0].url).toBe('/api/backends/chat-completions/generate');
      expect(forwardedCalls[0].init[INTERNAL_GENERATION_FETCH_ACU]).toBe(true);
      expect(forwardedCalls[0].init.headers).toMatchObject({ 'X-CSRF-Token': 'stage1-csrf' });
      const sentBody = JSON.parse(forwardedCalls[0].init.body);
      expect(sentBody.model).toBe('st-main-model');
      expect(sentBody.chat_completion_source).toBe('custom');
      expect(sentBody.custom_url).toBe('https://st-main.local/v1');
      expect(sentBody.extra_host_field).toBe('preserved');
      expect(sentBody.stream).toBe(true);
      expect('_acu_zero_layer_attempt_id' in sentBody).toBe(false);

      expect(mocks.getApiConfigByPreset).not.toHaveBeenCalled();
      expect(mocks.callAIWithResolvedPreset).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it('无自定义预设时可直接启用零层，新档 apiPresetName 写空串，不写入 lastZeroLayerApiPreset', async () => {
    mocks.chat = [{ mes: '序幕：新开局', is_user: false, is_system: false, swipe_id: 0 }];
    mocks.settings.apiPresets = [];

    const session = new ZeroLayerSession_ACU(new ZeroLayerStore_ACU());
    const enabledViaSession = await session.setEnabled(true);
    expect(enabledViaSession.enabled).toBe(true);
    expect(enabledViaSession.apiPresetName).toBe('');

    // 页面入口在无自定义预设下启用，且传入可选旧参数也不写 lastZeroLayerApiPreset
    mocks.chat = [{ mes: '序幕：页面入口新开局', is_user: false, is_system: false, swipe_id: 0 }];
    const enabledViaPage = await setZeroLayerEnabledForPage_ACU(true, 'ignored-legacy-arg');
    expect(enabledViaPage.enabled).toBe(true);
    expect(enabledViaPage.apiPresetName).toBe('');
    expect(mocks.settings.lastZeroLayerApiPreset).toBeUndefined();
  });
});
