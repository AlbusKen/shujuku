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
  v3Cues: 0.85,
} as const;

const BM25F_FIELD_B_ACU = {
  tagsAndEntities: 0.45,
  summary: 0.6,
  keyDialogue: 0.6,
  chronicleText: 0.65,
  v3Cues: 0.4,
} as const;

const FOCAL_ENTITY_BOOST_ACU = 1.07;
const LEGACY_FOCAL_ENTITY_BOOST_ACU = 1.06;
const SUBTEXT_CUE_MAX_DF_RATIO_ACU = 0.16;
const SUBTEXT_CUE_DF_GATE_MIN_DOCS_ACU = 10;
/** 概念余弦低维/低信息量温和贝叶斯 L2 平滑项：防止单个或少量高 DF 基础概念槽自消 IDF 打出 0.95+ 虚高余弦 */
const CONCEPT_COSINE_PRIOR_SQ_ACU = 0.05;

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
const STAGE2_TEMPORAL_WINDOW_ACU = 3;
const STAGE2_MAX_ARC_ENTITY_DF_RATIO_ACU = 0.36;
const STAGE2_MAX_ARC_CONCEPT_DF_RATIO_ACU = 0.45;
const PPR_MAX_ENTITY_DF_RATIO_ACU = 0.38;
const PPR_MAX_CONCEPT_DF_RATIO_ACU = 0.45;
const RARE_MORPHEME_MAX_DF_RATIO_ACU = 0.14;
const PPR_DAMPING_ACU = 0.72;
const PPR_STEPS_ACU = 2;
const RRF_K_ACU = 24;

interface PrecomputedArcTerm_ACU {
  term: string;
  weight: number;
}

interface SparseGraphEdge_ACU {
  idx: number;
  weight: number;
}

interface PrecomputedHeterogeneousGraph_ACU {
  rowCount: number;
  entityNodeCount: number;
  conceptNodeCount: number;
  rowToEntities: SparseGraphEdge_ACU[][];
  entityToRows: SparseGraphEdge_ACU[][];
  rowEntDeg: Float64Array;
  entRowDeg: Float64Array;
  rowToConcepts: SparseGraphEdge_ACU[][];
  conceptToRows: SparseGraphEdge_ACU[][];
  rowConDeg: Float64Array;
  conRowDeg: Float64Array;
}

interface PrecomputedRowIndex_ACU {
  docIndex: number;
  row: ExtractedChronicleRow_ACU;
  meta: ChronicleRecallMeta_ACU;
  entityStrengths: Map<string, number>;
  conceptStrengths: Map<string, number>;
  subtextConceptSet: Set<string>;
  nonHubEntities: string[];
  nonHubConcepts: string[];
  /** 核心概念向量（基础概念槽 + 复现 df>=2 动态概念）的平方 L2 范数；一次性 df<=1 细概念不拉爆分母 */
  coreConceptNormSq: number;
  tagsFieldTf: Map<string, number>;
  tagsFieldLen: number;
  summaryFieldTf: Map<string, number>;
  summaryFieldLen: number;
  dialogueFieldTf: Map<string, number>;
  dialogueFieldLen: number;
  chronicleFieldTf: Map<string, number>;
  chronicleFieldLen: number;
  v3CuesFieldTf: Map<string, number>;
  v3CuesFieldLen: number;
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
  avgV3CuesLen: number;
  bm25Idf: Map<string, number>;
  bm25Df: Map<string, number>;
  rareCharIdf: Map<string, number>;
  rows: PrecomputedRowIndex_ACU[];
  docByRowId: Map<string, PrecomputedRowIndex_ACU>;
  heteroGraph: PrecomputedHeterogeneousGraph_ACU;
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
  // 温和封顶 + 亚线性 IDF：避免极高 DF 泛化槽被抬高，也避免高 IDF 复现细概念平方范数碾压跨题材基础概念槽
  const scaledIdf = Math.min(2.2, Math.pow(Math.max(0.1, idf), 0.88));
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
  let totalV3CuesLen = 0;
  const termDf = new Map<string, number>();
  const v3CueOnlyTermDf = new Map<string, number>();
  const charDf = new Map<string, number>();
  const rowCharInfo: Array<{ primary: Set<string>; secondary: Set<string> }> = [];
  const indexedRows: PrecomputedRowIndex_ACU[] = [];

  // 预统计暗指/潜台词词条文档频次（DF 抗噪保护：防止泛化暗指词挤占 Top-20 长尾）
  const subtextCueDf = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 1) {
    const cues = rows[i].parsedRecallTags.subtextCues || [];
    if (cues.length === 0) continue;
    const seenRowCues = new Set<string>();
    for (let c = 0; c < cues.length; c += 1) {
      const normCue = normalizeSurface_ACU(cues[c]);
      if (normCue.length < 2 || seenRowCues.has(normCue)) continue;
      seenRowCues.add(normCue);
      subtextCueDf.set(normCue, (subtextCueDf.get(normCue) || 0) + 1);
    }
  }
  const maxSubtextCueDf = Math.max(3, Math.floor(docCount * SUBTEXT_CUE_MAX_DF_RATIO_ACU));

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

    // 实体匹配权重（只加分不扣分 / Additive-Only）：
    // - 所有显式实体（无论 [次] 还是无标记）保底 1.0，绝不打折扣分；
    // - 显式 [主] 给予温和正向增益（1.07）；无显式角色标注的旧格式标签中，概览提及或前 2 位显式实体给予温和增益（1.05）；
    // - 正文提及 = 0.85（弱模型缺标签行保持 1.0，避免降级受损）。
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
    // 仅基础概念槽（isBaseSlot）与跨行复现概念（df >= 2）计入 coreConceptNormSq；
    // 一次性 df <= 1 细概念保留在 conceptStrengths 中，仅在查询显式命中时同步计入分子与有效分母，防止长局细概念稀释基础概念槽。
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

    // 5 个 BM25F 字段分词：tags/hooks (3.0) > summary (2.2) > keyDialogue (1.6) > chronicleText (1.0) > v3Cues (0.85)
    // 将 v3 暗指词条放入独立温和字段（0.85）并施加 DF 抗噪衰减，防止泛化潜台词膨胀 tagsFieldLen 或稀释主信号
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
    const v3CuesFieldTf = new Map<string, number>();
    let v3CuesFieldLen = 0;
    const rawSubtextCues = row.parsedRecallTags.subtextCues || [];
    for (let c = 0; c < rawSubtextCues.length; c += 1) {
      const rawCue = rawSubtextCues[c];
      const normCue = normalizeSurface_ACU(rawCue);
      if (normCue.length < 2) continue;
      let cueScale = 1.0;
      if (docCount >= SUBTEXT_CUE_DF_GATE_MIN_DOCS_ACU) {
        const cueDf = subtextCueDf.get(normCue) || 0;
        if (cueDf > maxSubtextCueDf) continue;
        const dfRatio = cueDf / docCount;
        if (dfRatio > 0.06) {
          cueScale = Math.max(0.35, 1 - (dfRatio - 0.06) * 6.5);
        }
      }
      const cueTokens = tokenizeTextForBm25_ACU(rawCue, pool);
      for (let t = 0; t < cueTokens.length; t += 1) {
        const tok = cueTokens[t];
        v3CuesFieldTf.set(tok, (v3CuesFieldTf.get(tok) || 0) + cueScale);
      }
      v3CuesFieldLen += cueTokens.length * cueScale;
    }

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
    totalV3CuesLen += v3CuesFieldLen;

    // 统计文档频次 DF（去重；v3 暗指词条单独计数，不稀释核心字段词汇的 BM25 IDF）
    const seenCoreTerms = new Set<string>();
    for (const t of tagsFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of summaryFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of dialogueFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of chronicleFieldTf.keys()) seenCoreTerms.add(t);
    for (const t of seenCoreTerms) {
      termDf.set(t, (termDf.get(t) || 0) + 1);
    }
    for (const t of v3CuesFieldTf.keys()) {
      v3CueOnlyTermDf.set(t, (v3CueOnlyTermDf.get(t) || 0) + 1);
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
      docIndex: i,
      row,
      meta,
      entityStrengths,
      conceptStrengths,
      subtextConceptSet: new Set<string>(meta.subtextConceptIds || []),
      nonHubEntities: [],
      nonHubConcepts: [],
      coreConceptNormSq: coreNormSq,
      tagsFieldTf,
      tagsFieldLen: tagsTokens.length,
      summaryFieldTf,
      summaryFieldLen: summaryTokens.length,
      dialogueFieldTf,
      dialogueFieldLen: dialogueTokens.length,
      chronicleFieldTf,
      chronicleFieldLen: chronicleTokens.length,
      v3CuesFieldTf,
      v3CuesFieldLen,
      summaryBigrams: extractBigramSet_ACU(mmrSource),
      topArcTerms: [],
      topArcTermSet: new Set<string>(),
      rareCharWeights: new Map<string, number>(),
    });
  }

  // v3：语料自学习统计短语加权（轻量正向 PMI 短语增强，全部在缓存构建阶段完成，热查询零额外开销）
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
  for (const [term, cueDf] of v3CueOnlyTermDf) {
    if (bm25Idf.has(term)) continue;
    bm25Df.set(term, cueDf);
    bm25Idf.set(term, Math.log(1 + (n - cueDf + 0.5) / (cueDf + 0.5)));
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
  const maxArcEntityDf = Math.max(2, Math.floor(docCount * STAGE2_MAX_ARC_ENTITY_DF_RATIO_ACU));
  const maxArcConceptDf = Math.max(2, Math.floor(docCount * STAGE2_MAX_ARC_CONCEPT_DF_RATIO_ACU));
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

  // v3：预计算轻量稀疏异构图（O(N × d)）：纪要行 ↔ 非泛化实体 / 概念
  const entityIdToNodeIdx = new Map<string, number>();
  const conceptIdToNodeIdx = new Map<string, number>();
  const maxPprEntityDf = Math.max(2, Math.floor(docCount * PPR_MAX_ENTITY_DF_RATIO_ACU));
  const maxPprConceptDf = Math.max(2, Math.floor(docCount * PPR_MAX_CONCEPT_DF_RATIO_ACU));

  for (const [entId, ent] of pool.entitiesById) {
    if (ent.df >= 2 && ent.df <= maxPprEntityDf) {
      entityIdToNodeIdx.set(entId, entityIdToNodeIdx.size);
    }
  }
  for (const [conId, con] of pool.conceptsById) {
    if (con.df >= 2 && con.df <= maxPprConceptDf) {
      conceptIdToNodeIdx.set(conId, conceptIdToNodeIdx.size);
    }
  }

  const entityNodeCount = entityIdToNodeIdx.size;
  const conceptNodeCount = conceptIdToNodeIdx.size;

  const rowToEntities: SparseGraphEdge_ACU[][] = Array.from({ length: docCount }, (): SparseGraphEdge_ACU[] => []);
  const entityToRows: SparseGraphEdge_ACU[][] = Array.from({ length: entityNodeCount }, (): SparseGraphEdge_ACU[] => []);
  const rowEntDeg = new Float64Array(docCount);
  const entRowDeg = new Float64Array(entityNodeCount);

  const rowToConcepts: SparseGraphEdge_ACU[][] = Array.from({ length: docCount }, (): SparseGraphEdge_ACU[] => []);
  const conceptToRows: SparseGraphEdge_ACU[][] = Array.from({ length: conceptNodeCount }, (): SparseGraphEdge_ACU[] => []);
  const rowConDeg = new Float64Array(docCount);
  const conRowDeg = new Float64Array(conceptNodeCount);

  for (let r = 0; r < indexedRows.length; r += 1) {
    const doc = indexedRows[r];
    for (const [entId, strength] of doc.entityStrengths) {
      const eIdx = entityIdToNodeIdx.get(entId);
      if (eIdx === undefined) continue;
      const ent = pool.entitiesById.get(entId);
      const idf = ent?.idf ?? 1.0;
      // IDF² 边权：让 PPR 更聚焦于高区分度事件实体，抑制常规泛化角色扩散
      const w = strength * idf * idf * (ent?.confidence ?? 0.65);
      if (w <= 0) continue;
      rowToEntities[r].push({ idx: eIdx, weight: w });
      entityToRows[eIdx].push({ idx: r, weight: w });
      rowEntDeg[r] += w;
      entRowDeg[eIdx] += w;
    }

    for (const [conId, strength] of doc.conceptStrengths) {
      const cIdx = conceptIdToNodeIdx.get(conId);
      if (cIdx === undefined) continue;
      const con = pool.conceptsById.get(conId);
      const w = strength * (con?.idf ?? 1.0) * (con?.confidence ?? 0.65);
      if (w <= 0) continue;
      rowToConcepts[r].push({ idx: cIdx, weight: w });
      conceptToRows[cIdx].push({ idx: r, weight: w });
      rowConDeg[r] += w;
      conRowDeg[cIdx] += w;
    }
  }

  const heteroGraph: PrecomputedHeterogeneousGraph_ACU = {
    rowCount: docCount,
    entityNodeCount,
    conceptNodeCount,
    rowToEntities,
    entityToRows,
    rowEntDeg,
    entRowDeg,
    rowToConcepts,
    conceptToRows,
    rowConDeg,
    conRowDeg,
  };

  const built: PrecomputedCorpusIndex_ACU = {
    fingerprint: pool.fingerprint,
    docCount,
    maxRowOrder,
    avgTagsLen: docCount > 0 ? Math.max(1, totalTagsLen / docCount) : 1,
    avgSummaryLen: docCount > 0 ? Math.max(1, totalSummaryLen / docCount) : 1,
    avgDialogueLen: docCount > 0 ? Math.max(1, totalDialogueLen / docCount) : 1,
    avgChronicleLen: docCount > 0 ? Math.max(1, totalChronicleLen / docCount) : 1,
    avgV3CuesLen: docCount > 0 ? Math.max(1, totalV3CuesLen / docCount) : 1,
    bm25Idf,
    bm25Df,
    rareCharIdf,
    rows: indexedRows,
    docByRowId,
    heteroGraph,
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
  suppressRecency = false,
): number {
  const deltaRows = Math.max(0, maxRowOrder - rowOrder);
  const recency = 1 / (1 + deltaRows / recencyHalfLifeRows);
  let salience = SALIENCE_PRIOR_WEIGHTS_ACU[meta.salience] ?? 0.35;
  if (meta.openHooks.length > 0) {
    salience = Math.min(1.0, salience + 0.15);
  }
  // 时间回溯/对比意图关闭近度偏袒，保护长局早中期事件不被最新行挤出
  if (suppressRecency) {
    return clamp01_ACU(0.02 * recency + 0.98 * salience);
  }
  // 长期记忆召回以内容相关性与事件显著度为主，近期连贯已由对话上下文与近期保底窗口承担，
  // 温和下调先验近度权重（0.12），保护早期高相关原点不被近期无关行靠时间分挤出。
  return clamp01_ACU(0.12 * recency + 0.88 * salience);
}

/**
 * 轻量异构图 2 步度数归一化 Personalized PageRank（O(steps × N × d)）。
 * 通过 1/deg(u) 归一化天然抑制高频泛化节点，温和聚合跨幕实体-概念子社区。
 */
function runHeterogeneousPpr_ACU(
  graph: PrecomputedHeterogeneousGraph_ACU,
  seeds: ReadonlyArray<{ docIndex: number; weight: number }>,
): Float64Array {
  const n = graph.rowCount;
  const restart = new Float64Array(n);
  const curr = new Float64Array(n);
  if (n === 0 || seeds.length === 0) return curr;

  for (let i = 0; i < seeds.length; i += 1) {
    const s = seeds[i];
    if (s.docIndex >= 0 && s.docIndex < n && s.weight > 0) {
      restart[s.docIndex] += s.weight;
    }
  }
  curr.set(restart);

  const next = new Float64Array(n);
  const entMass = new Float64Array(graph.entityNodeCount);
  const conMass = new Float64Array(graph.conceptNodeCount);

  for (let step = 0; step < PPR_STEPS_ACU; step += 1) {
    next.fill(0);
    entMass.fill(0);
    conMass.fill(0);

    for (let r = 0; r < n; r += 1) {
      const mass = curr[r];
      if (mass < 1e-6) continue;

      const eDeg = graph.rowEntDeg[r];
      const kDeg = graph.rowConDeg[r];

      const rawE = eDeg > 0 ? 0.74 : 0;
      const rawK = kDeg > 0 ? 0.26 : 0;
      const shareSum = rawE + rawK;
      if (shareSum <= 0) {
        next[r] += mass;
        continue;
      }

      if (eDeg > 0) {
        const m = (mass * (rawE / shareSum)) / eDeg;
        const edges = graph.rowToEntities[r];
        for (let i = 0; i < edges.length; i += 1) {
          entMass[edges[i].idx] += m * edges[i].weight;
        }
      }
      if (kDeg > 0) {
        const m = (mass * (rawK / shareSum)) / kDeg;
        const edges = graph.rowToConcepts[r];
        for (let i = 0; i < edges.length; i += 1) {
          conMass[edges[i].idx] += m * edges[i].weight;
        }
      }
    }

    for (let e = 0; e < graph.entityNodeCount; e += 1) {
      const m = entMass[e];
      const deg = graph.entRowDeg[e];
      if (m < 1e-6 || deg <= 0) continue;
      const scale = m / deg;
      const edges = graph.entityToRows[e];
      for (let i = 0; i < edges.length; i += 1) {
        next[edges[i].idx] += scale * edges[i].weight;
      }
    }
    for (let c = 0; c < graph.conceptNodeCount; c += 1) {
      const m = conMass[c];
      const deg = graph.conRowDeg[c];
      if (m < 1e-6 || deg <= 0) continue;
      const scale = m / deg;
      const edges = graph.conceptToRows[c];
      for (let i = 0; i < edges.length; i += 1) {
        next[edges[i].idx] += scale * edges[i].weight;
      }
    }

    const stay = 1 - PPR_DAMPING_ACU;
    for (let r = 0; r < n; r += 1) {
      curr[r] = stay * restart[r] + PPR_DAMPING_ACU * next[r];
    }
  }

  return curr;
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
  let maxQueryEntityWq = 0;
  const queryEntityItems: Array<{ entityId: string; wq: number; idf: number; weightedIdf: number }> = [];
  for (const [entityId, wq] of query.entityWeights) {
    if (wq > maxQueryEntityWq) maxQueryEntityWq = wq;
    const ent = pool.entitiesById.get(entityId);
    const idf = ent?.idf ?? 1.0;
    const weightedIdf = wq * (ent?.confidence ?? 0.55) * idf;
    queryEntityDenom += weightedIdf;
    queryEntityItems.push({ entityId, wq, idf, weightedIdf });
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
  const corpusDocCount = Math.max(1, corpusIndex.docCount);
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
  // 查询侧 L2 平滑项按 maxQueryConceptWq² 等比缩放，避免仅由低权近轮上下文触发概念时对 wq 双重衰减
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
  // 自适应 graphSaturationTau：短查询保持原灵敏度（~0.65），多实体/多概念长查询随扩散总质量与背景期望平滑上调，
  // 防止无关行因 1-hop 边堆叠出现 g=0.8+ 而误触发多路共振。
  const effectiveGraphTau =
    queryGraphItems.length <= 0
      ? cfg.graphSaturationTau
      : Math.max(
          cfg.graphSaturationTau,
          cfg.graphSaturationTau * (0.62 + 0.22 * Math.sqrt(graphQueryMass)) + 1.6 * expectedBgGraph,
        );

  const active = query.activeChannels;
  // v3：0ms 查询意图自适应通道权重（按需调节各通道相对比重，保持归一化 [0, 1] 与闲聊闸门零退化）
  const intent = query.intent || (query.isLowInformationChitchat ? 'chitchat' : 'standard');
  const suppressRecency = Boolean(query.hasTemporalRetrospectiveCue || intent === 'temporal_retrospective');
  const effectiveWeights = {
    entity:
      intent === 'multi_entity'
        ? cfg.weights.entity * 1.1
        : cfg.weights.entity,
    bm25:
      intent === 'abstract_zero_entity'
        ? cfg.weights.bm25 * 1.12
        : intent === 'temporal_retrospective'
          ? cfg.weights.bm25 * 1.08
          : cfg.weights.bm25,
    concept:
      intent === 'abstract_zero_entity'
        ? cfg.weights.concept * 1.32
        : intent === 'temporal_retrospective'
          ? cfg.weights.concept * 1.12
          : intent === 'multi_entity'
            ? cfg.weights.concept * 0.96
            : cfg.weights.concept,
    graph:
      intent === 'abstract_zero_entity'
        ? cfg.weights.graph * 1.28
        : intent === 'multi_entity'
          ? cfg.weights.graph * 0.84
          : intent === 'temporal_retrospective'
            ? cfg.weights.graph * 1.05
            : cfg.weights.graph,
  };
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

  // 查询长度与背景噪音双自适应 BM25F 饱和度 + 低 DF 高 IDF 主输入精准词加权（零题材硬编码）
  let bm25QueryMass = 0;
  let maxQueryBm25Wq = 0;
  if (active.bm25) {
    for (const [term, wq] of query.bm25TermWeights) {
      if (skipEntityTokensInBm25 && term.startsWith('ent:')) continue;
      if (wq > maxQueryBm25Wq) maxQueryBm25Wq = wq;
      bm25QueryMass += wq * wq;
    }
  }
  // 各激活通道按查询侧最大权重上限（channelStrengthCap ∈ [0, 1]）等比缩放分子与分母贡献：
  // - 仅对非低信息闲聊生效：避免 hasDirectSignal=false 时由 recentScale=0.2 引入的低权近轮实体/概念/图谱通道（上限 <= 0.09）
  //   按满权重 1.0 占去 70% 分母稀释本轮强 BM25 命中；
  // - 低信息闲聊（isLowInformationChitchat=true）保持未收缩分母，防止 1~2 个日常虚词反客为主穿透 minRelevance。
  const useChannelStrengthCaps = !query.isLowInformationChitchat;
  const channelStrengthCaps = {
    entity: active.entity ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryEntityWq) : 1) : 0,
    bm25: active.bm25 ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryBm25Wq) : 1) : 0,
    concept: active.concept ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryConceptWq) : 1) : 0,
    graph: active.graph ? (useChannelStrengthCaps ? clamp01_ACU(maxQueryGraphWg * 1.6) : 1) : 0,
  };
  const weightedChannelWeights = {
    entity: active.entity ? effectiveWeights.entity * channelStrengthCaps.entity : 0,
    bm25: active.bm25 ? effectiveWeights.bm25 * channelStrengthCaps.bm25 : 0,
    concept: active.concept ? effectiveWeights.concept * channelStrengthCaps.concept : 0,
    graph: active.graph ? effectiveWeights.graph * channelStrengthCaps.graph : 0,
  };
  const activeWeightSum =
    weightedChannelWeights.entity +
    weightedChannelWeights.bm25 +
    weightedChannelWeights.concept +
    weightedChannelWeights.graph;
  const isLongBm25Query = bm25QueryMass > 15;
  const maxCorpusIdf = Math.log(1 + (corpusDocCount - 0.5) / 1.5);
  let activeIdfMass = 0;
  let expectedBgBm25 = 0;
  const activeBm25QueryTerms: Array<{ term: string; wqIdf: number; isDirect: boolean; isShortCjkBigram: boolean }> = [];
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
          query.recentScale >= 1.0 &&
          wq >= 0.8 &&
          maxCorpusIdf > 0
        ) {
          const rarity = clamp01_ACU(idf / maxCorpusIdf);
          if (rarity > 0.55) {
            // 低 DF 高 IDF 主输入词超线性增益（最高 1.85×），凸显精准原点词而不淹没于泛化词流
            specificityFactor = 1 + 0.85 * Math.pow((rarity - 0.55) / 0.45, 1.35);
          }
          if (isLongBm25Query && dfRatio > 0.35) {
            // 长查询中泛化高频 2-gram 温和降权，抑制无关长纪要靠背景共现拉满 BM25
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
  // 解除长查询 1.35× 硬上限：以理论随机背景命中期望为主导平滑伸缩，使无关背景文档落在 0.20 附近而精准高 IDF 命中保留 0.60~0.80 区分度
  const longBm25Tau =
    cfg.bm25SaturationTau * 0.5 +
    2.15 * expectedBgBm25 +
    0.035 * Math.pow(Math.max(0, activeIdfMass - 25), 0.78);
  const effectiveBm25Tau =
    query.isLowInformationChitchat || bm25QueryMass <= 0
      ? cfg.bm25SaturationTau
      : Math.max(shortBm25Tau, longBm25Tau);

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
  const docCount = corpusIndex.docCount;
  const coordinationScores = new Float64Array(docCount);
  let hasAnyCoordination = false;
  const docIndexByRowId = corpusIndex.docByRowId;
  const activeSnapshot = { ...active };

  for (let i = 0; i < corpusIndex.rows.length; i += 1) {
    const doc = corpusIndex.rows[i];

    // -----------------------------------------------------------------------
    // 信号 1：规范实体匹配分 S_ent ∈ [0, 1] + 多实体联合交集协调统计
    // -----------------------------------------------------------------------
    let entityScore = 0;
    let matchedStrengthSum = 0;
    let matchedIdfSum = 0;
    let matchedWeightedStrengthSum = 0;
    let matchedStrongEntityCount = 0;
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
        num += item.weightedIdf * md;
        matchedStrengthSum += md;
        matchedIdfSum += item.idf;
        matchedWeightedStrengthSum += item.wq * item.idf * md;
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
        1 - BM25F_FIELD_B_ACU.tagsAndEntities + BM25F_FIELD_B_ACU.tagsAndEntities * (doc.tagsFieldLen / corpusIndex.avgTagsLen);
      const summaryNorm =
        1 - BM25F_FIELD_B_ACU.summary + BM25F_FIELD_B_ACU.summary * (doc.summaryFieldLen / corpusIndex.avgSummaryLen);
      const dialogueNorm =
        1 - BM25F_FIELD_B_ACU.keyDialogue + BM25F_FIELD_B_ACU.keyDialogue * (doc.dialogueFieldLen / corpusIndex.avgDialogueLen);
      const chronicleNorm =
        1 - BM25F_FIELD_B_ACU.chronicleText + BM25F_FIELD_B_ACU.chronicleText * (doc.chronicleFieldLen / corpusIndex.avgChronicleLen);
      const hasV3Cues = doc.v3CuesFieldLen > 0;
      const v3CuesNorm = hasV3Cues
        ? 1 - BM25F_FIELD_B_ACU.v3Cues + BM25F_FIELD_B_ACU.v3Cues * (doc.v3CuesFieldLen / corpusIndex.avgV3CuesLen)
        : 1;

      for (let tIdx = 0; tIdx < activeBm25QueryTerms.length; tIdx += 1) {
        const qTerm = activeBm25QueryTerms[tIdx];
        const term = qTerm.term;
        const tfTags = doc.tagsFieldTf.get(term) || 0;
        const tfSum = doc.summaryFieldTf.get(term) || 0;
        const tfDlg = doc.dialogueFieldTf.get(term) || 0;
        const tfChr = doc.chronicleFieldTf.get(term) || 0;
        const tfCues = hasV3Cues ? (doc.v3CuesFieldTf.get(term) || 0) : 0;
        if (tfTags === 0 && tfSum === 0 && tfDlg === 0 && tfChr === 0 && tfCues === 0) continue;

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
        if (tfCues > 0) pseudoTf += BM25F_FIELD_WEIGHTS_ACU.v3Cues * (tfCues / v3CuesNorm);

        rawBm25 += qTerm.wqIdf * ((pseudoTf * (BM25F_K1_ACU + 1)) / (pseudoTf + BM25F_K1_ACU));
      }
    }

    // -----------------------------------------------------------------------
    // 信号 3：动态概念槽相似度分 S_concept ∈ [0, 1]（温和贝叶斯 L2 余弦平滑 + 纯高频基础槽置信上限 + 暗指概念不稀释）
    // -----------------------------------------------------------------------
    let conceptScore = 0;
    const matchedConceptIds: string[] = [];
    if (
      active.concept &&
      queryConceptNorm > 0 &&
      (doc.conceptStrengths.size > 0 || doc.subtextConceptSet.size > 0)
    ) {
      let dot = 0;
      let matchedSingletonNormSq = 0;
      let matchedNonBaseOrRareCount = 0;
      let minMatchedDfRatio = 1;
      let subtextDot = 0;
      let subtextNormSq = 0;
      let maxMatchedWq = 0;
      for (let cIdx = 0; cIdx < queryConceptItems.length; cIdx += 1) {
        const item = queryConceptItems[cIdx];
        const md = doc.conceptStrengths.get(item.conceptId);
        if (md !== undefined) {
          matchedConceptIds.push(item.conceptId);
          if (item.wq > maxMatchedWq) maxMatchedWq = item.wq;
          if (item.dfRatio < minMatchedDfRatio) minMatchedDfRatio = item.dfRatio;
          if (!item.isBaseSlot || item.dfRatio < 0.3) {
            matchedNonBaseOrRareCount += 1;
          }
          const dVal = md * item.dScale;
          dot += item.qVal * dVal;
          if (item.isSingleton) {
            matchedSingletonNormSq += dVal * dVal;
          }
        } else if (doc.subtextConceptSet.has(item.conceptId)) {
          matchedConceptIds.push(item.conceptId);
          if (item.wq > maxMatchedWq) maxMatchedWq = item.wq;
          if (item.dfRatio < minMatchedDfRatio) minMatchedDfRatio = item.dfRatio;
          if (!item.isBaseSlot || item.dfRatio < 0.3) {
            matchedNonBaseOrRareCount += 1;
          }
          const subVal = 0.15 * item.dScale;
          subtextDot += item.qVal * subVal;
          subtextNormSq += subVal * subVal;
        }
      }
      if (dot > 0 || subtextDot > 0) {
        const effectiveDocNormSq = doc.coreConceptNormSq + matchedSingletonNormSq;
        let cosine =
          effectiveDocNormSq > 0
            ? (dot + subtextDot) /
              (regularizedQueryConceptNorm * Math.sqrt(effectiveDocNormSq + CONCEPT_COSINE_PRIOR_SQ_ACU))
            : (subtextDot /
                (regularizedQueryConceptNorm *
                  Math.sqrt(Math.max(1e-6, subtextNormSq) + CONCEPT_COSINE_PRIOR_SQ_ACU))) *
              0.65;
        // 仅命中高频基础概念槽（无低频/特定动态概念支撑）时，按最稀有命中槽的 DF 比例施加温和置信饱和上限，
        // 防止单个或纯高频通用基础槽在低维向量中打出 0.85~1.0 的极端余弦压倒实打实的实体/BM25 命中。
        if (corpusDocCount >= 10 && matchedNonBaseOrRareCount === 0 && minMatchedDfRatio >= 0.3) {
          const genericSlotCeiling = Math.max(0.45, Math.min(0.62, 0.74 - 0.45 * minMatchedDfRatio));
          if (cosine > genericSlotCeiling) cosine = genericSlotCeiling;
        }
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
          attenuation * (rawGraph / (rawGraph + effectiveGraphTau)),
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
      // 当本轮无直接实体/概念/指代信号（recentScale < 1.0）且缺乏多词/长词本轮词条支撑时，
      // 对偶发单 2-gram（如闲聊修饰词「柔和」）或纯单字语素辅助命中施加温和衰减，
      // 防止日常闲聊在无分母稀释下误穿 minRelevance，同时保留隐喻/跨度查询的相对排序与真实多词 BM25 满权。
      if (query.recentScale < 1.0 && !query.isLowInformationChitchat && !matchedDirectStrongTerm) {
        if (matchedDirectBm25Count === 1) {
          bm25Score = clamp01_ACU(bm25Score * 0.4);
        } else if (matchedDirectBm25Count === 0) {
          bm25Score = clamp01_ACU(bm25Score * 0.65);
        }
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
      suppressRecency,
    );

    // -----------------------------------------------------------------------
    // 自适应分母加权融合 + 温和强单通道保底 + 多实体联合交集奖励 + 多路共振 + 先验调节最终分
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

    // v3：多实体联合交集奖励（Coordination Bonus）+ 焦点实体与概念协同奖励
    let coordinationBonus = 0;
    let coordinationScore = 0;
    if (!query.isLowInformationChitchat && coreRelevance >= cfg.minRelevance * 0.85) {
      const m = matchedEntityIds.length;
      if (queryEntityItems.length >= 2 && m >= 2) {
        const avgStrength = matchedStrengthSum / m;
        const avgIdfFactor = Math.min(1.28, matchedIdfSum / (m * 1.8));
        const coverage = Math.min(1, m / Math.min(queryEntityItems.length, 4));
        const strongScale = matchedStrongEntityCount >= 2 ? 1.0 : 0.55;
        coordinationBonus = Math.min(
          0.15,
          (0.05 * (m - 1) + 0.04 * coverage) * (0.5 + 0.5 * avgStrength) * avgIdfFactor * strongScale,
        );
        coordinationScore = clamp01_ACU(
          (matchedWeightedStrengthSum / (queryEntityDenom + 0.4)) * (0.65 + 0.35 * coverage),
        );
      } else if (m >= 1 && matchedConceptIds.length >= 1) {
        const avgStrength = matchedStrengthSum / m;
        coordinationBonus = Math.min(0.035, 0.03 * avgStrength * conceptScore);
        coordinationScore = clamp01_ACU(0.6 * entityScore * avgStrength + 0.4 * conceptScore);
      }
    }
    if (coordinationScore > 0) {
      coordinationScores[doc.docIndex] = coordinationScore;
      hasAnyCoordination = true;
    }

    const boostedRelevance = clamp01_ACU(coreRelevance * resonanceMultiplier + coordinationBonus);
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

  // 2. 跳过最新 recentSkipLatestCount 条（默认 1 条：已有完整对话上下文，不硬排除，仍进入打分池竞争），
  //    保底保留其前方 min(recentFixedCount, resultCount) 条近期固定窗口（默认倒数第 2、3 条）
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
  const tailBackfillPool: HybridAlgoRecallCandidateScore_ACU[] = [];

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
        if (
          !targetEnt ||
          targetEnt.df > Math.max(2, Math.floor(corpusIndex.docCount * STAGE2_MAX_ARC_ENTITY_DF_RATIO_ACU))
        ) {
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

    // v3：运行异构图 2 步度数归一化 PPR 随机游走（聚合实体-概念子社区）
    const pprSeeds = seedInfos.map((info) => ({ docIndex: info.doc.docIndex, weight: info.weight }));
    const isPprSeed = new Uint8Array(docCount);
    for (let s = 0; s < pprSeeds.length; s += 1) {
      isPprSeed[pprSeeds[s].docIndex] = 1;
    }
    const pprMass = runHeterogeneousPpr_ACU(corpusIndex.heteroGraph, pprSeeds);
    let maxNonSeedPpr = 0;
    for (let r = 0; r < pprMass.length; r += 1) {
      if (isPprSeed[r] === 0 && pprMass[r] > maxNonSeedPpr) {
        maxNonSeedPpr = pprMass[r];
      }
    }
    const pprTau = Math.max(0.018, maxNonSeedPpr * 0.62);

    const stage1Scores = new Float64Array(docCount);
    const stage2Scores = new Float64Array(docCount);
    const nonFixedDocIndices = new Int32Array(nonFixedCandidates.length);
    const isAbstractZeroEntity = intent === 'abstract_zero_entity';

    for (let i = 0; i < nonFixedCandidates.length; i += 1) {
      const candidate = nonFixedCandidates[i];
      const doc = docIndexByRowId.get(candidate.rowId);
      if (!doc) continue;
      const dIdx = doc.docIndex;
      nonFixedDocIndices[i] = dIdx;
      stage1Scores[dIdx] = candidate.rawFinalScore;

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
            const proximity = dist === 1 ? 0.65 : dist === 2 ? 0.34 : 0.14;
            arcTempRaw += seedInfo.weight * proximity;
          }
        }
      }
      const arcTempScore = arcTempRaw > 0 ? clamp01_ACU(arcTempRaw) : 0;

      const arcScore = isAbstractZeroEntity
        ? clamp01_ACU(0.34 * arcEntScore + 0.26 * arcConScore + 0.25 * arcLexScore + 0.15 * arcTempScore)
        : clamp01_ACU(0.48 * arcEntScore + 0.16 * arcConScore + 0.18 * arcLexScore + 0.18 * arcTempScore);

      // 异构图 PPR 分（实体-概念子社区温和聚合）
      const rawPpr = pprMass[dIdx] || 0;
      const pprScore = rawPpr > 1e-5 ? clamp01_ACU(rawPpr / (rawPpr + pprTau)) : 0;

      const stage2Score = clamp01_ACU(0.78 * arcScore + 0.22 * pprScore);
      stage2Scores[dIdx] = stage2Score;
    }

    // v3：多路 RRF（Reciprocal Rank Fusion）校准融合（纯整型索引排序，零 Map 分配）
    const nfLen = nonFixedCandidates.length;
    const orderIdx = new Array<number>(nfLen);
    for (let i = 0; i < nfLen; i += 1) orderIdx[i] = i;

    const rankS1 = new Int32Array(docCount);
    const rankS2 = new Int32Array(docCount);
    const rankCoord = new Int32Array(docCount);

    orderIdx.sort(
      (a, b) =>
        stage1Scores[nonFixedDocIndices[b]] - stage1Scores[nonFixedDocIndices[a]] ||
        nonFixedCandidates[b].boostedRelevance - nonFixedCandidates[a].boostedRelevance ||
        nonFixedCandidates[b].rowOrder - nonFixedCandidates[a].rowOrder,
    );
    for (let r = 0; r < nfLen; r += 1) rankS1[nonFixedDocIndices[orderIdx[r]]] = r + 1;

    orderIdx.sort(
      (a, b) =>
        stage2Scores[nonFixedDocIndices[b]] - stage2Scores[nonFixedDocIndices[a]] ||
        stage1Scores[nonFixedDocIndices[b]] - stage1Scores[nonFixedDocIndices[a]] ||
        nonFixedCandidates[b].rowOrder - nonFixedCandidates[a].rowOrder,
    );
    for (let r = 0; r < nfLen; r += 1) rankS2[nonFixedDocIndices[orderIdx[r]]] = r + 1;

    const hasCoordChannel = queryEntityItems.length >= 2 && hasAnyCoordination;
    if (hasCoordChannel) {
      const coordIndices: number[] = [];
      for (let i = 0; i < nfLen; i += 1) {
        if (coordinationScores[nonFixedDocIndices[i]] > 0) coordIndices.push(i);
      }
      coordIndices.sort(
        (a, b) =>
          coordinationScores[nonFixedDocIndices[b]] - coordinationScores[nonFixedDocIndices[a]] ||
          stage1Scores[nonFixedDocIndices[b]] - stage1Scores[nonFixedDocIndices[a]] ||
          nonFixedCandidates[b].rowOrder - nonFixedCandidates[a].rowOrder,
      );
      for (let r = 0; r < coordIndices.length; r += 1) {
        rankCoord[nonFixedDocIndices[coordIndices[r]]] = r + 1;
      }
    }

    const rrfMax = 1 / (RRF_K_ACU + 1);

    for (let i = 0; i < nfLen; i += 1) {
      const candidate = nonFixedCandidates[i];
      const dIdx = nonFixedDocIndices[i];
      const s1 = stage1Scores[dIdx];
      const stage2Score = stage2Scores[dIdx];

      // 分数自适应 RM3 凸组合插值：
      // - Stage 1 高置信直接命中保持低 λ（保护 Top-1~Top-5 精准度与 MRR）；
      // - Stage 1 中尾段候选提高 λ（抑制离题纯 BM25 尾噪，温和提拔同事件线记忆进入 Top-20）。
      const lambdaArc = (0.14 + 0.36 * (1 - s1)) * seedConfidenceGate;
      const calibratedScore = clamp01_ACU((1 - lambdaArc) * s1 + lambdaArc * stage2Score);

      let fusedRawFinal = calibratedScore;
      if (s1 > 0 || stage2Score >= 0.05) {
        const r1 = rankS1[dIdx] || nfLen;
        const r2 = rankS2[dIdx] || nfLen;
        let rrfRaw: number;
        if (hasCoordChannel) {
          const r3 = rankCoord[dIdx];
          rrfRaw =
            0.58 / (RRF_K_ACU + r1) +
            0.28 / (RRF_K_ACU + r2) +
            (r3 > 0 ? 0.14 / (RRF_K_ACU + r3) : 0);
        } else {
          rrfRaw = 0.66 / (RRF_K_ACU + r1) + 0.34 / (RRF_K_ACU + r2);
        }
        const rrfNorm = clamp01_ACU(rrfRaw / rrfMax);
        // 置信自适应 RRF 混合权重：首位高分稳保 MRR，中尾段充分利用 RRF 消除量纲失真
        const rrfBlend = (0.05 + 0.07 * (1 - s1)) * seedConfidenceGate;
        fusedRawFinal = clamp01_ACU((1 - rrfBlend) * calibratedScore + rrfBlend * rrfNorm);
      }

      candidate.rawFinalScore = round4_ACU(fusedRawFinal);
      candidate.finalScore = candidate.rawFinalScore;

      if (!stage1EligibleSet.has(candidate.rowId)) {
        // 仅高置信强关联 Stage 2 候选（stage2Score >= 0.18）直接进入主池竞争，避免弱间接扩展挤掉 Stage 1 直接命中；
        // 中等关联候选进入 softBackfillPool 柔和补齐 Top-20 叙事上下文。
        if (seedConfidence >= 0.2 && stage2Score >= 0.18 && candidate.rawFinalScore >= cfg.minFinalScore) {
          primaryEligible.push(candidate);
        } else {
          const hasSubstantiveLink =
            candidate.matchedEntityIds.length > 0 ||
            candidate.matchedConceptIds.length > 0 ||
            candidate.matchedGraphEdges.length > 0 ||
            candidate.bm25Score >= 0.04 ||
            stage2Score >= 0.07;
          if (
            hasSubstantiveLink &&
            (candidate.coreRelevance >= 0.03 || stage2Score >= 0.07) &&
            candidate.rawFinalScore >= cfg.minFinalScore
          ) {
            softBackfillPool.push(candidate);
          } else if (candidate.rawFinalScore >= cfg.minFinalScore) {
            // 非闲聊且已存在有效 Stage 1 命中的正常查询：兜底尾池，确保输出填满 resultCount（默认 20 条）不欠条截断
            tailBackfillPool.push(candidate);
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

  const runMmrSelectionPass = (
    poolList: HybridAlgoRecallCandidateScore_ACU[],
    options?: { preserveFilteredOutReason?: boolean },
  ) => {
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
            curr.priorScore > best.priorScore) ||
          (curr.finalScore === best.finalScore &&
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

      applyMmrFromPicked(pickedItem.bigrams, remaining);
    }

    const preserveFilteredOut = Boolean(options?.preserveFilteredOutReason);
    for (let i = 0; i < remaining.length; i += 1) {
      if (!preserveFilteredOut || remaining[i].cand.selectionReason !== 'filtered_out') {
        remaining[i].cand.selectionReason = 'cutoff';
      }
    }
  };

  runMmrSelectionPass(primaryEligible);
  if (rankedSelected.length < remainingSlots && softBackfillPool.length > 0) {
    runMmrSelectionPass(softBackfillPool);
  }
  if (rankedSelected.length < remainingSlots && tailBackfillPool.length > 0) {
    runMmrSelectionPass(tailBackfillPool);
  }
  // 足额召回兜底：当有效行数 > resultCount 时，无论是否低信息闲聊、空输入、Stage 1 无命中或阈值偏高，
  // 均从未被选中的非保底候选池按 finalScore -> coreRelevance -> priorScore -> rowOrder 降序并经 MMR 去重补齐至 resultCount。
  if (rankedSelected.length < remainingSlots) {
    const alreadyPickedSet = new Set<string>();
    for (let i = 0; i < rankedSelected.length; i += 1) {
      alreadyPickedSet.add(rankedSelected[i].rowId);
    }
    const quotaFallbackPool: HybridAlgoRecallCandidateScore_ACU[] = [];
    for (let i = 0; i < nonFixedCandidates.length; i += 1) {
      const cand = nonFixedCandidates[i];
      if (!alreadyPickedSet.has(cand.rowId)) {
        quotaFallbackPool.push(cand);
      }
    }
    if (quotaFallbackPool.length > 0) {
      runMmrSelectionPass(quotaFallbackPool, { preserveFilteredOutReason: true });
    }
  }

  // 汇总最终结果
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
