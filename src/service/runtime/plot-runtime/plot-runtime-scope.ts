import { getCurrentCharacterId_ACU } from '../../../data/gateways/host-state-gateway';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../state-manager';
import { classifyLorebookReadError_ACU, isLorebookReadAbortedError_ACU, isStrictLorebookReadError_ACU, summarizeStrictLorebookReadError_ACU } from '../../../shared/lorebook-read-error';
import { isPlotStageError_ACU, summarizePlotStageError_ACU } from './plot-runtime-phase';

export interface PlotRuntimeScope_ACU {
  chatId: string | null;
  characterId: string | null;
  isolationKey: string;
  reliable: boolean;
}

function normalizeRequiredScopePart_ACU(value: unknown): string | null {
  const normalized = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return normalized && normalized !== 'unknown_chat_init' ? normalized : null;
}

export function capturePlotRuntimeScope_ACU(): PlotRuntimeScope_ACU {
  const chatId = normalizeRequiredScopePart_ACU(currentChatFileIdentifier_ACU);
  const characterId = normalizeRequiredScopePart_ACU(getCurrentCharacterId_ACU());
  return {
    chatId,
    characterId,
    isolationKey: String(getCurrentIsolationKey_ACU() ?? ''),
    reliable: !!chatId && !!characterId,
  };
}

export function isSamePlotRuntimeScope_ACU(before: PlotRuntimeScope_ACU, after: PlotRuntimeScope_ACU): boolean {
  return before.reliable
    && after.reliable
    && before.chatId === after.chatId
    && before.characterId === after.characterId
    && before.isolationKey === after.isolationKey;
}

export function normalizeLorebookNames_ACU(raw: any): string[] {
  const candidates = [raw?.primary, ...(Array.isArray(raw?.additional) ? raw.additional : [])];
  const seen = new Set<string>();
  return candidates.reduce<string[]>((names, candidate) => {
    if (typeof candidate !== 'string') return names;
    const name = candidate;
    if (name.trim() && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
    return names;
  }, []);
}

export function isTransientLorebookNotFoundError_ACU(error: any): boolean {
  return classifyLorebookReadError_ACU(error) === 'lorebook_not_found';
}

export function summarizePlotRuntimeScope_ACU(scope: PlotRuntimeScope_ACU) {
  return {
    chatId: scope.chatId,
    characterId: scope.characterId,
    isolationKey: scope.isolationKey,
    reliable: scope.reliable,
  };
}

function extractSafeErrorMessage_ACU(error: any): string {
  const raw = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!raw) return '';
  return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
}

export function summarizePlotRuntimeError_ACU(error: any) {
  if (isStrictLorebookReadError_ACU(error)) {
    return { category: 'strict_lorebook_read', ...summarizeStrictLorebookReadError_ACU(error) };
  }
  if (isPlotStageError_ACU(error)) {
    return summarizePlotStageError_ACU(error);
  }
  if (isLorebookReadAbortedError_ACU(error)) {
    return { category: 'aborted' };
  }
  if (error && typeof error === 'object') {
    const name = typeof error.name === 'string' ? error.name : '';
    const code = typeof error.code === 'string' || typeof error.code === 'number' ? error.code : undefined;
    const rawMsg = extractSafeErrorMessage_ACU(error);
    const statusMatch = rawMsg.match(/\bHTTP\s+(\d{3})\b/i) || rawMsg.match(/API\s*请求失败[:：]\s*(\d{3})\b/);
    const status = typeof error.status === 'number' && Number.isFinite(error.status)
      ? error.status
      : (typeof error.httpStatus === 'number' && Number.isFinite(error.httpStatus)
          ? error.httpStatus
          : (statusMatch ? Number(statusMatch[1]) : undefined));

    if (name === 'CharacterLorebookScopeChangedError_ACU' || name === 'CharacterWorldbookApiUnavailableError_ACU' || name === 'CharacterWorldbookBindingContractError_ACU') {
      return { category: 'character_binding', name };
    }
    if (name === 'ApiPresetUnresolvedError_ACU' || code === 'API_PRESET_UNRESOLVED') {
      return {
        category: 'preset_unresolved',
        ...(name ? { name } : {}),
        code: code ?? 'API_PRESET_UNRESOLVED',
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
    if (status !== undefined) {
      return {
        category: 'http_error',
        status,
        ...(name ? { name } : {}),
        ...(code !== undefined ? { code } : {}),
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
    if (name === 'TimeoutError') {
      return {
        category: 'timeout',
        name,
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
    if (name === 'AbortError') {
      return { category: 'aborted', name };
    }
    if (code !== undefined) {
      return {
        category: 'coded_error',
        code,
        ...(name ? { name } : {}),
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
    if (name === 'TypeError' || /failed to fetch|fetch failed|network ?error|econnrefused|econnreset|etimedout|socket hang up/i.test(rawMsg)) {
      return {
        category: 'network_error',
        ...(name ? { name } : {}),
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
    if (name && name !== 'Error') {
      return {
        category: 'runtime_error',
        name,
        ...(rawMsg ? { message: rawMsg } : {}),
      };
    }
  }
  let category = 'unknown';
  if (isTransientLorebookNotFoundError_ACU(error)) {
    category = 'lorebook_not_found';
  }

  return {
    category,
  };
}
