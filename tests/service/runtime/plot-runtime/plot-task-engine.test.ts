import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockSettings,
  mockAbortControllerRef,
  mockCurrentJsonTableDataRef,
  mockPlanningGuard,
  mockSetTempPlotToSave,
  mockTempPlotToSaveRef,
  mockCurrentChatFileIdentifier,
  mockFlushPlotPendingSave,
  mockSetCurrentJsonTableData,
  mockSetPendingFinalGenerationGreenlights,
  mockGetApiConfigByPreset,
  mockCallApi,
  mockCallApiWithPlotPreset,
  mockGetCurrentCharacterWorldbookBinding,
  mockGetChatArray,
  mockGetPersonaDescription,
  mockGetCharDescription,
  mockBuildCombinedWorldbookContentByStrategy,
  mockCollectCombinedWorldbookEntriesByStrategy,
  mockFormatCombinedWorldbookEntries,
  mockGetLorebookEntriesStrict,
  mockEnsurePlotTasksCompat,
  mockGetPlotPromptContentById,
  mockNormalizePlotTask,
  mockNormalizePlotTasks,
  mockParseRandomTags,
  mockReplaceRandomVariables,
  mockGetLatestAIMessageContent,
  mockApplyContextTagFilters,
  mockApplyExcludeRulesToText,
  mockMergeAllIndependentTables,
  mockFormatSummaryIndexForPlot,
  mockFormatOutlineTableForPlot,
  mockGetSummaryIndexContentForPlot,
  mockUnwrapEventOverviewShell,
  mockGetNormalizedPlotMessageRole,
  mockTryRenderPlotTemplateWithEjs,
  mockRenderPlotTaskContentWithIsolatedVariables,
  mockExtractPlotTagsFromResponse,
  mockInspectPlotTagExtraction,
  mockParseTagList,
  mockGetPlotPlaceholderTagNames,
  mockBuildPlotTagMapFromText,
  mockReplacePlotTagPlaceholders,
  mockBuildTaskWorldbookTriggerText,
  mockAggregatePlotTaskTags,
  mockBuildPlotSaveContentFromTaskResults,
  mockBuildFinalPlotInjectionMessage,
  mockGetPlotFromHistory,
  mockSavePlotToLatestMessage,
  mockHashUserInput,
  mockIsEntryBlocked,
  mockRunAgentDecisionForPlot,
  mockClearFinalGenerationGreenlights,
  mockWriteFinalGenerationGreenlights,
  mockRecoverAgentWorldbookAfterFailure,
  mockIsAgentWorldbookRuntimeEnabled,
  mockSetAgentWorldbookNativeFallback,
  mockResolveAgentWorldbookFilterAvailability,
  mockResolvePreTakeoverSnapshot,
  mockIsDatabaseGeneratedLorebookEntry,
  mockResolveGeneratedEntriesForTable,
  mockCapturePlotRuntimeScope,
  mockIsSamePlotRuntimeScope,
  mockAbortableDelay,
  mockLogDebug,
  mockLogError,
  mockLogWarn,
} = vi.hoisted(() => {
  const mockAbortControllerRef = { value: null as any };
  const mockCurrentJsonTableDataRef = {
    value: {
      sheet_0: {
        name: '纪要表',
        content: [['row_id', '内容'], ['1', '初始纪要']],
      },
    } as any,
  };

  return {
    mockSettings: {
      plotApiPreset: '',
      apiMode: 'custom',
      apiConfig: { useMainApi: true },
      plotSettings: {
        contextTurnCount: 2,
        contextExtractTags: '',
        contextExtractRules: [],
        contextExcludeTags: '',
        contextExcludeRules: [],
        loopSettings: { maxRetries: 3 },
      },
    } as any,
    mockAbortControllerRef,
    mockCurrentJsonTableDataRef,
    mockPlanningGuard: { ignoreNextGenerationEndedCount: 0 } as any,
    mockTempPlotToSaveRef: { value: null as any },
    mockCurrentChatFileIdentifier: 'test-chat',
    mockFlushPlotPendingSave: vi.fn(),
    mockSetTempPlotToSave: vi.fn(),
    mockSetCurrentJsonTableData: vi.fn((value: any) => {
      mockCurrentJsonTableDataRef.value = value;
    }),
    mockSetPendingFinalGenerationGreenlights: vi.fn(),
    mockGetApiConfigByPreset: vi.fn(),
    mockCallApi: vi.fn(),
    mockCallApiWithPlotPreset: vi.fn(),
    mockGetCurrentCharacterWorldbookBinding: vi.fn(),
    mockGetChatArray: vi.fn(),
    mockGetPersonaDescription: vi.fn(),
    mockGetCharDescription: vi.fn(),
    mockBuildCombinedWorldbookContentByStrategy: vi.fn(),
    mockCollectCombinedWorldbookEntriesByStrategy: vi.fn(),
    mockFormatCombinedWorldbookEntries: vi.fn(),
    mockGetLorebookEntriesStrict: vi.fn(),
    mockEnsurePlotTasksCompat: vi.fn(),
    mockGetPlotPromptContentById: vi.fn(),
    mockNormalizePlotTask: vi.fn(),
    mockNormalizePlotTasks: vi.fn(),
    mockParseRandomTags: vi.fn(),
    mockReplaceRandomVariables: vi.fn(),
    mockGetLatestAIMessageContent: vi.fn(),
    mockApplyContextTagFilters: vi.fn(),
    mockApplyExcludeRulesToText: vi.fn(),
    mockMergeAllIndependentTables: vi.fn(),
    mockFormatSummaryIndexForPlot: vi.fn(),
    mockFormatOutlineTableForPlot: vi.fn(),
    mockGetSummaryIndexContentForPlot: vi.fn(),
    mockUnwrapEventOverviewShell: vi.fn((content: string) => String(content ?? '').replace(/^<已发生的事件概览(?:\s[^>]*)?>\s*([\s\S]*?)\s*<\/\s*已发生的事件概览\s*>$/i, '$1')),
    mockGetNormalizedPlotMessageRole: vi.fn(),
    mockTryRenderPlotTemplateWithEjs: vi.fn(),
    mockRenderPlotTaskContentWithIsolatedVariables: vi.fn(),
    mockExtractPlotTagsFromResponse: vi.fn(),
    mockInspectPlotTagExtraction: vi.fn(),
    mockParseTagList: vi.fn(),
    mockGetPlotPlaceholderTagNames: vi.fn(),
    mockBuildPlotTagMapFromText: vi.fn(),
    mockReplacePlotTagPlaceholders: vi.fn(),
    mockBuildTaskWorldbookTriggerText: vi.fn(),
    mockAggregatePlotTaskTags: vi.fn(),
    mockBuildPlotSaveContentFromTaskResults: vi.fn(),
    mockBuildFinalPlotInjectionMessage: vi.fn(),
    mockGetPlotFromHistory: vi.fn(),
    mockSavePlotToLatestMessage: vi.fn(),
    mockHashUserInput: vi.fn((text: string) => `hash_${text}`),
    mockIsEntryBlocked: vi.fn((entry: any) => !!entry?.blocked),
    mockRunAgentDecisionForPlot: vi.fn(),
    mockClearFinalGenerationGreenlights: vi.fn(),
    mockWriteFinalGenerationGreenlights: vi.fn(),
    mockRecoverAgentWorldbookAfterFailure: vi.fn(),
    mockIsAgentWorldbookRuntimeEnabled: vi.fn(),
    mockSetAgentWorldbookNativeFallback: vi.fn(),
    mockResolveAgentWorldbookFilterAvailability: vi.fn(),
    mockResolvePreTakeoverSnapshot: vi.fn(),
    mockIsDatabaseGeneratedLorebookEntry: vi.fn(),
    mockResolveGeneratedEntriesForTable: vi.fn(),
    mockCapturePlotRuntimeScope: vi.fn(),
    mockIsSamePlotRuntimeScope: vi.fn(),
    mockAbortableDelay: vi.fn(async () => {}),
    mockLogDebug: vi.fn(),
    mockLogError: vi.fn(),
    mockLogWarn: vi.fn(),
  };
});

const mockMainChatCompletionAvailable = vi.hoisted(() => vi.fn(() => false));
vi.mock('../../../../src/data/gateways/ai-gateway', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../src/data/gateways/ai-gateway')>(),
  isMainApiChatCompletionAvailable_ACU: mockMainChatCompletionAvailable,
}));

vi.mock('../../../../src/shared/defaults-json.js', () => ({
  DEFAULT_PLOT_PROMPT_GROUP_ACU: [{ role: 'user', content: '默认召回' }],
  DEFAULT_PLOT_SETTINGS_ACU: {
    extractTags: 'recall,supplement',
    loopSettings: { maxRetries: 3 },
  },
}));

vi.mock('../../../../src/service/ai/api-call', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/service/ai/api-call')>();
  return {
    ...actual,
    callApi_ACU: mockCallApi,
    callApiWithPlotPreset_ACU: mockCallApiWithPlotPreset,
    getApiConfigByPreset_ACU: mockGetApiConfigByPreset,
  };
});

vi.mock('../../../../src/service/runtime/state-manager', () => ({
  settings_ACU: mockSettings,
  planningGuard_ACU: mockPlanningGuard,
  currentChatFileIdentifier_ACU: mockCurrentChatFileIdentifier,
  get tempPlotToSave_ACU() {
    return mockTempPlotToSaveRef.value;
  },
  _set_tempPlotToSave_ACU: mockSetTempPlotToSave,
  _set_currentJsonTableData_ACU: mockSetCurrentJsonTableData,
  _set_pendingFinalGenerationGreenlights_ACU: mockSetPendingFinalGenerationGreenlights,
  get currentJsonTableData_ACU() {
    return mockCurrentJsonTableDataRef.value;
  },
  get abortController_ACU() {
    return mockAbortControllerRef.value;
  },
}));

vi.mock('../../../../src/data/gateways/character-gateway', () => ({
  getCurrentCharacterWorldbookBinding_ACU: mockGetCurrentCharacterWorldbookBinding,
}));

vi.mock('../../../../src/data/gateways/worldbook-gateway', () => ({
  createLorebookReadGuard_ACU: vi.fn(async () => async () => {}),
}));

vi.mock('../../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mockGetChatArray,
}));

vi.mock('../../../../src/data/gateways/host-state-gateway', () => ({
  getPersonaDescription_ACU: mockGetPersonaDescription,
  getCharDescription_ACU: mockGetCharDescription,
}));

vi.mock('../../../../src/service/worldbook/pipeline', () => ({
  buildCombinedWorldbookContentByStrategy_ACU: mockBuildCombinedWorldbookContentByStrategy,
  collectCombinedWorldbookEntriesByStrategy_ACU: mockCollectCombinedWorldbookEntriesByStrategy,
  createStrictLorebookReadError_ACU: (result: any) => Object.assign(new Error(`StrictLorebookRead:${result.status}`), {
    name: 'StrictLorebookReadError_ACU',
    status: result.status,
    source: result.source,
    validationPolicy: result.validationPolicy,
    runId: result.runId,
    failedBooks: Array.isArray(result.failedBooks) ? result.failedBooks : [],
    invalidBookNames: Array.isArray(result.invalidBookNames) ? result.invalidBookNames : [],
    staleBookNames: Array.isArray(result.staleBookNames) ? result.staleBookNames : [],
  }),
  formatCombinedWorldbookEntries_ACU: mockFormatCombinedWorldbookEntries,
  getLorebookEntriesStrict_ACU: mockGetLorebookEntriesStrict,
  isStrictLorebookReadError_ACU: (error: any) => error?.name === 'StrictLorebookReadError_ACU',
  summarizeStrictLorebookReadError_ACU: (error: any) => error?.name === 'StrictLorebookReadError_ACU'
    ? {
      category: 'strict_lorebook_read',
      status: error.status,
      source: error.source,
      validationPolicy: error.validationPolicy,
      runId: error.runId,
      failedCount: error.failedBooks.length,
      failedBookNames: error.failedBooks.map((failure: any) => failure.bookName),
      errorCategories: error.failedBooks.map((failure: any) => failure.errorCategory),
      invalidCount: error.invalidBookNames.length,
      staleCount: error.staleBookNames.length,
    }
    : null,
}));

vi.mock('../../../../src/service/worldbook/worldbook-placeholder-classification', () => ({
  isDatabaseGeneratedLorebookEntry_ACU: mockIsDatabaseGeneratedLorebookEntry,
  resolveGeneratedEntriesForTable_ACU: mockResolveGeneratedEntriesForTable,
}));

vi.mock('../../../../src/shared/utils', () => ({
  escapeRegExp_ACU: (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  hashUserInput_ACU: mockHashUserInput,
  isEntryBlocked_ACU: mockIsEntryBlocked,
  logDebug_ACU: mockLogDebug,
  logError_ACU: mockLogError,
  logWarn_ACU: mockLogWarn,
  normalizeNonNegativeInteger_ACU: (value: any, fallback = 0) => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : fallback;
  },
  normalizePositiveInteger_ACU: (value: any, fallback = 1) => {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : fallback;
  },
  normalizeExcludeRules_ACU: (rules: any) => Array.isArray(rules) ? rules : [],
  normalizeExtractRules_ACU: (rules: any) => Array.isArray(rules) ? rules : [],
}));

vi.mock('../../../../src/service/plot/plot-logic', () => ({
  ensurePlotTasksCompat_ACU: mockEnsurePlotTasksCompat,
  getPlotPromptContentByIdFromSettings_ACU: mockGetPlotPromptContentById,
  normalizePlotTask_ACU: mockNormalizePlotTask,
  normalizePlotTasks_ACU: mockNormalizePlotTasks,
}));

vi.mock('../../../../src/service/runtime/template-vars', () => ({
  parseRandomTags_ACU: mockParseRandomTags,
  replaceRandomVariables_ACU: mockReplaceRandomVariables,
  getLatestAIMessageContent_ACU: mockGetLatestAIMessageContent,
  getLatestUserMessageContent_ACU: vi.fn(() => ''),
  composeSeedMatchContent_ACU: (userContent: string, aiContent: string) => [userContent, aiContent].filter(Boolean).join('\n'),
  replaceDbSqlVariables: vi.fn((s: string) => s),
}));

vi.mock('../../../../src/service/runtime/helpers-context-tags', () => ({
  applyContextTagFilters_ACU: mockApplyContextTagFilters,
  applyExcludeRulesToText_ACU: mockApplyExcludeRulesToText,
}));

vi.mock('../../../../src/service/runtime/helpers-data-merge', () => ({
  mergeAllIndependentTables_ACU: mockMergeAllIndependentTables,
}));

vi.mock('../../../../src/service/runtime/plot-runtime/plot-data-format', () => ({
  formatTableDataForLLM_ACU: vi.fn(),
  formatOutlineTableForPlot_ACU: mockFormatOutlineTableForPlot,
  formatSummaryIndexForPlot_ACU: mockFormatSummaryIndexForPlot,
  getSummaryIndexContentForPlot_ACU: mockGetSummaryIndexContentForPlot,
  unwrapEventOverviewShell_ACU: mockUnwrapEventOverviewShell,
}));

vi.mock('../../../../src/service/runtime/plot-runtime/plot-tag-utils', () => ({
  getNormalizedPlotMessageRole_ACU: mockGetNormalizedPlotMessageRole,
  tryRenderPlotTemplateWithEjs_ACU: mockTryRenderPlotTemplateWithEjs,
  renderPlotTaskContentWithIsolatedVariables_ACU: mockRenderPlotTaskContentWithIsolatedVariables,
  extractPlotTagsFromResponse_ACU: mockExtractPlotTagsFromResponse,
  inspectPlotTagExtraction_ACU: mockInspectPlotTagExtraction,
  parseTagList_ACU: mockParseTagList,
  getPlotPlaceholderTagNames_ACU: mockGetPlotPlaceholderTagNames,
  buildPlotTagMapFromText_ACU: mockBuildPlotTagMapFromText,
  replacePlotTagPlaceholders_ACU: mockReplacePlotTagPlaceholders,
  buildTaskWorldbookTriggerText_ACU: mockBuildTaskWorldbookTriggerText,
  sortPlotTaskResults_ACU: vi.fn(),
  aggregatePlotTaskTags_ACU: mockAggregatePlotTaskTags,
  buildPlotSaveContentFromTaskResults_ACU: mockBuildPlotSaveContentFromTaskResults,
  buildFinalPlotInjectionMessage_ACU: mockBuildFinalPlotInjectionMessage,
}));

vi.mock('../../../../src/service/runtime/plot-runtime/plot-history-preset', () => ({
  getPlotFromHistory_ACU: mockGetPlotFromHistory,
  savePlotToLatestMessage_ACU: mockSavePlotToLatestMessage,
  flushPlotPendingSave_ACU: mockFlushPlotPendingSave,
}));

vi.mock('../../../../src/shared/abortable-delay', () => ({
  abortableDelay: mockAbortableDelay,
}));

vi.mock('../../../../src/service/runtime/plot-runtime/plot-runtime-scope', () => ({
  capturePlotRuntimeScope_ACU: mockCapturePlotRuntimeScope,
  isSamePlotRuntimeScope_ACU: mockIsSamePlotRuntimeScope,
  isTransientLorebookNotFoundError_ACU: (error: any) => error?.name !== 'AbortError' && /worldbook.*not found/i.test(String(error?.message || '')),
  normalizeLorebookNames_ACU: (raw: any) => [raw?.primary, ...(Array.isArray(raw?.additional) ? raw.additional : [])]
    .filter((name: unknown): name is string => typeof name === 'string')
    .map(name => name.trim())
    .filter((name, index, names) => !!name && names.indexOf(name) === index),
  summarizePlotRuntimeScope_ACU: (scope: any) => scope,
  summarizePlotRuntimeError_ACU: () => ({ category: 'unknown' }),
}));

vi.mock('../../../../src/service/agent/agent-decision-engine', () => ({
  runAgentDecisionForPlot_ACU: mockRunAgentDecisionForPlot,
}));

vi.mock('../../../../src/service/agent/agent-skillify-service', () => ({
  getWorldbookEntryKeywordsForSkillify_ACU: vi.fn((entry: any) => [...(entry?.keys || []), ...(entry?.key || [])]),
  isDatabaseGeneratedWorldbookEntryForAgent_ACU: vi.fn((entry: any) => String(entry?.comment || entry?.name || '').startsWith('TavernDB-ACU-')),
}));

vi.mock('../../../../src/service/agent/agent-worldbook-takeover', () => ({
  clearFinalGenerationGreenlights_ACU: mockClearFinalGenerationGreenlights,
  writeFinalGenerationGreenlights_ACU: mockWriteFinalGenerationGreenlights,
  recoverAgentWorldbookAfterFailure_ACU: mockRecoverAgentWorldbookAfterFailure,
  resolvePreTakeoverWorldbookSnapshot_ACU: mockResolvePreTakeoverSnapshot,
}));

vi.mock('../../../../src/service/agent/agent-worldbook-runtime-state', () => ({
  getAgentWorldbookRuntimeRevision_ACU: () => 1,
  isAgentWorldbookRuntimeEnabled_ACU: mockIsAgentWorldbookRuntimeEnabled,
  isAgentWorldbookNativeFallback_ACU: () => false,
  setAgentWorldbookNativeFallback_ACU: mockSetAgentWorldbookNativeFallback,
}));

vi.mock('../../../../src/service/agent/agent-worldbook-skill-meta', () => ({
  resolveAgentWorldbookFilterAvailability_ACU: mockResolveAgentWorldbookFilterAvailability,
  hasUsableWorldbookSkillMeta_ACU: vi.fn((comment: unknown) => String(comment || '').includes('ACU_SKILL_META_START')),
}));

import {
  willPlotUseMainApiGenerateRaw_ACU,
  runPlotTasksRuntime_ACU,
  getWorldbookContentForPlot_ACU,
  getAgentControlledWorldbookEntriesForFinalPrompt_ACU,
  resolveCharacterLorebookNamesStable_ACU,
} from '../../../../src/service/runtime/plot-runtime/plot-task-engine';

beforeEach(() => {
  vi.clearAllMocks();
  mockCallApiWithPlotPreset.mockReset();
  mockMainChatCompletionAvailable.mockReturnValue(false);

  mockSettings.plotApiPreset = '';
  mockSettings.plotTaskApiPresetOverridesById = {};
  mockSettings.apiMode = 'custom';
  mockSettings.apiConfig = { useMainApi: true };
  mockSettings.plotSettings = {
    contextTurnCount: 2,
    contextExtractTags: '',
    contextExtractRules: [],
    contextExcludeTags: '',
    contextExcludeRules: [],
    loopSettings: { maxRetries: 3 },
  };

  mockAbortControllerRef.value = null;
  const stableScope = { chatId: 'chat-1', characterId: '1', isolationKey: '', reliable: true };
  mockCapturePlotRuntimeScope.mockReturnValue(stableScope);
  mockIsSamePlotRuntimeScope.mockImplementation((before: any, after: any) => (
    before?.reliable === true
    && after?.reliable === true
    && before.chatId === after.chatId
    && before.characterId === after.characterId
    && before.isolationKey === after.isolationKey
  ));
  mockAbortableDelay.mockResolvedValue(undefined);
  mockCurrentJsonTableDataRef.value = {
    sheet_0: {
      name: '纪要表',
      content: [['row_id', '内容'], ['1', '初始纪要']],
    },
  };
  mockPlanningGuard.ignoreNextGenerationEndedCount = 0;
  mockTempPlotToSaveRef.value = null;
  mockFlushPlotPendingSave.mockResolvedValue(null);

  mockGetApiConfigByPreset.mockReturnValue({
    apiMode: 'custom',
    apiConfig: { useMainApi: true },
  });
  mockGetChatArray.mockReturnValue([
    { is_user: false, mes: '前文AI-1' },
    { is_user: false, mes: '前文AI-2' },
    { is_user: true, mes: '本轮输入' },
  ]);
  mockGetPersonaDescription.mockReturnValue('用户设定');
  mockGetCharDescription.mockReturnValue('角色设定');
  mockBuildCombinedWorldbookContentByStrategy.mockResolvedValue('世界书内容');
  mockCollectCombinedWorldbookEntriesByStrategy.mockResolvedValue([]);
  mockFormatCombinedWorldbookEntries.mockReturnValue('');
  mockGetLorebookEntriesStrict.mockResolvedValue({
    status: 'success',
    entriesByBook: {},
    invalidBookNames: [],
    failedBookNames: [],
    failedBooks: [],
    staleBookNames: [],
  });
  mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
    primary: '剧情书',
    additional: [],
    orderedNames: ['剧情书'],
    apiSource: 'getCharWorldbookNames',
  });

  mockIsDatabaseGeneratedLorebookEntry.mockImplementation((entry: any) => {
    const comment = String(entry?.comment || entry?.name || '');
    return comment.startsWith('TavernDB-ACU-') && !comment.startsWith('外部导入-');
  });
  mockResolveGeneratedEntriesForTable.mockImplementation((entries: any[], tableName: string) => {
    if (tableName !== '关系档案') return [];
    return entries.filter((entry: any) => entry.bookName === '剧情书' && entry.uid === 7);
  });
  mockResolvePreTakeoverSnapshot.mockResolvedValue({
    snapshot: { active: false, selectionSignature: '', createdAt: 0, books: {} },
    expectedSignature: 'signature:["Agent书"]',
  });

  mockEnsurePlotTasksCompat.mockImplementation(() => undefined);
  mockGetPlotPromptContentById.mockReturnValue('');
  mockNormalizePlotTasks.mockImplementation((plotSettings: any) => Array.isArray(plotSettings?.tasks) ? plotSettings.tasks : []);
  mockNormalizePlotTask.mockImplementation((task: any) => ({
    enabled: true,
    stage: 1,
    order: 0,
    maxRetries: 1,
    minLength: 0,
    extractTags: '',
    promptGroup: [],
    ...task,
  }));

  mockParseRandomTags.mockImplementation((text: string) => text);
  mockReplaceRandomVariables.mockImplementation((text: string) => text);
  mockGetLatestAIMessageContent.mockReturnValue('最近一条AI内容');
  mockApplyContextTagFilters.mockImplementation((text: string) => text);
  mockApplyExcludeRulesToText.mockImplementation((text: string) => String(text ?? ''));
  mockMergeAllIndependentTables.mockResolvedValue(null);
  mockFormatSummaryIndexForPlot.mockReturnValue({ success: true, content: '纪要索引' });
  mockFormatOutlineTableForPlot.mockReturnValue('总体大纲');
  mockGetSummaryIndexContentForPlot.mockResolvedValue(null);
  mockUnwrapEventOverviewShell.mockImplementation((content: string) => {
    let current = String(content ?? '');
    for (let i = 0; i < 5; i++) {
      const m = current.trim().match(/^<已发生的事件概览(?:\s[^>]*)?>([\s\S]*?)<\/\s*已发生的事件概览\s*>$/i);
      if (!m) break;
      current = m[1].trim();
    }
    return current;
  });
  mockGetNormalizedPlotMessageRole.mockImplementation((role: any) => String(role || 'user').toLowerCase());
  mockTryRenderPlotTemplateWithEjs.mockImplementation(async (text: string) => text);
  mockRenderPlotTaskContentWithIsolatedVariables.mockImplementation((text: string) => text);
  mockExtractPlotTagsFromResponse.mockImplementation(() => ({ tagNames: [], extractedTags: {}, injectedFragments: [], injectOnlyTags: {}, injectOnlyFragments: [], injectOnlyTagNames: [] }));
  mockParseTagList.mockImplementation((input: string | string[]) => {
    const parts = Array.isArray(input)
      ? input.flatMap(item => String(item || '').split(/[,，\s]+/g))
      : String(input || '').split(/[,，\s]+/g);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of parts) {
      const clean = part.trim().replace(/^<+\/?|\/?>+$/g, '').replace(/[<>]/g, '').trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push(clean);
    }
    return out;
  });
  mockInspectPlotTagExtraction.mockImplementation((rawText: string, tagsInput: string | string[]) => {
    const tagNames = mockParseTagList(tagsInput);
    const extractedTags: Record<string, string> = {};
    const missingTags: string[] = [];
    const unclosedTags: string[] = [];
    const source = String(rawText || '');
    for (const tag of tagNames) {
      const closed = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/\\s*${tag}\\s*>`, 'i').exec(source);
      if (closed) {
        extractedTags[tag] = closed[1];
      } else if (new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'i').test(source)) {
        unclosedTags.push(tag);
      } else {
        missingTags.push(tag);
      }
    }
    return { tagNames, extractedTags, missingTags, unclosedTags, allComplete: missingTags.length === 0 && unclosedTags.length === 0 };
  });
  mockGetPlotPlaceholderTagNames.mockReturnValue([]);
  mockBuildPlotTagMapFromText.mockReturnValue(new Map());
  mockReplacePlotTagPlaceholders.mockImplementation((text: string) => text);
  mockBuildTaskWorldbookTriggerText.mockReturnValue('');
  mockAggregatePlotTaskTags.mockImplementation((results: any[]) => ({ aggregated: new Map(results.map((result: any) => [result.taskId, result.taskName])), injectOnlyTagNames: new Set<string>() }));
  mockBuildPlotSaveContentFromTaskResults.mockReturnValue('保存的剧情内容');
  mockBuildFinalPlotInjectionMessage.mockReturnValue('最终注入消息');
  mockGetPlotFromHistory.mockReturnValue('上一轮剧情');
  mockSavePlotToLatestMessage.mockResolvedValue({ status: 'committed', targetIndex: 2 });
  mockCallApiWithPlotPreset.mockResolvedValue('任务输出');
  mockRunAgentDecisionForPlot.mockImplementation(async ({ enabledTasks }: any) => ({
    active: false,
    taskPlan: [],
    plotGreenlights: {},
    finalGenerationGreenlights: [],
    effectiveTasks: enabledTasks,
  }));
  mockClearFinalGenerationGreenlights.mockResolvedValue({
    status: 'cleared',
    patched: 0,
    staleBookNames: [],
  });
  mockWriteFinalGenerationGreenlights.mockResolvedValue(true);
  mockIsAgentWorldbookRuntimeEnabled.mockReturnValue(true);
  mockRecoverAgentWorldbookAfterFailure.mockImplementation(async (_error: unknown, options: any) => {
    options.reportWarning?.('Agent 世界书处理失败；普通剧情继续。');
  });
  mockResolveAgentWorldbookFilterAvailability.mockResolvedValue({
    available: false,
    reason: 'not_agent_mode',
    configuredMode: 'disabled',
    control: null,
    configSource: 'default',
    skillCount: 0,
    bookNames: [],
    skillMetas: [],
  });
});

describe('willPlotUseMainApiGenerateRaw_ACU', () => {
  it.each([
    ['custom', false, false, false],
    ['custom', false, true, false],
    ['custom', true, false, true],
    ['custom', true, true, false],
    ['tavern', false, false, true],
    ['tavern', false, true, false],
    ['tavern', true, false, true],
    ['tavern', true, true, false],
  ])('模式=%s useMainApi=%s CC可用=%s 时 generateRaw 预判=%s', (apiMode, useMainApi, ccAvailable, expected) => {
    mockMainChatCompletionAvailable.mockReturnValue(ccAvailable as boolean);
    mockGetApiConfigByPreset.mockReturnValue({ apiMode, apiConfig: { useMainApi } });
    expect(willPlotUseMainApiGenerateRaw_ACU()).toBe(expected);
  });

  it('读取预设失败时不登记不存在的宿主生成', () => {
    mockSettings.apiMode = 'custom';
    mockSettings.apiConfig = { useMainApi: true };
    mockGetApiConfigByPreset.mockImplementation(() => {
      throw new Error('preset broken');
    });
    expect(willPlotUseMainApiGenerateRaw_ACU()).toBe(false);
  });

  it('悬挂任务预设不会按回退渠道登记计数', () => {
    mockGetApiConfigByPreset.mockReturnValue({ apiMode: 'tavern', apiConfig: {}, resolved: false });
    expect(willPlotUseMainApiGenerateRaw_ACU('ghost')).toBe(false);
  });
});

describe('getWorldbookContentForPlot_ACU', () => {
  it('apiSettings 为空时返回空字符串', async () => {
    await expect(getWorldbookContentForPlot_ACU(null as any, '用户输入')).resolves.toBe('');
    expect(mockBuildCombinedWorldbookContentByStrategy).not.toHaveBeenCalled();
  });

  it('手动模式会去重书名，并把过滤/选择回调正确传给聚合器', async () => {
    mockGetChatArray.mockReturnValue([
      { mes: '旧消息1' },
      { mes: '旧消息2' },
      { mes: '旧消息3' },
    ]);

    const result = await getWorldbookContentForPlot_ACU(
      {
        contextTurnCount: 2,
        plotWorldbookConfig: {
          source: 'manual',
          manualSelection: ['书A', '书A', '书B'],
          enabledEntries: {
            书A: [1],
          },
        },
      },
      '当前输入',
      '附加剧情',
    );

    expect(result).toBe('世界书内容');
    expect(mockBuildCombinedWorldbookContentByStrategy).toHaveBeenCalledTimes(1);

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.bookNames).toEqual(['书A', '书B']);
    expect(options.baseScanText).toContain('旧消息2');
    expect(options.baseScanText).toContain('旧消息3');
    expect(options.baseScanText).toContain('当前输入');
    expect(options.baseScanText).toContain('附加剧情');

    expect(options.includeEntry({ normalizedComment: 'TavernDB-ACU-OutlineTable-1' })).toBe(false);
    expect(options.includeEntry({ normalizedComment: 'TavernDB-ACU-CustomExport-纪要索引-1' })).toBe(false);
    expect(options.includeEntry({ normalizedComment: '普通条目', blocked: true, rawComment: '普通条目' })).toBe(false);
    expect(options.includeEntry({ normalizedComment: 'TavernDB-ACU-自动生成条目', blocked: true })).toBe(true);

    expect(options.isSelected({ bookName: '书A', uid: 1, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '书A', uid: 2, normalizedComment: '普通条目' })).toBe(false);
    expect(options.isSelected({ bookName: '书A', uid: 2, normalizedComment: '普通条目', enabled: true, _acuPreTakeoverSnapshotHit: true })).toBe(true);
    expect(options.isSelected({ bookName: '书B', uid: 9, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '书A', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
    expect(options.entryStateView).toBe('pre_takeover');
    expect(options.entryStateSnapshot).toEqual(expect.objectContaining({ active: false }));
    expect(options.entryStateSnapshotSignature).toBe('signature:["Agent书"]');
  });


  it('旧数组参数存在 Agent 绿灯时保持 agent-controlled 兼容语义', async () => {
    await getWorldbookContentForPlot_ACU(
      { plotWorldbookConfig: { source: 'manual', manualSelection: ['书A'] } },
      '当前输入',
      '',
      [{ bookName: '书A', uid: 7, reason: '正文需要' }],
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    const greenlightEntry = { bookName: '书A', uid: 7, comment: 'TavernDB-ACU-AgentGreenlight-元数据', content: '剧情推进绿灯正文', normalizedComment: 'TavernDB-ACU-OutlineTable-1', blocked: true, rawComment: '被屏蔽绿灯' };
    const normalEntry = { bookName: '书A', uid: 8, comment: '普通条目', content: '普通正文', normalizedComment: '普通条目', blocked: false };
    const controlledEntry = { bookName: '书A', uid: 10, comment: '受控条目\n<!-- ACU_SKILL_META_START\n{"version":1,"description":"受控","triggerWhen":"触发","tk":1}\nACU_SKILL_META_END -->', content: '受控正文', normalizedComment: '受控条目', blocked: false };
    const dbGeneratedEntry = { bookName: '书A', uid: 9, comment: 'TavernDB-ACU-自动生成条目', content: '未被 Agent 放行的自动生成正文', normalizedComment: 'TavernDB-ACU-自动生成条目', enabled: true, blocked: false };
    expect(options.includeEntry(greenlightEntry)).toBe(true);
    expect(options.forceIncludeEntry(greenlightEntry)).toBe(true);
    expect(options.isSelected(greenlightEntry)).toBe(true);
    expect(options.isSelected(normalEntry)).toBe(true);
    expect(options.isSelected(controlledEntry)).toBe(false);
    expect(options.isSelected(dbGeneratedEntry)).toBe(true);
    expect(options.formatEntry(greenlightEntry)).toBe('剧情推进绿灯正文');
    expect(options.formatEntry(greenlightEntry)).not.toContain('TavernDB-ACU-AgentGreenlight');
    expect(options.formatEntry(greenlightEntry)).not.toContain('#');
    expect(options.formatEntry(normalEntry)).toBe('普通正文');
    expect(options.formatEntry(normalEntry)).not.toContain('普通条目');
    expect(options.formatEntry(normalEntry)).not.toContain('#');
    expect(options.includeEntry({ bookName: '书A', uid: 8, normalizedComment: 'TavernDB-ACU-OutlineTable-1', blocked: true })).toBe(false);
    expect(options.entryStateView).toBe('live');
    expect(options.entryStateSnapshot).toBeUndefined();
  });

  it('normal 模式即使传入绿灯也保持普通世界书选择语义', async () => {
    await getWorldbookContentForPlot_ACU(
      {
        plotWorldbookConfig: {
          source: 'manual',
          manualSelection: ['书A'],
          enabledEntries: { 书A: [1] },
        },
      },
      '当前输入',
      '',
      { agentMode: 'normal', agentGreenlights: [{ bookName: '书A', uid: 7, reason: '不应接管' }] },
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.isSelected({ bookName: '书A', uid: 1, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '书A', uid: 2, normalizedComment: '普通条目' })).toBe(false);
    expect(options.isSelected({ bookName: '书A', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
  });

  it('agent-controlled 模式绿灯为空时仍读取未接管普通条目，但排除受 Agent 控制条目', async () => {
    await getWorldbookContentForPlot_ACU(
      {
        plotWorldbookConfig: {
          source: 'manual',
          manualSelection: ['书A'],
          enabledEntries: { 书A: [1] },
        },
      },
      '当前输入',
      '',
      { agentMode: 'agent-controlled', agentGreenlights: [] },
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    const controlledEntry = { bookName: '书A', uid: 3, comment: '受控条目\n<!-- ACU_SKILL_META_START\n{"version":1,"description":"受控","triggerWhen":"触发","tk":1}\nACU_SKILL_META_END -->', normalizedComment: '受控条目' };
    expect(options.isSelected({ bookName: '书A', uid: 1, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '书A', uid: 2, normalizedComment: '普通条目' })).toBe(false);
    expect(options.isSelected({ bookName: '书A', uid: 2, normalizedComment: '普通条目', enabled: true, _acuPreTakeoverSnapshotHit: true })).toBe(false);
    expect(options.isSelected(controlledEntry)).toBe(false);
    expect(options.isSelected({ bookName: '书A', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
    expect(options.forceIncludeEntry({ bookName: '书A', uid: 1, normalizedComment: '普通条目' })).toBe(false);
    expect(options.entryStateView).toBe('live');
    expect(mockResolvePreTakeoverSnapshot).not.toHaveBeenCalled();
  });

  it('normal 模式 hydration 持久化快照，并使用同一快照的签名', async () => {
    const snapshot = {
      active: true,
      selectionSignature: 'signature:["Agent书"]',
      createdAt: 1,
      books: { Agent书: [{ uid: 1, previousEnabled: true, previousKeys: ['触发'], previousType: 'selective' }] },
    };
    mockResolvePreTakeoverSnapshot.mockResolvedValue({ snapshot, expectedSignature: 'signature:["Agent书"]' });

    await getWorldbookContentForPlot_ACU(
      { plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] } },
      '当前输入',
      '',
      { agentMode: 'normal' },
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.bookNames).toEqual(['剧情书']);
    expect(options.entryStateView).toBe('pre_takeover');
    expect(options.entryStateSnapshot).toBe(snapshot);
    expect(options.entryStateSnapshotSignature).toBe('signature:["Agent书"]');
    expect(mockResolvePreTakeoverSnapshot).toHaveBeenCalledTimes(1);
  });

  it('normal 模式 hydration 失败时回退原生收集且不记录宿主正文', async () => {
    const sensitiveText = '用户输入、提示词和世界书正文都不能泄露';
    mockResolvePreTakeoverSnapshot.mockRejectedValue(new Error(sensitiveText));

    await expect(getWorldbookContentForPlot_ACU(
      { plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] } },
      '当前输入',
      '',
      { agentMode: 'normal' },
    )).resolves.toBe('世界书内容');
    expect(mockBuildCombinedWorldbookContentByStrategy).toHaveBeenCalledTimes(1);
    expect(mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0].entryStateView).toBe('live');
    expect(JSON.stringify([mockLogWarn.mock.calls, mockLogError.mock.calls])).not.toContain(sensitiveText);
  });


  it('Agent 上下文参数未显式配置时继续使用旧 contextTurnCount', async () => {
    mockGetChatArray.mockReturnValue([
      { mes: '旧消息1' },
      { mes: '旧消息2' },
      { mes: '旧消息3' },
      { mes: '旧消息4' },
    ]);

    await getWorldbookContentForPlot_ACU(
      {
        contextTurnCount: 3,
        agentWorldbookControl: {
          contextSettingsConfigured: false,
          contextSettings: { plotWorldbookScanMessageLimit: 1 },
        },
        plotWorldbookConfig: {
          source: 'manual',
          manualSelection: ['书A'],
        },
      },
      '当前输入',
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.baseScanText).not.toContain('旧消息1');
    expect(options.baseScanText).toContain('旧消息2');
    expect(options.baseScanText).toContain('旧消息3');
    expect(options.baseScanText).toContain('旧消息4');
    expect(options.baseScanText).toContain('当前输入');
  });

  it('Agent 上下文参数显式配置后使用 plotWorldbookScanMessageLimit', async () => {
    mockGetChatArray.mockReturnValue([
      { mes: '旧消息1' },
      { mes: '旧消息2' },
      { mes: '旧消息3' },
      { is_user: false, mes: '等待占位', _qrf_plot_pending_placeholder: true },
    ]);

    await getWorldbookContentForPlot_ACU(
      {
        contextTurnCount: 3,
        agentWorldbookControl: {
          contextSettingsConfigured: true,
          contextSettings: { plotWorldbookScanMessageLimit: 1 },
        },
        plotWorldbookConfig: { source: 'manual', manualSelection: ['书A'] },
      },
      '当前输入',
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.baseScanText).not.toContain('旧消息1');
    expect(options.baseScanText).not.toContain('旧消息2');
    expect(options.baseScanText).toContain('旧消息3');
    expect(options.baseScanText).toContain('当前输入');
    expect(options.baseScanText).not.toContain('等待占位');
  });

  it('角色模式会合并 primary 和 additional 世界书并去重', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: '主书',
      additional: ['副书', '主书'],
      orderedNames: ['主书', '副书'],
      apiSource: 'getCharWorldbookNames',
    });

    const result = await getWorldbookContentForPlot_ACU(
      { plotWorldbookConfig: { source: 'character' } },
      '继续推进',
    );

    expect(result).toBe('世界书内容');
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledWith();
    expect(mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0].bookNames).toEqual(['主书', '副书']);
  });

  it('角色世界书读取失败时转换为安全严格读取错误', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error('读取失败'));

    await expect(
      getWorldbookContentForPlot_ACU({ plotWorldbookConfig: { source: 'character' } }, '继续推进'),
    ).rejects.toMatchObject({
      name: 'StrictLorebookReadError_ACU',
      status: 'read_failed',
      source: 'plot_runtime',
      validationPolicy: 'trusted_direct',
      failedBooks: [],
    });
  });

  it('没有任何可用世界书时直接返回空字符串', async () => {
    const result = await getWorldbookContentForPlot_ACU(
      {
        plotWorldbookConfig: {
          source: 'manual',
          manualSelection: [],
        },
      },
      '继续推进',
    );

    expect(result).toBe('');
    expect(mockBuildCombinedWorldbookContentByStrategy).not.toHaveBeenCalled();
  });

  it('将 $9 与表名 resolver 的 collector 筛选选项完整透传，并保留旧调用默认值', async () => {
    const excludeEntry = vi.fn((entry: any) => entry.uid === 9);
    const entryScope = vi.fn((entry: any) => entry.uid === 7);

    await getWorldbookContentForPlot_ACU(
      { plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] } },
      '当前输入',
      '任务标签内容',
      { excludeEntry, entryScope, includeGeneratedEntries: true },
    );

    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.excludeEntry).toBe(excludeEntry);
    expect(options.entryScope).toBe(entryScope);
    expect(options.includeGeneratedEntries).toBe(true);
    expect(options.baseScanText).toContain('任务标签内容');
  });
});

describe('resolveCharacterLorebookNamesStable_ACU', () => {
  it('稳定作用域下首次成功只读取一次，并使用 gateway 标准化书名', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: '主书',
      additional: ['副书'],
      orderedNames: ['主书', '副书'],
      apiSource: 'getCharWorldbookNames',
    });

    await expect(resolveCharacterLorebookNamesStable_ACU()).resolves.toEqual(['主书', '副书']);
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).not.toHaveBeenCalled();
  });

  it('明确 not-found 且作用域稳定时只重试一次', async () => {
    mockGetCurrentCharacterWorldbookBinding
      .mockRejectedValueOnce(new Error('worldbook not found'))
      .mockResolvedValueOnce({ primary: '恢复书', additional: [], orderedNames: ['恢复书'], apiSource: 'getCharWorldbookNames' });

    await expect(resolveCharacterLorebookNamesStable_ACU()).resolves.toEqual(['恢复书']);
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(2);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).toHaveBeenCalledWith(300, undefined);
  });

  it('连续 not-found 后抛出，且日志不复制宿主错误正文', async () => {
    const sensitiveText = '用户输入、提示词和世界书正文都不能泄露';
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error(`worldbook not found: ${sensitiveText}`));

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toThrow(sensitiveText);
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(2);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      '[剧情推进][世界书] 角色绑定世界书读取失败，已达到重试上限。',
      expect.objectContaining({ attempt: 2, error: { category: 'unknown' } }),
    );
    expect(JSON.stringify(mockLogWarn.mock.calls)).not.toContain(sensitiveText);
  });

  it('非 not-found 错误不重试', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error('permission denied'));

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toThrow('permission denied');
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).not.toHaveBeenCalled();
  });

  it('第二次读取转为非 not-found 错误时直接抛出', async () => {
    mockGetCurrentCharacterWorldbookBinding
      .mockRejectedValueOnce(new Error('worldbook not found'))
      .mockRejectedValueOnce(new Error('permission denied'));

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toThrow('permission denied');
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(2);
  });

  it('重试等待后作用域变化时不执行第二次读取', async () => {
    const initialScope = { chatId: 'chat-1', characterId: '1', isolationKey: '', reliable: true };
    const changedScope = { chatId: 'chat-2', characterId: '1', isolationKey: '', reliable: true };
    mockCapturePlotRuntimeScope
      .mockReturnValueOnce(initialScope)
      .mockReturnValueOnce(initialScope)
      .mockReturnValueOnce(changedScope);
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error('worldbook not found'));

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toMatchObject({ name: 'CharacterLorebookScopeChangedError_ACU' });
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['character', { chatId: 'chat-1', characterId: '2', isolationKey: '', reliable: true }],
    ['isolation', { chatId: 'chat-1', characterId: '1', isolationKey: 'isolated', reliable: true }],
  ])('重试等待后 %s 作用域变化时不执行第二次读取', async (_dimension, changedScope) => {
    const initialScope = { chatId: 'chat-1', characterId: '1', isolationKey: '', reliable: true };
    mockCapturePlotRuntimeScope
      .mockReturnValueOnce(initialScope)
      .mockReturnValueOnce(initialScope)
      .mockReturnValueOnce(changedScope);
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error('worldbook not found'));

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toMatchObject({ name: 'CharacterLorebookScopeChangedError_ACU' });
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
  });

  it('重试等待被 Abort 中止时不执行第二次读取', async () => {
    const controller = new AbortController();
    mockAbortControllerRef.value = controller;
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(new Error('worldbook not found'));
    mockAbortableDelay.mockImplementationOnce(async () => {
      controller.abort();
    });

    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toThrow('TaskAbortedByUser');
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).toHaveBeenCalledWith(300, controller.signal);
  });

  it('不可靠 scope 仍允许首次读取，但明确 not-found 不重试', async () => {
    const unreliableScope = { chatId: null, characterId: null, isolationKey: '', reliable: false };
    mockCapturePlotRuntimeScope.mockReturnValue(unreliableScope);
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({ primary: '初始化书', additional: [], orderedNames: ['初始化书'], apiSource: 'getCharWorldbookNames' });

    await expect(resolveCharacterLorebookNamesStable_ACU()).resolves.toEqual(['初始化书']);
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);

    mockGetCurrentCharacterWorldbookBinding.mockReset().mockRejectedValue(new Error('worldbook not found'));
    await expect(resolveCharacterLorebookNamesStable_ACU()).rejects.toThrow('worldbook not found');
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).not.toHaveBeenCalled();
  });
});

describe('getAgentControlledWorldbookEntriesForFinalPrompt_ACU', () => {
  it('最终提示词受控目录排除带首尾空白的 constant 条目', async () => {
    await getAgentControlledWorldbookEntriesForFinalPrompt_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['书A'],
      },
    });

    expect(mockCollectCombinedWorldbookEntriesByStrategy).toHaveBeenCalledTimes(1);
    const options = mockCollectCombinedWorldbookEntriesByStrategy.mock.calls[0][0];
    expect(options.bookNames).toEqual(['书A']);
    expect(options.includeConstantEntriesInBaseScan).toBe(false);

    expect(options.includeEntry({
      type: ' CONSTANT ',
      keys: ['应由酒馆常驻注入'],
      comment: '带空白的常量条目',
    })).toBe(false);
    expect(options.includeEntry({
      type: 'normal',
      keys: ['可由 Agent 控制'],
      comment: '普通条目',
    })).toBe(true);
    expect(options.includeEntry({
      type: 'normal',
      keys: ['数据库生成条目'],
      comment: 'TavernDB-ACU-OutlineTable-1',
    })).toBe(false);
  });

  it('Agent 控制范围条目收集失败时返回空数组且不记录宿主正文', async () => {
    const sensitiveText = '用户输入、提示词和世界书正文都不能泄露';
    mockCollectCombinedWorldbookEntriesByStrategy.mockRejectedValue(new Error(sensitiveText));

    await expect(getAgentControlledWorldbookEntriesForFinalPrompt_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['书A'] },
    })).resolves.toEqual([]);

    expect(mockLogError).toHaveBeenCalledWith('[剧情推进] 处理 Agent 控制范围正文世界书条目时发生错误:', expect.objectContaining({
      phase: 'process_agent_controlled_entries',
      error: { category: 'unknown' },
    }));
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain(sensitiveText);
  });

  it('存在 agentWorldbookControl.worldbookScope（manual）时优先使用 Agent 自身手动书单，不受 plotWorldbookConfig 影响', async () => {
    await getAgentControlledWorldbookEntriesForFinalPrompt_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['剧情推进书A'],
      },
      agentWorldbookControl: {
        enabled: true,
        mode: 'agent',
        worldbookScope: {
          source: 'manual',
          manualSelection: ['Agent书1', 'Agent书2', 'Agent书1'],
        },
      },
    });

    expect(mockCollectCombinedWorldbookEntriesByStrategy).toHaveBeenCalledTimes(1);
    const options = mockCollectCombinedWorldbookEntriesByStrategy.mock.calls[0][0];
    expect(options.bookNames).toEqual(['Agent书1', 'Agent书2']);
    expect(mockGetCurrentCharacterWorldbookBinding).not.toHaveBeenCalled();
  });

  it('存在 agentWorldbookControl.worldbookScope（character）时忽略 plotWorldbookConfig 手动书单，改用角色绑定世界书', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: '角色主书',
      additional: ['角色附加书'],
      orderedNames: ['角色主书', '角色附加书'],
      apiSource: 'getCharWorldbookNames',
    });

    await getAgentControlledWorldbookEntriesForFinalPrompt_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['仅剧情推进书'],
      },
      agentWorldbookControl: {
        enabled: true,
        mode: 'agent',
        worldbookScope: {
          source: 'character',
          manualSelection: [],
        },
      },
    });

    expect(mockCollectCombinedWorldbookEntriesByStrategy).toHaveBeenCalledTimes(1);
    const options = mockCollectCombinedWorldbookEntriesByStrategy.mock.calls[0][0];
    expect(options.bookNames).toEqual(['角色主书', '角色附加书']);
  });

  it('存在 agentWorldbookControl.worldbookScope（manual 且空书单）时不回退读取 plotWorldbookConfig', async () => {
    const entries = await getAgentControlledWorldbookEntriesForFinalPrompt_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['不应被误读的剧情书'],
      },
      agentWorldbookControl: {
        enabled: true,
        mode: 'agent',
        worldbookScope: {
          source: 'manual',
          manualSelection: [],
        },
      },
    });

    expect(entries).toEqual([]);
    expect(mockCollectCombinedWorldbookEntriesByStrategy).not.toHaveBeenCalled();
  });
});

describe('runPlotTasksRuntime_ACU', () => {
  it.each(['Lorebook permission denied', 'host setLorebookEntries rejected'])('普通剧情不调用前置清理：%s 不影响任务', async message => {
    mockIsAgentWorldbookRuntimeEnabled.mockReturnValue(false);
    mockClearFinalGenerationGreenlights.mockRejectedValue(new Error(message));
    const plotSettings = {
      tasks: [{
        id: 'ordinary-task', name: '普通剧情', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '推进剧情' }],
      }],
    };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.finalMessage).toBe('最终注入消息');
    expect(mockClearFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
    expect(mockWriteFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mockResolveAgentWorldbookFilterAvailability).not.toHaveBeenCalled();
    expect(mockRunAgentDecisionForPlot).not.toHaveBeenCalled();
    expect(mockRecoverAgentWorldbookAfterFailure).not.toHaveBeenCalled();
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
  });

  it('Agent availability discovery 失败时独立恢复，普通剧情继续', async () => {
    mockResolveAgentWorldbookFilterAvailability.mockRejectedValue(new Error('Lorebook response malformed'));
    const reportWarning = vi.fn();
    const plotSettings = {
      tasks: [{
        id: 'preflight-availability-fail', name: 'Agent 可用性失败', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '继续普通剧情' }],
      }],
    };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { reportWarning });
    expect(result.finalMessage).toBe('最终注入消息');
    expect(mockClearFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mockRunAgentDecisionForPlot).not.toHaveBeenCalled();
    expect(mockRecoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
    expect(reportWarning).toHaveBeenCalledTimes(1);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockSavePlotToLatestMessage).toHaveBeenCalled();
    expect(mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0].entryStateView).toBe('live');
    expect(mockResolvePreTakeoverSnapshot).not.toHaveBeenCalled();
  });

  it.each([
    ['中文符号点数字', '部落生活 - 2026.08@记录'],
    ['全角与组合 Unicode', 'ワールドブック・記録（2026年08月）'],
    ['纯中文', '普通世界书'],
  ])('名称兼容矩阵：%s 作为角色世界书名不被清洗、拒绝或误当正则', async (_label, bookName) => {
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: bookName,
      additional: [],
      orderedNames: [bookName],
      apiSource: 'getCharWorldbookNames',
    });
    const plotSettings = {
      plotWorldbookConfig: { source: 'character' },
      tasks: [{
        id: 'unicode-name-task', name: 'Unicode 名称', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '按角色绑定读取世界书' }],
      }],
    };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.successfulResults).toHaveLength(1);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    const strictCalls = mockGetLorebookEntriesStrict.mock.calls;
    const bookNamesPassed = strictCalls.map((call: any[]) => call[0]).flat();
    expect(bookNamesPassed).toContain(bookName);
    expect(bookNamesPassed.every(name => String(name) === bookName)).toBe(true);
  });

  it('没有启用任务时返回空结果，并确保兼容处理被调用', async () => {
    const plotSettings = {
      tasks: [],
    };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockEnsurePlotTasksCompat).toHaveBeenCalledWith(plotSettings, { syncLegacy: true });
    expect(result).toEqual({
      finalMessage: null,
      successfulResults: [],
      failedResults: [],
      aggregatedTags: new Map(),
      enabledTaskCount: 0,
    });
    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
  });

  it('入口存在残留 pending 时调用 flush 补写，且不阻断本轮任务', async () => {
    mockTempPlotToSaveRef.value = { content: '旧剧情', userInputHash: 'hash_旧' };
    mockFlushPlotPendingSave.mockResolvedValue({ status: 'committed', targetIndex: 0 });
    const plotSettings = { tasks: [] };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockFlushPlotPendingSave).toHaveBeenCalledTimes(1);
    // flush 不阻断本轮推进：任务照常执行
    expect(result.enabledTaskCount).toBe(0);
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
  });

  it('入口 flush 返回 failed 时仍继续本轮任务，不抛错', async () => {
    mockTempPlotToSaveRef.value = { content: '旧剧情', userInputHash: 'hash_旧' };
    mockFlushPlotPendingSave.mockResolvedValue({ status: 'failed', reason: 'host_save_failed', error: new Error('保存失败') });
    const plotSettings = { tasks: [] };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockFlushPlotPendingSave).toHaveBeenCalledTimes(1);
    expect(result.enabledTaskCount).toBe(0);
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
  });

  it('入口 flush 抛异常时被捕获，本轮任务继续', async () => {
    mockTempPlotToSaveRef.value = { content: '旧剧情', userInputHash: 'hash_旧' };
    mockFlushPlotPendingSave.mockRejectedValue(new Error('flush 内部异常'));
    const plotSettings = { tasks: [] };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockFlushPlotPendingSave).toHaveBeenCalledTimes(1);
    expect(result.enabledTaskCount).toBe(0);
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenCalledWith([]);
  });

  it('无残留 pending 时不调用 flush', async () => {
    mockTempPlotToSaveRef.value = null;
    const plotSettings = { tasks: [] };

    await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockFlushPlotPendingSave).not.toHaveBeenCalled();
  });

  it.each([false, true])('按 stage/order 执行并保存到 user，排除真实 AI 占位（已有 user=%s）', async hasExistingUserMessage => {
    if (hasExistingUserMessage) {
      mockGetChatArray.mockReturnValue([
        { is_user: false, mes: '历史回复1' },
        { is_user: false, mes: '历史回复2' },
        { is_user: true, mes: '当前输入' },
        { is_user: false, mes: '等待占位', _qrf_plot_pending_placeholder: true },
      ]);
      mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
        available: true,
        control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      });
    }
    const plotSettings = {
      tasks: [
        {
          id: 'task-c',
          name: '任务C',
          stage: 2,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-2-task-c' }],
        },
        {
          id: 'task-b',
          name: '任务B',
          stage: 1,
          order: 2,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-task-b' }],
        },
        {
          id: 'task-a',
          name: '任务A',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-task-a' }],
        },
      ],
    };

    mockCallApiWithPlotPreset
      .mockResolvedValueOnce('结果A')
      .mockResolvedValueOnce('结果B')
      .mockResolvedValueOnce('结果C');

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { hasExistingUserMessage });

    expect(result.finalMessage).toBe('最终注入消息');
    expect(result.successfulResults).toHaveLength(3);
    expect(result.failedResults).toHaveLength(0);
    expect(result.enabledTaskCount).toBe(3);

    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toBe('stage-1-task-a');
    expect(mockCallApiWithPlotPreset.mock.calls[1][0][0].content).toBe('stage-1-task-b');
    expect(mockCallApiWithPlotPreset.mock.calls[2][0][0].content).toBe('stage-2-task-c');

    expect(mockSetTempPlotToSave).toHaveBeenCalledWith(expect.objectContaining({
      content: '保存的剧情内容',
      userInputHash: 'hash_当前输入',
      userInputText: '当前输入',
      targetStartIndex: hasExistingUserMessage ? 2 : mockGetChatArray().length,
      finalMessageHash: 'hash_最终注入消息',
      chatId: 'test-chat',
      taskResults: expect.arrayContaining([
        expect.objectContaining({ taskId: 'task-a', success: true, rawResponse: '结果A' }),
        expect.objectContaining({ taskId: 'task-b', success: true, rawResponse: '结果B' }),
        expect.objectContaining({ taskId: 'task-c', success: true, rawResponse: '结果C' }),
      ]),
    }));
    expect(mockSavePlotToLatestMessage).toHaveBeenCalledWith(true);
    if (hasExistingUserMessage) {
      const context = mockRunAgentDecisionForPlot.mock.calls[0][0].sharedContext;
      expect(context.recentContextMessages).toEqual([
        { is_user: false, mes: '历史回复1' },
        { is_user: false, mes: '历史回复2' },
      ]);
    }
  });


  it('严格世界书读取失败时保留分类并阻断 API 调用', async () => {
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'read_failed',
      source: 'manual_validation',
      validationPolicy: 'validate_list',
      runId: 'manual-run',
      entriesByBook: {},
      invalidBookNames: [],
      failedBookNames: ['剧情书'],
      failedBooks: [{ bookName: '剧情书', errorCategory: 'unknown' }],
      staleBookNames: [],
    });

    await expect(runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'strict-read-failure', name: '严格读取失败', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '必须读取世界书' }],
      }],
    }, '当前输入')).rejects.toMatchObject({
      name: 'StrictLorebookReadError_ACU', status: 'read_failed',
      failedBooks: [{ bookName: '剧情书', errorCategory: 'unknown' }],
    });

    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockGetLorebookEntriesStrict).toHaveBeenCalledWith(['剧情书'], expect.objectContaining({
      source: 'manual_validation',
      validationPolicy: 'validate_list',
    }));
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
  });

  it('手动选择包含失效世界书时拒绝选择并阻断任务', async () => {
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'invalid_selection',
      source: 'manual_validation',
      validationPolicy: 'validate_list',
      runId: 'manual-invalid-run',
      entriesByBook: {},
      invalidBookNames: ['残留配置书'],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: [],
    });

    await expect(runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['残留配置书'] },
      tasks: [{
        id: 'invalid-manual-selection', name: '失效手动选择', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '必须读取世界书' }],
      }],
    }, '当前输入')).rejects.toMatchObject({
      name: 'StrictLorebookReadError_ACU', status: 'invalid_selection',
      invalidBookNames: ['残留配置书'],
    });

    expect(mockGetLorebookEntriesStrict).toHaveBeenCalledWith(['残留配置书'], expect.objectContaining({
      source: 'manual_validation',
      validationPolicy: 'validate_list',
    }));
    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['权限错误', new Error('permission denied')],
    ['能力缺失', Object.assign(new Error('CharacterWorldbookApiUnavailableError_ACU'), { name: 'CharacterWorldbookApiUnavailableError_ACU' })],
    ['宿主契约错误', Object.assign(new Error('CharacterWorldbookBindingContractError_ACU'), { name: 'CharacterWorldbookBindingContractError_ACU' })],
    ['未知错误', new Error('host response malformed')],
  ])('角色绑定%s时阻断 AI 调用', async (_label, error) => {
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(error);

    await expect(runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'character' },
      tasks: [{
        id: 'character-binding-failure', name: '角色绑定失败', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '必须读取角色世界书' }],
      }],
    }, '当前输入')).rejects.toMatchObject({
      name: 'StrictLorebookReadError_ACU', status: 'read_failed',
      source: 'plot_runtime', validationPolicy: 'trusted_direct',
    });

    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['AbortError', Object.assign(new Error('request aborted'), { name: 'AbortError' })],
    ['TaskAbortedByUser', new Error('TaskAbortedByUser')],
  ])('角色 binding %s 时拒绝迟到结果并停止后续调用', async (_label, error) => {
    mockGetCurrentCharacterWorldbookBinding.mockRejectedValue(error);

    const request = runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'character' },
      tasks: [{
        id: 'character-binding-aborted', name: '角色绑定取消', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '必须读取角色世界书' }],
      }],
    }, '当前输入');
    await expect(request).rejects.toMatchObject({ name: error.name, message: error.message });
    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
  });

  it('角色绑定读取后 scope 变化时保留终态并停止任务', async () => {
    const stableScope = { chatId: 'chat-1', characterId: '1', isolationKey: '', reliable: true };
    const changedScope = { chatId: 'chat-2', characterId: '1', isolationKey: '', reliable: true };
    mockCapturePlotRuntimeScope
      .mockReturnValueOnce(stableScope)
      .mockReturnValueOnce(stableScope)
      .mockReturnValueOnce(stableScope)
      .mockReturnValueOnce(changedScope);
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: '剧情书', additional: [], orderedNames: ['剧情书'], apiSource: 'getCharWorldbookNames',
    });

    await expect(runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'character' },
      tasks: [{
        id: 'character-binding-scope-changed', name: '角色绑定作用域变化', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '必须读取角色世界书' }],
      }],
    }, '当前输入')).rejects.toMatchObject({
      name: 'StrictLorebookReadError_ACU', status: 'scope_changed',
      source: 'plot_runtime', validationPolicy: 'trusted_direct',
    });

    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
  });

  it('角色绑定与同 stage 的 $1/$9 共享同一个请求读取上下文', async () => {
    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({ primary: '主书', additional: ['副书'], orderedNames: ['主书', '副书'], apiSource: 'getCharWorldbookNames' });
    const result = await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'character' },
      tasks: [
        { id: 'shared-a', name: '共享A', stage: 1, order: 1, maxRetries: 1, promptGroup: [{ role: 'user', content: '$1 / $9' }] },
        { id: 'shared-b', name: '共享B', stage: 1, order: 2, maxRetries: 1, promptGroup: [{ role: 'user', content: '$1 / $9' }] },
      ],
    }, '当前输入');

    const strictCalls = mockGetLorebookEntriesStrict.mock.calls;
    const readContext = strictCalls[0]?.[1]?.context;
    expect(result.successfulResults).toHaveLength(2);
    expect(mockGetCurrentCharacterWorldbookBinding).toHaveBeenCalledTimes(1);
    expect(strictCalls).toHaveLength(4);
    expect(strictCalls.every((call: any[]) => call[1]?.context === readContext)).toBe(true);
    expect(readContext.bookEntriesPromises.size).toBe(0);
  });

  it('表名索引严格读取失败时不调用 AI、不保存并阻断后续阶段', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
    };
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'read_failed',
      source: 'plot_table_index',
      validationPolicy: 'validate_list',
      runId: 'table-index-run',
      entriesByBook: {},
      invalidBookNames: [],
      failedBookNames: ['剧情书'],
      failedBooks: [{ bookName: '剧情书', errorCategory: 'unknown' }],
      staleBookNames: [],
    });

    const result = await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: [] },
      tasks: [{
        id: 'table-read-failure', name: '表名读取失败', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '表={{关系档案}}' }],
      }],
    }, '当前输入');

    expect(mockGetLorebookEntriesStrict).toHaveBeenCalledWith([], expect.objectContaining({
      source: 'plot_table_index',
      validationPolicy: 'validate_list',
      notFoundPolicy: 'isolate_stale',
    }));
    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
    expect(result.successfulResults).toHaveLength(0);
    expect(result.failedResults).toHaveLength(1);
    expect(result.abortedByStageFailure).toBe(true);
    expect(result.apiRetriesExhausted).not.toBe(true);
  });

  it.each(['success', 'not_written', 'exception'])('Agent 本轮开关应用结果=%s，失败独立恢复且剧情继续', async outcome => {
    const finalGreenlights = [{ bookName: '剧情书', uid: 12, reason: '正文需要' }];
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'available',
      configuredMode: 'agent',
      control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      configSource: 'worldbook',
      skillCount: 1,
      bookNames: ['剧情书'],
      skillMetas: [{ bookName: '剧情书', uid: 12, skillMeta: { description: '正文需要', triggerWhen: '正文生成' } }],
      configBookName: '剧情书',
      writableBookName: '剧情书',
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true,
      taskPlan: [],
      plotGreenlights: {},
      finalGenerationGreenlights: finalGreenlights,
      effectiveTasks: [
        {
          id: 'task-a',
          name: '任务A',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-task-a' }],
        },
      ],
    });

    const reportWarning = vi.fn();
    if (outcome === 'exception') {
      mockWriteFinalGenerationGreenlights.mockRejectedValueOnce(new Error('绿灯快照恢复失败'));
    } else {
      mockWriteFinalGenerationGreenlights.mockResolvedValueOnce(outcome === 'success');
    }
    const operation = runPlotTasksRuntime_ACU({ tasks: [{ id: 'task-a', name: '任务A', stage: 1, order: 1, maxRetries: 1, promptGroup: [{ role: 'user', content: 'stage-1-task-a' }] }] }, '当前输入', { reportWarning });
    const result = await operation;
    expect(result.finalMessage).toBe('最终注入消息');
    expect(result.successfulResults).toHaveLength(1);
    expect(result.apiRetriesExhausted).not.toBe(true);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockSavePlotToLatestMessage).toHaveBeenCalled();
    if (outcome === 'success') {
      expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith(finalGreenlights);
      expect(mockRecoverAgentWorldbookAfterFailure).not.toHaveBeenCalled();
      expect(reportWarning).not.toHaveBeenCalled();
    } else {
      expect(mockSetPendingFinalGenerationGreenlights).not.toHaveBeenCalledWith(finalGreenlights);
      expect(mockRecoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
      expect(mockRecoverAgentWorldbookAfterFailure.mock.calls[0][1]).toMatchObject({
        assertCurrent: mockWriteFinalGenerationGreenlights.mock.calls[0][1].assertCurrent,
        expectedRevision: 1,
      });
      expect(reportWarning).toHaveBeenCalledTimes(1);
      expect(mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0].entryStateView).toBe('live');
      expect(mockResolvePreTakeoverSnapshot).not.toHaveBeenCalled();
    }
    expect(mockClearFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mockWriteFinalGenerationGreenlights).toHaveBeenCalledWith(finalGreenlights, {
      assertCurrent: expect.any(Function), expectedRevision: 1,
    });
    expect(mockRunAgentDecisionForPlot).toHaveBeenCalledWith(expect.objectContaining({ requireCompleteDecision: true }));
    const availabilityReadContext = mockResolveAgentWorldbookFilterAvailability.mock.calls[0][0];
    const decisionReadContext = mockRunAgentDecisionForPlot.mock.calls[0][0].sharedContext.worldbookReadContext;
    expect(availabilityReadContext).toBe(decisionReadContext);
    expect(availabilityReadContext.bookEntriesPromises.size).toBe(0);
  });

  it.each(['sequential', 'concurrent'])('%s 模式决策拒绝时只恢复一次，不提交失败选择且普通剧情继续', async mode => {
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true, control: { mode: 'agent', agentPlotExecutionMode: mode },
      bookNames: ['剧情书'], skillMetas: [],
    });
    mockRunAgentDecisionForPlot.mockRejectedValueOnce(new Error('Agent 请求失败'));
    const reportWarning = vi.fn();

    const result = await runPlotTasksRuntime_ACU({ tasks: [{
      id: 'ordinary', name: '普通任务', promptGroup: [{ role: 'user', content: '继续剧情' }],
    }] }, '当前输入', { reportWarning });

    expect(result.finalMessage).toBe('最终注入消息');
    expect(mockRecoverAgentWorldbookAfterFailure).toHaveBeenCalledTimes(1);
    expect(reportWarning).toHaveBeenCalledTimes(1);
    expect(mockWriteFinalGenerationGreenlights).not.toHaveBeenCalled();
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockSavePlotToLatestMessage).toHaveBeenCalled();
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([]);
  });

  it('成功的空选择仍统一提交完整集合，不触发失败恢复', async () => {
    const tasks = [{ id: 'ordinary', name: '普通任务', promptGroup: [{ role: 'user', content: '继续剧情' }] }];
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true, control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      bookNames: ['剧情书'], skillMetas: [],
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true, taskPlan: [], plotGreenlights: {}, finalGenerationGreenlights: [], effectiveTasks: tasks,
    });

    const result = await runPlotTasksRuntime_ACU({ tasks }, '当前输入');

    expect(result.finalMessage).toBe('最终注入消息');
    expect(mockWriteFinalGenerationGreenlights).toHaveBeenCalledTimes(1);
    expect(mockWriteFinalGenerationGreenlights).toHaveBeenCalledWith([], {
      assertCurrent: expect.any(Function), expectedRevision: 1,
    });
    expect(mockRecoverAgentWorldbookAfterFailure).not.toHaveBeenCalled();
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith([]);
  });

  it('Agent active 但任务没有 description/triggerWhen 时，任务级世界书回退普通来源', async () => {
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'available',
      configuredMode: 'agent',
      control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      configSource: 'worldbook',
      skillCount: 1,
      bookNames: ['剧情书'],
      skillMetas: [{ bookName: '剧情书', uid: 7, skillMeta: { description: '任务需要', triggerWhen: '任务执行' } }],
      configBookName: '剧情书',
      writableBookName: '剧情书',
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true,
      taskPlan: [],
      plotGreenlights: {
        'task-no-skill': [{ bookName: '剧情书', uid: 7, reason: '不应接管无 skill 任务' }],
      },
      finalGenerationGreenlights: [],
      effectiveTasks: [
        {
          id: 'task-no-skill',
          name: '无 Skill 任务',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: '无 skill 任务' }],
        },
      ],
    });

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['剧情书'],
      },
      tasks: [{ id: 'task-no-skill', name: '无 Skill 任务', stage: 1, order: 1, maxRetries: 1, promptGroup: [{ role: 'user', content: '无 skill 任务' }] }],
    }, '当前输入');

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockBuildCombinedWorldbookContentByStrategy).toHaveBeenCalledTimes(1);
    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.isSelected({ bookName: '剧情书', uid: 7, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '剧情书', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
  });

  it('Agent active 且任务有 description/triggerWhen 时，任务级世界书只由 Agent 控制 Skill meta 条目', async () => {
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'available',
      configuredMode: 'agent',
      control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      configSource: 'worldbook',
      skillCount: 1,
      bookNames: ['剧情书'],
      skillMetas: [{ bookName: '剧情书', uid: 7, skillMeta: { description: '任务需要', triggerWhen: '任务执行' } }],
      configBookName: '剧情书',
      writableBookName: '剧情书',
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true,
      taskPlan: [],
      plotGreenlights: {
        'task-skill': [{ bookName: '剧情书', uid: 7, reason: '任务需要' }],
      },
      finalGenerationGreenlights: [],
      effectiveTasks: [
        {
          id: 'task-skill',
          name: 'Skill 任务',
          description: '推进冲突',
          triggerWhen: '',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'skill 任务' }],
        },
      ],
    });

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['剧情书'],
      },
      tasks: [{ id: 'task-skill', name: 'Skill 任务', description: '推进冲突', stage: 1, order: 1, maxRetries: 1, promptGroup: [{ role: 'user', content: 'skill 任务' }] }],
    }, '当前输入');

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockBuildCombinedWorldbookContentByStrategy).toHaveBeenCalledTimes(1);
    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.isSelected({ bookName: '剧情书', uid: 7, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '剧情书', uid: 8, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '剧情书', uid: 8, comment: '受控条目\n<!-- ACU_SKILL_META_START\n{"version":1,"description":"受控","triggerWhen":"触发","tk":1}\nACU_SKILL_META_END-->', normalizedComment: '受控条目' })).toBe(false);
    expect(options.isSelected({ bookName: '剧情书', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
  });

  it('并发模式下 skillMetas 为空仍运行 Agent 决策，剧情成功后写正文蓝灯', async () => {
    const finalGreenlights = [{ bookName: '剧情书', uid: 12, reason: '正文需要' }];
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'available',
      configuredMode: 'agent',
      control: { mode: 'agent', agentPlotExecutionMode: 'concurrent' },
      configSource: 'worldbook',
      skillCount: 0,
      bookNames: ['剧情书'],
      skillMetas: [],
      configBookName: '剧情书',
      writableBookName: '剧情书',
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true,
      taskPlan: [{ taskId: 'agent-only', run: false, effectiveStage: 9, effectiveOrder: 9 }],
      plotGreenlights: {
        'task-skill': [{ bookName: '剧情书', uid: 7, reason: '并发时不应控制剧情任务世界书' }],
      },
      finalGenerationGreenlights: finalGreenlights,
      effectiveTasks: [],
    });

    const result = await runPlotTasksRuntime_ACU({
      agentWorldbookControl: { agentPlotExecutionMode: 'concurrent' },
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['剧情书'],
        enabledEntries: { 剧情书: [1] },
      },
      tasks: [{ id: 'task-skill', name: 'Skill 任务', description: '推进冲突', stage: 1, order: 1, maxRetries: 1, promptGroup: [{ role: 'user', content: 'skill 任务' }] }],
    }, '当前输入');

    expect(mockRunAgentDecisionForPlot).toHaveBeenCalledWith(expect.objectContaining({
      requireTaskPlan: false,
    }));
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(result.successfulResults).toHaveLength(1);
    const options = mockBuildCombinedWorldbookContentByStrategy.mock.calls[0][0];
    expect(options.isSelected({ bookName: '剧情书', uid: 1, normalizedComment: '普通条目' })).toBe(true);
    expect(options.isSelected({ bookName: '剧情书', uid: 7, normalizedComment: '普通条目' })).toBe(false);
    expect(options.isSelected({ bookName: '剧情书', uid: 999, normalizedComment: 'TavernDB-ACU-自动生成条目' })).toBe(true);
    expect(mockSetPendingFinalGenerationGreenlights).toHaveBeenLastCalledWith(finalGreenlights);
    expect(mockWriteFinalGenerationGreenlights).toHaveBeenCalledWith(finalGreenlights, {
      assertCurrent: expect.any(Function), expectedRevision: 1,
    });
  });

  it.each(['api', 'validation', 'reject'])('快任务失败（%s）时等齐慢任务与 Agent 收尾，再阻断后续阶段', async failureMode => {
    const plotSettings = {
      tasks: [
        {
          id: 'task-ok',
          name: '成功任务',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-ok' }],
        },
        {
          id: 'task-fail',
          name: '失败任务',
          stage: 1,
          order: 2,
          maxRetries: 1,
          extractTags: failureMode === 'validation' ? 'plot' : '',
          promptGroup: [{ role: 'user', content: 'stage-1-fail' }],
        },
        {
          id: 'task-never',
          name: '不应执行的任务',
          stage: 2,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-2-never' }],
        },
      ],
    };

    let finishSlow!: (text: string) => void;
    let finishAgent!: (decision: any) => void;
    const slow = new Promise<string>(resolve => { finishSlow = resolve; });
    const agent = new Promise<any>(resolve => { finishAgent = resolve; });
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValue({
      available: true, control: { mode: 'agent', agentPlotExecutionMode: 'concurrent' },
      bookNames: [], skillMetas: [],
    });
    mockRunAgentDecisionForPlot.mockReturnValue(agent);
    mockCallApiWithPlotPreset.mockImplementation(async (messages: any[]) => {
      const content = messages[0]?.content;
      if (content === 'stage-1-fail') {
        if (failureMode === 'validation') return '缺少配置标签';
        if (failureMode === 'reject') throw new Error('TaskAbortedByUser');
        throw new Error('接口失败');
      }
      return slow;
    });

    let finished = false;
    const outcome = runPlotTasksRuntime_ACU(plotSettings, '当前输入').then(
      result => { finished = true; return { result, error: null }; },
      error => { finished = true; return { result: null, error }; },
    );
    try {
      await vi.waitFor(() => expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2));
      expect(finished).toBe(false);
      expect(mockBuildFinalPlotInjectionMessage).not.toHaveBeenCalled();
      finishSlow('成功结果');
      // 让任务结果完成结算；仍未收尾的 Agent 必须继续持有本轮生命周期。
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(finished).toBe(false);
      expect(mockSetTempPlotToSave).not.toHaveBeenCalled();
    } finally {
      finishSlow('成功结果');
      finishAgent({ active: false, taskPlan: [], plotGreenlights: {}, finalGenerationGreenlights: [], effectiveTasks: plotSettings.tasks });
    }
    const { result, error } = await outcome;
    if (failureMode === 'reject') {
      expect(error).toMatchObject({ message: 'TaskAbortedByUser' });
      expect(result).toBeNull();
    } else {
      expect(error).toBeNull();
      expect(result).toMatchObject({ finalMessage: null, abortedByStageFailure: true, failedStage: 1 });
      expect(result!.errorMessage).toContain('失败任务');
      expect(result!.apiRetriesExhausted).toBe(failureMode === 'api');
    }
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    expect(mockCallApiWithPlotPreset.mock.calls.some((call: any[]) => call[0][0].content === 'stage-2-never')).toBe(false);
    expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
  });

  it('用户中止时抛出 TaskAbortedByUser', async () => {
    mockAbortControllerRef.value = { signal: { aborted: true } };
    const plotSettings = {
      tasks: [
        {
          id: 'task-a',
          name: '任务A',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-task-a' }],
        },
      ],
    };

    await expect(runPlotTasksRuntime_ACU(plotSettings, '当前输入')).rejects.toThrow('TaskAbortedByUser');
    expect(mockCallApiWithPlotPreset).not.toHaveBeenCalled();
  });

  it('内存表格为空时会尝试合并独立表并写回运行时状态', async () => {
    mockCurrentJsonTableDataRef.value = null;
    mockMergeAllIndependentTables.mockResolvedValue({
      sheet_merged: {
        name: '合并表',
        content: [['row_id', '字段'], ['1', '合并值']],
      },
    });

    const plotSettings = {
      tasks: [
        {
          id: 'task-a',
          name: '任务A',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-1-task-a' }],
        },
      ],
    };

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.finalMessage).toBe('最终注入消息');
    expect(mockMergeAllIndependentTables).toHaveBeenCalledTimes(1);
    expect(mockSetCurrentJsonTableData).toHaveBeenCalledWith({
      sheet_merged: {
        name: '合并表',
        content: [['row_id', '字段'], ['1', '合并值']],
      },
    });
  });

  it('使用主 API 时会为每次任务执行递增 ignoreNextGenerationEndedCount', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { useMainApi: true },
    });

    const plotSettings = {
      tasks: [
        {
          id: 'task-a',
          name: '任务A',
          stage: 1,
          order: 1,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'task-a' }],
        },
        {
          id: 'task-b',
          name: '任务B',
          stage: 1,
          order: 2,
          maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'task-b' }],
        },
      ],
    };

    await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockPlanningGuard.ignoreNextGenerationEndedCount).toBe(2);
  });

  it('标签来源按阶段切换：阶段1用历史，阶段1产出后阶段2用本轮', async () => {
    const plotSettings = {
      tasks: [
        { id: 't1', name: '任务1', stage: 1, order: 1, maxRetries: 1, extractTags: '', promptGroup: [{ role: 'user', content: 'T1 {{recall}}' }] },
        { id: 't2', name: '任务2', stage: 1, order: 2, maxRetries: 1, extractTags: '', promptGroup: [{ role: 'user', content: 'T2 {{recall}}' }] },
        { id: 't3', name: '任务3', stage: 1, order: 3, maxRetries: 1, extractTags: 'recall', promptGroup: [{ role: 'user', content: 'T3 {{recall}}' }] },
        { id: 't4', name: '任务4', stage: 2, order: 4, maxRetries: 1, extractTags: '', promptGroup: [{ role: 'user', content: 'T4 {{recall}}' }] },
        { id: 't5', name: '任务5', stage: 2, order: 5, maxRetries: 1, extractTags: '', promptGroup: [{ role: 'user', content: 'T5 {{recall}}' }] },
      ],
    };

    const historyTagMap = new Map<string, any>([['recall', ['上一轮标签']]]);
    mockBuildPlotTagMapFromText.mockReturnValue(historyTagMap);

    mockAggregatePlotTaskTags.mockImplementation((results: any[]) => {
      const aggregated = new Map<string, any>();
      for (const result of results) {
        if (!result?.success || !result?.extractedTags) continue;
        for (const [tagName, tagContent] of Object.entries(result.extractedTags)) {
          if (!aggregated.has(tagName)) aggregated.set(tagName, []);
          aggregated.get(tagName).push(tagContent);
        }
      }
      return { aggregated, injectOnlyTagNames: new Set<string>() };
    });

    mockReplacePlotTagPlaceholders.mockImplementation((text: string) => text);
    mockCallApiWithPlotPreset
      .mockResolvedValueOnce('R1')
      .mockResolvedValueOnce('R2')
      .mockResolvedValueOnce('<recall>本轮新标签</recall>')
      .mockResolvedValueOnce('R4')
      .mockResolvedValueOnce('R5');

    mockExtractPlotTagsFromResponse.mockImplementation((rawText: string) => {
      if (String(rawText).includes('<recall>')) {
        return {
          tagNames: ['recall'],
          extractedTags: { recall: '本轮新标签' },
          injectedFragments: ['<recall>本轮新标签</recall>'],
          injectOnlyTags: {},
          injectOnlyFragments: [],
          injectOnlyTagNames: [],
        };
      }
      return {
        tagNames: [],
        extractedTags: {},
        injectedFragments: [],
        injectOnlyTags: {},
        injectOnlyFragments: [],
        injectOnlyTagNames: [],
      };
    });

    await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockReplacePlotTagPlaceholders).toHaveBeenCalledTimes(5);
    const calls = mockReplacePlotTagPlaceholders.mock.calls;

    // 每个任务都应拿到历史 map（第3参）
    expect(calls[0][2]).toBe(historyTagMap);
    expect(calls[1][2]).toBe(historyTagMap);
    expect(calls[2][2]).toBe(historyTagMap);
    expect(calls[3][2]).toBe(historyTagMap);
    expect(calls[4][2]).toBe(historyTagMap);

    // 阶段1的 T1/T2/T3 渲染时本轮无 recall；阶段2的 T4/T5 渲染时本轮已含 recall
    expect(calls[0][1] instanceof Map ? calls[0][1].has('recall') : false).toBe(false);
    expect(calls[1][1] instanceof Map ? calls[1][1].has('recall') : false).toBe(false);
    expect(calls[2][1] instanceof Map ? calls[2][1].has('recall') : false).toBe(false);
    expect(calls[3][1] instanceof Map ? calls[3][1].has('recall') : false).toBe(true);
    expect(calls[4][1] instanceof Map ? calls[4][1].has('recall') : false).toBe(true);
  });

  // ═══════════════════════════════════════════════════════════════
  // 任务级 API 预设独立解析
  // ═══════════════════════════════════════════════════════════════
  it.each(['preset-B', ''])('同 stage 按任务覆盖独立选择，归一化丢弃旧字段后仍并发执行（任务2覆盖=%s）', async task2Preset => {
    mockSettings.plotApiPreset = 'global-plot-preset';
    mockSettings.plotTaskApiPresetOverridesById = { t1: 'preset-A', t2: task2Preset };
    const normalizeTask = mockNormalizePlotTask.getMockImplementation()!;
    mockNormalizePlotTask.mockImplementation((task: any) => {
      const normalized = normalizeTask(task);
      delete normalized.taskApiPreset;
      return normalized;
    });
    let activeCalls = 0;
    let maxActiveCalls = 0;
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const bothStarted = new Promise<void>(resolve => { started = resolve; });
    mockCallApiWithPlotPreset.mockImplementation(async () => {
      activeCalls += 1;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      if (activeCalls === 2) started();
      await pending;
      activeCalls -= 1;
      return 'AI回复内容';
    });
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: ['tag1'],
      extractedTags: { tag1: '内容' },
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });

    const plotSettings = {
      enabled: true,
      contextTurnCount: 1,
      contextExtractTags: '',
      contextExtractRules: [],
      contextExcludeTags: '',
      contextExcludeRules: [],
      loopSettings: { maxRetries: 1 },
      tasks: [
        { id: 't1', name: '任务1', enabled: true, stage: 1, order: 0, promptGroup: [{ role: 'USER', content: '提示词1' }], extractTags: 'tag1', taskApiPreset: 'preset-A' },
        { id: 't2', name: '任务2', enabled: true, stage: 1, order: 1, promptGroup: [{ role: 'USER', content: '提示词2' }], extractTags: 'tag1', taskApiPreset: '' },
      ],
    };

    const request = runPlotTasksRuntime_ACU(plotSettings, '当前输入');
    await bothStarted;
    try {
      expect(activeCalls).toBe(2);
      expect(mockBuildFinalPlotInjectionMessage).not.toHaveBeenCalled();
    } finally { release(); }
    await request;

    // 按任务提示词关联请求，避免依赖并发请求的到达顺序。
    const allCalls = mockCallApiWithPlotPreset.mock.calls;
    expect(allCalls).toHaveLength(2);
    expect(allCalls.find(call => call[0][0].content === '提示词1')?.[1]).toBe('preset-A');
    expect(allCalls.find(call => call[0][0].content === '提示词2')?.[1]).toBe(task2Preset || 'global-plot-preset');
    expect(maxActiveCalls).toBeGreaterThan(1);
    delete mockSettings.plotTaskApiPresetOverridesById;
  });

  it('同 stage 未配置任务覆盖时，各自回退到全局 plotApiPreset', async () => {
    mockCallApiWithPlotPreset.mockResolvedValue('AI回复内容');
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: ['tag1'],
      extractedTags: { tag1: '内容' },
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });
    mockSettings.plotApiPreset = 'global-plot-preset';

    const plotSettings = {
      enabled: true,
      contextTurnCount: 1,
      contextExtractTags: '',
      contextExtractRules: [],
      contextExcludeTags: '',
      contextExcludeRules: [],
      loopSettings: { maxRetries: 1 },
      tasks: [
        { id: 't1', name: '任务1', enabled: true, stage: 1, order: 0, promptGroup: [{ role: 'USER', content: '提示词1' }], extractTags: 'tag1', taskApiPreset: '' },
        { id: 't2', name: '任务2', enabled: true, stage: 1, order: 1, promptGroup: [{ role: 'USER', content: '提示词2' }], extractTags: 'tag1', taskApiPreset: '' },
      ],
    };

    await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    const allCalls = mockCallApiWithPlotPreset.mock.calls;
    expect(allCalls.length).toBeGreaterThanOrEqual(2);
    expect(allCalls[0][1]).toBe('global-plot-preset');
    expect(allCalls[1][1]).toBe('global-plot-preset');
  });

  it('不同 stage 的任务独立使用任务覆盖或全局预设', async () => {
    mockCallApiWithPlotPreset.mockResolvedValue('AI回复内容');
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: ['tag1'],
      extractedTags: { tag1: '内容' },
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });
    mockSettings.plotApiPreset = 'global-default';
    mockSettings.plotTaskApiPresetOverridesById = { t1: 'stage1-preset' };

    const plotSettings = {
      enabled: true,
      contextTurnCount: 1,
      contextExtractTags: '',
      contextExtractRules: [],
      contextExcludeTags: '',
      contextExcludeRules: [],
      loopSettings: { maxRetries: 1 },
      tasks: [
        { id: 't1', name: '任务1', enabled: true, stage: 1, order: 0, promptGroup: [{ role: 'USER', content: '提示词1' }], extractTags: 'tag1', taskApiPreset: 'stage1-preset' },
        { id: 't2', name: '任务2', enabled: true, stage: 2, order: 0, promptGroup: [{ role: 'USER', content: '提示词2' }], extractTags: 'tag1', taskApiPreset: '' },
      ],
    };

    await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    const allCalls = mockCallApiWithPlotPreset.mock.calls;
    expect(allCalls.length).toBeGreaterThanOrEqual(2);
    // stage 1 任务使用 stage1-preset
    expect(allCalls[0][1]).toBe('stage1-preset');
    // stage 2 任务无显式 preset，回退到全局
    expect(allCalls[1][1]).toBe('global-default');
  });

  it('任务提示词中的 $9 只收集非数据库生成条目，且 Agent 绿灯不能复活被排除条目', async () => {
    mockResolveAgentWorldbookFilterAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'available',
      configuredMode: 'agent',
      control: { mode: 'agent', agentPlotExecutionMode: 'sequential' },
      configSource: 'worldbook',
      skillCount: 1,
      bookNames: ['剧情书'],
      skillMetas: [],
    });
    mockRunAgentDecisionForPlot.mockResolvedValueOnce({
      active: true,
      taskPlan: [],
      plotGreenlights: { 'task-nine': [{ bookName: '剧情书', uid: 9, reason: '错误绿灯' }] },
      finalGenerationGreenlights: [],
      effectiveTasks: [{
        id: 'task-nine',
        name: '数据库排除',
        description: '需要世界书',
        stage: 1,
        order: 1,
        maxRetries: 1,
        promptGroup: [{ role: 'user', content: '重复 $9 / $9' }],
      }],
    });
    mockBuildCombinedWorldbookContentByStrategy.mockImplementation(async (options: any) => {
      if (typeof options.excludeEntry === 'function') return '外部导入内容';
      return '普通世界书内容';
    });

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'task-nine',
        name: '数据库排除',
        description: '需要世界书',
        stage: 1,
        order: 1,
        maxRetries: 1,
        promptGroup: [{ role: 'user', content: '重复 $9 / $9' }],
      }],
    }, '当前输入');

    const databaseExcludedOptions = mockBuildCombinedWorldbookContentByStrategy.mock.calls
      .map((call: any[]) => call[0])
      .find((options: any) => typeof options.excludeEntry === 'function');
    expect(databaseExcludedOptions).toBeDefined();
    expect(databaseExcludedOptions.excludeEntry({ comment: 'TavernDB-ACU-CustomExport-关系档案', uid: 9 })).toBe(true);
    expect(databaseExcludedOptions.excludeEntry({ comment: '外部导入-关系档案', uid: 10 })).toBe(false);
    expect(databaseExcludedOptions.forceIncludeEntry({ bookName: '剧情书', uid: 9 })).toBe(true);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toBe('重复 \n<worldbook_context>\n外部导入内容\n</worldbook_context>\n / \n<worldbook_context>\n外部导入内容\n</worldbook_context>\n');
  });

  it('在 EJS 前解析唯一 {{表格名}}，隔离幽灵书后仍只放行精确 scope，并保留未知 token', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
    };
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      entriesByBook: {
        剧情书: [{ uid: 7, comment: 'TavernDB-ACU-CustomExport-关系档案' }],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: ['幽灵书'],
    });
    const renderOrder: string[] = [];
    mockTryRenderPlotTemplateWithEjs.mockImplementation(async (text: string) => {
      renderOrder.push(text);
      return text;
    });
    mockBuildCombinedWorldbookContentByStrategy.mockImplementation(async (options: any) => {
      if (typeof options.entryScope === 'function') return '关系档案世界书';
      return '普通世界书内容';
    });

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'task-table', name: '表名解析', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '表 {{关系档案}} 与 {{未知表}}' }],
      }],
    }, '当前输入');

    const triggerPromptGroup = mockBuildTaskWorldbookTriggerText.mock.calls
      .map((call: any[]) => call[0])
      .find((promptGroup: any[]) => promptGroup?.[0]?.content?.includes('{{未知表}}'));
    expect(triggerPromptGroup?.[0]?.content).not.toContain('{{关系档案}}');
    expect(triggerPromptGroup?.[0]?.content).toContain('{{未知表}}');
    expect(triggerPromptGroup?.[0]?.content).toBe('表  与 {{未知表}}');

    const scopeOptions = mockBuildCombinedWorldbookContentByStrategy.mock.calls
      .map((call: any[]) => call[0])
      .find((options: any) => typeof options.entryScope === 'function');
    expect(mockResolveGeneratedEntriesForTable).toHaveBeenCalledWith(
      [{ bookName: '剧情书', uid: 7, comment: 'TavernDB-ACU-CustomExport-关系档案' }],
      '关系档案',
      mockCurrentJsonTableDataRef.value,
    );
    expect(scopeOptions.includeGeneratedEntries).toBe(true);
    expect(scopeOptions.entryScope({ bookName: '剧情书', uid: 7 })).toBe(true);
    expect(scopeOptions.entryScope({ bookName: '剧情书', uid: 8 })).toBe(false);
    expect(renderOrder.some(text => text.includes('<worldbook_context>\n关系档案世界书\n</worldbook_context>'))).toBe(true);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toContain('{{未知表}}');
    expect(mockLogWarn).toHaveBeenCalledWith(
      '[剧情推进][世界书] 表名索引已隔离宿主列表中的不存在世界书。',
      expect.objectContaining({
        phase: 'table_worldbook_index',
        source: 'plot_table_index',
        category: 'lorebook_not_found',
        isolatedCount: 1,
        staleBookNames: ['幽灵书'],
      }),
    );
  });

  it('表名索引仍使用未被手动选择的真实世界书条目', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
    };
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      entriesByBook: {
        未绑定真实书: [{ uid: 17, comment: 'TavernDB-ACU-CustomExport-关系档案' }],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: ['幽灵书'],
    });
    mockResolveGeneratedEntriesForTable.mockImplementation((entries: any[], tableName: string) => (
      tableName === '关系档案' ? entries.filter((entry: any) => entry.bookName === '未绑定真实书') : []
    ));
    mockBuildCombinedWorldbookContentByStrategy.mockImplementation(async (options: any) => (
      typeof options.entryScope === 'function' ? '未绑定真实书内容' : '手动书内容'
    ));

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['手动书'] },
      tasks: [{
        id: 'unbound-table-book', name: '未绑定表名索引', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '表={{关系档案}}' }],
      }],
    }, '当前输入');

    const scopeOptions = mockBuildCombinedWorldbookContentByStrategy.mock.calls
      .map((call: any[]) => call[0])
      .find((options: any) => typeof options.entryScope === 'function');
    expect(scopeOptions.entryScope({ bookName: '未绑定真实书', uid: 17 })).toBe(true);
    expect(scopeOptions.entryScope({ bookName: '手动书', uid: 17 })).toBe(false);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toContain('未绑定真实书内容');
  });

  it('finalSystemDirective 中的唯一表名也可在隔离幽灵书后完成解析', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
    };
    mockGetPlotPromptContentById.mockImplementation((_settings: any, promptId: string) => (
      promptId === 'finalSystemDirective' ? '最终指令={{关系档案}}' : ''
    ));
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      entriesByBook: {
        未绑定真实书: [{ uid: 18, comment: 'TavernDB-ACU-CustomExport-关系档案' }],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: ['幽灵书'],
    });
    mockResolveGeneratedEntriesForTable.mockImplementation((entries: any[], tableName: string) => (
      tableName === '关系档案' ? entries : []
    ));
    mockBuildCombinedWorldbookContentByStrategy.mockImplementation(async (options: any) => (
      typeof options.entryScope === 'function' ? '最终指令世界书内容' : '普通世界书内容'
    ));

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['手动书'] },
      tasks: [{
        id: 'final-directive-table-book', name: '最终指令表名解析', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '任务正文不含表名' }],
      }],
    }, '当前输入');

    expect(mockGetLorebookEntriesStrict).toHaveBeenCalledWith(['手动书'], expect.objectContaining({
      source: 'plot_table_index',
      validationPolicy: 'validate_list',
      notFoundPolicy: 'isolate_stale',
    }));
    expect(mockBuildFinalPlotInjectionMessage).toHaveBeenCalledWith(
      expect.stringContaining('最终指令世界书内容'),
      expect.any(Array),
      expect.anything(),
      expect.anything(),
    );
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      '[剧情推进][世界书] 表名索引已隔离宿主列表中的不存在世界书。',
      expect.objectContaining({
        phase: 'table_worldbook_index',
        source: 'plot_table_index',
        category: 'lorebook_not_found',
        isolatedCount: 1,
        staleBookNames: ['幽灵书'],
      }),
    );
  });

  it('同一运行内跨任务复用表名索引与每表 scope，不为 prompt segment 重复建立它们', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
      item_sheet: { name: '道具档案', exportConfig: { entryName: '道具档案' } },
    };
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      entriesByBook: {
        剧情书: [
          { uid: 7, comment: 'TavernDB-ACU-CustomExport-关系档案' },
          { uid: 8, comment: 'TavernDB-ACU-CustomExport-道具档案' },
        ],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: [],
    });
    mockResolveGeneratedEntriesForTable.mockImplementation((entries: any[], tableName: string) => (
      entries.filter((entry: any) => (
        (tableName === '关系档案' && entry.uid === 7)
        || (tableName === '道具档案' && entry.uid === 8)
      ))
    ));

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [
        {
          id: 'table-index-a', name: '表名索引A', stage: 1, order: 1, maxRetries: 1,
          promptGroup: [{ role: 'user', content: '{{关系档案}} / {{道具档案}}' }],
        },
        {
          id: 'table-index-b', name: '表名索引B', stage: 1, order: 2, maxRetries: 1,
          promptGroup: [{ role: 'user', content: '{{关系档案}} / {{道具档案}}' }],
        },
      ],
    }, '当前输入');

    const tableIndexCalls = mockGetLorebookEntriesStrict.mock.calls.filter((call: any[]) => (
      call[1]?.source === 'plot_table_index'
    ));
    expect(tableIndexCalls).toHaveLength(1);
    expect(mockResolveGeneratedEntriesForTable).toHaveBeenCalledTimes(2);
    expect(mockResolveGeneratedEntriesForTable).toHaveBeenCalledWith(
      expect.any(Array), '关系档案', mockCurrentJsonTableDataRef.value,
    );
    expect(mockResolveGeneratedEntriesForTable).toHaveBeenCalledWith(
      expect.any(Array), '道具档案', mockCurrentJsonTableDataRef.value,
    );
  });

  it('唯一当前表名没有可用导出条目时替换为空，不保留 token', async () => {
    mockCurrentJsonTableDataRef.value = {
      empty_sheet: { name: '空表', exportConfig: { entryName: '空表' } },
    };
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      entriesByBook: {},
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: [],
    });

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'task-empty-table', name: '空表解析', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '表={{空表}}' }],
      }],
    }, '当前输入');

    expect(mockResolveGeneratedEntriesForTable).toHaveBeenCalledWith([], '空表', mockCurrentJsonTableDataRef.value);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toBe('表=');
  });

  it('重名中文表名不作为表名占位符解析，并保留给既有渲染链路', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_a: { name: '关系档案', exportConfig: { entryName: '关系档案A' } },
      relation_b: { name: '关系档案', exportConfig: { entryName: '关系档案B' } },
    };

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'task-duplicate-table', name: '重名表解析', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '表={{关系档案}}' }],
      }],
    }, '当前输入');

    expect(mockResolveGeneratedEntriesForTable).not.toHaveBeenCalled();
    expect(mockBuildCombinedWorldbookContentByStrategy.mock.calls.some((call: any[]) => (
      typeof call[0]?.entryScope === 'function'
    ))).toBe(false);
    expect(mockGetLorebookEntriesStrict.mock.calls.some((call: any[]) => (
      call[1]?.source === 'plot_table_index'
    ))).toBe(false);
    expect(mockLogWarn.mock.calls.some((call: any[]) => (
      call[1]?.phase === 'table_worldbook_index'
    ))).toBe(false);
    expect(mockBuildTaskWorldbookTriggerText.mock.calls[0][0][0].content).toBe('表={{关系档案}}');
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toBe('表={{关系档案}}');
  });

  it('没有表名 token 时不触发表名全量索引', async () => {
    mockCurrentJsonTableDataRef.value = {
      relation_sheet: { name: '关系档案', exportConfig: { entryName: '关系档案' } },
    };

    await runPlotTasksRuntime_ACU({
      plotWorldbookConfig: { source: 'manual', manualSelection: ['剧情书'] },
      tasks: [{
        id: 'task-no-table-token', name: '无表名索引', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '不含表名占位符的普通任务' }],
      }],
    }, '当前输入');

    expect(mockGetLorebookEntriesStrict.mock.calls.some((call: any[]) => (
      call[1]?.source === 'plot_table_index'
    ))).toBe(false);
    expect(mockLogWarn.mock.calls.some((call: any[]) => (
      call[1]?.phase === 'table_worldbook_index'
    ))).toBe(false);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
  });
  it.each([
    { isolated: false },
    { isolated: true },
  ])('多标签验收存在未闭合标签时触发重试并附带 user 角色定向纠偏，省略未触发条件标签不报错（隔离调用=$isolated）', async ({ isolated }) => {
    const plotSettings = {
      tasks: [{
        id: 'tag-retry', name: '标签重试任务', stage: 1, order: 1, maxRetries: 3, minLength: 40,
        extractTags: 'recall,supplement', extractInjectTags: 'memory',
        promptGroup: [{ role: 'user', content: 'tag-retry-prompt' }],
      }],
    };
    const partialResponse = `${'第二轮仅闭合一个标签且另一个疑似截断'.repeat(3)}<memory></memory><recall>AM0001未闭合`;
    const acceptedResponse = `${'第三轮补全未闭合标签并省略条件标签'.repeat(3)}<memory></memory><recall>AM0001</recall>`;
    const shortResponse = '第一次太短';
    mockCallApiWithPlotPreset.mockResolvedValueOnce(shortResponse)
      .mockResolvedValueOnce(partialResponse)
      .mockResolvedValueOnce(acceptedResponse);
    const contextCall = vi.fn((messages: any[], preset: string) => mockCallApiWithPlotPreset(messages, preset));
    const requestContext = isolated ? {
      history: [], tableData: {}, presetName: '', signal: new AbortController().signal,
      sqlReadContext: null, ejsContext: {}, finalPromptEntries: [], assertCurrent: vi.fn(),
      resolveTaskApiPreset: () => '', callApi: contextCall,
    } : undefined;
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const reportWarning = vi.fn();
    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { requestContext, reportWarning });

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(3);
    expect(contextCall).toHaveBeenCalledTimes(isolated ? 3 : 0);
    const firstMessages = mockCallApiWithPlotPreset.mock.calls[0][0];
    const secondMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
    const thirdMessages = mockCallApiWithPlotPreset.mock.calls[2][0];
    expect(firstMessages).toEqual([{ role: 'user', content: 'tag-retry-prompt' }]);
    // 第一次是长度不足（非标签失败），重发原消息
    expect(secondMessages).toBe(firstMessages);
    // 第二次存在未闭合 recall（省略条件标签 supplement 不算失败），第三次重试仅点名 recall，严禁 role=system 与强制空标签文案
    expect(thirdMessages).toHaveLength(2);
    expect(thirdMessages[0]).toEqual({ role: 'user', content: 'tag-retry-prompt' });
    expect(thirdMessages[1].role).toBe('user');
    expect(thirdMessages[1].content).toContain('<recall>...</recall>');
    expect(thirdMessages[1].content).not.toContain('<supplement>...</supplement>');
    expect(thirdMessages[1].content).not.toContain('必选标签');
    expect(thirdMessages[1].content).not.toContain('必须输出完整闭合的空标签');
    expect(thirdMessages[1].content).not.toMatch(/<[^/>]+><\/[^>]+>/);
    expect(thirdMessages[1].content).not.toContain('AM0001未闭合');
    expect(thirdMessages.some((m: any) => m.role === 'system')).toBe(false);
    // 告警仅报告未闭合标签 recall，不误报未输出的 supplement
    expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining('任务回复存在未闭合（疑似截断）标签 [recall]'));
    expect(reportWarning.mock.calls.some((call: any[]) => String(call[0]).includes('supplement'))).toBe(false);
    expect(mockExtractPlotTagsFromResponse).toHaveBeenCalledTimes(2);
    expect(mockAbortableDelay).toHaveBeenCalledTimes(2);
    expect(result.apiRetriesExhausted).not.toBe(true);
    expect(result.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'tag-retry',
        rawResponse: acceptedResponse,
        extractedTags: { memory: '', recall: 'AM0001' },
      }),
    ]);
  });

  it('多标签配置仅输出一个完整闭合标签并省略条件标签时一次通过不重试', async () => {
    const plotSettings = {
      tasks: [{
        id: 'conditional-tag-ok', name: '条件标签任务', stage: 1, order: 1, maxRetries: 3,
        extractTags: 'plot, chaos',
        promptGroup: [{ role: 'user', content: 'conditional-tag-prompt' }],
      }],
    };
    const response = '<plot>本轮剧情推演内容</plot>';
    mockCallApiWithPlotPreset.mockResolvedValueOnce(response);
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const reportWarning = vi.fn();
    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { reportWarning });

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).not.toHaveBeenCalled();
    expect(reportWarning).not.toHaveBeenCalled();
    expect(result.abortedByStageFailure).not.toBe(true);
    expect(result.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'conditional-tag-ok',
        rawResponse: response,
        extractedTags: { plot: '本轮剧情推演内容' },
      }),
    ]);
  });

  it('多标签配置中一个完整闭合、另一个未闭合时触发精准截断纠偏并在补全后通过', async () => {
    const plotSettings = {
      tasks: [{
        id: 'partial-unclosed', name: '部分未闭合任务', stage: 1, order: 1, maxRetries: 2,
        extractTags: 'plot, chaos',
        promptGroup: [{ role: 'user', content: 'partial-unclosed-prompt' }],
      }],
    };
    const truncatedResponse = '<plot>正常剧情</plot><chaos>截断的混乱事件';
    const fixedResponse = '<plot>正常剧情</plot><chaos>完整的混乱事件</chaos>';
    mockCallApiWithPlotPreset.mockResolvedValueOnce(truncatedResponse)
      .mockResolvedValueOnce(fixedResponse);
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const reportWarning = vi.fn();
    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { reportWarning });

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    const retryMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
    expect(retryMessages).toHaveLength(2);
    expect(retryMessages[1].role).toBe('user');
    expect(retryMessages.some((m: any) => m.role === 'system')).toBe(false);
    expect(retryMessages[1].content).toContain('<chaos>...</chaos>');
    expect(retryMessages[1].content).not.toContain('<plot>...</plot>');
    expect(retryMessages[1].content).not.toContain('必选标签');
    expect(retryMessages[1].content).not.toContain('必须输出完整闭合的空标签');
    expect(retryMessages[1].content).not.toContain('截断的混乱事件');
    expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining('任务回复存在未闭合（疑似截断）标签 [chaos]'));
    expect(result.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'partial-unclosed',
        rawResponse: fixedResponse,
        extractedTags: { plot: '正常剧情', chaos: '完整的混乱事件' },
      }),
    ]);
  });

  it('多标签配置未输出任何标签时触发重试，不强求全部标签或空标签，下一轮输出任一完整标签即通过', async () => {
    const plotSettings = {
      tasks: [{
        id: 'plain-text-retry', name: '纯文本重试任务', stage: 1, order: 1, maxRetries: 2,
        extractTags: 'plot, chaos',
        promptGroup: [{ role: 'user', content: 'plain-text-prompt' }],
      }],
    };
    const plainResponse = '这是一段完全没有标签的普通文本';
    const secondResponse = '<plot>仅输出触发的主标签即可</plot>';
    mockCallApiWithPlotPreset.mockResolvedValueOnce(plainResponse)
      .mockResolvedValueOnce(secondResponse);
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const reportWarning = vi.fn();
    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { reportWarning });

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    const retryMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
    expect(retryMessages).toHaveLength(2);
    expect(retryMessages[1].role).toBe('user');
    expect(retryMessages.some((m: any) => m.role === 'system')).toBe(false);
    expect(retryMessages[1].content).toContain('<plot>...</plot>');
    expect(retryMessages[1].content).toContain('<chaos>...</chaos>');
    expect(retryMessages[1].content).not.toContain('必选标签');
    expect(retryMessages[1].content).not.toContain('必须输出完整闭合的空标签');
    expect(retryMessages[1].content).not.toMatch(/<[^/>]+><\/[^>]+>/);
    expect(retryMessages[1].content).not.toContain(plainResponse);
    expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining('任务回复未包含任何完整闭合的配置标签（可选：plot、chaos）'));
    expect(result.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'plain-text-retry',
        rawResponse: secondResponse,
        extractedTags: { plot: '仅输出触发的主标签即可' },
      }),
    ]);
  });

  it('既无完整闭合标签又存在未闭合标签时，同时报告无完整标签与截断标签并在补全后通过', async () => {
    const plotSettings = {
      tasks: [{
        id: 'only-unclosed', name: '仅未闭合标签任务', stage: 1, order: 1, maxRetries: 2,
        extractTags: 'plot, chaos',
        promptGroup: [{ role: 'user', content: 'only-unclosed-prompt' }],
      }],
    };
    mockCallApiWithPlotPreset.mockResolvedValueOnce('<chaos>只开了头没闭合')
      .mockResolvedValueOnce('<chaos>完整闭合</chaos>');
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const reportWarning = vi.fn();
    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入', { reportWarning });

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining('任务回复未包含任何完整闭合的配置标签，且存在未闭合（疑似截断）标签 [chaos]'));
    const retryMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
    expect(retryMessages[1].role).toBe('user');
    expect(retryMessages[1].content).toContain('<chaos>...</chaos>');
    expect(retryMessages[1].content).not.toContain('必选标签');
    expect(result.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'only-unclosed',
        extractedTags: { chaos: '完整闭合' },
      }),
    ]);
  });

  it('extractInjectTags 与 extractTags 混合配置下，仅输出 1 个完整闭合标签即通过，存在任意未闭合标签仍失败', async () => {
    const actualTagUtils = await vi.importActual<
      typeof import('../../../../src/service/runtime/plot-runtime/plot-tag-utils')
    >('../../../../src/service/runtime/plot-runtime/plot-tag-utils');
    mockExtractPlotTagsFromResponse.mockImplementation(actualTagUtils.extractPlotTagsFromResponse_ACU);
    mockInspectPlotTagExtraction.mockImplementation(actualTagUtils.inspectPlotTagExtraction_ACU);
    mockParseTagList.mockImplementation(actualTagUtils.parseTagList_ACU);

    const makeSettings = (maxRetries = 2) => ({
      tasks: [{
        id: 'mixed-tags', name: '混合标签任务', stage: 1, order: 1, maxRetries,
        extractInjectTags: 'memory',
        extractTags: 'plot, chaos',
        promptGroup: [{ role: 'user', content: 'mixed-tags-prompt' }],
      }],
    });

    // 场景 1：仅输出 extractInjectTags 中的 1 个完整闭合标签即一次通过
    mockCallApiWithPlotPreset.mockResolvedValueOnce('<memory>注入记忆</memory>');
    const injectOnlyResult = await runPlotTasksRuntime_ACU(makeSettings(2), '当前输入');
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(injectOnlyResult.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'mixed-tags',
        extractedTags: { memory: '注入记忆' },
      }),
    ]);

    // 场景 2：仅输出 extractTags 中的 1 个完整闭合标签也一次通过
    mockCallApiWithPlotPreset.mockClear();
    mockCallApiWithPlotPreset.mockResolvedValueOnce('<plot>普通剧情</plot>');
    const extractOnlyResult = await runPlotTasksRuntime_ACU(makeSettings(2), '当前输入');
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(extractOnlyResult.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'mixed-tags',
        extractedTags: { plot: '普通剧情' },
      }),
    ]);

    // 场景 3：已闭合 extractInjectTags 但 extractTags 中存在未闭合标签时仍判定失败并重试
    mockCallApiWithPlotPreset.mockClear();
    mockCallApiWithPlotPreset.mockResolvedValueOnce('<memory>注入记忆</memory><chaos>未闭合截断')
      .mockResolvedValueOnce('<memory>注入记忆</memory><chaos>完整闭合</chaos>');
    const reportWarning = vi.fn();
    const unclosedMixedResult = await runPlotTasksRuntime_ACU(makeSettings(2), '当前输入', { reportWarning });
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    expect(reportWarning).toHaveBeenCalledWith(expect.stringContaining('任务回复存在未闭合（疑似截断）标签 [chaos]'));
    expect(unclosedMixedResult.successfulResults).toEqual([
      expect.objectContaining({
        taskId: 'mixed-tags',
        extractedTags: { memory: '注入记忆', chaos: '完整闭合' },
      }),
    ]);
  });

  describe('单独运行默认记忆召回', () => {
    const task = {
      id: 'defaultPlotTask', name: '默认任务', stage: 1, order: 0, maxRetries: 2,
      extractTags: 'recall,supplement', promptGroup: [{ role: 'user', content: '默认召回' }],
    };

    it.each(['now: AM0001', '<recall>now: AM0001'])('重试后仍缺完整标签时跳过召回，不保存或注入残片 (%s)', async raw => {
      mockCallApiWithPlotPreset.mockResolvedValue(raw);
      const reportWarning = vi.fn();
      const result = await runPlotTasksRuntime_ACU({ tasks: [task] }, '当前输入', { reportWarning });

      expect(reportWarning).not.toHaveBeenCalled();
      expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
      expect(result.skippedDefaultRecall).toBe(true);
      expect(result.finalMessage).toBeNull();
      expect(result.aggregatedTags.size).toBe(0);
      expect(mockBuildFinalPlotInjectionMessage).not.toHaveBeenCalled();
      expect(mockSetTempPlotToSave).not.toHaveBeenCalled();
      expect(mockSavePlotToLatestMessage).not.toHaveBeenCalled();
    });

    it('自定义任务即使沿用默认 ID 和标签也仍阻断', async () => {
      mockCallApiWithPlotPreset.mockResolvedValue('未返回有效标签');
      const custom = { ...task, promptGroup: [{ role: 'user', content: '自定义剧情' }] };
      const result = await runPlotTasksRuntime_ACU({ tasks: [custom] }, '当前输入');
      expect(result.abortedByStageFailure).toBe(true);
      expect(result.skippedDefaultRecall).not.toBe(true);
    });

    it('召回后还有其它任务时，仍按阶段失败处理', async () => {
      mockCallApiWithPlotPreset.mockResolvedValue('缺标签');
      const nextTask = { ...task, id: 'next', stage: 2 };
      const result = await runPlotTasksRuntime_ACU({ tasks: [task, nextTask] }, '当前输入');
      expect(result.abortedByStageFailure).toBe(true);
      expect(result.skippedDefaultRecall).not.toBe(true);
      expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    });

    it('重试后空回复不能沿用上一次缺标签的判定', async () => {
      mockCallApiWithPlotPreset.mockResolvedValueOnce('缺标签').mockResolvedValueOnce('');
      const result = await runPlotTasksRuntime_ACU({ tasks: [task] }, '当前输入');
      expect(result.abortedByStageFailure).toBe(true);
      expect(result.skippedDefaultRecall).not.toBe(true);
    });

    it('上次缺标签但最后一次请求失败时，保留 API 错误', async () => {
      mockCallApiWithPlotPreset.mockResolvedValueOnce('缺标签').mockRejectedValueOnce({ status: 401 });
      const result = await runPlotTasksRuntime_ACU({ tasks: [task] }, '当前输入');
      expect(result.apiRetriesExhausted).toBe(true);
      expect(result.skippedDefaultRecall).not.toBe(true);
    });
  });

  it('配置标签缺失且重试耗尽时停止后续阶段，不保存不完整结果', async () => {
    const plotSettings = {
      tasks: [
        {
          id: 'tag-fail', name: '标签失败任务', stage: 1, order: 1, maxRetries: 2,
          extractTags: 'plot', promptGroup: [{ role: 'user', content: 'stage-1-tag-fail' }],
        },
        {
          id: 'tag-next', name: '后续任务', stage: 2, order: 1, maxRetries: 1,
          promptGroup: [{ role: 'user', content: 'stage-2-continue' }],
        },
      ],
    };
    mockCallApiWithPlotPreset.mockResolvedValue('始终无标签');
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: ['plot'],
      extractedTags: {},
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.abortedByStageFailure).toBe(true);
    expect(result.apiRetriesExhausted).not.toBe(true);
    expect(result.finalMessage).toBeNull();
    expect(result.failedResults).toEqual([expect.objectContaining({ taskId: 'tag-fail', validationRetriesExhausted: true })]);
    expect(mockLogError).toHaveBeenCalledExactlyOnceWith('[剧情推进] 任务回复验收重试耗尽，本轮剧情推进失败。', {
      stage: 1,
      tasks: [{
        taskId: 'tag-fail',
        taskName: '标签失败任务',
        attempts: 2,
        reason: expect.stringContaining('任务回复未包含任何完整闭合的配置标签（可选：plot）'),
      }],
    });
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain('始终无标签');
    expect(result.successfulResults).toHaveLength(0);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(2);
    const retryMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
    expect(mockCallApiWithPlotPreset.mock.calls[0][0]).toHaveLength(1);
    expect(retryMessages).toHaveLength(2);
    expect(retryMessages[1].role).toBe('user');
    expect(retryMessages[1].content).toContain('<plot>...</plot>');
    expect(retryMessages[1].content).not.toContain('必选标签');
    expect(retryMessages[1].content).not.toContain('必须输出完整闭合的空标签');
    expect(JSON.stringify(retryMessages)).not.toContain('始终无标签');
    expect(mockCallApiWithPlotPreset.mock.calls.some((call: any[]) => call[0][0].content === 'stage-2-continue')).toBe(false);
    expect(mockSetTempPlotToSave).not.toHaveBeenCalled();
  });

  it('仅配置 extractInjectTags 且未提取标签时仍判定验收失败', async () => {
    const plotSettings = {
      tasks: [{
        id: 'inject-tag-fail', name: '注入标签失败任务', stage: 1, order: 1, maxRetries: 1,
        extractInjectTags: 'memory', promptGroup: [{ role: 'user', content: 'inject-tag-fail-prompt' }],
      }],
    };
    mockCallApiWithPlotPreset.mockResolvedValue('没有注入标签');
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: ['memory'],
      extractedTags: {},
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.abortedByStageFailure).toBe(true);
    expect(result.apiRetriesExhausted).not.toBe(true);
    expect(result.finalMessage).toBeNull();
    expect(result.failedResults).toEqual([expect.objectContaining({ taskId: 'inject-tag-fail', validationRetriesExhausted: true })]);
    expect(mockLogError).toHaveBeenCalledTimes(1);
    expect(mockLogError.mock.calls[0][1]).toMatchObject({
      stage: 1, tasks: [{ taskId: 'inject-tag-fail', attempts: 1 }],
    });
    expect(result.successfulResults).toHaveLength(0);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
  });

  it.each([
    { kind: 'success', expected: '' },
    { kind: 'empty', expected: '上一轮没有返回非空文本' },
    { kind: 'extraction', expected: '标签提取发生异常' },
    { kind: 'api', error: { status: 504 }, expected: '请求超时（HTTP 504）' },
    { kind: 'api', error: { status: 429 }, expected: '限流或配额受限（HTTP 429）' },
    { kind: 'api', error: { status: 503 }, expected: '服务端异常（HTTP 503）' },
    { kind: 'api', error: { name: 'TimeoutError' }, expected: '请求超时，未取得有效响应' },
    { kind: 'api', error: { name: 'TypeError', message: 'Failed to fetch' }, expected: '网络或传输异常' },
  ])('未配置标签时按长度验收，可重试场景 $kind 重试原请求且诊断不进入消息：$expected', async ({ kind, error, expected }) => {
    const plotSettings = {
      tasks: [{
        id: 'no-tag-config', name: '无标签配置任务', stage: 1, order: 1, maxRetries: 2, minLength: 2,
        promptGroup: [{ role: 'user', content: 'no-tag-config-prompt' }],
      }],
    };
    const sensitiveText = '私密接口正文 https://private.example token=secret';
    mockCallApiWithPlotPreset.mockResolvedValue('正常输出');
    if (kind === 'empty') mockCallApiWithPlotPreset.mockResolvedValueOnce('  ');
    if (kind === 'api') {
      const errObj = Object.assign(new Error(error?.message || sensitiveText), error);
      mockCallApiWithPlotPreset.mockRejectedValueOnce(errObj);
    }
    mockExtractPlotTagsFromResponse.mockReturnValue({
      tagNames: [],
      extractedTags: {},
      injectedFragments: [],
      injectOnlyTags: {},
      injectOnlyFragments: [],
      injectOnlyTagNames: [],
    });
    if (kind === 'extraction') {
      mockExtractPlotTagsFromResponse.mockImplementationOnce(() => { throw new Error(sensitiveText); });
    }

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(result.successfulResults).toEqual([
      expect.objectContaining({ taskId: 'no-tag-config', rawResponse: '正常输出' }),
    ]);
    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(kind === 'success' ? 1 : 2);
    expect(mockExtractPlotTagsFromResponse).toHaveBeenCalledTimes(kind === 'extraction' ? 2 : 1);
    const firstMessages = mockCallApiWithPlotPreset.mock.calls[0][0];
    expect(firstMessages).toEqual([{ role: 'user', content: 'no-tag-config-prompt' }]);
    if (kind !== 'success') {
      const retryMessages = mockCallApiWithPlotPreset.mock.calls[1][0];
      expect(retryMessages).toBe(firstMessages);
      expect(retryMessages).toEqual(firstMessages);
      expect(JSON.stringify(retryMessages)).not.toContain(sensitiveText);
      expect(JSON.stringify(mockLogWarn.mock.calls)).not.toContain(sensitiveText);
      if (kind === 'api') expect(JSON.stringify(mockLogWarn.mock.calls)).toContain(expected);
      expect(mockAbortableDelay).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    { error: { status: 401 }, expected: '鉴权或访问权限失败（HTTP 401）' },
    { error: { status: 403 }, expected: '鉴权或访问权限失败（HTTP 403）' },
    { error: { status: 404 }, expected: '拒绝了请求（HTTP 404）' },
    { error: { status: 400 }, expected: '拒绝了请求（HTTP 400）' },
    { error: { status: 413 }, expected: '请求体超过服务允许的大小（HTTP 413）' },
    { error: { name: 'ApiPresetUnresolvedError_ACU', code: 'API_PRESET_UNRESOLVED' }, expected: '预设无法解析' },
    { error: { name: 'AbortError' }, expected: '请求被中止（停止生成、切换聊天或宿主取消）' },
  ])('不可重试 API 错误 ($expected) 立即终止不盲目重试，返回真实 API 失败文案而非谎报验收失败', async ({ error, expected }) => {
    const plotSettings = {
      tasks: [{
        id: 'non-retryable-task', name: '不可重试任务', stage: 1, order: 1, maxRetries: 3, minLength: 2,
        promptGroup: [{ role: 'user', content: 'non-retryable-prompt' }],
      }],
    };
    const sensitiveText = '私密接口正文 https://private.example token=secret';
    mockCallApiWithPlotPreset.mockRejectedValue(Object.assign(new Error(sensitiveText), error));

    const result = await runPlotTasksRuntime_ACU(plotSettings, '当前输入');

    expect(mockCallApiWithPlotPreset).toHaveBeenCalledTimes(1);
    expect(mockAbortableDelay).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      finalMessage: null,
      abortedByStageFailure: true,
      apiRetriesExhausted: true,
    });
    expect(result.errorMessage).toContain('剧情推进 API 调用失败');
    expect(result.errorMessage).toContain('不可重试任务');
    expect(result.errorMessage).toContain(expected);
    expect(result.errorMessage).not.toContain('未通过验收');
    expect(JSON.stringify(mockLogWarn.mock.calls)).not.toContain(sensitiveText);
    expect(mockLogError).toHaveBeenCalled();
    expect(JSON.stringify(mockLogError.mock.calls)).toContain('[剧情推进]');
    expect(JSON.stringify(mockLogError.mock.calls)).toContain(expected);
  });

  it('旧输入包装后追加的新输入必须保留', async () => {
    const input = '以下是用户的本轮输入：\n<本轮用户输入>旧行动</本轮用户输入>\n新增行动必须保留';
    await runPlotTasksRuntime_ACU({
      tasks: [{ id: 'review-input', name: '输入保真', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '$8' }] }],
    }, input);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toContain('新增行动必须保留');
  });

  it.each([
    ['普通输入', '普通输入'],
    ['<本轮用户输入>行动</本轮用户输入>', '行动'],
    ['以下是用户的本轮输入：\n<本轮用户输入>行动</本轮用户输入>', '行动'],
    ['<本轮用户输入><本轮用户输入>行动</本轮用户输入></本轮用户输入>', '行动'],
    ['前缀<本轮用户输入>行动</本轮用户输入>', '前缀<本轮用户输入>行动</本轮用户输入>'],
    ['<本轮用户输入>旧</本轮用户输入><本轮用户输入>新</本轮用户输入>', '<本轮用户输入>旧</本轮用户输入><本轮用户输入>新</本轮用户输入>'],
    ['<本轮用户输入>未闭合', '<本轮用户输入>未闭合'],
    ['<本轮用户输入> </本轮用户输入>', '<本轮用户输入> </本轮用户输入>'],
  ])('输入外壳只剥完整包围边界：%s', async (input, expected) => {
    await runPlotTasksRuntime_ACU({
      tasks: [{ id: 'input-boundary', name: '输入边界', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{ role: 'user', content: '$8' }] }],
    }, input);
    expect(mockCallApiWithPlotPreset.mock.calls[0][0][0].content).toBe(expected);
  });

  it('T16：{zhaohui}/{sulv1} 替换无花括号残留，且单遍内容槽位注入阻止 $1/$8 二次误替换', async () => {
    mockBuildCombinedWorldbookContentByStrategy.mockResolvedValue('世界书含 $5 和 {zhaohui} 和 zhaohui 和 $&');
    mockFormatSummaryIndexForPlot.mockReturnValue({ success: true, content: 'AM0001 | 纪要真值' });

    await runPlotTasksRuntime_ACU({
      recallCount: 25,
      rateMain: 3,
      tasks: [{
        id: 'tpl-order', name: '模板顺序', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{
          role: 'user',
          content: 'min({zhaohui}, total) / 裸zhaohui / {sulv1} / $1 / $5 / $8',
        }],
      }],
    }, '用户输入含 $5 和 {zhaohui} 和 zhaohui');

    const sent = mockCallApiWithPlotPreset.mock.calls[0][0][0].content;
    expect(sent).toContain('min(25, total) / 裸25 / 3 /');
    expect(sent).not.toContain('{25}');
    expect(sent).not.toContain('{3}');
    // 世界书与用户输入中的 $5 / {zhaohui} / zhaohui 必须原样保留，不得被二次替换
    expect(sent).toContain('世界书含 $5 和 {zhaohui} 和 zhaohui 和 $&');
    expect(sent).toContain('用户输入含 $5 和 {zhaohui} 和 zhaohui');
    expect(sent).toContain('AM0001 | 纪要真值');
  });

  it('T16：$7 默认先剥离思考块与 StatusPlaceHolderImpl；$5 不受 contextExcludeRules 误杀且去重双重事件概览壳', async () => {
    mockGetChatArray.mockReturnValue([
      { is_user: false, mes: '<think>隐藏推理内容</think>前文正文<StatusPlaceHolderImpl>状态栏噪声</StatusPlaceHolderImpl><p>段落</p>' },
      { is_user: true, mes: '本轮输入' },
    ]);
    mockGetSummaryIndexContentForPlot.mockResolvedValue('<已发生的事件概览>\n| 时间跨度 | 概要 | 编码索引 |\n| 2026-03-01 | 关键事件 | AM0001 |\n</已发生的事件概览>');
    // 模拟宽泛的 contextExcludeRules：会把非真值槽位中的“关键事件”删掉
    mockApplyExcludeRulesToText.mockImplementation((text: string) => String(text ?? '').replace(/关键事件/g, '[已排除]'));

    await runPlotTasksRuntime_ACU({
      contextTurnCount: 1,
      contextExcludeRules: [{ start: '关键', end: '事件' }],
      tasks: [{
        id: 'slot-isolation', name: '槽位隔离', stage: 1, order: 1, maxRetries: 1,
        promptGroup: [{
          role: 'user',
          content: '<已发生的事件概览>\n$5\n</已发生的事件概览>\n$7\n$8',
        }],
      }],
    }, '本轮输入提到关键事件');

    const sent = mockCallApiWithPlotPreset.mock.calls[0][0][0].content;
    // $7 已彻底剥离思考块与 StatusPlaceHolderImpl 内容
    expect(sent).toContain('前文正文段落');
    expect(sent).not.toContain('隐藏推理内容');
    expect(sent).not.toContain('状态栏噪声');
    // $5 真值槽位未被 contextExcludeRules 误杀，且没有双重 <已发生的事件概览>
    expect(sent).toContain('| 2026-03-01 | 关键事件 | AM0001 |');
    expect(sent.match(/<已发生的事件概览>/g)?.length).toBe(1);
    expect(sent.match(/<\/已发生的事件概览>/g)?.length).toBe(1);
    // 非真值槽位（$8）仍正常受 contextExcludeRules 处理
    expect(sent).toContain('本轮输入提到[已排除]');
  });


});