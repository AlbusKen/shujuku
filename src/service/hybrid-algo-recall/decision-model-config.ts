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
import {
  OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU,
  OPENAI_DECISIONS_DEFAULT_MODEL_ACU,
  normalizeOpenAIDecisionsEndpoint_ACU,
} from '../../data/gateways/openai-decisions-gateway';
import {
  DECISIONS_DEFAULT_TRANSPORT_MODE_ACU,
  type DecisionsTransportMode_ACU,
} from '../../data/gateways/decisions-transport';
import { globalMeta_ACU, saveGlobalMeta_ACU } from '../../data/repositories/profile-repo';

export type HybridAlgoDecisionProtocol_ACU = 'gemini' | 'openai';
export type HybridAlgoDecisionTransportMode_ACU = DecisionsTransportMode_ACU;

export const HYBRID_ALGO_DECISION_SCORING_KEY_ACU = 'hybridAlgoDecisionScoringGlobal';
export const HYBRID_ALGO_DECISION_DEFAULT_PROTOCOL_ACU: HybridAlgoDecisionProtocol_ACU = 'gemini';
export const HYBRID_ALGO_DECISION_DEFAULT_TRANSPORT_MODE_ACU: HybridAlgoDecisionTransportMode_ACU =
  DECISIONS_DEFAULT_TRANSPORT_MODE_ACU;
export const HYBRID_ALGO_DECISION_MIN_SCORE_LOWER_ACU = 0.1;
export const HYBRID_ALGO_DECISION_MIN_SCORE_UPPER_ACU = GEMINI_DECISIONS_MAX_SCORE_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_MIN_SCORE_ACU = GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_ENDPOINT_ACU = GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU;
export const HYBRID_ALGO_DECISION_OPENAI_DEFAULT_ENDPOINT_ACU = OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_MODEL_ACU = GEMINI_DECISIONS_DEFAULT_MODEL_ACU;
export const HYBRID_ALGO_DECISION_OPENAI_DEFAULT_MODEL_ACU = OPENAI_DECISIONS_DEFAULT_MODEL_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_TIMEOUT_MS_ACU = GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU;
export const HYBRID_ALGO_DECISION_MIN_TIMEOUT_MS_ACU = GEMINI_DECISIONS_MIN_TIMEOUT_MS_ACU;
export const HYBRID_ALGO_DECISION_MAX_TIMEOUT_MS_ACU = GEMINI_DECISIONS_MAX_TIMEOUT_MS_ACU;
export const HYBRID_ALGO_DECISION_DEFAULT_COARSE_THRESHOLD_ACU = 120;
export const HYBRID_ALGO_DECISION_MIN_COARSE_THRESHOLD_ACU = 10;
export const HYBRID_ALGO_DECISION_MAX_COARSE_THRESHOLD_ACU = 500;
export const HYBRID_ALGO_DECISION_DEFAULT_FINE_TOP_K_ACU = 40;
export const HYBRID_ALGO_DECISION_MIN_FINE_TOP_K_ACU = 5;
export const HYBRID_ALGO_DECISION_MAX_FINE_TOP_K_ACU = 200;
export const HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU = 3;
export const HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU = 1;
export const HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU = 3;

export interface HybridAlgoDecisionScoringConfig_ACU {
  /** 是否启用决策模型两阶段评分（默认 false，实验性） */
  enabled: boolean;
  /** Decisions API 协议类型（默认 gemini；可选 openai 兼容 OpenAI / Nace Drex） */
  protocol: HybridAlgoDecisionProtocol_ACU;
  /** 网络请求方式（默认 direct 前端直连；可选 host_proxy 经酒馆宿主 /proxy/ 转发） */
  transportMode: HybridAlgoDecisionTransportMode_ACU;
  /** Decisions API 端点（支持自定义反代基址） */
  endpoint: string;
  /** Decisions API Key */
  apiKey: string;
  /** 决策模型名（Gemini 默认 gemini-decision-2；OpenAI 默认 gpt-6-luna） */
  model: string;
  /** 最终命中最低分门槛（0.1~3.0，默认 2.0） */
  minScore: number;
  /** 整轮决策评分超时上限（毫秒，3000~60000，默认 15000） */
  timeoutMs: number;
  /** 粗排启动阈值（有效纪要 <= 该值时跳过粗排直接全量正文评分，10~500，默认 120） */
  coarseThreshold: number;
  /** 精排候选数量（触发粗排后送入全文细评的 Top-K 数量，5~200，默认 40） */
  fineTopK: number;
  /** 同阶段最多并发的评分批数，1 为串行。 */
  batchConcurrency: number;
}

export interface HybridAlgoDecisionScoringRead_ACU {
  config: HybridAlgoDecisionScoringConfig_ACU;
  source: 'stored' | 'default';
  diagnostics: string[];
}

export function getDefaultDecisionEndpointForProtocol_ACU(
  protocol: HybridAlgoDecisionProtocol_ACU,
): string {
  return protocol === 'openai'
    ? OPENAI_DECISIONS_DEFAULT_ENDPOINT_ACU
    : GEMINI_DECISIONS_DEFAULT_ENDPOINT_ACU;
}

export function getDefaultDecisionModelForProtocol_ACU(
  protocol: HybridAlgoDecisionProtocol_ACU,
): string {
  return protocol === 'openai'
    ? OPENAI_DECISIONS_DEFAULT_MODEL_ACU
    : GEMINI_DECISIONS_DEFAULT_MODEL_ACU;
}

export function normalizeDecisionEndpointForProtocol_ACU(
  protocol: HybridAlgoDecisionProtocol_ACU,
  rawEndpoint?: string,
): string {
  return protocol === 'openai'
    ? normalizeOpenAIDecisionsEndpoint_ACU(rawEndpoint)
    : normalizeGeminiDecisionsEndpoint_ACU(rawEndpoint);
}

export function buildDefaultHybridAlgoDecisionScoringConfig_ACU(
  protocol: HybridAlgoDecisionProtocol_ACU = HYBRID_ALGO_DECISION_DEFAULT_PROTOCOL_ACU,
): HybridAlgoDecisionScoringConfig_ACU {
  return {
    enabled: false,
    protocol,
    transportMode: HYBRID_ALGO_DECISION_DEFAULT_TRANSPORT_MODE_ACU,
    endpoint: getDefaultDecisionEndpointForProtocol_ACU(protocol),
    apiKey: '',
    model: getDefaultDecisionModelForProtocol_ACU(protocol),
    minScore: GEMINI_DECISIONS_DEFAULT_MIN_SCORE_THRESHOLD_ACU,
    timeoutMs: GEMINI_DECISIONS_DEFAULT_TIMEOUT_MS_ACU,
    coarseThreshold: HYBRID_ALGO_DECISION_DEFAULT_COARSE_THRESHOLD_ACU,
    fineTopK: HYBRID_ALGO_DECISION_DEFAULT_FINE_TOP_K_ACU,
    batchConcurrency: HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU,
  };
}

export function normalizeDecisionBatchConcurrency_ACU(value: unknown, diagnostics?: string[]): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (
    typeof parsed === 'number' && Number.isInteger(parsed)
    && parsed >= HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU
    && parsed <= HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU
  ) {
    return parsed;
  }
  if (value !== undefined) {
    diagnostics?.push(`batchConcurrency 非法（${String(value)}），已回退为 ${HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU}`);
  }
  return HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU;
}

export function normalizeHybridAlgoDecisionScoringConfig_ACU(raw: unknown): {
  config: HybridAlgoDecisionScoringConfig_ACU;
  diagnostics: string[];
} {
  const baseDefaults = buildDefaultHybridAlgoDecisionScoringConfig_ACU();
  const diagnostics: string[] = [];
  if (raw === undefined || raw === null) {
    return { config: baseDefaults, diagnostics };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push('hybridAlgoDecisionScoringGlobal 结构非法，已使用默认值');
    return { config: baseDefaults, diagnostics };
  }
  const source = raw as Record<string, unknown>;

  let protocol: HybridAlgoDecisionProtocol_ACU = baseDefaults.protocol;
  if (source.protocol !== undefined) {
    if (source.protocol === 'gemini' || source.protocol === 'openai') {
      protocol = source.protocol;
    } else {
      diagnostics.push(`protocol 非法（${String(source.protocol)}），已回退为 ${baseDefaults.protocol}`);
    }
  }

  const defaults = buildDefaultHybridAlgoDecisionScoringConfig_ACU(protocol);

  let enabled = defaults.enabled;
  if (source.enabled !== undefined) {
    if (typeof source.enabled === 'boolean') enabled = source.enabled;
    else diagnostics.push(`enabled 非法（${String(source.enabled)}），已回退为 false`);
  }

  let transportMode: HybridAlgoDecisionTransportMode_ACU = defaults.transportMode;
  if (source.transportMode !== undefined) {
    if (source.transportMode === 'direct' || source.transportMode === 'host_proxy') {
      transportMode = source.transportMode;
    } else {
      diagnostics.push(
        `transportMode 非法（${String(source.transportMode)}），已回退为 ${defaults.transportMode}`,
      );
    }
  }

  let endpoint = defaults.endpoint;
  if (source.endpoint !== undefined) {
    if (typeof source.endpoint === 'string') {
      const trimmed = source.endpoint.trim();
      if (!trimmed) {
        endpoint = defaults.endpoint;
      } else {
        try {
          endpoint = normalizeDecisionEndpointForProtocol_ACU(protocol, trimmed);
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

  let coarseThreshold = defaults.coarseThreshold;
  if (source.coarseThreshold !== undefined) {
    const parsed = Number(source.coarseThreshold);
    if (
      Number.isInteger(parsed)
      && parsed >= HYBRID_ALGO_DECISION_MIN_COARSE_THRESHOLD_ACU
      && parsed <= HYBRID_ALGO_DECISION_MAX_COARSE_THRESHOLD_ACU
    ) {
      coarseThreshold = parsed;
    } else {
      diagnostics.push(
        `coarseThreshold 非法（${String(source.coarseThreshold)}），已回退为 ${defaults.coarseThreshold}`,
      );
    }
  }

  let fineTopK = defaults.fineTopK;
  if (source.fineTopK !== undefined) {
    const parsed = Number(source.fineTopK);
    if (
      Number.isInteger(parsed)
      && parsed >= HYBRID_ALGO_DECISION_MIN_FINE_TOP_K_ACU
      && parsed <= HYBRID_ALGO_DECISION_MAX_FINE_TOP_K_ACU
    ) {
      fineTopK = parsed;
    } else {
      diagnostics.push(`fineTopK 非法（${String(source.fineTopK)}），已回退为 ${defaults.fineTopK}`);
    }
  }

  return {
    config: {
      enabled,
      protocol,
      transportMode,
      endpoint,
      apiKey,
      model,
      minScore,
      timeoutMs,
      coarseThreshold,
      fineTopK,
      batchConcurrency: normalizeDecisionBatchConcurrency_ACU(source.batchConcurrency, diagnostics),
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
  const protocol: HybridAlgoDecisionProtocol_ACU = config.protocol === 'openai' ? 'openai' : 'gemini';
  try {
    normalizeDecisionEndpointForProtocol_ACU(protocol, config.endpoint);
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
  const nextProtocol: HybridAlgoDecisionProtocol_ACU =
    merged.protocol === 'openai' || merged.protocol === 'gemini'
      ? merged.protocol
      : current.protocol;

  // 切换协议时，若用户此前使用的是旧协议默认端点/默认模型且本次未显式覆盖，自动切至新协议默认值。
  if (patch.protocol !== undefined && nextProtocol !== current.protocol) {
    if (patch.endpoint === undefined && current.endpoint === getDefaultDecisionEndpointForProtocol_ACU(current.protocol)) {
      merged.endpoint = getDefaultDecisionEndpointForProtocol_ACU(nextProtocol);
    }
    if (patch.model === undefined && current.model === getDefaultDecisionModelForProtocol_ACU(current.protocol)) {
      merged.model = getDefaultDecisionModelForProtocol_ACU(nextProtocol);
    }
  }

  if (typeof merged.endpoint === 'string' && merged.endpoint.trim()) {
    try {
      merged.endpoint = normalizeDecisionEndpointForProtocol_ACU(nextProtocol, merged.endpoint);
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
