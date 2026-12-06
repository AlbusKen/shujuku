/**
 * tests/service/ai/prompt-api-call.test.ts
 * AI API 调用 — prompt 组装 + 流式/非流式响应处理 单元测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockSettings,
  mockCurrentAbortControllerRef,
  mockCurrentJsonTableData,
  mockSetCurrentAbortController,
  mockTrackAbortController,
  mockUntrackAbortController,
  mockGetApiConfigByPreset,
  mockGetPersonaDescription,
  mockGetCharDescription,
  mockIsGenerateRawAvailable,
  mockGenerateRaw,
  mockSendConnectionManagerRequest,
  mockTriggerSlash,
  mockGetConnectionManagerProfiles,
  mockGetHostRequestHeaders,
  mockApplyExcludeRulesToText,
  mockGetLatestAIMessageContent,
  mockGetPlotFromHistory,
  mockParseIfBlocksInContent,
  mockParseRandomTags,
  mockReplaceRandomVariables,
  mockReplaceDbSqlVariables,
  mockBuildCustomBody,
} = vi.hoisted(() => {
  const mockCurrentAbortControllerRef = { value: null as any };
  return {
    mockSettings: {
      tableApiPreset: '',
      charCardPrompt: [
        { role: 'SYSTEM', content: '系统提示词 $0 $1 $4' },
        { role: 'USER', content: '用户提示词 $U $C $6 $8' },
      ],
      tableContextExcludeTags: '',
      tableContextExcludeRules: [],
      streamingEnabled: false,
      promptTemplateSettings: { enabled: true },
    } as any,
    mockCurrentAbortControllerRef,
    mockCurrentJsonTableData: { sheet_0: { name: '表' } } as any,
    mockSetCurrentAbortController: vi.fn((v: any) => { mockCurrentAbortControllerRef.value = v; }),
    mockTrackAbortController: vi.fn(),
    mockUntrackAbortController: vi.fn(),
    mockGetApiConfigByPreset: vi.fn(),
    mockGetPersonaDescription: vi.fn(() => '用户设定'),
    mockGetCharDescription: vi.fn(() => '角色描述'),
    mockIsGenerateRawAvailable: vi.fn(() => true),
    mockGenerateRaw: vi.fn(),
    mockSendConnectionManagerRequest: vi.fn(),
    mockTriggerSlash: vi.fn(),
    mockGetConnectionManagerProfiles: vi.fn(() => []),
    mockGetHostRequestHeaders: vi.fn(() => ({ 'X-Custom': 'test' })),
    mockApplyExcludeRulesToText: vi.fn((text: string) => text),
    mockGetLatestAIMessageContent: vi.fn(() => '最近AI内容'),
    mockGetPlotFromHistory: vi.fn(() => '上轮剧情'),
    mockParseIfBlocksInContent: vi.fn((text: string) => text),
    mockParseRandomTags: vi.fn((text: string) => text),
    mockReplaceRandomVariables: vi.fn((text: string) => text),
    mockReplaceDbSqlVariables: vi.fn((text: string) => text),
    mockBuildCustomBody: vi.fn((messages: any[], _config: any, _overrides: any = {}) => ({
      messages,
      model: 'gpt-4',
      max_tokens: 4096,
      temperature: 1.0,
      top_p: 0.95,
      stream: false,
    })),
  };
});

vi.mock('../../../src/service/runtime/state-manager', () => ({
  get currentAbortController_ACU() { return mockCurrentAbortControllerRef.value; },
  trackAbortController_ACU: mockTrackAbortController,
  untrackAbortController_ACU: mockUntrackAbortController,
  _set_currentAbortController_ACU: mockSetCurrentAbortController,
  currentJsonTableData_ACU: mockCurrentJsonTableData,
  settings_ACU: mockSettings,
}));

vi.mock('../../../src/service/ai/api-call', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/ai/api-call')>();
  return {
    ...actual,
    getApiConfigByPreset_ACU: mockGetApiConfigByPreset,
    buildCustomApiRequestBody_ACU: mockBuildCustomBody,
  };
});

vi.mock('../../../src/data/gateways/host-state-gateway', () => ({
  getPersonaDescription_ACU: mockGetPersonaDescription,
  getCharDescription_ACU: mockGetCharDescription,
}));

vi.mock('../../../src/data/gateways/ai-gateway', () => ({
  isGenerateRawAvailable_ACU: mockIsGenerateRawAvailable,
  generateRaw_ACU: mockGenerateRaw,
  sendConnectionManagerRequest_ACU: mockSendConnectionManagerRequest,
  triggerSlash_ACU: mockTriggerSlash,
  triggerSlashBypassTakeover_ACU: mockTriggerSlash,
  getConnectionManagerProfiles_ACU: mockGetConnectionManagerProfiles,
  getHostRequestHeaders_ACU: mockGetHostRequestHeaders,
  // 原有酒馆连接用例断言三参调用，默认视为不可携带工具的配置。
  isConnectionProfileChatCompletion_ACU: vi.fn(() => false),
  // 原有主 API 用例断言 generateRaw 路径，默认视为主连接不可携带工具。
  isMainApiChatCompletionAvailable_ACU: vi.fn(() => false),
  readMainApiChatCompletionRouting_ACU: vi.fn(() => ({ source: '', postProcessing: '' })),
  sendMainApiChatCompletionRequest_ACU: vi.fn(),
  sendProfileChatCompletionRequest_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logError_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
  normalizeExcludeRules_ACU: (rules: any) => Array.isArray(rules) ? rules : [],
}));

vi.mock('../../../src/service/runtime/helpers-remaining', () => ({
  applyExcludeRulesToText_ACU: mockApplyExcludeRulesToText,
  getLatestAIMessageContent_ACU: mockGetLatestAIMessageContent,
  getPlotFromHistory_ACU: mockGetPlotFromHistory,
  parseIfBlocksInContent_ACU: mockParseIfBlocksInContent,
  parseRandomTags_ACU: mockParseRandomTags,
  replaceRandomVariables_ACU: mockReplaceRandomVariables,
}));

vi.mock('../../../src/service/runtime/template-vars/sql-query-var', () => ({
  withSqlTemplateReadContext_ACU: <T>(_context: unknown, run: () => T): T => run(),
  replaceDbSqlVariables: mockReplaceDbSqlVariables,
}));

vi.mock('../../../src/service/template/chat-scope', () => ({
  getSortedSheetKeys_ACU: vi.fn((data: any) => Object.keys(data || {}).filter((key) => key.startsWith('sheet_'))),
}));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import {
  callCustomOpenAI_ACU,
  extractAiUsageMetadata_ACU,
  handleApiResponse_ACU,
  RetryableAiResponseError_ACU,
} from '../../../src/service/ai/prompt-builder/prompt-api-call';
import * as aiGateway from '../../../src/data/gateways/ai-gateway';


beforeEach(() => {
  vi.clearAllMocks();
  mockCurrentAbortControllerRef.value = null;
  mockSettings.tableApiPreset = '';
  mockSettings.charCardPrompt = [
    { role: 'SYSTEM', content: '系统提示词 $0 $1 $4' },
    { role: 'USER', content: '用户提示词 $U $C $6 $8' },
  ];
  mockSettings.tableContextExcludeTags = '';
  mockSettings.tableContextExcludeRules = [];
  mockSettings.streamingEnabled = false;
  mockSettings.promptTemplateSettings = { enabled: true };

  mockApplyExcludeRulesToText.mockImplementation((text: string) => text);
  mockGetApiConfigByPreset.mockReturnValue({
    apiMode: 'custom',
    apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096 },
    tavernProfile: '',
  });
  mockGetPersonaDescription.mockReturnValue('用户设定');
  mockGetCharDescription.mockReturnValue('角色描述');
  mockGetPlotFromHistory.mockReturnValue('上轮剧情');
  mockIsGenerateRawAvailable.mockReturnValue(true);
});

// ═══ handleApiResponse_ACU ═══
describe('handleApiResponse_ACU', () => {
  it('非流式模式：解析 JSON 响应中的 choices[0].message.content', async () => {
    mockSettings.streamingEnabled = false;
    const mockResponse = {
      json: vi.fn().mockResolvedValue({
        choices: [{ message: { content: 'AI回复内容' } }],
      }),
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBe('AI回复内容');
  });

  it('非流式模式：解析 content 字段', async () => {
    mockSettings.streamingEnabled = false;
    const mockResponse = {
      json: vi.fn().mockResolvedValue({ content: '直接内容' }),
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBe('直接内容');
  });

  it('非流式模式：解析失败返回 null', async () => {
    mockSettings.streamingEnabled = false;
    const mockResponse = {
      json: vi.fn().mockRejectedValue(new Error('JSON 解析失败')),
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBeNull();
  });

  it('非流式模式：未知格式返回 null', async () => {
    mockSettings.streamingEnabled = false;
    const mockResponse = {
      json: vi.fn().mockResolvedValue({ unknownField: true }),
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBeNull();
  });

  it('流式模式：从 SSE 流中拼接 delta.content', async () => {
    mockSettings.streamingEnabled = true;
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'),
      encoder.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n'),
      encoder.encode('data: [DONE]\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => {
        if (chunkIndex < chunks.length) {
          return { done: false, value: chunks[chunkIndex++] };
        }
        return { done: true, value: undefined };
      }),
      releaseLock: vi.fn(),
    };
    const mockResponse = {
      body: { getReader: () => mockReader },
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBe('你好');
    expect(mockReader.releaseLock).toHaveBeenCalled();
  });

  it('流式模式：Anthropic SSE（claude_messages）拼接 content_block_delta.text', async () => {
    mockSettings.streamingEnabled = true;
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你"}}\n\n'),
      encoder.encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"好"}}\n\n'),
      encoder.encode('data: {"type":"message_stop"}\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => {
        if (chunkIndex < chunks.length) {
          return { done: false, value: chunks[chunkIndex++] };
        }
        return { done: true, value: undefined };
      }),
      releaseLock: vi.fn(),
    };
    const mockResponse = {
      body: { getReader: () => mockReader },
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBe('你好');
  });

  it('流式模式：Gemini SSE（gemini_interactions）拼接 candidates parts text 并跳过 thought', async () => {
    mockSettings.streamingEnabled = true;
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"你"}],"role":"model"}}]}\n\n'),
      encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"思考中","thought":true},{"text":"好"}],"role":"model"}}]}\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => {
        if (chunkIndex < chunks.length) {
          return { done: false, value: chunks[chunkIndex++] };
        }
        return { done: true, value: undefined };
      }),
      releaseLock: vi.fn(),
    };
    const mockResponse = {
      body: { getReader: () => mockReader },
    };
    const result = await handleApiResponse_ACU(mockResponse);
    expect(result).toBe('你好');
  });

  it('非流式模式：响应带 usage 时经回调回传（含 cached_tokens）', async () => {
    mockSettings.streamingEnabled = false;
    const onUsage = vi.fn();
    const mockResponse = {
      json: vi.fn().mockResolvedValue({
        choices: [{ message: { content: '回复' } }],
        usage: { prompt_tokens: 14271, completion_tokens: 756, prompt_tokens_details: { cached_tokens: 12800 } },
      }),
    };
    const result = await handleApiResponse_ACU(mockResponse, null, onUsage);
    expect(result).toBe('回复');
    expect(onUsage).toHaveBeenCalledWith({ promptTokens: 14271, completionTokens: 756, cachedTokens: 12800 });
  });

  it('非流式模式：usage 与 usageMetadata 按已报告字段合并，usageMetadata 后覆盖', async () => {
    mockSettings.streamingEnabled = false;
    const onUsage = vi.fn();
    const mockResponse = {
      json: vi.fn().mockResolvedValue({
        choices: [{ message: { content: '回复' } }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 4,
          prompt_tokens_details: { cached_tokens: 3 },
          cache_creation_input_tokens: 6,
        },
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5, cachedContentTokenCount: 0 },
      }),
    };

    const result = await handleApiResponse_ACU(mockResponse, null, onUsage);

    expect(result).toBe('回复');
    expect(onUsage).toHaveBeenCalledOnce();
    expect(onUsage).toHaveBeenCalledWith({ promptTokens: 12, completionTokens: 5, cachedTokens: 0, cacheWriteTokens: 6 });
  });

  it('流式模式：流末尾的 usage chunk（choices 为空）被捕获并回传，不影响正文拼接', async () => {
    mockSettings.streamingEnabled = true;
    const onUsage = vi.fn();
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n'),
      encoder.encode('data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":8,"prompt_tokens_details":{"cached_tokens":96}}}\n\n'),
      encoder.encode('data: [DONE]\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => (chunkIndex < chunks.length ? { done: false, value: chunks[chunkIndex++] } : { done: true, value: undefined })),
      releaseLock: vi.fn(),
    };
    const result = await handleApiResponse_ACU({ body: { getReader: () => mockReader } }, null, onUsage);
    expect(result).toBe('你好');
    expect(onUsage).toHaveBeenCalledWith({ promptTokens: 100, completionTokens: 8, cachedTokens: 96 });
  });

  it('流式模式：多个 usage 片段只覆盖后续已定义字段，结束后仅回调一次', async () => {
    mockSettings.streamingEnabled = true;
    const onUsage = vi.fn();
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"choices":[{"delta":{"content":"你"}}],"usage":{"prompt_tokens":100,"prompt_tokens_details":{"cached_tokens":80}}}\n\n'),
      encoder.encode('data: {"choices":[{"delta":{"content":"好"}}],"usageMetadata":{"candidatesTokenCount":8}}\n\n'),
      encoder.encode('data: {"choices":[],"usage":{"prompt_tokens_details":{"cached_tokens":0},"cache_creation_input_tokens":12}}\n\n'),
      encoder.encode('data: [DONE]\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => (chunkIndex < chunks.length ? { done: false, value: chunks[chunkIndex++] } : { done: true, value: undefined })),
      releaseLock: vi.fn(),
    };

    const result = await handleApiResponse_ACU({ body: { getReader: () => mockReader } }, null, onUsage);

    expect(result).toBe('你好');
    expect(onUsage).toHaveBeenCalledOnce();
    expect(onUsage).toHaveBeenCalledWith({
      promptTokens: 100,
      completionTokens: 8,
      cachedTokens: 0,
      cacheWriteTokens: 12,
    });
  });

  it('响应不带 usage 时回调不触发', async () => {
    mockSettings.streamingEnabled = false;
    const onUsage = vi.fn();
    const mockResponse = { json: vi.fn().mockResolvedValue({ choices: [{ message: { content: '回复' } }] }) };
    await handleApiResponse_ACU(mockResponse, null, onUsage);
    expect(onUsage).not.toHaveBeenCalled();
  });
});

describe('extractAiUsageMetadata_ACU', () => {
  it('字段缺失保持 undefined，明确报告 0 保持 0', () => {
    expect(extractAiUsageMetadata_ACU({ prompt_tokens: 10, completion_tokens: 5 })).toEqual({ promptTokens: 10, completionTokens: 5 });
    expect(extractAiUsageMetadata_ACU({
      prompt_tokens: 0,
      completion_tokens: 0,
      prompt_tokens_details: { cached_tokens: 0 },
      cache_creation_input_tokens: 0,
    })).toEqual({ promptTokens: 0, completionTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 });
  });

  it('按优先级选择首个合法整数，首选明确 0 不被后备非零值覆盖', () => {
    expect(extractAiUsageMetadata_ACU({
      prompt_tokens: 0,
      input_tokens: 99,
      completion_tokens: -1,
      output_tokens: 2.5,
      candidatesTokenCount: 4,
      prompt_tokens_details: { cached_tokens: 'invalid' },
      input_tokens_details: { cached_tokens: 6 },
      cache_creation_input_tokens: 3,
    })).toEqual({ promptTokens: 0, completionTokens: 4, cachedTokens: 6, cacheWriteTokens: 3 });
  });

  it('兼容 Anthropic、DeepSeek 与 Gemini usage 字段', () => {
    expect(extractAiUsageMetadata_ACU({
      input_tokens: 12,
      output_tokens: 5,
      cache_read_input_tokens: 8,
      cache_creation_input_tokens: 2,
    })).toEqual({ promptTokens: 12, completionTokens: 5, cachedTokens: 8, cacheWriteTokens: 2 });
    expect(extractAiUsageMetadata_ACU({
      prompt_tokens: 20,
      completion_tokens: 7,
      prompt_cache_hit_tokens: 16,
      cache_write_input_tokens: 4,
    })).toEqual({ promptTokens: 20, completionTokens: 7, cachedTokens: 16, cacheWriteTokens: 4 });
    expect(extractAiUsageMetadata_ACU({
      promptTokenCount: 9,
      candidatesTokenCount: 3,
      cachedContentTokenCount: 5,
      cache_write_tokens: 1,
    })).toEqual({ promptTokens: 9, completionTokens: 3, cachedTokens: 5, cacheWriteTokens: 1 });
  });

  it('非法输入或只有未映射的 cache miss 字段时返回 null', () => {
    expect(extractAiUsageMetadata_ACU(null)).toBeNull();
    expect(extractAiUsageMetadata_ACU('usage')).toBeNull();
    expect(extractAiUsageMetadata_ACU({})).toBeNull();
    expect(extractAiUsageMetadata_ACU({ prompt_tokens: -1, completion_tokens: 'x', input_tokens: 1.5, output_tokens: Infinity })).toBeNull();
    expect(extractAiUsageMetadata_ACU({ prompt_cache_miss_tokens: 42 })).toBeNull();
  });
});

// ═══ callCustomOpenAI_ACU — prompt 组装 ═══
describe('callCustomOpenAI_ACU — prompt 组装', () => {
  it.each([false, true])('占位符被正确替换，纠错历史保真且原 AI 预填充保持最后（重试=$retry）', async retry => {
    const retryHistory = [
      { response: '第一次回复 $0\n<tableEdit>未闭合', error: '缺少闭合标签' },
      { response: '第二次回复 $U', error: '字段索引错误' },
    ];
    mockSettings.charCardPrompt = [
      { role: 'USER', content: '表格:$0 消息:$1 世界书:$4 剧情:$6 额外:$8 内部已排除世界书:$9/$9 用户:$U 角色:$C' },
      { role: 'AI', content: '原始预填充' },
    ];
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复');

    const result = await callCustomOpenAI_ACU({
      tableDataText: '表格数据',
      messagesText: '消息数据',
      worldbookContent: '世界书数据',
      worldbookDatabaseExcludedContent: '仅保留非内部条目',
      manualExtraHint: '额外提示',
    }, null, {
      tableFillRetryHistory: retry ? retryHistory : [],
    });

    expect(result).toBe('AI回复');
    // 验证 generateRaw 收到的 messages 中占位符已被替换
    const calledMessages = mockGenerateRaw.mock.calls[0][0].ordered_prompts;
    const content = calledMessages[0].content;
    expect(content).toContain('表格数据');
    expect(content).toContain('消息数据');
    expect(content).toContain('世界书数据');
    expect(content).toContain('上轮剧情');
    expect(content).toContain('额外提示');
    expect(content).toContain('内部已排除世界书:仅保留非内部条目/仅保留非内部条目');
    expect(content).toContain('用户设定');
    expect(content).toContain('角色描述');
    expect(content).not.toContain('$0');
    expect(content).not.toContain('$U');
    expect(calledMessages.map((message: any) => message.role)).toEqual(
      retry ? ['user', 'assistant', 'system', 'assistant', 'system', 'assistant'] : ['user', 'assistant'],
    );
    expect(calledMessages[calledMessages.length - 1]).toEqual({ role: 'assistant', content: '原始预填充' });
    if (retry) {
      expect(calledMessages[1]).toEqual({ role: 'assistant', content: retryHistory[0].response });
      expect(calledMessages[3]).toEqual({ role: 'assistant', content: retryHistory[1].response });
      expect(calledMessages[2].content).toContain('具体报错：缺少闭合标签');
      expect(calledMessages[4].content).toContain('具体报错：字段索引错误');
      expect(calledMessages[4].content).toContain('修正要求');
      expect(calledMessages[4].content).toContain('完整闭合的 <tableEdit>');
    }
  });

  it('if seed 优先使用 prepare 阶段冻结的填表上下文范围', async () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '<if seed="批次关键词">命中</if>' }];
    mockGenerateRaw.mockResolvedValue('AI回复');
    mockGetLatestAIMessageContent.mockReturnValue('聊天最新层，不应参与本批次判断');
    mockParseIfBlocksInContent.mockImplementation((text: string) => text);

    await callCustomOpenAI_ACU({
      tableDataText: '',
      messagesText: '当前最新对话内容:\n角色: 批次关键词',
      conditionalSeedContent: '批次关键词',
    });

    expect(mockParseIfBlocksInContent).toHaveBeenCalledWith(
      '<if seed="批次关键词">命中</if>',
      expect.objectContaining({ seedContent: '批次关键词' }),
      0,
    );
    expect(mockGetLatestAIMessageContent).not.toHaveBeenCalled();
  });

  it('conditionalSeedContent 为空字符串时也不回退聊天最新层', async () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '<if seed="批次关键词">命中</if>' }];
    mockGenerateRaw.mockResolvedValue('AI回复');
    mockGetLatestAIMessageContent.mockReturnValue('聊天最新层，空范围时不得读取');
    mockParseIfBlocksInContent.mockImplementation((text: string) => text);

    await callCustomOpenAI_ACU({
      tableDataText: '',
      messagesText: '当前最新对话内容:\n(无最新对话内容)',
      // 新调用方明确传入空字符串：表示本次填表范围内没有可用的 AI 内容，
      // 必须使用空 seedContent，而不是回退读取聊天最新层。
      conditionalSeedContent: '',
    });

    expect(mockParseIfBlocksInContent).toHaveBeenCalledWith(
      '<if seed="批次关键词">命中</if>',
      expect.objectContaining({ seedContent: '' }),
      0,
    );
    expect(mockGetLatestAIMessageContent).not.toHaveBeenCalled();
  });


  it('charCardPrompt 为字符串时转为单段落', async () => {
    mockSettings.charCardPrompt = '纯字符串提示词 $0';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复');

    await callCustomOpenAI_ACU({ tableDataText: '数据' });

    const calledMessages = mockGenerateRaw.mock.calls[0][0].ordered_prompts;
    expect(calledMessages).toHaveLength(1);
    expect(calledMessages[0].role).toBe('user');
    expect(calledMessages[0].content).toContain('数据');
  });

  it('getPersonaDescription 抛错时 $U 替换为空字符串', async () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '用户:$U' }];
    mockGetPersonaDescription.mockImplementation(() => { throw new Error('获取失败'); });
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复');

    await callCustomOpenAI_ACU({});

    const content = mockGenerateRaw.mock.calls[0][0].ordered_prompts[0].content;
    expect(content).toBe('用户:');
  });

  it('在 EJS 之前替换已确认的表名 token，并将未知 token 原样保留', async () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '表:{{人物关系表}} 未知:{{不存在的表}}' }];
    mockGenerateRaw.mockResolvedValue('AI回复');
    const ejsEvaluate = vi.fn(async (content: string) => content);
    (globalThis as any).EjsTemplate = { evalTemplate: ejsEvaluate };
    const resolveTableWorldbookContent = vi.fn(async (tableName: string) => (
      tableName.trim() === '人物关系表' ? '<worldbook_context>\n关系正文\n</worldbook_context>' : null
    ));

    await callCustomOpenAI_ACU({ resolveTableWorldbookContent });

    expect(resolveTableWorldbookContent).toHaveBeenCalledWith('人物关系表');
    expect(resolveTableWorldbookContent).toHaveBeenCalledWith('不存在的表');
    expect(ejsEvaluate).toHaveBeenCalledWith('表:<worldbook_context>\n关系正文\n</worldbook_context> 未知:{{不存在的表}}');
    const content = mockGenerateRaw.mock.calls[0][0].ordered_prompts[0].content;
    expect(content).toContain('<worldbook_context>\n关系正文\n</worldbook_context>');
    expect(content).toContain('{{不存在的表}}');
    delete (globalThis as any).EjsTemplate;
  });

  it.each(['resolve', 'reject'])('取消挂起的 EJS 等待，迟到 %s 不再发请求', async outcome => {
    const controller = new AbortController();
    let release!: (value: string) => void;
    let fail!: (error: Error) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<string>((resolve, reject) => { release = resolve; fail = reject; });
    vi.stubGlobal('EjsTemplate', { evalTemplate: vi.fn(() => { entered(); return pending; }) });
    try {
      const request = callCustomOpenAI_ACU({}, controller);
      const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      await started;
      controller.abort();
      await rejected;
      expect(mockUntrackAbortController).toHaveBeenCalledWith(controller);
      if (outcome === 'resolve') release('迟到模板');
      else fail(new Error('迟到失败'));
      await Promise.resolve();
      await Promise.resolve();
      expect(mockGenerateRaw).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as any).EjsTemplate;
    }
  });

  it('已取消的调用不启动模板或网络', async () => {
    const controller = new AbortController();
    controller.abort();
    const evaluate = vi.fn();
    vi.stubGlobal('EjsTemplate', { evalTemplate: evaluate });
    try {
      await expect(callCustomOpenAI_ACU({}, controller)).rejects.toMatchObject({ name: 'AbortError' });
      expect(evaluate).not.toHaveBeenCalled();
      expect(mockGenerateRaw).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as any).EjsTemplate;
    }
  });

  it.each(['Error', 'AbortError'])('模板 %s 保留普通回退与取消分类', async name => {
    const error = Object.assign(new Error('模板失败'), { name });
    vi.stubGlobal('EjsTemplate', { evalTemplate: vi.fn().mockRejectedValue(error) });
    mockGenerateRaw.mockResolvedValue('AI回复');
    try {
      if (name === 'AbortError') {
        await expect(callCustomOpenAI_ACU({})).rejects.toBe(error);
        expect(mockGenerateRaw).not.toHaveBeenCalled();
      } else await expect(callCustomOpenAI_ACU({})).resolves.toBe('AI回复');
    } finally {
      delete (globalThis as any).EjsTemplate;
    }
  });

  it('$9 按填表上下文排除规则过滤', async () => {
    mockSettings.charCardPrompt = [{ role: 'USER', content: '$9' }];
    mockSettings.tableContextExcludeRules = ['已排除'];
    mockApplyExcludeRulesToText.mockImplementation((text: string) => text === '已排除的世界书正文' ? '过滤后的世界书' : text);
    mockGenerateRaw.mockResolvedValue('AI回复');

    await callCustomOpenAI_ACU({ worldbookDatabaseExcludedContent: '已排除的世界书正文' });

    expect(mockApplyExcludeRulesToText).toHaveBeenCalledWith('已排除的世界书正文', expect.any(Object));
    expect(mockGenerateRaw.mock.calls[0][0].ordered_prompts[0].content).toBe('过滤后的世界书');
  });
});

// ═══ callCustomOpenAI_ACU — useMainApi 模式 ═══
describe('callCustomOpenAI_ACU — useMainApi 模式', () => {
  beforeEach(() => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
  });

  it('正常调用 generateRaw 并返回结果', async () => {
    mockGenerateRaw.mockResolvedValue('  AI回复  ');
    const result = await callCustomOpenAI_ACU({});
    expect(result).toBe('AI回复');
    expect(mockGenerateRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        ordered_prompts: expect.any(Array),
        should_stream: false,
      }),
    );
  });

  it('generateRaw 不可用时抛错', async () => {
    mockIsGenerateRawAvailable.mockReturnValue(false);
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('generateRaw');
  });

  it('generateRaw 返回非字符串时抛错', async () => {
    mockGenerateRaw.mockResolvedValue(42);
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('未返回预期的文本响应');
  });

  describe('forceDirectApi 不得绕过 useMainApi（#87）', () => {
    const staleMainApiPreset = {
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: 'https://stale.example.com', model: 'stale-model', apiKey: 'sk-stale', max_tokens: 4096 },
      tavernProfile: '',
    };

    afterEach(() => {
      vi.mocked(aiGateway.isMainApiChatCompletionAvailable_ACU).mockReturnValue(false);
    });

    it('残留 url/model 且主连接为 Chat Completion：走主连接文本路径，不触碰独立端点', async () => {
      mockGetApiConfigByPreset.mockReturnValue(staleMainApiPreset);
      vi.mocked(aiGateway.isMainApiChatCompletionAvailable_ACU).mockReturnValue(true);
      vi.mocked(aiGateway.sendMainApiChatCompletionRequest_ACU).mockResolvedValue({ choices: [{ message: { content: '  主连接回复  ' } }] });

      const result = await callCustomOpenAI_ACU({}, null, { forceDirectApi: true, skipProfileSwitch: true });

      expect(result).toBe('主连接回复');
      expect(aiGateway.sendMainApiChatCompletionRequest_ACU).toHaveBeenCalledTimes(1);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockBuildCustomBody).not.toHaveBeenCalled();
      expect(mockGenerateRaw).not.toHaveBeenCalled();
    });

    it('残留 url/model 且主连接非 Chat Completion：走 generateRaw，不触碰独立端点', async () => {
      mockGetApiConfigByPreset.mockReturnValue(staleMainApiPreset);
      vi.mocked(aiGateway.isMainApiChatCompletionAvailable_ACU).mockReturnValue(false);
      mockGenerateRaw.mockResolvedValue('  raw回复  ');

      const result = await callCustomOpenAI_ACU({}, null, { forceDirectApi: true, skipProfileSwitch: true });

      expect(result).toBe('raw回复');
      expect(mockGenerateRaw).toHaveBeenCalledTimes(1);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockBuildCustomBody).not.toHaveBeenCalled();
      expect(aiGateway.sendMainApiChatCompletionRequest_ACU).not.toHaveBeenCalled();
    });

    it('隔离快照启用了主 API：fail-closed 抛错并说明原因，零网络请求', async () => {
      const request = callCustomOpenAI_ACU({}, null, {
        isolatedSnapshot: true,
        forceDirectApi: true,
        skipProfileSwitch: true,
        tableApiPreset: 'snap',
        apiPresetSnapshot: staleMainApiPreset,
      });

      await expect(request).rejects.toThrow('主 API');
      await expect(request).rejects.toThrow('无法用于隔离填表');
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockGenerateRaw).not.toHaveBeenCalled();
      expect(aiGateway.sendMainApiChatCompletionRequest_ACU).not.toHaveBeenCalled();
    });
  });

});

// ═══ callCustomOpenAI_ACU — custom fetch 模式 ═══
describe('callCustomOpenAI_ACU — custom fetch 模式', () => {
  beforeEach(() => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: false, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', max_tokens: 4096 },
      tavernProfile: '',
    });
  });

  it('正常 fetch 并返回解析结果', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'fetch回复' } }] }),
    });
    const result = await callCustomOpenAI_ACU({});
    expect(result).toBe('fetch回复');
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/backends/chat-completions/generate',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('URL 或 model 未配置时抛错', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: false, url: '', model: '' },
      tavernProfile: '',
    });
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('URL或模型未配置');
  });

  it('fetch 返回非 ok 时抛错', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'Internal Server Error',
    });
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('500');
  });

  it('handleApiResponse 返回 null 时抛出可重试的模型响应错误', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ unknownFormat: true }),
    });
    const request = callCustomOpenAI_ACU({});
    await expect(request).rejects.toMatchObject({
      name: 'RetryableAiResponseError',
      code: 'empty_or_invalid_api_response',
    });
    await expect(request).rejects.toBeInstanceOf(RetryableAiResponseError_ACU);
  });

  it('custom fetch overrides 不含 temperature/topP/maxTokens', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'fetch回复' } }] }),
    });
    await callCustomOpenAI_ACU({});
    expect(mockBuildCustomBody).toHaveBeenCalled();
    const overrides = mockBuildCustomBody.mock.calls[mockBuildCustomBody.mock.calls.length - 1][2];
    expect(overrides).not.toHaveProperty('temperature');
    expect(overrides).not.toHaveProperty('topP');
    expect(overrides).not.toHaveProperty('maxTokens');
    expect(overrides.stripModelPrefix).toBe(false);
  });

  it.each(['gpt-4', 'deepseek-chat'])('custom 直连填表 %s 不传 responseFormat', async (model) => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: false, url: 'https://api.example.com', model },
      tavernProfile: '',
    });
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'fetch回复' } }] }),
    });
    await callCustomOpenAI_ACU({ tableDataText: '表格' });
    const overrides = mockBuildCustomBody.mock.calls[mockBuildCustomBody.mock.calls.length - 1][2];
    expect(overrides.responseFormat).toBeUndefined();
  });


  it('useMainApi:false + forceDirectApi 仍直连独立 API（防回归）', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '直连回复' } }] }),
    });
    const result = await callCustomOpenAI_ACU({}, null, { forceDirectApi: true, skipProfileSwitch: true });
    expect(result).toBe('直连回复');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockGenerateRaw).not.toHaveBeenCalled();
  });

  it('HTTP 200 + 非流式 {error:{message}} 抛出含上游原因的普通错误，不是可重试响应错误', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ error: { message: 'rate limited' } }),
    });
    const request = callCustomOpenAI_ACU({});
    await expect(request).rejects.toThrow('rate limited');
    await expect(request).rejects.not.toBeInstanceOf(RetryableAiResponseError_ACU);
  });

  it('HTTP 200 + 非流式 {error:"..."} 字符串同样抛出上游原因', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ error: 'rate limited' }),
    });
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('API请求失败: rate limited');
  });

  it('HTTP 200 + SSE 帧内 error 抛出含上游原因的普通错误，不被解析 catch 吞掉', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('data: {"choices":[{"delta":{"content":"半截"}}]}\n\n'),
      encoder.encode('data: {"error":{"message":"rate limited"}}\n\n'),
    ];
    let chunkIndex = 0;
    const mockReader = {
      read: vi.fn(async () => chunkIndex < chunks.length
        ? { done: false, value: chunks[chunkIndex++] }
        : { done: true, value: undefined }),
      releaseLock: vi.fn(),
    };
    mockFetch.mockResolvedValue({ ok: true, body: { getReader: () => mockReader } });
    const request = callCustomOpenAI_ACU({}, null, { streaming: true });
    await expect(request).rejects.toThrow('rate limited');
    await expect(request).rejects.not.toBeInstanceOf(RetryableAiResponseError_ACU);
    expect(mockReader.releaseLock).toHaveBeenCalled();
  });

});

// ═══ callCustomOpenAI_ACU — tavern 模式 ═══
describe('callCustomOpenAI_ACU — tavern 模式', () => {
  beforeEach(() => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'tavern',
      apiConfig: { sendViaTavern: true, max_tokens: 4096 },
      tavernProfile: 'profile-1',
    });
  });

  it('profileId 为空时抛错', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'tavern',
      apiConfig: { sendViaTavern: true,},
      tavernProfile: '',
    });
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('未选择酒馆连接预设');
  });

  it('目标预设不存在时抛错', async () => {
    mockGetConnectionManagerProfiles.mockReturnValue([]);
    mockTriggerSlash.mockResolvedValue('原始预设');
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('无法找到ID为');
  });

  it('预设无 API 配置时抛错', async () => {
    mockGetConnectionManagerProfiles.mockReturnValue([
      { id: 'profile-1', name: '预设1', api: '', preset: 'preset-1' },
    ]);
    mockTriggerSlash.mockResolvedValue('原始预设');
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('没有配置API');
  });

  it('正常调用返回结果', async () => {
    mockGetConnectionManagerProfiles.mockReturnValue([
      { id: 'profile-1', name: '预设1', api: 'openai', preset: 'preset-1' },
    ]);
    mockTriggerSlash.mockResolvedValue('预设1');
    mockSendConnectionManagerRequest.mockResolvedValue({
      ok: true,
      result: { choices: [{ message: { content: '酒馆回复' } }] },
    });
    const result = await callCustomOpenAI_ACU({});
    expect(result).toBe('酒馆回复');
    expect(mockSendConnectionManagerRequest).toHaveBeenCalledWith('profile-1', expect.any(Array), 4096);
  });

  it('max_tokens=0 透传给 sendConnectionManagerRequest_ACU', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'tavern',
      apiConfig: { sendViaTavern: true, max_tokens: 0 },
      tavernProfile: 'profile-1',
    });
    mockGetConnectionManagerProfiles.mockReturnValue([
      { id: 'profile-1', name: '预设1', api: 'openai', preset: 'preset-1' },
    ]);
    mockTriggerSlash.mockResolvedValue('预设1');
    mockSendConnectionManagerRequest.mockResolvedValue({
      ok: true,
      result: { choices: [{ message: { content: '酒馆回复' } }] },
    });
    const result = await callCustomOpenAI_ACU({});
    expect(result).toBe('酒馆回复');
    expect(mockSendConnectionManagerRequest).toHaveBeenCalledWith('profile-1', expect.any(Array), 0);
  });
});

// ═══ callCustomOpenAI_ACU — AbortController 管理 ═══
describe('callCustomOpenAI_ACU — AbortController 管理', () => {
  it('finally 块中 untrack 并重置 currentAbortController', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复');

    await callCustomOpenAI_ACU({});

    expect(mockTrackAbortController).toHaveBeenCalledTimes(1);
    expect(mockUntrackAbortController).toHaveBeenCalledTimes(1);
    // 传入的 AbortController 应该被 track 和 untrack
    const trackedController = mockTrackAbortController.mock.calls[0][0];
    const untrackedController = mockUntrackAbortController.mock.calls[0][0];
    expect(trackedController).toBe(untrackedController);
  });

  it('使用外部传入的 AbortController', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复');
    const externalController = new AbortController();

    await callCustomOpenAI_ACU({}, externalController);

    expect(mockSetCurrentAbortController).toHaveBeenCalledWith(externalController);
    expect(mockTrackAbortController).toHaveBeenCalledWith(externalController);
    expect(mockUntrackAbortController).toHaveBeenCalledWith(externalController);
  });

  it('API 调用失败后仍然执行 untrack', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true },
      tavernProfile: '',
    });
    mockIsGenerateRawAvailable.mockReturnValue(false);

    await expect(callCustomOpenAI_ACU({})).rejects.toThrow();
    expect(mockUntrackAbortController).toHaveBeenCalledTimes(1);
  });

  // ═══════════════════════════════════════════════════════════════
  // options.tableApiPreset 覆盖
  // ═══════════════════════════════════════════════════════════════
  it('options.tableApiPreset 覆盖全局 tableApiPreset', async () => {
    mockSettings.tableApiPreset = 'global-preset';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096, temperature: 1.0 },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复内容');

    const dynamicContent = {
      tableDataText: '表格数据',
      messagesText: '消息',
      worldbookContent: '世界书',
      manualExtraHint: '',
    };

    await callCustomOpenAI_ACU(dynamicContent, null, { tableApiPreset: 'override-preset' });

    // getApiConfigByPreset 应被调用时传入 override-preset，而非 global-preset
    expect(mockGetApiConfigByPreset).toHaveBeenCalledWith('override-preset');
  });

  it('options 未指定选择时，在异步准备完成后使用最新功能预设', async () => {
    mockSettings.tableApiPreset = 'global-preset';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096, temperature: 1.0 },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复内容');

    const dynamicContent = {
      tableDataText: '表格数据',
      messagesText: '消息',
      worldbookContent: '世界书',
      manualExtraHint: '',
      resolveTableWorldbookContent: async () => {
        mockSettings.tableApiPreset = 'latest-preset';
        return '已准备';
      },
    };
    mockSettings.charCardPrompt = [{ role: 'USER', content: '{{测试表}}' }];

    await callCustomOpenAI_ACU(dynamicContent, null, {});

    expect(mockGetApiConfigByPreset).toHaveBeenLastCalledWith('latest-preset');
  });

  it('options 为 null 时使用全局 tableApiPreset', async () => {
    mockSettings.tableApiPreset = 'global-preset';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096, temperature: 1.0 },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('AI回复内容');

    const dynamicContent = {
      tableDataText: '表格数据',
      messagesText: '消息',
      worldbookContent: '世界书',
      manualExtraHint: '',
    };

    await callCustomOpenAI_ACU(dynamicContent, null, null);

    expect(mockGetApiConfigByPreset).toHaveBeenCalledWith('global-preset');
  });
});

describe('callCustomOpenAI_ACU — 悬挂预设 fail-closed', () => {
  it('非空悬挂名抛错且不发请求', async () => {
    mockSettings.tableApiPreset = 'ghost';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: false, url: 'https://api.example.com', model: 'gpt-4', max_tokens: 4096, temperature: 1 },
      tavernProfile: '',
      resolved: false,
    });
    await expect(callCustomOpenAI_ACU({})).rejects.toThrow('API 预设「ghost」不存在，请在设置中重新选择');
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGenerateRaw).not.toHaveBeenCalled();
  });

  it('空名即使 resolved=false 仍走当前配置', async () => {
    mockSettings.tableApiPreset = '';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096, temperature: 1 },
      tavernProfile: '',
      resolved: false,
    });
    mockGenerateRaw.mockResolvedValue('当前配置回复');
    await expect(callCustomOpenAI_ACU({})).resolves.toBe('当前配置回复');
    expect(mockGenerateRaw).toHaveBeenCalled();
  });

  it('mock 不含 resolved 字段时不误抛', async () => {
    mockSettings.tableApiPreset = 'legacy-mock';
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'custom',
      apiConfig: { sendViaTavern: true, useMainApi: true, url: '', model: '', max_tokens: 4096, temperature: 1 },
      tavernProfile: '',
    });
    mockGenerateRaw.mockResolvedValue('兼容回复');
    await expect(callCustomOpenAI_ACU({})).resolves.toBe('兼容回复');
  });
});

describe('Wave 1-A callCustomOpenAI_ACU — tavern 超时分类与错误对象序列化', () => {
  it('酒馆连接预设触发 TimeoutError 时不提前 logError 原始 AbortError 且保留 TimeoutError 分类', async () => {
    const { logError_ACU } = await import('../../../src/shared/utils');
    vi.mocked(logError_ACU).mockClear();
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'tavern',
      apiConfig: { sendViaTavern: true, max_tokens: 4096, requestTimeoutSeconds: 1 },
      tavernProfile: 'profile-timeout',
      resolved: true,
    });
    mockGetConnectionManagerProfiles.mockReturnValue([
      { id: 'profile-timeout', name: '预设超时', api: 'openai', preset: 'p1' },
    ]);
    mockTriggerSlash.mockResolvedValue('原始预设');
    mockSendConnectionManagerRequest.mockRejectedValueOnce(
      Object.assign(new Error('The operation was aborted.'), { name: 'TimeoutError' }),
    );

    let caught: any;
    try {
      await callCustomOpenAI_ACU({});
    } catch (error) {
      caught = error;
    }
    expect(caught?.name).toBe('TimeoutError');
    const loggedMsgs = vi.mocked(logError_ACU).mock.calls.map(c => String(c[0]));
    expect(loggedMsgs.some(m => m.includes('调用酒馆连接预设时出错'))).toBe(false);
  });

  it('酒馆连接预设返回 rawResult.error 对象时不拼出 [object Object]', async () => {
    mockGetApiConfigByPreset.mockReturnValue({
      apiMode: 'tavern',
      apiConfig: { sendViaTavern: true, max_tokens: 4096 },
      tavernProfile: 'profile-err-obj',
      resolved: true,
    });
    mockGetConnectionManagerProfiles.mockReturnValue([
      { id: 'profile-err-obj', name: '预设错误对象', api: 'openai', preset: 'p1' },
    ]);
    mockTriggerSlash.mockResolvedValue('原始预设');
    mockSendConnectionManagerRequest.mockResolvedValueOnce({
      ok: false,
      error: { type: 'rate_limit_error', code: '429', message: 'too many requests' },
    });

    let caught: any;
    try {
      await callCustomOpenAI_ACU({});
    } catch (error) {
      caught = error;
    }
    expect(caught?.message).not.toContain('[object Object]');
    expect(caught?.message).toContain('too many requests');
  });
});
