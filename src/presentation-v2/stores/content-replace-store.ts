/**
 * content-replace-store — 正文替换页设置与操作边界
 *
 * v2 页面只依赖本 store；旧 settings / chat / optimization service
 * 调用集中在这里，避免 Vue 组件跨进旧 presentation 层。
 */
import { defineStore } from 'pinia';
import { normalizeExcludeRules_ACU, normalizeExtractRules_ACU, logError_ACU } from '../../shared/utils';
import * as sharedDefaults from '../../shared/defaults';
import * as chatService from '../../service/chat/chat-service';
import type { ContentReplaceMessageState_ACU } from '../../service/chat/chat-service';
import { performContentOptimization_ACU, type ContentReplaceMode_ACU } from '../../service/optimization/content-optimization';
import { getLastOptimizedMessageIndex_ACU } from '../../service/plot/plot-logic';
import { settings_ACU } from '../../service/runtime/state-manager';
import { saveSettings_ACU } from '../../service/settings/settings-service';
import { useToastStore } from './toast-store';

export type ContentReplaceMessageKind = 'info' | 'success' | 'warning' | 'error';
export type ContentReplaceBusyAction = '' | 'test' | 'reoptimize' | 'manual-run' | 'switch-version' | 'import-presets' | 'export-preset';

export interface ContentReplaceMessage {
  kind: ContentReplaceMessageKind;
  text: string;
  at: number;
}

import type { SharedWorldbookConfig_ACU, SharedWorldbookSource_ACU } from '../../service/worldbook/shared-worldbook-reader';

export interface ContentReplaceRulePair {
  start: string;
  end: string;
}

export type ContentReplaceWorldbookSource = SharedWorldbookSource_ACU;
export type ContentReplaceWorldbookConfig = SharedWorldbookConfig_ACU;

export interface ContentReplacePromptSegment {
  role: string;
  content: string;
  deletable?: boolean;
  mainSlot?: 'A' | 'B' | '';
  isMain?: boolean;
  isMain2?: boolean;
}

export interface ContentReplacePreset {
  name: string;
  mode?: ContentReplaceMode_ACU;
  promptGroup: ContentReplacePromptSegment[];
}

const DEFAULT_CONTENT_REPLACE_PRESET_NAME = '默认预设';
export const CUSTOM_CONTENT_REPLACE_PRESET_VALUE = '__acu_content_replace_custom__';

interface ContentReplaceState {
  enabled: boolean;
  autoOptimize: boolean;
  rewriteMode: ContentReplaceMode_ACU;
  apiPreset: string;
  apiPresetNames: string[];
  seamlessMode: boolean;
  autoApply: boolean;
  showDiff: boolean;
  parallelMode: boolean;
  minLength: number;
  maxOptimizations: number;
  loopCount: number;
  retryCount: number;
  extractTags: string;
  excludeTags: string;
  extractRules: ContentReplaceRulePair[];
  excludeRules: ContentReplaceRulePair[];
  worldbookConfig: ContentReplaceWorldbookConfig;
  promptGroup: ContentReplacePromptSegment[];
  replacePromptGroup: ContentReplacePromptSegment[];
  rewritePromptGroup: ContentReplacePromptSegment[];
  promptDirty: boolean;
  promptPresets: ContentReplacePreset[];
  activePresetHint: string;
  presetNameDraft: string;
  manualFeedback: string;
  targetMessageState: ContentReplaceMessageState_ACU;
  testInput: string;
  testOutput: string;
  lastOptimizedMessageIndex: number;
  busyAction: ContentReplaceBusyAction;
  message: ContentReplaceMessage | null;
}

function resolvePresetMode(preset: { mode?: unknown } | null | undefined): ContentReplaceMode_ACU {
  return preset?.mode === 'rewrite' ? 'rewrite' : 'replace';
}

function emptyTargetMessageState(): ContentReplaceMessageState_ACU {
  return {
    hasTarget: false,
    messageIndex: -1,
    messageId: null,
    swipeId: 0,
    isRunning: false,
    hasRevision: false,
    isManuallyEdited: false,
    activeVersion: null,
    canSwitchOriginal: false,
    canSwitchOptimized: false,
    mode: null,
    lastFeedback: '',
    summary: '',
    updatedAt: null,
  };
}

function readTargetMessageStateSafe(): ContentReplaceMessageState_ACU {
  if ('getContentReplaceMessageState_ACU' in chatService && typeof chatService.getContentReplaceMessageState_ACU === 'function') {
    return chatService.getContentReplaceMessageState_ACU();
  }
  const idx = getLastOptimizedMessageIndex_ACU();
  if (idx >= 0) {
    return {
      ...emptyTargetMessageState(),
      hasTarget: true,
      messageIndex: idx,
    };
  }
  return emptyTargetMessageState();
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null));
}

function normalizeInteger(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function normalizePromptSegment(raw: any): ContentReplacePromptSegment | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const role = typeof raw.role === 'string' && raw.role.trim() ? raw.role : 'USER';
  const mainSlot = raw.mainSlot === 'A' || raw.mainSlot === 'B' ? raw.mainSlot : '';
  return {
    role,
    content: typeof raw.content === 'string' ? raw.content : '',
    deletable: raw.deletable !== false,
    ...(mainSlot ? { mainSlot } : {}),
    ...(raw.isMain ? { isMain: true } : {}),
    ...(raw.isMain2 ? { isMain2: true } : {}),
  };
}

function normalizePromptGroup(raw: unknown, mode: ContentReplaceMode_ACU = 'replace'): ContentReplacePromptSegment[] {
  const source = Array.isArray(raw) ? raw : [];
  const normalized = source
    .map(normalizePromptSegment)
    .filter((item): item is ContentReplacePromptSegment => !!item);
  return normalized.length ? normalized : defaultPromptGroup(mode);
}

function normalizePresets(raw: unknown): ContentReplacePreset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ContentReplacePreset[] = [];
  for (const item of raw) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const mode = resolvePresetMode(item);
    const dedupKey = `${mode}\0${name}`;
    if (!name || name === DEFAULT_CONTENT_REPLACE_PRESET_NAME || name === CUSTOM_CONTENT_REPLACE_PRESET_VALUE || seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({
      name,
      mode,
      promptGroup: normalizePromptGroup(item?.promptGroup, mode),
    });
  }
  return out;
}

function normalizeWorldbookConfig(raw: unknown): ContentReplaceWorldbookConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { source: 'character', manualSelection: [] };
  }
  const record = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const manualSelection: string[] = [];
  if (Array.isArray(record.manualSelection)) {
    for (const item of record.manualSelection) {
      if (typeof item !== 'string' || !item.trim() || seen.has(item)) continue;
      seen.add(item);
      manualSelection.push(item);
    }
  }
  return {
    source: record.source === 'manual' ? 'manual' : 'character',
    manualSelection,
  };
}

function coerceRulePairs(rules: unknown): ContentReplaceRulePair[] {
  return Array.isArray(rules)
    ? rules.map((rule: any) => ({
        start: String(rule?.start ?? ''),
        end: String(rule?.end ?? ''),
      }))
    : [];
}

function ensureSettingsShape(): Record<string, any> {
  if (!settings_ACU.contentOptimizationSettings || typeof settings_ACU.contentOptimizationSettings !== 'object') {
    settings_ACU.contentOptimizationSettings = {};
  }
  const cfg = settings_ACU.contentOptimizationSettings as Record<string, any>;
  cfg.enabled = cfg.enabled === true;
  cfg.autoOptimize = cfg.autoOptimize !== false;
  cfg.rewriteMode = cfg.rewriteMode === 'rewrite' ? 'rewrite' : 'replace';
  cfg.apiPreset = typeof cfg.apiPreset === 'string' ? cfg.apiPreset : '';
  cfg.seamlessMode = cfg.seamlessMode !== false;
  cfg.autoApply = cfg.autoApply !== false;
  cfg.showDiff = cfg.showDiff !== false;
  cfg.parallelMode = cfg.parallelMode === true;
  cfg.minLength = normalizeInteger(cfg.minLength, 100, 0, 1000000);
  cfg.maxOptimizations = normalizeInteger(cfg.maxOptimizations, 10, 1, 100);
  cfg.loopCount = normalizeInteger(cfg.loopCount, 1, 1, 10);
  cfg.retryCount = normalizeInteger(cfg.retryCount, 3, 1, 10);
  cfg.extractTags = typeof cfg.extractTags === 'string' ? cfg.extractTags : '';
  cfg.excludeTags = typeof cfg.excludeTags === 'string' ? cfg.excludeTags : '';
  cfg.extractRules = normalizeExtractRules_ACU(cfg.extractRules, cfg.extractTags);
  cfg.excludeRules = normalizeExcludeRules_ACU(cfg.excludeRules, cfg.excludeTags);
  cfg.worldbookConfig = normalizeWorldbookConfig(cfg.worldbookConfig);
  cfg.promptGroup = normalizePromptGroup(cfg.promptGroup, 'replace');
  cfg.rewritePromptGroup = normalizePromptGroup(cfg.rewritePromptGroup, 'rewrite');
  cfg.promptPresets = normalizePresets(cfg.promptPresets);
  return cfg;
}

function readApiPresetNames(): string[] {
  if (!Array.isArray(settings_ACU.apiPresets)) return [];
  return settings_ACU.apiPresets
    .map((preset: any) => String(preset?.name || '').trim())
    .filter(Boolean);
}

function setMessage(store: ContentReplaceState, kind: ContentReplaceMessageKind, text: string): void {
  store.message = { kind, text, at: Date.now() };
}

function clearMessageAndToast(store: ContentReplaceState, kind: 'success' | 'info' | 'warning' | 'error', text: string, options?: { muteable?: boolean }): void {
  store.message = null;
  useToastStore()[kind](text, options);
}

function promptFingerprint(segments: ContentReplacePromptSegment[]): string {
  return JSON.stringify(
    segments.map(seg => ({
      role: seg.role,
      content: seg.content,
      mainSlot: seg.mainSlot || '',
      isMain: seg.isMain === true,
      isMain2: seg.isMain2 === true,
    })),
  );
}

function defaultPromptGroup(mode: ContentReplaceMode_ACU = 'replace'): ContentReplacePromptSegment[] {
  if (
    mode === 'rewrite'
    && 'buildDefaultContentRewritePromptGroup_ACU' in sharedDefaults
    && typeof sharedDefaults.buildDefaultContentRewritePromptGroup_ACU === 'function'
  ) {
    const rewriteBuilt = sharedDefaults.buildDefaultContentRewritePromptGroup_ACU();
    if (Array.isArray(rewriteBuilt) && rewriteBuilt.length > 0) {
      return clone(rewriteBuilt);
    }
  }
  return clone(sharedDefaults.buildDefaultContentOptimizationPromptGroup_ACU());
}

function isDefaultPromptGroupForMode(segments: ContentReplacePromptSegment[], mode: ContentReplaceMode_ACU): boolean {
  return promptFingerprint(segments) === promptFingerprint(defaultPromptGroup(mode));
}

function findMatchingPresetName(
  promptGroup: ContentReplacePromptSegment[],
  presets: ContentReplacePreset[],
  preferredName = '',
): string {
  const fingerprint = promptFingerprint(promptGroup);
  const preferred = preferredName
    ? presets.find(preset => preset.name === preferredName)
    : null;
  if (preferred && promptFingerprint(preferred.promptGroup) === fingerprint) return preferred.name;
  return presets.find(preset => promptFingerprint(preset.promptGroup) === fingerprint)?.name || '';
}

function uniquePresetName(existing: ContentReplacePreset[], baseName: string): string {
  const base = String(baseName || '').trim() || '新正文替换预设';
  let candidate = base;
  let suffix = 1;
  while (existing.some(p => p.name === candidate) || candidate === DEFAULT_CONTENT_REPLACE_PRESET_NAME) {
    suffix += 1;
    candidate = `${base} (${suffix})`;
  }
  return candidate;
}

function persist(): void {
  saveSettings_ACU();
}

function downloadJson(filename: string, data: unknown): void {
  const jsonString = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function readFileText(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'));
    reader.readAsText(file, 'UTF-8');
  });
}

function formatOptimizationResult(result: any): string {
  if (!result?.success) return `优化失败：${result?.error || '未知错误'}`;
  const optimizations = Array.isArray(result.optimizations) ? result.optimizations : [];
  const lines = [
    `优化完成：${optimizations.length} 处建议`,
    `摘要：${result.summary || '无'}`,
    '',
  ];
  optimizations.forEach((opt: any, index: number) => {
    lines.push(`[${index + 1}] ${opt.plan || opt.reason || '未说明'}`);
    lines.push(`原文：${String(opt.original || '').slice(0, 120)}`);
    lines.push(`替换：${String(opt.optimized || '').slice(0, 120)}`);
    lines.push('');
  });
  lines.push('=== 优化后全文 ===');
  lines.push(String(result.optimizedContent || ''));
  return lines.join('\n');
}

export const useContentReplaceStore = defineStore('acu-v2-content-replace', {
  state: (): ContentReplaceState => ({
    enabled: false,
    autoOptimize: true,
    rewriteMode: 'replace',
    apiPreset: '',
    apiPresetNames: [],
    seamlessMode: true,
    autoApply: true,
    showDiff: true,
    parallelMode: false,
    minLength: 100,
    maxOptimizations: 10,
    loopCount: 1,
    retryCount: 3,
    extractTags: '',
    excludeTags: '',
    extractRules: [],
    excludeRules: [],
    worldbookConfig: { source: 'character', manualSelection: [] },
    promptGroup: [],
    replacePromptGroup: [],
    rewritePromptGroup: [],
    promptDirty: false,
    promptPresets: [],
    activePresetHint: '',
    presetNameDraft: '',
    manualFeedback: '',
    targetMessageState: emptyTargetMessageState(),
    testInput: '',
    testOutput: '',
    lastOptimizedMessageIndex: -1,
    busyAction: '',
    message: null,
  }),
  getters: {
    currentModePresets(state): ContentReplacePreset[] {
      return state.promptPresets.filter(preset => resolvePresetMode(preset) === state.rewriteMode);
    },
    hasSelectedPreset(state): boolean {
      const modePresets = state.promptPresets.filter(preset => resolvePresetMode(preset) === state.rewriteMode);
      const selected = findMatchingPresetName(state.promptGroup, modePresets, state.activePresetHint);
      return !!selected;
    },
    selectedPresetName(state): string {
      const modePresets = state.promptPresets.filter(preset => resolvePresetMode(preset) === state.rewriteMode);
      const selected = findMatchingPresetName(state.promptGroup, modePresets, state.activePresetHint);
      if (selected) return selected;
      if (isDefaultPromptGroupForMode(state.promptGroup, state.rewriteMode)) return '';
      return CUSTOM_CONTENT_REPLACE_PRESET_VALUE;
    },
    promptSegmentCount(state): number {
      return state.promptGroup.length;
    },
    defaultPromptSegmentCount(state): number {
      return defaultPromptGroup(state.rewriteMode).length;
    },
    activePresetLabel(state): string {
      const modePresets = state.promptPresets.filter(preset => resolvePresetMode(preset) === state.rewriteMode);
      const selected = findMatchingPresetName(state.promptGroup, modePresets, state.activePresetHint);
      if (selected) return selected;
      return isDefaultPromptGroupForMode(state.promptGroup, state.rewriteMode)
        ? DEFAULT_CONTENT_REPLACE_PRESET_NAME
        : '自定义提示词';
    },
    promptTemplateMode(state): 'default' | 'custom' {
      return isDefaultPromptGroupForMode(state.promptGroup, state.rewriteMode)
        ? 'default'
        : 'custom';
    },
    lastOptimizedLabel(state): string {
      const target = state.targetMessageState;
      if (target.messageIndex >= 0) {
        const versionBadge = target.activeVersion === 'original'
          ? ' · 原稿'
          : target.activeVersion === 'optimized'
            ? (target.mode === 'rewrite' ? ' · 重写版' : ' · 替换版')
            : '';
        return `第 ${target.messageIndex + 1} 条消息${versionBadge}`;
      }
      return state.lastOptimizedMessageIndex >= 0
        ? `第 ${state.lastOptimizedMessageIndex + 1} 条消息`
        : '暂无可处理的 AI 消息';
    },
    canRunManual(state): boolean {
      return !state.busyAction && !state.targetMessageState.isRunning
        && (state.targetMessageState.hasTarget || state.lastOptimizedMessageIndex >= 0);
    },
    canSwitchVersion(state): boolean {
      return !state.busyAction
        && (state.targetMessageState.canSwitchOriginal || state.targetMessageState.canSwitchOptimized);
    },
    switchVersionLabel(state): string {
      if (state.targetMessageState.activeVersion === 'original') {
        return state.targetMessageState.mode === 'rewrite' ? '返回重写版' : '返回替换版';
      }
      return '查看原稿';
    },
  },
  actions: {
    refreshFromSettings(options: { preserveDirtyPrompt?: boolean } = {}): void {
      const keepDirtyDraft = options.preserveDirtyPrompt === true && this.promptDirty;
      const draftPromptGroup = keepDirtyDraft ? clone(this.promptGroup) : null;
      const cfg = ensureSettingsShape();
      this.enabled = cfg.enabled === true;
      this.autoOptimize = cfg.autoOptimize !== false;
      this.rewriteMode = cfg.rewriteMode === 'rewrite' ? 'rewrite' : 'replace';
      this.apiPresetNames = readApiPresetNames();
      this.apiPreset = this.apiPresetNames.includes(cfg.apiPreset) ? cfg.apiPreset : '';
      if (cfg.apiPreset !== this.apiPreset) cfg.apiPreset = this.apiPreset;
      this.seamlessMode = cfg.seamlessMode !== false;
      this.autoApply = cfg.autoApply !== false;
      this.showDiff = cfg.showDiff !== false;
      this.parallelMode = cfg.parallelMode === true;
      this.minLength = cfg.minLength;
      this.maxOptimizations = cfg.maxOptimizations;
      this.loopCount = cfg.loopCount;
      this.retryCount = cfg.retryCount;
      this.extractTags = cfg.extractTags || '';
      this.excludeTags = cfg.excludeTags || '';
      this.extractRules = clone(cfg.extractRules || []);
      this.excludeRules = clone(cfg.excludeRules || []);
      this.worldbookConfig = clone(cfg.worldbookConfig);
      this.replacePromptGroup = clone(cfg.promptGroup || []);
      this.rewritePromptGroup = clone(cfg.rewritePromptGroup || []);
      if (keepDirtyDraft && draftPromptGroup) {
        this.promptGroup = draftPromptGroup;
        this.promptDirty = true;
      } else {
        this.promptGroup = clone(this.rewriteMode === 'rewrite' ? this.rewritePromptGroup : this.replacePromptGroup);
        this.promptDirty = false;
      }
      this.promptPresets = clone(cfg.promptPresets || []);
      this.lastOptimizedMessageIndex = getLastOptimizedMessageIndex_ACU();
      this.targetMessageState = readTargetMessageStateSafe();
      if (this.activePresetHint && !findMatchingPresetName(this.promptGroup, this.currentModePresets, this.activePresetHint)) {
        this.activePresetHint = '';
      }
    },
    saveToSettings(options: { persistPromptGroup?: boolean } = {}): void {
      const persistPromptGroup = options.persistPromptGroup ?? !this.promptDirty;
      const cfg = ensureSettingsShape();
      cfg.enabled = this.enabled;
      cfg.autoOptimize = this.autoOptimize;
      cfg.rewriteMode = this.rewriteMode;
      cfg.apiPreset = this.apiPreset;
      cfg.seamlessMode = this.seamlessMode;
      cfg.autoApply = this.autoApply;
      cfg.showDiff = this.showDiff;
      cfg.parallelMode = this.parallelMode;
      cfg.minLength = normalizeInteger(this.minLength, 100, 0, 1000000);
      cfg.maxOptimizations = normalizeInteger(this.maxOptimizations, 10, 1, 100);
      cfg.loopCount = normalizeInteger(this.loopCount, 1, 1, 10);
      cfg.retryCount = normalizeInteger(this.retryCount, 3, 1, 10);
      cfg.extractTags = this.extractTags;
      cfg.excludeTags = this.excludeTags;
      cfg.extractRules = normalizeExtractRules_ACU(this.extractRules, this.extractTags);
      cfg.excludeRules = normalizeExcludeRules_ACU(this.excludeRules, this.excludeTags);
      cfg.worldbookConfig = normalizeWorldbookConfig(this.worldbookConfig);
      if (persistPromptGroup) {
        if (this.rewriteMode === 'rewrite') {
          cfg.rewritePromptGroup = normalizePromptGroup(this.promptGroup, 'rewrite');
          cfg.promptGroup = normalizePromptGroup(this.replacePromptGroup, 'replace');
        } else {
          cfg.promptGroup = normalizePromptGroup(this.promptGroup, 'replace');
          cfg.rewritePromptGroup = normalizePromptGroup(this.rewritePromptGroup, 'rewrite');
        }
      }
      cfg.promptPresets = normalizePresets(this.promptPresets);
      persist();
      this.refreshFromSettings({ preserveDirtyPrompt: !persistPromptGroup });
    },
    setBoolean(key: 'enabled' | 'autoOptimize' | 'seamlessMode' | 'autoApply' | 'showDiff' | 'parallelMode', value: boolean): void {
      this[key] = !!value;
      this.saveToSettings({ persistPromptGroup: false });
    },
    setRewriteMode(mode: string): void {
      const nextMode: ContentReplaceMode_ACU = mode === 'rewrite' ? 'rewrite' : 'replace';
      if (this.rewriteMode === nextMode) return;
      const cfg = ensureSettingsShape();
      cfg.rewriteMode = nextMode;
      persist();
      // 仅落盘模式切换本身，不将抽屉里未点击保存的 promptDirty 草稿静默写入配置
      this.rewriteMode = nextMode;
      this.replacePromptGroup = clone(cfg.promptGroup || []);
      this.rewritePromptGroup = clone(cfg.rewritePromptGroup || []);
      this.promptGroup = clone(nextMode === 'rewrite' ? this.rewritePromptGroup : this.replacePromptGroup);
      this.promptDirty = false;
      this.activePresetHint = findMatchingPresetName(this.promptGroup, this.currentModePresets, this.activePresetHint);
    },
    setString(key: 'apiPreset' | 'extractTags' | 'excludeTags' | 'presetNameDraft' | 'manualFeedback' | 'testInput', value: string): void {
      this[key] = String(value ?? '');
      if (key !== 'presetNameDraft' && key !== 'manualFeedback' && key !== 'testInput') {
        this.saveToSettings({ persistPromptGroup: false });
      }
    },
    setNumber(key: 'minLength' | 'maxOptimizations' | 'loopCount' | 'retryCount', value: number | string): void {
      const bounds = {
        minLength: [100, 0, 1000000],
        maxOptimizations: [10, 1, 100],
        loopCount: [1, 1, 10],
        retryCount: [3, 1, 10],
      } as const;
      const [fallback, min, max] = bounds[key];
      this[key] = normalizeInteger(value, fallback, min, max);
      this.saveToSettings({ persistPromptGroup: false });
    },
    setExtractRules(value: ContentReplaceRulePair[]): void {
      this.extractRules = coerceRulePairs(value);
      const cfg = ensureSettingsShape();
      cfg.extractRules = normalizeExtractRules_ACU(this.extractRules, this.extractTags);
      cfg.extractTags = this.extractTags;
      persist();
    },
    setExcludeRules(value: ContentReplaceRulePair[]): void {
      this.excludeRules = coerceRulePairs(value);
      const cfg = ensureSettingsShape();
      cfg.excludeRules = normalizeExcludeRules_ACU(this.excludeRules, this.excludeTags);
      cfg.excludeTags = this.excludeTags;
      persist();
    },
    setWorldbookSource(source: string): void {
      const nextSource: ContentReplaceWorldbookSource = source === 'manual' ? 'manual' : 'character';
      this.worldbookConfig = {
        ...this.worldbookConfig,
        source: nextSource,
      };
      this.saveToSettings({ persistPromptGroup: false });
    },
    toggleWorldbookSelection(name: string, checked: boolean): void {
      const rawName = String(name ?? '');
      if (!rawName.trim()) return;
      const current = this.worldbookConfig.manualSelection.filter(item => item !== rawName);
      const nextSelection = checked ? [...current, rawName] : current;
      this.worldbookConfig = {
        ...this.worldbookConfig,
        manualSelection: nextSelection,
      };
      this.saveToSettings({ persistPromptGroup: false });
    },
    addPromptSegment(position: 'top' | 'bottom'): void {
      const segment: ContentReplacePromptSegment = { role: 'USER', content: '', deletable: true };
      if (position === 'top') this.promptGroup.unshift(segment);
      else this.promptGroup.push(segment);
      this.promptDirty = true;
    },
    updatePromptSegment(index: number, patch: Partial<ContentReplacePromptSegment>): void {
      if (index < 0 || index >= this.promptGroup.length) return;
      this.promptGroup[index] = { ...this.promptGroup[index], ...patch };
      this.promptDirty = true;
    },
    deletePromptSegment(index: number): void {
      const target = this.promptGroup[index];
      if (!target || target.deletable === false) return;
      this.promptGroup.splice(index, 1);
      this.promptDirty = true;
    },
    resetPromptGroup(): void {
      this.promptGroup = defaultPromptGroup(this.rewriteMode);
      this.promptDirty = true;
      setMessage(this, 'warning', '已载入默认正文替换提示词组，保存后生效。');
    },
    savePromptGroup(): void {
      this.saveToSettings({ persistPromptGroup: true });
      clearMessageAndToast(this, 'success', '正文替换提示词已保存。');
    },
    savePromptGroupToPreset(name: string): void {
      const normalized = String(name || '').trim();
      if (!normalized || normalized === CUSTOM_CONTENT_REPLACE_PRESET_VALUE) {
        this.savePromptGroup();
        return;
      }
      const index = this.promptPresets.findIndex(
        p => p.name === normalized && resolvePresetMode(p) === this.rewriteMode,
      );
      if (index < 0) {
        setMessage(this, 'warning', '找不到要保存的正文替换预设。');
        return;
      }
      this.promptPresets[index] = {
        name: normalized,
        mode: this.rewriteMode,
        promptGroup: normalizePromptGroup(this.promptGroup, this.rewriteMode),
      };
      this.activePresetHint = normalized;
      this.presetNameDraft = normalized;
      this.saveToSettings({ persistPromptGroup: true });
      clearMessageAndToast(this, 'success', `预设"${normalized}"已更新。`);
    },
    selectPreset(name: string): void {
      const normalized = String(name || '').trim();
      if (normalized === CUSTOM_CONTENT_REPLACE_PRESET_VALUE) return;
      if (!normalized) {
        this.activePresetHint = '';
        this.presetNameDraft = '';
        this.promptGroup = defaultPromptGroup(this.rewriteMode);
        this.saveToSettings({ persistPromptGroup: true });
        this.message = null;
        return;
      }
      const preset = this.promptPresets.find(
        p => p.name === normalized && resolvePresetMode(p) === this.rewriteMode,
      );
      if (!preset) return;
      this.activePresetHint = preset.name;
      this.presetNameDraft = preset.name;
      this.promptGroup = clone(preset.promptGroup);
      this.saveToSettings({ persistPromptGroup: true });
      this.message = null;
    },
    savePreset(): void {
      const selected = this.hasSelectedPreset ? this.selectedPresetName : '';
      const name = String(this.presetNameDraft || selected || '').trim();
      if (!name) {
        setMessage(this, 'warning', '请先填写预设名称。');
        return;
      }
      if (name === DEFAULT_CONTENT_REPLACE_PRESET_NAME || name === CUSTOM_CONTENT_REPLACE_PRESET_VALUE) {
        setMessage(this, 'warning', '「默认预设」是内置预设，请换一个名称保存。');
        return;
      }
      const nextPreset: ContentReplacePreset = {
        name,
        mode: this.rewriteMode,
        promptGroup: normalizePromptGroup(this.promptGroup, this.rewriteMode),
      };
      const existingIndex = this.promptPresets.findIndex(
        p => p.name === name && resolvePresetMode(p) === this.rewriteMode,
      );
      if (existingIndex >= 0) this.promptPresets[existingIndex] = nextPreset;
      else this.promptPresets.push(nextPreset);
      this.activePresetHint = name;
      this.presetNameDraft = name;
      this.saveToSettings({ persistPromptGroup: true });
      clearMessageAndToast(this, 'success', `预设"${name}"已保存。`);
    },
    createPresetFromDefault(): void {
      const name = uniquePresetName(this.currentModePresets, '新正文替换预设');
      const nextPreset: ContentReplacePreset = {
        name,
        mode: this.rewriteMode,
        promptGroup: defaultPromptGroup(this.rewriteMode),
      };
      this.promptPresets.push(nextPreset);
      this.activePresetHint = name;
      this.presetNameDraft = name;
      this.promptGroup = clone(nextPreset.promptGroup);
      this.saveToSettings({ persistPromptGroup: true });
      this.message = null;
    },
    deletePreset(): void {
      this.deletePresetByName(this.selectedPresetName);
    },
    deletePresetByName(name: string): void {
      if (!name) return;
      const wasSelected = this.selectedPresetName === name;
      this.promptPresets = this.promptPresets.filter(
        p => !(p.name === name && resolvePresetMode(p) === this.rewriteMode),
      );
      if (wasSelected) {
        this.activePresetHint = '';
        this.promptGroup = defaultPromptGroup(this.rewriteMode);
      }
      if (this.presetNameDraft === name) this.presetNameDraft = '';
      this.saveToSettings({ persistPromptGroup: wasSelected });
      this.message = null;
    },
    renamePreset(oldName: string, newName: string): void {
      const source = String(oldName || '').trim();
      const target = String(newName || '').trim();
      if (!source || !target || source === target) return;
      if (target === DEFAULT_CONTENT_REPLACE_PRESET_NAME || target === CUSTOM_CONTENT_REPLACE_PRESET_VALUE) {
        setMessage(this, 'warning', '「默认预设」是内置预设，请换一个名称。');
        return;
      }
      const sourceIndex = this.promptPresets.findIndex(
        p => p.name === source && resolvePresetMode(p) === this.rewriteMode,
      );
      if (sourceIndex < 0) {
        setMessage(this, 'warning', '找不到要重命名的正文替换预设。');
        return;
      }
      if (this.promptPresets.some(p => p.name === target && resolvePresetMode(p) === this.rewriteMode)) {
        setMessage(this, 'warning', `预设"${target}"已存在，请换一个名称。`);
        return;
      }
      this.promptPresets[sourceIndex] = {
        ...this.promptPresets[sourceIndex],
        name: target,
        mode: this.rewriteMode,
      };
      if (this.activePresetHint === source) this.activePresetHint = target;
      if (this.presetNameDraft === source) this.presetNameDraft = target;
      this.saveToSettings({ persistPromptGroup: false });
      this.message = null;
    },
    exportSelectedPreset(): void {
      this.exportPresetByName(this.selectedPresetName);
    },
    exportPresetByName(name: string): void {
      const preset = this.promptPresets.find(
        p => p.name === name && resolvePresetMode(p) === this.rewriteMode,
      );
      if (!preset) {
        setMessage(this, 'warning', '请先选择要导出的预设。');
        return;
      }
      this.busyAction = 'export-preset';
      try {
        const safeName = preset.name.replace(/[^a-z0-9_\-\u4e00-\u9fa5]/gi, '_');
        downloadJson(`optimization_preset_${safeName}.json`, [preset]);
        clearMessageAndToast(this, 'success', '正文替换预设 JSON 已导出。');
      } finally {
        this.busyAction = '';
      }
    },
    async importPresets(file: File): Promise<void> {
      this.busyAction = 'import-presets';
      try {
        const text = await readFileText(file);
        const imported = normalizePresets(JSON.parse(text));
        if (!imported.length) throw new Error('未找到有效的正文替换预设。');
        let added = 0;
        let replaced = 0;
        for (const preset of imported) {
          const presetMode = resolvePresetMode(preset);
          const index = this.promptPresets.findIndex(
            p => p.name === preset.name && resolvePresetMode(p) === presetMode,
          );
          if (index >= 0) {
            this.promptPresets[index] = preset;
            replaced += 1;
          } else {
            this.promptPresets.push(preset);
            added += 1;
          }
        }
        const firstForCurrentMode = imported.find(p => resolvePresetMode(p) === this.rewriteMode);
        if (firstForCurrentMode) {
          this.activePresetHint = firstForCurrentMode.name;
          this.presetNameDraft = firstForCurrentMode.name;
          this.promptGroup = clone(firstForCurrentMode.promptGroup);
          this.saveToSettings({ persistPromptGroup: true });
        } else {
          this.saveToSettings({ persistPromptGroup: false });
        }
        clearMessageAndToast(this, 'success', `已导入 ${added} 个正文替换预设，覆盖 ${replaced} 个同名预设。`, { muteable: false });
      } catch (e: any) {
        logError_ACU('[ACU-V2] import content replace presets failed', e);
        setMessage(this, 'error', `导入预设失败：${e?.message || '未知错误'}`);
      } finally {
        this.busyAction = '';
      }
    },
    async runTest(): Promise<void> {
      const input = this.testInput.trim();
      if (input.length < 10) {
        setMessage(this, 'warning', '请输入至少 10 个字符的测试文本。');
        return;
      }
      this.busyAction = 'test';
      this.testOutput = '正在调用 AI 进行正文替换测试...';
      try {
        const options = this.rewriteMode === 'rewrite'
          ? { currentLoop: 1, userMessage: '', mode: 'rewrite' as const }
          : { currentLoop: 1, userMessage: '' };
        const result = await performContentOptimization_ACU(input, options);
        this.testOutput = formatOptimizationResult(result);
        if (result?.success) {
          clearMessageAndToast(this, 'success', '正文替换测试完成。', { muteable: false });
        } else {
          const reason = result?.error || '未知错误';
          setMessage(this, 'error', `正文替换测试失败：${reason}`);
          useToastStore().error(`正文替换测试失败：${reason}`, { muteable: false });
        }
      } catch (e: any) {
        logError_ACU('[ACU-V2] content replace test failed', e);
        const reason = e?.message || '未知错误';
        this.testOutput = `优化出错：${reason}`;
        setMessage(this, 'error', `正文替换测试失败：${reason}`);
        useToastStore().error(`正文替换测试失败：${reason}`, { muteable: false });
      } finally {
        this.busyAction = '';
      }
    },
    async runManualLatest(): Promise<void> {
      if (!('runManualContentReplace_ACU' in chatService) || typeof chatService.runManualContentReplace_ACU !== 'function') {
        await this.reoptimizeLatest();
        return;
      }
      const feedback = this.manualFeedback.trim();
      this.busyAction = 'manual-run';
      try {
        const result = await chatService.runManualContentReplace_ACU({
          feedback,
          mode: this.rewriteMode,
        });
        this.refreshFromSettings({ preserveDirtyPrompt: true });
        if (!result.success) {
          setMessage(this, 'error', result.error || '手动执行失败。');
          useToastStore().error(result.error || '手动执行失败。', { muteable: false });
          return;
        }
        if (!result.applied) {
          clearMessageAndToast(this, 'info', result.summary || '原文无需修改。', { muteable: false });
          return;
        }
        if (feedback && this.manualFeedback.trim() === feedback) {
          this.manualFeedback = '';
        }
        const actionLabel = result.mode === 'rewrite'
          ? '已完成全文重写，可随时切换原稿。'
          : `已替换 ${result.changeCount ?? 1} 处内容，可随时切换原稿。`;
        clearMessageAndToast(this, 'success', actionLabel, { muteable: false });
      } catch (e: any) {
        logError_ACU('[ACU-V2] manual content replace failed', e);
        setMessage(this, 'error', `手动执行失败：${e?.message || '未知错误'}`);
        useToastStore().error(`手动执行失败：${e?.message || '未知错误'}`, { muteable: false });
      } finally {
        this.busyAction = '';
      }
    },
    async toggleLatestVersion(): Promise<void> {
      if (!('switchContentReplaceVersion_ACU' in chatService) || typeof chatService.switchContentReplaceVersion_ACU !== 'function') return;
      this.busyAction = 'switch-version';
      try {
        const result = await chatService.switchContentReplaceVersion_ACU('toggle');
        this.refreshFromSettings({ preserveDirtyPrompt: true });
        if (!result.success) {
          setMessage(this, 'warning', result.error || '切换原稿版本失败。');
          return;
        }
        const label = result.activeVersion === 'original' ? '已切换至原稿。' : '已切换回替换/重写版。';
        clearMessageAndToast(this, 'info', label);
      } catch (e: any) {
        logError_ACU('[ACU-V2] switch content replace version failed', e);
        setMessage(this, 'error', `切换版本失败：${e?.message || '未知错误'}`);
      } finally {
        this.busyAction = '';
      }
    },
    async reoptimizeLatest(): Promise<void> {
      if (!this.enabled) {
        setMessage(this, 'warning', '正文替换功能未启用。');
        return;
      }
      const messageIndex = getLastOptimizedMessageIndex_ACU();
      this.lastOptimizedMessageIndex = messageIndex;
      if (messageIndex < 0) {
        setMessage(this, 'warning', '当前还没有已被正文替换过的 AI 回复。');
        return;
      }
      this.busyAction = 'reoptimize';
      try {
        const originalContent = chatService.getOriginalContent_ACU(messageIndex);
        if (!originalContent) throw new Error('无法获取上次替换前的原文。');
        const result = await performContentOptimization_ACU(originalContent, { currentLoop: 1, userMessage: '' });
        if (!result?.success) throw new Error(result?.error || '正文替换失败。');
        if (!Array.isArray(result.optimizations) || result.optimizations.length === 0) {
          clearMessageAndToast(this, 'info', '原文已足够好，无需重新替换。', { muteable: false });
          return;
        }
        const success = await chatService.replaceChatMessage_ACU(messageIndex, result.optimizedContent, { originalContent });
        if (!success) throw new Error('写回聊天消息失败。');
        this.refreshFromSettings({ preserveDirtyPrompt: true });
        clearMessageAndToast(this, 'success', `已重新优化并替换 ${result.optimizations.length} 处内容。`, { muteable: false });
      } catch (e: any) {
        logError_ACU('[ACU-V2] reoptimize latest failed', e);
        const reason = e?.message || '未知错误';
        setMessage(this, 'error', `重新优化失败：${reason}`);
        useToastStore().error(`重新优化失败：${reason}`, { muteable: false });
      } finally {
        this.busyAction = '';
      }
    },
  },
});
