/**
 * tests/service/ai/api-call.test.ts
 * AI 调用编排 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parse } from 'yaml';

const { mockSettings, mockIsGenerateRawAvailable, mockGenerateRaw, mockSendConnectionManager, mockGetHeaders, mockHandleApiResponse, mockGetProfiles, mockTriggerSlash } = vi.hoisted(() => ({
  mockSettings: {
    apiMode: 'custom',
    apiConfig: { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', max_tokens: 4096 },
    tavernProfile: 'default',
    plotApiPreset: '',
    streamingEnabled: false,
    apiPresets: [] as any[],
  } as any,
  mockIsGenerateRawAvailable: vi.fn(() => true),
  mockGenerateRaw: vi.fn(),
  mockSendConnectionManager: vi.fn(),
  mockGetHeaders: vi.fn(() => ({ 'X-Custom': 'test' })),
  mockHandleApiResponse: vi.fn(),
  mockGetProfiles: vi.fn(() => [] as any[]),
  mockTriggerSlash: vi.fn(async () => ''),
}));

vi.mock('../../../src/service/ai/prompt-builder', () => ({
  handleApiResponse_ACU: mockHandleApiResponse,
}));

vi.mock('../../../src/service/runtime/state-manager', () => ({
  settings_ACU: mockSettings,
  currentChatFileIdentifier_ACU: 'chat-api-test',
}));

vi.mock('../../../src/data/gateways/ai-gateway', () => ({
  isGenerateRawAvailable_ACU: mockIsGenerateRawAvailable,
  generateRaw_ACU: mockGenerateRaw,
  sendConnectionManagerRequest_ACU: mockSendConnectionManager,
  getHostRequestHeaders_ACU: mockGetHeaders,
  getConnectionManagerProfiles_ACU: mockGetProfiles,
  triggerSlash_ACU: mockTriggerSlash,
  triggerSlashBypassTakeover_ACU: mockTriggerSlash,
  // 宿主通道工具能力默认不可用：既有用例覆盖非 Chat Completion 时的 fail-closed 行为。
  isConnectionProfileChatCompletion_ACU: vi.fn(() => false),
  isMainApiChatCompletionAvailable_ACU: vi.fn(() => false),
  readMainApiChatCompletionRouting_ACU: vi.fn(() => ({ source: '', postProcessing: '' })),
  sendMainApiChatCompletionRequest_ACU: vi.fn(),
  sendProfileChatCompletionRequest_ACU: vi.fn(),
}));

vi.mock('../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: vi.fn(),
}));

// mock fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import {
  callApi_ACU,
  callApiWithPlotPreset_ACU,
  callAIWithResolvedPreset_ACU,
  getApiConfigByPreset_ACU,
  callAIWithPreset_ACU,
  AgentApiHttpError_ACU,
  ApiPresetUnresolvedError_ACU,
  requireResolvedApiPreset_ACU,
  callCustomOpenAI_ACU_Direct,
  buildCustomApiRequestBody_ACU,
  isRetryableAiRequestError_ACU,
  normalizeSTNativeProxyBase_ACU,
  callAIChatTurn_ACU,
} from '../../../src/service/ai/api-call';
import { agentNativeTools_ACU } from '../../../src/service/ai/native-tool';
import { getAgentSubagentAccessProfile_ACU } from '../../../src/service/continuation/agent/agent-catalog';
import { worldSimulationAgentNativeTools_ACU } from '../../../src/service/simulation/agent/agent-catalog';
import { isMainApiChatCompletionAvailable_ACU, sendMainApiChatCompletionRequest_ACU } from '../../../src/data/gateways/ai-gateway';
import { withLiveCurrentChannel_ACU } from '../../../src/service/settings/live-current-channel';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isMainApiChatCompletionAvailable_ACU).mockReturnValue(false);
  mockSettings.apiMode = 'custom';
  mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', max_tokens: 4096 };
  mockSettings.tavernProfile = 'default';
  mockSettings.plotApiPreset = '';
  mockSettings.streamingEnabled = false;
  mockSettings.apiPresets = [];
  mockGetProfiles.mockReturnValue([]);
  mockTriggerSlash.mockResolvedValue('');
});

// ═══ getApiConfigByPreset_ACU ═══
describe('getApiConfigByPreset_ACU', () => {
  it('空预设名返回当前配置', () => {
    const config = getApiConfigByPreset_ACU('');
    expect(config.apiMode).toBe('custom');
    expect(config.apiConfig).toBe(mockSettings.apiConfig);
  });

  it('找到预设时返回预设配置', () => {
    mockSettings.apiPresets = [
      { name: '预设A', apiMode: 'tavern', apiConfig: { sendViaTavern: true, url: 'http://a.com' }, tavernProfile: 'profileA' },
    ];
    const config = getApiConfigByPreset_ACU('预设A');
    expect(config.apiMode).toBe('tavern');
    expect(config.tavernProfile).toBe('profileA');
  });

  it('预设不存在时回退到当前配置并透出 resolved=false', () => {
    mockSettings.apiPresets = [];
    const config = getApiConfigByPreset_ACU('不存在');
    expect(config.apiMode).toBe('custom');
    expect(config.resolved).toBe(false);
  });

  it('空预设名返回当前配置且不把 resolved=false 当作悬挂拒绝条件', () => {
    const config = getApiConfigByPreset_ACU('');
    expect(config.resolved).toBe(false);
    expect(() => requireResolvedApiPreset_ACU('', config)).not.toThrow();
  });
});

describe('requireResolvedApiPreset_ACU', () => {
  it('非空名且 resolved=false 时抛出 ApiPresetUnresolvedError_ACU', () => {
    expect(() => requireResolvedApiPreset_ACU('ghost', { resolved: false })).toThrow(ApiPresetUnresolvedError_ACU);
    try {
      requireResolvedApiPreset_ACU('ghost', { resolved: false });
    } catch (error) {
      expect(error).toMatchObject({ name: 'ApiPresetUnresolvedError_ACU', presetName: 'ghost', code: 'API_PRESET_UNRESOLVED' });
      expect(String(error)).toContain('请在设置中重新选择');
    }
  });

  it('resolved 缺失或 true 时不抛错，兼容旧 mock', () => {
    expect(() => requireResolvedApiPreset_ACU('p1', {})).not.toThrow();
    expect(() => requireResolvedApiPreset_ACU('p1', { resolved: true })).not.toThrow();
  });
});

// ═══ callApi_ACU ═══
describe('callApi_ACU', () => {
  it('tavern 模式使用 generateRaw', async () => {
    mockSettings.plotApiPreset = '';
    mockSettings.apiConfig = { sendViaTavern: true, useMainApi: true };
    mockGenerateRaw.mockResolvedValue('AI 回复');
    const result = await callApi_ACU([{ role: 'user', content: '你好' }], {});
    expect(result).toBe('AI 回复');
    expect(mockGenerateRaw).toHaveBeenCalled();
  });

  it('generateRaw 不可用时抛错', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, useMainApi: true };
    mockIsGenerateRawAvailable.mockReturnValue(false);
    await expect(callApi_ACU([{ role: 'user', content: '你好' }], {})).rejects.toThrow('generateRaw');
  });

  it('悬挂剧情预设抛错且不发出网络请求', async () => {
    mockSettings.plotApiPreset = 'ghost';
    mockSettings.apiPresets = [];
    await expect(callApi_ACU([{ role: 'user', content: '你好' }], {})).rejects.toBeInstanceOf(ApiPresetUnresolvedError_ACU);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGenerateRaw).not.toHaveBeenCalled();
    expect(mockSendConnectionManager).not.toHaveBeenCalled();
  });

  it('空预设名即使 resolved=false 也走当前配置', async () => {
    mockSettings.plotApiPreset = '';
    mockSettings.apiPresets = [];
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test' };
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('response') });
    mockHandleApiResponse.mockResolvedValue('当前配置回复');
    const result = await callApi_ACU([{ role: 'user', content: '你好' }], {});
    expect(result).toBe('当前配置回复');
    expect(mockFetch).toHaveBeenCalled();
  });

  it('自定义 API 模式使用 fetch', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test' };
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('response') });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    const result = await callApi_ACU([{ role: 'user', content: '你好' }], {});
    expect(result).toBe('AI 回复');
    expect(mockFetch).toHaveBeenCalled();
  });

  it('自定义 API 未配置 URL 时抛错', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: '', model: 'gpt-4' };
    await expect(callApi_ACU([{ role: 'user', content: '你好' }], {})).rejects.toThrow('URL或模型未配置');
  });

  it('fetch 返回非 ok 时抛错', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4' };
    mockFetch.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve('Internal Error') });
    await expect(callApi_ACU([{ role: 'user', content: '你好' }], {})).rejects.toThrow('500');
  });

  it('handleApiResponse 返回 null 时抛错', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4' };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue(null);
    await expect(callApi_ACU([{ role: 'user', content: '你好' }], {})).rejects.toThrow('无效响应');
  });
});

// ═══ callAIWithPreset_ACU ═══
describe('callAIWithPreset_ACU', () => {
  it('空消息数组返回 null', async () => {
    const result = await callAIWithPreset_ACU([]);
    expect(result).toBeNull();
  });

  it('非数组返回 null', async () => {
    const result = await callAIWithPreset_ACU(null as any);
    expect(result).toBeNull();
  });

  it('悬挂预设名抛错且不发请求', async () => {
    mockSettings.apiPresets = [];
    await expect(callAIWithPreset_ACU([{ role: 'user', content: '你好' }], 'ghost')).rejects.toBeInstanceOf(ApiPresetUnresolvedError_ACU);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGenerateRaw).not.toHaveBeenCalled();
    expect(mockSendConnectionManager).not.toHaveBeenCalled();
  });

  it('tavern 模式调用 sendConnectionManagerRequest', async () => {
    mockSettings.apiMode = 'tavern';
    mockSendConnectionManager.mockResolvedValue({
      result: { choices: [{ message: { content: 'AI 回复' } }] },
    });
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    expect(result).toBe('AI 回复');
  });

  it('tavern 模式返回无效响应时返回 null', async () => {
    mockSettings.apiMode = 'tavern';
    mockSendConnectionManager.mockResolvedValue({});
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    expect(result).toBeNull();
  });

  it('useMainApi 模式使用 generateRaw', async () => {
    mockSettings.apiMode = 'custom';
    mockSettings.apiConfig = { sendViaTavern: true, useMainApi: true };
    mockIsGenerateRawAvailable.mockReturnValue(true);
    mockGenerateRaw.mockResolvedValue('AI 回复');
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    expect(result).toBe('AI 回复');
  });

  it('自定义 API 模式使用 fetch', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test' };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    expect(result).toBe('AI 回复');
  });

  it('custom API non-success response preserves HTTP status for retry owners', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 429, text: () => Promise.resolve('rate limited') });

    const error = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]).catch(error => error);

    expect(error).toBeInstanceOf(AgentApiHttpError_ACU);
    expect(error).toMatchObject({ name: 'AgentApiHttpError_ACU', status: 429 });
    expect(error.message).toBe('API请求失败: 429 rate limited');
    expect(isRetryableAiRequestError_ACU(new AgentApiHttpError_ACU(429, 'rate limited'))).toBe(true);
    expect(isRetryableAiRequestError_ACU(new AgentApiHttpError_ACU(401, 'unauthorized'))).toBe(false);
  });

  it.each([
    ['浏览器 fetch 失败', new TypeError('Failed to fetch'), true],
    ['Safari fetch 失败', new TypeError('Load failed'), true],
    ['undici 连接中断', new TypeError('terminated'), true],
    ['cause 带连接拒绝码', Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) }), true],
    ['顶层带 DNS 错误码', Object.assign(new Error('getaddrinfo failed'), { code: 'ENOTFOUND' }), true],
    ['消息里只有 ECONNREFUSED', new Error('connect ECONNREFUSED 127.0.0.1:5001'), true],
    ['消息里只有 EAI_AGAIN', new Error('getaddrinfo EAI_AGAIN api.example.com'), true],
    ['程序错误 TypeError', new TypeError('x is not a function'), false],
    ['读取 undefined 属性', new TypeError("Cannot read properties of undefined (reading 'map')"), false],
    ['用户中止', new DOMException('请求已取消', 'AbortError'), false],
    ['请求超时', Object.assign(new Error('API 请求超时（300 秒）'), { name: 'TimeoutError' }), true],
  ])('瞬时故障判定：%s → %s', (_label, error, expected) => {
    expect(isRetryableAiRequestError_ACU(error)).toBe(expected);
  });

  it('指定预设名使用对应预设', async () => {
    mockSettings.apiPresets = [
      { name: '预设B', apiMode: 'tavern', apiConfig: { sendViaTavern: true,}, tavernProfile: 'profileB' },
    ];
    mockSendConnectionManager.mockResolvedValue({
      result: { choices: [{ message: { content: '预设B回复' } }] },
    });
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }], '预设B');
    expect(result).toBe('预设B回复');
  });

  it('自定义 API 模式把 signal 传给 fetch', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test' };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    const controller = new AbortController();
    const result = await callAIWithPreset_ACU([{ role: 'user', content: '你好' }], '', undefined, controller.signal);
    expect(result).toBe('AI 回复');
    const requestSignal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(requestSignal).toBeInstanceOf(AbortSignal);
    expect(requestSignal.aborted).toBe(false);
  });

  it('custom 分支 signal 已 abort 时仍先发请求，handleApiResponse 拒绝中断', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test' };
    const controller = new AbortController();
    controller.abort();
    mockFetch.mockRejectedValue(new DOMException('aborted', 'AbortError'));
    await expect(
      callAIWithPreset_ACU([{ role: 'user', content: '你好' }], '', undefined, controller.signal),
    ).rejects.toThrow();
  });

  it('tavern 分支在 signal 已 abort 且返回后抛 AbortError', async () => {
    mockSettings.apiMode = 'tavern';
    mockSendConnectionManager.mockResolvedValue({
      result: { choices: [{ message: { content: 'AI 回复' } }] },
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      callAIWithPreset_ACU([{ role: 'user', content: '你好' }], '', undefined, controller.signal),
    ).rejects.toThrow('请求已取消');
  });

});

// ═══ callCustomOpenAI_ACU_Direct ═══
describe('callCustomOpenAI_ACU_Direct', () => {
  it('tavern 模式直接发送消息', async () => {
    mockSettings.apiMode = 'tavern';
    mockSendConnectionManager.mockResolvedValue({
      result: { choices: [{ message: { content: '直接回复' } }] },
    });
    const result = await callCustomOpenAI_ACU_Direct([{ role: 'user', content: '测试' }]);
    expect(result).toBe('直接回复');
    expect(mockSendConnectionManager).toHaveBeenCalled();
  });

  it('tavern 模式 max_tokens=0 透传给 sendConnectionManagerRequest', async () => {
    mockSettings.apiMode = 'tavern';
    mockSettings.apiConfig.max_tokens = 0;
    mockSendConnectionManager.mockResolvedValue({
      result: { choices: [{ message: { content: '直接回复' } }] },
    });
    const result = await callCustomOpenAI_ACU_Direct([{ role: 'user', content: '测试' }]);
    expect(result).toBe('直接回复');
    expect(mockSendConnectionManager).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Array),
      0,
    );
  });
  it('custom 模式且 useMainApi 时使用 generateRaw', async () => {
    mockSettings.apiMode = 'custom';
    mockSettings.apiConfig.useMainApi = true;
    mockGenerateRaw.mockResolvedValue('generateRaw回复');
    const result = await callCustomOpenAI_ACU_Direct([{ role: 'user', content: '测试' }]);
    expect(result).toBe('generateRaw回复');
  });
  it('custom 模式且非 useMainApi 时使用 fetch', async () => {
    mockSettings.apiMode = 'custom';
    mockSettings.apiConfig.useMainApi = false;
    mockHandleApiResponse.mockResolvedValue('fetch回复');
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
    const result = await callCustomOpenAI_ACU_Direct([{ role: 'user', content: '测试' }]);
    expect(result).toBe('fetch回复');
  });
});

describe('原生工具实际宿主请求体', () => {
  it('timekeeper 仅携带授权的 read 与 write_sql，工具回执保持 role=tool 与 tool_call_id', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: '完成' } }] }) });
    const messages = [
      { role: 'assistant', content: '', tool_calls: [{ id: 'call-read-1', type: 'function', function: { name: 'read', arguments: '{"reads":["anchor:message"]}' } }] },
      { role: 'tool', tool_call_id: 'call-read-1', content: '完整正文' },
    ];
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', max_tokens: 4096, useMainApi: false }, tavernProfile: '' };
    const result = await callAIChatTurn_ACU(messages, preset, undefined, undefined, {
      tools: agentNativeTools_ACU(worldSimulationAgentNativeTools_ACU('timekeeper')),
    });
    expect(result.content).toBe('完成');
    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch.mock.calls[0][0]).toBe('/api/backends/chat-completions/generate');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(['read', 'write_sql']);
    expect(body.tools.some((tool: { function: { name: string } }) => tool.function.name === 'search')).toBe(false);
    expect(body.messages).toEqual(messages);
    expect(body.custom_prompt_post_processing).toMatch(/tools/);
  });

  it.each([
    ['world-director', ['read', 'search']],
    ['timekeeper', ['read', 'write_sql']],
    ['causality-reviewer', ['read']],
    ['guidance-composer', ['read', 'write_sql']],
    ['lore-researcher', ['read', 'search']],
  ] as const)('%s 的宿主请求只传对应角色工具白名单', async (name, expectedTools) => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: '完成' } }] }) });
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', max_tokens: 4096, useMainApi: false }, tavernProfile: '' };
    await callAIChatTurn_ACU([{ role: 'user', content: '测试' }], preset, undefined, undefined, {
      tools: agentNativeTools_ACU(worldSimulationAgentNativeTools_ACU(name)),
    });
    expect(mockFetch).toHaveBeenCalledOnce();
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(expectedTools);
  });

  it.each([
    ['arc', ['read', 'search']],
    ['maintain', ['read']],
    ['plan', ['read']],
    ['review', ['read']],
    ['research', ['read', 'search', 'encyclopedia_search', 'encyclopedia_read', 'web_search', 'web_read']],
    ['compose', []],
  ] as const)('续写 %s profile 的宿主请求只携带授权工具', async (kind, expectedTools) => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: '完成' } }] }) });
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', max_tokens: 4096, useMainApi: false }, tavernProfile: '' };
    await callAIChatTurn_ACU([{ role: 'user', content: '测试' }], preset, undefined, undefined, {
      tools: agentNativeTools_ACU(getAgentSubagentAccessProfile_ACU(kind).tools),
    });
    expect(mockFetch).toHaveBeenCalledOnce();
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect((body.tools ?? []).map((tool: { function: { name: string } }) => tool.function.name)).toEqual(expectedTools);
  });

  it('酒馆主 API 带原生工具时在 generateRaw 前拒绝，避免丢失 tool_calls', async () => {
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096, useMainApi: true }, tavernProfile: '' };
    await expect(callAIChatTurn_ACU([{ role: 'user', content: '测试' }], preset, undefined, undefined, {
      tools: agentNativeTools_ACU(['read']),
    })).rejects.toThrow('酒馆主 API 无法保证原生工具调用及回执');
    expect(mockGenerateRaw).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('主 API 本次无工具定义但历史已有工具回执时同样拒发', async () => {
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096, useMainApi: true }, tavernProfile: '' };
    await expect(callAIChatTurn_ACU([{ role: 'tool', tool_call_id: 'read-1', content: '完整正文' }], preset))
      .rejects.toThrow('酒馆主 API 无法保证原生工具调用及回执');
    expect(mockGenerateRaw).not.toHaveBeenCalled();
  });

  it('酒馆主 API 无工具时仍使用 generateRaw', async () => {
    const preset = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096, useMainApi: true }, tavernProfile: '' };
    const messages = [{ role: 'user', content: '测试' }];
    mockGenerateRaw.mockResolvedValue('直接回复');
    const result = await callAIChatTurn_ACU(messages, preset);
    expect(result).toEqual({ content: '直接回复', toolCalls: [] });
    expect(mockGenerateRaw).toHaveBeenCalledWith({ ordered_prompts: messages, should_stream: false, max_tokens: 4096 });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('Tavern 连接管理器不支持原生工具时在宿主调用前拒绝', async () => {
    const preset = { apiMode: 'tavern' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096 }, tavernProfile: 'default' };
    await expect(callAIChatTurn_ACU([{ role: 'user', content: '测试' }], preset, undefined, undefined, {
      tools: agentNativeTools_ACU(['read']),
    })).rejects.toThrow('酒馆连接管理器不支持原生工具调用及回执');
    expect(mockSendConnectionManager).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('Tavern 本次无工具定义但历史已有 tool_calls 时同样拒发', async () => {
    const preset = { apiMode: 'tavern' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096 }, tavernProfile: 'default' };
    await expect(callAIChatTurn_ACU([{
      role: 'assistant', content: '', tool_calls: [{ id: 'read-1', type: 'function', function: { name: 'read', arguments: '{"reads":["$HOOKS_LEDGER"]}' } }],
    }], preset)).rejects.toThrow('酒馆连接管理器不支持原生工具调用及回执');
    expect(mockSendConnectionManager).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('Tavern 不带工具仍按原有连接管理器路径发送', async () => {
    const preset = { apiMode: 'tavern' as const, apiConfig: { sendViaTavern: true, max_tokens: 4096 }, tavernProfile: 'default' };
    const messages = [{ role: 'user', content: '测试' }];
    mockGetProfiles.mockReturnValue([{ id: 'default', name: 'default', api: 'openai' }]);
    mockSendConnectionManager.mockResolvedValue({ result: { choices: [{ message: { content: '直接回复' } }] } });
    const result = await callAIChatTurn_ACU(messages, preset);
    expect(result.content).toBe('直接回复');
    expect(mockSendConnectionManager).toHaveBeenCalledWith('default', messages, 4096);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// ═══ normalizeSTNativeProxyBase_ACU（原版 ST 原生协议源基址归一化） ═══
describe('normalizeSTNativeProxyBase_ACU', () => {
  it('claude：空路径补 /v1，已有 /v1 不重复，剥误贴的 /messages 尾段', () => {
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com', 'claude')).toBe('https://api.anthropic.com/v1');
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com/', 'claude')).toBe('https://api.anthropic.com/v1');
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com/v1', 'claude')).toBe('https://api.anthropic.com/v1');
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com/v1/messages', 'claude')).toBe('https://api.anthropic.com/v1');
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com/chat/completions', 'claude')).toBe('https://api.anthropic.com/v1');
    // 自建代理子路径保留原样（用户有意为之），仅按 ST 拼接语义补 /v1
    expect(normalizeSTNativeProxyBase_ACU('https://gw.example.com/claude', 'claude')).toBe('https://gw.example.com/claude/v1');
  });

  it('claude：/v1beta 误配纠正为 /v1（ST claude 源 fetch(apiUrl+/messages)）', () => {
    expect(normalizeSTNativeProxyBase_ACU('https://api.anthropic.com/v1beta', 'claude')).toBe('https://api.anthropic.com/v1');
  });

  it('makersuite：剥 /v1beta 与 /v1 版本段（ST 服务端自补 apiVersion）', () => {
    expect(normalizeSTNativeProxyBase_ACU('https://generativelanguage.googleapis.com', 'makersuite')).toBe('https://generativelanguage.googleapis.com');
    expect(normalizeSTNativeProxyBase_ACU('https://generativelanguage.googleapis.com/', 'makersuite')).toBe('https://generativelanguage.googleapis.com');
    expect(normalizeSTNativeProxyBase_ACU('https://generativelanguage.googleapis.com/v1beta', 'makersuite')).toBe('https://generativelanguage.googleapis.com');
    expect(normalizeSTNativeProxyBase_ACU('https://generativelanguage.googleapis.com/v1', 'makersuite')).toBe('https://generativelanguage.googleapis.com');
    expect(normalizeSTNativeProxyBase_ACU('https://gw.example.com/gemini/v1beta', 'makersuite')).toBe('https://gw.example.com/gemini');
  });

  it('空值与非法 URL 安全透传', () => {
    expect(normalizeSTNativeProxyBase_ACU('', 'claude')).toBe('');
    expect(normalizeSTNativeProxyBase_ACU(undefined, 'makersuite')).toBe('');
    expect(normalizeSTNativeProxyBase_ACU('not-a-url/v1beta', 'makersuite')).toBe('not-a-url');
  });
});

// ═══ buildCustomApiRequestBody_ACU ═══
describe('buildCustomApiRequestBody_ACU', () => {
  it('custom_api_format 缺省回退 openai_compat，预设值白名单透传', () => {
    (globalThis as any).__TAURITAVERN__ = { version: 'test' };
    try {
      const defaultBody = buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4' },
      );
      expect(defaultBody.chat_completion_source).toBe('custom');
      expect(defaultBody.custom_api_format).toBe('openai_compat');

      const claudeBody = buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', customApiFormat: 'claude_messages' as any },
      );
      expect(claudeBody.custom_api_format).toBe('claude_messages');
      expect(claudeBody.chat_completion_source).toBe('custom');

      const invalidBody = buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', customApiFormat: 'unknown_format' as any },
      );
      expect(invalidBody.custom_api_format).toBe('openai_compat');
    } finally {
      delete (globalThis as any).__TAURITAVERN__;
    }
  });

  it('原版 ST 宿主：协议映射到原生 chat_completion_source，不带 custom_api_format', () => {
    const claudeBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.anthropic.com', model: 'claude-sonnet-4-5-20250929', apiKey: 'sk-ant-test', customApiFormat: 'claude_messages' as any },
    );
    expect(claudeBody.chat_completion_source).toBe('claude');
    expect(claudeBody.custom_api_format).toBeUndefined();
    // ST claude 源 fetch(apiUrl + '/messages')：基址自动补 /v1
    expect(claudeBody.reverse_proxy).toBe('https://api.anthropic.com/v1');
    expect(claudeBody.proxy_password).toBe('sk-ant-test');

    const geminiBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-pro', apiKey: 'gk-test', customApiFormat: 'gemini_interactions' as any },
    );
    expect(geminiBody.chat_completion_source).toBe('makersuite');
    // ST makersuite 源自补 /v1beta：基址自动剥版本段
    expect(geminiBody.reverse_proxy).toBe('https://generativelanguage.googleapis.com');
    expect(geminiBody.proxy_password).toBe('gk-test');

    // Responses 在 ST 无原生后端：回退 custom；openai_compat 恒 custom 且 proxy_password 留空、url 原样
    const responsesBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.openai.com/v1', model: 'gpt-4', apiKey: 'sk-test', customApiFormat: 'openai_responses' as any },
    );
    expect(responsesBody.chat_completion_source).toBe('custom');
    expect(responsesBody.proxy_password).toBe('');
    expect(responsesBody.reverse_proxy).toBe('https://api.openai.com/v1');

    const compatBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.openai.com/v1', model: 'gpt-4', apiKey: 'sk-test' },
    );
    expect(compatBody.chat_completion_source).toBe('custom');
    expect(compatBody.proxy_password).toBe('');
    expect(compatBody.reverse_proxy).toBe('https://api.openai.com/v1');
  });

  it('max_tokens=0 不被回退为 20000', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', max_tokens: 0 },
    );
    expect(body.max_tokens).toBe(0);
  });

  it('maxTokens 驼峰别名生效', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', maxTokens: 1234 },
    );
    expect(body.max_tokens).toBe(1234);
  });

  it('temperature=0 不被回退为 1.0', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', temperature: 0 },
    );
    expect(body.temperature).toBe(0);
  });

  it('top_p=0 进入 body.top_p', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', top_p: 0 },
    );
    expect(body.top_p).toBe(0);
  });

  it('topP 驼峰别名生效', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', topP: 0.5 },
    );
    expect(body.top_p).toBe(0.5);
  });

  it('topP=0 驼峰别名生效', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', topP: 0 },
    );
    expect(body.top_p).toBe(0);
  });

  it('bodyParams 作为 SillyTavern custom_include_body 透传给最终 provider', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', temperature: 1.0, top_p: 0.95, max_tokens: 20000, bodyParams: 'temperature:0.3\ntop_p:0.5\nmax_tokens:100' },
    );
    expect(body.temperature).toBe(1.0);
    expect(body.top_p).toBe(0.95);
    expect(body.max_tokens).toBe(20000);
    expect(body.custom_include_body).toBe('temperature:0.3\ntop_p:0.5\nmax_tokens:100');
  });

  it('bodyParams 保留 YAML 对象值给 SillyTavern 解析', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: 'response_format:\n  type: json_object\nmetadata:\n  source: acu' },
    );
    expect(body.custom_include_body).toBe('response_format:\n  type: json_object\nmetadata:\n  source: acu');
    expect(body).not.toHaveProperty('response_format');
    expect(body).not.toHaveProperty('metadata');
  });

  it('bodyParams 保留数组和布尔 YAML 给 SillyTavern 解析', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: 'stop:\n  - </json>\nparallel_tool_calls: false' },
    );
    expect(body.custom_include_body).toBe('stop:\n  - </json>\nparallel_tool_calls: false');
    expect(body).not.toHaveProperty('parallel_tool_calls');
  });

  it.each([
    {
      type: 'json_schema',
      json_schema: { name: 'table_edit_ops_response', strict: true, schema: { type: 'object' } },
    },
    { type: 'json_object' },
  ])('overrides.responseFormat ($type) 作为结构化对象注入 custom_include_body', (responseFormat) => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4' },
      { responseFormat },
    );
    expect(parse(body.custom_include_body)).toEqual({ response_format: responseFormat });
    // response_format 只走 custom_include_body 合并，不直接挂在请求体顶层。
    expect(body).not.toHaveProperty('response_format');
  });

  it.each([
    { type: 'json_schema', json_schema: { name: 'x', strict: true, schema: {} } },
    { type: 'json_object' },
  ])('overrides.responseFormat ($type) 与 YAML mapping 共存时覆盖同名字段', (responseFormat) => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: 'temperature: 0.3\nresponse_format:\n  type: text' },
      { responseFormat },
    );
    expect(parse(body.custom_include_body)).toEqual({ temperature: 0.3, response_format: responseFormat });
  });

  it('bodyParams 为 JSON 对象时仍注入插件字段，并保留用户 stream_options 子字段', () => {
    mockSettings.streamingEnabled = true;
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: '{"stop":["</json>"],"stream_options":{"trace":true}}' },
      { promptCacheKey: 'cache-key', includeStreamUsage: true },
    );
    expect(parse(body.custom_include_body)).toEqual({
      stop: ['</json>'],
      stream_options: { trace: true, include_usage: true },
      prompt_cache_key: 'cache-key',
    });
  });

  it('YAML sequence 按 SillyTavern 顺序浅合并对象项，忽略非对象项', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: '- {temperature: 0.2, metadata: {source: first}}\n- ignored\n- {temperature: 0.4, top_p: 0.6}' },
      { promptCacheKey: 'cache-key' },
    );
    expect(parse(body.custom_include_body)).toEqual({
      temperature: 0.4,
      metadata: { source: 'first' },
      top_p: 0.6,
      prompt_cache_key: 'cache-key',
    });
  });

  it('非法 YAML 或标量根节点保留用户原文并跳过插件字段', () => {
    const invalid = 'metadata: [';
    const invalidBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: invalid },
      { promptCacheKey: 'cache-key' },
    );
    const scalar = 'plain scalar';
    const scalarBody = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', bodyParams: scalar },
      { promptCacheKey: 'cache-key' },
    );
    expect(invalidBody.custom_include_body).toBe(invalid);
    expect(scalarBody.custom_include_body).toBe(scalar);
  });

  it('excludeBodyParams 作为 SillyTavern custom_exclude_body 透传', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', temperature: 1.0, excludeBodyParams: 'temperature,top_p' },
    );
    expect(body.temperature).toBe(1.0);
    expect(body.top_p).toBe(0.95);
    expect(body.custom_exclude_body).toBe('- temperature\n- top_p');
    expect(body).toHaveProperty('max_tokens');
  });

  it('bodyParams 与 excludeBodyParams 分别透传给 SillyTavern 合并与排除', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', temperature: 1.0, bodyParams: 'temperature:0.3', excludeBodyParams: 'temperature' },
    );
    expect(body.temperature).toBe(1.0);
    expect(body.custom_include_body).toBe('temperature:0.3');
    expect(body.custom_exclude_body).toBe('- temperature');
  });



  it('overrides.maxTokens 优先于 effectiveApiConfig', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', max_tokens: 9999 },
      { maxTokens: 100 },
    );
    expect(body.max_tokens).toBe(100);
  });

  it('无配置时使用默认值', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4' },
    );
    expect(body.max_tokens).toBe(20000);
    expect(body.temperature).toBe(1.0);
    expect(body.top_p).toBe(0.95);
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('reasoningEffort 缺省/非法/default 时省略 reasoning_effort，支持 6 档固定值、legacy reasoning_effort 与 generationParameters 覆盖', () => {
    for (const effort of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const) {
      const body = buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoningEffort: effort },
      );
      expect(body.reasoning_effort).toBe(effort);
    }

    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoningEffort: 'default' },
      ),
    ).not.toHaveProperty('reasoning_effort');

    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoningEffort: 'invalid' as any },
      ),
    ).not.toHaveProperty('reasoning_effort');

    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoning_effort: 'HIGH' },
      ).reasoning_effort,
    ).toBe('high');

    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoningEffort: 'default' },
        { generationParameters: { reasoning_effort: 'xhigh' } },
      ).reasoning_effort,
    ).toBe('xhigh');

    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', reasoningEffort: 'high' },
        { generationParameters: { reasoning_effort: 'default' } },
      ),
    ).not.toHaveProperty('reasoning_effort');

    // 原版 ST 酒馆转发走原生协议源（claude / makersuite）时，default 映射为 ST 的 'auto'，避免落入固定预算兜底
    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5', customApiFormat: 'claude_messages', reasoningEffort: 'default', sendViaTavern: true },
      ).reasoning_effort,
    ).toBe('auto');
    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', customApiFormat: 'gemini_interactions', reasoningEffort: 'default', sendViaTavern: true },
      ).reasoning_effort,
    ).toBe('auto');
    // 直连模式下即使协议是 claude_messages / gemini_interactions，default 仍省略 reasoning_effort
    expect(
      buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5', customApiFormat: 'claude_messages', reasoningEffort: 'default', sendViaTavern: false },
      ),
    ).not.toHaveProperty('reasoning_effort');
  });

  it('messages 的 role 以大写 SYSTEM/USER 传入时归一为小写', () => {
    // 回归点：改表助手伪 role 提示词组（buildPseudoRoleTemplateAssistantPromptSegments_ACU）
    // 产出 role 为大写 SYSTEM / USER，自定义 chat-completions 后端只接受小写 role。
    // 此前 messages 被原样透传导致 `unknown variant SYSTEM`。
    const before = [
      { role: 'SYSTEM', content: '你是改表助手。' },
      { role: 'assistant', content: '收到。' },
      { role: 'USER', content: '请改表。' },
    ];
    const body = buildCustomApiRequestBody_ACU(
      before,
      { url: 'https://api.example.com', model: 'gpt-4' },
    );
    expect(body.messages).toEqual([
      { role: 'system', content: '你是改表助手。' },
      { role: 'assistant', content: '收到。' },
      { role: 'user', content: '请改表。' },
    ]);
    // 不原地修改调用方原始数组与对象
    expect(before).toEqual([
      { role: 'SYSTEM', content: '你是改表助手。' },
      { role: 'assistant', content: '收到。' },
      { role: 'USER', content: '请改表。' },
    ]);
    expect(body.messages).not.toBe(before);
    expect(body.messages[0]).not.toBe(before[0]);
  });

  it('messages 的 role 已为小写时不改变内容，也不改动调用方数组', () => {
    const original = [{ role: 'user', content: '你好' }];
    const body = buildCustomApiRequestBody_ACU(original, { url: 'https://api.example.com', model: 'gpt-4' });
    expect(body.messages).toEqual([{ role: 'user', content: '你好' }]);
    expect(original).toEqual([{ role: 'user', content: '你好' }]);
    expect(body.messages).not.toBe(original);
    expect(body.messages[0]).not.toBe(original[0]);
  });

  it('缺失 promptPostProcessing 时默认 merge_tools', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'system', content: '中部 system' }, { role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4' },
    );
    expect(body.custom_prompt_post_processing).toBe('merge_tools');
  });

  it('显式选择未选择（空串）时不携带 custom_prompt_post_processing（后端原样透传消息）', () => {
    // 未选择 = 不带该字段，酒馆后端按 none 处理，保留提示词组中 system 段的角色。
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'system', content: '中部 system' }, { role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: '' },
    );
    expect(body).not.toHaveProperty('custom_prompt_post_processing');
  });

  it('旧 promptPostProcessing=merge 归一为安全的 merge_tools', () => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: 'merge' as any },
    );
    expect(body.custom_prompt_post_processing).toBe('merge_tools');
  });

  it('promptPostProcessing 只暴露五个语义选项', () => {
    for (const value of ['merge_tools', 'semi', 'strict', 'single'] as const) {
      const body = buildCustomApiRequestBody_ACU(
        [{ role: 'user', content: 'test' }],
        { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: value },
      );
      expect(body.custom_prompt_post_processing).toBe(value);
    }
  });

  it('带原生工具时把会拆掉 tool 角色的后处理升成对应 tools 变体', () => {
    const tools = [{ type: 'function' as const, function: { name: 'read', description: '读', parameters: { type: 'object', properties: {} } } }];
    const messages = [
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_0_read', type: 'function', function: { name: 'read', arguments: '{"reads":["$STORY_TAIL"]}' } }] },
      { role: 'tool', tool_call_id: 'call_0_read', content: '【工具结果】已读' },
    ];
    expect(buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4' }, { tools }).custom_prompt_post_processing).toBe('merge_tools');
    expect(buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: 'merge' }, { tools }).custom_prompt_post_processing).toBe('merge_tools');
    expect(buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: 'semi' }, { tools }).custom_prompt_post_processing).toBe('semi_tools');
    expect(buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: 'single' }, { tools }).custom_prompt_post_processing).toBe('strict_tools');
    expect(buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: 'strict_tools' as any }, { tools }).custom_prompt_post_processing).toBe('strict_tools');
    const passthrough = buildCustomApiRequestBody_ACU(messages, { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: '' }, { tools });
    expect(passthrough).not.toHaveProperty('custom_prompt_post_processing');
    expect(passthrough.messages[1]).toMatchObject({ role: 'tool', tool_call_id: 'call_0_read' });
  });

  it.each(['fake-mode', 'toString', 'constructor', '__proto__', 'hasOwnProperty'])('promptPostProcessing 非法值 %s 默认 merge_tools', value => {
    const body = buildCustomApiRequestBody_ACU(
      [{ role: 'user', content: 'test' }],
      { url: 'https://api.example.com', model: 'gpt-4', promptPostProcessing: value },
    );
    expect(body.custom_prompt_post_processing).toBe('merge_tools');
  });

  it('缺失或非字符串 role、数组/原始值等异常消息原样保留，不静默改造成 undefined', () => {
    const input = [
      { content: '缺 role' },
      { role: null, content: 'role 为 null' },
      { role: 123, content: 'role 为数字' },
      ['x'],
      'raw string',
      null,
    ] as any[];
    const body = buildCustomApiRequestBody_ACU(input, { url: 'https://api.example.com', model: 'gpt-4' });
    // 边界契约：仅字符串 role 归一化；缺失/非字符串/数组/原始值原样保留，交由后端校验
    expect(body.messages).toEqual([
      { content: '缺 role' },
      { role: null, content: 'role 为 null' },
      { role: 123, content: 'role 为数字' },
      ['x'],
      'raw string',
      null,
    ]);
  });
});

// ═══ callAIWithPreset_ACU 自定义模式最终发送 body 层面：role 小写化回归 ═══
describe('callAIWithPreset_ACU 自定义模式 role 归一化', () => {
  it('改表助手大写的 SYSTEM/USER 消息在最终 fetch body 中归一为小写', async () => {
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    const messages = [
      { role: 'SYSTEM', content: '你是 visualizer 内的模板改表助手。' },
      { role: 'USER', content: '以下是全局表格结构：$3' },
    ];
    const result = await callAIWithPreset_ACU(messages, '');
    expect(result).toBe('AI 回复');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.messages).toEqual([
      { role: 'system', content: '你是 visualizer 内的模板改表助手。' },
      { role: 'user', content: '以下是全局表格结构：$3' },
    ]);
    // 调用方原始数组未被原地修改
    expect(messages).toEqual([
      { role: 'SYSTEM', content: '你是 visualizer 内的模板改表助手。' },
      { role: 'USER', content: '以下是全局表格结构：$3' },
    ]);
  });
});

// ═══ callApi_ACU 温度透传 ═══
describe('callApi_ACU 温度透传', () => {
  it('custom 模式 fetch body 使用配置温度，不是 0.7', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', temperature: 0.3, top_p: 0.8, max_tokens: 2048 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callApi_ACU([{ role: 'user', content: '你好' }], {});
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.temperature).toBe(0.3);
    expect(fetchBody.top_p).toBe(0.8);
    expect(fetchBody.max_tokens).toBe(2048);
  });

  it('custom 模式 temperature=0 进入 fetch body', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', temperature: 0 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callApi_ACU([{ role: 'user', content: '你好' }], {});
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.temperature).toBe(0);
  });
});

// ═══ callApiWithPlotPreset_ACU 温度透传 ═══
describe('callApiWithPlotPreset_ACU 温度透传', () => {
  it('custom 模式 fetch body 使用配置温度', async () => {
    mockSettings.plotApiPreset = '';
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', temperature: 0.5, top_p: 0.7 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callApiWithPlotPreset_ACU([{ role: 'user', content: '你好' }], '');
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.temperature).toBe(0.5);
    expect(fetchBody.top_p).toBe(0.7);
  });

  it('custom 模式指定预设温度进入 fetch body', async () => {
    mockSettings.plotApiPreset = '预设C';
    mockSettings.apiPresets = [
      { name: '预设C', apiMode: 'custom', apiConfig: { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', temperature: 0.2, top_p: 0.6 }, tavernProfile: '' },
    ];
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callApiWithPlotPreset_ACU([{ role: 'user', content: '你好' }], '预设C');
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.temperature).toBe(0.2);
    expect(fetchBody.top_p).toBe(0.6);
  });

  it('悬挂任务级预设抛错且不 fetch', async () => {
    mockSettings.plotApiPreset = '';
    mockSettings.apiPresets = [];
    await expect(callApiWithPlotPreset_ACU([{ role: 'user', content: '你好' }], 'ghost')).rejects.toBeInstanceOf(ApiPresetUnresolvedError_ACU);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGenerateRaw).not.toHaveBeenCalled();
  });
});

describe('剧情 API 传输路由', () => {
  it.each([
    ['custom', false, false, 'custom'],
    ['custom', false, true, 'custom'],
    ['custom', true, false, 'generate-raw'],
    ['custom', true, true, 'main-chat-completion'],
    ['tavern', false, false, 'generate-raw'],
    ['tavern', false, true, 'main-chat-completion'],
    ['tavern', true, false, 'generate-raw'],
    ['tavern', true, true, 'main-chat-completion'],
  ])('模式=%s useMainApi=%s CC可用=%s 实际发送=%s', async (apiMode, useMainApi, ccAvailable, expected) => {
    mockSettings.apiMode = apiMode;
    mockSettings.apiConfig.useMainApi = useMainApi;
    vi.mocked(isMainApiChatCompletionAvailable_ACU).mockReturnValue(ccAvailable as boolean);
    mockGenerateRaw.mockResolvedValue('路由正文');
    vi.mocked(sendMainApiChatCompletionRequest_ACU).mockResolvedValue({ choices: [{ message: { content: '路由正文' } }] });
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('路由正文');
    const messages = [{ role: 'user', content: '输入' }];
    for (const call of [() => callApiWithPlotPreset_ACU(messages, ''), () => callApi_ACU(messages, {})]) {
      mockGenerateRaw.mockClear();
      vi.mocked(sendMainApiChatCompletionRequest_ACU).mockClear();
      mockFetch.mockClear();
      expect(await call()).toBe('路由正文');
      expect(mockGenerateRaw).toHaveBeenCalledTimes(expected === 'generate-raw' ? 1 : 0);
      expect(sendMainApiChatCompletionRequest_ACU).toHaveBeenCalledTimes(expected === 'main-chat-completion' ? 1 : 0);
      expect(mockFetch).toHaveBeenCalledTimes(expected === 'custom' ? 1 : 0);
    }
  });
});

describe('解析渠道的请求级快照', () => {
  it.each(['text', 'tools'] as const)('%s 请求只读取一次配置，超时与实际请求使用同一份参数', async kind => {
    const apiConfig = {
      sendViaTavern: true, url: 'https://snapshot.example/v1', model: 'snapshot-model',
      apiKey: '', useMainApi: false, max_tokens: 222, temperature: 0,
      bodyParams: '', excludeBodyParams: '', requestHeaders: '',
    };
    const readChannel = vi.fn(() => ({ apiMode: 'custom' as const, apiConfig, tavernProfile: '' }));
    const preset = withLiveCurrentChannel_ACU(readChannel(), readChannel);
    readChannel.mockClear();
    mockHandleApiResponse.mockResolvedValue('reply');
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'reply' } }] })));

    const operation = kind === 'text'
      ? callAIWithResolvedPreset_ACU([{ role: 'user', content: 'snapshot' }], preset)
      : callAIChatTurn_ACU([{ role: 'user', content: 'snapshot' }], preset);
    // 请求入口已捕获配置；异步发送前改动原对象也不能混入本次请求。
    apiConfig.url = 'https://later.example/v1';
    apiConfig.model = 'later-model';
    apiConfig.max_tokens = 999;
    await operation;

    expect(readChannel).toHaveBeenCalledTimes(3);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ custom_url: 'https://snapshot.example/v1', model: 'snapshot-model', max_tokens: 222 });
  });
});

describe('callAIWithResolvedPreset_ACU', () => {
  it('uses the supplied custom configuration without resolving a preset again', async () => {
    mockHandleApiResponse.mockResolvedValue('明确配置回复');
    mockFetch.mockResolvedValue({ ok: true });

    await expect(callAIWithResolvedPreset_ACU(
      [{ role: 'user', content: '仅使用候选配置' }],
      { apiMode: 'custom', apiConfig: { sendViaTavern: true, url: 'https://resolved.example', apiKey: '', model: 'resolved-model', useMainApi: false, max_tokens: 222, temperature: 0, bodyParams: '', excludeBodyParams: '', requestHeaders: '' }, tavernProfile: '' },
    )).resolves.toBe('明确配置回复');

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.model).toBe('resolved-model');
    expect(body.max_tokens).toBe(222);
    expect(body.temperature).toBe(0);
  });

  it('经验证的 OpenAI 官方路由合并键、usage 订阅和用户 stream_options', async () => {
    mockSettings.streamingEnabled = true;
    mockHandleApiResponse.mockResolvedValue('宿主边界回复');
    mockFetch.mockResolvedValue({ ok: true });
    const onUsage = vi.fn();

    await expect(callAIWithResolvedPreset_ACU(
      [{ role: 'user', content: '合成宿主边界验证' }],
      {
        apiMode: 'custom',
        apiConfig: { sendViaTavern: true,
          url: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', useMainApi: false,
          max_tokens: 222, temperature: 0,
          bodyParams: '{"metadata":{"source":"synthetic"},"stream_options":{"trace":true}}',
          excludeBodyParams: '', requestHeaders: '',
        },
        tavernProfile: '',
      },
      undefined,
      { onUsage },
      { promptCacheKey: 'acu-v3-12345678-abcdef01-deadbeef' },
    )).resolves.toBe('宿主边界回复');

    expect(mockFetch).toHaveBeenCalledWith('/api/backends/chat-completions/generate', expect.objectContaining({
      method: 'POST', body: expect.any(String),
    }));
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(parse(body.custom_include_body)).toEqual({
      metadata: { source: 'synthetic' },
      stream_options: { trace: true, include_usage: true },
      prompt_cache_key: 'acu-v3-12345678-abcdef01-deadbeef',
    });
  });

  it('未知、原生协议和 TT 自定义路径照常发送，但不把插件缓存键放入宿主请求体', async () => {
    mockHandleApiResponse.mockResolvedValue('回复');
    mockFetch.mockResolvedValue({ ok: true });
    const apiConfig = {
      url: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', useMainApi: false, sendViaTavern: true,
      max_tokens: 128, bodyParams: '', excludeBodyParams: '', requestHeaders: '',
    };
    const variants = [
      { apiConfig: { sendViaTavern: true, ...apiConfig, url: 'https://gateway.example/v1' }, tt: false },
      { apiConfig: { sendViaTavern: true, ...apiConfig, customApiFormat: 'claude_messages' }, tt: false },
      { apiConfig: { sendViaTavern: true, ...apiConfig, excludeBodyParams: '- prompt_cache_key' }, tt: false },
      { apiConfig, tt: true },
    ];
    try {
      for (const variant of variants) {
        vi.stubGlobal('__TAURITAVERN__', variant.tt);
        await expect(callAIWithResolvedPreset_ACU(
          [{ role: 'user', content: '无缓存键仍发送' }],
          { apiMode: 'custom', apiConfig: variant.apiConfig, tavernProfile: '' },
          undefined, undefined, { promptCacheKey: 'only-supported-route' },
        )).resolves.toBe('回复');
        const body = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
        expect(parse(body.custom_include_body ?? '') ?? {}).not.toHaveProperty('prompt_cache_key');
        expect(body.messages).toEqual([{ role: 'user', content: '无缓存键仍发送' }]);
      }
    } finally {
      vi.stubGlobal('__TAURITAVERN__', false);
    }
    expect(mockFetch).toHaveBeenCalledTimes(variants.length);
  });

  it('托管的 Tavern 和 generateRaw 路径即使收到缓存 extras 也不增加专属字段', async () => {
    mockGetProfiles.mockReturnValue([{ id: 'profile-id', name: 'profile', api: 'openai' }]);
    mockTriggerSlash.mockResolvedValue('profile');
    mockSendConnectionManager.mockResolvedValue({ result: { choices: [{ message: { content: 'profile reply' } }] } });
    mockGenerateRaw.mockResolvedValue('main reply');
    const messages = [{ role: 'user', content: '宿主代管' }];
    const extras = { promptCacheKey: 'not-controllable' };
    await expect(callAIWithResolvedPreset_ACU(messages, {
      apiMode: 'tavern', apiConfig: { sendViaTavern: true, url: '', model: '' }, tavernProfile: 'profile-id',
    }, undefined, undefined, extras)).resolves.toBe('profile reply');
    await expect(callAIWithResolvedPreset_ACU(messages, {
      apiMode: 'custom', apiConfig: { sendViaTavern: true, url: '', model: '', useMainApi: true }, tavernProfile: '',
    }, undefined, undefined, extras)).resolves.toBe('main reply');
    expect(mockSendConnectionManager).toHaveBeenCalledWith('profile-id', messages, expect.any(Number));
    expect(mockGenerateRaw).toHaveBeenCalledWith(expect.objectContaining({ ordered_prompts: messages }));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('uses the supplied Tavern profile rather than current global settings', async () => {
    mockSettings.tavernProfile = 'global-profile';
    mockGetProfiles.mockReturnValue([{ id: 'resolved-profile', name: '续写渠道', api: 'openai' }]);
    // 有状态的 /profile 替身：查询返回当前活动名，切换命令更新它。
    let activeProfile = '全局渠道';
    mockTriggerSlash.mockImplementation(async (command: string) => {
      if (command === '/profile') return activeProfile;
      const matched = command.match(/^\/profile await=true "(.+)"$/);
      if (matched) activeProfile = matched[1];
      return '';
    });
    mockSendConnectionManager.mockResolvedValue({ result: { choices: [{ message: { content: 'profile reply' } }] } });

    await expect(callAIWithResolvedPreset_ACU(
      [{ role: 'user', content: 'profile request' }],
      { apiMode: 'tavern', apiConfig: { sendViaTavern: true, url: '', apiKey: '', model: '', useMainApi: false, max_tokens: 17, temperature: 1, bodyParams: '', excludeBodyParams: '', requestHeaders: '' }, tavernProfile: 'resolved-profile' },
    )).resolves.toBe('profile reply');

    expect(mockSendConnectionManager).toHaveBeenCalledWith('resolved-profile', expect.any(Array), 17);
    // 发送前切换到目标渠道，发送后恢复原渠道，与填表链路行为对齐。
    const slashCommands = mockTriggerSlash.mock.calls.map(call => call[0]);
    expect(slashCommands).toContain('/profile await=true "续写渠道"');
    expect(activeProfile).toBe('全局渠道');
    const switchOrder = mockTriggerSlash.mock.invocationCallOrder[slashCommands.indexOf('/profile await=true "续写渠道"')];
    expect(switchOrder).toBeLessThan(mockSendConnectionManager.mock.invocationCallOrder[0]);
  });

  it('target profile already active: sends without switching, and missing profile fails fast', async () => {
    mockGetProfiles.mockReturnValue([{ id: 'resolved-profile', name: '续写渠道', api: 'openai' }]);
    mockTriggerSlash.mockResolvedValue('续写渠道');
    mockSendConnectionManager.mockResolvedValue({ result: { choices: [{ message: { content: 'profile reply' } }] } });
    const resolved = { apiMode: 'tavern' as const, apiConfig: { sendViaTavern: true, url: '', apiKey: '', model: '', useMainApi: false, max_tokens: 17, temperature: 1, bodyParams: '', excludeBodyParams: '', requestHeaders: '' }, tavernProfile: 'resolved-profile' };

    await expect(callAIWithResolvedPreset_ACU([{ role: 'user', content: 'profile request' }], resolved)).resolves.toBe('profile reply');
    expect(mockTriggerSlash.mock.calls.map(call => call[0]).filter(command => command.startsWith('/profile await=true'))).toHaveLength(0);

    await expect(callAIWithResolvedPreset_ACU([{ role: 'user', content: 'profile request' }], { ...resolved, tavernProfile: 'ghost-profile' }))
      .rejects.toThrow('无法找到 ID 为 "ghost-profile" 的连接预设');
    await expect(callAIWithResolvedPreset_ACU([{ role: 'user', content: 'profile request' }], { ...resolved, tavernProfile: '' }))
      .rejects.toThrow('未选择连接预设');
  });

  it('uses generateRaw only when the supplied resolved configuration selects the main API', async () => {
    mockGenerateRaw.mockResolvedValue('main-api reply');

    await expect(callAIWithResolvedPreset_ACU(
      [{ role: 'user', content: 'main API request' }],
      { apiMode: 'custom', apiConfig: { sendViaTavern: true, url: '', apiKey: '', model: '', useMainApi: true, max_tokens: 33, temperature: 1, bodyParams: '', excludeBodyParams: '', requestHeaders: '' }, tavernProfile: '' },
    )).resolves.toBe('main-api reply');

    expect(mockGenerateRaw).toHaveBeenCalledWith(expect.objectContaining({
      ordered_prompts: [{ role: 'user', content: 'main API request' }],
      max_tokens: 33,
    }));
  });

  it('opens and closes the main-API attribution window around generateRaw, including failures', async () => {
    const beforeMainApiCall = vi.fn();
    const afterMainApiCall = vi.fn();
    mockGenerateRaw.mockResolvedValueOnce('main-api reply').mockRejectedValueOnce(new Error('offline'));
    const resolved = { apiMode: 'custom' as const, apiConfig: { sendViaTavern: true, url: '', apiKey: '', model: '', useMainApi: true, max_tokens: 33, temperature: 1, bodyParams: '', excludeBodyParams: '', requestHeaders: '' }, tavernProfile: '' };

    await expect(callAIWithResolvedPreset_ACU([{ role: 'user', content: 'main API request' }], resolved, undefined, { beforeMainApiCall, afterMainApiCall })).resolves.toBe('main-api reply');
    await expect(callAIWithResolvedPreset_ACU([{ role: 'user', content: 'main API request' }], resolved, undefined, { beforeMainApiCall, afterMainApiCall })).rejects.toThrow('offline');

    expect(beforeMainApiCall).toHaveBeenCalledTimes(2);
    expect(afterMainApiCall).toHaveBeenCalledTimes(2);
    expect(beforeMainApiCall.mock.invocationCallOrder[0]).toBeLessThan(mockGenerateRaw.mock.invocationCallOrder[0]);
    expect(afterMainApiCall.mock.invocationCallOrder[1]).toBeGreaterThan(mockGenerateRaw.mock.invocationCallOrder[1]);
  });
});

// ═══ callAIWithPreset_ACU 参数透传 ═══
describe('callAIWithPreset_ACU 参数透传', () => {
  it('custom 分支 fetch body temperature=0 不被回退', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', temperature: 0 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.temperature).toBe(0);
  });

  it('custom 分支 fetch body topP 驼峰别名生效', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', topP: 0.3 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.top_p).toBe(0.3);
  });

  it('custom 分支 fetch body max_tokens=0 不被回退', async () => {
    mockSettings.apiConfig = { sendViaTavern: true, url: 'https://api.example.com', model: 'gpt-4', apiKey: 'sk-test', max_tokens: 0 };
    mockFetch.mockResolvedValue({ ok: true });
    mockHandleApiResponse.mockResolvedValue('AI 回复');
    await callAIWithPreset_ACU([{ role: 'user', content: '你好' }]);
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(fetchBody.max_tokens).toBe(0);
  });
});

describe('插件直连与请求期限', () => {
  it('显式直连发送最终请求，API 请求采集开启后分行记录完整请求与回复且隐藏凭据', async () => {
    const { clearLogs, getAllLogs, setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    clearLogs(); setApiLogEnabled(true);
    mockSettings.apiConfig = { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', apiKey: 'secret-direct-key',
      promptPostProcessing: '', bodyParams: 'top_k: 42', requestHeaders: 'X-Api-Key: secret-header-key' };
    const prompt = '完整提示词'.repeat(10000);
    const raw = JSON.stringify({ choices: [{ message: { content: '完整回复'.repeat(10000) } }] });
    mockFetch.mockResolvedValue(new Response(raw, { headers: { 'Content-Type': 'application/json' } }));
    mockHandleApiResponse.mockImplementationOnce(async response => (await response.json()).choices[0].message.content);
    await expect(callAIWithPreset_ACU([{ role: 'system', content: prompt }])).resolves.toBe('完整回复'.repeat(10000));
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://direct.test/v1/chat/completions');
    expect(init.credentials).toBe('omit');
    expect(init.headers.get('Authorization')).toBe('Bearer secret-direct-key');
    const body = JSON.parse(init.body);
    expect(body.messages).toEqual([{ role: 'system', content: prompt }]);
    expect(body.top_k).toBe(42);
    expect(body).not.toHaveProperty('custom_url');
    expect(body).not.toHaveProperty('custom_include_headers');
    const logs = getAllLogs().filter(entry => entry.tag === 'API直连');
    expect(logs).toHaveLength(2);
    expect(logs[0].message).toContain(prompt);
    expect(logs[0].message).toContain('"top_k": 42');
    expect(logs[1].message).toContain('完整回复'.repeat(10000));
    expect(JSON.stringify(logs)).not.toMatch(/secret-direct-key|secret-header-key/);
  });

  it('默认 300 秒，超时取消当次发送且保持上层信号可用于下一次重试', async () => {
    vi.useFakeTimers();
    try {
      mockSettings.apiConfig = { url: 'https://direct.test/v1', model: 'm' };
      const parent = new AbortController();
      mockFetch.mockImplementationOnce(() => new Promise<Response>(() => {}));
      const result = callAIWithPreset_ACU([{ role: 'user', content: '测试' }], '', undefined, parent.signal).catch(error => error);
      await vi.advanceTimersByTimeAsync(299999);
      const requestSignal = mockFetch.mock.calls[0][1].signal as AbortSignal;
      expect(requestSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const error = await result;
      expect(error.name).toBe('TimeoutError');
      expect(isRetryableAiRequestError_ACU(error)).toBe(true);
      expect(requestSignal.aborted).toBe(true);
      expect(parent.signal.aborted).toBe(false);
      mockFetch.mockResolvedValueOnce(new Response('{"choices":[{"message":{"content":"重试成功"}}]}'));
      mockHandleApiResponse.mockResolvedValueOnce('重试成功');
      await expect(callAIWithPreset_ACU([{ role: 'user', content: '测试' }], '', undefined, parent.signal)).resolves.toBe('重试成功');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('回复读取仍受可配置期限约束，用户取消不归为可重试超时', async () => {
    vi.useFakeTimers();
    try {
      mockSettings.apiConfig = { url: 'https://direct.test/v1', model: 'm', requestTimeoutSeconds: 1 };
      mockFetch.mockResolvedValueOnce({ text: () => new Promise<string>(() => {}) });
      const result = callAIWithPreset_ACU([{ role: 'user', content: '测试' }]).catch(error => error);
      await vi.advanceTimersByTimeAsync(1000);
      expect((await result).name).toBe('TimeoutError');
      const parent = new AbortController();
      mockFetch.mockImplementationOnce(() => new Promise<Response>(() => {}));
      const cancelled = callAIWithPreset_ACU([{ role: 'user', content: '测试' }], '', undefined, parent.signal).catch(error => error);
      await vi.advanceTimersByTimeAsync(0);
      parent.abort();
      const error = await cancelled;
      expect(error.name).toBe('AbortError');
      expect(isRetryableAiRequestError_ACU(error)).toBe(false);
      expect(mockFetch.mock.calls.at(-1)![1].signal.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('直连接口协议适配', () => {
  beforeEach(async () => {
    const { setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    setApiLogEnabled(true);
  });
  it.each([
    ['openai_compat', '/chat/completions', { choices: [{ message: { content: '协议回复' }, finish_reason: 'stop' }] }],
    ['openai_responses', '/responses', { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '协议回复' }] }] }],
    ['claude_messages', '/messages', { stop_reason: 'end_turn', content: [{ type: 'text', text: '协议回复' }] }],
    ['gemini_interactions', '/interactions', { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '协议回复' }] }] }],
  ] as const)('%s 直发所选端点并保留工具历史与完整原始回复', async (format, suffix, reply) => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    const { getAllLogs, clearLogs } = await import('../../../src/shared/log-buffer');
    clearLogs();
    const messages = [
      { role: 'system', content: '系统指令' },
      { role: 'assistant', content: '调用', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"reads":["地址"]}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: '工具结果' },
      { role: 'user', content: '继续' },
    ];
    const config = { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', apiKey: 'protocol-secret', customApiFormat: format,
      promptPostProcessing: '', bodyParams: 'metadata:\n  purpose: test' };
    const raw = JSON.stringify(reply);
    mockFetch.mockResolvedValueOnce(new Response(raw, { headers: { 'Content-Type': 'application/json' } }));
    const response = await sendCustomApiRequest_ACU(config, buildCustomApiRequestBody_ACU(messages, config, { tools: agentNativeTools_ACU(['read']) }));
    expect((await response.json()).choices[0].message.content).toBe('协议回复');
    expect(mockFetch.mock.calls[0][0]).toBe('https://direct.test/v1' + suffix);
    const init = mockFetch.mock.calls[0][1];
    const body = JSON.parse(init.body);
    expect(body.metadata).toEqual({ purpose: 'test' });
    expect(JSON.stringify(body)).toContain('工具结果');
    expect(JSON.stringify(body)).toContain('call-1');
    expect(body.tools).toHaveLength(1);
    if (format === 'openai_responses' || format === 'gemini_interactions') expect(body).not.toHaveProperty('messages');
    if (format === 'claude_messages') expect(init.headers.get('x-api-key')).toBe('protocol-secret');
    if (format === 'gemini_interactions') expect(init.headers.get('x-goog-api-key')).toBe('protocol-secret');
    const replyLog = getAllLogs().find(entry => entry.message.includes('回复 HTTP'))!.message;
    expect(replyLog).toContain('协议回复');
    expect(replyLog).toContain('{\n');
  });

  it('原生回复没有完成终态时不伪造 stop', async () => {
    const { normalizeProviderReply_ACU } = await import('../../../src/service/ai/custom-api-protocol');
    for (const format of ['openai_responses', 'claude_messages', 'gemini_interactions'] as const) {
      expect(normalizeProviderReply_ACU({}, format).choices[0].finish_reason).toBeNull();
    }
  });

  it('原生回复为上游错误对象时保留 type / code / message，便于日志分类', async () => {
    const { normalizeProviderReply_ACU } = await import('../../../src/service/ai/custom-api-protocol');
    expect(() => normalizeProviderReply_ACU({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'claude_messages'))
      .toThrow('直连 API 返回上游错误（type=overloaded_error）：Overloaded');
    expect(() => normalizeProviderReply_ACU({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }, 'gemini_interactions'))
      .toThrow('直连 API 返回上游错误（type=RESOURCE_EXHAUSTED, code=429）：Quota exceeded');
    expect(() => normalizeProviderReply_ACU({ status: 'failed' }, 'openai_responses'))
      .toThrow('直连 API 返回上游错误（status=failed）。');
    expect(() => normalizeProviderReply_ACU({ error: 'x'.repeat(400) }, 'openai_responses'))
      .toThrow(`直连 API 返回上游错误：${'x'.repeat(300)}…`);
  });
});

describe('直连流式回复', () => {
  beforeEach(async () => {
    const { setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    setApiLogEnabled(true);
  });
  it.each([
    ['openai_compat', [{ choices: [{ delta: { content: '流式正文' } }] }, '[DONE]']],
    ['openai_responses', [{ type: 'response.output_text.delta', delta: '流式正文' }, { type: 'response.completed', response: { status: 'completed', output: [] } }]],
    ['claude_messages', [{ type: 'content_block_delta', delta: { type: 'text_delta', text: '流式正文' } }, { type: 'message_stop' }]],
    ['gemini_interactions', [{ event_type: 'content.delta', delta: { type: 'text', text: '流式正文' } }, { event_type: 'interaction.complete', interaction: { status: 'completed', steps: [] } }]],
  ] as const)('%s 流式回复保留正文与完整原始日志', async (format, packets) => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    const { readFetchChatTurn_ACU } = await import('../../../src/service/ai/native-tool');
    const { clearLogs, getAllLogs } = await import('../../../src/shared/log-buffer');
    clearLogs();
    const config = { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', customApiFormat: format, promptPostProcessing: '' };
    const raw = packets.map(packet => 'data: ' + (typeof packet === 'string' ? packet : JSON.stringify(packet)) + '\n\n').join('');
    mockFetch.mockResolvedValueOnce(new Response(raw, { headers: { 'Content-Type': 'text/event-stream' } }));
    const response = await sendCustomApiRequest_ACU(config, buildCustomApiRequestBody_ACU([{ role: 'user', content: '测试流' }], config, { streaming: true }));
    expect((await readFetchChatTurn_ACU(response, true)).turn.content).toBe('流式正文');
    expect(getAllLogs().find(entry => entry.message.includes('回复 HTTP'))!.message).toContain(raw);
  });
});



describe('自定义 API 酒馆转发日志', () => {
  beforeEach(async () => {
    const { setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    setApiLogEnabled(true);
  });
  it('API 请求采集开启后采集完整请求和单次消费的回复，隐藏嵌套凭据、标头和 URL 查询值', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    const { clearLogs, getAllLogs, setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    clearLogs(); setApiLogEnabled(true);
    const config = { sendViaTavern: true, apiKey: 'config-secret' };
    const body = { messages: [{ role: 'user', content: '完整转发提示词'.repeat(2000) }], max_tokens: 321,
      proxy_password: 'proxy-secret', custom_url: 'https://forward.test/v1?key=query-secret',
      custom_include_headers: 'Authorization: Bearer header-secret',
      custom_include_body: 'metadata:\n  api_key: nested-secret\n  purpose: diagnosis' };
    const raw = '{ "choices": [{"message":{"content":"完整转发回复 config-secret header-secret nested-secret query-secret"}}] }';
    const original = new Response(raw, { headers: { 'Content-Type': 'application/json' } });
    const text = vi.spyOn(original, 'text');
    const clone = vi.spyOn(original, 'clone');
    mockFetch.mockResolvedValueOnce(original);
    const response = await sendCustomApiRequest_ACU(config, body);
    expect(text).not.toHaveBeenCalled();
    expect(getAllLogs()).toHaveLength(1);
    expect((await response.json()).choices[0].message.content).toContain('完整转发回复');
    expect(text).toHaveBeenCalledTimes(1);
    expect(clone).not.toHaveBeenCalled();
    expect(mockFetch.mock.calls[0][0]).toBe('/api/backends/chat-completions/generate');
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual(body);
    const logs = getAllLogs();
    expect(logs).toHaveLength(2);
    expect(logs.every(entry => entry.tag === 'API酒馆转发')).toBe(true);
    expect(logs[0].message).toContain(body.messages[0].content);
    expect(logs[0].message).toContain('321');
    expect(logs[1].message).toContain('完整转发回复');
    expect(JSON.stringify(logs)).not.toMatch(/config-secret|proxy-secret|header-secret|nested-secret|query-secret/);
  });

  it('转发 SSE 保持流式读取，取消不由日志增加 reader 或取消动作', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    const { readFetchChatTurn_ACU } = await import('../../../src/service/ai/native-tool');
    const { clearLogs, getAllLogs } = await import('../../../src/shared/log-buffer');
    clearLogs();
    const raw = 'data: {"choices":[{"delta":{"content":"转发流式正文"}}]}\n\ndata: [DONE]\n\n';
    const original = new Response(raw, { headers: { 'Content-Type': 'text/event-stream' } });
    const getReader = vi.spyOn(original.body!, 'getReader');
    const cancel = vi.spyOn(original.body!, 'cancel');
    mockFetch.mockResolvedValueOnce(original);
    const response = await sendCustomApiRequest_ACU({ sendViaTavern: true }, { messages: [], stream: true });
    expect(getReader).not.toHaveBeenCalled();
    expect((await readFetchChatTurn_ACU(response, true)).turn.content).toBe('转发流式正文');
    expect(getReader).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
    expect(original.body!.locked).toBe(false);
    expect(getAllLogs().at(-1)!.message).toContain(raw);
  });
});

describe('酒馆转发 HTTP 错误正文', () => {
  beforeEach(async () => {
    const { setApiLogEnabled } = await import('../../../src/shared/log-buffer');
    setApiLogEnabled(true);
  });
  it.each(['direct', 'resolved', 'chatTurn'] as const)('%s 调用保留 HTTP 分类并单次记录完整错误正文', async mode => {
    const { clearLogs, getAllLogs } = await import('../../../src/shared/log-buffer');
    clearLogs();
    const raw = '上游完整错误正文'.repeat(2000);
    const response = new Response(raw, { status: 429 });
    const text = vi.spyOn(response, 'text');
    mockFetch.mockResolvedValueOnce(response);
    const messages = [{ role: 'user', content: '测试错误结果' }];
    const resolved = { apiMode: 'custom' as const, apiConfig: mockSettings.apiConfig, tavernProfile: '' };
    const operation = mode === 'direct' ? callCustomOpenAI_ACU_Direct(messages)
      : mode === 'resolved' ? callAIWithResolvedPreset_ACU(messages, resolved)
      : callAIChatTurn_ACU(messages, resolved);
    const error = await operation.catch(error => error);
    expect(error).toBeInstanceOf(AgentApiHttpError_ACU);
    expect(error.status).toBe(429);
    expect(isRetryableAiRequestError_ACU(error)).toBe(true);
    expect(text).toHaveBeenCalledTimes(1);
    const replies = getAllLogs().filter(entry => entry.tag === 'API酒馆转发' && entry.message.includes('回复 HTTP'));
    expect(replies).toHaveLength(1);
    expect(replies[0].message).toContain(raw);
  });
});

describe('活动 API 预设保存后的新请求', () => {
  it.each([
    ['default', true], ['default', false], ['matched', true], ['matched', false],
  ] as const)('活动来源=%s，酒馆转发=%s 时当前与明确预设请求均使用新模型', async (selection, sendViaTavern) => {
    const service = await import('../../../src/service/settings/api-preset-service');
    const persistence = await import('../../../src/service/settings/settings-service');
    const save = vi.spyOn(persistence, 'saveSettings_ACU').mockReturnValue({ saved: true, storageType: 'tavern' });
    try {
      const config = service.normalizeApiConfig_ACU({
        url: 'https://model-sync.test/v1', model: 'model-A', useMainApi: false, sendViaTavern,
      });
      mockSettings.apiMode = 'custom';
      mockSettings.tavernProfile = '';
      mockSettings.apiConfig = structuredClone(config);
      mockSettings.apiPresets = [{ name: 'alpha', apiMode: 'custom', apiConfig: structuredClone(config), tavernProfile: '' }];
      mockSettings.defaultApiPresetName = selection === 'default' ? 'alpha' : '';
      mockSettings.apiPresetBindingsByChat = {};
      expect(service.getActiveApiPresetName_ACU()).toBe('alpha');
      const frozen = structuredClone(getApiConfigByPreset_ACU(''));
      const edited = structuredClone(mockSettings.apiPresets[0]);
      edited.apiConfig.model = 'model-B';
      expect(service.saveApiPreset_ACU(edited, 'alpha').ok).toBe(true);
      expect(save).toHaveBeenCalledTimes(1);
      expect(frozen.apiConfig.model).toBe('model-A');
      mockFetch.mockImplementation(async () => new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        { headers: { 'Content-Type': 'application/json' } },
      ));
      mockHandleApiResponse.mockResolvedValue('ok');
      for (const presetName of ['', 'alpha']) {
        await expect(callApiWithPlotPreset_ACU([{ role: 'user', content: '检查模型同步' }], presetName)).resolves.toBe('ok');
        const [url, init] = mockFetch.mock.calls.at(-1)!;
        expect(url).toBe(sendViaTavern ? '/api/backends/chat-completions/generate' : 'https://model-sync.test/v1/chat/completions');
        expect(JSON.parse(init.body).model).toBe('model-B');
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      save.mockRestore();
      delete mockSettings.defaultApiPresetName;
      delete mockSettings.apiPresetBindingsByChat;
    }
  });
});

describe('思维强度双渠道与直连四协议映射', () => {
  it('酒馆转发：旧预设/自动（default）不携带 reasoning_effort，显式档位按设置发送', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    mockFetch.mockImplementation(async () => new Response(
      JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
      { headers: { 'Content-Type': 'application/json' } },
    ));

    const legacyConfig = { sendViaTavern: true, url: 'https://proxy.test/v1', model: 'gpt-5' };
    await sendCustomApiRequest_ACU(legacyConfig, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], legacyConfig));
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).not.toHaveProperty('reasoning_effort');

    const defaultConfig = { sendViaTavern: true, url: 'https://proxy.test/v1', model: 'gpt-5', reasoningEffort: 'default' };
    await sendCustomApiRequest_ACU(defaultConfig, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], defaultConfig));
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).not.toHaveProperty('reasoning_effort');

    const highConfig = { sendViaTavern: true, url: 'https://proxy.test/v1', model: 'gpt-5', reasoningEffort: 'xhigh' };
    await sendCustomApiRequest_ACU(highConfig, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], highConfig));
    expect(JSON.parse(mockFetch.mock.calls[2][1].body).reasoning_effort).toBe('xhigh');
  });

  it('buildProviderRequest_ACU 思维强度=default 时四协议均不注入推理强度字段', async () => {
    const { buildProviderRequest_ACU } = await import('../../../src/service/ai/custom-api-protocol');
    const base = {
      model: 'test-model',
      stream: false,
      max_tokens: 2048,
      temperature: 0.7,
      top_p: 0.95,
      reasoning_effort: 'default',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello' },
      ],
    };

    const compat = buildProviderRequest_ACU(base, 'openai_compat');
    expect(compat).not.toHaveProperty('reasoning_effort');

    const responses = buildProviderRequest_ACU(base, 'openai_responses');
    expect(responses).not.toHaveProperty('reasoning_effort');
    expect(responses).not.toHaveProperty('reasoning');

    const claude = buildProviderRequest_ACU(base, 'claude_messages');
    expect(claude).not.toHaveProperty('reasoning_effort');
    expect(claude).not.toHaveProperty('thinking');
    expect(claude).not.toHaveProperty('output_config');

    const gemini = buildProviderRequest_ACU(base, 'gemini_interactions');
    expect(gemini).not.toHaveProperty('reasoning_effort');
    expect(gemini.generation_config).not.toHaveProperty('thinking_level');
    expect(gemini.generation_config.max_output_tokens).toBe(2048);
  });

  it.each(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const)(
    'buildProviderRequest_ACU 四协议映射思维强度=%s 且非 openai_compat 不泄漏顶层 reasoning_effort',
    async (effort) => {
      const { buildProviderRequest_ACU } = await import('../../../src/service/ai/custom-api-protocol');
      const base = {
        model: 'test-model',
        stream: false,
        max_tokens: 2048,
        temperature: 0.7,
        top_p: 0.95,
        reasoning_effort: effort,
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'hello' },
        ],
      };

      const compat = buildProviderRequest_ACU(base, 'openai_compat');
      expect(compat.reasoning_effort).toBe(effort);

      const responses = buildProviderRequest_ACU(base, 'openai_responses');
      expect(responses).not.toHaveProperty('reasoning_effort');
      expect(responses.reasoning).toEqual({ effort });

      const claude = buildProviderRequest_ACU(base, 'claude_messages');
      expect(claude).not.toHaveProperty('reasoning_effort');
      expect(claude).not.toHaveProperty('thinking');
      const expectedClaudeEffort: Record<string, string | undefined> = {
        none: undefined,
        minimal: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'max',
      };
      if (expectedClaudeEffort[effort]) {
        expect(claude.output_config).toEqual({ effort: expectedClaudeEffort[effort] });
      } else {
        expect(claude).not.toHaveProperty('output_config');
      }

      const gemini = buildProviderRequest_ACU(base, 'gemini_interactions');
      expect(gemini).not.toHaveProperty('reasoning_effort');
      const expectedGeminiLevel: Record<string, string | undefined> = {
        none: undefined,
        minimal: 'minimal',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'high',
      };
      if (expectedGeminiLevel[effort]) {
        expect(gemini.generation_config.thinking_level).toBe(expectedGeminiLevel[effort]);
      } else {
        expect(gemini.generation_config).not.toHaveProperty('thinking_level');
      }
      expect(gemini.generation_config.max_output_tokens).toBe(2048);
    },
  );

  it('claude_messages 带 response_format 时安全合并 output_config.format 与 output_config.effort', async () => {
    const { buildProviderRequest_ACU } = await import('../../../src/service/ai/custom-api-protocol');
    const req = buildProviderRequest_ACU({
      model: 'claude-sonnet',
      stream: false,
      max_tokens: 1024,
      reasoning_effort: 'xhigh',
      response_format: { type: 'json_schema', json_schema: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } },
      messages: [{ role: 'user', content: 'hi' }],
    }, 'claude_messages');
    expect(req.output_config).toEqual({
      format: { type: 'json_schema', schema: { type: 'object', properties: { ok: { type: 'boolean' } } } },
      effort: 'max',
    });
    expect(req).not.toHaveProperty('thinking');
    expect(req).not.toHaveProperty('reasoning_effort');
  });

  it('直连模式支持 excludeBodyParams 剔除 reasoning_effort 与协议原生键，且保留其他协议字段', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    const formats = [
      ['openai_compat', { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }],
      ['openai_responses', { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }] }],
      ['claude_messages', { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }],
      ['gemini_interactions', { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }] }],
    ] as const;

    for (const [format, reply] of formats) {
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(reply), { headers: { 'Content-Type': 'application/json' } }));
      const config = {
        sendViaTavern: false,
        url: 'https://direct.test/v1',
        model: 'm',
        customApiFormat: format,
        reasoningEffort: 'high',
        excludeBodyParams: 'reasoning_effort',
      };
      const body = buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], config, {
        responseFormat: { type: 'json_schema', json_schema: { schema: { type: 'object' } } },
      });
      await sendCustomApiRequest_ACU(config, body);
      const sent = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
      expect(sent).not.toHaveProperty('reasoning_effort');
      if (format === 'openai_responses') expect(sent).not.toHaveProperty('reasoning');
      if (format === 'claude_messages') {
        expect(sent.output_config).toEqual({ format: { type: 'json_schema', schema: { type: 'object' } } });
      }
      if (format === 'gemini_interactions') {
        expect(sent.generation_config).not.toHaveProperty('thinking_level');
        expect(sent.generation_config.max_output_tokens).toBeDefined();
      }
    }

    // 排除协议原生键
    for (const [format, nativeKey, reply] of [
      ['openai_responses', 'reasoning', { status: 'completed', output: [] }],
      ['claude_messages', 'output_config', { stop_reason: 'end_turn', content: [] }],
      ['gemini_interactions', 'generation_config', { status: 'completed', steps: [] }],
    ] as const) {
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(reply), { headers: { 'Content-Type': 'application/json' } }));
      const config = {
        sendViaTavern: false,
        url: 'https://direct.test/v1',
        model: 'm',
        customApiFormat: format,
        reasoningEffort: 'high',
        excludeBodyParams: nativeKey,
      };
      await sendCustomApiRequest_ACU(config, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], config));
      const sent = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
      expect(sent).not.toHaveProperty(nativeKey);
      expect(sent).not.toHaveProperty('reasoning_effort');
    }
  });

  it('直连模式支持 bodyParams 覆盖 reasoning_effort 与协议原生字段，且不向非 openai_compat 泄漏顶层 reasoning_effort', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');

    // 1. openai_responses: bodyParams.reasoning_effort 覆盖预设，且顶层不泄漏
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [] }), { headers: { 'Content-Type': 'application/json' } }));
    const respCfg1 = {
      sendViaTavern: false,
      url: 'https://direct.test/v1',
      model: 'o3',
      customApiFormat: 'openai_responses',
      reasoningEffort: 'low',
      bodyParams: 'reasoning_effort: xhigh',
    };
    await sendCustomApiRequest_ACU(respCfg1, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], respCfg1));
    const sentResp1 = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
    expect(sentResp1.reasoning).toEqual({ effort: 'xhigh' });
    expect(sentResp1).not.toHaveProperty('reasoning_effort');

    // 2. openai_responses: bodyParams.reasoning 合并 summary 或覆盖 effort
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [] }), { headers: { 'Content-Type': 'application/json' } }));
    const respCfg2 = {
      sendViaTavern: false,
      url: 'https://direct.test/v1',
      model: 'o3',
      customApiFormat: 'openai_responses',
      reasoningEffort: 'high',
      bodyParams: 'reasoning:\n  summary: auto',
    };
    await sendCustomApiRequest_ACU(respCfg2, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], respCfg2));
    expect(JSON.parse(mockFetch.mock.calls.at(-1)![1].body).reasoning).toEqual({ effort: 'high', summary: 'auto' });

    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [] }), { headers: { 'Content-Type': 'application/json' } }));
    const respCfg3 = {
      sendViaTavern: false,
      url: 'https://direct.test/v1',
      model: 'o3',
      customApiFormat: 'openai_responses',
      reasoningEffort: 'low',
      bodyParams: 'reasoning:\n  effort: medium\n  summary: concise',
    };
    await sendCustomApiRequest_ACU(respCfg3, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], respCfg3));
    expect(JSON.parse(mockFetch.mock.calls.at(-1)![1].body).reasoning).toEqual({ effort: 'medium', summary: 'concise' });

    // 3. claude_messages: bodyParams.output_config 覆盖 effort 且保留 format
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ stop_reason: 'end_turn', content: [] }), { headers: { 'Content-Type': 'application/json' } }));
    const claudeCfg = {
      sendViaTavern: false,
      url: 'https://direct.test/v1',
      model: 'claude',
      customApiFormat: 'claude_messages',
      reasoningEffort: 'low',
      bodyParams: 'output_config:\n  effort: high',
    };
    await sendCustomApiRequest_ACU(claudeCfg, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], claudeCfg, {
      responseFormat: { type: 'json_schema', json_schema: { schema: { type: 'object' } } },
    }));
    const sentClaude = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
    expect(sentClaude.output_config).toEqual({ format: { type: 'json_schema', schema: { type: 'object' } }, effort: 'high' });
    expect(sentClaude).not.toHaveProperty('reasoning_effort');

    // 4. gemini_interactions: bodyParams.generation_config 覆盖 thinking_level 且保留 max_output_tokens
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', steps: [] }), { headers: { 'Content-Type': 'application/json' } }));
    const geminiCfg = {
      sendViaTavern: false,
      url: 'https://direct.test/v1',
      model: 'gemini',
      customApiFormat: 'gemini_interactions',
      reasoningEffort: 'low',
      bodyParams: 'generation_config:\n  thinking_level: medium\n  temperature: 0.4',
    };
    await sendCustomApiRequest_ACU(geminiCfg, buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], geminiCfg));
    const sentGemini = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
    expect(sentGemini.generation_config).toMatchObject({ thinking_level: 'medium', temperature: 0.4 });
    expect(sentGemini.generation_config.max_output_tokens).toBeDefined();
    expect(sentGemini).not.toHaveProperty('reasoning_effort');
  });

  it('sendCustomApiRequest_ACU 直连纯合成调用未传或为 default 时不注入，传入显式 config.reasoningEffort 时自动补入', async () => {
    const { sendCustomApiRequest_ACU } = await import('../../../src/service/ai/custom-api-transport');
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'Content-Type': 'application/json' } }));
    await sendCustomApiRequest_ACU(
      { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', customApiFormat: 'openai_compat' },
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
    );
    expect(JSON.parse(mockFetch.mock.calls.at(-1)![1].body)).not.toHaveProperty('reasoning_effort');

    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'Content-Type': 'application/json' } }));
    await sendCustomApiRequest_ACU(
      { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', customApiFormat: 'openai_compat', bodyParams: 'reasoning_effort: default' },
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
    );
    expect(JSON.parse(mockFetch.mock.calls.at(-1)![1].body)).not.toHaveProperty('reasoning_effort');

    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [] }), { headers: { 'Content-Type': 'application/json' } }));
    await sendCustomApiRequest_ACU(
      { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', customApiFormat: 'openai_responses', reasoningEffort: 'default' },
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
    );
    const sentDefault = JSON.parse(mockFetch.mock.calls.at(-1)![1].body);
    expect(sentDefault).not.toHaveProperty('reasoning');
    expect(sentDefault).not.toHaveProperty('reasoning_effort');

    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [] }), { headers: { 'Content-Type': 'application/json' } }));
    await sendCustomApiRequest_ACU(
      { sendViaTavern: false, url: 'https://direct.test/v1', model: 'm', customApiFormat: 'openai_responses', reasoningEffort: 'high' },
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
    );
    expect(JSON.parse(mockFetch.mock.calls.at(-1)![1].body).reasoning).toEqual({ effort: 'high' });
  });
});
