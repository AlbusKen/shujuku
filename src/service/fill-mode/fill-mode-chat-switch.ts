/**
 * 对话级填表模式记录（写入侧）：切换当前对话模式、为未记录的对话补记模式。
 *
 * 五种模式（classic / hybrid_algo / vector / llm / crossfire）在普通对话中支持任意方向互切：
 * - 切入 hybrid_algo 时检测缺失有效「召回标签」的纪要行（含隐藏列/经典隐藏行），无缺失直切，有缺失须用户确认后
 *   仅基于纪要表分批并发补充召回标签再落盘；
 * - 切入 classic 时检测超出近期窗口（recentChronicleRows）的较早纪要行，未超限直切，超限须用户确认后
 *   仅基于较早纪要行分块并发生成大总结再落盘；
 * - 补充阶段严格先在纯内存完成并校验通过，再执行模式切换与持久化，任何补充失败零污染回滚；
 * - 保留零层单楼锁定（zero_layer_active_locked）、损坏记录（record_invalid）、无会话（no_active_chat）等 fail-closed 守卫。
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
import * as flightModeTransition_ACU from '../flight-mode/flight-mode-transition';
import type { FlightModeTransitionResult_ACU } from '../flight-mode/flight-mode-transition';
import { getClassicRecentChronicleRows_ACU, type FillMode_ACU } from './fill-mode-preferences';
import { canEnableFlightMode_ACU, isChronicleBelowClassicThreshold_ACU } from '../flight-mode/flight-mode-state';
import {
  canEnableHybridAlgoMode_ACU,
  countChronicleRowsForHybridAlgo_ACU,
  hasPendingHybridAlgoModeEnable_ACU,
  isZeroLayerActiveForHybridAlgoGuard_ACU,
} from '../hybrid-algo-recall/hybrid-algo-mode-state';
import * as hybridAlgoTransition_ACU from '../hybrid-algo-recall/hybrid-algo-mode-transition';
import type { HybridAlgoModeTransitionResult_ACU } from '../hybrid-algo-recall/hybrid-algo-mode-transition';
import type {
  BackfillAiCaller_ACU,
  ClassicBackfillInspection_ACU,
  FillModeBackfillInfo_ACU,
  FillModeBackfillProgress_ACU,
  HybridAlgoBackfillInspection_ACU,
} from './fill-mode-backfill';
import {
  isClassicModeActiveForCurrentChat_ACU,
  isHybridAlgoModeActiveForCurrentChat_ACU,
  resolveCurrentChatFillMode_ACU,
  resolveUnrecordedChatFillModeForCurrentChat_ACU,
} from './fill-mode-chat-record';
import { stageChatFillModeRecord_ACU } from './fill-mode-chat-record-fields';
import { hasExistingTableDataForCurrentChat_ACU, inspectSummaryVectorDataForCurrentChat_ACU } from './fill-mode-chat-evidence';
import { isPlotEnabledForFillMode_ACU, setPlotEnabledForFillMode_ACU } from './fill-mode-gate';

export type { FillModeBackfillInfo_ACU, FillModeBackfillProgress_ACU };

export interface SetChatFillModeOptions_ACU {
  /** 用户已在显式弹窗中确认切出经典模式（移除大总结）或切出混合算法模式（隐藏召回标签列）。 */
  confirmIrreversibleChange?: boolean;
  /** 用户已确认：切出经典/混合算法模式时按启用前归档恢复模板，覆盖启用后对模板的修改。 */
  confirmTemplateScopeChange?: boolean;
  /** 外部（如角色卡）已用不含大总结/召回标签的新模板替换当前会话模板时，切出保留当前模板不回滚旧归档。 */
  preserveReplacedTemplate?: boolean;
  /** 用户已确认：切入经典/混合算法模式时允许调用数据库预设 AI 仅基于纪要表补充缺失内容。 */
  confirmBackfill?: boolean;
  /** 补充填表进度回调（可选）。 */
  onBackfillProgress?: (progress: FillModeBackfillProgress_ACU) => void;
  /** 可选取消信号，透传给补充填表 LLM 调用。 */
  signal?: AbortSignal | null;
  /** 仅供测试注入自定义 LLM 调用器。 */
  backfillCallAi?: BackfillAiCaller_ACU;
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
      | 'irreversible_confirmation_required'
      | 'backfill_confirmation_required'
      | 'backfill_failed'
      | 'backfill_persist_failed';
    currentMode: FillMode_ACU;
    targetMode?: FillMode_ACU;
    backfillInfo?: FillModeBackfillInfo_ACU;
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

  // 1. 零层单楼锁定与损坏记录等 fail-closed 硬守卫（只读预检，零变更）
  if ((mode === 'classic' || mode === 'hybrid_algo') && current.recordStatus === 'invalid' && hasExistingTableDataForCurrentChat_ACU()) {
    return { ok: false, reason: 'record_invalid', currentMode };
  }
  if (
    ((mode === 'hybrid_algo' && !hybridAlgoActive) || (mode !== 'hybrid_algo' && hybridAlgoActive))
    && isZeroLayerActiveForHybridAlgoGuard_ACU()
  ) {
    return {
      ok: false,
      reason: 'hybrid_algo_zero_layer_locked',
      currentMode,
      error: describeHybridAlgoTransitionFailure_ACU({ ok: false, reason: 'zero_layer_active_locked' }),
    };
  }

  let backfillModulePromise: Promise<typeof import('./fill-mode-backfill')> | null = null;
  const loadBackfillModule = () => {
    if (!backfillModulePromise) {
      backfillModulePromise = import('./fill-mode-backfill');
    }
    return backfillModulePromise;
  };

  // 2. 目标模式前置检查与缺失内容检测（纯内存只读，绝不提前停用旧模式）
  let hybridBackfillInspection: HybridAlgoBackfillInspection_ACU | null = null;
  if (mode === 'hybrid_algo' && !hybridAlgoActive) {
    if (!hasPendingHybridAlgoModeEnable_ACU()) {
      const check = canEnableHybridAlgoMode_ACU(currentJsonTableData_ACU, { allowNonEmptyChronicle: true });
      if (!check.canEnable) {
        return mapHybridAlgoEnableFailure_ACU(
          { ok: false, reason: check.reason, chronicleRowCount: check.chronicleRowCount },
          currentMode,
        );
      }
    }
    const { inspectHybridAlgoBackfillNeed_ACU } = await loadBackfillModule();
    hybridBackfillInspection = inspectHybridAlgoBackfillNeed_ACU(currentJsonTableData_ACU);
    if (!hybridBackfillInspection) {
      return mapHybridAlgoEnableFailure_ACU({ ok: false, reason: 'table_not_loaded' }, currentMode);
    }
  }

  let classicBackfillInspection: ClassicBackfillInspection_ACU | null = null;
  if (mode === 'classic' && !classicActive) {
    if (!currentJsonTableData_ACU || typeof currentJsonTableData_ACU !== 'object' || Array.isArray(currentJsonTableData_ACU)) {
      return {
        ok: false,
        reason: 'classic_enable_failed',
        currentMode,
        error: '当前对话的表格数据尚未加载完成。',
      };
    }
    const recentLimit = getClassicRecentChronicleRows_ACU();
    const classicCheck = canEnableFlightMode_ACU(currentJsonTableData_ACU, recentLimit, { allowOverflowChronicle: true });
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
    const { inspectClassicBackfillNeed_ACU } = await loadBackfillModule();
    classicBackfillInspection = inspectClassicBackfillNeed_ACU(currentJsonTableData_ACU, recentLimit);
    if (!classicBackfillInspection) {
      return {
        ok: false,
        reason: 'classic_enable_failed',
        currentMode,
        error: '当前表格模板没有纪要表或纪要表尚未加载完成。',
      };
    }
  }

  // 3. 切出与补充确认门控（全部确认在任何 LLM 调用或模式写操作之前完成，避免浪费 token 或半途脏态）
  if (mode !== 'hybrid_algo' && hybridAlgoActive) {
    const rowCount = countChronicleRowsForHybridAlgo_ACU(currentJsonTableData_ACU);
    if (rowCount === null) {
      return mapHybridAlgoDisableFailure_ACU({ ok: false, reason: 'table_not_loaded' }, currentMode);
    }
    if (rowCount > 0 && !options.confirmIrreversibleChange) {
      return { ok: false, reason: 'irreversible_confirmation_required', currentMode };
    }
  }

  if (mode !== 'classic' && classicActive) {
    if (!isChronicleBelowClassicThreshold_ACU() && !options.confirmIrreversibleChange) {
      return { ok: false, reason: 'irreversible_confirmation_required', currentMode };
    }
  }

  if (hybridBackfillInspection && hybridBackfillInspection.missingRows.length > 0 && !options.confirmBackfill) {
    return {
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode,
      targetMode: 'hybrid_algo',
      backfillInfo: hybridBackfillInspection.backfillInfo,
    };
  }

  if (classicBackfillInspection && classicBackfillInspection.overflowRows.length > 0 && !options.confirmBackfill) {
    return {
      ok: false,
      reason: 'backfill_confirmation_required',
      currentMode,
      targetMode: 'classic',
      backfillInfo: classicBackfillInspection.backfillInfo,
    };
  }

  if (
    mode !== 'classic'
    && classicActive
    && !options.confirmTemplateScopeChange
    && typeof flightModeTransition_ACU.needsTemplateScopeConfirmationToDisableFlightMode_ACU === 'function'
    && flightModeTransition_ACU.needsTemplateScopeConfirmationToDisableFlightMode_ACU({
      preserveReplacedTemplate: options.preserveReplacedTemplate === true,
    })
  ) {
    return { ok: false, reason: 'template_scope_changed', currentMode };
  }

  if (
    mode !== 'hybrid_algo'
    && hybridAlgoActive
    && !options.confirmTemplateScopeChange
    && typeof hybridAlgoTransition_ACU.needsTemplateScopeConfirmationToDisableHybridAlgo_ACU === 'function'
    && hybridAlgoTransition_ACU.needsTemplateScopeConfirmationToDisableHybridAlgo_ACU({
      preserveReplacedTemplate: options.preserveReplacedTemplate === true,
    })
  ) {
    return { ok: false, reason: 'template_scope_changed', currentMode };
  }

  // 4. 先在纯内存执行 LLM 补充填表并通过校验；失败立即返回，绝不污染旧模式、模板或表格数据
  let generatedRecallTags: Map<string, string> | null = null;
  if (hybridBackfillInspection && hybridBackfillInspection.missingRows.length > 0) {
    try {
      const { generateHybridAlgoRecallTagsBackfill_ACU } = await loadBackfillModule();
      const backfillResult = await generateHybridAlgoRecallTagsBackfill_ACU(hybridBackfillInspection, {
        signal: options.signal,
        onProgress: options.onBackfillProgress,
        callAi: options.backfillCallAi,
      });
      generatedRecallTags = backfillResult.tagsByRowId;
    } catch (error: any) {
      return {
        ok: false,
        reason: 'backfill_failed',
        currentMode,
        targetMode: 'hybrid_algo',
        error: String(error?.message || error || '召回标签补充失败'),
      };
    }
  }

  let generatedBigSummaries: { summaries: string[]; overflowRowIds: string[] } | null = null;
  if (classicBackfillInspection && classicBackfillInspection.overflowRows.length > 0) {
    try {
      const { generateClassicBigSummaryBackfill_ACU } = await loadBackfillModule();
      const backfillResult = await generateClassicBigSummaryBackfill_ACU(classicBackfillInspection, {
        signal: options.signal,
        onProgress: options.onBackfillProgress,
        callAi: options.backfillCallAi,
      });
      generatedBigSummaries = {
        summaries: backfillResult.summaries,
        overflowRowIds: backfillResult.overflowRowIds,
      };
    } catch (error: any) {
      return {
        ok: false,
        reason: 'backfill_failed',
        currentMode,
        targetMode: 'classic',
        error: String(error?.message || error || '经典大总结补充失败'),
      };
    }
  }

  // 5. 执行旧模式退出（classic / hybrid_algo）
  if (mode !== 'classic' && classicActive) {
    const disabled = await flightModeTransition_ACU.disableFlightMode_ACU({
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
  }

  if (mode !== 'hybrid_algo' && hybridAlgoActive) {
    const disabled = await hybridAlgoTransition_ACU.disableHybridAlgoMode_ACU({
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
  }

  // 6. 切入 classic 并落盘补充的经典大总结 + hiddenRowIds
  if (mode === 'classic' && !classicActive) {
    const enabled = await flightModeTransition_ACU.enableFlightMode_ACU({ allowOverflowChronicle: true });
    if (!enabled.ok) {
      return {
        ok: false,
        reason: 'classic_enable_failed',
        currentMode: resolveCurrentChatFillMode_ACU().mode,
        error: describeClassicTransitionFailure_ACU(enabled),
      };
    }
    if (generatedBigSummaries && generatedBigSummaries.summaries.length > 0) {
      const { commitClassicBigSummaryBackfill_ACU } = await loadBackfillModule();
      const persisted = await commitClassicBigSummaryBackfill_ACU(
        generatedBigSummaries.summaries,
        generatedBigSummaries.overflowRowIds,
      );
      if (!persisted.ok) {
        return {
          ok: false,
          reason: 'backfill_persist_failed',
          currentMode: resolveCurrentChatFillMode_ACU().mode,
          targetMode: 'classic',
          error: persisted.error || '经典大总结持久化失败',
        };
      }
    }
    return { ok: true, mode: 'classic', changed: mode !== currentMode };
  }

  // 7. 切入 hybrid_algo 并落盘补充的召回标签
  if (mode === 'hybrid_algo' && !hybridAlgoActive) {
    const enabled = await hybridAlgoTransition_ACU.enableHybridAlgoMode_ACU({ allowNonEmptyChronicle: true });
    if (!enabled.ok) {
      return mapHybridAlgoEnableFailure_ACU(enabled, resolveCurrentChatFillMode_ACU().mode);
    }
    if (generatedRecallTags && generatedRecallTags.size > 0) {
      const { commitHybridAlgoRecallTagsBackfill_ACU } = await loadBackfillModule();
      const persisted = await commitHybridAlgoRecallTagsBackfill_ACU(generatedRecallTags);
      if (!persisted.ok) {
        return {
          ok: false,
          reason: 'backfill_persist_failed',
          currentMode: resolveCurrentChatFillMode_ACU().mode,
          targetMode: 'hybrid_algo',
          error: persisted.error || '召回标签持久化失败',
        };
      }
    }
    return { ok: true, mode: 'hybrid_algo', changed: mode !== currentMode };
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
 * 全模式均已支持可选剧情推进；保留当前对话的填表模式不变（不丢混合算法召回标签列、不拆经典大总结），
 * 仅在当前模式的剧情推进开关未开启时启用当前模式的剧情推进开关。
 */
export async function promoteCurrentChatFillModeForPlotPreset_ACU(
  _options: SetChatFillModeOptions_ACU = {},
): Promise<SetChatFillModeResult_ACU> {
  const current = resolveCurrentChatFillMode_ACU();
  if (current.recordStatus === 'no_chat') {
    return { ok: false, reason: 'no_active_chat', currentMode: current.mode };
  }
  if (!isPlotEnabledForFillMode_ACU(current.mode)) {
    const enabledResult = setPlotEnabledForFillMode_ACU(current.mode, true);
    if (!enabledResult.ok) {
      return {
        ok: false,
        reason: 'save_failed',
        currentMode: current.mode,
        ...(enabledResult.error ? { error: enabledResult.error } : {}),
      };
    }
  }
  return { ok: true, mode: current.mode, changed: false };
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
