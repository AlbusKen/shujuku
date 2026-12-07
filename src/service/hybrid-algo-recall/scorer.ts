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
  matchPoolEntities_ACU,
  normalizeSurface_ACU,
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

const STAGE2_MAX_SEEDS_ACU = 6;
const STAGE2_SEED_RATIO_FLOOR_ACU = 0.42;
const STAGE2_MAX_ARC_ENTITIES_ACU = 16;
const STAGE2_MAX_ARC_CONCEPTS_ACU = 8;
const STAGE2_MAX_ARC_TERMS_ACU = 18;
const STAGE2_ROW_TOP_TERMS_ACU = 14;
const STAGE2_TEMPORAL_WINDOW_ACU = 5;
const RARE_MORPHEME_MAX_DF_RATIO_ACU = 0.14;

interface PrecomputedArcTerm_ACU {
  term: string;
  weight: number;
}

interface PrecomputedRowIndex_ACU {
  row: ExtractedChronicleRow_ACU;
  meta: ChronicleRecallMeta_ACU;
  entityStrengths: Map<string, number>;
  conceptStrengths: Map<string, number>;
  nonHubEntities: string[];
  nonHubConcepts: string[];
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
  topArcTerms: PrecomputedArcTerm_ACU[];
  topArcTermSet: Set<string>;
  rareCharWeights: Map<string, number>;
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
  rareCharIdf: Map<string, number>;
  rows: PrecomputedRowIndex_ACU[];
  docByRowId: Map<string, PrecomputedRowIndex_ACU>;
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

function extractUniqueCjkChars_ACU(text: string): Set<string> {
  const chars = new Set<string>();
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) {
      chars.add(text[i]);
    }
  }
  return chars;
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
  const charDf = new Map<string, number>();
  const rowCharInfo: Array<{ primary: Set<string>; secondary: Set<string> }> = [];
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

    const primaryCharText = [
      row.location,
      row.summary,
      row.parsedRecallTags.openHooks.join(' '),
      row.parsedRecallTags.freeTerms.join(' '),
    ]
      .filter(Boolean)
      .join(' ');
    const secondaryCharText = [row.keyDialogue, row.chronicleText].filter(Boolean).join(' ');
    const primaryChars = extractUniqueCjkChars_ACU(primaryCharText);
    const secondaryChars = extractUniqueCjkChars_ACU(secondaryCharText);
    const seenChars = new Set<string>(primaryChars);
    for (const ch of secondaryChars) seenChars.add(ch);
    for (const ch of seenChars) {
      charDf.set(ch, (charDf.get(ch) || 0) + 1);
    }
    rowCharInfo.push({ primary: primaryChars, secondary: secondaryChars });

    const mmrSource = row.summary || row.chronicleText.slice(0, 80);
    indexedRows.push({
      row,
      meta,
      entityStrengths,
      conceptStrengths,
      nonHubEntities: [],
      nonHubConcepts: [],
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
      topArcTerms: [],
      topArcTermSet: new Set<string>(),
      rareCharWeights: new Map<string, number>(),
    });
  }

  const bm25Idf = new Map<string, number>();
  const n = Math.max(1, docCount);
  for (const [term, df] of termDf) {
    bm25Idf.set(term, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
  }

  // 语料统计派生高 IDF 稀有汉字语素表（零硬编码字典、纯语料 DF/IDF 门控）
  const rareCharIdf = new Map<string, number>();
  const maxRareCharDf = Math.max(2, Math.floor(docCount * RARE_MORPHEME_MAX_DF_RATIO_ACU));
  if (docCount >= 6) {
    for (const [ch, df] of charDf) {
      if (df >= 1 && df <= maxRareCharDf) {
        rareCharIdf.set(ch, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
      }
    }
    for (let i = 0; i < indexedRows.length; i += 1) {
      const doc = indexedRows[i];
      const info = rowCharInfo[i];
      for (const ch of info.primary) {
        if (rareCharIdf.has(ch)) {
          doc.rareCharWeights.set(ch, 1.0);
        }
      }
      for (const ch of info.secondary) {
        if (rareCharIdf.has(ch) && !doc.rareCharWeights.has(ch)) {
          doc.rareCharWeights.set(ch, 0.52);
        }
      }
    }
  }

  // 预计算每行的非泛化实体/概念列表与高 IDF 概览/伏笔词（供 Stage 2 叙事弧线 PRF O(1) 复用）
  const maxArcEntityDf = Math.max(2, Math.floor(docCount * 0.55));
  const maxArcConceptDf = Math.max(2, Math.floor(docCount * 0.65));
  for (let i = 0; i < indexedRows.length; i += 1) {
    const doc = indexedRows[i];
    for (const entId of doc.entityStrengths.keys()) {
      const ent = pool.entitiesById.get(entId);
      if (ent && ent.df <= maxArcEntityDf) {
        doc.nonHubEntities.push(entId);
      }
    }
    for (const conId of doc.conceptStrengths.keys()) {
      const con = pool.conceptsById.get(conId);
      if (con && con.df <= maxArcConceptDf) {
        doc.nonHubConcepts.push(conId);
      }
    }

    const termScores = new Map<string, number>();
    for (const [term, tf] of doc.tagsFieldTf) {
      if (term.startsWith('ent:')) continue;
      const idf = bm25Idf.get(term) || 0;
      if (idf <= 0.35) continue;
      const score = idf * (1 + Math.log1p(tf)) * 1.25;
      termScores.set(term, (termScores.get(term) || 0) + score);
    }
    for (const [term, tf] of doc.summaryFieldTf) {
      if (term.startsWith('ent:')) continue;
      const idf = bm25Idf.get(term) || 0;
      if (idf <= 0.35) continue;
      const score = idf * (1 + Math.log1p(tf));
      termScores.set(term, (termScores.get(term) || 0) + score);
    }
    if (termScores.size > 0) {
      const sortedTerms = Array.from(termScores.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, STAGE2_ROW_TOP_TERMS_ACU);
      const maxTermWeight = sortedTerms[0][1] || 1;
      for (let t = 0; t < sortedTerms.length; t += 1) {
        const [term, rawWeight] = sortedTerms[t];
        doc.topArcTerms.push({ term, weight: rawWeight / maxTermWeight });
        doc.topArcTermSet.add(term);
      }
    }
  }

  const docByRowId = new Map<string, PrecomputedRowIndex_ACU>();
  for (let i = 0; i < indexedRows.length; i += 1) {
    docByRowId.set(indexedRows[i].row.rowId, indexedRows[i]);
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
    rareCharIdf,
    rows: indexedRows,
    docByRowId,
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
  return Math.round(value * 10000) / 10000;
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
  // 长期记忆召回以内容相关性与事件显著度为主，近度仅作温和并列决胜（近期记忆已由 recentFixedCount 独立保底）
  return clamp01_ACU(0.22 * recency + 0.78 * salience);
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

  // 预计算查询侧归一化项与扁平化数组（避免在 N 行热循环内重复 Map/IDF 查找）
  let queryEntityDenom = 0;
  const queryEntityItems: Array<{ entityId: string; wq: number; weightedIdf: number }> = [];
  for (const [entityId, wq] of query.entityWeights) {
    const ent = pool.entitiesById.get(entityId);
    const weightedIdf = wq * (ent?.confidence ?? 0.55) * (ent?.idf ?? 1.0);
    queryEntityDenom += weightedIdf;
    queryEntityItems.push({ entityId, wq, weightedIdf });
  }

  let queryConceptNormSq = 0;
  const queryConceptItems: Array<{ conceptId: string; wq: number; qVal: number; dScale: number }> = [];
  for (const [conceptId, wq] of query.conceptWeights) {
    const con = pool.conceptsById.get(conceptId);
    const dScale = (con?.confidence ?? 0.65) * (con?.idf ?? 1.0);
    const qVal = wq * dScale;
    queryConceptNormSq += qVal * qVal;
    queryConceptItems.push({ conceptId, wq, qVal, dScale });
  }
  const queryConceptNorm = Math.sqrt(queryConceptNormSq);

  const queryGraphItems: Array<{
    targetId: string;
    wg: number;
    weightedFactor: number;
    edges: Array<{ sourceId: string; targetId: string; weight: number }> | undefined;
  }> = [];
  for (const [targetId, wg] of query.graphTargetWeights) {
    const targetIdf =
      pool.entitiesById.get(targetId)?.idf ?? pool.conceptsById.get(targetId)?.idf ?? 1.0;
    const idfFactor = Math.min(1.5, Math.max(0.55, targetIdf / 2.2));
    const rawEdges = query.graphEdgesByTarget.get(targetId);
    queryGraphItems.push({
      targetId,
      wg,
      weightedFactor: wg * idfFactor,
      edges: rawEdges
        ? rawEdges.map((e) => ({ sourceId: e.sourceId, targetId: e.targetId, weight: e.weight }))
        : undefined,
    });
  }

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

  // 查询长度自适应 BM25F 饱和度 + 语料内有效词预过滤（零语义改变，大幅加速热查询）
  let bm25QueryMass = 0;
  const activeBm25QueryTerms: Array<{ term: string; wqIdf: number }> = [];
  if (active.bm25) {
    for (const [term, wq] of query.bm25TermWeights) {
      if (skipEntityTokensInBm25 && term.startsWith('ent:')) continue;
      bm25QueryMass += wq * wq;
      const idf = corpusIndex.bm25Idf.get(term);
      if (idf !== undefined && idf > 0) {
        activeBm25QueryTerms.push({ term, wqIdf: wq * idf });
      }
    }
  }
  const effectiveBm25Tau =
    query.isLowInformationChitchat || bm25QueryMass <= 0
      ? cfg.bm25SaturationTau
      : cfg.bm25SaturationTau * Math.min(1.35, Math.max(0.45, 0.42 + 0.09 * bm25QueryMass));

  // 仅从本轮主输入非实体片段提取语料级高 IDF 稀有汉字语素（保持与 S_ent 严格正交、低信息闲聊禁用）
  const activeRareQueryChars: Array<{ ch: string; idf: number }> = [];
  if (active.bm25 && !query.isLowInformationChitchat && corpusIndex.rareCharIdf.size > 0) {
    let textForRareChars = normalizeSurface_ACU(query.currentInput);
    if (skipEntityTokensInBm25 && textForRareChars) {
      const entMatches = matchPoolEntities_ACU(textForRareChars, pool);
      if (entMatches.length > 0) {
        let masked = '';
        let cursor = 0;
        for (let mIdx = 0; mIdx < entMatches.length; mIdx += 1) {
          const m = entMatches[mIdx];
          if (m.start > cursor) masked += textForRareChars.slice(cursor, m.start);
          masked += ' ';
          cursor = Math.max(cursor, m.end);
        }
        if (cursor < textForRareChars.length) masked += textForRareChars.slice(cursor);
        textForRareChars = masked;
      }
    }
    const queryChars = extractUniqueCjkChars_ACU(textForRareChars);
    for (const ch of queryChars) {
      const idf = corpusIndex.rareCharIdf.get(ch);
      if (idf !== undefined && idf > 0) {
        activeRareQueryChars.push({ ch, idf });
      }
    }
  }

  const scoredCandidates: HybridAlgoRecallCandidateScore_ACU[] = [];
  const docIndexByRowId = corpusIndex.docByRowId;
  const activeSnapshot = { ...active };

  for (let i = 0; i < corpusIndex.rows.length; i += 1) {
    const doc = corpusIndex.rows[i];

    // -----------------------------------------------------------------------
    // 信号 1：规范实体匹配分 S_ent ∈ [0, 1]
    // -----------------------------------------------------------------------
    let entityScore = 0;
    const matchedEntityIds: string[] = [];
    if (active.entity && doc.entityStrengths.size > 0) {
      let num = 0;
      let maxMatchedWq = 0;
      for (let qIdx = 0; qIdx < queryEntityItems.length; qIdx += 1) {
        const item = queryEntityItems[qIdx];
        const md = doc.entityStrengths.get(item.entityId);
        if (md === undefined) continue;
        matchedEntityIds.push(item.entityId);
        if (item.wq > maxMatchedWq) maxMatchedWq = item.wq;
        num += item.weightedIdf * md;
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
    let rawBm25 = 0;
    if (active.bm25 && activeBm25QueryTerms.length > 0) {
      const tagsNorm =
        1 - BM25F_FIELD_B_ACU.tagsAndEntities + BM25F_FIELD_B_ACU.tagsAndEntities * (doc.tagsFieldLen / corpusIndex.avgTagsLen);
      const summaryNorm =
        1 - BM25F_FIELD_B_ACU.summary + BM25F_FIELD_B_ACU.summary * (doc.summaryFieldLen / corpusIndex.avgSummaryLen);
      const dialogueNorm =
        1 - BM25F_FIELD_B_ACU.keyDialogue + BM25F_FIELD_B_ACU.keyDialogue * (doc.dialogueFieldLen / corpusIndex.avgDialogueLen);
      const chronicleNorm =
        1 - BM25F_FIELD_B_ACU.chronicleText + BM25F_FIELD_B_ACU.chronicleText * (doc.chronicleFieldLen / corpusIndex.avgChronicleLen);

      for (let tIdx = 0; tIdx < activeBm25QueryTerms.length; tIdx += 1) {
        const qTerm = activeBm25QueryTerms[tIdx];
        const term = qTerm.term;
        const tfTags = doc.tagsFieldTf.get(term) || 0;
        const tfSum = doc.summaryFieldTf.get(term) || 0;
        const tfDlg = doc.dialogueFieldTf.get(term) || 0;
        const tfChr = doc.chronicleFieldTf.get(term) || 0;
        if (tfTags === 0 && tfSum === 0 && tfDlg === 0 && tfChr === 0) continue;

        let pseudoTf = 0;
        if (tfTags > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.tagsAndEntities * (tfTags / tagsNorm);
        if (tfSum > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.summary * (tfSum / summaryNorm);
        if (tfDlg > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.keyDialogue * (tfDlg / dialogueNorm);
        if (tfChr > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.chronicleText * (tfChr / chronicleNorm);

        rawBm25 += qTerm.wqIdf * ((pseudoTf * (BM25F_K1_ACU + 1)) / (pseudoTf + BM25F_K1_ACU));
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
      for (let cIdx = 0; cIdx < queryConceptItems.length; cIdx += 1) {
        const item = queryConceptItems[cIdx];
        const md = doc.conceptStrengths.get(item.conceptId);
        if (md === undefined) continue;
        matchedConceptIds.push(item.conceptId);
        if (item.wq > maxMatchedWq) maxMatchedWq = item.wq;
        dot += item.qVal * (md * item.dScale);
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
    if (active.graph && queryGraphItems.length > 0) {
      let rawGraph = 0;
      let maxMatchedWg = 0;
      for (let gIdx = 0; gIdx < queryGraphItems.length; gIdx += 1) {
        const item = queryGraphItems[gIdx];
        const md = doc.entityStrengths.get(item.targetId) ?? doc.conceptStrengths.get(item.targetId);
        if (md === undefined) continue;
        if (item.wg > maxMatchedWg) maxMatchedWg = item.wg;
        rawGraph += item.weightedFactor * md;

        if (item.edges && item.edges.length > 0) {
          for (let e = 0; e < item.edges.length; e += 1) {
            matchedGraphEdges.push(item.edges[e]);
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

    // IDF 门控稀有中文语素辅助分（仅非闲聊且需 >=2 稀有语素或与其他通道协同，杜绝单字噪声穿透闲聊）
    if (activeRareQueryChars.length > 0 && doc.rareCharWeights.size > 0) {
      let rareHits = 0;
      let rareRaw = 0;
      for (let rIdx = 0; rIdx < activeRareQueryChars.length; rIdx += 1) {
        const rc = activeRareQueryChars[rIdx];
        const fieldW = doc.rareCharWeights.get(rc.ch);
        if (fieldW !== undefined) {
          rareHits += 1;
          rareRaw += rc.idf * fieldW * 0.28;
        }
      }
      if (
        rareHits >= 2 ||
        (rareHits === 1 && (rawBm25 > 0 || entityScore > 0 || conceptScore > 0 || graphScore > 0))
      ) {
        rawBm25 += Math.min(2.6, rareRaw);
      }
    }
    if (rawBm25 > 0) {
      bm25Score = clamp01_ACU(rawBm25 / (rawBm25 + effectiveBm25Tau));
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
    // 自适应分母加权融合 + 温和强单通道保底 + 多路共振 + 先验调节最终分
    // -----------------------------------------------------------------------
    const weightedCoreRelevance =
      activeWeightSum > 0
        ? clamp01_ACU(
            ((active.entity ? cfg.weights.entity * entityScore : 0) +
              (active.bm25 ? cfg.weights.bm25 * bm25Score : 0) +
              (active.concept ? cfg.weights.concept * conceptScore : 0) +
              (active.graph ? cfg.weights.graph * graphScore : 0)) /
              activeWeightSum,
          )
        : 0;
    const maxChannelScore = Math.max(entityScore, bm25Score, conceptScore, graphScore);
    const singleChannelFloor =
      !query.isLowInformationChitchat && maxChannelScore >= 0.32 ? maxChannelScore * 0.34 : 0;
    const coreRelevance = clamp01_ACU(Math.max(weightedCoreRelevance, singleChannelFloor));

    let resonantChannelCount = 0;
    if (entityScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (bm25Score >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (conceptScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (graphScore >= cfg.resonanceThreshold) resonantChannelCount += 1;

    const resonanceMultiplier = resonantChannelCount >= 2 ? cfg.resonanceMultiplier : 1.0;
    const boostedRelevance = clamp01_ACU(coreRelevance * resonanceMultiplier);
    const rawFinalScore = clamp01_ACU(
      boostedRelevance * (0.88 + 0.12 * priorScore) + 0.02 * priorScore,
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
      activeChannels: activeSnapshot,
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

  // 3. 剩余候选经 Stage 1 噪声门控过滤，非闲聊且存在高置信种子时触发 Stage 2 叙事弧线 PRF 与柔和补位
  const remainingSlots = Math.max(0, cfg.resultCount - recentFixedList.length);
  const stage1Eligible: HybridAlgoRecallCandidateScore_ACU[] = [];
  const stage1EligibleSet = new Set<string>();
  const nonFixedCandidates: HybridAlgoRecallCandidateScore_ACU[] = [];

  for (const candidate of scoredCandidates) {
    if (recentFixedSet.has(candidate.rowId)) continue;
    nonFixedCandidates.push(candidate);
    if (
      candidate.coreRelevance >= cfg.minRelevance &&
      candidate.rawFinalScore >= cfg.minFinalScore
    ) {
      stage1Eligible.push(candidate);
      stage1EligibleSet.add(candidate.rowId);
    } else {
      candidate.selectionReason = 'filtered_out';
    }
  }

  const primaryEligible: HybridAlgoRecallCandidateScore_ACU[] = [...stage1Eligible];
  const softBackfillPool: HybridAlgoRecallCandidateScore_ACU[] = [];

  // 严守闲聊闸门：低信息闲聊或 Stage 1 无任何候选通过严格门控时，绝不触发 Stage 2 或柔和补位
  if (!query.isLowInformationChitchat && stage1Eligible.length > 0 && remainingSlots > 0) {
    const sortedStage1 = [...stage1Eligible].sort(
      (a, b) =>
        b.rawFinalScore - a.rawFinalScore ||
        b.boostedRelevance - a.boostedRelevance ||
        b.rowOrder - a.rowOrder,
    );
    const top1Boosted = Math.max(0.01, sortedStage1[0].boostedRelevance);
    // 种子置信门控 λ_conf ∈ [0.25, 1.0]：低置信首位自动收敛抑制 PRF 漂移，高置信首位充分激活叙事弧线扩展
    const seedConfidence = clamp01_ACU((top1Boosted - cfg.minRelevance) / 0.25);
    const seedConfidenceGate = 0.25 + 0.75 * seedConfidence;
    const seedFloor = Math.max(cfg.minRelevance, top1Boosted * STAGE2_SEED_RATIO_FLOOR_ACU);

    const seedCandidates: HybridAlgoRecallCandidateScore_ACU[] = [];
    for (let i = 0; i < sortedStage1.length && seedCandidates.length < STAGE2_MAX_SEEDS_ACU; i += 1) {
      const cand = sortedStage1[i];
      if (i === 0 || cand.boostedRelevance >= seedFloor) {
        seedCandidates.push(cand);
      }
    }

    const rawSeedWeights = seedCandidates.map(
      (cand, idx) => (cand.boostedRelevance / top1Boosted) * (1 / (1 + 0.35 * idx)),
    );
    const seedWeightSum = rawSeedWeights.reduce((sum, w) => sum + w, 0) || 1;
    const seedInfos: Array<{ rowOrder: number; weight: number; doc: PrecomputedRowIndex_ACU }> = [];

    const arcEntRaw = new Map<string, number>();
    const arcConRaw = new Map<string, number>();
    const arcTermRaw = new Map<string, number>();

    for (let s = 0; s < seedCandidates.length; s += 1) {
      const seedDoc = docIndexByRowId.get(seedCandidates[s].rowId);
      if (!seedDoc) continue;
      const ws = rawSeedWeights[s] / seedWeightSum;
      seedInfos.push({ rowOrder: seedDoc.row.rowOrder, weight: ws, doc: seedDoc });

      for (let e = 0; e < seedDoc.nonHubEntities.length; e += 1) {
        const entId = seedDoc.nonHubEntities[e];
        const ent = pool.entitiesById.get(entId);
        const strength = seedDoc.entityStrengths.get(entId) ?? 0.85;
        const idf = ent?.idf ?? 1.0;
        // IDF² 区分度加权：凸显事件专属核心实体，抑制高频常规角色泛化
        const w = ws * strength * idf * idf * (ent?.confidence ?? 0.65);
        arcEntRaw.set(entId, (arcEntRaw.get(entId) || 0) + w);
      }
      for (let c = 0; c < seedDoc.nonHubConcepts.length; c += 1) {
        const conId = seedDoc.nonHubConcepts[c];
        const con = pool.conceptsById.get(conId);
        const strength = seedDoc.conceptStrengths.get(conId) ?? 0.85;
        const idf = con?.idf ?? 1.0;
        const w = ws * strength * idf * (con?.confidence ?? 0.65);
        arcConRaw.set(conId, (arcConRaw.get(conId) || 0) + w);
      }
      for (let t = 0; t < seedDoc.topArcTerms.length; t += 1) {
        const item = seedDoc.topArcTerms[t];
        arcTermRaw.set(item.term, (arcTermRaw.get(item.term) || 0) + ws * item.weight);
      }
    }

    // 图正则化 PRF（PPR 1-step）：将 Top-4 弧线核心实体的高 PMI 1-hop 实体邻居温和并入弧线剖面
    const seedCoreEntities = Array.from(arcEntRaw.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 4);
    for (let i = 0; i < seedCoreEntities.length; i += 1) {
      const [srcEntId, srcWeight] = seedCoreEntities[i];
      const edges = pool.cooccurrenceEdges.get(srcEntId);
      if (!edges || edges.length === 0) continue;
      for (let e = 0; e < edges.length; e += 1) {
        const edge = edges[e];
        if (edge.targetKind !== 'entity') continue;
        if (arcEntRaw.has(edge.targetId)) continue;
        const targetEnt = pool.entitiesById.get(edge.targetId);
        if (!targetEnt || targetEnt.df > Math.max(2, Math.floor(corpusIndex.docCount * 0.55))) {
          continue;
        }
        const propagatedW = srcWeight * edge.weight * 0.35;
        if (propagatedW > 0) {
          arcEntRaw.set(edge.targetId, (arcEntRaw.get(edge.targetId) || 0) + propagatedW);
        }
      }
    }

    const arcEntEntries = Array.from(arcEntRaw.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, STAGE2_MAX_ARC_ENTITIES_ACU);
    const arcConEntries = Array.from(arcConRaw.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, STAGE2_MAX_ARC_CONCEPTS_ACU);
    const arcTermEntries = Array.from(arcTermRaw.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, STAGE2_MAX_ARC_TERMS_ACU);

    let arcEntDenom = 1.0;
    for (let i = 0; i < arcEntEntries.length; i += 1) arcEntDenom += arcEntEntries[i][1];
    let arcConDenom = 1.0;
    for (let i = 0; i < arcConEntries.length; i += 1) arcConDenom += arcConEntries[i][1];

    const hasTemporalCohesion = (
      doc: PrecomputedRowIndex_ACU,
      seedDoc: PrecomputedRowIndex_ACU,
    ): boolean => {
      for (let e = 0; e < seedDoc.nonHubEntities.length; e += 1) {
        if (doc.entityStrengths.has(seedDoc.nonHubEntities[e])) return true;
      }
      for (let c = 0; c < seedDoc.nonHubConcepts.length; c += 1) {
        if (doc.conceptStrengths.has(seedDoc.nonHubConcepts[c])) return true;
      }
      for (let t = 0; t < seedDoc.topArcTerms.length; t += 1) {
        const term = seedDoc.topArcTerms[t].term;
        if (doc.topArcTermSet.has(term) || doc.summaryFieldTf.has(term) || doc.tagsFieldTf.has(term)) {
          return true;
        }
      }
      return false;
    };

    for (let i = 0; i < nonFixedCandidates.length; i += 1) {
      const candidate = nonFixedCandidates[i];
      const doc = docIndexByRowId.get(candidate.rowId);
      if (!doc) continue;

      let arcEntNum = 0;
      for (let e = 0; e < arcEntEntries.length; e += 1) {
        const md = doc.entityStrengths.get(arcEntEntries[e][0]);
        if (md !== undefined) arcEntNum += arcEntEntries[e][1] * md;
      }
      // 饱和归一化：单条纪要仅含 2~4 个实体，避免被 5 种子 14 实体总和分母过度压低
      const arcEntTau = Math.min(6.5, Math.max(2.0, arcEntDenom * 0.24));
      const arcEntScore = arcEntNum > 0 ? clamp01_ACU(arcEntNum / (arcEntNum + arcEntTau)) : 0;

      let arcConNum = 0;
      for (let c = 0; c < arcConEntries.length; c += 1) {
        const md = doc.conceptStrengths.get(arcConEntries[c][0]);
        if (md !== undefined) arcConNum += arcConEntries[c][1] * md;
      }
      const arcConTau = Math.min(1.8, Math.max(0.9, arcConDenom * 0.28));
      const arcConScore = arcConNum > 0 ? clamp01_ACU(arcConNum / (arcConNum + arcConTau)) : 0;

      let arcLexRaw = 0;
      for (let t = 0; t < arcTermEntries.length; t += 1) {
        const term = arcTermEntries[t][0];
        let presence = 0;
        if (doc.tagsFieldTf.has(term)) presence += 1.0;
        if (doc.summaryFieldTf.has(term)) presence += 0.95;
        if (doc.dialogueFieldTf.has(term)) presence += 0.5;
        if (doc.chronicleFieldTf.has(term)) presence += 0.35;
        if (presence > 0) {
          arcLexRaw += arcTermEntries[t][1] * Math.min(1.25, presence);
        }
      }
      const arcLexScore = arcLexRaw > 0 ? clamp01_ACU(arcLexRaw / (arcLexRaw + 2.4)) : 0;

      let arcTempRaw = 0;
      for (let s = 0; s < seedInfos.length; s += 1) {
        const seedInfo = seedInfos[s];
        const dist = Math.abs(doc.row.rowOrder - seedInfo.rowOrder);
        if (dist === 0) {
          // 种子自身保留完整中心性，避免被其邻接行反超导致首位排名倒挂
          arcTempRaw += seedInfo.weight * 1.0;
        } else if (dist <= STAGE2_TEMPORAL_WINDOW_ACU) {
          if (hasTemporalCohesion(doc, seedInfo.doc)) {
            const proximity =
              dist === 1 ? 0.8 : dist === 2 ? 0.6 : dist === 3 ? 0.44 : dist === 4 ? 0.3 : 0.2;
            arcTempRaw += seedInfo.weight * proximity;
          }
        }
      }
      const arcTempScore = arcTempRaw > 0 ? clamp01_ACU(arcTempRaw * 1.15) : 0;

      const arcScore = clamp01_ACU(
        0.46 * arcEntScore + 0.14 * arcConScore + 0.16 * arcLexScore + 0.24 * arcTempScore,
      );

      // 分数自适应 RM3 凸组合插值：
      // - Stage 1 高置信直接命中保持低 λ（保护 Top-1~Top-5 精准度与 MRR）；
      // - Stage 1 中尾段候选提高 λ（抑制离题纯 BM25 尾噪，充分提拔同事件线/因果链记忆进入 Top-20）。
      const s1 = candidate.rawFinalScore;
      const lambdaArc = (0.16 + 0.34 * (1 - s1)) * seedConfidenceGate;
      const fusedRawFinal = clamp01_ACU((1 - lambdaArc) * s1 + lambdaArc * arcScore);
      candidate.rawFinalScore = round4_ACU(fusedRawFinal);
      candidate.finalScore = candidate.rawFinalScore;

      if (!stage1EligibleSet.has(candidate.rowId)) {
        if (seedConfidence >= 0.2 && arcScore >= 0.16 && candidate.rawFinalScore >= cfg.minFinalScore) {
          primaryEligible.push(candidate);
        } else {
          const hasSubstantiveLink =
            candidate.matchedEntityIds.length > 0 ||
            candidate.matchedConceptIds.length > 0 ||
            candidate.matchedGraphEdges.length > 0 ||
            candidate.bm25Score >= 0.04 ||
            arcScore >= 0.07;
          if (
            hasSubstantiveLink &&
            (candidate.coreRelevance >= 0.03 || arcScore >= 0.07) &&
            candidate.rawFinalScore >= cfg.minFinalScore
          ) {
            softBackfillPool.push(candidate);
          }
        }
      }
    }
  }

  const rankedSelected: HybridAlgoRecallCandidateScore_ACU[] = [];
  const mmrThresh = cfg.mmrJaccardThreshold;
  const applyMmrFromPicked = (
    pickedBigrams: Set<string> | undefined,
    poolItems: Array<{ cand: HybridAlgoRecallCandidateScore_ACU; bigrams: Set<string> | undefined }>,
  ) => {
    if (!pickedBigrams || pickedBigrams.size === 0 || cfg.mmrPenalty >= 1.0) return;
    const pSize = pickedBigrams.size;
    for (let i = 0; i < poolItems.length; i += 1) {
      const otherBigrams = poolItems[i].bigrams;
      if (!otherBigrams || otherBigrams.size === 0) continue;
      const oSize = otherBigrams.size;
      // 精确数学上界剪枝：Jaccard <= min(|A|,|B|) / max(|A|,|B|)
      if (pSize <= oSize ? pSize < oSize * mmrThresh : oSize < pSize * mmrThresh) {
        continue;
      }
      const jaccard = computeJaccardSimilarity_ACU(pickedBigrams, otherBigrams);
      if (jaccard >= mmrThresh) {
        const other = poolItems[i].cand;
        other.mmrFactor = round4_ACU(other.mmrFactor * cfg.mmrPenalty);
        other.finalScore = round4_ACU(other.rawFinalScore * other.mmrFactor);
      }
    }
  };

  const runMmrSelectionPass = (poolList: HybridAlgoRecallCandidateScore_ACU[]) => {
    const remaining = poolList.map((cand) => ({
      cand,
      bigrams: docIndexByRowId.get(cand.rowId)?.summaryBigrams,
    }));

    // 先把已选条对当前池的 MMR 软惩罚同步施加（用于柔和补位二阶段）
    if (rankedSelected.length > 0 && cfg.mmrPenalty < 1.0) {
      for (let s = 0; s < rankedSelected.length; s += 1) {
        applyMmrFromPicked(docIndexByRowId.get(rankedSelected[s].rowId)?.summaryBigrams, remaining);
      }
    }

    while (rankedSelected.length < remainingSlots && remaining.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < remaining.length; i += 1) {
        const curr = remaining[i].cand;
        const best = remaining[bestIdx].cand;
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

      const pickedItem = remaining.splice(bestIdx, 1)[0];
      const picked = pickedItem.cand;
      picked.selected = true;
      picked.selectionReason = 'ranked';
      rankedSelected.push(picked);

      applyMmrFromPicked(pickedItem.bigrams, remaining);
    }

    for (let i = 0; i < remaining.length; i += 1) {
      remaining[i].cand.selectionReason = 'cutoff';
    }
  };

  runMmrSelectionPass(primaryEligible);
  if (rankedSelected.length < remainingSlots && softBackfillPool.length > 0) {
    runMmrSelectionPass(softBackfillPool);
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
