/**
 * service/worldbook/shared-worldbook-reader.ts — 脱离 plotSettings 的公共世界书与纪要索引读取器
 *
 * 供正文替换等独立模块按自身世界书来源配置读取参考世界书内容（$1）与纪要索引（$5），
 * 不读取或依赖 `settings_ACU.plotSettings` / `plotWorldbookConfig`。
 */
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { isEntryBlocked_ACU, logDebug_ACU, logWarn_ACU } from '../../shared/utils';
import { getIsolationPrefix_ACU } from './injection-engine';
import {
  buildCombinedWorldbookContentByStrategy_ACU,
  createStrictLorebookReadError_ACU,
  getLorebookEntriesStrict_ACU,
} from './pipeline';
import { unwrapEventOverviewShell_ACU } from '../runtime/plot-runtime/plot-data-format';
import { resolveCharacterLorebookNamesStable_ACU } from '../runtime/plot-runtime/plot-task-engine';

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

let sharedReaderRunSeq_ACU = 0;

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

async function resolveSharedBookNames_ACU(
  source: SharedWorldbookSource_ACU,
  manualSelection?: string[],
): Promise<string[]> {
  if (source === 'manual') {
    return normalizeBookNames_ACU(manualSelection);
  }
  const charBookNames = await resolveCharacterLorebookNamesStable_ACU();
  return normalizeBookNames_ACU(charBookNames);
}

/**
 * 按显式来源配置读取参考世界书内容（$1 占位符）。
 * 全程不引用 `plotSettings`，也不依赖 Agent 接管快照。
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

  const historyLimit = Number.isFinite(options?.contextTurnCount)
    ? Math.max(1, Math.trunc(options.contextTurnCount!))
    : 3;
  const chatArray = getChatArray_ACU().filter((message: any) => !message?._qrf_plot_pending_placeholder);
  const recentMessages = historyLimit > 0 ? chatArray.slice(-historyLimit) : chatArray;
  const baseScanText = `${recentMessages.map((message: any) => message?.mes || '').join('\n')}\n${options?.userMessage || ''}`;

  return await buildCombinedWorldbookContentByStrategy_ACU({
    logPrefix: '[共享世界书读取]',
    bookNames,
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
 * 不传参数时默认读取当前角色卡绑定世界书；不引用 `plotSettings`。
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
      return unwrapEventOverviewShell_ACU(indexEntry.content);
    }
  }
  return null;
}
