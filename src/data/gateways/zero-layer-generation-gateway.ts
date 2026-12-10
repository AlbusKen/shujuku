import { SillyTavern_API_ACU, type SillyTavernAPI_Type } from '../../shared/host-api';
import { getHostWindow, isExtensionMode } from '../../shared/runtime-env';
import { runTakeoverRequest_ACU } from '../../shared/takeover-control';

const invocations_ACU = new Set<{ quiet_prompt: string; signal: AbortSignal }>();

/** 接管必须使用酒馆 Generate 所属的真实事件源，不能替换 iframe 的事件代理。 */
export function getZeroLayerHostContext_ACU(): SillyTavernAPI_Type | undefined {
  const host = getHostWindow() as Window & {
    SillyTavern?: { getContext?: () => SillyTavernAPI_Type | undefined };
  };
  if (typeof host.SillyTavern?.getContext === 'function') return host.SillyTavern.getContext();
  // 主窗口的旧式直接 API 仍可使用；iframe 代理不取得宿主派发器写权限。
  return isExtensionMode() ? SillyTavern_API_ACU : undefined;
}

/** 只认可本轮实际装配的完整输入与取消信号，不接受外部布尔标记冒充。 */
export function isZeroLayerHostInvocation_ACU(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const params = value as { quiet_prompt?: unknown; signal?: unknown };
  return [...invocations_ACU].some(invocation => !invocation.signal.aborted
    && params.quiet_prompt === invocation.quiet_prompt && params.signal === invocation.signal);
}

/** 复用宿主 quiet 装配；只支持已核对的 Chat Completion 单角色入口。 */
export function requireZeroLayerHostGeneration_ACU(): SillyTavernAPI_Type {
  const api = getZeroLayerHostContext_ACU();
  if (!api || typeof api.generate !== 'function' || api.mainApi !== 'openai') {
    throw new Error('零层生成需要酒馆原生 Chat Completion 生成入口。');
  }
  if (api.groupId != null && api.groupId !== '') {
    throw new Error('群聊生成会转入成员调度，当前零层适配尚未验证该路径。');
  }
  const events = api.eventTypes as Record<string, string>;
  if (!events?.CHAT_COMPLETION_PROMPT_READY || !events?.CHAT_COMPLETION_SETTINGS_READY) {
    throw new Error('宿主缺少零层请求绑定所需的提示词与设置事件。');
  }
  return api;
}

const WORLD_INFO_SCAN_PROMPT_KEY_ACU = 'acu_zero_layer_world_info_scan';
const SYSTEM_TURN_PROMPT_KEY_PREFIX_ACU = 'acu_zero_layer_turn_prompt';
/** SillyTavern extension_prompt_types.IN_PROMPT = 0（@types/iframe 中省略了 0，运行时按宿主枚举传入）。 */
const EXTENSION_PROMPT_IN_PROMPT_ACU = 0 as Parameters<SillyTavernAPI_Type['setExtensionPrompt']>[2];
/** SillyTavern extension_prompt_roles: SYSTEM=0, USER=1, ASSISTANT=2 */
const EXTENSION_PROMPT_ROLE_MAP_ACU: Readonly<Record<'system' | 'user' | 'assistant', number>> = {
  system: 0,
  user: 1,
  assistant: 2,
};
let systemTurnPromptInvocationSeq_ACU = 0;

export interface ZeroLayerHostSystemPrompt_ACU {
  readonly id: string;
  readonly content: string;
  readonly role?: 'system' | 'user' | 'assistant';
}

/** 只请求装配并走宿主实际 fetch；最终原请求由零层拦截器阻断。 */
async function invokeZeroLayerHostGenerationImpl_ACU(
  quietPrompt: string,
  signal: AbortSignal,
  worldInfoScanText = '',
  systemPrompts?: ReadonlyArray<ZeroLayerHostSystemPrompt_ACU>,
): Promise<void> {
  const api = requireZeroLayerHostGeneration_ACU();
  if (signal.aborted) throw new DOMException('本轮已停止。', 'AbortError');
  const options = {
    quiet_prompt: quietPrompt, quietToLoud: false, signal,
  };
  // 位置 -1 不注入提示词；scan=true 只让本次 quiet 装配的世界书扫描看到最近逻辑对话。
  const canSetPrompt = typeof api.setExtensionPrompt === 'function';
  const scanned = !!worldInfoScanText && canSetPrompt;
  const activeSystemPrompts = canSetPrompt && systemPrompts?.length ? systemPrompts : [];
  const registeredSystemKeys: string[] = [];
  const invocationSeq = activeSystemPrompts.length ? ++systemTurnPromptInvocationSeq_ACU : 0;
  const isThisInvocationActive = () => !signal.aborted && invocations_ACU.has(options);
  invocations_ACU.add(options);
  try {
    if (scanned) {
      await api.setExtensionPrompt(WORLD_INFO_SCAN_PROMPT_KEY_ACU, worldInfoScanText, -1, 0, true, 0,
        isThisInvocationActive);
    }
    for (let index = 0; index < activeSystemPrompts.length; index += 1) {
      const prompt = activeSystemPrompts[index];
      const key = `${SYSTEM_TURN_PROMPT_KEY_PREFIX_ACU}_${invocationSeq}_${index}`;
      const roleEnum = EXTENSION_PROMPT_ROLE_MAP_ACU[prompt.role ?? 'system'] ?? 0;
      await api.setExtensionPrompt(
        key,
        prompt.content,
        EXTENSION_PROMPT_IN_PROMPT_ACU,
        0,
        false,
        roleEnum,
        isThisInvocationActive,
      );
      registeredSystemKeys.push(key);
    }
    await api.generate('quiet', options);
  } finally {
    invocations_ACU.delete(options);
    if (scanned) {
      try { await api.setExtensionPrompt(WORLD_INFO_SCAN_PROMPT_KEY_ACU, '', -1, 0, false); }
      catch { /* filter 已随调用结束失效，清空失败不影响后续生成。 */ }
    }
    for (const key of registeredSystemKeys) {
      try { await api.setExtensionPrompt(key, '', EXTENSION_PROMPT_IN_PROMPT_ACU, 0, false); }
      catch { /* filter 已随调用结束失效，清空失败不吞掉原错误。 */ }
    }
  }
}

export const invokeZeroLayerHostGeneration_ACU: typeof invokeZeroLayerHostGenerationImpl_ACU = (
  prompt,
  signal,
  scanText = '',
  systemPrompts,
) => runTakeoverRequest_ACU(
  merged => invokeZeroLayerHostGenerationImpl_ACU(prompt, merged, scanText, systemPrompts),
  signal,
);
