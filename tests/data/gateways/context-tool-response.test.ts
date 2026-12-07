/**
 * tests/data/gateways/context-tool-response.test.ts
 * T15: readEmitFallbackText_ACU 保留拆字段 JSON 键名为 XML 标签壳
 */
import { describe, it, expect } from 'vitest';
import {
  readEmitFallbackText_ACU,
  rewriteContextToolJson_ACU,
} from '../../../src/data/gateways/context-tool-response';

describe('readEmitFallbackText_ACU — XML 标签壳保留', () => {
  it('顶层拆分为具名字段 JSON 字符串时按 <key>\\nvalue\\n</key> 拼装', () => {
    const raw = JSON.stringify({
      recall: 'now =\nAM0001 | 5m',
      supplement: '角色当前持有铁剑',
    });

    expect(readEmitFallbackText_ACU(raw)).toBe(
      '<recall>\nnow =\nAM0001 | 5m\n</recall>\n<supplement>\n角色当前持有铁剑\n</supplement>',
    );
  });

  it('直接传入对象参数时同样保留具名标签壳', () => {
    expect(readEmitFallbackText_ACU({
      match: 'AM0001 | 因果链',
      recall: 'AM0001 | 10m',
    })).toBe('<match>\nAM0001 | 因果链\n</match>\n<recall>\nAM0001 | 10m\n</recall>');
  });

  it('排除 content/text/reply/message 等通用包装键，避免无意义包裹', () => {
    expect(readEmitFallbackText_ACU({ reply: '直接回复内容' })).toBe('直接回复内容');
    expect(readEmitFallbackText_ACU(JSON.stringify({
      text: '通用正文',
      message: '通用附言',
      recall: 'AM0002',
    }))).toBe('通用正文\n通用附言\n<recall>\nAM0002\n</recall>');
  });

  it('值本身已含同名 XML 标签时不重复嵌套', () => {
    expect(readEmitFallbackText_ACU({
      recall: '<recall>\nAM0001\n</recall>',
    })).toBe('<recall>\nAM0001\n</recall>');
  });

  it('截断的顶层具名 JSON 字符串也能尽量保留键名标签壳', () => {
    const truncated = '{"recall":"AM0001","supplement":"截断了一半的内';
    expect(readEmitFallbackText_ACU(truncated)).toBe(
      '<recall>\nAM0001\n</recall>\n<supplement>\n截断了一半的内\n</supplement>',
    );
  });

  it('非对象 JSON 数组与普通非 JSON 文本保持原有退回语义', () => {
    expect(readEmitFallbackText_ACU('["第一段", "第二段"]')).toBe('第一段\n第二段');
    expect(readEmitFallbackText_ACU('纯文本非JSON回复')).toBe('纯文本非JSON回复');
  });

  it('经 rewriteContextToolJson_ACU 端到端改写 OpenAI emit 工具响应时保留具名标签壳', () => {
    const plan = {
      mode: 'emit' as const,
      emitToolName: 'emit_reply',
      contextToolPrefix: 'turn_',
      streamRequested: false,
    };
    const payload: any = {
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'emit_reply',
                  arguments: JSON.stringify({ recall: 'AM0001', supplement: '补充细节' }),
                },
              },
            ],
          },
        },
      ],
    };

    rewriteContextToolJson_ACU(payload, plan as any);
    expect(payload.choices[0].message.content).toBe(
      '<recall>\nAM0001\n</recall>\n<supplement>\n补充细节\n</supplement>',
    );
    expect(payload.choices[0].message.tool_calls).toBeUndefined();
    expect(payload.choices[0].finish_reason).toBe('stop');
  });
});
