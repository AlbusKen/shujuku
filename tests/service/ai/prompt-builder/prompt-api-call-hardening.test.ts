/**
 * tests/service/ai/prompt-builder/prompt-api-call-hardening.test.ts
 * T15: 占位符单遍回调替换、Anthropic/Gemini 非流式数组解包、长度截断诊断告警
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockSettings,
  mockLogWarn,
  mockLogError,
  mockGetPersonaDescription,
  mockGetCharDescription,
  mockGetPlotFromHistory,
  mockApplyExcludeRulesToText,
} = vi.hoisted(() => ({
  mockSettings: {
    tableApiPreset: '',
    charCardPrompt: [],
    tableContextExcludeTags: '',
    tableContextExcludeRules: [],
    streamingEnabled: false,
    promptTemplateSettings: { enabled: false },
  } as any,
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
  mockGetPersonaDescription: vi.fn(() => '用户设定'),
  mockGetCharDescription: vi.fn(() => '角色设定'),
  mockGetPlotFromHistory: vi.fn(() => '上轮规划内容'),
  mockApplyExcludeRulesToText: vi.fn((text: string) => text),
}));

vi.mock('../../../../src/service/runtime/state-manager', () => ({
  currentAbortController_ACU: null,
  trackAbortController_ACU: vi.fn(),
  untrackAbortController_ACU: vi.fn(),
  _set_currentAbortController_ACU: vi.fn(),
  currentJsonTableData_ACU: {},
  settings_ACU: mockSettings,
}));

vi.mock('../../../../src/data/gateways/host-state-gateway', () => ({
  getPersonaDescription_ACU: mockGetPersonaDescription,
  getCharDescription_ACU: mockGetCharDescription,
}));

vi.mock('../../../../src/shared/utils', () => ({
  logDebug_ACU: vi.fn(),
  logWarn_ACU: mockLogWarn,
  logError_ACU: mockLogError,
  normalizeExcludeRules_ACU: (rules: any) => (Array.isArray(rules) ? rules : []),
}));

vi.mock('../../../../src/service/runtime/helpers-remaining', () => ({
  applyExcludeRulesToText_ACU: mockApplyExcludeRulesToText,
  getLatestAIMessageContent_ACU: vi.fn(() => ''),
  getPlotFromHistory_ACU: mockGetPlotFromHistory,
  parseIfBlocksInContent_ACU: vi.fn((text: string) => text),
  parseRandomTags_ACU: vi.fn((text: string) => text),
  replaceRandomVariables_ACU: vi.fn((text: string) => text),
}));

vi.mock('../../../../src/service/runtime/template-vars/sql-query-var', () => ({
  withSqlTemplateReadContext_ACU: <T>(_context: unknown, run: () => T): T => run(),
  replaceDbSqlVariables: vi.fn((text: string) => text),
}));

import {
  renderTableFillMessages_ACU,
  handleApiResponse_ACU,
} from '../../../../src/service/ai/prompt-builder/prompt-api-call';

function createSseResponse(frames: string[]) {
  const encoder = new TextEncoder();
  const chunks = frames.map(frame => encoder.encode(frame));
  let idx = 0;
  return {
    body: {
      getReader: () => ({
        read: vi.fn(async () => (idx < chunks.length ? { done: false, value: chunks[idx++] } : { done: true, value: undefined })),
        releaseLock: vi.fn(),
      }),
    },
  };
}

describe('prompt-api-call T15 hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings.streamingEnabled = false;
    mockSettings.promptTemplateSettings = { enabled: false };
    mockGetPlotFromHistory.mockReturnValue('绝密上轮剧情');
  });

  describe('单遍回调占位符替换（防二次展开与特殊替换符污染）', () => {
    it('$1 正文中的 $4/$6/$800/$&/$\'/$\` 绝不被二次展开或解释', async () => {
      const controller = new AbortController();
      const dynamicContent = {
        tableDataText: '表格包含 $1 与 $& 字符',
        messagesText: '主角花 $800 买了古籍，笔记写着 $4、$6、$9、$U、$C，还带 $& $\' $` 符号',
        worldbookContent: '世界书机密内容',
        worldbookDatabaseExcludedContent: '排除内部世界书',
        manualExtraHint: '手动额外提示',
      };

      const messages = await renderTableFillMessages_ACU(dynamicContent, false, {
        sourcePromptSegments: [
          { role: 'USER', content: '预算$800 | 表格:$0 | 正文:$1 | 世界书:$4 | 剧情:$6 | 额外:$8 | 排除:$9 | 用户:$U | 角色:$C' },
        ],
        sqliteMode: false,
        tableFillToolOptIn: false,
        abortSignal: controller.signal,
      });

      expect(messages).toHaveLength(1);
      const rendered = messages[0].content;
      expect(rendered).toContain('预算$800');
      expect(rendered).toContain('表格:表格包含 $1 与 $& 字符');
      expect(rendered).toContain('正文:主角花 $800 买了古籍，笔记写着 $4、$6、$9、$U、$C，还带 $& $\' $` 符号');
      expect(rendered).toContain('世界书:世界书机密内容');
      expect(rendered).toContain('剧情:绝密上轮剧情');
      expect(rendered).toContain('额外:手动额外提示');
      expect(rendered).toContain('排除:排除内部世界书');
      expect(rendered).toContain('用户:用户设定');
      expect(rendered).toContain('角色:角色设定');
      // 确认 $1 正文里的 $4/$6 未被二次替换为世界书或剧情内容
      expect(rendered.match(/世界书机密内容/g)).toHaveLength(1);
      expect(rendered.match(/绝密上轮剧情/g)).toHaveLength(1);
    });
  });

  describe('Anthropic 与 Gemini 非流式响应解包', () => {
    it('Anthropic 非流式数组 content 拼接 text 块并跳过 thinking 块', async () => {
      const response = {
        json: vi.fn().mockResolvedValue({
          id: 'msg_123',
          type: 'message',
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: '<tableEdit>草稿</tableEdit>' },
            { type: 'text', text: '<tableEdit>\n' },
            { type: 'text', text: 'insertRow(0, {"0":"铁剑"})\n</tableEdit>' },
          ],
          stop_reason: 'end_turn',
        }),
      };

      const result = await handleApiResponse_ACU(response, null, undefined, false);
      expect(result).toBe('<tableEdit>\ninsertRow(0, {"0":"铁剑"})\n</tableEdit>');
      expect(mockLogWarn).not.toHaveBeenCalled();
    });

    it('Gemini 非流式 candidates[0].content.parts 拼接非 thought 文本', async () => {
      const response = {
        json: vi.fn().mockResolvedValue({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { text: '内部思考草稿', thought: true },
                  { text: '<tableEdit>deleteRow(0, 1)</tableEdit>' },
                ],
              },
              finishReason: 'STOP',
            },
          ],
        }),
      };

      const result = await handleApiResponse_ACU(response, null, undefined, false);
      expect(result).toBe('<tableEdit>deleteRow(0, 1)</tableEdit>');
      expect(mockLogWarn).not.toHaveBeenCalled();
    });
  });

  describe('长度截断诊断告警', () => {
    it.each([
      ['OpenAI finish_reason=length', { choices: [{ message: { content: '截断内容' }, finish_reason: 'length' }] }, 'length'],
      ['Anthropic stop_reason=max_tokens', { content: [{ type: 'text', text: '截断内容' }], stop_reason: 'max_tokens' }, 'max_tokens'],
      ['Gemini finishReason=MAX_TOKENS', { candidates: [{ content: { parts: [{ text: '截断内容' }] }, finishReason: 'MAX_TOKENS' }] }, 'MAX_TOKENS'],
    ])('非流式命中 %s 时返回已收文本并记录 logWarn 截断诊断', async (_label, payload, expectedReason) => {
      const response = { json: vi.fn().mockResolvedValue(payload) };

      const result = await handleApiResponse_ACU(response, null, undefined, false);
      expect(result).toBe('截断内容');
      expect(mockLogWarn).toHaveBeenCalledWith(expect.stringContaining(`reason=${expectedReason}`));
    });

    it.each([
      [
        'OpenAI SSE finish_reason=length',
        [
          'data: {"choices":[{"delta":{"content":"半截"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
          'data: [DONE]\n\n',
        ],
        'length',
      ],
      [
        'Anthropic SSE stop_reason=max_tokens',
        [
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"半截"}}\n\n',
          'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n',
        ],
        'max_tokens',
      ],
      [
        'Gemini SSE finishReason=MAX_TOKENS',
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"半截"}]},"finishReason":"MAX_TOKENS"}]}\n\n',
        ],
        'MAX_TOKENS',
      ],
    ])('流式命中 %s 时返回已收文本并记录 logWarn 截断诊断', async (_label, frames, expectedReason) => {
      const result = await handleApiResponse_ACU(createSseResponse(frames), null, undefined, true);
      expect(result).toBe('半截');
      expect(mockLogWarn).toHaveBeenCalledWith(expect.stringContaining(`reason=${expectedReason}`));
    });
  });
});
