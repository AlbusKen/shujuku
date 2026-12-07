import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildConfidencePool_ACU,
  matchPoolConcepts_ACU,
  matchPoolEntities_ACU,
} from '../../../src/service/hybrid-algo-recall';
import {
  buildEnvSetupGuide_ACU,
  buildLegacySparseQueryText_ACU,
  buildLlmRecallMessages_ACU,
  buildTavernStoryPassage_ACU,
  createCheckpointReplayLlmRecallInvoker_ACU,
  createOpenAiLlmRecallInvoker_ACU,
  DEFAULT_BENCHMARK_TOP_K_ACU,
  ensureTavernStoryContextForQuery_ACU,
  estimateMessagesTokenCount_ACU,
  extractChronicleCodeMapping_ACU,
  formatBackgroundSheetsForLlmRecall_ACU,
  formatChronicleIndexForLlmRecall_ACU,
  loadLlmCheckpointForReplay_ACU,
  normalizeChatCompletionsEndpoint_ACU,
  parseLlmRecallCodes_ACU,
  resolveOpenAiBenchmarkConfigFromEnv_ACU,
  resolveReplayCheckpointConfigFromEnv_ACU,
  runCliBenchmark_ACU,
  runComparisonBenchmark_ACU,
  TAVERN_RP_FALLBACK_PASSAGES_ACU,
  type LlmRecallInvoker_ACU,
} from '../../../scripts/benchmark-hybrid-vs-llm';
import {
  BENCHMARK_QUERY_CASES_ACU,
  buildFantasyMysteryDataset_ACU,
  buildWastelandDataset_ACU,
} from '../../fixtures/hybrid-algo-recall/benchmark-datasets';
import { buildV3ReprocessedDataset_ACU } from '../../fixtures/hybrid-algo-recall/v3-tag-reprocessor';
import {
  buildAllComparisonQueryCases_ACU,
  buildCoreStandardComparisonQueryCases_ACU,
  buildExpandedComparisonQueryCases_ACU,
  EXPANDED_STANDARD_QUERY_CASES_ACU,
  STRESS_QUERY_CASES_ACU,
} from '../../fixtures/hybrid-algo-recall/stress-queries';
import { buildSimulatedWorldbookLore_ACU } from '../../fixtures/hybrid-algo-recall/worldbook-lore-fixture';

describe('hybrid-algo-recall vs LLM 逻辑召回对比评测套件（120 题 + 真实纪要索引目录 + Top-20）', () => {
  const wastelandData = buildWastelandDataset_ACU();
  const fantasyData = buildFantasyMysteryDataset_ACU();
  const datasets = { wasteland: wastelandData, fantasy: fantasyData };

  it('长局语料（120/100 条）与 120 题全量对比题库：分组比例合规、保留全部原始 ID、编码与数据集一一对应', () => {
    const wastelandMap = extractChronicleCodeMapping_ACU(wastelandData);
    const fantasyMap = extractChronicleCodeMapping_ACU(fantasyData);
    expect(wastelandMap.validCodes.length).toBe(120);
    expect(fantasyMap.validCodes.length).toBe(100);
    expect(wastelandMap.validCodes[0]).toBe('AM0001');
    expect(wastelandMap.validCodes[119]).toBe('AM0120');
    expect(fantasyMap.validCodes[0]).toBe('FM0001');
    expect(fantasyMap.validCodes[99]).toBe('FM0100');

    expect(DEFAULT_BENCHMARK_TOP_K_ACU).toBe(20);
    expect(BENCHMARK_QUERY_CASES_ACU.length).toBe(30);
    expect(EXPANDED_STANDARD_QUERY_CASES_ACU.length).toBe(58);
    expect(STRESS_QUERY_CASES_ACU.length).toBe(32);

    const coreStandard = buildCoreStandardComparisonQueryCases_ACU(datasets);
    expect(coreStandard.length).toBe(30);

    const allQueries = buildAllComparisonQueryCases_ACU(datasets);
    const expandedAlias = buildExpandedComparisonQueryCases_ACU(datasets);
    expect(allQueries.length).toBe(120);
    expect(expandedAlias.length).toBe(120);
    expect(allQueries.length).toBeGreaterThanOrEqual(100);
    expect(allQueries.length).toBeLessThanOrEqual(150);

    const standardPositive = allQueries.filter((q) => q.suite === 'standard' && !q.isChitchat);
    const chitchatCases = allQueries.filter((q) => q.isChitchat === true);
    const stressCases = allQueries.filter((q) => q.suite === 'stress');
    expect(standardPositive.length).toBe(68);
    expect(chitchatCases.length).toBe(20);
    expect(stressCases.length).toBe(32);

    // 验证全部题号唯一、原有 30 常规题 + 16 加压题 ID 完整保留、期望编码与 rowId 一一对应
    const ids = new Set<string>();
    for (const tc of allQueries) {
      expect(ids.has(tc.id), `重复题号: ${tc.id}`).toBe(false);
      ids.add(tc.id);
      if (tc.isChitchat) {
        expect(tc.expectedCodes).toEqual([]);
        expect(tc.expectedRowIds).toEqual([]);
      } else {
        expect(tc.expectedCodes.length).toBeGreaterThan(0);
        expect(tc.expectedCodes.length).toBe(tc.expectedRowIds.length);
        const mapping = tc.dataset === 'wasteland' ? wastelandMap : fantasyMap;
        tc.expectedCodes.forEach((code, idx) => {
          expect(mapping.codeToRowId.get(code)).toBe(tc.expectedRowIds[idx]);
        });
      }
    }

    for (const legacyId of ['W-Q01', 'W-Q13', 'F-Q01', 'F-Q09', 'N-Q01', 'N-Q08', 'S-W01', 'S-W08', 'S-F01', 'S-F08']) {
      expect(ids.has(legacyId)).toBe(true);
    }

    // 验证高难加压题覆盖全部 6 大难点维度
    const stressCategories = new Set(STRESS_QUERY_CASES_ACU.map((tc) => tc.category));
    expect(stressCategories.has('abstract_metaphor')).toBe(true);
    expect(stressCategories.has('implicit_causality')).toBe(true);
    expect(stressCategories.has('emotional_subtext')).toBe(true);
    expect(stressCategories.has('irony_sarcasm')).toBe(true);
    expect(stressCategories.has('multi_clue_reasoning')).toBe(true);
    expect(stressCategories.has('long_span_comparison')).toBe(true);
    for (const tc of STRESS_QUERY_CASES_ACU) {
      expect(tc.suite).toBe('stress');
      expect(tc.difficulty).toBe('hard');
      expect(tc.rationale.trim().length).toBeGreaterThan(15);
    }
  });

  it('formatChronicleIndexForLlmRecall_ACU：严格对齐世界书「纪要索引」目录（仅概览+编码索引），绝不泄露正文、重要对话或召回标签', () => {
    const wastelandIndex = formatChronicleIndexForLlmRecall_ACU(wastelandData);
    const fantasyIndex = formatChronicleIndexForLlmRecall_ACU(fantasyData);

    // 1. 严格匹配 chronicle.js + injection-engine-custom.ts 的 <已发生的事件概览> + Markdown 表格式
    expect(wastelandIndex.trim().startsWith('<已发生的事件概览>')).toBe(true);
    expect(wastelandIndex.trim().endsWith('</已发生的事件概览>')).toBe(true);
    expect(wastelandIndex).toContain('| 概览 | 编码索引 |');
    expect(wastelandIndex).toContain('|---|---|');
    expect(wastelandIndex).toContain('| 组建红杉营地与清点初始口粮 | AM0001 |');
    expect(wastelandIndex).toContain('| 金秋晚霞下红杉营地迎来首个无饥荒丰收祭 | AM0120 |');
    expect(wastelandIndex).not.toContain('| 时间跨度 |');

    expect(fantasyIndex.trim().startsWith('<已发生的事件概览>')).toBe(true);
    expect(fantasyIndex.trim().endsWith('</已发生的事件概览>')).toBe(true);
    expect(fantasyIndex).toContain('| 概览 | 编码索引 |');
    expect(fantasyIndex).toContain('| 沈砚青接手大主教命案发现蓝月花粉 | FM0001 |');
    expect(fantasyIndex).toContain('| 星象塔竣工夜洛薇雅与沈砚青共赏流星雨 | FM0100 |');

    // 可选 includeTimeSpan: true 时仅追加时间跨度列，仍绝不泄露正文/对话/召回标签
    const wastelandWithTime = formatChronicleIndexForLlmRecall_ACU(wastelandData, {
      includeTimeSpan: true,
    });
    expect(wastelandWithTime).toContain('| 时间跨度 | 概览 | 编码索引 |');
    expect(wastelandWithTime).toContain('|---|---|---|');
    expect(wastelandWithTime).toContain('| 第1天 清晨 | 组建红杉营地与清点初始口粮 | AM0001 |');

    // 2. 严格断言绝不泄露长纪要正文独有细节
    const leakedChronicleDetails = [
      '将青霉素冷藏箱锁进地下暗格',
      '地上留下一枚带机油味的鞋印',
      '连续十小时为四十六名重症肺部孢子感染者',
      '妻女遗物银鸟徽章',
      '死者袖口残留稀有的蓝月花粉',
      '溶洞深处排列着十二口冰晶蒸馏釜',
      '六封盖有奥尔顿双头鹰火漆印的密函',
    ];
    for (const detail of leakedChronicleDetails) {
      expect(wastelandIndex).not.toContain(detail);
      expect(wastelandWithTime).not.toContain(detail);
      expect(fantasyIndex).not.toContain(detail);
    }

    // 3. 严格断言绝不泄露重要对话独有台词
    const leakedDialogues = [
      '这箱抗生素能救十条命',
      '三天内别碰冷水，化脓就麻烦了',
      '滚出北站，别多管这批木箱',
      '这东西交给真正的医生才有用',
      'LN-08 能撑七十二小时',
      '黑油帮那帮杂碎',
    ];
    for (const line of leakedDialogues) {
      expect(wastelandIndex).not.toContain(line);
      expect(wastelandWithTime).not.toContain(line);
    }

    // 4. 严格断言绝不泄露召回标签列（表头、结构化字段及弱模型自由文本标签）
    for (const text of [wastelandIndex, wastelandWithTime, fantasyIndex]) {
      expect(text).not.toContain('召回标签');
      expect(text).not.toContain('重要对话');
      expect(text).not.toContain('实体:');
      expect(text).not.toContain('概念:');
      expect(text).not.toContain('重要度:');
      expect(text).not.toContain('伏笔:');
    }
    expect(wastelandIndex).not.toContain('北货运站 密钥卡 KEY-07B 韩烈 战利品');
    expect(wastelandIndex).not.toContain('霜原哨站 疫苗 VAC-01 CR-209 林建国 隔离舱');
    expect(fantasyIndex).not.toContain('星象塔 公审 奥尔顿 维克多 SEAL-88 火漆密函');

    // 5. 背景参考表应包含角色/地点别名且不含纪要表与召回标签
    const bgText = formatBackgroundSheetsForLlmRecall_ACU(wastelandData);
    expect(bgText).toContain('## 表格: 重要角色表');
    expect(bgText).toContain('林建国');
    expect(bgText).toContain('老林,林医生');
    expect(bgText).not.toContain('## 表格: 纪要表');
    expect(bgText).not.toContain('召回标签');
  });

  it('buildLlmRecallMessages_ACU：默认 Top-20、复用项目真实提示词、无重复标签嵌套且明确指示仅基于纪要索引目录挑选', () => {
    const chronicleIndex = formatChronicleIndexForLlmRecall_ACU(wastelandData);
    const background = formatBackgroundSheetsForLlmRecall_ACU(wastelandData);

    const timeRecallMsgs = buildLlmRecallMessages_ACU(
      {
        currentInput: '他后来怎么样了，撑过来了吗？',
        recentTurns: [{ role: 'user', text: '说起老周，他当初被胁迫泄密也是为了救女儿。' }],
        locationHint: '红杉营地',
        backgroundContext: background,
      },
      chronicleIndex,
      'time_recall',
    );

    expect(timeRecallMsgs.length).toBeGreaterThanOrEqual(4);
    expect(timeRecallMsgs[0].role).toBe('system');
    expect(timeRecallMsgs[0].content).toContain('天之音');

    const joined = timeRecallMsgs.map((m) => m.content).join('\n');
    // 已完成占位符替换，无残留槽位，且无双层重复 <已发生的事件概览>
    expect(joined).not.toContain('$5');
    expect(joined).not.toContain('$7');
    expect(joined).not.toContain('$8');
    expect(joined).not.toContain('{zhaohui}');
    expect(joined).not.toContain('<已发生的事件概览>\n<已发生的事件概览>');

    // 默认 topK=20 且包含真实 Markdown 纪要索引目录行、上下文与 NONE 闲聊门控
    expect(joined).toContain('select at most 20 codes');
    expect(joined).toContain('纪要索引目录（概览 + 编码索引');
    expect(joined).toContain('| 概览 | 编码索引 |');
    expect(joined).toContain('| 周明哲舍身堵住东侧破口壮烈牺牲 | AM0046 |');
    expect(joined).toContain('说起老周，他当初被胁迫泄密也是为了救女儿。');
    expect(joined).toContain('他后来怎么样了，撑过来了吗？');
    expect(joined).toContain('红杉营地');
    expect(joined).toContain('重要角色表');
    expect(joined).toContain('NONE');
    expect(joined).toContain('<recall>');
    // 绝不泄露正文与召回标签
    expect(joined).not.toContain('这箱抗生素能救十条命');
    expect(joined).not.toContain('召回标签');

    // 同步验证 default_plot 模板复用
    const defaultPlotMsgs = buildLlmRecallMessages_ACU(
      '老林的药箱怎么丢的？',
      chronicleIndex,
      'default_plot',
    );
    const joinedDefault = defaultPlotMsgs.map((m) => m.content).join('\n');
    expect(joinedDefault).toContain('<总结大纲>');
    expect(joinedDefault).toContain('<已发生的事件概览>');
    expect(joinedDefault).toContain('| 林建国清点失窃的青霉素冷藏箱 | AM0012 |');
    expect(joinedDefault).toContain('老林的药箱怎么丢的？');
    expect(joinedDefault).not.toContain('$5');
    expect(joinedDefault).not.toContain('$8');
  });

  it('parseLlmRecallCodes_ACU：容错解析 <recall> 编码、去重保序、拦截 NONE 与过滤幻觉', () => {
    const validCodes = ['AM0001', 'AM0002', 'AM0012', 'AM0028', 'AM0046', 'FM0016'];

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

    const noRecallTagResp = `
<all_am>AM0001, AM0002</all_am>
<thought>考虑 AM0001</thought>
<match>
FM0016（身世揭晓）, AM0012 (药箱失窃), FAKE01
</match>
`;
    expect(parseLlmRecallCodes_ACU(noRecallTagResp, validCodes)).toEqual(['FM0016', 'AM0012']);

    expect(parseLlmRecallCodes_ACU('<recall>AM00010, am0002</recall>', validCodes)).toEqual([
      'AM0002',
    ]);
    // 缺少 <recall> 标签时，<think> 推理块内提到的候选编码不应污染最终解析结果
    expect(
      parseLlmRecallCodes_ACU(
        '<think>先排除 AM0001 和 AM0002，真正相关的是 AM0046。</think>\n最终命中：AM0046',
        validCodes,
      ),
    ).toEqual(['AM0046']);
    expect(parseLlmRecallCodes_ACU('', validCodes)).toEqual([]);
  });

  it('统一「酒馆正文 + 用户输入」补全：120 题均含 assistant 酒馆正文，且补全段落零泄题、零实体/概念污染', () => {
    const wastelandPool = buildConfidencePool_ACU(wastelandData);
    const fantasyPool = buildConfidencePool_ACU(fantasyData);
    const allQueries = buildAllComparisonQueryCases_ACU(datasets);

    // 验证所有补全场景模板长度合规、零实体命中、零概念命中、零编码/标签泄露
    for (const [datasetName, passages] of Object.entries(TAVERN_RP_FALLBACK_PASSAGES_ACU)) {
      expect(passages.length).toBeGreaterThanOrEqual(3);
      for (const passage of passages) {
        expect(passage.length, `${datasetName} 段落长度过短`).toBeGreaterThanOrEqual(120);
        expect(passage.length, `${datasetName} 段落长度过长`).toBeLessThanOrEqual(220);
        expect(matchPoolEntities_ACU(passage, wastelandPool)).toEqual([]);
        expect(matchPoolEntities_ACU(passage, fantasyPool)).toEqual([]);
        expect(
          [...matchPoolConcepts_ACU(passage, wastelandPool).keys()],
          `${datasetName} 段落命中 wastelandPool 概念: ${passage.slice(0, 24)}`,
        ).toEqual([]);
        expect(
          [...matchPoolConcepts_ACU(passage, fantasyPool).keys()],
          `${datasetName} 段落命中 fantasyPool 概念: ${passage.slice(0, 24)}`,
        ).toEqual([]);
        expect(passage).not.toMatch(/\b(?:AM|FM)\d{4}\b/i);
        expect(passage).not.toContain('召回标签');
        expect(passage).not.toContain('实体:');
        expect(passage).not.toContain('概念:');
      }
    }

    // 验证全量 120 题经补全后每题都至少含 1 段非空 assistant 酒馆正文，且同题号多次调用完全确定性
    for (const tc of allQueries) {
      const turns = ensureTavernStoryContextForQuery_ACU(tc);
      const turnsRepeat = ensureTavernStoryContextForQuery_ACU(tc);
      expect(turns).toEqual(turnsRepeat);

      const assistantTurns = turns.filter((t) => t.role === 'assistant' && t.text.trim().length > 0);
      expect(assistantTurns.length, `题号 ${tc.id} 缺少 assistant 酒馆正文`).toBeGreaterThanOrEqual(1);

      // 合并给 legacy_sparse 的文本也必须同时包含酒馆正文和用户输入
      const mergedLegacy = buildLegacySparseQueryText_ACU(tc.currentInput, turns);
      expect(mergedLegacy).toContain(tc.currentInput.trim());
      expect(mergedLegacy).toContain(assistantTurns[assistantTurns.length - 1].text.trim());
    }

    // 确认无原始 recentTurns 的题目确实获得 120~220 字补全正文
    const fallbackSample = buildTavernStoryPassage_ACU({ id: 'W-Q01', dataset: 'wasteland' });
    expect(fallbackSample.length).toBeGreaterThanOrEqual(120);
    expect(fallbackSample.length).toBeLessThanOrEqual(220);
  });

  it('环境变量解析、max_tokens 透传、429/5xx 指数退避重试、并发保序与无 Key 优雅降级', async () => {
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
      ACU_LLM_BENCHMARK_TEMPERATURE: '1',
      ACU_LLM_BENCHMARK_TIMEOUT_MS: '15000',
      ACU_LLM_BENCHMARK_MAX_TOKENS: '8196',
      ACU_LLM_BENCHMARK_CONTEXT_LIMIT: '120000',
      ACU_LLM_BENCHMARK_CONCURRENCY: '6',
      ACU_LLM_BENCHMARK_LIMIT: '1',
      ACU_LLM_BENCHMARK_OUT: 'scratch/report.md',
    });
    expect(cfg).toEqual({
      baseUrl: 'https://example.invalid/v1/',
      apiKey: 'sk-test-key',
      model: 'gpt-4o-mini',
      temperature: 1,
      timeoutMs: 15000,
      maxTokens: 8196,
      contextLimit: 120000,
      concurrency: 6,
      limit: 1,
      reportOutPath: 'scratch/report.md',
    });
    expect(normalizeChatCompletionsEndpoint_ACU('https://example.invalid/v1/')).toBe(
      'https://example.invalid/v1/chat/completions',
    );
    expect(normalizeChatCompletionsEndpoint_ACU('https://example.invalid/v1/chat/completions')).toBe(
      'https://example.invalid/v1/chat/completions',
    );

    // 验证 max_tokens/temperature 透传、429/503 自动重试成功，且忽略 reasoning_content
    let attempts = 0;
    let capturedBody: Record<string, unknown> | null = null;
    const retryMockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      attempts += 1;
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      if (attempts === 1) {
        return {
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: new Headers(),
          text: async () => 'rate limited',
        };
      }
      if (attempts === 2) {
        return {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          headers: new Headers(),
          text: async () => 'upstream busy',
        };
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers(),
        json: async () => ({
          model: 'gpt-4o-mini',
          choices: [
            {
              message: {
                reasoning_content: '思考过程提到了 AM0001 但这不应该被解析',
                content: '<recall>\nAM0012\nAM0002\n</recall>',
              },
            },
          ],
          usage: { prompt_tokens: 1200, completion_tokens: 45, total_tokens: 1245 },
        }),
      };
    }) as unknown as typeof fetch;

    const invoker = createOpenAiLlmRecallInvoker_ACU(
      { ...cfg!, maxRetries: 3, retryBaseDelayMs: 1 },
      retryMockFetch,
    );
    const resp = await invoker({
      queryId: 'W-Q01',
      dataset: 'wasteland',
      messages: [{ role: 'user', content: 'test' }],
      topK: 20,
      validCodes: ['AM0001', 'AM0002', 'AM0012'],
    });
    expect(retryMockFetch).toHaveBeenCalledTimes(3);
    expect(capturedBody).toMatchObject({
      model: 'gpt-4o-mini',
      temperature: 1,
      max_tokens: 8196,
    });
    expect(resp.content).toBe('<recall>\nAM0012\nAM0002\n</recall>');
    expect(resp.content).not.toContain('AM0001');
    expect(resp.promptTokens).toBe(1200);
    expect(resp.completionTokens).toBe(45);
    expect(resp.totalTokens).toBe(1245);

    // 验证 404/400 非可重试错误立刻失败，不浪费重试次数
    const notFoundFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      headers: new Headers(),
      text: async () => '{"error":{"message":"Model Not Exist"}}',
    })) as unknown as typeof fetch;
    const failFastInvoker = createOpenAiLlmRecallInvoker_ACU(
      { ...cfg!, maxRetries: 3, retryBaseDelayMs: 1 },
      notFoundFetch,
    );
    await expect(
      failFastInvoker({
        queryId: 'W-Q01',
        dataset: 'wasteland',
        messages: [{ role: 'user', content: 'test' }],
        topK: 20,
        validCodes: ['AM0001'],
      }),
    ).rejects.toThrow(/HTTP 404/);
    expect(notFoundFetch).toHaveBeenCalledTimes(1);

    // 验证并发池（concurrency=4 + 倒序完成延迟）最终 perQueryResults 顺序严格与输入题序一致
    const subsetQueries = buildAllComparisonQueryCases_ACU(datasets).slice(0, 6);
    const completionOrder: string[] = [];
    const concurrentInvoker: LlmRecallInvoker_ACU = async (req) => {
      const idx = subsetQueries.findIndex((q) => q.id === req.queryId);
      await new Promise((resolve) => setTimeout(resolve, (subsetQueries.length - idx) * 25));
      completionOrder.push(req.queryId);
      return {
        content: `<recall>\n${subsetQueries[idx].expectedCodes[0] ?? 'NONE'}\n</recall>`,
        promptTokens: 500,
        completionTokens: 20,
        totalTokens: 520,
        model: 'concurrent-mock',
      };
    };
    const concurrentReport = await runComparisonBenchmark_ACU({
      datasets,
      queries: subsetQueries,
      llmInvoker: concurrentInvoker,
      concurrency: 4,
      contextLimit: 120000,
      llmMaxTokens: 8196,
      llmTemperature: 1,
    });
    expect(concurrentReport.concurrency).toBe(4);
    expect(concurrentReport.perQueryResults.map((r) => r.id)).toEqual(
      subsetQueries.map((q) => q.id),
    );
    // 确认确实并发乱序完成过，但最终结果严格保序
    expect(completionOrder).not.toEqual(subsetQueries.map((q) => q.id));
    expect(concurrentReport.markdownReport).toContain('max_tokens=8196');
    expect(concurrentReport.markdownReport).toContain('contextLimit=120000');

    // 验证 HTTP 402 余额不足时：及时中止后续 LLM 调用，且闲聊报错不误算为有效拦截（FP=null）
    const chitchatAndPositive = [
      buildAllComparisonQueryCases_ACU(datasets).find((q) => q.isChitchat)!,
      ...subsetQueries.slice(0, 2),
    ];
    let billingCalls = 0;
    const billingErrInvoker: LlmRecallInvoker_ACU = async () => {
      billingCalls += 1;
      throw new Error('HTTP 402 Payment Required: Insufficient Balance');
    };
    const billingReport = await runComparisonBenchmark_ACU({
      datasets,
      queries: chitchatAndPositive,
      llmInvoker: billingErrInvoker,
      concurrency: 1,
    });
    expect(billingCalls).toBe(1);
    expect(billingReport.groups.all.engines.llm_recall?.errorCount).toBe(3);
    expect(billingReport.groups.all.engines.llm_recall?.chitchatCount).toBe(0);
    expect(billingReport.groups.all.engines.llm_recall?.chitchatFalsePositiveRate).toBeNull();
    expect(billingReport.perQueryResults[0].diffTag).toBe('LLM调用失败(跳过对比)');

    const guide = buildEnvSetupGuide_ACU();
    expect(guide).toContain('ACU_LLM_BENCHMARK_BASE_URL');
    expect(guide).toContain('ACU_LLM_BENCHMARK_API_KEY');
    expect(guide).toContain('ACU_LLM_BENCHMARK_MODEL');
    expect(guide).toContain('ACU_LLM_BENCHMARK_MAX_TOKENS');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cliReport = await runCliBenchmark_ACU({});
      expect(cliReport.topK).toBe(20);
      expect(cliReport.llmEnabled).toBe(false);
      expect(cliReport.groups.standard.queryCount).toBe(88);
      expect(cliReport.groups.standard.positiveCount).toBe(68);
      expect(cliReport.groups.standard.chitchatCount).toBe(20);
      expect(cliReport.groups.stress.queryCount).toBe(32);
      expect(cliReport.groups.all.queryCount).toBe(120);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('全量 120 题对比评测（默认 Top-20 + 同步统计 Recall@5/10/20/MRR）：真实输出量化结果且零作弊', async () => {
    const allQueries = buildAllComparisonQueryCases_ACU(datasets);
    const queryById = new Map(allQueries.map((q) => [q.id, q]));

    let invokedCount = 0;
    const mockLlmInvoker: LlmRecallInvoker_ACU = async (req) => {
      invokedCount += 1;
      const tc = queryById.get(req.queryId);
      expect(tc).toBeDefined();
      expect(req.topK).toBe(20);

      // 断言每次送入 LLM 的消息都严格只提供纪要索引目录，隐藏正文、重要对话与召回标签，且均含酒馆正文段落
      const fullPrompt = req.messages.map((m) => m.content).join('\n');
      expect(fullPrompt).toContain('| 概览 | 编码索引 |');
      expect(fullPrompt).toContain('assistant：“');
      expect(fullPrompt).not.toContain('（无前文对话）');
      expect(fullPrompt).not.toContain('召回标签');
      expect(fullPrompt).not.toContain('实体:');
      expect(fullPrompt).not.toContain('这箱抗生素能救十条命');
      expect(fullPrompt).not.toContain('溶洞深处排列着十二口冰晶蒸馏釜');

      if (tc?.isChitchat) {
        return {
          content: `<all_am>${req.validCodes.slice(0, 6).join(', ')}</all_am>\n<recall>\nNONE\n</recall>`,
          latencyMs: 320,
          promptTokens: 1650,
          completionTokens: 28,
          totalTokens: 1678,
          model: 'mock-llm-catalog-upper-bound',
        };
      }

      // 模拟两道高难加压题失误（仅凭概览目录偶有漏召），验证统计与差异分类的真实性
      if (req.queryId === 'S-F08' || req.queryId === 'S-W13') {
        const wrongCode = tc?.dataset === 'wasteland' ? 'AM0007' : 'FM0004';
        return {
          content: `<recall>\n${wrongCode}\nFM9999\n</recall>`,
          latencyMs: 540,
          promptTokens: 1900,
          completionTokens: 52,
          totalTokens: 1952,
          model: 'mock-llm-catalog-upper-bound',
        };
      }

      const expected = tc?.expectedCodes ?? [];
      return {
        content: `<all_am>${req.validCodes.slice(0, 8).join(', ')}</all_am>\n<recall>\n${expected[0]} | 3d0h0m\nHALLUCINATED999 | 1d0h0m\n${expected.slice(1).join('\n')}\n</recall>`,
        latencyMs: tc?.suite === 'stress' ? 680 : 410,
        promptTokens: tc?.dataset === 'wasteland' ? 2200 : 1850,
        completionTokens: 80,
        totalTokens: (tc?.dataset === 'wasteland' ? 2200 : 1850) + 80,
        model: 'mock-llm-catalog-upper-bound',
      };
    };

    // 默认不传 topK -> 自动使用 DEFAULT_BENCHMARK_TOP_K_ACU (20)
    const report = await runComparisonBenchmark_ACU({
      datasets,
      queries: allQueries,
      llmInvoker: mockLlmInvoker,
    });

    expect(report.topK).toBe(20);
    expect(invokedCount).toBe(120);
    expect(report.llmEnabled).toBe(true);
    expect(report.llmModelLabel).toBe('mock-llm-catalog-upper-bound');

    // 验证分组计数
    expect(report.groups.standard.queryCount).toBe(88);
    expect(report.groups.standard.positiveCount).toBe(68);
    expect(report.groups.standard.chitchatCount).toBe(20);
    expect(report.groups.stress.queryCount).toBe(32);
    expect(report.groups.stress.positiveCount).toBe(32);
    expect(report.groups.stress.chitchatCount).toBe(0);
    expect(report.groups.all.queryCount).toBe(120);
    expect(report.groups.all.positiveCount).toBe(100);
    expect(report.groups.all.chitchatCount).toBe(20);

    // 验证 Recall@5 <= Recall@10 <= Recall@20 单调性，且 topK=20 时 recallAtK === recallAt20
    const hStd = report.groups.standard.engines.hybrid_algo;
    const lStd = report.groups.standard.engines.legacy_sparse;
    const hStress = report.groups.stress.engines.hybrid_algo;
    const lStress = report.groups.stress.engines.legacy_sparse;
    const hAll = report.groups.all.engines.hybrid_algo;
    const lAll = report.groups.all.engines.legacy_sparse;

    for (const metrics of [hStd, lStd, hStress, lStress, hAll, lAll]) {
      expect(metrics.recallAt5!).toBeLessThanOrEqual(metrics.recallAt10! + 1e-9);
      expect(metrics.recallAt10!).toBeLessThanOrEqual(metrics.recallAt20! + 1e-9);
      expect(metrics.recallAtK).toBeCloseTo(metrics.recallAt20!, 6);
    }

    // 常规 88 题（68 正例 + 20 闲聊）在 120/100 长局语料上的核心质量门槛
    expect(hStd.recallAt20).toBeGreaterThanOrEqual(0.9);
    expect(hStd.recallAt5).toBeGreaterThanOrEqual(0.8);
    expect(hStd.mrr).toBeGreaterThanOrEqual(0.7);
    expect(hStd.chitchatFalsePositiveRate).toBeLessThanOrEqual(0.1);
    expect(hStd.recallAt20!).toBeGreaterThan(lStd.recallAt20!);
    expect(hStd.mrr!).toBeGreaterThan(lStd.mrr!);
    expect(hStd.chitchatFalsePositiveRate!).toBeLessThan(lStd.chitchatFalsePositiveRate!);

    // Mock LLM 指标核验（32 条加压题中 30/32 命中、20 条闲聊 0 假阳性）
    const llmStress = report.groups.stress.engines.llm_recall!;
    const llmStandard = report.groups.standard.engines.llm_recall!;
    const llmAll = report.groups.all.engines.llm_recall!;
    expect(llmStress.hitsAt20).toBe(30);
    expect(llmStress.recallAt20).toBeCloseTo(30 / 32, 4);
    expect(llmStandard.chitchatFalsePositiveRate).toBe(0);
    expect(llmAll.totalTokens).toBeGreaterThan(0);
    expect(llmAll.avgLatencyMs).toBeGreaterThan(0);

    // 验证幻觉码均未混入任何 LLM topKCodes
    for (const row of report.perQueryResults) {
      const llmCodes = row.engines.llm_recall?.rankedCodes ?? [];
      expect(llmCodes).not.toContain('HALLUCINATED999');
      expect(llmCodes).not.toContain('FM9999');
    }

    // 验证 Markdown 报表同时展示 Recall@5 / Recall@10 / Recall@20 / MRR
    expect(report.diffEntries.length).toBeGreaterThan(0);
    expect(report.stressByCategory.length).toBe(6);
    expect(report.markdownReport).toContain('## 常规基准题 (88 题)');
    expect(report.markdownReport).toContain('## 高难度加压题 (32 题)');
    expect(report.markdownReport).toContain('## 全量总计 (120 题)');
    expect(report.markdownReport).toContain('Recall@5');
    expect(report.markdownReport).toContain('Recall@10');
    expect(report.markdownReport).toContain('Recall@20');
    expect(report.markdownReport).toContain('MRR');
    expect(report.markdownReport).toContain('闲聊假阳性率');
    expect(report.markdownReport).toContain('Token 消耗');

    // 如实打印 120 题在 Top-20 与 Top-5 下的真实量化结果（绝不作弊放水）
    console.log(
      [
        '[120-Query Long-Campaign Real Benchmark Output (Wasteland=120 rows, Fantasy=100 rows)]',
        `Standard (88q: 68 pos + 20 chitchat):`,
        `  hybrid_algo   -> R@5=${(hStd.recallAt5! * 100).toFixed(1)}% (${hStd.hitsAt5}/68), R@10=${(hStd.recallAt10! * 100).toFixed(1)}% (${hStd.hitsAt10}/68), R@20=${(hStd.recallAt20! * 100).toFixed(1)}% (${hStd.hitsAt20}/68), MRR=${hStd.mrr!.toFixed(4)}, FP=${(hStd.chitchatFalsePositiveRate! * 100).toFixed(1)}% (${hStd.chitchatFalsePositives}/20), avgMs=${hStd.avgLatencyMs.toFixed(2)}`,
        `  legacy_sparse -> R@5=${(lStd.recallAt5! * 100).toFixed(1)}% (${lStd.hitsAt5}/68), R@10=${(lStd.recallAt10! * 100).toFixed(1)}% (${lStd.hitsAt10}/68), R@20=${(lStd.recallAt20! * 100).toFixed(1)}% (${lStd.hitsAt20}/68), MRR=${lStd.mrr!.toFixed(4)}, FP=${(lStd.chitchatFalsePositiveRate! * 100).toFixed(1)}% (${lStd.chitchatFalsePositives}/20), avgMs=${lStd.avgLatencyMs.toFixed(2)}`,
        `Stress   (32q hard):`,
        `  hybrid_algo   -> R@5=${(hStress.recallAt5! * 100).toFixed(1)}% (${hStress.hitsAt5}/32), R@10=${(hStress.recallAt10! * 100).toFixed(1)}% (${hStress.hitsAt10}/32), R@20=${(hStress.recallAt20! * 100).toFixed(1)}% (${hStress.hitsAt20}/32), MRR=${hStress.mrr!.toFixed(4)}`,
        `  legacy_sparse -> R@5=${(lStress.recallAt5! * 100).toFixed(1)}% (${lStress.hitsAt5}/32), R@10=${(lStress.recallAt10! * 100).toFixed(1)}% (${lStress.hitsAt10}/32), R@20=${(lStress.recallAt20! * 100).toFixed(1)}% (${lStress.hitsAt20}/32), MRR=${lStress.mrr!.toFixed(4)}`,
        `All      (120q: 100 pos + 20 chitchat):`,
        `  hybrid_algo   -> R@5=${(hAll.recallAt5! * 100).toFixed(1)}% (${hAll.hitsAt5}/100), R@10=${(hAll.recallAt10! * 100).toFixed(1)}% (${hAll.hitsAt10}/100), R@20=${(hAll.recallAt20! * 100).toFixed(1)}% (${hAll.hitsAt20}/100), MRR=${hAll.mrr!.toFixed(4)}, FP=${(hAll.chitchatFalsePositiveRate! * 100).toFixed(1)}% (${hAll.chitchatFalsePositives}/20)`,
        `  legacy_sparse -> R@5=${(lAll.recallAt5! * 100).toFixed(1)}% (${lAll.hitsAt5}/100), R@10=${(lAll.recallAt10! * 100).toFixed(1)}% (${lAll.hitsAt10}/100), R@20=${(lAll.recallAt20! * 100).toFixed(1)}% (${lAll.hitsAt20}/100), MRR=${lAll.mrr!.toFixed(4)}, FP=${(lAll.chitchatFalsePositiveRate! * 100).toFixed(1)}% (${lAll.chitchatFalsePositives}/20)`,
        'Stress Per-Category (R@5 / R@10 / R@20 / MRR):',
        ...report.stressByCategory.map(
          (c) =>
            `  - ${c.category} (${c.queryCount}q): hybrid ${(c.hybridRecallAt5 * 100).toFixed(1)}% / ${(c.hybridRecallAt10 * 100).toFixed(1)}% / ${(c.hybridRecallAt20 * 100).toFixed(1)}% / ${c.hybridMrr.toFixed(3)} | legacy ${(c.legacyRecallAt5 * 100).toFixed(1)}% / ${(c.legacyRecallAt10 * 100).toFixed(1)}% / ${(c.legacyRecallAt20 * 100).toFixed(1)}% / ${c.legacyMrr.toFixed(3)}`,
        ),
      ].join('\n'),
    );
  });

  it('3-4w TK 动态世界书设定（蓝灯常驻+绿灯触发）：规模达标、条目多样、动态差异显著且严格零剧透/零编码泄露', () => {
    for (const ds of ['wasteland', 'fantasy'] as const) {
      const loreA = buildSimulatedWorldbookLore_ACU(ds, {
        targetTokens: 35000,
        contextText: ds === 'wasteland' ? '诊所 抗生素 短波电台 净水泵' : '钟楼图书馆 星图 雾港走私 银叶草',
        queryId: `${ds}-A`,
      });
      const loreB = buildSimulatedWorldbookLore_ACU(ds, {
        targetTokens: 35000,
        contextText: ds === 'wasteland' ? '北境霜原 废车场 掠夺团 围墙巡逻' : '玫瑰庄园 满月祭典 城防督察 暗影刺客',
        queryId: `${ds}-B`,
      });

      expect(loreA.estimatedTokens).toBeGreaterThanOrEqual(34500);
      expect(loreA.estimatedTokens).toBeLessThanOrEqual(40000);
      expect(loreA.entryCount).toBeGreaterThanOrEqual(120);
      expect(loreA.constantEntryCount).toBeGreaterThanOrEqual(90);
      expect(loreA.dynamicEntryCount).toBeGreaterThanOrEqual(20);
      expect(loreA.matchedKeywordEntryCount).toBeGreaterThan(0);

      // 不同上下文触发的绿灯子集应存在明显差异
      const setA = new Set(loreA.triggeredEntryIds);
      const setB = new Set(loreB.triggeredEntryIds);
      let diffCount = 0;
      for (const id of setA) if (!setB.has(id)) diffCount += 1;
      for (const id of setB) if (!setA.has(id)) diffCount += 1;
      expect(diffCount).toBeGreaterThanOrEqual(8);

      // 条目标题多样性检查
      const titles = [...loreA.text.matchAll(/^## \[世界书条目 #\d+\].*$/gm)].map((m) => m[0]);
      expect(titles.length).toBe(loreA.entryCount);
      expect(new Set(titles).size).toBe(titles.length);

      // 零编码泄露、零召回标签泄露、零题解剧透
      for (const txt of [loreA.text, loreB.text]) {
        expect(txt).not.toMatch(/\b(?:AM|FM)\d{4}\b/i);
        expect(txt).not.toContain('召回标签');
        expect(txt).not.toContain('recall_tags');
        expect(txt).not.toContain('实体:');
        expect(txt).not.toContain('概念:');
        expect(txt).not.toContain('KEY-07B');
        expect(txt).not.toContain('S-404');
        expect(txt).not.toContain('ARC-99');
        expect(txt).not.toContain('147.8MHz');
        expect(txt).not.toContain('这箱抗生素能救十条命');
        expect(txt).not.toContain('溶洞深处排列着十二口冰晶蒸馏釜');
      }
    }
  });

  it('世界书注入 $1、LLM-as-Reference 核心一致性统计与 JSONL 断点续跑读写校验', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'acu-wb-bench-'));
    const checkpointPath = path.join(tmpDir, 'cp.jsonl');
    try {
      const sampleQueries = [
        buildAllComparisonQueryCases_ACU(datasets).find((q) => q.id === 'W-Q01')!,
        buildAllComparisonQueryCases_ACU(datasets).find((q) => q.id === 'F-Q01')!,
        buildAllComparisonQueryCases_ACU(datasets).find((q) => q.isChitchat)!,
      ];

      // 首次运行：第 2 题故意失败，验证仅成功的 2 题写入 checkpoint 且 $1 含世界书、$5 不含召回标签
      const firstCalls: string[] = [];
      let observedPromptTokens = 0;
      const firstInvoker: LlmRecallInvoker_ACU = async (req) => {
        firstCalls.push(req.queryId);
        const joined = req.messages.map((m) => m.content).join('\n');
        expect(joined).toContain('<世界书背景设定>');
        expect(joined).toContain('</世界书背景设定>');
        expect(joined).toContain('| 概览 | 编码索引 |');
        expect(joined).not.toContain('召回标签');
        observedPromptTokens = Math.max(observedPromptTokens, estimateMessagesTokenCount_ACU(req.messages));

        if (req.queryId === 'F-Q01') {
          throw new Error('simulated transient network error');
        }
        const tc = sampleQueries.find((q) => q.id === req.queryId)!;
        return {
          content: tc.isChitchat ? '<recall>\nNONE\n</recall>' : `<recall>\n${tc.expectedCodes[0]}\n</recall>`,
          latencyMs: 250,
          promptTokens: 38500,
          completionTokens: 40,
          totalTokens: 38540,
          model: 'mock-wb-llm',
        };
      };

      const run1 = await runComparisonBenchmark_ACU({
        datasets,
        queries: sampleQueries,
        llmInvoker: firstInvoker,
        worldbookLoreTokens: 35000,
        checkpointPath,
      });

      expect(firstCalls).toEqual(['W-Q01', 'F-Q01', sampleQueries[2].id]);
      expect(observedPromptTokens).toBeGreaterThan(40000);
      expect(run1.groups.all.engines.llm_recall?.errorCount).toBe(1);
      expect(run1.worldbookLore?.enabled).toBe(true);
      expect(run1.worldbookLore?.maxMeasuredPromptTokens).toBe(38500);

      // 确认 checkpoint 仅含 2 条成功记录且绝不含 sk-
      const cpRaw = await fs.readFile(checkpointPath, 'utf8');
      const cpLines = cpRaw.trim().split(/\r?\n/);
      expect(cpLines.length).toBe(2);
      expect(cpRaw).not.toContain('sk-');

      // 第二次续跑：应跳过已完成的 2 题，只调用失败的 F-Q01
      const secondCalls: string[] = [];
      const secondInvoker: LlmRecallInvoker_ACU = async (req) => {
        secondCalls.push(req.queryId);
        const tc = sampleQueries.find((q) => q.id === req.queryId)!;
        return {
          content: `<recall>\n${tc.expectedCodes[0]}\n</recall>`,
          latencyMs: 300,
          promptTokens: 39200,
          completionTokens: 45,
          totalTokens: 39245,
          model: 'mock-wb-llm',
        };
      };

      const run2 = await runComparisonBenchmark_ACU({
        datasets,
        queries: sampleQueries,
        llmInvoker: secondInvoker,
        worldbookLoreTokens: 35000,
        checkpointPath,
      });

      expect(secondCalls).toEqual(['F-Q01']);
      expect(run2.groups.all.engines.llm_recall?.errorCount).toBe(0);
      expect(run2.groups.all.llmReference?.hybrid_algo.evaluatedQueryCount).toBe(3);
      expect(run2.groups.all.llmReference?.hybrid_algo.llmNonEmptyCount).toBe(2);
      expect(run2.groups.all.llmReference?.hybrid_algo.llmEmptyCount).toBe(1);
      expect(run2.markdownReport).toContain('## 核心主表：以 LLM 召回为标准的一致性评估（LLM-as-Reference）');
      expect(run2.markdownReport).toContain('动态世界书注入');
      // LLM-as-Reference 主表应置顶于常规基准题之前
      const refIdx = run2.markdownReport.indexOf('## 核心主表：以 LLM 召回为标准的一致性评估（LLM-as-Reference）');
      const stdIdx = run2.markdownReport.indexOf('## 常规基准题');
      expect(refIdx).toBeGreaterThan(-1);
      expect(refIdx).toBeLessThan(stdIdx);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('纯离线 Checkpoint 重放模式：零外网请求、零 API Key、只读不改文件且缺失题显式报错', async () => {
    expect(resolveReplayCheckpointConfigFromEnv_ACU({})).toBeNull();
    expect(
      resolveReplayCheckpointConfigFromEnv_ACU({
        ACU_LLM_BENCHMARK_CHECKPOINT: 'frozen.jsonl',
      }),
    ).toBeNull();
    expect(
      resolveReplayCheckpointConfigFromEnv_ACU({
        ACU_LLM_BENCHMARK_REPLAY_CHECKPOINT: 'frozen.jsonl',
        ACU_LLM_BENCHMARK_LIMIT: '3',
      }),
    ).toEqual({
      checkpointPath: 'frozen.jsonl',
      limit: 3,
    });
    expect(
      resolveReplayCheckpointConfigFromEnv_ACU({
        ACU_LLM_BENCHMARK_CHECKPOINT: 'frozen2.jsonl',
        ACU_LLM_BENCHMARK_REPLAY_ONLY: '1',
        ACU_LLM_BENCHMARK_MODEL: 'frozen-model-x',
      }),
    ).toEqual({
      checkpointPath: 'frozen2.jsonl',
      modelLabel: 'frozen-model-x',
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'acu-replay-bench-'));
    const cpPath = path.join(tmpDir, 'frozen.jsonl');
    const first3 = buildAllComparisonQueryCases_ACU(datasets).slice(0, 3);
    const frozenLines = first3.map((tc, idx) =>
      JSON.stringify({
        queryId: tc.id,
        dataset: tc.dataset,
        model: 'deepseek-v4.1-flash',
        content: `<recall>\n${tc.expectedCodes[0] ?? 'NONE'}\n</recall>`,
        latencyMs: 1200 + idx * 100,
        promptTokens: 41000 + idx * 50,
        completionTokens: 120,
        totalTokens: 41120 + idx * 50,
        savedAt: '2026-12-07T00:00:00.000Z',
      }),
    );
    const originalContent = `${frozenLines.join('\n')}\n`;
    await fs.writeFile(cpPath, originalContent, 'utf8');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Network call is strictly forbidden in offline replay mode');
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      const loadedMap = await loadLlmCheckpointForReplay_ACU(cpPath);
      expect(loadedMap.size).toBe(3);

      const replayInvoker = createCheckpointReplayLlmRecallInvoker_ACU(cpPath);
      const replayed = await replayInvoker({
        queryId: first3[0].id,
        dataset: first3[0].dataset,
        messages: [{ role: 'user', content: 'unused offline' }],
        topK: 20,
        validCodes: ['AM0001'],
      });
      expect(replayed.model).toBe('deepseek-v4.1-flash');
      expect(replayed.promptTokens).toBe(41000);
      expect(replayed.latencyMs).toBe(1200);

      // 缺失题必须显式报错，绝不静默忽略
      await expect(
        replayInvoker({
          queryId: 'MISSING-Q999',
          dataset: 'wasteland',
          messages: [],
          topK: 20,
          validCodes: [],
        }),
      ).rejects.toThrow(/MISSING-Q999/);

      // CLI 纯离线重放：零 API Key、零 fetch、只读不改 checkpoint 文件
      const cliReport = await runCliBenchmark_ACU({
        ACU_LLM_BENCHMARK_REPLAY_CHECKPOINT: cpPath,
        ACU_LLM_BENCHMARK_LIMIT: '3',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(cliReport.llmEnabled).toBe(true);
      expect(cliReport.llmModelLabel).toBe('deepseek-v4.1-flash');
      expect(cliReport.groups.all.engines.llm_recall?.errorCount).toBe(0);
      expect(cliReport.groups.all.engines.llm_recall?.totalPromptTokens).toBe(41000 + 41050 + 41100);
      expect(cliReport.groups.all.llmReference?.hybrid_algo.evaluatedQueryCount).toBe(3);

      // 确认冻结文件未被改写
      const afterContent = await fs.readFile(cpPath, 'utf8');
      expect(afterContent).toBe(originalContent);

      // 请求超出 checkpoint 覆盖的题数时应显式报错（缺失第 4 题）
      await expect(
        runCliBenchmark_ACU({
          ACU_LLM_BENCHMARK_CHECKPOINT: cpPath,
          ACU_LLM_BENCHMARK_REPLAY_ONLY: '1',
          ACU_LLM_BENCHMARK_LIMIT: '4',
        }),
      ).rejects.toThrow(/missing 1 queryId/i);

      // 支持 ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS=1 与离线重放组合运行
      const v3FullCliReport = await runCliBenchmark_ACU({
        ACU_LLM_BENCHMARK_REPLAY_CHECKPOINT: cpPath,
        ACU_LLM_BENCHMARK_V3_REPROCESSED_TAGS: '1',
        ACU_LLM_BENCHMARK_LIMIT: '3',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(v3FullCliReport.llmEnabled).toBe(true);
      expect(v3FullCliReport.groups.all.queryCount).toBe(3);
    } finally {
      fetchSpy.mockRestore();
      logSpy.mockRestore();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('buildV3ReprocessedDataset_ACU 硬性校验：非标签列 100% 逐字不变、弱模型空标签保留、所有前因严格满足 prevRowOrder < currentRowOrder', () => {
    const pairs: Array<{ name: string; base: Record<string, any>; sheetKey: string }> = [
      { name: 'wasteland', base: buildWastelandDataset_ACU(), sheetKey: 'sheet_w_chronicle' },
      { name: 'fantasy', base: buildFantasyMysteryDataset_ACU(), sheetKey: 'sheet_f_chronicle' },
    ];

    for (const { name, base, sheetKey } of pairs) {
      const baseSnapshot = JSON.stringify(base);
      const reprocessed = buildV3ReprocessedDataset_ACU(base);

      // 不原地修改原始数据集
      expect(JSON.stringify(base)).toBe(baseSnapshot);

      // LLM 看到的纪要索引目录必须逐字 100% 一致（确保复用冻结 LLM 断点零偏差）
      expect(formatChronicleIndexForLlmRecall_ACU(reprocessed)).toBe(
        formatChronicleIndexForLlmRecall_ACU(base),
      );
      expect(formatBackgroundSheetsForLlmRecall_ACU(reprocessed)).toBe(
        formatBackgroundSheetsForLlmRecall_ACU(base),
      );

      // 所有非纪要表完全一致
      for (const key of Object.keys(base)) {
        if (key === sheetKey) continue;
        expect(reprocessed[key], `${name}.${key} 被意外改动`).toEqual(base[key]);
      }

      const baseRows = base[sheetKey].content as (string | null)[][];
      const nextRows = reprocessed[sheetKey].content as (string | null)[][];
      expect(nextRows.length).toBe(baseRows.length);
      expect(nextRows[0]).toEqual(baseRows[0]);

      const tagColIdx = baseRows[0].indexOf('召回标签');
      const codeColIdx = baseRows[0].indexOf('编码索引');
      expect(tagColIdx).toBeGreaterThan(0);
      expect(codeColIdx).toBeGreaterThan(0);

      const rowOrderByCode = new Map<string, number>();
      for (let r = 1; r < baseRows.length; r += 1) {
        const code = String(baseRows[r][codeColIdx] ?? '').trim().toUpperCase();
        rowOrderByCode.set(code, r - 1);
      }

      let emptyCount = 0;
      let causalEdgeCount = 0;
      let arcRowCount = 0;
      let subtextRowCount = 0;

      for (let r = 1; r < baseRows.length; r += 1) {
        const bRow = baseRows[r];
        const nRow = nextRows[r];
        expect(nRow.length).toBe(bRow.length);

        // 除召回标签列外，每一列都必须逐字 100% 一致
        for (let c = 0; c < bRow.length; c += 1) {
          if (c === tagColIdx) continue;
          expect(nRow[c], `${name} row ${r} col ${c} 被改动`).toBe(bRow[c]);
        }

        const baseTag = String(bRow[tagColIdx] ?? '');
        const nextTag = String(nRow[tagColIdx] ?? '');

        // 原空标签（weak_model_no_tag）必须严格保持空字符串不动
        if (!baseTag.trim()) {
          emptyCount += 1;
          expect(nextTag, `${name} row ${r} 空标签被意外填充`).toBe('');
          continue;
        }

        // 原非结构化弱模型自由文本标签保持原样不动
        if (!baseTag.includes('实体:') && !baseTag.includes('概念:')) {
          expect(nextTag, `${name} row ${r} 弱模型自由文本标签被意外改动`).toBe(baseTag);
          continue;
        }

        // 校验前因编码严格存在于语料中且严格满足 prevRowOrder < currentRowOrder（零未来剧透、零自指）
        const currentOrder = r - 1;
        const pool = buildConfidencePool_ACU(reprocessed);
        const rowId = String(nRow[0] ?? '');
        const meta = pool.rowMetaByRowId.get(rowId);
        expect(meta).toBeDefined();
        for (const prevCode of meta?.causalPrevCodes || []) {
          const prevOrder = rowOrderByCode.get(prevCode.toUpperCase());
          expect(prevOrder, `${name} row ${rowId} 存在非法前因编码 ${prevCode}`).toBeDefined();
          expect(
            prevOrder!,
            `${name} row ${rowId} 前因 ${prevCode} 违反因果时序 (${prevOrder} >= ${currentOrder})`,
          ).toBeLessThan(currentOrder);
          causalEdgeCount += 1;
        }
        if ((meta?.arcThreads || []).length > 0) arcRowCount += 1;
        if ((meta?.subtextCues || []).length > 0) subtextRowCount += 1;
      }

      expect(emptyCount).toBeGreaterThanOrEqual(2);
      expect(causalEdgeCount).toBeGreaterThan(20);
      expect(arcRowCount).toBeGreaterThan(20);
      expect(subtextRowCount).toBeGreaterThan(30);
    }
  });
});
