import { isTakeoverEnabled_ACU } from '../../shared/takeover-control';
/**
 * service/runtime/helpers-remaining.ts — 辅助函数集入口文件
 * 原 4,263 行代码已按职责拆分为以下子模块：
 *   - helpers-context-tags.ts    — 上下文标签提取/过滤
 *   - helpers-table-lock.ts      — 表格锁定与索引
 *   - helpers-data-merge.ts      — 数据合并/格式化/首楼初始化/阈值
 *   - helpers-template-vars.ts   — 模板变量系统（random/calc/max/min/seed/cell/cond/if）
 *   - helpers-plot-runtime.ts    — 剧情推进运行时（task执行/历史/规划/世界书内容）
 *
 * 本文件保留 handleChatCompletionReady_ACU（依赖多个子模块，不适合放入任何单一子模块），
 * 并 re-export 所有子模块的公开 API。
 */
import { currentJsonTableData_ACU, pendingFinalGenerationGreenlights_ACU, settings_ACU } from './state-manager';
import { logDebug_ACU, logError_ACU } from '../../shared/utils';
import { parseRandomTags_ACU, replaceRandomVariables_ACU, parseCalcTags_ACU, parseMaxTags_ACU, parseMinTags_ACU, replaceCalcVariables_ACU, replaceMaxVariables_ACU, replaceMinVariables_ACU, parseIfBlockRecursive_ACU, getLatestAIMessageContent_ACU, getLatestUserMessageContent_ACU, composeSeedMatchContent_ACU, replaceDbSqlVariables } from './template-vars';
import { getPlotFromHistory_ACU, getWorldbookContentForPlot_ACU, getAgentControlledWorldbookEntriesForFinalPrompt_ACU } from './plot-runtime';
import { ensurePlotAgentWorldbookSnapshotHydrated_ACU, isWorldbookTakeoverActive_ACU } from '../agent/agent-worldbook-takeover';
import * as agentWorldbookRuntimeState_ACU from '../agent/agent-worldbook-runtime-state';
import { getZeroLayerPromptContext_ACU, runZeroLayerTemplatePass_ACU } from '../zero-layer/request-context';
import type { ZeroLayerPlotCandidate_ACU } from '../zero-layer/model';
import { injectZeroLayerFinalPrompts_ACU } from '../zero-layer/plot-prompt-injection';
import { withSqlTemplateReadContext_ACU, type SqlTemplateReadContext_ACU } from './template-vars/sql-query-var';

// ═══ 上下文标签提取/过滤 ═══
export {
    getDefaultPlotContextExtractRules_ACU,
    getDefaultPlotContextExcludeRules_ACU,
    applyExcludeRulesToText_ACU,
    applyContextTagFilters_ACU,
} from './helpers-context-tags';

// ═══ 表格锁定与索引 ═══
export {
    getTableLocksForSheet_ACU,
    getTableLockIdentitiesForSheet_ACU,
    makeCellLockKey_ACU,
    saveTableLocksForSheet_ACU,
    deleteTableLocksForSheet_ACU,
    toggleRowLock_ACU,
    toggleColLock_ACU,
    toggleCellLock_ACU,
    isSpecialIndexLockEnabled_ACU,
    setSpecialIndexLockEnabled_ACU,
    getSummaryIndexColumnIndex_ACU,
    formatSummaryIndexCode_ACU,
    applySummaryIndexSequenceToTable_ACU,
    applySpecialIndexSequenceToSummaryTables_ACU,
} from './helpers-table-lock';

// ═══ 数据合并/格式化/首楼初始化/阈值 ═══
export {
    mergeAllIndependentTables_ACU,
    mergeAllIndependentTablesDetailed_ACU,
    type MergeAllIndependentTablesResult_ACU,
    mergeAllIndependentTablesLegacyV1_ACU,
    consumeLastMergeQuarantinedSheetKeys_ACU,
    consumeLastMergeWarnings_ACU,
    consumeLastMergeSourceInventory_ACU,
    formatJsonToReadable_ACU,
    shouldSuppressWorldbookInjection_ACU,
    maybeLiftWorldbookSuppression_ACU,
    fillFirstLayerWithTemplateData_ACU,
    getEffectiveAutoUpdateThreshold_ACU,
    isNewChatGreetingStage_ACU,
    isSingleAiNoUserChat_ACU,
    buildTemplateBaseStateDataForLocalStorage_ACU,
    ensureInitialSeedCheckpoint_ACU,
    seedGreetingLocalDataFromTemplate_ACU,
    parseReadableToJson_ACU,
    GREETING_LOCAL_BASE_STATE_MARKER_ACU,
} from './helpers-data-merge';

// ═══ 模板变量系统 ═══
export {
    parseRandomTags_ACU,
    replaceRandomVariables_ACU,
    parseCalcTags_ACU,
    parseMaxTags_ACU,
    parseMinTags_ACU,
    replaceCalcVariables_ACU,
    replaceMaxVariables_ACU,
    replaceMinVariables_ACU,
    parseIfBlockRecursive_ACU,
    parseIfBlocksInContent_ACU,
    getLatestAIMessageContent_ACU,
    getLatestUserMessageContent_ACU,
    composeSeedMatchContent_ACU,
} from './template-vars';

// ═══ 剧情推进运行时 ═══
export {
    formatOutlineTableForPlot_ACU,
    formatSummaryIndexForPlot_ACU,
    loadPresetAndCleanCharacterData_ACU,
    getPlotFromHistory_ACU,
    runOptimizationLogic_ACU,
    getWorldbookContentForPlot_ACU,
} from './plot-runtime';

// ═══ 保留在入口文件中的函数（依赖多个子模块） ═══

  function escapeAgentWorldbookRegExp_ACU(value: string) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeAgentWorldbookFilteredText_ACU(value: string) {
    return String(value || '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function buildNativeWorldbookGreenlightRemovalCandidates_ACU(entry: any) {
    const content = String(entry?.content || '').trim();
    if (!content) return [];
    const comment = String(entry?.comment || entry?.rawComment || entry?.name || '').trim();
    const candidates: { text: string; requiresComment: boolean }[] = [];
    const addCandidate = (text: string, requiresComment: boolean) => {
      const normalized = String(text || '').trim();
      if (!normalized) return;
      if (candidates.some(candidate => candidate.text === normalized)) return;
      candidates.push({ text: normalized, requiresComment });
    };

    if (comment) {
      addCandidate(`# ${comment}\n${content}`, true);
      addCandidate(`[ACU Agent Greenlight: ${comment}]\n${content}`, true);
    }
    addCandidate(content, false);

    return candidates.sort((a, b) => b.text.length - a.text.length);
  }

  function isNativeWorldbookPromptMessage_ACU(message: any) {
    if (!message || typeof message !== 'object') return false;
    if (message.identifier === 'worldInfoBefore' || message.identifier === 'worldInfoAfter') return true;
    if (message.id === 'worldInfoBefore' || message.id === 'worldInfoAfter') return true;
    if (message.name === 'worldInfoBefore' || message.name === 'worldInfoAfter') return true;
    return false;
  }

  function shouldFilterNativeWorldbookMessage_ACU(message: any) {
    if (!message || typeof message !== 'object') return false;
    if (message.injected === true) return false;
    if (isNativeWorldbookPromptMessage_ACU(message)) return true;
    return String(message.role || '').trim().toLowerCase() === 'system';
  }

  function removeNativeWorldbookGreenlightText_ACU(text: string, entries: any[], allowRawContentOnly: boolean) {
    let result = String(text || '');
    let removedCount = 0;
    for (const entry of Array.isArray(entries) ? entries : []) {
      const comment = String(entry?.comment || entry?.rawComment || entry?.name || '').trim();
      const candidates = buildNativeWorldbookGreenlightRemovalCandidates_ACU(entry);
      for (const candidate of candidates) {
        if (!allowRawContentOnly && !candidate.requiresComment) continue;
        if (candidate.requiresComment && comment && !result.includes(comment)) continue;
        const pattern = new RegExp(`(?:\\n{0,2})${escapeAgentWorldbookRegExp_ACU(candidate.text)}(?:\\n{0,2})`, 'g');
        const before = result;
        result = result.replace(pattern, '\n\n');
        if (result !== before) removedCount++;
      }
    }
    return {
      text: removedCount > 0 ? normalizeAgentWorldbookFilteredText_ACU(result) : text,
      removedCount,
    };
  }

  function filterNativeWorldbookGreenlightsFromMessages_ACU(messages: any[], entries: any[]) {
    if (!Array.isArray(messages) || !Array.isArray(entries) || entries.length === 0) return 0;
    let totalRemoved = 0;
    for (const message of messages) {
      if (!shouldFilterNativeWorldbookMessage_ACU(message)) continue;
      const allowRawContentOnly = isNativeWorldbookPromptMessage_ACU(message);
      if (typeof message.content === 'string') {
        const result = removeNativeWorldbookGreenlightText_ACU(message.content, entries, allowRawContentOnly);
        message.content = result.text;
        totalRemoved += result.removedCount;
      } else if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (!part || part.type !== 'text' || typeof part.text !== 'string') continue;
          const result = removeNativeWorldbookGreenlightText_ACU(part.text, entries, allowRawContentOnly);
          part.text = result.text;
          totalRemoved += result.removedCount;
        }
      }
    }
    return totalRemoved;
  }

  function buildAgentWorldbookRefKeySet_ACU(refs: any[]) {
    const keySet = new Set<string>();
    for (const ref of Array.isArray(refs) ? refs : []) {
      const bookName = String(ref?.bookName || '').trim();
      const uid = ref?.uid;
      if (!bookName || uid === null || uid === undefined || String(uid).trim() === '') continue;
      keySet.add(`${bookName}\u0000${String(uid).trim()}`);
    }
    return keySet;
  }

  function isAgentWorldbookEntryAllowed_ACU(entry: any, allowedKeySet: Set<string>) {
    if (allowedKeySet.size === 0) return false;
    const bookName = String(entry?.bookName || '').trim();
    const uid = entry?.uid;
    if (!bookName || uid === null || uid === undefined || String(uid).trim() === '') return false;
    return allowedKeySet.has(`${bookName}\u0000${String(uid).trim()}`);
  }

  function getTableDataForPrompt_ACU() {
    return currentJsonTableData_ACU || {};
  }

  function removeHybridAlgoFilterTextsFromString_ACU(text: string, sortedNeedles: readonly string[]) {
    let result = String(text || '');
    let removedCount = 0;
    for (const needle of sortedNeedles) {
      if (!result.includes(needle)) continue;
      const pattern = new RegExp(`(?:\\n{0,2})${escapeAgentWorldbookRegExp_ACU(needle)}(?:\\n{0,2})`, 'g');
      const before = result;
      result = result.replace(pattern, '\n\n');
      if (result !== before) removedCount++;
    }
    return {
      text: removedCount > 0 ? normalizeAgentWorldbookFilteredText_ACU(result) : text,
      removedCount,
    };
  }

  /**
   * 零层混合算法召回注入前去重：仅剔除由宿主世界书偶然绿灯触发的系统/世界书消息中的重复纪要片段，
   * 绝不触碰用户或角色正文楼层；若独立系统消息被完全清空且非角色卡位置锚点，则一并移除空壳消息。
   */
  function filterHybridAlgoDuplicateWorldbookText_ACU(messages: any[], filterTexts: readonly string[]) {
    if (!Array.isArray(messages) || !Array.isArray(filterTexts) || filterTexts.length === 0) return 0;
    const sortedNeedles = Array.from(
      new Set(filterTexts.map(item => String(item ?? '').trim()).filter(Boolean)),
    ).sort((a, b) => b.length - a.length);
    if (sortedNeedles.length === 0) return 0;

    let totalRemoved = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i];
      if (!shouldFilterNativeWorldbookMessage_ACU(message)) continue;
      const isAnchor = isNativeWorldbookPromptMessage_ACU(message);
      if (typeof message.content === 'string') {
        const res = removeHybridAlgoFilterTextsFromString_ACU(message.content, sortedNeedles);
        if (res.removedCount > 0) {
          totalRemoved += res.removedCount;
          if (!res.text && !isAnchor) {
            messages.splice(i, 1);
          } else {
            message.content = res.text;
          }
        }
      } else if (Array.isArray(message.content)) {
        let removedInMessage = 0;
        for (const part of message.content) {
          if (!part || part.type !== 'text' || typeof part.text !== 'string') continue;
          const res = removeHybridAlgoFilterTextsFromString_ACU(part.text, sortedNeedles);
          if (res.removedCount > 0) {
            part.text = res.text;
            removedInMessage += res.removedCount;
          }
        }
        if (removedInMessage > 0) {
          totalRemoved += removedInMessage;
          const allTextPartsEmpty = message.content.length > 0 && message.content.every(
            (part: any) => part && part.type === 'text' && !String(part.text || '').trim(),
          );
          if (allTextPartsEmpty && !isAnchor) {
            messages.splice(i, 1);
          }
        }
      }
    }
    return totalRemoved;
  }

  function normalizeHybridAlgoPromptsForMessages_ACU(
    messages: any[],
    prompts: readonly ZeroLayerFinalPrompt_ACU[],
  ): ZeroLayerFinalPrompt_ACU[] {
    const historyCount = messages.filter(
      message => message?.injected !== true && (message?.role === 'user' || message?.role === 'assistant'),
    ).length;
    return prompts.map(prompt => {
      if (prompt.position === 'at_depth') {
        const rawDepth = Number.isSafeInteger(prompt.depth) && prompt.depth >= 0 ? prompt.depth : 0;
        const clampedDepth = Math.min(rawDepth, historyCount);
        return clampedDepth === prompt.depth ? prompt : { ...prompt, depth: clampedDepth };
      }
      const identifier = prompt.position === 'before_character_definition' ? 'worldInfoBefore' : 'worldInfoAfter';
      const anchorCount = messages.filter(
        message => [message?.identifier, message?.id, message?.name].includes(identifier),
      ).length;
      if (anchorCount === 1) return prompt;
      return {
        ...prompt,
        position: 'at_depth',
        depth: Math.min(2, historyCount),
      };
    });
  }

  export type ZeroLayerFinalPrompt_ACU = ZeroLayerPlotCandidate_ACU['finalPrompts'][number];

  /** 请求级历史与表格快照；不改变普通模式的默认读取来源。 */
  export interface ChatCompletionPromptContext_ACU {
    history: readonly Record<string, unknown>[];
    allTablesJson?: ReturnType<typeof getTableDataForPrompt_ACU>;
    plotCandidate?: ZeroLayerPlotCandidate_ACU;
    hybridAlgoRecallPrompts?: ZeroLayerFinalPrompt_ACU[];
    hybridAlgoFilterTexts?: string[];
    storageMode?: 'native' | 'sqlite';
    sqlReadContext?: SqlTemplateReadContext_ACU | null;
    /** 异步读取结束后复核回合身份，拒绝迟到请求的模板写回。 */
    assertCurrent?: () => void;
  }

  export async function handleChatCompletionReady_ACU(data: any, requestContext?: ChatCompletionPromptContext_ACU) {
    if (!isTakeoverEnabled_ACU()) return;
    const boundContext = requestContext ?? getZeroLayerPromptContext_ACU(data);
    if (boundContext) {
      boundContext.assertCurrent?.();
      return runZeroLayerTemplatePass_ACU(data, sqlReadContext => processChatCompletionReady_ACU(data,
        { ...boundContext, sqlReadContext }), boundContext);
    }
    return processChatCompletionReady_ACU(data);
  }

  async function processChatCompletionReady_ACU(data: any, requestContext?: ChatCompletionPromptContext_ACU) {
    requestContext?.assertCurrent?.();
    const history = requestContext ? structuredClone(requestContext.history) : undefined;
    const tableSnapshot = requestContext
      ? structuredClone(requestContext.allTablesJson ?? getTableDataForPrompt_ACU())
      : undefined;
    logDebug_ACU('[提示词模板] handleChatCompletionReady_ACU 被调用');
    logDebug_ACU('[提示词模板] settings_ACU?.promptTemplateSettings:', settings_ACU?.promptTemplateSettings);
    const plotCandidate = requestContext?.plotCandidate;
    if (plotCandidate && Array.isArray(data?.messages)) {
      if (plotCandidate.agentActive) {
        filterNativeWorldbookGreenlightsFromMessages_ACU(data.messages, plotCandidate.filterEntries);
        injectZeroLayerFinalPrompts_ACU(data.messages, plotCandidate.finalPrompts);
      }
      requestContext?.assertCurrent?.();
    }
    const hybridAlgoRecallPrompts = requestContext?.hybridAlgoRecallPrompts;
    if (Array.isArray(hybridAlgoRecallPrompts) && hybridAlgoRecallPrompts.length > 0 && Array.isArray(data?.messages)) {
      const hybridAlgoFilterTexts = requestContext?.hybridAlgoFilterTexts;
      if (Array.isArray(hybridAlgoFilterTexts) && hybridAlgoFilterTexts.length > 0) {
        const filteredHybridCount = filterHybridAlgoDuplicateWorldbookText_ACU(data.messages, hybridAlgoFilterTexts);
        if (filteredHybridCount > 0) {
          logDebug_ACU('[混合算法召回] 已剔除零层请求内宿主世界书重复绿灯纪要片段，数量:', filteredHybridCount);
        }
      }
      const normalizedPrompts = normalizeHybridAlgoPromptsForMessages_ACU(data.messages, hybridAlgoRecallPrompts);
      injectZeroLayerFinalPrompts_ACU(data.messages, normalizedPrompts);
      requestContext?.assertCurrent?.();
    }
    if (!settings_ACU?.promptTemplateSettings?.enabled) {
      logDebug_ACU('[提示词模板] 功能未启用，跳过处理');
      return;
    }
    if (!data || !data.messages || !Array.isArray(data.messages)) {
      return;
    }
    const finalGenerationGreenlights = Array.isArray(pendingFinalGenerationGreenlights_ACU) ? [...pendingFinalGenerationGreenlights_ACU] : [];
    const agentWorldbookEnabled = agentWorldbookRuntimeState_ACU.isAgentWorldbookRuntimeEnabled_ACU() && !agentWorldbookRuntimeState_ACU.isAgentWorldbookNativeFallback_ACU();
    let shouldHandleAgentWorldbookFinalPrompt = !plotCandidate && agentWorldbookEnabled && (isWorldbookTakeoverActive_ACU() || finalGenerationGreenlights.length > 0);
    if (!plotCandidate && agentWorldbookEnabled && !shouldHandleAgentWorldbookFinalPrompt) {
      // 页面刷新后内存快照为空，接管可能仍在持久账本中活跃；水合一次后复判，
      // 否则冷启动首轮生成会跳过接管条目过滤。水合失败按未接管处理（内部已告警）。
      await ensurePlotAgentWorldbookSnapshotHydrated_ACU();
      requestContext?.assertCurrent?.();
      shouldHandleAgentWorldbookFinalPrompt = isWorldbookTakeoverActive_ACU();
    }
    const startTime = Date.now();
    logDebug_ACU('[提示词模板] 开始处理酒馆提示词...');
    if (shouldHandleAgentWorldbookFinalPrompt) {
      try {
        const basePlotSettings = settings_ACU?.plotSettings || {};
        let loadedAgentControl: ReturnType<typeof agentWorldbookRuntimeState_ACU.getLoadedAgentWorldbookControl_ACU> = null;
        try {
          if (
            Object.prototype.hasOwnProperty.call(agentWorldbookRuntimeState_ACU, 'getLoadedAgentWorldbookControl_ACU')
            && typeof agentWorldbookRuntimeState_ACU.getLoadedAgentWorldbookControl_ACU === 'function'
          ) {
            loadedAgentControl = agentWorldbookRuntimeState_ACU.getLoadedAgentWorldbookControl_ACU();
          }
        } catch {
          loadedAgentControl = null;
        }
        const agentFinalPromptSettings = loadedAgentControl
          ? { ...basePlotSettings, agentWorldbookControl: loadedAgentControl }
          : basePlotSettings;
        const allAgentSkillWorldbookEntries = await getAgentControlledWorldbookEntriesForFinalPrompt_ACU(
          agentFinalPromptSettings,
        );
        requestContext?.assertCurrent?.();
        const allowedFinalGreenlightKeySet = buildAgentWorldbookRefKeySet_ACU(finalGenerationGreenlights);
        const entriesToFilter = (Array.isArray(allAgentSkillWorldbookEntries) ? allAgentSkillWorldbookEntries : [])
          .filter(entry => !isAgentWorldbookEntryAllowed_ACU(entry, allowedFinalGreenlightKeySet));
        const filteredNativeCount = filterNativeWorldbookGreenlightsFromMessages_ACU(data.messages, entriesToFilter);
        if (filteredNativeCount > 0) {
          logDebug_ACU('[提示词模板] 已过滤酒馆原生正文世界书绿灯片段，数量:', filteredNativeCount);
        }
      } catch (e) {
        requestContext?.assertCurrent?.();
        // 过滤失败意味着未放行的接管条目可能残留在最终提示词里，方向与接管语义相反，必须用 error 级可见。
        logError_ACU('[提示词模板] 运行时 Agent 正文世界书绿灯过滤失败，未放行条目可能残留在本轮提示词中:', e);
        // 归档请求必须完整装配才可获得发送凭据；普通未绑定请求保留既有行为。
        if (requestContext) throw e;
      }
    }
    requestContext?.assertCurrent?.();
    const lastPlotContent = plotCandidate?.content
      ?? (history === undefined ? getPlotFromHistory_ACU() : getPlotFromHistory_ACU({}, history));
    logDebug_ACU('[提示词模板] $6 最新一层推进数据:', lastPlotContent ? `长度=${lastPlotContent.length}` : '(空)');
    const context = {
      seedContent: composeSeedMatchContent_ACU(
        history === undefined ? getLatestUserMessageContent_ACU() : getLatestUserMessageContent_ACU(history),
        history === undefined ? getLatestAIMessageContent_ACU() : getLatestAIMessageContent_ACU(history),
      ),
      allTablesJson: tableSnapshot ?? getTableDataForPrompt_ACU(),
      plotContent: lastPlotContent
    };
    const processPromptTemplateContent_ACU = (content: any) => {
      if (typeof content !== 'string' || !content) {
        return typeof content === 'string' ? content : '';
      }
      let processedContent = content;
      processedContent = parseRandomTags_ACU(processedContent);
      processedContent = replaceRandomVariables_ACU(processedContent);
      const contextForCalc = { allTablesJson: context.allTablesJson };
      processedContent = parseCalcTags_ACU(processedContent, contextForCalc);
      processedContent = parseMaxTags_ACU(processedContent, contextForCalc);
      processedContent = parseMinTags_ACU(processedContent, contextForCalc);
      processedContent = replaceCalcVariables_ACU(processedContent);
      processedContent = replaceMaxVariables_ACU(processedContent);
      processedContent = replaceMinVariables_ACU(processedContent);
      // [P4] {[db...]}/{[sql...]} 值替换（SQLite 模式下，在 <if> 之前执行）
      return withSqlTemplateReadContext_ACU(requestContext?.sqlReadContext, () => {
        processedContent = replaceDbSqlVariables(processedContent);
        return parseIfBlockRecursive_ACU(processedContent, { ...context, chatSnapshot: history }, 0);
      });
    };
    let processedCount = 0;
    for (const message of data.messages) {
      if (typeof message.content === 'string') {
        const originalContent = message.content;
        message.content = processPromptTemplateContent_ACU(message.content);
        if (message.content !== originalContent) processedCount++;
      } else if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (part.type === 'text' && part.text) {
            const originalText = part.text;
            part.text = processPromptTemplateContent_ACU(part.text);
            if (part.text !== originalText) processedCount++;
          }
        }
      }
    }
    const endTime = Date.now();
    logDebug_ACU(`[提示词模板] 处理完成，共处理 ${processedCount} 个消息块，耗时 ${endTime - startTime}ms`);
  }
