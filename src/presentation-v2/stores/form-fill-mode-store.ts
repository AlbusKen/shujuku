/**
 * form-fill-mode-store — 填表模式页的视图状态。
 *
 * selectedMode 是当前对话的模式：对话记录优先，未记录时回落偏好模式（service 层 fill-mode-chat-record）。
 * 偏好模式（五角星）与经典/向量/混合算法参数的权威来源是 globalMeta.formFillPreferencesGlobal。
 * 本 store 只做读写代理，不另存副本；保存失败时回读权威存储并暴露 saveError。
 */
import { defineStore } from 'pinia';
import {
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
  preferredMode: FillMode;
  profiles: FormFillProfiles;
  saveError: string | null;
  backfillProgressText: string | null;
  switching: boolean;
  retryingClassic: boolean;
  retryingHybridAlgo: boolean;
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

function readState(): Omit<FormFillModeState, 'switching' | 'saveError' | 'backfillProgressText' | 'retryingClassic' | 'retryingHybridAlgo'> {
  const current = resolveCurrentChatFillMode_ACU();
  const { preferences } = current.preferences;
  return {
    selectedMode: current.mode,
    modeSource: current.source,
    recordStatus: current.recordStatus,
    classicReadiness: getClassicReadinessForCurrentChat_ACU(),
    hybridAlgoReadiness: getHybridAlgoReadinessForCurrentChat_ACU(),
    preferredMode: preferences.selectedMode,
    profiles: {
      classic: { ...preferences.classic },
      vector: { ...preferences.vector },
      hybridAlgo: { ...preferences.hybridAlgo },
    },
  };
}


export const useFormFillModeStore = defineStore('acu-v2-form-fill-mode', {
  state: (): FormFillModeState => ({
    ...readState(),
    saveError: null,
    backfillProgressText: null,
    switching: false,
    retryingClassic: false,
    retryingHybridAlgo: false,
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

export const FORM_FILL_MODE_OPTIONS: Array<{ value: FillMode; label: string }> = [
  { value: 'classic', label: FILL_MODE_INTROS.classic.label },
  { value: 'vector', label: FILL_MODE_INTROS.vector.label },
  { value: 'llm', label: FILL_MODE_INTROS.llm.label },
  { value: 'crossfire', label: FILL_MODE_INTROS.crossfire.label },
  { value: 'hybrid_algo', label: FILL_MODE_INTROS.hybrid_algo.label },
];
