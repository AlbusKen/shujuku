/**
 * 格林推演、智能续写与界面功能开关（桌宠、气泡、功能页等）的对外读写入口。
 * 读取一律返回深拷贝；写入走各自现有的校验与保存路径，不绕过运行时。
 */
import { getContinuationRuntime_ACU } from '../../../service/continuation/continuation-runtime';
import type { ContinuationSettings_ACU } from '../../../service/continuation/model';
import {
  getContentReplaceMessageState_ACU,
  runManualContentReplace_ACU,
  switchContentReplaceVersion_ACU,
  type ContentReplaceMessageState_ACU,
  type RunManualContentReplaceResult_ACU,
} from '../../../service/chat/chat-service';
import {
  cancelContentOptimization_ACU,
  isContentOptimizationRunning_ACU,
  type ContentReplaceMode_ACU,
} from '../../../service/optimization/content-optimization';
import { setContentReplaceEnabledBySettings } from '../../../service/optimization/content-replace-gate';
import { settings_ACU } from '../../../service/runtime/state-manager';
import { saveSettings_ACU } from '../../../service/settings/settings-service';
import { setAutoUpdateEnabled_ACU } from '../../../service/settings/settings-write-service';
import {
  isIndependentModuleEnabled_ACU,
  setIndependentModuleEnabled_ACU,
  type IndependentModuleId_ACU,
} from '../../../service/settings/independent-modules-service';
import type { WorldSimulationSettings_ACU } from '../../../service/simulation/model';
import { getWorldSimulationRuntime_ACU } from '../../../service/simulation/simulation-runtime';
import { notifyNoticeSettingsChanged_ACU } from '../../../shared/notice-hub';
import { normalizeExcludeRules_ACU, normalizeExtractRules_ACU } from '../../../shared/utils';
import { confirmContentReplaceDiffDialog_ACU, showOptimizationDiff_ACU } from '../../components/optimization-ui/optimization-ui-diff';
import {
  hideOptimizationOverlay_ACU,
  hideOptimizationProgressToast_ACU,
  showOptimizationOverlay_ACU,
  showOptimizationProgressToast_ACU,
} from '../../components/optimization-ui/optimization-ui-overlay';
import { showToastr_ACU } from '../../theme/toast';

const clone_ACU = <T>(value: T): T => (value === null || value === undefined ? value : structuredClone(value));

/** 补丁只合并顶层键；嵌套对象（如 dynamics、projection）整体替换，再交给原有校验。 */
function mergeSettings_ACU<T extends object>(current: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('设置补丁必须是对象');
  return { ...structuredClone(current), ...structuredClone(patch as Partial<T>) };
}

/** 与仪表盘「高级设置」同一套缺省语义：值不是布尔时按这里的缺省处理。 */
const FEATURE_TOGGLE_DEFAULTS_ACU = {
  autoUpdateEnabled: true,
  silentModeEnabled: false,
  desktopPetEnabled: true,
  deskPetJokesEnabled: true,
  deskPetShowRealWork: false,
  continuationPageEnabled: true,
  worldSimulationPageEnabled: false,
  externalImportPageEnabled: true,
} as const;
export type FeatureToggleKey_ACU = keyof typeof FEATURE_TOGGLE_DEFAULTS_ACU;
const NOTICE_TOGGLES_ACU = new Set<string>(['silentModeEnabled', 'desktopPetEnabled', 'deskPetJokesEnabled', 'deskPetShowRealWork']);

const FEATURE_TOGGLE_TO_MODULE_ID_ACU: Partial<Record<FeatureToggleKey_ACU, IndependentModuleId_ACU>> = {
  desktopPetEnabled: 'deskPet',
  continuationPageEnabled: 'continuation',
  worldSimulationPageEnabled: 'worldSimulation',
  externalImportPageEnabled: 'externalImport',
};

function readFeatureToggles_ACU(): Record<FeatureToggleKey_ACU, boolean> {
  return Object.fromEntries(Object.entries(FEATURE_TOGGLE_DEFAULTS_ACU).map(([key, fallback]) => {
    const moduleId = FEATURE_TOGGLE_TO_MODULE_ID_ACU[key as FeatureToggleKey_ACU];
    if (moduleId) {
      return [key, isIndependentModuleEnabled_ACU(moduleId)];
    }
    const value = settings_ACU[key];
    return [key, typeof value === 'boolean' ? value : fallback];
  })) as Record<FeatureToggleKey_ACU, boolean>;
}

function setFeatureToggle_ACU(key: string, value: unknown): Record<FeatureToggleKey_ACU, boolean> {
  if (!Object.prototype.hasOwnProperty.call(FEATURE_TOGGLE_DEFAULTS_ACU, key)) {
    throw new RangeError(`不支持的功能开关：${key}；可用：${Object.keys(FEATURE_TOGGLE_DEFAULTS_ACU).join('、')}`);
  }
  if (typeof value !== 'boolean') throw new TypeError('功能开关的值必须是 true 或 false');
  const moduleId = FEATURE_TOGGLE_TO_MODULE_ID_ACU[key as FeatureToggleKey_ACU];
  if (moduleId) {
    const writeResult = setIndependentModuleEnabled_ACU(moduleId, value);
    if (writeResult.ok === false) {
      throw new Error(writeResult.error);
    }
    return readFeatureToggles_ACU();
  }
  if (key === 'autoUpdateEnabled') {
    setAutoUpdateEnabled_ACU(value);
  } else {
    settings_ACU[key] = value;
    saveSettings_ACU();
    if (NOTICE_TOGGLES_ACU.has(key)) notifyNoticeSettingsChanged_ACU();
  }
  return readFeatureToggles_ACU();
}

function createWorldSimulationApi_ACU() {
  const runtime = () => getWorldSimulationRuntime_ACU();
  const envelope = () => runtime().readUiSnapshot().envelope;
  const settings = (): WorldSimulationSettings_ACU | null => clone_ACU(envelope()?.settings ?? null);
  return Object.freeze({
    getSettings: settings,
    async updateSettings(patch: Partial<WorldSimulationSettings_ACU>): Promise<WorldSimulationSettings_ACU | null> {
      const current = envelope()?.settings;
      if (!current) throw new Error('当前聊天还没有格林推演资料，请先打开格林推演页完成初始化');
      await runtime().saveSettings(mergeSettings_ACU(current, patch));
      return settings();
    },
    getLedger: () => clone_ACU(envelope()?.ledger ?? null),
    getTask: () => clone_ACU(envelope()?.task ?? null),
    getUserRequirements: () => clone_ACU(runtime().readUiSnapshot().userRequirements),
    setUserRequirements: (requirements: unknown) => runtime().saveUserRequirements(requirements),
    send: (text: string) => runtime().sendAgentMessage(text),
    resume: () => runtime().resume(),
    stop: () => runtime().stop(),
    isRunning: () => runtime().isInFlight(),
  });
}

function createContinuationApi_ACU() {
  const runtime = () => getContinuationRuntime_ACU();
  const settings = (): ContinuationSettings_ACU | null => clone_ACU(runtime().read()?.settings ?? null);
  return Object.freeze({
    getSettings: settings,
    async updateSettings(patch: Partial<ContinuationSettings_ACU>): Promise<ContinuationSettings_ACU> {
      const current = runtime().read()?.settings;
      if (!current) throw new Error('当前聊天还没有智能续写资料，请先打开智能续写页完成初始化');
      const saved = await runtime().orchestrator.replaceSettings({ settings: mergeSettings_ACU(current, patch) });
      return clone_ACU(saved.settings);
    },
    getEnvelope: () => clone_ACU(runtime().read()),
    continueTask: () => runtime().continueTask(),
    stop: () => runtime().stopGeneration(),
  });
}

function normalizeContentReplaceInt_ACU(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function readContentReplaceSettingsSnapshot_ACU(): Record<string, any> {
  const raw = (settings_ACU.contentOptimizationSettings && typeof settings_ACU.contentOptimizationSettings === 'object')
    ? settings_ACU.contentOptimizationSettings as Record<string, any>
    : {};
  const extractTags = typeof raw.extractTags === 'string' ? raw.extractTags : '';
  const excludeTags = typeof raw.excludeTags === 'string' ? raw.excludeTags : '';
  return clone_ACU({
    enabled: raw.enabled === true,
    autoOptimize: raw.autoOptimize !== false,
    rewriteMode: (raw.rewriteMode === 'rewrite' ? 'rewrite' : 'replace') as ContentReplaceMode_ACU,
    apiPreset: typeof raw.apiPreset === 'string' ? raw.apiPreset : '',
    seamlessMode: raw.seamlessMode !== false,
    autoApply: raw.autoApply !== false,
    showDiff: raw.showDiff !== false,
    parallelMode: raw.parallelMode === true,
    minLength: normalizeContentReplaceInt_ACU(raw.minLength, 100, 0, 1000000),
    maxOptimizations: normalizeContentReplaceInt_ACU(raw.maxOptimizations, 10, 1, 100),
    loopCount: normalizeContentReplaceInt_ACU(raw.loopCount, 1, 1, 10),
    retryCount: normalizeContentReplaceInt_ACU(raw.retryCount, 3, 1, 10),
    extractTags,
    excludeTags,
    extractRules: normalizeExtractRules_ACU(raw.extractRules, extractTags),
    excludeRules: normalizeExcludeRules_ACU(raw.excludeRules, excludeTags),
  });
}

function createContentReplaceApi_ACU() {
  return Object.freeze({
    getSettings: (): Record<string, any> => readContentReplaceSettingsSnapshot_ACU(),
    updateSettings(patch: Record<string, any>): Record<string, any> {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new TypeError('设置补丁必须是对象');
      }
      const hadExisting = Object.prototype.hasOwnProperty.call(settings_ACU, 'contentOptimizationSettings');
      const previousSnapshot = hadExisting ? clone_ACU(settings_ACU.contentOptimizationSettings) : undefined;
      const hadModules = Object.prototype.hasOwnProperty.call(settings_ACU, 'independentModules');
      const previousModulesSnapshot = hadModules ? clone_ACU(settings_ACU.independentModules) : undefined;
      const restorePrevious = () => {
        if (hadExisting) {
          settings_ACU.contentOptimizationSettings = previousSnapshot;
        } else {
          delete settings_ACU.contentOptimizationSettings;
        }
        if (hadModules) {
          settings_ACU.independentModules = previousModulesSnapshot;
        } else {
          delete settings_ACU.independentModules;
        }
      };

      try {
        if (!settings_ACU.contentOptimizationSettings || typeof settings_ACU.contentOptimizationSettings !== 'object') {
          settings_ACU.contentOptimizationSettings = {};
        }
        const cfg = settings_ACU.contentOptimizationSettings as Record<string, any>;
        let enabledPatchValue: boolean | undefined;
        if ('enabled' in patch) {
          if (typeof patch.enabled !== 'boolean') throw new TypeError('enabled 必须是布尔值');
          enabledPatchValue = patch.enabled;
        }
        for (const boolKey of ['autoOptimize', 'seamlessMode', 'autoApply', 'parallelMode', 'showDiff'] as const) {
          if (boolKey in patch) {
            if (typeof patch[boolKey] !== 'boolean') throw new TypeError(`${boolKey} 必须是布尔值`);
            cfg[boolKey] = patch[boolKey];
          }
        }
        if ('rewriteMode' in patch) {
          if (patch.rewriteMode !== 'replace' && patch.rewriteMode !== 'rewrite') {
            throw new RangeError('rewriteMode 仅支持 "replace" 或 "rewrite"');
          }
          cfg.rewriteMode = patch.rewriteMode;
        }
        for (const strKey of ['apiPreset', 'extractTags', 'excludeTags'] as const) {
          if (strKey in patch) {
            cfg[strKey] = String(patch[strKey] ?? '');
          }
        }
        if ('minLength' in patch) cfg.minLength = normalizeContentReplaceInt_ACU(patch.minLength, cfg.minLength ?? 100, 0, 1000000);
        if ('maxOptimizations' in patch) cfg.maxOptimizations = normalizeContentReplaceInt_ACU(patch.maxOptimizations, cfg.maxOptimizations ?? 10, 1, 100);
        if ('loopCount' in patch) cfg.loopCount = normalizeContentReplaceInt_ACU(patch.loopCount, cfg.loopCount ?? 1, 1, 10);
        if ('retryCount' in patch) cfg.retryCount = normalizeContentReplaceInt_ACU(patch.retryCount, cfg.retryCount ?? 3, 1, 10);
        if ('extractRules' in patch || 'extractTags' in patch) {
          cfg.extractRules = normalizeExtractRules_ACU(patch.extractRules ?? cfg.extractRules, cfg.extractTags || '');
        }
        if ('excludeRules' in patch || 'excludeTags' in patch) {
          cfg.excludeRules = normalizeExcludeRules_ACU(patch.excludeRules ?? cfg.excludeRules, cfg.excludeTags || '');
        }

        if (enabledPatchValue !== undefined) {
          const moduleWrite = setIndependentModuleEnabled_ACU('contentReplace', enabledPatchValue);
          if (moduleWrite.ok === false) {
            restorePrevious();
            throw new Error(moduleWrite.error);
          }
        } else {
          const saveResult = saveSettings_ACU();
          if (saveResult && saveResult.saved === false) {
            restorePrevious();
            throw new Error(saveResult.error || saveResult.warning || '正文替换设置保存失败');
          }
        }
        return readContentReplaceSettingsSnapshot_ACU();
      } catch (error) {
        restorePrevious();
        throw error;
      }
    },
    getMessageState(messageIndex?: number): ContentReplaceMessageState_ACU {
      return clone_ACU(getContentReplaceMessageState_ACU(messageIndex));
    },
    async run(options: {
      messageIndex?: number;
      feedback?: string;
      mode?: ContentReplaceMode_ACU;
      apiPreset?: string;
      confirm?: boolean;
    } = {}): Promise<RunManualContentReplaceResult_ACU> {
      const cfg = (settings_ACU.contentOptimizationSettings && typeof settings_ACU.contentOptimizationSettings === 'object')
        ? settings_ACU.contentOptimizationSettings as Record<string, any>
        : {};
      const seamlessMode = cfg.seamlessMode !== false;
      const autoApply = cfg.autoApply !== false;
      const showDiff = cfg.showDiff !== false;
      const shouldConfirm = options?.confirm === true || (options?.confirm !== false && !seamlessMode && !autoApply);

      const result = await runManualContentReplace_ACU({
        messageIndex: options?.messageIndex,
        feedback: options?.feedback,
        mode: options?.mode,
        apiPreset: options?.apiPreset,
        onProgress: (stage, detail) => {
          if (stage === 'start') {
            if (seamlessMode) showOptimizationOverlay_ACU(detail || '正在优化正文...');
            else showOptimizationProgressToast_ACU(detail || '正在进行正文优化...');
          } else {
            hideOptimizationOverlay_ACU();
            hideOptimizationProgressToast_ACU();
          }
        },
        onConfirm: shouldConfirm
          ? async (payload) => {
              hideOptimizationOverlay_ACU();
              hideOptimizationProgressToast_ACU();
              return confirmContentReplaceDiffDialog_ACU(payload);
            }
          : undefined,
      });

      if (result.success && result.applied) {
        if (showDiff && !seamlessMode) {
          showOptimizationDiff_ACU(result.messageIndex, {
            optimizations: result.optimizations || [{
              type: result.mode,
              original: result.originalContent || '',
              plan: result.summary || '',
              optimized: result.optimizedContent || '',
            }],
            summary: result.summary || '',
            optimizedContent: result.optimizedContent || '',
          });
        } else {
          showToastr_ACU('success', result.mode === 'rewrite' ? '已完成全文重写' : '已完成正文替换');
        }
      } else if (!result.success && !result.cancelled && result.error) {
        showToastr_ACU('error', result.error);
      }
      return clone_ACU(result);
    },
    async switchVersion(
      target: 'toggle' | 'original' | 'optimized' = 'toggle',
      messageIndex?: number,
    ): Promise<{
      success: boolean;
      messageIndex: number;
      activeVersion: 'original' | 'optimized' | null;
      error?: string;
    }> {
      const result = await switchContentReplaceVersion_ACU(target, messageIndex);
      return clone_ACU(result);
    },
    isRunning: (): boolean => isContentOptimizationRunning_ACU(),
    cancel: (reason?: string) => cancelContentOptimization_ACU(reason),
  });
}

export function createFeatureRuntimeApi_ACU() {
  return {
    worldSimulation: createWorldSimulationApi_ACU(),
    continuation: createContinuationApi_ACU(),
    contentReplace: createContentReplaceApi_ACU(),
    features: Object.freeze({
      keys: (): FeatureToggleKey_ACU[] => Object.keys(FEATURE_TOGGLE_DEFAULTS_ACU) as FeatureToggleKey_ACU[],
      getAll: readFeatureToggles_ACU,
      set: setFeatureToggle_ACU,
    }),
  };
}
