/**
 * 对话级填表模式记录（写入侧）：切换当前对话模式、为未记录的对话补记模式。
 *
 * 经典表格模式与飞行模式合并为同一个开关：切入经典即启用飞行模式，切出经典即停用；
 * 飞行模式状态是经典模式的权威来源，模式记录只在切换成功后写入。
 * 纪要总行数低于大总结阈值时可往返切换；达到阈值后从经典切出须显式确认，且不能切回。
 * 表格尚未加载时不放宽限制；记录无法识别时拒绝切回经典（fail-closed）。
 */
import { getChatArray_ACU, saveChatToHostStrict_ACU } from '../../data/gateways/chat-gateway';
import { notifyChatConfigurationChanged_ACU } from '../../shared/chat-configuration-change';
import { isSettingsDeferredLoadPending_ACU } from '../../shared/settings-load-readiness';
import {
  getActiveChatStorageIdentity_ACU,
  normalizeChatScopedConfigContainer_ACU,
  peekChatScopedConfigContainer_ACU,
  setChatScopedConfigContainer_ACU,
} from '../../data/storage/chat-history';
import { currentJsonTableData_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import {
  disableFlightMode_ACU,
  enableFlightMode_ACU,
  type FlightModeTransitionResult_ACU,
} from '../flight-mode/flight-mode-transition';
import { type FillMode_ACU } from './fill-mode-preferences';
import { canEnableFlightMode_ACU, isChronicleBelowClassicThreshold_ACU } from '../flight-mode/flight-mode-state';
import {
  canEnableHybridAlgoMode_ACU,
  countChronicleRowsForHybridAlgo_ACU,
  hasPendingHybridAlgoModeEnable_ACU,
  isZeroLayerActiveForHybridAlgoGuard_ACU,
} from '../hybrid-algo-recall/hybrid-algo-mode-state';
import {
  disableHybridAlgoMode_ACU,
  enableHybridAlgoMode_ACU,
  type HybridAlgoModeTransitionResult_ACU,
} from '../hybrid-algo-recall/hybrid-algo-mode-transition';
import {
  isClassicModeActiveForCurrentChat_ACU,
  isHybridAlgoModeActiveForCurrentChat_ACU,
  resolveCurrentChatFillMode_ACU,
  resolveUnrecordedChatFillModeForCurrentChat_ACU,
} from './fill-mode-chat-record';
import { stageChatFillModeRecord_ACU } from './fill-mode-chat-record-fields';
import { hasExistingTableDataForCurrentChat_ACU, inspectSummaryVectorDataForCurrentChat_ACU } from './fill-mode-chat-evidence';

export interface SetChatFillModeOptions_ACU {
  /** 用户已在显式弹窗中确认达到纪要阈值（经典模式）或已有纪要数据（混合算法模式）后的不可逆切换。 */
  confirmIrreversibleChange?: boolean;
  /** 用户已确认：切出经典/混合算法模式时按启用前归档恢复模板，覆盖启用后对模板的修改。 */
  confirmTemplateScopeChange?: boolean;
  /** 外部（如角色卡）已用不含大总结/召回标签的新模板替换当前会话模板时，切出保留当前模板不回滚旧归档。 */
  preserveReplacedTemplate?: boolean;
}

export type SetChatFillModeResult_ACU =
  | { ok: true; mode: FillMode_ACU; changed: boolean }
  | {
    ok: false;
    reason: 'no_active_chat' | 'classic_locked' | 'record_invalid' | 'save_failed'
      | 'classic_enable_failed' | 'classic_disable_failed'
      | 'hybrid_algo_chronicle_not_empty' | 'hybrid_algo_zero_layer_locked'
      | 'hybrid_algo_enable_failed' | 'hybrid_algo_disable_failed'
      | 'template_scope_changed'
      | 'irreversible_confirmation_required';
    currentMode: FillMode_ACU;
    error?: string;
  };

export type EnsureChatFillModeResult_ACU =
  | { recorded: true; mode: FillMode_ACU }
  | {
    recorded: false;
    reason: 'no_active_chat' | 'already_recorded' | 'record_invalid' | 'table_not_loaded' | 'settings_not_loaded' | 'save_failed' | 'evidence_unavailable' | 'chat_changed';
    error?: string;
  };

type WriteResult_ACU = { ok: true } | { ok: false; reason: 'no_active_chat' | 'save_failed'; error?: string };

export function describeClassicTransitionFailure_ACU(result: FlightModeTransitionResult_ACU): string {
  if (result.reason === 'too_many_visible_chronicle_rows') {
    return `当前可见纪要 ${result.visibleChronicleRowCount ?? '?'} 条，超过经典表格模式的纪要窗口。`;
  }
  if (result.reason === 'chronicle_not_found') return '当前表格模板没有纪要表。';
  if (result.reason === 'template_unavailable') return '当前对话的表格模板不可用。';
  return result.error || (result.blockers?.length ? result.blockers.join('；') : '') || result.reason || '未知原因';
}

export function describeHybridAlgoTransitionFailure_ACU(result: HybridAlgoModeTransitionResult_ACU): string {
  if (result.reason === 'zero_layer_active_locked') {
    return '当前对话已激活零层单楼模式，禁止切换入或切出混合算法召回模式。';
  }
  if (result.reason === 'table_not_loaded') return '当前对话的表格数据尚未加载完成。';
  if (result.reason === 'chronicle_not_found') return '当前表格模板没有纪要表。';
  if (result.reason === 'chronicle_not_empty') {
    return `当前纪要表已有 ${result.chronicleRowCount ?? '?'} 条数据，无法切入混合算法召回模式。`;
  }
  if (result.reason === 'template_unavailable') return '当前对话的表格模板不可用。';
  return result.error || (result.blockers?.length ? result.blockers.join('；') : '') || result.reason || '未知原因';
}

function mapHybridAlgoEnableFailure_ACU(
  result: HybridAlgoModeTransitionResult_ACU,
  currentMode: FillMode_ACU,
): Extract<SetChatFillModeResult_ACU, { ok: false }> {
  const error = describeHybridAlgoTransitionFailure_ACU(result);
  if (result.reason === 'zero_layer_active_locked') {
    return { ok: false, reason: 'hybrid_algo_zero_layer_locked', currentMode, error };
  }
  if (result.reason === 'chronicle_not_empty') {
    return { ok: false, reason: 'hybrid_algo_chronicle_not_empty', currentMode, error };
  }
  return { ok: false, reason: 'hybrid_algo_enable_failed', currentMode, error };
}

function mapHybridAlgoDisableFailure_ACU(
  result: HybridAlgoModeTransitionResult_ACU,
  currentMode: FillMode_ACU,
): Extract<SetChatFillModeResult_ACU, { ok: false }> {
  if (result.reason === 'irreversible_confirmation_required') {
    return { ok: false, reason: 'irreversible_confirmation_required', currentMode };
  }
  if (result.reason === 'template_scope_changed') {
    return { ok: false, reason: 'template_scope_changed', currentMode };
  }
  const error = describeHybridAlgoTransitionFailure_ACU(result);
  if (result.reason === 'zero_layer_active_locked') {
    return { ok: false, reason: 'hybrid_algo_zero_layer_locked', currentMode, error };
  }
  return { ok: false, reason: 'hybrid_algo_disable_failed', currentMode, error };
}

async function writeCurrentChatFillMode_ACU(mode: FillMode_ACU): Promise<WriteResult_ACU> {
  const chat = getChatArray_ACU();
  const identity = getActiveChatStorageIdentity_ACU(chat);
  if (!identity) return { ok: false, reason: 'no_active_chat' };
  const previous = peekChatScopedConfigContainer_ACU(chat);
  const snapshot = previous ? JSON.parse(JSON.stringify(previous)) : null;
  const next = normalizeChatScopedConfigContainer_ACU(previous);
  stageChatFillModeRecord_ACU(next, String(getCurrentIsolationKey_ACU() ?? ''), mode);
  setChatScopedConfigContainer_ACU(chat, next);
  try {
    await saveChatToHostStrict_ACU();
    notifyChatConfigurationChanged_ACU('fill-mode');
    return { ok: true };
  } catch (error: any) {
    // 只在仍是同一对话时回滚，避免把旧快照写进切换后的对话。
    if (getActiveChatStorageIdentity_ACU(getChatArray_ACU()) === identity) setChatScopedConfigContainer_ACU(chat, snapshot);
    return { ok: false, reason: 'save_failed', error: String(error?.message || error || '聊天保存失败') };
  }
}

/** 切换当前对话的填表模式。拒绝时不写入，调用方负责提示。 */
export async function setCurrentChatFillMode_ACU(
  mode: FillMode_ACU,
  options: SetChatFillModeOptions_ACU = {},
): Promise<SetChatFillModeResult_ACU> {
  const current = resolveCurrentChatFillMode_ACU();
  const currentMode = current.mode;
  if (current.recordStatus === 'no_chat') return { ok: false, reason: 'no_active_chat', currentMode };

  const classicActive = isClassicModeActiveForCurrentChat_ACU();
  const hybridAlgoActive = isHybridAlgoModeActiveForCurrentChat_ACU();

  if (
    mode === currentMode
    && current.recordStatus === 'recorded'
    && (mode !== 'classic' || classicActive)
    && (mode !== 'hybrid_algo' || hybridAlgoActive)
  ) {
    return { ok: true, mode, changed: false };
  }

  // 1. 切入 classic 预检
  if (mode === 'classic' && hasExistingTableDataForCurrentChat_ACU()) {
    if (current.recordStatus === 'invalid') return { ok: false, reason: 'record_invalid', currentMode };
    if (currentMode !== 'classic' && !isChronicleBelowClassicThreshold_ACU()) {
      return { ok: false, reason: 'classic_locked', currentMode };
    }
  }

  // 2. 切入 hybrid_algo 预检（须在停用 classic 之前执行，防止停完 classic 却无法启用 hybrid_algo）
  if (mode === 'hybrid_algo' && !hybridAlgoActive) {
    if (current.recordStatus === 'invalid' && hasExistingTableDataForCurrentChat_ACU()) {
      return { ok: false, reason: 'record_invalid', currentMode };
    }
    if (isZeroLayerActiveForHybridAlgoGuard_ACU()) {
      return mapHybridAlgoEnableFailure_ACU({ ok: false, reason: 'zero_layer_active_locked' }, currentMode);
    }
    if (!hasPendingHybridAlgoModeEnable_ACU()) {
      const check = canEnableHybridAlgoMode_ACU(currentJsonTableData_ACU);
      if (!check.canEnable) {
        return mapHybridAlgoEnableFailure_ACU(
          { ok: false, reason: check.reason, chronicleRowCount: check.chronicleRowCount },
          currentMode,
        );
      }
    }
  }

  // 3. 切出 hybrid_algo 预检
  if (mode !== 'hybrid_algo' && hybridAlgoActive) {
    if (isZeroLayerActiveForHybridAlgoGuard_ACU()) {
      return mapHybridAlgoDisableFailure_ACU({ ok: false, reason: 'zero_layer_active_locked' }, currentMode);
    }
    const rowCount = countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU);
    if (rowCount === null) {
      return mapHybridAlgoDisableFailure_ACU({ ok: false, reason: 'table_not_loaded' }, currentMode);
    }
    if (rowCount > 0 && !options.confirmIrreversibleChange) {
      return { ok: false, reason: 'irreversible_confirmation_required', currentMode };
    }
    if (mode === 'classic' && !classicActive) {
      const classicCheck = canEnableFlightMode_ACU(currentJsonTableData_ACU);
      if (!classicCheck.canEnable) {
        return {
          ok: false,
          reason: 'classic_enable_failed',
          currentMode,
          error: describeClassicTransitionFailure_ACU({
            ok: false,
            reason: classicCheck.reason,
            visibleChronicleRowCount: classicCheck.visibleChronicleRowCount,
          }),
        };
      }
    }
  }

  // 4. 执行 classic 退出（涵盖 classic -> vector/llm/crossfire/hybrid_algo）
  if (mode !== 'classic' && classicActive) {
    if (!isChronicleBelowClassicThreshold_ACU() && !options.confirmIrreversibleChange) {
      return { ok: false, reason: 'irreversible_confirmation_required', currentMode };
    }
    const disabled = await disableFlightMode_ACU({
      confirmTemplateScopeChange: options.confirmTemplateScopeChange === true,
      preserveReplacedTemplate: options.preserveReplacedTemplate === true,
      fillMode: mode === 'hybrid_algo' ? 'llm' : mode,
    });
    if (!disabled.ok) {
      if (disabled.reason === 'template_scope_changed') return { ok: false, reason: 'template_scope_changed', currentMode };
      return { ok: false, reason: 'classic_disable_failed', currentMode, error: describeClassicTransitionFailure_ACU(disabled) };
    }
    if (mode !== 'hybrid_algo') {
      return { ok: true, mode, changed: mode !== currentMode };
    }
    // classic -> hybrid_algo：经典已停用，继续执行 hybrid_algo 加列启用
    const enabled = await enableHybridAlgoMode_ACU();
    if (!enabled.ok) {
      return mapHybridAlgoEnableFailure_ACU(enabled, resolveCurrentChatFillMode_ACU().mode);
    }
    return { ok: true, mode: 'hybrid_algo', changed: mode !== currentMode };
  }

  // 5. 执行 hybrid_algo 退出（涵盖 hybrid_algo -> vector/llm/crossfire/classic）
  if (mode !== 'hybrid_algo' && hybridAlgoActive) {
    const disabled = await disableHybridAlgoMode_ACU({
      confirmIrreversibleChange: options.confirmIrreversibleChange === true,
      confirmTemplateScopeChange: options.confirmTemplateScopeChange === true,
      preserveReplacedTemplate: options.preserveReplacedTemplate === true,
      fillMode: mode === 'classic' ? 'llm' : mode,
    });
    if (!disabled.ok) {
      return mapHybridAlgoDisableFailure_ACU(disabled, currentMode);
    }
    if (mode !== 'classic') {
      return { ok: true, mode, changed: mode !== currentMode };
    }
    // hybrid_algo -> classic：混合算法已停用，继续启用经典模式
    const enabled = await enableFlightMode_ACU();
    if (!enabled.ok) {
      return {
        ok: false,
        reason: 'classic_enable_failed',
        currentMode: resolveCurrentChatFillMode_ACU().mode,
        error: describeClassicTransitionFailure_ACU(enabled),
      };
    }
    return { ok: true, mode: 'classic', changed: mode !== currentMode };
  }

  // 6. 切入 classic（来源为 vector / llm / crossfire 或未激活的 classic）
  if (mode === 'classic' && !classicActive) {
    const enabled = await enableFlightMode_ACU();
    if (!enabled.ok) {
      return { ok: false, reason: 'classic_enable_failed', currentMode, error: describeClassicTransitionFailure_ACU(enabled) };
    }
    return { ok: true, mode, changed: mode !== currentMode };
  }

  // 7. 切入 hybrid_algo（来源为 vector / llm / crossfire 或未激活的 hybrid_algo）
  if (mode === 'hybrid_algo' && !hybridAlgoActive) {
    const enabled = await enableHybridAlgoMode_ACU();
    if (!enabled.ok) {
      return mapHybridAlgoEnableFailure_ACU(enabled, currentMode);
    }
    return { ok: true, mode, changed: mode !== currentMode };
  }

  // 8. 纯记录切换（vector / llm / crossfire 之间互切）
  const written = await writeCurrentChatFillMode_ACU(mode);
  if ('reason' in written) {
    return { ok: false, reason: written.reason, currentMode, ...(written.error ? { error: written.error } : {}) };
  }
  return { ok: true, mode, changed: mode !== currentMode };
}

/**
 * 注入剧情推进预设时的填表模式联动：
 * 当当前对话处于 classic（经典）、vector（向量）或 hybrid_algo（混合算法召回）时切换为 llm（LLM 召回）；
 * 当前已是 crossfire（交火）或 llm 时保持不变，绝不降级交火模式。
 * 处于 hybrid_algo 且已有纪要数据时走同一确认守卫链路，绝不静默绕过确认。
 */
export async function promoteCurrentChatFillModeForPlotPreset_ACU(
  options: SetChatFillModeOptions_ACU = {},
): Promise<SetChatFillModeResult_ACU> {
  const current = resolveCurrentChatFillMode_ACU();
  if (current.recordStatus === 'no_chat') {
    return { ok: false, reason: 'no_active_chat', currentMode: current.mode };
  }
  if (current.mode === 'crossfire' || current.mode === 'llm') {
    return { ok: true, mode: current.mode, changed: false };
  }
  return setCurrentChatFillMode_ACU('llm', {
    preserveReplacedTemplate: true,
    ...options,
  });
}

/**
 * 为未记录的对话补记模式，推导规则与无记录时的运行判定一致（resolveUnrecordedChatFillMode_ACU）：
 * 飞行开关已开 → classic；旧表格数据 → 异步核验向量后 crossfire / llm；其余 → 偏好。
 * 只在表格可靠加载后补记；已有记录不再按历史数据重新推断。
 */
export async function ensureCurrentChatFillModeRecorded_ACU(): Promise<EnsureChatFillModeResult_ACU> {
  if (isSettingsDeferredLoadPending_ACU()) return { recorded: false, reason: 'settings_not_loaded' };
  const current = resolveCurrentChatFillMode_ACU();
  if (current.recordStatus === 'no_chat') return { recorded: false, reason: 'no_active_chat' };
  if (current.recordStatus === 'recorded') return { recorded: false, reason: 'already_recorded' };
  if (current.recordStatus === 'invalid') return { recorded: false, reason: 'record_invalid' };
  if (!currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object') {
    return { recorded: false, reason: 'table_not_loaded' };
  }
  const preferredMode = current.preferences.preferences.selectedMode;
  const unrecorded = resolveUnrecordedChatFillModeForCurrentChat_ACU(preferredMode);
  const chat = getChatArray_ACU();
  const identity = getActiveChatStorageIdentity_ACU(chat);
  const isolationKey = String(getCurrentIsolationKey_ACU() ?? '');
  const tableData = currentJsonTableData_ACU;
  const tableSnapshot = JSON.stringify(tableData);
  const chatSnapshot = JSON.stringify(chat);
  let mode = unrecorded.mode;
  if (unrecorded.basis === 'legacy_table') {
    const evidence = await inspectSummaryVectorDataForCurrentChat_ACU();
    if (evidence.status === 'unknown') return { recorded: false, reason: 'evidence_unavailable', error: evidence.error };
    mode = evidence.status === 'present' ? 'crossfire' : 'llm';
  }
  if (getActiveChatStorageIdentity_ACU(getChatArray_ACU()) !== identity
    || String(getCurrentIsolationKey_ACU() ?? '') !== isolationKey
    || currentJsonTableData_ACU !== tableData || JSON.stringify(tableData) !== tableSnapshot
    || JSON.stringify(getChatArray_ACU()) !== chatSnapshot) return { recorded: false, reason: 'chat_changed' };
  const latest = resolveCurrentChatFillMode_ACU();
  if (latest.recordStatus === 'recorded') return { recorded: false, reason: 'already_recorded' };
  if (latest.recordStatus === 'invalid') return { recorded: false, reason: 'record_invalid' };
  // 推导依据在核验期间变化（如飞行开关被启用）时不写，等下次打开重新推导。
  if (resolveUnrecordedChatFillModeForCurrentChat_ACU(preferredMode).basis !== unrecorded.basis) return { recorded: false, reason: 'chat_changed' };
  const written = await writeCurrentChatFillMode_ACU(mode);
  if ('reason' in written) return { recorded: false, reason: written.reason, ...(written.error ? { error: written.error } : {}) };
  return { recorded: true, mode };
}
