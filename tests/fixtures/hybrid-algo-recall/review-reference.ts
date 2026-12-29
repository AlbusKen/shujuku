// 待 Master 确认：仅阶段 0 参照答案使用，不接入默认 benchmark 或产品提示词。
import { DEFAULT_TIME_RECALL_PLOT_PRESET_ACU } from '../../../src/shared/defaults-json.js';
import { HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU } from '../../../src/shared/models/hybrid-algo-mode-model.ts';

/** 仅取规则及故事信息段，避免合成题 benchmark 的排序、NONE 等额外输出约束。 */
export function buildGradedReferenceMessages(
  overview: string, story: string, input: string, topK = HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
) {
  const group = DEFAULT_TIME_RECALL_PLOT_PRESET_ACU.plotTasks[0].promptGroup;
  const rules = group.find(segment => segment.content.startsWith('<task_rules>'))!.content;
  const context = group.find(segment => segment.content.includes('<story_context>'))!.content;
  const format = 'AMxxxx | 类型 | diff_min=XXXX | group | display | 简短理由(≤15字)';
  if (!rules.includes(format)) throw new Error('时间召回模板的 match 格式已变更');
  const graded = rules.replaceAll('{zhaohui}', String(topK))
    .replace(format, `${format} | 档位`)
    .replace('</match>\n类型:', '</match>\n档位: 严格按照 STEP 3 的实际关联强度填写单个值：REAL LINK=实，WEAK LINK=弱，FALLBACK=补位。仅补位召回填写补位，不要根据类型名推断实或弱。\n类型:');
  const fields: Record<string, string> = {
    '$U': '', '$C': '', '$1': '', '$7': story, '$8': input,
    '$5': overview.trim().replace(/^<已发生的事件概览>([\s\S]*)<\/已发生的事件概览>$/, '$1').trim(),
  };
  return [
    { role: 'system' as const, content: graded },
    { role: 'user' as const, content: context.replace(/\$[UC1578]/g, key => fields[key]) },
  ];
}

export class ReferenceStop extends Error {}

export function parseGradedMatches(reply: string, validCodes: ReadonlySet<string>, topK = HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  observe?: (consistent: boolean, conflict: boolean) => void) {
  const block = /<match>([\s\S]*?)<\/match>/.exec(reply);
  if (!block) throw new Error('缺少完整 match');
  if (reply.split('<match>').length !== 2) throw Error('多个 match 段');
  const seen = new Set<string>();
  const selected = new Map<string, { type: string; rawType: string; grade: '实' | '弱' | '补位'; reason: string }>();
  let invalid = '';
  for (const line of block[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields = line.split('|').map(value => value.trim());
    const [code, type, , , , reason, grade] = fields;
    const validGrade = grade === '实' || grade === '弱' || grade === '补位';
    const consistent = validGrade && (type === '补位召回') === (grade === '补位');
    if (seen.has(code)) throw new ReferenceStop(`重复编码 ${code}`);
    if (/^AM\d+$/.test(code)) seen.add(code);
    if (fields.length !== 7 || fields.some(field => !field) || !validCodes.has(code) ||
        !/^(因果链|人物关系|共同经历|物品线索|矛盾挑战|情感主题|地点延续|补位召回)$/.test(type) ||
        !validGrade || (!consistent && type === '补位召回')) {
      observe?.(consistent, false);
      invalid ||= !validCodes.has(code) ? '编码非法' : fields.length !== 7 ? '字段数不符' : !validGrade ? '缺档位或非法档位'
        : !consistent ? '反向冲突' : '字段或类型无效';
      continue;
    }
    observe?.(consistent, !consistent);
    selected.set(code, { type: grade === '补位' ? '补位召回' : type, rawType: type, grade, reason });
  }
  if (invalid) throw new Error(invalid);
  if (selected.size !== Math.min(validCodes.size, topK)) throw new Error('match 条数不符');
  return selected;
}
