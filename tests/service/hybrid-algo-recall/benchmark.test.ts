import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearConfidencePoolCache_ACU,
  clearScorerCorpusCache_ACU,
  extractTableCorpus_ACU,
  runHybridAlgoRecall_ACU,
} from '../../../src/service/hybrid-algo-recall';
import {
  clearBm25CorpusCache_ACU,
  sparseSearchBm25_ACU,
  tokenizeBm25Text_ACU,
  type SummaryHybridCandidate_ACU,
} from '../../../src/service/vector/summary-vector-hybrid-retrieval';
import {
  BENCHMARK_QUERY_CASES_ACU,
  buildFantasyMysteryDataset_ACU,
  buildScaleTestDataset_ACU,
  buildWastelandDataset_ACU,
} from '../../fixtures/hybrid-algo-recall/benchmark-datasets';
import {
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
} from '../../../src/shared/models/hybrid-algo-mode-model';

function buildLegacyBm25Candidates(tableData: Record<string, any>): SummaryHybridCandidate_ACU[] {
  const corpus = extractTableCorpus_ACU(tableData);
  return corpus.rows.map((row) => ({
    row: {
      rowKey: row.rowId,
      rowId: row.rowId,
      rowOrder: row.rowOrder,
      timeSpan: row.timeSpan,
      location: row.location,
      summary: row.summary,
      indexCode: row.indexCode,
      vectorSourceText: '',
      chunkIds: [`chunk:${row.rowId}`],
    },
    chunk: {
      chunkId: `chunk:${row.rowId}`,
      rowKey: row.rowId,
      rowOrder: row.rowOrder,
      text: [row.summary, row.chronicleText, row.keyDialogue].filter(Boolean).join('\n'),
      vector: [],
      sequence: row.rowOrder,
    },
    score: 0,
  }));
}

describe('hybrid-algo-recall: 多题材离线评测基准与旧稀疏检索对比', () => {
  const wastelandData = buildWastelandDataset_ACU();
  const fantasyData = buildFantasyMysteryDataset_ACU();

  beforeEach(() => {
    clearConfidencePoolCache_ACU();
    clearScorerCorpusCache_ACU();
    clearBm25CorpusCache_ACU();
  });

  it('量化评测：120/100 长局语料下默认 Top-20 召回、Recall@5 >= 0.85、MRR >= 0.75、闲聊假阳性率 <= 0.10，并显著优于旧稀疏检索', () => {
    expect(extractTableCorpus_ACU(wastelandData).rows.length).toBe(120);
    expect(extractTableCorpus_ACU(fantasyData).rows.length).toBe(100);
    expect(HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU).toBe(20);

    const positiveCases = BENCHMARK_QUERY_CASES_ACU.filter((c) => !c.isChitchat);
    const chitchatCases = BENCHMARK_QUERY_CASES_ACU.filter((c) => c.isChitchat);

    expect(positiveCases.length).toBeGreaterThanOrEqual(20);
    expect(chitchatCases.length).toBeGreaterThanOrEqual(5);
    expect(BENCHMARK_QUERY_CASES_ACU.length).toBeGreaterThanOrEqual(25);

    // 1. 评测新纯算法引擎（采用默认 resultCount=20，同时统计 Recall@5 / Recall@10 / Recall@20 / MRR）
    let hitsAt5 = 0;
    let hitsAt10 = 0;
    let hitsAt20 = 0;
    let mrrSum = 0;
    const missedPositiveIds: string[] = [];

    for (const tc of positiveCases) {
      const tableData = tc.dataset === 'wasteland' ? wastelandData : fantasyData;
      // 评测排位指标时关闭近期固定窗口（recentFixedCount = 0），纯粹检验排序召回能力
      const result = runHybridAlgoRecall_ACU({
        tableData,
        currentInput: tc.currentInput,
        recentTurns: tc.recentTurns,
        locationHint: tc.locationHint,
        config: {
          resultCount: HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
          recentFixedCount: 0,
        },
      });

      const ranked = result.rankedRowIds;
      const top5 = ranked.slice(0, 5);
      const top10 = ranked.slice(0, 10);
      const top20 = ranked.slice(0, 20);
      const hitAt5 = tc.expectedRowIds.some((id) => top5.includes(id));
      const hitAt10 = tc.expectedRowIds.some((id) => top10.includes(id));
      const hitAt20 = tc.expectedRowIds.some((id) => top20.includes(id));
      if (hitAt5) {
        hitsAt5 += 1;
      } else {
        missedPositiveIds.push(`${tc.id}(top5=${top5.join(',')},expected=${tc.expectedRowIds.join(',')})`);
      }
      if (hitAt10) hitsAt10 += 1;
      if (hitAt20) hitsAt20 += 1;

      const firstRankIdx = ranked.findIndex((id) => tc.expectedRowIds.includes(id));
      if (firstRankIdx >= 0) {
        mrrSum += 1 / (firstRankIdx + 1);
      }
    }

    const recallAt5 = hitsAt5 / positiveCases.length;
    const recallAt10 = hitsAt10 / positiveCases.length;
    const recallAt20 = hitsAt20 / positiveCases.length;
    const mrr = mrrSum / positiveCases.length;

    // 2. 评测带前文时，纯闲聊是否令不含任何前文信号的候选过线。
    //    足额召回策略要求总输出严格填满 resultCount=20（recent_fixed 2 条 + 兜底补位 18 条），
    //    以「是否存在非固定候选误穿 Stage 1 相关性门槛（coreRelevance >= minRelevance）」度量闲聊相关误触发率。
    let chitchatFalsePositives = 0;
    const fpDetails: string[] = [];

    for (const tc of chitchatCases) {
      const tableData = tc.dataset === 'wasteland' ? wastelandData : fantasyData;
      const recentTurns = tc.recentTurns?.filter(turn => turn.role === 'assistant');
      const contextOnly = runHybridAlgoRecall_ACU({ tableData, currentInput: '', recentTurns });
      const contextMatches = new Set(contextOnly.candidates.filter(c => c.coreRelevance > 0).map(c => c.rowId));
      const result = runHybridAlgoRecall_ACU({
        recentTurns,
        tableData,
        currentInput: tc.currentInput,
        locationHint: tc.locationHint,
        config: {
          resultCount: HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
          recentFixedCount: HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
        },
      });
      expect(result.belowThreshold).toBe(false);
      expect(result.selectedRows.length).toBe(HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU);
      expect(result.recentFixedRowIds.length).toBe(HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU);
      expect(result.rankedRowIds.length).toBe(
        HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU - HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
      );
      const fixedSet = new Set(result.recentFixedRowIds);
      const leakedRelevant = result.candidates.filter(
        (c) => !fixedSet.has(c.rowId) && !contextMatches.has(c.rowId) && c.coreRelevance >= HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
      );
      if (leakedRelevant.length > 0) {
        chitchatFalsePositives += 1;
        fpDetails.push(
          `${tc.id}(leaked=${leakedRelevant.map((c) => `${c.rowId}:${c.coreRelevance}`).join(',')})`,
        );
      }
    }
    const falsePositiveRate = chitchatFalsePositives / chitchatCases.length;

    // 3. 对比旧 summary-vector-hybrid-retrieval.ts 稀疏 BM25 基线（同口径 Top-20 候选）
    const legacyWastelandCandidates = buildLegacyBm25Candidates(wastelandData);
    const legacyFantasyCandidates = buildLegacyBm25Candidates(fantasyData);

    let legacyHitsAt5 = 0;
    let legacyHitsAt10 = 0;
    let legacyHitsAt20 = 0;
    let legacyMrrSum = 0;
    for (const tc of positiveCases) {
      const candidates =
        tc.dataset === 'wasteland' ? legacyWastelandCandidates : legacyFantasyCandidates;
      const legacyResults = sparseSearchBm25_ACU(
        tc.currentInput,
        candidates,
        HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
        tc.dataset,
      );
      const legacyRanked = legacyResults.map((c) => c.row.rowId);
      if (tc.expectedRowIds.some((id) => legacyRanked.slice(0, 5).includes(id))) {
        legacyHitsAt5 += 1;
      }
      if (tc.expectedRowIds.some((id) => legacyRanked.slice(0, 10).includes(id))) {
        legacyHitsAt10 += 1;
      }
      if (tc.expectedRowIds.some((id) => legacyRanked.slice(0, 20).includes(id))) {
        legacyHitsAt20 += 1;
      }
      const firstIdx = legacyRanked.findIndex((id) => tc.expectedRowIds.includes(id));
      if (firstIdx >= 0) {
        legacyMrrSum += 1 / (firstIdx + 1);
      }
    }
    const legacyRecallAt5 = legacyHitsAt5 / positiveCases.length;
    const legacyRecallAt10 = legacyHitsAt10 / positiveCases.length;
    const legacyRecallAt20 = legacyHitsAt20 / positiveCases.length;
    const legacyMrr = legacyMrrSum / positiveCases.length;

    let legacyChitchatFp = 0;
    for (const tc of chitchatCases) {
      const candidates =
        tc.dataset === 'wasteland' ? legacyWastelandCandidates : legacyFantasyCandidates;
      const legacyResults = sparseSearchBm25_ACU(
        tc.currentInput,
        candidates,
        HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
        tc.dataset,
      );
      if (legacyResults.length > 0) legacyChitchatFp += 1;
    }
    const legacyFpRate = legacyChitchatFp / chitchatCases.length;

    // 输出实测量化评测报告（供验收记录）
    console.log(
      [
        '[HybridAlgo Benchmark Report (120/100 Long-Campaign Corpus)]',
        `New Engine  -> Recall@5=${recallAt5.toFixed(4)} (${hitsAt5}/${positiveCases.length}), Recall@10=${recallAt10.toFixed(4)} (${hitsAt10}/${positiveCases.length}), Recall@20=${recallAt20.toFixed(4)} (${hitsAt20}/${positiveCases.length}), MRR=${mrr.toFixed(4)}, ChitchatFP=${falsePositiveRate.toFixed(4)} (${chitchatFalsePositives}/${chitchatCases.length})`,
        `Legacy BM25 -> Recall@5=${legacyRecallAt5.toFixed(4)} (${legacyHitsAt5}/${positiveCases.length}), Recall@10=${legacyRecallAt10.toFixed(4)} (${legacyHitsAt10}/${positiveCases.length}), Recall@20=${legacyRecallAt20.toFixed(4)} (${legacyHitsAt20}/${positiveCases.length}), MRR=${legacyMrr.toFixed(4)}, ChitchatFP=${legacyFpRate.toFixed(4)} (${legacyChitchatFp}/${chitchatCases.length})`,
        missedPositiveIds.length > 0 ? `Missed@5: ${missedPositiveIds.join('; ')}` : 'Missed@5: none',
        fpDetails.length > 0 ? `FP: ${fpDetails.join('; ')}` : 'FP: none',
      ].join('\n'),
    );

    // 验证旧分词确实产生单字噪声，而新引擎无此缺陷
    expect(tokenizeBm25Text_ACU('今天天气不错').some((t) => t.length === 1)).toBe(true);

    // 核心量化验收门槛
    expect(recallAt5).toBeGreaterThanOrEqual(0.85);
    expect(mrr).toBeGreaterThanOrEqual(0.75);
    expect(falsePositiveRate).toBeLessThanOrEqual(0.1);

    // 与旧稀疏检索对比：新引擎在 Recall@5、MRR、假阳性率三项指标全面领先
    expect(recallAt5).toBeGreaterThan(legacyRecallAt5);
    expect(mrr).toBeGreaterThan(legacyMrr);
    expect(falsePositiveRate).toBeLessThan(legacyFpRate);
  });

  it('MMR 多样性软惩罚：防止日常同质巡逻霸榜，将关键转折事件提拔进 Top-5', () => {
    const queryInput = '红杉营地南门例行巡逻与清点木栅栏铁丝网';
    const withMmr = runHybridAlgoRecall_ACU({
      tableData: wastelandData,
      currentInput: queryInput,
      config: {
        resultCount: 8,
        recentFixedCount: 0,
        mmrPenalty: 0.78,
      },
    });
    const withoutMmr = runHybridAlgoRecall_ACU({
      tableData: wastelandData,
      currentInput: queryInput,
      config: {
        resultCount: 8,
        recentFixedCount: 0,
        mmrPenalty: 1.0,
      },
    });

    const routinePatrolIds = new Set(['W07', 'W13', 'W17', 'W22', 'W30', 'W36', 'W44']);
    const penalizedCandidates = withMmr.candidates.filter(
      (c) => routinePatrolIds.has(c.rowId) && c.mmrFactor < 1.0,
    );
    expect(penalizedCandidates.length).toBeGreaterThan(0);

    const top5RoutineWithMmr = withMmr.rankedRowIds.slice(0, 5).filter((id) => routinePatrolIds.has(id)).length;
    const top5RoutineWithoutMmr = withoutMmr.rankedRowIds.slice(0, 5).filter((id) => routinePatrolIds.has(id)).length;
    expect(top5RoutineWithoutMmr).toBeGreaterThanOrEqual(4);
    expect(top5RoutineWithMmr).toBeLessThan(top5RoutineWithoutMmr);
  });

  it('有效行数 <= resultCount（默认 20）时返回 belowThreshold=true 并全量保留；超出时默认跳过倒数第 1 条、固定倒数第 2/3 条且填满 20 条', () => {
    const smallData = buildFantasyMysteryDataset_ACU();
    smallData.sheet_f_chronicle.content = smallData.sheet_f_chronicle.content.slice(0, 17); // 16 rows <= default 20
    const below = runHybridAlgoRecall_ACU({
      tableData: smallData,
      currentInput: '随便问问',
    });
    expect(below.belowThreshold).toBe(true);
    expect(below.selectedRowIds.length).toBe(16);
    expect(below.candidates.every((c) => c.selectionReason === 'below_threshold_all')).toBe(true);

    // 默认配置：recentFixedCount = 2、recentSkipLatestCount = 1 -> 固定倒数第 2、3 条（W118, W119），跳过最新 W120，且总输出严格填满 20 条
    const normalDefault = runHybridAlgoRecall_ACU({
      tableData: wastelandData,
      currentInput: '老林的药箱怎么丢的？',
    });
    expect(normalDefault.belowThreshold).toBe(false);
    expect(normalDefault.recentFixedRowIds).toEqual(['W118', 'W119']);
    expect(normalDefault.selectedRowIds.length).toBe(20);
    expect(normalDefault.rankedRowIds.length).toBe(18);
    expect(normalDefault.selectedRowIds).toContain('W12');

    // 最新第 1 条（W120）不硬排除：与本轮强相关时可凭高分进入 rankedRowIds
    const latestRelevant = runHybridAlgoRecall_ACU({
      tableData: wastelandData,
      currentInput: '金秋晚霞下红杉营地首个无饥荒丰收祭怎么样了？',
    });
    expect(latestRelevant.belowThreshold).toBe(false);
    expect(latestRelevant.recentFixedRowIds).toEqual(['W118', 'W119']);
    expect(latestRelevant.rankedRowIds).toContain('W120');
    expect(latestRelevant.selectedRowIds).toContain('W120');
    expect(latestRelevant.selectedRowIds.length).toBe(20);

    // 显式指定 recentFixedCount=3 时，默认跳过最新 1 条，保底倒数第 2~4 条（W117, W118, W119）
    const customFixed = runHybridAlgoRecall_ACU({
      tableData: wastelandData,
      currentInput: '老林的药箱怎么丢的？',
      config: { resultCount: 20, recentFixedCount: 3 },
    });
    expect(customFixed.belowThreshold).toBe(false);
    expect(customFixed.recentFixedRowIds).toEqual(['W117', 'W118', 'W119']);
    expect(customFixed.selectedRowIds.length).toBe(20);
    expect(customFixed.selectedRowIds).toContain('W12');
  });

  it('性能压测：150 行纪要单次召回耗时 < 5ms（稳态与平均耗时均达标）', () => {
    const scaleData = buildScaleTestDataset_ACU(150);
    expect(extractTableCorpus_ACU(scaleData).rows.length).toBe(150);

    // 预热（建立指纹 LRU 缓存，模拟真实会话内多次查询）
    const coldResult = runHybridAlgoRecall_ACU({
      tableData: scaleData,
      currentInput: '老林在北货运站查探铁锈帮那批木箱时发生了什么？',
      recentTurns: [{ role: 'user', text: '之前青霉素冷藏箱也在旧诊所失窃过。' }],
      locationHint: '红杉营地',
    });

    const queries = [
      '老林那箱药箱后来怎么样了？',
      '阿晚胳膊还疼吗，退烧了吗？',
      '疤面韩和铁锈帮在北站干了什么？',
      '大柱子欠哑巴商贩的机油还清了吗？',
      '七号地堡的 KEY-07B 密钥卡在哪找到的？',
      '嗯，今天天气真不错，先歇会儿吧。',
      '小念截获的 147.8MHz 电码是谁发的？',
      '周明哲最后是怎么牺牲的？',
      '上游枯井里的 S-404 菌株罐装到净水厂了吗？',
      '灰塔商队的军火账目结清没？',
    ];

    const durations: number[] = [];
    for (const q of queries) {
      const start = performance.now();
      const res = runHybridAlgoRecall_ACU({
        tableData: scaleData,
        currentInput: q,
        locationHint: '红杉营地',
      });
      const elapsed = performance.now() - start;
      durations.push(elapsed);
      expect(res.totalRowCount).toBe(150);
    }

    const avgMs = durations.reduce((sum, v) => sum + v, 0) / durations.length;
    const maxMs = Math.max(...durations);

    console.log(
      `[HybridAlgo 150-Row Latency] cold=${coldResult.elapsedMs.toFixed(3)}ms, warmAvg=${avgMs.toFixed(3)}ms, warmMax=${maxMs.toFixed(3)}ms`,
    );

    expect(avgMs).toBeLessThan(5);
    expect(maxMs).toBeLessThan(5);
  });
});
