import { describe, expect, it } from 'vitest';
import { parseGradedMatches } from './review-reference.ts';
import { formatTag, parseFillTag, parseReviewTag, REVIEW_SECTION_LIMIT } from './review-tags.ts';
import { buildReviewDictionary, maintainReviewDictionary, REVIEW_MAINTENANCE_LIMIT, type ReviewRow } from './review-dictionary.ts';

const full = '实体:青铜钥匙(那把旧钥匙,铜钥匙)[物品][主],林婉(老板娘)[人物][次] | 锚点:地下室铁门,第七号仓库 | 剧情线:钥匙之谜#进,黑市交易#开 | 线词:钥匙之谜=铜锁,开锁,地下室,黑市交易=暗号 | 状态:林婉=重伤,青铜钥匙=遗失 | 母题:背叛,信任危机 | 重要度:high | 校:2';
const story = '老板娘拿那把旧钥匙（铜钥匙），试图打开第七号仓库的地下室铁门。';

describe('阶段 0：档位冲突只向下归一', () => {
  it('只读 match，忽略未闭合且重复的 recall，拒绝 match 重号或超过指定条数', () => {
    const row = 'AM0001 | 因果链 | diff_min=NA | unknown | 记不清时间 | 旧事 | 实';
    const codes = new Set(['AM0001', 'AM0002']);
    const parse = (text: string) => parseGradedMatches(`<match>${text}</match><recall>AM0001 | 1m\nAM0001 | 1m`, codes, 1);
    expect(parse(row).size).toBe(1);
    expect(() => parse(`${row}\n${row}`)).toThrow('重复编码');
    expect(() => parse(`${row}\n${row.replace('0001', '0002')}`)).toThrow('条数');
    expect(() => parse(row.slice(0, -4))).toThrow();
  });
  const line = (type: string, grade: string) => `<match>AM0001 | ${type} | diff_min=NA | unknown | 记不清时间 | 旧址 | ${grade}</match>`;
  it('具体关联标为补位时，按零收益的补位档统计，保留原始类型', () => {
    let conflict = 0;
    const m = parseGradedMatches(line('地点延续', '补位'), new Set(['AM0001']), 1,
      (ok, normalized) => { expect(ok).toBe(false); if (normalized) conflict++; });
    expect(m.get('AM0001')).toMatchObject({ grade: '补位', type: '补位召回', rawType: '地点延续' });
    expect(conflict).toBe(1);
  });
  it('补位召回不得抬高为实或弱', () => {
    for (const grade of ['实', '弱']) expect(() => parseGradedMatches(line('补位召回', grade), new Set(['AM0001']))).toThrow();
  });
});

describe('阶段 0：扩展格式及快速填表', () => {
  it('收紧审校：合并和改名都须同一行连续原文同时包含双方，维护上限为二十条', () => {
    const rows = [{ code: 'AM0001', tag: parseFillTag('实体:巨鳗,SCP-3000,克拉肯,甲') }];
    const reasons: string[] = [];
    const lines = ['合并 巨鳗 > SCP-3000 | 证据: SCP-3000（巨鳗）',
      '合并 克拉肯 > SCP-3000 | 证据: 克拉肯', '改名 甲 > 乙 | 证据: 甲乙',
      ...Array(REVIEW_MAINTENANCE_LIMIT - 2).fill('删除 不存在')];
    expect(maintainReviewDictionary(rows, lines.join('\n'), (_, reason) => reasons.push(reason),
      ['关于SCP-3000（巨鳗）的报告', '克拉肯', '甲', '乙'])).toEqual({ accepted: 1, rejected: REVIEW_MAINTENANCE_LIMIT });
    expect(reasons.slice(0, 2)).toEqual(['同一性证据不足', '同一性证据不足']);
    expect(reasons.at(-1)).toBe('超过维护上限');
  });

  it('按行号核验同行同框证据：有效合并接受，缺同框证据和错行引用拒绝，超过20条截断并计数', () => {
    const rows: ReviewRow[] = [
      { code: 'AM0015', tag: parseReviewTag('实体:SCP-3000[怪物],巨鳗[怪物] | 校:2', '关于SCP-3000（巨鳗）的收容报告') },
      { code: 'AM0046', tag: parseReviewTag('实体:克拉肯[怪物] | 校:2', '深渊克拉肯上浮撞击船体') },
    ];
    const bodies = new Map([
      ['AM0015', '在控制台读到帷幕组织关于SCP-3000（巨鳗）的收容报告'],
      ['AM0046', '此时深渊克拉肯上浮撞击船体'],
    ]);
    const rejections: { line: string; reason: string }[] = [];
    const lines = [
      '合并 巨鳗 > SCP-3000 | 证据:AM0046「SCP-3000（巨鳗）」',
      '合并 巨鳗 > SCP-3000 | 证据:AM0015「SCP-3000（巨鳗）」',
      '合并 克拉肯 > SCP-3000 | 证据:AM0046「深渊克拉肯」',
      '合并 克拉肯 > SCP-3000 | 证据:AM0015「SCP-3000（巨鳗）」',
      '改名 克拉肯 > 深海巨兽 | 证据:AM0046「深渊克拉肯」',
      ...Array(18).fill('删除 不存在'),
    ];
    const res = maintainReviewDictionary(rows, lines.join('\n'),
      (line, reason) => rejections.push({ line, reason }), bodies);
    expect(res).toEqual({ accepted: 1, rejected: lines.length - 1 });
    expect(rows[0].tag!.entities.map(e => e.canonical)).toEqual(['SCP-3000']);
    expect(rows[0].tag!.entities[0].aliases).toContain('巨鳗');
    expect(rows[1].tag!.entities.map(e => e.canonical)).toEqual(['克拉肯']);
    expect(rejections.slice(0, 4).map(r => r.reason)).toEqual(['同一性证据不足', '同一性证据不足', '同一性证据不足', '同一性证据不足']);
    expect(rejections.filter(r => r.reason === '超过维护上限')).toHaveLength(lines.length - REVIEW_MAINTENANCE_LIMIT);
  });

  it('在解析处按原因计数，超限按条数而非字段计', () => {
    const counts: Record<string, number> = {};
    const themes = Array.from({ length: REVIEW_SECTION_LIMIT + 2 }, (_, i) => `词${i}`);
    const tag = parseReviewTag(`实体:乙[人物]|锚点:甲,乙|剧情线:谜#坏|母题:${themes.join(',')}|校:2`, '甲', new Set(),
      (reason, n = 1) => { counts[reason] = (counts[reason] ?? 0) + n; });
    expect(tag?.anchors).toEqual(['甲']);
    expect(counts).toEqual({ 实体没有证据: 1, 锚点不是原文子串: 1, 剧情线状态非法: 1, 超过上限: 2 });
  });

  it('维护拒绝逐条可核对，不改变返回值和词典', () => {
    const rows = [{ code: 'AM0001', tag: parseFillTag('实体:甲,乙') }];
    const rejected: string[] = [];
    const result = maintainReviewDictionary(rows, '合并 甲 > 乙\n合并 乙 > 甲\n删除 甲',
      (line, reason) => rejected.push(`${line}:${reason}`));
    expect(result).toEqual({ accepted: 0, rejected: 3 });
    expect(rejected).toEqual(['删除 甲:重复源', '合并 甲 > 乙:合并成环', '合并 乙 > 甲:合并成环']);
    expect(formatTag(rows[0].tag!)).toBe('实体:甲,乙');
  });

  it('解析八段、括号内的多个别名和多条线词并可按原格式写回', () => {
    const tag = parseReviewTag(full, story)!;
    expect(tag.entities[0]).toEqual({ canonical: '青铜钥匙', category: '物品', aliases: ['那把旧钥匙', '铜钥匙'], role: 'focal' });
    expect(tag.entities[1].role).toBe('secondary');
    expect(tag.keywords.get('钥匙之谜')).toEqual(['铜锁', '开锁', '地下室']);
    expect(tag.keywords.get('黑市交易')).toEqual(['暗号']);
    expect(tag.states.get('林婉')).toBe('重伤');
    expect(tag.reviewed).toBe(true);
    expect(formatTag(tag)).toBe(full);
  });

  it('保留正文或词典中的规范名/别名；丢弃无证据实体、非原文锚点和非法状态', () => {
    const tag = parseReviewTag('实体:甲[人物],乙(甲乙)[人物],丙[人物],丁(旧丁)[人物],错[人物] | 锚点:原文,原 文 | 剧情线:谜#开,坏#结,旧#收,无状态 | 校:2',
      '甲乙原文', new Set(['丙', '旧丁']))!;
    expect(tag.entities.map(e => e.canonical)).toEqual(['甲', '乙', '丙', '丁']);
    expect(tag.anchors).toEqual(['原文']);
    expect([...tag.clues]).toEqual([['谜', '开'], ['旧', '收']]);
  });

  it.each(['校:2', '无效', '锚点:捏造 | 校:2', '剧情线:旧案#停 | 校:2', '实体:无名[人] | 校:2',
    '重要度:高', '重要度:高 | 校:1', '重要度:高;校:2', '重要度:高；校:2', '重要度:高\n校:2'])('整行失败不打校：%s', raw => {
    expect(parseReviewTag(raw, story)).toBeNull();
  });

  it('各段分别限量，单个线索的词也不可绕过上限', () => {
    const names = Array.from({ length: REVIEW_SECTION_LIMIT + 3 }, (_, i) => `词${i}`);
    const tag = parseReviewTag(`实体:${names.map(n => `${n}[人]`)} | 剧情线:${names.map(n => `${n}#开`)} | 锚点:${names} | 母题:${names} | 状态:${names.map(n => `${n}=在`)} | 线词:甲=${names} | 校:2`, names.join())!;
    for (const count of [tag.entities.length, tag.clues.size, tag.anchors.length, tag.themes.length,
      tag.states.size, tag.keywords.get('甲')!.length]) expect(count).toBe(REVIEW_SECTION_LIMIT);
  });

  it('历史线索和主题仍按产品伏笔及概念读，不按审校剧情线、母题读', () => {
    const tag = parseFillTag('线索:旧案 | 主题:信任 | 伏笔:失物 | 剧情线:新案#收 | 线词:新案=门锁')!;
    expect([...tag.clues]).toEqual([['新案', '收'], ['旧案', undefined], ['失物', undefined]]);
    expect(tag.concepts).toEqual(['信任']);
    expect(tag.themes).toEqual([]);
    expect(tag.keywords.get('新案')).toEqual(['门锁']);
    expect(parseFillTag(formatTag(tag))).toEqual(tag);
  });

  it('旧键不能冒充审校扩展字段', () => {
    expect(parseReviewTag('线索:旧案#开 | 线索词:旧案=钥匙 | 主题:信任 | 校:2', story)).toBeNull();
  });

  it('填表四段兼容产品解析器，空伏笔不是线索', () => {
    const tag = parseFillTag('实体:林婉(老板娘)[主] | 概念:旧案,黑市 | 重要度:高 | 伏笔:钥匙之谜')!;
    expect(tag.reviewed).toBe(false);
    expect(tag.entities[0].aliases).toEqual(['老板娘']);
    expect(tag.concepts).toEqual(['旧案', '黑市']);
    expect(tag.salience).toBe('high');
    expect([...tag.clues]).toEqual([['钥匙之谜', undefined]]);
    expect(parseFillTag('伏笔:无')).toBeNull();
    expect(parseFillTag(formatTag(tag))).toEqual(tag);
  });
});

function rows(): ReviewRow[] {
  return [
    { code: 'AM0012', tag: parseReviewTag('实体:青铜钥匙(那把旧钥匙)[物品] | 状态:青铜钥匙=持有 | 锚点:铜锁 | 剧情线:钥匙之谜#开 | 线词:钥匙之谜=铜锁,开锁 | 校:2', '铜锁旁是那把旧钥匙') },
    { code: 'AM0071', tag: parseReviewTag(full, story) },
    { code: 'AM0072', tag: parseFillTag('实体:林婉(老板娘),旧钥匙 | 概念:旧案 | 伏笔:钥匙之谜'), prediction: parseFillTag('实体:临时实体')! },
  ];
}

describe('全量审校视图', () => {
  it('去重、按表序取最后状态，待审填表和本地预测不污染已审统计', () => {
    const dictionary = buildReviewDictionary(rows());
    const text = dictionary.text.split('\n');
    expect(text).toContain('E 青铜钥匙 [物品] 别名:那把旧钥匙,铜钥匙 | 2行 AM0012~AM0071 | 状态:遗失');
    expect(text).toContain('L 钥匙之谜 #进 | 线词:铜锁,开锁,地下室 | 2行 AM0012~AM0071');
    expect(text.slice(-3)).toEqual(['待审条目', '填表 AM0072 实体:林婉(老板娘),旧钥匙 | 概念:旧案 | 伏笔:钥匙之谜', '预测 AM0072 实体:临时实体']);
    expect(dictionary.anchors.has('铜锁')).toBe(true);
    expect(dictionary.known.has('老板娘')).toBe(true);
    expect(dictionary.known.has('临时实体')).toBe(false);
  });

  it('词典不截断，无标签行也可单列预测', () => {
    const many: ReviewRow[] = Array.from({ length: 1000 }, (_, i) => ({ code: `AM${i}`, tag: parseReviewTag(`实体:人${i}[角色] | 校:2`, `人${i}`) }));
    many.push({ code: 'AM1000', tag: null, prediction: parseFillTag('伏笔:旧案')! });
    const text = buildReviewDictionary(many).text;
    expect(text.match(/^E /gm)).toHaveLength(1000);
    expect(text).toContain('待审条目\n预测 AM1000 伏笔:旧案');
  });
});

describe('批量词典维护', () => {
  it('合并实体：同一行去重，保留旧名、别名、主次和状态，未审行依旧未审', () => {
    const data = rows();
    expect(maintainReviewDictionary(data, '合并 林婉 > 青铜钥匙')).toEqual({ accepted: 1, rejected: 0 });
    const reviewed = data[1].tag!;
    expect(reviewed.entities).toHaveLength(1);
    expect(reviewed.entities[0].aliases).toContain('林婉');
    expect(reviewed.entities[0].aliases).toContain('老板娘');
    expect(reviewed.entities[0].role).toBe('focal');
    expect(reviewed.states.has('林婉')).toBe(false);
    expect(reviewed.states.get('青铜钥匙')).toBe('遗失');
    const pending = data[2].tag!;
    expect(pending.entities.some(e => e.canonical === '青铜钥匙')).toBe(true);
    expect(data.map(row => row.tag!.reviewed)).toEqual([true, true, false]);
    expect(parseFillTag(formatTag(pending))).toEqual(pending);
  });

  it('改名同步状态，旧名记入别名，不更改锚点、预测或审校标记', () => {
    const data = rows();
    maintainReviewDictionary(data, '改名 青铜钥匙 > 秘钥');
    for (const row of data.slice(0, 2)) {
      const tag = row.tag!;
      expect(tag.entities.find(e => e.canonical === '秘钥')!.aliases).toContain('青铜钥匙');
      expect(tag.states.has('秘钥')).toBe(true);
      expect(tag.states.has('青铜钥匙')).toBe(false);
      expect(formatTag(tag)).toContain('校:2');
    }
    expect(data[0].tag!.anchors).toEqual(['铜锁']);
    expect(formatTag(data[2].prediction!)).toBe('实体:临时实体');
  });

  it('删别名和改类跨行生效，重复指令不抢占首个有效操作', () => {
    const data = rows();
    expect(maintainReviewDictionary(data, '删别名 林婉: 不存在\n删别名 林婉: 老板娘\n删除 林婉\n改类 青铜钥匙 [道具]')).toEqual({ accepted: 2, rejected: 2 });
    for (const row of data.slice(1)) expect(row.tag!.entities.find(e => e.canonical === '林婉')?.aliases).toEqual([]);
    for (const row of data.slice(0, 2)) expect(row.tag!.entities[0].category).toBe('道具');
  });

  it('合并线索同时迁移线词、同一行保留后期状态，填表伏笔同步更新', () => {
    const data = rows();
    maintainReviewDictionary(data, '合并 钥匙之谜 > 黑市交易');
    const dictionary = buildReviewDictionary(data);
    expect(dictionary.clues.has('钥匙之谜')).toBe(false);
    expect(dictionary.clues.get('黑市交易')!.state).toBe('进');
    expect(dictionary.clues.get('黑市交易')!.terms.has('铜锁')).toBe(true);
    expect(data[2].tag!.clues.has('黑市交易')).toBe(true);
  });

  it('结线只在最后一行改收，允许未审行结线但不补校', () => {
    const data = rows();
    maintainReviewDictionary(data, '结线 钥匙之谜');
    expect(data.map(row => row.tag!.clues.get('钥匙之谜'))).toEqual(['开', '进', '收']);
    const last = formatTag(data[2].tag!);
    expect(last).not.toContain('校:');
    expect([...parseFillTag(last)!.clues]).toEqual([['钥匙之谜', '收']]);
  });

  it('改名和改类落回未审行，再解析不会产生带类别的规范名', () => {
    const data = rows();
    expect(maintainReviewDictionary(data, '改类 林婉 [商户]\n改名 钥匙之谜 > 旧案')).toEqual({ accepted: 2, rejected: 0 });
    const pending = parseFillTag(formatTag(data[2].tag!))!;
    expect(pending.reviewed).toBe(false);
    expect(pending.entities[0]).toMatchObject({ canonical: '林婉', category: '商户' });
    expect([...pending.clues.keys()]).toEqual(['旧案']);
    const clues = buildReviewDictionary(data).clues;
    expect(clues.get('旧案')!.terms.has('钥匙之谜')).toBe(true);
    expect(clues.has('钥匙之谜')).toBe(false);
  });

  it('同名的实体、线索不猜测指令目标，改名冲突不隐式合并', () => {
    const data = rows();
    data[0].tag!.clues.set('林婉', '开');
    const cmd = '删除 林婉\n改名 青铜钥匙 > 秘钥\n改名 旧钥匙 > 秘钥';
    expect(maintainReviewDictionary(data, cmd)).toEqual({ accepted: 1, rejected: 2 });
    expect(data[0].tag!.clues.has('林婉')).toBe(true);
    expect(data[2].tag!.entities[1].canonical).toBe('旧钥匙');
  });

  it('删除实体及其状态、线索及其线词，不删除其他条目', () => {
    const data = rows();
    maintainReviewDictionary(data, '删除 青铜钥匙\n删除 钥匙之谜');
    for (const row of data) expect(formatTag(row.tag!)).not.toMatch(/青铜钥匙|钥匙之谜/);
    expect(data[1].tag!.clues.has('黑市交易')).toBe(true);
  });

  it('整环、同名自环全部拒绝，不妨碍无关指令执行', () => {
    const data = rows();
    const result = maintainReviewDictionary(data, '合并 旧钥匙 > 青铜钥匙\n合并 青铜钥匙 > 林婉\n合并 林婉 > 旧钥匙\n合并 黑市交易 > 黑市交易\n结线 钥匙之谜');
    expect(result).toEqual({ accepted: 1, rejected: 4 });
    expect(data[2].tag!.clues.get('钥匙之谜')).toBe('收');
    expect(data[2].tag!.entities[1].canonical).toBe('旧钥匙');
  });

  it('链式合并不依赖指令输入顺序', () => {
    const data = rows();
    expect(maintainReviewDictionary(data, '合并 林婉 > 青铜钥匙\n合并 旧钥匙 > 林婉')).toEqual({ accepted: 2, rejected: 0 });
    expect(data[2].tag!.entities.map(e => e.canonical)).toEqual(['青铜钥匙']);
    expect(data[2].tag!.entities[0].aliases).toContain('旧钥匙');
  });

  it('不存在、异类合并、无效对象、未知指令都计入拒绝，行内容不变', () => {
    const data = rows();
    const commands = ['合并 甲 > 林婉', '合并 林婉 > 乙', '删除 丙', '合并 林婉 > 黑市交易', '结线 林婉', '改类 黑市交易 [地点]', '拆分 林婉', '改名 林婉 > 青铜钥匙'];
    expect(maintainReviewDictionary(data, commands.join('\n'))).toEqual({ accepted: 0, rejected: commands.length });
    expect(data).toEqual(rows());
  });
});
