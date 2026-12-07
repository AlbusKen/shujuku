/**
 * tests/service/ai/prompt-builder/table-fill-retry-and-tools.test.ts
 * T15: table-fill-retry 纠错 role='user' 与 table-fill-tools 非 toolEnabled 防御性降级
 */
import { describe, it, expect } from 'vitest';
import { withTableFillRetryHistory_ACU } from '../../../../src/service/ai/prompt-builder/table-fill-retry';
import {
  adaptTableFillPromptSegmentsToToolMode_ACU,
  buildTableFillDefaultPromptSegments_ACU,
  resolveTableFillToolTurn_ACU,
} from '../../../../src/service/ai/prompt-builder/table-fill-tools';
import {
  DEFAULT_CHAR_CARD_PROMPT_ACU,
  DEFAULT_CHAR_CARD_PROMPT_SQL_ACU,
  TABLE_FILL_MAIN_PROMPT_HISTORY_ACU,
} from '../../../../src/shared/defaults-json.js';

describe('withTableFillRetryHistory_ACU', () => {
  it('纠错消息使用 role: user（防止 Claude 将 system 置顶），且保留末尾 assistant 预填充', () => {
    const base = [
      { role: 'system', content: '系统设定' },
      { role: 'user', content: '执行填表' },
      { role: 'assistant', content: '预填充' },
    ];
    const result = withTableFillRetryHistory_ACU(
      base,
      [{ response: '<tableEdit>broken', error: '缺少闭合标签' }],
      { sqlite: false, tools: false },
    );

    expect(result.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant']);
    expect(result[2]).toEqual({ role: 'assistant', content: '<tableEdit>broken' });
    expect(result[3].role).toBe('user');
    expect(result[3].content).toContain('【填表纠错】');
    expect(result[3].content).toContain('缺少闭合标签');
    expect(result[4]).toEqual({ role: 'assistant', content: '预填充' });
  });
});

describe('adaptTableFillPromptSegmentsToToolMode_ACU', () => {
  const history = TABLE_FILL_MAIN_PROMPT_HISTORY_ACU as unknown as {
    native: readonly string[];
    sql: readonly string[];
  };

  it('!toolEnabled 时微调过的工具版主段（含必须调用 table_edit/table_sql 工具 + 正文里不要再写任何）安全降级为正文 <tableEdit> 格式，且保留其他段落自定义改动', () => {
    const nativeToolSegments = (DEFAULT_CHAR_CARD_PROMPT_ACU as any[]).map(seg => ({ ...seg }));
    nativeToolSegments[0].content = '用户自定义系统开场白';
    const nativeMain = nativeToolSegments.find(seg => seg.mainSlot === 'A' || seg.isMain);
    nativeMain.content = `${nativeMain.content}\n额外用户微调备注`;

    const downgradedNative = adaptTableFillPromptSegmentsToToolMode_ACU(nativeToolSegments, false, false);
    expect(downgradedNative[0].content).toBe('用户自定义系统开场白');
    expect(downgradedNative.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(history.native[0]);

    const sqlToolSegments = (DEFAULT_CHAR_CARD_PROMPT_SQL_ACU as any[]).map(seg => ({ ...seg }));
    sqlToolSegments[0].content = '用户自定义SQL开场白';
    const sqlMain = sqlToolSegments.find(seg => seg.mainSlot === 'A' || seg.isMain);
    sqlMain.content = `${sqlMain.content}\n用户加了一句说明`;

    const downgradedSql = adaptTableFillPromptSegmentsToToolMode_ACU(sqlToolSegments, true, false);
    expect(downgradedSql[0].content).toBe('用户自定义SQL开场白');
    expect(downgradedSql.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(history.sql[0]);
  });

  it('!toolEnabled 时用户自定义的正文版主段保持原样不被覆盖', () => {
    const bodyDefaults = buildTableFillDefaultPromptSegments_ACU(false, false);
    const mainSeg = bodyDefaults.find(seg => seg.mainSlot === 'A' || seg.isMain);
    mainSeg.content = `${mainSeg.content}\n用户自己的正文规则`;

    const adapted = adaptTableFillPromptSegmentsToToolMode_ACU(bodyDefaults, false, false);
    expect(adapted.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toContain('用户自己的正文规则');
  });

  it('跨模式串联降级（degradeTableFillToolPromptOnce 路径）不会把 SQL 工具主段误降级为原生正文主段', () => {
    const sqlToolSegments = (DEFAULT_CHAR_CARD_PROMPT_SQL_ACU as any[]).map(seg => ({ ...seg }));
    const sqlChained = adaptTableFillPromptSegmentsToToolMode_ACU(
      adaptTableFillPromptSegmentsToToolMode_ACU(sqlToolSegments, false, false),
      true,
      false,
    );
    expect(sqlChained.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(history.sql[0]);

    // 微调过的 SQL 工具版主段同样保持 SQL 语义并安全降级为 SQL 正文默认
    const tweakedSqlTool = (DEFAULT_CHAR_CARD_PROMPT_SQL_ACU as any[]).map(seg => ({ ...seg }));
    const tweakedSqlMain = tweakedSqlTool.find(seg => seg.mainSlot === 'A' || seg.isMain);
    tweakedSqlMain.content = `${tweakedSqlMain.content}\n额外 SQL 提示`;
    const tweakedSqlChained = adaptTableFillPromptSegmentsToToolMode_ACU(
      adaptTableFillPromptSegmentsToToolMode_ACU(tweakedSqlTool, false, false),
      true,
      false,
    );
    expect(tweakedSqlChained.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(history.sql[0]);

    // 原生工具版主段串联降级后仍为原生正文默认
    const nativeToolSegments = (DEFAULT_CHAR_CARD_PROMPT_ACU as any[]).map(seg => ({ ...seg }));
    const nativeChained = adaptTableFillPromptSegmentsToToolMode_ACU(
      adaptTableFillPromptSegmentsToToolMode_ACU(nativeToolSegments, false, false),
      true,
      false,
    );
    expect(nativeChained.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(history.native[0]);
  });

  it('toolEnabled=true 时新版与历史正文主段均可升级回对应工具版默认', () => {
    for (const oldNativeBody of history.native) {
      const segs = (DEFAULT_CHAR_CARD_PROMPT_ACU as any[]).map(seg => (
        seg.mainSlot === 'A' || seg.isMain ? { ...seg, content: oldNativeBody } : { ...seg }
      ));
      const upgraded = adaptTableFillPromptSegmentsToToolMode_ACU(segs, false, true);
      expect(upgraded.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(
        (DEFAULT_CHAR_CARD_PROMPT_ACU as any[]).find(seg => seg.mainSlot === 'A' || seg.isMain).content,
      );
    }
    for (const oldSqlBody of history.sql) {
      const segs = (DEFAULT_CHAR_CARD_PROMPT_SQL_ACU as any[]).map(seg => (
        seg.mainSlot === 'A' || seg.isMain ? { ...seg, content: oldSqlBody } : { ...seg }
      ));
      const upgraded = adaptTableFillPromptSegmentsToToolMode_ACU(segs, true, true);
      expect(upgraded.find(seg => seg.mainSlot === 'A' || seg.isMain).content).toBe(
        (DEFAULT_CHAR_CARD_PROMPT_SQL_ACU as any[]).find(seg => seg.mainSlot === 'A' || seg.isMain).content,
      );
    }
  });

  it('resolveTableFillToolTurn_ACU 剔除带空白/属性的残留 <tableEdit> 块并合成工具结果', () => {
    const resolved = resolveTableFillToolTurn_ACU(
      {
        content: '分析正文\n< tableEdit lang="dsl" >insertRow(0, {"0":"旧"})</ tableEdit >',
        toolCalls: [{ id: 'c1', name: 'table_edit', arguments: JSON.stringify({ commands: 'insertRow(0, {"0":"新"})' }) }],
      },
      false,
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.viaTool).toBe(true);
      expect(resolved.text).toContain('分析正文');
      expect(resolved.text).toContain('<tableEdit>\ninsertRow(0, {"0":"新"})\n</tableEdit>');
      expect(resolved.text).not.toContain('旧');
    }
  });
});
