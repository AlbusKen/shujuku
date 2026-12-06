// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  hostDoc: null as Document | null,
  hasCarrierField: true,
  carrierContext: null as any,
  envelope: null as any,
  assertCarrierError: null as Error | null,
  ordinaryStateError: null as Error | null,
  hostInvocation: false,
  hostContext: null as any,
  runtimeMock: null as any,
  toastCalls: [] as any[],
}));

vi.mock('../../../src/shared/runtime-env', () => ({
  getHostWindow: () => ({
    document: h.hostDoc,
    fetch: vi.fn(),
  }),
}));

vi.mock('../../../src/shared/host-input', () => ({
  getSendTextareaValue_ACU: () => {
    const el = h.hostDoc?.getElementById('send_textarea') as HTMLTextAreaElement | null;
    return el?.value ?? '';
  },
  setSendTextareaValue_ACU: (value: string) => {
    const el = h.hostDoc?.getElementById('send_textarea') as HTMLTextAreaElement | null;
    if (!el) return false;
    el.value = value;
    return true;
  },
}));

vi.mock('../../../src/service/zero-layer/carrier-context', () => ({
  hasZeroLayerCarrierField_ACU: () => h.hasCarrierField,
  captureZeroLayerCarrier_ACU: () => h.carrierContext,
  assertZeroLayerCarrier_ACU: (ctx: any) => {
    if (h.assertCarrierError) throw h.assertCarrierError;
    if (ctx !== h.carrierContext) throw new Error('scope-changed');
  },
  readZeroLayerCarrier_ACU: () => h.envelope,
}));

vi.mock('../../../src/service/zero-layer/ordinary-state', () => ({
  readOrdinaryZeroLayerState_ACU: () => {
    if (h.ordinaryStateError) throw h.ordinaryStateError;
    return null;
  },
}));

vi.mock('../../../src/service/zero-layer/host-generation', () => ({
  isZeroLayerHostInvocation_ACU: () => h.hostInvocation,
  getZeroLayerHostContext_ACU: () => h.hostContext,
  requireZeroLayerHostGeneration_ACU: () => h.hostContext,
}));

vi.mock('../../../src/service/zero-layer/feature-policy', () => ({
  isZeroLayerFeatureEnabled_ACU: () => true,
  assertZeroLayerFeatureEnabled_ACU: () => undefined,
}));

vi.mock('../../../src/service/zero-layer/runtime', () => ({
  getZeroLayerRuntime_ACU: () => h.runtimeMock,
}));

vi.mock('../../../src/service/zero-layer/ordinary-context', () => ({
  bindOrdinaryZeroLayerContext_ACU: vi.fn(),
  installOrdinaryZeroLayerRequestGate_ACU: () => () => undefined,
  invalidateOrdinaryZeroLayerRequests_ACU: vi.fn(),
}));

vi.mock('../../../src/service/zero-layer/notifications', () => ({
  subscribeZeroLayerChanges_ACU: () => () => undefined,
}));

vi.mock('../../../src/shared/chat-runtime-reload-signal', () => ({
  subscribeChatRuntimeReloaded_ACU: () => () => undefined,
}));

vi.mock('../../../src/presentation/components/zero-layer-stable-view', () => ({
  ZeroLayerStableView_ACU: class {
    isMounted = false;
    mount = vi.fn(async () => { this.isMounted = true; });
    resync = vi.fn(async () => undefined);
    dispose = vi.fn(() => { this.isMounted = false; });
    setBusy = vi.fn();
    isSourceCurrent = vi.fn(() => true);
    bindGameFrame = vi.fn();
  },
}));

vi.mock('../../../src/presentation/theme/toast', () => ({
  showToastr_ACU: (...args: any[]) => { h.toastCalls.push(args); },
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: { apiPresets: [] },
}));

import { installZeroLayerInputGate_ACU } from '../../../src/presentation/bootstrap/zero-layer-input';
import {
  installZeroLayerBootstrap_ACU,
  registerZeroLayerInputTransformForPage_ACU,
  submitZeroLayerInputForPage_ACU,
} from '../../../src/presentation/bootstrap/zero-layer-bootstrap';
import { createZeroLayerExitApi_ACU } from '../../../src/presentation/bootstrap/api-groups/zero-layer-api';

function flushMacrotasks(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 10));
}

function createFakeEventSource() {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const originalEmit = vi.fn((event: string, ...args: any[]) => ({ passedThrough: true, event, args }));
  return {
    originalEmit,
    emit: originalEmit as (event: string, ...args: any[]) => any,
    on: vi.fn((event: string, fn: (...args: any[]) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
    }),
    removeListener: vi.fn((event: string, fn: (...args: any[]) => void) => {
      listeners.get(event)?.delete(fn);
    }),
  };
}

describe('zero-layer input gate & input transform API', () => {
  let textarea: HTMLTextAreaElement;
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    h.toastCalls = [];
    h.hostDoc = document.implementation.createHTMLDocument('host');
    h.hostDoc.body.innerHTML = '<textarea id="send_textarea"></textarea>';
    textarea = h.hostDoc.getElementById('send_textarea') as HTMLTextAreaElement;
    h.hasCarrierField = true;
    h.assertCarrierError = null;
    h.ordinaryStateError = null;
    h.hostInvocation = false;
    h.carrierContext = {
      key: '["char-1","chat-1"]',
      carrier: { mes: '开场白', _acu_zero_layer_v1: {} },
      chat: [{ mes: '开场白' }],
    };
    h.envelope = {
      sessionId: 'sess-1',
      activeBranchId: 'br-main',
      enabled: true,
      revision: 1,
      turns: [],
    };
    h.runtimeMock = {
      install: vi.fn(),
      invalidate: vi.fn(),
      cancel: vi.fn(),
      dispose: vi.fn(),
      session: {
        hasActiveTurn: vi.fn(() => false),
        bindPrompt: vi.fn(),
        bindSettings: vi.fn(),
        isSourceCurrent: vi.fn(() => true),
      },
      store: {
        readSnapshot: vi.fn(() => h.envelope),
      },
      submitQueued: vi.fn(async () => ({
        sessionId: 'sess-1',
        activeBranchId: 'br-main',
        revision: 2,
      })),
    };
  });

  afterEach(() => {
    while (cleanups.length) {
      try { cleanups.pop()?.(); } catch { /* ignore */ }
    }
  });

  it('passes through ordinary sends when no zero-layer carrier exists, after uninstall, or for quiet/committed', async () => {
    const source = createFakeEventSource();
    const submit = vi.fn(async () => undefined);
    const report = vi.fn();
    const uninstall = installZeroLayerInputGate_ACU(source, 'GENERATION_AFTER_COMMANDS', submit, report, ['CHAT_CHANGED']);
    cleanups.push(uninstall);

    // 1. 无零层字段时透传普通发送
    h.hasCarrierField = false;
    textarea.value = '普通对话内容';
    const res1 = source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
    expect(res1).toEqual({ passedThrough: true, event: 'GENERATION_AFTER_COMMANDS', args: ['normal', {}, false] });
    expect(source.originalEmit).toHaveBeenCalledTimes(1);

    // 2. quiet 内部调用透传
    h.hasCarrierField = true;
    const res2 = source.emit('GENERATION_AFTER_COMMANDS', 'quiet', {}, false);
    expect(res2.passedThrough).toBe(true);
    expect(source.originalEmit).toHaveBeenCalledTimes(2);

    // 3. 已 committed 退出归档透传
    h.envelope = { ...h.envelope, exitManifest: { phase: 'committed' } };
    const res3 = source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
    expect(res3.passedThrough).toBe(true);
    expect(source.originalEmit).toHaveBeenCalledTimes(3);

    // 4. 卸载后恢复原生透传
    h.envelope = { sessionId: 'sess-1', activeBranchId: 'br-main', enabled: true };
    uninstall();
    const res4 = source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
    expect(res4.passedThrough).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('intercepts zero-layer send, submits raw input without transform, and clears textarea on success', async () => {
    const source = createFakeEventSource();
    const submit = vi.fn(async () => undefined);
    const report = vi.fn();
    const uninstall = installZeroLayerInputGate_ACU(source, 'GENERATION_AFTER_COMMANDS', submit, report, ['CHAT_CHANGED']);
    cleanups.push(uninstall);

    textarea.value = '我决定沿着河岸探索废弃电站。';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    expect(source.originalEmit).not.toHaveBeenCalled();

    await flushMacrotasks();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('我决定沿着河岸探索废弃电站。');
    expect(textarea.value).toBe('');
    expect(report).not.toHaveBeenCalled();
  });

  it('applies sync and async resolveInput transforms and still clears textarea by matching original raw input', async () => {
    const source = createFakeEventSource();
    const submit = vi.fn(async () => undefined);
    const report = vi.fn();
    const observedCtx: any[] = [];

    const raw28 = '派林野和老陶去西侧仓库搜寻净水滤芯和电池物资。';
    const uninstallSync = installZeroLayerInputGate_ACU(
      source,
      'GENERATION_AFTER_COMMANDS',
      submit,
      report,
      ['CHAT_CHANGED'],
      ctx => {
        observedCtx.push(ctx);
        return `<surv-turn><action>${ctx.raw}</action></surv-turn>`;
      },
    );

    textarea.value = raw28;
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();

    expect(observedCtx[0]).toEqual({
      carrier: h.carrierContext.carrier,
      envelope: { sessionId: 'sess-1', activeBranchId: 'br-main', enabled: true },
      sessionId: 'sess-1',
      activeBranchId: 'br-main',
      raw: raw28,
    });
    expect(submit).toHaveBeenLastCalledWith(`<surv-turn><action>${raw28}</action></surv-turn>`);
    // 关键：提交的是打包后的 <surv-turn>，但清空比对的是原始 28 字输入，因此能正常清空
    expect(textarea.value).toBe('');
    uninstallSync();

    // 异步变换器 + 返回 null/undefined 沿用原文
    const uninstallAsync = installZeroLayerInputGate_ACU(
      source,
      'GENERATION_AFTER_COMMANDS',
      submit,
      report,
      ['CHAT_CHANGED'],
      async ctx => {
        await new Promise(resolve => setTimeout(resolve, 5));
        if (ctx.raw === '保持原文') return null;
        return `<surv-turn async="1">${ctx.raw}</surv-turn>`;
      },
    );
    cleanups.push(uninstallAsync);

    textarea.value = raw28;
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(submit).toHaveBeenLastCalledWith(`<surv-turn async="1">${raw28}</surv-turn>`);
    expect(textarea.value).toBe('');

    textarea.value = '保持原文';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(submit).toHaveBeenLastCalledWith('保持原文');
    expect(textarea.value).toBe('');
    expect(report).not.toHaveBeenCalled();
  });

  it('fails closed and preserves #send_textarea draft when resolveInput throws synchronously or rejects asynchronously', async () => {
    const source = createFakeEventSource();
    const submit = vi.fn(async () => undefined);
    const report = vi.fn();

    // 同步抛错
    const syncErr = new Error('sync-transform-boom');
    const uninstallSync = installZeroLayerInputGate_ACU(
      source, 'GENERATION_AFTER_COMMANDS', submit, report, ['CHAT_CHANGED'],
      () => { throw syncErr; },
    );
    textarea.value = '重要草稿不能丢-sync';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();
    expect(submit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(syncErr);
    expect(textarea.value).toBe('重要草稿不能丢-sync');
    uninstallSync();

    // 异步 reject
    report.mockClear();
    const asyncErr = new Error('async-transform-boom');
    const uninstallAsync = installZeroLayerInputGate_ACU(
      source, 'GENERATION_AFTER_COMMANDS', submit, report, ['CHAT_CHANGED'],
      async () => {
        await Promise.resolve();
        throw asyncErr;
      },
    );
    cleanups.push(uninstallAsync);
    textarea.value = '重要草稿不能丢-async';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();
    expect(submit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(asyncErr);
    expect(textarea.value).toBe('重要草稿不能丢-async');
  });

  it('aborts fail-closed and preserves draft if chat switches, branch changes, or gate uninstalls during async resolveInput', async () => {
    const source = createFakeEventSource();
    const submit = vi.fn(async () => undefined);
    const report = vi.fn();
    let resolvePending!: (val: string) => void;

    const uninstall = installZeroLayerInputGate_ACU(
      source, 'GENERATION_AFTER_COMMANDS', submit, report, ['CHAT_CHANGED'],
      () => new Promise<string>(resolve => { resolvePending = resolve; }),
    );
    cleanups.push(uninstall);

    // 场景 A：异步变换期间切分支 / enabled 变更
    textarea.value = '切聊天前的草稿';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();
    h.envelope = { ...h.envelope, activeBranchId: 'br-other' };
    resolvePending('<surv-turn>packed</surv-turn>');
    await flushMacrotasks();

    expect(submit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls[0][0] as Error).message).toBe('zero-layer-scope-changed');
    expect(textarea.value).toBe('切聊天前的草稿');

    // 场景 B：异步变换期间收到 CHAT_CHANGED 失效事件
    report.mockClear();
    h.envelope = { sessionId: 'sess-1', activeBranchId: 'br-main', enabled: true };
    textarea.value = '事件失效前的草稿';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();
    source.emit('CHAT_CHANGED');
    resolvePending('<surv-turn>packed-2</surv-turn>');
    await flushMacrotasks();

    expect(submit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls[0][0] as Error).message).toBe('zero-layer-scope-changed');
    expect(textarea.value).toBe('事件失效前的草稿');

    // 场景 C：异步变换期间门禁被卸载（active = false）
    report.mockClear();
    textarea.value = '卸载前的草稿';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();
    uninstall();
    resolvePending('<surv-turn>packed-3</surv-turn>');
    await flushMacrotasks();

    expect(submit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls[0][0] as Error).message).toBe('zero-layer-scope-changed');
    expect(textarea.value).toBe('卸载前的草稿');
  });

  it('chains registered transforms in order, supports idempotent unregister, and NEVER applies transforms inside submitZeroLayerInput', async () => {
    const source = createFakeEventSource();
    h.hostContext = {
      eventSource: source,
      eventTypes: {
        GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
        CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
        CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
        CHAT_CHANGED: 'CHAT_CHANGED',
        MESSAGE_DELETED: 'MESSAGE_DELETED',
        MESSAGE_SWIPED: 'MESSAGE_SWIPED',
        GENERATION_STOPPED: 'GENERATION_STOPPED',
      },
    };

    installZeroLayerBootstrap_ACU();
    const api = createZeroLayerExitApi_ACU();
    expect(typeof api.registerZeroLayerInputTransform).toBe('function');

    const callLog: string[] = [];
    const unregister1 = api.registerZeroLayerInputTransform(ctx => {
      callLog.push(`t1:${ctx.raw}`);
      return `[step1:${ctx.raw}]`;
    });
    const unregister2 = registerZeroLayerInputTransformForPage_ACU(ctx => {
      callLog.push(`t2:${ctx.raw}`);
      return null; // 保留上一步结果
    });
    const unregister3 = api.registerZeroLayerInputTransform(async ctx => {
      callLog.push(`t3:${ctx.raw}`);
      await Promise.resolve();
      return `<surv-turn>${ctx.raw}</surv-turn>`;
    });
    cleanups.push(unregister1, unregister2, unregister3);

    // 1. 原生输入框发送经过串联变换，且按原草稿清空 textarea
    textarea.value = '修筑北门木栅栏';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();

    expect(callLog).toEqual([
      't1:修筑北门木栅栏',
      't2:[step1:修筑北门木栅栏]',
      't3:[step1:修筑北门木栅栏]',
    ]);
    expect(h.runtimeMock.submitQueued).toHaveBeenCalledTimes(1);
    expect(h.runtimeMock.submitQueued).toHaveBeenCalledWith('<surv-turn>[step1:修筑北门木栅栏]</surv-turn>', ['table']);
    expect(textarea.value).toBe('');

    // 2. 直接调用 submitZeroLayerInput / submitZeroLayerInputForPage_ACU 绝不二次触发变换器
    callLog.length = 0;
    h.runtimeMock.submitQueued.mockClear();
    await api.submitZeroLayerInput('<surv-turn>外部已打包回合</surv-turn>');
    await submitZeroLayerInputForPage_ACU('直接 API 提交');
    expect(callLog).toEqual([]);
    expect(h.runtimeMock.submitQueued).toHaveBeenNthCalledWith(1, '<surv-turn>外部已打包回合</surv-turn>', ['table']);
    expect(h.runtimeMock.submitQueued).toHaveBeenNthCalledWith(2, '直接 API 提交', ['table']);

    // 3. 幂等注销恢复原行为
    unregister1();
    unregister1(); // 幂等重复调用无副作用
    unregister2();
    unregister3();

    h.runtimeMock.submitQueued.mockClear();
    textarea.value = '注销后直发原文';
    await expect(source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await flushMacrotasks();

    expect(callLog).toEqual([]);
    expect(h.runtimeMock.submitQueued).toHaveBeenCalledWith('注销后直发原文', ['table']);
    expect(textarea.value).toBe('');
  });
});
