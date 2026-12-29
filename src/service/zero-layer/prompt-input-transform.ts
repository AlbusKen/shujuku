/**
 * 零层发模前用户输入投影（100% 业务无关）：
 * - 存储层与 `zeroLayer.readHistory()` 始终保存并回读原始 `turn.input`（供业务扩展回放确定性状态）；
 * - 仅在组装发给 LLM 的提示词、世界书扫描与历史投影时调用已注册的转换器，由前端扩展自行决定发什么给模型。
 */

export type ZeroLayerPromptInputPhase_ACU = 'history' | 'current' | 'scan' | 'settlement';

export interface ZeroLayerPromptInputTransformContext_ACU {
  readonly sessionId: string;
  readonly branchId: string;
  readonly turnId?: string;
  readonly phase: ZeroLayerPromptInputPhase_ACU;
  readonly raw: string;
}

export type ZeroLayerPromptInputTransform_ACU = (
  ctx: ZeroLayerPromptInputTransformContext_ACU,
) => string | null | undefined;

const promptInputTransforms_ACU: Array<{ fn: ZeroLayerPromptInputTransform_ACU }> = [];

/** 注册零层发模前用户输入投影器（同步纯函数）；返回幂等注销函数。 */
export function registerZeroLayerPromptInputTransform_ACU(
  fn: ZeroLayerPromptInputTransform_ACU,
): () => void {
  if (typeof fn !== 'function') {
    throw new TypeError('registerZeroLayerPromptInputTransform 需要传入函数。');
  }
  const entry = { fn };
  promptInputTransforms_ACU.push(entry);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const idx = promptInputTransforms_ACU.indexOf(entry);
    if (idx >= 0) promptInputTransforms_ACU.splice(idx, 1);
  };
}

/** 仅供测试清理残留全局钩子。 */
export function clearZeroLayerPromptInputTransformsForTest_ACU(): void {
  promptInputTransforms_ACU.length = 0;
}

/**
 * 同步执行所有已注册的发模前用户输入投影器。
 * 任一投影器抛错或返回空值/非字符串时自动回退至上一步文本，绝不阻断生成或篡改持久化原文。
 */
export function projectZeroLayerPromptInput_ACU(
  raw: string,
  meta: Omit<ZeroLayerPromptInputTransformContext_ACU, 'raw'>,
): string {
  if (promptInputTransforms_ACU.length === 0 || typeof raw !== 'string' || !raw) {
    return raw;
  }
  const snapshot = [...promptInputTransforms_ACU];
  let current = raw;
  for (let i = 0; i < snapshot.length; i += 1) {
    try {
      const next = snapshot[i].fn({ ...meta, raw: current });
      if (typeof next === 'string' && next.trim().length > 0) {
        current = next;
      }
    } catch {
      // 单一外部投影器异常不得破坏宿主提示词装配，静默回退上一步文本。
    }
  }
  return current;
}
