import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableDataObject_ACU } from '../../../src/shared/models/table-data';
import {
  GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU,
  GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
  buildGeminiDecisionsHeaders_ACU,
  normalizeGeminiDecisionsEndpoint_ACU,
  parseAndValidateGeminiDecisionsAnswers_ACU,
  type GeminiDecisionsScoreBatchRequest_ACU,
  type GeminiDecisionsScoreBatchResult_ACU,
  type GeminiDecisionsScoreQuestion_ACU,
} from '../../../src/data/gateways/gemini-decisions-gateway';
import {
  OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU,
  OPENAI_DECISIONS_DEFAULT_MODEL_ACU,
  buildOpenAIDecisionsHeaders_ACU,
  convertCriteriaToOpenAIDecisionLevels_ACU,
  normalizeOpenAIDecisionsEndpoint_ACU,
  parseAndValidateOpenAIDecisionsAnswers_ACU,
  requestOpenAIDecisionsScoreBatch_ACU,
} from '../../../src/data/gateways/openai-decisions-gateway';
import {
  DecisionsApiHttpError_ACU,
  buildDecisionsProxyUrl_ACU,
  buildDecisionsTransportHeaders_ACU,
  resolveDecisionsRequestUrl_ACU,
  sanitizeDecisionErrorText_ACU,
} from '../../../src/data/gateways/decisions-transport';
import { requestGeminiDecisionsScoreBatch_ACU } from '../../../src/data/gateways/gemini-decisions-gateway';
import {
  HYBRID_ALGO_DECISION_SCORING_KEY_ACU,
  buildDefaultHybridAlgoDecisionScoringConfig_ACU,
  readHybridAlgoDecisionScoringConfig_ACU,
  saveHybridAlgoDecisionScoringConfig_ACU,
} from '../../../src/service/hybrid-algo-recall/decision-model-config';
import {
  DECISION_MODEL_SCORE_CRITERIA_ACU,
  DECISION_MODEL_TAG_BUDGETS_ACU,
  buildCompactDecisionTagHint_ACU,
  clearDecisionModelScoreCache_ACU,
  runHybridAlgoDecisionModelRecall_ACU,
} from '../../../src/service/hybrid-algo-recall/decision-model-scorer';

const runtimeMocks = vi.hoisted(() => ({
  saveGlobalMetaOk: true,
  notifyCalls: [] as Array<{ kind: string; text: string; options?: unknown }>,
  blueLightCalls: [] as Array<{ codes: string[]; all?: boolean }>,
  currentBlueLights: new Set<string>(),
  hostRequestHeaders: { 'X-CSRF-Token': 'csrf-token-123', 'content-type': 'text/plain', authorization: 'Bearer host-should-not-win' } as Record<string, string>,
  debugLogs: [] as string[],
  warnLogs: [] as string[],
}));

vi.mock('../../../src/data/gateways/ai-gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/data/gateways/ai-gateway')>();
  return {
    ...actual,
    getHostRequestHeaders_ACU: vi.fn(() => ({ ...runtimeMocks.hostRequestHeaders })),
  };
});

vi.mock('../../../src/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/utils')>();
  return {
    ...actual,
    logDebug_ACU: vi.fn((...args: unknown[]) => {
      runtimeMocks.debugLogs.push(args.map((a) => String(a)).join(' '));
    }),
    logWarn_ACU: vi.fn((...args: unknown[]) => {
      runtimeMocks.warnLogs.push(args.map((a) => String(a)).join(' '));
    }),
  };
});

vi.mock('../../../src/data/repositories/profile-repo', () => ({
  globalMeta_ACU: {} as Record<string, any>,
  saveGlobalMeta_ACU: vi.fn(() => runtimeMocks.saveGlobalMetaOk),
}));

vi.mock('../../../src/shared/notice-hub', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/shared/notice-hub')>();
  return {
    ...actual,
    notify_ACU: vi.fn((kind: string, text: string, options?: unknown) => {
      runtimeMocks.notifyCalls.push({ kind, text, options });
    }),
  };
});

vi.mock('../../../src/service/worldbook/chronicle-blue-light', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/worldbook/chronicle-blue-light')>();
  return {
    ...actual,
    applyChronicleTableBlueLights_ACU: vi.fn(async (codes: readonly string[], options: any = {}) => {
      options.assertActive?.();
      const normalized = Array.from(codes || []).map((c) => String(c));
      runtimeMocks.blueLightCalls.push({ codes: normalized, all: options.all });
      if (options.all === true) {
        runtimeMocks.currentBlueLights = new Set(['__ALL__']);
        return 999;
      }
      runtimeMocks.currentBlueLights = new Set(normalized);
      return normalized.length;
    }),
  };
});

function buildChronicleTable(count: number, opts: { withTags?: boolean; onlyTags?: boolean } = {}): TableDataObject_ACU {
  const rows: (string | null)[][] = [
    [null, '时间跨度', '地点', '概要', '编码索引', '纪要', '重要对话', '召回标签'],
  ];
  for (let i = 0; i < count; i += 1) {
    const code = `AM${String(i + 1).padStart(4, '0')}`;
    const tags = opts.withTags
      ? `实体:林建国(老林),旧诊所 | 概念:伤病救治,线索追查 | 重要度:high | 伏笔:药箱下落 | 暗指:雨夜咳嗽 | 自由词:不应该出现`
      : '';
    if (opts.onlyTags) {
      rows.push([String(i + 1), '', '', '', code, '', '', tags || '实体:测试']);
    } else {
      rows.push([
        String(i + 1),
        `第${i + 1}天`,
        `地点${i + 1}`,
        `第${i + 1}条概要：林建国与药箱线索`,
        code,
        `第${i + 1}条完整纪要正文：这是编号 ${code} 的详细事件经过。`,
        `林建国：“第${i + 1}句关键对话。”`,
        tags,
      ]);
    }
  }
  return {
    sheet_chronicle: {
      uid: 'sheet_chronicle',
      name: '纪要表',
      content: rows,
    },
  };
}

describe('gemini-decisions-gateway helpers', () => {
  it('规范化官方端点与自定义反代路径，拒绝非 http/https 协议', () => {
    expect(normalizeGeminiDecisionsEndpoint_ACU('')).toBe(GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU);
    expect(normalizeGeminiDecisionsEndpoint_ACU('https://generativelanguage.googleapis.com')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/decisions',
    );
    expect(normalizeGeminiDecisionsEndpoint_ACU('https://proxy.example.com/v1beta/')).toBe(
      'https://proxy.example.com/v1beta/decisions',
    );
    expect(normalizeGeminiDecisionsEndpoint_ACU('https://proxy.example.com/custom/decisions')).toBe(
      'https://proxy.example.com/custom/decisions',
    );
    expect(() => normalizeGeminiDecisionsEndpoint_ACU('ftp://example.com/v1beta/decisions')).toThrow();
    expect(() => normalizeGeminiDecisionsEndpoint_ACU('not-a-url')).toThrow();
  });

  it('构建直连请求头时仅带 Content-Type 与 x-goog-api-key', () => {
    const headers = buildGeminiDecisionsHeaders_ACU('AIza-test-key');
    expect(headers).toEqual({
      'Content-Type': 'application/json',
      'x-goog-api-key': 'AIza-test-key',
    });
  });

  it('scoreChecked 严格按 ID 对齐并拒绝缺失、多余、拒答、非 score 与越界分数', () => {
    const questions: GeminiDecisionsScoreQuestion_ACU[] = [
      { id: 'f_0', instructions: 'q0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
      { id: 'f_1', instructions: 'q1', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
    ];

    // 乱序返回仍按 ID 严格对齐
    const valid = parseAndValidateGeminiDecisionsAnswers_ACU(
      {
        answers: {
          f_1: { type: 'score', score: 2.6, confidence: 0.8 },
          f_0: { type: 'score', score: 0.4, confidence: 0.9 },
        },
      },
      questions,
      'fine#1',
    );
    expect(valid.answersById.f_0.score).toBe(0.4);
    expect(valid.answersById.f_1.score).toBe(2.6);

    // 缺失 ID 报错
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        { answers: { f_0: { type: 'score', score: 1.0 } } },
        questions,
      ),
    ).toThrow(/缺少题目 ID/);

    // 多出未知 ID 报错
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        {
          answers: {
            f_0: { type: 'score', score: 1.0 },
            f_1: { type: 'score', score: 2.0 },
            f_extra: { type: 'score', score: 1.0 },
          },
        },
        questions,
      ),
    ).toThrow(/未请求的题目 ID/);

    // 非 score 类型报错
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        {
          answers: {
            f_0: { type: 'choose', score: 1.0 },
            f_1: { type: 'score', score: 2.0 },
          },
        },
        questions,
      ),
    ).toThrow(/类型异常/);

    // 拒答报错
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        {
          answers: {
            f_0: { type: 'score', score: 0, refusal: 'blocked' },
            f_1: { type: 'score', score: 2.0 },
          },
        },
        questions,
      ),
    ).toThrow(/拒答/);

    // 越界或 NaN 报错
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        {
          answers: {
            f_0: { type: 'score', score: 3.5 },
            f_1: { type: 'score', score: 2.0 },
          },
        },
        questions,
      ),
    ).toThrow(/分值越界/);
    expect(() =>
      parseAndValidateGeminiDecisionsAnswers_ACU(
        {
          answers: {
            f_0: { type: 'score', score: Number.NaN },
            f_1: { type: 'score', score: 2.0 },
          },
        },
        questions,
      ),
    ).toThrow(/分值越界/);
  });
});

describe('buildCompactDecisionTagHint_ACU', () => {
  it('按 32/16/16/16 UTF-16 字符预算整项跳过并剔除重要度与自由词', () => {
    const raw =
      '实体:林建国(老林),旧诊所,这是一个非常非常长到必然超出预算的超长实体名称,短名 | '
      + '概念:伤病救治,医疗补给,超出十六个字符预算的概念项名 | '
      + '重要度:milestone | '
      + '伏笔:药箱下落,密室钥匙,超级长的伏笔描述超过了十六字预算 | '
      + '暗指:雨夜咳嗽,旧伤复发,很长很长很长很长的潜台词提示 | '
      + '自由词:绝不能透传的自由词';

    const hint = buildCompactDecisionTagHint_ACU(raw);
    expect(hint).toContain('林建国(老林)');
    expect(hint).toContain('旧诊所');
    expect(hint).toContain('短名');
    expect(hint).not.toContain('超出预算的超长实体');
    expect(hint).not.toContain('milestone');
    expect(hint).not.toContain('重要度');
    expect(hint).not.toContain('绝不能透传的自由词');

    // 验证四栏各自严格在 UTF-16 预算内
    const sectionMap = new Map(
      hint.split(' | ').map((part) => {
        const idx = part.indexOf(':');
        return [part.slice(0, idx), part.slice(idx + 1)];
      }),
    );
    expect((sectionMap.get('实体') || '').length).toBeLessThanOrEqual(DECISION_MODEL_TAG_BUDGETS_ACU.entities);
    expect((sectionMap.get('概念') || '').length).toBeLessThanOrEqual(DECISION_MODEL_TAG_BUDGETS_ACU.concepts);
    expect((sectionMap.get('伏笔') || '').length).toBeLessThanOrEqual(DECISION_MODEL_TAG_BUDGETS_ACU.openHooks);
    expect((sectionMap.get('暗指') || '').length).toBeLessThanOrEqual(DECISION_MODEL_TAG_BUDGETS_ACU.subtextCues);
  });

  it('无标签或空占位时返回空字符串', () => {
    expect(buildCompactDecisionTagHint_ACU('')).toBe('');
    expect(buildCompactDecisionTagHint_ACU('无')).toBe('');
  });
});

describe('runHybridAlgoDecisionModelRecall_ACU 两阶段调度', () => {
  beforeEach(() => {
    clearDecisionModelScoreCache_ACU();
  });

  const baseConfig = {
    ...buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
    enabled: true,
    apiKey: 'AIza-unit-test-key',
    model: GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
    minScore: 2.0,
    timeoutMs: 15_000,
  };

  it('仅含召回标签而无正文/概要/对话的行不计入有效候选，返回 skipped(no_rows)', async () => {
    const requestBatch = vi.fn();
    const res = await runHybridAlgoDecisionModelRecall_ACU({
      tableData: buildChronicleTable(3, { onlyTags: true }),
      currentInput: '药箱在哪里？',
      recentTurns: [],
      config: baseConfig,
      requestBatch,
    });
    expect(res.status).toBe('skipped');
    if (res.status === 'skipped') {
      expect(res.reason).toBe('no_rows');
    }
    expect(requestBatch).not.toHaveBeenCalled();
  });

  it('单批精排（<= 40 条）：跳过粗筛，单次原文细评且不附带召回标签', async () => {
    const calls: GeminiDecisionsScoreBatchRequest_ACU[] = [];
    const res = await runHybridAlgoDecisionModelRecall_ACU({
      tableData: buildChronicleTable(12, { withTags: true }),
      currentInput: '旧诊所的药箱还在吗？',
      recentTurns: [{ role: 'assistant', text: '雨夜里有人敲响了门。' }],
      config: baseConfig,
      requestBatch: async (req) => {
        calls.push(req);
        const answersById: Record<string, { id: string; score: number }> = {};
        for (const q of req.questions) {
          answersById[q.id] = { id: q.id, score: q.id === 'f_2' || q.id === 'f_9' ? 2.5 : 0.6 };
        }
        return { answersById };
      },
    });

    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.coarseExecuted).toBe(false);
      expect(res.coarseBatchCount).toBe(0);
      expect(res.fineBatchCount).toBe(1);
      expect(res.selectedIndexCodes).toEqual(['AM0003', 'AM0010']);
    }
    expect(calls).toHaveLength(1);
    expect(calls[0].batchLabel).toBe('fine#1');
    expect(calls[0].questions).toHaveLength(12);
    // 细评正文包含原文和重要对话，绝不附带辅助标签
    expect(calls[0].questions[0].instructions).toContain('详细事件经过');
    expect(calls[0].questions[0].instructions).toContain('重要对话');
    expect(calls[0].questions[0].instructions).not.toContain('辅助标签');
  });

  it('长聊天（> 120 条）：粗筛按 120 条分批带紧凑标签与免责声明，Top-40 独立原文细评不透传标签或粗筛分', async () => {
    const calls: GeminiDecisionsScoreBatchRequest_ACU[] = [];
    const res = await runHybridAlgoDecisionModelRecall_ACU({
      tableData: buildChronicleTable(135, { withTags: true }),
      currentInput: '追查药箱下落',
      recentTurns: [],
      config: baseConfig,
      requestBatch: async (req) => {
        calls.push(req);
        const answersById: Record<string, { id: string; score: number }> = {};
        if (req.batchLabel?.startsWith('coarse#')) {
          for (const q of req.questions) {
            const idx = Number(q.id.slice(2));
            // 让 100..134（35 条）以及 5..14（10 条同分检验稳定排序）进入高位
            let score = 0.5;
            if (idx >= 100) score = 2.8;
            else if (idx >= 5 && idx <= 14) score = 2.0;
            answersById[q.id] = { id: q.id, score };
          }
        } else {
          for (const q of req.questions) {
            const idx = Number(q.id.slice(2));
            answersById[q.id] = { id: q.id, score: idx === 5 || idx === 134 ? 2.9 : 1.1 };
          }
        }
        return { answersById };
      },
    });

    expect(calls).toHaveLength(3);
    // 两批粗筛：120 + 15
    expect(calls[0].batchLabel).toBe('coarse#1');
    expect(calls[0].questions).toHaveLength(120);
    expect(calls[1].batchLabel).toBe('coarse#2');
    expect(calls[1].questions).toHaveLength(15);
    expect(calls[0].questions[0].instructions).toContain('辅助标签:');
    expect(calls[0].questions[0].instructions).toContain('标签可能不准确');
    expect(calls[0].questions[0].instructions).not.toContain('详细事件经过');

    // 第三次是细评 Top-40：35 条(100..134) + 同分稳定排序的前 5 条(5..9)
    expect(calls[2].batchLabel).toBe('fine#1');
    expect(calls[2].questions).toHaveLength(40);
    const fineIds = calls[2].questions.map((q) => q.id);
    expect(fineIds).toContain('f_134');
    expect(fineIds).toContain('f_5');
    expect(fineIds).toContain('f_9');
    expect(fineIds).not.toContain('f_10');
    // 细评绝不泄露辅助标签或粗筛分数
    expect(calls[2].questions[0].instructions).toContain('详细事件经过');
    expect(calls[2].questions[0].instructions).not.toContain('辅助标签');
    expect(calls[2].questions[0].instructions).not.toContain('2.8');

    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.coarseExecuted).toBe(true);
      expect(res.coarseBatchCount).toBe(2);
      expect(res.selectedIndexCodes).toEqual(['AM0006', 'AM0135']);
    }
  });

  describe('同阶段有界并发', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    function tiedScores(req: GeminiDecisionsScoreBatchRequest_ACU): GeminiDecisionsScoreBatchResult_ACU {
      return { answersById: Object.fromEntries(req.questions.map(({ id }) => [id, { id, score: 2 }])) };
    }

    function controlledBatches() {
      const calls: Array<{
        req: GeminiDecisionsScoreBatchRequest_ACU;
        finish: () => void;
        fail: (error: Error) => void;
      }> = [];
      const requestBatch = (req: GeminiDecisionsScoreBatchRequest_ACU) =>
        new Promise<GeminiDecisionsScoreBatchResult_ACU>((resolve, reject) => {
          calls.push({ req, finish: () => resolve(tiedScores(req)), fail: reject });
        });
      return { calls, requestBatch, labels: () => calls.map(({ req }) => req.batchLabel) };
    }

    const input = {
      tableData: buildChronicleTable(361),
      currentInput: '追查药箱',
      recentTurns: [],
      config: { ...baseConfig, fineTopK: 121 },
    };

    it('并发 3 按完成补位，粗排全部完成才精排；乱序同分与串行的批标签、Top-K、计数和结果一致', async () => {
      const { calls, labels, requestBatch } = controlledBatches();
      const parallel = runHybridAlgoDecisionModelRecall_ACU({ ...input, requestBatch, useCache: false });
      const coarse = ['coarse#1', 'coarse#2', 'coarse#3', 'coarse#4'];
      const fine = ['fine#1', 'fine#2', 'fine#3', 'fine#4'];
      expect(labels()).toEqual(coarse.slice(0, 3));
      calls[1].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual(coarse);
      calls[3].finish();
      calls[2].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual(coarse);
      calls[0].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual([...coarse, ...fine.slice(0, 3)]);
      calls[6].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual([...coarse, ...fine]);
      calls[7].finish();
      calls[5].finish();
      calls[4].finish();
      const result = await parallel;
      expect(result).toMatchObject({
        status: 'success', coarseBatchCount: 4, fineBatchCount: 4, returnedScoreCount: 482,
        coarseCandidateCount: 361, fineCandidateCount: 121,
        selectedIndexCodes: Array.from({ length: 121 }, (_, i) => `AM${String(i + 1).padStart(4, '0')}`),
      });

      const serial = controlledBatches();
      const sequential = runHybridAlgoDecisionModelRecall_ACU({
        ...input, config: { ...input.config, batchConcurrency: 1 }, requestBatch: serial.requestBatch, useCache: false,
      });
      for (const [i, { req }] of calls.entries()) {
        expect(serial.calls).toHaveLength(i + 1);
        expect(serial.calls[i].req.batchLabel).toBe(req.batchLabel);
        expect(serial.calls[i].req.questions).toEqual(req.questions);
        serial.calls[i].finish();
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(await sequential).toEqual(result);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('首错停止领取、取消同阶段在途并保留原错误；迟到的成功或失败都不写缓存', async () => {
      const { calls, labels, requestBatch } = controlledBatches();
      const pending = runHybridAlgoDecisionModelRecall_ACU({ ...input, requestBatch });
      const error = new DecisionsApiHttpError_ACU('HTTP 429', { stage: 'coarse#2', status: 429, transportMode: 'direct' });
      calls[1].fail(error);
      await expect(pending).rejects.toBe(error);
      expect(calls.every(({ req }) => req.signal?.aborted)).toBe(true);
      calls[0].finish();
      calls[2].fail(new Error('迟到的拒绝'));
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual(['coarse#1', 'coarse#2', 'coarse#3']);
      expect(vi.getTimerCount()).toBe(0);
      const next = await runHybridAlgoDecisionModelRecall_ACU({ ...input, requestBatch: async req => tiedScores(req) });
      expect(next).toMatchObject({ status: 'success', cacheStatus: 'miss' });
    });

    it('无缓存直接精排：并发 2 的批次缺分时立即停止，保留失败批标签', async () => {
      const { calls, labels, requestBatch } = controlledBatches();
      const pending = runHybridAlgoDecisionModelRecall_ACU({
        ...input, useCache: false, config: { ...input.config, coarseThreshold: 400, batchConcurrency: 2 },
        requestBatch: req => req.batchLabel === 'fine#2' ? Promise.resolve({ answersById: {} }) : requestBatch(req),
      });
      await expect(pending).rejects.toThrow(/细评阶段缺失有效分值.*fine#2/);
      expect(calls[0].req.signal?.aborted).toBe(true);
      calls[0].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual(['fine#1']);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('粗排补位和精排共享整轮截止时间，未完成的精排超时后中止且不再补位', async () => {
      const { calls, labels, requestBatch } = controlledBatches();
      const pending = runHybridAlgoDecisionModelRecall_ACU({ ...input, requestBatch });
      const rejected = expect(pending).rejects.toThrow(/总超时.*15000ms.*fine/);
      expect(calls.map(({ req }) => req.timeoutMs)).toEqual([15000, 15000, 15000]);
      await vi.advanceTimersByTimeAsync(5000);
      calls[1].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(calls[3].req.timeoutMs).toBe(10000);
      await vi.advanceTimersByTimeAsync(9800);
      calls[0].finish();
      calls[2].finish();
      calls[3].finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.slice(4).map(({ req }) => req.timeoutMs)).toEqual([200, 200, 200]);
      await vi.advanceTimersByTimeAsync(200);
      await rejected;
      expect(calls.slice(4).every(({ req }) => req.signal?.aborted)).toBe(true);
      calls.slice(4).forEach(call => call.finish());
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).not.toContain('fine#4');
    });

    it.each([true, false])('外部立即取消：停发并中止在途，最后一位共享等待者退出才取消（useCache=%s）', async useCache => {
      const { calls, labels, requestBatch } = controlledBatches();
      const first = new AbortController();
      const last = new AbortController();
      const options = { ...input, useCache, requestBatch };
      const pending = runHybridAlgoDecisionModelRecall_ACU({ ...options, signal: first.signal });
      const shared = useCache ? runHybridAlgoDecisionModelRecall_ACU({
        ...options, signal: last.signal, config: { ...input.config, batchConcurrency: 1 },
      }) : null;
      first.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      if (shared) {
        expect(calls.every(({ req }) => !req.signal?.aborted)).toBe(true);
        // 已有响应等待微任务处理时，最后等待者退出也不能触发下一批。
        calls[0].finish();
        last.abort();
        await expect(shared).rejects.toMatchObject({ name: 'AbortError' });
      }
      expect(calls.every(({ req }) => req.signal?.aborted)).toBe(true);
      calls.forEach(call => call.finish());
      await vi.advanceTimersByTimeAsync(0);
      expect(labels()).toEqual(['coarse#1', 'coarse#2', 'coarse#3']);
      expect(vi.getTimerCount()).toBe(0);
      const next = await runHybridAlgoDecisionModelRecall_ACU({ ...input, requestBatch: async req => tiedScores(req) });
      expect(next).toMatchObject({ cacheStatus: 'miss' });
    });
  });
});

describe('decision-model-config 独立持久化与回滚', () => {
  beforeEach(async () => {
    const repo = await import('../../../src/data/repositories/profile-repo');
    delete repo.globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU];
    runtimeMocks.saveGlobalMetaOk = true;
  });

  it('旧配置缺少并发数时默认 3 且不回写，非法值保留诊断，局部保存失败不改动原配置', async () => {
    const repo = await import('../../../src/data/repositories/profile-repo');
    const previous = { enabled: true, fineTopK: 70, model: 'custom' };
    repo.globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU] = previous;
    vi.mocked(repo.saveGlobalMeta_ACU).mockClear();
    expect(readHybridAlgoDecisionScoringConfig_ACU()).toMatchObject({
      config: { ...previous, batchConcurrency: 3 }, diagnostics: [], source: 'stored',
    });
    expect(previous).not.toHaveProperty('batchConcurrency');
    for (const batchConcurrency of [0, 4, 1.5, NaN]) {
      const invalid = { ...previous, batchConcurrency };
      repo.globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU] = invalid;
      const read = readHybridAlgoDecisionScoringConfig_ACU();
      expect(read.config.batchConcurrency).toBe(3);
      expect(read.diagnostics.join()).toContain('batchConcurrency');
      expect(saveHybridAlgoDecisionScoringConfig_ACU({ batchConcurrency }).ok).toBe(false);
      expect(repo.globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU]).toBe(invalid);
    }
    expect(repo.saveGlobalMeta_ACU).not.toHaveBeenCalled();
    expect(saveHybridAlgoDecisionScoringConfig_ACU({ batchConcurrency: 2 }).ok).toBe(true);
    runtimeMocks.saveGlobalMetaOk = false;
    expect(saveHybridAlgoDecisionScoringConfig_ACU({ batchConcurrency: 1 }).ok).toBe(false);
    expect(readHybridAlgoDecisionScoringConfig_ACU().config).toMatchObject({ ...previous, batchConcurrency: 2 });
  });

  it('默认关闭，支持局部保存与保存失败回滚', async () => {
    const initial = readHybridAlgoDecisionScoringConfig_ACU();
    expect(initial.source).toBe('default');
    expect(initial.config.enabled).toBe(false);
    expect(initial.config.model).toBe(GEMINI_DECISIONS_DEFAULT_MODEL_ACU);
    expect(initial.config.minScore).toBe(2.0);

    const saved = saveHybridAlgoDecisionScoringConfig_ACU({
      enabled: true,
      apiKey: 'AIza-secret',
      minScore: 2.3,
    });
    expect(saved.ok).toBe(true);
    expect(readHybridAlgoDecisionScoringConfig_ACU().config).toMatchObject({
      enabled: true,
      apiKey: 'AIza-secret',
      minScore: 2.3,
    });

    // 保存失败时必须完整回滚
    runtimeMocks.saveGlobalMetaOk = false;
    const failed = saveHybridAlgoDecisionScoringConfig_ACU({ minScore: 1.5 });
    expect(failed.ok).toBe(false);
    expect(readHybridAlgoDecisionScoringConfig_ACU().config.minScore).toBe(2.3);
  });
});

describe('runHybridAlgoNormalModeRecall_ACU 决策模型三轮回归（命中→零命中清灯→失败告警回退）', () => {
  beforeEach(() => {
    runtimeMocks.notifyCalls = [];
    runtimeMocks.blueLightCalls = [];
    runtimeMocks.currentBlueLights = new Set();
  });

  it('第 1 轮命中 A → 第 2 轮纯寒暄零命中撤回蓝灯（不走 all:true）→ 第 3 轮超时显式告警并回退本轮本地召回', async () => {
    const { runHybridAlgoNormalModeRecall_ACU, getLastHybridAlgoRecallDiagnostic_ACU } = await import(
      '../../../src/service/hybrid-algo-recall/runtime'
    );
    const tableData = buildChronicleTable(5, { withTags: true });
    const decisionConfig = {
      ...buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
      enabled: true,
      apiKey: 'AIza-test',
      minScore: 2.0,
    };
    const plan = {
      resultCount: 2,
      recentFixedCount: 1,
      minRelevance: 0.1,
      mmrPenalty: 0.78,
      recencyHalfLifeRows: 25,
    };

    // 第 1 轮：命中 AM0001
    const turn1 = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '林建国的药箱藏在哪？',
      chat: [],
      tableData,
      plan,
      decisionConfig,
      decisionRequestBatch: async (req) => ({
        answersById: Object.fromEntries(
          req.questions.map((q) => [q.id, { id: q.id, score: q.id === 'f_0' ? 2.7 : 0.3 }]),
        ),
      }),
    });
    expect(turn1.success).toBe(true);
    expect(turn1.scoringEngine).toBe('decision_model');
    expect(turn1.selectedIndexCodes).toEqual(['AM0001']);
    expect(runtimeMocks.blueLightCalls[0]).toEqual({ codes: ['AM0001'], all: undefined });
    expect(Array.from(runtimeMocks.currentBlueLights)).toEqual(['AM0001']);

    // 第 2 轮：纯寒暄「早上好」全员低于门槛 → 零命中（[]）必须清空 AM0001，绝不走 all:true
    const turn2 = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '早上好',
      chat: [],
      tableData,
      plan,
      decisionConfig,
      decisionRequestBatch: async (req) => ({
        answersById: Object.fromEntries(
          req.questions.map((q) => [q.id, { id: q.id, score: 0.0 }]),
        ),
      }),
    });
    expect(turn2.success).toBe(true);
    expect(turn2.scoringEngine).toBe('decision_model');
    expect(turn2.belowThreshold).toBe(false);
    expect(turn2.selectedIndexCodes).toEqual([]);
    expect(turn2.blueLightCount).toBe(0);
    expect(runtimeMocks.blueLightCalls[1]).toEqual({ codes: [], all: undefined });
    expect(Array.from(runtimeMocks.currentBlueLights)).toEqual([]);

    // 第 3 轮：决策模型超时 → 绝不静默当零命中，必须显式告警并回退到本轮本地混合算法召回
    const turn3 = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '林建国旧诊所的药箱',
      chat: [],
      tableData,
      plan,
      decisionConfig,
      decisionRequestBatch: async () => {
        throw new Error('决策模型评分超时（15000ms，fine#1），已中断。');
      },
    });
    expect(turn3.success).toBe(true);
    expect(turn3.scoringEngine).toBe('local');
    expect(turn3.decisionFallbackReason).toContain('超时');
    expect(turn3.blueLightCount).toBeGreaterThan(0);
    expect(runtimeMocks.notifyCalls.some((n) => n.kind === 'warning' && n.text.includes('回退到本地混合算法召回'))).toBe(true);
    expect(getLastHybridAlgoRecallDiagnostic_ACU()?.decisionFallbackReason).toContain('超时');
  });

  it('切聊/中止产生 AbortError 时直接抛出，不回退也不提交陈旧蓝灯', async () => {
    const { runHybridAlgoNormalModeRecall_ACU } = await import(
      '../../../src/service/hybrid-algo-recall/runtime'
    );
    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    await expect(
      runHybridAlgoNormalModeRecall_ACU({
        userInput: '林建国',
        chat: [],
        tableData: buildChronicleTable(3, { withTags: true }),
        plan: { resultCount: 2, recentFixedCount: 1, minRelevance: 0.1, mmrPenalty: 0.78, recencyHalfLifeRows: 25 },
        decisionConfig: {
          ...buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
          enabled: true,
          apiKey: 'AIza-test',
        },
        decisionRequestBatch: async () => {
          throw abortErr;
        },
      }),
    ).rejects.toThrow('aborted');
    expect(runtimeMocks.blueLightCalls).toHaveLength(0);
    expect(runtimeMocks.notifyCalls).toHaveLength(0);
  });
});

describe('openai-decisions-gateway（OpenAI-compatible / Nace Drex Decisions API）', () => {
  it('规范化 OpenAI / Nace / 自定义反代端点并校验协议', () => {
    expect(normalizeOpenAIDecisionsEndpoint_ACU('')).toBe(OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU);
    expect(normalizeOpenAIDecisionsEndpoint_ACU('https://console.nace.ai/v1')).toBe(
      'https://console.nace.ai/v1/decisions',
    );
    expect(normalizeOpenAIDecisionsEndpoint_ACU('https://console.nace.ai/v1/decisions')).toBe(
      'https://console.nace.ai/v1/decisions',
    );
    expect(normalizeOpenAIDecisionsEndpoint_ACU('https://proxy.example.com')).toBe(
      'https://proxy.example.com/v1/decisions',
    );
    expect(normalizeOpenAIDecisionsEndpoint_ACU('https://proxy.example.com/custom')).toBe(
      'https://proxy.example.com/custom/v1/decisions',
    );
    expect(() => normalizeOpenAIDecisionsEndpoint_ACU('ftp://console.nace.ai/v1/decisions')).toThrow();
    expect(() => normalizeOpenAIDecisionsEndpoint_ACU('not-a-valid-url')).toThrow();
  });

  it('使用 Authorization Bearer 请求头且不混入宿主头', () => {
    expect(buildOpenAIDecisionsHeaders_ACU('nace_sk_test')).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer nace_sk_test',
    });
  });

  it('将有序四档 criteria 正确映射为 OpenAI levels（label + description）', () => {
    const levels = convertCriteriaToOpenAIDecisionLevels_ACU(DECISION_MODEL_SCORE_CRITERIA_ACU);
    expect(levels).toHaveLength(4);
    expect(levels[0].label).toBe('0 - 无关或纯寒暄');
    expect(levels[0].description).toContain('当前对话完全不需要该历史纪要');
    expect(levels[3].label).toBe('3 - 核心必召回');
    expect(levels[3].description).toContain('核心事件');
  });

  it('严格校验 answers 数组：保留连续期望分，拒绝缺失、重复、未知 name、拒答、非 score 与越界分数', () => {
    const questions: GeminiDecisionsScoreQuestion_ACU[] = [
      { id: 'f_0', instructions: 'q0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
      { id: 'f_1', instructions: 'q1', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
    ];

    const parsed = parseAndValidateOpenAIDecisionsAnswers_ACU(
      {
        model: 'drex-latest',
        answers: [
          { type: 'score', name: 'f_1', score: 2.37, confidence: 0.91 },
          { type: 'score', name: 'f_0', score: 0.42, confidence: 0.88 },
        ],
        usage: { input_tokens: 120, output_tokens: 0, total_tokens: 120 },
      },
      questions,
      'fine#1',
    );
    expect(parsed.answersById.f_0).toEqual({ id: 'f_0', score: 0.42, confidence: 0.88 });
    expect(parsed.answersById.f_1).toEqual({ id: 'f_1', score: 2.37, confidence: 0.91 });
    expect(parsed.usage).toEqual({ totalInputTokens: 120, totalOutputTokens: 0, totalTokens: 120 });

    // 非数组 answers 报错
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU({ answers: { f_0: { score: 1 } } }, questions),
    ).toThrow(/answers 数组/);
    // 缺失 ID 报错
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU(
        { answers: [{ type: 'score', name: 'f_0', score: 1.5 }] },
        questions,
      ),
    ).toThrow(/缺少题目 ID/);
    // 重复 name 报错
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU(
        {
          answers: [
            { type: 'score', name: 'f_0', score: 1.5 },
            { type: 'score', name: 'f_0', score: 2.1 },
          ],
        },
        questions,
      ),
    ).toThrow(/重复题目 ID/);
    // 未知 name 报错
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU(
        {
          answers: [
            { type: 'score', name: 'f_0', score: 1.5 },
            { type: 'score', name: 'f_99', score: 2.1 },
          ],
        },
        questions,
      ),
    ).toThrow(/未请求的题目 ID/);
    // 拒答/越界报错
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU(
        {
          answers: [
            { type: 'score', name: 'f_0', refusal: 'blocked' },
            { type: 'score', name: 'f_1', score: 2.0 },
          ],
        },
        questions,
      ),
    ).toThrow(/拒答或错误/);
    expect(() =>
      parseAndValidateOpenAIDecisionsAnswers_ACU(
        {
          answers: [
            { type: 'score', name: 'f_0', score: 3.2 },
            { type: 'score', name: 'f_1', score: 2.0 },
          ],
        },
        questions,
      ),
    ).toThrow(/分值越界/);
  });

  it('requestOpenAIDecisionsScoreBatch_ACU 构造 POST /v1/decisions 请求并按 protocol=openai 接入两阶段评分', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const answers = (body.questions as Array<{ name: string }>).map((q) => ({
        type: 'score',
        name: q.name,
        score: q.name === 'f_1' ? 2.65 : 0.4,
        confidence: 0.9,
      }));
      return new Response(
        JSON.stringify({ model: body.model, answers, usage: { input_tokens: 50, output_tokens: 0, total_tokens: 50 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const directRes = await requestOpenAIDecisionsScoreBatch_ACU({
        endpoint: 'https://console.nace.ai/v1',
        apiKey: 'nace_sk_demo',
        model: 'drex-latest',
        input: '测试上下文',
        questions: [
          { id: 'f_0', instructions: '题目0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
          { id: 'f_1', instructions: '题目1', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU },
        ],
        batchLabel: 'fine#1',
      });
      expect(directRes.answersById.f_1.score).toBe(2.65);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
      expect(calledUrl).toBe('https://console.nace.ai/v1/decisions');
      expect((calledInit?.headers as Record<string, string>).Authorization).toBe('Bearer nace_sk_demo');
      const sentBody = JSON.parse(String(calledInit?.body || '{}'));
      expect(sentBody.model).toBe('drex-latest');
      expect(Array.isArray(sentBody.questions)).toBe(true);
      expect(sentBody.questions[0]).toMatchObject({
        type: 'score',
        name: 'f_0',
      });
      expect(Array.isArray(sentBody.questions[0].levels)).toBe(true);
      expect(sentBody.questions[0].levels).toHaveLength(4);

      // 通过 runHybridAlgoDecisionModelRecall_ACU 自动按 protocol='openai' 路由到 OpenAI 网关
      fetchSpy.mockClear();
      const scorerRes = await runHybridAlgoDecisionModelRecall_ACU({
        tableData: buildChronicleTable(3, { withTags: true }),
        currentInput: '药箱线索',
        recentTurns: [],
        config: {
          ...buildDefaultHybridAlgoDecisionScoringConfig_ACU('openai'),
          enabled: true,
          endpoint: 'https://console.nace.ai/v1',
          apiKey: 'nace_sk_demo',
          model: 'drex-latest',
          minScore: 2.0,
        },
      });
      expect(scorerRes.status).toBe('success');
      if (scorerRes.status === 'success') {
        expect(scorerRes.selectedIndexCodes).toEqual(['AM0002']);
      }
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('https://console.nace.ai/v1/decisions');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('decision-model-config 协议切换与解耦粗排/精排参数', () => {
  beforeEach(async () => {
    const repo = await import('../../../src/data/repositories/profile-repo');
    delete repo.globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU];
    runtimeMocks.saveGlobalMetaOk = true;
  });

  it('默认保持 gemini 协议、粗排阈值 120、精排候选 40，切协议时自动切换默认端点与模型并保留自定义值', () => {
    const defaults = readHybridAlgoDecisionScoringConfig_ACU().config;
    expect(defaults).toMatchObject({
      enabled: false,
      protocol: 'gemini',
      endpoint: GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU,
      model: GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
      coarseThreshold: 120,
      fineTopK: 40,
    });

    // 从默认 gemini 切到 openai：端点与模型自动切换到 OpenAI 默认值
    const switched = saveHybridAlgoDecisionScoringConfig_ACU({ protocol: 'openai' });
    expect(switched.ok).toBe(true);
    if (switched.ok) {
      expect(switched.config.protocol).toBe('openai');
      expect(switched.config.endpoint).toBe(OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU);
      expect(switched.config.model).toBe(OPENAI_DECISIONS_DEFAULT_MODEL_ACU);
    }

    // 自定义 Nace 端点与 Drex 模型及自定义粗排/精排参数
    const custom = saveHybridAlgoDecisionScoringConfig_ACU({
      endpoint: 'https://console.nace.ai/v1',
      model: 'drex-latest',
      coarseThreshold: 200,
      fineTopK: 60,
    });
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.config.endpoint).toBe('https://console.nace.ai/v1/decisions');
      expect(custom.config.model).toBe('drex-latest');
      expect(custom.config.coarseThreshold).toBe(200);
      expect(custom.config.fineTopK).toBe(60);
    }
  });

  it('解耦粗排启动阈值与精排候选数量：<= 120 条直接分批全文精排，> 自定义阈值时按自定义 fineTopK 筛选', async () => {
    const directCalls: GeminiDecisionsScoreBatchRequest_ACU[] = [];
    const res100 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData: buildChronicleTable(100, { withTags: true }),
      currentInput: '药箱在哪里',
      recentTurns: [],
      config: {
        ...buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
        enabled: true,
        apiKey: 'AIza-test',
        coarseThreshold: 120,
        fineTopK: 40,
      },
      requestBatch: async (req) => {
        directCalls.push(req);
        const answersById: Record<string, { id: string; score: number }> = {};
        for (const q of req.questions) {
          answersById[q.id] = { id: q.id, score: q.id === 'f_85' ? 2.9 : 0.3 };
        }
        return { answersById };
      },
    });
    expect(res100.status).toBe('success');
    if (res100.status === 'success') {
      expect(res100.coarseExecuted).toBe(false);
      expect(res100.coarseBatchCount).toBe(0);
      expect(res100.fineBatchCount).toBe(3); // 40 + 40 + 20
      expect(res100.selectedIndexCodes).toEqual(['AM0086']);
    }
    expect(directCalls.map((c) => [c.batchLabel, c.questions.length])).toEqual([
      ['fine#1', 40],
      ['fine#2', 40],
      ['fine#3', 20],
    ]);

    // 自定义阈值 50 + fineTopK 15：60 条触发粗排并仅送 Top-15 进入精排
    const customCalls: GeminiDecisionsScoreBatchRequest_ACU[] = [];
    const res60 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData: buildChronicleTable(60, { withTags: true }),
      currentInput: '追查旧诊所',
      recentTurns: [],
      config: {
        ...buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
        enabled: true,
        apiKey: 'AIza-test',
        coarseThreshold: 50,
        fineTopK: 15,
      },
      requestBatch: async (req) => {
        customCalls.push(req);
        const answersById: Record<string, { id: string; score: number }> = {};
        for (const q of req.questions) {
          const idx = Number(q.id.slice(2));
          answersById[q.id] = { id: q.id, score: idx >= 45 ? 2.7 : 0.5 };
        }
        return { answersById };
      },
    });
    expect(res60.status).toBe('success');
    if (res60.status === 'success') {
      expect(res60.coarseExecuted).toBe(true);
      expect(res60.coarseBatchCount).toBe(1);
      expect(res60.fineBatchCount).toBe(1);
      expect(res60.selectedIndexCodes).toHaveLength(15);
    }
    expect(customCalls.map((c) => [c.batchLabel, c.questions.length])).toEqual([
      ['coarse#1', 60],
      ['fine#1', 15],
    ]);
  });
});

describe('Issue #102：宿主 CORS 代理传输层、内存缓存/并发去重与结构化 Debug 日志', () => {
  beforeEach(() => {
    clearDecisionModelScoreCache_ACU();
    runtimeMocks.notifyCalls.length = 0;
    runtimeMocks.blueLightCalls.length = 0;
    runtimeMocks.currentBlueLights.clear();
    runtimeMocks.debugLogs.length = 0;
    runtimeMocks.warnLogs.length = 0;
  });

  it('direct 与 host_proxy 传输层隔离：host_proxy 走 /proxy/<encodedUrl>、合并宿主 CSRF 且上游鉴权优先，direct 绝不混入宿主头', () => {
    const endpoint = 'https://console.nace.ai/v1/decisions';
    expect(resolveDecisionsRequestUrl_ACU(endpoint, 'direct')).toBe(endpoint);
    expect(resolveDecisionsRequestUrl_ACU(endpoint, 'host_proxy')).toBe(buildDecisionsProxyUrl_ACU(endpoint));
    expect(resolveDecisionsRequestUrl_ACU(endpoint, 'host_proxy')).toBe(
      `/proxy/${encodeURIComponent(endpoint)}`,
    );

    const directHeaders = buildDecisionsTransportHeaders_ACU(
      { 'Content-Type': 'application/json', Authorization: 'Bearer nace_sk_real' },
      'direct',
    );
    expect(directHeaders).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer nace_sk_real',
    });
    expect(directHeaders['X-CSRF-Token']).toBeUndefined();

    const proxyHeaders = buildDecisionsTransportHeaders_ACU(
      { 'Content-Type': 'application/json', Authorization: 'Bearer nace_sk_real' },
      'host_proxy',
    );
    expect(proxyHeaders['X-CSRF-Token']).toBe('csrf-token-123');
    expect(proxyHeaders['Content-Type']).toBe('application/json');
    expect(proxyHeaders.Authorization).toBe('Bearer nace_sk_real');
    expect((proxyHeaders as Record<string, string>).authorization).toBeUndefined();
    expect((proxyHeaders as Record<string, string>)['content-type']).toBeUndefined();

    expect(
      sanitizeDecisionErrorText_ACU('failed with Bearer nace_sk_secret999 and AIzaSySecretKey123456', 'nace_sk_secret999'),
    ).not.toContain('nace_sk_secret999');
    expect(
      sanitizeDecisionErrorText_ACU('failed with AIzaSySecretKey123456'),
    ).not.toContain('AIzaSySecretKey123456');
  });

  it('Gemini 与 OpenAI 两种协议均支持 host_proxy 转发，代理不可用时明确提示且不静默回退直连', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      // 1. OpenAI-compatible 走 host_proxy 成功
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            model: 'drex-latest',
            answers: [{ type: 'score', name: 'f_0', score: 2.4 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const openaiRes = await requestOpenAIDecisionsScoreBatch_ACU({
        endpoint: 'https://console.nace.ai/v1',
        apiKey: 'nace_sk_proxy_test',
        model: 'drex-latest',
        input: 'ctx',
        questions: [{ id: 'f_0', instructions: 'q0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU }],
        batchLabel: 'fine#1',
        transportMode: 'host_proxy',
      });
      expect(openaiRes.answersById.f_0.score).toBe(2.4);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe(
        `/proxy/${encodeURIComponent('https://console.nace.ai/v1/decisions')}`,
      );
      expect(fetchSpy.mock.calls[0][1]?.credentials).toBe('same-origin');
      expect((fetchSpy.mock.calls[0][1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-token-123');
      expect((fetchSpy.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(
        'Bearer nace_sk_proxy_test',
      );

      // 2. Gemini 走 host_proxy 成功
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            answers: { f_0: { type: 'score', score: 2.1 } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const geminiRes = await requestGeminiDecisionsScoreBatch_ACU({
        endpoint: GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU,
        apiKey: 'AIza-proxy-test',
        model: GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
        input: 'ctx',
        questions: [{ id: 'f_0', instructions: 'q0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU }],
        batchLabel: 'fine#1',
        transportMode: 'host_proxy',
      });
      expect(geminiRes.answersById.f_0.score).toBe(2.1);
      expect(fetchSpy.mock.calls[1][0]).toBe(
        `/proxy/${encodeURIComponent(GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU)}`,
      );
      expect((fetchSpy.mock.calls[1][1]?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-proxy-test');

      // 3. 宿主代理未启用（HTTP 404）：只发 1 次请求、不静默改走直连，抛出带明确提示和脱敏信息的错误
      fetchSpy.mockResolvedValueOnce(
        new Response('Cannot POST /proxy/ - key nace_sk_leak_secret', { status: 404 }),
      );
      await expect(
        requestOpenAIDecisionsScoreBatch_ACU({
          endpoint: 'https://console.nace.ai/v1',
          apiKey: 'nace_sk_leak_secret',
          model: 'drex-latest',
          input: 'ctx',
          questions: [{ id: 'f_0', instructions: 'q0', criteria: DECISION_MODEL_SCORE_CRITERIA_ACU }],
          batchLabel: 'fine#1',
          transportMode: 'host_proxy',
        }),
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(DecisionsApiHttpError_ACU);
        const httpErr = err as DecisionsApiHttpError_ACU;
        expect(httpErr.status).toBe(404);
        expect(httpErr.stage).toBe('fine#1');
        expect(httpErr.proxyUnavailable).toBe(true);
        expect(httpErr.message).toContain('enableCorsProxy: true');
        expect(httpErr.message).not.toContain('nace_sk_leak_secret');
        return true;
      });
      // 绝不静默重试直连：总调用次数仍为 3
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('重 Roll 评分内存缓存：同输入命中缓存零请求、仅改 minScore 复用原分重筛、改发言/换槽失效、失败不缓存，并支持在途去重', async () => {
    const tableData = buildChronicleTable(4, { withTags: true });
    const baseCfg = {
      ...buildDefaultHybridAlgoDecisionScoringConfig_ACU('openai'),
      enabled: true,
      endpoint: 'https://console.nace.ai/v1',
      apiKey: 'nace_sk_cache_test',
      model: 'drex-latest',
      minScore: 2.0,
    };

    const requestBatch = vi.fn(async (req: GeminiDecisionsScoreBatchRequest_ACU) => {
      const answersById: Record<string, { id: string; score: number }> = {};
      for (const q of req.questions) {
        const idx = Number(q.id.slice(2));
        answersById[q.id] = { id: q.id, score: idx === 0 ? 2.6 : idx === 1 ? 1.7 : 0.4 };
      }
      return { answersById };
    });

    // 第 1 次：miss，调用远程
    const r1 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '旧诊所的药箱',
      recentTurns: [],
      config: baseCfg,
      cacheScopeKey: 'chat-A::iso-1',
      requestBatch,
    });
    expect(r1.status).toBe('success');
    if (r1.status === 'success') {
      expect(r1.cacheStatus).toBe('miss');
      expect(r1.selectedIndexCodes).toEqual(['AM0001']);
    }
    expect(requestBatch).toHaveBeenCalledTimes(1);

    // 第 2 次：同输入仅改变并发数 → 命中缓存，不重复请求
    const r2 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '旧诊所的药箱',
      recentTurns: [],
      config: { ...baseCfg, batchConcurrency: 1 },
      cacheScopeKey: 'chat-A::iso-1',
      requestBatch,
    });
    expect(r2.status).toBe('success');
    if (r2.status === 'success') {
      expect(r2.cacheStatus).toBe('hit');
      expect(r2.selectedIndexCodes).toEqual(['AM0001']);
    }
    expect(requestBatch).toHaveBeenCalledTimes(1);

    // 第 3 次：仅调低 minScore 至 1.5 → 仍命中缓存，复用原分重筛出 AM0001 + AM0002
    const r3 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '旧诊所的药箱',
      recentTurns: [],
      config: { ...baseCfg, minScore: 1.5 },
      cacheScopeKey: 'chat-A::iso-1',
      requestBatch,
    });
    expect(r3.status).toBe('success');
    if (r3.status === 'success') {
      expect(r3.cacheStatus).toBe('hit');
      expect(r3.selectedIndexCodes).toEqual(['AM0001', 'AM0002']);
    }
    expect(requestBatch).toHaveBeenCalledTimes(1);

    // 第 4 次：切换隔离槽/聊天作用域 → 不串档，重新请求
    const r4 = await runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '旧诊所的药箱',
      recentTurns: [],
      config: baseCfg,
      cacheScopeKey: 'chat-B::iso-2',
      requestBatch,
    });
    expect(r4.status).toBe('success');
    if (r4.status === 'success') {
      expect(r4.cacheStatus).toBe('miss');
    }
    expect(requestBatch).toHaveBeenCalledTimes(2);

    // 第 5 次：同输入在途并发去重，且单个调用方取消不影响另一调用方
    let resolveDeferred!: (v: any) => void;
    const deferredRequest = vi.fn(
      () =>
        new Promise<any>((resolve) => {
          resolveDeferred = resolve;
        }),
    );
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const p1 = runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '并发去重测试输入',
      recentTurns: [],
      config: baseCfg,
      cacheScopeKey: 'chat-A::iso-1',
      signal: ac1.signal,
      requestBatch: deferredRequest,
    });
    const p2 = runHybridAlgoDecisionModelRecall_ACU({
      tableData,
      currentInput: '并发去重测试输入',
      recentTurns: [],
      config: baseCfg,
      cacheScopeKey: 'chat-A::iso-1',
      signal: ac2.signal,
      requestBatch: deferredRequest,
    });
    expect(deferredRequest).toHaveBeenCalledTimes(1);
    ac1.abort();
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    resolveDeferred({
      answersById: {
        f_0: { id: 'f_0', score: 2.8 },
        f_1: { id: 'f_1', score: 0.2 },
        f_2: { id: 'f_2', score: 0.1 },
        f_3: { id: 'f_3', score: 0.0 },
      },
    });
    const res2 = await p2;
    expect(res2.status).toBe('success');
    if (res2.status === 'success') {
      expect(res2.cacheStatus).toBe('in_flight_reused');
      expect(res2.selectedIndexCodes).toEqual(['AM0001']);
    }
  });

  it('runtime 成功与失败路径输出结构化 Debug/Warn 日志（含阶段、缓存状态、原始分数、蓝灯数与脱敏错误）', async () => {
    const { runHybridAlgoNormalModeRecall_ACU } = await import(
      '../../../src/service/hybrid-algo-recall/runtime'
    );
    const tableData = buildChronicleTable(3, { withTags: true });
    const plan = { resultCount: 2, recentFixedCount: 1, minRelevance: 0.1, mmrPenalty: 0.78, recencyHalfLifeRows: 25 };
    const cfg = {
      ...buildDefaultHybridAlgoDecisionScoringConfig_ACU('openai'),
      enabled: true,
      transportMode: 'host_proxy' as const,
      endpoint: 'https://console.nace.ai/v1',
      apiKey: 'nace_sk_secret_log_check',
      model: 'drex-latest',
      minScore: 2.0,
    };

    const ok = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '测试日志输出',
      chat: [],
      tableData,
      plan,
      decisionConfig: cfg,
      decisionRequestBatch: async (req) => ({
        answersById: Object.fromEntries(
          req.questions.map((q) => [q.id, { id: q.id, score: q.id === 'f_0' ? 2.75 : 0.35 }]),
        ),
      }),
    });
    expect(ok.success).toBe(true);
    const decisionDebugLog = runtimeMocks.debugLogs.find((line) =>
      line.includes('[decision-model]') && line.includes('rawScores='),
    );
    expect(decisionDebugLog).toBeDefined();
    expect(decisionDebugLog).toContain('protocol=openai');
    expect(decisionDebugLog).toContain('transport=host_proxy');
    expect(decisionDebugLog).toContain('cache=miss');
    expect(decisionDebugLog).toContain('stage=直接正文评分(direct_fine)');
    expect(decisionDebugLog).toContain('AM0001:2.75');
    expect(decisionDebugLog).toContain('blueLights=1');
    expect(decisionDebugLog).not.toContain('nace_sk_secret_log_check');

    // 失败日志含阶段、HTTP 状态码且绝不泄漏 API Key
    const fail = await runHybridAlgoNormalModeRecall_ACU({
      userInput: '触发失败日志',
      chat: [],
      tableData,
      plan,
      decisionConfig: cfg,
      decisionRequestBatch: async () => {
        throw new DecisionsApiHttpError_ACU('代理失败 nace_sk_secret_log_check', {
          stage: 'fine#1',
          status: 403,
          transportMode: 'host_proxy',
          proxyUnavailable: true,
        });
      },
    });
    expect(fail.success).toBe(true);
    expect(fail.scoringEngine).toBe('local');
    const decisionWarnLog = runtimeMocks.warnLogs.find((line) =>
      line.includes('[decision-model]') && line.includes('httpStatus=403'),
    );
    expect(decisionWarnLog).toBeDefined();
    expect(decisionWarnLog).toContain('stage=fine#1');
    expect(decisionWarnLog).toContain('transport=host_proxy');
    expect(decisionWarnLog).not.toContain('nace_sk_secret_log_check');
  });
});
