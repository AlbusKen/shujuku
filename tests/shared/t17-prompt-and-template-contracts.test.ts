/**
 * tests/shared/t17-prompt-and-template-contracts.test.ts
 * T17: 默认填表、默认 8 表模板、默认剧情召回、时间召回与交火关键词提示词契约校验
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHAR_CARD_PROMPT_ACU,
  DEFAULT_CHAR_CARD_PROMPT_SQL_ACU,
  DEFAULT_MERGE_SUMMARY_PROMPT_ACU,
  DEFAULT_PLOT_PROMPT_GROUP_ACU,
  DEFAULT_PLOT_SETTINGS_ACU,
  DEFAULT_TABLE_TEMPLATE_ACU,
  DEFAULT_TIME_RECALL_PLOT_PRESET_ACU,
  ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU,
  TABLE_FILL_MAIN_PROMPT_HISTORY_ACU,
} from '../../src/shared/defaults-json.js';
import {
  DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU,
  TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU,
  VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU,
  defaultVectorMemoryConfig_ACU,
} from '../../src/shared/defaults';
import { USER_PREFILL_CONTENT_ACU } from '../../src/shared/user-prefill.js';
import { CREATIVE_IDENTITY_CLAUSE_ACU } from '../../src/shared/creative-identity.js';
import { CONTENT_SAFETY_CLAUSE_ACU } from '../../src/shared/content-safety.js';
import { validateDDLTextAgainstHeaders_ACU } from '../../src/shared/ddl-utils';
import { buildTableFillDefaultPromptSegments_ACU } from '../../src/service/ai/prompt-builder/table-fill-tools';
import { appendRecallTagColumnToChronicleSheet_ACU } from '../../src/service/hybrid-algo-recall/hybrid-algo-mode-transition';

function parseDoubleEncodedTemplate(str: string): Record<string, any> {
  const first = JSON.parse(str);
  return typeof first === 'string' ? JSON.parse(first) : first;
}

describe('T17 默认填表提示词契约（Native / SQL / Tool / Merge）', () => {
  it('移除末尾伪 JSON USER_PREFILL_CONTENT_ACU 与冗余假助手段，保留全部占位符与 mainSlot', () => {
    for (const segments of [
      DEFAULT_CHAR_CARD_PROMPT_ACU,
      DEFAULT_CHAR_CARD_PROMPT_SQL_ACU,
      buildTableFillDefaultPromptSegments_ACU(false, false),
      buildTableFillDefaultPromptSegments_ACU(true, false),
    ]) {
      expect(segments.length).toBe(3);
      expect(segments.some((s: any) => s.content === USER_PREFILL_CONTENT_ACU)).toBe(false);
      expect(segments.some((s: any) => String(s.role).toLowerCase() === 'assistant')).toBe(false);
      expect(segments.find((s: any) => s.mainSlot === 'A' && s.isMain)).toBeDefined();
      expect(segments.find((s: any) => s.mainSlot === 'B' && s.isMain2)).toBeDefined();
      expect(segments[0].content).toContain(CREATIVE_IDENTITY_CLAUSE_ACU);
      expect(segments[0].content).toContain(CONTENT_SAFETY_CLAUSE_ACU);
      const joined = segments.map((s: any) => s.content).join('\n');
      for (const placeholder of ['$U', '$C', '$4', '$1', '$0', '$8']) {
        expect(joined).toContain(placeholder);
      }
    }
  });

  it('原生版正文主段去 <content> 壳、补齐空变更/防代码围栏守卫、删逗号无空格矛盾', () => {
    const nativeBody = TABLE_FILL_MAIN_PROMPT_HISTORY_ACU.native[0];
    expect(nativeBody).not.toContain('<content>');
    expect(nativeBody).not.toContain('</content>');
    expect(nativeBody).not.toContain('逗号后不加空格');
    expect(nativeBody).not.toContain('暗黑主从文风');
    expect(nativeBody).toContain('<thought>');
    expect(nativeBody).toContain('<tableEdit></tableEdit>');
    expect(nativeBody).toContain('禁止使用 Markdown 代码块');
    expect(nativeBody).toContain('禁止在 </tableEdit> 后追加任何解释');
    expect(nativeBody).toContain('首行行号为 0，不是 1');
    expect(nativeBody).toContain('空值统一写 ""');
  });

  it('SQL 版正文主段去 <content> 壳、补齐守卫，且不引用已被剥离的 DDL UNIQUE/CHECK 约束', () => {
    const sqlBody = TABLE_FILL_MAIN_PROMPT_HISTORY_ACU.sql[0];
    expect(sqlBody).not.toContain('<content>');
    expect(sqlBody).not.toContain('</content>');
    expect(sqlBody).not.toContain('DDL 中具有 UNIQUE 约束');
    expect(sqlBody).not.toContain('DDL 中具有业务含义的 CHECK 约束');
    expect(sqlBody).toContain('<tableEdit></tableEdit>');
    expect(sqlBody).toContain('禁止使用 Markdown 代码块');
    expect(sqlBody).toContain('WHERE row_id = N');
    expect(sqlBody).toContain('数值列（如年龄、数量）直接写纯数字');
  });

  it('合并纪要默认提示词修正为合法 5 列 0 基示例（不含越界列 "5"）', () => {
    expect(DEFAULT_MERGE_SUMMARY_PROMPT_ACU).not.toContain('"5":"编码索引"');
    expect(DEFAULT_MERGE_SUMMARY_PROMPT_ACU).toContain('"4":"AM0001"');
    expect(DEFAULT_MERGE_SUMMARY_PROMPT_ACU).toContain('列0: 时间跨度');
    expect(DEFAULT_MERGE_SUMMARY_PROMPT_ACU).toContain('列4: 编码索引');
  });
});

describe('T17 默认 8 表模板契约（方案 A）', () => {
  it('保留 8 表结构、稳定 uid、orderNo、合法 DDL 与规范 before_character_definition 位置', () => {
    const tpl = parseDoubleEncodedTemplate(DEFAULT_TABLE_TEMPLATE_ACU);
    const orig = parseDoubleEncodedTemplate(ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU);

    expect(tpl.mate.globalInjectionConfig.readableEntryPlacement.position).toBe('before_character_definition');
    expect(tpl.mate.globalInjectionConfig.wrapperPlacement.position).toBe('before_character_definition');

    const sheetKeys = Object.keys(tpl).filter((k) => k.startsWith('sheet_'));
    expect(sheetKeys).toHaveLength(8);
    expect(sheetKeys.map((k) => tpl[k].name)).toEqual([
      '全局数据表',
      '主角信息表',
      '重要角色表',
      '主角技能表',
      '背包物品表',
      '任务与事件表',
      '纪要表',
      '选项表',
    ]);

    for (const obj of [tpl, orig]) {
      for (const key of Object.keys(obj).filter((k) => k.startsWith('sheet_'))) {
        const sheet = obj[key];
        expect(validateDDLTextAgainstHeaders_ACU(sheet.sourceData.ddl, sheet.content[0])).toMatchObject({ valid: true });
        expect(sheet.exportConfig.fixedEntryPlacement.position).not.toBe('before_char');
        expect(sheet.exportConfig.fixedIndexPlacement.position).not.toBe('before_char');
      }
    }
  });

  it('落实方案 A 文案边界：随身财物 vs 背包分工、无设定留空、柔化选项四、消除局部矛盾与补齐原版时间跨度索引', () => {
    const tpl = parseDoubleEncodedTemplate(DEFAULT_TABLE_TEMPLATE_ACU);
    const orig = parseDoubleEncodedTemplate(ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU);
    const byName = (obj: Record<string, any>, name: string) =>
      Object.values(obj).find((s: any) => s?.name === name) as any;

    const globalSheet = byName(tpl, '全局数据表');
    expect(globalSheet.sourceData.note).toContain('紧连无空格');
    expect(globalSheet.sourceData.note).not.toContain('多单位用空格连');

    const protagonist = byName(tpl, '主角信息表');
    expect(protagonist.sourceData.note).toContain('背包物品表');
    expect(protagonist.sourceData.note).toContain('填纯数字，不带单位');
    expect(protagonist.sourceData.updateNode).not.toContain('疲劳，左膝擦伤');

    const chars = byName(tpl, '重要角色表');
    expect(chars.sourceData.note).toContain('≤300字');
    expect(chars.sourceData.note.match(/英文分号/g)).toHaveLength(1);

    const skills = byName(tpl, '主角技能表');
    expect(skills.sourceData.initNode).toContain('留空不插行');
    expect(skills.sourceData.updateNode).not.toContain('火球术');

    const inventory = byName(tpl, '背包物品表');
    expect(inventory.sourceData.note).toContain('主角信息表·随身财物');
    expect(inventory.sourceData.note).toContain('填纯数字，不带单位');
    expect(inventory.sourceData.initNode).toContain('留空不插行');

    const quests = byName(tpl, '任务与事件表');
    expect(quests.sourceData.initNode).toContain('留空不插行');
    expect(quests.sourceData.updateNode).not.toContain('拯救公主');

    const chronicle = byName(tpl, '纪要表');
    expect(chronicle.sourceData.note).toContain('单次批量处理多轮对话时整合为一条');
    expect(chronicle.sourceData.note).toContain('甲:台词 / 乙:台词');

    const origChronicle = byName(orig, '纪要表');
    expect(origChronicle.sourceData.note).toContain('概览');
    expect(origChronicle.exportConfig.extraIndexColumns).toContain('时间跨度');
    expect(origChronicle.exportConfig.extraIndexColumnModes['时间跨度']).toBe('both');

    const options = byName(tpl, '选项表');
    expect(options.sourceData.note).not.toMatch(/NSFW/i);
    expect(options.sourceData.note).toContain('亲密/情感推进或高张力特别行动');

    // hybrid_algo 加列兼容：对真实默认纪要表追加第 6 列召回标签并补齐 6 列 SQL 示例
    const hybridChronicle = appendRecallTagColumnToChronicleSheet_ACU(chronicle);
    expect(hybridChronicle.content[0]).toContain('召回标签');
    expect(hybridChronicle.sourceData.ddl).toContain('recall_tags TEXT -- 召回标签');
    expect(hybridChronicle.sourceData.insertNode).toContain('code_index, time_span, summary, chronicle_text, key_dialogue, recall_tags');
  });
});

describe('T17 默认召回提示词契约（剧情召回 / 时间召回 / 交火关键词）', () => {
  it('默认剧情召回移除伪 JSON prefill、统一 AM 编码+括号理由、对齐标签名并明确空闭合', () => {
    expect(DEFAULT_PLOT_PROMPT_GROUP_ACU.some((s: any) => s.content === USER_PREFILL_CONTENT_ACU)).toBe(false);
    expect(DEFAULT_PLOT_PROMPT_GROUP_ACU[0].content).toContain(CREATIVE_IDENTITY_CLAUSE_ACU);
    expect(DEFAULT_PLOT_PROMPT_GROUP_ACU[0].content).toContain(CONTENT_SAFETY_CLAUSE_ACU);
    const mainB = DEFAULT_PLOT_PROMPT_GROUP_ACU.find((s: any) => s.mainSlot === 'B')?.content || '';
    expect(mainB).toContain('<前文上下文>');
    expect(mainB).toContain('<用户本轮输入>');
    expect(mainB).toContain('AM0001(初次相遇立约)');
    expect(mainB).toContain('<recall></recall>');
    expect(mainB).toContain('<supplement></supplement>');
    expect(mainB).toContain('{zhaohui}');
    expect(mainB).not.toContain('# 记忆召回');
    expect(mainB).not.toContain('合计：X条');
    expect(DEFAULT_PLOT_SETTINGS_ACU.prompts[1].content).toBe(mainB);
  });

  it('内置时间召回预设升级至 v5.0：无伪 JSON prefill、无错标 SYSTEM 确认段、顶层 systemPrompt 对齐、明确空召回', () => {
    expect(DEFAULT_TIME_RECALL_PLOT_PRESET_ACU._acuBuiltinPresetVersion).toBe('v5.0');
    const taskGroup = DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.plotTasks[0].promptGroup;
    const rootGroup = DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.promptGroup;
    expect(taskGroup).toEqual(rootGroup);
    expect(taskGroup.some((s: any) => s.content === USER_PREFILL_CONTENT_ACU)).toBe(false);
    expect(taskGroup.some((s: any) => s.content.includes('收到~天之音'))).toBe(false);
    expect(taskGroup[0].content).toContain(CREATIVE_IDENTITY_CLAUSE_ACU);
    expect(taskGroup[0].content).toContain(CONTENT_SAFETY_CLAUSE_ACU);

    const rules = taskGroup.find((s: any) => s.mainSlot === 'B')?.content || '';
    expect(DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.systemPrompt).toBe(rules);
    expect(DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.prompts[1].content).toBe(rules);
    expect(rules).toContain('Skip empty groups entirely');
    expect(rules).not.toContain('Keep all group names even if empty');
    expect(rules).toContain('<recall></recall>');
    expect(rules).toContain('≤15字');
  });

  it('交火关键词提示词移除伪 JSON prefill 并强化闭合与防前缀/代码围栏守卫', () => {
    const group = defaultVectorMemoryConfig_ACU.keywordPromptGroup;
    expect(group).toHaveLength(2);
    expect(group.some((s: any) => s.content === USER_PREFILL_CONTENT_ACU)).toBe(false);
    expect(group[0].content).toContain(CREATIVE_IDENTITY_CLAUSE_ACU);
    expect(group[0].content).toContain(CONTENT_SAFETY_CLAUSE_ACU);
    expect(group[0].content).toContain('禁止使用「关键词:」「关键词：」前缀');
    expect(group[0].content).toContain('Markdown 代码块');
    expect(group[1].content).toContain('$RECENT_CONTEXT');
    expect(group[1].content).toContain('$USER_INPUT');
    expect(group[1].content).toContain('<keywords>...</keywords>');
  });

  it('版本号常量已递增至 T17 新版本', () => {
    expect(TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU).not.toBe('spv8.8.5-table-note-zero-based-columns');
    expect(DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU).toContain('t17');
    expect(VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU).toContain('t17');
  });
});
