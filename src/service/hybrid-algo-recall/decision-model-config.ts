/**
 * service/hybrid-algo-recall/decision-model-config.ts — 混合算法召回下可选决策模型评分的独立持久化配置
 *
 * 独立存储于 globalMeta_ACU.hybridAlgoDecisionScoringGlobal：
 * - 默认关闭（enabled: false），不污染 formFillPreferencesGlobal.hybridAlgo 既有结构；
 * - 读时纯只读归一化，非法字段 fail-closed 回退默认并保留诊断；
 * - 写时快照回滚，失败不留半写入内存态。
 */
import {
  GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU,
  GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU,
  GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
  GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU,
  GEMINI_DECISIONS_MAX_SCORE_ACU,
  GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU,
  GEMINI_DECISIONS_MIN_TIMEOUT_MS_ACU,
  normalizeGeminiDecisionsEndpoint_ACU,
} from '../../data/gateways/gemini-decisions-gateway';
import { globalMeta_ACU, saveGlobalMeta_ACU } from '../../data/repositories/profile-repo';

export const HYBRID_ALGO_DECISION_SCORING_KEY_ACU = 'hybridAlgoDecisionScoringGlobal';
export const HYBRID_ALGO_DECISION_MIN_SCORE_LOWER_ACU = 0.1;
export const HYBRID_ALGO_DECISION_MIN_SCORE_UPPER_ACU = GEMINI_DECISIONS_MAX_SCORE_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_MIN_SCORE_ACU = GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_ENDPOINT_ACU = GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_MODEL_ACU = GEMINI_DECISIONS_DEFAULT_MODEL_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_TIMEOUT_MS_ACU = GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU;
export const HYBRID_ALGO_DECISION_MIN_TIMEOUT_MS_ACU = GEMINI_DECISIONS_MIN_TIMEOUT_MS_ACU;
export const HYBRID_ALGO_DECISION_MAX_TIMEOUT_MS_ACU = GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU;

export interface HybridAlgoDecisionScoringConfig_ACU {
  /** 是否启用决策模型两阶段评分（默认 false，实验性） */
  enabled: boolean;
  /** Google Gemini Decisions API 端点（支持自定义反代基址） */
  endpoint: string;
  /** Gemini API Key */
  apiKey: string;
  /** 决策模型名（默认 gemini-decision-2） */
  model: string;
  /** 最终命中最低分门槛（0.1~3.0，默认 2.0） */
  minScore: number;
  /** 整轮决策评分超时上限（毫秒，3000~60000，默认 15000） */
  timeoutMs: number;
}

export interface HybridAlgoDecisionScoringRead_ACU {
  config: HybridAlgoDecisionScoringConfig_ACU;
  source: 'stored' | 'default';
  diagnostics: string[];
}

export function buildDefaultHybridAlgoDecisionScoringConfig_ACU(): HybridAlgoDecisionScoringConfig_ACU {
  return {
    enabled: false,
    endpoint: GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU,
    apiKey: '',
    model: GEMINI_DECISIONS_DEFAULT_MODEL_ACU,
    minScore: GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU,
    timeoutMs: GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU,
  };
}

export function normalizeHybridAlgoDecisionScoringConfig_ACU(raw: unknown): {
  config: HybridAlgoDecisionScoringConfig_ACU;
  diagnostics: string[];
} {
  const defaults = buildDefaultHybridAlgoDecisionScoringConfig_ACU();
  const diagnostics: string[] = [];
  if (raw === undefined || raw === null) {
    return { config: defaults, diagnostics };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push('hybridAlgoDecisionScoringGlobal 结构非法，已使用默认值');
    return { config: defaults, diagnostics };
  }
  const source = raw as Record<string, unknown>;

  let enabled = defaults.enabled;
  if (source.enabled !== undefined) {
    if (typeof source.enabled === 'boolean') enabled = source.enabled;
    else diagnostics.push(`enabled 非法（${String(source.enabled)}），已回退为 false`);
  }

  let endpoint = defaults.endpoint;
  if (source.endpoint !== undefined) {
    if (typeof source.endpoint === 'string') {
      const trimmed = source.endpoint.trim();
      if (!trimmed) {
        endpoint = defaults.endpoint;
      } else {
        try {
          endpoint = normalizeGeminiDecisionsEndpoint_ACU(trimmed);
        } catch {
          diagnostics.push('endpoint 格式非法，已回退为默认端点');
          endpoint = defaults.endpoint;
        }
      }
    } else {
      diagnostics.push('endpoint 类型非法，已回退为默认端点');
    }
  }

  let apiKey = defaults.apiKey;
  if (source.apiKey !== undefined) {
    if (typeof source.apiKey === 'string') apiKey = source.apiKey.trim();
    else diagnostics.push('apiKey 类型非法，已回退为空');
  }

  let model = defaults.model;
  if (source.model !== undefined) {
    if (typeof source.model === 'string') {
      model = source.model.trim() || defaults.model;
    } else {
      diagnostics.push('model 类型非法，已回退为默认模型');
    }
  }

  let minScore = defaults.minScore;
  if (source.minScore !== undefined) {
    const parsed = Number(source.minScore);
    if (
      Number.isFinite(parsed)
      && parsed >= HYBRID_ALGO_DECISION_MIN_SCORE_LOWER_ACU
      && parsed <= HYBRID_ALGO_DECISION_MIN_SCORE_UPPER_ACU
    ) {
      minScore = Math.round(parsed * 100) / 100;
    } else {
      diagnostics.push(`minScore 非法（${String(source.minScore)}），已回退为 ${defaults.minScore}`);
    }
  }

  let timeoutMs = defaults.timeoutMs;
  if (source.timeoutMs !== undefined) {
    const parsed = Number(source.timeoutMs);
    if (
      Number.isInteger(parsed)
      && parsed >= GEMINI_DECISIONS_MIN_TIMEOUT_MS_ACU
      && parsed <= GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU
    ) {
      timeoutMs = parsed;
    } else {
      diagnostics.push(`timeoutMs 非法（${String(source.timeoutMs)}），已回退为 ${defaults.timeoutMs}`);
    }
  }

  return {
    config: {
      enabled,
      endpoint,
      apiKey,
      model,
      minScore,
      timeoutMs,
    },
    diagnostics,
  };
}

/** 纯只读读取决策模型评分配置；缺失或非法时不写回存储。 */
export function readHybridAlgoDecisionScoringConfig_ACU(): HybridAlgoDecisionScoringRead_ACU {
  const raw = globalMeta_ACU?.[HYBRID_ALGO_DECISION_SCORING_KEY_ACU];
  if (raw === undefined || raw === null) {
    return {
      config: buildDefaultHybridAlgoDecisionScoringConfig_ACU(),
      source: 'default',
      diagnostics: [],
    };
  }
  const { config, diagnostics } = normalizeHybridAlgoDecisionScoringConfig_ACU(raw);
  return {
    config,
    source: 'stored',
    diagnostics,
  };
}

/** 校验当前决策模型评分配置是否已开启且具备调用前提。 */
export function getHybridAlgoDecisionScoringReadiness_ACU(
  config: HybridAlgoDecisionScoringConfig_ACU,
): { ready: boolean; reason?: string } {
  if (!config.enabled) {
    return { ready: false, reason: 'disabled' };
  }
  if (!String(config.apiKey || '').trim()) {
    return { ready: false, reason: '未配置决策模型 API Key' };
  }
  if (!String(config.model || '').trim()) {
    return { ready: false, reason: '未配置决策模型名称' };
  }
  try {
    normalizeGeminiDecisionsEndpoint_ACU(config.endpoint);
  } catch (error: any) {
    return { ready: false, reason: error?.message || '决策模型端点地址无效' };
  }
  return { ready: true };
}

/** 保存决策模型评分配置（支持局部 patch）；写入失败时完整回滚内存态。 */
export function saveHybridAlgoDecisionScoringConfig_ACU(
  patch: Partial<HybridAlgoDecisionScoringConfig_ACU>,
): { ok: true; config: HybridAlgoDecisionScoringConfig_ACU } | { ok: false; error: string } {
  const current = readHybridAlgoDecisionScoringConfig_ACU().config;
  const merged: Record<string, unknown> = { ...current, ...patch };
  if (typeof merged.endpoint === 'string' && merged.endpoint.trim()) {
    try {
      merged.endpoint = normalizeGeminiDecisionsEndpoint_ACU(merged.endpoint);
    } catch (error: any) {
      return { ok: false, error: error?.message || '决策模型 API 端点格式无效。' };
    }
  }
  const { config, diagnostics } = normalizeHybridAlgoDecisionScoringConfig_ACU(merged);
  if (diagnostics.length > 0) {
    return { ok: false, error: diagnostics.join('；') };
  }
  const hadKey = Object.prototype.hasOwnProperty.call(globalMeta_ACU, HYBRID_ALGO_DECISION_SCORING_KEY_ACU);
  const previous = globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU];
  globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU] = config;
  if (!saveGlobalMeta_ACU()) {
    if (hadKey) globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU] = previous;
    else delete globalMeta_ACU[HYBRID_ALGO_DECISION_SCORING_KEY_ACU];
    return { ok: false, error: '决策模型配置保存失败，已恢复原配置。' };
  }
  return { ok: true, config };
}
