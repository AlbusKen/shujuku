/**
 * service/worldbook/shared-worldbook-reader.ts — 脱离 plotSettings 的公共世界书与纪要索引读取器
 *
 * 供正文替换等独立模块按自身世界书来源配置读取参考世界书内容（$1）与纪要索引（$5），
 * 不读取或依赖 `settings_ACU.plotSettings` / `plotWorldbookConfig` / 剧情 `abortController_ACU`。
 */
import { getCurrentCharacterWorldbookBinding_ACU } from '../../data/gateways/character-gateway';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getCurrentCharacterId_ACU } from '../../data/gateways/host-state-gateway';
import { classifyLorebookReadError_ACU } from '../../shared/lorebook-read-error';
import { isEntryBlocked_ACU, logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { currentChatFileIdentifier_ACU, getCurrentIsolationKey_ACU } from '../runtime/state-manager';
import { getIsolationPrefix_ACU } from './injection-engine';
import {
  buildCombinedWorldbookContentByStrategy_ACU,
  createStrictLorebookReadError_ACU,
  getLorebookEntriesStrict_ACU,
} from './pipeline';

export type SharedWorldbookSource_ACU = 'character' | 'manual';

export interface SharedWorldbookConfig_ACU {
  source: SharedWorldbookSource_ACU;
  manualSelection: string[];
}

export interface ReadSharedWorldbookContentOptions_ACU {
  source: SharedWorldbookSource_ACU;
  manualSelection?: string[];
  userMessage: string;
  contextTurnCount?: number;
}

export interface ReadSharedSummaryIndexOptions_ACU {
  source?: SharedWorldbookSource_ACU;
  manualSelection?: string[];
}

const CHARACTER_LOREBOOK_RETRY_DELAY_MS_ACU = 300;
let sharedReaderRunSeq_ACU = 0;

interface SharedReaderScope_ACU {
  chatId: string | null;
  characterId: string | null;
  isolationKey: string;
  reliable: boolean;
}

class SharedCharacterLorebookScopeChangedError_ACU extends Error {
  constructor() {
    super('CharacterLorebookScopeChanged');
    this.name = 'SharedCharacterLorebookScopeChangedError_ACU';
  }
}

function normalizeScopePart_ACU(value: unknown): string | null {
  const normalized = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return normalized && normalized !== 'unknown_chat_init' ? normalized : null;
}

function captureSharedReaderScope_ACU(): SharedReaderScope_ACU {
  const chatId = normalizeScopePart_ACU(currentChatFileIdentifier_ACU);
  const characterId = normalizeScopePart_ACU(getCurrentCharacterId_ACU());
  return {
    chatId,
    characterId,
    isolationKey: String(getCurrentIsolationKey_ACU() ?? ''),
    reliable: !!chatId && !!characterId,
  };
}

function isSameSharedReaderScope_ACU(before: SharedReaderScope_ACU, after: SharedReaderScope_ACU): boolean {
  return before.reliable
    && after.reliable
    && before.chatId === after.chatId
    && before.characterId === after.characterId
    && before.isolationKey === after.isolationKey;
}

function normalizeBookNames_ACU(candidates: unknown): string[] {
  if (!Array.isArray(candidates)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    result.push(candidate);
  }
  return result;
}

function unwrapEventOverviewShellLocal_ACU(content: string): string {
  const raw = String(content ?? '');
  let current = raw;
  const openTagRegex = /^<已发生的事件概览(?:\s[^>]*)?>/i;
  const tagRegex = /<(\/?)\s*已发生的事件概览(?:\s[^>]*)?>/gi;
  for (let pass = 0; pass < 10; pass += 1) {
    const trimmed = current.trim();
    const openMatch = openTagRegex.exec(trimmed);
    if (!openMatch) break;
    let depth = 0;
    let closingStart = -1;
    let closingEnd = -1;
    tagRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(trimmed)) !== null) {
      const isClose = match[1] === '/';
      depth += isClose ? -1 : 1;
      if (depth === 0) {
        closingStart = match.index;
        closingEnd = match.index + match[0].length;
        break;
      }
    }
    if (closingEnd !== trimmed.length || closingStart < openMatch[0].length) break;
    current = trimmed.slice(openMatch[0].length, closingStart).trim();
  }
  return current;
}

export function normalizeSharedWorldbookConfig_ACU(raw: unknown): SharedWorldbookConfig_ACU {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { source: 'character', manualSelection: [] };
  }
  const record = raw as Record<string, unknown>;
  return {
    source: record.source === 'manual' ? 'manual' : 'character',
    manualSelection: normalizeBookNames_ACU(record.manualSelection),
  };
}

/**
 * 解析当前角色卡绑定的世界书名称列表。
 * 直接通过 character-gateway 读取，不依赖 plot-task-engine 或剧情 abortController_ACU。
 */
async function resolveSharedCharacterLorebookNames_ACU(): Promise<string[]> {
  const initialScope = captureSharedReaderScope_ACU();
  const readOnce = async (): Promise<string[]> => {
    const beforeScope = captureSharedReaderScope_ACU();
    if (initialScope.reliable && !isSameSharedReaderScope_ACU(initialScope, beforeScope)) {
      throw new SharedCharacterLorebookScopeChangedError_ACU();
    }
    const binding = await getCurrentCharacterWorldbookBinding_ACU();
    const afterScope = captureSharedReaderScope_ACU();
    if (initialScope.reliable && !isSameSharedReaderScope_ACU(initialScope, afterScope)) {
      throw new SharedCharacterLorebookScopeChangedError_ACU();
    }
    return binding.orderedNames;
  };

  try {
    return await readOnce();
  } catch (error) {
    if (classifyLorebookReadError_ACU(error) !== 'lorebook_not_found' || !initialScope.reliable) {
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, CHARACTER_LOREBOOK_RETRY_DELAY_MS_ACU));
    if (!isSameSharedReaderScope_ACU(initialScope, captureSharedReaderScope_ACU())) {
      throw new SharedCharacterLorebookScopeChangedError_ACU();
    }
    return await readOnce();
  }
}

async function resolveSharedBookNames_ACU(
  source: SharedWorldbookSource_ACU,
  manualSelection?: string[],
): Promise<string[]> {
  if (source === 'manual') {
    return normalizeBookNames_ACU(manualSelection);
  }
  const charBookNames = await resolveSharedCharacterLorebookNames_ACU();
  return normalizeBookNames_ACU(charBookNames);
}

/**
 * 按显式来源配置读取参考世界书内容（$1 占位符）。
 * 全程不引用 `plotSettings`，也不依赖 Agent 接管快照或剧情 `abortController_ACU`。
 */
export async function readSharedWorldbookContent_ACU(
  options: ReadSharedWorldbookContentOptions_ACU,
): Promise<string> {
  const source: SharedWorldbookSource_ACU = options?.source === 'manual' ? 'manual' : 'character';
  const bookNames = await resolveSharedBookNames_ACU(source, options?.manualSelection);
  if (bookNames.length === 0) {
    logDebug_ACU('[共享世界书读取] 没有可用的世界书，返回空内容');
    return '';
  }

  const runId = `shared-wb-content-${Date.now()}-${++sharedReaderRunSeq_ACU}`;
  const strictRead = await getLorebookEntriesStrict_ACU(bookNames, {
    source: 'shared_worldbook_reader',
    validationPolicy: source === 'manual' ? 'validate_list' : 'trusted_direct',
    ...(source === 'manual' ? { notFoundPolicy: 'isolate_stale' as const } : {}),
    runId,
  });
  if (strictRead.status !== 'success') {
    throw createStrictLorebookReadError_ACU(strictRead);
  }
  if (strictRead.staleBookNames.length > 0) {
    logWarn_ACU('[共享世界书读取] 参考世界书读取已忽略不存在的世界书:', strictRead.staleBookNames);
  }

  const historyLimit = Number.isFinite(options?.contextTurnCount)
    ? Math.max(1, Math.trunc(options.contextTurnCount!))
    : 3;
  const chatArray = getChatArray_ACU().filter((message: any) => !message?._qrf_plot_pending_placeholder);
  const recentMessages = historyLimit > 0 ? chatArray.slice(-historyLimit) : chatArray;
  const baseScanText = `${recentMessages.map((message: any) => message?.mes || '').join('\n')}\n${options?.userMessage || ''}`;

  return await buildCombinedWorldbookContentByStrategy_ACU({
    logPrefix: '[共享世界书读取]',
    bookNames,
    entriesByBook: strictRead.entriesByBook,
    formatEntry: (entry: any) => String(entry?.content || '').trim(),
    baseScanText,
    includeConstantEntriesInBaseScan: true,
    entryStateView: 'live',
    includeEntry: (entry: any) => {
      const normalizedComment = String(entry?.normalizedComment || '');
      if (
        normalizedComment.startsWith('TavernDB-ACU-OutlineTable')
        || normalizedComment.startsWith('TavernDB-ACU-CustomExport-纪要索引')
      ) {
        return false;
      }
      const isDbGenerated =
        normalizedComment.startsWith('TavernDB-ACU-')
        || normalizedComment.startsWith('总结条目')
        || normalizedComment.startsWith('小总结条目')
        || normalizedComment.startsWith('重要人物条目');
      if (!isDbGenerated && isEntryBlocked_ACU(entry)) {
        return false;
      }
      return true;
    },
  });
}

/**
 * 从世界书读取“纪要索引”条目内容（$5 优先来源）。
 * 不传参数时默认读取当前角色卡绑定世界书；不引用 `plotSettings` 或剧情 `abortController_ACU`。
 */
export async function readSharedSummaryIndexContent_ACU(
  options?: ReadSharedSummaryIndexOptions_ACU,
): Promise<string | null> {
  const source: SharedWorldbookSource_ACU = options?.source === 'manual' ? 'manual' : 'character';
  const bookNames = await resolveSharedBookNames_ACU(source, options?.manualSelection);
  if (bookNames.length === 0) return null;

  const runId = `shared-wb-${Date.now()}-${++sharedReaderRunSeq_ACU}`;
  const result = await getLorebookEntriesStrict_ACU(bookNames, {
    source: 'shared_worldbook_reader',
    validationPolicy: source === 'manual' ? 'validate_list' : 'trusted_direct',
    ...(source === 'manual' ? { notFoundPolicy: 'isolate_stale' as const } : {}),
    runId,
  });
  if (result.status !== 'success') {
    throw createStrictLorebookReadError_ACU(result);
  }
  if (result.staleBookNames.length > 0) {
    logWarn_ACU('[共享世界书读取] 纪要索引读取已忽略不存在的世界书:', result.staleBookNames);
  }

  const baseComment = 'TavernDB-ACU-CustomExport-纪要索引';
  const targetComment = getIsolationPrefix_ACU() + baseComment;
  for (const bookName of bookNames) {
    const indexEntry = result.entriesByBook[bookName]?.find((entry: any) => {
      const comment = String(entry?.comment || '').trim();
      return comment === targetComment || comment.endsWith(baseComment);
    });
    if (indexEntry?.content) {
      logDebug_ACU('[共享世界书读取] $5 从世界书纪要索引条目获取成功' + (indexEntry.enabled ? '' : '(条目已禁用)'));
      return unwrapEventOverviewShellLocal_ACU(indexEntry.content);
    }
  }
  return null;
}
