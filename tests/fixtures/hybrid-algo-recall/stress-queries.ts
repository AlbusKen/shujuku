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
 * 扩容的 58 条常规结构化 + 闲聊抗噪评测题（与 BENCHMARK_QUERY_CASES_ACU 的 30 题合并为 88 条常规/抗噪题：
 * 常规结构化正例 68 题 + 纯闲聊抗噪反例 20 题；再叠加 32 条高难加压题 = 120 题全量对比题库）。
 * 横跨废土 120 条（早/中/后期）与奇幻悬疑 100 条（早/中/后期）长局剧情。
 */
export const EXPANDED_STANDARD_QUERY_CASES_ACU: readonly BenchmarkQueryCase_ACU[] = [
  // =========================================================================
  // 废土生存扩容正例（24 条：W-Q14 ~ W-Q37，覆盖早/中/后期剧情）
  // =========================================================================
  {
    id: 'W-Q14',
    dataset: 'wasteland',
    category: 'alias',
    description: '别名归并：用「大柱子」「哑巴商贩」「南郊拆车场」查发电机铜线圈与机油约定',
    currentInput: '大柱子在南郊拆车场跟哑巴商贩换铜线圈时答应过什么条件？',
    expectedRowIds: ['W08', 'W25'],
  },
  {
    id: 'W-Q15',
    dataset: 'wasteland',
    category: 'alias',
    description: '别名归并：用「老林」「旧避难所」「哑巴商贩」查询白鸦留守整理战前医档',
    currentInput: '临走前老林邀哑巴商贩一起北上，他为什么坚持留在旧避难所？',
    expectedRowIds: ['W97', 'W53'],
  },
  {
    id: 'W-Q16',
    dataset: 'wasteland',
    category: 'alias',
    description: '别名归并：用「铁柱」「东河水站」查询废机油投毒后抢救滤床',
    currentInput: '东河水站被倒进废机油那次，铁柱是怎么搭滤床把水救回来的？',
    expectedRowIds: ['W84', 'W83'],
  },
  {
    id: 'W-Q17',
    dataset: 'wasteland',
    category: 'alias',
    description: '别名归并：用「疤面韩」「北站货场」「灰塔」查询黑油帮劫持运粮车',
    currentInput: '疤面韩带着黑油帮在北站货场外面劫了灰塔的运粮车是怎么回事？',
    expectedRowIds: ['W75', 'W76'],
  },
  {
    id: 'W-Q18',
    dataset: 'wasteland',
    category: 'alias',
    description: '别名归并：用「阿晚」「老周」查询红杉树下教遗孤防身与接班电台',
    currentInput: '老周的女儿后来在营地怎么样了，阿晚和小念都教了她什么？',
    expectedRowIds: ['W92', 'W119', 'W49'],
  },
  {
    id: 'W-Q19',
    dataset: 'wasteland',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问老林给灰塔烧伤伙计治伤经过',
    currentInput: '灰塔商队那个被火烧伤腿的伙计，老林帮他治好了吗？',
    expectedRowIds: ['W76', 'W75'],
  },
  {
    id: 'W-Q20',
    dataset: 'wasteland',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问北边酸雨和桥塌的险情',
    currentInput: '先遣队去雾谷铁桥探路那次是不是下酸雨把桥墩弄塌了？',
    expectedRowIds: ['W67', 'W102'],
  },
  {
    id: 'W-Q21',
    dataset: 'wasteland',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问暴雨停电疫苗险些报废与紧急保冷',
    currentInput: '雷雨夜营地停电的时候，老林培养的那批疫苗差点坏掉，是谁送保温罐救场的？',
    expectedRowIds: ['W79', 'W80'],
  },
  {
    id: 'W-Q22',
    dataset: 'wasteland',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问北边哨站爆发传染病求药换粮种',
    currentInput: '霜原哨站那边生了什么怪病，他们打算拿什么跟营地换药？',
    expectedRowIds: ['W94', 'W109'],
  },
  {
    id: 'W-Q23',
    dataset: 'wasteland',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问营地盖大棚种耐旱庄稼与秋收',
    currentInput: '从北方运回来的粮种后来在红杉营地种下去了吗，收成怎么样？',
    expectedRowIds: ['W117', 'W120', 'W115'],
  },
  {
    id: 'W-Q24',
    dataset: 'wasteland',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「陆沉」「铁锚镇」关联气象站结识与短波中继塔',
    currentInput: '铁锚镇那位气象工程师陆沉后来是不是帮忙架了南北通信中继天线？',
    expectedRowIds: ['W112', 'W114', 'W69'],
  },
  {
    id: 'W-Q25',
    dataset: 'wasteland',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「严峥」「霜原哨站」关联隔离区疫情遏制与开放种子库',
    currentInput: '严峥负责的霜原哨站疫情控制住以后，他兑现开放种子库的承诺了吗？',
    expectedRowIds: ['W109', 'W107', 'W105'],
  },
  {
    id: 'W-Q26',
    dataset: 'wasteland',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「灰塔商队」「黑油帮」关联废车场密商与移交俘虏',
    currentInput: '灰塔商队跟红杉联手端掉黑油帮油库之后，抓到的人怎么处置的？',
    expectedRowIds: ['W90', 'W87', 'W89'],
  },
  {
    id: 'W-Q27',
    dataset: 'wasteland',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「陈铁柱」「雾谷铁桥」关联断桥焊钢梁通道脱险',
    currentInput: '疫苗车队在雾谷铁桥碰到泥石流断桥，铁柱怎么把五辆车弄过河的？',
    expectedRowIds: ['W103', 'W102'],
  },
  {
    id: 'W-Q28',
    dataset: 'wasteland',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「VAC-01 首批疫苗」与「旧诊所」，本轮问动物试验结果',
    currentInput: '那批原液后来在实验动物身上试成功了吗？',
    recentTurns: [
      { role: 'user', text: '旧诊所里林建国不是立项培养了 VAC-01 免疫疫苗吗？' },
      { role: 'assistant', text: '是的，中间断电危机还靠白鸦送来液氮罐才保住。' },
    ],
    expectedRowIds: ['W91', 'W66', 'W80'],
  },
  {
    id: 'W-Q29',
    dataset: 'wasteland',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「陆沉」与「酸雨」，本轮问涂装防腐蚀改装卡车',
    currentInput: '后来车队真照着他的配方给卡车刷了防酸漆吗？',
    recentTurns: [
      { role: 'assistant', text: '铁锚镇的陆沉送了陈铁柱一本记录酸雨窗口的气象日志。' },
    ],
    expectedRowIds: ['W98', 'W70'],
  },
  {
    id: 'W-Q30',
    dataset: 'wasteland',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「灰塔商队」「霜原哨站」，本轮问定期武装商队协定',
    currentInput: '他们三家最后定下多久跑一趟定期商队来着？',
    recentTurns: [
      { role: 'user', text: '灰塔商队护送疫苗到霜原哨站，还想打通南北商路。' },
    ],
    expectedRowIds: ['W111', 'W99'],
  },
  {
    id: 'W-Q31',
    dataset: 'wasteland',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「白鸦」「七号地堡」，本轮问返程后老林去探望带了什么',
    currentInput: '老林从北方回来后去探望他，带去了什么新仪器？',
    recentTurns: [
      { role: 'user', text: '白鸦没跟着北上，选择留守在七号地堡整理战前医档。' },
    ],
    expectedRowIds: ['W116', 'W97'],
  },
  {
    id: 'W-Q32',
    dataset: 'wasteland',
    category: 'weak_model_no_tag',
    description: '弱模型降级（空召回标签）：检索夜袭废弃油库生擒韩烈与缴获 OIL-77 密码表',
    currentInput: '夜袭废弃油库生擒韩烈那晚缴获的 OIL-77 密码表是在哪拿到的？',
    expectedRowIds: ['W88', 'W89'],
  },
  {
    id: 'W-Q33',
    dataset: 'wasteland',
    category: 'weak_model_no_tag',
    description: '弱模型降级（自由文本标签）：检索霜原隔离舱分装注射 VAC-01 与 CR-209 观察表',
    currentInput: '林建国在霜原隔离舱登记 CR-209 观察表给重症患者打 VAC-01 是哪一天？',
    expectedRowIds: ['W106', 'W107'],
  },
  {
    id: 'W-Q34',
    dataset: 'wasteland',
    category: 'exact_detail',
    description: '精确编码检索：气象日志 M-19 交换经过',
    currentInput: '气象日志 M-19 是拿什么物资跟陆沉换来的？',
    expectedRowIds: ['W70', 'W98'],
  },
  {
    id: 'W-Q35',
    dataset: 'wasteland',
    category: 'exact_detail',
    description: '精确编码检索：液氮保温罐 LN-08 撑七十二小时',
    currentInput: '白鸦送来的液氮保温罐 LN-08 最多能保冷多久？',
    expectedRowIds: ['W80', 'W98'],
  },
  {
    id: 'W-Q36',
    dataset: 'wasteland',
    category: 'exact_detail',
    description: '精确细节检索：许念用定向天线锁定黑油三号呼号与废弃油库',
    currentInput: '小念监听到黑油三号呼号后，测出黑油帮窝点在哪个位置？',
    expectedRowIds: ['W85', 'W88'],
  },
  {
    id: 'W-Q37',
    dataset: 'wasteland',
    category: 'exact_detail',
    description: '精确细节检索：向霜原北运两罐 S-404 净水菌株兑现技术互换',
    currentInput: '净水厂清洗滤池之后给霜原哨站装车送了几罐 S-404 菌株？',
    expectedRowIds: ['W118', 'W42'],
  },

  // =========================================================================
  // 奇幻/悬疑扩容正例（22 条：F-Q10 ~ F-Q31，覆盖早/中/后期剧情）
  // =========================================================================
  {
    id: 'F-Q10',
    dataset: 'fantasy',
    category: 'alias',
    description: '别名归并：用「青先生」「知秋」「雾港」查询乘双桅商船南下启程',
    currentInput: '青先生和知秋是从雾港坐船南下翡翠港的吗，谁去栈桥送行了？',
    expectedRowIds: ['F45', 'F46'],
  },
  {
    id: 'F-Q11',
    dataset: 'fantasy',
    category: 'alias',
    description: '别名归并：用「银月圣女」「老庄园」查询奥尔顿阻挠改革与稳住温和派议员',
    currentInput: '奥尔顿否决海关法案还想罢免银月圣女，她在老庄园怎么稳住人心的？',
    expectedRowIds: ['F79', 'F49', 'F71'],
  },
  {
    id: 'F-Q12',
    dataset: 'fantasy',
    category: 'alias',
    description: '别名归并：用「顾管事」「老庄园」查询暗查翡翠港异常汇票与修复暗账',
    currentInput: '顾管事在老庄园暗中托老友查到了奥尔顿哪些异常汇票和暗账？',
    expectedRowIds: ['F53', 'F57', 'F75'],
  },
  {
    id: 'F-Q13',
    dataset: 'fantasy',
    category: 'alias',
    description: '别名归并：用「古钟馆」「青先生」查询战后受聘重编星象法典',
    currentInput: '公审结束以后，青先生是不是留在古钟馆主持重编星象法典了？',
    expectedRowIds: ['F94', 'F91'],
  },
  {
    id: 'F-Q14',
    dataset: 'fantasy',
    category: 'alias',
    description: '别名归并：用「雾港」「知秋」查询升任总督察与启用公开验货亭',
    currentInput: '知秋升任海陆联合巡防总督察后在雾港推行了什么新举措？',
    expectedRowIds: ['F95', 'F34'],
  },
  {
    id: 'F-Q15',
    dataset: 'fantasy',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问翡翠港海边发光水草与炼毒关联',
    currentInput: '翡翠港礁石边发紫光的海藻，化验出来到底跟什么毒药有关？',
    expectedRowIds: ['F52', 'F46'],
  },
  {
    id: 'F-Q16',
    dataset: 'fantasy',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问酒馆落魄船长遭暗杀被救与帮忙带路',
    currentInput: '旧灯塔酒馆认识的那个航海士霍恩，在石巷被灭口是谁救下的？',
    expectedRowIds: ['F55', 'F47', 'F59'],
  },
  {
    id: 'F-Q17',
    dataset: 'fantasy',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问珊瑚岛溶洞被抓去试药的水手怎么得救',
    currentInput: '珊瑚岛洞里那些被关着试药的失踪水手，最后怎么脱险获救的？',
    expectedRowIds: ['F66', 'F64', 'F67'],
  },
  {
    id: 'F-Q18',
    dataset: 'fantasy',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问风暴夜在狭窄海峡拦截走私大船抓首领',
    currentInput: '维克多想趁暴风雨驾船逃海外，是在鬼哭峡怎么被拦下生擒的？',
    expectedRowIds: ['F83', 'F84', 'F76'],
  },
  {
    id: 'F-Q19',
    dataset: 'fantasy',
    category: 'zero_overlap_concept',
    description: '零字面重合概念：口语询问战后废除旧派特权选举新议长与观星约定',
    currentInput: '风波平息以后白银议会是怎么改制的，星象塔修好那晚发生了什么？',
    expectedRowIds: ['F93', 'F100', 'F99'],
  },
  {
    id: 'F-Q20',
    dataset: 'fantasy',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「维克多」「珊瑚岛」关联霜月散工坊与销毁毒液净化近海',
    currentInput: '维克多在珊瑚岛炼制的霜月散最后全部销毁干净了吗？',
    expectedRowIds: ['F86', 'F64', 'F96'],
  },
  {
    id: 'F-Q21',
    dataset: 'fantasy',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「奥尔顿」「钟楼图书馆」关联双头鹰蜡印残片与铅筒密函',
    currentInput: '除了火场里捡到的双头鹰蜡印残片，还在哪找到了奥尔顿跟红会勾结的铁证？',
    expectedRowIds: ['F85', 'F69'],
  },
  {
    id: 'F-Q22',
    dataset: 'fantasy',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「霍恩」「翡翠港」关联平反出任海防副官与来信报喜',
    currentInput: '霍恩破案立功之后恢复清白了吗，后来在翡翠港当了什么官？',
    expectedRowIds: ['F87', 'F96', 'F47'],
  },
  {
    id: 'F-Q23',
    dataset: 'fantasy',
    category: 'graph_1hop',
    description: '1-hop 共现联想：由「顾长明」「玫瑰庄园」关联分赠银叶草与重开百年花房',
    currentInput: '风波彻底平息后，顾长明把玫瑰庄园温室里的银叶草和百年花房怎么安排了？',
    expectedRowIds: ['F92', 'F98'],
  },
  {
    id: 'F-Q24',
    dataset: 'fantasy',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「银月胸针」「洛薇雅」，本轮问关键时刻怎么救命的',
    currentInput: '那枚信物后来在珊瑚岛绝境里真的派上大用场了吗？',
    recentTurns: [
      { role: 'user', text: '临行前洛薇雅不是送给沈砚青一枚银月徽记胸针吗？' },
      { role: 'assistant', text: '对，说是有紧急情况能亮出信物调动人手。' },
    ],
    expectedRowIds: ['F66', 'F42'],
  },
  {
    id: 'F-Q25',
    dataset: 'fantasy',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「黑潮号」「维克多」，本轮问船长暗柜里翻出的证物',
    currentInput: '他们登船之后在船长暗柜里翻出什么关键证据了？',
    recentTurns: [
      { role: 'assistant', text: '黑潮号在鬼哭峡被铁索卡死，沈砚青已经登舰制服了维克多。' },
    ],
    expectedRowIds: ['F85', 'F84'],
  },
  {
    id: 'F-Q26',
    dataset: 'fantasy',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「奥尔顿」「维克多」，本轮问公开公审判了什么刑罚',
    currentInput: '议会公开公审他们俩，最后是怎么判的？',
    recentTurns: [
      { role: 'user', text: '奥尔顿和维克多勾结的六封密函已经在星象塔大殿曝光了。' },
    ],
    expectedRowIds: ['F90', 'F89'],
  },
  {
    id: 'F-Q27',
    dataset: 'fantasy',
    category: 'coreference_2turn',
    description: '近2轮纯指代：上轮提及「获救水手」「珊瑚岛」，本轮问他们联名按手印做了什么',
    currentInput: '那些被救出来的人后来有没有联名写证词指认幕后黑手？',
    recentTurns: [
      { role: 'assistant', text: '沈砚青在医馆配了清毒汤，帮珊瑚岛救出来的十四名水手排毒。' },
    ],
    expectedRowIds: ['F82', 'F67'],
  },
  {
    id: 'F-Q28',
    dataset: 'fantasy',
    category: 'weak_model_no_tag',
    description: '弱模型降级（空召回标签）：检索钟楼密库纵火案与抢救税务总账 LEDGER-12',
    currentInput: '钟楼地下密库半夜起火那次，LEDGER-12 账本是怎么保下来的？',
    expectedRowIds: ['F68', 'F60', 'F91'],
  },
  {
    id: 'F-Q29',
    dataset: 'fantasy',
    category: 'weak_model_no_tag',
    description: '弱模型降级（自由文本标签）：检索星象塔大殿展示 SEAL-88 押解封条扳倒奥尔顿',
    currentInput: '星象塔大殿呈上 SEAL-88 押解封条和火漆密函时，奥尔顿什么反应？',
    expectedRowIds: ['F89', 'F90'],
  },
  {
    id: 'F-Q30',
    dataset: 'fantasy',
    category: 'exact_detail',
    description: '精确编码检索：CRIMSON-4 黑铜通行牌来源与潜入珊瑚岛用途',
    currentInput: '代号 CRIMSON-4 的黑铜通行牌最初是从哪缴获的，后来怎么用上的？',
    expectedRowIds: ['F56', 'F50', 'F63'],
  },
  {
    id: 'F-Q31',
    dataset: 'fantasy',
    category: 'exact_detail',
    description: '精确细节检索：霍恩在溶洞替叶知秋挡弩箭负伤',
    currentInput: '潜入珊瑚岛溶洞行迹败露时，霍恩是为了掩护谁才中箭的？',
    expectedRowIds: ['F65', 'F67'],
  },

  // =========================================================================
  // 扩容纯闲聊抗噪反例（12 条：N-Q09 ~ N-Q20，与原有 8 条合共 20 条闲聊反例）
  // =========================================================================
  {
    id: 'N-Q09',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：上轮刚聊 VAC-01 疫苗与 LN-08 保温罐，本轮仅闲聊喝水休息',
    currentInput: '行，先喝口水喘口气吧，忙活半天挺累的。',
    recentTurns: [
      { role: 'user', text: 'VAC-01 疫苗原液全靠白鸦的 LN-08 液氮罐保住了。' },
      { role: 'assistant', text: '幸好陈铁柱及时把柴油发电机修好恢复供电。' },
    ],
    locationHint: '旧诊所',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q10',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：上轮刚聊霜原哨站与严峥，本轮仅简短附和点头',
    currentInput: '嗯呢，有道理，就这么安排吧。',
    recentTurns: [
      { role: 'assistant', text: '严峥已经答应开放霜原哨站种子库给红杉营地。' },
    ],
    locationHint: '霜原哨站',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q11',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：上轮刚聊黑油帮与 OIL-77，本轮仅随意感叹天色渐暗',
    currentInput: '哎呀天色不早了，咱们先吃饭去吧。',
    recentTurns: [
      { role: 'user', text: '生擒韩烈以后还缴获了黑油帮的 OIL-77 密码表。' },
    ],
    locationHint: '红杉营地',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q12',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：上轮刚聊雾谷铁桥酸雨与 M-19，本轮仅问候吃饱没',
    currentInput: '中午吃饱了吗？不够的话自己再盛点。',
    recentTurns: [
      { role: 'assistant', text: '陆沉送的气象日志 M-19 帮车队躲过了雾谷铁桥的酸雨带。' },
    ],
    locationHint: '铁锚镇',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q13',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：礼貌道别与下次再聊',
    currentInput: '好的收到，那回见啦，注意安全。',
    recentTurns: [
      { role: 'user', text: '三方刚签完南北互通协定，灰塔商队每两周跑一趟。' },
    ],
    locationHint: '废车场',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q14',
    dataset: 'wasteland',
    category: 'chitchat_noise',
    description: '废土闲聊抗噪：纯语气词回应',
    currentInput: '哦哦，没事没事，随便转转而已。',
    recentTurns: [
      { role: 'assistant', text: '陈铁柱把半地下保温温室的大棚钢架焊好了。' },
    ],
    locationHint: '净水厂',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q15',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：上轮刚聊翡翠港与 CRIMSON-4，本轮仅闲聊海风与午睡',
    currentInput: '外面阳光真暖和，先小憩片刻再说吧。',
    recentTurns: [
      { role: 'user', text: '霍恩说珊瑚岛走私船都要凭 CRIMSON-4 黑铜牌放行。' },
      { role: 'assistant', text: '叶知秋已经准备在鬼哭峡设铁索阵截击黑潮号。' },
    ],
    locationHint: '翡翠港',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q16',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：上轮刚聊钟楼纵火与 LEDGER-12，本轮仅礼貌应声',
    currentInput: '嗯，知道了，辛苦你跑这一趟。',
    recentTurns: [
      { role: 'assistant', text: '洛薇雅和顾长明从火场抢出了关键税账 LEDGER-12。' },
    ],
    locationHint: '钟楼图书馆',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q17',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：上轮刚聊星象塔公审奥尔顿，本轮仅问候晚饭点心',
    currentInput: '晚上的点心味道不错，你也尝尝吧。',
    recentTurns: [
      { role: 'user', text: '白银议会已经公开公审流放了奥尔顿和维克多。' },
    ],
    locationHint: '玫瑰庄园',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q18',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：随意寒暄无实质查询',
    currentInput: '哈哈挺好的，那就这么定了，没什么别的要问。',
    recentTurns: [
      { role: 'assistant', text: '沈砚青正在古钟馆重编《星象法典》。' },
    ],
    locationHint: '星象塔',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q19',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：早安寒暄与散步提议',
    currentInput: '早安呀，今天空气挺清新的，出去散散步？',
    recentTurns: [
      { role: 'user', text: '珊瑚岛的霜月散已经全部销毁，紫光海藻也退了。' },
    ],
    locationHint: '灰雾码头',
    expectedRowIds: [],
    isChitchat: true,
  },
  {
    id: 'N-Q20',
    dataset: 'fantasy',
    category: 'chitchat_noise',
    description: '奇幻闲聊抗噪：结束对话客套语',
    currentInput: '多谢啦，那不打扰了，回头再聊。',
    recentTurns: [
      { role: 'assistant', text: '星象塔受损的彩绘玻璃穹顶刚刚全部修复竣工。' },
    ],
    locationHint: '星象塔',
    expectedRowIds: [],
    isChitchat: true,
  },
];

/**
 * 32 条高难度加压评测查询（16 条废土生存 + 16 条奇幻悬疑；完整保留原有 S-W01~S-W08 与 S-F01~S-F08，
 * 并增量扩充 S-W09~S-W16 与 S-F09~S-F16 覆盖 120/100 条长局全跨度）：
 * 刻意规避直白实名、标准别名与高辨识度原句双字词，专门压测纯算法与真实 LLM 在
 * 极端抽象隐喻、跨事件隐式因果推理、无实体情绪暗指、反讽/反话、多线索联合追问、长跨度时间对比上的真实能力天花板差距。
 */
export const STRESS_QUERY_CASES_ACU: readonly StressQueryCase_ACU[] = [
  // =========================================================================
  // 废土生存高难度加压题 — 原有 8 条（S-W01 ~ S-W08，保持 ID 与语义不变）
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
  // 废土生存高难度加压题 — 新增 8 条（S-W09 ~ S-W16，覆盖 W65~W120 长局剧情）
  // =========================================================================
  {
    id: 'S-W09',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '跨事件隐式因果链：两盒寻常退热片结善缘 -> 换来三年天象记录 -> 给远征车壳披上耐蚀外衣',
    currentInput:
      '谁能料到当初随手分出的两盒寻常退热片，竟换来一本记录三年天象规律的小册子，后来还照着里头的配料给整支远征车队披上了耐蚀外衣。',
    expectedCodes: ['AM0070', 'AM0098', 'AM0069'],
    expectedRowIds: ['W70', 'W98', 'W69'],
    rationale:
      '串联阿司匹林换气象日志 M-19 (AM0070) -> 按配方刷防酸雨涂装改装运输车 (AM0098) -> 初识气象工程师陆沉 (AM0069)，规避所有人物、地名与“酸雨”“气象”“M-19”字面。',
  },
  {
    id: 'S-W10',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'abstract_metaphor',
    difficulty: 'hard',
    description: '意象隐喻：惊雷劈断灯火令救命嫩芽濒临枯萎，冒雨闯门的哑客背来寒雾铁筒续命',
    currentInput:
      '惊雷劈断整片灯火，眼看那批刚育出苗头的救命原液就要在升温中化作死水，偏是那个不能言语的孤客顶着瓢泼大雨背来寒雾铁筒续上了生机。',
    expectedCodes: ['AM0079', 'AM0080', 'AM0066'],
    expectedRowIds: ['W79', 'W80', 'W66'],
    rationale:
      '用“惊雷劈断灯火”“寒雾铁筒”“不能言语的孤客”隐喻雷击断电冷链危急(AM0079)、白鸦冒暴雨送 LN-08 液氮保温罐救场(AM0080)与 VAC-01 立项培养(AM0066)。',
  },
  {
    id: 'S-W11',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'irony_sarcasm',
    difficulty: 'hard',
    description: '反讽/反话：嘲讽旧日枭雄投靠新帮派断人水路粮道，真逢突袭却被新东家弃如敝履',
    currentInput:
      '真是现世报：先前削尖脑袋投靠新帮派、又是放火截粮又是往河里倒黑污的狠角色，真等到人家摸进后院炸炉子时，反倒被新东家随手丢在泥潭里当了弃子。',
    expectedCodes: ['AM0088', 'AM0075', 'AM0083'],
    expectedRowIds: ['W88', 'W75', 'W83'],
    rationale:
      '反讽串联韩烈投靠黑油帮劫持商队(AM0075)、东河上游倒废机油(AM0083)与无召回标签行夜袭废弃油库被黑油帮抛弃生擒(AM0088)，无实名与关键词。',
  },
  {
    id: 'S-W12',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多线索联合推理：寒罐倒计时逼近+山洪砸断绝壁通道+悬绳焊工字钢抢渡',
    currentInput:
      '极寒容器的保冷时限只剩一天出头，山体滚石偏又把横跨深涧的唯一通道砸缺一截；硬是靠悬空拴绳定锚、拆护栏焊起临时铁梁，才把满载救命药的几台重车抢渡过去。',
    expectedCodes: ['AM0102', 'AM0103'],
    expectedRowIds: ['W102', 'W103'],
    rationale:
      '拼合泥石流砸塌桥面、液氮剩余三十小时(AM0102)与攀岩定锚、焊工字钢跳板脱险(AM0103)多细节，规避“雾谷铁桥”“泥石流”“液氮”“钢梁”等字面。',
  },
  {
    id: 'S-W13',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体情绪暗指：不肯随队北迁的守墓人只为离亡妻稚女近些，却在井边静静喝完半壶热水嘱托问候遗孤',
    currentInput:
      '他婉拒了一同前往北方安稳过日子的邀约，只因那座冷冰冰的地下旧址离亡妻和稚女最近；待故人凯旋拎着新仪器回头看望时，两人守着通风口默默分喝半壶热水，临走还托人替他问候那位烈士遗孤。',
    expectedCodes: ['AM0097', 'AM0116'],
    expectedRowIds: ['W97', 'W116'],
    rationale:
      '纯情感潜台词呼应白鸦留守七号地堡(AM0097)与林建国凯旋探望赠离心机、通风井旁喝半壶热水问候老周丫头(AM0116)，零实体与零高 IDF 词。',
  },
  {
    id: 'S-W14',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'long_span_comparison',
    difficulty: 'hard',
    description: '超长跨度全篇对比：从开局半月口粮见底、地窖发霉断顿，到秋收晚霞下大棚麦穗归仓再无饥荒',
    currentInput:
      '真难想象这是同一群人：初建聚落那阵连罐头清水都只够熬半个月，中途地窖受潮还差点全员断顿，转眼竟在南坡建起保暖大棚、迎来头一回不愁吃喝的金秋丰收。',
    expectedCodes: ['AM0001', 'AM0020', 'AM0117', 'AM0120'],
    expectedRowIds: ['W01', 'W20', 'W117', 'W120'],
    rationale:
      '跨越第1天初始口粮仅够半月(AM0001)、第12天地窖霉变断粮危机(AM0020)、第63天南坡建温室播耐旱小麦(AM0117)与第65天金秋无饥荒丰收祭(AM0120)的全篇65天弧线。',
  },
  {
    id: 'S-W15',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体代际传承暗指：戴大号耳机的孤女首次工整抄下北方问候电报，昔日守望者欣慰交班',
    currentInput:
      '那个曾经在木碑前发呆的小丫头，如今戴着略显宽大的耳机独自守在塔楼里，一笔一画抄下了北方友邻发来的秋日问候，旁边的守望者笑着说这双耳朵终于有了接班人。',
    expectedCodes: ['AM0119', 'AM0092', 'AM0049'],
    expectedRowIds: ['W119', 'W92', 'W49'],
    rationale:
      '无任何角色与地名，通过“戴宽大耳机抄问候”“耳朵接班人”情感意象定位周明哲女儿接班短波电台(AM0119)及成长弧线(AM0049/AM0092)。',
  },
  {
    id: 'S-W16',
    suite: 'stress',
    dataset: 'wasteland',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多线索联合推理：北方种子库突发肺疫求药 -> 隔离舱逐人稀释注药 -> 退烧过八成换回三吨母种',
    currentInput:
      '原以为极北传来的广播是世外桃源的招手，译完密电才惊觉那座地下粮种库正被致命肺疫吞噬；幸好远道送去的针剂在隔离舱里一夜间压下八成高热，换回整整三吨抗寒母种。',
    expectedCodes: ['AM0094', 'AM0106', 'AM0107', 'AM0109'],
    expectedRowIds: ['W94', 'W106', 'W107', 'W109'],
    rationale:
      '串联密电揭示孢子疫病(AM0094)、自由文本标签行隔离舱分装注射(AM0106)、次日退烧超八成(AM0107)与开放种子库装车三吨母种(AM0109)四跳多线索推演。',
  },

  // =========================================================================
  // 奇幻悬疑高难度加压题 — 原有 8 条（S-F01 ~ S-F08，保持 ID 与语义不变）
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

  // =========================================================================
  // 奇幻悬疑高难度加压题 — 新增 8 条（S-F09 ~ S-F16，覆盖 F45~F100 长局剧情）
  // =========================================================================
  {
    id: 'S-F09',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '跨事件信物因果链：临别所赠定情饰物 -> 海蚀绝壁绝境激发光标引来外海快船破雾救人',
    currentInput:
      '临别那夜别在衣襟上的那枚小小信物，原以为不过是句温柔念想，真陷进海岛崖缝孤立无援时，竟靠它迸出的清光把外海接应快船引破浓雾、救出了整笼受难船员。',
    expectedCodes: ['FM0042', 'FM0066', 'FM0065'],
    expectedRowIds: ['F42', 'F66', 'F65'],
    rationale:
      '隐去洛薇雅、沈砚青、银月胸针、珊瑚岛、十四名水手与巡海快艇，依靠“临别信物 -> 崖缝绝境发光引船破雾救人”跨幕因果链定位 FM0042 -> FM0065 -> FM0066。',
  },
  {
    id: 'S-F10',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'irony_sarcasm',
    difficulty: 'hard',
    description: '强烈反讽：嘲讽贼喊捉贼者深夜派人泼油烧税簿，白日反倒在殿上倒打一耙污蔑焦边账本造假',
    currentInput:
      '世上哪有这般厚颜的贼喊捉贼：头天半夜刚派打手泼油去烧藏在地下密室里的税簿，不料人家引水扑灭抢出了焦边册子，次日倒在殿上反咬一口说这册子是伪造的，顺势就要罢免执政者。',
    expectedCodes: ['FM0068', 'FM0071', 'FM0069'],
    expectedRowIds: ['F68', 'F71', 'F69'],
    rationale:
      '反讽串联无召回标签行钟楼密库纵火水系灭火抢出焦边账本(FM0068)、灰烬捡双头鹰蜡印残片(FM0069)与奥尔顿反诬造假逼宫罢免(FM0071)，完全隐藏实名与 LEDGER-12。',
  },
  {
    id: 'S-F11',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'abstract_metaphor',
    difficulty: 'hard',
    description: '生态意象隐喻：退潮礁石诡异紫光揭示暗岛毒源，直至彻底焚毁邪粉方才重现清澈繁盛航道',
    currentInput:
      '从初登南港时退潮礁石上那抹诡异的幽紫微光，到后来潜进海岛洞穴捣毁冰晶釜、一把火烧尽整船邪粉，那片被糟蹋透了的近海总算褪去妖色、重归百舸争流。',
    expectedCodes: ['FM0046', 'FM0052', 'FM0086', 'FM0096'],
    expectedRowIds: ['F46', 'F52', 'F86', 'F96'],
    rationale:
      '用“幽紫微光”“妖色褪去”“百舸争流”隐喻翡翠港紫光海藻发现(FM0046)、化验毒膏废液(FM0052)、销毁霜月散净化(FM0086)与来信称紫光消退航道复盛(FM0096)。',
  },
  {
    id: 'S-F12',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'multi_clue_reasoning',
    difficulty: 'hard',
    description: '多线索合围证据链：无货源汇票 + 火场熔毁半枚禽鸟蜡印 + 沉船防水铅筒六封亲笔信',
    currentInput:
      '三路铁证严丝合缝地咬死在同一位显贵身上：名下布坊长年白拿的南港巨款、烧毁密室灰堆里熔掉半边的禽鸟纹私印，再加上从暴风巨舰暗柜起出的防水铅筒里那六封分红指令。',
    expectedCodes: ['FM0053', 'FM0069', 'FM0085', 'FM0089'],
    expectedRowIds: ['F53', 'F69', 'F85', 'F89'],
    rationale:
      '拼合织布坊异常汇票(FM0053)、火场双头鹰蜡印残片(FM0069)、黑潮号防水铅筒六封密函(FM0085)与大殿呈证扳倒奥尔顿(FM0089)四条线索，隐藏全部人名地名。',
  },
  {
    id: 'S-F13',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体命运救赎暗指：因守底线被吊销执照的落魄旧船长舍身挡箭，终得洗冤换上体面制服举杯道别',
    currentInput:
      '当年只因不肯替黑心商团运违禁货便遭吊销执照、沦落酒馆买醉的老舵手，在暗洞里替恩人硬生生挨了一箭，如今终于洗脱旧污名、换上巡海官服举杯送别故友。',
    expectedCodes: ['FM0047', 'FM0065', 'FM0087'],
    expectedRowIds: ['F47', 'F65', 'F87'],
    rationale:
      '无任何角色与港城实名，凭命运救赎弧线定位霍恩落魄初遇(FM0047)、珊瑚岛挡弩负伤(FM0065)与平反出任海防巡查副官(FM0087)。',
  },
  {
    id: 'S-F14',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'implicit_causality',
    difficulty: 'hard',
    description: '跨事件战局推演：老舵手看透狂风封死东路预判绝路窄峡 -> 暗礁埋水下铁链锁舵 -> 飞索斩炉活捉巨盗',
    currentInput:
      '多亏那位熟悉洋流的老手提前算准狂风会封死东面外海、逼得走私巨船只能熄灯硬闯两壁夹峙的窄礁口，才能预先沉下铁链卡死船舵，好让人飞索登甲板一剑断炉活捉元凶。',
    expectedCodes: ['FM0076', 'FM0078', 'FM0083', 'FM0084'],
    expectedRowIds: ['F76', 'F78', 'F83', 'F84'],
    rationale:
      '规避霍恩、叶知秋、沈砚青、维克多、鬼哭峡、黑潮号等所有专有名词，纯靠四步海战因果链定位 FM0076 -> FM0078 -> FM0083 -> FM0084。',
  },
  {
    id: 'S-F15',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'long_span_comparison',
    difficulty: 'hard',
    description: '首尾呼应超长跨度对比：开篇宾客满堂却神色慌张落锁的封闭花室，终章风浪散尽后重新敞门迎客品白玫红茶',
    currentInput:
      '还记得故事开头那场夜宴吗？老管事曾神色紧绷地把偏厅花房死死锁上，生怕泄出半点风声；如今几番惊涛骇浪彻底过去，那扇尘封多年的玻璃门终于重新敞开，邀旧友同品初绽白玫与热茶。',
    expectedCodes: ['FM0002', 'FM0098'],
    expectedRowIds: ['F02', 'F98'],
    rationale:
      '横跨第2条(FM0002)到第98条(FM0098)的百年花房闭门与重开首尾呼应长跨度对照，规避“玫瑰庄园”“顾长明”“洛薇雅”“沈砚青”等实体词面。',
  },
  {
    id: 'S-F16',
    suite: 'stress',
    dataset: 'fantasy',
    category: 'emotional_subtext',
    difficulty: 'hard',
    description: '无实体终章浪漫暗指：碎裂两月终复流光溢彩的彩玻穹顶下，并肩看仲夏夜星雨划过立约共守晴空',
    currentInput:
      '那座曾在大战中崩碎、耗时两个月才重新拼回流光溢彩的彩玻穹顶终于拆了架子；仲夏夜里流星雨斜斜掠过高塔，两人并肩而立，轻声许诺往后风雨皆共守这片晴空。',
    expectedCodes: ['FM0099', 'FM0100', 'FM0040'],
    expectedRowIds: ['F99', 'F100', 'F40'],
    rationale:
      '无任何角色与机构实名，凭穹顶彩绘玻璃拨款修缮(FM0040) -> 竣工拆架(FM0099) -> 仲夏流星雨立约(FM0100)的情感与场景意象完成终章定位。',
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

function mapBenchmarkCasesToComparisonCases_ACU(
  cases: readonly BenchmarkQueryCase_ACU[],
  datasets?: { wasteland?: Record<string, any>; fantasy?: Record<string, any> },
): ComparisonQueryCase_ACU[] {
  const wastelandMap = buildRowIdToCodeMap_ACU(datasets?.wasteland ?? buildWastelandDataset_ACU());
  const fantasyMap = buildRowIdToCodeMap_ACU(datasets?.fantasy ?? buildFantasyMysteryDataset_ACU());

  return cases.map((tc: BenchmarkQueryCase_ACU): ComparisonQueryCase_ACU => {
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
 * 仅返回原有 30 条核心常规基准题（22 正例 + 8 闲聊反例），保持与旧口径兼容。
 */
export function buildCoreStandardComparisonQueryCases_ACU(
  datasets?: { wasteland?: Record<string, any>; fantasy?: Record<string, any> },
): ComparisonQueryCase_ACU[] {
  return mapBenchmarkCasesToComparisonCases_ACU(BENCHMARK_QUERY_CASES_ACU, datasets);
}

/**
 * 将「既有 30 条核心常规题 + 扩容 58 条长局常规/闲聊题」合并为 88 条常规与抗噪评测集
 * （常规结构化正例 68 题 + 纯闲聊抗噪反例 20 题），保留全部原始 ID 不破坏。
 */
export function buildStandardComparisonQueryCases_ACU(
  datasets?: { wasteland?: Record<string, any>; fantasy?: Record<string, any> },
): ComparisonQueryCase_ACU[] {
  return mapBenchmarkCasesToComparisonCases_ACU(
    [...BENCHMARK_QUERY_CASES_ACU, ...EXPANDED_STANDARD_QUERY_CASES_ACU],
    datasets,
  );
}

/**
 * 返回完整 120 题对比评测集：
 * - 常规结构化正例：68 题（废土 37 题 + 奇幻悬疑 31 题）
 * - 纯闲聊抗噪反例：20 题（废土 11 题 + 奇幻悬疑 9 题）
 * - 高难度加压正例：32 题（废土 16 题 + 奇幻悬疑 16 题，覆盖 6 大语义难点）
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

/**
 * `buildAllComparisonQueryCases_ACU` 的显式扩容语义别名（固定返回全量 120 题）。
 */
export const buildExpandedComparisonQueryCases_ACU = buildAllComparisonQueryCases_ACU;
