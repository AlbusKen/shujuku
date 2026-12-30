/**
 * FillModeResolver：把当前对话的填表模式映射为行为与本次运行计划。
 * 纯函数，不读写存储；模式是唯一输入，飞行开关等经典方案内部数据不参与判定。
 */
import {
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
  HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  type FillMode_ACU,
  type FillModePreferences_ACU,
} from './fill-mode-preferences';

export type VectorPipelineKind_ACU = 'vector' | 'crossfire';
export type OptionalPlotFillMode_ACU = 'classic' | 'vector' | 'hybrid_algo';
export const OPTIONAL_PLOT_FILL_MODES_ACU: readonly OptionalPlotFillMode_ACU[] = ['classic', 'vector', 'hybrid_algo'];

export function isOptionalPlotFillMode_ACU(mode: FillMode_ACU): mode is OptionalPlotFillMode_ACU {
  return mode === 'classic' || mode === 'vector' || mode === 'hybrid_algo';
}

export interface FillModeBehavior_ACU {
  /** 模式允许剧情推进；实际运行还需对应模式的剧情推进开关开启。 */
  plotAllowed: boolean;
  /** 该模式下剧情推进的默认开关状态：llm / crossfire 默认开启，classic / vector / hybrid_algo 默认关闭。 */
  plotDefaultEnabled: boolean;
  vectorPipeline: VectorPipelineKind_ACU | null;
  /** 本地纯算法召回门控（仅 hybrid_algo 为 true，零外部 Embedding/Rerank/LLM 召回请求）。 */
  localAlgoRecall: boolean;
}

const FILL_MODE_BEHAVIORS_ACU: Readonly<Record<FillMode_ACU, Readonly<FillModeBehavior_ACU>>> = {
  classic: { plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: null, localAlgoRecall: false },
  vector: { plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: 'vector', localAlgoRecall: false },
  llm: { plotAllowed: true, plotDefaultEnabled: true, vectorPipeline: null, localAlgoRecall: false },
  crossfire: { plotAllowed: true, plotDefaultEnabled: true, vectorPipeline: 'crossfire', localAlgoRecall: false },
  hybrid_algo: { plotAllowed: true, plotDefaultEnabled: false, vectorPipeline: null, localAlgoRecall: true },
};

export function getFillModeBehavior_ACU(mode: FillMode_ACU): FillModeBehavior_ACU {
  return { ...FILL_MODE_BEHAVIORS_ACU[mode] };
}

export interface VectorPipelineOverrides_ACU {
  keywordGenerationEnabled: false;
  hybridRetrievalEnabled: false;
  recentFixedInjectCount: 0;
  /** 保留相关纪要条数，同时作为触发门槛（纪要行数不足时不召回）。以下字段均为向量表格独立参数，不读取交火的同名配置。 */
  topK: number;
  minScore: number;
  candidateLimit: number;
}

export interface VectorPipelinePlan_ACU {
  kind: VectorPipelineKind_ACU;
  /** 请求级覆写；null 表示沿用 vectorMemoryConfig 现值。 */
  overrides: VectorPipelineOverrides_ACU | null;
  /** true 时 rerank 未配置或失败必须 fail-closed，不得回退 embedding 排序。 */
  rerankRequired: boolean;
}

export interface HybridAlgoRecallPlan_ACU {
  resultCount: number;
  recentFixedCount: number;
  minRelevance: number;
  mmrPenalty: number;
  recencyHalfLifeRows: number;
}

export interface ResolvedFillPlan_ACU {
  mode: FillMode_ACU;
  vectorPipeline: VectorPipelinePlan_ACU | null;
  hybridAlgoRecall: HybridAlgoRecallPlan_ACU | null;
  /** 纪要已作为世界书常量条目注入时，续写需临时解除对纪要条目的屏蔽。 */
  unmaskChronicleEntriesForContinuation: boolean;
}

export function resolveFillPlan_ACU(preferences: FillModePreferences_ACU, mode: FillMode_ACU): ResolvedFillPlan_ACU {
  const behavior = getFillModeBehavior_ACU(mode);
  const kind = behavior.vectorPipeline;
  let vectorPipeline: VectorPipelinePlan_ACU | null = null;
  if (kind === 'vector') {
    vectorPipeline = {
      kind,
      overrides: {
        keywordGenerationEnabled: false,
        hybridRetrievalEnabled: false,
        recentFixedInjectCount: 0,
        topK: preferences.vector.resultCount,
        minScore: preferences.vector.minScore,
        candidateLimit: Math.max(preferences.vector.candidateLimit, preferences.vector.resultCount),
      },
      rerankRequired: true,
    };
  } else if (kind === 'crossfire') {
    vectorPipeline = { kind, overrides: null, rerankRequired: false };
  }
  let hybridAlgoRecall: HybridAlgoRecallPlan_ACU | null = null;
  if (behavior.localAlgoRecall) {
    const hybrid = preferences.hybridAlgo;
    hybridAlgoRecall = {
      resultCount: hybrid?.resultCount ?? HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
      recentFixedCount: hybrid?.recentFixedCount ?? HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
      minRelevance: hybrid?.minRelevance ?? HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
      mmrPenalty: hybrid?.mmrPenalty ?? HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
      recencyHalfLifeRows: hybrid?.recencyHalfLifeRows ?? HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
    };
  }
  return {
    mode,
    vectorPipeline,
    hybridAlgoRecall,
    // 经典模式的纪要表与大总结以世界书常驻条目注入，续写沿用默认屏蔽（纪要索引仍屏蔽）；向量表格与混合算法召回模式按蓝灯动态注入，续写解除屏蔽。
    unmaskChronicleEntriesForContinuation: mode === 'vector' || mode === 'hybrid_algo',
  };
}
