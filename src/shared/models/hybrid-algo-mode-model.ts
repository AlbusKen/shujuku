import type { SheetExportConfig_ACU } from './table-data';

/** 混合算法召回模式在纪要表自动追加的显示列名 */
export const HYBRID_ALGO_RECALL_COLUMN_NAME_ACU = '召回标签';
/** 混合算法召回模式在纪要表 SQLite DDL 中对应的物理列名 */
export const HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU = 'recall_tags';
/** 纪要表召回标签列的兼容表头/SQL 别名 */
export const HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU = [
  '召回标签',
  '召回锚点',
  'recall_tags',
] as const;

/** 聊天独立持久化容器字段：当前隔离作用域下的混合算法模式启用状态与归档 */
export const HYBRID_ALGO_MODE_SCOPED_FIELD_ACU = 'hybridAlgoModeByIsolationKey';
/** 聊天独立持久化容器字段：半完成启用事务的崩溃恢复暂存区 */
export const HYBRID_ALGO_PENDING_ENABLE_FIELD_ACU = 'hybridAlgoPendingEnableByIsolationKey';

/** 默认召回参数常量 */
export const HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU = 20;
export const HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU = 2;
/** 近期固定窗口默认跳过的最新纪要条数（最新 1 条已有完整对话上下文，仍参与正常打分竞争） */
export const HYBRID_ALGO_RECENT_SKIP_LATEST_DEFAULT_ACU = 1;
export const HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU = 0.18;
export const HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU = 0.78;
export const HYBRID_ALGO_RECENCY_HALF_LIFE_DEFAULT_ACU = 25;
/** 召回标签补充的默认自动重试次数与允许范围 */
export const HYBRID_ALGO_BACKFILL_MAX_RETRIES_DEFAULT_ACU = 2;
export const HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU = 0;
export const HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU = 10;

/** 全局填表模式偏好中的混合算法召回配置块 */
export interface HybridAlgoPreferencesConfig_ACU {
  /** 保留相关纪要条数（默认 20，范围 1~200）；有效纪要行数 <= 此值时全量保留 */
  resultCount: number;
  /** 近期固定保留条数（默认 2，范围 0~50；默认跳过最新 1 条，保底倒数第 2~N+1 条） */
  recentFixedCount: number;
  /** 相关性最低门槛 R（默认 0.18，范围 0~1） */
  minRelevance: number;
  /** 同质去重 MMR 惩罚系数（默认 0.78，范围 0.3~1.0） */
  mmrPenalty: number;
  /** 时效平滑半衰期行数（默认 25，范围 1~500） */
  recencyHalfLifeRows: number;
  /** 召回标签补充单批自动重试次数（默认 2，范围 0~10） */
  backfillMaxRetries?: number;
}

/** 启用混合算法召回模式前保存的模板与导出配置归档 */
export interface HybridAlgoModeArchive_ACU {
  chronicleExportConfig?: SheetExportConfig_ACU;
  templateScope?: unknown;
  templateScopeWasAbsent?: boolean;
  /** 启用正式模板提交后记录的作用域模板文本，用于停用前检测用户二次修改。 */
  enabledTemplateStr?: string;
}

/** 单隔离作用域下的混合算法模式持久化状态 */
export interface HybridAlgoModeState_ACU {
  enabled: boolean;
  enabledAt: number;
  chronicleSheetKey: string;
  recallColumnAdded: boolean;
  archive?: HybridAlgoModeArchive_ACU;
}

/** 切入混合算法模式前的守卫检查结果 */
export interface HybridAlgoModeEnableCheck_ACU {
  canEnable: boolean;
  chronicleRowCount: number;
  chronicleSheetKey?: string;
  reason?:
    | 'zero_layer_active_locked'
    | 'table_not_loaded'
    | 'chronicle_not_found'
    | 'chronicle_not_empty';
}

const NORMALIZED_RECALL_COLUMN_ALIASES_ACU = new Set<string>(
  [
    ...HYBRID_ALGO_RECALL_COLUMN_ALIASES_ACU,
    HYBRID_ALGO_RECALL_COLUMN_NAME_ACU,
    HYBRID_ALGO_RECALL_COLUMN_SQL_NAME_ACU,
  ].map((item) => item.replace(/\s+/g, '').toLowerCase()),
);

/**
 * 纯函数判断给定表头名或 SQL 物理列名是否属于混合算法召回标签列。
 */
export function isHybridAlgoRecallTagColumn_ACU(header?: unknown, sqlName?: unknown): boolean {
  const candidates = [header, sqlName];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().replace(/\s+/g, '').toLowerCase();
    if (normalized && NORMALIZED_RECALL_COLUMN_ALIASES_ACU.has(normalized)) {
      return true;
    }
  }
  return false;
}
