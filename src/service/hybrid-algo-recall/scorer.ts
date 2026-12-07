import {
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
  HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
} from '../../shared/models/hybrid-algo-mode-model';
import {
  buildConfidencePoolWithCorpus_ACU,
  CONFIDENCE_POOL_CACHE_MAX_ACU,
} from './confidence-pool-builder';
import { buildHybridAlgoQuery_ACU } from './query-builder';
import {
  computeJaccardSimilarity_ACU,
  extractBigramSet_ACU,
  tokenizeTextForBm25_ACU,
} from './tokenizer';
import type {
  ChronicleRecallMeta_ACU,
  ChronicleSalienceLevel_ACU,
  ConfidencePoolSnapshot_ACU,
  ExtractedChronicleRow_ACU,
  HybridAlgoQuery_ACU,
  HybridAlgoRecallCandidateScore_ACU,
  HybridAlgoRecallConfig_ACU,
  HybridAlgoRecallResult_ACU,
  RunHybridAlgoRecallInput_ACU,
} from './types';

const DEFAULT_WEIGHTS_ACU = {
  entity: 0.35,
  bm25: 0.3,
  concept: 0.2,
  graph: 0.15,
} as const;

const BM25F_K1_ACU = 1.5;
const BM25F_FIELD_WEIGHTS_ACU = {
  tagsAndEntities: 3.0,
  summary: 2.2,
  keyDialogue: 1.6,
  chronicleText: 1.0,
} as const;

const BM25F_FIELD_B_ACU = {
  tagsAndEntities: 0.45,
  summary: 0.6,
  keyDialogue: 0.6,
  chronicleText: 0.65,
} as const;

const DEFAULT_BM25_SATURATION_TAU_ACU = 5.0;
const DEFAULT_ENTITY_ALPHA_ACU = 0.5;
const DEFAULT_GRAPH_SATURATION_TAU_ACU = 0.65;
const DEFAULT_RESONANCE_THRESHOLD_ACU = 0.25;
const DEFAULT_RESONANCE_MULTIPLIER_ACU = 1.1;
const DEFAULT_MMR_JACCARD_THRESHOLD_ACU = 0.55;

const SALIENCE_PRIOR_WEIGHTS_ACU: Record<ChronicleSalienceLevel_ACU, number> = {
  milestone: 1.0,
  high: 0.72,
  normal: 0.35,
  low: 0.1,
};

interface PrecomputedRowIndex_ACU {
  row: ExtractedChronicleRow_ACU;
  meta: ChronicleRecallMeta_ACU;
  entityStrengths: Map<string, number>;
  conceptStrengths: Map<string, number>;
  conceptVectorNorm: number;
  tagsFieldTf: Map<string, number>;
  tagsFieldLen: number;
  summaryFieldTf: Map<string, number>;
  summaryFieldLen: number;
  dialogueFieldTf: Map<string, number>;
  dialogueFieldLen: number;
  chronicleFieldTf: Map<string, number>;
  chronicleFieldLen: number;
  summaryBigrams: Set<string>;
}

interface PrecomputedCorpusIndex_ACU {
  fingerprint: string;
  docCount: number;
  maxRowOrder: number;
  avgTagsLen: number;
  avgSummaryLen: number;
  avgDialogueLen: number;
  avgChronicleLen: number;
  bm25Idf: Map<string, number>;
  rows: PrecomputedRowIndex_ACU[];
}

const scorerCorpusLruCache_ACU = new Map<string, PrecomputedCorpusIndex_ACU>();

/** 清空打分器语料倒排指纹缓存（供测试使用）。 */
export function clearScorerCorpusCache_ACU(): void {
  scorerCorpusLruCache_ACU.clear();
}

function buildTokenFreqMap_ACU(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    map.set(token, (map.get(token) || 0) + 1);
  }
  return map;
}

function getOrBuildCorpusIndex_ACU(
  rows: ExtractedChronicleRow_ACU[],
  pool: ConfidencePoolSnapshot_ACU,
  bypassCache = false,
): PrecomputedCorpusIndex_ACU {
  const cacheKey = `${pool.fingerprint}:${rows.length}`;
  if (!bypassCache) {
    const cached = scorerCorpusLruCache_ACU.get(cacheKey);
    if (cached) {
      scorerCorpusLruCache_ACU.delete(cacheKey);
      scorerCorpusLruCache_ACU.set(cacheKey, cached);
      return cached;
    }
  }

  const docCount = rows.length;
  let maxRowOrder = 0;
  let totalTagsLen = 0;
  let totalSummaryLen = 0;
  let totalDialogueLen = 0;
  let totalChronicleLen = 0;
  const termDf = new Map<string, number>();
  const indexedRows: PrecomputedRowIndex_ACU[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.rowOrder > maxRowOrder) maxRowOrder = row.rowOrder;

    const meta: ChronicleRecallMeta_ACU = pool.rowMetaByRowId.get(row.rowId) || {
      rowId: row.rowId,
      indexCode: row.indexCode,
      entities: [],
      explicitEntities: [],
      aliases: {},
      concepts: [],
      explicitConcepts: [],
      salience: 'normal',
      openHooks: [],
      hasRecallTag: false,
      schemaVersion: 1,
    };

    // 实体匹配权重：显式标签/地点为 1.0；弱模型无标签时正文命中也给 1.0，避免降级受损
    const explicitEntSet = new Set(meta.explicitEntities);
    const bodyEntityWeight = meta.hasRecallTag ? 0.85 : 1.0;
    const entityStrengths = new Map<string, number>();
    for (let j = 0; j < meta.entities.length; j += 1) {
      const entityId = meta.entities[j];
      entityStrengths.set(entityId, explicitEntSet.has(entityId) ? 1.0 : bodyEntityWeight);
    }

    // 概念向量及预计算 L2 范数
    const explicitConSet = new Set(meta.explicitConcepts);
    const bodyConceptWeight = meta.hasRecallTag ? 0.85 : 1.0;
    const conceptStrengths = new Map<string, number>();
    let normSq = 0;
    for (let j = 0; j < meta.concepts.length; j += 1) {
      const conceptId = meta.concepts[j];
      const strength = explicitConSet.has(conceptId) ? 1.0 : bodyConceptWeight;
      conceptStrengths.set(conceptId, strength);
      const conceptObj = pool.conceptsById.get(conceptId);
      const weight = strength * (conceptObj?.confidence ?? 0.65) * (conceptObj?.idf ?? 1.0);
      normSq += weight * weight;
    }

    // 4 个 BM25F 字段分词：tags/hooks (3.0) > summary (2.2) > keyDialogue (1.6) > chronicleText (1.0)
    // 仅取解析后的伏笔/概念/自由词，避免原始字段键（如「实体:」「重要度:high」）污染 BM25F
    const tagsTokens = tokenizeTextForBm25_ACU(
      [
        row.location,
        row.parsedRecallTags.openHooks.join(' '),
        row.parsedRecallTags.concepts.join(' '),
        row.parsedRecallTags.freeTerms.join(' '),
      ]
        .filter(Boolean)
        .join(' '),
      pool,
    );

    const summaryTokens = tokenizeTextForBm25_ACU(row.summary, pool);
    const dialogueTokens = tokenizeTextForBm25_ACU(row.keyDialogue, pool);
    const chronicleTokens = tokenizeTextForBm25_ACU(row.chronicleText, pool);

    const tagsFieldTf = buildTokenFreqMap_ACU(tagsTokens);
    const summaryFieldTf = buildTokenFreqMap_ACU(summaryTokens);
    const dialogueFieldTf = buildTokenFreqMap_ACU(dialogueTokens);
    const chronicleFieldTf = buildTokenFreqMap_ACU(chronicleTokens);

    totalTagsLen += tagsTokens.length;
    totalSummaryLen += summaryTokens.length;
    totalDialogueLen += dialogueTokens.length;
    totalChronicleLen += chronicleTokens.length;

    // 统计文档频次 DF（去重）
    const seenTerms = new Set<string>();
    for (const t of tagsFieldTf.keys()) seenTerms.add(t);
    for (const t of summaryFieldTf.keys()) seenTerms.add(t);
    for (const t of dialogueFieldTf.keys()) seenTerms.add(t);
    for (const t of chronicleFieldTf.keys()) seenTerms.add(t);
    for (const t of seenTerms) {
      termDf.set(t, (termDf.get(t) || 0) + 1);
    }

    const mmrSource = row.summary || row.chronicleText.slice(0, 80);
    indexedRows.push({
      row,
      meta,
      entityStrengths,
      conceptStrengths,
      conceptVectorNorm: Math.sqrt(normSq),
      tagsFieldTf,
      tagsFieldLen: tagsTokens.length,
      summaryFieldTf,
      summaryFieldLen: summaryTokens.length,
      dialogueFieldTf,
      dialogueFieldLen: dialogueTokens.length,
      chronicleFieldTf,
      chronicleFieldLen: chronicleTokens.length,
      summaryBigrams: extractBigramSet_ACU(mmrSource),
    });
  }

  const bm25Idf = new Map<string, number>();
  const n = Math.max(1, docCount);
  for (const [term, df] of termDf) {
    bm25Idf.set(term, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
  }

  const built: PrecomputedCorpusIndex_ACU = {
    fingerprint: pool.fingerprint,
    docCount,
    maxRowOrder,
    avgTagsLen: docCount > 0 ? Math.max(1, totalTagsLen / docCount) : 1,
    avgSummaryLen: docCount > 0 ? Math.max(1, totalSummaryLen / docCount) : 1,
    avgDialogueLen: docCount > 0 ? Math.max(1, totalDialogueLen / docCount) : 1,
    avgChronicleLen: docCount > 0 ? Math.max(1, totalChronicleLen / docCount) : 1,
    bm25Idf,
    rows: indexedRows,
  };

  if (!bypassCache) {
    scorerCorpusLruCache_ACU.set(cacheKey, built);
    if (scorerCorpusLruCache_ACU.size > CONFIDENCE_POOL_CACHE_MAX_ACU) {
      const oldestKey = scorerCorpusLruCache_ACU.keys().next().value as string | undefined;
      if (oldestKey !== undefined) scorerCorpusLruCache_ACU.delete(oldestKey);
    }
  }

  return built;
}

function normalizeRecallConfig_ACU(
  partial?: Partial<HybridAlgoRecallConfig_ACU>,
): Required<HybridAlgoRecallConfig_ACU> {
  const resultCount = Math.max(
    1,
    Math.floor(Number(partial?.resultCount ?? HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU) || HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU),
  );
  const recentFixedCount = Math.max(
    0,
    Math.floor(Number(partial?.recentFixedCount ?? HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU)),
  );
  const minRelevance = Math.min(
    1,
    Math.max(0, Number(partial?.minRelevance ?? HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU)),
  );
  const minFinalScore = Math.min(1, Math.max(0, Number(partial?.minFinalScore ?? 0)));
  const mmrPenalty = Math.min(
    1,
    Math.max(0.3, Number(partial?.mmrPenalty ?? HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU)),
  );
  const mmrJaccardThreshold = Math.min(
    1,
    Math.max(0.1, Number(partial?.mmrJaccardThreshold ?? DEFAULT_MMR_JACCARD_THRESHOLD_ACU)),
  );
  const recencyHalfLifeRows = Math.max(
    1,
    Number(partial?.recencyHalfLifeRows ?? HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU),
  );

  return {
    resultCount,
    recentFixedCount,
    minRelevance,
    minFinalScore,
    mmrPenalty,
    mmrJaccardThreshold,
    recencyHalfLifeRows,
    weights: {
      entity: partial?.weights?.entity ?? DEFAULT_WEIGHTS_ACU.entity,
      bm25: partial?.weights?.bm25 ?? DEFAULT_WEIGHTS_ACU.bm25,
      concept: partial?.weights?.concept ?? DEFAULT_WEIGHTS_ACU.concept,
      graph: partial?.weights?.graph ?? DEFAULT_WEIGHTS_ACU.graph,
    },
    resonanceThreshold: partial?.resonanceThreshold ?? DEFAULT_RESONANCE_THRESHOLD_ACU,
    resonanceMultiplier: partial?.resonanceMultiplier ?? DEFAULT_RESONANCE_MULTIPLIER_ACU,
    bm25SaturationTau: partial?.bm25SaturationTau ?? DEFAULT_BM25_SATURATION_TAU_ACU,
    entityAlpha: partial?.entityAlpha ?? DEFAULT_ENTITY_ALPHA_ACU,
    graphSaturationTau: partial?.graphSaturationTau ?? DEFAULT_GRAPH_SATURATION_TAU_ACU,
  };
}

function clamp01_ACU(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round4_ACU(value: number): number {
  return Number(value.toFixed(4));
}

function computePriorScore_ACU(
  rowOrder: number,
  maxRowOrder: number,
  meta: ChronicleRecallMeta_ACU,
  recencyHalfLifeRows: number,
): number {
  const deltaRows = Math.max(0, maxRowOrder - rowOrder);
  const recency = 1 / (1 + deltaRows / recencyHalfLifeRows);
  let salience = SALIENCE_PRIOR_WEIGHTS_ACU[meta.salience] ?? 0.35;
  if (meta.openHooks.length > 0) {
    salience = Math.min(1.0, salience + 0.15);
  }
  return clamp01_ACU(0.45 * recency + 0.55 * salience);
}

/**
 * 5 路正交打分、自适应分母加权融合、多路共振、噪声门控、近期固定窗口与 MMR 软惩罚重排。
 */
export function scoreAndSelectChronicleRows_ACU(params: {
  rows: ExtractedChronicleRow_ACU[];
  pool: ConfidencePoolSnapshot_ACU;
  query: HybridAlgoQuery_ACU;
  config?: Partial<HybridAlgoRecallConfig_ACU>;
  bypassCorpusCache?: boolean;
}): HybridAlgoRecallResult_ACU {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const cfg = normalizeRecallConfig_ACU(params.config);
  const { rows, pool, query } = params;

  if (rows.length === 0) {
    const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      belowThreshold: true,
      totalRowCount: 0,
      selectedRowIds: [],
      selectedIndexCodes: [],
      selectedRows: [],
      recentFixedRowIds: [],
      rankedRowIds: [],
      candidates: [],
      poolFingerprint: pool.fingerprint,
      query,
      elapsedMs: Number((endTime - startTime).toFixed(3)),
    };
  }

  const corpusIndex = getOrBuildCorpusIndex_ACU(rows, pool, params.bypassCorpusCache);

  // 预计算查询侧归一化项
  let queryEntityDenom = 0;
  for (const [entityId, wq] of query.entityWeights) {
    const ent = pool.entitiesById.get(entityId);
    const c = ent?.confidence ?? 0.55;
    const idf = ent?.idf ?? 1.0;
    queryEntityDenom += wq * c * idf;
  }

  let queryConceptNormSq = 0;
  const queryConceptWeighted = new Map<string, number>();
  for (const [conceptId, wq] of query.conceptWeights) {
    const con = pool.conceptsById.get(conceptId);
    const val = wq * (con?.confidence ?? 0.65) * (con?.idf ?? 1.0);
    queryConceptWeighted.set(conceptId, val);
    queryConceptNormSq += val * val;
  }
  const queryConceptNorm = Math.sqrt(queryConceptNormSq);

  const active = query.activeChannels;
  const activeWeightSum =
    (active.entity ? cfg.weights.entity : 0) +
    (active.bm25 ? cfg.weights.bm25 : 0) +
    (active.concept ? cfg.weights.concept : 0) +
    (active.graph ? cfg.weights.graph : 0);

  // 保持 S_ent 与 S_bm25 正交：当实体通道已激活且查询包含非实体词时，
  // BM25F 跳过 ent:* 归并键，避免单一实体命中同时撑高两路分数并伪触发多路共振。
  let hasNonEntityBm25Terms = false;
  if (active.bm25) {
    for (const term of query.bm25TermWeights.keys()) {
      if (!term.startsWith('ent:')) {
        hasNonEntityBm25Terms = true;
        break;
      }
    }
  }
  const skipEntityTokensInBm25 = active.entity && hasNonEntityBm25Terms;

  const scoredCandidates: HybridAlgoRecallCandidateScore_ACU[] = [];
  const docIndexByRowId = new Map<string, PrecomputedRowIndex_ACU>();

  for (let i = 0; i < corpusIndex.rows.length; i += 1) {
    const doc = corpusIndex.rows[i];
    docIndexByRowId.set(doc.row.rowId, doc);

    // -----------------------------------------------------------------------
    // 信号 1：规范实体匹配分 S_ent ∈ [0, 1]
    // -----------------------------------------------------------------------
    let entityScore = 0;
    const matchedEntityIds: string[] = [];
    if (active.entity && doc.entityStrengths.size > 0) {
      let num = 0;
      let maxMatchedWq = 0;
      for (const [entityId, wq] of query.entityWeights) {
        const md = doc.entityStrengths.get(entityId);
        if (md === undefined) continue;
        matchedEntityIds.push(entityId);
        if (wq > maxMatchedWq) maxMatchedWq = wq;
        const ent = pool.entitiesById.get(entityId);
        const c = ent?.confidence ?? 0.55;
        const idf = ent?.idf ?? 1.0;
        num += wq * md * c * idf;
      }
      if (num > 0) {
        const attenuation = Math.min(1, maxMatchedWq);
        entityScore = clamp01_ACU(attenuation * (num / (queryEntityDenom + cfg.entityAlpha)));
      }
    }

    // -----------------------------------------------------------------------
    // 信号 2：去单字噪声多字段 BM25F 分 S_bm25 ∈ [0, 1]
    // -----------------------------------------------------------------------
    let bm25Score = 0;
    if (active.bm25) {
      let rawBm25 = 0;
      const tagsNorm =
        1 - BM25F_FIELD_B_ACU.tagsAndEntities + BM25F_FIELD_B_ACU.tagsAndEntities * (doc.tagsFieldLen / corpusIndex.avgTagsLen);
      const summaryNorm =
        1 - BM25F_FIELD_B_ACU.summary + BM25F_FIELD_B_ACU.summary * (doc.summaryFieldLen / corpusIndex.avgSummaryLen);
      const dialogueNorm =
        1 - BM25F_FIELD_B_ACU.keyDialogue + BM25F_FIELD_B_ACU.keyDialogue * (doc.dialogueFieldLen / corpusIndex.avgDialogueLen);
      const chronicleNorm =
        1 - BM25F_FIELD_B_ACU.chronicleText + BM25F_FIELD_B_ACU.chronicleText * (doc.chronicleFieldLen / corpusIndex.avgChronicleLen);

      for (const [term, wq] of query.bm25TermWeights) {
        if (skipEntityTokensInBm25 && term.startsWith('ent:')) continue;
        const tfTags = doc.tagsFieldTf.get(term) || 0;
        const tfSum = doc.summaryFieldTf.get(term) || 0;
        const tfDlg = doc.dialogueFieldTf.get(term) || 0;
        const tfChr = doc.chronicleFieldTf.get(term) || 0;
        if (tfTags === 0 && tfSum === 0 && tfDlg === 0 && tfChr === 0) continue;

        const idf = corpusIndex.bm25Idf.get(term) || 0;
        if (idf <= 0) continue;

        let pseudoTf = 0;
        if (tfTags > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.tagsAndEntities * (tfTags / tagsNorm);
        if (tfSum > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.summary * (tfSum / summaryNorm);
        if (tfDlg > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.keyDialogue * (tfDlg / dialogueNorm);
        if (tfChr > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.chronicleText * (tfChr / chronicleNorm);

        rawBm25 += wq * idf * ((pseudoTf * (BM25F_K1_ACU + 1)) / (pseudoTf + BM25F_K1_ACU));
      }
      if (rawBm25 > 0) {
        bm25Score = clamp01_ACU(rawBm25 / (rawBm25 + cfg.bm25SaturationTau));
      }
    }

    // -----------------------------------------------------------------------
    // 信号 3：动态概念槽相似度分 S_concept ∈ [0, 1]（幅值衰减余弦，防闲聊穿透）
    // -----------------------------------------------------------------------
    let conceptScore = 0;
    const matchedConceptIds: string[] = [];
    if (active.concept && queryConceptNorm > 0 && doc.conceptVectorNorm > 0) {
      let dot = 0;
      let maxMatchedWq = 0;
      for (const [conceptId, qVal] of queryConceptWeighted) {
        const md = doc.conceptStrengths.get(conceptId);
        if (md === undefined) continue;
        matchedConceptIds.push(conceptId);
        const wq = query.conceptWeights.get(conceptId) || 0;
        if (wq > maxMatchedWq) maxMatchedWq = wq;
        const con = pool.conceptsById.get(conceptId);
        const dVal = md * (con?.confidence ?? 0.65) * (con?.idf ?? 1.0);
        dot += qVal * dVal;
      }
      if (dot > 0) {
        const cosine = dot / (queryConceptNorm * doc.conceptVectorNorm);
        const attenuation = Math.min(1, maxMatchedWq);
        conceptScore = clamp01_ACU(cosine * attenuation);
      }
    }

    // -----------------------------------------------------------------------
    // 信号 4：1-hop 共现图谱扩散分 S_graph ∈ [0, 1]
    // -----------------------------------------------------------------------
    let graphScore = 0;
    const matchedGraphEdges: Array<{ sourceId: string; targetId: string; weight: number }> = [];
    if (active.graph) {
      let rawGraph = 0;
      let maxMatchedWg = 0;
      for (const [targetId, wg] of query.graphTargetWeights) {
        const md = doc.entityStrengths.get(targetId) ?? doc.conceptStrengths.get(targetId);
        if (md === undefined) continue;
        if (wg > maxMatchedWg) maxMatchedWg = wg;

        const targetIdf =
          pool.entitiesById.get(targetId)?.idf ?? pool.conceptsById.get(targetId)?.idf ?? 1.0;
        const idfFactor = Math.min(1.5, Math.max(0.55, targetIdf / 2.2));
        rawGraph += wg * md * idfFactor;

        const edges = query.graphEdgesByTarget.get(targetId);
        if (edges && edges.length > 0) {
          for (let e = 0; e < edges.length; e += 1) {
            matchedGraphEdges.push({
              sourceId: edges[e].sourceId,
              targetId: edges[e].targetId,
              weight: edges[e].weight,
            });
          }
        }
      }
      if (rawGraph > 0) {
        const attenuation = Math.min(1, maxMatchedWg * 1.6);
        graphScore = clamp01_ACU(
          attenuation * (rawGraph / (rawGraph + cfg.graphSaturationTau)),
        );
      }
    }

    // -----------------------------------------------------------------------
    // 信号 5：叙事先验调节分 S_prior ∈ [0, 1]
    // -----------------------------------------------------------------------
    const priorScore = computePriorScore_ACU(
      doc.row.rowOrder,
      corpusIndex.maxRowOrder,
      doc.meta,
      cfg.recencyHalfLifeRows,
    );

    // -----------------------------------------------------------------------
    // 自适应分母加权融合 + 多路共振 + 先验调节最终分
    // -----------------------------------------------------------------------
    const coreRelevance =
      activeWeightSum > 0
        ? clamp01_ACU(
            ((active.entity ? cfg.weights.entity * entityScore : 0) +
              (active.bm25 ? cfg.weights.bm25 * bm25Score : 0) +
              (active.concept ? cfg.weights.concept * conceptScore : 0) +
              (active.graph ? cfg.weights.graph * graphScore : 0)) /
              activeWeightSum,
          )
        : 0;

    let resonantChannelCount = 0;
    if (entityScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (bm25Score >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (conceptScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (graphScore >= cfg.resonanceThreshold) resonantChannelCount += 1;

    const resonanceMultiplier = resonantChannelCount >= 2 ? cfg.resonanceMultiplier : 1.0;
    const boostedRelevance = clamp01_ACU(coreRelevance * resonanceMultiplier);
    const rawFinalScore = clamp01_ACU(
      boostedRelevance * (0.78 + 0.22 * priorScore) + 0.06 * priorScore,
    );

    scoredCandidates.push({
      rowId: doc.row.rowId,
      indexCode: doc.row.indexCode,
      rowOrder: doc.row.rowOrder,
      summary: doc.row.summary,
      entityScore: round4_ACU(entityScore),
      bm25Score: round4_ACU(bm25Score),
      conceptScore: round4_ACU(conceptScore),
      graphScore: round4_ACU(graphScore),
      priorScore: round4_ACU(priorScore),
      activeChannels: { ...active },
      coreRelevance: round4_ACU(coreRelevance),
      resonantChannelCount,
      resonanceMultiplier,
      boostedRelevance: round4_ACU(boostedRelevance),
      rawFinalScore: round4_ACU(rawFinalScore),
      finalScore: round4_ACU(rawFinalScore),
      mmrFactor: 1.0,
      selected: false,
      selectionReason: 'filtered_out',
      matchedEntityIds,
      matchedConceptIds,
      matchedGraphEdges,
    });
  }

  // =========================================================================
  // 选条流程
  // =========================================================================
  const rowByRowId = new Map<string, ExtractedChronicleRow_ACU>(
    rows.map((row) => [row.rowId, row]),
  );

  // 1. 总有效行数 <= resultCount：直接返回 belowThreshold: true（全量保留）
  if (rows.length <= cfg.resultCount) {
    for (const candidate of scoredCandidates) {
      candidate.selected = true;
      candidate.selectionReason = 'below_threshold_all';
    }
    const sortedRows = [...rows].sort((a, b) => a.rowOrder - b.rowOrder);
    const rankedOrder = [...scoredCandidates]
      .sort((a, b) => b.finalScore - a.finalScore || b.coreRelevance - a.coreRelevance || b.rowOrder - a.rowOrder);
    const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      belowThreshold: true,
      totalRowCount: rows.length,
      selectedRowIds: sortedRows.map((r) => r.rowId),
      selectedIndexCodes: sortedRows.map((r) => r.indexCode),
      selectedRows: sortedRows,
      recentFixedRowIds: [],
      rankedRowIds: rankedOrder.map((c) => c.rowId),
      candidates: rankedOrder,
      poolFingerprint: pool.fingerprint,
      query,
      elapsedMs: Number((endTime - startTime).toFixed(3)),
    };
  }

  // 2. 保留末尾 min(recentFixedCount, resultCount) 条近期固定窗口
  const recentWindowSize = Math.min(cfg.recentFixedCount, cfg.resultCount);
  const byRowOrderDesc = [...scoredCandidates].sort((a, b) => b.rowOrder - a.rowOrder);
  const recentFixedSet = new Set<string>();
  const recentFixedList: HybridAlgoRecallCandidateScore_ACU[] = [];

  for (let i = 0; i < recentWindowSize && i < byRowOrderDesc.length; i += 1) {
    const candidate = byRowOrderDesc[i];
    candidate.selected = true;
    candidate.selectionReason = 'recent_fixed';
    recentFixedSet.add(candidate.rowId);
    recentFixedList.push(candidate);
  }

  // 3. 剩余候选经噪声门控（R >= minRelevance）过滤后，贪心选取 + MMR 软惩罚重排
  const remainingSlots = Math.max(0, cfg.resultCount - recentFixedList.length);
  const eligiblePool: HybridAlgoRecallCandidateScore_ACU[] = [];

  for (const candidate of scoredCandidates) {
    if (recentFixedSet.has(candidate.rowId)) continue;
    if (
      candidate.coreRelevance >= cfg.minRelevance &&
      candidate.rawFinalScore >= cfg.minFinalScore
    ) {
      eligiblePool.push(candidate);
    } else {
      candidate.selectionReason = 'filtered_out';
    }
  }

  const rankedSelected: HybridAlgoRecallCandidateScore_ACU[] = [];
  const remainingEligible = [...eligiblePool];

  while (rankedSelected.length < remainingSlots && remainingEligible.length > 0) {
    // 选出当前 finalScore 最高的一条
    let bestIdx = 0;
    for (let i = 1; i < remainingEligible.length; i += 1) {
      const curr = remainingEligible[i];
      const best = remainingEligible[bestIdx];
      if (
        curr.finalScore > best.finalScore ||
        (curr.finalScore === best.finalScore && curr.coreRelevance > best.coreRelevance) ||
        (curr.finalScore === best.finalScore &&
          curr.coreRelevance === best.coreRelevance &&
          curr.rowOrder > best.rowOrder)
      ) {
        bestIdx = i;
      }
    }

    const picked = remainingEligible.splice(bestIdx, 1)[0];
    picked.selected = true;
    picked.selectionReason = 'ranked';
    rankedSelected.push(picked);

    // 对剩余候选中与刚选中条概览 2-gram Jaccard >= 0.55 者施加 × mmrPenalty 软惩罚
    const pickedBigrams = docIndexByRowId.get(picked.rowId)?.summaryBigrams;
    if (pickedBigrams && pickedBigrams.size > 0 && cfg.mmrPenalty < 1.0) {
      for (let i = 0; i < remainingEligible.length; i += 1) {
        const other = remainingEligible[i];
        const otherBigrams = docIndexByRowId.get(other.rowId)?.summaryBigrams;
        if (!otherBigrams || otherBigrams.size === 0) continue;
        const jaccard = computeJaccardSimilarity_ACU(pickedBigrams, otherBigrams);
        if (jaccard >= cfg.mmrJaccardThreshold) {
          other.mmrFactor = round4_ACU(other.mmrFactor * cfg.mmrPenalty);
          other.finalScore = round4_ACU(other.rawFinalScore * other.mmrFactor);
        }
      }
    }
  }

  for (const leftover of remainingEligible) {
    leftover.selectionReason = 'cutoff';
  }

  // 汇总最终结果
  const selectedChronologicalRows = [...recentFixedList, ...rankedSelected]
    .sort((a, b) => a.rowOrder - b.rowOrder)
    .map((c) => rowByRowId.get(c.rowId)!)
    .filter(Boolean);

  const recentFixedRowIds = [...recentFixedList]
    .sort((a, b) => a.rowOrder - b.rowOrder)
    .map((c) => c.rowId);

  const rankedRowIds = rankedSelected.map((c) => c.rowId);

  const allCandidatesOrdered = [...scoredCandidates].sort(
    (a, b) =>
      b.finalScore - a.finalScore ||
      b.coreRelevance - a.coreRelevance ||
      b.rowOrder - a.rowOrder,
  );

  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    belowThreshold: false,
    totalRowCount: rows.length,
    selectedRowIds: selectedChronologicalRows.map((r) => r.rowId),
    selectedIndexCodes: selectedChronologicalRows.map((r) => r.indexCode),
    selectedRows: selectedChronologicalRows,
    recentFixedRowIds,
    rankedRowIds,
    candidates: allCandidatesOrdered,
    poolFingerprint: pool.fingerprint,
    query,
    elapsedMs: Number((endTime - startTime).toFixed(3)),
  };
}

/**
 * 供阶段 3（普通模式 / 零层单楼）直接复用的高层纯函数召回入口。
 * 零宿主 API 依赖、零全局可变单例池，确定性可复现。
 */
export function runHybridAlgoRecall_ACU(
  input: RunHybridAlgoRecallInput_ACU,
): HybridAlgoRecallResult_ACU {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { pool, corpus } = buildConfidencePoolWithCorpus_ACU(input.tableData, {
    bypassCache: input.bypassPoolCache,
  });
  const query = buildHybridAlgoQuery_ACU({
    currentInput: input.currentInput,
    recentTurns: input.recentTurns,
    locationHint: input.locationHint,
    pool,
  });
  const result = scoreAndSelectChronicleRows_ACU({
    rows: corpus.rows,
    pool,
    query,
    config: input.config,
    bypassCorpusCache: input.bypassPoolCache,
  });
  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ...result,
    elapsedMs: Number((endTime - startTime).toFixed(3)),
  };
}
