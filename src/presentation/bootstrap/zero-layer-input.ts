import { getHostWindow } from '../../shared/runtime-env';
import { getSendTextareaValue_ACU, setSendTextareaValue_ACU } from '../../shared/host-input';
import { captureZeroLayerCarrier_ACU, assertZeroLayerCarrier_ACU, readZeroLayerCarrier_ACU,
  hasZeroLayerCarrierField_ACU } from '../../service/zero-layer/carrier-context';
import { readOrdinaryZeroLayerState_ACU } from '../../service/zero-layer/ordinary-state';
import { isZeroLayerHostInvocation_ACU } from '../../service/zero-layer/host-generation';

export interface ZeroLayerInputTransformContext_ACU {
  carrier: unknown;
  envelope: { sessionId: string; activeBranchId: string; enabled: boolean };
  sessionId: string;
  activeBranchId: string;
  raw: string;
}

export type ZeroLayerInputTransform_ACU = (
  ctx: ZeroLayerInputTransformContext_ACU,
) => Promise<string | null | undefined> | string | null | undefined;

function isPromiseLike_ACU<T>(value: unknown): value is PromiseLike<T> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as PromiseLike<T>).then === 'function';
}

/** 外层 emit 在任何监听器和物理入楼前分流；卸载后透传，不改普通发送语义。 */
export function installZeroLayerInputGate_ACU(
  source: { emit: (event: string, ...args: any[]) => any }, eventType: string,
  submit: (input: string) => Promise<unknown>, report: (error?: unknown) => void,
  invalidateEvents: readonly string[] = [],
  resolveInput?: ZeroLayerInputTransform_ACU,
): (() => void) & { cancel(): void } {
  const original = source.emit;
  let active = true;
  let queued: symbol | null = null;
  const reject = () => Promise.reject(Object.assign(new Error('零层已接管或拒绝本次生成；原发送不会入楼。'), { name: 'AbortError' }));
  const wrapper: typeof original = function (this: unknown, event, ...args) {
    if (invalidateEvents.includes(event)) queued = null;
    if (!active || event !== eventType || args[2] === true
      || isZeroLayerHostInvocation_ACU(args[1])) return original.call(this, event, ...args);
    // 其他 quiet 调用不是用户正文，保持内部生成入口，不从输入框认领。
    if (args[0] === 'quiet') return original.call(this, event, ...args);
    if (!hasZeroLayerCarrierField_ACU()) {
      // 同一聊天的首次保存可能未知且本地字段已回滚；仍不能放行。
      try { readOrdinaryZeroLayerState_ACU(); }
      catch (error) { report(error); return reject(); }
      return original.call(this, event, ...args);
    }
    try {
      const context = captureZeroLayerCarrier_ACU();
      const envelope = readZeroLayerCarrier_ACU(context);
      if (envelope?.exitManifest?.phase === 'committed') return original.call(this, event, ...args);
      if (!envelope?.enabled) throw new Error('zero-layer-recovery-required');
      const type = args[0];
      if (type !== undefined && type !== null && type !== 'normal') {
        throw new Error('zero-layer-entry-not-supported');
      }
      const textarea = getHostWindow().document.getElementById('send_textarea') as HTMLTextAreaElement | null;
      const input = textarea?.value ?? '';
      if (!input.trim()) throw new Error('zero-layer-input-required');
      if (queued) throw new Error('zero-layer-busy');
      const ticket = Symbol();
      queued = ticket;
      const dispatchSubmit = (submittedInput: string) => {
        void Promise.resolve(submit(submittedInput)).then(() => {
          // 只清空仍是本轮原文的输入框；失败、停止或期间已改写的草稿保留，避免同一输入被再次按回车重发。
          if (getSendTextareaValue_ACU() === input) setSendTextareaValue_ACU('');
        }, report);
      };
      const verifyScope = () => {
        assertZeroLayerCarrier_ACU(context);
        const current = readZeroLayerCarrier_ACU(context);
        if (!current?.enabled || current.sessionId !== envelope.sessionId
          || current.activeBranchId !== envelope.activeBranchId) {
          throw new Error('zero-layer-scope-changed');
        }
        return current;
      };
      // 发送期间保留输入框原文。宿主先退出原生成，再由逻辑发送口校验载体并进入并发/排队通道。
      setTimeout(() => {
        if (!active || queued !== ticket) return;
        try {
          const current = verifyScope();
          if (!resolveInput) {
            queued = null;
            dispatchSubmit(input);
            return;
          }
          const resolvedOrPromise = resolveInput({
            carrier: context.carrier,
            envelope: {
              sessionId: current.sessionId,
              activeBranchId: current.activeBranchId,
              enabled: current.enabled,
            },
            sessionId: current.sessionId,
            activeBranchId: current.activeBranchId,
            raw: input,
          });
          if (isPromiseLike_ACU<string | null | undefined>(resolvedOrPromise)) {
            void Promise.resolve(resolvedOrPromise).then(resolved => {
              const stillValid = active && queued === ticket;
              if (queued === ticket) queued = null;
              if (!stillValid) throw new Error('zero-layer-scope-changed');
              verifyScope();
              const submittedInput = typeof resolved === 'string' && resolved.trim().length > 0 ? resolved : input;
              dispatchSubmit(submittedInput);
            }).catch(error => {
              if (queued === ticket) queued = null;
              report(error);
            });
            return;
          }
          queued = null;
          const submittedInput = typeof resolvedOrPromise === 'string' && resolvedOrPromise.trim().length > 0
            ? resolvedOrPromise : input;
          dispatchSubmit(submittedInput);
        } catch (error) {
          if (queued === ticket) queued = null;
          report(error);
        }
      }, 0);
    } catch (error) { report(error); }
    return reject();
  };
  source.emit = wrapper;
  return Object.assign(() => {
    active = false;
    queued = null;
    if (source.emit === wrapper) source.emit = original;
  }, { cancel: () => { queued = null; } });
}
