// ═══════════════════════════════════════════════════════════
// service/settings/api-preset-service.ts — API 预设单一权威
//
// 本模块是 API 配置与预设的唯一写入、归一化、引用清理、解析边界。
// V1 presentation 不得直接修改这些字段；V2 必须通过本 service 操作。
// 写操作流程：校验 → 快照 → 改内存 → saveSettings_ACU → 失败回滚。
// ═══════════════════════════════════════════════════════════════

import { settings_ACU, currentChatFileIdentifier_ACU } from '../runtime/state-manager';
import { saveSettings_ACU, type SaveSettingsResult_ACU } from './settings-service';
import { logWarn_ACU } from '../../shared/utils';
import { globalMeta_ACU } from '../../data/repositories/profile-repo';
import {
  CONTINUATION_GLOBAL_SETTINGS_KEY_ACU,
  clearApiPresetReferencesInContinuationSettings_ACU,
  mutateCurrentContinuationApiPresetSettings_ACU,
  persistCurrentContinuationEnvelope_ACU,
  renameApiPresetReferencesInContinuationSettings_ACU,
  restoreCurrentContinuationApiPresetSettings_ACU,
  snapshotCurrentContinuationApiPresetSettings_ACU,
} from '../continuation/continuation-store';
import type { ContinuationSettings_ACU } from '../continuation/model';
import {
  clearApiPresetReferencesInWorldSimulationSettings_ACU,
  mutateCurrentWorldSimulationApiPresetSettings_ACU,
  persistCurrentWorldSimulationEnvelope_ACU,
  renameApiPresetReferencesInWorldSimulationSettings_ACU,
  restoreCurrentWorldSimulationApiPresetSettings_ACU,
  snapshotCurrentWorldSimulationApiPresetSettings_ACU,
} from '../simulation/simulation-store';

// ═══ 类型 ═══

export type ApiPresetApiMode_ACU = 'custom' | 'tavern';

/**
 * 提示词后处理的用户语义值，仅酒馆渠道使用；插件直连保持原始消息。
 *
 * 五个选项：
 * - ''：未选择，不发送 custom_prompt_post_processing，保留消息原状；
 * - merge_tools：合并连续同角色消息，并保留原生工具事务（默认值）；
 * - semi：整理对话交替，但不强制补 user 占位；
 * - strict：整理对话交替，并保证 system 后首先出现 user；
 * - single：无工具流量时压缩为一条 user 消息。
 *
 * semi_tools/strict_tools 是旧线格式，读取时映射回语义值；请求出口会按实际
 * 原生工具流量自动升级。merge_tools 同时是安全默认值，避免工具事务被后处理剥离。
 */
export type ApiPromptPostProcessingValue_ACU = '' | 'merge_tools' | 'semi' | 'strict' | 'single';

export const API_PROMPT_POST_PROCESSING_VALUES_ACU: readonly ApiPromptPostProcessingValue_ACU[] = [
  '',
  'merge_tools',
  'semi',
  'strict',
  'single',
];

export const API_PROMPT_POST_PROCESSING_DEFAULT_ACU: ApiPromptPostProcessingValue_ACU = 'merge_tools';

const LEGACY_API_PROMPT_POST_PROCESSING_VALUES_ACU: Readonly<Record<string, ApiPromptPostProcessingValue_ACU>> = {
  merge: 'merge_tools',
  semi_tools: 'semi',
  strict_tools: 'strict',
};

export function normalizePromptPostProcessing_ACU(value: unknown): ApiPromptPostProcessingValue_ACU {
  // 显式空串保留；缺失/非字符串/非法值使用合并模式，工具流量后续自动升级。
  if (typeof value !== 'string') return API_PROMPT_POST_PROCESSING_DEFAULT_ACU;
  const normalized = value.trim();
  if (normalized === '') return '';
  if (Object.prototype.hasOwnProperty.call(LEGACY_API_PROMPT_POST_PROCESSING_VALUES_ACU, normalized)) {
    return LEGACY_API_PROMPT_POST_PROCESSING_VALUES_ACU[normalized];
  }
  return (API_PROMPT_POST_PROCESSING_VALUES_ACU as readonly string[]).includes(normalized)
    ? (normalized as ApiPromptPostProcessingValue_ACU)
    : API_PROMPT_POST_PROCESSING_DEFAULT_ACU;
}

/**
 * 接口协议（预设级）：对齐 TauriTavern 主 API 的四个「自定义」选项（custom_api_format 四值契约）。
 * TauriTavern 下随请求体 custom_api_format 透传分流；原版 SillyTavern 下由 api-call 映射为
 * 原生 chat_completion_source（claude_messages→claude、gemini_interactions→makersuite），
 * openai_responses 在 ST 无对应后端时回退 custom。缺失/非法值归一为 openai_compat（历史行为）。
 * 本处是四值白名单的唯一来源：UI 草稿、请求体构建都必须经 normalizeCustomApiFormat_ACU。
 */
export type CustomApiFormat_ACU = 'openai_compat' | 'openai_responses' | 'claude_messages' | 'gemini_interactions';

export const CUSTOM_API_FORMAT_VALUES_ACU: readonly CustomApiFormat_ACU[] = ['openai_compat', 'openai_responses', 'claude_messages', 'gemini_interactions'];

export const CUSTOM_API_FORMAT_DEFAULT_ACU: CustomApiFormat_ACU = 'openai_compat';

export function normalizeCustomApiFormat_ACU(value: unknown): CustomApiFormat_ACU {
  const raw = String(value ?? '').trim();
  return (CUSTOM_API_FORMAT_VALUES_ACU as readonly string[]).includes(raw) ? (raw as CustomApiFormat_ACU) : CUSTOM_API_FORMAT_DEFAULT_ACU;
}

/**
 * 思维强度（预设级）：自动（default）+ OpenAI 标准 6 档枚举（none / minimal / low / medium / high / xhigh）。
 * 新建预设与缺失/非法旧预设均归一为 default（自动：不主动发送推理强度参数，由模型/接口按默认策略处理）；
 * 选择显式档位时酒馆转发与直连均生效（直连按接口协议映射），仍支持 excludeBodyParams 与 bodyParams。
 */
export type ApiReasoningEffort_ACU = 'default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
export type ApiExplicitReasoningEffort_ACU = Exclude<ApiReasoningEffort_ACU, 'default'>;

export const API_REASONING_EFFORT_VALUES_ACU: readonly ApiReasoningEffort_ACU[] = [
  'default',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
];

export const API_REASONING_EFFORT_DEFAULT_ACU: ApiReasoningEffort_ACU = 'default';

export function normalizeReasoningEffort_ACU(value: unknown): ApiReasoningEffort_ACU {
  if (typeof value !== 'string') return API_REASONING_EFFORT_DEFAULT_ACU;
  const normalized = value.trim().toLowerCase();
  return (API_REASONING_EFFORT_VALUES_ACU as readonly string[]).includes(normalized)
    ? (normalized as ApiReasoningEffort_ACU)
    : API_REASONING_EFFORT_DEFAULT_ACU;
}

export const API_REQUEST_TIMEOUT_DEFAULT_ACU = 300;
export function normalizeApiRequestTimeout_ACU(value: unknown): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 1 ? Math.min(Math.floor(seconds), 2147483) : API_REQUEST_TIMEOUT_DEFAULT_ACU;
}

export interface ApiPresetApiConfig_ACU {
  url: string;
  apiKey: string;
  model: string;
  useMainApi: boolean;
  requestTimeoutSeconds?: number;
  sendViaTavern?: boolean;
  max_tokens: number;
  maxTokens?: number; // [兼容] 历史字段别名，防止旧调用方 maxTokens 访问崩溃
  temperature: number;
  bodyParams: string;
  excludeBodyParams: string;
  requestHeaders: string;
  promptPostProcessing: ApiPromptPostProcessingValue_ACU;
  /** 接口协议（预设级），见 CustomApiFormat_ACU。 */
  customApiFormat: CustomApiFormat_ACU;
  /** 思维强度（预设级），自动（default）+ OpenAI 标准 6 档，默认 default。 */
  reasoningEffort?: ApiReasoningEffort_ACU;
  /** API工具调用（预设级）：发送前只保留首条消息，其余提示词转为 turn_ 函数；缺省视为开启。 */
  contextToolTransportEnabled?: boolean;
}

export interface ApiPreset_ACU {
  name: string;
  apiMode: ApiPresetApiMode_ACU;
  apiConfig: ApiPresetApiConfig_ACU;
  tavernProfile: string;
}

export interface ApiPresetBinding_ACU {
  presetName: string;
  updatedAt: number;
}

/** 统一写操作结果 */
export interface ApiPresetWriteResult_ACU {
  ok: boolean;
  code: 'ok' | 'invalid_input' | 'not_found' | 'save_failed' | 'settings_loading';
  changed: boolean;
  value?: unknown;
  saveResult?: SaveSettingsResult_ACU;
  message?: string;
}

// ═══ 归一化 ═══

export function normalizeApiMode_ACU(value: unknown): ApiPresetApiMode_ACU {
  return value === 'tavern' ? 'tavern' : 'custom';
}

export function normalizeApiConfig_ACU(value: any): ApiPresetApiConfig_ACU {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const maxTokens = Number(source.max_tokens ?? source.maxTokens ?? 60000);
  const temperature = Number(source.temperature ?? 1);
  // [修复] 保留源对象中所有非白名单字段（如 topP/top_p/frequency_penalty），
  // 避免对运行中 apiConfig 的归一化破坏调用方依赖的透传字段。
  return {
    url: typeof source.url === 'string' ? source.url : '',
    apiKey: typeof source.apiKey === 'string' ? source.apiKey : '',
    model: typeof source.model === 'string' ? source.model : '',
    useMainApi: source.useMainApi === true,
    requestTimeoutSeconds: normalizeApiRequestTimeout_ACU(source.requestTimeoutSeconds),
    sendViaTavern: source.sendViaTavern !== false,
    max_tokens: Number.isFinite(maxTokens) && maxTokens >= 0 ? Math.floor(maxTokens) : 60000,
    maxTokens: Number.isFinite(maxTokens) && maxTokens >= 0 ? Math.floor(maxTokens) : 60000,
    temperature: Number.isFinite(temperature) ? temperature : 1,
    bodyParams: typeof source.bodyParams === 'string' ? source.bodyParams : '',
    excludeBodyParams: typeof source.excludeBodyParams === 'string' ? source.excludeBodyParams : '',
    requestHeaders: typeof source.requestHeaders === 'string' ? source.requestHeaders : '',
    promptPostProcessing: normalizePromptPostProcessing_ACU(source.promptPostProcessing),
    customApiFormat: normalizeCustomApiFormat_ACU(source.customApiFormat),
    reasoningEffort: normalizeReasoningEffort_ACU(source.reasoningEffort ?? source.reasoning_effort),
    contextToolTransportEnabled: source.contextToolTransportEnabled !== false,
    ...Object.fromEntries(
      Object.entries(source).filter(([key]) =>
        !['url', 'apiKey', 'model', 'useMainApi', 'requestTimeoutSeconds', 'sendViaTavern', 'max_tokens', 'maxTokens', 'temperature', 'bodyParams', 'excludeBodyParams', 'requestHeaders', 'promptPostProcessing', 'customApiFormat', 'reasoningEffort', 'reasoning_effort', 'contextToolTransportEnabled'].includes(key)
      )
    ),
  };
}

export function normalizePreset_ACU(value: any): ApiPreset_ACU | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name) return null;
  return {
    name,
    apiMode: normalizeApiMode_ACU(value.apiMode),
    apiConfig: normalizeApiConfig_ACU(value.apiConfig),
    tavernProfile: typeof value.tavernProfile === 'string' ? value.tavernProfile : '',
  };
}

export function normalizePresetList_ACU(value: unknown): ApiPreset_ACU[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const presets: ApiPreset_ACU[] = [];
  for (const raw of value) {
    const preset = normalizePreset_ACU(raw);
    if (!preset || seen.has(preset.name)) continue;
    seen.add(preset.name);
    presets.push(preset);
  }
  return presets;
}

/** 确保 settings shape 就位（纯内存，不持久化） */
export function ensureApiSettingsShape_ACU(): void {
  if (!Array.isArray(settings_ACU.apiPresets)) settings_ACU.apiPresets = [];
  settings_ACU.apiPresets = normalizePresetList_ACU(settings_ACU.apiPresets);
  if (typeof settings_ACU.defaultApiPresetName !== 'string') settings_ACU.defaultApiPresetName = '';
  if (
    !settings_ACU.apiPresetBindingsByChat ||
    typeof settings_ACU.apiPresetBindingsByChat !== 'object' ||
    Array.isArray(settings_ACU.apiPresetBindingsByChat)
  ) {
    settings_ACU.apiPresetBindingsByChat = {};
  }
  settings_ACU.apiMode = normalizeApiMode_ACU(settings_ACU.apiMode);
  // [修复] 仅在 apiConfig shape 非法时重建；合法时保留原引用，避免读路径破坏引用同一性。
  if (!settings_ACU.apiConfig || typeof settings_ACU.apiConfig !== 'object' || Array.isArray(settings_ACU.apiConfig)) {
    settings_ACU.apiConfig = normalizeApiConfig_ACU(settings_ACU.apiConfig);
  }
  if (typeof settings_ACU.tavernProfile !== 'string') settings_ACU.tavernProfile = '';
  settings_ACU.streamingEnabled = settings_ACU.streamingEnabled === true;
  if (typeof settings_ACU.tableApiPreset !== 'string') settings_ACU.tableApiPreset = '';
  if (typeof settings_ACU.plotApiPreset !== 'string') settings_ACU.plotApiPreset = '';
  if (
    !settings_ACU.tableApiPresetOverridesByName ||
    typeof settings_ACU.tableApiPresetOverridesByName !== 'object' ||
    Array.isArray(settings_ACU.tableApiPresetOverridesByName)
  ) {
    settings_ACU.tableApiPresetOverridesByName = {};
  }
  if (
    !settings_ACU.plotTaskApiPresetOverridesById ||
    typeof settings_ACU.plotTaskApiPresetOverridesById !== 'object' ||
    Array.isArray(settings_ACU.plotTaskApiPresetOverridesById)
  ) {
    settings_ACU.plotTaskApiPresetOverridesById = {};
  }
  if (!settings_ACU.contentOptimizationSettings || typeof settings_ACU.contentOptimizationSettings !== 'object') {
    settings_ACU.contentOptimizationSettings = { apiPreset: '' };
  }
  if (typeof settings_ACU.contentOptimizationSettings.apiPreset !== 'string') {
    settings_ACU.contentOptimizationSettings.apiPreset = '';
  }
}

// ═══ 读取 ═══

export function findPresetByName_ACU(presets: ApiPreset_ACU[], name: string): ApiPreset_ACU | null {
  const normalized = String(name || '').trim();
  return presets.find(p => p.name === normalized) ?? null;
}

export function getCurrentChatKey_ACU(): string {
  const raw = String(currentChatFileIdentifier_ACU || '').trim();
  return raw || 'unknown_chat';
}

/** 读取当前聊天绑定的预设名（悬挂引用返回空串） */
export function getBoundPresetNameForChat_ACU(chatKey?: string): string {
  ensureApiSettingsShape_ACU();
  const key = chatKey || getCurrentChatKey_ACU();
  const binding = settings_ACU.apiPresetBindingsByChat[key] as ApiPresetBinding_ACU | undefined;
  if (!binding || typeof binding !== 'object') return '';
  const preset = findPresetByName_ACU(settings_ACU.apiPresets, binding.presetName);
  return preset ? preset.name : '';
}

/** 页面展示与编辑保存共用的活动项：聊天绑定 → 默认预设 → 当前配置匹配。 */
export function getActiveApiPresetName_ACU(chatKey?: string): string {
  ensureApiSettingsShape_ACU();
  const boundName = getBoundPresetNameForChat_ACU(chatKey);
  if (boundName) return boundName;
  const defaultPreset = findPresetByName_ACU(settings_ACU.apiPresets, settings_ACU.defaultApiPresetName);
  if (defaultPreset) return defaultPreset.name;
  const current = normalizeApiConfig_ACU(settings_ACU.apiConfig);
  const matched = settings_ACU.apiPresets.find((preset: ApiPreset_ACU) =>
    preset.apiMode === settings_ACU.apiMode &&
    preset.tavernProfile === settings_ACU.tavernProfile &&
    preset.apiConfig.useMainApi === current.useMainApi &&
    preset.apiConfig.requestTimeoutSeconds === current.requestTimeoutSeconds &&
    preset.apiConfig.sendViaTavern === current.sendViaTavern &&
    preset.apiConfig.url === current.url &&
    preset.apiConfig.apiKey === current.apiKey &&
    preset.apiConfig.model === current.model &&
    preset.apiConfig.max_tokens === current.max_tokens &&
    preset.apiConfig.temperature === current.temperature &&
    preset.apiConfig.bodyParams === current.bodyParams &&
    preset.apiConfig.excludeBodyParams === current.excludeBodyParams &&
    preset.apiConfig.requestHeaders === current.requestHeaders &&
    preset.apiConfig.promptPostProcessing === current.promptPostProcessing &&
    preset.apiConfig.customApiFormat === current.customApiFormat &&
    normalizeReasoningEffort_ACU(preset.apiConfig.reasoningEffort) === normalizeReasoningEffort_ACU(current.reasoningEffort) &&
    preset.apiConfig.contextToolTransportEnabled === current.contextToolTransportEnabled
  );
  return matched?.name ?? '';
}

/** 按预设名解析运行配置；空名或悬挂引用返回可断言结果（不静默复用当前配置） */
export function resolveApiConfigByPreset_ACU(presetName: string): {
  apiMode: ApiPresetApiMode_ACU;
  apiConfig: ApiPresetApiConfig_ACU;
  tavernProfile: string;
  resolved: boolean;
} {
  ensureApiSettingsShape_ACU();
  const normalized = String(presetName || '').trim();
  if (!normalized) {
    return {
      apiMode: settings_ACU.apiMode,
      apiConfig: settings_ACU.apiConfig,
      tavernProfile: settings_ACU.tavernProfile,
      resolved: false,
    };
  }
  const preset = findPresetByName_ACU(settings_ACU.apiPresets, normalized);
  if (preset) {
    return {
      apiMode: preset.apiMode,
      apiConfig: preset.apiConfig,
      tavernProfile: preset.tavernProfile,
      resolved: true,
    };
  }
  // 悬挂引用：返回当前配置但标记未解析，调用方应据此拒绝或回退，而不是静默误用。
  logWarn_ACU(`[API预设] 预设 "${normalized}" 不存在，返回当前配置（resolved=false）。`);
  return {
    apiMode: settings_ACU.apiMode,
    apiConfig: settings_ACU.apiConfig,
    tavernProfile: settings_ACU.tavernProfile,
    resolved: false,
  };
}

/** 聊天切换后 reconcile：把当前聊天绑定重新投影到 apiMode/apiConfig/tavernProfile */
export function reconcileApiBindingForCurrentChat_ACU(): { applied: boolean; presetName: string } {
  ensureApiSettingsShape_ACU();
  const boundName = getBoundPresetNameForChat_ACU();
  if (!boundName) return { applied: false, presetName: '' };
  const preset = findPresetByName_ACU(settings_ACU.apiPresets, boundName);
  if (!preset) return { applied: false, presetName: '' };
  settings_ACU.apiMode = preset.apiMode;
  settings_ACU.apiConfig = JSON.parse(JSON.stringify(preset.apiConfig));
  settings_ACU.tavernProfile = preset.tavernProfile;
  return { applied: true, presetName: preset.name };
}

// ═══ 写操作（事务式：快照 → 修改 → 保存 → 失败回滚） ═══

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null));
}

function getKeywordApiPresetHolder_ACU(): { keywordApiPreset?: unknown } | null {
  if (globalMeta_ACU?.vectorMemoryConfigGlobal && typeof globalMeta_ACU.vectorMemoryConfigGlobal === 'object' && !Array.isArray(globalMeta_ACU.vectorMemoryConfigGlobal)) {
    return globalMeta_ACU.vectorMemoryConfigGlobal as { keywordApiPreset?: unknown };
  }
  if (settings_ACU.vectorMemoryConfig && typeof settings_ACU.vectorMemoryConfig === 'object' && !Array.isArray(settings_ACU.vectorMemoryConfig)) {
    return settings_ACU.vectorMemoryConfig as { keywordApiPreset?: unknown };
  }
  return null;
}

function readKeywordApiPreset_ACU(): string {
  const holder = getKeywordApiPresetHolder_ACU();
  return typeof holder?.keywordApiPreset === 'string' ? holder.keywordApiPreset : '';
}

function writeKeywordApiPreset_ACU(value: string): void {
  const holder = getKeywordApiPresetHolder_ACU();
  if (holder) holder.keywordApiPreset = value;
  if (
    settings_ACU.vectorMemoryConfig
    && typeof settings_ACU.vectorMemoryConfig === 'object'
    && !Array.isArray(settings_ACU.vectorMemoryConfig)
    && settings_ACU.vectorMemoryConfig !== holder
  ) {
    settings_ACU.vectorMemoryConfig.keywordApiPreset = value;
  }
}

function readContinuationGlobalSettings_ACU(): ContinuationSettings_ACU | null {
  const raw = (settings_ACU as Record<string, unknown>)[CONTINUATION_GLOBAL_SETTINGS_KEY_ACU];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as ContinuationSettings_ACU;
}

function writeContinuationGlobalSettings_ACU(settings: ContinuationSettings_ACU): void {
  (settings_ACU as Record<string, unknown>)[CONTINUATION_GLOBAL_SETTINGS_KEY_ACU] = settings;
}

function persistCascadedEnvelopes_ACU(): void {
  void persistCurrentContinuationEnvelope_ACU().catch(error => {
    logWarn_ACU('[API预设] 续写信封引用已更新到当前聊天内存，但聊天保存失败。', error);
  });
  void persistCurrentWorldSimulationEnvelope_ACU().catch(error => {
    logWarn_ACU('[API预设] 格林推演信封引用已更新到当前聊天内存，但聊天保存失败。', error);
  });
}

function snapshotApiFields_ACU(): Record<string, unknown> {
  ensureApiSettingsShape_ACU();
  return {
    apiMode: settings_ACU.apiMode,
    apiConfig: clone(settings_ACU.apiConfig),
    tavernProfile: settings_ACU.tavernProfile,
    apiPresets: clone(settings_ACU.apiPresets),
    defaultApiPresetName: settings_ACU.defaultApiPresetName,
    apiPresetBindingsByChat: clone(settings_ACU.apiPresetBindingsByChat),
    tableApiPreset: settings_ACU.tableApiPreset,
    plotApiPreset: settings_ACU.plotApiPreset,
    tableApiPresetOverridesByName: clone(settings_ACU.tableApiPresetOverridesByName),
    plotTaskApiPresetOverridesById: clone(settings_ACU.plotTaskApiPresetOverridesById),
    contentOptimizationApiPreset: settings_ACU.contentOptimizationSettings?.apiPreset,
    streamingEnabled: settings_ACU.streamingEnabled,
    keywordApiPreset: readKeywordApiPreset_ACU(),
    continuationGlobalSettings: clone(readContinuationGlobalSettings_ACU()),
    continuationEnvelope: snapshotCurrentContinuationApiPresetSettings_ACU(),
    simulationEnvelope: snapshotCurrentWorldSimulationApiPresetSettings_ACU(),
    persistEnvelopes: false,
  };
}

function restoreApiFields_ACU(snapshot: Record<string, unknown>): void {
  settings_ACU.apiMode = snapshot.apiMode;
  settings_ACU.apiConfig = clone(snapshot.apiConfig);
  settings_ACU.tavernProfile = snapshot.tavernProfile;
  settings_ACU.apiPresets = clone(snapshot.apiPresets);
  settings_ACU.defaultApiPresetName = snapshot.defaultApiPresetName;
  settings_ACU.apiPresetBindingsByChat = clone(snapshot.apiPresetBindingsByChat);
  settings_ACU.tableApiPreset = snapshot.tableApiPreset;
  settings_ACU.plotApiPreset = snapshot.plotApiPreset;
  settings_ACU.tableApiPresetOverridesByName = clone(snapshot.tableApiPresetOverridesByName);
  settings_ACU.plotTaskApiPresetOverridesById = clone(snapshot.plotTaskApiPresetOverridesById);
  if (settings_ACU.contentOptimizationSettings && typeof settings_ACU.contentOptimizationSettings === 'object') {
    settings_ACU.contentOptimizationSettings.apiPreset = snapshot.contentOptimizationApiPreset;
  }
  settings_ACU.streamingEnabled = snapshot.streamingEnabled;
  writeKeywordApiPreset_ACU(typeof snapshot.keywordApiPreset === 'string' ? snapshot.keywordApiPreset : '');
  if (snapshot.continuationGlobalSettings === null) {
    delete (settings_ACU as Record<string, unknown>)[CONTINUATION_GLOBAL_SETTINGS_KEY_ACU];
  } else if (snapshot.continuationGlobalSettings !== undefined) {
    writeContinuationGlobalSettings_ACU(clone(snapshot.continuationGlobalSettings) as ContinuationSettings_ACU);
  }
  restoreCurrentContinuationApiPresetSettings_ACU(snapshot.continuationEnvelope);
  restoreCurrentWorldSimulationApiPresetSettings_ACU(snapshot.simulationEnvelope);
}

function finalizeSave_ACU(snapshot: Record<string, unknown>): ApiPresetWriteResult_ACU {
  const saveResult = saveSettings_ACU();
  if (!saveResult.saved) {
    restoreApiFields_ACU(snapshot);
    return {
      ok: false,
      code: saveResult.code === 'settings_loading' ? 'settings_loading' : 'save_failed',
      changed: true,
      saveResult,
      message: saveResult.warning || saveResult.error || '保存失败，已回滚。',
    };
  }
  if (snapshot.persistEnvelopes === true) persistCascadedEnvelopes_ACU();
  return { ok: true, code: 'ok', changed: true, saveResult };
}

/** 清除所有指向指定预设的引用（table/plot/optimization/vector/chat binding/续写/推演 envelope） */
export function clearApiPresetReferences_ACU(presetName: string): boolean {
  const target = String(presetName || '').trim();
  if (!target) return false;
  if (settings_ACU.tableApiPreset === target) settings_ACU.tableApiPreset = '';
  if (settings_ACU.plotApiPreset === target) settings_ACU.plotApiPreset = '';
  if (settings_ACU.contentOptimizationSettings?.apiPreset === target) {
    settings_ACU.contentOptimizationSettings.apiPreset = '';
  }
  if (readKeywordApiPreset_ACU() === target) writeKeywordApiPreset_ACU('');
  if (settings_ACU.tableApiPresetOverridesByName && typeof settings_ACU.tableApiPresetOverridesByName === 'object') {
    for (const key of Object.keys(settings_ACU.tableApiPresetOverridesByName)) {
      if (settings_ACU.tableApiPresetOverridesByName[key] === target) {
        delete settings_ACU.tableApiPresetOverridesByName[key];
      }
    }
  }
  if (settings_ACU.plotTaskApiPresetOverridesById && typeof settings_ACU.plotTaskApiPresetOverridesById === 'object') {
    for (const key of Object.keys(settings_ACU.plotTaskApiPresetOverridesById)) {
      if (settings_ACU.plotTaskApiPresetOverridesById[key] === target) {
        delete settings_ACU.plotTaskApiPresetOverridesById[key];
      }
    }
  }
  if (settings_ACU.apiPresetBindingsByChat && typeof settings_ACU.apiPresetBindingsByChat === 'object') {
    for (const [chatKey, binding] of Object.entries(settings_ACU.apiPresetBindingsByChat) as Array<[string, ApiPresetBinding_ACU]>) {
      if (binding?.presetName === target) delete settings_ACU.apiPresetBindingsByChat[chatKey];
    }
  }
  const globalContinuation = readContinuationGlobalSettings_ACU();
  if (globalContinuation) {
    const nextGlobal = clearApiPresetReferencesInContinuationSettings_ACU(globalContinuation, target);
    if (nextGlobal !== globalContinuation) writeContinuationGlobalSettings_ACU(nextGlobal);
  }
  const continuationMutated = mutateCurrentContinuationApiPresetSettings_ACU(
    settings => clearApiPresetReferencesInContinuationSettings_ACU(settings, target),
  );
  const simulationMutated = mutateCurrentWorldSimulationApiPresetSettings_ACU(
    settings => clearApiPresetReferencesInWorldSimulationSettings_ACU(settings, target),
  );
  return continuationMutated || simulationMutated;
}

/** 重命名预设时原子更新所有引用 */
export function renameApiPresetReferences_ACU(oldName: string, newName: string): boolean {
  const oldN = String(oldName || '').trim();
  const newN = String(newName || '').trim();
  if (!oldN || !newN || oldN === newN) return false;
  const now = Date.now();
  if (settings_ACU.tableApiPreset === oldN) settings_ACU.tableApiPreset = newN;
  if (settings_ACU.plotApiPreset === oldN) settings_ACU.plotApiPreset = newN;
  if (settings_ACU.contentOptimizationSettings?.apiPreset === oldN) {
    settings_ACU.contentOptimizationSettings.apiPreset = newN;
  }
  if (readKeywordApiPreset_ACU() === oldN) writeKeywordApiPreset_ACU(newN);
  if (settings_ACU.tableApiPresetOverridesByName && typeof settings_ACU.tableApiPresetOverridesByName === 'object') {
    for (const key of Object.keys(settings_ACU.tableApiPresetOverridesByName)) {
      if (settings_ACU.tableApiPresetOverridesByName[key] === oldN) {
        settings_ACU.tableApiPresetOverridesByName[key] = newN;
      }
    }
  }
  if (settings_ACU.plotTaskApiPresetOverridesById && typeof settings_ACU.plotTaskApiPresetOverridesById === 'object') {
    for (const key of Object.keys(settings_ACU.plotTaskApiPresetOverridesById)) {
      if (settings_ACU.plotTaskApiPresetOverridesById[key] === oldN) {
        settings_ACU.plotTaskApiPresetOverridesById[key] = newN;
      }
    }
  }
  if (settings_ACU.apiPresetBindingsByChat && typeof settings_ACU.apiPresetBindingsByChat === 'object') {
    for (const binding of Object.values(settings_ACU.apiPresetBindingsByChat) as ApiPresetBinding_ACU[]) {
      if (binding?.presetName === oldN) {
        binding.presetName = newN;
        binding.updatedAt = now;
      }
    }
  }
  const globalContinuation = readContinuationGlobalSettings_ACU();
  if (globalContinuation) {
    const nextGlobal = renameApiPresetReferencesInContinuationSettings_ACU(globalContinuation, oldN, newN);
    if (nextGlobal !== globalContinuation) writeContinuationGlobalSettings_ACU(nextGlobal);
  }
  const continuationMutated = mutateCurrentContinuationApiPresetSettings_ACU(
    settings => renameApiPresetReferencesInContinuationSettings_ACU(settings, oldN, newN),
  );
  const simulationMutated = mutateCurrentWorldSimulationApiPresetSettings_ACU(
    settings => renameApiPresetReferencesInWorldSimulationSettings_ACU(settings, oldN, newN),
  );
  return continuationMutated || simulationMutated;
}

/** 设置当前聊天绑定并投影到运行配置 */
export function setActivePresetForCurrentChat_ACU(name: string): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const preset = findPresetByName_ACU(settings_ACU.apiPresets, name);
  if (!preset) {
    return { ok: false, code: 'not_found', changed: false, message: `预设 "${name}" 不存在。` };
  }
  const snapshot = snapshotApiFields_ACU();
  const chatKey = getCurrentChatKey_ACU();
  settings_ACU.apiPresetBindingsByChat[chatKey] = { presetName: preset.name, updatedAt: Date.now() };
  settings_ACU.apiMode = preset.apiMode;
  settings_ACU.apiConfig = clone(preset.apiConfig);
  settings_ACU.tavernProfile = preset.tavernProfile;
  return finalizeSave_ACU(snapshot);
}

/** 保存/新建预设；oldName 存在时为重命名，原子更新所有引用 */
export function saveApiPreset_ACU(presetInput: ApiPreset_ACU, originalName = ''): ApiPresetWriteResult_ACU {
  const preset = normalizePreset_ACU(presetInput);
  if (!preset) {
    return { ok: false, code: 'invalid_input', changed: false, message: '预设数据无效。' };
  }
  ensureApiSettingsShape_ACU();
  const snapshot = snapshotApiFields_ACU();
  // 必须在替换预设、设置默认项及迁移名称之前判断，匹配依据是保存前的配置。
  const activeBeforeSave = getActiveApiPresetName_ACU();
  const boundBeforeSave = getBoundPresetNameForChat_ACU();
  const oldName = String(originalName || '').trim();
  const existingByNewName = settings_ACU.apiPresets.findIndex((p: ApiPreset_ACU) => p.name === preset.name);
  if (existingByNewName >= 0 && settings_ACU.apiPresets[existingByNewName].name !== oldName) {
    settings_ACU.apiPresets[existingByNewName] = preset;
  } else {
    const existingByOldName = oldName ? settings_ACU.apiPresets.findIndex((p: ApiPreset_ACU) => p.name === oldName) : -1;
    if (existingByOldName >= 0) settings_ACU.apiPresets[existingByOldName] = preset;
    else settings_ACU.apiPresets.push(preset);
  }

  if (!settings_ACU.defaultApiPresetName) settings_ACU.defaultApiPresetName = preset.name;
  if (oldName && settings_ACU.defaultApiPresetName === oldName) settings_ACU.defaultApiPresetName = preset.name;
  if (oldName && oldName !== preset.name) {
    snapshot.persistEnvelopes = renameApiPresetReferences_ACU(oldName, preset.name);
  }

  // 编辑活动项时同步运行配置；新建沿用原有自动选择语义。所有修改共用保存与回滚。
  const shouldAutoSelect = !oldName
    ? !boundBeforeSave || boundBeforeSave === preset.name
    : activeBeforeSave === oldName || activeBeforeSave === preset.name;
  if (shouldAutoSelect && findPresetByName_ACU(settings_ACU.apiPresets, preset.name)) {
    settings_ACU.apiPresetBindingsByChat[getCurrentChatKey_ACU()] = {
      presetName: preset.name,
      updatedAt: Date.now(),
    };
    settings_ACU.apiMode = preset.apiMode;
    settings_ACU.apiConfig = clone(preset.apiConfig);
    settings_ACU.tavernProfile = preset.tavernProfile;
  }

  const result = finalizeSave_ACU(snapshot);
  if (!result.ok) return result;
  return { ...result, value: preset };
}

/** 删除预设并清理全部引用 */
export function deleteApiPreset_ACU(name: string): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const target = findPresetByName_ACU(settings_ACU.apiPresets, name);
  if (!target) {
    return { ok: false, code: 'not_found', changed: false, message: `预设 "${name}" 不存在。` };
  }
  const snapshot = snapshotApiFields_ACU();
  const chatKey = getCurrentChatKey_ACU();
  // [关键] 在删除前捕获当前聊天绑定：删除后 findPresetByName 对已删预设返回 null，
  // getBoundPresetNameForChat_ACU 会把悬挂引用归一为空串，导致无法识别“删除的是活动预设”。
  const boundBeforeDelete = getBoundPresetNameForChat_ACU();
  const wasActive = boundBeforeDelete === target.name;
  settings_ACU.apiPresets = settings_ACU.apiPresets.filter((p: ApiPreset_ACU) => p.name !== target.name);
  if (settings_ACU.defaultApiPresetName === target.name) {
    settings_ACU.defaultApiPresetName = settings_ACU.apiPresets[0]?.name ?? '';
  }
  snapshot.persistEnvelopes = clearApiPresetReferences_ACU(target.name);
  // [兼容] 删除的是当前聊天活动预设时，重新投影到默认/剩余预设，保持旧 V2 store 语义。
  if (wasActive) {
    const fallbackName = settings_ACU.defaultApiPresetName || settings_ACU.apiPresets[0]?.name || '';
    if (fallbackName) {
      settings_ACU.apiPresetBindingsByChat[chatKey] = {
        presetName: fallbackName,
        updatedAt: Date.now(),
      };
      const fallback = findPresetByName_ACU(settings_ACU.apiPresets, fallbackName);
      if (fallback) {
        settings_ACU.apiMode = fallback.apiMode;
        settings_ACU.apiConfig = clone(fallback.apiConfig);
        settings_ACU.tavernProfile = fallback.tavernProfile;
      }
    }
  }
  const result = finalizeSave_ACU(snapshot);
  if (!result.ok) return result;
  return { ...result, value: target.name };
}

/** 设置默认预设 */
export function setDefaultApiPreset_ACU(name: string): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const preset = findPresetByName_ACU(settings_ACU.apiPresets, name);
  if (!preset) {
    return { ok: false, code: 'not_found', changed: false, message: `预设 "${name}" 不存在。` };
  }
  const snapshot = snapshotApiFields_ACU();
  settings_ACU.defaultApiPresetName = preset.name;
  return finalizeSave_ACU(snapshot);
}

/** 设置流式开关 */
export function setStreamingEnabled_ACU(enabled: boolean): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const snapshot = snapshotApiFields_ACU();
  settings_ACU.streamingEnabled = !!enabled;
  return finalizeSave_ACU(snapshot);
}

/** 设置 API 配置是否使用主 API（apiConfig.useMainApi） */
export function setUseMainApi_ACU(enabled: boolean): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const snapshot = snapshotApiFields_ACU();
  settings_ACU.apiConfig.useMainApi = !!enabled;
  return finalizeSave_ACU(snapshot);
}

/** 设置当前 API 模式（apiMode） */
export function setApiMode_ACU(mode: string): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const normalized = normalizeApiMode_ACU(mode);
  const snapshot = snapshotApiFields_ACU();
  settings_ACU.apiMode = normalized;
  return finalizeSave_ACU(snapshot);
}

/** 设置当前 tavern API profile（tavernProfile） */
export function setTavernProfile_ACU(profileId: string): ApiPresetWriteResult_ACU {
  ensureApiSettingsShape_ACU();
  const snapshot = snapshotApiFields_ACU();
  settings_ACU.tavernProfile = String(profileId || '');
  return finalizeSave_ACU(snapshot);
}

/** 将当前配置保存为新预设 */
export function saveCurrentConfigAsPreset_ACU(name: string): ApiPresetWriteResult_ACU {
  const preset: ApiPreset_ACU = {
    name: String(name || '').trim(),
    apiMode: normalizeApiMode_ACU(settings_ACU.apiMode),
    apiConfig: normalizeApiConfig_ACU(settings_ACU.apiConfig),
    tavernProfile: typeof settings_ACU.tavernProfile === 'string' ? settings_ACU.tavernProfile : '',
  };
  return saveApiPreset_ACU(preset);
}
