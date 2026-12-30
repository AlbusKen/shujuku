/**
 * form-fill-mode-store — 填表模式页的视图状态。
 *
 * selectedMode 是当前对话的模式：对话记录优先，未记录时回落偏好模式（service 层 fill-mode-chat-record）。
 * 偏好模式（五角星）与经典/向量/混合算法参数的权威来源是 globalMeta.formFillPreferencesGlobal。
 * 本 store 只做读写代理，不另存副本；保存失败时回读权威存储并暴露 saveError。
 */
import { defineStore } from 'pinia';
import {
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_DEFAULT_ACU,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU,
  HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU,
  HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU,
  HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU,
  HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU,
  HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU,
  saveFillModePreferences_ACU,
  VECTOR_CANDIDATE_LIMIT_DEFAULT_ACU,
  VECTOR_MIN_SCORE_DEFAULT_ACU,
  VECTOR_RESULT_COUNT_DEFAULT_ACU,
  type FillMode_ACU,
  type FillModePreferences_ACU,
  type HybridAlgoPreferencesConfig_ACU,
} from '../../service/fill-mode/fill-mode-preferences';
import {
  inspectHybridAlgoRecallTagHealth_ACU,
  type HybridAlgoRecallTagHealth_ACU,
} from '../../service/fill-mode/recall-tag-health';
import {
  runHybridAlgoRecallTagMaintenanceBackfill_ACU,
  type HybridAlgoRecallTagMaintenanceOptions_ACU,
  type HybridAlgoRecallTagMaintenanceResult_ACU,
} from '../../service/fill-mode/fill-mode-backfill';
import {
  resolveCurrentChatFillMode_ACU,
  type ChatFillModeSource_ACU,
  type ChatFillModeRecordStatus_ACU,
} from '../../service/fill-mode/fill-mode-chat-record';
import {
  setCurrentChatFillMode_ACU,
  type SetChatFillModeOptions_ACU,
  type SetChatFillModeResult_ACU,
} from '../../service/fill-mode/fill-mode-chat-switch';
import {
  getClassicReadinessForCurrentChat_ACU,
  getHybridAlgoReadinessForCurrentChat_ACU,
  retryClassicEnableForCurrentChat_ACU,
  retryHybridAlgoEnableForCurrentChat_ACU,
  type ClassicReadiness_ACU,
  type HybridAlgoReadiness_ACU,
} from '../../service/fill-mode/fill-mode-reconcile';
import {
  HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU,
  HYBRID_ALGO_DECISION_DEFAULT_COARSE_THRESHOLD_ACU,
  HYBRID_ALGO_DECISION_DEFAULT_FINE_TOP_K_ACU,
  HYBRID_ALGO_DECISION_DEFAULT_MIN_SCORE_ACU,
  HYBRID_ALGO_DECISION_DEFAULT_TIMEOUT_MS_ACU,
  HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU,
  HYBRID_ALGO_DECISION_MAX_COARSE_THRESHOLD_ACU,
  HYBRID_ALGO_DECISION_MAX_FINE_TOP_K_ACU,
  HYBRID_ALGO_DECISION_MAX_TIMEOUT_MS_ACU,
  HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU,
  HYBRID_ALGO_DECISION_MIN_COARSE_THRESHOLD_ACU,
  HYBRID_ALGO_DECISION_MIN_FINE_TOP_K_ACU,
  HYBRID_ALGO_DECISION_MIN_SCORE_LOWER_ACU,
  HYBRID_ALGO_DECISION_MIN_SCORE_UPPER_ACU,
  HYBRID_ALGO_DECISION_MIN_TIMEOUT_MS_ACU,
  readHybridAlgoDecisionScoringConfig_ACU,
  saveHybridAlgoDecisionScoringConfig_ACU,
  type HybridAlgoDecisionProtocol_ACU,
  type HybridAlgoDecisionScoringConfig_ACU,
  type HybridAlgoDecisionTransportMode_ACU,
} from '../../service/hybrid-algo-recall/decision-model-config';
import { FILL_MODE_INTROS } from '../copy/fill-mode-copy';

export type FillMode = FillMode_ACU;

export interface FormFillProfiles {
  classic: FillModePreferences_ACU['classic'];
  vector: FillModePreferences_ACU['vector'];
  hybridAlgo: HybridAlgoPreferencesConfig_ACU;
}

interface FormFillModeState {
  selectedMode: FillMode;
  modeSource: ChatFillModeSource_ACU;
  recordStatus: ChatFillModeRecordStatus_ACU;
  /** 经典表格就绪状态：当前模式为经典时反映飞行开关是否已补完，非经典为 not_classic。 */
  classicReadiness: ClassicReadiness_ACU;
  /** 混合算法召回就绪状态：当前模式为混合算法时反映纪要表加列是否已补完，非混合算法为 not_hybrid_algo。 */
  hybridAlgoReadiness: HybridAlgoReadiness_ACU;
  /** 混合算法召回标签完整性统计（只读快照）。 */
  hybridAlgoTagHealth: HybridAlgoRecallTagHealth_ACU;
  preferredMode: FillMode;
  profiles: FormFillProfiles;
  /** 混合算法模式下可选的 Gemini Decisions API 两阶段评分配置（独立持久化，默认关闭） */
  decisionScoring: HybridAlgoDecisionScoringConfig_ACU;
  saveError: string | null;
  backfillProgressText: string | null;
  recallTagMaintenanceMessage: string | null;
  recallTagMaintenanceKind: 'info' | 'success' | 'warning' | 'error';
  switching: boolean;
  retryingClassic: boolean;
  retryingHybridAlgo: boolean;
  backfillingRecallTags: boolean;
}

function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

function clampRange(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function clampScore(value: unknown, fallback: number): number {
  return clampRange(value, fallback, 0, 1);
}

function readState(): Omit<
  FormFillModeState,
  'switching' | 'saveError' | 'backfillProgressText' | 'recallTagMaintenanceMessage' | 'recallTagMaintenanceKind' | 'retryingClassic' | 'retryingHybridAlgo' | 'backfillingRecallTags'
> {
  const current = resolveCurrentChatFillMode_ACU();
  const { preferences } = current.preferences;
  return {
    selectedMode: current.mode,
    modeSource: current.source,
    recordStatus: current.recordStatus,
    classicReadiness: getClassicReadinessForCurrentChat_ACU(),
    hybridAlgoReadiness: getHybridAlgoReadinessForCurrentChat_ACU(),
    hybridAlgoTagHealth: inspectHybridAlgoRecallTagHealth_ACU(),
    preferredMode: preferences.selectedMode,
    profiles: {
      classic: { ...preferences.classic },
      vector: { ...preferences.vector },
      hybridAlgo: { ...preferences.hybridAlgo },
    },
    decisionScoring: { ...readHybridAlgoDecisionScoringConfig_ACU().config },
  };
}


export const useFormFillModeStore = defineStore('acu-v2-form-fill-mode', {
  state: (): FormFillModeState => ({
    ...readState(),
    saveError: null,
    backfillProgressText: null,
    recallTagMaintenanceMessage: null,
    recallTagMaintenanceKind: 'info',
    switching: false,
    retryingClassic: false,
    retryingHybridAlgo: false,
    backfillingRecallTags: false,
  }),
  actions: {
    /** 切换当前对话的模式；被拒绝时不改动视图，由调用方提示原因。 */
    async selectMode(mode: FillMode, options: SetChatFillModeOptions_ACU = {}): Promise<SetChatFillModeResult_ACU> {
      this.switching = true;
      this.backfillProgressText = null;
      try {
        const effectiveOptions = options.confirmBackfill === true && !options.onBackfillProgress
          ? {
            ...options,
            onBackfillProgress: (progress: { message: string }) => {
              this.backfillProgressText = progress.message;
            },
          }
          : options;
        const result = await setCurrentChatFillMode_ACU(mode, effectiveOptions);
        return result;
      } finally {
        // 包括抛错在内，始终回读实际状态。
        this.refresh();
        this.backfillProgressText = null;
        this.switching = false;
      }
    },
    /** 经典模式未就绪时手动重新启用；结果以回读的就绪状态为准。 */
    async retryClassicEnable(): Promise<ClassicReadiness_ACU> {
      if (this.retryingClassic) return this.classicReadiness;
      this.retryingClassic = true;
      try {
        return await retryClassicEnableForCurrentChat_ACU();
      } finally {
        this.refresh();
        this.retryingClassic = false;
      }
    },
    /** 混合算法召回模式未就绪时手动重新启用；结果以回读的就绪状态为准。 */
    async retryHybridAlgoEnable(): Promise<HybridAlgoReadiness_ACU> {
      if (this.retryingHybridAlgo) return this.hybridAlgoReadiness;
      this.retryingHybridAlgo = true;
      try {
        return await retryHybridAlgoEnableForCurrentChat_ACU();
      } finally {
        this.refresh();
        this.retryingHybridAlgo = false;
      }
    },
    /** 五角星：设置新对话的偏好模式（全局保存），不改动当前对话已记录的模式。 */
    setPreferredMode(mode: FillMode): void {
      if (mode === this.preferredMode) return;
      this.preferredMode = mode;
      this.persistPreferences();
      this.refresh();
    },
    setClassicRecentChronicleRows(value: number): void {
      this.profiles.classic.recentChronicleRows = clampInteger(value, 15, 1, 200);
      this.persistPreferences();
    },
    setVectorResultCount(value: number): void {
      this.profiles.vector.resultCount = clampInteger(value, VECTOR_RESULT_COUNT_DEFAULT_ACU, 1, 1000);
      this.persistPreferences();
    },
    setVectorMinScore(value: number): void {
      this.profiles.vector.minScore = clampScore(value, VECTOR_MIN_SCORE_DEFAULT_ACU);
      this.persistPreferences();
    },
    setVectorCandidateLimit(value: number): void {
      this.profiles.vector.candidateLimit = clampInteger(value, VECTOR_CANDIDATE_LIMIT_DEFAULT_ACU, 1, 5000);
      this.persistPreferences();
    },
    setHybridAlgoResultCount(value: number): void {
      this.profiles.hybridAlgo.resultCount = clampInteger(value, HYBRID_ALGO_RESULT_COUNT_DEFAULT_ACU, 1, 200);
      this.persistPreferences();
    },
    setHybridAlgoRecentFixedCount(value: number): void {
      this.profiles.hybridAlgo.recentFixedCount = clampInteger(value, HYBRID_ALGO_RECENT_FIXED_DEFAULT_ACU, 0, 50);
      this.persistPreferences();
    },
    setHybridAlgoMinRelevance(value: number): void {
      this.profiles.hybridAlgo.minRelevance = clampRange(value, HYBRID_ALGO_MIN_RELEVANCE_DEFAULT_ACU, 0, 1);
      this.persistPreferences();
    },
    setHybridAlgoMmrPenalty(value: number): void {
      this.profiles.hybridAlgo.mmrPenalty = clampRange(value, HYBRID_ALGO_MMR_PENALTY_DEFAULT_ACU, 0.3, 1.0);
      this.persistPreferences();
    },
    setHybridAlgoBackfillMaxRetries(value: number): void {
      this.profiles.hybridAlgo.backfillMaxRetries = clampInteger(
        value,
        HYBRID_ALGO_BACKFILL_MAX_RETRIES_DEFAULT_ACU,
        HYBRID_ALGO_BACKFILL_MAX_RETRIES_MIN_ACU,
        HYBRID_ALGO_BACKFILL_MAX_RETRIES_MAX_ACU,
      );
      this.persistPreferences();
    },
    persistDecisionScoringPatch(patch: Partial<HybridAlgoDecisionScoringConfig_ACU>): void {
      const result = saveHybridAlgoDecisionScoringConfig_ACU(patch);
      if (!('error' in result)) {
        this.decisionScoring = { ...result.config };
        this.saveError = null;
        return;
      }
      this.decisionScoring = { ...readHybridAlgoDecisionScoringConfig_ACU().config };
      this.saveError = result.error;
    },
    setHybridAlgoDecisionEnabled(enabled: boolean): void {
      this.persistDecisionScoringPatch({ enabled: Boolean(enabled) });
    },
    setHybridAlgoDecisionProtocol(protocol: string): void {
      const normalized: HybridAlgoDecisionProtocol_ACU = protocol === 'openai' ? 'openai' : 'gemini';
      this.persistDecisionScoringPatch({ protocol: normalized });
    },
    setHybridAlgoDecisionTransportMode(mode: string): void {
      const normalized: HybridAlgoDecisionTransportMode_ACU = mode === 'host_proxy' ? 'host_proxy' : 'direct';
      this.persistDecisionScoringPatch({ transportMode: normalized });
    },
    setHybridAlgoDecisionEndpoint(endpoint: string | number): void {
      this.persistDecisionScoringPatch({ endpoint: String(endpoint ?? '').trim() });
    },
    setHybridAlgoDecisionApiKey(apiKey: string | number): void {
      this.persistDecisionScoringPatch({ apiKey: String(apiKey ?? '').trim() });
    },
    setHybridAlgoDecisionModel(model: string | number): void {
      this.persistDecisionScoringPatch({ model: String(model ?? '').trim() });
    },
    setHybridAlgoDecisionMinScore(value: string | number): void {
      const clamped = clampRange(
        value,
        HYBRID_ALGO_DECISION_DEFAULT_MIN_SCORE_ACU,
        HYBRID_ALGO_DECISION_MIN_SCORE_LOWER_ACU,
        HYBRID_ALGO_DECISION_MIN_SCORE_UPPER_ACU,
      );
      this.persistDecisionScoringPatch({ minScore: Math.round(clamped * 100) / 100 });
    },
    setHybridAlgoDecisionTimeoutSec(seconds: string | number): void {
      const minSec = Math.round(HYBRID_ALGO_DECISION_MIN_TIMEOUT_MS_ACU / 1000);
      const maxSec = Math.round(HYBRID_ALGO_DECISION_MAX_TIMEOUT_MS_ACU / 1000);
      const defaultSec = Math.round(HYBRID_ALGO_DECISION_DEFAULT_TIMEOUT_MS_ACU / 1000);
      const clampedSec = clampInteger(seconds, defaultSec, minSec, maxSec);
      this.persistDecisionScoringPatch({ timeoutMs: clampedSec * 1000 });
    },
    setHybridAlgoDecisionCoarseThreshold(value: string | number): void {
      const clamped = clampInteger(
        value,
        HYBRID_ALGO_DECISION_DEFAULT_COARSE_THRESHOLD_ACU,
        HYBRID_ALGO_DECISION_MIN_COARSE_THRESHOLD_ACU,
        HYBRID_ALGO_DECISION_MAX_COARSE_THRESHOLD_ACU,
      );
      this.persistDecisionScoringPatch({ coarseThreshold: clamped });
    },
    setHybridAlgoDecisionFineTopK(value: string | number): void {
      const clamped = clampInteger(
        value,
        HYBRID_ALGO_DECISION_DEFAULT_FINE_TOP_K_ACU,
        HYBRID_ALGO_DECISION_MIN_FINE_TOP_K_ACU,
        HYBRID_ALGO_DECISION_MAX_FINE_TOP_K_ACU,
      );
      this.persistDecisionScoringPatch({ fineTopK: clamped });
    },
    setHybridAlgoDecisionBatchConcurrency(value: string | number): void {
      const clamped = clampInteger(
        value,
        HYBRID_ALGO_DECISION_DEFAULT_BATCH_CONCURRENCY_ACU,
        HYBRID_ALGO_DECISION_MIN_BATCH_CONCURRENCY_ACU,
        HYBRID_ALGO_DECISION_MAX_BATCH_CONCURRENCY_ACU,
      );
      this.persistDecisionScoringPatch({ batchConcurrency: clamped });
    },
    /** 主动刷新召回标签完整性统计并给出状态摘要。 */
    checkHybridAlgoRecallTagHealth(): HybridAlgoRecallTagHealth_ACU {
      const health = inspectHybridAlgoRecallTagHealth_ACU();
      this.hybridAlgoTagHealth = health;
      if (!health.available) {
        this.recallTagMaintenanceKind = 'info';
        this.recallTagMaintenanceMessage = '当前对话未加载纪要表，无法检查召回标签。';
      } else if (!health.hasRecallTagColumn) {
        this.recallTagMaintenanceKind = 'warning';
        this.recallTagMaintenanceMessage = `「${health.chronicleSheetName}」尚未包含「召回标签」列，请先完成混合算法模式就绪启用。`;
      } else if (health.totalRows === 0) {
        this.recallTagMaintenanceKind = 'info';
        this.recallTagMaintenanceMessage = `「${health.chronicleSheetName}」当前暂无纪要行。`;
      } else if (health.missingCount === 0) {
        this.recallTagMaintenanceKind = 'success';
        this.recallTagMaintenanceMessage = `检查通过：共 ${health.totalRows} 条纪要，有效召回标签 ${health.validCount} 条，无缺失。`;
      } else {
        this.recallTagMaintenanceKind = 'warning';
        this.recallTagMaintenanceMessage = `发现 ${health.missingCount} 条缺失或无效召回标签（共 ${health.totalRows} 条纪要，有效 ${health.validCount} 条），可点击一键补齐。`;
      }
      return health;
    },
    /** 在混合算法模式下直接一键补齐缺失/无效召回标签（支持分批落盘与失败后续传）。 */
    async runHybridAlgoRecallTagMaintenance(
      options: HybridAlgoRecallTagMaintenanceOptions_ACU = {},
    ): Promise<HybridAlgoRecallTagMaintenanceResult_ACU> {
      if (this.backfillingRecallTags) {
        return {
          ok: false,
          partialSaved: false,
          savedCount: 0,
          filledCount: 0,
          remainingMissingCount: this.hybridAlgoTagHealth.missingCount,
          totalTargetCount: this.hybridAlgoTagHealth.missingCount,
          completedBatches: 0,
          totalBatches: 0,
          health: this.hybridAlgoTagHealth,
          error: '已有召回标签补齐任务正在进行中。',
        };
      }
      this.backfillingRecallTags = true;
      this.backfillProgressText = null;
      this.recallTagMaintenanceMessage = null;
      try {
        const result = await runHybridAlgoRecallTagMaintenanceBackfill_ACU({
          ...options,
          maxRetries: options.maxRetries ?? this.profiles.hybridAlgo.backfillMaxRetries,
          onProgress: (progress) => {
            this.backfillProgressText = progress.message;
            options.onProgress?.(progress);
          },
        });
        if (result.ok) {
          this.recallTagMaintenanceKind = 'success';
          this.recallTagMaintenanceMessage = result.savedCount > 0
            ? `补齐完成：已保存 ${result.savedCount} 条召回标签，当前 ${result.health.validCount}/${result.health.totalRows} 条有效。`
            : `所有 ${result.health.totalRows} 条纪要的召回标签均已完整，无需补齐。`;
        } else if (result.partialSaved) {
          this.recallTagMaintenanceKind = 'warning';
          this.recallTagMaintenanceMessage = `已保留并保存 ${result.savedCount} 条召回标签，剩余 ${result.remainingMissingCount} 条缺失，可再次点击继续补齐（原因：${result.error || '未知错误'}）。`;
        } else {
          this.recallTagMaintenanceKind = 'error';
          this.recallTagMaintenanceMessage = `召回标签补齐失败：${result.error || '未知错误'}`;
        }
        return result;
      } finally {
        this.refresh();
        this.backfillProgressText = null;
        this.backfillingRecallTags = false;
      }
    },
    persistPreferences(): void {
      const result = saveFillModePreferences_ACU({
        schemaVersion: 1,
        selectedMode: this.preferredMode,
        classic: { ...this.profiles.classic },
        vector: { ...this.profiles.vector },
        hybridAlgo: { ...this.profiles.hybridAlgo },
      });
      if (!('error' in result)) {
        this.saveError = null;
        return;
      }
      this.refresh();
      this.saveError = result.error;
    },
    refresh(): void {
      Object.assign(this, readState());
    },
  },
});

export const DECISION_PROTOCOL_OPTIONS: Array<{ value: HybridAlgoDecisionProtocol_ACU; label: string }> = [
  { value: 'gemini', label: 'Google Gemini Decisions (/v1beta/decisions)' },
  { value: 'openai', label: 'OpenAI-compatible Decisions (/v1/decisions，兼容 Nace Drex)' },
];

export const DECISION_TRANSPORT_OPTIONS: Array<{ value: HybridAlgoDecisionTransportMode_ACU; label: string }> = [
  { value: 'direct', label: '前端直连（默认）' },
  { value: 'host_proxy', label: '酒馆宿主代理（CORS Proxy /proxy/）' },
];

export const FORM_FILL_MODE_OPTIONS: Array<{ value: FillMode; label: string }> = [
  { value: 'classic', label: FILL_MODE_INTROS.classic.label },
  { value: 'vector', label: FILL_MODE_INTROS.vector.label },
  { value: 'llm', label: FILL_MODE_INTROS.llm.label },
  { value: 'crossfire', label: FILL_MODE_INTROS.crossfire.label },
  { value: 'hybrid_algo', label: FILL_MODE_INTROS.hybrid_algo.label },
];
