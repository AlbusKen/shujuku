/**
 * 填表模式运行时门控：剧情推进与向量/交火管线是否运行，统一只按当前对话的模式判定。
 * 模式来自 fill-mode-chat-record（对话记录为唯一权威；无记录时按过渡规则推导）。
 * 飞行开关只是经典方案的内部数据，不参与这里的判定。
 */
import { globalMeta_ACU, saveGlobalMeta_ACU } from '../../data/repositories/profile-repo';
import { notifyChatConfigurationChanged_ACU } from '../../shared/chat-configuration-change';
import { logWarn_ACU } from '../../shared/utils';
import { settings_ACU } from '../runtime/state-manager';
import {
  resolveCurrentChatFillMode_ACU,
  type ChatFillModeRecordStatus_ACU,
  type ChatFillModeSource_ACU,
} from './fill-mode-chat-record';
import type { FillMode_ACU } from './fill-mode-preferences';
import {
  getFillModeBehavior_ACU,
  isOptionalPlotFillMode_ACU,
  resolveFillPlan_ACU,
  type FillModeBehavior_ACU,
  type HybridAlgoRecallPlan_ACU,
  type OptionalPlotFillMode_ACU,
  type ResolvedFillPlan_ACU,
  type VectorPipelinePlan_ACU,
} from './fill-mode-resolver';

/** 非 LLM 模式（classic / vector / hybrid_algo）的独立剧情推进开关映射；不污染 plotEnabledGlobal。 */
export const OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU = 'optionalPlotEnabledByModeGlobal';

export interface SetPlotEnabledResult_ACU {
  ok: boolean;
  mode: FillMode_ACU;
  enabled: boolean;
  error?: string;
}

/**
 * 纯只读查询指定填表模式下剧情推进是否开启：
 * - llm / crossfire：沿用全局 plotSettings.enabled（默认开）；
 * - classic / vector / hybrid_algo：读取独立持久化字段 optionalPlotEnabledByModeGlobal[mode]（默认关）。
 */
export function isPlotEnabledForFillMode_ACU(mode: FillMode_ACU): boolean {
  if (isOptionalPlotFillMode_ACU(mode)) {
    const raw = globalMeta_ACU?.[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    return raw[mode] === true;
  }
  return settings_ACU?.plotSettings?.enabled === true;
}

/**
 * 按指定填表模式写入剧情推进开关（写失败快照回滚，成功广播 fill-mode 配置变更）：
 * - classic / vector / hybrid_algo 写入 globalMeta.optionalPlotEnabledByModeGlobal，绝不触碰 plotEnabledGlobal；
 * - llm / crossfire 写入 plotEnabledGlobal 与 settings.plotSettings.enabled。
 */
export function setPlotEnabledForFillMode_ACU(mode: FillMode_ACU, enabled: boolean): SetPlotEnabledResult_ACU {
  const next = Boolean(enabled);
  const meta = globalMeta_ACU;
  if (isOptionalPlotFillMode_ACU(mode)) {
    const hadKey = Object.prototype.hasOwnProperty.call(meta, OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU);
    const previous = meta[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
    const nextMap: Partial<Record<OptionalPlotFillMode_ACU, boolean>> =
      previous && typeof previous === 'object' && !Array.isArray(previous)
        ? { ...previous }
        : {};
    nextMap[mode] = next;
    meta[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = nextMap;
    if (!saveGlobalMeta_ACU()) {
      if (hadKey) meta[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU] = previous;
      else delete meta[OPTIONAL_PLOT_ENABLED_BY_MODE_KEY_ACU];
      return {
        ok: false,
        mode,
        enabled: isPlotEnabledForFillMode_ACU(mode),
        error: '全局配置保存失败，已保留原剧情推进开关状态。',
      };
    }
    notifyChatConfigurationChanged_ACU('fill-mode');
    return { ok: true, mode, enabled: next };
  }

  const hadMetaKey = Object.prototype.hasOwnProperty.call(meta, 'plotEnabledGlobal');
  const previousMeta = meta.plotEnabledGlobal;
  const hadPlotSettings = Boolean(
    settings_ACU?.plotSettings
    && typeof settings_ACU.plotSettings === 'object'
    && !Array.isArray(settings_ACU.plotSettings),
  );
  const previousSettingsEnabled = hadPlotSettings ? settings_ACU.plotSettings.enabled : undefined;
  if (settings_ACU && typeof settings_ACU === 'object') {
    if (!hadPlotSettings) {
      settings_ACU.plotSettings = { enabled: next };
    } else {
      settings_ACU.plotSettings.enabled = next;
    }
  }
  meta.plotEnabledGlobal = next;
  if (!saveGlobalMeta_ACU()) {
    if (hadMetaKey) meta.plotEnabledGlobal = previousMeta;
    else delete meta.plotEnabledGlobal;
    if (settings_ACU && typeof settings_ACU === 'object') {
      if (hadPlotSettings && settings_ACU.plotSettings) {
        settings_ACU.plotSettings.enabled = previousSettingsEnabled;
      } else {
        delete settings_ACU.plotSettings;
      }
    }
    return {
      ok: false,
      mode,
      enabled: isPlotEnabledForFillMode_ACU(mode),
      error: '全局配置保存失败，已保留原剧情推进开关状态。',
    };
  }
  notifyChatConfigurationChanged_ACU('fill-mode');
  return { ok: true, mode, enabled: next };
}

/** 按当前对话解析出的填表模式写入剧情推进开关。 */
export function setEffectivePlotEnabledForCurrentChat_ACU(enabled: boolean): SetPlotEnabledResult_ACU {
  const current = resolveCurrentChatFillMode_ACU();
  return setPlotEnabledForFillMode_ACU(current.mode, enabled);
}

export interface CurrentChatFillModeBehavior_ACU extends FillModeBehavior_ACU {
  mode: FillMode_ACU;
  source: ChatFillModeSource_ACU;
  recordStatus: ChatFillModeRecordStatus_ACU;
}

export function getCurrentChatFillModeBehavior_ACU(): CurrentChatFillModeBehavior_ACU {
  const current = resolveCurrentChatFillMode_ACU();
  return {
    ...getFillModeBehavior_ACU(current.mode),
    mode: current.mode,
    source: current.source,
    recordStatus: current.recordStatus,
  };
}

export type PlotPermissionReason_ACU = 'allowed' | 'fill_mode_no_plot' | 'plot_disabled';

export interface PlotPermission_ACU {
  allowed: boolean;
  reason: PlotPermissionReason_ACU;
  /** 推导失败时为 null。 */
  behavior: CurrentChatFillModeBehavior_ACU | null;
}

/**
 * 剧情推进许可：全模式支持可选剧情推进，按当前模式的权威开关判定
 * （llm / crossfire 读 plotSettings.enabled；classic / vector / hybrid_algo 读独立持久化开关，默认关）。
 * 模式推导失败时 fail-closed（不推进剧情）并记录诊断。
 */
export function evaluatePlotPermissionForCurrentChat_ACU(): PlotPermission_ACU {
  let behavior: CurrentChatFillModeBehavior_ACU;
  try {
    behavior = getCurrentChatFillModeBehavior_ACU();
  } catch (error) {
    logWarn_ACU('[填表模式] 剧情推进门控推导失败，本轮不推进剧情:', error);
    return { allowed: false, reason: 'fill_mode_no_plot', behavior: null };
  }
  if (!behavior.plotAllowed) return { allowed: false, reason: 'fill_mode_no_plot', behavior };
  if (!isPlotEnabledForFillMode_ACU(behavior.mode)) return { allowed: false, reason: 'plot_disabled', behavior };
  return { allowed: true, reason: 'allowed', behavior };
}

export function isPlotAllowedForCurrentChat_ACU(): boolean {
  return evaluatePlotPermissionForCurrentChat_ACU().allowed;
}

/** 当前对话是否运行向量管线（向量表格或交火）。推导失败时不运行并记录诊断。 */
export function isVectorPipelineEnabledForCurrentChat_ACU(): boolean {
  try {
    return getCurrentChatFillModeBehavior_ACU().vectorPipeline !== null;
  } catch (error) {
    logWarn_ACU('[填表模式] 向量管线门控推导失败，未启用向量管线:', error);
    return false;
  }
}

/** 按当前对话冻结一份运行计划；调用方应在单次请求内复用同一计划。 */
export function resolveFillPlanForCurrentChat_ACU(): ResolvedFillPlan_ACU {
  const current = resolveCurrentChatFillMode_ACU();
  return resolveFillPlan_ACU(current.preferences.preferences, current.mode);
}

/**
 * 向量管线的请求级计划：向量表格返回带覆写的计划，交火返回沿用 vectorMemoryConfig 的计划，
 * 经典、LLM 与混合算法召回返回 null。
 */
export function getVectorPipelinePlanForCurrentChat_ACU(): VectorPipelinePlan_ACU | null {
  return resolveFillPlanForCurrentChat_ACU().vectorPipeline;
}

/** 当前对话是否启用混合算法召回模式（fail-closed，推导失败时返回 false 并记录诊断）。 */
export function isHybridAlgoRecallEnabledForCurrentChat_ACU(): boolean {
  try {
    return getCurrentChatFillModeBehavior_ACU().localAlgoRecall === true;
  } catch (error) {
    logWarn_ACU('[填表模式] 混合算法召回门控推导失败，未启用混合算法召回:', error);
    return false;
  }
}

/**
 * 混合算法召回模式的请求级参数计划：仅 hybrid_algo 返回有效计划，其余模式或推导失败返回 null。
 */
export function getHybridAlgoRecallPlanForCurrentChat_ACU(): HybridAlgoRecallPlan_ACU | null {
  try {
    return resolveFillPlanForCurrentChat_ACU().hybridAlgoRecall;
  } catch (error) {
    logWarn_ACU('[填表模式] 混合算法召回计划推导失败，已回退为空计划:', error);
    return null;
  }
}
