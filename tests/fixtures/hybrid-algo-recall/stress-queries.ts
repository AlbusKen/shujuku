import type { HybridAlgoQueryTurn_ACU } from '../../../src/service/hybrid-algo-recall/types';
import {
  BENCHMARK_QUERY_CASES_ACU,
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
  type BenchmarkQueryCase_ACU,
  type BenchmarkQueryCategory_ACU,
} from './benchmark-datasets';

export type StressQueryCategory_ACU =
  | 'abstract_metaphor'
  | 'implicit_causality'
  | 'emotional_subtext'
  | 'irony_sarcasm'
  | 'multi_clue_reasoning'
  | 'long_span_comparison';

export type ComparisonQueryCategory_ACU =
  | BenchmarkQueryCategory_ACU
  | StressQueryCategory_ACU;

export type ComparisonQueryDifficulty_ACU = 'standard' | 'hard';
export type ComparisonQuerySuite_ACU = 'standard' | 'stress';

export interface StressQueryCase_ACU {
  id: string;
  suite: 'stress';
  dataset: 'wasteland' | 'fantasy';
  category: StressQueryCategory_ACU;
  difficulty: 'hard';
  description: string;
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  /** 期望命中的纪要编码索引集合（如 AM0056 / FM0016） */
  expectedCodes: string[];
  /** 与 expectedCodes 严格一一对应的 rowId 集合（便于纯算法与旧稀疏检索同口径比对） */
  expectedRowIds: string[];
  /** 难度成因说明：阐明为何纯词法/共现难以直达而高阶语义推理可命中 */
  rationale: string;
  isChitchat?: false;
}

export interface ComparisonQueryCase_ACU {
  id: string;
  suite: ComparisonQuerySuite_ACU;
  dataset: 'wasteland' | 'fantasy';
  category: ComparisonQueryCategory_ACU;
  difficulty: ComparisonQueryDifficulty_ACU;
  description: string;
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  expectedCodes: string[];
  expectedRowIds: string[];
  rationale?: string;
  isChitchat?: boolean;
}

/**
 * 16 条高难度加压评测查询（8 条废土生存 + 8 条奇幻悬疑）：
 * 刻意规避直白实名、标准别名与高辨识度原句双字词，专门压测纯算法与真实 LLM 在
 * 极端抽象隐喻、跨事件隐式因果推理、无实体情绪暗指、反讽/反话、多线索联合追问、长跨度时间对比上的真实能力天花板差距。
 */
export const STRESS_QUERY_CASES_ACU: readonly StressQueryCase_ACU[] = [
  // =========================================================================
  // 废土生存高难度加压题（8 条）
  // =========================================================================
  {
    id: 'S-W01',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'abstract_metaphor',
    difficulty: 'hard',
    description: '极端抽象隐喻：零实体暗指失语的白鸦取回妻女遗物并交付疫苗培育笔记给昔日同僚',
    currentInput:
      '失语者终究捧回了亡亲留下的旧饰物，临别前却把能让众生免于瘟疫的方子交到了昔日同僚手里。',
    expectedCodes: ['AM0056', 'AM0053', 'AM0050'],
    expectedRowIds: ['W56', 'W53', 'W50'],
    rationale:
      '全句无任何角色/地点/物品实名、标准别名或高辨识度原词：以“失语者”指代声带烧毁的白鸦、“亡亲留下的旧饰物”指代妻女遗物银鸟徽章、“免于瘟疫的方子”指代病毒免疫疫苗培育笔记、“昔日同僚”指代林建国，必须依赖跨事件隐喻解码定位。',
  },
  {
    id: 'S-W02',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '跨事件隐式因果链：润滑油履约换地下通道草图 -> 绕过警报搬回应急食粮解燃眉之急',
    currentInput:
      '若非先前那场以润滑油履约换来地下通道草图的交易，后来也就没人能绕过警报搬回整批应急食粮救燃眉之急了。',
    expectedCodes: ['AM0025', 'AM0027', 'AM0020'],
    expectedRowIds: ['W25', 'W27', 'W20'],
    rationale:
      '串联断粮危机(AM0020) -> 履约送机油换通风井草图(AM0025) -> 潜入地堡避开红外警报搬出压缩饼干(AM0027)三跳因果链，规避“机油”“蓝图”“通风井”“干粮”“压缩饼干”“七号地堡”等词面。',
  },
  {
    id: 'S-W03',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体情绪暗指：遗孤盯坟前简陋牌位发呆，旁人轻哄她爹从未出卖乡亲',
    currentInput:
      '小姑娘盯着坟前刚竖起的简陋牌位发呆，旁人实在不忍拆穿，只能轻声哄她说，她爹从头到尾都没真正出卖过乡亲。',
    expectedCodes: ['AM0046', 'AM0049', 'AM0028'],
    expectedRowIds: ['W46', 'W49', 'W28'],
    rationale:
      '以无实体情绪潜台词呼应周明哲牺牲遗言“替我告诉丫头，爸爸不是叛徒”(AM0046)、树下立木碑安葬(AM0049)及此前被胁迫泄密实情(AM0028)，零实名与零显性关键词。',
  },
  {
    id: 'S-W04',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'irony_sarcasm',
    difficulty: 'hard',
    description: '反讽/反话：讽刺起初打着安抚人心幌子阻挠追查足迹者，自己卧榻夹缝却藏外敌信物',
    currentInput:
      '真讽刺啊，起初有人打着安抚人心的幌子死活不肯让人追查失窃现场的足迹，结果自己卧榻夹缝里倒藏着外敌的信物。',
    expectedCodes: ['AM0016', 'AM0028', 'AM0012'],
    expectedRowIds: ['W16', 'W28', 'W12'],
    rationale:
      '用反讽语气对照周明哲以稳定军心拒绝彻查鞋印(AM0016)、诊所失窃鞋印(AM0012)与床板夹层搜出铁锈帮铜牌(AM0028)，彻底替换“鞋印”“搜查”“床板”“铜牌”等字面。',
  },
  {
    id: 'S-W05',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多线索联合追问：粗重轮痕+呛人烟草味+败逃者遗落铁匣旧照指向漏网之敌暗处窥伺',
    currentInput:
      '荒地边新压出的粗重轮痕与残余的呛人烟草味，再凑上此前败逃者遗落铁匣里的泛黄旧照——那头侥幸捡回性命的恶狼分明正蹲在暗处伺机反扑。',
    expectedCodes: ['AM0059', 'AM0051', 'AM0047'],
    expectedRowIds: ['W59', 'W51', 'W47'],
    rationale:
      '拼合三处分散线索（南侧重型车胎印与雪茄烟头 AM0059、遗弃车厢铁皮盒泛黄合影 AM0051、韩烈重伤败逃 AM0047），全部改写为同义意象，无实名与高 IDF 原词。',
  },
  {
    id: 'S-W06',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'long_span_comparison',
    difficulty: 'hard',
    description: '长跨度时间对比：从废胎裁条硬撑解渴、告别涩口浑汤到挖新塘防备枯水期',
    currentInput:
      '回首这一路真是天壤之别：早先连维持日常解渴都得靠废胎裁条凑合硬撑，如今不仅告别了涩口浑汤，居然还多余出人手去挖新塘防备枯水期。',
    expectedCodes: ['AM0018', 'AM0042', 'AM0061', 'AM0003'],
    expectedRowIds: ['W18', 'W42', 'W61', 'W03'],
    rationale:
      '跨越第10天旧轮胎橡胶修水泵(AM0018)、第23天菌株净化告别苦涩过滤水(AM0042)、第31天扩建蓄水池迎旱季(AM0061)的长跨度演进对比，避开“水泵”“皮带”“净水厂”“蓄水池”“旱季”。',
  },
  {
    id: 'S-W07',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '跨事件恩情因果回溯：荒野鸣弹惊走群兽结下情分 -> 化作标明灯火死角的潜入图 -> 黑夜破门救人',
    currentInput:
      '这世道里施恩未必落空：当初荒野鸣弹惊走群兽结下的情分，隔了没几天竟化作一张标明灯火死角的潜入图，成了黑夜破门救人的胜负手。',
    expectedCodes: ['AM0019', 'AM0033', 'AM0034'],
    expectedRowIds: ['W19', 'W33', 'W34'],
    rationale:
      '无任何角色、势力与地名（隐去苏晚、灰塔商队、狼群、布防图、探照灯、盲区、夜袭），纯凭恩情回报因果链推导 AM0019 -> AM0033 -> AM0034。',
  },
  {
    id: 'S-W08',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'abstract_metaphor',
    difficulty: 'hard',
    description: '哲学意象隐喻：极北冰原飘来绝非复读的微弱讯号，将流民推到固守还是远行分岔口',
    currentInput:
      '子夜时分从极北冰原飘来一段绝非复读的微弱讯号，把这群好不容易喘口气的流民推到了固守旧土还是举族远行的分岔口。',
    expectedCodes: ['AM0062', 'AM0063'],
    expectedRowIds: ['W62', 'W63'],
    rationale:
      '以“绝非复读的微弱讯号”隐喻非循环录音的「北境灯塔」广播(AM0062)，以“固守旧土还是举族远行”隐喻留守红杉或北上迁徙辩论(AM0063)，彻底剥离“循环”“录音”“广播”“迁徙”等字面。',
  },

  // =========================================================================
  // 奇幻悬疑高难度加压题（8 条）
  // =========================================================================
  {
    id: 'S-F01',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'abstract_metaphor',
    difficulty: 'hard',
    description: '意象隐喻：衣摆蔚蓝碎屑如无声引线，将神职者暴毙牵向浓雾深处煎煮致命膏药的荒僻盐棚',
    currentInput:
      '衣摆边那一星微弱的蔚蓝碎屑，宛如无声的引线，把高位神职者的暴毙一路牵向浓雾深处偷偷煎煮致命膏药的荒僻盐棚。',
    expectedCodes: ['FM0001', 'FM0012', 'FM0013'],
    expectedRowIds: ['F01', 'F12', 'F13'],
    rationale:
      '用“蔚蓝碎屑”替代蓝月花粉、“高位神职者的暴毙”替代大主教遇害、“荒僻盐棚煎煮致命膏药”替代灰雾码头废弃盐仓提炼毒膏，考验跨三条物证链(FM0001/FM0012/FM0013)的隐喻关联。',
  },
  {
    id: 'S-F02',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '动机反转因果推理：老仆人拿祖宅契纸换毁卷并慌张落锁花室，实为替姑娘兜住要命出身',
    currentInput:
      '早先大伙儿都疑心那位老仆人拿祖宅契纸去换人毁卷是在暗中通敌，直到真相大白才懂，他当初慌慌张张把花室落锁，骨子里全是为了替姑娘兜住要命的出身。',
    expectedCodes: ['FM0010', 'FM0018', 'FM0002'],
    expectedRowIds: ['F10', 'F18', 'F02'],
    rationale:
      '将顾长明反常锁温室(FM0002)、押庄园百年地契销毁旧档案(FM0010)与坦白隐瞒血统护主(FM0018)做动机反转串联，避开“百年”“地契”“温室”“血统”等原词。',
  },
  {
    id: 'S-F03',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体情绪暗指：权谋刀光散尽后两人在花荫下放下防备摊开心底牵挂',
    currentInput:
      '所有权谋与刀光都散尽之后，两个曾各自藏着沉重秘密的人并肩走在花荫下，终于把心底那点说不出口的牵挂摊开了。',
    expectedCodes: ['FM0035', 'FM0042'],
    expectedRowIds: ['F35', 'F42'],
    rationale:
      '纯情感氛围叙述，无“洛薇雅”“沈砚青”“玫瑰花廊”“胸针”等任何词面锚点，依赖对动乱平息后互诉心意(FM0035)与赠信物(FM0042)的语境理解。',
  },
  {
    id: 'S-F04',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'irony_sarcasm',
    difficulty: 'hard',
    description: '强烈反讽：嘲讽拿谋逆罪名废掉圣洁少女的高坐尊长，暗中按月吞服续命邪药并毒害神职元老',
    currentInput:
      '何其滑稽：高坐庙堂、动辄拿谋逆罪名要废掉圣洁少女的尊长，暗地里竟按月吞服走私商团进献的续命邪药，连拒绝替他遮丑的神职元老也遭了毒手。',
    expectedCodes: ['FM0022', 'FM0025', 'FM0028'],
    expectedRowIds: ['F22', 'F25', 'F28'],
    rationale:
      '强烈反讽语气串联大长老每月初十收受延寿禁药(FM0022)、大主教拒绝背书遭毒杀(FM0025)、祭典以叛逆罪废黜洛薇雅(FM0028)，完全替换所有实名与高辨识度原词。',
  },
  {
    id: 'S-F05',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多线索推演+无标签行压测：上门捉赃人去楼空 -> 坐实衙门内贼 -> 撒假消息引蛇出洞起获加密簿子',
    currentInput:
      '头一回上门捉赃却人去楼空，反倒坐实了自家衙门里藏着暗中透风的吃里扒外之徒；只好将计就计撒出假消息引蛇出洞，顺带把那本加密簿子连人带赃一并起获。',
    expectedCodes: ['FM0017', 'FM0021', 'FM0007'],
    expectedRowIds: ['F17', 'F21', 'F07'],
    rationale:
      '隐去叶知秋、灰雾码头、绯红商会、突袭扑空、钓鱼执法与 ARC-99 编码，通过多步侦破因果链推理 FM0017 与无召回标签行 FM0021，对纯算法形成双重加压。',
  },
  {
    id: 'S-F06',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'long_span_comparison',
    difficulty: 'hard',
    description: '长跨度身份境遇对比：半月前遭高塔铁锁圈禁不得见熟人的落难孤女，转眼坐上议事厅代掌之位',
    currentInput:
      '世事真是峰回路转：半月前还被高塔铁锁圈禁、连见个熟人都遭严令喝止的落难孤女，如今竟然堂堂正正坐上了议事厅的代掌之位。',
    expectedCodes: ['FM0015', 'FM0032', 'FM0016'],
    expectedRowIds: ['F15', 'F32', 'F16'],
    rationale:
      '以命运反差对比星象塔封锁软禁不得私见外客(FM0015)、王室遗孤身世(FM0016)与白银议会重组暂代议长(FM0032)，剥离“封锁”“软禁”“外客”“暂代”“议长”等直接字面。',
  },
  {
    id: 'S-F07',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '反事实条件因果链：被拘禁前托人带走红蜡封口密函 -> 古楼高处暗匣翻出旧族谱 -> 验明皇族血脉',
    currentInput:
      '倘若姑娘被拘禁之前没有悄悄托人带走那封红蜡封口的密函，后来也就无人摸进古楼高处暗匣翻出那卷旧族谱，更没机会在绝境里验明皇族血脉。',
    expectedCodes: ['FM0011', 'FM0016'],
    expectedRowIds: ['F11', 'F16'],
    rationale:
      '反事实条件句推理，用“红蜡封口的密函”替代火漆密信、“古楼高处暗匣”替代钟楼三层暗格、“旧族谱”替代《银月谱系》，需要理解伏笔托付(FM0011)与揭秘(FM0016)的因果链。',
  },
  {
    id: 'S-F08',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多节点事件弧线：魔导失控炸裂年迈家仆挺身挡灾 -> 彻夜医治熬过鬼门关 -> 撑木杖出门沐浴暖阳',
    currentInput:
      '魔导失控炸裂的那一刹，竟是那位年迈家仆挺身替主子抗下致命冲击；幸好彻夜医治熬过鬼门关，这阵子总算能撑着木杖出门沐浴暖阳了。',
    expectedCodes: ['FM0030', 'FM0031', 'FM0038'],
    expectedRowIds: ['F30', 'F31', 'F38'],
    rationale:
      '串联顾长明护主重伤(FM0030) -> 御医联手彻夜救治脱险(FM0031) -> 拄拐出屋晒太阳康复(FM0038)完整弧线，以“年迈家仆”“木杖”“暖阳”避开全部实名与直接原词。',
  },
];

function buildRowIdToCodeMap_ACU(tableData: Record<string, any>): Map<string, string> {
  const map = new Map<string, string>();
  const sheets = Object.values(tableData).filter(
    (s: any) => s && typeof s === 'object' && Array.isArray(s.content) && s.content.length > 1,
  );
  const chronicle = sheets.find((s: any) => String(s.name || '').trim() === '纪要表');
  if (!chronicle) return map;

  const headerRow = chronicle.content[0] as unknown[];
  const codeColIdx = headerRow.findIndex((h) => String(h ?? '').trim() === '编码索引');
  if (codeColIdx < 0) return map;

  for (let i = 1; i < chronicle.content.length; i += 1) {
    const row = chronicle.content[i];
    if (!Array.isArray(row)) continue;
    const rowId = String(row[0] ?? '').trim();
    const code = String(row[codeColIdx] ?? '').trim();
    if (rowId && code) {
      map.set(rowId, code);
    }
  }
  return map;
}

/**
 * 将既有 30 条常规基准题转换为统一对比评测用例（补全 expectedCodes、suite、difficulty），
 * 与 16 条高难度加压题无缝合并评测，且不改动 benchmark-datasets.ts 既有导出结构。
 */
export function buildStandardComparisonQueryCases_ACU(
  datasets?: { wasteland?: Record<string, any>; fantasy?: Record<string, any> },
): ComparisonQueryCase_ACU[] {
  const wastelandMap = buildRowIdToCodeMap_ACU(datasets?.wasteland ?? buildWastelandDataset_ACU());
  const fantasyMap = buildRowIdToCodeMap_ACU(datasets?.fantasy ?? buildFantasyMysteryDataset_ACU());

  return BENCHMARK_QUERY_CASES_ACU.map((tc: BenchmarkQueryCase_ACU): ComparisonQueryCase_ACU => {
    const codeMap = tc.dataset === 'wasteland' ? wastelandMap : fantasyMap;
    const expectedCodes = tc.expectedRowIds
      .map((rowId) => codeMap.get(rowId) || '')
      .filter(Boolean);
    return {
      id: tc.id,
      suite: 'standard',
      dataset: tc.dataset,
      category: tc.category,
      difficulty: 'standard',
      description: tc.description,
      currentInput: tc.currentInput,
      recentTurns: tc.recentTurns,
      locationHint: tc.locationHint,
      expectedCodes,
      expectedRowIds: [...tc.expectedRowIds],
      isChitchat: tc.isChitchat,
    };
  });
}

/**
 * 返回「30 条常规基准题 + 16 条高难度加压题」的完整 46 题对比评测集。
 */
export function buildAllComparisonQueryCases_ACU(
  datasets?: { wasteland?: Record<string, any>; fantasy?: Record<string, any> },
): ComparisonQueryCase_ACU[] {
  return [
    ...buildStandardComparisonQueryCases_ACU(datasets),
    ...STRESS_QUERY_CASES_ACU.map((tc): ComparisonQueryCase_ACU => ({
      ...tc,
      expectedCodes: [...tc.expectedCodes],
      expectedRowIds: [...tc.expectedRowIds],
    })),
  ];
}
