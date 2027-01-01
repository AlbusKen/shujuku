import { USER_PREFILL_CONTENT_ACU } from '../../shared/user-prefill.js';
import { createSseEventParser_ACU } from '../../shared/sse-event-parser';
import { throwIfAborted_ACU } from '../../shared/abort-signal';
/**
 * 续写与推演共用的原生函数调用。
 * 请求走 /api/backends/chat-completions/generate 时，工具定义放在 body.tools，
 * 回包里的 tool_calls / functionCall 原样收下，结果用 role=tool 回灌。
 */

export interface AiNativeToolCall_ACU {
  id: string;
  name: string;
  arguments: string;
}

export interface AiNativeToolDefinition_ACU {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AiChatTurn_ACU {
  content: string;
  toolCalls: AiNativeToolCall_ACU[];
}

export interface AiWireMessage_ACU {
  role: string;
  content: string;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

export interface StoredNativeToolCall_ACU {
  id: string;
  name: string;
  arguments: string;
}

const objectSchema_ACU = (properties: Record<string, unknown>, required: readonly string[]): Record<string, unknown> => ({
  type: 'object',
  properties,
  required: [...required],
  additionalProperties: false,
});

export type AgentNativeToolName_ACU = 'read' | 'search' | 'write_sql' | 'encyclopedia_search' | 'encyclopedia_read' | 'web_search' | 'web_read';

const notesSchema_ACU = { type: 'array', items: { type: 'string' }, description: '上一批页面里要留下的简短事实。继续调用工具时带上，网页正文不会进入历史。' };

export function agentNativeTools_ACU(names: readonly AgentNativeToolName_ACU[]): AiNativeToolDefinition_ACU[] {
  const catalog: Record<AgentNativeToolName_ACU, AiNativeToolDefinition_ACU> = {
    read: {
      type: 'function',
      function: {
        name: 'read',
        description: '按地址读取一条或一批资料的全文。何时使用：提示词里已经给出地址，或 search 命中行右侧有地址，需要正文、表格行、总纲、伏笔、世界书条目或推演账本字段时。预算与授权允许时，同一次回复把所有相互独立的读取地址放入 reads 数组并并发完成，不要分批等待；依赖 search 结果的精读留到下一轮。不要用它搜索未知内容。参数 reads 是非空字符串数组，一次可混用多种地址，例如 ["$STORY_RANGE:3-5","$STORY_ARC:VOL-01"] 或 ["ledger:current","field:seeds:seed-1:title"]。世界书命中全文通常已注入，不要对 $WORLDBOOK:... 反复 read；地址必须从当前提示词的目录或词汇表复制。',
        parameters: objectSchema_ACU({
          reads: { type: 'array', items: { type: 'string' }, minItems: 1 },
          requestedFence: {
            type: 'object',
            properties: {
              lower: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
              upper: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
            },
            minProperties: 1,
            additionalProperties: false,
            description: '可选读取上下围栏；未提供的边界由地址适配器或运行时上下文解析。',
          },
        }, ['reads']),
      },
    },
    search: {
      type: 'function',
      function: {
        name: 'search',
        description: '在资料里按关键词找位置。何时使用：知道要找什么，但还没有读取地址。预算与授权允许时，同一回复并发发出所有相互独立的 search / read，不要把独立查询拆成多批等待；只有依赖搜索结果的精读留待回执后。先 search 再按命中行里的地址 read。query 必填，用短关键词或人名，不要贴整段正文。scope 是范围数组，续写可用 story、tables、modules、outline、worldbook，推演可用 worldbook、encyclopedia、web；省略表示该角色允许的全部范围。可选 isRegex、maxResults（1 到 50）。范例：{"query":"晶屑","scope":["worldbook"],"maxResults":8}。',
        parameters: objectSchema_ACU({
          query: { type: 'string' },
          scope: { type: 'array', items: { type: 'string' } },
          maxResults: { type: 'integer', minimum: 1, maximum: 50 },
          isRegex: { type: 'boolean' },
        }, ['query']),
      },
    },
    write_sql: {
      type: 'function',
      function: {
        name: 'write_sql',
        description: '把资料写入你负责的表。何时使用：要新增、修改或删除一条已有资料，而且系统提示里给你的表允许写。没有变化不要调用。sql 是一条或多条用分号隔开的 INSERT、UPDATE 或 DELETE。尽可能把本次要写的全部语句放进同一次调用的同一个 sql 参数里一次完成，不要拆成几批分多次调用。字符串用单引号，正文里的单引号写成两个单引号；数组和对象写成单引号包裹的 JSON。新行是否须显式给 expected_revision=0 依具体角色的表契约：推演 dimensions/seeds/actors/rumors 必须给 0，续写新行可省略；已有数组行的 WHERE 带 id 与当前条目/模块修订号，单例模块只带当前账本修订号；已保存 partial 仅按 missingFields 补未存栏目，状态不确定先 read。具体表、必填列和范例以系统提示中你这个角色的 write_sql 说明为准。范例：INSERT INTO hooks (summary, status, importance, planted_index, planned_payoff) VALUES (\'守门人藏着晶屑\', \'planted\', \'mid\', 3, \'稍后交出\');',
        parameters: objectSchema_ACU({
          sql: { type: 'string' },
          evidenceRefs: { type: 'array', items: { type: 'string' } },
        }, ['sql']),
      },
    },
    encyclopedia_search: {
      type: 'function',
      function: {
        name: 'encyclopedia_search',
        description: '在百科里找候选词条。何时使用：要登记原作或公开设定，还不知道准确标题。query 用「角色名」或「作品名 角色名」，不要用整句剧情。sources 可省略，省略即全部启用来源；可填 moegirl、wikipedia_zh、wikipedia_en、baidu。萌娘按标题前缀匹配，百度按精确词条名匹配。范例：{"query":"守门人","sources":["moegirl","wikipedia_zh"]}。查到后再调用 encyclopedia_read。',
        parameters: objectSchema_ACU({
          query: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
          notes: notesSchema_ACU,
        }, ['query']),
      },
    },
    encyclopedia_read: {
      type: 'function',
      function: {
        name: 'encyclopedia_read',
        description: '精读一条百科词条。何时使用：encyclopedia_search 已经返回候选，需要正文才能写入 web_refs。source 和 title 必须从候选里原样复制，不要改写标题。范例：{"source":"moegirl","title":"守门人"}。返回的页面句柄才能作为 web_refs.page_ref。',
        parameters: objectSchema_ACU({
          source: { type: 'string' },
          title: { type: 'string' },
          notes: notesSchema_ACU,
        }, ['source', 'title']),
      },
    },
    web_search: {
      type: 'function',
      function: {
        name: 'web_search',
        description: '通用网页搜索。何时使用：百科没有这个实体，或只在专栏、设定站里出现。query 用短关键词加作品名。范例：{"query":"禁区 守门人 设定"}。先看标题和摘要，再对可信链接调用 web_read。论坛和自媒体只作旁证。',
        parameters: objectSchema_ACU({
          query: { type: 'string' },
          notes: notesSchema_ACU,
        }, ['query']),
      },
    },
    web_read: {
      type: 'function',
      function: {
        name: 'web_read',
        description: '抓取一个网页的正文。何时使用：web_search 给出了可信 url，需要页面内容才能写入资料。url 必须是结果里的完整地址，不要编造。范例：{"url":"https://example.com/setting"}。内网、酒馆自身和黑名单域名会被拒绝。返回的页面句柄才能作为 web_refs.page_ref。',
        parameters: objectSchema_ACU({
          url: { type: 'string' },
          notes: notesSchema_ACU,
        }, ['url']),
      },
    },
  };
  return names.map(name => catalog[name]);
}

export function normalizeAgentModelReply_ACU(raw: unknown): AiChatTurn_ACU {
  if (typeof raw === 'string' || raw == null) return { content: String(raw ?? ''), toolCalls: [] };
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const value = raw as { content?: unknown; toolCalls?: unknown };
    const toolCalls = Array.isArray(value.toolCalls) ? value.toolCalls.flatMap(normalizeStoredToolCall_ACU) : [];
    return { content: typeof value.content === 'string' ? value.content : '', toolCalls };
  }
  return { content: String(raw), toolCalls: [] };
}

export function normalizeStoredToolCall_ACU(raw: unknown): AiNativeToolCall_ACU[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const value = raw as { id?: unknown; name?: unknown; arguments?: unknown };
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!id || !name) return [];
  const args = typeof value.arguments === 'string' ? value.arguments : JSON.stringify(value.arguments ?? {});
  return [{ id, name, arguments: args }];
}

/** 原生调用的协议边界：不从 assistant.content 猜工具动作，参数先验证再交领域解析器。 */
export function nativeToolArguments_ACU(calls: readonly AiNativeToolCall_ACU[]): Array<{ call: AiNativeToolCall_ACU; payload: Record<string, unknown> }> {
  const ids = new Set<string>();
  return calls.map(call => {
    if (!call.id.trim() || !call.name.trim() || ids.has(call.id)) throw new Error('原生工具调用 ID 或函数名无效、或 ID 重复');
    ids.add(call.id);
    const args: unknown = JSON.parse(call.arguments);
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(`工具 ${call.name} 的参数必须是 JSON 对象`);
    const payload = args as Record<string, unknown>;
    if ('action' in payload) throw new Error(`工具 ${call.name} 的参数不得包含文本协议 action`);
    return { call, payload: { ...payload, action: call.name } };
  });
}

/** 文本协议里的 read/search/write_sql 也要落成工具记录；混有其它动作时返回空，交给原路径。 */
export function synthesizeProtocolToolCalls_ACU(calls: readonly {
  kind: string;
  reads?: readonly string[];
  requestedFence?: { lower?: string | number; upper?: string | number };
  query?: string;
  scope?: readonly string[];
  isRegex?: boolean;
  maxResults?: number;
  sql?: string;
  evidenceRefs?: readonly string[];
}[]): AiNativeToolCall_ACU[] {
  if (!calls.length || calls.some(call => call.kind !== 'read' && call.kind !== 'search' && call.kind !== 'write_sql')) return [];
  return calls.map((call, index) => ({
    id: `call_${index}_${call.kind}`,
    name: call.kind,
    arguments: JSON.stringify(call.kind === 'read'
      ? { reads: [...(call.reads ?? [])], ...(call.requestedFence !== undefined ? { requestedFence: call.requestedFence } : {}) }
      : call.kind === 'search'
        ? { query: call.query ?? '', ...(call.scope ? { scope: [...call.scope] } : {}), ...(call.maxResults !== undefined ? { maxResults: call.maxResults } : {}), ...(call.isRegex ? { isRegex: true } : {}) }
        : { sql: call.sql ?? '', ...(call.evidenceRefs?.length ? { evidenceRefs: [...call.evidenceRefs] } : {}) }),
  }));
}

export function nativeToolCallsToProtocolJson_ACU(calls: readonly AiNativeToolCall_ACU[]): string {
  return calls.map(call => JSON.stringify(protocolRecord_ACU(call))).join('\n');
}

function protocolRecord_ACU(call: AiNativeToolCall_ACU): Record<string, unknown> {
  const args = parseArguments_ACU(call.arguments);
  if (call.name === 'read') {
    const reads = Array.isArray(args.reads) ? args.reads : (typeof args.address === 'string' ? [args.address] : []);
    return { action: 'read', reads, ...(args.requestedFence !== undefined ? { requestedFence: args.requestedFence } : {}) };
  }
  if (call.name === 'search') {
    return {
      action: 'search',
      query: args.query,
      ...(args.scope !== undefined ? { scope: args.scope } : {}),
      ...(args.maxResults !== undefined ? { maxResults: args.maxResults } : {}),
      ...(args.isRegex !== undefined ? { isRegex: args.isRegex } : {}),
    };
  }
  if (call.name === 'write_sql') {
    return {
      action: 'write_sql',
      sql: args.sql,
      ...(args.evidenceRefs !== undefined ? { evidenceRefs: args.evidenceRefs } : {}),
    };
  }
  if (call.name === 'encyclopedia_search' || call.name === 'encyclopedia_read' || call.name === 'web_search' || call.name === 'web_read') {
    return { action: call.name, ...args };
  }
  throw new Error(`未知工具 ${call.name}`);
}

function parseArguments_ACU(raw: string): Record<string, unknown> {
  const parsed = JSON.parse(raw || '{}');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('工具参数必须是 JSON 对象');
  return parsed as Record<string, unknown>;
}

export function nativeToolExchange_ACU(content: string, calls: readonly AiNativeToolCall_ACU[], results: readonly string[]): AiWireMessage_ACU[] {
  return [
    {
      role: 'assistant',
      content,
      tool_calls: calls.map(call => ({
        id: call.id,
        type: 'function' as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    },
    ...calls.map((call, index) => ({
      role: 'tool',
      tool_call_id: call.id,
      content: results[index] ?? '工具未返回对应结果',
    })),
  ];
}

export function toOpenAiToolCalls_ACU(calls: readonly StoredNativeToolCall_ACU[]): NonNullable<AiWireMessage_ACU['tool_calls']> {
  return calls.map(call => ({ id: call.id, type: 'function' as const, function: { name: call.name, arguments: call.arguments } }));
}

function isJsonPrefillStub_ACU(content: string): boolean {
  const trimmed = content.trim();
  return trimmed === '{'
    || trimmed.includes('<continue>')
    || trimmed.endsWith('{\n  "thought": "')
    || trimmed.endsWith('{\n  "summary": "')
    || trimmed.endsWith('{\n  "verdict": "')
    || trimmed.endsWith('{\n  "instruction": "');
}

/**
 * 去掉未完成的 JSON 预填充。
 * 它不能只从请求末尾拿掉：一旦后面跟上带 tool_calls 的助手消息，
 * 酒馆会把连续的 assistant 并成前一条，tool_calls 被丢掉，
 * MiniMax 就会报 tool result's tool id not found。
 */
export function dropTerminalJsonPrefill_ACU<T extends { role: string; content: string }>(messages: readonly T[]): T[] {
  return messages.filter(message => !(message.role === 'assistant' && isJsonPrefillStub_ACU(message.content)));
}

/** 原生工具请求的尾部预填充：让模型先写思维链，闭合后再调用函数或输出 JSON。 */
export const NATIVE_TOOL_THINK_PREFILL_ACU = '<think>\n';

function isThinkPrefillStub_ACU(content: string): boolean {
  return content.trim() === '<think>';
}

type ToolAnchorMessage_ACU = {
  role: string;
  content: string;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
};

/**
 * 酒馆会把连续的 assistant 并成前一条，后一条的 tool_calls 被丢掉。
 * 先自己并成一条并保留全部编号，再给缺少编号的工具结果补上对应 tool_call，
 * 否则 MiniMax 会报 tool result's tool id not found。
 */
export function anchorNativeToolCalls_ACU<T extends ToolAnchorMessage_ACU>(messages: readonly T[]): T[] {
  const collapsed: T[] = [];
  for (const message of messages) {
    const previous = collapsed[collapsed.length - 1];
    if (previous?.role === 'assistant' && message.role === 'assistant') {
      const toolCalls = [...(previous.tool_calls ?? []), ...(message.tool_calls ?? [])];
      collapsed[collapsed.length - 1] = {
        ...previous,
        content: [previous.content, message.content].filter(part => part?.trim()).join('\n\n'),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      };
      continue;
    }
    collapsed.push({ ...message });
  }
  let assistant: T | undefined;
  for (const message of collapsed) {
    if (message.role === 'assistant') assistant = message;
    if (message.role !== 'tool' || !message.tool_call_id || !assistant) continue;
    if ((assistant.tool_calls ?? []).some(call => call.id === message.tool_call_id)) continue;
    assistant.tool_calls = [...(assistant.tool_calls ?? []), {
      id: message.tool_call_id,
      type: 'function',
      function: { name: 'read', arguments: '{}' },
    }];
  }
  return collapsed;
}

/** 工具模式保留消息原序、正文及身份；工具声明由请求 options 控制，不注入预填充。 */
export function withNativeToolThinkPrefill_ACU<T extends ToolAnchorMessage_ACU>(messages: readonly T[]): T[] {
  return messages.map(message => ({ ...message }));
}

/**
 * JSON 模式的历史投影：请求体不带 tools 时，消息里不能出现 tool_calls 与 role=tool。
 * 带调用的助手消息改写为文本 JSON 动作，工具回执改写为用户消息；正文与顺序保持不变。
 */
export function projectNativeToolHistoryToText_ACU<T extends ToolAnchorMessage_ACU>(messages: readonly T[]): T[] {
  return messages.map(message => {
    if (message.role === 'assistant' && message.tool_calls?.length) {
      const { tool_calls: calls, ...rest } = message;
      const actions = calls.map(call => {
        let args: Record<string, unknown>;
        try {
          args = parseArguments_ACU(call.function.arguments);
        } catch {
          args = { arguments: call.function.arguments };
        }
        return JSON.stringify({ ...args, action: call.function.name });
      });
      return { ...rest, content: [message.content, ...actions].filter(part => part?.trim()).join('\n') } as T;
    }
    if (message.role === 'tool' || message.tool_call_id !== undefined) {
      const { tool_call_id: _id, ...rest } = message;
      return { ...rest, role: message.role === 'tool' ? 'user' : message.role } as T;
    }
    return message;
  });
}

/** 无工具声明时仅投影历史工具事务；不删除、移动或追加用户配置的预填充。 */
export function withJsonTailPrefill_ACU<T extends ToolAnchorMessage_ACU>(messages: readonly T[]): T[] {
  return projectNativeToolHistoryToText_ACU(messages);
}

/**
 * assistant 之后必须有 user 或 tool 反馈。一个动作可以跟多条 tool 结果。
 * 纯 assistant/user 交替仍然合法。
 */
export function isModelExchangeSequence_ACU(messages: readonly { role: string }[]): boolean {
  if (!messages.length || messages[0]?.role !== 'assistant') return false;
  let feedback = 0;
  for (const message of messages) {
    if (message.role === 'assistant') {
      if (feedback === 0 && message !== messages[0]) return false;
      feedback = 0;
      continue;
    }
    if (message.role !== 'user' && message.role !== 'tool') return false;
    feedback += 1;
  }
  return feedback > 0;
}

interface ChatTurnAccumulator_ACU {
  content: string;
  calls: Map<number, AiNativeToolCall_ACU>;
  usage: unknown;
}

function accumulator_ACU(): ChatTurnAccumulator_ACU {
  return { content: '', calls: new Map(), usage: undefined };
}

function slot_ACU(state: ChatTurnAccumulator_ACU, index: number): AiNativeToolCall_ACU {
  const existing = state.calls.get(index);
  if (existing) return existing;
  const created = { id: '', name: '', arguments: '' };
  state.calls.set(index, created);
  return created;
}

function rememberUsage_ACU(state: ChatTurnAccumulator_ACU, json: Record<string, unknown>): void {
  if (json.usage && typeof json.usage === 'object') state.usage = json.usage;
  if (json.usageMetadata && typeof json.usageMetadata === 'object') state.usage = json.usageMetadata;
}

export function absorbChatCompletionEvent_ACU(state: ChatTurnAccumulator_ACU, json: unknown): void {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return;
  const record = json as Record<string, unknown>;
  rememberUsage_ACU(state, record);
  const choice = Array.isArray(record.choices) ? record.choices[0] as Record<string, unknown> | undefined : undefined;
  const delta = choice?.delta && typeof choice.delta === 'object' ? choice.delta as Record<string, unknown> : undefined;
  const message = choice?.message && typeof choice.message === 'object' ? choice.message as Record<string, unknown> : undefined;
  const packet = delta ?? message;
  if (packet && typeof packet.content === 'string') {
    state.content += packet.content;
  } else if (packet && Array.isArray(packet.content)) {
    for (const part of packet.content) {
      if (!part || typeof part !== 'object') continue;
      const item = part as Record<string, unknown>;
      if ((item.type === 'text' || item.type === undefined) && item.thought !== true && !item.thinking && typeof item.text === 'string') {
        state.content += item.text;
      }
    }
  } else if (choice && typeof choice.text === 'string') {
    state.content += choice.text;
  }
  const listed = packet?.tool_calls;
  if (Array.isArray(listed)) {
    listed.forEach((raw, fallback) => absorbOpenAiToolCall_ACU(state, raw, fallback));
  }
  if (record.type === 'content_block_delta' && record.delta && typeof record.delta === 'object') {
    const anthropic = record.delta as Record<string, unknown>;
    const index = typeof record.index === 'number' ? record.index : 0;
    if ((anthropic.type === 'text_delta' || (anthropic.type === undefined && typeof anthropic.text === 'string')) && typeof anthropic.text === 'string') {
      state.content += anthropic.text;
    }
    if (anthropic.type === 'input_json_delta' && typeof anthropic.partial_json === 'string') slot_ACU(state, index).arguments += anthropic.partial_json;
  } else if (!choice && record.delta && typeof record.delta === 'object') {
    const genericDelta = record.delta as Record<string, unknown>;
    if (typeof genericDelta.text === 'string' && genericDelta.type !== 'thinking_delta') {
      state.content += genericDelta.text;
    }
    const cohereContent = (genericDelta.message as Record<string, unknown> | undefined)?.content as Record<string, unknown> | undefined;
    if (typeof cohereContent?.text === 'string') {
      state.content += cohereContent.text;
    }
  }
  if (record.type === 'content_block_start' && record.content_block && typeof record.content_block === 'object') {
    const block = record.content_block as Record<string, unknown>;
    if (block.type === 'text' && typeof block.text === 'string' && block.text) {
      state.content += block.text;
    } else if (block.type === 'tool_use') {
      const index = typeof record.index === 'number' ? record.index : state.calls.size;
      const current = slot_ACU(state, index);
      if (typeof block.id === 'string') current.id = block.id;
      if (typeof block.name === 'string') current.name = block.name;
    }
  }
  if (record.event_type === 'text-generation' && typeof record.text === 'string') {
    state.content += record.text;
  }
  if (record.type === 'response.output_text.delta' && typeof record.delta === 'string') {
    state.content += record.delta;
  }
  const responseOutputs = Array.isArray(record.output)
    ? record.output
    : (!state.content && record.type === 'response.completed' && Array.isArray((record.response as Record<string, unknown> | undefined)?.output)
      ? (record.response as Record<string, unknown>).output as unknown[]
      : null);
  if (responseOutputs) {
    for (const item of responseOutputs) {
      if (!item || typeof item !== 'object') continue;
      const contentParts = (item as Record<string, unknown>).content;
      if (!Array.isArray(contentParts)) continue;
      for (const part of contentParts) {
        if (!part || typeof part !== 'object') continue;
        const textPart = part as Record<string, unknown>;
        if ((textPart.type === 'output_text' || textPart.type === 'text') && typeof textPart.text === 'string') {
          state.content += textPart.text;
        }
      }
    }
  }
  const candidates = Array.isArray(record.candidates) ? record.candidates[0] as Record<string, unknown> | undefined : undefined;
  const parts = candidates?.content && typeof candidates.content === 'object'
    ? (candidates.content as Record<string, unknown>).parts : undefined;
  if (Array.isArray(parts)) {
    for (const part of parts) absorbGeminiPart_ACU(state, part);
  }
}

function absorbOpenAiToolCall_ACU(state: ChatTurnAccumulator_ACU, raw: unknown, fallback: number): void {
  if (!raw || typeof raw !== 'object') return;
  const call = raw as Record<string, unknown>;
  const index = typeof call.index === 'number' ? call.index : fallback;
  const current = slot_ACU(state, index);
  if (typeof call.id === 'string' && call.id) current.id = call.id;
  const fn = call.function && typeof call.function === 'object' ? call.function as Record<string, unknown> : undefined;
  if (typeof fn?.name === 'string' && fn.name) current.name = current.name ? current.name : fn.name;
  if (typeof fn?.arguments === 'string') current.arguments += fn.arguments;
  else if (fn?.arguments && typeof fn.arguments === 'object') current.arguments = JSON.stringify(fn.arguments);
}

function absorbGeminiPart_ACU(state: ChatTurnAccumulator_ACU, raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const part = raw as Record<string, unknown>;
  if (typeof part.text === 'string' && part.thought !== true) state.content += part.text;
  const call = part.functionCall;
  if (!call || typeof call !== 'object') return;
  const fn = call as Record<string, unknown>;
  const name = typeof fn.name === 'string' ? fn.name.slice(fn.name.lastIndexOf(':') + 1) : '';
  const index = state.calls.size;
  const current = name ? slot_ACU(state, index) : (state.calls.get(state.calls.size - 1) ?? slot_ACU(state, index));
  if (name) current.name = name;
  if (typeof fn.id === 'string' && fn.id) current.id = fn.id;
  if (typeof fn.args === 'string') current.arguments += fn.args;
  else if (fn.args && typeof fn.args === 'object') current.arguments = JSON.stringify(fn.args);
}

function finishChatTurn_ACU(state: ChatTurnAccumulator_ACU): AiChatTurn_ACU {
  const toolCalls = [...state.calls.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, call], index) => ({
      id: call.id || `call_${index}`,
      name: call.name,
      arguments: call.arguments || '{}',
    }))
    .filter(call => call.name);
  return { content: state.content, toolCalls };
}

export function chatTurnFromJson_ACU(data: unknown): { turn: AiChatTurn_ACU; usage: unknown } {
  const state = accumulator_ACU();
  absorbChatCompletionEvent_ACU(state, data);
  if (typeof data === 'string') state.content = data;
  else if (data && typeof data === 'object' && !state.content) {
    const rawContent = (data as { content?: unknown }).content;
    if (typeof rawContent === 'string') {
      state.content = rawContent;
    } else if (Array.isArray(rawContent)) {
      state.content = rawContent
        .filter((part: any) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part: any) => part.text)
        .join('');
    }
  }
  return { turn: finishChatTurn_ACU(state), usage: state.usage };
}

const NORMAL_COMPLETE_FINISH_REASONS_ACU = new Set([
  'stop',
  'end_turn',
  'stop_sequence',
  'eos',
  'eos_token',
  'stop_token',
  'complete',
  'completed',
]);

const NON_TERMINAL_FINISH_REASONS_ACU = new Set([
  '',
  'null',
  'none',
  'finish_reason_unspecified',
  'stop_reason_unspecified',
  'unspecified',
  'in_progress',
]);

const HARMLESS_SSE_CONTROL_EVENTS_ACU = new Set([
  'ping',
  'heartbeat',
  'keepalive',
  'keep-alive',
]);

const TERMINAL_SSE_EVENTS_ACU = new Set([
  'message_stop',
  'done',
  'end',
  'stream_end',
  'stream-end',
]);

function isSseDoneToken_ACU(data: string): boolean {
  return data === '[DONE]' || data === 'DONE' || data === '[done]';
}

function isHarmlessSseControlPayload_ACU(data: string): boolean {
  return /^(?:ping|pong|keep-?alive|heartbeat|ok|\[openrouter processing\]|:.*)$/i.test(data);
}

/** 零层只确认宿主返回的可见正文，不执行工具，也不把参数当作正文。 */
export function chatBodyFromJson_ACU(json: unknown): string {
  const body = { sawToolCall: false };
  const { turn } = finalizeJsonChatResponse_ACU(json, true, body);
  const content = turn.content.trim();
  if (content) return content;
  if (body.sawToolCall) throw new Error('模型只返回了工具调用，没有正文，未确认正文。');
  throw new Error('酒馆主 API 未返回有效正文。');
}

function finalizeJsonChatResponse_ACU(
  json: unknown,
  requireComplete: boolean,
  body?: { sawToolCall: boolean },
): { turn: AiChatTurn_ACU; usage: unknown } {
  if (Array.isArray(json)) {
    const state = accumulator_ACU();
    let completed = false;
    for (const item of json) {
      if (requireComplete && isCompleteChatResponse_ACU(item, body)) completed = true;
      else if (!requireComplete && item && typeof item === 'object' && !Array.isArray(item) && (item as Record<string, any>).error) {
        const detail = describeCompleteResponseUpstreamError_ACU(item as Record<string, any>);
        throw new Error(`API请求失败: ${detail || '上游返回错误'}`);
      }
      absorbChatCompletionEvent_ACU(state, item);
    }
    if (requireComplete && !body && !completed) throw new Error('正文响应缺少完整终态，未确认正文。');
    return { turn: finishChatTurn_ACU(state), usage: state.usage };
  }
  if (requireComplete) {
    const complete = isCompleteChatResponse_ACU(json, body);
    const record = (json && typeof json === 'object' ? json : {}) as Record<string, any>;
    const parsed = Array.isArray(record.content)
      ? chatTurnFromJson_ACU({
        content: record.content.filter((part: any) => part?.type === 'text').map((part: any) => part.text).join(''),
        usage: record.usage,
      })
      : chatTurnFromJson_ACU(json);
    if (!body && !complete) throw new Error('正文响应缺少完整终态，未确认正文。');
    return parsed;
  }
  if (json && typeof json === 'object' && (json as Record<string, any>).error) {
    const detail = describeCompleteResponseUpstreamError_ACU(json as Record<string, any>);
    throw new Error(`API请求失败: ${detail || '上游返回错误'}`);
  }
  return chatTurnFromJson_ACU(json);
}

export async function readFetchChatTurn_ACU(
  response: { headers?: { get(name: string): string | null }; json: () => Promise<unknown>; body?: { getReader(): ReadableStreamDefaultReader<Uint8Array> } },
  streaming: boolean,
  signal?: AbortSignal | null,
  requireComplete = false,
  onTextPreview?: (body: string) => void,
): Promise<{ turn: AiChatTurn_ACU; usage: unknown }> {
  const contentType = (response.headers?.get('content-type') ?? '').toLowerCase();
  if ((!streaming || contentType.includes('application/json')) && !contentType.includes('text/event-stream')) {
    const json = await response.json();
    throwIfAborted_ACU(signal);
    return finalizeJsonChatResponse_ACU(json, requireComplete);
  }
  if (requireComplete && !response.body) throw new Error('正文流缺少响应体，未确认正文。');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const state = accumulator_ACU();
  let completed = false;
  let sawSseEvent = false;
  let rawFallbackText = '';
  let lastPreview = '';
  const preview = (): void => {
    if (!onTextPreview || signal?.aborted || state.content === lastPreview) return;
    lastPreview = state.content;
    try { onTextPreview(state.content); }
    catch { /* 展示回调不改变响应解析及完整终态校验。 */ }
  };
  const absorb = (json: unknown): void => {
    if (requireComplete && isCompleteChatResponse_ACU(json)) completed = true;
    absorbChatCompletionEvent_ACU(state, json);
  };
  const consumePayload = (payload: string): boolean => {
    const data = payload.trim();
    if (!data) return true;
    if (isSseDoneToken_ACU(data)) { completed = true; return true; }
    if (isHarmlessSseControlPayload_ACU(data)) return true;
    let json: unknown;
    try { json = JSON.parse(data); }
    catch { return false; }
    absorb(json);
    return true;
  };
  const parser = createSseEventParser_ACU(({ event, data, dataLines }) => {
    sawSseEvent = true;
    rawFallbackText = '';
    const eventType = event.trim().toLowerCase();
    const trimmed = data.trim();
    if (eventType === 'error') {
      let detail = '';
      if (trimmed) {
        try {
          const parsedErr = JSON.parse(trimmed);
          if (parsedErr && typeof parsedErr === 'object' && !Array.isArray(parsedErr)) {
            detail = describeCompleteResponseUpstreamError_ACU(parsedErr as Record<string, any>);
          }
        } catch { /* 非 JSON 错误事件保留文本摘要 */ }
        if (!detail) detail = trimmed.slice(0, 300);
      }
      if (requireComplete) {
        throw new Error(`正文响应返回上游错误${detail ? `（${detail}）` : ''}，未确认正文。`);
      }
      throw new Error(`API请求失败: ${detail || '上游返回错误'}`);
    }
    if (HARMLESS_SSE_CONTROL_EVENTS_ACU.has(eventType)) {
      if (!trimmed || isHarmlessSseControlPayload_ACU(trimmed)) return;
      if (consumePayload(data)) return;
      return;
    }
    if (TERMINAL_SSE_EVENTS_ACU.has(eventType)) {
      if (!trimmed || isSseDoneToken_ACU(trimmed)) {
        completed = true;
        return;
      }
      if (consumePayload(data)) {
        completed = true;
        return;
      }
      if (requireComplete) throw new Error('正文流包含无效 JSON，未确认正文。');
      return;
    }
    if (consumePayload(data)) return;
    // 兼容未用空行分隔、逐行各自是完整 JSON 的非标准流。
    const lines = dataLines.map(line => line.trim()).filter(Boolean);
    const parsed: unknown[] = [];
    let done = false;
    let sawHarmless = false;
    if (lines.length > 1) {
      for (const line of lines) {
        if (isSseDoneToken_ACU(line)) { done = true; continue; }
        if (isHarmlessSseControlPayload_ACU(line)) { sawHarmless = true; continue; }
        try { parsed.push(JSON.parse(line)); }
        catch { parsed.length = 0; done = false; sawHarmless = false; break; }
      }
    }
    if (!parsed.length && !done && !sawHarmless) {
      if (requireComplete) throw new Error('正文流包含无效 JSON，未确认正文。');
      return;
    }
    for (const json of parsed) absorb(json);
    if (done) completed = true;
  });
  try {
    while (true) {
      throwIfAborted_ACU(signal);
      const { done, value } = await reader.read();
      if (done) break;
      const chunkText = decoder.decode(value, { stream: true });
      if (!sawSseEvent) rawFallbackText += chunkText;
      parser.push(chunkText);
      preview();
    }
    const tailText = decoder.decode();
    if (!sawSseEvent) rawFallbackText += tailText;
    parser.push(tailText);
    parser.end();
    preview();
    // 兼容酒馆 forwardFetchResponse 剥离 Content-Type 后返回裸 JSON / JSON 数组 / NDJSON 的反代响应。
    if (!sawSseEvent) {
      const trimmedFallback = rawFallbackText.trim();
      if (trimmedFallback) {
        let fallbackJson: unknown;
        let parsedAsJson = false;
        try {
          fallbackJson = JSON.parse(trimmedFallback);
          parsedAsJson = true;
        } catch { /* 非单块 JSON，继续尝试 NDJSON */ }
        if (parsedAsJson) {
          throwIfAborted_ACU(signal);
          const result = finalizeJsonChatResponse_ACU(fallbackJson, requireComplete);
          if (onTextPreview && !signal?.aborted && result.turn.content && result.turn.content !== lastPreview) {
            lastPreview = result.turn.content;
            try { onTextPreview(result.turn.content); }
            catch { /* 展示回调不改变响应解析及完整终态校验。 */ }
          }
          return result;
        }
        const rawLines = trimmedFallback.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (rawLines.length > 1 && rawLines.every(line => isSseDoneToken_ACU(line) || line.startsWith('{'))) {
          const parsedLines: unknown[] = [];
          let linesDone = false;
          let allValid = true;
          for (const line of rawLines) {
            if (isSseDoneToken_ACU(line)) { linesDone = true; continue; }
            try { parsedLines.push(JSON.parse(line)); }
            catch { allValid = false; break; }
          }
          if (allValid && (parsedLines.length > 0 || linesDone)) {
            for (const item of parsedLines) absorb(item);
            if (linesDone) completed = true;
            preview();
          }
        } else if (requireComplete && (trimmedFallback.startsWith('{') || trimmedFallback.startsWith('['))) {
          throw new Error('正文流包含无效 JSON，未确认正文。');
        }
      }
    }
    if (requireComplete) {
      throwIfAborted_ACU(signal);
      if (!completed) throw new Error('正文流在完整终态前结束，未确认正文。');
    }
  } finally {
    reader.releaseLock();
  }
  return { turn: finishChatTurn_ACU(state), usage: state.usage };
}

function describeCompleteResponseUpstreamError_ACU(record: Record<string, any>): string {
  const raw = record.error ?? record.response?.error;
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 300);
  if (raw && typeof raw === 'object') {
    const meta: string[] = [];
    const type = raw.type ?? raw.status;
    if (typeof type === 'string' || typeof type === 'number') meta.push(`type=${type}`);
    if (typeof raw.code === 'string' || typeof raw.code === 'number') meta.push(`code=${raw.code}`);
    const msg = typeof raw.message === 'string' ? raw.message.trim() : '';
    const combined = `${meta.length ? `[${meta.join(', ')}] ` : ''}${msg}`.trim();
    if (combined) return combined.slice(0, 300);
  }
  if (record.type === 'error' || record.type === 'response.failed') {
    const fallback = typeof record.message === 'string' ? record.message.trim()
      : (typeof record.detail === 'string' ? record.detail.trim() : '');
    if (fallback) return fallback.slice(0, 300);
  }
  return '';
}

/** 非流式正文可附带工具调用，其他严格读取仍拒绝未执行的工具。 */
function isCompleteChatResponse_ACU(json: unknown, body?: { sawToolCall: boolean }): boolean {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
  const record = json as Record<string, any>;
  if (record.error || record.type === 'error' || record.type === 'response.failed' || record.response?.error) {
    const detail = describeCompleteResponseUpstreamError_ACU(record);
    throw new Error(`正文响应返回上游错误${detail ? `（${detail}）` : ''}，未确认正文。`);
  }
  if (record.type === 'response.incomplete') {
    const incompleteReason = record.response?.incomplete_details?.reason ?? 'incomplete';
    throw new Error(`正文响应未正常完成（finish_reason=${String(incompleteReason)}），未确认正文。`);
  }
  const responseStatus = typeof record.response?.status === 'string'
    ? record.response.status.trim().toLowerCase()
    : (typeof record.status === 'string' && Array.isArray(record.output) ? record.status.trim().toLowerCase() : '');
  if (responseStatus === 'failed' || responseStatus === 'cancelled') {
    const detail = describeCompleteResponseUpstreamError_ACU(record);
    throw new Error(`正文响应返回上游错误${detail ? `（${detail}）` : `（status=${responseStatus}）`}，未确认正文。`);
  }
  if (responseStatus === 'incomplete') {
    const incompleteReason = record.response?.incomplete_details?.reason ?? record.incomplete_details?.reason ?? 'incomplete';
    throw new Error(`正文响应未正常完成（finish_reason=${String(incompleteReason)}），未确认正文。`);
  }
  const choice = Array.isArray(record.choices) ? record.choices[0] : undefined;
  const candidate = Array.isArray(record.candidates) ? record.candidates[0] : undefined;
  const rawReason = choice?.finish_reason
    ?? record.stop_reason
    ?? record.delta?.stop_reason
    ?? candidate?.finishReason
    ?? record.finish_reason;
  const normalizedReason = typeof rawReason === 'string'
    ? rawReason.trim().toLowerCase()
    : (rawReason === undefined || rawReason === null ? '' : String(rawReason).trim().toLowerCase());
  const hasMeaningfulReason = rawReason !== undefined && rawReason !== null && !NON_TERMINAL_FINISH_REASONS_ACU.has(normalizedReason);
  const toolFinish = body !== undefined && (normalizedReason === 'tool_calls' || normalizedReason === 'tool_use');
  if (hasMeaningfulReason && !toolFinish && !NORMAL_COMPLETE_FINISH_REASONS_ACU.has(normalizedReason)) {
    throw new Error(`正文响应未正常完成（finish_reason=${String(rawReason)}），未确认正文。`);
  }
  if (toolFinish || choice?.message?.tool_calls?.length || choice?.delta?.tool_calls?.length
    || record.content_block?.type === 'tool_use' || record.content?.some?.((part: any) => part?.type === 'tool_use')
    || (record.type === 'response.output_item.added' && record.item?.type === 'function_call')
    || (body && record.type === 'response.output_item.done' && record.item?.type === 'function_call')
    || record.output?.some?.((item: any) => item?.type === 'function_call')
    || record.response?.output?.some?.((item: any) => item?.type === 'function_call')
    || candidate?.content?.parts?.some?.((part: any) => part?.functionCall)) {
    if (!body) throw new Error('正文响应包含未执行的工具调用，未确认正文。');
    body.sawToolCall = true;
  }
  return toolFinish
    || record.type === 'message_stop'
    || (record.type === 'response.completed' && (!responseStatus || responseStatus === 'completed'))
    || (Array.isArray(record.output) && responseStatus === 'completed')
    || record.event_type === 'stream-end'
    || record.is_finished === true
    || (hasMeaningfulReason && NORMAL_COMPLETE_FINISH_REASONS_ACU.has(normalizedReason));
}
