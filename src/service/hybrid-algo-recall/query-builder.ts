import {
  matchPoolConcepts_ACU,
  matchPoolEntities_ACU,
  normalizeSurface_ACU,
  tokenizeTextForBm25_ACU,
} from './tokenizer';
import type {
  ConfidencePoolEdge_ACU,
  ConfidencePoolSnapshot_ACU,
  HybridAlgoQuery_ACU,
  HybridAlgoQueryIntent_ACU,
  HybridAlgoQueryTurn_ACU,
} from './types';

export interface BuildHybridAlgoQueryInput_ACU {
  entities?: readonly string[];
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  pool: ConfidencePoolSnapshot_ACU;
}

/** 明确的中文指代/承接追问线索（触发前文剧情补全） */
const EXPLICIT_COREFERENCE_CUE_REGEX =
  /(那件|那次|那批|那个|那些|那位|那家伙|那件事|那笔账|那封信|那个约定|那份|那人|上次|之前|刚才|后来|之后|当初|那时|那时候|先前|从前|昔日|那场|那晚|那夜|那日|那回|那笔|那桩|当年|还记得|回想起|怎么样了|好了没|好点没|治好了没|查出来|查到|结果呢|下落|解决了吗|还疼吗|还在吗|他呢|她呢|他们呢|它呢|到底怎么样|有没有消息|找到没|找着没|追到没|交货没|谈妥没|人呢)/;

/** 人称代词搭配实质提问/动作时的弱指代线索 */
const PRONOUN_FOLLOWUP_REGEX = /(?:他|她|它|他们|她们|这人|那人|这家伙)/;

/** 0ms 通用时间回溯 / 前后演变对比线索（零题材硬编码） */
const TEMPORAL_RETROSPECTIVE_CUE_REGEX =
  /(最早|当初|最初|第一次|起初|从前|以前|前后|对比|变化|演变|回顾|始末|来龙去脉|一路走来|一路以来|早先|起先|从头|昔日|当年|当初那|变化多大|前后对比|最早一次)/;

function detectCoreferenceCue_ACU(currentInput: string, currentTokenCount: number): boolean {
  if (!currentInput) return false;
  if (EXPLICIT_COREFERENCE_CUE_REGEX.test(currentInput)) return true;
  if (
    PRONOUN_FOLLOWUP_REGEX.test(currentInput) &&
    (currentTokenCount >= 2 || /[？?吗呢没]/.test(currentInput))
  ) {
    return true;
  }
  return false;
}

function mergeWeightMax_ACU(target: Map<string, number>, key: string, weight: number): void {
  if (weight <= 0) return;
  const prev = target.get(key) || 0;
  if (weight > prev) {
    target.set(key, weight);
  }
}

/**
 * 1-hop 共现图谱源节点 Hub 抑制因子（纯统计 DF 比例平滑衰减，零题材硬编码）：
 * - 低频专属实体/概念保持全权扩散；
 * - 极高频主角/全勤实体（如 dfRatio > 0.45）大幅压低扩散权，避免提到主角即拖出全书无关大弧。
 */
function computeGraphSourceHubDamp_ACU(df: number, totalDocs: number, isConcept: boolean): number {
  if (totalDocs < 6 || df <= 0) return 1.0;
  const dfRatio = df / totalDocs;
  if (!isConcept) {
    if (dfRatio <= 0.22) return 1.0;
    if (dfRatio <= 0.45) {
      return 1.0 - 0.72 * ((dfRatio - 0.22) / 0.23);
    }
    return Math.max(0.03, 0.28 * Math.exp(-7.5 * (dfRatio - 0.45)));
  }
  if (dfRatio <= 0.3) return 1.0;
  if (dfRatio <= 0.55) {
    return 1.0 - 0.65 * ((dfRatio - 0.3) / 0.25);
  }
  return Math.max(0.08, 0.35 * Math.exp(-5.0 * (dfRatio - 0.55)));
}

/**
 * 构建读时查询表示：
 * - 主输入（currentInput）最高权重（1.0）；
 * - 前文剧情独立参与查询，不依赖本轮是否命中实体、概念或指代词；
 * - 场景锚点（locationHint）仅在本轮非纯闲聊时注入温和权重；
 * - 严格按 1-hop 正向 PMI 共现图向外扩散 1 跳（绝不 2-hop 漂移）。
 */
export function buildHybridAlgoQuery_ACU(
  input: BuildHybridAlgoQueryInput_ACU,
): HybridAlgoQuery_ACU {
  const currentInput = String(input.currentInput ?? '').trim();
  const locationHint = String(input.locationHint ?? '').trim();
  const pool = input.pool;

  // 前文条数已由 $7 的 contextTurnCount 决定，不再二次截断。
  const recentTurns = (Array.isArray(input.recentTurns) ? input.recentTurns : [])
    .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0);

  const entityWeights = new Map<string, number>();
  const conceptWeights = new Map<string, number>();
  const bm25TermWeights = new Map<string, number>();

  // 1. 解析本轮主输入（最高权重 1.0）
  // BM25F 词流剔除已命中的实体表层片段，确保 S_ent 与 S_bm25 严格正交、不重复计分
  const curEntities = matchPoolEntities_ACU(currentInput, pool);
  const curConcepts = matchPoolConcepts_ACU(currentInput, pool);
  const curTokens = tokenizeTextForBm25_ACU(currentInput, pool, { excludeEntitySpans: true });

  for (const match of curEntities) {
    mergeWeightMax_ACU(entityWeights, match.entityId, 1.0);
  }
  for (const name of input.entities ?? []) {
    const entityId = pool.aliasToEntityId.get(normalizeSurface_ACU(name));
    if (entityId) mergeWeightMax_ACU(entityWeights, entityId, 1.0);
  }
  for (const [conceptId, hits] of curConcepts) {
    const weight = Math.min(1.15, 1.0 + 0.08 * Math.max(0, hits - 1));
    mergeWeightMax_ACU(conceptWeights, conceptId, weight);
  }
  for (const token of curTokens) {
    mergeWeightMax_ACU(bm25TermWeights, token, 1.0);
  }

  // 2. 本轮信号仅用于场景提示与查询意图判定。
  const hasCoreferenceCue = detectCoreferenceCue_ACU(currentInput, curTokens.length);
  const hasTemporalRetrospectiveCue = TEMPORAL_RETROSPECTIVE_CUE_REGEX.test(currentInput);
  const hasDirectSignal = entityWeights.size > 0 || curConcepts.size > 0 || hasCoreferenceCue;
  const isLowInformationChitchat = !hasDirectSignal && curTokens.length <= 2;

  // 3. 前文剧情按轮次衰减。
  if (recentTurns.length > 0) {
    const pureCoreferenceBoost = hasCoreferenceCue && entityWeights.size === 0;
    const latestWeight = pureCoreferenceBoost ? 0.78 : 0.45;
    const previousWeight = pureCoreferenceBoost ? 0.48 : 0.25;

    for (let i = 0; i < recentTurns.length; i += 1) {
      const turnText = recentTurns[i].text;
      const age = recentTurns.length - 1 - i;
      const turnWeight = age === 0 ? latestWeight : previousWeight / age;

      const paragraphs = turnText.trim().split(/\n+/);
      const terms = new Map<string, { df: number; last: number }>();
      const entityCounts = new Map<string, number>();
      for (let j = 0; j < paragraphs.length; j++) {
        const text = paragraphs[j];
        const position = 0.5 + 0.5 * ((j + 1) / paragraphs.length);
        const matches = matchPoolEntities_ACU(text, pool);
        // 匹配区间基于归一化文本。用空格隔开非实体片段，禁止跨实体生成 n-gram。
        const normalized = matches.length ? normalizeSurface_ACU(text) : text;
        let cursor = 0;
        let masked = '';
        for (const { entityId, start, end } of matches) {
          masked += normalized.slice(cursor, start) + ' ';
          cursor = end;
          const count = (entityCounts.get(entityId) ?? 0) + 1;
          entityCounts.set(entityId, count);
          const prominence = (0.6 + 0.4 * position) * (1 + 0.1 * Math.log(count));
          mergeWeightMax_ACU(entityWeights, entityId, Math.min(0.95, turnWeight * prominence));
        }
        for (const conceptId of matchPoolConcepts_ACU(text, pool).keys()) {
          mergeWeightMax_ACU(conceptWeights, conceptId, turnWeight * 0.3 * position);
        }
        for (const token of tokenizeTextForBm25_ACU(masked + normalized.slice(cursor))) {
          if (bm25TermWeights.get(token) === 1) continue;
          const prior = terms.get(token);
          if (!prior) terms.set(token, { df: 1, last: j });
          else if (prior.last !== j) {
            prior.df++;
            prior.last = j;
          }
        }
      }
      // 段落为文档，选出本轮有区分度的剧情词；评分器再按纪要行 IDF 计分。
      const keywords = Array.from(terms, ([term, { df, last }]) => {
        const position = 0.5 + 0.5 * ((last + 1) / paragraphs.length);
        const idf = Math.log((paragraphs.length + 1) / (df + 0.5));
        return { term, position, score: idf * position };
      }).sort((a, b) => b.score - a.score);
      for (const { term, position } of keywords.slice(0, 128)) {
        mergeWeightMax_ACU(bm25TermWeights, term, turnWeight * 0.28 * position);
      }
    }
  }

  // 4. 场景/地点锚点（仅非纯闲聊时注入温和权重，防止闲聊因所在场景误召回）
  if (locationHint && hasDirectSignal) {
    const locEntities = matchPoolEntities_ACU(locationHint, pool);
    for (const match of locEntities) {
      mergeWeightMax_ACU(entityWeights, match.entityId, 0.25);
    }
    const locTokens = tokenizeTextForBm25_ACU(locationHint, pool, { excludeEntitySpans: true });
    for (const token of locTokens) {
      mergeWeightMax_ACU(bm25TermWeights, token, 0.2);
    }
  }

  // 5. 1-hop 正向 PMI 共现图谱扩散（严格单跳，支持 Entity->Entity/Concept 与 Concept->Entity/Concept，排除已直接命中项以保持正交性）
  const graphTargetWeights = new Map<string, number>();
  const graphEdgesByTarget = new Map<string, ConfidencePoolEdge_ACU[]>();
  const maxGraphTargetWeight = 1.2;

  const propagateEdgesFromNode = (
    sourceId: string,
    querySourceWeight: number,
    sourceConfidence: number,
    hopDecay: number,
  ) => {
    const outgoing = pool.cooccurrenceEdges.get(sourceId);
    if (!outgoing || outgoing.length === 0) return;

    for (let i = 0; i < outgoing.length; i += 1) {
      const edge = outgoing[i];
      if (edge.targetKind === 'entity' && entityWeights.has(edge.targetId)) continue;
      if (edge.targetKind === 'concept' && conceptWeights.has(edge.targetId)) continue;

      const propagated = querySourceWeight * edge.weight * sourceConfidence * hopDecay;
      if (propagated <= 0) continue;

      const prev = graphTargetWeights.get(edge.targetId) || 0;
      graphTargetWeights.set(edge.targetId, Math.min(maxGraphTargetWeight, prev + propagated));

      const edgeList = graphEdgesByTarget.get(edge.targetId);
      if (edgeList) edgeList.push(edge);
      else graphEdgesByTarget.set(edge.targetId, [edge]);
    }
  };

  for (const [sourceEntityId, queryEntityWeight] of entityWeights) {
    const sourceEnt = pool.entitiesById.get(sourceEntityId);
    const sourceConfidence = sourceEnt?.confidence ?? 0.55;
    const hubDamp = computeGraphSourceHubDamp_ACU(
      sourceEnt?.df ?? 0,
      pool.chronicleRowCount,
      false,
    );
    propagateEdgesFromNode(sourceEntityId, queryEntityWeight, sourceConfidence, hubDamp);
  }

  // 概念节点温和 1-hop 扩散（×0.62 衰减 + Hub 抑制防漂移）：
  // 零实体抽象/隐喻查询（entityWeights.size === 0）依赖概念作为唯一图谱种子，保持全权概念扩散避免抽象题图谱失活。
  const isZeroEntityQuery = entityWeights.size === 0;
  for (const [sourceConceptId, queryConceptWeight] of conceptWeights) {
    const sourceCon = pool.conceptsById.get(sourceConceptId);
    const sourceConfidence = sourceCon?.confidence ?? 0.65;
    const hubDamp = isZeroEntityQuery
      ? 1.0
      : computeGraphSourceHubDamp_ACU(sourceCon?.df ?? 0, pool.chronicleRowCount, true);
    propagateEdgesFromNode(sourceConceptId, queryConceptWeight, sourceConfidence, 0.62 * hubDamp);
  }

  const activeChannels = {
    entity: entityWeights.size > 0,
    bm25: bm25TermWeights.size > 0,
    concept: conceptWeights.size > 0,
    graph: graphTargetWeights.size > 0,
  };

  // 6. 0ms 查询意图自适应路由（严格基于纯结构与通用线索，零题材字典）
  // 统计高置信查询实体数（wq >= 0.45），避免弱场景锚点或近轮旁白实体误触发多实体路由
  let strongEntityCount = 0;
  for (const wq of entityWeights.values()) {
    if (wq >= 0.45) strongEntityCount += 1;
  }
  let intent: HybridAlgoQueryIntent_ACU = 'standard';
  if (isLowInformationChitchat) {
    intent = 'chitchat';
  } else if (hasTemporalRetrospectiveCue) {
    intent = 'temporal_retrospective';
  } else if (strongEntityCount >= 2) {
    intent = 'multi_entity';
  } else if (entityWeights.size === 0 && (conceptWeights.size > 0 || hasCoreferenceCue)) {
    intent = 'abstract_zero_entity';
  }

  return {
    currentInput,
    recentTurns,
    locationHint,
    entityWeights,
    conceptWeights,
    bm25TermWeights,
    graphTargetWeights,
    graphEdgesByTarget,
    // 评分器仍需识别孤立输入的单词噪声；有前文时始终按正常权重计分。
    recentScale: recentTurns.length || hasDirectSignal ? 1 : 0.2,
    hasCoreferenceCue,
    isLowInformationChitchat,
    activeChannels,
    intent,
    hasTemporalRetrospectiveCue,
  };
}
