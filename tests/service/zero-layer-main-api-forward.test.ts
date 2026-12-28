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
    table: { mate: { type: 'chatSheets', version: 1 } } as Record<string, any>,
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
        CHAT_CREATED: 'CHAT_CREATED',
        CHARACTER_MESSAGE_RENDERED: 'CHARACTER_MESSAGE_RENDERED',
        APP_READY: 'APP_READY',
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
  saveChatToHostCoalesced_ACU: async () => undefined,
  saveChatToHostStrict_ACU: async () => undefined,
  HostChatSaveNotStartedError_ACU: class extends Error {},
}));

vi.mock('../../src/data/gateways/host-state-gateway', () => ({
  getCurrentCharacterCardKey_ACU: () => mocks.characterKey,
}));

vi.mock('../../src/data/storage/chat-history', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/data/storage/chat-history')>();
  return {
    ...actual,
    getActiveChatStorageIdentity_ACU: () => mocks.chatId,
    getChatScopedConfigField_ACU: () => null,
  };
});

vi.mock('../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: vi.fn(),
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

const MINIMAL_BRIDGE_TABLE_DATA = {
  mate: { type: 'chatSheets', version: 1 },
  sheet_main: {
    uid: 'sheet_main',
    name: '重要角色表',
    orderNo: 0,
    sourceData: { note: '', initNode: '', insertNode: '', updateNode: '', deleteNode: '' },
    updateConfig: { uiSentinel: -1, contextDepth: -1, updateFrequency: -1, batchSize: -1, skipFloors: -1, sendLatestRows: -1, groupId: -1 },
    exportConfig: { enabled: false, splitByRow: false, entryName: '', entryType: 'constant', keywords: '', preventRecursion: true, injectionTemplate: '', extraIndexEnabled: false, extraIndexEntryName: '', extraIndexColumns: [], extraIndexColumnModes: {}, extraIndexInjectionTemplate: '', fixedEntryPlacement: { position: 'at_depth_as_system', depth: 2, order: 99990 }, fixedIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 99991 }, entryPlacement: { position: 'at_depth_as_system', depth: 2, order: 10000 }, extraIndexPlacement: { position: 'at_depth_as_system', depth: 2, order: 10010 } },
    content: [['row_id', '名称']],
  },
};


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
  get currentJsonTableData_ACU() { return mocks.table; },
  _set_currentJsonTableData_ACU: (data: Record<string, any>) => { mocks.table = data; },
  currentChatFileIdentifier_ACU: 'chat-main-api-1',
  getCurrentIsolationKey_ACU: () => '',
}));

vi.mock('../../src/service/simulation/simulation-runtime', () => ({
  getWorldSimulationRuntime_ACU: () => ({
    handleLogicalCompletion: async (envelope: ZeroLayerEnvelope_ACU, turnId: string) => {
      const store = new ZeroLayerSimulationStore_ACU();
      await store.skipAutomatic(store.anchorForTurn(turnId, envelope));
    },
    stop: async () => undefined,
  }),
}));

vi.mock('../../src/presentation/components/zero-layer-stable-view', () => ({
  ZeroLayerStableView_ACU: class {
    isMounted = false;
    mount = vi.fn(async () => { this.isMounted = true; });
    resync = vi.fn(async () => undefined);
    dispose = vi.fn(() => { this.isMounted = false; });
    setBusy = vi.fn();
    isSourceCurrent = vi.fn(() => this.isMounted ? true : null);
    bindGameFrame = vi.fn();
  },
}));

vi.mock('../../src/presentation/theme/toast', () => ({
  showToastr_ACU: vi.fn(),
}));

import { INTERNAL_GENERATION_FETCH_ACU } from '../../src/data/gateways/host-generation-interceptor';
import * as chatGateway from '../../src/data/gateways/chat-gateway';
import {
  installZeroLayerRequestForwarder_ACU,
  type ZeroLayerRequestLease_ACU,
} from '../../src/service/zero-layer/host-request-forwarder';
import { ZERO_LAYER_CARRIER_FIELD_ACU, ZERO_LAYER_SCHEMA_VERSION_ACU, ZeroLayerError_ACU, type ZeroLayerEnvelope_ACU } from '../../src/service/zero-layer/model';
import { ZERO_LAYER_BRIDGE_PHASES_ACU } from '../../src/service/zero-layer/bridge-model';
import { physicalHistoryFingerprint_ACU, physicalHistorySnapshot_ACU } from '../../src/service/zero-layer/carrier-context';
import { emptyZeroLayerContinuation_ACU, ZeroLayerContinuationStore_ACU } from '../../src/service/zero-layer/continuation-store';
import { emptyZeroLayerSimulation_ACU, ZeroLayerSimulationStore_ACU } from '../../src/service/zero-layer/simulation-store';
import { ZeroLayerRuntime_ACU } from '../../src/service/zero-layer/runtime';
import { ZeroLayerSession_ACU } from '../../src/service/zero-layer/session';
import { ZeroLayerStore_ACU } from '../../src/service/zero-layer/store';
import { installZeroLayerBootstrap_ACU, loadZeroLayerRuntimeForPage_ACU, setZeroLayerEnabledForPage_ACU } from '../../src/presentation/bootstrap/zero-layer-bootstrap';
import { getZeroLayerPageOperations_ACU } from '../../src/service/zero-layer/page-operations';
import { createZeroLayerExitApi_ACU } from '../../src/presentation/bootstrap/api-groups/zero-layer-api';
import { createTableCrudApi } from '../../src/presentation/bootstrap/api-groups/table-crud-api';
import * as tableState from '../../src/service/zero-layer/table-state';
import * as chatScope from '../../src/service/template/chat-scope';
import * as forwarder from '../../src/service/zero-layer/host-request-forwarder';
import { notifyChatRuntimeReloaded_ACU } from '../../src/shared/chat-runtime-reload-signal';
import { resetCurrentChatTableStateFromTemplate_ACU } from '../../src/service/table/template-state-reset';
import { reconcileCurrentChatFillModeOnOpen_ACU } from '../../src/service/fill-mode/fill-mode-reconcile';
import * as preferences from '../../src/service/fill-mode/fill-mode-preferences';
import { showToastr_ACU } from '../../src/presentation/theme/toast';
import * as carrierContext from '../../src/service/zero-layer/carrier-context';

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
    vi.spyOn(chatScope, 'getChatSheetGuideDataForIsolationKey_ACU').mockReturnValue(MINIMAL_BRIDGE_TABLE_DATA);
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
    window.dispatchEvent(new Event('pagehide'));
    vi.restoreAllMocks();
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

  it('假流式跟随酒馆当前预设 stream_openai：quiet 请求覆盖 stream:true，流式期间仅缓冲不推送半截预览，输出完毕后一次性提交', async () => {
    const receivedBodies: Record<string, unknown>[] = [];
    const encoder = new TextEncoder();
    const previews: string[] = [];
    let previewCountBeforeEnd = -1;
    mocks.hostWindow.fetch = vi.fn(async (_url: unknown, init?: any) => {
      receivedBodies.push(JSON.parse(init.body));
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '第一段' }, finish_reason: '' }] })}\n\n`));
          await Promise.resolve();
          previewCountBeforeEnd = previews.length;
          controller.enqueue(encoder.encode('event: ping\ndata: ping\n\n'));
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '，第二段。' }, finish_reason: 'stop' }] })}\n\n`));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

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
    expect(previewCountBeforeEnd).toBe(0);
    expect(previews).toEqual(['第一段，第二段。']);
    expect(lease.commitReply).toHaveBeenCalledTimes(1);
    expect(lease.commitReply).toHaveBeenCalledWith('第一段，第二段。');
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
  });

  it('假流式兼容省略 [DONE]/finish_reason 的反代自然 EOF：收到有效正文后一次性提交', async () => {
    mocks.hostWindow.fetch = vi.fn(async () => makeSseCompletionResponse([
      JSON.stringify({ choices: [{ delta: { content: '反代省略终态的' } }] }),
      JSON.stringify({ choices: [{ delta: { content: '完整正文。' } }] }),
    ], false));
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
        messages: [{ role: 'user', content: '探索' }],
        type: 'quiet',
        stream: false,
        _acu_zero_layer_attempt_id: 'attempt-clean-eof-1',
      }),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(previews).toEqual(['反代省略终态的完整正文。']);
    expect(lease.commitReply).toHaveBeenCalledWith('反代省略终态的完整正文。');
    expect(lease.fail).not.toHaveBeenCalled();
    expect(lease.endPreview).toHaveBeenCalledTimes(1);
  });

  it('流式响应遇到空正文、上游错误或异常 finish_reason 时仍严格拒绝，不触发 preview 与 commitReply', async () => {
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const cases: Array<{ name: string; response: () => Response; expectedError: RegExp }> = [
      {
        name: '空正文流结束',
        response: () => makeSseCompletionResponse([
          JSON.stringify({ choices: [{ delta: { content: '   ' } }] }),
        ], false),
        expectedError: /完整终态/,
      },
      {
        name: '上游返回错误帧',
        response: () => makeSseCompletionResponse([
          JSON.stringify({ error: { code: 'overloaded', message: 'Service overloaded' } }),
        ], false),
        expectedError: /返回上游错误.*Service overloaded/,
      },
      {
        name: '非正常 finish_reason=content_filter',
        response: () => makeSseCompletionResponse([
          JSON.stringify({ choices: [{ delta: { content: '半截正文' }, finish_reason: 'content_filter' }] }),
        ], false),
        expectedError: /finish_reason=content_filter/,
      },
      {
        name: '未执行工具调用',
        response: () => makeSseCompletionResponse([
          JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{}' } }] } }] }),
        ], true),
        expectedError: /未执行的工具调用/,
      },
    ];

    for (const testCase of cases) {
      mocks.hostWindow.fetch = vi.fn(async () => testCase.response());
      const lease: ZeroLayerRequestLease_ACU = {
        signal: new AbortController().signal,
        isCurrent: () => true,
        beforeDispatch: vi.fn(async () => undefined),
        commitReply: vi.fn(async () => undefined),
        preview: vi.fn(),
        endPreview: vi.fn(),
        fail: vi.fn(async () => undefined),
      };
      releaseForwarder?.();
      releaseForwarder = installZeroLayerRequestForwarder_ACU({
        isActive: () => true,
        claim: () => lease,
      });

      await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        body: JSON.stringify({
          messages: [{ role: 'user', content: `探索-${testCase.name}` }],
          type: 'quiet',
          stream: false,
          _acu_zero_layer_attempt_id: `attempt-err-${testCase.name}`,
        }),
      })).rejects.toMatchObject({ name: 'AbortError' });

      expect(lease.preview).not.toHaveBeenCalled();
      expect(lease.commitReply).not.toHaveBeenCalled();
      expect(lease.fail).toHaveBeenCalledWith(expect.objectContaining({
        message: expect.stringMatching(testCase.expectedError),
      }));
      expect(lease.endPreview).toHaveBeenCalledTimes(1);
    }
  });

  it('取消语义：流式读取期间中止 lease.signal 时触发 fail 且不提交正文或触发半截预览，宿主只收到 AbortError', async () => {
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

    expect(lease.preview).not.toHaveBeenCalled();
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
      expect(previews).toEqual(['事件开篇：警钟响彻哨站。']);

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

  it('第三方扩展替换消息数组、对象并改写内容后，串行与并发请求仍按 attemptId 绑定并转发主 API', async () => {
    await seedEnabledEnvelope('');
    const forwardedCalls: Array<{ url: unknown; init: any }> = [];
    mocks.hostWindow.fetch = vi.fn(async (url: unknown, init?: any) => {
      forwardedCalls.push({ url, init });
      return makeJsonCompletionResponse('扩展处理后的正文。');
    });

    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    try {
      mocks.invokeHostGeneration.mockImplementation(async (quietPrompt: string) => {
        const messages: Array<Record<string, unknown>> = [{ role: 'user', content: quietPrompt }];
        runtime.session.bindPrompt({ chat: messages });
        const settingsPayload: Record<string, unknown> = {
          messages: messages.map(message => ({ ...message, content: `[扩展]${message.content}` })),
          model: 'st-main-model',
          chat_completion_source: 'openai',
          type: 'quiet',
          stream: false,
        };
        runtime.session.bindSettings(settingsPayload);
        expect(settingsPayload._acu_zero_layer_attempt_id).toEqual(expect.any(String));

        const payload = {
          ...settingsPayload,
          messages: (settingsPayload.messages as Array<Record<string, unknown>>).map(message => ({
            ...message, content: `[发送]${message.content}`,
          })),
        };
        await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          body: JSON.stringify(payload),
        })).rejects.toMatchObject({ name: 'AbortError' });
      });

      const concurrent = await runtime.submitConcurrent('巡视哨站', {
        previewOnly: true, dbAssist: { plot: false, hybridRecall: false },
      });
      expect(concurrent.ok).toBe(true);
      expect(concurrent.body).toBe('扩展处理后的正文。');
      const published = await runtime.submit('巡视哨站', ['table'], undefined, undefined, {
        dbAssist: { plot: false, hybridRecall: false },
      });
      expect(published.turns.some(turn => turn.phase === 'published' && turn.body === '扩展处理后的正文。')).toBe(true);
      expect(forwardedCalls).toHaveLength(2);
      for (const call of forwardedCalls) {
        expect(call.url).toBe('/api/backends/chat-completions/generate');
        expect(call.init[INTERNAL_GENERATION_FETCH_ACU]).toBe(true);
        expect(JSON.parse(call.init.body).messages).toEqual([{ role: 'user', content: '[发送][扩展]巡视哨站' }]);
      }
    } finally {
      runtime.dispose();
    }
  });

  it('同聊天重发 CHAT_CHANGED 不作废已发出的首回合，响应仍可完成发布', async () => {
    await seedEnabledEnvelope('');
    const { session } = await loadZeroLayerRuntimeForPage_ACU();
    const prepared = await session.prepare('巡视哨站', ['table', 'simulation'], undefined, {
      dbAssist: { plot: false, hybridRecall: false },
    });
    const messages = [{ role: 'user', content: prepared.quietPrompt }];
    mocks.hostEventSource.emit('CHAT_COMPLETION_PROMPT_READY', { chat: messages });
    const payload = { messages };
    mocks.hostEventSource.emit('CHAT_COMPLETION_SETTINGS_READY', payload);
    const lease = session.claim({
      url: '/api/backends/chat-completions/generate', signal: prepared.signal,
      bodyText: JSON.stringify(payload), readPayload: async () => payload,
    })!;
    await lease.beforeDispatch();

    mocks.hostEventSource.emit('CHAT_CHANGED', mocks.chatId);

    expect(lease.isCurrent()).toBe(true);
    await lease.commitReply('哨站安全。');
    const published = await session.finish();
    expect(published.turns[0]).toMatchObject({ phase: 'published', body: '哨站安全。' });
  });

  it('复用聊天数组但替换同文载体时，CHAT_CHANGED 仍作废在途零层租约', async () => {
    await seedEnabledEnvelope('');
    const { session } = await loadZeroLayerRuntimeForPage_ACU();
    const prepared = await session.prepare('巡视哨站', ['table', 'simulation'], undefined, {
      dbAssist: { plot: false, hybridRecall: false },
    });
    mocks.chat.splice(0, mocks.chat.length, structuredClone(mocks.chat[0]));
    mocks.hostEventSource.emit('CHAT_CHANGED', mocks.chatId);

    expect(prepared.signal.aborted).toBe(true);
    expect(session.hasActiveTurn()).toBe(false);
  });

  describe('零层卡首楼自动启用', () => {
    const card = { name: '末日求生卡', data: { extensions: {
      zero_layer: true, acu_zero_layer_bootstrap: { tableTemplate: MINIMAL_BRIDGE_TABLE_DATA },
    } } };
    const initGameSession = vi.fn(async () => ({ success: true }));
    const store = new ZeroLayerStore_ACU();
    const waitForActivation = async () => {
      // 保存通知在 session 最后一次回读前发出；等页面确认完成，避免下一条用例撞上在途租约。
      await vi.waitFor(() => expect(showToastr_ACU).toHaveBeenCalledWith(
        'info', expect.stringContaining('自动切换至零层单楼模式'), '零层',
      ));
      expect(store.readSnapshot()?.enabled).toBe(true);
    };

    beforeEach(() => {
      vi.useFakeTimers();
      mocks.chat = [{ mes: '序幕：新开局' }];
      mocks.hostWindow.SillyTavern = { getContext: () => ({ characters: [card], characterId: 0 }) };
      mocks.hostWindow.AutoCardUpdaterAPI = { initGameSession };
    });

    afterEach(() => {
      vi.useRealTimers();
      delete mocks.hostWindow.SillyTavern;
      delete mocks.hostWindow.AutoCardUpdaterAPI;
    });

    it('首次 capture 抛 chat-unavailable，首楼渲染事件到达后重新捕获并启用', async () => {
      const capture = vi.spyOn(carrierContext, 'captureZeroLayerCarrier_ACU');
      const identity = mocks.chatId;
      mocks.chatId = '';
      try {
        installZeroLayerBootstrap_ACU();
        await vi.advanceTimersByTimeAsync(0);
        expect(capture.mock.results[0]).toMatchObject({ type: 'throw', value: { code: 'chat-unavailable' } });
        expect(initGameSession).not.toHaveBeenCalled();
      } finally {
        mocks.chatId = identity;
      }
      mocks.hostEventSource.emit('CHARACTER_MESSAGE_RENDERED', 0);
      await vi.advanceTimersByTimeAsync(0);
      expect(initGameSession).toHaveBeenCalledTimes(1);
      await waitForActivation();
    });

    it('短重试耗尽后，同聊天运行时加载完成仍可重入，连续事件不重复注入', async () => {
      const read = vi.spyOn(chatGateway, 'readChatFromHostStrict_ACU')
        .mockRejectedValue(new chatGateway.HostChatSaveNotStartedError_ACU('聊天尚未就绪'));
      await loadZeroLayerRuntimeForPage_ACU();
      await vi.advanceTimersByTimeAsync(2000);
      expect(read).toHaveBeenCalledTimes(4);
      expect(showToastr_ACU).toHaveBeenCalledWith('warning', expect.stringContaining('聊天尚未就绪'), '零层');
      read.mockRestore();
      notifyChatRuntimeReloaded_ACU(mocks.chatId);
      notifyChatRuntimeReloaded_ACU(mocks.chatId);
      await vi.advanceTimersByTimeAsync(0);
      await waitForActivation();
      expect(initGameSession).toHaveBeenCalledTimes(1);
    });

    it.each(['序列化前', '序列化后'])('首载模板后，Inventory %s补记填表模式，首楼仍完成桥接并启用', async timing => {
      const gateway = await vi.importActual<typeof chatGateway>('../../src/data/gateways/chat-gateway');
      vi.spyOn(chatGateway, 'saveChatToHostStrict_ACU').mockImplementation(gateway.saveChatToHostStrict_ACU);
      vi.spyOn(chatGateway, 'readChatFromHostStrict_ACU').mockImplementation(gateway.readChatFromHostStrict_ACU);
      vi.mocked(chatScope.getChatSheetGuideDataForIsolationKey_ACU).mockRestore();
      vi.spyOn(preferences, 'readFillModePreferences_ACU').mockReturnValue({
        ...preferences.normalizeFillModePreferences_ACU({ selectedMode: 'llm' }), source: 'stored',
      });
      const recovery = vi.spyOn(ZeroLayerRuntime_ACU.prototype, 'recoverBridge');
      initGameSession.mockImplementationOnce(async () => {
        const result = await resetCurrentChatTableStateFromTemplate_ACU(MINIMAL_BRIDGE_TABLE_DATA, { reason: 'game_init' });
        return { success: result.saved, message: result.error };
      });
      const host = mocks.sillyTavern;
      const table = mocks.table;
      const chatId = mocks.chatId;
      mocks.chatId = `chat-first-open-${timing}`;
      let persisted = structuredClone(mocks.chat);
      let reconcile: ReturnType<typeof reconcileCurrentChatFillModeOnOpen_ACU> | undefined;
      let saving = false;
      const nextSave = Promise.withResolvers<void>();
      mocks.sillyTavern = {
        ...host, chat: mocks.chat, chatId: mocks.chatId, chatMetadata: {},
        characterId: 0, characters: [{ ...card, avatar: 'card.png' }],
        saveChat: async () => {
          // 宿主 saveChatConditional 等待空档后才序列化 chat；下一次保存可晚于本次回读。
          if (saving) await nextSave.promise;
          const current = mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU | undefined;
          if (!reconcile && current?.branches[0].bridge?.phase === 'inventory') {
            if (timing === '序列化后') persisted = structuredClone(mocks.chat);
            saving = true;
            reconcile = reconcileCurrentChatFillModeOnOpen_ACU({ tableLoaded: true });
            saving = false;
            if (timing === '序列化后') return;
          }
          persisted = structuredClone(mocks.chat);
        },
      };
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([{}, ...persisted]));
      try {
        installZeroLayerBootstrap_ACU();
        await vi.advanceTimersByTimeAsync(0);
        await vi.waitFor(() => expect(showToastr_ACU).toHaveBeenCalled());
        nextSave.resolve();
        expect((await reconcile)?.record).toEqual({ recorded: true, mode: 'llm' });
        expect(initGameSession).toHaveBeenCalledTimes(1);
        expect(persisted[0].TavernDB_ACU_IsolatedData).toMatchObject({ '': { storageFrame: { checkpoint: { reason: 'init' } } } });
        expect(persisted[0].TavernDB_ACU_ScopedConfig).toMatchObject({ fillModeByIsolationKey: { '': { mode: 'llm' } } });
        expect(persisted[0][ZERO_LAYER_CARRIER_FIELD_ACU]).toMatchObject({
          enabled: true, revision: 7, turns: [], branches: [{ bridge: { phase: 'reconciled' } }],
        });
        expect(recovery).not.toHaveBeenCalled();
        await waitForActivation();
      } finally {
        nextSave.resolve();
        mocks.sillyTavern = host;
        mocks.chatId = chatId;
        mocks.table = table;
      }
    });

    describe('零回合显式启用', () => {
      const api = createZeroLayerExitApi_ACU();
      const crud = createTableCrudApi({ tableUpdateCallbacks: [], tableFillStartCallbacks: [], getApi: () => api });
      const insertRole = async (name: string) => {
        expect(await crud.insertRow('重要角色表', { 名称: name })).toBeGreaterThan(0);
      };

      beforeEach(async () => {
        mocks.sillyTavern.chat = mocks.chat;
        mocks.table = structuredClone(MINIMAL_BRIDGE_TABLE_DATA);
        const actual = await vi.importActual<typeof tableState>('../../src/service/zero-layer/table-state');
        vi.spyOn(tableState, 'captureZeroLayerTableInput_ACU').mockImplementation(actual.captureZeroLayerTableInput_ACU);
        vi.spyOn(chatScope, 'getCurrentChatTemplateScopeState_ACU').mockReturnValue({
          mode: 'chat_override', templateStr: JSON.stringify(MINIMAL_BRIDGE_TABLE_DATA),
        });
        installZeroLayerBootstrap_ACU();
        await vi.advanceTimersByTimeAsync(0);
        await waitForActivation();
      });

      afterEach(() => {
        delete mocks.sillyTavern.chat;
        mocks.table = { mate: { type: 'chatSheets', version: 1 } };
      });

      it('insertRow 后重新冻结首基线，逐阶段递增 revision，发布后下一回合继承新行', async () => {
        const initial = store.readSnapshot()!;
        await insertRole('林霁');
        const revisions: number[] = [];
        vi.spyOn(chatGateway, 'saveChatToHostStrict_ACU').mockImplementation(async () => {
          revisions.push((mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU).revision);
        });
        const refreshed = await api.setZeroLayerEnabled(true);
        expect(refreshed.sessionId).toBe(initial.sessionId);
        expect(refreshed.activeBranchId).toBe(initial.activeBranchId);
        expect(refreshed.branches[0].bridge!.migrationId).not.toBe(initial.branches[0].bridge!.migrationId);
        await expect(api.setZeroLayerEnabled(true)).resolves.toEqual(refreshed);
        const saves = ZERO_LAYER_BRIDGE_PHASES_ACU.length + 1;
        expect(revisions).toEqual(Array.from({ length: saves }, (_, index) => initial.revision + index + 1));
        expect(refreshed.revision).toBe(initial.revision + saves);
        await api.commitZeroLayerPreparedTurn({ input: '序章', body: '林霁抵达。', skipTableBackfill: true });
        await api.commitZeroLayerPreparedTurn({ input: '下一回合', body: '出发。', skipTableBackfill: true });
        const published = store.readSnapshot()!;
        expect(published.turns.map(turn => turn.phase)).toEqual(['published', 'published']);
        for (const turn of published.turns) {
          expect(turn.tableInput!.tableData.sheet_main).toMatchObject({ content: [['row_id', '名称'], [expect.any(String), '林霁']] });
        }
        await expect(api.setZeroLayerEnabled(true)).resolves.toEqual(published);
        await insertRole('新角色');
        await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'migration-conflict' });
        expect(store.readSnapshot()).toEqual(published);
      });

      it('物理表未变时不重新保存', async () => {
        const before = store.readSnapshot();
        const save = vi.spyOn(chatGateway, 'saveChatToHostStrict_ACU');
        await expect(api.setZeroLayerEnabled(true)).resolves.toEqual(before);
        mocks.chat[0].extra = { display_text: '仅更新显示' };
        await expect(api.setZeroLayerEnabled(true)).resolves.toEqual(before);
        expect(save).not.toHaveBeenCalled();
      });

      it('回放与 Inventory 写入之间来源再变，保存校验拒绝替换首基线', async () => {
        const before = store.readSnapshot();
        await insertRole('林霁');
        const save = vi.spyOn(chatGateway, 'saveChatToHostStrict_ACU');
        const commit = ZeroLayerStore_ACU.prototype.commit;
        vi.spyOn(ZeroLayerStore_ACU.prototype, 'commit').mockImplementationOnce(function (this: ZeroLayerStore_ACU, command, revision) {
          mocks.chat[0].extra = { display_text: '保存前变化' };
          return commit.call(this, command, revision);
        });
        await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'migration-conflict' });
        expect(save).not.toHaveBeenCalled();
        expect(store.readSnapshot()).toEqual(before);
      });

      it('并发捕获和锁外生成期间不重建，预览完成后可显式刷新', async () => {
        const runtime = await loadZeroLayerRuntimeForPage_ACU();
        const before = store.readSnapshot();
        await insertRole('林霁');
        mocks.invokeHostGeneration.mockImplementationOnce(async (quietPrompt: string) => {
          await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'pending-turn' });
          const messages = [{ role: 'user', content: quietPrompt }];
          runtime.session.bindPrompt({ chat: messages });
          const request = { messages, type: 'quiet', stream: false };
          runtime.session.bindSettings(request);
          await mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
            method: 'POST', body: JSON.stringify(request),
          });
        });
        vi.spyOn(forwarder, 'forwardZeroLayerHostRequest_ACU').mockImplementationOnce(async () => {
          expect(runtime.session.hasActiveTurn()).toBe(false);
          await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'migration-conflict' });
          return '预览';
        });
        await runtime.submitConcurrent('预览序章', { previewOnly: true, dbAssist: { hybridRecall: false } });
        expect(store.readSnapshot()).toEqual(before);
        expect((await api.setZeroLayerEnabled(true)).revision).toBeGreaterThan(before!.revision);
      });

      it('显式恢复不能替代重新启用，开场正文变更仍由物理历史校验拒绝', async () => {
        const runtime = await loadZeroLayerRuntimeForPage_ACU();
        const before = store.readSnapshot();
        await insertRole('林霁');
        await expect(runtime.recoverBridge()).rejects.toMatchObject({ code: 'migration-conflict' });
        expect(store.readSnapshot()).toEqual(before);
        mocks.chat[0].mes = '已编辑的开场';
        await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'source-changed' });
      });

      it.each(['checkpoint', '续写', '推演'])('不覆盖已有的%s状态', async kind => {
        if (kind === 'checkpoint') {
          const current = mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU;
          current.branches[0].checkpoints = { schemaVersion: 1, active: null, pending: null, cleanupPending: false, replayFrames: {} };
        } else if (kind === '续写') {
          await new ZeroLayerContinuationStore_ACU(store).updateState(state => { state.conversation.updatedAt++; });
        } else {
          await new ZeroLayerSimulationStore_ACU(store).updateState(state => { state.userRequirements.requirements.push('保留规划'); });
        }
        const before = store.readSnapshot();
        await insertRole('林霁');
        await expect(api.setZeroLayerEnabled(true)).rejects.toMatchObject({ code: 'migration-conflict' });
        expect(store.readSnapshot()).toEqual(before);
      });
    });

    it('面板关闭随存档保留，重载与聊天事件不会重启；卡片显式启用可清除标记', async () => {
      await setZeroLayerEnabledForPage_ACU(true);
      await getZeroLayerPageOperations_ACU().setEnabled(false);
      const closed = await store.readPersistedSnapshot();
      expect(closed).toMatchObject({ enabled: false, disabledByUser: true });
      mocks.chat = structuredClone(mocks.chat);
      const enable = vi.spyOn(ZeroLayerRuntime_ACU.prototype, 'setEnabled');
      mocks.hostEventSource.emit('CHAT_CHANGED', mocks.chatId);
      await vi.advanceTimersByTimeAsync(0);
      notifyChatRuntimeReloaded_ACU(mocks.chatId);
      await vi.advanceTimersByTimeAsync(0);
      expect(enable).not.toHaveBeenCalled();
      expect(store.readSnapshot()).toEqual(closed);

      await createZeroLayerExitApi_ACU().setZeroLayerEnabled(true);
      expect(store.readSnapshot()?.enabled).toBe(true);
      expect(store.readSnapshot()).not.toHaveProperty('disabledByUser');
    });

    it('自动启用途中回读到用户已关闭的权威存档，不覆盖关闭意图', async () => {
      const session = new ZeroLayerSession_ACU(store);
      await session.setEnabled(true);
      const closed = await session.setEnabled(false);
      const persisted = structuredClone(mocks.chat);
      delete (mocks.chat[0][ZERO_LAYER_CARRIER_FIELD_ACU] as ZeroLayerEnvelope_ACU).disabledByUser;
      vi.spyOn(chatGateway, 'readChatFromHostStrict_ACU').mockResolvedValueOnce(persisted);
      const commit = vi.spyOn(ZeroLayerStore_ACU.prototype, 'commit');
      const enable = vi.spyOn(ZeroLayerRuntime_ACU.prototype, 'setEnabled');
      installZeroLayerBootstrap_ACU();
      await vi.advanceTimersByTimeAsync(0);
      await vi.waitFor(() => expect(enable).toHaveBeenCalledTimes(1));
      await expect(enable.mock.results[0].value).resolves.toEqual(closed);
      expect(commit).not.toHaveBeenCalled();
      expect(store.readSnapshot()).toEqual(closed);
    });

    it('非就绪类 capture 错误明确提示，不按短重试反复执行', async () => {
      const capture = vi.spyOn(carrierContext, 'captureZeroLayerCarrier_ACU')
        .mockImplementation(() => { throw new ZeroLayerError_ACU('corrupt-data', '存档损坏'); });
      installZeroLayerBootstrap_ACU();
      await vi.advanceTimersByTimeAsync(2000);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(showToastr_ACU).toHaveBeenCalledWith('warning', expect.stringContaining('存档损坏'), '零层');
      expect(initGameSession).not.toHaveBeenCalled();
    });

    it('旧存档没有关闭标记：已 reconciled 且 revision > 6 仍续启原会话，不重灌模板', async () => {
      const opened = await new ZeroLayerSession_ACU(store).setEnabled(true);
      const legacy = await store.commit({ type: 'set-enabled', enabled: false }, opened.revision);
      expect(legacy).not.toHaveProperty('disabledByUser');
      expect(legacy.revision).toBeGreaterThan(6);
      expect(legacy.branches[0].bridge?.phase).toBe('reconciled');
      installZeroLayerBootstrap_ACU();
      await vi.advanceTimersByTimeAsync(0);
      await waitForActivation();
      expect(store.readSnapshot()?.sessionId).toBe(legacy.sessionId);
      expect(initGameSession).not.toHaveBeenCalled();
    });

    it('多楼聊天即使收到就绪信号也不自动启用', async () => {
      mocks.chat.push({ mes: '普通消息', is_user: true });
      installZeroLayerBootstrap_ACU();
      await vi.advanceTimersByTimeAsync(0);
      mocks.hostEventSource.emit('APP_READY');
      notifyChatRuntimeReloaded_ACU(mocks.chatId);
      await vi.advanceTimersByTimeAsync(2000);
      expect(initGameSession).not.toHaveBeenCalled();
      expect(store.readSnapshot()).toBeNull();
    });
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

  it('数组元组形式请求头（HeadersInit tuples）与 o1 禁流规则按酒馆约定原样处理', async () => {
    const received: Array<{ url: unknown; init: any }> = [];
    mocks.hostWindow.fetch = vi.fn(async (url: unknown, init?: any) => {
      received.push({ url, init });
      return makeJsonCompletionResponse('非流式 o1 正文。');
    });
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: true };

    const lease: ZeroLayerRequestLease_ACU = {
      signal: new AbortController().signal,
      isCurrent: () => true,
      beforeDispatch: vi.fn(async () => undefined),
      commitReply: vi.fn(async () => undefined),
      endPreview: vi.fn(),
      fail: vi.fn(async () => undefined),
    };
    releaseForwarder = installZeroLayerRequestForwarder_ACU({
      isActive: () => true,
      claim: () => lease,
    });

    await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: [
        ['X-CSRF-Token', 'tuple-csrf-token'],
        ['X-Tuple-Header', 'ok'],
      ],
      body: JSON.stringify({
        messages: [{ role: 'user', content: '执行侦察' }],
        chat_completion_source: 'openrouter',
        model: 'o1',
        type: 'quiet',
        stream: false,
        _acu_zero_layer_attempt_id: 'attempt-o1-tuple',
      }),
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(received).toHaveLength(1);
    expect(received[0].init.headers).toMatchObject({
      'X-CSRF-Token': 'tuple-csrf-token',
      'X-Tuple-Header': 'ok',
      'Content-Type': 'application/json',
    });
    expect(received[0].init.headers['0']).toBeUndefined();
    const sent = JSON.parse(received[0].init.body);
    expect(sent.stream).toBe(false);
    expect('_acu_zero_layer_attempt_id' in sent).toBe(false);
    expect(lease.commitReply).toHaveBeenCalledWith('非流式 o1 正文。');
  });

  it('步骤 2 与步骤 3 联动：turnPrompts 的 system/depth 段在串行与并发 Stage 2 中均随请求体原样转发且不重复拼接', async () => {
    await seedEnabledEnvelope('legacy-unused-preset');
    mocks.sillyTavern.chatCompletionSettings = { stream_openai: false };

    const forwardedBodies: Record<string, unknown>[] = [];
    mocks.hostWindow.fetch = vi.fn(async (_url: unknown, init?: any) => {
      forwardedBodies.push(JSON.parse(init.body));
      return makeJsonCompletionResponse('带有引导段的正文。');
    });

    const runtime = new ZeroLayerRuntime_ACU();
    runtime.install();
    try {
      // 模拟宿主根据第 4 参 systemPrompts（并入 main 末尾）与 bindPrompt（按逻辑深度插入 depth）装配最终请求体
      const simulateHostGenerate = async (
        quietPrompt: string,
        _signal: AbortSignal,
        _wiScan: string,
        systemPrompts?: ReadonlyArray<{ content: string; role?: string }>,
      ) => {
        const msgs: Array<Record<string, unknown>> = [
          { role: 'system', content: '[酒馆主提示]' },
          ...(systemPrompts ?? []).map(item => ({ role: item.role ?? 'system', content: item.content })),
          { role: 'assistant', content: '序幕：旧哨站的风雪' },
          { role: 'user', content: quietPrompt },
        ];
        runtime.session.bindPrompt({ chat: msgs });
        const settingsPayload: Record<string, unknown> = {
          messages: msgs,
          model: 'st-main-model',
          chat_completion_source: 'openai',
          type: 'quiet',
          stream: false,
          temperature: 0.85,
        };
        runtime.session.bindSettings(settingsPayload);
        await expect(mocks.hostWindow.fetch('/api/backends/chat-completions/generate', {
          method: 'POST',
          headers: { 'X-CSRF-Token': 'sync-csrf', 'Content-Type': 'application/json' },
          body: JSON.stringify(settingsPayload),
        })).rejects.toMatchObject({ name: 'AbortError' });
      };

      // 1) 并发 previewOnly 路径：Stage 1 捕获含 system/depth 的请求体，Stage 2 原样转发
      mocks.invokeHostGeneration.mockImplementationOnce(simulateHostGenerate);
      const concRes = await runtime.submitConcurrent('查看哨塔灯火', {
        previewOnly: true,
        dbAssist: { plot: false, hybridRecall: false },
        turnPrompts: [
          { id: 'ev-sys', content: '[营地事件协议]', position: 'system', role: 'system' },
          { id: 'ev-d1', content: '[记忆召回片段]', position: 'depth', depth: 1, role: 'system' },
          { id: 'ev-d0', content: '[决策点停顿提醒]', position: 'depth', depth: 0, role: 'system' },
        ],
      });
      expect(concRes.ok).toBe(true);
      expect(concRes.committed).toBe(false);
      expect(forwardedBodies).toHaveLength(1);
      expect(forwardedBodies[0].messages).toEqual([
        { role: 'system', content: '[酒馆主提示]' },
        { role: 'system', content: '[营地事件协议]' },
        { role: 'assistant', content: '序幕：旧哨站的风雪' },
        { role: 'system', content: '[记忆召回片段]' },
        { role: 'user', content: '查看哨塔灯火' },
        { role: 'system', content: '[决策点停顿提醒]' },
      ]);
      expect('_acu_zero_layer_attempt_id' in forwardedBodies[0]).toBe(false);

      // 2) 串行路径：同样把含 system/depth 的原始请求体原样转发到主 API
      mocks.invokeHostGeneration.mockImplementationOnce(simulateHostGenerate);
      const published = await runtime.submit('走向铁门', ['table'], undefined, undefined, {
        dbAssist: { plot: false, hybridRecall: false },
        turnPrompts: [
          { id: 'ser-sys', content: '[串行事件协议]', position: 'system', role: 'system' },
          { id: 'ser-d0', content: '[串行末段提醒]', position: 'depth', depth: 0, role: 'user' },
        ],
      });
      expect(published.turns.some(t => t.input === '走向铁门' && t.phase === 'published')).toBe(true);
      expect(forwardedBodies).toHaveLength(2);
      expect(forwardedBodies[1].messages).toEqual([
        { role: 'system', content: '[酒馆主提示]' },
        { role: 'system', content: '[串行事件协议]' },
        { role: 'assistant', content: '序幕：旧哨站的风雪' },
        { role: 'user', content: '走向铁门' },
        { role: 'user', content: '[串行末段提醒]' },
      ]);
      expect('_acu_zero_layer_attempt_id' in forwardedBodies[1]).toBe(false);
      expect(mocks.getApiConfigByPreset).not.toHaveBeenCalled();
      expect(mocks.callAIWithResolvedPreset).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });
});
