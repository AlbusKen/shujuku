import {
  API_PROMPT_POST_PROCESSING_DEFAULT_ACU,
  API_REASONING_EFFORT_DEFAULT_ACU,
  CUSTOM_API_FORMAT_DEFAULT_ACU,
  API_REQUEST_TIMEOUT_DEFAULT_ACU,
  normalizeApiRequestTimeout_ACU,
  normalizeCustomApiFormat_ACU,
  normalizePromptPostProcessing_ACU,
  normalizeReasoningEffort_ACU,
  type ApiPromptPostProcessingValue_ACU,
  type ApiReasoningEffort_ACU,
  type CustomApiFormat_ACU,
} from '../../service/settings/api-preset-service';
import type { AcuV2ApiMode, AcuV2ApiPreset } from '../stores/api-preset-store';

export interface ApiPresetDraft {
  name: string;
  apiMode: AcuV2ApiMode;
  useMainApi: boolean;
  requestTimeoutSeconds: number;
  sendViaTavern: boolean;
  url: string;
  apiKey: string;
  model: string;
  max_tokens: number;
  temperature: number;
  tavernProfile: string;
  bodyParams: string;
  excludeBodyParams: string;
  requestHeaders: string;
  promptPostProcessing: ApiPromptPostProcessingValue_ACU;
  /** 接口协议（预设级）：openai_compat / openai_responses / claude_messages / gemini_interactions */
  customApiFormat: CustomApiFormat_ACU;
  /** 思维强度（预设级）：default（自动）/ none / minimal / low / medium / high / xhigh，默认 default。 */
  reasoningEffort: ApiReasoningEffort_ACU;
  /** API工具调用（预设级），默认开启。 */
  contextToolTransportEnabled: boolean;
}

export function setApiPresetDraftPromptPostProcessing(draft: ApiPresetDraft, value: unknown): void {
  draft.promptPostProcessing = normalizePromptPostProcessing_ACU(value);
}

export function setApiPresetDraftCustomApiFormat(draft: ApiPresetDraft, value: unknown): void {
  draft.customApiFormat = normalizeCustomApiFormat_ACU(value);
}

export function setApiPresetDraftReasoningEffort(draft: ApiPresetDraft, value: unknown): void {
  draft.reasoningEffort = normalizeReasoningEffort_ACU(value);
}

/** Effective connection mode — flattens apiMode + useMainApi into 3 user-visible states. */
export type ConnectionMode = 'main' | 'custom' | 'tavern';

export function connectionModeFromDraft(draft: ApiPresetDraft): ConnectionMode {
  if (draft.apiMode === 'tavern') return 'tavern';
  return draft.useMainApi ? 'main' : 'custom';
}

export function applyConnectionMode(draft: ApiPresetDraft, mode: ConnectionMode): void {
  if (mode === 'tavern') {
    draft.apiMode = 'tavern';
    draft.useMainApi = false;
  } else if (mode === 'main') {
    draft.apiMode = 'custom';
    draft.useMainApi = true;
  } else {
    draft.apiMode = 'custom';
    draft.useMainApi = false;
  }
}

export function createEmptyApiPresetDraft(): ApiPresetDraft {
  return {
    name: '',
    apiMode: 'custom',
    useMainApi: true,
    requestTimeoutSeconds: API_REQUEST_TIMEOUT_DEFAULT_ACU,
    sendViaTavern: true,
    url: '',
    apiKey: '',
    model: '',
    max_tokens: 60000,
    temperature: 1,
    tavernProfile: '',
    bodyParams: '',
    excludeBodyParams: '',
    requestHeaders: '',
    promptPostProcessing: API_PROMPT_POST_PROCESSING_DEFAULT_ACU,
    customApiFormat: CUSTOM_API_FORMAT_DEFAULT_ACU,
    reasoningEffort: API_REASONING_EFFORT_DEFAULT_ACU,
    contextToolTransportEnabled: true,
  };
}

export function apiPresetDraftFromPreset(preset: AcuV2ApiPreset): ApiPresetDraft {
  return {
    name: preset.name,
    apiMode: preset.apiMode,
    useMainApi: preset.apiConfig.useMainApi !== false,
    requestTimeoutSeconds: normalizeApiRequestTimeout_ACU(preset.apiConfig.requestTimeoutSeconds),
    sendViaTavern: preset.apiConfig.sendViaTavern !== false,
    url: preset.apiConfig.url || '',
    apiKey: preset.apiConfig.apiKey || '',
    model: preset.apiConfig.model || '',
    max_tokens: Number(preset.apiConfig.max_tokens || 60000),
    temperature: Number(preset.apiConfig.temperature ?? 1),
    tavernProfile: preset.tavernProfile || '',
    bodyParams: preset.apiConfig.bodyParams || '',
    excludeBodyParams: preset.apiConfig.excludeBodyParams || '',
    requestHeaders: preset.apiConfig.requestHeaders || '',
    // 草稿与请求体必须用同一套归一化：旧预设缺失该字段时运行时按 strict 发送，
    // 草稿若显示为「未选择」，用户直接保存就会把行为静默改成 none。
    promptPostProcessing: normalizePromptPostProcessing_ACU(preset.apiConfig.promptPostProcessing),
    customApiFormat: normalizeCustomApiFormat_ACU(preset.apiConfig.customApiFormat),
    reasoningEffort: normalizeReasoningEffort_ACU(
      preset.apiConfig.reasoningEffort ?? (preset.apiConfig as { reasoning_effort?: unknown }).reasoning_effort,
    ),
    contextToolTransportEnabled: preset.apiConfig.contextToolTransportEnabled !== false,
  };
}

export function apiPresetFromDraft(draft: ApiPresetDraft): AcuV2ApiPreset {
  return {
    name: draft.name.trim(),
    apiMode: draft.apiMode,
    tavernProfile: draft.tavernProfile.trim(),
    apiConfig: {
      url: draft.url.trim(),
      apiKey: draft.apiKey,
      model: draft.model.trim(),
      useMainApi: draft.useMainApi,
      requestTimeoutSeconds: normalizeApiRequestTimeout_ACU(draft.requestTimeoutSeconds),
      sendViaTavern: draft.sendViaTavern === true,
      max_tokens: Math.max(1, Math.floor(Number(draft.max_tokens) || 60000)),
      temperature: Number.isFinite(Number(draft.temperature)) ? Number(draft.temperature) : 1,
      bodyParams: draft.bodyParams || '',
      excludeBodyParams: draft.excludeBodyParams || '',
      requestHeaders: draft.requestHeaders || '',
      promptPostProcessing: normalizePromptPostProcessing_ACU(draft.promptPostProcessing),
      customApiFormat: normalizeCustomApiFormat_ACU(draft.customApiFormat),
      reasoningEffort: normalizeReasoningEffort_ACU(draft.reasoningEffort),
      contextToolTransportEnabled: draft.contextToolTransportEnabled !== false,
    },
  };
}
