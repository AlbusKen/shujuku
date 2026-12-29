import { getCurrentCharacterWorldbookBinding_ACU } from '../../data/gateways/character-gateway';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { isEntryBlocked_ACU, logWarn_ACU } from '../../shared/utils';
import { unwrapEventOverviewShell_ACU } from '../runtime/plot-runtime/plot-data-format';
import { currentChatFileIdentifier_ACU } from '../runtime/state-manager';
import { isDatabaseGeneratedLorebookEntry_ACU } from './worldbook-placeholder-classification';
import {
  buildCombinedWorldbookContentByStrategy_ACU, createStrictLorebookReadError_ACU,
  getLorebookEntriesStrict_ACU,
} from './pipeline';

export interface SharedWorldbookConfig_ACU {
  source: 'character' | 'manual';
  manualSelection: string[];
}

export function normalizeSharedWorldbookConfig_ACU(raw: unknown): SharedWorldbookConfig_ACU {
  const config = raw as Partial<SharedWorldbookConfig_ACU> | null;
  const names = Array.isArray(config?.manualSelection) ? config.manualSelection : [];
  return {
    source: config?.source === 'manual' ? 'manual' : 'character',
    manualSelection: [...new Set(names.filter(name => typeof name === 'string' && name.trim()))],
  };
}

const SUMMARY_INDEX = 'TavernDB-ACU-CustomExport-纪要索引';

/** 同一次占位符展开共用一批严格读取结果，不借用剧情任务的中止信号或接管前视图。 */
export async function readSharedWorldbooks_ACU(options: Partial<SharedWorldbookConfig_ACU> = {}) {
  const chat = getChatArray_ACU();
  const chatId = currentChatFileIdentifier_ACU;
  const assertCurrent = () => {
    if (chat !== getChatArray_ACU() || chatId !== currentChatFileIdentifier_ACU) {
      throw new Error('CharacterLorebookScopeChanged');
    }
  };
  const config = normalizeSharedWorldbookConfig_ACU(options);
  const manual = config.source === 'manual';
  const bookNames = manual ? config.manualSelection : (await getCurrentCharacterWorldbookBinding_ACU()).orderedNames;
  assertCurrent();
  if (!bookNames.length) return null;
  const result = await getLorebookEntriesStrict_ACU(bookNames, {
    source: 'shared_worldbook_reader',
    validationPolicy: manual ? 'validate_list' : 'trusted_direct',
    ...(manual ? { notFoundPolicy: 'isolate_stale' as const } : {}),
    runId: `shared-wb-${Date.now()}`,
  });
  assertCurrent();
  if (result.status !== 'success') throw createStrictLorebookReadError_ACU(result);
  if (result.staleBookNames.length) {
    logWarn_ACU('[共享世界书读取] 已忽略不存在的世界书:', result.staleBookNames);
  }
  return { bookNames, entriesByBook: result.entriesByBook, assertCurrent };
}

type SharedBooks = Awaited<ReturnType<typeof readSharedWorldbooks_ACU>>;

export async function readSharedWorldbookContent_ACU(
  options: Partial<SharedWorldbookConfig_ACU> & { userMessage: string; contextTurnCount?: number },
  snapshot?: SharedBooks,
): Promise<string> {
  const books = snapshot === undefined ? await readSharedWorldbooks_ACU(options) : snapshot;
  if (!books) return '';
  const limit = Number.isFinite(options.contextTurnCount) ? Math.max(1, Math.trunc(options.contextTurnCount!)) : 3;
  // 只取末尾窗口，多留一个位置给正在生成的占位消息。
  const recent = getChatArray_ACU().slice(-limit - 1).filter(message => !message?._qrf_plot_pending_placeholder).slice(-limit);
  const content = await buildCombinedWorldbookContentByStrategy_ACU({
    logPrefix: '[共享世界书读取]',
    bookNames: books.bookNames,
    entriesByBook: books.entriesByBook,
    formatEntry: (entry: any) => String(entry?.content || '').trim(),
    baseScanText: [...recent.map(message => message?.mes || ''), options.userMessage].join('\n'),
    includeConstantEntriesInBaseScan: true,
    entryStateView: 'live',
    includeEntry: (entry: any) => {
      const comment = String(entry?.normalizedComment || '');
      if (comment.startsWith('TavernDB-ACU-OutlineTable') || comment.startsWith(SUMMARY_INDEX)) return false;
      return isDatabaseGeneratedLorebookEntry_ACU({ comment }) || !isEntryBlocked_ACU(entry);
    },
  });
  books.assertCurrent();
  return content;
}

export async function readSharedSummaryIndexContent_ACU(
  options: Partial<SharedWorldbookConfig_ACU> = {}, snapshot?: SharedBooks,
): Promise<string | null> {
  const books = snapshot === undefined ? await readSharedWorldbooks_ACU(options) : snapshot;
  if (!books) return null;
  books.assertCurrent();
  for (const name of books.bookNames) {
    const entry = books.entriesByBook[name]?.find(item => String(item?.comment || '').trim() === SUMMARY_INDEX);
    if (entry?.content) return unwrapEventOverviewShell_ACU(entry.content);
  }
  return null;
}
