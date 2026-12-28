/**
 * service/settings/independent-modules-service.ts — 独立模块开关权威配置服务
 *
 * 职责：
 * - 以 `settings_ACU.independentModules`（schemaVersion = 1）作为 8 个独立模块开关的唯一权威事实源。
 * - 提供严格结构校验与损坏态守卫：损坏时不隐式改写原始字段、运行期 fail-closed 返回 false、锁定单项写入，
 *   仅允许通过 `resetIndependentModulesToDefault_ACU` 显式重置恢复。
 * - 提供启动期一次性老用户迁移（区分全新安装与老用户升级，兼容 uiTierV2 与旧开关）。
 * - 同步旧存储/运行时镜像字段（contentReplace / deskPet / continuation / worldSimulation / externalImport / developer）。
 */

import { ACU_V2_DEV_OPTIONS_SECTION_KEY, ACU_V2_STORAGE_KEY } from '../../shared/v2-ui-state';
import { notifyNoticeSettingsChanged_ACU } from '../../shared/notice-hub';
import { logWarn_ACU } from '../../shared/utils';
import { readRawLegacyContentReplaceEnabled_ACU, writeContentReplaceMirrorFlag_ACU } from '../optimization/content-replace-gate';
import { settings_ACU } from '../runtime/state-manager';
import { saveSettings_ACU, type SaveSettingsResult_ACU } from './settings-service';

export type IndependentModuleId_ACU =
  | 'agent'
  | 'continuation'
  | 'worldSimulation'
  | 'externalImport'
  | 'contentReplace'
  | 'deskPet'
  | 'sqlConsole'
  | 'developer';

export const INDEPENDENT_MODULE_IDS_ACU: readonly IndependentModuleId_ACU[] = [
  'agent',
  'continuation',
  'worldSimulation',
  'externalImport',
  'contentReplace',
  'deskPet',
  'sqlConsole',
  'developer',
] as const;

export interface IndependentModulesConfig_ACU {
  schemaVersion: 1;
  migratedFromLegacy: boolean;
  enabled: Record<IndependentModuleId_ACU, boolean>;
}

export type IndependentModulesReadResult_ACU =
  | { ok: true; config: IndependentModulesConfig_ACU; exists: boolean }
  | { ok: false; code: 'corrupted_structure' | 'invalid_field_type'; error: string; rawValue: unknown };

export type LegacyUiTier_ACU = 'low' | 'medium' | 'high';

export interface EnsureIndependentModulesMigratedOptions_ACU {
  legacyUiTier?: LegacyUiTier_ACU | null;
  legacyDeveloperEnabled?: boolean;
  isFreshInstall?: boolean;
}

const MIRROR_SETTINGS_FIELDS_ACU = [
  'independentModules',
  'contentOptimizationSettings',
  'desktopPetEnabled',
  'continuationPageEnabled',
  'worldSimulationPageEnabled',
  'externalImportPageEnabled',
] as const;

let developerFlagMirror_ACU: ((enabled: boolean) => void) | null = null;

function isPlainObject_ACU(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneConfig_ACU(config: IndependentModulesConfig_ACU): IndependentModulesConfig_ACU {
  return {
    schemaVersion: 1,
    migratedFromLegacy: config.migratedFromLegacy,
    enabled: { ...config.enabled },
  };
}

function readV2UiStateFromLocalStorage_ACU(): Record<string, unknown> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(ACU_V2_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject_ACU(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readLegacyUiTierFromStorage_ACU(): LegacyUiTier_ACU | null {
  const uiState = readV2UiStateFromLocalStorage_ACU();
  const tierSection = uiState?.uiTierV2;
  if (!isPlainObject_ACU(tierSection)) return null;
  const tier = tierSection.tier;
  if (tier === 'low' || tier === 'medium' || tier === 'high') return tier;
  return null;
}

function readLegacyDeveloperFlagFromStorage_ACU(): boolean {
  const uiState = readV2UiStateFromLocalStorage_ACU();
  const devSection = uiState?.[ACU_V2_DEV_OPTIONS_SECTION_KEY];
  if (!isPlainObject_ACU(devSection)) return false;
  return devSection.developerOptionsEnabled === true;
}

function hasNonEmptyString_ACU(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function detectIsFreshInstall_ACU(
  legacyUiTier: LegacyUiTier_ACU | null,
  legacyDeveloperEnabled: boolean,
): boolean {
  if (legacyUiTier !== null) return false;
  if (legacyDeveloperEnabled) return false;

  const s = settings_ACU as Record<string, any> | undefined;
  if (!s) return true;

  if (Array.isArray(s.apiPresets) && s.apiPresets.length > 0) return false;
  if (hasNonEmptyString_ACU(s.defaultApiPresetName)) return false;
  if (hasNonEmptyString_ACU(s.tableApiPreset) || hasNonEmptyString_ACU(s.plotApiPreset)) return false;
  if (isPlainObject_ACU(s.apiConfig) && (hasNonEmptyString_ACU(s.apiConfig.url) || hasNonEmptyString_ACU(s.apiConfig.apiKey))) {
    return false;
  }
  if (s.storageMode === 'sqlite') return false;
  if (s.plotSettings?.agentWorldbookControl?.mode === 'agent') return false;
  if (s.continuationPageEnabled !== undefined) return false;
  if (s.externalImportPageEnabled !== undefined) return false;
  if (s.worldSimulationPageEnabled !== undefined) return false;
  if (s.desktopPetEnabled === false) return false;
  if (readRawLegacyContentReplaceEnabled_ACU()) return false;

  return true;
}

function computeLegacyMigratedConfig_ACU(
  legacyUiTier: LegacyUiTier_ACU | null,
  legacyDeveloperEnabled: boolean,
): IndependentModulesConfig_ACU {
  const s = settings_ACU as Record<string, any> | undefined;
  const tierAboveLow = legacyUiTier === 'medium' || legacyUiTier === 'high';

  return {
    schemaVersion: 1,
    migratedFromLegacy: true,
    enabled: {
      agent: s?.plotSettings?.agentWorldbookControl?.mode === 'agent',
      continuation: legacyUiTier === 'low'
        ? false
        : (tierAboveLow ? s?.continuationPageEnabled !== false : s?.continuationPageEnabled === true),
      worldSimulation: s?.worldSimulationPageEnabled === true,
      externalImport: legacyUiTier === 'low'
        ? false
        : (tierAboveLow ? s?.externalImportPageEnabled !== false : s?.externalImportPageEnabled === true),
      contentReplace: readRawLegacyContentReplaceEnabled_ACU() === true,
      deskPet: s?.desktopPetEnabled !== false,
      sqlConsole: s?.storageMode === 'sqlite' || legacyUiTier === 'high',
      developer: Boolean(legacyDeveloperEnabled),
    },
  };
}

export function inferIndependentModulesConfig_ACU(
  options?: EnsureIndependentModulesMigratedOptions_ACU,
): IndependentModulesConfig_ACU {
  return inferConfigWithoutPersisting_ACU(options);
}

function inferConfigWithoutPersisting_ACU(options?: EnsureIndependentModulesMigratedOptions_ACU): IndependentModulesConfig_ACU {
  const legacyUiTier = options?.legacyUiTier !== undefined
    ? options.legacyUiTier
    : readLegacyUiTierFromStorage_ACU();
  const legacyDeveloperEnabled = options?.legacyDeveloperEnabled !== undefined
    ? Boolean(options.legacyDeveloperEnabled)
    : readLegacyDeveloperFlagFromStorage_ACU();
  const isFreshInstall = options?.isFreshInstall !== undefined
    ? Boolean(options.isFreshInstall)
    : detectIsFreshInstall_ACU(legacyUiTier, legacyDeveloperEnabled);

  if (isFreshInstall) {
    return createDefaultIndependentModulesConfig_ACU();
  }
  return computeLegacyMigratedConfig_ACU(legacyUiTier, legacyDeveloperEnabled);
}

interface FieldSnapshotEntry_ACU {
  had: boolean;
  value: unknown;
}

function snapshotMirrorFields_ACU(): Record<string, FieldSnapshotEntry_ACU> {
  const target = settings_ACU as Record<string, unknown>;
  const snapshot: Record<string, FieldSnapshotEntry_ACU> = {};
  for (const field of MIRROR_SETTINGS_FIELDS_ACU) {
    const had = Object.prototype.hasOwnProperty.call(target, field);
    const raw = target[field];
    snapshot[field] = {
      had,
      value: raw && typeof raw === 'object' ? JSON.parse(JSON.stringify(raw)) : raw,
    };
  }
  return snapshot;
}

function restoreMirrorFields_ACU(snapshot: Record<string, FieldSnapshotEntry_ACU>): void {
  const target = settings_ACU as Record<string, unknown>;
  for (const [field, entry] of Object.entries(snapshot)) {
    if (!entry.had) {
      delete target[field];
      continue;
    }
    target[field] = entry.value && typeof entry.value === 'object'
      ? JSON.parse(JSON.stringify(entry.value))
      : entry.value;
  }
}

function applySettingsMirrorsFromConfig_ACU(config: IndependentModulesConfig_ACU): void {
  writeContentReplaceMirrorFlag_ACU(config.enabled.contentReplace);
  settings_ACU.desktopPetEnabled = config.enabled.deskPet;
  settings_ACU.continuationPageEnabled = config.enabled.continuation;
  settings_ACU.worldSimulationPageEnabled = config.enabled.worldSimulation;
  settings_ACU.externalImportPageEnabled = config.enabled.externalImport;
}

function notifyDeveloperMirror_ACU(enabled: boolean): void {
  if (!developerFlagMirror_ACU) return;
  try {
    developerFlagMirror_ACU(Boolean(enabled));
  } catch (err) {
    logWarn_ACU('[独立模块] 同步开发者开关镜像失败:', err);
  }
}

export type IndependentModulesWriteFailure_ACU = {
  ok: false;
  error: string;
  code?: SaveSettingsResult_ACU['code'];
};

function commitConfigAndMirrors_ACU(
  nextConfig: IndependentModulesConfig_ACU,
  options?: {
    notifyIfDeskPetChanged?: boolean;
    migrateContentReplaceWorldbook?: { source: 'manual'; manualSelection: string[] };
  },
): { ok: true; config: IndependentModulesConfig_ACU } | IndependentModulesWriteFailure_ACU {
  const previousRead = options?.notifyIfDeskPetChanged ? readIndependentModulesState_ACU() : null;
  const prevDeskPetEnabled = previousRead
    ? (previousRead.ok === false
      ? false
      : (previousRead.exists ? previousRead.config.enabled.deskPet : inferConfigWithoutPersisting_ACU().enabled.deskPet))
    : undefined;

  const snapshot = snapshotMirrorFields_ACU();
  const committed = cloneConfig_ACU(nextConfig);
  settings_ACU.independentModules = committed;
  applySettingsMirrorsFromConfig_ACU(committed);
  if (options?.migrateContentReplaceWorldbook) {
    const cfg = settings_ACU.contentOptimizationSettings as Record<string, any>;
    if (cfg && typeof cfg === 'object' && cfg.worldbookConfig === undefined) {
      cfg.worldbookConfig = {
        source: options.migrateContentReplaceWorldbook.source,
        manualSelection: [...options.migrateContentReplaceWorldbook.manualSelection],
      };
    }
  }

  const saveResult = saveSettings_ACU();
  if (saveResult?.saved === false) {
    restoreMirrorFields_ACU(snapshot);
    return {
      ok: false,
      ...(saveResult.code ? { code: saveResult.code } : {}),
      error: saveResult.warning || saveResult.error || '独立模块配置保存失败，已回滚。',
    };
  }

  notifyDeveloperMirror_ACU(committed.enabled.developer);
  if (options?.notifyIfDeskPetChanged && prevDeskPetEnabled !== committed.enabled.deskPet) {
    notifyNoticeSettingsChanged_ACU();
  }
  return { ok: true, config: cloneConfig_ACU(committed) };
}

export function createDefaultIndependentModulesConfig_ACU(): IndependentModulesConfig_ACU {
  return {
    schemaVersion: 1,
    migratedFromLegacy: true,
    enabled: {
      agent: false,
      continuation: false,
      worldSimulation: false,
      externalImport: false,
      contentReplace: false,
      deskPet: true,
      sqlConsole: false,
      developer: false,
    },
  };
}

export function readIndependentModulesState_ACU(): IndependentModulesReadResult_ACU {
  const raw = settings_ACU?.independentModules as unknown;
  if (raw === undefined) {
    return {
      ok: true,
      exists: false,
      config: createDefaultIndependentModulesConfig_ACU(),
    };
  }

  if (!isPlainObject_ACU(raw)) {
    return {
      ok: false,
      code: 'corrupted_structure',
      error: 'settings_ACU.independentModules 必须为纯对象。',
      rawValue: raw,
    };
  }

  if (raw.schemaVersion === undefined) {
    return {
      ok: false,
      code: 'corrupted_structure',
      error: 'settings_ACU.independentModules 缺少 schemaVersion。',
      rawValue: raw,
    };
  }

  if (raw.schemaVersion !== 1) {
    return {
      ok: false,
      code: 'invalid_field_type',
      error: `不支持的 independentModules.schemaVersion: ${String(raw.schemaVersion)}。`,
      rawValue: raw,
    };
  }

  if (raw.migratedFromLegacy !== undefined && typeof raw.migratedFromLegacy !== 'boolean') {
    return {
      ok: false,
      code: 'invalid_field_type',
      error: 'independentModules.migratedFromLegacy 必须为布尔值。',
      rawValue: raw,
    };
  }

  if (!isPlainObject_ACU(raw.enabled)) {
    return {
      ok: false,
      code: 'corrupted_structure',
      error: 'independentModules.enabled 必须为纯对象。',
      rawValue: raw,
    };
  }

  const enabledRecord = {} as Record<IndependentModuleId_ACU, boolean>;
  for (const id of INDEPENDENT_MODULE_IDS_ACU) {
    if (!Object.prototype.hasOwnProperty.call(raw.enabled, id)) {
      return {
        ok: false,
        code: 'corrupted_structure',
        error: `independentModules.enabled 缺少模块开关: ${id}。`,
        rawValue: raw,
      };
    }
    const val = raw.enabled[id];
    if (typeof val !== 'boolean') {
      return {
        ok: false,
        code: 'invalid_field_type',
        error: `independentModules.enabled.${id} 必须为布尔值。`,
        rawValue: raw,
      };
    }
    enabledRecord[id] = val;
  }

  return {
    ok: true,
    exists: true,
    config: {
      schemaVersion: 1,
      migratedFromLegacy: raw.migratedFromLegacy === true,
      enabled: enabledRecord,
    },
  };
}

export function isIndependentModuleEnabled_ACU(id: IndependentModuleId_ACU): boolean {
  if (!INDEPENDENT_MODULE_IDS_ACU.includes(id)) return false;
  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    // 损坏态统一 fail-closed，绝不隐式回退旧字段
    return false;
  }
  if (!read.exists) {
    return inferConfigWithoutPersisting_ACU().enabled[id] === true;
  }
  return read.config.enabled[id] === true;
}

export function ensureIndependentModulesMigrated_ACU(
  options?: EnsureIndependentModulesMigratedOptions_ACU,
): { ok: true; config: IndependentModulesConfig_ACU; migrated: boolean } | IndependentModulesWriteFailure_ACU {
  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    return { ok: false, error: read.error };
  }

  if (read.exists) {
    if (read.config.migratedFromLegacy === true) {
      syncIndependentModuleMirrors_ACU();
      return { ok: true, config: cloneConfig_ACU(read.config), migrated: false };
    }
    // 已有合法配置但缺省 migratedFromLegacy：保留原有 enabled，仅补写标记，绝不重算覆盖
    const normalized = cloneConfig_ACU(read.config);
    normalized.migratedFromLegacy = true;
    const committed = commitConfigAndMirrors_ACU(normalized);
    if (committed.ok === false) {
      return committed;
    }
    return { ok: true, config: committed.config, migrated: true };
  }

  const nextConfig = inferConfigWithoutPersisting_ACU(options);
  const legacyPlotWb = (settings_ACU as Record<string, any>)?.plotSettings?.plotWorldbookConfig;
  const contentOpt = (settings_ACU as Record<string, any>)?.contentOptimizationSettings;
  const shouldMigrateContentReplaceWb = (
    (!contentOpt || typeof contentOpt !== 'object' || contentOpt.worldbookConfig === undefined)
    && isPlainObject_ACU(legacyPlotWb)
    && legacyPlotWb.source === 'manual'
    && Array.isArray(legacyPlotWb.manualSelection)
  );
  const migratedManualBooks = shouldMigrateContentReplaceWb
    ? Array.from(new Set(
      (legacyPlotWb.manualSelection as unknown[])
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
    ))
    : [];

  const committed = commitConfigAndMirrors_ACU(nextConfig, {
    ...(shouldMigrateContentReplaceWb && migratedManualBooks.length > 0
      ? { migrateContentReplaceWorldbook: { source: 'manual' as const, manualSelection: migratedManualBooks } }
      : {}),
  });
  if (committed.ok === false) {
    return committed;
  }
  return { ok: true, config: committed.config, migrated: true };
}

export function setIndependentModuleEnabled_ACU(
  id: IndependentModuleId_ACU,
  enabled: boolean,
): { ok: true; config: IndependentModulesConfig_ACU } | IndependentModulesWriteFailure_ACU {
  if (!INDEPENDENT_MODULE_IDS_ACU.includes(id)) {
    return { ok: false, error: `未知的独立模块标识: ${String(id)}。` };
  }

  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    return { ok: false, error: `独立模块配置已损坏，已锁定单项写入：${read.error}` };
  }

  const baseConfig = read.exists
    ? cloneConfig_ACU(read.config)
    : inferConfigWithoutPersisting_ACU();

  baseConfig.migratedFromLegacy = true;
  baseConfig.enabled[id] = Boolean(enabled);

  return commitConfigAndMirrors_ACU(baseConfig, { notifyIfDeskPetChanged: id === 'deskPet' });
}

export function resetIndependentModulesToDefault_ACU():
  | { ok: true; config: IndependentModulesConfig_ACU }
  | IndependentModulesWriteFailure_ACU {
  return commitConfigAndMirrors_ACU(createDefaultIndependentModulesConfig_ACU(), {
    notifyIfDeskPetChanged: true,
  });
}

export function registerDeveloperFlagMirror_ACU(syncFn: (enabled: boolean) => void): void {
  developerFlagMirror_ACU = syncFn;
}

export function syncIndependentModuleMirrors_ACU(): void {
  const read = readIndependentModulesState_ACU();
  if (read.ok === false) {
    // 损坏态不改写 settings_ACU 任何字段，仅确保运行期开发者镜像 fail-closed
    notifyDeveloperMirror_ACU(false);
    return;
  }
  if (!read.exists) {
    // 未迁移时不改写 settings_ACU，仅同步只读推断的开发者状态
    notifyDeveloperMirror_ACU(inferConfigWithoutPersisting_ACU().enabled.developer);
    return;
  }
  applySettingsMirrorsFromConfig_ACU(read.config);
  notifyDeveloperMirror_ACU(read.config.enabled.developer);
}
