import { describe, expect, it, vi } from 'vitest';
import {
  buildEnvSetupGuide_ACU,
  buildLlmRecallMessages_ACU,
  createOpenAiLlmRecallInvoker_ACU,
  extractChronicleCodeMapping_ACU,
  formatBackgroundSheetsForLlmRecall_ACU,
  formatChronicleIndexForLlmRecall_ACU,
  normalizeChatCompletionsEndpoint_ACU,
  parseLlmRecallCodes_ACU,
  resolveOpenAiBenchmarkConfigFromEnv_ACU,
  runCliBenchmark_ACU,
  runComparisonBenchmark_ACU,
  type LlmRecallInvoker_ACU,
} from '../../../scripts/benchmark-hybrid-vs-llm';
import {
  BENCHMARK_QUERY_CASES_ACU,
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
} from '../../fixtures/hybrid-algo-recall/benchmark-datasets';
import {
  buildAllComparisonQueryCases_ACU,
  STRESS_QUERY_CASES_ACU,
} from '../../fixtures/hybrid-algo-recall/stress-queries';

describe('hybrid-algo-recall vs LLM 逻辑召回对比评测套件（离线验证）', () => {
  const wastelandData = buildWastelandDataset_ACU();
  const fantasyData = buildFantasyMysteryDataset_ACU();
  const datasets = { wasteland: wastelandData, fantasy: fantasyData };

  it('高难度加压题集：结构完整、编码与数据集一一对应，且与既有 30 题无缝合并', () => {
    expect(STRESS_QUERY_CASES_ACU.length).toBeGreaterThanOrEqual(12);
    expect(STRESS_QUERY_CASES_ACU.length).toBeLessThanOrEqual(16);

    const wastelandMap = extractChronicleCodeMapping_ACU(wastelandData);
    const fantasyMap = extractChronicleCodeMapping_ACU(fantasyData);
    const categories = new Set<string>();
    const ids = new Set<string>();

    for (const tc of STRESS_QUERY_CASES_ACU) {
      expect(ids.has(tc.id)).toBe(false);
      ids.add(tc.id);
      expect(tc.suite).toBe('stress');
      expect(tc.difficulty).toBe('hard');
      expect(tc.rationale.trim().length).toBeGreaterThan(15);
      expect(tc.expectedCodes.length).toBeGreaterThan(0);
      expect(tc.expectedCodes.length).toBe(tc.expectedRowIds.length);
      categories.add(tc.category);

      const mapping = tc.dataset === 'wasteland' ? wastelandMap : fantasyMap;
      tc.expectedCodes.forEach((code, idx) => {
        expect(mapping.codeToRowId.get(code)).toBe(tc.expectedRowIds[idx]);
      });
    }

    // 必须覆盖抽象隐喻、隐式因果、情绪暗指、反讽、多线索推理、长跨度对比
    expect(categories.has('abstract_metaphor')).toBe(true);
    expect(categories.has('implicit_causality')).toBe(true);
    expect(categories.has('emotional_subtext')).toBe(true);
    expect(categories.has('irony_sarcasm')).toBe(true);
    expect(categories.has('multi_clue_reasoning')).toBe(true);
    expect(categories.has('long_span_comparison')).toBe(true);

    const allQueries = buildAllComparisonQueryCases_ACU(datasets);
    expect(BENCHMARK_QUERY_CASES_ACU.length).toBe(30);
    expect(allQueries.length).toBe(BENCHMARK_QUERY_CASES_ACU.length + STRESS_QUERY_CASES_ACU.length);
    expect(allQueries.filter((q) => q.suite === 'standard').length).toBe(30);
    expect(allQueries.filter((q) => q.suite === 'stress').length).toBe(STRESS_QUERY_CASES_ACU.length);
  });

  it('formatChronicleIndexForLlmRecall_ACU：严格对齐 $5 格式并彻底隐藏召回标签列', () => {
    const wastelandIndex = formatChronicleIndexForLlmRecall_ACU(wastelandData);
    const fantasyIndex = formatChronicleIndexForLlmRecall_ACU(fantasyData);

    // 对齐 plot-data-format.ts 的 $5 结构头与编码行
    expect(wastelandIndex).toContain('## 表格: 纪要索引');
    expect(wastelandIndex).toContain('Columns: 编码索引, 时间跨度, 地点, 概要, 纪要');
    expect(wastelandIndex).toContain('- [0] 编码索引: AM0001');
    expect(wastelandIndex).toContain('编码索引: AM0064');
    expect(wastelandIndex).toContain('青霉素冷藏箱');
    expect(wastelandIndex).toContain('银鸟徽章');

    expect(fantasyIndex).toContain('## 表格: 纪要索引');
    expect(fantasyIndex).toContain('- [0] 编码索引: FM0001');
    expect(fantasyIndex).toContain('编码索引: FM0044');
    expect(fantasyIndex).toContain('蓝月花粉');
    expect(fantasyIndex).toContain('银月谱系');

    // 严格隐藏召回标签列（表头、结构化标签字段、弱模型自由文本标签均不得泄漏）
    for (const text of [wastelandIndex, fantasyIndex]) {
      expect(text).not.toContain('召回标签');
      expect(text).not.toContain('实体:');
      expect(text).not.toContain('概念:');
      expect(text).not.toContain('重要度:');
      expect(text).not.toContain('伏笔:');
    }
    // W51 的弱模型自由文本召回标签也不得出现在 $5 输出中
    expect(wastelandIndex).not.toContain('北货运站 密钥卡 KEY-07B 韩烈 战利品');

    // 背景参考表应包含角色/地点别名且不含纪要表与召回标签
    const bgText = formatBackgroundSheetsForLlmRecall_ACU(wastelandData);
    expect(bgText).toContain('## 表格: 重要角色表');
    expect(bgText).toContain('林建国');
    expect(bgText).toContain('老林,林医生');
    expect(bgText).not.toContain('## 表格: 纪要表');
    expect(bgText).not.toContain('召回标签');
  });

  it('buildLlmRecallMessages_ACU：复用项目真实 llm 召回提示词模板并正确注入 $5/$7/$8/{zhaohui}', () => {
    const chronicleIndex = formatChronicleIndexForLlmRecall_ACU(wastelandData);
    const background = formatBackgroundSheetsForLlmRecall_ACU(wastelandData);

    const timeRecallMsgs = buildLlmRecallMessages_ACU(
      {
        currentInput: '他后来怎么样了，撑过来了吗？',
        recentTurns: [{ role: 'user', text: '说起老周，他当初被胁迫泄密也是为了救女儿。' }],
        locationHint: '红杉营地',
        backgroundContext: background,
        topK: 5,
      },
      chronicleIndex,
      'time_recall',
    );

    expect(timeRecallMsgs.length).toBeGreaterThanOrEqual(4);
    expect(timeRecallMsgs[0].role).toBe('system');
    expect(timeRecallMsgs[0].content).toContain('天之音');

    const joined = timeRecallMsgs.map((m) => m.content).join('\n');
    // 已完成占位符替换，无残留原始槽位
    expect(joined).not.toContain('$5');
    expect(joined).not.toContain('$7');
    expect(joined).not.toContain('$8');
    expect(joined).not.toContain('{zhaohui}');
    // 包含真实注入的 $5 纪要索引、前文对话、用户输入、地点线索、背景设定与 NONE 闲聊门控规则
    expect(joined).toContain('编码索引: AM0046');
    expect(joined).toContain('说起老周，他当初被胁迫泄密也是为了救女儿。');
    expect(joined).toContain('他后来怎么样了，撑过来了吗？');
    expect(joined).toContain('红杉营地');
    expect(joined).toContain('重要角色表');
    expect(joined).toContain('<task_rules>');
    expect(joined).toContain('[REAL LINK]');
    expect(joined).toContain('NONE');
    expect(joined).toContain('<recall>');

    // 同步验证 default_plot 模板复用
    const defaultPlotMsgs = buildLlmRecallMessages_ACU(
      '老林的药箱怎么丢的？',
      chronicleIndex,
      'default_plot',
    );
    const joinedDefault = defaultPlotMsgs.map((m) => m.content).join('\n');
    expect(joinedDefault).toContain('<总结大纲>');
    expect(joinedDefault).toContain('编码索引: AM0012');
    expect(joinedDefault).toContain('老林的药箱怎么丢的？');
    expect(joinedDefault).not.toContain('$5');
    expect(joinedDefault).not.toContain('$8');
  });

  it('parseLlmRecallCodes_ACU：容错解析 <recall> 编码、去重保序、拦截 NONE 与过滤幻觉', () => {
    const validCodes = ['AM0001', 'AM0002', 'AM0012', 'AM0028', 'AM0046', 'FM0016'];

    // 1. 完整时间召回响应：含 <all_am> 全集与 <match>/<recall>，只从最后 <recall> 提取，保序去重并滤除幻觉
    const fullTimeRecallResp = `
<all_am>
AM0001, AM0002, AM0012, AM0028, AM0046
</all_am>
<self_check>
total_am=5
required_count=3
</self_check>
<match>
AM0028 | 因果链 | diff_min=NA | unknown | 记不清时间 | 泄密伏笔
</match>
<recall>
days =
am0046 | 2d0h0m
AM9999 | 3d0h0m
AM0028 | 8d0h0m
AM0046 | 2d0h0m
AMxxxx | XdXhYm
</recall>
`;
    expect(parseLlmRecallCodes_ACU(fullTimeRecallResp, validCodes)).toEqual(['AM0046', 'AM0028']);

    // 2. 纯闲聊输出 NONE：即便上方有 <all_am> 全集，也必须返回空数组
    const noneResp = `
<all_am>
AM0001, AM0002, AM0012
</all_am>
<thought>这是闲聊天气，没有相关纪要，参考 AM0001 也无关。</thought>
<recall>
NONE
</recall>
`;
    expect(parseLlmRecallCodes_ACU(noneResp, validCodes)).toEqual([]);

    // 3. 缺 <recall> 标签时自动剥离 <all_am>/<thought>，回退解析 <match> 或纯文本逗号列表
    const noRecallTagResp = `
<all_am>AM0001, AM0002</all_am>
<thought>考虑 AM0001</thought>
<match>
FM0016（身世揭晓）, AM0012 (药箱失窃), FAKE01
</match>
`;
    expect(parseLlmRecallCodes_ACU(noRecallTagResp, validCodes)).toEqual(['FM0016', 'AM0012']);

    // 4. 边界防护：AM0001 不得错误子串命中 AM00010；空响应返回空数组
    expect(parseLlmRecallCodes_ACU('<recall>AM00010, am0002</recall>', validCodes)).toEqual([
      'AM0002',
    ]);
    expect(parseLlmRecallCodes_ACU('', validCodes)).toEqual([]);
  });

  it('环境变量解析、Mock HTTP OpenAI 调用器与无 Key 优雅降级', async () => {
    expect(resolveOpenAiBenchmarkConfigFromEnv_ACU({})).toBeNull();
    expect(
      resolveOpenAiBenchmarkConfigFromEnv_ACU({
        ACU_LLM_BENCHMARK_BASE_URL: 'https://example.invalid/v1',
        ACU_LLM_BENCHMARK_API_KEY: 'sk-test',
      }),
    ).toBeNull();

    const cfg = resolveOpenAiBenchmarkConfigFromEnv_ACU({
      ACU_LLM_BENCHMARK_BASE_URL: 'https://example.invalid/v1/',
      ACU_LLM_BENCHMARK_API_KEY: 'sk-test-key',
      ACU_LLM_BENCHMARK_MODEL: 'gpt-4o-mini',
      ACU_LLM_BENCHMARK_TEMPERATURE: '0.1',
      ACU_LLM_BENCHMARK_TIMEOUT_MS: '15000',
    });
    expect(cfg).toEqual({
      baseUrl: 'https://example.invalid/v1/',
      apiKey: 'sk-test-key',
      model: 'gpt-4o-mini',
      temperature: 0.1,
      timeoutMs: 15000,
    });
    expect(normalizeChatCompletionsEndpoint_ACU('https://example.invalid/v1/')).toBe(
      'https://example.invalid/v1/chat/completions',
    );
    expect(normalizeChatCompletionsEndpoint_ACU('https://example.invalid/v1/chat/completions')).toBe(
      'https://example.invalid/v1/chat/completions',
    );

    // Mock fetch 验证 OpenAI 请求体与 usage 解析（零真实网络请求）
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        model: 'gpt-4o-mini',
        choices: [{ message: { content: '<recall>\nAM0012\nAM0002\n</recall>' } }],
        usage: { prompt_tokens: 1200, completion_tokens: 45, total_tokens: 1245 },
      }),
    })) as unknown as typeof fetch;

    const invoker = createOpenAiLlmRecallInvoker_ACU(cfg!, mockFetch);
    const resp = await invoker({
      queryId: 'W-Q01',
      dataset: 'wasteland',
      messages: [{ role: 'user', content: 'test' }],
      topK: 5,
      validCodes: ['AM0002', 'AM0012'],
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(resp.content).toContain('AM0012');
    expect(resp.promptTokens).toBe(1200);
    expect(resp.completionTokens).toBe(45);
    expect(resp.totalTokens).toBe(1245);

    // 未配置环境变量时 runCliBenchmark_ACU 优雅降级运行本地两路，不抛出任何错误
    const guide = buildEnvSetupGuide_ACU();
    expect(guide).toContain('ACU_LLM_BENCHMARK_BASE_URL');
    expect(guide).toContain('ACU_LLM_BENCHMARK_API_KEY');
    expect(guide).toContain('ACU_LLM_BENCHMARK_MODEL');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cliReport = await runCliBenchmark_ACU({});
      expect(cliReport.llmEnabled).toBe(false);
      expect(cliReport.groups.standard.queryCount).toBe(30);
      expect(cliReport.groups.stress.queryCount).toBe(STRESS_QUERY_CASES_ACU.length);
      expect(cliReport.groups.all.queryCount).toBe(46);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('全量 46 题对比评测（Mock LLM + 真实 hybrid_algo & legacy_sparse）：输出完整报表并如实记录加压题实测表现', async () => {
    const allQueries = buildAllComparisonQueryCases_ACU(datasets);
    const queryById = new Map(allQueries.map((q) => [q.id, q]));

    // 模拟高准确率但非作弊的 LLM 响应（含真实 <all_am>/<recall> 外壳、1 条模拟幻觉编码测试过滤、1 条高难题失误模拟真实上界）
    let invokedCount = 0;
    const mockLlmInvoker: LlmRecallInvoker_ACU = async (req) => {
      invokedCount += 1;
      const tc = queryById.get(req.queryId);
      expect(tc).toBeDefined();
      // 断言每次送入 LLM 的消息都隐藏了召回标签
      const fullPrompt = req.messages.map((m) => m.content).join('\n');
      expect(fullPrompt).not.toContain('召回标签');
      expect(fullPrompt).not.toContain('实体:');

      if (tc?.isChitchat) {
        return {
          content: `<all_am>${req.validCodes.slice(0, 6).join(', ')}</all_am>\n<recall>\nNONE\n</recall>`,
          latencyMs: 320,
          promptTokens: 2100,
          completionTokens: 28,
          totalTokens: 2128,
          model: 'mock-llm-upper-bound',
        };
      }

      // 故意让 S-F08 模拟一次失误，验证统计与差异分类的真实性
      if (req.queryId === 'S-F08') {
        return {
          content: `<recall>\nFM0004\nFM0014\nFM9999\n</recall>`,
          latencyMs: 540,
          promptTokens: 2350,
          completionTokens: 64,
          totalTokens: 2414,
          model: 'mock-llm-upper-bound',
        };
      }

      // 其余正例返回期望编码 + 一条幻觉码（验证解析器能过滤幻觉码）
      const expected = tc?.expectedCodes ?? [];
      return {
        content: `<all_am>${req.validCodes.slice(0, 8).join(', ')}</all_am>\n<recall>\n${expected[0]} | 3d0h0m\nHALLUCINATED999 | 1d0h0m\n${expected.slice(1).join('\n')}\n</recall>`,
        latencyMs: tc?.suite === 'stress' ? 680 : 410,
        promptTokens: tc?.dataset === 'wasteland' ? 2800 : 2100,
        completionTokens: 80,
        totalTokens: (tc?.dataset === 'wasteland' ? 2800 : 2100) + 80,
        model: 'mock-llm-upper-bound',
      };
    };

    const report = await runComparisonBenchmark_ACU({
      datasets,
      queries: allQueries,
      llmInvoker: mockLlmInvoker,
      topK: 5,
    });

    expect(invokedCount).toBe(allQueries.length);
    expect(report.llmEnabled).toBe(true);
    expect(report.llmModelLabel).toBe('mock-llm-upper-bound');

    // 验证分组计数与指标结构
    expect(report.groups.standard.queryCount).toBe(30);
    expect(report.groups.standard.positiveCount).toBe(22);
    expect(report.groups.standard.chitchatCount).toBe(8);
    expect(report.groups.stress.queryCount).toBe(16);
    expect(report.groups.stress.positiveCount).toBe(16);
    expect(report.groups.stress.chitchatCount).toBe(0);
    expect(report.groups.all.queryCount).toBe(46);

    // 常规 30 题上纯算法维持与 benchmark.test.ts 同口径高水准
    expect(report.groups.standard.engines.hybrid_algo.recallAtK).toBeGreaterThanOrEqual(0.85);
    expect(report.groups.standard.engines.hybrid_algo.mrr).toBeGreaterThanOrEqual(0.75);
    expect(report.groups.standard.engines.hybrid_algo.chitchatFalsePositiveRate).toBeLessThanOrEqual(
      0.1,
    );

    // 验证 Mock LLM 指标（16 条加压题中 15/16 命中、8 条闲聊 0 假阳性、Token 与延迟均被准确统计）
    const llmStress = report.groups.stress.engines.llm_recall!;
    const llmStandard = report.groups.standard.engines.llm_recall!;
    const llmAll = report.groups.all.engines.llm_recall!;
    expect(llmStress.hitsAtK).toBe(15);
    expect(llmStress.recallAtK).toBeCloseTo(15 / 16, 4);
    expect(llmStandard.chitchatFalsePositiveRate).toBe(0);
    expect(llmAll.totalTokens).toBeGreaterThan(0);
    expect(llmAll.avgLatencyMs).toBeGreaterThan(0);

    // 验证幻觉码均未混入任何 LLM topKCodes
    for (const row of report.perQueryResults) {
      const llmCodes = row.engines.llm_recall?.rankedCodes ?? [];
      expect(llmCodes).not.toContain('HALLUCINATED999');
      expect(llmCodes).not.toContain('FM9999');
    }

    // 验证差异清单与 Markdown 报表结构
    expect(report.diffEntries.length).toBeGreaterThan(0);
    expect(report.stressByCategory.length).toBe(6);
    expect(report.markdownReport).toContain('## 常规基准题 (30 题)');
    expect(report.markdownReport).toContain('## 高难度加压题 (16 题)');
    expect(report.markdownReport).toContain('## 全量总计 (46 题)');
    expect(report.markdownReport).toContain('## 高难度加压题分维度表现');
    expect(report.markdownReport).toContain('## 逐题差异清单');
    expect(report.markdownReport).toContain('Recall@5');
    expect(report.markdownReport).toContain('MRR');
    expect(report.markdownReport).toContain('闲聊假阳性率');
    expect(report.markdownReport).toContain('Token 消耗');

    // 如实打印纯算法与旧稀疏检索在「常规 30 题」与「新增 16 条高难度加压题」上的真实表现（绝不作弊放水）
    const hStress = report.groups.stress.engines.hybrid_algo;
    const lStress = report.groups.stress.engines.legacy_sparse;
    const hStd = report.groups.standard.engines.hybrid_algo;
    const lStd = report.groups.standard.engines.legacy_sparse;

    console.log(
      [
        '[Stress & Comparison Real Benchmark Output]',
        `Standard (30q) -> hybrid_algo: Recall@5=${(hStd.recallAtK! * 100).toFixed(1)}% (${hStd.hitsAtK}/${hStd.positiveCount}), MRR=${hStd.mrr!.toFixed(4)}, FP=${(hStd.chitchatFalsePositiveRate! * 100).toFixed(1)}% | legacy_sparse: Recall@5=${(lStd.recallAtK! * 100).toFixed(1)}% (${lStd.hitsAtK}/${lStd.positiveCount}), MRR=${lStd.mrr!.toFixed(4)}, FP=${(lStd.chitchatFalsePositiveRate! * 100).toFixed(1)}%`,
        `Stress   (16q) -> hybrid_algo: Recall@5=${(hStress.recallAtK! * 100).toFixed(1)}% (${hStress.hitsAtK}/${hStress.positiveCount}), MRR=${hStress.mrr!.toFixed(4)} | legacy_sparse: Recall@5=${(lStress.recallAtK! * 100).toFixed(1)}% (${lStress.hitsAtK}/${lStress.positiveCount}), MRR=${lStress.mrr!.toFixed(4)}`,
        'Stress Per-Category:',
        ...report.stressByCategory.map(
          (c) =>
            `  - ${c.category} (${c.queryCount}q): hybrid Recall@5=${(c.hybridRecallAtK * 100).toFixed(1)}% MRR=${c.hybridMrr.toFixed(3)} | legacy Recall@5=${(c.legacyRecallAtK * 100).toFixed(1)}% MRR=${c.legacyMrr.toFixed(3)}`,
        ),
        'Stress Per-Query (hybrid_algo vs legacy_sparse):',
        ...report.perQueryResults
          .filter((r) => r.suite === 'stress')
          .map(
            (r) =>
              `  - ${r.id} [${r.category}] expected=[${r.expectedCodes.join(',')}] | hybrid=${r.engines.hybrid_algo.hitAtK ? `HIT@R${r.engines.hybrid_algo.firstHitRank}` : 'MISS'}(${r.engines.hybrid_algo.topKCodes.join(',')}) | legacy=${r.engines.legacy_sparse.hitAtK ? `HIT@R${r.engines.legacy_sparse.firstHitRank}` : 'MISS'}(${r.engines.legacy_sparse.topKCodes.join(',')})`,
          ),
      ].join('\n'),
    );
  });
});
