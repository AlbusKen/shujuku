import {
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
  HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_SKIP_LATEST_DEFAULT_ACU,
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
  ConfidencePoolConcept_ACU,
  ConfidencePoolSnapshot_ACU,
  ExtractedChronicleRow_ACU,
  HybridAlgoQuery_ACU,
  HybridAlgoRecallCandidateScore_ACU,
  HybridAlgoRecallConfig_ACU,
  HybridAlgoRecallResult_ACU,
  RunHybridAlgoRecallInput_ACU,
} from './types';

const DEFAULT_WEIGHTS_ACU = {
  entity: 0.36,
  bm25: 0.42,
  concept: 0.12,
  graph: 0.1,
} as const;

const BM25F_K1_ACU = 1.5;
const BM25F_FIELD_WEIGHTS_ACU = {
  tagsAndEntities: 3.0,
  summary: 2.2,
  keyDialogue: 1.6,
  chronicleText: 1.0,
} as const;

const BM25F_FIELD_B_ACU = {
  tagsAndEntities: 0.4,
  summary: 0.4,
  keyDialogue: 0.4,
  chronicleText: 0.4,
} as const;

const FOCAL_ENTITY_BOOST_ACU = 1.07;
const LEGACY_FOCAL_ENTITY_BOOST_ACU = 1.06;
/** 概念余弦低维平滑项：防止单个高覆盖基础槽自消 IDF 打出虚高余弦 */
const CONCEPT_COSINE_PRIOR_SQ_ACU = 0.05;
/** D4：纯高频人名/地名重合（无事件内容命中且无低频专名）的弱关联分数上限 */
const WEAK_ENTITY_ONLY_CEILING_ACU = 0.28;
const D4_EVENT_BM25_FLOOR_ACU = 0.08;
const D4_EVENT_CONCEPT_FLOOR_ACU = 0.12;
const D4_RARE_ENTITY_DF_RATIO_ACU = 0.25;

const DEFAULT_BM25_SATURATION_TAU_ACU = 5.0;
const DEFAULT_ENTITY_ALPHA_ACU = 0.5;
const DEFAULT_GRAPH_SATURATION_TAU_ACU = 0.65;
const DEFAULT_RESONANCE_THRESHOLD_ACU = 0.25;
const DEFAULT_RESONANCE_MULTIPLIER_ACU = 1.1;
const DEFAULT_MMR_JACCARD_THRESHOLD_ACU = 0.55;
const RARE_MORPHEME_MAX_DF_RATIO_ACU = 0.14;

const SALIENCE_PRIOR_WEIGHTS_ACU: Record<ChronicleSalienceLevel_ACU, number> = {
  milestone: 1.0,
  high: 0.72,
  normal: 0.35,
  low: 0.1,
};

interface PrecomputedRowIndex_ACU {
  docIndex: number;
  row: ExtractedChronicleRow_ACU;
  meta: ChronicleRecallMeta_ACU;
  entityStrengths: Map<string, number>;
  conceptStrengths: Map<string, number>;
  /** 核心概念向量（基础主题槽 + 复现 df>=2 动态概念）的平方 L2 范数；一次性 df<=1 细概念不拉爆分母 */
  coreConceptNormSq: number;
  tagsFieldTf: Map<string, number>;
  tagsFieldLen: number;
  summaryFieldTf: Map<string, number>;
  summaryFieldLen: number;
  dialogueFieldTf: Map<string, number>;
  dialogueFieldLen: number;
  chronicleFieldTf: Map<string, number>;
  chronicleFieldLen: number;
  summaryBigrams: Set<string>;
  rareCharWeights: Map<string, number>;
  /** D6：未闭合伏笔预提取的实体 ID 与词条（热查询 O(1) 判定是否与当前查询相关） */
  hookEntityIds: string[];
  hookTerms: string[];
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
  bm25Df: Map<string, number>;
  rareCharIdf: Map<string, number>;
  rows: PrecomputedRowIndex_ACU[];
  docByRowId: Map<string, PrecomputedRowIndex_ACU>;
}

const scorerCorpusLruCache_ACU = new Map<string, PrecomputedCorpusIndex_ACU>();

/** 清空打分器语料倒排指纹缓存（供测试使用）。 */
export function clearScorerCorpusCache_ACU(): void {
  scorerCorpusLruCache_ACU.clear();
}

function computeEffectiveConceptScale_ACU(
  conceptObj: ConfidencePoolConcept_ACU | undefined,
): number {
  const conf = conceptObj?.confidence ?? 0.65;
  const idf = conceptObj?.idf ?? 1.0;
  // D7：超线性 IDF 缩放，压低覆盖面过大的基础槽，突出稀有主题与动态概念
  const scaledIdf = Math.min(2.6, Math.pow(Math.max(0.05, idf), 1.25));
  return conf * scaledIdf;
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

    const explicitEntSet = new Set(meta.explicitEntities);
    const entityRoles = meta.entityRoles || {};
    const hasExplicitRoleTags = Object.keys(entityRoles).length > 0;
    const summaryEntityIds = new Set<string>();
    if (!hasExplicitRoleTags && meta.hasRecallTag && row.summary) {
      const sumMatches = matchPoolEntities_ACU(row.summary, pool);
      for (let sm = 0; sm < sumMatches.length; sm += 1) {
        summaryEntityIds.add(sumMatches[sm].entityId);
      }
    }
    const explicitRankByEnt = new Map<string, number>();
    for (let eIdx = 0; eIdx < meta.explicitEntities.length; eIdx += 1) {
      explicitRankByEnt.set(meta.explicitEntities[eIdx], eIdx);
    }

    const bodyEntityWeight = meta.hasRecallTag ? 0.85 : 1.0;
    const entityStrengths = new Map<string, number>();
    for (let j = 0; j < meta.entities.length; j += 1) {
      const entityId = meta.entities[j];
      const explicitRole = entityRoles[entityId];
      if (explicitRole === 'focal') {
        entityStrengths.set(entityId, FOCAL_ENTITY_BOOST_ACU);
      } else if (explicitRole === 'secondary') {
        entityStrengths.set(entityId, 1.0);
      } else if (explicitEntSet.has(entityId)) {
        if (!hasExplicitRoleTags && meta.hasRecallTag) {
          const rank = explicitRankByEnt.get(entityId) ?? 99;
          const isLegacyFocal = summaryEntityIds.has(entityId) || rank < 2;
          entityStrengths.set(entityId, isLegacyFocal ? LEGACY_FOCAL_ENTITY_BOOST_ACU : 1.0);
        } else {
          entityStrengths.set(entityId, 1.0);
        }
      } else {
        entityStrengths.set(entityId, bodyEntityWeight);
      }
    }

    // 概念向量及预计算核心平方 L2 范数：
    // 仅基础主题槽（isBaseSlot）与跨行复现概念（df >= 2）计入 coreConceptNormSq；
    // 一次性 df <= 1 细概念仅在查询显式命中时计入分子与有效分母。
    const explicitConSet = new Set(meta.explicitConcepts);
    const bodyConceptWeight = meta.hasRecallTag ? 0.85 : 1.0;
    const conceptStrengths = new Map<string, number>();
    let coreNormSq = 0;
    for (let j = 0; j < meta.concepts.length; j += 1) {
      const conceptId = meta.concepts[j];
      const strength = explicitConSet.has(conceptId) ? 1.0 : bodyConceptWeight;
      conceptStrengths.set(conceptId, strength);
      const conceptObj = pool.conceptsById.get(conceptId);
      const isCoreConcept = !conceptObj || conceptObj.isBaseSlot || conceptObj.df >= 2;
      if (isCoreConcept) {
        const weight = strength * computeEffectiveConceptScale_ACU(conceptObj);
        coreNormSq += weight * weight;
      }
    }

    // 4 个 BM25F 字段分词：tags/hooks (3.0) > summary (2.2) > keyDialogue (1.6) > chronicleText (1.0)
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

    const seenCoreTerms = new Set<string>();
    for (const t of tagsFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of summaryFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of dialogueFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of chronicleFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of seenCoreTerms) {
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

    // D6：预提取未闭合伏笔涉及的实体与关键词，供查询时 O(1) 判定伏笔相关性
    let hookEntityIds: string[] = [];
    let hookTerms: string[] = [];
    if (meta.openHooks.length > 0) {
      const hookText = meta.openHooks.join(' ');
      hookEntityIds = Array.from(
        new Set(matchPoolEntities_ACU(hookText, pool).map((m) => m.entityId)),
      );
      hookTerms = Array.from(new Set(tokenizeTextForBm25_ACU(hookText, pool)));
    }

    const mmrSource = row.summary || row.chronicleText.slice(0, 80);
    indexedRows.push({
      docIndex: i,
      row,
      meta,
      entityStrengths,
      conceptStrengths,
      coreConceptNormSq: coreNormSq,
      tagsFieldTf,
      tagsFieldLen: tagsTokens.length,
      summaryFieldTf,
      summaryFieldLen: summaryTokens.length,
      dialogueFieldTf,
      dialogueFieldLen: dialogueTokens.length,
      chronicleFieldTf,
      chronicleFieldLen: chronicleTokens.length,
      summaryBigrams: extractBigramSet_ACU(mmrSource),
      rareCharWeights: new Map<string, number>(),
      hookEntityIds,
      hookTerms,
    });
  }

  // 语料统计短语加权（轻量正向 PMI 短语增强，缓存构建期一次完成）
  const bm25Idf = new Map<string, number>();
  const bm25Df = new Map<string, number>();
  const n = Math.max(1, docCount);
  const maxPmiPhraseDf = Math.max(2, Math.floor(docCount * 0.4));
  for (const [term, df] of termDf) {
    bm25Df.set(term, df);
    let idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
    if (docCount >= 8 && df >= 2 && df <= maxPmiPhraseDf && !term.startsWith('ent:')) {
      const len = term.length;
      if (len === 2 && term.charCodeAt(0) >= 0x4e00 && term.charCodeAt(1) >= 0x4e00) {
        const df0 = charDf.get(term[0]) || 0;
        const df1 = charDf.get(term[1]) || 0;
        if (df0 > 0 && df1 > 0) {
          const pmi = Math.log((df * n) / (df0 * df1));
          if (pmi >= 1.15) {
            idf *= 1 + Math.min(0.18, 0.07 * (pmi - 0.9));
          }
        }
      } else if (
        len === 3 &&
        term.charCodeAt(0) >= 0x4e00 &&
        term.charCodeAt(1) >= 0x4e00 &&
        term.charCodeAt(2) >= 0x4e00
      ) {
        const df0 = charDf.get(term[0]) || 0;
        const df1 = charDf.get(term[1]) || 0;
        const df2 = charDf.get(term[2]) || 0;
        if (df0 > 0 && df1 > 0 && df2 > 0) {
          const pmi3 = 0.5 * Math.log((df * n * n) / (df0 * df1 * df2));
          if (pmi3 >= 1.25) {
            idf *= 1 + Math.min(0.2, 0.07 * (pmi3 - 0.95));
          }
        }
      }
    }
    bm25Idf.set(term, idf);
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
    bm25Df,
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
    Math.floor(
      Number(partial?.resultCount ?? HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU) ||
        HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
    ),
  );
  const recentFixedCount = Math.max(
    0,
    Math.floor(Number(partial?.recentFixedCount ?? HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU)),
  );
  const rawSkipLatest = partial?.recentSkipLatestCount;
  const recentSkipLatestCount =
    rawSkipLatest === undefined || !Number.isFinite(Number(rawSkipLatest))
      ? HYBRID_ALGO_RECENT_SKIP_LATEST_DEFAULT_ACU
      : Math.max(0, Math.floor(Number(rawSkipLatest)));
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
    recentSkipLatestCount,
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
  hasRelevantOpenHook: boolean,
): number {
  const deltaRows = Math.max(0, maxRowOrder - rowOrder);
  const recency = 1 / (1 + deltaRows / recencyHalfLifeRows);
  let salience = SALIENCE_PRIOR_WEIGHTS_ACU[meta.salience] ?? 0.35;
  // D6：未闭合伏笔仅在其涉及的人物、物品或线索词出现在当前查询时加分
  if (hasRelevantOpenHook) {
    salience = Math.min(1.0, salience + 0.15);
  }
  return clamp01_ACU(0.12 * recency + 0.88 * salience);
}

/**
 * 4 路内容打分（实体 / BM25F / 主题概念 / 1-hop 共现图）+ 叙事先验调节 + 单池 MMR 重排。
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
  const corpusDocCount = Math.max(1, corpusIndex.docCount);

  // 预计算查询侧归一化项与扁平化数组
  let queryEntityDenom = 0;
  let maxQueryEntityWq = 0;
  const queryEntityItems: Array<{
    entityId: string;
    wq: number;
    idf: number;
    weightedIdf: number;
    isRare: boolean;
  }> = [];
  for (const [entityId, wq] of query.entityWeights) {
    if (wq > maxQueryEntityWq) maxQueryEntityWq = wq;
    const ent = pool.entitiesById.get(entityId);
    const idf = ent?.idf ?? 1.0;
    const weightedIdf = wq * (ent?.confidence ?? 0.55) * idf;
    const isRare = Boolean(
      ent && corpusDocCount >= 8 && ent.df / corpusDocCount <= D4_RARE_ENTITY_DF_RATIO_ACU,
    );
    queryEntityDenom += weightedIdf;
    queryEntityItems.push({ entityId, wq, idf, weightedIdf, isRare });
  }

  let queryConceptNormSq = 0;
  let maxQueryConceptWq = 0;
  const queryConceptItems: Array<{
    conceptId: string;
    wq: number;
    qVal: number;
    dScale: number;
    isSingleton: boolean;
    isBaseSlot: boolean;
    dfRatio: number;
  }> = [];
  for (const [conceptId, wq] of query.conceptWeights) {
    const con = pool.conceptsById.get(conceptId);
    const dScale = computeEffectiveConceptScale_ACU(con);
    const qVal = wq * dScale;
    const isSingleton = Boolean(con && !con.isBaseSlot && con.df <= 1);
    const isBaseSlot = Boolean(con?.isBaseSlot);
    const dfRatio = con ? con.df / corpusDocCount : 0;
    if (wq > maxQueryConceptWq) maxQueryConceptWq = wq;
    queryConceptNormSq += qVal * qVal;
    queryConceptItems.push({ conceptId, wq, qVal, dScale, isSingleton, isBaseSlot, dfRatio });
  }
  const queryConceptNorm = Math.sqrt(queryConceptNormSq);
  const scaledQueryConceptPriorSq =
    CONCEPT_COSINE_PRIOR_SQ_ACU * Math.max(0.0025, maxQueryConceptWq * maxQueryConceptWq);
  const regularizedQueryConceptNorm = Math.sqrt(queryConceptNormSq + scaledQueryConceptPriorSq);

  let graphQueryMass = 0;
  let expectedBgGraph = 0;
  let maxQueryGraphWg = 0;
  const queryGraphItems: Array<{
    targetId: string;
    wg: number;
    weightedFactor: number;
    edges: Array<{ sourceId: string; targetId: string; weight: number }> | undefined;
  }> = [];
  for (const [targetId, wg] of query.graphTargetWeights) {
    if (wg > maxQueryGraphWg) maxQueryGraphWg = wg;
    const entTarget = pool.entitiesById.get(targetId);
    const conTarget = entTarget ? undefined : pool.conceptsById.get(targetId);
    const targetIdf = entTarget?.idf ?? conTarget?.idf ?? 1.0;
    const targetDf = entTarget?.df ?? conTarget?.df ?? 1;
    const idfFactor = Math.min(1.5, Math.max(0.55, targetIdf / 2.2));
    const weightedFactor = wg * idfFactor;
    graphQueryMass += weightedFactor;
    expectedBgGraph += weightedFactor * (targetDf / corpusDocCount);
    const rawEdges = query.graphEdgesByTarget.get(targetId);
    queryGraphItems.push({
      targetId,
      wg,
      weightedFactor,
      edges: rawEdges
        ? rawEdges.map((e) => ({ sourceId: e.sourceId, targetId: e.targetId, weight: e.weight }))
        : undefined,
    });
  }
  const effectiveGraphTau =
    queryGraphItems.length <= 0
      ? cfg.graphSaturationTau
      : Math.max(
          cfg.graphSaturationTau,
          cfg.graphSaturationTau * (0.62 + 0.22 * Math.sqrt(graphQueryMass)) + 1.6 * expectedBgGraph,
        );

  const active = query.activeChannels;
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

  let bm25QueryMass = 0;
  let maxQueryBm25Wq = 0;
  if (active.bm25) {
    for (const [term, wq] of query.bm25TermWeights) {
      if (skipEntityTokensInBm25 && term.startsWith('ent:')) continue;
      if (wq > maxQueryBm25Wq) maxQueryBm25Wq = wq;
      bm25QueryMass += wq * wq;
    }
  }

  const useChannelStrengthCaps = !query.isLowInformationChitchat;
  const channelStrengthCaps = {
    entity: active.entity ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryEntityWq) : 1) : 0,
    bm25: active.bm25 ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryBm25Wq) : 1) : 0,
    concept: active.concept ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryConceptWq) : 1) : 0,
    graph: active.graph ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryGraphWg * 1.6) : 1) : 0,
  };
  const weightedChannelWeights = {
    entity: active.entity ? cfg.weights.entity * channelStrengthCaps.entity : 0,
    bm25: active.bm25 ? cfg.weights.bm25 * channelStrengthCaps.bm25 : 0,
    concept: active.concept ? cfg.weights.concept * channelStrengthCaps.concept : 0,
    graph: active.graph ? cfg.weights.graph * channelStrengthCaps.graph : 0,
  };
  const activeWeightSum =
    weightedChannelWeights.entity +
    weightedChannelWeights.bm25 +
    weightedChannelWeights.concept +
    weightedChannelWeights.graph;

  const hasDirectCurrentSignal =
    maxQueryEntityWq >= 0.8 || maxQueryConceptWq >= 0.8 || query.hasCoreferenceCue;
  const isLongBm25Query = bm25QueryMass > 15;
  const maxCorpusIdf = Math.log(1 + (corpusDocCount - 0.5) / 1.5);
  let activeIdfMass = 0;
  let expectedBgBm25 = 0;
  const activeBm25QueryTerms: Array<{
    term: string;
    wqIdf: number;
    isDirect: boolean;
    isShortCjkBigram: boolean;
  }> = [];
  if (active.bm25) {
    for (const [term, wq] of query.bm25TermWeights) {
      if (skipEntityTokensInBm25 && term.startsWith('ent:')) continue;
      const idf = corpusIndex.bm25Idf.get(term);
      if (idf !== undefined && idf > 0) {
        const df = corpusIndex.bm25Df.get(term) ?? 1;
        const dfRatio = df / corpusDocCount;
        let specificityFactor = 1.0;
        if (
          corpusIndex.docCount >= 8 &&
          hasDirectCurrentSignal &&
          wq >= 0.8 &&
          maxCorpusIdf > 0
        ) {
          const rarity = clamp01_ACU(idf / maxCorpusIdf);
          if (rarity > 0.55) {
            specificityFactor = 1 + 0.85 * Math.pow((rarity - 0.55) / 0.45, 1.35);
          }
          if (isLongBm25Query && dfRatio > 0.35) {
            specificityFactor *= Math.max(0.35, 1 - (dfRatio - 0.35) * 1.4);
          }
        }
        const wqIdf = wq * idf * specificityFactor;
        activeIdfMass += wqIdf;
        expectedBgBm25 += wqIdf * dfRatio * 1.55;
        const isDirect = wq >= 0.8;
        const isShortCjkBigram = term.length === 2 && !/[a-z0-9]/i.test(term);
        activeBm25QueryTerms.push({ term, wqIdf, isDirect, isShortCjkBigram });
      }
    }
  }
  const shortBm25Tau =
    cfg.bm25SaturationTau * Math.min(1.35, Math.max(0.45, 0.42 + 0.09 * bm25QueryMass));
  const longBm25Tau =
    cfg.bm25SaturationTau * 0.5 +
    2.15 * expectedBgBm25 +
    0.035 * Math.pow(Math.max(0, activeIdfMass - 25), 0.78);
  const effectiveBm25Tau =
    query.isLowInformationChitchat || bm25QueryMass <= 0
      ? cfg.bm25SaturationTau
      : Math.max(shortBm25Tau, longBm25Tau);

  // 仅从本轮主输入非实体片段提取语料级高 IDF 稀有汉字语素（低信息闲聊禁用）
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
  const plotShareByRowId = new Map<string, number>();
  const docIndexByRowId = corpusIndex.docByRowId;
  const activeSnapshot = { ...active };

  for (let i = 0; i < corpusIndex.rows.length; i += 1) {
    const doc = corpusIndex.rows[i];

    // -----------------------------------------------------------------------
    // 信号 1：规范实体匹配分 S_ent ∈ [0, 1]
    // -----------------------------------------------------------------------
    let entityScore = 0;
    let matchedStrengthSum = 0;
    let matchedIdfSum = 0;
    let matchedStrongEntityCount = 0;
    let matchedRareEntity = false;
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
        if (item.wq >= 0.45) matchedStrongEntityCount += 1;
        if (item.isRare) matchedRareEntity = true;
        num += item.weightedIdf * md;
        matchedStrengthSum += md;
        matchedIdfSum += item.idf;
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
    let matchedDirectBm25Count = 0;
    let matchedDirectStrongTerm = false;
    if (active.bm25 && activeBm25QueryTerms.length > 0) {
      const tagsNorm =
        1 -
        BM25F_FIELD_B_ACU.tagsAndEntities +
        BM25F_FIELD_B_ACU.tagsAndEntities * (doc.tagsFieldLen / corpusIndex.avgTagsLen);
      const summaryNorm =
        1 -
        BM25F_FIELD_B_ACU.summary +
        BM25F_FIELD_B_ACU.summary * (doc.summaryFieldLen / corpusIndex.avgSummaryLen);
      const dialogueNorm =
        1 -
        BM25F_FIELD_B_ACU.keyDialogue +
        BM25F_FIELD_B_ACU.keyDialogue * (doc.dialogueFieldLen / corpusIndex.avgDialogueLen);
      const chronicleNorm =
        1 -
        BM25F_FIELD_B_ACU.chronicleText +
        BM25F_FIELD_B_ACU.chronicleText * (doc.chronicleFieldLen / corpusIndex.avgChronicleLen);

      for (let tIdx = 0; tIdx < activeBm25QueryTerms.length; tIdx += 1) {
        const qTerm = activeBm25QueryTerms[tIdx];
        const term = qTerm.term;
        const tfTags = doc.tagsFieldTf.get(term) || 0;
        const tfSum = doc.summaryFieldTf.get(term) || 0;
        const tfDlg = doc.dialogueFieldTf.get(term) || 0;
        const tfChr = doc.chronicleFieldTf.get(term) || 0;
        if (tfTags === 0 && tfSum === 0 && tfDlg === 0 && tfChr === 0) continue;

        if (qTerm.isDirect) {
          matchedDirectBm25Count += 1;
          if (!qTerm.isShortCjkBigram) {
            matchedDirectStrongTerm = true;
          }
        }

        let pseudoTf = 0;
        if (tfTags > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.tagsAndEntities * (tfTags / tagsNorm);
        if (tfSum > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.summary * (tfSum / summaryNorm);
        if (tfDlg > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.keyDialogue * (tfDlg / dialogueNorm);
        if (tfChr > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.chronicleText * (tfChr / chronicleNorm);

        rawBm25 += qTerm.wqIdf * ((pseudoTf * (BM25F_K1_ACU + 1)) / (pseudoTf + BM25F_K1_ACU));
      }
    }

    // -----------------------------------------------------------------------
    // 信号 3：主题概念槽相似度分 S_concept ∈ [0, 1]（D7：IDF 压低高覆盖基础槽）
    // -----------------------------------------------------------------------
    let conceptScore = 0;
    const matchedConceptIds: string[] = [];
    if (active.concept && queryConceptNorm > 0 && doc.conceptStrengths.size > 0) {
      let dot = 0;
      let matchedSingletonNormSq = 0;
      let matchedAnyDynamic = false;
      let directTagConcept = false;
      let minMatchedDfRatio = 1;
      let maxMatchedWq = 0;
      for (let cIdx = 0; cIdx < queryConceptItems.length; cIdx += 1) {
        const item = queryConceptItems[cIdx];
        const md = doc.conceptStrengths.get(item.conceptId);
        if (md === undefined) continue;
        matchedConceptIds.push(item.conceptId);
        if (item.wq > maxMatchedWq) maxMatchedWq = item.wq;
        if (item.dfRatio < minMatchedDfRatio) minMatchedDfRatio = item.dfRatio;
        if (!item.isBaseSlot) {
          matchedAnyDynamic = true;
          if (item.wq >= 1 && doc.meta.hasRecallTag && doc.meta.explicitConcepts.includes(item.conceptId)) {
            directTagConcept = true;
          }
        }
        const dVal = md * item.dScale;
        dot += item.qVal * dVal;
        if (item.isSingleton) {
          matchedSingletonNormSq += dVal * dVal;
        }
      }
      if (dot > 0) {
        const effectiveDocNormSq = doc.coreConceptNormSq + matchedSingletonNormSq;
        let cosine =
          dot /
          (regularizedQueryConceptNorm * Math.sqrt(effectiveDocNormSq + CONCEPT_COSINE_PRIOR_SQ_ACU));
        // D7：仅命中基础主题槽（无动态标签概念）时按覆盖率施加递减上限，避免单槽余弦淹没 BM25
        if (!matchedAnyDynamic && corpusDocCount >= 6) {
          const themeCeiling = Math.max(0.15, Math.min(0.25, 0.33 - 0.65 * minMatchedDfRatio));
          if (cosine > themeCeiling) cosine = themeCeiling;
        }
        const attenuation = Math.min(1, maxMatchedWq);
        // 本轮直接命中显式动态标签，不让同一行的其他概念稀释这一精确匹配。
        if (directTagConcept) cosine = Math.max(cosine, 0.8);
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
        graphScore = clamp01_ACU(attenuation * (rawGraph / (rawGraph + effectiveGraphTau)));
      }
    }

    // IDF 门控稀有中文语素辅助分（仅非闲聊且需 >=2 稀有语素或与其他通道协同）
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
      if (!hasDirectCurrentSignal && !query.isLowInformationChitchat && !matchedDirectStrongTerm) {
        if (matchedDirectBm25Count === 1) {
          bm25Score = clamp01_ACU(bm25Score * 0.4);
        } else if (matchedDirectBm25Count === 0) {
          bm25Score = clamp01_ACU(bm25Score * 0.65);
        }
      }
    }

    // -----------------------------------------------------------------------
    // 信号 5：叙事先验调节分 S_prior ∈ [0, 1]（D6：未闭合伏笔仅在与查询相关时加分）
    // -----------------------------------------------------------------------
    let hasRelevantOpenHook = false;
    if (doc.hookEntityIds.length > 0) {
      for (let h = 0; h < doc.hookEntityIds.length; h += 1) {
        if (query.entityWeights.has(doc.hookEntityIds[h])) {
          hasRelevantOpenHook = true;
          break;
        }
      }
    }
    if (!hasRelevantOpenHook && doc.hookTerms.length > 0) {
      for (let h = 0; h < doc.hookTerms.length; h += 1) {
        const wq = query.bm25TermWeights.get(doc.hookTerms[h]);
        if (wq !== undefined && wq >= 0.45) {
          hasRelevantOpenHook = true;
          break;
        }
      }
    }
    const priorScore = computePriorScore_ACU(
      doc.row.rowOrder,
      corpusIndex.maxRowOrder,
      doc.meta,
      cfg.recencyHalfLifeRows,
      hasRelevantOpenHook,
    );

    // -----------------------------------------------------------------------
    // 自适应分母加权融合 + D4 单路多实体门控与弱关联封顶 + D5 去固定先验偏置
    // -----------------------------------------------------------------------
    const weightedCoreRelevance =
      activeWeightSum > 0
        ? clamp01_ACU(
            (weightedChannelWeights.entity * entityScore +
              weightedChannelWeights.bm25 * bm25Score +
              weightedChannelWeights.concept * conceptScore +
              weightedChannelWeights.graph * graphScore) /
              activeWeightSum,
          )
        : 0;
    const hasEventContent =
      bm25Score >= D4_EVENT_BM25_FLOOR_ACU || conceptScore >= D4_EVENT_CONCEPT_FLOOR_ACU;
    const isNameOnlyOverlap =
      (active.bm25 || active.concept) &&
      entityScore > 0 &&
      !hasEventContent &&
      !matchedRareEntity;
    const maxPrimaryChannel = Math.max(entityScore, bm25Score);
    const singleChannelFloor =
      !query.isLowInformationChitchat && !isNameOnlyOverlap && maxPrimaryChannel >= 0.32
        ? maxPrimaryChannel * 0.34
        : 0;
    const rawCoreRelevance = clamp01_ACU(Math.max(weightedCoreRelevance, singleChannelFloor));
    const coreRelevance = isNameOnlyOverlap
      ? Math.min(rawCoreRelevance, WEAK_ENTITY_ONLY_CEILING_ACU)
      : rawCoreRelevance;

    let resonantChannelCount = 0;
    if (entityScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (bm25Score >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (conceptScore >= cfg.resonanceThreshold) resonantChannelCount += 1;
    if (graphScore >= cfg.resonanceThreshold) resonantChannelCount += 1;

    const resonanceMultiplier = resonantChannelCount >= 2 ? cfg.resonanceMultiplier : 1.0;

    // D4：唯一一路多实体奖励，仅在同时命中事件内容（关键词或主题概念过线）时发放
    let coordinationBonus = 0;
    if (!query.isLowInformationChitchat && coreRelevance >= cfg.minRelevance * 0.85) {
      const m = matchedEntityIds.length;
      if (queryEntityItems.length >= 2 && m >= 2 && hasEventContent) {
        const avgStrength = matchedStrengthSum / m;
        const avgIdfFactor = Math.min(1.28, matchedIdfSum / (m * 1.8));
        const coverage = Math.min(1, m / Math.min(queryEntityItems.length, 4));
        const strongScale = matchedStrongEntityCount >= 2 ? 1.0 : 0.55;
        coordinationBonus = Math.min(
          0.15,
          (0.05 * (m - 1) + 0.04 * coverage) * (0.5 + 0.5 * avgStrength) * avgIdfFactor * strongScale,
        );
      } else if (m >= 1 && matchedConceptIds.length >= 1) {
        const avgStrength = matchedStrengthSum / m;
        coordinationBonus = Math.min(0.035, 0.03 * avgStrength * conceptScore);
      }
    }

    const rawBoostedRelevance = clamp01_ACU(coreRelevance * resonanceMultiplier + coordinationBonus);
    const boostedRelevance = isNameOnlyOverlap
      ? Math.min(rawBoostedRelevance, WEAK_ENTITY_ONLY_CEILING_ACU)
      : rawBoostedRelevance;
    // D5：移除无条件 +0.02*priorScore，零相关里程碑不再压过与查询共享人物/物品/地点/线索的补位行
    const rawFinalScore = clamp01_ACU(boostedRelevance * (0.88 + 0.12 * priorScore));

    // D5：共享程度分（用于补位排序：共享实体/物品/地点、相关伏笔线索、1-hop 图谱或词面重合）
    const plotShareScore =
      matchedEntityIds.length > 0 ||
      hasRelevantOpenHook ||
      matchedGraphEdges.length > 0 ||
      matchedConceptIds.length > 0 ||
      bm25Score > 0
        ? round4_ACU(
            matchedIdfSum +
              (hasRelevantOpenHook ? 1.5 : 0) +
              matchedGraphEdges.length * 0.5 +
              bm25Score +
              conceptScore,
          )
        : 0;
    plotShareByRowId.set(doc.row.rowId, plotShareScore);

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
  // 选条流程（D5：单池统一排序 + MMR 去重取前 resultCount）
  // =========================================================================
  if (rows.length <= cfg.resultCount) {
    for (const candidate of scoredCandidates) {
      candidate.selected = true;
      candidate.selectionReason = 'below_threshold_all';
    }
    const sortedRows = [...rows].sort((a, b) => a.rowOrder - b.rowOrder);
    const rankedOrder = [...scoredCandidates].sort(
      (a, b) =>
        b.finalScore - a.finalScore ||
        (plotShareByRowId.get(b.rowId) || 0) - (plotShareByRowId.get(a.rowId) || 0) ||
        b.coreRelevance - a.coreRelevance ||
        b.priorScore - a.priorScore ||
        b.rowOrder - a.rowOrder,
    );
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

  // 近期固定窗口（跳过最新 recentSkipLatestCount 条，固定其前 recentFixedCount 条）
  const recentWindowSize = Math.min(cfg.recentFixedCount, cfg.resultCount);
  const recentSkip = Math.max(0, cfg.recentSkipLatestCount);
  const byRowOrderDesc = [...scoredCandidates].sort((a, b) => b.rowOrder - a.rowOrder);
  const recentFixedSet = new Set<string>();
  const recentFixedList: HybridAlgoRecallCandidateScore_ACU[] = [];

  for (
    let i = recentSkip;
    i < byRowOrderDesc.length && recentFixedList.length < recentWindowSize;
    i += 1
  ) {
    const candidate = byRowOrderDesc[i];
    candidate.selected = true;
    candidate.selectionReason = 'recent_fixed';
    recentFixedSet.add(candidate.rowId);
    recentFixedList.push(candidate);
  }

  const remainingSlots = Math.max(0, cfg.resultCount - recentFixedList.length);
  const nonFixedCandidates: HybridAlgoRecallCandidateScore_ACU[] = [];
  // 只由高分非固定行的结构化实体标签播种，地点列不算标签。null 表示有多个种子。
  const seedByEntity = new Map<string, string | null>();
  for (const candidate of scoredCandidates) {
    if (!recentFixedSet.has(candidate.rowId)) {
      nonFixedCandidates.push(candidate);
      if (remainingSlots > 0 && candidate.rawFinalScore >= 0.35 && candidate.coreRelevance >= cfg.minRelevance) {
        const doc = docIndexByRowId.get(candidate.rowId);
        if (!doc?.meta.hasRecallTag) continue;
        for (const tag of doc.row.parsedRecallTags.entities) {
          const id = pool.aliasToEntityId.get(normalizeSurface_ACU(tag.canonical));
          if (!id || query.entityWeights.get(id) !== 1) continue;
          const df = pool.entitiesById.get(id)?.df ?? 0;
          if (df < 2 || df / corpusDocCount > 0.1) continue;
          if (seedByEntity.get(id) !== candidate.rowId) {
            seedByEntity.set(id, seedByEntity.has(id) ? null : candidate.rowId);
          }
        }
      }
    }
  }

  // D5：全部非固定候选合并为一条排序，MMR 软惩罚去重后取前 remainingSlots 条；
  // 补位阶段优先选择与当前查询共享人物/物品/地点/线索的行（按 plotShareScore 排序），不再按固定重要度补位。
  const rankedSelected: HybridAlgoRecallCandidateScore_ACU[] = [];
  const mmrThresh = cfg.mmrJaccardThreshold;
  const remaining = nonFixedCandidates.map((cand) => {
    const doc = docIndexByRowId.get(cand.rowId);
    // 仅抬升与另一种子共享本轮低频实体的带标签行，多个命中不叠加，仍由 MMR 去重。
    if (seedByEntity.size && doc?.meta.hasRecallTag) {
      for (const id of cand.matchedEntityIds) {
        const seed = seedByEntity.get(id);
        if (seed === undefined || seed === cand.rowId) continue;
        cand.rawFinalScore = round4_ACU(clamp01_ACU(cand.rawFinalScore + 0.12));
        cand.finalScore = cand.rawFinalScore;
        break;
      }
    }
    return { cand, share: plotShareByRowId.get(cand.rowId) || 0, bigrams: doc?.summaryBigrams };
  });

  while (rankedSelected.length < remainingSlots && remaining.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < remaining.length; i += 1) {
      const curr = remaining[i].cand;
      const best = remaining[bestIdx].cand;
      const currShare = remaining[i].share;
      const bestShare = remaining[bestIdx].share;
      if (
        curr.finalScore > best.finalScore ||
        (curr.finalScore === best.finalScore && currShare > bestShare) ||
        (curr.finalScore === best.finalScore &&
          currShare === bestShare &&
          curr.coreRelevance > best.coreRelevance) ||
        (curr.finalScore === best.finalScore &&
          currShare === bestShare &&
          curr.coreRelevance === best.coreRelevance &&
          curr.priorScore > best.priorScore) ||
        (curr.finalScore === best.finalScore &&
          currShare === bestShare &&
          curr.coreRelevance === best.coreRelevance &&
          curr.priorScore === best.priorScore &&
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

    const pickedBigrams = pickedItem.bigrams;
    if (pickedBigrams && pickedBigrams.size > 0 && cfg.mmrPenalty < 1.0) {
      const pSize = pickedBigrams.size;
      for (let i = 0; i < remaining.length; i += 1) {
        const otherBigrams = remaining[i].bigrams;
        if (!otherBigrams || otherBigrams.size === 0) continue;
        const oSize = otherBigrams.size;
        if (pSize <= oSize ? pSize < oSize * mmrThresh : oSize < pSize * mmrThresh) {
          continue;
        }
        const jaccard = computeJaccardSimilarity_ACU(pickedBigrams, otherBigrams);
        if (jaccard >= mmrThresh) {
          const other = remaining[i].cand;
          other.mmrFactor = round4_ACU(other.mmrFactor * cfg.mmrPenalty);
          other.finalScore = round4_ACU(other.rawFinalScore * other.mmrFactor);
        }
      }
    }
  }

  for (let i = 0; i < remaining.length; i += 1) {
    const cand = remaining[i].cand;
    cand.selectionReason =
      cand.coreRelevance >= cfg.minRelevance && cand.rawFinalScore >= cfg.minFinalScore
        ? 'cutoff'
        : 'filtered_out';
  }

  const selectedChronologicalRows = [...recentFixedList, ...rankedSelected]
    .sort((a, b) => a.rowOrder - b.rowOrder)
    .map((c) => docIndexByRowId.get(c.rowId)?.row!)
    .filter(Boolean);

  const recentFixedRowIds = [...recentFixedList]
    .sort((a, b) => a.rowOrder - b.rowOrder)
    .map((c) => c.rowId);

  const rankedRowIds = rankedSelected.map((c) => c.rowId);

  const allCandidatesOrdered = [...scoredCandidates].sort(
    (a, b) =>
      b.finalScore - a.finalScore ||
      (plotShareByRowId.get(b.rowId) || 0) - (plotShareByRowId.get(a.rowId) || 0) ||
      b.coreRelevance - a.coreRelevance ||
      b.priorScore - a.priorScore ||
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
