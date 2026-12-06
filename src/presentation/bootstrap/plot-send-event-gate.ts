/** 发送前处理接管原请求；事件返回后退出原发送，再执行成功后的重生成。 */
interface PlotEventSource_ACU {
  emit: (event: string, ...args: any[]) => any;
  on?: (event: string, listener: (...args: any[]) => any) => unknown;
  makeLast?: (event: string, listener: (...args: any[]) => any) => unknown;
}

/**
 * 宿主 Generate 无 try/finally：取消从 emit 外层抛出后私有的 unblockGeneration 不会执行，is_send_press 永久为 true。
 * 在取消抛出的同一时刻同步调用以捕获本次生成身份；返回的解锁函数在下一宏任务执行（宿主已从本次 Generate 退出）。
 * 返回 undefined 表示本次无需解锁。
 */
export type HostReleaseFactory_ACU = () => (() => void) | undefined;

export type PlotSendEventGateOptions_ACU = {
  releaseHost?: HostReleaseFactory_ACU;
};

const redirects_ACU = new WeakMap<object, (() => void) | null>();
const installed_ACU = new WeakMap<object, PlotEventSource_ACU['emit']>();
const plotReleaseHosts_ACU = new WeakMap<object, HostReleaseFactory_ACU | undefined>();

/** 解锁失败不得改变取消的传播。 */
function captureHostRelease_ACU(factory: HostReleaseFactory_ACU | undefined): (() => void) | undefined {
  try {
    return factory?.();
  } catch {
    return undefined;
  }
}

export function installPlotSendEventGate_ACU(
  source: PlotEventSource_ACU,
  eventType: string,
  options: PlotSendEventGateOptions_ACU = {},
): void {
  plotReleaseHosts_ACU.set(source, options.releaseHost);
  if (source.emit === installed_ACU.get(source)) return;
  const original = source.emit;
  const wrapper: PlotEventSource_ACU['emit'] = function (this: unknown, event, ...args) {
    if (event !== eventType) return original.call(this, event, ...args);
    const params = args[1];
    return (async () => {
      const result = await original.call(this, event, ...args);
      if (!params || !redirects_ACU.has(params)) return result;
      const resume = redirects_ACU.get(params);
      redirects_ACU.delete(params);
      const release = captureHostRelease_ACU(plotReleaseHosts_ACU.get(source));
      // 下一任务才解锁并启动重生成，确保宿主已从本次 await 退出，不再读取输入框；
      // 先解锁，重生成才不会被宿主残留的 is_send_press 拒绝。
      if (release || resume) {
        setTimeout(() => {
          try { release?.(); } catch { /* 解锁失败不阻断重生成 */ }
          resume?.();
        }, 0);
      }
      const error = new Error('发送前处理已接管本次生成。');
      error.name = 'AbortError';
      throw error;
    })();
  };
  source.emit = wrapper;
  installed_ACU.set(source, wrapper);
}

/** null 表示失败后退出；回调表示成功保存后重生成。 */
export function redirectPlotSendEvent_ACU(params: object, resume: (() => void) | null = null): void {
  redirects_ACU.set(params, resume);
}

type HostEventWaitGate_ACU = {
  wait: (...args: any[]) => Promise<void>;
  releaseHost?: HostReleaseFactory_ACU;
  /** 正经由外层 emit 派发的事件首参及其计数；兜底监听器据此让位。 */
  wrapped: Map<unknown, number>;
  listening: boolean;
};

export type HostEventWaitGateOptions_ACU = {
  /**
   * 宿主可能用安装前绑定的 emit 副本派发（TT chatSurface），绕过外层包裹。
   * 开启后另注册末位监听器，仅在本次派发未经外层包裹时等待；监听器异常会被吞掉，取消须由后续阶段的门阻断。
   */
  listenerFallback?: boolean;
  /** 等待从外层 emit 传播取消时复位宿主发送锁；兜底监听器吞掉异常，不经过此路径。 */
  releaseHost?: HostReleaseFactory_ACU;
};

const waitGates_ACU = new WeakMap<object, Map<string, HostEventWaitGate_ACU>>();

/**
 * 第三方客户端可在 GENERATE_AFTER_DATA 的 generateData 上标记该字段为 true（建议用 Object.defineProperty 设为不可枚举，避免随请求体序列化），
 * 以绕过向量召回在途等待闸，且不会消耗或清理当前主线正文的向量召回租约。
 */
export const GENERATE_AFTER_DATA_BYPASS_FLAG_ACU = '_acu_bypass_vector_wait_gate';

export function shouldBypassGenerateAfterDataWaitGate_ACU(generateData: unknown): boolean {
  return Boolean(
    generateData
    && typeof generateData === 'object'
    && (generateData as Record<string, unknown>)[GENERATE_AFTER_DATA_BYPASS_FLAG_ACU] === true,
  );
}

/** 宿主会吞掉监听器异常；在 emit 外层等待并传播取消，普通成功不改变宿主发送。 */
export function installHostEventWaitGate_ACU(
  source: PlotEventSource_ACU,
  eventType: string,
  wait: (...args: any[]) => Promise<void>,
  options: HostEventWaitGateOptions_ACU = {},
): void {
  const gates = waitGates_ACU.get(source) ?? new Map<string, HostEventWaitGate_ACU>();
  waitGates_ACU.set(source, gates);
  let gate = gates.get(eventType);
  if (gate) {
    gate.wait = wait;
    gate.releaseHost = options.releaseHost;
  } else {
    const created: HostEventWaitGate_ACU = { wait, releaseHost: options.releaseHost, wrapped: new Map(), listening: false };
    gate = created;
    gates.set(eventType, created);
    const original = source.emit;
    source.emit = async function (this: unknown, event, ...args) {
      if (event !== eventType) return original.call(this, event, ...args);
      const key = args[0];
      created.wrapped.set(key, (created.wrapped.get(key) ?? 0) + 1);
      let result: any;
      try {
        result = await original.call(this, event, ...args);
      } finally {
        const count = (created.wrapped.get(key) ?? 1) - 1;
        if (count > 0) created.wrapped.set(key, count);
        else created.wrapped.delete(key);
      }
      try {
        await created.wait(...args);
      } catch (error) {
        const release = captureHostRelease_ACU(created.releaseHost);
        if (release) setTimeout(() => { try { release(); } catch { /* 解锁失败不改变取消 */ } }, 0);
        throw error;
      }
      return result;
    };
  }
  if (!options.listenerFallback || gate.listening) return;
  const register = typeof source.makeLast === 'function' ? source.makeLast : source.on;
  if (typeof register !== 'function') return;
  const fallback = gate;
  register.call(source, eventType, async (...args: any[]) => {
    if (fallback.wrapped.has(args[0])) return;
    try {
      await fallback.wait(...args);
    } catch {
      // 取消状态保留在等待方，由后续阶段的门在正文边界阻断。
    }
  });
  fallback.listening = true;
}
