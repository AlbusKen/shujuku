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
 * - 提供 `disableAgentModuleWithPhysicalRestore_ACU` 执行 `restore_only` 物理恢复（保留 Skill 元数据）。
 * - 提供 `inspectCurrentChatAgentTakeoverMismatch_ACU` 检测模块关闭时的跨角色卡接管失配状态。
 */

import { getCurrentCharacterWorldbookBinding_ACU } from '../../data/gateways/character-gateway';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { classifyLorebookReadError_ACU } from '../../shared/lorebook-read-error';
import { logWarn_ACU } from '../../shared/utils';
import { settings_ACU, _set_pendingFinalGenerationGreenlights_ACU } from '../runtime/state-manager';
import { createPlotWorldbookReadContext_ACU } from '../runtime/plot-runtime/plot-worldbook-read-context';
import { isIndependentModuleEnabled_ACU } from '../settings/independent-modules-service';
import { runAgentDecisionForPlot_ACU, type AgentWorldbookRef_ACU } from './agent-decision-engine';
import { isDatabaseGeneratedWorldbookEntryForAgent_ACU } from './agent-skillify-service';
import {
  readAgentWorldbookStateFromWorldbooks_ACU,
  resolveAgentWorldbookScopeBookNames_ACU,
  writeAgentWorldbookControlToWorldbook_ACU,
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
}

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

function getSafeChatMessages_ACU(): Record<string, any>[] {
  try {
    const messages = getChatArray_ACU();
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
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

  const assertScopeCurrent = () => {
    if (!readContext.isActive?.()) {
      throw new Error('CharacterLorebookScopeChanged');
    }
  };

  const assertWriteCurrent = () => {
    if (options.signal?.aborted) {
      throw new Error('TaskAbortedByUser');
    }
    assertScopeCurrent();
  };

  const recoverToFallback = async (
    error: unknown,
    reason: string,
    errorText: string,
  ): Promise<StandaloneAgentDecisionResult_ACU> => {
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

    _set_pendingFinalGenerationGreenlights_ACU([]);

    const basePlotSettings = settings_ACU?.plotSettings && typeof settings_ACU.plotSettings === 'object'
      ? settings_ACU.plotSettings
      : {};
    const effectivePlotSettings = {
      ...basePlotSettings,
      agentWorldbookControl: availability.control,
    };
    const sharedContext: Record<string, any> = {
      plotSettings: effectivePlotSettings,
      agentWorldbookControl: availability.control,
      agentWorldbookAvailability: availability,
      worldbookReadContext: readContext,
      recentContextMessages: getSafeChatMessages_ACU(),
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
    readContext.dispose?.();
  }
}

export function syncStandaloneAgentGreenlightsToLores_ACU(
  lores: Array<Record<string, any>>,
  greenlights: readonly AgentWorldbookRef_ACU[],
): number {
  if (!Array.isArray(lores) || !Array.isArray(greenlights) || greenlights.length === 0) {
    return 0;
  }

  const greenlightKeys = new Set<string>();
  for (const ref of greenlights) {
    if (!ref || typeof ref !== 'object') continue;
    const bookName = typeof ref.bookName === 'string' ? ref.bookName : '';
    if (!bookName || !hasValidUid_ACU(ref.uid)) continue;
    greenlightKeys.add(buildRefKey_ACU(bookName, ref.uid));
  }
  if (greenlightKeys.size === 0) return 0;

  let updated = 0;
  for (const entry of lores) {
    if (!entry || typeof entry !== 'object') continue;
    if (isDatabaseGeneratedWorldbookEntryForAgent_ACU(entry)) continue;
    if (!hasValidUid_ACU(entry.uid)) continue;
    const bookName = typeof entry.bookName === 'string' && entry.bookName
      ? entry.bookName
      : (typeof entry.world === 'string' ? entry.world : '');
    if (!bookName || !greenlightKeys.has(buildRefKey_ACU(bookName, entry.uid))) continue;

    const isNativeShape = 'world' in entry || 'disable' in entry || 'constant' in entry;
    const isNormalizedShape = 'bookName' in entry || 'enabled' in entry || 'type' in entry;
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
  }

  return updated;
}

export async function disableAgentModuleWithPhysicalRestore_ACU(): Promise<DisableAgentModuleResult_ACU> {
  try {
    const beforeState = await readAgentWorldbookStateFromWorldbooks_ACU();
    const result = await restoreWorldbookGreenlights_ACU({ cleanupMode: 'full' });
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

    const afterState = await readAgentWorldbookStateFromWorldbooks_ACU();
    const afterNeedsDisable = afterState.source === 'worldbook'
      && (afterState.control?.mode === 'agent' || afterState.control?.enabled === true);
    const beforeHadWorldbookConfig = beforeState.source === 'worldbook';
    const beforeNeedsDisable = beforeHadWorldbookConfig
      && (beforeState.control?.mode === 'agent' || beforeState.control?.enabled === true);
    const stateEntryDeletedByFullCleanup = beforeHadWorldbookConfig && afterState.source !== 'worldbook';

    if (afterNeedsDisable || beforeNeedsDisable || stateEntryDeletedByFullCleanup) {
      const preservedControl = afterState.source === 'worldbook'
        ? afterState.control
        : beforeState.control;
      const writeResult = await writeAgentWorldbookControlToWorldbook_ACU({
        ...preservedControl,
        enabled: false,
        mode: 'disabled',
      });
      if (!writeResult?.updated) {
        return {
          ok: false,
          error: `Agent 世界书配置收敛失败（${writeResult?.reason || 'config_write_failed'}），已回滚模块开关。`,
        };
      }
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
    return { mismatch: false, bookNames: [] };
  }
}
