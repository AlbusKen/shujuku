import { describe, expect, it } from 'vitest';
import { buildCustomApiRequestBody_ACU } from '../../../src/service/ai/api-call';
import {
  absorbChatCompletionEvent_ACU,
  agentNativeTools_ACU,
  chatTurnFromJson_ACU,
  anchorNativeToolCalls_ACU,
  dropTerminalJsonPrefill_ACU,
  NATIVE_TOOL_THINK_PREFILL_ACU,
  withNativeToolThinkPrefill_ACU,
  isModelExchangeSequence_ACU,
  nativeToolCallsToProtocolJson_ACU,
  nativeToolExchange_ACU,
  projectNativeToolHistoryToText_ACU,
  chatBodyFromJson_ACU,
  readFetchChatTurn_ACU,
  withJsonTailPrefill_ACU,
} from '../../../src/service/ai/native-tool';

describe('native tool calls', () => {
  describe('JSON 历史投影', () => {
  it('最终请求不携带 tools、tool_calls 或 role=tool，保留正文、顺序和原历史', () => {
    const source = [
      { role: 'system', content: '静态协议' },
      ...nativeToolExchange_ACU('已决定调阅', [{ id: 'history-read', name: 'read', arguments: '{"reads":["anchor:message"]}' }], ['真实回执']),
    ];
    const before = JSON.stringify(source);
    const projected = projectNativeToolHistoryToText_ACU(source);
    expect(projected.map(message => message.role)).toEqual(['system', 'assistant', 'user']);
    expect(projected[1].content).toContain('已决定调阅');
    expect(projected[1].content).toContain('"action":"read"');
    expect(projected[2].content).toBe('真实回执');
    const messages = withJsonTailPrefill_ACU(projected);
    const body = buildCustomApiRequestBody_ACU(messages, { url: 'https://example.invalid', model: 'test' }, { tools: [] });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
    for (const message of body.messages) {
      expect(message.role).not.toBe('tool');
      expect(message).not.toHaveProperty('tool_calls');
      expect(message).not.toHaveProperty('tool_call_id');
    }
    expect(JSON.stringify(source)).toBe(before);
  });
});


  it('请求体只在显式传入时带上 tools', () => {
    const plain = buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], { url: 'https://api.example.com', model: 'gpt' });
    expect(plain).not.toHaveProperty('tools');
    expect(plain).not.toHaveProperty('tool_choice');
    const direct = buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], {
      url: 'https://api.example.com', model: 'gpt', sendViaTavern: false,
    });
    expect(direct.tool_choice).toBe('none');
    const disabled = buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], {
      url: 'https://api.example.com', model: 'gpt', sendViaTavern: true,
    }, { generationParameters: { tool_choice: 'none' } });
    expect(disabled.tool_choice).toBe('none');
    expect(buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], {
      url: 'https://api.example.com', model: 'gpt', sendViaTavern: true,
    })).not.toHaveProperty('tool_choice');
    const body = buildCustomApiRequestBody_ACU([{ role: 'user', content: 'hi' }], { url: 'https://api.example.com', model: 'gpt' }, {
      tools: agentNativeTools_ACU(['read', 'write_sql']),
    });
    expect(body.tool_choice).toBe('auto');
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(['read', 'write_sql']);
  });

  it('从 OpenAI 消息和流式分片收集 tool_calls', () => {
    const whole = chatTurnFromJson_ACU({
      choices: [{ message: { content: '', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"reads":["anchor:message"]}' } }] } }],
    });
    expect(whole.turn.toolCalls).toEqual([{ id: 'call-1', name: 'read', arguments: '{"reads":["anchor:message"]}' }]);
    const state = { content: '', calls: new Map(), usage: undefined };
    absorbChatCompletionEvent_ACU(state, { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-2', function: { name: 'search', arguments: '{"query":' } }] } }] });
    absorbChatCompletionEvent_ACU(state, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"山雨"}' } }] } }] });
    expect(chatTurnFromJson_ACU({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-2', function: { name: 'search', arguments: '{"query":"山雨"}' } }] } }] }).turn.toolCalls[0]?.name).toBe('search');
    expect(state.calls.get(0)?.arguments).toBe('{"query":"山雨"}');
  });

  it('工具回执使用 role=tool，未完成预填充不再留在请求末尾', () => {
    expect(nativeToolCallsToProtocolJson_ACU([{ id: 'call-1', name: 'read', arguments: '{"reads":["ledger:current"]}' }])).toContain('"action":"read"');
    const exchange = nativeToolExchange_ACU('', [{ id: 'call-1', name: 'read', arguments: '{"reads":["ledger:current"]}' }], ['{"status":"ok"}']);
    expect(exchange.map(message => message.role)).toEqual(['assistant', 'tool']);
    expect(exchange[1]?.tool_call_id).toBe('call-1');
    expect(dropTerminalJsonPrefill_ACU([
      { role: 'user', content: '任务' },
      { role: 'assistant', content: '<continue>\n{\n  "thought": "' },
    ]).map(message => message.role)).toEqual(['user']);
    const kept = dropTerminalJsonPrefill_ACU([
      { role: 'user', content: '任务' },
      { role: 'assistant', content: '{\n  "summary": "' },
      { role: 'assistant', content: '<think>先读世界书</think>', tool_calls: [{ id: 'call_function_1', type: 'function' as const, function: { name: 'read', arguments: '{"reads":["$WORLDBOOK:书:1"]}' } }] },
      { role: 'tool', tool_call_id: 'call_function_1', content: '已读' },
    ]);
    expect(kept.map(message => message.role)).toEqual(['user', 'assistant', 'tool']);
    expect(kept[1]?.tool_calls?.[0]?.id).toBe('call_function_1');
    const primed = withNativeToolThinkPrefill_ACU(kept);
    expect(primed.map(message => message.role)).toEqual(['user', 'assistant', 'tool']);
    expect(primed[1]?.tool_calls?.[0]?.id).toBe('call_function_1');
    expect(primed).toEqual(kept);
    expect(withNativeToolThinkPrefill_ACU([
      { role: 'user', content: '任务' },
      { role: 'assistant', content: '{\n  "summary": "' },
    ]).map(message => message.content)).toEqual(['任务', '{\n  "summary": "']);
    const anchored = anchorNativeToolCalls_ACU([
      { role: 'assistant', content: '明白。' },
      { role: 'assistant', content: '<think>先查</think>', tool_calls: [{ id: 'call_function_262nzwiknzi6_1', type: 'function' as const, function: { name: 'search', arguments: '{"query":"入府"}' } }] },
      { role: 'tool', tool_call_id: 'call_function_262nzwiknzi6_1', content: '没有命中' },
      { role: 'tool', tool_call_id: 'call_function_262nzwiknzi6_2', content: '已读' },
    ]);
    expect(anchored.map(message => message.role)).toEqual(['assistant', 'tool', 'tool']);
    expect(anchored[0]?.tool_calls?.map(call => call.id)).toEqual(['call_function_262nzwiknzi6_1', 'call_function_262nzwiknzi6_2']);
    expect(anchored[0]?.content).toContain('明白');
    expect(anchored[0]?.content).toContain('先查');
    expect(isModelExchangeSequence_ACU([
      { role: 'assistant' },
      { role: 'tool' },
      { role: 'tool' },
    ])).toBe(true);
    expect(isModelExchangeSequence_ACU([{ role: 'assistant' }, { role: 'user' }])).toBe(true);
    expect(isModelExchangeSequence_ACU([{ role: 'assistant' }, { role: 'assistant' }])).toBe(false);
  });
});

describe('readFetchChatTurn_ACU SSE 事件解析', () => {
  const event = (content: string, finish?: string) => JSON.stringify({ choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] });
  const streamOf = (chunks: Array<string | Uint8Array>) => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  const read = (raw: string | Array<string | Uint8Array>, requireComplete = false) =>
    readFetchChatTurn_ACU(streamOf(Array.isArray(raw) ? raw : [raw]), true, null, requireComplete);

  it.each([
    ['data 冒号后带空格', `data: ${event('hello', 'stop')}\n\ndata: [DONE]\n\n`],
    ['data 冒号后无空格', `data:${event('hello', 'stop')}\n\ndata:[DONE]\n\n`],
    ['CR 行结束符', `data: ${event('hello', 'stop')}\r\rdata: [DONE]\r\r`],
    ['CRLF 行结束符', `data: ${event('hello', 'stop')}\r\n\r\ndata: [DONE]\r\n\r\n`],
    ['同一事件 JSON 分布于多个 data 字段', 'data: {"choices":[{"delta":\ndata: {"content":"hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'],
    ['注释行与 event 字段', `: keep-alive\nevent: message\ndata: ${event('hello', 'stop')}\n\n`],
    ['末尾事件缺少空行', `data: ${event('hello', 'stop')}`],
  ])('%s：普通分支与完整终态分支均恢复正文', async (_name, raw) => {
    expect((await read(raw)).turn.content).toBe('hello');
    expect((await read(raw, true)).turn.content).toBe('hello');
  });

  it('按字节拆分网络 chunk（含多字节字符与跨块 CRLF）仍完整恢复', async () => {
    const bytes = new TextEncoder().encode(`data:${event('你好', 'stop')}\r\n\r\ndata: [DONE]\r\n\r\n`);
    const chunks = Array.from(bytes, byte => Uint8Array.of(byte));
    expect((await read(chunks)).turn.content).toBe('你好');
    expect((await read(Array.from(bytes, byte => Uint8Array.of(byte)), true)).turn.content).toBe('你好');
  });

  it('兼容未以空行分隔、逐行各自完整的 data JSON', async () => {
    const raw = `data: ${event('hel')}\ndata: ${event('lo', 'stop')}\ndata: [DONE]\n\n`;
    expect((await read(raw)).turn.content).toBe('hello');
    expect((await read(raw, true)).turn.content).toBe('hello');
  });

  it('无效 JSON：普通分支跳过，完整终态分支拒绝确认', async () => {
    const raw = `data: {broken\n\ndata: ${event('hello', 'stop')}\n\n`;
    expect((await read(raw)).turn.content).toBe('hello');
    await expect(read(raw, true)).rejects.toThrow('正文流包含无效 JSON');
  });

  it('缺少完整终态时完整终态分支仍拒绝确认', async () => {
    await expect(read(`data: ${event('hello')}\n\n`, true)).rejects.toThrow('完整终态前结束');
  });

  it('工具调用分片与 usage 仍按事件累积', async () => {
    const first = JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'search', arguments: '{"q":' } }] } }] });
    const second = JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] } }], usage: { total_tokens: 3 } });
    const parsed = await read(`data:${first}\r\n\r\ndata:${second}\r\n\r\ndata:[DONE]\r\n\r\n`);
    expect(parsed.turn.toolCalls).toEqual([{ id: 'call_1', name: 'search', arguments: '{"q":"x"}' }]);
    expect(parsed.usage).toEqual({ total_tokens: 3 });
  });

  it('streaming=true 且 requireComplete=false 收到 application/json（含 Anthropic 数组 content）时自动按 JSON 解包', async () => {
    const jsonResp = new Response(JSON.stringify({
      type: 'message',
      content: [
        { type: 'thinking', thinking: '思考过程' },
        { type: 'text', text: '{"items":[{"row_id":"1"}]}' },
      ],
      usage: { input_tokens: 10, output_tokens: 5 },
    }), { headers: { 'Content-Type': 'application/json' } });

    const parsed = await readFetchChatTurn_ACU(jsonResp, true, null, false);
    expect(parsed.turn.content).toBe('{"items":[{"row_id":"1"}]}');
    expect(parsed.usage).toEqual({ input_tokens: 10, output_tokens: 5 });
  });

  it('chatTurnFromJson_ACU 兼容 OpenAI 数组 content 与 Anthropic 非流式数组 content', () => {
    const openAiArr = chatTurnFromJson_ACU({
      choices: [{ message: { content: [{ type: 'text', text: '甲' }, { type: 'text', text: '乙' }] } }],
    });
    expect(openAiArr.turn.content).toBe('甲乙');

    const anthropicArr = chatTurnFromJson_ACU({
      content: [{ type: 'thinking', thinking: '草稿' }, { type: 'text', text: '正文' }],
    });
    expect(anthropicArr.turn.content).toBe('正文');
  });

  it('中间分片的空/未指定 finish_reason 与无害 ping/keep-alive 心跳不误报错', async () => {
    const raw = [
      ': OPENROUTER PROCESSING\n\n',
      'event: ping\ndata: ping\n\n',
      'data: keep-alive\n\n',
      `data: ${JSON.stringify({ choices: [{ delta: { content: '甲' }, finish_reason: '' }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '乙' }, finish_reason: 'null' }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '丙' }, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ].join('');
    expect((await read(raw, true)).turn.content).toBe('甲乙丙');
  });

  it('兼容 OpenAI Responses API、Anthropic、Gemini 与 Cohere 的流式正文及终态', async () => {
    const responsesRaw = [
      `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: '风雪' })}\n\n`,
      `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: '停了。' })}\n\n`,
      `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed' } })}\n\n`,
    ].join('');
    expect((await read(responsesRaw, true)).turn.content).toBe('风雪停了。');

    const anthropicRaw = [
      `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'm1', stop_reason: null } })}\n\n`,
      `event: ping\ndata: ${JSON.stringify({ type: 'ping' })}\n\n`,
      `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '哨塔亮灯。' } })}\n\n`,
      `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n`,
      'event: message_stop\ndata: {}\n\n',
    ].join('');
    expect((await read(anthropicRaw, true)).turn.content).toBe('哨塔亮灯。');

    const geminiRaw = [
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '思考', thought: true }, { text: '北门' }] }, finishReason: 'FINISH_REASON_UNSPECIFIED' }] })}\n\n`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '已封锁。' }] }, finishReason: 'STOP' }] })}\n\n`,
    ].join('');
    expect((await read(geminiRaw, true)).turn.content).toBe('北门已封锁。');

    const cohereRaw = [
      `data: ${JSON.stringify({ event_type: 'text-generation', text: '巡逻结束。' })}\n\n`,
      `data: ${JSON.stringify({ event_type: 'stream-end', is_finished: true, finish_reason: 'COMPLETE' })}\n\n`,
    ].join('');
    expect((await read(cohereRaw, true)).turn.content).toBe('巡逻结束。');
  });

  it('兼容缺失 Content-Type 的裸 JSON 响应（如酒馆 forwardFetchResponse 透传非流式降级包）', async () => {
    const rawJsonResp = new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: '降级非流式正文' }, finish_reason: 'stop' }] }),
      { status: 200, headers: {} },
    );
    const parsed = await readFetchChatTurn_ACU(rawJsonResp, true, null, true);
    expect(parsed.turn.content).toBe('降级非流式正文');
  });

  describe('零层非流式正文：工具调用不代替正文，也不阻断正文', () => {
    const toolOnly = '模型只返回了工具调用，没有正文，未确认正文。';
    const call = { index: 0, id: 'c1', function: { name: 'read', arguments: '{}' } };
    const use = { type: 'tool_use', id: 'c1', name: 'read', input: {} };
    const fn = { type: 'function_call', name: 'read', arguments: '{}' };
    const gemini = { functionCall: { name: 'read', args: {} } };

    it.each([
      ['OpenAI', (content: string) => ({ choices: [{ message: { content, tool_calls: [call] }, finish_reason: 'tool_calls' }] })],
      ['OpenAI 空占位', (content: string) => ({ choices: [{ message: { content, tool_calls: [{}] }, finish_reason: 'stop' }] })],
      ['Anthropic', (text: string) => ({ content: [use, { type: 'text', text }], stop_reason: 'tool_use' })],
      ['Anthropic 空占位', (text: string) => ({ content: [{ type: 'tool_use' }, { type: 'text', text }], stop_reason: 'end_turn' })],
      ['Responses', (text: string) => ({ status: 'completed', output: [fn, { type: 'message', content: [{ type: 'output_text', text }] }] })],
      ['Responses 空占位', (text: string) => ({ status: 'completed', output: [{ type: 'function_call' }, { type: 'message', content: [{ type: 'output_text', text }] }] })],
      ['Gemini', (text: string) => ({ candidates: [{ content: { parts: [gemini, { thought: true, text: '思考' }, { text }] }, finishReason: 'STOP' }] })],
      ['Gemini 空占位', (text: string) => ({ candidates: [{ content: { parts: [{ functionCall: {} }, { text }] }, finishReason: 'STOP' }] })],
    ] as const)('%s JSON：只确认非空正文', (_name, packet) => {
      expect(chatBodyFromJson_ACU(packet('正文'))).toBe('正文');
      expect(() => chatBodyFromJson_ACU(packet('  '))).toThrow(toolOnly);
    });

    it('JSON 数组：只有工具终态标记也要检查正文', () => {
      const end = { choices: [{ finish_reason: 'tool_calls' }] };
      expect(chatBodyFromJson_ACU([{ choices: [{ message: { content: '正文' } }] }, end])).toBe('正文');
      expect(() => chatBodyFromJson_ACU([end])).toThrow(toolOnly);
      expect(() => chatBodyFromJson_ACU({ stop_reason: 'tool_use' })).toThrow(toolOnly);
    });

    it('附带工具也不能放行异常终态', () => {
      const json = { choices: [{ message: { content: '半截', tool_calls: [call] }, finish_reason: 'length' }] };
      expect(() => chatBodyFromJson_ACU(json)).toThrow('finish_reason=length');
    });

    it('其他严格读取仍拒绝工具，普通工具读取仍保留调用', async () => {
      const json = { choices: [{ message: { content: '正文', tool_calls: [call] }, finish_reason: 'stop' }] };
      await expect(readFetchChatTurn_ACU(Response.json(json), false, null, true)).rejects.toThrow('未执行的工具调用');
      const { turn } = await readFetchChatTurn_ACU(Response.json(json), false);
      expect(turn.toolCalls).toEqual([{ id: 'c1', name: 'read', arguments: '{}' }]);
    });
  });

  it('严格错误边界：上游 error / event:error / response.failed / response.incomplete / 异常 finish_reason / 工具调用依然报错', async () => {
    await expect(read(`event: error\ndata: ${JSON.stringify({ error: { code: 'rate_limit', message: 'Too many requests' } })}\n\n`, true))
      .rejects.toThrow(/返回上游错误.*Too many requests/);

    await expect(read(`data: ${JSON.stringify({ type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'Upstream failed' } } })}\n\n`, true))
      .rejects.toThrow(/返回上游错误.*Upstream failed/);

    await expect(read(`data: ${JSON.stringify({ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } })}\n\n`, true))
      .rejects.toThrow(/finish_reason=max_output_tokens/);

    await expect(read(`data: ${JSON.stringify({ choices: [{ delta: { content: '半截' }, finish_reason: 'content_filter' }] })}\n\n`, true))
      .rejects.toThrow(/finish_reason=content_filter/);

    await expect(read(`data: ${JSON.stringify({ type: 'response.output_item.added', item: { type: 'function_call', name: 'read' } })}\n\n`, true))
      .rejects.toThrow('未执行的工具调用');
  });
});
