// ═══════════════════════════════════════════════════════════════
// service/settings/settings-server-sync.ts — 首写前服务器设置核对与冲突处理
//
// 多设备访问 / 早期空加载防覆盖边界：
// - 当加载期检测到 globalMeta 或当前配置档设置缺失（回落为内存默认值）时，
//   在首次向酒馆设置写入前必须先向宿主 `POST /api/settings/get` 核对服务器权威状态。
// - 若服务器已存在插件设置或写入标记/内容新于本页加载基线，判定为冲突：
//   拒绝默认配置写回，以只读方式将服务器命名空间同步回本地酒馆命名空间并触发重载。
// - 若核对请求失败或响应损坏，严格 fail-closed，继续阻止写入，不把失败伪装为空配置。
// ═══════════════════════════════════════════════════════════════

import { SCRIPT_ID_PREFIX_ACU } from '../../shared/constants';
import * as dataConstants_ACU from '../../shared/data-constants';
import { topLevelWindow_ACU } from '../../shared/env';
import {
  setSettingsLoadedFromDefaults_ACU,
  setSettingsServerCheckState_ACU,
  type SettingsFirstWriteServerCheckState_ACU,
} from '../../shared/settings-load-readiness';
import { logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { notify_ACU } from '../../shared/notice-hub';
import { getHostRequestHeaders_ACU } from '../../data/gateways/ai-gateway';
import * as tavernStorage_ACU from '../../data/storage/tavern-storage';

/** 服务器核对发现冲突时给用户的可见提醒文案。 */
export const SERVER_CONFLICT_NOTICE_TEXT_ACU = '服务器上已有数据库配置，当前页面可能未加载完整，已阻止默认配置覆盖，请确认或刷新页面';

export interface SettingsLoadBaseline_ACU {
  loadEpoch: number;
  backend: 'tavern' | 'local';
  activeCode: string;
  globalMetaMissing: boolean;
  profileSettingsMissing: boolean;
  profileTemplateMissing: boolean;
  /** globalMeta 或当前配置档设置缺失时为 true，说明运行态回落了默认值。 */
  loadedFromDefaults: boolean;
  loadedWrittenAt: number | null;
  globalMetaRaw: string | null;
  profileSettingsRaw: string | null;
  profileTemplateRaw: string | null;
  templatePresetsRaw: string | null;
  legacySettingsRaw: string | null;
  legacyTemplateRaw: string | null;
  canEnumerateProfileKeys: boolean;
  knownProfileKeys: string[];
  knownProfileRaws: Record<string, string | null>;
}

export type ServerNamespaceFetchResult_ACU =
  | { status: 'empty'; namespace: null }
  | { status: 'present'; namespace: Record<string, unknown> };

export type ServerConflictCheckResult_ACU =
  | { conflict: false }
  | {
      conflict: true;
      reason: 'server_has_settings' | 'server_newer_settings';
      message: string;
    };

export type ServerSettingsVerificationResult_ACU =
  | { status: 'not_required' }
  | { status: 'verified'; serverEmpty: boolean }
  | {
      status: 'conflict';
      reason: 'server_has_settings' | 'server_newer_settings' | 'local_namespace_populated';
      hydrated: boolean;
      reloaded: boolean;
      reloadError?: string;
      message: string;
    }
  | { status: 'stale' }
  | { status: 'error'; error: string };

export type FirstWriteGateDecision_ACU =
  | { allow: true }
  | {
      allow: false;
      code: 'settings_loading' | 'server_conflict' | 'server_check_failed' | 'storage_error';
      shouldStartCheck: boolean;
      driftDetected?: boolean;
      warning?: string;
      error?: string;
    };

export type ServerSettingsFetcher_ACU = () => Promise<ServerNamespaceFetchResult_ACU>;

let loadEpochCounter_ACU = 0;
let currentBaseline_ACU: SettingsLoadBaseline_ACU | null = null;
let verifiedLoadEpoch_ACU: number | null = null;
let verifiedServerEmpty_ACU = true;
let lastVerificationState_ACU: SettingsFirstWriteServerCheckState_ACU = 'not_required';
let lastVerificationError_ACU: string | null = null;
let inFlightVerification_ACU: { epoch: number; promise: Promise<ServerSettingsVerificationResult_ACU> } | null = null;
let customFetcherForTests_ACU: ServerSettingsFetcher_ACU | null = null;

function readOptionalExport_ACU<T>(mod: Record<string, unknown>, key: string, fallback: T): T {
  try {
    const value = mod[key];
    return (value === undefined ? fallback : (value as T));
  } catch {
    return fallback;
  }
}

function getGlobalMetaKey_ACU(): string {
  return readOptionalExport_ACU<string>(dataConstants_ACU as any, 'STORAGE_KEY_GLOBAL_META_ACU', `${SCRIPT_ID_PREFIX_ACU}_globalMeta_v1`);
}

function getAllSettingsKey_ACU(): string {
  return readOptionalExport_ACU<string>(dataConstants_ACU as any, 'STORAGE_KEY_ALL_SETTINGS_ACU', `${SCRIPT_ID_PREFIX_ACU}_allSettings_v2`);
}

function getCustomTemplateKey_ACU(): string {
  return readOptionalExport_ACU<string>(dataConstants_ACU as any, 'STORAGE_KEY_CUSTOM_TEMPLATE_ACU', `${SCRIPT_ID_PREFIX_ACU}_customTemplate`);
}

function getProfileSettingsKeySafe_ACU(code: string): string {
  const fn = readOptionalExport_ACU<((c: string) => string) | null>(dataConstants_ACU as any, 'getProfileSettingsKey_ACU', null);
  return typeof fn === 'function' ? fn(code) : `${getProfilePrefix_ACU()}${code || '__default__'}__settings`;
}

function getProfileTemplateKeySafe_ACU(code: string): string {
  const fn = readOptionalExport_ACU<((c: string) => string) | null>(dataConstants_ACU as any, 'getProfileTemplateKey_ACU', null);
  return typeof fn === 'function' ? fn(code) : `${getProfilePrefix_ACU()}${code || '__default__'}__template`;
}

function getNamespaceKey_ACU(): string {
  return readOptionalExport_ACU<string>(
    tavernStorage_ACU as any,
    'TAVERN_SETTINGS_NAMESPACE_ACU',
    `${SCRIPT_ID_PREFIX_ACU}__userscript_settings_v1`,
  );
}

function getProfilePrefix_ACU(): string {
  const prefix = readOptionalExport_ACU<string>(
    dataConstants_ACU as any,
    'STORAGE_KEY_PROFILE_PREFIX_ACU',
    `${SCRIPT_ID_PREFIX_ACU}_profile_v1`,
  );
  return `${prefix}__`;
}

function getTemplatePresetsKey_ACU(): string {
  return readOptionalExport_ACU<string>(
    dataConstants_ACU as any,
    'STORAGE_KEY_TEMPLATE_PRESETS_ACU',
    `${SCRIPT_ID_PREFIX_ACU}_templatePresets_v1`,
  );
}

function readWrittenAtSafe_ACU(entries: unknown): number {
  const readFn = readOptionalExport_ACU<((e: unknown) => number) | null>(
    tavernStorage_ACU as any,
    'readSettingsWrittenAt_ACU',
    null,
  );
  if (typeof readFn === 'function') {
    return readFn(entries);
  }
  const key = readOptionalExport_ACU<string>(
    tavernStorage_ACU as any,
    'TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU',
    '__acuSettingsWrittenAt',
  );
  const raw = entries && typeof entries === 'object' ? (entries as Record<string, unknown>)[key] : undefined;
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function readLoadedWrittenAtSafe_ACU(): number | null {
  const getter = readOptionalExport_ACU<(() => number | null) | null>(
    tavernStorage_ACU as any,
    'getLoadedTavernSettingsWrittenAt_ACU',
    null,
  );
  if (typeof getter === 'function') {
    try {
      const value = getter();
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

function readOptionalStoreRaw_ACU(store: any, key: string): string | null {
  try {
    const raw = store?.getItem?.(key);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null;
  }
}

function readKnownProfileKeys_ACU(store: any): string[] {
  if (typeof store?.keys !== 'function') return [];
  const profilePrefix = getProfilePrefix_ACU();
  try {
    return (store.keys() as unknown[])
      .filter((key): key is string => typeof key === 'string' && key.startsWith(profilePrefix))
      .sort();
  } catch {
    return [];
  }
}

function hasOwnPresentValue_ACU(ns: Record<string, unknown>, key: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(ns, key)) return false;
  const value = ns[key];
  return value !== null && value !== undefined;
}

function hasNonEmptyTemplateValue_ACU(ns: Record<string, unknown>, key: string): boolean {
  if (!hasOwnPresentValue_ACU(ns, key)) return false;
  const value = ns[key];
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function listProfileKeysInNamespace_ACU(ns: Record<string, unknown>): string[] {
  const profilePrefix = getProfilePrefix_ACU();
  return Object.keys(ns).filter((key) => {
    if (!key.startsWith(profilePrefix)) return false;
    return key.endsWith('__template')
      ? hasNonEmptyTemplateValue_ACU(ns, key)
      : hasOwnPresentValue_ACU(ns, key);
  });
}

/**
 * 判断命名空间中是否存在已初始化的插件配置证据：
 * 仅认 globalMeta、任意 profile 设置/有效模板键、旧版 allSettings/customTemplate 或 templatePresets；
 * 单独的 `__acuSettingsWrittenAt` 时间戳不算已初始化证据。
 */
function hasAnyPersistedAcuKey_ACU(ns: Record<string, unknown>): boolean {
  if (hasOwnPresentValue_ACU(ns, getGlobalMetaKey_ACU())) return true;
  if (hasOwnPresentValue_ACU(ns, getAllSettingsKey_ACU())) return true;
  if (hasNonEmptyTemplateValue_ACU(ns, getCustomTemplateKey_ACU())) return true;
  if (hasOwnPresentValue_ACU(ns, getTemplatePresetsKey_ACU())) return true;
  return listProfileKeysInNamespace_ACU(ns).length > 0;
}

/** 登记本次加载完成后的权威基线与首写核对需求。 */
export function recordSettingsLoadBaseline_ACU(params: {
  store: any;
  backend: 'tavern' | 'local';
  activeCode: string;
  globalMetaMissing: boolean;
  profileSettingsMissing: boolean;
  profileTemplateMissing: boolean;
}): SettingsLoadBaseline_ACU {
  const loadEpoch = ++loadEpochCounter_ACU;
  const loadedFromDefaults = params.globalMetaMissing || params.profileSettingsMissing;
  const canEnumerateProfileKeys = typeof params.store?.keys === 'function';
  const knownProfileKeys = readKnownProfileKeys_ACU(params.store);
  const knownProfileRaws: Record<string, string | null> = {};
  for (const key of knownProfileKeys) {
    knownProfileRaws[key] = readOptionalStoreRaw_ACU(params.store, key);
  }
  const baseline: SettingsLoadBaseline_ACU = {
    loadEpoch,
    backend: params.backend,
    activeCode: params.activeCode,
    globalMetaMissing: params.globalMetaMissing,
    profileSettingsMissing: params.profileSettingsMissing,
    profileTemplateMissing: params.profileTemplateMissing,
    loadedFromDefaults,
    loadedWrittenAt: params.backend === 'tavern' ? readLoadedWrittenAtSafe_ACU() : null,
    globalMetaRaw: params.globalMetaMissing ? null : readOptionalStoreRaw_ACU(params.store, getGlobalMetaKey_ACU()),
    profileSettingsRaw: params.profileSettingsMissing
      ? null
      : readOptionalStoreRaw_ACU(params.store, getProfileSettingsKeySafe_ACU(params.activeCode)),
    profileTemplateRaw: params.profileTemplateMissing
      ? null
      : readOptionalStoreRaw_ACU(params.store, getProfileTemplateKeySafe_ACU(params.activeCode)),
    templatePresetsRaw: readOptionalStoreRaw_ACU(params.store, getTemplatePresetsKey_ACU()),
    legacySettingsRaw: readOptionalStoreRaw_ACU(params.store, getAllSettingsKey_ACU()),
    legacyTemplateRaw: readOptionalStoreRaw_ACU(params.store, getCustomTemplateKey_ACU()),
    canEnumerateProfileKeys,
    knownProfileKeys,
    knownProfileRaws,
  };

  currentBaseline_ACU = baseline;
  verifiedLoadEpoch_ACU = null;
  verifiedServerEmpty_ACU = true;
  inFlightVerification_ACU = null;

  const needsVerify = baseline.backend === 'tavern' && baseline.loadedFromDefaults;
  lastVerificationState_ACU = needsVerify ? 'required' : 'not_required';
  lastVerificationError_ACU = null;
  setSettingsLoadedFromDefaults_ACU(loadedFromDefaults);
  setSettingsServerCheckState_ACU(lastVerificationState_ACU, null);
  return baseline;
}

/** 获取当前已登记的加载基线（只读快照）。 */
export function getCurrentSettingsLoadBaseline_ACU(): SettingsLoadBaseline_ACU | null {
  return currentBaseline_ACU
    ? {
        ...currentBaseline_ACU,
        knownProfileKeys: [...currentBaseline_ACU.knownProfileKeys],
        knownProfileRaws: { ...currentBaseline_ACU.knownProfileRaws },
      }
    : null;
}

/** 当前运行态是否因配置缺失回落到默认值且尚未通过首次写入核对。 */
export function isCurrentSettingsLoadedFromDefaults_ACU(): boolean {
  return !!currentBaseline_ACU?.loadedFromDefaults;
}

/**
 * 同步检查本地酒馆存储是否已在加载之后被宿主异步填充（例如启动早期先读到空对象，
 * 随后宿主 `applySettingsSnapshot` 才回填 `extension_settings`）。
 * 若读取抛错，返回 `{ ok: false, error }` 以便 fail-closed。
 */
export function checkLocalNamespacePopulatedSinceLoad_ACU(
  store: any,
  baseline: SettingsLoadBaseline_ACU,
): { ok: true; populated: boolean } | { ok: false; error: string } {
  try {
    if (!store || typeof store.getItem !== 'function') return { ok: true, populated: false };
    const checkKeyPresent = (key: string, ignoreBlankString = false): boolean => {
      const value = store.getItem(key);
      if (value === null || value === undefined) return false;
      if (ignoreBlankString && typeof value === 'string') return value.trim().length > 0;
      return true;
    };
    if (baseline.globalMetaMissing && checkKeyPresent(getGlobalMetaKey_ACU())) {
      return { ok: true, populated: true };
    }
    if (baseline.profileSettingsMissing && checkKeyPresent(getProfileSettingsKeySafe_ACU(baseline.activeCode))) {
      return { ok: true, populated: true };
    }
    if (baseline.profileTemplateMissing && checkKeyPresent(getProfileTemplateKeySafe_ACU(baseline.activeCode), true)) {
      return { ok: true, populated: true };
    }
    return { ok: true, populated: false };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : '读取酒馆设置失败，已阻止覆盖写入。',
    };
  }
}

/**
 * 同步评估首次写入前的服务器核对门禁。
 * 仅在酒馆后端且本次加载依赖默认值回落时阻断未核对的首次写入。
 */
export function evaluateFirstWriteServerGate_ACU(store: any): FirstWriteGateDecision_ACU {
  const baseline = currentBaseline_ACU;
  if (!baseline || baseline.backend !== 'tavern' || !baseline.loadedFromDefaults) {
    return { allow: true };
  }
  if (!store?._isTavern) {
    return { allow: true };
  }
  if (verifiedLoadEpoch_ACU === baseline.loadEpoch) {
    return { allow: true };
  }

  // 先做零网络开销的本地命名空间漂移检查：若宿主已在加载后回填了真实配置，立即阻断并重载。
  const localDrift = checkLocalNamespacePopulatedSinceLoad_ACU(store, baseline);
  if ('error' in localDrift) {
    return {
      allow: false,
      code: 'storage_error',
      shouldStartCheck: false,
      error: `读取酒馆设置状态失败，已阻止默认配置覆盖：${localDrift.error}`,
    };
  }
  if (localDrift.populated) {
    const message = '检测到酒馆设置中已存在配置，已阻止默认配置覆盖并重新加载现有配置，请确认后再保存。';
    lastVerificationState_ACU = 'conflict';
    lastVerificationError_ACU = message;
    setSettingsServerCheckState_ACU('conflict', message);
    return {
      allow: false,
      code: 'server_conflict',
      shouldStartCheck: false,
      driftDetected: true,
      error: message,
    };
  }

  if (inFlightVerification_ACU && inFlightVerification_ACU.epoch === baseline.loadEpoch) {
    return {
      allow: false,
      code: 'settings_loading',
      shouldStartCheck: false,
      warning: '当前配置来自默认值，正在向服务器核对是否已有配置，本次保存已暂缓以避免覆盖。请稍后重试。',
    };
  }

  if (lastVerificationState_ACU === 'conflict') {
    return {
      allow: false,
      code: 'server_conflict',
      shouldStartCheck: true,
      error: lastVerificationError_ACU || '服务器已存在其他设备的配置，已阻止默认配置覆盖，正在重新核对并加载服务器配置。',
    };
  }

  if (lastVerificationState_ACU === 'error') {
    return {
      allow: false,
      code: 'server_check_failed',
      shouldStartCheck: true,
      error: lastVerificationError_ACU || '向服务器核对现有配置失败，已阻止默认配置覆盖，正在重试核对，请稍后重试。',
    };
  }

  return {
    allow: false,
    code: 'settings_loading',
    shouldStartCheck: true,
    warning: '当前配置来自默认值，正在向服务器核对是否已有配置，本次保存已暂缓以避免覆盖。请稍后重试。',
  };
}

function resolveRequestHeaders_ACU(): Record<string, string> {
  let headers: Record<string, string> = {};
  try {
    const fromGateway = getHostRequestHeaders_ACU();
    if (fromGateway && typeof fromGateway === 'object') {
      headers = { ...fromGateway };
    }
  } catch {
    // ignore
  }
  if (Object.keys(headers).length === 0) {
    try {
      const topCtx = (topLevelWindow_ACU as any)?.SillyTavern?.getContext?.();
      const topHeaders = typeof topCtx?.getRequestHeaders === 'function' ? topCtx.getRequestHeaders() : null;
      if (topHeaders && typeof topHeaders === 'object') {
        headers = { ...topHeaders };
      }
    } catch {
      // ignore
    }
  }
  return { ...headers, 'Content-Type': 'application/json' };
}

function invokeHostFetch_ACU(url: string, init: RequestInit): Promise<Response> {
  const hostWin = topLevelWindow_ACU as any;
  if (hostWin && typeof hostWin.fetch === 'function') {
    return hostWin.fetch.call(hostWin, url, init);
  }
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch(url, init);
  }
  return Promise.reject(new Error('当前环境缺少 fetch 接口，无法向服务器核对配置。'));
}

/**
 * 向 SillyTavern / TauriTavern 宿主发送 `POST /api/settings/get` 读取服务器权威插件命名空间。
 * 响应格式严格对齐 ST 与 TT 的 `applySettingsSnapshot` 契约：
 * - `result === 'file not find'` 或 `settings` 缺失表示服务器尚无设置文件；
 * - 其余情况解析 `settings` JSON 并提取 `extension_settings.__userscripts[TAVERN_SETTINGS_NAMESPACE_ACU]`；
 * - 网络错误、非 2xx、JSON 损坏或命名空间结构异常一律抛错（fail-closed）。
 */
export async function fetchServerAcuSettingsNamespace_ACU(): Promise<ServerNamespaceFetchResult_ACU> {
  if (customFetcherForTests_ACU) {
    return customFetcherForTests_ACU();
  }
  const response = await invokeHostFetch_ACU('/api/settings/get', {
    method: 'POST',
    headers: resolveRequestHeaders_ACU(),
    body: JSON.stringify({}),
    cache: 'no-cache',
  });
  if (!response || !response.ok) {
    throw new Error(`向服务器核对设置失败（HTTP ${response?.status ?? 'unknown'}）。`);
  }
  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new Error('服务器设置核对响应无法解析为 JSON。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('服务器设置核对返回了无效响应结构。');
  }
  if (data.result === 'file not find' || data.settings === undefined || data.settings === null || data.settings === '') {
    return { status: 'empty', namespace: null };
  }

  let parsedSettings: any;
  if (typeof data.settings === 'string') {
    try {
      parsedSettings = JSON.parse(data.settings);
    } catch {
      throw new Error('服务器设置文件 JSON 损坏，已拒绝覆盖写入。');
    }
  } else if (typeof data.settings === 'object' && !Array.isArray(data.settings)) {
    parsedSettings = data.settings;
  } else {
    throw new Error('服务器设置正文格式无效，已拒绝覆盖写入。');
  }

  if (!parsedSettings || typeof parsedSettings !== 'object' || Array.isArray(parsedSettings)) {
    throw new Error('服务器设置对象格式无效，已拒绝覆盖写入。');
  }

  const ext = parsedSettings.extension_settings;
  if (ext === undefined || ext === null) {
    return { status: 'empty', namespace: null };
  }
  if (typeof ext !== 'object' || Array.isArray(ext)) {
    throw new Error('服务器 extension_settings 结构无效，已拒绝覆盖写入。');
  }

  const userscripts = (ext as Record<string, unknown>).__userscripts;
  if (userscripts === undefined || userscripts === null) {
    return { status: 'empty', namespace: null };
  }
  if (typeof userscripts !== 'object' || Array.isArray(userscripts)) {
    throw new Error('服务器 extension_settings.__userscripts 结构无效，已拒绝覆盖写入。');
  }

  const nsKey = getNamespaceKey_ACU();
  const ns = (userscripts as Record<string, unknown>)[nsKey];
  if (ns === undefined || ns === null) {
    return { status: 'empty', namespace: null };
  }
  if (typeof ns !== 'object' || Array.isArray(ns)) {
    throw new Error('服务器插件设置命名空间结构无效，已拒绝覆盖写入。');
  }

  return { status: 'present', namespace: ns as Record<string, unknown> };
}

/** 对比服务器命名空间与本页加载基线，判断是否会覆盖服务器已有或更新后的设置。 */
export function inspectServerNamespaceConflict_ACU(
  serverResult: ServerNamespaceFetchResult_ACU,
  baseline: SettingsLoadBaseline_ACU,
): ServerConflictCheckResult_ACU {
  if (serverResult.status === 'empty' || !serverResult.namespace) {
    return { conflict: false };
  }
  const ns = serverResult.namespace;

  const globalMetaKey = getGlobalMetaKey_ACU();
  const settingsKey = getProfileSettingsKeySafe_ACU(baseline.activeCode);
  const templateKey = getProfileTemplateKeySafe_ACU(baseline.activeCode);

  if (baseline.globalMetaMissing) {
    const compareServerKeyAgainstLoaded_ACU = (
      key: string,
      loadedRaw: string | null,
      isTemplateKey = false,
    ): ServerConflictCheckResult_ACU | null => {
      const presentOnServer = isTemplateKey
        ? hasNonEmptyTemplateValue_ACU(ns, key)
        : hasOwnPresentValue_ACU(ns, key);
      if (!presentOnServer) return null;
      if (loadedRaw === null) {
        return {
          conflict: true,
          reason: 'server_has_settings',
          message: '检测到服务器已存在数据库插件配置，已阻止默认配置覆盖并重新加载服务器配置。',
        };
      }
      if (ns[key] !== loadedRaw) {
        return {
          conflict: true,
          reason: 'server_newer_settings',
          message: '检测到服务器数据库插件配置与当前页面加载时不一致，已阻止覆盖并重新加载服务器配置。',
        };
      }
      return null;
    };

    const fixedKeyChecks: Array<[string, string | null, boolean]> = [
      [globalMetaKey, null, false],
      [settingsKey, baseline.profileSettingsRaw, false],
      [templateKey, baseline.profileTemplateRaw, true],
      [getTemplatePresetsKey_ACU(), baseline.templatePresetsRaw, false],
      [getAllSettingsKey_ACU(), baseline.legacySettingsRaw, false],
      [getCustomTemplateKey_ACU(), baseline.legacyTemplateRaw, true],
    ];
    for (const [key, loadedRaw, isTemplateKey] of fixedKeyChecks) {
      const mismatch = compareServerKeyAgainstLoaded_ACU(key, loadedRaw, isTemplateKey);
      if (mismatch) return mismatch;
    }

    const serverProfileKeys = listProfileKeysInNamespace_ACU(ns);
    for (const key of serverProfileKeys) {
      if (key === settingsKey || key === templateKey) continue;
      const isTemplateKey = key.endsWith('__template');
      const loadedRaw = baseline.canEnumerateProfileKeys && Object.prototype.hasOwnProperty.call(baseline.knownProfileRaws, key)
        ? baseline.knownProfileRaws[key]
        : null;
      const mismatch = compareServerKeyAgainstLoaded_ACU(key, loadedRaw, isTemplateKey);
      if (mismatch) return mismatch;
    }
  }

  if (
    baseline.profileSettingsMissing
    && (hasOwnPresentValue_ACU(ns, settingsKey) || hasOwnPresentValue_ACU(ns, getAllSettingsKey_ACU()))
  ) {
    return {
      conflict: true,
      reason: 'server_has_settings',
      message: '检测到服务器已存在当前配置档设置，已阻止默认配置覆盖并重新加载服务器配置。',
    };
  }

  if (
    baseline.profileTemplateMissing
    && (hasNonEmptyTemplateValue_ACU(ns, templateKey) || hasNonEmptyTemplateValue_ACU(ns, getCustomTemplateKey_ACU()))
  ) {
    return {
      conflict: true,
      reason: 'server_has_settings',
      message: '检测到服务器已存在当前配置档表格模板，已阻止默认配置覆盖并重新加载服务器配置。',
    };
  }

  if (baseline.loadedFromDefaults && baseline.canEnumerateProfileKeys) {
    const knownSet = new Set(baseline.knownProfileKeys);
    const serverProfileKeys = listProfileKeysInNamespace_ACU(ns);
    if (serverProfileKeys.some((key) => !knownSet.has(key))) {
      return {
        conflict: true,
        reason: 'server_has_settings',
        message: '检测到服务器已存在其他设备的配置档，已阻止默认配置覆盖并重新加载服务器配置。',
      };
    }
  }

  const serverWrittenAt = readWrittenAtSafe_ACU(ns);
  if (
    baseline.loadedWrittenAt !== null
    && serverWrittenAt > baseline.loadedWrittenAt
    && (!baseline.loadedFromDefaults || hasAnyPersistedAcuKey_ACU(ns))
  ) {
    return {
      conflict: true,
      reason: 'server_newer_settings',
      message: '检测到服务器设置已被其他设备更新，已阻止旧状态覆盖并重新加载服务器配置。',
    };
  }

  if (baseline.globalMetaRaw !== null && ns[globalMetaKey] !== baseline.globalMetaRaw) {
    return {
      conflict: true,
      reason: 'server_newer_settings',
      message: '检测到服务器全局配置已被其他设备修改，已阻止覆盖并重新加载服务器配置。',
    };
  }

  if (baseline.profileSettingsRaw !== null && ns[settingsKey] !== baseline.profileSettingsRaw) {
    return {
      conflict: true,
      reason: 'server_newer_settings',
      message: '检测到服务器当前配置档已被其他设备修改，已阻止覆盖并重新加载服务器配置。',
    };
  }

  if (baseline.profileTemplateRaw !== null && ns[templateKey] !== baseline.profileTemplateRaw) {
    return {
      conflict: true,
      reason: 'server_newer_settings',
      message: '检测到服务器表格模板已被其他设备修改，已阻止覆盖并重新加载服务器配置。',
    };
  }

  return { conflict: false };
}

/**
 * 将服务器返回的插件命名空间以只读方式回填到本地酒馆命名空间对象中。
 * 绝不调用 `persistTavernSettings_ACU` 或宿主 `saveSettingsDebounced`，避免回填过程触发写回。
 */
export function hydrateLocalTavernNamespaceFromServer_ACU(serverNs: Record<string, unknown>): boolean {
  const getter = readOptionalExport_ACU<(() => any) | null>(
    tavernStorage_ACU as any,
    'getTavernSettingsNamespace_ACU',
    null,
  );
  if (typeof getter !== 'function') return false;
  const localNs = getter();
  if (!localNs || typeof localNs !== 'object') return false;
  for (const [key, value] of Object.entries(serverNs)) {
    localNs[key] = value;
  }
  return true;
}

/**
 * 首次写入前向服务器核对权威设置。
 * - 同一加载代次下的并发调用共享同一次请求；
 * - 服务器无冲突时标记本代次已核对并放行后续写入；
 * - 服务器存在冲突时只读回填服务器命名空间并执行 `onConflictReload` 重载设置；
 * - 请求失败时严格 fail-closed，继续阻断写入。
 */
export function verifyServerSettingsBeforeFirstWrite_ACU(options: {
  force?: boolean;
  onConflictReload?: () => void;
  onSettled?: () => void;
} = {}): Promise<ServerSettingsVerificationResult_ACU> {
  const baseline = currentBaseline_ACU;
  if (!baseline || baseline.backend !== 'tavern') {
    return Promise.resolve({ status: 'not_required' });
  }
  if (!options.force && !baseline.loadedFromDefaults) {
    return Promise.resolve({ status: 'not_required' });
  }
  if (!options.force && verifiedLoadEpoch_ACU === baseline.loadEpoch) {
    return Promise.resolve({ status: 'verified', serverEmpty: verifiedServerEmpty_ACU });
  }
  if (inFlightVerification_ACU && inFlightVerification_ACU.epoch === baseline.loadEpoch) {
    return inFlightVerification_ACU.promise;
  }

  const startEpoch = baseline.loadEpoch;
  lastVerificationState_ACU = 'checking';
  lastVerificationError_ACU = null;
  setSettingsServerCheckState_ACU('checking', null);
  logDebug_ACU(`[设置核对] 首次写入前向服务器核对权威设置（epoch=${startEpoch}, code=${baseline.activeCode || '(default)'}）...`);

  const run = (async (): Promise<ServerSettingsVerificationResult_ACU> => {
    try {
      const serverResult = await fetchServerAcuSettingsNamespace_ACU();
      if (!currentBaseline_ACU || currentBaseline_ACU.loadEpoch !== startEpoch) {
        return { status: 'stale' };
      }

      const check = inspectServerNamespaceConflict_ACU(serverResult, baseline);
      if (!check.conflict) {
        verifiedLoadEpoch_ACU = startEpoch;
        verifiedServerEmpty_ACU = serverResult.status === 'empty';
        lastVerificationState_ACU = 'verified';
        lastVerificationError_ACU = null;
        setSettingsServerCheckState_ACU('verified', null);
        logDebug_ACU(`[设置核对] 服务器核对通过（empty=${verifiedServerEmpty_ACU}），允许写入。`);
        try { options.onSettled?.(); } catch { /* ignore */ }
        return { status: 'verified', serverEmpty: verifiedServerEmpty_ACU };
      }

      const hydrated = serverResult.namespace
        ? hydrateLocalTavernNamespaceFromServer_ACU(serverResult.namespace)
        : false;
      lastVerificationState_ACU = 'conflict';
      lastVerificationError_ACU = check.message;
      setSettingsServerCheckState_ACU('conflict', check.message);
      logError_ACU(`[设置核对] 发现冲突（${check.reason}），已拒绝默认配置写入并${hydrated ? '准备重载服务器配置' : '等待本地命名空间就绪'}。`);
      notify_ACU('warning', SERVER_CONFLICT_NOTICE_TEXT_ACU, { title: '配置防覆盖' });

      let reloaded = false;
      let reloadError: string | undefined;
      if (hydrated && typeof options.onConflictReload === 'function') {
        try {
          options.onConflictReload();
          reloaded = true;
        } catch (error) {
          reloadError = error instanceof Error ? error.message : String(error);
          logError_ACU('[设置核对] 回填服务器配置后重载失败，保存门禁保持关闭:', error);
        }
      }
      return {
        status: 'conflict',
        reason: check.reason,
        hydrated,
        reloaded,
        ...(reloadError ? { reloadError } : {}),
        message: check.message,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '服务器设置核对失败。');
      if (currentBaseline_ACU && currentBaseline_ACU.loadEpoch === startEpoch) {
        lastVerificationState_ACU = 'error';
        lastVerificationError_ACU = message;
        setSettingsServerCheckState_ACU('error', message);
      }
      logError_ACU('[设置核对] 向服务器核对现有设置失败，已保持写入阻止:', message);
      return { status: 'error', error: message };
    } finally {
      if (inFlightVerification_ACU?.epoch === startEpoch) {
        inFlightVerification_ACU = null;
      }
    }
  })();

  inFlightVerification_ACU = { epoch: startEpoch, promise: run };
  return run;
}

/** 首次写入已成功提交后，解除默认态回落标记（保留已核对状态）。 */
export function markSettingsFirstWriteCommitted_ACU(): void {
  if (!currentBaseline_ACU || !currentBaseline_ACU.loadedFromDefaults) return;
  currentBaseline_ACU = {
    ...currentBaseline_ACU,
    globalMetaMissing: false,
    profileSettingsMissing: false,
    loadedFromDefaults: false,
  };
  setSettingsLoadedFromDefaults_ACU(false);
}

/** 仅供测试/内部门禁重置：清空服务器核对基线状态。 */
export function resetServerWriteVerificationState_ACU(): void {
  currentBaseline_ACU = null;
  verifiedLoadEpoch_ACU = null;
  verifiedServerEmpty_ACU = true;
  lastVerificationState_ACU = 'not_required';
  lastVerificationError_ACU = null;
  inFlightVerification_ACU = null;
  setSettingsLoadedFromDefaults_ACU(false);
  setSettingsServerCheckState_ACU('not_required', null);
}

/** 仅供测试注入服务器核对 fetcher。 */
export function _setServerSettingsFetcherForTests_ACU(fetcher: ServerSettingsFetcher_ACU | null): void {
  customFetcherForTests_ACU = fetcher;
}
