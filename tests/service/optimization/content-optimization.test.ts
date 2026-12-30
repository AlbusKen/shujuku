/**
 * tests/service/optimization/content-optimization.test.ts
 * 正文优化服务 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockSettings, mockState, mockSaveCache, mockLoadCache, mockBuildCombinedWorldbook, mockGetLorebookEntriesStrict, mockGetCurrentCharacterWorldbookBinding, mockGetWorldbookContentForPlot, mockGetSummaryIndexContentForPlot, mockGetPlotFromHistory, mockFormatSummaryIndex, mockFormatOutlineTable, mockGetChatArray } = vi.hoisted(() => ({
  mockSettings: {
    contentOptimizationSettings: { maxOptimizations: 10, loopCount: 1, retryCount: 3 },
    plotSettings: {},
  } as any,
  mockState: {
    currentJsonTableData: null as any,
  },
  mockSaveCache: vi.fn(),
  mockLoadCache: vi.fn(() => null),
  mockBuildCombinedWorldbook: vi.fn(async () => ''),
  mockGetLorebookEntriesStrict: vi.fn(async () => ({
    status: 'success',
    source: 'shared_worldbook_reader',
    validationPolicy: 'trusted_direct',
    runId: 'test',
    entriesByBook: {},
    invalidBookNames: [],
    failedBookNames: [],
    failedBooks: [],
    staleBookNames: [],
  })),
  mockGetCurrentCharacterWorldbookBinding: vi.fn(async () => ({
    primary: null as string | null,
    additional: [] as string[],
    orderedNames: [] as string[],
    apiSource: 'getCharWorldbookNames' as const,
  })),
  mockGetWorldbookContentForPlot: vi.fn(async () => ''),
  mockGetSummaryIndexContentForPlot: vi.fn(async () => null),
  mockGetPlotFromHistory: vi.fn(() => ''),
  mockFormatSummaryIndex: vi.fn(() => ({ success: false, content: '' })),
  mockFormatOutlineTable: vi.fn(() => ''),
  mockGetChatArray: vi.fn(() => [] as any[]),
}));

vi.mock('../../../src/shared/defaults-json.js', () => ({
  DEFAULT_CONTENT_OPTIMIZATION_PROMPT_GROUP_ACU: [],
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: mockSettings,
  get currentJsonTableData_ACU() { return mockState.currentJsonTableData; },
  currentChatFileIdentifier_ACU: 'chat-opt-test',
}));

vi.mock('../../../src/data/gateways/character-gateway', () => ({
  getCurrentCharacterWorldbookBinding_ACU: mockGetCurrentCharacterWorldbookBinding,
}));

vi.mock('../../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: mockGetChatArray,
}));

vi.mock('../../../src/data/gateways/host-state-gateway', () => ({
  getPersonaDescription_ACU: vi.fn(() => ''),
  getCharDescription_ACU: vi.fn(() => ''),
  getCurrentCharacterId_ACU: vi.fn(() => 'char-1'),
}));

vi.mock('../../../src/service/ai/api-call', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/ai/api-call')>();
  return {
    ...actual,
    callAIWithPreset_ACU: vi.fn(),
  };
});

vi.mock('../../../src/shared/text-optimization', () => ({
  applyOptimizations_ACU: vi.fn((content: string) => content),
}));

vi.mock('../../../src/shared/utils', () => ({
  isEntryBlocked_ACU: vi.fn(() => false),
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));

vi.mock('../../../src/data/storage/optimization-cache-storage', () => ({
  saveOptimizationBaseToCache_ACU: mockSaveCache,
  loadOptimizationBaseFromCache_ACU: mockLoadCache,
}));

vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  formatOutlineTableForPlot_ACU: mockFormatOutlineTable,
  formatSummaryIndexForPlot_ACU: mockFormatSummaryIndex,
  getLatestAIMessageContent_ACU: vi.fn(() => ''),
  getLatestUserMessageContent_ACU: vi.fn(() => ''),
  composeSeedMatchContent_ACU: (userContent: string, aiContent: string) => [userContent, aiContent].filter(Boolean).join('\n'),
  getPlotFromHistory_ACU: mockGetPlotFromHistory,
  getWorldbookContentForPlot_ACU: mockGetWorldbookContentForPlot,
  parseCalcTags_ACU: vi.fn((s: string) => s),
  parseIfBlockRecursive_ACU: vi.fn((s: string) => s),
  parseMaxTags_ACU: vi.fn((s: string) => s),
  parseMinTags_ACU: vi.fn((s: string) => s),
  parseRandomTags_ACU: vi.fn((s: string) => s),
  replaceCalcVariables_ACU: vi.fn((s: string) => s),
  replaceMaxVariables_ACU: vi.fn((s: string) => s),
  replaceMinVariables_ACU: vi.fn((s: string) => s),
  replaceRandomVariables_ACU: vi.fn((s: string) => s),
}));

vi.mock('../../../src/service/worldbook/pipeline', () => ({
  buildCombinedWorldbookContentByStrategy_ACU: mockBuildCombinedWorldbook,
  getLorebookEntriesStrict_ACU: mockGetLorebookEntriesStrict,
  createStrictLorebookReadError_ACU: vi.fn((res: any) => new Error(`StrictLorebookRead:${res?.status}`)),
}));

vi.mock('../../../src/shared/defaults', async importOriginal => ({
  ...(await importOriginal<object>()),
  buildDefaultContentOptimizationPromptGroup_ACU: vi.fn(() => []),
  buildDefaultContentRewritePromptGroup_ACU: vi.fn(() => []),
  defaultVectorMemoryConfig_ACU: {
    enabled: false,
    threshold: 50,
    archiveTriggerCount: 9,
    archiveBatchSize: 3,
    archiveMaxConcurrency: 3,
    summaryIndexArchiveMaxConcurrency: 30,
    summaryIndexArchiveEmbeddingConcurrency: 3,
    topK: 200,
    minScore: 0.45,
    embeddingEndpoint: '',
    embeddingApiKey: '',
    embeddingModel: '',
    rerankEndpoint: '',
    rerankApiKey: '',
    rerankModel: '',
  },
}));

vi.mock('../../../src/service/runtime/template-vars/sql-query-var', () => ({
  withSqlTemplateReadContext_ACU: <T>(_context: unknown, run: () => T): T => run(),
  replaceDbSqlVariables: vi.fn((s: string) => s),
}));

import {
  setLastOptimizationBase_ACU,
  getLastOptimizationBase_ACU,
  cancelContentOptimization_ACU,
  ensureOptimizationNotCancelled_ACU,
  _set_contentOptimizationAbortRequested_ACU,
  _set_optimizationProgressToast_ACU,
  optimizationProgressToast_ACU,
} from '../../../src/service/optimization/content-optimization';

beforeEach(() => {
  vi.clearAllMocks();
  _set_contentOptimizationAbortRequested_ACU(false);
  mockLoadCache.mockReturnValue(null);
  mockState.currentJsonTableData = null;
  mockSettings.plotSettings = {};
  mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 3 };
  mockBuildCombinedWorldbook.mockResolvedValue('');
  mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
    primary: null,
    additional: [],
    orderedNames: [],
    apiSource: 'getCharWorldbookNames',
  });
  mockGetLorebookEntriesStrict.mockResolvedValue({
    status: 'success',
    source: 'shared_worldbook_reader',
    validationPolicy: 'trusted_direct',
    runId: 'test',
    entriesByBook: {},
    invalidBookNames: [],
    failedBookNames: [],
    failedBooks: [],
    staleBookNames: [],
  });
  mockGetSummaryIndexContentForPlot.mockResolvedValue(null);
  mockGetPlotFromHistory.mockReturnValue('');
  mockFormatSummaryIndex.mockReturnValue({ success: false, content: '' });
  mockFormatOutlineTable.mockReturnValue('');
  mockGetChatArray.mockReturnValue([]);
});

// ═══ setLastOptimizationBase_ACU ═══
describe('setLastOptimizationBase_ACU', () => {
  it('保存优化基准', () => {
    const result = setLastOptimizationBase_ACU({
      messageIndex: 5,
      messageId: 'msg1',
      baseContent: '原始内容',
    });
    expect(result.messageIndex).toBe(5);
    expect(result.messageId).toBe('msg1');
    expect(result.baseContent).toBe('原始内容');
    expect(result.updatedAt).toBeGreaterThan(0);
    expect(mockSaveCache).toHaveBeenCalled();
  });

  it('空 payload 使用默认值', () => {
    const result = setLastOptimizationBase_ACU();
    expect(result.messageIndex).toBe(-1);
    expect(result.messageId).toBeNull();
    expect(result.baseContent).toBe('');
  });

  it('非整数 messageIndex 使用 -1', () => {
    const result = setLastOptimizationBase_ACU({ messageIndex: 'abc' });
    expect(result.messageIndex).toBe(-1);
  });
});

// ═══ getLastOptimizationBase_ACU ═══
describe('getLastOptimizationBase_ACU', () => {
  it('有内存缓存时返回内存缓存', () => {
    setLastOptimizationBase_ACU({ messageIndex: 3, baseContent: '缓存内容' });
    const result = getLastOptimizationBase_ACU();
    expect(result).not.toBeNull();
    expect(result!.baseContent).toBe('缓存内容');
  });

  it('无内存缓存时从持久化缓存加载', () => {
    mockLoadCache.mockReturnValue({ messageIndex: 2, baseContent: '持久化内容' });
    // 先清除内存缓存
    setLastOptimizationBase_ACU({ baseContent: '' });
    const result = getLastOptimizationBase_ACU();
    expect(result).not.toBeNull();
    expect(result!.baseContent).toBe('持久化内容');
  });

  it('无任何缓存时返回 null', () => {
    // 清除内存缓存
    setLastOptimizationBase_ACU({ baseContent: '' });
    mockLoadCache.mockReturnValue(null);
    const result = getLastOptimizationBase_ACU();
    expect(result).toBeNull();
  });
});

// ═══ cancelContentOptimization_ACU ═══
describe('cancelContentOptimization_ACU', () => {
  it('取消优化', () => {
    const result = cancelContentOptimization_ACU();
    expect(result.cancelled).toBe(true);
    expect(result.reason).toContain('终止');
  });

  it('自定义取消原因', () => {
    const result = cancelContentOptimization_ACU('自定义原因');
    expect(result.reason).toBe('自定义原因');
  });
});

// ═══ ensureOptimizationNotCancelled_ACU ═══
describe('ensureOptimizationNotCancelled_ACU', () => {
  it('未取消时不抛错', () => {
    _set_contentOptimizationAbortRequested_ACU(false);
    expect(() => ensureOptimizationNotCancelled_ACU()).not.toThrow();
  });

  it('已取消时抛错', () => {
    cancelContentOptimization_ACU();
    expect(() => ensureOptimizationNotCancelled_ACU()).toThrow('终止');
  });
});

// ═══ _set_contentOptimizationAbortRequested_ACU ═══
describe('_set_contentOptimizationAbortRequested_ACU', () => {
  it('设置为 true 后 ensureOptimizationNotCancelled 抛错', () => {
    _set_contentOptimizationAbortRequested_ACU(true);
    expect(() => ensureOptimizationNotCancelled_ACU()).toThrow();
  });
  it('设置为 false 后 ensureOptimizationNotCancelled 不抛错', () => {
    _set_contentOptimizationAbortRequested_ACU(false);
    expect(() => ensureOptimizationNotCancelled_ACU()).not.toThrow();
  });
});

// ═══ _set_optimizationProgressToast_ACU ═══
describe('_set_optimizationProgressToast_ACU', () => {
  it('设置 toast 值后变量更新为该值', () => {
    const toast = { message: '优化中...' };
    _set_optimizationProgressToast_ACU(toast);
    expect(optimizationProgressToast_ACU).toBe(toast);
    expect(optimizationProgressToast_ACU.message).toBe('优化中...');
  });
  it('设置为 null 后变量为 null', () => {
    _set_optimizationProgressToast_ACU({ message: '先设置一个值' });
    expect(optimizationProgressToast_ACU).not.toBeNull();
    _set_optimizationProgressToast_ACU(null);
    expect(optimizationProgressToast_ACU).toBeNull();
  });
});

// ═══ performContentOptimization_ACU ═══
describe('performContentOptimization_ACU', () => {
  it('API 调用成功且解析成功时返回优化结果', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    const { applyOptimizations_ACU } = await import('../../../src/shared/text-optimization');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValue(JSON.stringify({
      optimizations: [
        { type: 'replace', original: '旧文本', optimized: '新文本', plan: '优化计划' },
      ],
      summary: '优化总结',
    }));
    vi.mocked(applyOptimizations_ACU).mockReturnValue('优化后的内容');

    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('原始内容', { currentLoop: 1 });
    expect(result.success).toBe(true);
    expect(result.optimizations).toBeDefined();
    expect(result.optimizedContent).toBe('优化后的内容');
  });

  it('API 返回空响应时所有重试失败', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValue('');

    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 1 };
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('内容', {});
    expect(result.success).toBe(false);
    expect(result.retryExhausted).toBe(true);
  });

  it('API 抛错时重试后失败', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    vi.mocked(callAIWithPreset_ACU).mockRejectedValue(new Error('网络错误'));

    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 1 };
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('内容', {});
    expect(result.success).toBe(false);
    expect(result.lastError).toBeInstanceOf(Error);
  });

  it('401/403 不可重试错误立即停止重试并保留 lastError', async () => {
    const { callAIWithPreset_ACU, AgentApiHttpError_ACU } = await import('../../../src/service/ai/api-call');
    const authErr = new AgentApiHttpError_ACU(401, 'API 请求失败: 401 — invalid key');
    vi.mocked(callAIWithPreset_ACU).mockRejectedValue(authErr);

    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 3 };
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('内容', {});
    expect(result.success).toBe(false);
    expect(callAIWithPreset_ACU).toHaveBeenCalledTimes(1);
    expect(result.lastError).toBe(authErr);
    expect(result.error).toContain('401');
  });

  it('取消时 ensureOptimizationNotCancelled_ACU 抛出 AbortError（含已中止/终止），performContentOptimization_ACU 中止并不重试', async () => {
    cancelContentOptimization_ACU();
    let caught: any;
    try { ensureOptimizationNotCancelled_ACU(); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.name).toBe('AbortError');
    expect(caught.message).toContain('已中止');
    expect(caught.message).toContain('终止');

    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 3 };
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('内容', {});
    expect(result).toMatchObject({ success: false, cancelled: true });
    expect(callAIWithPreset_ACU).not.toHaveBeenCalled();
  });

  it('解析失败不双打 logError_ACU，重试 API 失败日志不再误带「解析失败」，应用失败与解析失败独立记录', async () => {
    const { callAIWithPreset_ACU, AgentApiHttpError_ACU } = await import('../../../src/service/ai/api-call');
    const { logError_ACU } = await import('../../../src/shared/utils');
    const { applyOptimizations_ACU } = await import('../../../src/shared/text-optimization');

    vi.mocked(callAIWithPreset_ACU)
      .mockResolvedValueOnce('not-valid-json')
      .mockRejectedValueOnce(new AgentApiHttpError_ACU(401, 'API 请求失败: 401 — unauthorized'));

    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 2 };
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('原始内容', {});
    expect(result.success).toBe(false);
    const errorLogs = vi.mocked(logError_ACU).mock.calls.map(args => String(args[0]));
    expect(errorLogs.filter(msg => msg.includes('解析响应失败'))).toHaveLength(1);
    expect(errorLogs.some(msg => msg.includes('JSON解析失败'))).toBe(false);
    const retryLog = errorLogs.find(msg => msg.includes('重新调用 AI API 失败'));
    expect(retryLog).toBeDefined();
    expect(retryLog).not.toContain('解析失败');

    vi.clearAllMocks();
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce(JSON.stringify({
      optimizations: [{ type: 'replace', original: 'a', optimized: 'b', plan: 'p' }],
      summary: 's',
    }));
    vi.mocked(applyOptimizations_ACU).mockImplementationOnce(() => { throw new Error('apply boom'); });
    const applyResult = await performContentOptimization_ACU('原始内容', {});
    expect(applyResult.success).toBe(false);
    expect(applyResult.error).toContain('apply boom');
    expect(vi.mocked(logError_ACU).mock.calls[0][0]).toContain('应用优化项到正文失败');
  });

  it('rewrite 全文重写模式剥离 <pre>/<think>、注入附加要求，并仅替换提取标签内部保留外围状态栏', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValue('<pre>先审稿分析300字</pre>\n<content>全新的自然正文</content>');

    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      extractTags: 'content',
      extractRules: [{ start: '<content', end: '</content>' }],
      excludeTags: 'think',
      retryCount: 1,
      rewritePromptGroup: [
        { role: 'USER', content: '请重写：\n$CONTENT' },
      ],
    };

    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const source = '<think>旧思考</think>\n<content id="main">生硬的旧正文</content>\n<status>体力: 80</status>';
    const result = await performContentOptimization_ACU(source, {
      mode: 'rewrite',
      feedback: '台词更简练自然',
    });

    expect(result.success).toBe(true);
    expect(result.mode).toBe('rewrite');
    expect(result.optimizedContent).toBe('<think>旧思考</think>\n<content id="main">全新的自然正文</content>\n<status>体力: 80</status>');

    const sentMessages = vi.mocked(callAIWithPreset_ACU).mock.calls[0][0];
    expect(sentMessages[0].content).toContain('生硬的旧正文');
    expect(sentMessages[0].content).not.toContain('体力: 80');
    expect(sentMessages[0].content).toContain('【本轮附加要求（最高优先级，请严格遵守）】\n台词更简练自然');
  });

  it('存在自定义 promptGroup 时，rewrite 模式仍使用独立 rewritePromptGroup 或内置全文重写提示词，且拦截误输出的局部替换 JSON', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('{\n  "optimizations": [\n    { "type": "replace", "original": "甲", "optimized": "乙" }\n  ],\n  "summary": "局部替换"\n}');

    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      retryCount: 1,
      promptGroup: [
        { role: 'USER', content: '自定义局部替换 JSON 提示词：\n$CONTENT' },
      ],
    };

    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');
    const result = await performContentOptimization_ACU('甲乙丙丁的一段原始正文', { mode: 'rewrite' });

    const sentMessages = vi.mocked(callAIWithPreset_ACU).mock.calls[0][0];
    expect(sentMessages.map((m: any) => m.content).join('\n')).not.toContain('自定义局部替换 JSON 提示词');
    expect(result.success).toBe(false);
    expect(result.error).toContain('局部替换 JSON');
  });

  it('cancelContentOptimization_ACU 触发 AbortSignal 立即中断正在进行的 AI 请求', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    vi.mocked(callAIWithPreset_ACU).mockImplementationOnce((_msgs: any[], _preset?: string, _max?: number, signal?: AbortSignal | null) => {
      return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });

    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      retryCount: 3,
    };

    const { performContentOptimization_ACU, cancelContentOptimization_ACU, _set_contentOptimizationAbortRequested_ACU } = await import('../../../src/service/optimization/content-optimization');
    _set_contentOptimizationAbortRequested_ACU(false);

    const pending = performContentOptimization_ACU('一段需要被取消的长正文内容', { mode: 'rewrite' });
    await new Promise(resolve => setTimeout(resolve, 10));
    cancelContentOptimization_ACU('用户点击终止');

    const cancelledRes = await pending;
    expect(cancelledRes.success).toBe(false);
    expect((cancelledRes as any).cancelled).toBe(true);
    expect(vi.mocked(callAIWithPreset_ACU)).toHaveBeenCalledTimes(1);
    const passedSignal = vi.mocked(callAIWithPreset_ACU).mock.calls[0][3] as AbortSignal;
    expect(passedSignal?.aborted).toBe(true);
  });

  it('[P1-1] cleanRewriteResponse_ACU 复用 stripThinkingBlocks_ACU 处理带属性/嵌套/未闭合思考块与 pre/prex', async () => {
    const { cleanRewriteResponse_ACU } = await import('../../../src/service/optimization/content-optimization');

    const raw = [
      '<think type="draft">外层思考<thinking>嵌套思考</thinking></think>',
      '<pre class="review">审稿分析内容</pre>',
      '<prex>额外预分析</prex>',
      '```markdown',
      '真正的重写正文第一段',
      '```',
      '<thought>尾部未闭合思考',
    ].join('\n');

    expect(cleanRewriteResponse_ACU(raw)).toBe('真正的重写正文第一段');
  });

  it('[P1-2] 多条 extractRules 命中或提取区内嵌 excludeRules 时阻断破坏性覆盖，边缘排除块可安全保留', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    const { performContentOptimization_ACU, resolveRewriteSourceSegment_ACU } = await import('../../../src/service/optimization/content-optimization');

    // 场景 1：命中 >= 2 条 extractRules，禁止静默抹除外围状态栏
    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      extractRules: [
        { start: '<part1>', end: '</part1>' },
        { start: '<part2>', end: '</part2>' },
      ],
      retryCount: 1,
    };
    const multiSource = '<part1>上半段</part1>\n<status>HP: 99</status>\n<part2>下半段</part2>';
    const multiRes = await performContentOptimization_ACU(multiSource, { mode: 'rewrite' });
    expect(multiRes.success).toBe(false);
    expect(multiRes.error).toContain('多个提取标签区间');
    expect(callAIWithPreset_ACU).not.toHaveBeenCalled();

    // 场景 2：单条 extractRules 内部嵌有 excludeRules（破坏连续回填），必须阻断不静默丢失排除块
    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      extractRules: [{ start: '<content>', end: '</content>' }],
      excludeRules: [{ start: '<secret>', end: '</secret>' }],
      retryCount: 1,
    };
    const embeddedExcludeSource = '<content>前半段<secret>内部隐藏信息</secret>后半段</content>\n<status>HP: 80</status>';
    const embeddedRes = await performContentOptimization_ACU(embeddedExcludeSource, { mode: 'rewrite' });
    expect(embeddedRes.success).toBe(false);
    expect(embeddedRes.error).toContain('排除规则');
    expect(callAIWithPreset_ACU).not.toHaveBeenCalled();

    // 场景 3：单条 extractRules 内部仅在首尾边缘有 excludeRules，可安全收缩 replaceRange 保留边缘排除块与外围状态栏
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('重写后的核心正文');
    const edgeExcludeSource = '<content><secret>头部注释</secret>\n旧核心正文\n</content>\n<status>HP: 80</status>';
    const seg = resolveRewriteSourceSegment_ACU(edgeExcludeSource, mockSettings.contentOptimizationSettings);
    expect(seg.unsafeWritebackError).toBeUndefined();
    expect(seg.promptContent).toBe('旧核心正文');
    const edgeRes = await performContentOptimization_ACU(edgeExcludeSource, { mode: 'rewrite' });
    expect(edgeRes.success).toBe(true);
    expect(edgeRes.optimizedContent).toBe('<content><secret>头部注释</secret>\n重写后的核心正文\n</content>\n<status>HP: 80</status>');
  });

  it('[Feature 3] 正文包含字面量 $FEEDBACK 与 $&/$$ 时不会被误替换，模板 $FEEDBACK 精确注入', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');

    // 模板不含 $FEEDBACK，正文恰好包含字面量 $FEEDBACK 和 $&/$$
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('重写结果A');
    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      retryCount: 1,
      rewritePromptGroup: [
        { role: 'USER', content: '请重写正文：\n$CONTENT' },
      ],
    };
    const bodyWithLiterals = '角色说：“变量 $FEEDBACK 的价格是 $& 和 $$100。”';
    await performContentOptimization_ACU(bodyWithLiterals, { mode: 'rewrite', feedback: '语气更沉稳' });
    const sent1 = vi.mocked(callAIWithPreset_ACU).mock.calls[0][0][0].content;
    expect(sent1).toContain(bodyWithLiterals);
    expect(sent1).toContain('【本轮附加要求（最高优先级，请严格遵守）】\n语气更沉稳');

    // 模板显式包含 $FEEDBACK，正文也包含字面量 $FEEDBACK
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('重写结果B');
    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      retryCount: 1,
      rewritePromptGroup: [
        { role: 'USER', content: '附加指令：$FEEDBACK\n正文：\n$CONTENT' },
      ],
    };
    await performContentOptimization_ACU(bodyWithLiterals, { mode: 'rewrite', feedback: '保留 $& 符号' });
    const sent2 = vi.mocked(callAIWithPreset_ACU).mock.calls[1][0][0].content;
    expect(sent2).toBe(`附加指令：保留 $& 符号\n正文：\n${bodyWithLiterals}`);
  });

  it('无剧情推进时（$6 等占位符为空串）替换为空字符串且不泄漏字面量 "$6"，同时不误伤正文里的 "$6"/"$$100"', async () => {
    const { callAIWithPreset_ACU } = await import('../../../src/service/ai/api-call');
    const { performContentOptimization_ACU } = await import('../../../src/service/optimization/content-optimization');

    mockGetPlotFromHistory.mockReturnValue('');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('重写结果空规划');
    mockSettings.contentOptimizationSettings = {
      rewriteMode: 'rewrite',
      retryCount: 1,
      rewritePromptGroup: [
        { role: 'USER', content: '<上轮规划>$6</上轮规划>\n<世界书>$1</世界书>\n<角色>$C</角色>\n<正文>\n$CONTENT\n</正文>' },
      ],
    };

    const bodyText = '她掏出 $6 枚硬币和 $$100 钞票，说：“变量 $C 不要改。”';
    await performContentOptimization_ACU(bodyText, { mode: 'rewrite' });
    const sentEmptyPlot = vi.mocked(callAIWithPreset_ACU).mock.calls[0][0][0].content;
    expect(sentEmptyPlot).toBe(`<上轮规划></上轮规划>\n<世界书></世界书>\n<角色></角色>\n<正文>\n${bodyText}\n</正文>`);
    expect(sentEmptyPlot).not.toContain('<上轮规划>$6</上轮规划>');

    // 有剧情推进内容时正常填充 $6
    mockGetPlotFromHistory.mockReturnValue('本轮规划：探索地下密室');
    vi.mocked(callAIWithPreset_ACU).mockResolvedValueOnce('重写结果有规划');
    await performContentOptimization_ACU(bodyText, { mode: 'rewrite' });
    const sentWithPlot = vi.mocked(callAIWithPreset_ACU).mock.calls[1][0][0].content;
    expect(sentWithPlot).toContain('<上轮规划>本轮规划：探索地下密室</上轮规划>');
    expect(sentWithPlot).toContain(bodyText);
  });
});

// ═══ getOptimizationPlaceholders_ACU（脱离 plotSettings） ═══
describe('getOptimizationPlaceholders_ACU 解耦', () => {
  it('plotSettings 为空或 disabled 且模式为 classic / hybrid_algo 时，仍按 contentOptimizationSettings.worldbookConfig 读取 $1 和本地纪要 $5，且 $6 安全返回空串', async () => {
    const { getOptimizationPlaceholders_ACU } = await import('../../../src/service/optimization/content-optimization');

    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: 'CharPrimaryBook',
      additional: [],
      orderedNames: ['CharPrimaryBook'],
      apiSource: 'getCharWorldbookNames',
    });
    mockGetChatArray.mockReturnValue([
      { is_user: true, mes: '上一轮用户发言' },
      { is_user: false, mes: '上一轮 AI 回复' },
    ]);
    mockBuildCombinedWorldbook.mockImplementation(async (options: any) => {
      return `BOOKS:${(options.bookNames || []).join(',')}|USER:${options.baseScanText}`;
    });
    mockState.currentJsonTableData = {
      sheet_summary: {
        name: '纪要表',
        content: [
          ['row_id', '概要', '编码索引'],
          ['1', '主角进入钟楼', 'AM0001'],
        ],
      },
    };
    mockFormatSummaryIndex.mockReturnValue({ success: true, content: '本地纪要索引内容' });
    mockGetPlotFromHistory.mockReturnValue('');

    // 场景 1：plotSettings 为空 + classic 模式 + 默认 character 来源
    mockSettings.plotSettings = null;
    mockSettings.fillMode = 'classic';
    mockSettings.contentOptimizationSettings = { maxOptimizations: 10, loopCount: 1, retryCount: 1 };

    const resClassic = await getOptimizationPlaceholders_ACU('本轮输入');
    expect(resClassic.$1).toContain('BOOKS:CharPrimaryBook');
    expect(resClassic.$1).toContain('本轮输入');
    expect(resClassic.$5).toBe('本地纪要索引内容');
    expect(resClassic.$6).toBe('');
    expect(mockGetWorldbookContentForPlot).not.toHaveBeenCalled();
    expect(mockGetSummaryIndexContentForPlot).not.toHaveBeenCalled();

    // 场景 2：plotSettings.enabled = false + hybrid_algo 模式 + 手动指定世界书
    vi.clearAllMocks();
    mockBuildCombinedWorldbook.mockImplementation(async (options: any) => `BOOKS:${(options.bookNames || []).join(',')}`);
    mockGetLorebookEntriesStrict.mockResolvedValue({
      status: 'success',
      source: 'shared_worldbook_reader',
      validationPolicy: 'validate_list',
      runId: 'test',
      entriesByBook: {
        ManualBookA: [
          { comment: 'TavernDB-ACU-CustomExport-纪要索引', content: '<已发生的事件概览>\n手动书纪要索引\n</已发生的事件概览>', enabled: true },
        ],
      },
      invalidBookNames: [],
      failedBookNames: [],
      failedBooks: [],
      staleBookNames: [],
    });
    mockGetPlotFromHistory.mockImplementation(() => { throw new Error('无剧情历史'); });
    mockSettings.plotSettings = { enabled: false };
    mockSettings.fillMode = 'hybrid_algo';
    mockSettings.contentOptimizationSettings = {
      maxOptimizations: 10,
      loopCount: 1,
      retryCount: 1,
      worldbookConfig: {
        source: 'manual',
        manualSelection: ['ManualBookA'],
      },
    };

    const resHybrid = await getOptimizationPlaceholders_ACU('混合模式输入');
    expect(resHybrid.$1).toBe('BOOKS:ManualBookA');
    expect(resHybrid.$5).toBe('手动书纪要索引');
    expect(resHybrid.$6).toBe('');
    expect(mockGetCurrentCharacterWorldbookBinding).not.toHaveBeenCalled();
    expect(mockGetWorldbookContentForPlot).not.toHaveBeenCalled();
    expect(mockGetSummaryIndexContentForPlot).not.toHaveBeenCalled();
  });

  it('修改 plotSettings.plotWorldbookConfig 不影响正文替换的 $1 读取结果', async () => {
    const { getOptimizationPlaceholders_ACU } = await import('../../../src/service/optimization/content-optimization');

    mockGetCurrentCharacterWorldbookBinding.mockResolvedValue({
      primary: 'CharLorebook',
      additional: [],
      orderedNames: ['CharLorebook'],
      apiSource: 'getCharWorldbookNames',
    });
    mockBuildCombinedWorldbook.mockImplementation(async (options: any) => (options.bookNames || []).join(','));
    mockSettings.contentOptimizationSettings = {
      worldbookConfig: {
        source: 'character',
        manualSelection: [],
      },
    };

    mockSettings.plotSettings = {
      plotWorldbookConfig: {
        source: 'manual',
        manualSelection: ['PlotOnlyBook1'],
      },
    };
    const first = await getOptimizationPlaceholders_ACU('测试');

    mockSettings.plotSettings.plotWorldbookConfig = {
      source: 'manual',
      manualSelection: ['PlotOnlyBook2', 'PlotOnlyBook3'],
    };
    const second = await getOptimizationPlaceholders_ACU('测试');

    expect(first.$1).toBe('CharLorebook');
    expect(second.$1).toBe('CharLorebook');
    expect(mockGetWorldbookContentForPlot).not.toHaveBeenCalled();
    expect(mockGetSummaryIndexContentForPlot).not.toHaveBeenCalled();
  });
});
