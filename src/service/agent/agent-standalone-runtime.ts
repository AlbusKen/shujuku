/**
 * service/agent/agent-standalone-runtime.ts — Agent 世界书独立运行引擎、物理恢复与跨角色卡失配检测
 *
 * 职责：
 * - 以 `isIndependentModuleEnabled_ACU('agent')` 作为 Agent 世界书模块总开关门控。
 * - 提供非剧情推进场景（classic / vector / hybrid_algo 或 llm/crossfire 关闭 plotEnabled）的独立决策入口：
 *   以 `enabledTasks: []` 仅决策 `finalGenerationGreenlights`，写入并缓存 pending 绿灯；
 *   任何异常、超时或 `active: false` 均 fail-safe 调用 `recoverAgentWorldbookAfterFailure_ACU` 且绝不向外抛出。
 * - 提供 `syncStandaloneAgentGreenlightsToLores_ACU` 将绿灯就地同步到宿主内存 `lores`，
 *   严禁触碰任何 `isDatabaseGeneratedWorldbookEntryForAgent_ACU` 为 `true` 的数据库生成条目。
 * - 提供 `disableAgentModuleWithPhysicalRestore_ACU` 在同一接管锁内执行 `full` 物理恢复并原地将卡级配置收敛为禁用（保留既有自定义配置与 Skill 元数据，不删除状态条目）。
 * - 提供 `inspectCurrentChatAgentTakeoverMismatch_ACU` 检测模块关闭时的跨角色卡接管失配状态。
 */

import { getCurrentCharacterWorldbookBinding_ACU } from '../../data/gateways/character-gateway';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import {
  createAgentTakeoverMetaPattern_ACU,
  createSkillMetaPattern_ACU,
} from '../../shared/agent-worldbook-comment';
import { classifyLorebookReadError_ACU } from '../../shared/lorebook-read-error';
import { logWarn_ACU } from '../../shared/utils';
import { settings_ACU, _set_pendingFinalGenerationGreenlights_ACU } from '../runtime/state-manager';
import type { PlotGenerationGateDecision_ACU, PlotGenerationGateReason_ACU } from '../runtime/state-manager';
import { createPlotWorldbookReadContext_ACU } from '../runtime/plot-runtime/plot-worldbook-read-context';
import { isIndependentModuleEnabled_ACU } from '../settings/independent-modules-service';
import { normalizeAgentContextSettings_ACU } from './agent-prompt-template';
import { runAgentDecisionForPlot_ACU, type AgentWorldbookRef_ACU } from './agent-decision-engine';
import {
  getWorldbookEntryKeywordsForSkillify_ACU,
  isDatabaseGeneratedWorldbookEntryForAgent_ACU,
} from './agent-skillify-service';
import { getAgentWorldbookSnapshotState_ACU } from './agent-worldbook-snapshot-state';
import {
  readAgentWorldbookStateFromWorldbooks_ACU,
  resolveAgentWorldbookScopeBookNames_ACU,
} from './agent-worldbook-config-meta';
import {
  getAgentWorldbookRuntimeRevision_ACU,
  resetAgentWorldbookRuntime_ACU,
  setAgentWorldbookNativeFallback_ACU,
} from './agent-worldbook-runtime-state';
import { resolveAgentWorldbookFilterAvailability_ACU } from './agent-worldbook-skill-meta';
import {
  recoverAgentWorldbookAfterFailure_ACU,
  restoreWorldbookGreenlights_ACU,
  writeFinalGenerationGreenlights_ACU,
} from './agent-worldbook-takeover';

export interface StandaloneAgentDecisionOptions_ACU {
  userMessage: string;
  signal?: AbortSignal;
  reportWarning?: (text: string) => void;
}

export interface StandaloneAgentDecisionResult_ACU {
  status: 'skipped' | 'applied' | 'fallback';
  greenlightCount: number;
  greenlights: AgentWorldbookRef_ACU[];
  reason?: string;
  error?: string;
}

export type DisableAgentModuleResult_ACU =
  | { ok: true; restored: number }
  | { ok: false; error: string };

export interface AgentTakeoverMismatchResult_ACU {
  mismatch: boolean;
  bookNames: string[];
  reason?: 'config_agent_mode' | 'active_snapshot';
  error?: string;
}

let currentDecision: ReturnType<typeof createPlotWorldbookReadContext_ACU> | undefined;

function formatErrorMessage_ACU(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error.trim();
  return fallback;
}

function normalizeRecoveryError_ACU(error: unknown, isExternalAbort: boolean): unknown {
  const category = classifyLorebookReadError_ACU(error);
  if (category === 'scope_changed') {
    // 聊天/作用域已变化时保留 scope_changed，阻止跨作用域恢复旧世界书
    return error;
  }
  if (isExternalAbort || category === 'aborted') {
    // 外部 AbortSignal / 超时中止需转为非 'aborted' 分类，避免 recoverAgentWorldbookAfterFailure_ACU 早退抛错跳过恢复
    return Object.assign(new Error('独立 Agent 决策超时或已中止'), {
      category: 'standalone_timeout_or_abort',
    });
  }
  return error;
}

function buildRefKey_ACU(bookName: string, uid: unknown): string {
  return `${bookName}\u0000${String(uid).trim()}`;
}

function hasValidUid_ACU(uid: unknown): uid is string | number {
  return uid !== null && uid !== undefined && String(uid).trim() !== '';
}


function normalizeBookNames_ACU(names: unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    if (typeof name !== 'string' || !name.trim()) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
}

export function isAgentWorldbookModuleEnabled_ACU(): boolean {
  return isIndependentModuleEnabled_ACU('agent');
}

export function plotSkippedDueToBlock(reason: PlotGenerationGateReason_ACU): boolean {
  switch (reason) {
    case 'fresh_user_message':
    case 'fresh_send_intent':
    case 'plot_disabled':
    case 'fill_mode_no_plot':
      return false;
    case 'takeover_paused':
    case 'dry_run':
    case 'retrying':
    case 'quiet_generation':
    case 'automatic_trigger':
    case 'stale_user_message':
    case 'untracked_user_message':
    case 'stale_send_intent':
    case 'no_user_trigger':
      return true;
    default: {
      const exhaustive: never = reason;
      throw new Error(`未知生成门控原因：${exhaustive}`);
    }
  }
}

export type StandaloneAgentTriggerSource_ACU =
  | 'generation_after_commands'
  | 'tavern_helper_hook'
  | 'regenerate'
  | 'user_message_rendered'
  | 'slash_send'
  | 'continuation_retry';

const EXPLICIT_STANDALONE_AGENT_SOURCES_ACU = new Set<StandaloneAgentTriggerSource_ACU>([
  'tavern_helper_hook',
  'regenerate',
  'user_message_rendered',
  'slash_send',
  'continuation_retry',
]);

function isHardPlotBlockReason_ACU(reason: PlotGenerationGateReason_ACU, allowRetrying = false): boolean {
  switch (reason) {
    case 'takeover_paused':
    case 'dry_run':
    case 'quiet_generation':
    case 'automatic_trigger':
      return true;
    case 'retrying':
      return !allowRetrying;
    default:
      return false;
  }
}

/** 直接组合本轮已有门控结论；剧情因模式跳过时尚未检查后台生成和重试。 */
export function planPreGenerationStages_ACU(input: {
  plotGate: PlotGenerationGateDecision_ACU | null;
  plotEligible: boolean;
  vectorRecall: boolean;
  hybridAlgoRecall: boolean;
  agentEnabled: boolean;
  freshIntent: boolean;
  generationType: string;
  background: boolean;
  zeroLayer: boolean;
  source?: StandaloneAgentTriggerSource_ACU;
}) {
  const runPlot = input.plotEligible && input.plotGate?.process === true;
  const isAllowedGenType = ['', 'normal', 'regenerate'].includes(input.generationType);
  const isExplicitSource = Boolean(input.source && EXPLICIT_STANDALONE_AGENT_SOURCES_ACU.has(input.source));
  const isRegenerate = input.generationType === 'regenerate' || input.source === 'regenerate';
  const hasStandaloneTrigger = input.freshIntent
    || isRegenerate
    || isExplicitSource
    || input.plotGate?.reason === 'fresh_user_message';
  const blockedByPlotGate = input.plotGate
    ? (isRegenerate || isExplicitSource
        ? isHardPlotBlockReason_ACU(input.plotGate.reason, input.source === 'continuation_retry')
        : plotSkippedDueToBlock(input.plotGate.reason))
    : false;
  return {
    runPlot,
    runVectorRecall: input.vectorRecall,
    runHybridAlgoRecall: input.hybridAlgoRecall,
    runStandaloneAgent: input.agentEnabled && hasStandaloneTrigger && !runPlot
      && !input.background && !input.zeroLayer
      && isAllowedGenType
      && !blockedByPlotGate,
  };
}

export async function runStandaloneAgentWorldbookDecision_ACU(
  options: StandaloneAgentDecisionOptions_ACU,
): Promise<StandaloneAgentDecisionResult_ACU> {
  if (!isAgentWorldbookModuleEnabled_ACU()) {
    return {
      status: 'skipped',
      greenlightCount: 0,
      greenlights: [],
      reason: 'module_disabled',
    };
  }

  if (options.signal?.aborted) {
    return {
      status: 'skipped',
      greenlightCount: 0,
      greenlights: [],
      reason: 'aborted',
    };
  }

  const readContext = createPlotWorldbookReadContext_ACU({
    resolveCharacterLorebookNames: async () => (await getCurrentCharacterWorldbookBinding_ACU()).orderedNames,
    signal: options.signal,
  });
  const expectedRevision = getAgentWorldbookRuntimeRevision_ACU();

  currentDecision = readContext;
  const isLatestAttempt = () => currentDecision === readContext
    && expectedRevision === getAgentWorldbookRuntimeRevision_ACU() && readContext.isActive?.();

  const assertScopeCurrent = () => {
    if (!isLatestAttempt()) {
      throw new Error('StandaloneAgentAttemptSuperseded');
    }

  };

  const assertWriteCurrent = () => {
    if (options.signal?.aborted) {
      throw new Error('TaskAbortedByUser');
    }
    assertScopeCurrent();
  };

  const buildSupersededResult = (): StandaloneAgentDecisionResult_ACU => {
    logWarn_ACU('[Agent独立运行] 旧轮决策已被新轮取代，跳过延迟恢复以避免覆盖新轮绿灯。');
    return {
      status: 'fallback',
      greenlightCount: 0,
      greenlights: [],
      reason: 'superseded',
      error: '旧轮 Agent 决策已被新轮取代。',
    };
  };

  const recoverToFallback = async (
    error: unknown,
    reason: string,
    errorText: string,
  ): Promise<StandaloneAgentDecisionResult_ACU> => {
    // 若已有更新一轮独立 Agent 决策启动，旧轮严禁清空新轮 pending 绿灯或覆盖新轮世界书状态
    if (!isLatestAttempt()) return buildSupersededResult();
    _set_pendingFinalGenerationGreenlights_ACU([]);
    const recoveryError = normalizeRecoveryError_ACU(error, options.signal?.aborted === true);
    try {
      await recoverAgentWorldbookAfterFailure_ACU(recoveryError, {
        phase: 'standalone_agent_decision',
        assertCurrent: assertScopeCurrent,
        reportWarning: options.reportWarning,
        expectedRevision,
      });
    } catch (recoveryErrorCaught) {
      logWarn_ACU('[Agent独立运行] 失败恢复流程未完全完成，已阻断异常外抛以保证正文发送:', recoveryErrorCaught);
    }
    return {
      status: 'fallback',
      greenlightCount: 0,
      greenlights: [],
      reason,
      error: errorText,
    };
  };

  try {
    const availability = await resolveAgentWorldbookFilterAvailability_ACU(readContext);
    if (!availability.available) {
      return {
        status: 'skipped',
        greenlightCount: 0,
        greenlights: [],
        reason: availability.reason,
      };
    }

    if (options.signal?.aborted) {
      return await recoverToFallback(
        new Error('TaskAbortedByUser'),
        'aborted',
        'Agent 世界书决策已中止或超时，已回退原生世界书状态。',
      );
    }

    // 旧轮在等待可用性检查期间可能已被新轮取代；此时绝不能清空新轮已应用的 pending 绿灯。
    if (!isLatestAttempt()) {
      return buildSupersededResult();
    }

    _set_pendingFinalGenerationGreenlights_ACU([]);

    const basePlotSettings = settings_ACU?.plotSettings && typeof settings_ACU.plotSettings === 'object'
      ? settings_ACU.plotSettings
      : {};
    const effectivePlotSettings = {
      ...basePlotSettings,
      agentWorldbookControl: availability.control,
    };
    const layers = normalizeAgentContextSettings_ACU(availability.control.contextSettings).decisionRecentContextCharLimit;
    const sharedContext: Record<string, any> = {
      plotSettings: effectivePlotSettings,
      agentWorldbookControl: availability.control,
      agentWorldbookAvailability: availability,
      worldbookReadContext: readContext,
      // 决策只需要最近若干 AI 层及前置用户楼，避免引擎对整个聊天做归一化。
      recentContextMessages: getChatArray_ACU().slice(-(2 * layers + 1)),
      reportWarning: options.reportWarning,
    };

    const decision = await runAgentDecisionForPlot_ACU({
      plotSettings: effectivePlotSettings,
      agentWorldbookControl: availability.control,
      userMessage: options.userMessage,
      sharedContext,
      enabledTasks: [],
      requireTaskPlan: false,
      requireCompleteDecision: true,
      signal: options.signal,
    });

    if (options.signal?.aborted) {
      return await recoverToFallback(
        new Error('TaskAbortedByUser'),
        'aborted',
        'Agent 世界书决策已中止或超时，已回退原生世界书状态。',
      );
    }

    if (decision.active !== true || !Array.isArray(decision.finalGenerationGreenlights)) {
      const reason = decision.fallbackReason || 'decision_incomplete';
      const errorText = `Agent 决策未生效（${reason}），已回退原生世界书状态。`;
      return await recoverToFallback(new Error(reason), reason, errorText);
    }

    if (!isLatestAttempt()) return buildSupersededResult();
    const applied = await writeFinalGenerationGreenlights_ACU(decision.finalGenerationGreenlights, {
      assertCurrent: assertWriteCurrent,
      expectedRevision,
    });
    if (!applied) {
      const reason = 'selection_not_applied';
      return await recoverToFallback(
        Object.assign(new Error('AgentSelectionNotApplied'), { category: reason }),
        reason,
        'Agent 世界书绿灯未能完整写入，已回退原生世界书状态。',
      );
    }

    if (!isLatestAttempt()) {
      return buildSupersededResult();
    }

    const greenlights = [...decision.finalGenerationGreenlights];
    setAgentWorldbookNativeFallback_ACU(false);
    _set_pendingFinalGenerationGreenlights_ACU(greenlights);
    return {
      status: 'applied',
      greenlightCount: greenlights.length,
      greenlights,
    };
  } catch (error) {
    const errorText = formatErrorMessage_ACU(error, 'Agent 世界书独立决策失败，已回退原生世界书状态。');
    const category = classifyLorebookReadError_ACU(error);
    const reason = category === 'scope_changed'
      ? 'scope_changed'
      : (options.signal?.aborted || category === 'aborted' ? 'aborted' : 'standalone_decision_error');
    return await recoverToFallback(error, reason, errorText);
  } finally {
    if (currentDecision === readContext) currentDecision = undefined;
    readContext.dispose();
  }
}

export interface SyncStandaloneAgentGreenlightsOptions_ACU {
  managedEntries?: readonly AgentWorldbookRef_ACU[];
}

function parseAgentTakeoverMetaPreviousType_ACU(comment: unknown): { matched: boolean; previousType?: string } {
  const text = typeof comment === 'string' ? comment : '';
  if (!text) return { matched: false };
  const pattern = createAgentTakeoverMetaPattern_ACU();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    try {
      const raw = JSON.parse(match[1].trim()) as Record<string, unknown>;
      if (raw && raw.version === 1 && raw.kind === 'agent_worldbook_takeover') {
        const previousType = typeof raw.previousType === 'string' && raw.previousType.trim()
          ? raw.previousType.trim()
          : undefined;
        return { matched: true, previousType };
      }
    } catch {
      // 忽略损坏块
    }
  }
  return { matched: false };
}

function hasUsableSkillMetaInComment_ACU(comment: unknown): boolean {
  const text = typeof comment === 'string' ? comment : '';
  if (!text) return false;
  const pattern = createSkillMetaPattern_ACU();
  const match = pattern.exec(text);
  if (!match) return false;
  try {
    const raw = JSON.parse(match[1].trim()) as Record<string, unknown>;
    if (!raw || raw.version !== 1) return false;
    const desc = typeof raw.description === 'string' ? raw.description.trim() : '';
    const trig = typeof raw.triggerWhen === 'string' ? raw.triggerWhen.trim() : '';
    const tk = Number(raw.tk);
    return Boolean(desc || trig || (Number.isFinite(tk) && tk > 0));
  } catch {
    return false;
  }
}

export function syncStandaloneAgentGreenlightsToLores_ACU(
  lores: Array<Record<string, any>>,
  greenlights: readonly AgentWorldbookRef_ACU[],
  options?: SyncStandaloneAgentGreenlightsOptions_ACU,
): number {
  if (!Array.isArray(lores) || !Array.isArray(greenlights)) {
    return 0;
  }

  const greenlightKeys = new Set<string>();
  for (const ref of greenlights) {
    if (!ref || typeof ref !== 'object') continue;
    const bookName = typeof ref.bookName === 'string' ? ref.bookName : '';
    if (!bookName || !hasValidUid_ACU(ref.uid)) continue;
    greenlightKeys.add(buildRefKey_ACU(bookName, ref.uid));
  }

  const managedKeys = new Set<string>();
  const managedPreviousTypeByKey = new Map<string, string>();
  if (Array.isArray(options?.managedEntries)) {
    for (const ref of options.managedEntries) {
      if (!ref || typeof ref !== 'object') continue;
      const bookName = typeof ref.bookName === 'string' ? ref.bookName : '';
      if (!bookName || !hasValidUid_ACU(ref.uid)) continue;
      managedKeys.add(buildRefKey_ACU(bookName, ref.uid));
    }
  }
  const snapshot = getAgentWorldbookSnapshotState_ACU();
  const hasActiveSnapshot = snapshot.active === true;
  if (hasActiveSnapshot) {
    for (const [bookName, entries] of Object.entries(snapshot.books || {})) {
      if (!bookName || !Array.isArray(entries)) continue;
      for (const snapEntry of entries) {
        if (!hasValidUid_ACU(snapEntry?.uid) || snapEntry.takeoverStatus === 'pending') continue;
        const key = buildRefKey_ACU(bookName, snapEntry.uid);
        managedKeys.add(key);
        if (typeof snapEntry.previousType === 'string' && snapEntry.previousType.trim() && snapEntry.previousType.trim().toLowerCase() !== 'constant') {
          managedPreviousTypeByKey.set(key, snapEntry.previousType.trim());
        }
      }
    }
  }

  let updated = 0;
  for (const entry of lores) {
    if (!entry || typeof entry !== 'object') continue;
    if (isDatabaseGeneratedWorldbookEntryForAgent_ACU(entry)) continue;
    if (!hasValidUid_ACU(entry.uid)) continue;
    const bookName = typeof entry.bookName === 'string' && entry.bookName
      ? entry.bookName
      : (typeof entry.world === 'string' ? entry.world : '');
    if (!bookName) continue;

    const refKey = buildRefKey_ACU(bookName, entry.uid);
    const isNativeShape = 'world' in entry || 'disable' in entry || 'constant' in entry;
    const isNormalizedShape = 'bookName' in entry || 'enabled' in entry || 'type' in entry;

    if (greenlightKeys.has(refKey)) {
      let changed = false;

      if ('enabled' in entry || (!('disable' in entry) && isNormalizedShape)) {
        if (entry.enabled !== true) {
          entry.enabled = true;
          changed = true;
        }
      }
      if ('disable' in entry || (!('enabled' in entry) && isNativeShape)) {
        if (entry.disable !== false) {
          entry.disable = false;
          changed = true;
        }
      }
      if ('type' in entry || (!('constant' in entry) && isNormalizedShape)) {
        if (entry.type !== 'constant') {
          entry.type = 'constant';
          changed = true;
        }
      }
      if ('constant' in entry || (!('type' in entry) && isNativeShape)) {
        if (entry.constant !== true) {
          entry.constant = true;
          changed = true;
        }
      }

      if (changed) updated += 1;
      continue;
    }

    // 本轮未入选：仅对已确认的 Agent 受管非数据库条目清除内存中残留的蓝灯状态，
    // 绝不误改数据库条目或非 Agent 受管的常驻蓝灯条目。
    const takeoverMeta = parseAgentTakeoverMetaPreviousType_ACU(entry.comment);
    const isManaged = managedKeys.has(refKey)
      || takeoverMeta.matched
      || (!hasActiveSnapshot
        && hasUsableSkillMetaInComment_ACU(entry.comment)
        && getWorldbookEntryKeywordsForSkillify_ACU(entry).length > 0);
    if (!isManaged) continue;

    const hasStaleBlueLight = entry.constant === true
      || String(entry.type || '').trim().toLowerCase() === 'constant';
    if (!hasStaleBlueLight) continue;

    let changed = false;
    if ('constant' in entry || (!('type' in entry) && isNativeShape)) {
      if (entry.constant !== false) {
        entry.constant = false;
        changed = true;
      }
    }
    if ('type' in entry || (!('constant' in entry) && isNormalizedShape)) {
      if (String(entry.type || '').trim().toLowerCase() === 'constant') {
        const restoreType = managedPreviousTypeByKey.get(refKey)
          || (takeoverMeta.previousType && takeoverMeta.previousType.toLowerCase() !== 'constant' ? takeoverMeta.previousType : 'selective');
        entry.type = restoreType;
        changed = true;
      }
    }
    if ('disable' in entry || (!('enabled' in entry) && isNativeShape)) {
      if (entry.disable !== true) {
        entry.disable = true;
        changed = true;
      }
    }
    if ('enabled' in entry || (!('disable' in entry) && isNormalizedShape)) {
      if (entry.enabled !== false) {
        entry.enabled = false;
        changed = true;
      }
    }

    if (changed) updated += 1;
  }

  return updated;
}

export async function disableAgentModuleWithPhysicalRestore_ACU(): Promise<DisableAgentModuleResult_ACU> {
  try {
    const result = await restoreWorldbookGreenlights_ACU({
      cleanupMode: 'full',
      preserveDisabledControl: true,
    });
    const hasFailure = result.failed > 0
      || result.reason === 'snapshot_state_write_failed'
      || result.reason === 'native_worldbook_trigger_restore_failed';
    if (hasFailure) {
      const detail = result.failed > 0
        ? `失败 ${result.failed} 条`
        : (result.reason || 'restore_failed');
      return {
        ok: false,
        error: `Agent 世界书物理恢复未完成（${detail}），已保留快照，请重试。`,
      };
    }

    if (result.skipped > 0) {
      return {
        ok: false,
        error: `Agent 世界书物理恢复未完全完成（有 ${result.skipped} 条条目被跳过），已保留快照，请先核对世界书选择或清理条目后再重试。`,
      };
    }

    const postState = await readAgentWorldbookStateFromWorldbooks_ACU();
    if (postState.snapshot?.active === true) {
      return {
        ok: false,
        error: 'Agent 世界书物理恢复未完成：仍存在未恢复的活跃接管快照（可能因世界书范围不匹配导致未执行恢复），请先核对世界书选择或清理条目后再重试。',
      };
    }

    resetAgentWorldbookRuntime_ACU();
    _set_pendingFinalGenerationGreenlights_ACU([]);
    return {
      ok: true,
      restored: Math.max(0, Number(result.restored) || 0),
    };
  } catch (error) {
    return {
      ok: false,
      error: formatErrorMessage_ACU(error, 'Agent 世界书物理恢复失败，已回滚模块开关。'),
    };
  }
}

export async function inspectCurrentChatAgentTakeoverMismatch_ACU(): Promise<AgentTakeoverMismatchResult_ACU> {
  if (isAgentWorldbookModuleEnabled_ACU()) {
    return { mismatch: false, bookNames: [] };
  }

  try {
    const state = await readAgentWorldbookStateFromWorldbooks_ACU();
    if (state.snapshot?.active === true) {
      const snapshotBookNames = normalizeBookNames_ACU(
        Object.entries(state.snapshot.books || {})
          .filter(([, entries]) => Array.isArray(entries) && entries.length > 0)
          .map(([bookName]) => bookName),
      );
      if (snapshotBookNames.length > 0) {
        return {
          mismatch: true,
          bookNames: snapshotBookNames,
          reason: 'active_snapshot',
        };
      }
      const fallbackBooks = state.bookName
        ? [state.bookName]
        : await resolveAgentWorldbookScopeBookNames_ACU(state.control.worldbookScope);
      return {
        mismatch: true,
        bookNames: normalizeBookNames_ACU(fallbackBooks),
        reason: 'active_snapshot',
      };
    }

    if (state.source === 'worldbook' && state.control?.mode === 'agent') {
      let scopeBookNames: string[] = [];
      try {
        scopeBookNames = await resolveAgentWorldbookScopeBookNames_ACU(state.control.worldbookScope);
      } catch (error) {
        logWarn_ACU('[Agent失配检测] 解析 Agent 世界书范围失败，回退配置宿主书名:', error);
      }
      const bookNames = normalizeBookNames_ACU(
        scopeBookNames.length > 0 ? scopeBookNames : (state.bookName ? [state.bookName] : []),
      );
      return {
        mismatch: true,
        bookNames,
        reason: 'config_agent_mode',
      };
    }

    return { mismatch: false, bookNames: [] };
  } catch (error) {
    logWarn_ACU('[Agent失配检测] 检查当前角色卡 Agent 接管状态失败:', error);
    return {
      mismatch: false,
      bookNames: [],
      error: formatErrorMessage_ACU(error, '检查当前角色卡 Agent 接管状态失败'),
    };
  }
}
