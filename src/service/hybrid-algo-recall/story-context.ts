import { stripThinkingAndUiBlocks_ACU } from '../../shared/text-thinking-utils';
import { applyContextTagFilters_ACU } from '../runtime/helpers-context-tags';

interface StoryContextSettings_ACU {
  contextTurnCount?: number;
  contextExtractTags?: string;
  contextExtractRules?: unknown[];
  contextExcludeTags?: string;
  contextExcludeRules?: unknown[];
}

function sanitizeStoryText_ACU(htmlString: string): string {
  if (!htmlString) return '';
  return stripThinkingAndUiBlocks_ACU(String(htmlString))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/** 逻辑召回 $7 与混合算法共用：先按 AI 楼层计数，再过滤标签、清理正文，按时间正序返回。 */
export function extractStoryContext_ACU(
  messages: readonly Record<string, unknown>[],
  settings: StoryContextSettings_ACU,
): string[] {
  const count = settings.contextTurnCount ?? 1;
  const filters = {
    extractTags: (settings.contextExtractTags || '').trim(),
    extractRules: settings.contextExtractRules,
    excludeTags: (settings.contextExcludeTags || '').trim(),
    excludeRules: settings.contextExcludeRules,
  };
  const context: string[] = [];
  for (let i = messages.length - 1; i >= 0 && context.length < count; i--) {
    const msg = messages[i];
    if (!msg || msg.is_user || msg._qrf_from_planning || msg._qrf_plot_pending_placeholder) continue;
    // 酒馆的 is_system 也用于隐藏旧 AI 楼层，沿用 $7 口径；兼容 role/content 历史。
    const role = typeof msg.role === 'string' ? msg.role.trim().toLowerCase() : '';
    if (role === 'user' || role === 'system') continue;
    const text = typeof msg.mes === 'string' ? msg.mes : String(msg.content ?? '');
    context.push(sanitizeStoryText_ACU(applyContextTagFilters_ACU(text, filters)));
  }
  return context.reverse();
}
