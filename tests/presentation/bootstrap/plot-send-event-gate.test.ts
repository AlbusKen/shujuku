import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installHostEventWaitGate_ACU,
  installPlotSendEventGate_ACU,
  redirectPlotSendEvent_ACU,
} from '../../../src/presentation/bootstrap/plot-send-event-gate';

function createSource() {
  const listeners = new Map<string, Array<(...args: any[]) => any>>();
  const source = {
    emit: async (event: string, ...args: any[]) => {
      for (const listener of listeners.get(event) ?? []) await listener(...args);
    },
    on: (event: string, listener: (...args: any[]) => any) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
  };
  return source;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('installPlotSendEventGate_ACU 取消后解锁宿主', () => {
  it('redirect 后 emit reject，下一任务只解锁一次且先于 resume', async () => {
    const source = createSource();
    const order: string[] = [];
    const release = vi.fn(() => { order.push('release'); });
    const factory = vi.fn(() => release);
    const resume = vi.fn(() => { order.push('resume'); });
    const params = {};
    source.on('after_commands', (_type: string, p: object) => redirectPlotSendEvent_ACU(p, resume));
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: factory });

    await expect(source.emit('after_commands', 'normal', params, false)).rejects.toMatchObject({ name: 'AbortError' });
    // 身份在抛错时同步捕获，解锁本身延后到宿主退出本次 Generate 之后。
    expect(factory).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['release', 'resume']);
    await vi.advanceTimersByTimeAsync(10);
    expect(release).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
  });

  it('null redirect（失败退出）同样解锁，不调用 resume', async () => {
    const source = createSource();
    const release = vi.fn();
    source.on('after_commands', (_type: string, p: object) => redirectPlotSendEvent_ACU(p));
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: () => release });

    await expect(source.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledOnce();
  });

  it('没有 redirect 时不解锁，也不改变返回值', async () => {
    const source = createSource();
    const factory = vi.fn(() => vi.fn());
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: factory });

    await expect(source.emit('after_commands', 'normal', {}, false)).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it('解锁工厂或解锁函数抛错不改变取消传播，resume 仍执行', async () => {
    const source = createSource();
    const resume = vi.fn();
    source.on('after_commands', (_type: string, p: object) => redirectPlotSendEvent_ACU(p, resume));
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: () => () => { throw new Error('boom'); } });

    await expect(source.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenCalledOnce();

    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: () => { throw new Error('factory'); } });
    await expect(source.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it('重复安装保持幂等且 releaseHost 可被替换', async () => {
    const source = createSource();
    const first = vi.fn();
    const second = vi.fn();
    source.on('after_commands', (_type: string, p: object) => redirectPlotSendEvent_ACU(p));
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: () => first });
    const wrapped = source.emit;
    installPlotSendEventGate_ACU(source, 'after_commands', { releaseHost: () => second });
    expect(source.emit).toBe(wrapped);

    await expect(source.emit('after_commands', 'normal', {}, false)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});

describe('installHostEventWaitGate_ACU 取消后解锁宿主', () => {
  it('等待门 reject 时下一任务解锁并重新抛出原错误', async () => {
    const source = createSource();
    const release = vi.fn();
    const factory = vi.fn(() => release);
    const error = new DOMException('召回失败', 'AbortError');
    installHostEventWaitGate_ACU(source, 'rendered', async () => { throw error; }, { releaseHost: factory });

    await expect(source.emit('rendered', 0)).rejects.toBe(error);
    expect(factory).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledOnce();
  });

  it('wait 成功时不解锁', async () => {
    const source = createSource();
    const factory = vi.fn(() => vi.fn());
    installHostEventWaitGate_ACU(source, 'rendered', async () => {}, { releaseHost: factory });

    await expect(source.emit('rendered', 0)).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it('原始派发自身抛错不经过解锁路径', async () => {
    const source = createSource();
    const factory = vi.fn(() => vi.fn());
    const error = new Error('listener');
    source.on('rendered', () => { throw error; });
    installHostEventWaitGate_ACU(source, 'rendered', async () => {}, { releaseHost: factory });

    await expect(source.emit('rendered', 0)).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it('兜底监听器吞掉异常且不解锁', async () => {
    const source = createSource();
    const original = source.emit;
    const factory = vi.fn(() => vi.fn());
    installHostEventWaitGate_ACU(source, 'rendered', async () => { throw new Error('cancel'); }, {
      listenerFallback: true, releaseHost: factory,
    });

    // 宿主以安装前绑定的副本派发，绕过外层包裹。
    await expect(original('rendered', 0)).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it('重复安装只替换 wait 与 releaseHost，不重复包裹', async () => {
    const source = createSource();
    const first = vi.fn();
    const second = vi.fn();
    const firstWait = vi.fn(async () => {});
    installHostEventWaitGate_ACU(source, 'rendered', firstWait, { releaseHost: () => first });
    const wrapped = source.emit;
    installHostEventWaitGate_ACU(source, 'rendered', async () => { throw new Error('cancel'); }, { releaseHost: () => second });
    expect(source.emit).toBe(wrapped);

    await expect(source.emit('rendered', 0)).rejects.toThrow('cancel');
    await vi.advanceTimersByTimeAsync(0);
    expect(firstWait).not.toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it('解锁回调返回 undefined 时不排程', async () => {
    const source = createSource();
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    installHostEventWaitGate_ACU(source, 'rendered', async () => { throw new Error('cancel'); }, { releaseHost: () => undefined });

    await expect(source.emit('rendered', 0)).rejects.toThrow('cancel');
    expect(timeout).not.toHaveBeenCalled();
    timeout.mockRestore();
  });
});
