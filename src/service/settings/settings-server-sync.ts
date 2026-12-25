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

export type BaselineKeyEntry_ACU =
  | { status: 'missing' }
  | { status: 'present'; raw: unknown }
  | { status: 'read_failed'; error?: string };

export type BaselineKeysSnapshot_ACU =
  | { status: 'unsupported' }
  | { status: 'present'; keys: string[] }
  | { status: 'read_failed'; error?: string };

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
  canEnumerateProfileKeys: boolean;
  knownProfileKeys: string[];
  /** 统一三态基线表：记录所有已关注插件键在加载时的缺失/存在/读取失败状态。 */
  keyEntries: Record<string, BaselineKeyEntry_ACU>;
  /** 配置档键列表枚举三态：unsupported / present / read_failed。 */
  profileKeysSnapshot: BaselineKeysSnapshot_ACU;
}

export type ServerNamespaceFetchResult_ACU =
  | { status: 'empty'; namespace: null }
  | { status: 'present'; namespace: Record<string, unknown> };

export type ServerConflictCheckResult_ACU =
  | { conflict: false }
  | {
      conflict: true;
      reason: 'server_has_settings' | 'server_newer_settings' | 'baseline_read_failed';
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
let activeConflictHydratedWrittenAt_ACU: number | null = null;
let isBaselineReloadInProgress_ACU = false;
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
  if (typeof getter !== 'function') return null;
  try {
    const value = getter();
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function readBaselineKeyEntry_ACU(store: any, key: string, isTemplateKey = false): BaselineKeyEntry_ACU {
  if (!store || typeof store.getItem !== 'function') {
    return { status: 'missing' };
  }
  try {
    const raw = store.getItem(key);
    if (raw === null || raw === undefined) return { status: 'missing' };
    if (isTemplateKey && typeof raw === 'string' && raw.trim().length === 0) {
      return { status: 'missing' };
    }
    return { status: 'present', raw };
  } catch (error) {
    return {
      status: 'read_failed',
      error: error instanceof Error ? error.name : 'Error',
    };
  }
}

function readServerKeyEntry_ACU(
  ns: Record<string, unknown>,
  key: string,
  isTemplateKey = false,
): { status: 'missing' } | { status: 'present'; raw: unknown } {
  if (!Object.prototype.hasOwnProperty.call(ns, key)) return { status: 'missing' };
  const raw = ns[key];
  if (raw === null || raw === undefined) return { status: 'missing' };
  if (isTemplateKey && typeof raw === 'string' && raw.trim().length === 0) {
    return { status: 'missing' };
  }
  return { status: 'present', raw };
}

function readBaselineProfileKeys_ACU(store: any): BaselineKeysSnapshot_ACU {
  if (typeof store?.keys !== 'function') {
    return { status: 'unsupported' };
  }
  const profilePrefix = getProfilePrefix_ACU();
  try {
    const keys = (store.keys() as unknown[])
      .filter((key): key is string => typeof key === 'string' && key.startsWith(profilePrefix))
      .sort();
    return { status: 'present', keys };
  } catch (error) {
    return {
      status: 'read_failed',
      error: error instanceof Error ? error.name : 'Error',
    };
  }
}

function parseComparableValue_ACU(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof raw === 'string') {
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: raw };
}

function deepEqualCanonical_ACU(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
      if (!deepEqualCanonical_ACU(left[i], right[i])) return false;
    }
    return true;
  }
  const leftObj = left as Record<string, unknown>;
  const rightObj = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftObj).filter((k) => leftObj[k] !== undefined);
  const rightKeys = Object.keys(rightObj).filter((k) => rightObj[k] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(rightObj, key)) return false;
    if (!deepEqualCanonical_ACU(leftObj[key], rightObj[key])) return false;
  }
  return true;
}

/** 本地与服务器两侧统一的持久化值等价比较：字符串与等价对象视为相同。 */
function arePersistedValuesEquivalent_ACU(localRaw: unknown, serverRaw: unknown): boolean {
  if (localRaw === serverRaw) return true;
  const parsedLocal = parseComparableValue_ACU(localRaw);
  const parsedServer = parseComparableValue_ACU(serverRaw);
  if (!parsedLocal.ok || !parsedServer.ok) return false;
  return deepEqualCanonical_ACU(parsedLocal.value, parsedServer.value);
}

function extractRawStringProjection_ACU(entry: BaselineKeyEntry_ACU | undefined): string | null {
  if (!entry || entry.status !== 'present') return null;
  return typeof entry.raw === 'string' ? entry.raw : null;
}

function hasBaselineReadFailure_ACU(baseline: SettingsLoadBaseline_ACU): boolean {
  if (baseline.profileKeysSnapshot.status === 'read_failed') return true;
  return Object.values(baseline.keyEntries).some((entry) => entry.status === 'read_failed');
}

function sampleBaselineEntries_ACU(
  store: any,
  activeCode: string,
  missingFlags: {
    globalMetaMissing: boolean;
    profileSettingsMissing: boolean;
    profileTemplateMissing: boolean;
  },
): {
  profileKeysSnapshot: BaselineKeysSnapshot_ACU;
  keyEntries: Record<string, BaselineKeyEntry_ACU>;
} {
  const globalMetaKey = getGlobalMetaKey_ACU();
  const settingsKey = getProfileSettingsKeySafe_ACU(activeCode);
  const templateKey = getProfileTemplateKeySafe_ACU(activeCode);
  const profileKeysSnapshot = readBaselineProfileKeys_ACU(store);
  const keyEntries: Record<string, BaselineKeyEntry_ACU> = {
    [globalMetaKey]: missingFlags.globalMetaMissing
      ? { status: 'missing' }
      : readBaselineKeyEntry_ACU(store, globalMetaKey, false),
    [settingsKey]: missingFlags.profileSettingsMissing
      ? { status: 'missing' }
      : readBaselineKeyEntry_ACU(store, settingsKey, false),
    [templateKey]: missingFlags.profileTemplateMissing
      ? { status: 'missing' }
      : readBaselineKeyEntry_ACU(store, templateKey, true),
    [getTemplatePresetsKey_ACU()]: readBaselineKeyEntry_ACU(store, getTemplatePresetsKey_ACU(), false),
    [getAllSettingsKey_ACU()]: readBaselineKeyEntry_ACU(store, getAllSettingsKey_ACU(), false),
    [getCustomTemplateKey_ACU()]: readBaselineKeyEntry_ACU(store, getCustomTemplateKey_ACU(), true),
  };
  if (profileKeysSnapshot.status === 'present') {
    for (const key of profileKeysSnapshot.keys) {
      if (Object.prototype.hasOwnProperty.call(keyEntries, key)) continue;
      keyEntries[key] = readBaselineKeyEntry_ACU(store, key, key.endsWith('__template'));
    }
  }
  return { profileKeysSnapshot, keyEntries };
}

function cloneBaselineKeyEntries_ACU(entries: Record<string, BaselineKeyEntry_ACU>): Record<string, BaselineKeyEntry_ACU> {
  const cloned: Record<string, BaselineKeyEntry_ACU> = {};
  for (const [key, entry] of Object.entries(entries)) {
    cloned[key] = { ...entry };
  }
  return cloned;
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
  const { profileKeysSnapshot, keyEntries } = sampleBaselineEntries_ACU(params.store, params.activeCode, {
    globalMetaMissing: params.globalMetaMissing,
    profileSettingsMissing: params.profileSettingsMissing,
    profileTemplateMissing: params.profileTemplateMissing,
  });
  const globalMetaKey = getGlobalMetaKey_ACU();
  const settingsKey = getProfileSettingsKeySafe_ACU(params.activeCode);
  const templateKey = getProfileTemplateKeySafe_ACU(params.activeCode);
  const baseline: SettingsLoadBaseline_ACU = {
    loadEpoch,
    backend: params.backend,
    activeCode: params.activeCode,
    globalMetaMissing: params.globalMetaMissing,
    profileSettingsMissing: params.profileSettingsMissing,
    profileTemplateMissing: params.profileTemplateMissing,
    loadedFromDefaults,
    loadedWrittenAt: params.backend === 'tavern'
      ? (activeConflictHydratedWrittenAt_ACU !== null
          ? activeConflictHydratedWrittenAt_ACU
          : readLoadedWrittenAtSafe_ACU())
      : null,
    globalMetaRaw: extractRawStringProjection_ACU(keyEntries[globalMetaKey]),
    profileSettingsRaw: extractRawStringProjection_ACU(keyEntries[settingsKey]),
    profileTemplateRaw: extractRawStringProjection_ACU(keyEntries[templateKey]),
    canEnumerateProfileKeys: profileKeysSnapshot.status === 'present',
    knownProfileKeys: profileKeysSnapshot.status === 'present' ? [...profileKeysSnapshot.keys] : [],
    keyEntries,
    profileKeysSnapshot,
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
        keyEntries: cloneBaselineKeyEntries_ACU(currentBaseline_ACU.keyEntries),
        profileKeysSnapshot: currentBaseline_ACU.profileKeysSnapshot.status === 'present'
          ? { status: 'present', keys: [...currentBaseline_ACU.profileKeysSnapshot.keys] }
          : { ...currentBaseline_ACU.profileKeysSnapshot },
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
  if (hasBaselineReadFailure_ACU(baseline)) {
    return {
      conflict: true,
      reason: 'baseline_read_failed',
      message: '本地配置基线读取失败，无法确认是否会覆盖服务器配置，已阻止写入。',
    };
  }
  if (serverResult.status === 'empty' || !serverResult.namespace) {
    return { conflict: false };
  }
  const ns = serverResult.namespace;

  const globalMetaKey = getGlobalMetaKey_ACU();
  const settingsKey = getProfileSettingsKeySafe_ACU(baseline.activeCode);
  const templateKey = getProfileTemplateKeySafe_ACU(baseline.activeCode);
  const templatePresetsKey = getTemplatePresetsKey_ACU();
  const allSettingsKey = getAllSettingsKey_ACU();
  const customTemplateKey = getCustomTemplateKey_ACU();

  const compareServerKey_ACU = (
    key: string,
    isTemplateKey = false,
  ): ServerConflictCheckResult_ACU | null => {
    const serverEntry = readServerKeyEntry_ACU(ns, key, isTemplateKey);
    if (serverEntry.status === 'missing') return null;

    const localEntry: BaselineKeyEntry_ACU = Object.prototype.hasOwnProperty.call(baseline.keyEntries, key)
      ? baseline.keyEntries[key]
      : { status: 'missing' };

    if (localEntry.status === 'read_failed') {
      return {
        conflict: true,
        reason: 'baseline_read_failed',
        message: '本地配置基线读取失败，无法确认是否会覆盖服务器配置，已阻止写入。',
      };
    }
    if (localEntry.status === 'missing') {
      return {
        conflict: true,
        reason: 'server_has_settings',
        message: '检测到服务器已存在数据库插件配置，已阻止默认配置覆盖并重新加载服务器配置。',
      };
    }
    if (!arePersistedValuesEquivalent_ACU(localEntry.raw, serverEntry.raw)) {
      return {
        conflict: true,
        reason: 'server_newer_settings',
        message: '检测到服务器数据库插件配置与当前页面加载时不一致，已阻止覆盖并重新加载服务器配置。',
      };
    }
    return null;
  };

  const keysToCheck: Array<[string, boolean]> = [
    [globalMetaKey, false],
    [settingsKey, false],
    [templateKey, true],
    [templatePresetsKey, false],
  ];
  if (baseline.globalMetaMissing) {
    keysToCheck.push(
      [allSettingsKey, false],
      [customTemplateKey, true],
    );
  } else {
    if (baseline.profileSettingsMissing) keysToCheck.push([allSettingsKey, false]);
    if (baseline.profileTemplateMissing) keysToCheck.push([customTemplateKey, true]);
  }
  if (baseline.globalMetaMissing || baseline.loadedFromDefaults) {
    for (const key of listProfileKeysInNamespace_ACU(ns)) {
      if (key === settingsKey || key === templateKey) continue;
      keysToCheck.push([key, key.endsWith('__template')]);
    }
  }

  for (const [key, isTemplateKey] of keysToCheck) {
    const mismatch = compareServerKey_ACU(key, isTemplateKey);
    if (mismatch) return mismatch;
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
  onBaselineReload?: () => void;
  onConflictReload?: () => void;
  onSettled?: () => void;
} = {}): Promise<ServerSettingsVerificationResult_ACU> {
  if (isBaselineReloadInProgress_ACU) {
    return Promise.resolve({
      status: 'error',
      error: '配置正在重新加载中，已跳过重复核对。',
    });
  }
  const initialBaseline = currentBaseline_ACU;
  if (!initialBaseline || initialBaseline.backend !== 'tavern') {
    return Promise.resolve({ status: 'not_required' });
  }
  if (!options.force && !initialBaseline.loadedFromDefaults) {
    return Promise.resolve({ status: 'not_required' });
  }
  if (!options.force && verifiedLoadEpoch_ACU === initialBaseline.loadEpoch) {
    return Promise.resolve({ status: 'verified', serverEmpty: verifiedServerEmpty_ACU });
  }
  if (inFlightVerification_ACU && inFlightVerification_ACU.epoch === initialBaseline.loadEpoch) {
    return inFlightVerification_ACU.promise;
  }

  let activeBaseline = initialBaseline;
  if (hasBaselineReadFailure_ACU(activeBaseline)) {
    const readFailedMessage = '本地配置基线读取失败，无法确认是否会覆盖服务器配置，已阻止写入，请重试。';
    if (typeof options.onBaselineReload !== 'function') {
      lastVerificationState_ACU = 'error';
      lastVerificationError_ACU = readFailedMessage;
      setSettingsServerCheckState_ACU('error', readFailedMessage);
      logError_ACU('[设置核对] 本地配置基线存在读取失败项且未提供完整重载回调，已保持写入阻止。');
      return Promise.resolve({ status: 'error', error: readFailedMessage });
    }

    const previousEpoch = activeBaseline.loadEpoch;
    isBaselineReloadInProgress_ACU = true;
    try {
      options.onBaselineReload();
    } catch (error) {
      const message = error instanceof Error ? error.message : readFailedMessage;
      if (currentBaseline_ACU && currentBaseline_ACU.loadEpoch === previousEpoch) {
        lastVerificationState_ACU = 'error';
        lastVerificationError_ACU = message;
        setSettingsServerCheckState_ACU('error', message);
      }
      logError_ACU('[设置核对] 重试完整重载设置失败，已保持写入阻止:', message);
      return Promise.resolve({ status: 'error', error: message });
    } finally {
      isBaselineReloadInProgress_ACU = false;
    }

    const reloadedBaseline = currentBaseline_ACU;
    if (!reloadedBaseline) {
      lastVerificationState_ACU = 'error';
      lastVerificationError_ACU = readFailedMessage;
      setSettingsServerCheckState_ACU('error', readFailedMessage);
      return Promise.resolve({ status: 'error', error: readFailedMessage });
    }
    if (reloadedBaseline.backend !== 'tavern') {
      return Promise.resolve({ status: 'not_required' });
    }
    if (reloadedBaseline.loadEpoch === previousEpoch || hasBaselineReadFailure_ACU(reloadedBaseline)) {
      lastVerificationState_ACU = 'error';
      lastVerificationError_ACU = readFailedMessage;
      setSettingsServerCheckState_ACU('error', readFailedMessage);
      logError_ACU('[设置核对] 完整重载后本地配置基线仍存在读取失败项，已保持写入阻止。');
      return Promise.resolve({ status: 'error', error: readFailedMessage });
    }
    if (!options.force && !reloadedBaseline.loadedFromDefaults) {
      try { options.onSettled?.(); } catch { /* ignore */ }
      return Promise.resolve({ status: 'not_required' });
    }
    if (!options.force && verifiedLoadEpoch_ACU === reloadedBaseline.loadEpoch) {
      return Promise.resolve({ status: 'verified', serverEmpty: verifiedServerEmpty_ACU });
    }
    if (inFlightVerification_ACU && inFlightVerification_ACU.epoch === reloadedBaseline.loadEpoch) {
      return inFlightVerification_ACU.promise;
    }
    activeBaseline = reloadedBaseline;
  }

  const startEpoch = activeBaseline.loadEpoch;
  lastVerificationState_ACU = 'checking';
  lastVerificationError_ACU = null;
  setSettingsServerCheckState_ACU('checking', null);
  logDebug_ACU(`[设置核对] 首次写入前向服务器核对权威设置（epoch=${startEpoch}, code=${activeBaseline.activeCode || '(default)'}）...`);

  let settled = false;
  const run = (async (): Promise<ServerSettingsVerificationResult_ACU> => {
    try {
      const serverResult = await fetchServerAcuSettingsNamespace_ACU();
      if (!currentBaseline_ACU || currentBaseline_ACU.loadEpoch !== startEpoch) {
        return { status: 'stale' };
      }

      const check = inspectServerNamespaceConflict_ACU(serverResult, activeBaseline);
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
      if (check.reason === 'baseline_read_failed') {
        lastVerificationState_ACU = 'error';
        lastVerificationError_ACU = check.message;
        setSettingsServerCheckState_ACU('error', check.message);
        return { status: 'error', error: check.message };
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
        activeConflictHydratedWrittenAt_ACU = serverResult.namespace
          ? readWrittenAtSafe_ACU(serverResult.namespace)
          : null;
        try {
          options.onConflictReload();
          reloaded = true;
        } catch (error) {
          reloadError = error instanceof Error ? error.message : String(error);
          logError_ACU('[设置核对] 回填服务器配置后重载失败，保存门禁保持关闭:', error);
        } finally {
          activeConflictHydratedWrittenAt_ACU = null;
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
      settled = true;
      if (inFlightVerification_ACU?.epoch === startEpoch) {
        inFlightVerification_ACU = null;
      }
    }
  })();

  if (!settled) {
    inFlightVerification_ACU = { epoch: startEpoch, promise: run };
  }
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
