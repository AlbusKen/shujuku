import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildConfidencePool_ACU,
  clearConfidencePoolCache_ACU,
  CONFIDENCE_POOL_CACHE_MAX_ACU,
  getConfidencePoolCacheSize_ACU,
} from '../../../src/service/hybrid-algo-recall/confidence-pool-builder';
import {
  extractTableCorpus_ACU,
  parseLogicalDay_ACU,
} from '../../../src/service/hybrid-algo-recall/chronicle-extractor';
import { buildHybridAlgoQuery_ACU } from '../../../src/service/hybrid-algo-recall/query-builder';
import { runHybridAlgoRecall_ACU } from '../../../src/service/hybrid-algo-recall/scorer';
import { tokenizeTextForBm25_ACU } from '../../../src/service/hybrid-algo-recall/tokenizer';
import {
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
} from '../../fixtures/hybrid-algo-recall/benchmark-datasets';

describe('hybrid-algo-recall: confidence-pool-builder, extractor & tokenizer', () => {
  beforeEach(() => {
    clearConfidencePoolCache_ACU();
  });

  it('区分物理 rowOrder 与逻辑天数 parsedDay，兼容多模板表头别名', () => {
    expect(parseLogicalDay_ACU('第12天 傍晚')).toBe(12);
    expect(parseLogicalDay_ACU('第 三 日')).toBe(3);
    expect(parseLogicalDay_ACU('Day 25')).toBe(25);
    expect(parseLogicalDay_ACU('2026-03-15')).toBe(Math.floor(Date.UTC(2026, 2, 15) / 86400000));
    expect(parseLogicalDay_ACU('未知时段')).toBeNull();

    const wasteland = extractTableCorpus_ACU(buildWastelandDataset_ACU());
    expect(wasteland.rows.length).toBe(120);
    expect(wasteland.rows[0].rowOrder).toBe(0);
    expect(wasteland.rows[0].parsedDay).toBe(1);
    expect(wasteland.rows[1].rowOrder).toBe(1);
    expect(wasteland.rows[1].parsedDay).toBe(1);

    const fantasy = extractTableCorpus_ACU(buildFantasyMysteryDataset_ACU());
    expect(fantasy.rows.length).toBe(100);
    expect(fantasy.rows[0].parsedDay).toBe(Math.floor(Date.UTC(2026, 2, 1) / 86400000));
  });

  it('正确执行 L1 硬源(1.0 verified)、L2 软源晋升(0.55→0.85+)与别名并归', () => {
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chars: {
        uid: 'sheet_chars',
        name: '重要角色表',
        content: [
          ['row_id', '姓名', '别名'],
          ['1', '林建国', '林医生'],
        ],
      },
      sheet_big: {
        uid: 'sheet_big',
        name: '大总结',
        content: [
          ['row_id', '摘要'],
          ['1', '大总结表绝不能作为L1硬源实体'],
        ],
      },
      sheet_chronicle: {
        uid: 'sheet_chronicle',
        name: '纪要表',
        content: [
          ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
          ['r1', '第1天', '旧诊所', '林建国救治伤员', '老林给伤员包扎。', 'AM0001', '实体:林建国(老林),黑砂团,孤立词条 | 概念:伤病救治 | 重要度:high | 伏笔:无'],
          ['r2', '第2天', '北站', '黑砂团夜袭北站', '黑砂团在北站抢夺物资。', 'AM0002', '实体:黑砂团,老林 | 概念:冲突战斗 | 重要度:high | 伏笔:无'],
          ['r3', '第3天', '南门', '整理物资', '清点物资。', 'AM0003', '实体:黑砂团 | 概念:资源补给 | 重要度:normal | 伏笔:无'],
        ],
      },
    };

    const pool = buildConfidencePool_ACU(tableData);

    // L1 硬源：林建国 confidence = 1.0, verified，且归并了 L2 新发现别名「老林」
    const lin = pool.entitiesById.get('ent:林建国');
    expect(lin).toBeDefined();
    expect(lin!.confidence).toBe(1.0);
    expect(lin!.tier).toBe('verified');
    expect(lin!.source).toBe('merged');
    expect(pool.aliasToEntityId.get('林医生')).toBe('ent:林建国');
    expect(pool.aliasToEntityId.get('老林')).toBe('ent:林建国');

    // L2 软源在 >=2 条独立纪要复现：自动晋升 trusted (0.85~0.95)
    const heisha = pool.entitiesById.get('ent:黑砂团');
    expect(heisha).toBeDefined();
    expect(heisha!.tier).toBe('trusted');
    expect(heisha!.confidence).toBeGreaterThanOrEqual(0.85);
    expect(heisha!.confidence).toBeLessThanOrEqual(0.95);
    expect(heisha!.mentionCount).toBe(3);

    // L2 仅出现 1 次的实体保持 provisional (0.55)
    const isolated = pool.entitiesById.get('ent:孤立词条');
    expect(isolated).toBeDefined();
    expect(isolated!.tier).toBe('provisional');
    expect(isolated!.confidence).toBe(0.55);

    // 大总结表未被纳入 L1 硬源
    expect(pool.entitiesById.has('ent:大总结表绝不能作为L1硬源实体')).toBe(false);
  });

  it('仅保留共现 >= 2 且 PMI > 0 的 Top-8 1-hop 邻接边', () => {
    const pool = buildConfidencePool_ACU(buildWastelandDataset_ACU());
    const rustEdges = pool.cooccurrenceEdges.get('ent:铁锈帮') || [];
    expect(rustEdges.length).toBeGreaterThan(0);
    expect(rustEdges.length).toBeLessThanOrEqual(8);

    for (const edge of rustEdges) {
      expect(edge.cooccurrenceCount).toBeGreaterThanOrEqual(2);
      expect(edge.pmi).toBeGreaterThan(0);
      expect(edge.weight).toBeGreaterThan(0);
      expect(edge.weight).toBeLessThanOrEqual(1);
    }

    // 铁锈帮与韩烈、北货运站应建立高置信 1-hop 共现边
    const targets = rustEdges.map((e) => e.targetId);
    expect(targets).toContain('ent:韩烈');
    expect(targets).toContain('ent:北货运站');
  });

  it('删行或切换分支时指纹变化且零串台，LRU 缓存严格遵守 8 条上限', () => {
    const branchA = buildWastelandDataset_ACU();
    const poolA = buildConfidencePool_ACU(branchA);
    expect(poolA.entitiesById.has('ent:黑砂掠夺团')).toBe(true);

    // 分支 B 删除包含「黑砂掠夺团」的纪要行
    const branchB = JSON.parse(JSON.stringify(branchA));
    branchB.sheet_w_chronicle.content = branchB.sheet_w_chronicle.content.filter(
      (row: any[], idx: number) => idx === 0 || !String(row[7] || '').includes('黑砂掠夺团'),
    );
    const poolB = buildConfidencePool_ACU(branchB);
    expect(poolB.fingerprint).not.toBe(poolA.fingerprint);
    expect(poolB.entitiesById.has('ent:黑砂掠夺团')).toBe(false);

    // 验证有界 LRU 上限 8
    clearConfidencePoolCache_ACU();
    for (let i = 0; i < CONFIDENCE_POOL_CACHE_MAX_ACU + 4; i += 1) {
      const variant = JSON.parse(JSON.stringify(branchB));
      variant.sheet_w_chronicle.content.push([
        `X${i}`,
        `AM900${i}`,
        `第${40 + i}天`,
        '红杉营地',
        `测试分支变异${i}`,
        `测试内容${i}`,
        '',
        `实体:变异体${i} | 重要度:normal`,
      ]);
      buildConfidencePool_ACU(variant);
    }
    expect(getConfidencePoolCacheSize_ACU()).toBe(CONFIDENCE_POOL_CACHE_MAX_ACU);
  });

  it('分词器严格杜绝单字噪声、保留实体归并键与 2/3-gram 及字母数字编码', () => {
    const pool = buildConfidencePool_ACU(buildWastelandDataset_ACU());
    const tokens = tokenizeTextForBm25_ACU('老林的 KEY-07B 密钥卡在旧诊所吗？', pool);

    // 包含别名归并后的规范实体键
    expect(tokens).toContain('ent:林建国');
    expect(tokens).toContain('ent:旧诊所');
    // 包含保留编码
    expect(tokens).toContain('key-07b');
    // 严格零单字 CJK 噪声
    const singleCjk = tokens.filter((t) => /^[\u3400-\u9fff]$/.test(t));
    expect(singleCjk).toEqual([]);
  });

  it('长剧情按段落 IDF 限制词数，保留末段线索与三轮实体，别名重复提升权重', () => {
    const pool = buildConfidencePool_ACU(buildWastelandDataset_ACU());
    const query = (text: string) => buildHybridAlgoQuery_ACU({
      pool, currentInput: '', recentTurns: [
        { role: 'assistant', text: '旧诊所' },
        { role: 'assistant', text: '屋内' },
        { role: 'assistant', text },
      ],
    });
    const long = query(Array.from({ length: 200 }, (_, i) => `common key${i}`).join('\n'));
    expect(long.recentTurns).toHaveLength(3);
    expect(long.bm25TermWeights.has('common')).toBe(false);
    expect(long.bm25TermWeights.get('key199')).toBeGreaterThan(long.bm25TermWeights.get('key150')!);
    expect(long.bm25TermWeights.has('key0')).toBe(false);
    const weight = (text: string) => query(text).entityWeights.get('ent:林建国')!;
    expect(weight('屋内\n老林')).toBeGreaterThan(weight('老林\n屋内'));
    expect(weight('林建国\n老林')).toBeGreaterThan(weight('屋内\n老林'));
  });

  it('构建 Concept->Entity 与 Concept<->Concept 双向正向 PMI 边，并支持概念 1-hop 扩散与近轮正文噪声衰减', () => {
    const pool = buildConfidencePool_ACU(buildWastelandDataset_ACU());
    const conceptEdges = pool.cooccurrenceEdges.get('concept:伤病救治') || [];
    expect(conceptEdges.length).toBeGreaterThan(0);
    expect(conceptEdges.length).toBeLessThanOrEqual(12);
    for (const edge of conceptEdges) {
      expect(edge.cooccurrenceCount).toBeGreaterThanOrEqual(2);
      expect(edge.pmi).toBeGreaterThan(0);
      expect(edge.weight).toBeGreaterThan(0);
      expect(edge.weight).toBeLessThanOrEqual(1);
    }
    expect(conceptEdges.some((e) => e.targetKind === 'entity')).toBe(true);

    // 纯抽象主题概念查询（无显式实体）应通过 Concept->Entity/Concept 边激活图谱通道
    const conceptOnlyQuery = buildHybridAlgoQuery_ACU({
      currentInput: '背叛猜忌和秘密真相的情况怎样？',
      pool,
    });
    expect(conceptOnlyQuery.activeChannels.concept).toBe(true);
    expect(conceptOnlyQuery.activeChannels.graph).toBe(true);
    expect(conceptOnlyQuery.graphTargetWeights.size).toBeGreaterThan(0);

    // 无指代词时，长段近轮氛围正文的 BM25 词权应被大幅压低，不淹没本轮核心提问词
    const longProse =
      '黄昏的风卷着细沙掠过低矮的铁皮棚檐，发出断续而沉闷的呼啸。屋里只点着一盏昏黄的煤油小灯，灯芯在玻璃罩内微微晃动，将斑驳墙面拉出长短不一的斜影。桌角放着两只磕掉瓷边的搪瓷杯，空气中混着尘土与旧帆布的气味。';
    const noisyTurnQuery = buildHybridAlgoQuery_ACU({
      currentInput: '抗生素药箱在哪？',
      recentTurns: [{ role: 'assistant', text: longProse }],
      pool,
    });
    const proseTokenWeight = noisyTurnQuery.bm25TermWeights.get('煤油') ?? 0;
    const currentTokenWeight = noisyTurnQuery.bm25TermWeights.get('抗生') ?? 0;
    expect(currentTokenWeight).toBe(1);
    expect(proseTokenWeight).toBeGreaterThan(0);
    expect(proseTokenWeight).toBeLessThan(0.15);

    // 有明确回溯指代词时，近轮上下文保持更高指代权重
    const corefQuery = buildHybridAlgoQuery_ACU({
      currentInput: '当初那场争执后来怎么样了？',
      recentTurns: [{ role: 'user', text: '说起老林与药箱失窃的事，当时吵得很凶。' }],
      pool,
    });
    expect(corefQuery.hasCoreferenceCue).toBe(true);
    expect(corefQuery.entityWeights.get('ent:林建国')).toBeGreaterThanOrEqual(0.7);
  });

  it('只加分不扣分实体焦点权重、单路多实体门控（D4）、条件伏笔加分（D6）与主题层去误触（D7）', () => {
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: {
        uid: 'sheet_chronicle',
        name: '纪要表',
        content: [
          ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
          [
            'r1',
            '第1天',
            '旧港',
            '沈青在旧港发现异常暗号',
            '沈青夜巡旧港发现木箱暗记。',
            'AM0001',
            '实体:沈青[主],旧港 | 概念:探索线索 | 重要度:high | 伏笔:木箱暗记',
          ],
          [
            'r2',
            '第2天',
            '茶楼',
            '沈青与顾宁在茶楼核对木箱暗记',
            '沈青与顾宁核对旧港木箱暗记并锁定来源。',
            'AM0002',
            '实体:沈青[主],顾宁[主],茶楼 | 概念:探索线索 | 重要度:high | 伏笔:无',
          ],
          [
            'r3',
            '第3天',
            '茶楼',
            '茶楼日常饮茶提及沈青',
            '众人闲谈时顺带提起沈青曾在旧港值夜。',
            'AM0003',
            '实体:茶楼[主],沈青[次] | 概念:关系情感 | 重要度:normal | 伏笔:无',
          ],
        ],
      },
    };

    const pool = buildConfidencePool_ACU(tableData);
    const meta2 = pool.rowMetaByRowId.get('r2')!;
    expect(meta2.entityRoles).toMatchObject({
      'ent:沈青': 'focal',
      'ent:顾宁': 'focal',
    });

    // D6：查询命中「木箱暗记」时 r1 的伏笔加分生效，高于无伏笔的 r2；查询不涉及伏笔时 r1 不再无条件 +0.15
    const recallWithHook = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '沈青和顾宁核对木箱暗记的事',
      config: { resultCount: 2, recentFixedCount: 0 },
    });
    expect(recallWithHook.rankedRowIds[0]).toBe('r2');
    const c1Hit = recallWithHook.candidates.find((c) => c.rowId === 'r1')!;
    const c2Hit = recallWithHook.candidates.find((c) => c.rowId === 'r2')!;
    expect(c1Hit.priorScore).toBeGreaterThan(c2Hit.priorScore);

    const recallNoHook = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '沈青在茶楼喝茶的事',
      config: { resultCount: 2, recentFixedCount: 0 },
    });
    const c1Miss = recallNoHook.candidates.find((c) => c.rowId === 'r1')!;
    const c2Miss = recallNoHook.candidates.find((c) => c.rowId === 'r2')!;
    expect(c1Miss.priorScore).toBeLessThan(c2Miss.priorScore);

    // 只加分不扣分硬性验证：[次] 实体保底权重 1.0 不低于无标记显式实体，[主] 实体温和高于 1.0
    const additiveTable = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: {
        uid: 'sheet_chronicle',
        name: '纪要表',
        content: [
          ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
          [
            'a1',
            '第1天',
            '北港',
            '记录条目甲',
            '记录条目甲正文内容。',
            'AM0001',
            '实体:北港[主],林默[次] | 概念:探索线索 | 重要度:normal | 伏笔:无',
          ],
          [
            'a2',
            '第1天',
            '北港',
            '记录条目乙',
            '记录条目乙正文内容。',
            'AM0002',
            '实体:北港[主],林默 | 概念:探索线索 | 重要度:normal | 伏笔:无',
          ],
          [
            'a3',
            '第1天',
            '北港',
            '记录条目丙',
            '记录条目丙正文内容。',
            'AM0003',
            '实体:林默[主],北港 | 概念:探索线索 | 重要度:normal | 伏笔:无',
          ],
        ],
      },
    };
    const additiveRecall = runHybridAlgoRecall_ACU({
      tableData: additiveTable,
      currentInput: '林默',
      config: { resultCount: 3, recentFixedCount: 0 },
    });
    const scoreSecondary = additiveRecall.candidates.find((c) => c.rowId === 'a1')!.entityScore;
    const scoreUnmarked = additiveRecall.candidates.find((c) => c.rowId === 'a2')!.entityScore;
    const scoreFocal = additiveRecall.candidates.find((c) => c.rowId === 'a3')!.entityScore;
    expect(scoreSecondary).toBeGreaterThan(0);
    expect(scoreSecondary).toBe(scoreUnmarked);
    expect(scoreFocal).toBeGreaterThan(scoreUnmarked);
    expect(scoreFocal / scoreUnmarked).toBeLessThanOrEqual(1.1);

    // D4 & D5：纯高频人名重合无事件命中时分数受弱关联上限约束，且补位优先按查询共享度而非无关重要度
    const d4d5Rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    for (let i = 1; i <= 12; i += 1) {
      if (i === 1) {
        d4d5Rows.push([
          'n1',
          '第1天',
          '书房',
          '寒冬与槐莳在书房拆解星象罗盘密码',
          '寒冬与槐莳在书房核对星象罗盘上的古代密码刻度。',
          'AM0001',
          '实体:寒冬,槐莳 | 概念:秘密真相 | 重要度:normal | 伏笔:无',
        ]);
      } else if (i === 2) {
        d4d5Rows.push([
          'n2',
          '第2天',
          '北境',
          '无关远程里程碑战役',
          '远方军团在北境冰原击退寒潮兽群。',
          'AM0002',
          '实体:远方军团,北境冰原 | 概念:冲突对抗 | 重要度:milestone | 伏笔:寒潮源头',
        ]);
      } else {
        d4d5Rows.push([
          `n${i}`,
          `第${i}天`,
          '大厅',
          `寒冬与槐莳日常散步第${i}次`,
          `寒冬和槐莳在大厅闲逛买零食看风景，聊了会儿无关琐事第${i}回。`,
          `AM${String(i).padStart(4, '0')}`,
          '实体:寒冬,槐莳 | 概念:日常杂务 | 重要度:normal | 伏笔:无',
        ]);
      }
    }
    const d4d5Table = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: d4d5Rows },
    };
    const d4d5Recall = runHybridAlgoRecall_ACU({
      tableData: d4d5Table,
      currentInput: '寒冬和槐莳关于星象罗盘密码的秘密真相',
      config: { resultCount: 10, recentFixedCount: 0 },
    });
    const eventHit = d4d5Recall.candidates.find((c) => c.rowId === 'n1')!;
    const nameOnly = d4d5Recall.candidates.find((c) => c.rowId === 'n3')!;
    const unrelatedMilestone = d4d5Recall.candidates.find((c) => c.rowId === 'n2')!;
    expect(d4d5Recall.rankedRowIds[0]).toBe('n1');
    expect(nameOnly.boostedRelevance).toBeLessThanOrEqual(0.28);
    expect(eventHit.finalScore).toBeGreaterThan(nameOnly.finalScore + 0.1);
    // D5：与当前查询共享人物的补位行（n3..n12）排在零共享的无关里程碑行（n2）之前
    expect(nameOnly.finalScore).toBeGreaterThan(unrelatedMilestone.finalScore);
    expect(d4d5Recall.rankedRowIds).not.toContain('n2');

    // D7：修正误触词条（「告别」「防备」不再误触发主题概念槽）
    const d7Pool = buildConfidencePool_ACU(d4d5Table);
    expect(d7Pool.termToConceptIds.has('告别')).toBe(false);
    expect(d7Pool.termToConceptIds.has('防备')).toBe(false);
    expect(d7Pool.conceptsById.has('concept:资源补给')).toBe(false);
    expect(d7Pool.conceptsById.has('concept:伤病救治')).toBe(false);
  });

  it('近期固定窗口默认跳过最新 1 条、保底倒数第 2/3 条，支持小池边界兜底，且非闲聊查询严格填满 resultCount', () => {
    const rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    for (let i = 1; i <= 25; i += 1) {
      const special =
        i === 3
          ? { summary: '地下室发现密封铜匣与密信', text: '阿宁在旧库房地砖下撬出密封铜匣与火漆密信。', tag: '实体:阿宁,铜匣 | 概念:秘密真相 | 重要度:high | 伏笔:铜匣密码' }
          : i === 25
            ? { summary: '码头钟声敲响启航仪式', text: '蒸汽货轮在码头鸣笛启航，船长宣读航行公约。', tag: '实体:蒸汽货轮,船长 | 概念:生死转折 | 重要度:normal | 伏笔:无' }
            : { summary: `日常巡查记录第${i}幕`, text: `营地第${i}天平静度过，值班人员例行交接。`, tag: `实体:值班员${i} | 概念:日常杂务${i} | 重要度:low | 伏笔:无` };
      rows.push([
        `r${i}`,
        `第${i}天`,
        i === 3 ? '旧库房' : i === 25 ? '码头' : '营地',
        special.summary,
        special.text,
        `AM${String(i).padStart(4, '0')}`,
        special.tag,
      ]);
    }
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows },
    };

    // 1. 默认 recentFixedCount=2, recentSkipLatestCount=1：固定 r23、r24，跳过最新 r25，并填满 20 条
    const resNormal = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '阿宁找到的密封铜匣和密信后来怎样了？',
    });
    expect(resNormal.belowThreshold).toBe(false);
    expect(resNormal.recentFixedRowIds).toEqual(['r23', 'r24']);
    expect(resNormal.selectedRowIds.length).toBe(20);
    expect(resNormal.rankedRowIds.length).toBe(18);
    expect(resNormal.selectedRowIds).toContain('r3');
    expect(resNormal.candidates.find((c) => c.rowId === 'r24')!.selectionReason).toBe('recent_fixed');
    expect(resNormal.candidates.find((c) => c.rowId === 'r25')!.selectionReason).not.toBe('recent_fixed');

    // 2. 最新第 1 条 r25 不硬排除：本轮直接询问码头启航时凭高分入选 ranked
    const resLatest = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '码头蒸汽货轮启航仪式上船长宣读了什么公约？',
    });
    expect(resLatest.recentFixedRowIds).toEqual(['r23', 'r24']);
    expect(resLatest.rankedRowIds).toContain('r25');
    expect(resLatest.selectedRowIds).toContain('r25');
    expect(resLatest.selectedRowIds.length).toBe(20);

    // 3. 纯闲聊不误触发 Stage 1/2 相关性膨胀，但仍通过先验+MMR 兜底补位严格填满 resultCount=20（绝不退化为 2 条）
    const resChitchat = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '嗯，今天天气真不错，先歇会儿吧。',
    });
    expect(resChitchat.belowThreshold).toBe(false);
    expect(resChitchat.recentFixedRowIds).toEqual(['r23', 'r24']);
    expect(resChitchat.rankedRowIds.length).toBe(18);
    expect(resChitchat.selectedRowIds.length).toBe(20);
    expect(new Set(resChitchat.selectedRowIds).size).toBe(20);
    // 高显著度+未解伏笔行 r3 在先验兜底中排在首位，且所有非保底行均未误穿 minRelevance=0.18
    expect(resChitchat.rankedRowIds[0]).toBe('r3');
    expect(
      resChitchat.candidates.every((c) => c.coreRelevance < 0.18),
    ).toBe(true);

    // 4. 边界安全：recentSkipLatestCount 超过总行数或池受限时绝不越界崩溃
    const resEdgeSkip = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '阿宁的密封铜匣',
      config: { resultCount: 5, recentFixedCount: 2, recentSkipLatestCount: 99 },
    });
    expect(resEdgeSkip.recentFixedRowIds).toEqual([]);
    expect(resEdgeSkip.selectedRowIds.length).toBe(5);
    expect(resEdgeSkip.selectedRowIds).toContain('r3');

    const smallPoolTable = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows.slice(0, 4) }, // 3 rows
    };
    const resTight = runHybridAlgoRecall_ACU({
      tableData: smallPoolTable,
      currentInput: '阿宁的密封铜匣',
      config: { resultCount: 2, recentFixedCount: 3, recentSkipLatestCount: 1 },
    });
    expect(resTight.recentFixedRowIds).toEqual(['r1', 'r2']);
    expect(resTight.selectedRowIds.length).toBe(2);
  });

  it('纯数学优化验证：长查询 BM25F 不饱和且凸显高 IDF 精准词、1-hop Hub 节点抑制、df=1 细概念不稀释基础概念槽', () => {
    const rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    for (let i = 1; i <= 24; i += 1) {
      const isPinpoint = i === 4;
      const isEmotion = i === 7;
      const isSpecificPair = i === 10 || i === 11;
      const hubTag = i <= 16 ? '主角甲,' : ''; // dfRatio = 16/24 = 66.7% > 45%
      const pairTag = isSpecificPair ? '专员乙,铁匣,' : '';
      const singletons = Array.from({ length: 10 }, (_, k) => `细概念_${i}_${k}`).join(',');
      const summary = isPinpoint
        ? '破译暗码获取古琴线索'
        : isEmotion
          ? '两人拌嘴吃醋后坦白心意'
          : isSpecificPair
            ? '专员乙核验铁匣封印'
            : `长途跋涉记录第${i}段`;
      const text = isPinpoint
        ? '主角甲在旧书店翻出暗码手抄本，查到古琴琴身刻有暗记。'
        : isEmotion
          ? '夜色下两人因误会吃醋拌嘴，随后相拥坦白心意化解隔阂。'
          : isSpecificPair
            ? '专员乙在仓库查验铁匣，发现双层夹板里的旧档案。'
            : `队伍继续在山谷与营地之间推进，清点装备与补给，商议后续行动方案与路线安排，记录第${i}段常规行程细节。`;
      const conceptTag = isEmotion
        ? `关系情感,${singletons}`
        : `探索线索,${singletons}`;
      rows.push([
        `m${i}`,
        `第${i}天`,
        '城郊',
        summary,
        text,
        `AM${String(i).padStart(4, '0')}`,
        `实体:${hubTag}${pairTag}角色${i} | 概念:${conceptTag} | 重要度:normal | 伏笔:无`,
      ]);
    }
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows },
    };
    const pool = buildConfidencePool_ACU(tableData);

    // 1. 1-hop Hub 抑制：高 DF 主角甲（66.7%）的扩散目标权重远低于低 DF 专员乙（8.3%）
    const qHub = buildHybridAlgoQuery_ACU({ currentInput: '主角甲在哪里？', pool });
    const qSpec = buildHybridAlgoQuery_ACU({ currentInput: '专员乙在哪里？', pool });
    const maxHubGraphW = Math.max(0, ...qHub.graphTargetWeights.values());
    const specTargetW = qSpec.graphTargetWeights.get('ent:铁匣') ?? 0;
    expect(specTargetW).toBeGreaterThan(maxHubGraphW * 2);

    // 2. 长查询 BM25F 不饱和：300+ 字长输入中无关长纪要不饱和到 0.8+，精准高 IDF 词（古琴/暗码）稳居首位
    const longQuery =
      '队伍继续在山谷与营地之间推进并清点装备与补给，商议后续行动方案与路线安排，整理各项行程细节与物资清单，顺便回顾沿途经过的营地状态与人员分工情况，同时主角甲想起了之前在旧书店查到的古琴与暗码手抄本，打算核对琴身暗记。' +
      '大家沿着山道继续商议接下来的常规行动计划、补给分配、夜间值守与撤离路线安排，确保各方人员配合顺畅无误。';
    const longRes = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: longQuery,
      config: { resultCount: 5, recentFixedCount: 0 },
    });
    const pinpoint = longRes.candidates.find((c) => c.rowId === 'm4')!;
    const bgDocs = longRes.candidates.filter((c) => c.rowId !== 'm4' && c.rowId !== 'm7');
    const medianBgBm25 = bgDocs.map((c) => c.bm25Score).sort((a, b) => a - b)[Math.floor(bgDocs.length / 2)];
    expect(medianBgBm25).toBeLessThan(0.5);
    expect(pinpoint.bm25Score).toBeGreaterThan(medianBgBm25 + 0.15);
    expect(longRes.rankedRowIds[0]).toBe('m4');

    // 3. df=1 细概念不稀释基础主题槽：m7 挂了 10 个 df=1 动态细概念，匹配「关系情感」仍有效命中且排首位（同时受 D7 基础槽上限约束）
    const emoRes = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '她是不是吃醋赌气了，两人之间到底是什么心意？',
      config: { resultCount: 5, recentFixedCount: 0 },
    });
    const emoCand = emoRes.candidates.find((c) => c.rowId === 'm7')!;
    expect(emoCand.conceptScore).toBeGreaterThan(0.18);
    expect(emoCand.conceptScore).toBeLessThanOrEqual(0.25);
    expect(emoRes.rankedRowIds[0]).toBe('m7');

    // 4. 直接查询 df=1 动态细概念本身时仍可精准命中（不因剔除基础范数而丢召回）
    const singletonRes = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '细概念_7_0',
      config: { resultCount: 5, recentFixedCount: 0 },
    });
    expect(singletonRes.candidates.find((c) => c.rowId === 'm7')!.conceptScore).toBeGreaterThan(0.4);
  });

  it('单高频基础概念槽低维余弦平滑与置信上限：不产生 0.95+ 虚高余弦压倒实打实的实体/BM25 命中', () => {
    const rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    // 构造 20 行语料，其中 12 行（dfRatio=60%）均含高频基础概念槽「关系情感」
    for (let i = 1; i <= 20; i += 1) {
      if (i === 5) {
        // 真正相关的目标行：实体「陈岚」+ BM25 词「石桥告别」+ 复现概念，且含其他核心概念
        rows.push([
          'g5',
          '第5天',
          '石桥',
          '陈岚在石桥前告别并移交密档',
          '陈岚在石桥前喊停众人，与主角拥抱告别后交出密档独自离去。',
          'AM0005',
          '实体:陈岚[主],石桥 | 概念:关系情感,秘密真相,生死转折 | 重要度:high | 伏笔:密档去向',
        ]);
      } else if (i === 18) {
        // 干扰行：只挂了单个高 DF 基础概念槽「关系情感」+ 多个 df=1 细概念，且无实体命中
        rows.push([
          'g18',
          '第18天',
          '旧仓库',
          '沈墨在旧仓库整理器具后相拥脱困',
          '沈墨独自困守旧仓库多日，同伴现身相救后二人相拥离开。',
          'AM0018',
          '实体:沈墨[主],旧仓库 | 概念:关系情感,旧仓库枯坐,器具清点,脱困离场 | 重要度:high | 伏笔:无',
        ]);
      } else {
        const hasBaseEmotion = i <= 12;
        rows.push([
          `g${i}`,
          `第${i}天`,
          '城区',
          `城区常规记事第${i}幕`,
          `第${i}天城区正常运转，成员完成例行交接与巡检。`,
          `AM${String(i).padStart(4, '0')}`,
          `实体:配角${i}[主] | 概念:${hasBaseEmotion ? '关系情感,' : ''}探索线索 | 重要度:normal | 伏笔:无`,
        ]);
      }
    }

    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows },
    };

    const res = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '陈岚当初在石桥前告别的事，以及大家之间的私人感情与关系',
      config: { resultCount: 5, recentFixedCount: 0 },
    });

    const target = res.candidates.find((c) => c.rowId === 'g5')!;
    const genericDistractor = res.candidates.find((c) => c.rowId === 'g18')!;

    // 仅命中单个高 DF 基础概念槽「关系情感」的干扰行，conceptScore 必须受温和平滑与上限保护，绝不出现 0.95+ 虚高余弦
    expect(genericDistractor.conceptScore).toBeGreaterThan(0);
    expect(genericDistractor.conceptScore).toBeLessThan(0.65);
    // 实打实命中实体 + BM25 的目标行必须稳稳排在纯高频基础概念干扰行之前
    expect(target.finalScore).toBeGreaterThan(genericDistractor.finalScore);
    expect(res.rankedRowIds[0]).toBe('g5');
  });

  it('足额召回兜底保证（35 行、resultCount=20）：闲聊短句、空输入、无直接实体长句+富实体近轮上下文、超高阈值均严格返回 20 条且无重复', () => {
    const rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    for (let i = 1; i <= 35; i += 1) {
      if (i === 4) {
        rows.push([
          'q4',
          '第4天',
          '地下档案室',
          '发现加密青铜罗盘与硫磺配方',
          '队员在地下档案室石缝里翻出刻满星纹的青铜罗盘与一张旧硫磺火药配方手稿。',
          'AM0004',
          '实体:地下档案室 | 概念:探索线索 | 重要度:milestone | 伏笔:青铜罗盘机关',
        ]);
      } else if (i === 12) {
        rows.push([
          'q12',
          '第12天',
          '北境关隘',
          '北境关隘决战与盟约重签',
          '沈烈与林建国在北境关隘击退黑砂掠夺团并重签防务盟约。',
          'AM0012',
          '实体:沈烈[主],林建国[主],黑砂掠夺团,北境关隘 | 概念:冲突战斗,交易承诺 | 重要度:high | 伏笔:掠夺团残部',
        ]);
      } else if (i >= 28 && i <= 32) {
        rows.push([
          `q${i}`,
          `第${i}天`,
          '旧诊所',
          `林建国与沈烈在旧诊所整备医疗物资第${i}次`,
          `林建国在旧诊所清点绷带，沈烈与黑砂掠夺团旧部核对防线伤员情况。`,
          `AM${String(i).padStart(4, '0')}`,
          '实体:林建国,沈烈,旧诊所,黑砂掠夺团 | 概念:伤病救治,冲突战斗 | 重要度:normal | 伏笔:无',
        ]);
      } else {
        rows.push([
          `q${i}`,
          `第${i}天`,
          '营地外围',
          `营地日常杂务与值守记录第${i}幕`,
          `第${i}天营地各组按例值守换班，修补棚顶并登记柴火余量。`,
          `AM${String(i).padStart(4, '0')}`,
          `实体:值守员${i} | 概念:日常杂务${i} | 重要度:low | 伏笔:无`,
        ]);
      }
    }
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows },
    };

    const richRecentTurns = [
      { role: 'user', text: '林建国刚才在旧诊所和沈烈谈起黑砂掠夺团的伤病救治与冲突战斗。' },
      { role: 'assistant', text: '沈烈点头表示旧诊所的伤病救治物资已经就位，林建国随后去核对防务清单。' },
    ];

    const assertFullQuota20 = (res: ReturnType<typeof runHybridAlgoRecall_ACU>, label: string) => {
      expect(res.belowThreshold, label).toBe(false);
      expect(res.totalRowCount, label).toBe(35);
      expect(res.selectedRows.length, label).toBe(20);
      expect(res.selectedRowIds.length, label).toBe(20);
      expect(res.recentFixedRowIds, label).toEqual(['q33', 'q34']);
      expect(res.rankedRowIds.length, label).toBe(18);
      expect(new Set(res.selectedRowIds).size, label).toBe(20);
      // 严格按时间行序升序输出
      for (let i = 1; i < res.selectedRows.length; i += 1) {
        expect(res.selectedRows[i].rowOrder, label).toBeGreaterThan(res.selectedRows[i - 1].rowOrder);
      }
      const selectedCount = res.candidates.filter((c) => c.selected).length;
      const unselected = res.candidates.filter((c) => !c.selected);
      expect(selectedCount, label).toBe(20);
      expect(unselected.length, label).toBe(15);
      for (const c of res.candidates) {
        if (c.selected) {
          expect(['recent_fixed', 'ranked'], label).toContain(c.selectionReason);
        } else {
          expect(['cutoff', 'filtered_out'], label).toContain(c.selectionReason);
        }
      }
    };

    // ① 纯闲聊短句（嗯 / 好的 / 继续）
    for (const shortChitchat of ['嗯', '好的', '继续']) {
      const res = runHybridAlgoRecall_ACU({
        tableData,
        config: { resultCount: 20 },
        currentInput: shortChitchat,
        recentTurns: richRecentTurns,
      });
      expect(res.query.isLowInformationChitchat).toBe(true);
      assertFullQuota20(res, `chitchat:${shortChitchat}`);
      // 用户没有提供线索时，前文剧情仍能独立驱动召回。
      expect(res.query.recentScale).toBe(1);
      expect(res.candidates.some((c) => c.coreRelevance >= 0.18)).toBe(true);
    }

    // ② 空输入 ""
    const emptyRes = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '',
    });
    assertFullQuota20(emptyRes, 'emptyInput');
    // 全员无相关性分时按 priorScore（milestone/high + openHooks + recency）优先补位
    expect(emptyRes.rankedRowIds.slice(0, 2)).toEqual(['q4', 'q12']);

    // ③ 无直接实体/概念命中的自然语言长句 + 近 2 轮富实体上下文
    const noDirectEntityLong = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '晚风吹过走廊的时候大家顺手把晾在窗台上的湿衣服收进屋里叠好放进柜子',
      recentTurns: richRecentTurns,
    });
    expect(noDirectEntityLong.query.recentScale).toBe(1);
    assertFullQuota20(noDirectEntityLong, 'noDirectEntityLong');

    // ④ 极高门槛 minRelevance: 0.99 & minFinalScore: 0.99
    const extremeThreshold = runHybridAlgoRecall_ACU({
      tableData,
      currentInput: '林建国在旧诊所和沈烈核对伤员',
      config: {
        resultCount: 20,
        minRelevance: 0.99,
        minFinalScore: 0.99,
      },
    });
    assertFullQuota20(extremeThreshold, 'extremeThreshold');
  });

  it('前文实体与本轮强 BM25 命中同时进入召回；无前文时精确匹配排第一', () => {
    const rows: (string | null)[][] = [
      ['row_id', '时间跨度', '地点', '概览', '纪要', '编码索引', '召回标签'],
    ];
    for (let i = 1; i <= 30; i += 1) {
      if (i === 3) {
        // 早期目标行：仅通过本轮自然语言 BM25 关键词（青铜罗盘 / 松脂竹简刻度）命中，不含近轮实体/概念
        rows.push([
          'd3',
          '第3天',
          '偏僻石窟',
          '藏匿青铜罗盘与松脂竹简刻度',
          '探路队在偏僻石窟暗匣里留下一具青铜罗盘和一份旧松脂竹简刻度表。',
          'AM0003',
          '实体:探路队 | 概念:器物封存 | 重要度:normal | 伏笔:无',
        ]);
      } else if (i >= 22 && i <= 27) {
        // 近期干扰行：富含近 2 轮上下文提到的实体与概念，并挂接未在近轮出现的共现邻居「铁门岗哨」以点亮 1-hop 图谱通道
        rows.push([
          `d${i}`,
          `第${i}天`,
          '旧诊所',
          `林建国与周衡在旧诊所救治伤员第${i}幕`,
          `林建国和周衡在旧诊所给伤员包扎换药，商议抵御黑砂团突袭铁门岗哨的医疗与防务方案。`,
          `AM${String(i).padStart(4, '0')}`,
          '实体:林建国[主],周衡[主],旧诊所,黑砂团,铁门岗哨 | 概念:伤病救治,冲突战斗 | 重要度:high | 伏笔:防务缺口',
        ]);
      } else {
        rows.push([
          `d${i}`,
          `第${i}天`,
          '营地',
          `营地常规记录第${i}日`,
          `第${i}天营地平静无事，成员轮换值勤并整理日常器具。`,
          `AM${String(i).padStart(4, '0')}`,
          `实体:队员${i} | 概念:常规值勤${i} | 重要度:low | 伏笔:无`,
        ]);
      }
    }
    const tableData = {
      mate: { type: 'chatSheets', version: 1 },
      sheet_chronicle: { uid: 'sheet_chronicle', name: '纪要表', content: rows },
    };

    const res = runHybridAlgoRecall_ACU({
      tableData,
      config: { resultCount: 20 },
      currentInput: '翻开木匣细看青铜罗盘与松脂竹简刻度并抄录在纸页上',
      recentTurns: [
        { role: 'user', text: '林建国和周衡刚才还在旧诊所讨论黑砂团突袭后的伤病救治和冲突战斗。' },
        { role: 'assistant', text: '周衡把绷带放回旧诊所药柜，提醒林建国留心黑砂团动向。' },
      ],
    });

    // 本轮没有直接实体或概念也不压低前文；同时点亮 entity/concept/graph/bm25 四路
    expect(res.query.recentScale).toBe(1);
    expect(res.query.isLowInformationChitchat).toBe(false);
    expect(res.query.activeChannels).toEqual({
      entity: true,
      bm25: true,
      concept: true,
      graph: true,
    });

    // 仍严格足额召回 20 条
    expect(res.belowThreshold).toBe(false);
    expect(res.selectedRows.length).toBe(20);

    const target = res.candidates.find((c) => c.rowId === 'd3')!;
    const distractor = res.candidates.find((c) => c.rowId === 'd27')!;

    // 前文也构成独立线索；本轮强 BM25 命中仍须过线并入选。
    expect(target.bm25Score).toBeGreaterThan(0.35);
    expect(target.coreRelevance).toBeGreaterThanOrEqual(0.25);
    expect(distractor.entityScore).toBeGreaterThan(0);
    const direct = runHybridAlgoRecall_ACU({ tableData, currentInput: res.query.currentInput, config: { resultCount: 20 } });
    expect(direct.rankedRowIds[0]).toBe('d3');
    expect(res.selectedRowIds).toContain('d3');
  });
});
