/**
 * @vitest-environment jsdom
 */
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h } from 'vue';

const mocks = vi.hoisted(() => ({
  inspectMismatch: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('../../../src/service/agent/agent-standalone-runtime', () => ({
  inspectCurrentChatAgentTakeoverMismatch_ACU: (...args: unknown[]) => mocks.inspectMismatch(...args),
}));

vi.mock('../../../src/shared/notice-hub', async () => {
  const actual = await vi.importActual<typeof import('../../../src/shared/notice-hub')>('../../../src/shared/notice-hub');
  return {
    ...actual,
    notify_ACU: (...args: unknown[]) => mocks.notify(...args),
  };
});

import { useChatChangedListener, useChatMutationTick } from '../../../src/presentation-v2/composables/useChatChangedListener';
import { useIndependentModulesStore } from '../../../src/presentation-v2/stores/independent-modules-store';
import { _set_currentChatFileIdentifier_ACU } from '../../../src/service/runtime/state-manager';
import { notifyChatMutationReloaded_ACU, notifyChatRuntimeReloaded_ACU } from '../../../src/shared/chat-runtime-reload-signal';
import { _set_SillyTavern_API_ACU } from '../../../src/shared/host-api';
import {
  _resetSettingsLoadReadinessForTests_ACU,
  notifySettingsLoaded_ACU,
  setSettingsDeferredLoadPending_ACU,
  setSettingsStorageReadyForSave_ACU,
} from '../../../src/shared/settings-load-readiness';

function createEventSource() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    on: vi.fn((name: string, listener: (...args: unknown[]) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    }),
    removeListener: vi.fn((name: string, listener: (...args: unknown[]) => void) => { listeners.get(name)?.delete(listener); }),
    emit: (name: string, ...args: unknown[]) => { for (const listener of listeners.get(name) ?? []) listener(...args); },
    count: (name: string) => listeners.get(name)?.size ?? 0,
  };
}

function mountListener() {
  const host = defineComponent({ setup() { useChatChangedListener(); return () => h('div'); } });
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(host);
  app.mount(el);
  return app;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  mocks.inspectMismatch.mockReset();
  mocks.notify.mockReset();
  _set_currentChatFileIdentifier_ACU('');
  _resetSettingsLoadReadinessForTests_ACU();
});
afterEach(() => {
  vi.useRealTimers();
  _set_SillyTavern_API_ACU(undefined);
  _resetSettingsLoadReadinessForTests_ACU();
});

describe('useChatChangedListener · 楼层变动计数', () => {
  it('删楼与 swipe 事件聚合成一次楼层变动计数，卸载后退订', async () => {
    const eventSource = createEventSource();
    _set_SillyTavern_API_ACU({ eventSource, eventTypes: { CHAT_CHANGED: 'chat_changed', MESSAGE_DELETED: 'message_deleted', MESSAGE_SWIPED: 'message_swiped' } } as any);
    const tick = useChatMutationTick();
    const before = tick.value;
    const app = mountListener();

    // 批量删楼会连发多次事件：防抖窗口内只算一次。
    eventSource.emit('message_deleted', 5);
    eventSource.emit('message_deleted', 4);
    eventSource.emit('message_swiped', 3);
    expect(tick.value).toBe(before);
    await vi.advanceTimersByTimeAsync(300);
    expect(tick.value).toBe(before + 1);

    app.unmount();
    expect(eventSource.count('message_deleted')).toBe(0);
    expect(eventSource.count('message_swiped')).toBe(0);
    eventSource.emit('message_deleted', 2);
    await vi.advanceTimersByTimeAsync(300);
    expect(tick.value).toBe(before + 1);
  });

  it('宿主未暴露楼层事件名时只订阅聊天切换，不报错', () => {
    const eventSource = createEventSource();
    _set_SillyTavern_API_ACU({ eventSource, eventTypes: { CHAT_CHANGED: 'chat_changed' } } as any);
    const app = mountListener();
    expect(eventSource.on).toHaveBeenCalledTimes(1);
    expect(eventSource.on).toHaveBeenCalledWith('chat_changed', expect.any(Function));
    app.unmount();
  });

  it('删楼异步重载完成信号立即刷新计数并清除待触发防抖，不重复刷两次', async () => {
    const eventSource = createEventSource();
    _set_SillyTavern_API_ACU({ eventSource, eventTypes: { CHAT_CHANGED: 'chat_changed', MESSAGE_DELETED: 'message_deleted' } } as any);
    const tick = useChatMutationTick();
    const before = tick.value;
    const app = mountListener();

    eventSource.emit('message_deleted', 2);
    expect(tick.value).toBe(before);
    // 删楼回放 + 世界书刷新完成后发出完成信号，立即推进计数并取消原 300ms 计时器。
    notifyChatMutationReloaded_ACU();
    expect(tick.value).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(500);
    expect(tick.value).toBe(before + 1);

    app.unmount();
    notifyChatMutationReloaded_ACU();
    expect(tick.value).toBe(before + 1);
  });

  it('首屏直接加载已接管角色卡时（未再触发 CHAT_CHANGED），经由 currentChatFileIdentifier_ACU 与设置就绪后执行失配检测并与后续同卡 CHAT_CHANGED 防重', async () => {
    const eventSource = createEventSource();
    _set_SillyTavern_API_ACU({
      eventSource,
      eventTypes: { CHAT_CHANGED: 'chat_changed' },
    } as any);
    _set_currentChatFileIdentifier_ACU('card-initial-chat');
    setSettingsDeferredLoadPending_ACU(true);
    mocks.inspectMismatch.mockResolvedValue({
      mismatch: true,
      bookNames: ['InitBook'],
      reason: 'active_snapshot',
    });

    const pinia = createPinia();
    setActivePinia(pinia);
    const modulesStore = useIndependentModulesStore(pinia);
    const host = defineComponent({ setup() { useChatChangedListener(); return () => h('div'); } });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(host);
    app.use(pinia);
    app.mount(el);

    // 设置未就绪前不触发
    await Promise.resolve();
    expect(mocks.inspectMismatch).not.toHaveBeenCalled();

    // 设置就绪后自动执行首屏失配检测
    setSettingsDeferredLoadPending_ACU(false);
    setSettingsStorageReadyForSave_ACU(true);
    notifySettingsLoaded_ACU();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.inspectMismatch).toHaveBeenCalledTimes(1);
    expect(modulesStore.agentMismatch).toEqual({
      mismatch: true,
      bookNames: ['InitBook'],
      reason: 'active_snapshot',
    });
    expect(mocks.notify).toHaveBeenCalledTimes(1);

    // 紧随其后的同卡 CHAT_CHANGED 受防重签名保护，不重复刷屏
    eventSource.emit('chat_changed', 'card-initial-chat');
    notifyChatRuntimeReloaded_ACU('card-initial-chat');
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.notify).toHaveBeenCalledTimes(1);
    app.unmount();
  });

  it('失配检测读取失败（checkFailed=true）时保留已有告警状态，不误清 agentMismatch', async () => {
    const eventSource = createEventSource();
    _set_SillyTavern_API_ACU({
      eventSource,
      eventTypes: { CHAT_CHANGED: 'chat_changed' },
    } as any);
    setSettingsDeferredLoadPending_ACU(false);
    setSettingsStorageReadyForSave_ACU(true);

    const pinia = createPinia();
    setActivePinia(pinia);
    const modulesStore = useIndependentModulesStore(pinia);
    modulesStore.setAgentMismatch({
      mismatch: true,
      bookNames: ['ExistingBook'],
      reason: 'active_snapshot',
    });
    mocks.inspectMismatch.mockResolvedValue({
      mismatch: false,
      bookNames: [],
      checkFailed: true,
      error: 'read failed',
    });

    const host = defineComponent({ setup() { useChatChangedListener(); return () => h('div'); } });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp(host);
    app.use(pinia);
    app.mount(el);

    // 初始运行重载触发首屏检测
    notifyChatRuntimeReloaded_ACU('chat-read-err');
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.inspectMismatch).toHaveBeenCalledTimes(1);
    expect(modulesStore.agentMismatch).toEqual({
      mismatch: true,
      bookNames: ['ExistingBook'],
      reason: 'active_snapshot',
    });
    app.unmount();
  });
});
