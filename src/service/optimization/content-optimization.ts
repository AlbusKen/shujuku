import * as defaultsJson from '../../shared/defaults-json.js';
import { currentJsonTableData_ACU, settings_ACU } from '../runtime/state-manager';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getPersonaDescription_ACU, getCharDescription_ACU } from '../../data/gateways/host-state-gateway';
import { callAIWithPreset_ACU, isApiPresetUnresolvedError_ACU, isRetryableAiRequestError_ACU } from '../ai/api-call';
import { abortWithReason_ACU, runWithAbortSignal_ACU } from '../../shared/abort-signal';
import { abortableDelay } from '../../shared/abortable-delay';
import { applyOptimizations_ACU } from '../../shared/text-optimization';
import { stripThinkingBlocks_ACU } from '../../shared/text-thinking-utils';
import { logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { saveOptimizationBaseToCache_ACU, loadOptimizationBaseFromCache_ACU } from '../../data/storage/optimization-cache-storage';
import { formatOutlineTableForPlot_ACU, formatSummaryIndexForPlot_ACU, getLatestAIMessageContent_ACU, getLatestUserMessageContent_ACU, composeSeedMatchContent_ACU, getPlotFromHistory_ACU, parseCalcTags_ACU, parseIfBlockRecursive_ACU, parseMaxTags_ACU, parseMinTags_ACU, parseRandomTags_ACU, replaceCalcVariables_ACU, replaceMaxVariables_ACU, replaceMinVariables_ACU, replaceRandomVariables_ACU } from '../runtime/helpers-remaining';
import {
  readSharedWorldbooks_ACU,
  readSharedSummaryIndexContent_ACU,
  readSharedWorldbookContent_ACU,
} from '../worldbook/shared-worldbook-reader';
import { replaceDbSqlVariables } from '../runtime/template-vars/sql-query-var';
/**
 * service/optimization/content-optimization.ts — 正文优化服务逻辑
 * 从 src/core/02_storage_and_profile.js:630~1325 迁移而来。
 */
  // buildDefaultContentOptimizationPromptGroup_ACU 已移至 shared/defaults.ts
  // 此处 re-export 保持向后兼容
  export { buildDefaultContentOptimizationPromptGroup_ACU, buildDefaultContentRewritePromptGroup_ACU } from '../../shared/defaults';

  export type ContentReplaceMode_ACU = 'replace' | 'rewrite';

  export interface PerformContentOptimizationOptions_ACU {
    currentLoop?: number;
    userMessage?: string;
    feedback?: string;
    mode?: ContentReplaceMode_ACU;
    apiPreset?: string;
    signal?: AbortSignal;
  }

  interface TagRulePair_ACU {
    start: string;
    end: string;
  }

  interface BoundarySpan_ACU {
    outerStart: number;
    innerStart: number;
    innerEnd: number;
    outerEnd: number;
  }

  const FALLBACK_REWRITE_PROMPT_GROUP_ACU = [
    {
      role: 'user',
      content: '请结合上下文与要求认真重写以下正文，消除不自然、生硬或注水之处，直接输出完整的新正文（不要输出 Markdown 代码围栏或额外解释）：\n<正文内容>\n$CONTENT\n</正文内容>',
      deletable: false,
      mainSlot: 'A',
      isMain: true,
    },
  ];

  function resolveRulePairsFromConfig_ACU(rawRules: unknown, rawTags: unknown): TagRulePair_ACU[] {
    const out: TagRulePair_ACU[] = [];
    const seen = new Set<string>();
    const pushPair = (startRaw: unknown, endRaw: unknown) => {
      const start = String(startRaw ?? '').trim();
      const end = String(endRaw ?? '').trim();
      if (!start || !end) return;
      const key = `${start.toLowerCase()}\0${end.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ start, end });
    };
    if (Array.isArray(rawRules)) {
      for (const item of rawRules) {
        if (item && typeof item === 'object') {
          pushPair((item as any).start ?? (item as any).begin ?? (item as any).open, (item as any).end ?? (item as any).close ?? (item as any).finish);
        }
      }
    }
    // 与 shared/utils.ts 的 normalizeExcludeRules_ACU 语义对齐：仅在结构化规则为空时回退解析 legacy 标签列表，避免重复生成同标签规则
    if (out.length === 0 && typeof rawTags === 'string' && rawTags.trim()) {
      for (const rawTag of rawTags.split(/[,\uFF0C]/)) {
        const tag = rawTag.trim().replace(/^<|>$/g, '');
        if (tag) pushPair(`<${tag}`, `</${tag}>`);
      }
    }
    return out;
  }

  function findAllBoundarySpans_ACU(source: string, rule: TagRulePair_ACU): BoundarySpan_ACU[] {
    if (!source || !rule.start || !rule.end) return [];
    const lowerSource = source.toLowerCase();
    const lowerStart = rule.start.toLowerCase();
    const lowerEnd = rule.end.toLowerCase();
    const isSemiOpenTag = rule.start.startsWith('<') && !rule.start.endsWith('>');
    const spans: BoundarySpan_ACU[] = [];
    let cursor = 0;

    while (cursor < source.length) {
      const outerStart = lowerSource.indexOf(lowerStart, cursor);
      if (outerStart === -1) break;

      let innerStart = outerStart + rule.start.length;
      if (isSemiOpenTag) {
        const nextChar = source[innerStart];
        if (nextChar === '>') {
          innerStart += 1;
        } else if (nextChar && /\s/.test(nextChar)) {
          const gtIdx = source.indexOf('>', innerStart);
          if (gtIdx === -1) break;
          innerStart = gtIdx + 1;
        } else {
          // 避免 '<content' 误命中 '<contentious>'
          cursor = outerStart + 1;
          continue;
        }
      }

      const innerEnd = lowerSource.indexOf(lowerEnd, innerStart);
      if (innerEnd === -1) break;

      const outerEnd = innerEnd + rule.end.length;
      spans.push({ outerStart, innerStart, innerEnd, outerEnd });
      cursor = outerEnd;
    }

    return spans;
  }

  function findLastInnerBoundaryRange_ACU(source: string, rule: TagRulePair_ACU): BoundarySpan_ACU | null {
    const spans = findAllBoundarySpans_ACU(source, rule);
    return spans.length > 0 ? spans[spans.length - 1] : null;
  }

  function removeMatchedBoundariesLocal_ACU(source: string, rule: TagRulePair_ACU): string {
    if (!source || !rule.start || !rule.end) return source;
    const spans = findAllBoundarySpans_ACU(source, rule);
    if (spans.length === 0) return source;
    let cursor = 0;
    let output = '';
    for (const span of spans) {
      output += source.slice(cursor, span.outerStart);
      cursor = span.outerEnd;
    }
    output += source.slice(cursor);
    return output;
  }

  function mergeDisjointSpans_ACU(spans: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
    if (spans.length <= 1) return spans.slice();
    const sorted = spans.slice().sort((a, b) => a.start - b.start || a.end - b.end);
    const merged: Array<{ start: number; end: number }> = [{ ...sorted[0] }];
    for (let i = 1; i < sorted.length; i += 1) {
      const current = sorted[i];
      const last = merged[merged.length - 1];
      if (current.start <= last.end) {
        if (current.end > last.end) last.end = current.end;
      } else {
        merged.push({ ...current });
      }
    }
    return merged;
  }

  /**
   * 为全文重写模式解析待发送给模型的正文片段，并定位写回原稿时的精确替换区间（保护外围标签/状态栏与排除块）。
   * 若存在多个不连续提取区间，或目标区间内部嵌有无法单区间无损保留的排除块，则返回 unsafeWritebackError 阻断破坏性覆盖。
   */
  export function resolveRewriteSourceSegment_ACU(
    fullContent: string,
    config: Record<string, any> = {},
  ): {
    promptContent: string;
    replaceRange: { start: number; end: number } | null;
    extractRules: TagRulePair_ACU[];
    excludeRules: TagRulePair_ACU[];
    hasExtractRange: boolean;
    unsafeWritebackError?: string;
  } {
    const text = String(fullContent ?? '');
    const extractRules = resolveRulePairsFromConfig_ACU(config.extractRules, config.extractTags);
    const excludeRules = resolveRulePairsFromConfig_ACU(config.excludeRules, config.excludeTags);

    let regionStart = 0;
    let regionEnd = text.length;
    let hasExtractRange = false;

    if (extractRules.length > 0) {
      const seenRanges = new Set<string>();
      const matchedRanges: BoundarySpan_ACU[] = [];
      for (const rule of extractRules) {
        const range = findLastInnerBoundaryRange_ACU(text, rule);
        if (!range) continue;
        const rangeKey = `${range.outerStart}:${range.innerStart}:${range.innerEnd}:${range.outerEnd}`;
        if (seenRanges.has(rangeKey)) continue;
        seenRanges.add(rangeKey);
        matchedRanges.push(range);
      }

      if (matchedRanges.length >= 2) {
        const joined = matchedRanges
          .map(range => text.slice(range.outerStart, range.outerEnd))
          .join('\n\n');
        return {
          promptContent: joined,
          replaceRange: null,
          extractRules,
          excludeRules,
          hasExtractRange: false,
          unsafeWritebackError: '全文重写模式命中了多个提取标签区间，无法安全单区间回填（继续执行会覆盖外围内容或状态栏）。请仅保留单个正文提取规则，或切换为局部词句替换模式。',
        };
      }

      if (matchedRanges.length === 1) {
        regionStart = matchedRanges[0].innerStart;
        regionEnd = matchedRanges[0].innerEnd;
        hasExtractRange = true;
      }
    }

    const regionText = text.slice(regionStart, regionEnd);
    const rawExcludeSpans: Array<{ start: number; end: number }> = [];
    for (const rule of excludeRules) {
      for (const span of findAllBoundarySpans_ACU(regionText, rule)) {
        rawExcludeSpans.push({ start: span.outerStart, end: span.outerEnd });
      }
    }
    const excludeSpans = mergeDisjointSpans_ACU(rawExcludeSpans);

    if (excludeSpans.length === 0) {
      const trimmed = regionText.replace(/\n{3,}/g, '\n\n').trim();
      return {
        promptContent: trimmed || text,
        replaceRange: hasExtractRange ? { start: regionStart, end: regionEnd } : null,
        extractRules,
        excludeRules,
        hasExtractRange,
      };
    }

    // 尝试将仅位于目标区间首尾边缘的排除块剥离到 replaceRange 外部，确保单区间回填无损保留所有排除块。
    let leftCursor = 0;
    let firstRemainingIdx = 0;
    while (firstRemainingIdx < excludeSpans.length) {
      const span = excludeSpans[firstRemainingIdx];
      if (!regionText.slice(leftCursor, span.start).trim()) {
        leftCursor = span.end;
        firstRemainingIdx += 1;
      } else {
        break;
      }
    }

    let rightCursor = regionText.length;
    let lastRemainingIdx = excludeSpans.length - 1;
    while (lastRemainingIdx >= firstRemainingIdx) {
      const span = excludeSpans[lastRemainingIdx];
      if (!regionText.slice(span.end, rightCursor).trim()) {
        rightCursor = span.start;
        lastRemainingIdx -= 1;
      } else {
        break;
      }
    }

    if (firstRemainingIdx <= lastRemainingIdx) {
      // 目标正文内部嵌有排除块：前后均有非空白正文，单区间回填必然覆盖内部排除块，必须阻断。
      let preview = regionText;
      for (const rule of excludeRules) {
        preview = removeMatchedBoundariesLocal_ACU(preview, rule);
      }
      return {
        promptContent: preview.replace(/\n{3,}/g, '\n\n').trim() || text,
        replaceRange: null,
        extractRules,
        excludeRules,
        hasExtractRange,
        unsafeWritebackError: '全文重写目标区间内部包含被排除规则匹配的内容，无法安全回填（继续执行会丢失排除块内容）。请调整提取/排除规则，或切换为局部词句替换模式。',
      };
    }

    // 保留边缘排除块与核心正文之间的原始空白分隔（如换行符），仅替换核心正文精确区间。
    let safeStart = leftCursor;
    while (safeStart < rightCursor && /\s/.test(regionText[safeStart])) {
      safeStart += 1;
    }
    let safeEnd = rightCursor;
    while (safeEnd > safeStart && /\s/.test(regionText[safeEnd - 1])) {
      safeEnd -= 1;
    }

    if (safeStart >= safeEnd) {
      return {
        promptContent: '',
        replaceRange: null,
        extractRules,
        excludeRules,
        hasExtractRange,
        unsafeWritebackError: '排除规则已覆盖目标区间全部内容，没有可重写的正文。',
      };
    }

    const coreBody = regionText.slice(safeStart, safeEnd);
    return {
      promptContent: coreBody.replace(/\n{3,}/g, '\n\n').trim(),
      replaceRange: { start: regionStart + safeStart, end: regionStart + safeEnd },
      extractRules,
      excludeRules,
      hasExtractRange,
    };
  }

  /**
   * 清洗全文重写模式下 AI 返回的新正文（复用 stripThinkingBlocks_ACU 剥离思考块，再清理 pre/prex、排除块、代码围栏与外层重复提取标签）。
   */
  export function cleanRewriteResponse_ACU(
    rawResponse: string,
    options: { extractRules?: TagRulePair_ACU[]; excludeRules?: TagRulePair_ACU[]; stripExtractWrapper?: boolean } = {},
  ): string {
    let text = String(rawResponse ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) return '';

    // 1. 复用主线思考块剥离器处理 <think>/<thinking>/<thought>（含带属性、嵌套、未闭合思考块）
    text = stripThinkingBlocks_ACU(text);
    if (!text) return '';

    // 2. 剥离全文重写提示词常用的 <pre>/<prex> 审稿分析块（含带属性及双开标签容错）
    text = text
      .replace(/<(pre|prex)(?:\s[^>]*)?>[\s\S]*?<\/\s*\1\s*>/gi, '')
      .replace(/^\s*<(pre|prex)(?:\s[^>]*)?>[\s\S]*?<\1(?:\s[^>]*)?>\s*/i, '');

    // 3. 应用用户配置的排除规则
    for (const rule of options.excludeRules || []) {
      text = removeMatchedBoundariesLocal_ACU(text, rule);
    }

    text = text.trim();

    // 4. 剥离包裹全文的 Markdown 代码围栏
    const fencedMatch = text.match(/^```(?:markdown|md|text|txt)?\s*\n([\s\S]*?)\n?```$/i);
    if (fencedMatch) {
      text = fencedMatch[1].trim();
    }

    // 5. 若回填进原稿内部提取区间（stripExtractWrapper=true），且模型输出自带同款提取标签外壳，则剥除避免双层嵌套
    if (options.stripExtractWrapper && Array.isArray(options.extractRules)) {
      for (const rule of options.extractRules) {
        const range = findLastInnerBoundaryRange_ACU(text, rule);
        if (range) {
          text = text.slice(range.innerStart, range.innerEnd).trim();
          break;
        }
      }
    }

    return text.trim();
  }

  function looksLikeReplaceJsonOutput_ACU(text: string): boolean {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) return false;
    if (/"optimizations"\s*:\s*\[/i.test(trimmed)) return true;
    if (/"type"\s*:\s*"replace"/i.test(trimmed) && /"optimized"\s*:/i.test(trimmed)) return true;
    return false;
  }

  function selectPromptGroupForMode_ACU(config: Record<string, any>, mode: ContentReplaceMode_ACU): any[] {
    const defaultReplaceGroup = 'DEFAULT_CONTENT_OPTIMIZATION_PROMPT_GROUP_ACU' in defaultsJson
      ? (defaultsJson as any).DEFAULT_CONTENT_OPTIMIZATION_PROMPT_GROUP_ACU
      : [];
    const rawRewriteGroup = 'DEFAULT_CONTENT_REWRITE_PROMPT_GROUP_ACU' in defaultsJson
      ? (defaultsJson as any).DEFAULT_CONTENT_REWRITE_PROMPT_GROUP_ACU
      : null;
    const defaultRewriteGroup = Array.isArray(rawRewriteGroup) && rawRewriteGroup.length > 0
      ? rawRewriteGroup
      : FALLBACK_REWRITE_PROMPT_GROUP_ACU;

    if (mode === 'rewrite') {
      const configuredRewrite = Array.isArray(config.rewritePromptGroup) && config.rewritePromptGroup.length > 0
        ? config.rewritePromptGroup
        : null;
      return configuredRewrite || defaultRewriteGroup;
    }

    const configuredReplace = Array.isArray(config.promptGroup) && config.promptGroup.length > 0
      ? config.promptGroup
      : null;
    return configuredReplace || defaultReplaceGroup;
  }

  function createFeedbackSentinel_ACU(
    messages: any[],
    promptContent: string,
    placeholders: Record<string, string>,
    feedback: string,
  ): string {
    const corpus = [
      promptContent,
      feedback,
      ...Object.values(placeholders),
      ...messages.map(item => (typeof item?.content === 'string' ? item.content : '')),
    ].join('\0');
    let nonce = 0;
    let sentinel = '__ACU_FEEDBACK_PLACEHOLDER_SLOT_0__';
    while (corpus.includes(sentinel)) {
      nonce += 1;
      sentinel = `__ACU_FEEDBACK_PLACEHOLDER_SLOT_${nonce}_${Date.now()}__`;
    }
    return sentinel;
  }

  function injectFeedbackIntoMessages_ACU(
    messages: any[],
    feedback: string,
    contentTargetIndices: number[],
    feedbackSentinel: string,
    templateHadFeedbackPlaceholder: boolean,
  ): void {
    const trimmedFeedback = String(feedback ?? '').trim();
    let replacedSentinel = false;
    if (templateHadFeedbackPlaceholder && feedbackSentinel) {
      for (const item of messages) {
        if (item && typeof item.content === 'string' && item.content.includes(feedbackSentinel)) {
          replacedSentinel = true;
          item.content = item.content.split(feedbackSentinel).join(trimmedFeedback);
        }
      }
    }
    if (!trimmedFeedback || replacedSentinel || templateHadFeedbackPlaceholder || messages.length === 0) return;

    let targetIdx = contentTargetIndices.length > 0 ? contentTargetIndices[contentTargetIndices.length - 1] : -1;
    if (targetIdx < 0) {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (String(messages[i]?.role || '').toLowerCase() === 'user') {
          targetIdx = i;
          break;
        }
      }
    }
    if (targetIdx < 0) targetIdx = messages.length - 1;

    const currentText = typeof messages[targetIdx].content === 'string' ? messages[targetIdx].content : '';
    messages[targetIdx].content = `${currentText}\n\n【本轮附加要求（最高优先级，请严格遵守）】\n${trimmedFeedback}`;
  }

  // --- [正文优化] 核心函数 ---
  
  /**
   * 获取正文优化使用的占位符内容
   * @param {string} userMessage - 用户消息（用于$8占位符）
   * @returns {Promise<object>} 占位符内容映射
   */
  export async function getOptimizationPlaceholders_ACU(userMessage = '') {
    const placeholders = {
      $1: '',   // 世界书内容
      $5: '',   // 纪要表/总体大纲表内容
      $6: '',   // 上一轮剧情规划数据
      $7: '',   // 前文上下文
      $8: userMessage,  // 本轮用户输入
      $U: '',   // 用户设定描述
      $C: ''    // 角色描述
    };
    const books = readSharedWorldbooks_ACU(settings_ACU.contentOptimizationSettings?.worldbookConfig);

    try {
      // $1: 世界书内容（按正文替换独立 worldbookConfig 读取，不依赖 plotSettings）
      placeholders.$1 = await readSharedWorldbookContent_ACU({ userMessage }, await books);
      // [新增] 对世界书内容进行随机数处理
      placeholders.$1 = parseRandomTags_ACU(placeholders.$1);
      placeholders.$1 = replaceRandomVariables_ACU(placeholders.$1);
      // [P4] {[db...]}/{[sql...]} 值替换（SQLite 模式下）
      placeholders.$1 = replaceDbSqlVariables(placeholders.$1);
      logDebug_ACU('[正文优化] $1 世界书内容:', placeholders.$1 ? `长度=${placeholders.$1.length}` : '(空)');
    } catch (e) {
      logWarn_ACU('[正文优化] 获取世界书内容失败:', e);
    }

    try {
      // $5: 纪要索引内容。优先按正文替换独立 worldbookConfig 读取世界书“纪要索引”条目；读取不到时回退本地纪要表/总体大纲。
      const summaryIndexWorldbookContent = await readSharedSummaryIndexContent_ACU({}, await books);
      if (typeof summaryIndexWorldbookContent === 'string' && summaryIndexWorldbookContent.trim()) {
        placeholders.$5 = summaryIndexWorldbookContent;
        logDebug_ACU('[正文优化] $5 使用世界书纪要索引条目内容:', placeholders.$5 ? `长度=${placeholders.$5.length}` : '(空)');
      } else if (currentJsonTableData_ACU && typeof currentJsonTableData_ACU === 'object') {
        const summaryIndexResult = formatSummaryIndexForPlot_ACU(currentJsonTableData_ACU);
        if (summaryIndexResult.success) {
          placeholders.$5 = summaryIndexResult.content;
        } else {
          placeholders.$5 = formatOutlineTableForPlot_ACU(currentJsonTableData_ACU);
        }
        logDebug_ACU('[正文优化] $5 未找到世界书纪要索引条目，使用本地表格内容:', placeholders.$5 ? `长度=${placeholders.$5.length}` : '(空)');
      }
    } catch (e) {
      logWarn_ACU('[正文优化] 获取纪要表内容失败:', e);
    }

    try {
      // $6: 上一轮剧情规划数据
      placeholders.$6 = getPlotFromHistory_ACU() || '';
      logDebug_ACU('[正文优化] $6 上轮规划数据:', placeholders.$6 ? `长度=${placeholders.$6.length}` : '(空)');
    } catch (e) {
      logWarn_ACU('[正文优化] 获取上轮规划数据失败:', e);
    }

    try {
      // $7: 前文上下文（仅AI输出）
      const chat = getChatArray_ACU();
      const contextMessages = chat
        .filter(msg => !msg.is_user)
        .slice(-10) // 最近10条AI消息
        .map(msg => `assistant："${msg.mes || ''}"`)
        .join('\n');
      placeholders.$7 = contextMessages ? `以下是前文的故事发展（AI输出）：\n${contextMessages}` : '';
      logDebug_ACU('[正文优化] $7 前文上下文:', placeholders.$7 ? `长度=${placeholders.$7.length}` : '(空)');
    } catch (e) {
      logWarn_ACU('[正文优化] 获取前文上下文失败:', e);
    }

    try {
      // $U: 用户设定描述 (persona_description)
      placeholders.$U = getPersonaDescription_ACU() || '';
      logDebug_ACU('[正文优化] $U 用户设定:', placeholders.$U ? '成功' : '(空)');
    } catch (e) {
      logWarn_ACU('[正文优化] 获取用户设定失败:', e);
    }

    try {
      // $C: 角色描述 (char_description)
      placeholders.$C = getCharDescription_ACU() || '';
      logDebug_ACU('[正文优化] $C 角色描述:', placeholders.$C ? '成功' : '(空)');
    } catch (e) {
      logWarn_ACU('[正文优化] 获取角色描述失败:', e);
    }

    return placeholders;
  }

  /**
   * 执行正文优化
   * @param {string} content - 需要优化的正文内容
   * @param {object} options - 优化选项
   * @param {number} options.currentLoop - 当前循环次数
   * @param {string} options.userMessage - 用户消息（用于占位符）
   * @returns {Promise<object>} 优化结果 { success, optimizations, summary, optimizedContent }
   */
   export async function performContentOptimization_ACU(content: any, options: PerformContentOptimizationOptions_ACU = {}) {
     const config = settings_ACU.contentOptimizationSettings || {};
     const maxLength = config.maxOptimizations || 10;
     const currentLoop = options.currentLoop || 1;
     const totalLoops = config.loopCount || 1;
     const maxRetries = config.retryCount || 3;
     const mode: ContentReplaceMode_ACU = options.mode === 'rewrite' || (options.mode !== 'replace' && config.rewriteMode === 'rewrite')
       ? 'rewrite'
       : 'replace';
     const feedback = typeof options.feedback === 'string' ? options.feedback.trim() : '';
     const sourceContent = String(content ?? '');
     const rewriteSegment = mode === 'rewrite'
       ? resolveRewriteSourceSegment_ACU(sourceContent, config)
       : null;
     if (mode === 'rewrite' && rewriteSegment?.unsafeWritebackError) {
       logWarn_ACU('[正文优化] 全文重写提取/排除规则存在回写丢内容风险，已阻断执行:', rewriteSegment.unsafeWritebackError);
       return {
         success: false,
         mode: 'rewrite' as const,
         error: rewriteSegment.unsafeWritebackError,
       };
     }
     const promptContent = rewriteSegment ? rewriteSegment.promptContent : sourceContent;

     _beginContentOptimizationRun_ACU();
     try {
       logDebug_ACU(`[正文优化] 开始执行正文${mode === 'rewrite' ? '重写' : '优化'}，循环 ${currentLoop}/${totalLoops}，原始内容长度:`, sourceContent.length);

       // 1. 获取占位符内容
       const placeholders = await getOptimizationPlaceholders_ACU(options.userMessage || '');

       // 2. 构建提示词消息
       const promptGroup = selectPromptGroupForMode_ACU(config, mode);

       // 替换占位符并转换role为小写（某些API如豆包只接受小写role）
       const messages = JSON.parse(JSON.stringify(promptGroup));
       const contentTargetIndices: number[] = [];
       let templateHadFeedbackPlaceholder = false;
       const feedbackSentinel = createFeedbackSentinel_ACU(messages, promptContent, placeholders, feedback);

       messages.forEach((item: any, idx: number) => {
         if (item.content && typeof item.content === 'string') {
           if (item.content.includes('$CONTENT')) {
             contentTargetIndices.push(idx);
           }
           // 先将模板原始 $FEEDBACK 占位位置替换为安全哨兵，避免后续注入的 $CONTENT 中若含字面量 "$FEEDBACK" 被误替换
           if (item.content.includes('$FEEDBACK')) {
             templateHadFeedbackPlaceholder = true;
             item.content = item.content.replace(/\$FEEDBACK/g, () => feedbackSentinel);
           }
           // 单次遍历同时替换 $CONTENT 与 $1/$5/$6/$7/$8/$U/$C：
           // 1) 空字符串值（如无剧情推进时的 $6 = ''）必须替换为空串，避免字面量 "$6" 泄漏给模型；
           // 2) 长键优先且单次扫描，避免 $C 误匹配 $CONTENT 或把正文中含有的 $$100 / $6 当作模板占位符二次替换。
           const placeholderKeys = Object.keys(placeholders)
             .filter(key => typeof (placeholders as Record<string, unknown>)[key] === 'string');
           const tokenPattern = new RegExp(
             ['$CONTENT', ...placeholderKeys]
               .sort((a, b) => b.length - a.length)
               .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
               .join('|'),
             'g',
           );
           item.content = item.content.replace(tokenPattern, (matched: string) => {
             if (matched === '$CONTENT') return promptContent;
             return (placeholders as Record<string, string>)[matched] ?? '';
           });

           // [新增] 条件模板支持：随机数、计算变量、条件判断
           // 1. 解析随机数标签
           item.content = parseRandomTags_ACU(item.content);
           // 2. 替换随机数变量引用
           item.content = replaceRandomVariables_ACU(item.content);
           // 3. 解析计算变量标签
           const contextForCalc = { allTablesJson: currentJsonTableData_ACU };
           item.content = parseCalcTags_ACU(item.content, contextForCalc);
           // 4. 解析最大值变量标签
           item.content = parseMaxTags_ACU(item.content, contextForCalc);
           // 5. 解析最小值变量标签
           item.content = parseMinTags_ACU(item.content, contextForCalc);
           // 6. 替换计算变量引用
           item.content = replaceCalcVariables_ACU(item.content);
           // 7. 替换最大值变量引用
           item.content = replaceMaxVariables_ACU(item.content);
           // 8. 替换最小值变量引用
           item.content = replaceMinVariables_ACU(item.content);
           // [P4] {[db...]}/{[sql...]} 值替换（SQLite 模式下，在 <if> 之前执行）
           item.content = replaceDbSqlVariables(item.content);
           // 9. 解析条件模板
           const latestAiContentForConditional = composeSeedMatchContent_ACU(
             getLatestUserMessageContent_ACU(),
             getLatestAIMessageContent_ACU(),
           );
           const latestPlotContentForConditional = getPlotFromHistory_ACU();
           const contextForIf = {
             seedContent: latestAiContentForConditional,
             allTablesJson: currentJsonTableData_ACU,
             plotContent: latestPlotContentForConditional
           };
           item.content = parseIfBlockRecursive_ACU(item.content, contextForIf, 0);
         }
         // 转换role为小写
         if (item.role && typeof item.role === 'string') {
           item.role = item.role.toLowerCase();
         }
       });

       // 注入本轮附加要求（在模板解析后执行，防止用户自由文本误触发模板语法，且不误替换正文内字面量 $FEEDBACK）
       injectFeedbackIntoMessages_ACU(messages, feedback, contentTargetIndices, feedbackSentinel, templateHadFeedbackPlaceholder);

       // 3. 调用AI API（带自动重试与取消信号）
       const apiPreset = typeof options.apiPreset === 'string' ? options.apiPreset : (config.apiPreset || '');
       logDebug_ACU(`[正文优化] 使用API预设: ${apiPreset || '当前配置'}`);

       const optimizationAbortController = new AbortController();
       const outerSignal: AbortSignal | undefined = options?.signal;
       const forwardOuterAbort = () => {
         abortWithReason_ACU(optimizationAbortController, outerSignal?.reason ?? createOptimizationAbortError_ACU());
       };
       if (outerSignal?.aborted) {
         forwardOuterAbort();
       } else if (outerSignal) {
         outerSignal.addEventListener('abort', forwardOuterAbort, { once: true }); // arch-ok
       }
       activeOptimizationAbortControllers_ACU.add(optimizationAbortController);

       let lastError: any = null;
       let responseContent: string | null = null;
       let attemptsUsed = 0;

       try {
         for (let attempt = 1; attempt <= maxRetries; attempt++) {
           ensureOptimizationNotCancelled_ACU();
           if (optimizationAbortController.signal.aborted) {
             throw createOptimizationAbortError_ACU();
           }
           attemptsUsed = attempt;
           try {
             logDebug_ACU(`[正文优化] 调用AI API... (尝试 ${attempt}/${maxRetries})`);
             responseContent = await runWithAbortSignal_ACU(
               optimizationAbortController.signal,
               () => callAIWithPreset_ACU(messages, apiPreset, undefined, optimizationAbortController.signal),
             );
             ensureOptimizationNotCancelled_ACU();

             if (responseContent) {
               // API调用成功，跳出重试循环
               break;
             }

             // 空响应视为可重试失败
             lastError = new Error('AI API 返回空响应');
             logDebug_ACU(`[正文优化] API返回空响应，尝试 ${attempt}/${maxRetries}`);
             if (attempt < maxRetries) {
               const delayMs = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
               logDebug_ACU(`[正文优化] 等待 ${delayMs}ms 后重试...`);
               await abortableDelay(delayMs, optimizationAbortController.signal);
             }
           } catch (error: any) {
             lastError = error;
             if (contentOptimizationAbortRequested_ACU || optimizationAbortController.signal.aborted || error?.name === 'AbortError') {
               const abortError = error?.name === 'AbortError' ? error : createOptimizationAbortError_ACU();
               return {
                 success: false,
                 mode,
                 cancelled: true,
                 error: abortError.message,
                 lastError: abortError,
               };
             }
             const retryable = !isApiPresetUnresolvedError_ACU(error) && isRetryableAiRequestError_ACU(error);
             logError_ACU(`[正文优化] API调用失败 (尝试 ${attempt}/${maxRetries}${retryable ? '' : '，不可重试'}):`, error);

             if (!retryable || attempt >= maxRetries) {
               break;
             }

             // 等待一段时间后重试（指数退避：1秒、2秒、4秒...）
             const delayMs = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
             logDebug_ACU(`[正文优化] 等待 ${delayMs}ms 后重试...`);
             await abortableDelay(delayMs, optimizationAbortController.signal);
           }
         }

         // 检查是否所有重试都失败
         if (!responseContent) {
           logError_ACU(`[正文优化] API调用最终失败（已尝试 ${attemptsUsed}/${maxRetries} 次）:`, lastError || '未返回有效响应');
           return {
             success: false,
             mode,
             error: lastError ? lastError.message : 'API调用失败，已达到最大重试次数',
             lastError,
             retryExhausted: true,
           };
         }

         let parseRetryResponseContent = responseContent;
         let parseLastError: any = null;

         for (let parseAttempt = 1; parseAttempt <= maxRetries; parseAttempt++) {
           ensureOptimizationNotCancelled_ACU();
           if (optimizationAbortController.signal.aborted) {
             throw createOptimizationAbortError_ACU();
           }

           if (mode === 'rewrite') {
             let rewriteError: any = null;
             try {
               const cleanedBody = cleanRewriteResponse_ACU(parseRetryResponseContent, {
                 extractRules: rewriteSegment?.extractRules,
                 excludeRules: rewriteSegment?.excludeRules,
                 stripExtractWrapper: Boolean(rewriteSegment?.hasExtractRange),
               });
               if (!cleanedBody || cleanedBody === '...') {
                 throw new Error('全文重写返回的正文内容为空');
               }
               if (looksLikeReplaceJsonOutput_ACU(cleanedBody)) {
                 throw new Error('全文重写模式收到了局部替换 JSON 格式输出，请检查全文重写提示词配置');
               }
               const optimizedContent = rewriteSegment?.replaceRange
                 ? sourceContent.slice(0, rewriteSegment.replaceRange.start)
                   + cleanedBody
                   + sourceContent.slice(rewriteSegment.replaceRange.end)
                 : cleanedBody;

               return {
                 success: true,
                 mode: 'rewrite' as const,
                 optimizations: [{
                   type: 'rewrite',
                   original: promptContent,
                   plan: feedback ? `按附加要求全文重写：${feedback}` : '全文重写',
                   optimized: cleanedBody,
                 }],
                 summary: feedback ? '已按附加要求完成全文重写' : '已完成全文重写',
                 optimizedContent,
               };
             } catch (err: any) {
               rewriteError = err;
               parseLastError = err;
               logError_ACU(`[正文优化] 全文重写解析失败 (尝试 ${parseAttempt}/${maxRetries}):`, err);
               if (parseAttempt >= maxRetries) {
                 break;
               }
             }
             if (rewriteError) {
               const delayMs = Math.min(1000 * Math.pow(2, parseAttempt - 1), 10000);
               logDebug_ACU(`[正文优化] 等待 ${delayMs}ms 后重新请求全文重写结果...`);
               await abortableDelay(delayMs, optimizationAbortController.signal);
               ensureOptimizationNotCancelled_ACU();
               try {
                 parseRetryResponseContent = await runWithAbortSignal_ACU(
                   optimizationAbortController.signal,
                   () => callAIWithPreset_ACU(messages, apiPreset, undefined, optimizationAbortController.signal),
                 ) as string;
                 ensureOptimizationNotCancelled_ACU();
                 if (!parseRetryResponseContent) throw new Error('重试请求未返回有效内容');
               } catch (retryError: any) {
                 parseLastError = retryError;
                 if (contentOptimizationAbortRequested_ACU || optimizationAbortController.signal.aborted || retryError?.name === 'AbortError') {
                   const abortError = retryError?.name === 'AbortError' ? retryError : createOptimizationAbortError_ACU();
                   return {
                     success: false,
                     mode,
                     cancelled: true,
                     error: abortError.message,
                     lastError: abortError,
                   };
                 }
                 if (isApiPresetUnresolvedError_ACU(retryError) || !isRetryableAiRequestError_ACU(retryError) || parseAttempt >= maxRetries - 1) {
                   break;
                 }
               }
               continue;
             }
           }

           // 4. 解析优化结果（replace 局部替换模式，独立 try/catch，避免与正文应用混为一谈）
           let parsed: any;
           try {
             parsed = parseOptimizationResponse_ACU(parseRetryResponseContent, maxLength);
             if (!parsed.success) {
               throw new Error(parsed.error || '解析失败');
             }
           } catch (parseError: any) {
             parseLastError = parseError;
             logError_ACU(`[正文优化] 解析响应失败 (尝试 ${parseAttempt}/${maxRetries}):`, parseError);

             if (parseAttempt >= maxRetries) {
               break;
             }

             const delayMs = Math.min(1000 * Math.pow(2, parseAttempt - 1), 10000);
             logDebug_ACU(`[正文优化] 等待 ${delayMs}ms 后重新请求优化结果...`);
             await abortableDelay(delayMs, optimizationAbortController.signal);
             ensureOptimizationNotCancelled_ACU();

             try {
               logDebug_ACU(`[正文优化] 重新调用AI API以获取更干净的优化结果... (尝试 ${parseAttempt + 1}/${maxRetries})`);
               parseRetryResponseContent = await runWithAbortSignal_ACU(
                 optimizationAbortController.signal,
                 () => callAIWithPreset_ACU(messages, apiPreset, undefined, optimizationAbortController.signal),
               ) as string;
               ensureOptimizationNotCancelled_ACU();
               if (!parseRetryResponseContent) {
                 throw new Error('重试请求未返回有效内容');
               }
             } catch (retryError: any) {
               parseLastError = retryError;
               if (contentOptimizationAbortRequested_ACU || optimizationAbortController.signal.aborted || retryError?.name === 'AbortError') {
                 const abortError = retryError?.name === 'AbortError' ? retryError : createOptimizationAbortError_ACU();
                 return {
                   success: false,
                   mode,
                   cancelled: true,
                   error: abortError.message,
                   lastError: abortError,
                 };
               }
               logError_ACU(`[正文优化] 重新调用 AI API 失败 (尝试 ${parseAttempt + 1}/${maxRetries}):`, retryError);
               if (isApiPresetUnresolvedError_ACU(retryError) || !isRetryableAiRequestError_ACU(retryError) || parseAttempt >= maxRetries - 1) {
                 break;
               }
             }
             continue;
           }

           // 5. 应用优化到正文（独立 try/catch，不误报为解析失败）
           try {
             const optimizedContent = applyOptimizations_ACU(sourceContent, parsed.optimizations);

             logDebug_ACU(`[正文优化] 循环 ${currentLoop}/${totalLoops} 完成，共 ${parsed.optimizations.length} 个优化项`);

             return {
               success: true,
               mode: 'replace' as const,
               optimizations: parsed.optimizations,
               summary: parsed.summary,
               optimizedContent: optimizedContent,
             };
           } catch (applyError: any) {
             parseLastError = applyError;
             logError_ACU('[正文优化] 应用优化项到正文失败:', applyError);
             return {
               success: false,
               mode,
               error: applyError?.message || '应用优化项到正文失败',
               lastError: applyError,
             };
           }
         }

         return {
           success: false,
           mode,
           error: parseLastError?.message || '解析失败',
           lastError: parseLastError,
         };
       } catch (error: any) {
         if (contentOptimizationAbortRequested_ACU || optimizationAbortController.signal.aborted || error?.name === 'AbortError') {
           const abortError = error?.name === 'AbortError' ? error : createOptimizationAbortError_ACU();
           return {
             success: false,
             mode,
             cancelled: true,
             error: abortError.message,
             lastError: abortError,
           };
         }
         throw error;
       } finally {
         activeOptimizationAbortControllers_ACU.delete(optimizationAbortController);
         outerSignal?.removeEventListener('abort', forwardOuterAbort);
       }
     } finally {
       _endContentOptimizationRun_ACU();
     }
   }
  
  /**
   * 获取正文优化使用的API配置
   */
  async function getOptimizationApiConfig_ACU(presetName: string) {
    if (presetName && settings_ACU.apiPresets) {
      const preset = settings_ACU.apiPresets.find((p: any) => p.name === presetName);
      if (preset) {
        if (preset.apiMode === 'tavern') {
          return {
            apiMode: 'tavern',
            tavernProfile: preset.tavernProfile
          };
        } else {
          return {
            apiMode: 'custom',
            apiConfig: preset.apiConfig
          };
        }
      }
    }
    
    // 使用当前默认配置
    return {
      apiMode: settings_ACU.apiMode,
      apiConfig: settings_ACU.apiConfig,
      tavernProfile: settings_ACU.tavernProfile
    };
  }
  
  /**
   * 解析AI返回的优化响应
   * @param {string} responseContent - AI返回的内容
   * @param {number} maxOptimizations - 最大优化项数
   * @returns {object} { success, optimizations, summary, error }
   */
  function parseOptimizationResponse_ACU(responseContent: string, maxOptimizations = 10) {
    function extractBalancedJsonObject_ACU(text: string) {
      const start = text.indexOf('{');
      if (start < 0) return '';

      let depth = 0;
      let inString = false;
      let escaped = false;

      for (let i = start; i < text.length; i++) {
        const ch = text[i];

        if (escaped) {
          escaped = false;
          continue;
        }

        if (ch === '\\') {
          escaped = true;
          continue;
        }

        if (ch === '"') {
          inString = !inString;
          continue;
        }

        if (inString) continue;

        if (ch === '{') depth++;
        if (ch === '}') {
          depth--;
          if (depth === 0) {
            return text.slice(start, i + 1);
          }
        }
      }

      return text.slice(start);
    }

    function sanitizeOptimizationJson_ACU(jsonStr: string) {
      if (!jsonStr) return '';

      let sanitized = String(jsonStr)
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/^[^\{]*?(\{)/s, '$1')
        .trim();

      sanitized = extractBalancedJsonObject_ACU(sanitized) || sanitized;

      sanitized = sanitized
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');

      return sanitized;
    }

    function normalizeOptimizationItem_ACU(opt: any) {
      if (!opt || typeof opt !== 'object') return null;

      const type = typeof opt.type === 'string' ? opt.type.trim() : 'replace';
      const original = typeof opt.original === 'string' ? opt.original.trim() : '';
      const optimized = typeof opt.optimized === 'string' ? opt.optimized.trim() : '';
      const plan = [opt.plan, opt.reason, opt.strategy, opt.description, opt.note]
        .find(value => typeof value === 'string' && value.trim())?.trim() || '';

      if (type !== 'replace' || !original || !optimized) {
        return null;
      }

      return {
        type: 'replace',
        original,
        plan,
        optimized
      };
    }

    function extractStringField_ACU(source: string, fieldName: string) {
      if (typeof source !== 'string' || !fieldName) return '';
      const fieldPattern = new RegExp(`"${fieldName}"\\s*:\\s*"`);
      const match = fieldPattern.exec(source);
      if (!match) return '';

      let i = match.index + match[0].length;
      let result = '';
      let escaped = false;

      while (i < source.length) {
        const ch = source[i];

        if (escaped) {
          result += ch;
          escaped = false;
          i++;
          continue;
        }

        if (ch === '\\') {
          result += ch;
          escaped = true;
          i++;
          continue;
        }

        if (ch === '"') {
          break;
        }

        result += ch;
        i++;
      }

      return result
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }

    function salvageOptimizationResponse_ACU(rawText: string) {
      if (typeof rawText !== 'string' || !rawText.trim()) return null;

      const containerText = extractBalancedJsonObject_ACU(rawText) || rawText;
      const arrayMatch = containerText.match(/"optimizations"\s*:\s*\[/);
      if (!arrayMatch) return null;

      const arrayStart = containerText.indexOf('[', arrayMatch.index);
      if (arrayStart < 0) return null;

      let depth = 0;
      let inString = false;
      let escaped = false;
      let arrayEnd = -1;

      for (let i = arrayStart; i < containerText.length; i++) {
        const ch = containerText[i];

        if (escaped) {
          escaped = false;
          continue;
        }

        if (ch === '\\') {
          escaped = true;
          continue;
        }

        if (ch === '"') {
          inString = !inString;
          continue;
        }

        if (inString) continue;

        if (ch === '[') depth++;
        if (ch === ']') {
          depth--;
          if (depth === 0) {
            arrayEnd = i;
            break;
          }
        }
      }

      if (arrayEnd < 0) return null;

      const arrayContent = containerText.slice(arrayStart + 1, arrayEnd);
      const objects = [];
      let objStart = -1;
      depth = 0;
      inString = false;
      escaped = false;

      for (let i = 0; i < arrayContent.length; i++) {
        const ch = arrayContent[i];

        if (escaped) {
          escaped = false;
          continue;
        }

        if (ch === '\\') {
          escaped = true;
          continue;
        }

        if (ch === '"') {
          inString = !inString;
          continue;
        }

        if (inString) continue;

        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart >= 0) {
            objects.push(arrayContent.slice(objStart, i + 1));
            objStart = -1;
          }
        }
      }

      const planFieldCandidates = ['plan', 'reason', 'strategy', 'description', 'note'];
      const optimizations = objects
        .map(objText => {
          const fallbackPlan = planFieldCandidates
            .map(field => extractStringField_ACU(objText, field))
            .find(value => value && value.trim()) || '';

          return normalizeOptimizationItem_ACU({
            type: extractStringField_ACU(objText, 'type') || 'replace',
            original: extractStringField_ACU(objText, 'original'),
            plan: fallbackPlan,
            optimized: extractStringField_ACU(objText, 'optimized')
          });
        })
        .filter(Boolean)
        .slice(0, maxOptimizations);

      if (!optimizations.length) return null;

      return {
        success: true,
        optimizations,
        summary: extractStringField_ACU(containerText, 'summary') || ''
      };
    }

    try {
      let jsonStr = responseContent;
      const jsonMatch = responseContent.match(/```json\s*([\s\S]*?)\s*```/i);
      if (jsonMatch) {
        jsonStr = jsonMatch[1];
      } else {
        jsonStr = extractBalancedJsonObject_ACU(responseContent) || responseContent;
      }

      const sanitizedJson = sanitizeOptimizationJson_ACU(jsonStr);
      const parsed = JSON.parse(sanitizedJson);

      if (!parsed || !Array.isArray(parsed.optimizations)) {
        return { success: false, error: '响应格式错误：缺少 optimizations 数组' };
      }

      const optimizations = parsed.optimizations
        .slice(0, maxOptimizations)
        .map(normalizeOptimizationItem_ACU)
        .filter(Boolean);

      return {
        success: true,
        optimizations,
        summary: typeof parsed.summary === 'string' ? parsed.summary : ''
      };

    } catch (error) {
      const salvaged = salvageOptimizationResponse_ACU(responseContent);
      if (salvaged) {
        logDebug_ACU('[正文优化] JSON标准解析失败，已使用容错提取恢复优化结果');
        return salvaged;
      }
      logDebug_ACU('[正文优化] JSON标准解析及容错提取均失败:', error);
      return { success: false, error: 'JSON解析失败: ' + error.message };
    }
  }
  
 
  export let contentOptimizationAbortRequested_ACU = false;
  export let optimizationProgressToast_ACU: any = null;
  let contentOptimizationRunningCount_ACU = 0;
  let lastOptimizedMessageMeta_ACU: any = null;
  const activeOptimizationAbortControllers_ACU = new Set<AbortController>();

  export function _beginContentOptimizationRun_ACU() {
    contentOptimizationRunningCount_ACU += 1;
  }

  export function _endContentOptimizationRun_ACU() {
    contentOptimizationRunningCount_ACU = Math.max(0, contentOptimizationRunningCount_ACU - 1);
  }

  export function isContentOptimizationRunning_ACU(): boolean {
    return contentOptimizationRunningCount_ACU > 0;
  }

  function createOptimizationAbortError_ACU(message = '正文优化已中止（用户终止）'): Error {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }

  export function setLastOptimizationBase_ACU(payload: any = {}) {
    const cache = {
      messageIndex: Number.isInteger(payload.messageIndex) ? payload.messageIndex : -1,
      messageId: payload.messageId ?? null,
      baseContent: typeof payload.baseContent === 'string' ? payload.baseContent : '',
      updatedAt: Date.now()
    };

    lastOptimizedMessageMeta_ACU = cache;
    saveOptimizationBaseToCache_ACU(cache);

    return cache;
  }

  export function getLastOptimizationBase_ACU() {
    if (lastOptimizedMessageMeta_ACU?.baseContent) {
      return lastOptimizedMessageMeta_ACU;
    }

    const cachedBase = loadOptimizationBaseFromCache_ACU();
    if (cachedBase?.baseContent) {
      lastOptimizedMessageMeta_ACU = cachedBase;
      return cachedBase;
    }

    return null;
  }

  /**
   * 取消正文优化
   * @param {string} reason - 取消原因
   * @returns {{ cancelled: boolean; reason: string }}
   */
  export function cancelContentOptimization_ACU(reason = '正文优化已由用户终止。'): { cancelled: boolean; reason: string } {
    contentOptimizationAbortRequested_ACU = true;
    const abortError = createOptimizationAbortError_ACU(reason);
    for (const controller of activeOptimizationAbortControllers_ACU) {
      abortWithReason_ACU(controller, abortError);
    }
    activeOptimizationAbortControllers_ACU.clear();
    return { cancelled: true, reason };
  }

  /**
   * 检查正文优化是否已被取消
   */
  export function ensureOptimizationNotCancelled_ACU() {
    if (contentOptimizationAbortRequested_ACU) {
      throw createOptimizationAbortError_ACU();
    }
  }

  /**
   * 显示无感替换遮罩
   * @param {string} message - 显示的消息
   */

export function _set_optimizationProgressToast_ACU(v: any) { optimizationProgressToast_ACU = v; }
export function _set_contentOptimizationAbortRequested_ACU(v: any) { contentOptimizationAbortRequested_ACU = v; }
