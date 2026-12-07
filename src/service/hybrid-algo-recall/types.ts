import type { TableDataObject_ACU } from '../../shared/models/table-data';

export type PoolConfidenceTier_ACU = 'verified' | 'trusted' | 'provisional';

export type ConfidencePoolEntityCategory_ACU =
  | 'person'
  | 'location'
  | 'faction'
  | 'item'
  | 'event'
  | 'other';

export type ConfidencePoolEntitySource_ACU = 'table_hard' | 'fill_ai' | 'merged';

export type ChronicleSalienceLevel_ACU = 'milestone' | 'high' | 'normal' | 'low';

export type RecallTagEntityRole_ACU = 'focal' | 'secondary';

export type RecallTagHookStatus_ACU = 'open' | 'resolved';

export type HybridAlgoQueryIntent_ACU =
  | 'chitchat'
  | 'multi_entity'
  | 'temporal_retrospective'
  | 'abstract_zero_entity'
  | 'standard';

export interface ConfidencePoolEntity_ACU {
  /** 规范实体键，如 "ent:林建国" */
  id: string;
  /** 规范展示名 */
  canonical: string;
  category: ConfidencePoolEntityCategory_ACU;
  /** 归并别名（不含 canonical 自身） */
  aliases: string[];
  /** 置信度 [0, 1] */
  confidence: number;
  tier: PoolConfidenceTier_ACU;
  source: ConfidencePoolEntitySource_ACU;
  /** 在有效纪要行中的累计提及次数 */
  mentionCount: number;
  /** 出现该实体的独立纪要行数 */
  df: number;
  /** 基于有效纪要行计算的平滑 IDF */
  idf: number;
  lastSeenRowOrder: number;
  sourceTables?: string[];
}

export interface ConfidencePoolConcept_ACU {
  /** 规范概念键，如 "concept:伤病救治" */
  id: string;
  label: string;
  /** 概念下属高置信词汇/触发词 */
  terms: string[];
  /** 置信度 [0, 1] */
  confidence: number;
  tier: PoolConfidenceTier_ACU;
  /** 是否来自 10 组跨题材基础概念槽 */
  isBaseSlot: boolean;
  mentionCount: number;
  df: number;
  idf: number;
}

export interface ConfidencePoolEdge_ACU {
  /** 起点规范实体或概念 ID（ent:... 或 concept:...） */
  sourceId: string;
  /** 终点规范实体或概念 ID（ent:... 或 concept:...） */
  targetId: string;
  targetKind: 'entity' | 'concept';
  /** 共同出现的有效纪要行数（严格 >= 2） */
  cooccurrenceCount: number;
  /** 正向点互信息（严格 > 0） */
  pmi: number;
  /** 归一化后的正向边权 (0, 1] */
  weight: number;
}

export interface ConfidencePoolSnapshot_ACU {
  fingerprint: string;
  chronicleRowCount: number;
  entitiesById: Map<string, ConfidencePoolEntity_ACU>;
  /** 归一化表层词（小写）-> 规范实体 ID */
  aliasToEntityId: Map<string, string>;
  /** 按长度降序排列的实体表层词（用于最长匹配） */
  sortedEntitySurfaces: string[];
  /** 首字符索引，加速实体最长匹配 */
  entitySurfacesByFirstChar: Map<string, string[]>;
  conceptsById: Map<string, ConfidencePoolConcept_ACU>;
  /** 归一化概念触发词 -> 规范概念 ID 列表 */
  termToConceptIds: Map<string, string[]>;
  /** 按长度降序排列的概念触发词 */
  sortedConceptTerms: string[];
  /** 首字符索引，加速概念匹配 */
  conceptTermsByFirstChar: Map<string, string[]>;
  /** 1-hop 正向 PMI 共现图：实体(Top-8) / 概念(Top-12) 双向邻接边 */
  cooccurrenceEdges: Map<string, ConfidencePoolEdge_ACU[]>;
  /** 每条纪要行解析后的规范化召回元数据（按 rowId 索引） */
  rowMetaByRowId: Map<string, ChronicleRecallMeta_ACU>;
  /** v3：规范编码索引（大写）-> rowId 映射（用于因果前驱编码防幻觉校验） */
  codeToRowId?: Map<string, string>;
  /** v3：事件线索线 ID（arc:<name>）-> 关联 rowId 列表 */
  arcThreadRowIds?: Map<string, string[]>;
  /** v3：显式因果前驱图（rowId -> 前驱 rowId[]，已去自指与幻觉） */
  causalPrevRowIdsByRowId?: Map<string, string[]>;
  /** v3：显式因果后继图（rowId -> 后继 rowId[]） */
  causalNextRowIdsByRowId?: Map<string, string[]>;
}

export interface ParsedRecallTagEntity_ACU {
  canonical: string;
  aliases: string[];
  /** v3 可选：主/次焦点角色标注（[主]/[次] 或 主:/辅:） */
  role?: RecallTagEntityRole_ACU;
}

export interface ParsedRecallTag_ACU {
  entities: ParsedRecallTagEntity_ACU[];
  concepts: string[];
  salience: ChronicleSalienceLevel_ACU | null;
  openHooks: string[];
  freeTerms: string[];
  hasStructuredFormat: boolean;
  /** v3 可选：显式因果前驱编码列表（大写去重，如 AM0012） */
  causalPrevCodes?: string[];
  /** v3 可选：事件线索线 / 剧情线名称列表 */
  arcThreads?: string[];
  /** v3 可选：暗指 / 潜台词 / 隐喻线索词 */
  subtextCues?: string[];
  /** v3 可选：伏笔状态（open / resolved） */
  hookStatus?: RecallTagHookStatus_ACU | null;
}

export interface ChronicleRecallMeta_ACU {
  rowId: string;
  indexCode: string;
  /** 规范实体 ID 列表（含标签与正文命中） */
  entities: string[];
  /** 显式出现在召回标签或地点列中的高权重实体 ID 集合 */
  explicitEntities: string[];
  /** v3：实体主/次焦点角色映射（entityId -> 'focal' | 'secondary'） */
  entityRoles?: Record<string, RecallTagEntityRole_ACU>;
  /** 在本行发现的别名映射 entityId -> aliases */
  aliases: Record<string, string[]>;
  /** 规范概念 ID 列表（含标签与正文命中） */
  concepts: string[];
  /** 显式出现在召回标签中的概念 ID 集合 */
  explicitConcepts: string[];
  salience: ChronicleSalienceLevel_ACU;
  openHooks: string[];
  /** v3：伏笔闭合状态（已回收则不再享受未闭合先验加分） */
  hookStatus?: RecallTagHookStatus_ACU | null;
  /** v3：经语料校验并过滤自指/幻觉后的显式因果前驱编码 */
  causalPrevCodes?: string[];
  /** v3：规范事件线索线 ID 列表（arc:<name>） */
  arcThreads?: string[];
  /** v3：暗指 / 潜台词线索词 */
  subtextCues?: string[];
  hasRecallTag: boolean;
  schemaVersion: 1;
}

export interface ExtractedHardEntity_ACU {
  canonical: string;
  aliases: string[];
  category: ConfidencePoolEntityCategory_ACU;
  sourceTableName: string;
}

export interface ExtractedChronicleRow_ACU {
  rowId: string;
  /** 纪要表内的 0 基物理行序（独立于 parsedDay） */
  rowOrder: number;
  indexCode: string;
  timeSpan: string;
  /** 从时间跨度解析出的逻辑天数（第N天或 YYYY-MM-DD 纪元天），无法解析时为 null */
  parsedDay: number | null;
  location: string;
  summary: string;
  chronicleText: string;
  keyDialogue: string;
  rawRecallTags: string;
  parsedRecallTags: ParsedRecallTag_ACU;
  rawRow: (string | null)[];
}

export interface ExtractedTableCorpus_ACU {
  chronicleSheetKey: string | null;
  chronicleSheetName: string;
  headerRow: string[];
  recallTagColIndex: number;
  rows: ExtractedChronicleRow_ACU[];
  hardEntities: ExtractedHardEntity_ACU[];
}

export interface HybridAlgoQueryTurn_ACU {
  role?: 'user' | 'assistant' | 'system' | string;
  text: string;
}

export interface HybridAlgoActiveChannels_ACU {
  entity: boolean;
  bm25: boolean;
  concept: boolean;
  graph: boolean;
}

export interface HybridAlgoQuery_ACU {
  currentInput: string;
  recentTurns: HybridAlgoQueryTurn_ACU[];
  locationHint: string;
  /** entityId -> 查询权重 */
  entityWeights: Map<string, number>;
  /** conceptId -> 查询权重 */
  conceptWeights: Map<string, number>;
  /** BM25 词条 -> 查询权重 */
  bm25TermWeights: Map<string, number>;
  /** 1-hop 共现扩散目标 ID（实体或概念） -> 权重 */
  graphTargetWeights: Map<string, number>;
  /** 用于可解释性追踪：targetId -> 触发扩散的边 */
  graphEdgesByTarget: Map<string, ConfidencePoolEdge_ACU[]>;
  /** 近 2 轮上下文门控系数（1.0 或 0.2） */
  recentScale: number;
  hasCoreferenceCue: boolean;
  isLowInformationChitchat: boolean;
  activeChannels: HybridAlgoActiveChannels_ACU;
  /** v3：0ms 通用查询意图路由结果 */
  intent?: HybridAlgoQueryIntent_ACU;
  /** v3：是否命中时间回溯/前后对比信号 */
  hasTemporalRetrospectiveCue?: boolean;
}

export interface HybridAlgoRecallWeights_ACU {
  entity: number;
  bm25: number;
  concept: number;
  graph: number;
}

export interface HybridAlgoRecallConfig_ACU {
  resultCount: number;
  recentFixedCount: number;
  minRelevance: number;
  minFinalScore?: number;
  mmrPenalty: number;
  mmrJaccardThreshold?: number;
  recencyHalfLifeRows: number;
  weights?: HybridAlgoRecallWeights_ACU;
  resonanceThreshold?: number;
  resonanceMultiplier?: number;
  bm25SaturationTau?: number;
  entityAlpha?: number;
  graphSaturationTau?: number;
}

export interface HybridAlgoRecallCandidateScore_ACU {
  rowId: string;
  indexCode: string;
  rowOrder: number;
  summary: string;
  /** 5 路正交打分 [0, 1] */
  entityScore: number;
  bm25Score: number;
  conceptScore: number;
  graphScore: number;
  priorScore: number;
  /** 查询激活通道掩码 */
  activeChannels: HybridAlgoActiveChannels_ACU;
  /** 自适应分母加权内容相关性 R [0, 1] */
  coreRelevance: number;
  /** 达到共振阈值的正交内容信号数量 */
  resonantChannelCount: number;
  /** 多路共振倍率（1.0 或 1.10） */
  resonanceMultiplier: number;
  /** 共振后相关性（封顶 1.0） */
  boostedRelevance: number;
  /** 未施加 MMR 惩罚的原始最终分 */
  rawFinalScore: number;
  /** MMR 软惩罚后的最终分 */
  finalScore: number;
  /** 累计 MMR 惩罚倍率 */
  mmrFactor: number;
  selected: boolean;
  selectionReason:
    | 'recent_fixed'
    | 'ranked'
    | 'below_threshold_all'
    | 'filtered_out'
    | 'cutoff';
  matchedEntityIds: string[];
  matchedConceptIds: string[];
  matchedGraphEdges: Array<{ sourceId: string; targetId: string; weight: number }>;
}

export interface HybridAlgoRecallResult_ACU {
  belowThreshold: boolean;
  totalRowCount: number;
  /** 最终选中的 rowId（按行序升序，便于注入与切灯） */
  selectedRowIds: string[];
  /** 最终选中的编码索引（按行序升序） */
  selectedIndexCodes: string[];
  /** 最终选中的纪要行对象（按行序升序） */
  selectedRows: ExtractedChronicleRow_ACU[];
  /** 近期固定窗口保留的 rowId（按行序升序） */
  recentFixedRowIds: string[];
  /** 通过打分与 MMR 选中的 rowId（严格按入选排名降序） */
  rankedRowIds: string[];
  /** 全部候选行的完整打分明细（按最终排序优先级排列） */
  candidates: HybridAlgoRecallCandidateScore_ACU[];
  poolFingerprint: string;
  query: HybridAlgoQuery_ACU;
  elapsedMs: number;
}

export interface RunHybridAlgoRecallInput_ACU {
  tableData: TableDataObject_ACU | Record<string, any> | null | undefined;
  currentInput: string;
  recentTurns?: HybridAlgoQueryTurn_ACU[];
  locationHint?: string;
  config?: Partial<HybridAlgoRecallConfig_ACU>;
  bypassPoolCache?: boolean;
}
