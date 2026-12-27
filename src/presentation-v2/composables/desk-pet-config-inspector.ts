/**
 * desk-pet-config-inspector — 奶龙桌宠「检测当前配置」纯只读派生与脱敏模块。
 *
 * 设计边界：
 * 1. 纯同步、纯只读：不发网络请求、不触发世界书异步 IO、不改写 settings_ACU。
 * 2. 中性客观呈现：个人自定义开关不标“偏离默认”警告色；仅预设失效、缺模型/端点、
 *    SQLite 缺 DDL / 不匹配、缺 Rerank、缺召回标签、接管暂停等明确异常才标色。
 * 3. 三层防泄露：
 *    - 白名单字段投影：绝不采集 apiKey、embeddingApiKey、rerankApiKey、requestHeaders 原文、
 *      bodyParams 原文、excludeBodyParams 原文、完整 URL、提示词正文、聊天文件名、隔离标签原文、世界书名原文；
 *    - 隐私身份语义化：世界书只输出语义状态，附加参数/标头只输出「已填写/未填写」；
 *    - 自由文本正则兜底清洗：对预设名/模板名/模型名等用户命名字段拦截误填的密钥、Bearer、URL、IP。
 */
import { ACU_PRODUCT_VERSION_ACU } from '../../shared/product-brand';
import { isTakeoverEnabled_ACU } from '../../shared/takeover-control';
import { validateDDLTextAgainstHeaders_ACU } from '../../shared/ddl-utils';
import { DEFAULT_CHAR_CARD_PROMPT_ACU } from '../../shared/defaults-json.js';
import { globalMeta_ACU } from '../../data/repositories/profile-repo';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import {
  currentChatFileIdentifier_ACU,
  settings_ACU,
} from '../../service/runtime/state-manager';
import { getCurrentStorageMode } from '../../service/table/storage-mode';
import { buildTableFillDefaultPromptSegments_ACU } from '../../service/ai/prompt-builder/table-fill-tools';
import {
  getCurrentTableDisplayData_ACU,
  hasRuntimeTableData_ACU,
} from '../../service/settings/settings-readers';
import { getSortedSheetKeys_ACU } from '../../service/template/chat-scope';
import { getActiveTemplatePresetMeta_ACU } from '../../service/template/template-preset-service';
import {
  getCurrentCharacterScopeKey_ACU,
  getLegacyChatScopeKey_ACU,
} from '../../service/settings/character-scope';
import {
  findPresetByName_ACU,
  normalizeApiConfig_ACU,
  normalizeApiMode_ACU,
  normalizeCustomApiFormat_ACU,
  normalizePresetList_ACU,
  normalizePromptPostProcessing_ACU,
  normalizeReasoningEffort_ACU,
  type ApiPreset_ACU,
  type ApiPromptPostProcessingValue_ACU,
  type ApiReasoningEffort_ACU,
  type CustomApiFormat_ACU,
} from '../../service/settings/api-preset-service';
import { resolveCurrentChatFillMode_ACU } from '../../service/fill-mode/fill-mode-chat-record';
import { evaluatePlotPermissionForCurrentChat_ACU } from '../../service/fill-mode/fill-mode-gate';
import {
  getClassicReadinessForCurrentChat_ACU,
  getHybridAlgoReadinessForCurrentChat_ACU,
} from '../../service/fill-mode/fill-mode-reconcile';
import { inspectHybridAlgoRecallTagHealth_ACU } from '../../service/fill-mode/recall-tag-health';
import { getCurrentVectorMemoryConfig_ACU } from '../../service/vector/vector-memory-config';
import {
  getLoadedAgentWorldbookControl_ACU,
  isAgentWorldbookNativeFallback_ACU,
  isAgentWorldbookRuntimeEnabled_ACU,
} from '../../service/agent/agent-worldbook-runtime-state';
import { isContentReplaceEnabledBySettings } from '../../service/optimization/content-replace-gate';
import { isIndependentModuleEnabled_ACU } from '../../service/settings/independent-modules-service';
import { getCurrentRuntimePlotPresetName_ACU } from '../../service/plot/plot-logic';
import {
  CONTINUATION_FIRST_FLOOR_FIELD_ACU,
  CONTINUATION_GLOBAL_SETTINGS_KEY_ACU,
} from '../../service/continuation/continuation-store';
import { WORLD_SIMULATION_FIRST_FLOOR_FIELD_ACU } from '../../service/simulation/model';
import { FILL_MODE_INTROS } from '../copy/fill-mode-copy';
import type {
  DeskPetConfigTone,
  DeskPetMenuApiBinding,
  DeskPetMenuApiPresetDetail,
  DeskPetMenuConfigField,
  DeskPetMenuConfigSection,
  DeskPetMenuConfigView,
} from '../components/desk-pet-action-menu';

const REDACTED_PLACEHOLDER = '[已脱敏]';

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:sk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password)\s*[:=]\s*[^\s,;'"`]+/gi,
  /\b(?:https?|wss?):\/\/[^\s\]"'<>）)]+/gi,
  /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?\b/g,
];

const CUSTOM_API_FORMAT_LABELS: Record<CustomApiFormat_ACU, string> = {
  openai_compat: 'OpenAI 兼容',
  openai_responses: 'OpenAI Responses',
  claude_messages: 'Claude Messages',
  gemini_interactions: 'Gemini Interactions',
};

const PROMPT_POST_PROCESSING_LABELS: Record<ApiPromptPostProcessingValue_ACU, string> = {
  '': '未选择',
  merge_tools: '合并同角色(含工具)',
  semi: '半严格交替',
  strict: '严格交替',
  single: '单条压缩',
};

const REASONING_EFFORT_LABELS: Record<ApiReasoningEffort_ACU, string> = {
  default: '自动',
  none: 'none',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
};

/** 对所有用户可编辑名称做兜底脱敏，防止名称中误含密钥、URL 或 IP。 */
export function sanitizeDiagnosticText(raw: unknown): string {
  let text = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!text) return '';
  for (const pattern of SENSITIVE_PATTERNS) {
    text = text.replace(pattern, REDACTED_PLACEHOLDER);
  }
  return text.replace(/\s{2,}/g, ' ').trim();
}

function safeCall<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function formatCheckedAt(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatVersionLabel(raw: string): string {
  const clean = sanitizeDiagnosticText(raw);
  if (!clean) return 'dev';
  return /^v/i.test(clean) || clean === 'dev' ? clean : `v${clean}`;
}

function readZeroTkEnabledReadOnly(): boolean {
  if (typeof globalMeta_ACU?.zeroTkOccupyModeGlobal === 'boolean') {
    return globalMeta_ACU.zeroTkOccupyModeGlobal === true;
  }
  return settings_ACU?.zeroTkOccupyModeDefault === true;
}

function normalizePromptRoleForFingerprint(raw: unknown): string {
  const role = String(raw || 'USER').trim();
  if (role === 'assistant') return 'assistant';
  if (role.toUpperCase() === 'SYSTEM') return 'SYSTEM';
  if (role.toUpperCase() === 'USER') return 'USER';
  if (role.toUpperCase() === 'ASSISTANT') return 'assistant';
  return role || 'USER';
}

function normalizePromptSegmentsForFingerprint(input: unknown): Array<{
  role: string;
  content: string;
  deletable: boolean;
  mainSlot: string;
  isMain: boolean;
  isMain2: boolean;
}> {
  const source = Array.isArray(input)
    ? input
    : typeof input === 'string' && input.trim()
      ? [{ role: 'USER', content: input }]
      : DEFAULT_CHAR_CARD_PROMPT_ACU;
  const list = source.map((raw: any) => {
    const slot =
      raw?.mainSlot === 'A' || raw?.isMain === true
        ? 'A'
        : raw?.mainSlot === 'B' || raw?.isMain2 === true
          ? 'B'
          : '';
    return {
      role: normalizePromptRoleForFingerprint(raw?.role),
      content: String(raw?.content ?? ''),
      deletable: slot ? false : raw?.deletable !== false,
      mainSlot: slot,
      isMain: slot === 'A',
      isMain2: slot === 'B',
    };
  });
  for (const slot of ['A', 'B'] as const) {
    let first = -1;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].mainSlot !== slot) continue;
      if (first === -1) {
        first = i;
        list[i].deletable = false;
        list[i].isMain = slot === 'A';
        list[i].isMain2 = slot === 'B';
      } else {
        list[i].mainSlot = '';
        list[i].isMain = false;
        list[i].isMain2 = false;
        list[i].deletable = list[i].deletable !== false;
      }
    }
  }
  return list;
}

/** 判定当前填表提示词是否为内置默认（纯只读，绝不输出提示词正文）。 */
function detectTableFillPromptModeReadOnly(storageMode: 'native' | 'sqlite'): '默认' | '自定义' {
  try {
    const raw = settings_ACU?.charCardPrompt;
    if (!Array.isArray(raw) || raw.length === 0) return '默认';
    const expected = buildTableFillDefaultPromptSegments_ACU(
      storageMode === 'sqlite',
      settings_ACU?.tableFillNativeToolEnabled === true,
    );
    const currentFp = JSON.stringify(normalizePromptSegmentsForFingerprint(raw));
    const expectedFp = JSON.stringify(normalizePromptSegmentsForFingerprint(expected));
    return currentFp === expectedFp ? '默认' : '自定义';
  } catch {
    return '默认';
  }
}

/** 只读读取世界书配置：绝不触发 getCurrentCharSettings_ACU 的规范化写回副作用。 */
function readWorldbookConfigReadOnly(): {
  injectionTarget: string;
  source: 'character' | 'manual';
  manualSelectionCount: number;
} {
  const charSettings = settings_ACU?.characterSettings;
  let cfg: any = null;
  if (charSettings && typeof charSettings === 'object' && !Array.isArray(charSettings)) {
    const primaryKey = safeCall(() => getCurrentCharacterScopeKey_ACU(), '');
    const legacyKey = safeCall(() => getLegacyChatScopeKey_ACU(), '');
    cfg =
      (primaryKey && charSettings[primaryKey]?.worldbookConfig) ||
      (legacyKey && charSettings[legacyKey]?.worldbookConfig) ||
      null;
  }
  if (!cfg || typeof cfg !== 'object') {
    cfg = settings_ACU?.worldbookConfig;
  }
  const target = typeof cfg?.injectionTarget === 'string' ? cfg.injectionTarget.trim() : '';
  const source: 'character' | 'manual' = cfg?.source === 'manual' ? 'manual' : 'character';
  const manualSelection = Array.isArray(cfg?.manualSelection)
    ? cfg.manualSelection.filter((item: unknown) => typeof item === 'string' && item.trim().length > 0)
    : [];
  return {
    injectionTarget: target || 'character',
    source,
    manualSelectionCount: manualSelection.length,
  };
}

function peekFirstFloorFieldReadOnly(field: string): Record<string, any> | null {
  try {
    const chat = getChatArray_ACU();
    const first = Array.isArray(chat) && chat[0] && typeof chat[0] === 'object'
      ? (chat[0] as Record<string, any>)
      : null;
    const raw = first?.[field];
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, any>) : null;
  } catch {
    return null;
  }
}

interface ResolvedRawApiSource {
  /** 去重键：命名预设用 `preset:<name>`，未命名运行配置用 `runtime`。 */
  dedupeKey: string;
  displayName: string;
  apiMode: unknown;
  apiConfig: unknown;
  tavernProfile: unknown;
}

function resolveDefaultApiSourceReadOnly(presets: ApiPreset_ACU[]): ResolvedRawApiSource {
  const chatKey = String(currentChatFileIdentifier_ACU || '').trim() || 'unknown_chat';
  const bindings = settings_ACU?.apiPresetBindingsByChat;
  const boundName =
    bindings && typeof bindings === 'object' && !Array.isArray(bindings)
      ? String((bindings as Record<string, any>)[chatKey]?.presetName || '').trim()
      : '';
  const defaultName = String(settings_ACU?.defaultApiPresetName || '').trim();

  const preset =
    (boundName ? findPresetByName_ACU(presets, boundName) : null) ||
    (defaultName ? findPresetByName_ACU(presets, defaultName) : null);

  if (preset) {
    return {
      dedupeKey: `preset:${preset.name}`,
      displayName: sanitizeDiagnosticText(preset.name),
      apiMode: preset.apiMode,
      apiConfig: preset.apiConfig,
      tavernProfile: preset.tavernProfile,
    };
  }

  return {
    dedupeKey: 'runtime',
    displayName: '当前未命名配置',
    apiMode: settings_ACU?.apiMode,
    apiConfig: settings_ACU?.apiConfig,
    tavernProfile: settings_ACU?.tavernProfile,
  };
}

/** 白名单投影 API 预设明细：不含 apiKey、url、requestHeaders 原文、bodyParams 原文、超时/max_tokens/温度。 */
function buildApiPresetDetail(
  id: string,
  source: ResolvedRawApiSource,
  roles: string[],
): DeskPetMenuApiPresetDetail {
  const mode = normalizeApiMode_ACU(source.apiMode);
  const config = normalizeApiConfig_ACU(source.apiConfig);
  const apiToolEnabledLabel: '开' | '关' = config.contextToolTransportEnabled !== false ? '开' : '关';

  if (mode === 'tavern') {
    const safeProfile = sanitizeDiagnosticText(source.tavernProfile);
    return {
      id,
      name: source.displayName,
      roles,
      connectionType: '酒馆连接预设',
      apiToolEnabledLabel,
      tavernProfile: safeProfile || '未选择',
      isCustomChannel: false,
      tone: safeProfile ? 'neutral' : 'error',
      issueBadge: safeProfile ? undefined : '未选择预设',
    };
  }

  if (config.useMainApi) {
    return {
      id,
      name: source.displayName,
      roles,
      connectionType: '酒馆主 API',
      apiToolEnabledLabel,
      isCustomChannel: false,
      tone: 'neutral',
    };
  }

  const endpointMissing = !config.url.trim();
  const safeModel = sanitizeDiagnosticText(config.model);
  const modelMissing = !safeModel;
  const sendViaTavern = config.sendViaTavern !== false;
  const format = normalizeCustomApiFormat_ACU(config.customApiFormat);
  const reasoning = normalizeReasoningEffort_ACU(config.reasoningEffort);
  const postProcessing = normalizePromptPostProcessing_ACU(config.promptPostProcessing);

  const missingParts: string[] = [];
  if (endpointMissing) missingParts.push('端点');
  if (modelMissing) missingParts.push('模型');

  return {
    id,
    name: source.displayName,
    roles,
    connectionType: '自定义 API',
    apiToolEnabledLabel,
    isCustomChannel: true,
    sendViaLabel: sendViaTavern ? '酒馆转发' : '直连',
    customApiFormatLabel: CUSTOM_API_FORMAT_LABELS[format],
    modelLabel: modelMissing ? '未填写' : safeModel,
    modelMissing,
    endpointMissing,
    reasoningEffortLabel: REASONING_EFFORT_LABELS[reasoning],
    promptPostProcessingLabel: sendViaTavern ? PROMPT_POST_PROCESSING_LABELS[postProcessing] : null,
    hasBodyParams: Boolean(config.bodyParams.trim()),
    hasExcludeBodyParams: Boolean(config.excludeBodyParams.trim()),
    hasRequestHeaders: Boolean(config.requestHeaders.trim()),
    tone: missingParts.length > 0 ? 'error' : 'neutral',
    issueBadge: missingParts.length > 0 ? `缺${missingParts.join('与')}` : undefined,
  };
}

function summarizeApiOverrides(
  overrides: unknown,
  presets: ApiPreset_ACU[],
  unitLabel: string,
): { note?: string; hasInvalid: boolean } {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return { hasInvalid: false };
  }
  let count = 0;
  let invalidCount = 0;
  for (const rawValue of Object.values(overrides as Record<string, unknown>)) {
    const presetName = typeof rawValue === 'string'
      ? rawValue.trim()
      : (rawValue && typeof rawValue === 'object' && (rawValue as any).mode === 'fixed'
          ? String((rawValue as any).presetName || '').trim()
          : '');
    if (!presetName) continue;
    count += 1;
    if (!findPresetByName_ACU(presets, presetName)) {
      invalidCount += 1;
    }
  }
  if (count === 0) return { hasInvalid: false };
  if (invalidCount > 0) {
    return {
      note: `含 ${count} ${unitLabel}单独指定（${invalidCount} 项已失效）`,
      hasInvalid: true,
    };
  }
  return {
    note: `含 ${count} ${unitLabel}单独指定`,
    hasInvalid: false,
  };
}

function buildCoreSection(): { section: DeskPetMenuConfigSection; paused: boolean } {
  const takeoverEnabled = safeCall(() => isTakeoverEnabled_ACU(), true);
  const paused = !takeoverEnabled;

  const storageMode = safeCall(() => getCurrentStorageMode(), 'native') === 'sqlite' ? 'sqlite' : 'native';
  const storageLabel = storageMode === 'sqlite' ? 'SQLite' : '原生 JSON';

  let templateText = '读取失败';
  let templateOk = true;
  try {
    const meta = getActiveTemplatePresetMeta_ACU();
    const name = sanitizeDiagnosticText(meta?.displayName || '默认预设') || '默认预设';
    const scope = sanitizeDiagnosticText(meta?.scopeLabel || '全局') || '全局';
    templateText = `${name}（${scope}）`;
  } catch {
    templateOk = false;
  }

  let tableCount = 0;
  let ddlMissing = 0;
  let ddlInvalid = 0;
  try {
    const hasRuntime = hasRuntimeTableData_ACU();
    const displayData = hasRuntime ? getCurrentTableDisplayData_ACU() : null;
    const keys = displayData ? getSortedSheetKeys_ACU(displayData) || [] : [];
    tableCount = keys.length;
    if (storageMode === 'sqlite' && displayData && keys.length > 0) {
      for (const key of keys) {
        const table = (displayData as Record<string, any>)[key];
        if (!table || typeof table !== 'object') continue;
        const ddl = String(table.sourceData?.ddl || '').trim();
        if (!ddl) {
          ddlMissing += 1;
          continue;
        }
        const headers = Array.isArray(table.content?.[0])
          ? table.content[0].map((cell: unknown) => (cell === null || cell === undefined ? null : String(cell)))
          : [];
        if (!validateDDLTextAgainstHeaders_ACU(ddl, headers).valid) {
          ddlInvalid += 1;
        }
      }
    }
  } catch {
    tableCount = 0;
  }

  let storageTone: DeskPetConfigTone = 'neutral';
  let storageBadge: string | undefined;
  if (storageMode === 'sqlite') {
    if (tableCount === 0) {
      storageBadge = '未加载表';
    } else if (ddlInvalid > 0) {
      storageTone = 'error';
      storageBadge = `DDL 异常 ${ddlInvalid}/${tableCount}`;
    } else if (ddlMissing > 0) {
      storageTone = 'warning';
      storageBadge = `缺 DDL ${ddlMissing}/${tableCount}`;
    } else {
      storageBadge = 'DDL 已适配';
    }
  }

  const autoUpdateEnabled = settings_ACU?.autoUpdateEnabled !== false;
  const streamingEnabled = settings_ACU?.streamingEnabled === true;
  const zeroTkEnabled = readZeroTkEnabledReadOnly();
  const promptMode = detectTableFillPromptModeReadOnly(storageMode);
  const tableCountSuffix = tableCount > 0 ? ` · ${tableCount} 张表` : '';

  const fields: DeskPetMenuConfigField[] = [
    {
      id: 'takeover',
      label: '数据库接管',
      value: paused ? '已暂停' : '运行中',
      tone: paused ? 'warning' : 'neutral',
    },
    {
      id: 'storage-mode',
      label: '存储模式',
      value: storageLabel,
      tone: storageTone,
      badge: storageBadge,
    },
    {
      id: 'auto-update',
      label: '自动填表',
      value: autoUpdateEnabled ? '开' : '关',
      tone: 'neutral',
    },
    {
      id: 'streaming',
      label: '流式输出',
      value: streamingEnabled ? '开' : '关',
      tone: 'neutral',
    },
    {
      id: 'zero-tk',
      label: '0TK 占用',
      value: zeroTkEnabled ? '开' : '关',
      tone: 'neutral',
    },
    {
      id: 'table-prompt-mode',
      label: '填表提示词',
      value: promptMode,
      tone: 'neutral',
    },
    {
      id: 'template',
      label: '表格模板',
      value: `${templateText}${tableCountSuffix}`,
      tone: templateOk ? 'neutral' : 'warning',
      fullWidth: true,
    },
  ];

  return {
    section: { id: 'core', title: '基础与开关', fields },
    paused,
  };
}

function buildFillModeSection(): {
  section: DeskPetMenuConfigSection;
  fillMode: 'classic' | 'vector' | 'llm' | 'crossfire' | 'hybrid_algo';
  plotAllowedNow: boolean;
  keywordAiActive: boolean;
} {
  let fillMode: 'classic' | 'vector' | 'llm' | 'crossfire' | 'hybrid_algo' = 'classic';
  let modeSourceLabel = '';
  let recordInvalid = false;

  try {
    const resolved = resolveCurrentChatFillMode_ACU();
    fillMode = resolved.mode;
    if (resolved.recordStatus === 'invalid') {
      recordInvalid = true;
      modeSourceLabel = '记录异常';
    } else if (resolved.source === 'chat') {
      modeSourceLabel = '对话记录';
    } else if (resolved.source === 'legacy') {
      modeSourceLabel = '历史推导';
    } else if (resolved.source === 'preferred') {
      modeSourceLabel = '跟随偏好';
    }
  } catch {
    recordInvalid = true;
    modeSourceLabel = '读取失败';
  }

  const modeLabel = FILL_MODE_INTROS[fillMode]?.label || fillMode;
  const tableFillToolEnabled = settings_ACU?.tableFillNativeToolEnabled === true;

  const fields: DeskPetMenuConfigField[] = [
    {
      id: 'fill-mode-current',
      label: '当前模式',
      value: modeSourceLabel ? `${modeLabel}（${modeSourceLabel}）` : modeLabel,
      tone: recordInvalid ? 'error' : 'neutral',
      badge: recordInvalid ? '异常' : undefined,
      fullWidth: true,
    },
    {
      id: 'table-fill-native-tool',
      label: '填表使用工具调用',
      value: tableFillToolEnabled ? '开' : '关',
      tone: 'neutral',
    },
  ];

  const plotPermission = safeCall(
    () => evaluatePlotPermissionForCurrentChat_ACU(),
    { allowed: false, reason: 'plot_disabled' as const, behavior: null },
  );
  const plotAllowedNow = plotPermission.allowed === true;

  let keywordAiActive = false;

  if (fillMode === 'classic') {
    const readiness = safeCall(() => getClassicReadinessForCurrentChat_ACU(), null);
    if (!readiness || readiness.status === 'ready' || readiness.status === 'not_classic') {
      fields.push({ id: 'fill-mode-derived', label: '经典状态', value: '已就绪', tone: 'neutral' });
    } else if (readiness.status === 'failed') {
      fields.push({ id: 'fill-mode-derived', label: '经典状态', value: '启用失败', tone: 'error' });
    } else {
      fields.push({ id: 'fill-mode-derived', label: '经典状态', value: '未就绪', tone: 'warning' });
    }
  } else if (fillMode === 'hybrid_algo') {
    const readiness = safeCall(() => getHybridAlgoReadinessForCurrentChat_ACU(), null);
    if (readiness?.status === 'failed') {
      fields.push({ id: 'fill-mode-derived', label: '召回状态', value: '启用失败', tone: 'error' });
    } else if (readiness?.status === 'pending') {
      fields.push({ id: 'fill-mode-derived', label: '召回状态', value: '待加列未就绪', tone: 'warning' });
    } else {
      const health = safeCall(() => inspectHybridAlgoRecallTagHealth_ACU(), null);
      if (!health || !health.available) {
        fields.push({ id: 'fill-mode-derived', label: '召回状态', value: '已就绪 · 暂无纪要表', tone: 'neutral' });
      } else if (!health.hasRecallTagColumn) {
        fields.push({ id: 'fill-mode-derived', label: '召回状态', value: '缺少召回标签列', tone: 'warning' });
      } else if (health.missingCount > 0) {
        fields.push({
          id: 'fill-mode-derived',
          label: '召回状态',
          value: `缺失 ${health.missingCount}/${health.totalRows} 条标签`,
          tone: 'warning',
        });
      } else {
        fields.push({
          id: 'fill-mode-derived',
          label: '召回状态',
          value: health.totalRows > 0 ? '已就绪 · 标签完整' : '已就绪 · 暂无纪要',
          tone: 'neutral',
        });
      }
    }
  } else if (fillMode === 'vector') {
    const vectorConfig = safeCall(() => getCurrentVectorMemoryConfig_ACU(), null);
    const hasEmb = Boolean(
      String(vectorConfig?.embeddingEndpoint || '').trim() &&
      String(vectorConfig?.embeddingModel || '').trim(),
    );
    const hasRerank = Boolean(
      String(vectorConfig?.rerankEndpoint || '').trim() &&
      String(vectorConfig?.rerankModel || '').trim(),
    );
    if (hasEmb && hasRerank) {
      fields.push({ id: 'fill-mode-derived', label: '向量服务', value: 'Embedding / Rerank 已就绪', tone: 'neutral' });
    } else {
      const missing: string[] = [];
      if (!hasEmb) missing.push('Embedding');
      if (!hasRerank) missing.push('Rerank');
      fields.push({ id: 'fill-mode-derived', label: '向量服务', value: `${missing.join('、')} 未配齐`, tone: 'error' });
    }
  } else if (fillMode === 'llm') {
    if (plotAllowedNow) {
      const presetName = sanitizeDiagnosticText(
        safeCall(() => getCurrentRuntimePlotPresetName_ACU({ fallbackToGlobal: true }), ''),
      );
      fields.push({
        id: 'fill-mode-derived',
        label: '剧情推进',
        value: presetName ? `开 · ${presetName}` : '开 · 默认预设',
        tone: 'neutral',
      });
    } else {
      fields.push({ id: 'fill-mode-derived', label: '剧情推进', value: '关（仅表格召回）', tone: 'neutral' });
    }
  } else if (fillMode === 'crossfire') {
    const vectorConfig = safeCall(() => getCurrentVectorMemoryConfig_ACU(), null);
    const hasEmb = Boolean(
      String(vectorConfig?.embeddingEndpoint || '').trim() &&
      String(vectorConfig?.embeddingModel || '').trim(),
    );
    const hasRerankUrl = Boolean(String(vectorConfig?.rerankEndpoint || '').trim());
    const hasRerankModel = Boolean(String(vectorConfig?.rerankModel || '').trim());
    const rerankHalfFilled = hasRerankUrl !== hasRerankModel;
    const rerankReady = hasRerankUrl && hasRerankModel;
    keywordAiActive = vectorConfig?.keywordGenerationEnabled !== false;

    if (!hasEmb || rerankHalfFilled) {
      const issues: string[] = [];
      if (!hasEmb) issues.push('Embedding 未配齐');
      if (rerankHalfFilled) issues.push('Rerank 未配对');
      fields.push({ id: 'fill-mode-vector', label: '向量服务', value: issues.join('；'), tone: 'error' });
    } else {
      fields.push({
        id: 'fill-mode-vector',
        label: '向量服务',
        value: `已就绪（${rerankReady ? '含 Rerank' : '未配 Rerank'} · 关键词AI ${keywordAiActive ? '开' : '关'}）`,
        tone: 'neutral',
      });
    }

    if (plotAllowedNow) {
      const presetName = sanitizeDiagnosticText(
        safeCall(() => getCurrentRuntimePlotPresetName_ACU({ fallbackToGlobal: true }), ''),
      );
      fields.push({
        id: 'fill-mode-plot',
        label: '剧情推进',
        value: presetName ? `开 · ${presetName}` : '开 · 默认预设',
        tone: 'neutral',
        fullWidth: true,
      });
    } else {
      fields.push({ id: 'fill-mode-plot', label: '剧情推进', value: '关', tone: 'neutral', fullWidth: true });
    }
  }

  return {
    section: { id: 'fill-mode', title: '填表模式', fields },
    fillMode,
    plotAllowedNow,
    keywordAiActive,
  };
}

function buildApiBindingsAndPresets(context: {
  fillMode: 'classic' | 'vector' | 'llm' | 'crossfire' | 'hybrid_algo';
  plotAllowedNow: boolean;
  keywordAiActive: boolean;
}): {
  bindings: DeskPetMenuApiBinding[];
  presets: DeskPetMenuApiPresetDetail[];
} {
  const allPresets = normalizePresetList_ACU(settings_ACU?.apiPresets);
  const defaultSource = resolveDefaultApiSourceReadOnly(allPresets);
  const bindings: DeskPetMenuApiBinding[] = [];
  const usedSources = new Map<string, { source: ResolvedRawApiSource; roles: string[] }>();

  const registerSource = (source: ResolvedRawApiSource, roleLabel: string) => {
    const existing = usedSources.get(source.dedupeKey);
    if (existing) {
      if (!existing.roles.includes(roleLabel)) existing.roles.push(roleLabel);
      return;
    }
    usedSources.set(source.dedupeKey, { source, roles: [roleLabel] });
  };

  const addFeatureBinding = (options: {
    id: string;
    label: string;
    roleTag: string;
    configuredPresetName: string;
    note?: string;
    extraTone?: DeskPetConfigTone;
    suffix?: string;
  }) => {
    const rawName = String(options.configuredPresetName || '').trim();
    const suffixText = options.suffix ? ` · ${options.suffix}` : '';
    if (rawName) {
      const safeName = sanitizeDiagnosticText(rawName);
      const matched = findPresetByName_ACU(allPresets, rawName);
      if (!matched) {
        bindings.push({
          id: options.id,
          label: options.label,
          value: `${safeName}（预设已失效）${suffixText}`,
          note: options.note,
          tone: 'error',
        });
        return;
      }
      registerSource(
        {
          dedupeKey: `preset:${matched.name}`,
          displayName: sanitizeDiagnosticText(matched.name),
          apiMode: matched.apiMode,
          apiConfig: matched.apiConfig,
          tavernProfile: matched.tavernProfile,
        },
        options.roleTag,
      );
      bindings.push({
        id: options.id,
        label: options.label,
        value: `${safeName}${suffixText}`,
        note: options.note,
        tone: options.extraTone || 'neutral',
      });
      return;
    }

    registerSource(defaultSource, options.roleTag);
    bindings.push({
      id: options.id,
      label: options.label,
      value: `跟随默认（${defaultSource.displayName}）${suffixText}`,
      note: options.note,
      tone: options.extraTone || 'neutral',
    });
  };

  // 1. 填表 API（必显）
  const tableOverrideSummary = summarizeApiOverrides(
    settings_ACU?.tableApiPresetOverridesByName,
    allPresets,
    '张表',
  );
  addFeatureBinding({
    id: 'api-table',
    label: '填表 API',
    roleTag: '填表',
    configuredPresetName: String(settings_ACU?.tableApiPreset || ''),
    note: tableOverrideSummary.note,
    extraTone: tableOverrideSummary.hasInvalid ? 'warning' : undefined,
  });

  // 2. 剧情推进 API（仅模式允许且开启剧情推进时派生）
  if (context.plotAllowedNow) {
    const plotTaskOverrideSummary = summarizeApiOverrides(
      settings_ACU?.plotTaskApiPresetOverridesById,
      allPresets,
      '个任务',
    );
    addFeatureBinding({
      id: 'api-plot',
      label: '剧情推进 API',
      roleTag: '剧情推进',
      configuredPresetName: String(settings_ACU?.plotApiPreset || ''),
      note: plotTaskOverrideSummary.note,
      extraTone: plotTaskOverrideSummary.hasInvalid ? 'warning' : undefined,
    });
  }

  // 3. 交火关键词 API（仅交火模式且关键词 AI 开启时派生）
  if (context.fillMode === 'crossfire' && context.keywordAiActive) {
    const vectorConfig = safeCall(() => getCurrentVectorMemoryConfig_ACU(), null);
    addFeatureBinding({
      id: 'api-vector-keyword',
      label: '交火关键词 API',
      roleTag: '交火关键词',
      configuredPresetName: String(vectorConfig?.keywordApiPreset || ''),
    });
  }

  // 4. 前置控制 Agent API（仅运行时启用时派生）
  if (safeCall(() => isAgentWorldbookRuntimeEnabled_ACU(), false)) {
    const agentControl = safeCall(() => getLoadedAgentWorldbookControl_ACU(), null);
    const nativeFallback = safeCall(() => isAgentWorldbookNativeFallback_ACU(), false);
    const agentPreset = String(agentControl?.agentApiPreset || '').trim();
    const skillPreset = String(agentControl?.agentSkillApiPreset || '').trim();
    addFeatureBinding({
      id: 'api-agent',
      label: '前置控制 Agent API',
      roleTag: '前置 Agent',
      configuredPresetName: agentPreset,
      extraTone: nativeFallback ? 'warning' : undefined,
      suffix: nativeFallback ? '原生降级' : undefined,
    });
    if (skillPreset && skillPreset !== agentPreset) {
      addFeatureBinding({
        id: 'api-agent-skill',
        label: 'Agent Skill API',
        roleTag: 'Agent Skill',
        configuredPresetName: skillPreset,
      });
    }
  }

  // 5. 正文替换 API（仅总开关开启时派生）
  if (safeCall(() => isContentReplaceEnabledBySettings(), false)) {
    addFeatureBinding({
      id: 'api-content-replace',
      label: '正文替换 API',
      roleTag: '正文替换',
      configuredPresetName: String(settings_ACU?.contentOptimizationSettings?.apiPreset || ''),
    });
  }

  // 6. 智能续写 API（仅独立模块开启且存在显式续写 API 配置时派生；损坏态 fail-closed）
  if (safeCall(() => isIndependentModuleEnabled_ACU('continuation'), false)) {
    const continuationEnvelope = peekFirstFloorFieldReadOnly(CONTINUATION_FIRST_FLOOR_FIELD_ACU);
    const globalContinuation = (settings_ACU as Record<string, any>)?.[CONTINUATION_GLOBAL_SETTINGS_KEY_ACU];
    const continuationSettings =
      (continuationEnvelope?.settings && typeof continuationEnvelope.settings === 'object'
        ? continuationEnvelope.settings
        : null) ||
      (globalContinuation && typeof globalContinuation === 'object' ? globalContinuation : null);
    if (continuationSettings) {
      const fixedPreset =
        continuationSettings.apiPresetMode === 'fixed'
          ? String(continuationSettings.fixedApiPresetName || '').trim()
          : '';
      const subAgentSummary = summarizeApiOverrides(
        continuationSettings.agentApiPresets,
        allPresets,
        '个子代理',
      );
      if (fixedPreset || subAgentSummary.note) {
        const toolSuffix = `纯工具${settings_ACU?.continuationNativeToolEnabled === true ? '开' : '关'}`;
        addFeatureBinding({
          id: 'api-continuation',
          label: '智能续写 API',
          roleTag: '智能续写',
          configuredPresetName: fixedPreset,
          note: subAgentSummary.note,
          extraTone: subAgentSummary.hasInvalid ? 'warning' : undefined,
          suffix: toolSuffix,
        });
      }
    }
  }

  // 7. 格林推演 API（仅独立模块开启时派生；损坏态 fail-closed）
  if (safeCall(() => isIndependentModuleEnabled_ACU('worldSimulation'), false)) {
    const simEnvelope = peekFirstFloorFieldReadOnly(WORLD_SIMULATION_FIRST_FLOOR_FIELD_ACU);
    const simSettings =
      simEnvelope?.settings && typeof simEnvelope.settings === 'object'
        ? simEnvelope.settings
        : null;
    const fixedPreset =
      simSettings?.apiPresetMode === 'fixed'
        ? String(simSettings.fixedApiPresetName || '').trim()
        : '';
    const subAgentSummary = summarizeApiOverrides(
      simSettings?.agentApiPresets,
      allPresets,
      '个子代理',
    );
    const toolSuffix = `纯工具${settings_ACU?.worldSimulationNativeToolEnabled === true ? '开' : '关'}`;
    addFeatureBinding({
      id: 'api-simulation',
      label: '格林推演 API',
      roleTag: '格林推演',
      configuredPresetName: fixedPreset,
      note: subAgentSummary.note,
      extraTone: subAgentSummary.hasInvalid ? 'warning' : undefined,
      suffix: toolSuffix,
    });
  }

  const presetDetails: DeskPetMenuApiPresetDetail[] = [];
  let presetIndex = 0;
  for (const entry of usedSources.values()) {
    presetIndex += 1;
    presetDetails.push(buildApiPresetDetail(`api-preset-${presetIndex}`, entry.source, entry.roles));
  }

  return { bindings, presets: presetDetails };
}

function buildWorldbookSection(): DeskPetMenuConfigSection {
  const wb = readWorldbookConfigReadOnly();
  const isCharacterTarget = !wb.injectionTarget || wb.injectionTarget === 'character';
  const fields: DeskPetMenuConfigField[] = [
    {
      id: 'wb-target',
      label: '写入目标',
      value: isCharacterTarget ? '角色卡主世界书' : '指定独立世界书',
      tone: 'neutral',
    },
    wb.source === 'manual'
      ? {
          id: 'wb-source',
          label: '填表读取',
          value: wb.manualSelectionCount > 0 ? `手动指定 ${wb.manualSelectionCount} 本` : '手动（未选择）',
          tone: wb.manualSelectionCount > 0 ? 'neutral' : 'warning',
        }
      : {
          id: 'wb-source',
          label: '填表读取',
          value: '角色卡世界书',
          tone: 'neutral',
        },
  ];
  return { id: 'worldbook', title: '世界书读写', fields };
}

/** 生成当前配置检测视图（纯同步只读、已脱敏）。 */
export function buildDeskPetConfigInspection(now = Date.now()): DeskPetMenuConfigView {
  const core = buildCoreSection();
  const fillMode = buildFillModeSection();
  const api = buildApiBindingsAndPresets({
    fillMode: fillMode.fillMode,
    plotAllowedNow: fillMode.plotAllowedNow,
    keywordAiActive: fillMode.keywordAiActive,
  });
  const worldbookSection = buildWorldbookSection();

  return {
    version: formatVersionLabel(ACU_PRODUCT_VERSION_ACU),
    menuHint: core.paused ? '已暂停' : '查看',
    paused: core.paused,
    checkedAtText: formatCheckedAt(now),
    coreSection: core.section,
    fillModeSection: fillMode.section,
    apiBindings: api.bindings,
    apiPresets: api.presets,
    worldbookSection,
  };
}

/** 将已脱敏的配置视图格式化为结构化纯文本诊断报告，供一键复制反馈排查。 */
export function formatDeskPetConfigReport(view: DeskPetMenuConfigView): string {
  const lines: string[] = [
    `龙血玄黄·数据库 配置检测报告（${sanitizeDiagnosticText(view.version)}）`,
    '【已自动脱敏：不含密钥、地址、请求头、主体参数原文、聊天与世界书名】',
  ];
  if (view.checkedAtText) {
    lines.push(`检测时间：${view.checkedAtText}`);
  }

  const pushSection = (section: DeskPetMenuConfigSection) => {
    lines.push('');
    lines.push(`[${sanitizeDiagnosticText(section.title)}]`);
    for (const field of section.fields) {
      const badgePart = field.badge ? `（${sanitizeDiagnosticText(field.badge)}）` : '';
      lines.push(`- ${sanitizeDiagnosticText(field.label)}：${sanitizeDiagnosticText(field.value)}${badgePart}`);
    }
  };

  pushSection(view.coreSection);
  pushSection(view.fillModeSection);

  lines.push('');
  lines.push('[API 链路与预设明细]');
  for (const binding of view.apiBindings) {
    lines.push(`- ${sanitizeDiagnosticText(binding.label)}：${sanitizeDiagnosticText(binding.value)}`);
    if (binding.note) {
      lines.push(`  (${sanitizeDiagnosticText(binding.note)})`);
    }
  }
  for (const preset of view.apiPresets) {
    const rolesText = preset.roles.map(sanitizeDiagnosticText).join(' / ');
    const issuePart = preset.issueBadge ? ` [${sanitizeDiagnosticText(preset.issueBadge)}]` : '';
    lines.push(`* 预设「${sanitizeDiagnosticText(preset.name)}」（用于：${rolesText}）${issuePart}`);
    if (preset.isCustomChannel) {
      lines.push(
        `  连接方式：${preset.connectionType} | 发送渠道：${preset.sendViaLabel || ''} | 接口协议：${preset.customApiFormatLabel || ''}`,
      );
      lines.push(`  模型名：${sanitizeDiagnosticText(preset.modelLabel || '未填写')}`);
      const line3 = [
        `API 工具调用：${preset.apiToolEnabledLabel}`,
        `思维强度：${preset.reasoningEffortLabel || '自动'}`,
      ];
      if (preset.promptPostProcessingLabel !== null && preset.promptPostProcessingLabel !== undefined) {
        line3.push(`提示词后处理：${preset.promptPostProcessingLabel}`);
      }
      lines.push(`  ${line3.join(' | ')}`);
      lines.push(
        `  附加主体参数：${preset.hasBodyParams ? '已填写' : '未填写'} | 排除主体参数：${preset.hasExcludeBodyParams ? '已填写' : '未填写'} | 附加请求标头：${preset.hasRequestHeaders ? '已填写' : '未填写'}`,
      );
    } else {
      const profilePart = preset.tavernProfile ? ` | 连接预设：${sanitizeDiagnosticText(preset.tavernProfile)}` : '';
      lines.push(`  连接方式：${preset.connectionType}${profilePart} | API 工具调用：${preset.apiToolEnabledLabel}`);
    }
  }

  pushSection(view.worldbookSection);
  return lines.join('\n');
}
