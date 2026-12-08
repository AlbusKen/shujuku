import {
  matchPoolConcepts_ACU,
  matchPoolEntities_ACU,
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
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  pool: ConfidencePoolSnapshot_ACU;
}

/** 明确的中文指代/承接追问线索（触发近 2 轮上下文全权补全） */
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
 * - 近 2 轮上下文指代补全受门控保护：
 *   本轮命中实体、命中概念或存在指代词时 recentScale = 1.0，
 *   纯闲聊/无信息句降权为 0.2，防止上轮话题穿透；
 * - 场景锚点（locationHint）仅在本轮非纯闲聊时注入温和权重；
 * - 严格按 1-hop 正向 PMI 共现图向外扩散 1 跳（绝不 2-hop 漂移）。
 */
export function buildHybridAlgoQuery_ACU(
  input: BuildHybridAlgoQueryInput_ACU,
): HybridAlgoQuery_ACU {
  const currentInput = String(input.currentInput ?? '').trim();
  const locationHint = String(input.locationHint ?? '').trim();
  const pool = input.pool;

  // 最多取最近 2 轮非空对话
  const recentTurns = (Array.isArray(input.recentTurns) ? input.recentTurns : [])
    .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0)
    .slice(-2);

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
  for (const [conceptId, hits] of curConcepts) {
    const weight = Math.min(1.15, 1.0 + 0.08 * Math.max(0, hits - 1));
    mergeWeightMax_ACU(conceptWeights, conceptId, weight);
  }
  for (const token of curTokens) {
    mergeWeightMax_ACU(bm25TermWeights, token, 1.0);
  }

  // 2. 门控判定：本轮命中实体/概念或含指代提示词时 recentScale = 1.0，否则降权 0.2
  const hasCoreferenceCue = detectCoreferenceCue_ACU(currentInput, curTokens.length);
  const hasTemporalRetrospectiveCue = TEMPORAL_RETROSPECTIVE_CUE_REGEX.test(currentInput);
  const hasDirectSignal = curEntities.length > 0 || curConcepts.size > 0 || hasCoreferenceCue;
  const recentScale = hasDirectSignal ? 1.0 : 0.2;
  const isLowInformationChitchat = !hasDirectSignal && curTokens.length <= 2;

  // 3. 近 2 轮指代补全（按新旧衰减并乘以门控系数 recentScale）
  if (recentTurns.length > 0) {
    const pureCoreferenceBoost = hasCoreferenceCue && curEntities.length === 0;
    const baseScales =
      recentTurns.length === 1
        ? [pureCoreferenceBoost ? 0.78 : 0.45]
        : [
            pureCoreferenceBoost ? 0.48 : 0.25, // t-2（较旧）
            pureCoreferenceBoost ? 0.78 : 0.45, // t-1（最近）
          ];

    for (let i = 0; i < recentTurns.length; i += 1) {
      const turnText = recentTurns[i].text;
      const turnWeight = Number((baseScales[i] * recentScale).toFixed(4));
      if (turnWeight <= 0) continue;

      const turnEntities = matchPoolEntities_ACU(turnText, pool);
      for (const match of turnEntities) {
        mergeWeightMax_ACU(entityWeights, match.entityId, turnWeight);
      }

      const turnConcepts = matchPoolConcepts_ACU(turnText, pool);
      // 超长 AI 回复（数千字）会顺带扫中几乎全部基础概念槽，按文本长度温和衰减近轮概念权（短对话 <= 300 字无衰减）
      const conceptTurnLengthDamp = Math.min(1, 300 / Math.max(300, turnText.length));
      const conceptTurnWeight = turnWeight * 0.85 * Math.max(0.2, Math.sqrt(conceptTurnLengthDamp));
      for (const conceptId of turnConcepts.keys()) {
        mergeWeightMax_ACU(conceptWeights, conceptId, conceptTurnWeight);
      }

      // 近轮纯正文 BM25 噪声衰减：
      // - 存在纯指代词且本轮无直接实体时保留温和平方根衰减，保障 2 轮指代消解；
      // - 其余情况严格按长度衰减，避免超长酒馆 AI 正文（数千字）注入数千无关 n-gram 淹没用户本轮核心词。
      const lengthDamp = Math.min(1, 60 / Math.max(60, turnText.length));
      const bm25TurnFactor = hasCoreferenceCue
        ? pureCoreferenceBoost
          ? 0.65 * Math.max(0.18, Math.sqrt(lengthDamp))
          : 0.34 * lengthDamp
        : 0.28 * lengthDamp;
      const bm25TurnWeight = Number((turnWeight * bm25TurnFactor).toFixed(4));

      if (bm25TurnWeight > 0) {
        const turnTokens = tokenizeTextForBm25_ACU(turnText, pool, { excludeEntitySpans: true });
        for (const token of turnTokens) {
          mergeWeightMax_ACU(bm25TermWeights, token, bm25TurnWeight);
        }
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
  // 当本轮无直接实体/概念/指代信号（recentScale=0.2）时，限制多条近轮弱边叠加的图谱目标权重上限，
  // 使其与近轮实体权重（<= 0.09）保持同一量级，防止堆叠后反向抬高图谱通道分母占比或误穿透门控。
  const maxGraphTargetWeight = hasDirectSignal ? 1.2 : Math.min(1.2, recentScale * 0.45);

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
    recentScale,
    hasCoreferenceCue,
    isLowInformationChitchat,
    activeChannels,
    intent,
    hasTemporalRetrospectiveCue,
  };
}
