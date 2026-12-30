import { readDevOption } from '../../shared/v2-ui-state';
import { createDefaultIndependentModulesConfig_ACU } from './independent-modules-service';
// ═══════════════════════════════════════════════════════════════
// service/settings/settings-service.ts — 设置加载/保存编排
// 从 04_shared_helpers.js 迁入
//
// 这两个函数混合了数据读写 + UI 同步 + 运行时状态操作，
// 属于 service 层（业务编排），不是纯 data 层。
// ═══════════════════════════════════════════════════════════════

import { STORAGE_KEY_ALL_SETTINGS_ACU, STORAGE_KEY_CUSTOM_TEMPLATE_ACU, STORAGE_KEY_GLOBAL_META_ACU, STORAGE_KEY_TEMPLATE_PRESETS_ACU, getProfileSettingsKey_ACU, getProfileTemplateKey_ACU } from '../../shared/data-constants';

import { CREATIVE_IDENTITY_LEGACY_PROMPTS_ACU, DEFAULT_BUILTIN_PLOT_PRESETS_ACU, DEFAULT_CHAR_CARD_PROMPT_ACU, DEFAULT_CHAR_CARD_PROMPT_SQL_ACU, DEFAULT_MERGE_SUMMARY_PROMPT_ACU, DEFAULT_PLOT_SETTINGS_ACU, DEFAULT_PLOT_PROMPT_GROUP_ACU, DEFAULT_TABLE_TEMPLATE_ACU, DEFAULT_TIME_RECALL_PLOT_PRESET_ACU, LEGACY_DEFAULT_PROMPTS_V147_ACU, LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU, ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU, TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../shared/defaults-json.js';
import { DEFAULT_AUTO_UPDATE_FREQUENCY_ACU, DEFAULT_AUTO_UPDATE_THRESHOLD_ACU, DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU, DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU, LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU, SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU, TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU, USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU, USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU, TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU, TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU, VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU, VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU, VECTOR_MEMORY_LEGACY_MIN_SCORE_DEFAULTS_ACU, VECTOR_MEMORY_RECALL_PARAM_KEYS_ACU, VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU, VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU, buildDefaultAgentWorldbookControl_ACU, buildDefaultAgentWorldbookPromptTemplates_ACU, buildDefaultPlotWorldbookConfig_ACU, buildDefaultContentOptimizationPromptGroup_ACU, buildDefaultContentRewritePromptGroup_ACU, defaultWorldbookConfig_ACU, defaultVectorMemoryConfig_ACU, type CharacterWorldbookAutoSelectStore_ACU } from '../../shared/defaults';
import { TABLE_FILL_MAIN_PROMPT_HISTORY_ACU } from '../../shared/defaults-json.js';
import { STREAMING_FORCE_DISABLE_VERSION_ACU, TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU, TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU, API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU } from '../../shared/defaults';
import { adaptTableFillPromptSegmentsToToolMode_ACU, buildTableFillDefaultPromptSegments_ACU } from '../ai/prompt-builder/table-fill-tools';
import { CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU, CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU, CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU } from '../../shared/defaults';
import { applyCreativeIdentityProfileUpgrade_ACU, applyCreativeIdentityVectorUpgrade_ACU } from './creative-identity-upgrade';
import { applyContentSafetyProfileDefaults_ACU, CONTENT_SAFETY_PROFILE_PROMPT_KEYS_ACU, restoreCustomPlotPromptGroups_ACU } from './content-safety-upgrade';
import { upgradeTimeRecallPrefill_ACU } from '../plot/time-recall-prefill';
import { buildHybridResultCountUpgrade_ACU, FILL_MODE_PREFERENCES_KEY_ACU } from '../fill-mode/fill-mode-preferences';
import { globalMeta_ACU, loadGlobalMeta_ACU, readGlobalMetaObject_ACU, readProfileSettingsFromStorage_ACU, readProfileTemplateFromStorage_ACU, sanitizeSettingsForProfileSave_ACU, saveGlobalMeta_ACU, wasGlobalMetaMissingOnLoad_ACU, writeProfileSettingsToStorage_ACU, writeProfileTemplateToStorage_ACU } from '../../data/repositories/profile-repo';
import { notifyChatConfigurationChanged_ACU } from '../../shared/chat-configuration-change';
import { clearProfileTemplateReadFailed_ACU, getSettingsLoadReadinessSnapshot_ACU, isProfileTemplateReadFailed_ACU, isProfileTemplateReadUnreadable_ACU, markProfileTemplateReadFailed_ACU, notifySettingsDeferredLoadSettled_ACU, setGlobalMetaWriteGateHandler_ACU, setSettingsDeferredLoadPending_ACU, setSettingsStorageReadyForSave_ACU } from '../../shared/settings-load-readiness';
import { buildInMemoryDefaultTemplate_ACU, isDefaultTableTemplateCandidate_ACU, normalizeLoadedTemplateObject_ACU, readAndValidateProfileTemplate_ACU } from './settings-template-loader';
import { SERVER_CONFLICT_NOTICE_TEXT_ACU, evaluateFirstWriteServerGate_ACU, getCurrentSettingsLoadBaseline_ACU, isCurrentSettingsLoadedFromDefaults_ACU, markSettingsFirstWriteCommitted_ACU, recordSettingsLoadBaseline_ACU, resetServerWriteVerificationState_ACU, verifyServerSettingsBeforeFirstWrite_ACU, type ServerSettingsVerificationResult_ACU } from './settings-server-sync';
import { getCurrentTemplatePresetName_ACU, normalizeTemplatePresetSelectionValue_ACU } from '../../shared/template-preset-utils';
import { persistSettingsToStorage_ACU } from '../../data/storage/config-storage';
import { ConfigStorageReadError_ACU, extractSafeErrorName_ACU, readConfigObject_ACU } from '../../data/storage/config-read';
import { getCurrentVectorMemoryConfig_ACU } from '../vector/vector-memory-config';
import { isIndexedDbAvailable_ACU } from '../../shared/idb-import-temp';
import {
    configIdbCacheLoaded_ACU, configIdbCacheLoadingPromise_ACU, configIdbRebuilt_ACU, ensureConfigIdbCacheLoaded_ACU, getConfigStorage_ACU,
    initTavernSettingsBridge_ACU, isConfigIdbCacheLoadFailed_ACU, isConfigLoadBackendStale_ACU, isTavernBridgeInitSettled_ACU,
    markConfigLoadBackend_ACU, migrateKeyToTavernStorageIfNeeded_ACU, pendingSettingsReloadFromIdb_ACU,
    retryConfigIdbCacheLoad_ACU, setConfigBackendStaleHandler_ACU, setConfigIdbStatusHandlers_ACU, _set_pendingSettingsReloadFromIdb_ACU,
    type ConfigIdbSalvage_ACU,
} from '../../data/storage/tavern-storage';
import { getSettingsPersistenceSnapshot_ACU, type SettingsPersistenceState_ACU } from '../../data/storage/settings-save-confirm';
import { ensureTagRulesCompat_ACU } from '../plot/plot-logic';
import { getDefaultTemplateSnapshot_ACU, getTemplatePreset_ACU, readTemplatePresetsObject_ACU } from '../template/template-preset-service';
import { getCurrentIsolationKey_ACU, settings_ACU, _set_settings_ACU} from '../runtime/state-manager';
import { getChatArray_ACU } from '../../data/gateways/chat-gateway';
import { getCurrentCharSettings_ACU, getCurrentWorldbookConfig_ACU } from './settings-readers';
import { getCurrentCharacterScopeKey_ACU, resolveCurrentCharacterScope_ACU } from './character-scope';
import { API_PROMPT_POST_PROCESSING_DEFAULT_ACU, API_REASONING_EFFORT_DEFAULT_ACU, reconcileApiBindingForCurrentChat_ACU } from './api-preset-service';
import { getCurrentChatTemplateScopeState_ACU, getGlobalTemplateSnapshotForCurrentProfile_ACU, migrateLegacyTemplateScopeForCurrentChat_ACU, normalizeTemplateScopeIsolationKey_ACU, sanitizeTemplateSnapshotForChat_ACU } from '../template/chat-scope';
import { getEffectiveGlobalTemplateForChat_ACU } from '../template/chat-scope/chat-scope-global-template';
import { deepMerge_ACU, logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { hasQueuedNotice_ACU, notifyNoticeSettingsChanged_ACU, notify_ACU, removeQueuedNotice_ACU } from '../../shared/notice-hub';
import { normalizeEditablePromptSegments_ACU } from '../agent/agent-prompt-template';

export type SaveSettingsResult_ACU = {
  saved: boolean;
  storageType: 'tavern' | 'indexeddb' | 'memory';
  warning?: string;
  error?: string;
  code?: 'settings_loading' | 'tavern_unavailable' | 'storage_error' | 'server_conflict' | 'server_check_failed';
  /** 酒馆设置的落盘确认状态（仅 storageType 为 tavern 时提供）；pending 表示宿主尚未确认写入磁盘。 */
  persistence?: SettingsPersistenceState_ACU;
  /** 本次保存后最新的设置写入序号。 */
  writeSeq?: number;
};

export const TEMPLATE_CORRUPT_NOTICE_TEXT_ACU = '表格模板内容损坏，已暂用默认模板，原模板未被修改';
export const TEMPLATE_READ_FAILED_NOTICE_TEXT_ACU = '本地配置副本不可用且酒馆中未找到当前模板，已暂用默认模板；重试成功前已禁止写入全局模板，原模板未被修改';
export const LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU = '本地配置副本（IndexedDB）暂不可用，设置仍会正常保存到酒馆。';

let settingsStorageReadyForSave_ACU = false;
let settingsReadFailure_ACU: ConfigStorageReadError_ACU | null = null;
let isLoadingSettingsFromStorage_ACU = false;
let settingsIdbRetryPromise_ACU: Promise<{ recovered: boolean; error?: ConfigStorageReadError_ACU }> | null = null;

type LocalConfigCacheNoticeState_ACU = 'idle' | 'pending' | 'shown';
let localConfigCacheNoticeState_ACU: LocalConfigCacheNoticeState_ACU = 'idle';
let pendingLocalConfigCacheNoticeId_ACU: string | null = null;
let localConfigCacheUnavailableLogged_ACU = false;

function canShowLocalConfigCacheUnavailableNotice_ACU(): boolean {
    if (isConfigIdbCacheLoadFailed_ACU() && configIdbCacheLoadingPromise_ACU && !pendingRepair_ACU) return false;
    if (!settingsStorageReadyForSave_ACU || settingsReadFailure_ACU) return false;
    if (isProfileTemplateReadUnreadable_ACU('')) return false;
    if (getSettingsPersistenceSnapshot_ACU().state === 'unsaved') return false;
    return getConfigStorage_ACU()?._isTavern === true;
}

function enqueueLocalConfigCacheUnavailableNotice_ACU(): boolean {
    if (localConfigCacheNoticeState_ACU === 'shown') return false;
    if (pendingLocalConfigCacheNoticeId_ACU && hasQueuedNotice_ACU(pendingLocalConfigCacheNoticeId_ACU)) {
        return false;
    }
    pendingLocalConfigCacheNoticeId_ACU = null;
    const noticeId = notify_ACU('warning', LOCAL_CONFIG_CACHE_UNAVAILABLE_NOTICE_TEXT_ACU, {
        title: '本地配置副本',
        alwaysShowContent: true,
        bypassDedupe: true,
        onDisplayed: () => {
            localConfigCacheNoticeState_ACU = 'shown';
            pendingLocalConfigCacheNoticeId_ACU = null;
        },
    });
    if (noticeId) {
        pendingLocalConfigCacheNoticeId_ACU = noticeId;
        return true;
    }
    return false;
}

function scheduleLocalConfigCacheUnavailableNotice_ACU(source: 'load' | 'save' | 'idb_write_error'): void {
    if (localConfigCacheNoticeState_ACU === 'shown') return;
    if (!canShowLocalConfigCacheUnavailableNotice_ACU()) return;
    if (!localConfigCacheUnavailableLogged_ACU) {
        localConfigCacheUnavailableLogged_ACU = true;
        if (source === 'idb_write_error') {
            logWarn_ACU('[设置保存] 本地配置副本（IndexedDB）写入失败，设置已正常保存到酒馆。');
        } else {
            logWarn_ACU('[设置加载] 本地配置副本（IndexedDB）不可用，已从酒馆设置正常加载并允许保存。');
        }
    }
    localConfigCacheNoticeState_ACU = 'pending';
    enqueueLocalConfigCacheUnavailableNotice_ACU();
}

function cancelPendingLocalConfigCacheUnavailableNotice_ACU(): void {
    if (localConfigCacheNoticeState_ACU !== 'pending') return;
    if (pendingLocalConfigCacheNoticeId_ACU) {
        removeQueuedNotice_ACU(pendingLocalConfigCacheNoticeId_ACU);
        pendingLocalConfigCacheNoticeId_ACU = null;
    }
    localConfigCacheNoticeState_ACU = 'idle';
}

/** 界面就绪后补发尚未显示的本地副本不可用提醒；若已显示、已恢复或不再满足条件则不发。 */
export function flushPendingLocalConfigCacheUnavailableNotice_ACU(): boolean {
    if (localConfigCacheNoticeState_ACU !== 'pending') return false;
    if (!canShowLocalConfigCacheUnavailableNotice_ACU()) return false;
    return enqueueLocalConfigCacheUnavailableNotice_ACU();
}

export type LocalConfigRepair_ACU = {
    missing: string[];
    localOnly: string[] | null;
    unreadable: string[];
};
type RepairListener_ACU = (repair: LocalConfigRepair_ACU | 'failed' | null) => void;
let pendingRepair_ACU: Parameters<RepairListener_ACU>[0] = null;
let repairListener_ACU: RepairListener_ACU | null = null;

function publishRepair_ACU(repair: Parameters<RepairListener_ACU>[0]): void {
    pendingRepair_ACU = repair;
    repairListener_ACU?.(repair);
}

export function subscribeLocalConfigRepair_ACU(listener: RepairListener_ACU): () => void {
    repairListener_ACU = listener;
    listener(pendingRepair_ACU);
    return () => { repairListener_ACU = null; };
}

/** 只检查酒馆自己的键；仓储读取函数仅在键存在时调用，不能让本地回退冒充酒馆记录。 */
async function decideConfigRepair_ACU(salvage: ConfigIdbSalvage_ACU | null): Promise<boolean> {
    if (!isTavernBridgeInitSettled_ACU()) await initTavernSettingsBridge_ACU();
    const store = getConfigStorage_ACU();
    const connected = store._isTavern;
    const has = (key: string) => connected && store.getTavernItem(key) != null;
    const checks: [string, string, () => boolean][] = [
        [STORAGE_KEY_GLOBAL_META_ACU, '全局配置', () => readGlobalMetaObject_ACU() !== null],
        [getProfileSettingsKey_ACU(''), '当前设置', () => readProfileSettingsFromStorage_ACU('') !== null],
        [getProfileTemplateKey_ACU(''), '当前模板', () => readAndValidateProfileTemplate_ACU('').status === 'present'],
        [STORAGE_KEY_TEMPLATE_PRESETS_ACU, '模板预设库', () => readTemplatePresetsObject_ACU() !== null],
    ];
    const missing: string[] = connected ? [] : ['未连接酒馆设置'];
    for (const [key, label, validate] of checks) {
        try {
            if (!has(key) || !validate()) missing.push(label);
        } catch { missing.push(label); }
    }
    const labels = new Map(checks.map(([key, label]) => [key, label]));
    labels.set(STORAGE_KEY_ALL_SETTINGS_ACU, '旧版设置');
    labels.set(STORAGE_KEY_CUSTOM_TEMPLATE_ACU, '旧版模板');
    const label = (key: string, i: number) => labels.get(key) ?? `其他配置 ${i + 1}`;
    const localOnly = salvage ? [...salvage.readable.keys()].filter(key => !has(key)) : null;
    const unreadable = salvage?.unreadable ?? [];
    if (connected && !missing.length && localOnly?.length === 0 && unreadable.every(has)) return true;
    publishRepair_ACU({ missing, localOnly: localOnly?.map(label) ?? null, unreadable: unreadable.map(label) });
    return false;
}

export async function confirmConfigRepair_ACU(): Promise<void> {
    // 选择期间可能有保存触发重试。先等它结束，再重读抢救，绝不按陈旧的值回填。
    if (configIdbCacheLoadingPromise_ACU) await configIdbCacheLoadingPromise_ACU;
    if (settingsIdbRetryPromise_ACU) await settingsIdbRetryPromise_ACU;
    if (!pendingRepair_ACU || !isConfigIdbCacheLoadFailed_ACU()) return;
    // 自动重建失败后按当前条件重新判断，不把「处理」当作清除授权。
    if (pendingRepair_ACU === 'failed') {
        await retrySettingsLoadAfterIdbFailure_ACU('retry_repair', decideConfigRepair_ACU);
    } else {
        await retrySettingsLoadAfterIdbFailure_ACU('confirmed_repair', async () => true);
    }
}

setConfigIdbStatusHandlers_ACU({
    onReadFailure: async salvage => !pendingRepair_ACU && decideConfigRepair_ACU(salvage),
    onRebuildFailure: () => publishRepair_ACU('failed'),
    onRebuilt: () => {
        notify_ACU('success', '已重建本地配置副本，聊天里的表格不受影响。', { title: '本地配置副本' });
        if (!pendingSettingsReloadFromIdb_ACU && !settingsIdbRetryPromise_ACU && (settingsReadFailure_ACU || isProfileTemplateReadUnreadable_ACU(''))) {
            void retrySettingsLoadAfterIdbFailure_ACU('rebuild_completed');
        }
    },
    onWriteFailure: () => {
        scheduleLocalConfigCacheUnavailableNotice_ACU('idb_write_error');
    },
    onRecovered: () => {
        if (isIndexedDbAvailable_ACU() && !isConfigIdbCacheLoadFailed_ACU()) {
            cancelPendingLocalConfigCacheUnavailableNotice_ACU();
            publishRepair_ACU(null);
        }
    },
});

/** 仅供测试重置页面会话级本地副本提醒状态。 */
export function _resetLocalConfigCacheNoticeStateForTests_ACU(): void {
    publishRepair_ACU(null);
    if (pendingLocalConfigCacheNoticeId_ACU) {
        removeQueuedNotice_ACU(pendingLocalConfigCacheNoticeId_ACU);
        pendingLocalConfigCacheNoticeId_ACU = null;
    }
    localConfigCacheNoticeState_ACU = 'idle';
    localConfigCacheUnavailableLogged_ACU = false;
}

export function isSettingsReadLocked_ACU(): boolean {
    return !!settingsReadFailure_ACU;
}

export function getSettingsReadFailure_ACU(): ConfigStorageReadError_ACU | null {
    return settingsReadFailure_ACU;
}

export const _set_settingsStorageReadyForSave_ACU = (val: boolean) => {
    settingsStorageReadyForSave_ACU = val;
    setSettingsStorageReadyForSave_ACU(val);
    if (val) {
        settingsReadFailure_ACU = null;
        clearProfileTemplateReadFailed_ACU();
        resetServerWriteVerificationState_ACU();
    }
};

/**
 * 显式重试配置读取（含 IndexedDB 本地副本失败、非 IDB 临时读取失败、内容损坏后的重新读取）：
 * - 同一时间只执行一次，不进行后台无限轮询；
 * - 锁定状态下执行完整只读重载，若仍损坏或不可读则保持锁定且零写入；
 * - 降级运行态（设置已正常加载）绝不整份重载 `settings_ACU` 以免覆盖用户未保存的内存修改，
 *   仅当模板处于 `read_failed` 隔离态时重新读取模板以解除隔离并换回原模板。
 */
export function retrySettingsLoadAfterIdbFailure_ACU(
    reason = 'manual_retry',
    decideRepair?: Parameters<typeof retryConfigIdbCacheLoad_ACU>[0],
): Promise<{ recovered: boolean; error?: ConfigStorageReadError_ACU }> {
    if (settingsIdbRetryPromise_ACU) return settingsIdbRetryPromise_ACU;
    const pending = (async () => {
        const hadIdbFailure = isConfigIdbCacheLoadFailed_ACU();
        const hadSettingsFailure = !!settingsReadFailure_ACU;
        const isLocked = hadSettingsFailure || !settingsStorageReadyForSave_ACU;
        const activeCode = '';
        const templateReadUnreadable = isProfileTemplateReadUnreadable_ACU(activeCode);

        if (!isLocked && !hadIdbFailure && !templateReadUnreadable) {
            return { recovered: true };
        }

        let yieldedAsync = false;
        if (hadIdbFailure && isIndexedDbAvailable_ACU()) {
            yieldedAsync = true;
            const idbReady = await retryConfigIdbCacheLoad_ACU(decideRepair);
            if (!idbReady && !isLocked) {
                return { recovered: false };
            }
        }
        if (!yieldedAsync) {
            await Promise.resolve();
        }

        if (!isLocked) {
            if (isProfileTemplateReadUnreadable_ACU(activeCode)) {
                let tplResult: ReturnType<typeof loadTemplateFromStorage_ACU>;
                try {
                    tplResult = loadTemplateFromStorage_ACU(activeCode, {
                        allowPersistMigration: false,
                        allowLocalCacheFallback: false,
                    });
                } catch (error) {
                    const readErr = error instanceof ConfigStorageReadError_ACU
                        ? error
                        : new ConfigStorageReadError_ACU('template', 'read_failed', {
                            stage: 'retry_template_reload',
                            causeName: extractSafeErrorName_ACU(error),
                        });
                    logError_ACU(`[设置重试:${reason}] 重新读取模板仍失败：${readErr.message}`);
                    return { recovered: false, error: readErr };
                }
                if (tplResult.loaded === 'persisted' || tplResult.loaded === 'default') {
                    reapplyCurrentChatTemplateScopeAfterDeferredReload_ACU(activeCode);
                }
            }
            return {
                recovered: !isConfigIdbCacheLoadFailed_ACU()
                    && settingsStorageReadyForSave_ACU
                    && !isProfileTemplateReadUnreadable_ACU(activeCode),
            };
        }

        try {
            loadSettings_ACU();
            finalizeDeferredSettingsReload_ACU();
            return { recovered: !isConfigIdbCacheLoadFailed_ACU() && settingsStorageReadyForSave_ACU };
        } catch (error) {
            const readErr = error instanceof ConfigStorageReadError_ACU
                ? error
                : new ConfigStorageReadError_ACU('settings', 'read_failed', {
                    stage: 'retry_reload',
                    causeName: extractSafeErrorName_ACU(error),
                });
            logError_ACU(`[设置重试:${reason}] 重新加载设置仍失败：${readErr.message}`);
            return { recovered: false, error: readErr };
        }
    })().finally(() => {
        if (settingsIdbRetryPromise_ACU === pending) {
            settingsIdbRetryPromise_ACU = null;
        }
    });
    settingsIdbRetryPromise_ACU = pending;
    return pending;
}
let settingsReloadAfterIdbScheduled_ACU = false;

function reapplyCurrentChatTemplateScopeAfterDeferredReload_ACU(
  isolationKey = getCurrentIsolationKey_ACU(),
): void {
  // 延迟重载或降级重试重新加载全局模板后，以只读方式解析并应用当前聊天模板，
  // 绝不改写任何聊天消息或 chatMetadata；聊天模板损坏抛错时只记录告警，不把全局模板恢复报成失败。
  try {
      const chat = getChatArray_ACU();
      if (Array.isArray(chat) && chat.length > 0) {
          const hasChatScope = Boolean(
              getCurrentChatTemplateScopeState_ACU({ chat, isolationKey, readOnly: true })
              || migrateLegacyTemplateScopeForCurrentChat_ACU({ chat, isolationKey, readOnly: true }),
          );
          if (hasChatScope) {
              applyTemplateScopeForCurrentChat_ACU({ isolationKey, readOnly: true });
          }
      }
  } catch (error) {
      logWarn_ACU('[设置加载] 延迟重载后重新应用聊天模板作用域失败:', error);
  }
}

function finalizeDeferredSettingsReload_ACU(): void {
  // 延迟重载内部 loadSettings_ACU() 会把 TABLE_TEMPLATE_ACU 重置为全局模板；
  // 以只读方式解析并应用当前聊天模板，绝不改写任何聊天消息或 chatMetadata。
  reapplyCurrentChatTemplateScopeAfterDeferredReload_ACU();
  if (!pendingSettingsReloadFromIdb_ACU && !settingsReloadAfterBridgeScheduled_ACU) {
      notifySettingsDeferredLoadSettled_ACU();
      notifyChatConfigurationChanged_ACU('fill-mode');
  }
}

function scheduleSettingsReloadAfterIdbReady_ACU(reason: string): void {
  setSettingsDeferredLoadPending_ACU(true);
  if (settingsReloadAfterIdbScheduled_ACU) return;
  settingsReloadAfterIdbScheduled_ACU = true;
  _set_pendingSettingsReloadFromIdb_ACU(true);
  logDebug_ACU(`[设置加载] IndexedDB 配置缓存尚未就绪，暂停本轮加载并等待重载：${reason}`);
  void ensureConfigIdbCacheLoaded_ACU().then(() => {
      settingsReloadAfterIdbScheduled_ACU = false;
      if (pendingSettingsReloadFromIdb_ACU) {
          _set_pendingSettingsReloadFromIdb_ACU(false);
          loadSettings_ACU();
          finalizeDeferredSettingsReload_ACU();
      }
  }).catch(() => {
      settingsReloadAfterIdbScheduled_ACU = false;
      logError_ACU('[设置加载] 延迟重载失败，保存门禁保持关闭，请恢复配置后重新加载。');
  });
}

let settingsReloadAfterBridgeScheduled_ACU = false;
let localConfigBackendWarned_ACU = false;

/**
 * 酒馆设置桥接尚未结束时读不到酒馆设置，不能据此判定“没有配置”：
 * 否则无痕窗口（本地副本为空）会加载默认值，随后保存会覆盖酒馆服务端的真实配置。
 */
function scheduleSettingsReloadAfterBridgeReady_ACU(reason: string): void {
  setSettingsDeferredLoadPending_ACU(true);
  if (settingsReloadAfterBridgeScheduled_ACU) return;
  settingsReloadAfterBridgeScheduled_ACU = true;
  logDebug_ACU(`[设置加载] 酒馆设置桥接尚未就绪，暂停本轮加载并等待重载：${reason}`);
  void initTavernSettingsBridge_ACU().catch(() => false).then(() => {
      settingsReloadAfterBridgeScheduled_ACU = false;
      try {
          loadSettings_ACU();
          finalizeDeferredSettingsReload_ACU();
      } catch (error) {
          logError_ACU('[设置加载] 桥接就绪后重载失败，保存门禁保持关闭。', error);
      }
  });
}

function reloadSettingsFromTavernBackend_ACU(): void {
  logWarn_ACU('[设置加载] 酒馆设置已可用，丢弃本地副本并从酒馆设置重新加载。');
  try {
      loadSettings_ACU();
      finalizeDeferredSettingsReload_ACU();
  } catch (error) {
      logError_ACU('[设置加载] 从酒馆设置重新加载失败，保存门禁保持关闭。', error);
  }
}

function reloadSettingsAfterServerConflict_ACU(): void {
  loadSettings_ACU();
  finalizeDeferredSettingsReload_ACU();
}

function reloadSettingsForBaselineRecovery_ACU(): void {
  loadSettings_ACU();
  finalizeDeferredSettingsReload_ACU();
}

/**
 * 首次写入前向服务器核对权威设置的异步入口。
 * 当加载期因配置缺失回落到默认值时，调用方也可显式 await 核对完成再执行保存。
 */
export function verifySettingsWithServerBeforeFirstWrite_ACU(
  options: { force?: boolean } = {},
): Promise<ServerSettingsVerificationResult_ACU> {
  return verifyServerSettingsBeforeFirstWrite_ACU({
      force: options.force,
      onBaselineReload: reloadSettingsForBaselineRecovery_ACU,
      onConflictReload: reloadSettingsAfterServerConflict_ACU,
      onSettled: () => {
          if (!pendingSettingsReloadFromIdb_ACU && !settingsReloadAfterBridgeScheduled_ACU) {
              notifySettingsDeferredLoadSettled_ACU();
              notifyChatConfigurationChanged_ACU('fill-mode');
          }
      },
  });
}

function applyGlobalPlotEnabledSetting_ACU(options: { mutateGlobalMeta?: boolean } = {}): { enabled: boolean; globalMetaMutated: boolean } {
  if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
    settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
  }

  let globalMetaMutated = false;
  if (typeof globalMeta_ACU.plotEnabledGlobal !== 'boolean') {
    const resolved = settings_ACU.plotSettings.enabled === false ? false : true;
    if (options.mutateGlobalMeta === true) {
      globalMeta_ACU.plotEnabledGlobal = resolved;
      globalMetaMutated = true;
    }
    settings_ACU.plotSettings.enabled = resolved;
    return { enabled: resolved, globalMetaMutated };
  }

  settings_ACU.plotSettings.enabled = globalMeta_ACU.plotEnabledGlobal === true;
  return { enabled: settings_ACU.plotSettings.enabled, globalMetaMutated };
}

function cloneDefaultValue_ACU<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function hasNonEmptyPromptSegments_ACU(value: unknown): boolean {
  return Array.isArray(value)
    && value.some(segment => segment && typeof segment === 'object' && typeof (segment as any).content === 'string' && (segment as any).content.trim());
}

function ensureAgentPromptTemplateDefaults_ACU(): boolean {
  if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
    settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
  }
  const defaults = buildDefaultAgentWorldbookPromptTemplates_ACU();
  const current = settings_ACU.plotSettings.agentPromptTemplates;
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    settings_ACU.plotSettings.agentPromptTemplates = cloneDefaultValue_ACU(defaults);
    return true;
  }
  const normalized = {
    agentDecisionPromptSegments: normalizeEditablePromptSegments_ACU(
      (current as any).agentDecisionPromptSegments,
      defaults.agentDecisionPromptSegments,
    ),
    agentSkillifyPromptSegments: normalizeEditablePromptSegments_ACU(
      (current as any).agentSkillifyPromptSegments,
      defaults.agentSkillifyPromptSegments,
    ),
  };
  const changed = JSON.stringify(current) !== JSON.stringify(normalized);
  settings_ACU.plotSettings.agentPromptTemplates = normalized;
  return changed;
}

function ensureAgentWorldbookControlDefaults_ACU(): boolean {
  // Legacy/template compatibility only: card-level Agent worldbook control is
  // stored in TavernDB-ACU-AgentWorldbookConfig entries. Do not treat this
  // settings field as the current character card's configuration source.
  if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
    settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
  }
  const defaults = buildDefaultAgentWorldbookControl_ACU();
  const current = settings_ACU.plotSettings.agentWorldbookControl;
  let changed = false;
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    settings_ACU.plotSettings.agentWorldbookControl = cloneDefaultValue_ACU(defaults);
    return true;
  }
  const merged = deepMerge_ACU(cloneDefaultValue_ACU(defaults), current);
  if (!hasNonEmptyPromptSegments_ACU((merged as any).agentDecisionPromptSegments)) {
    (merged as any).agentDecisionPromptSegments = cloneDefaultValue_ACU(defaults.agentDecisionPromptSegments);
  }
  if (!hasNonEmptyPromptSegments_ACU((merged as any).agentSkillifyPromptSegments)) {
    (merged as any).agentSkillifyPromptSegments = cloneDefaultValue_ACU(defaults.agentSkillifyPromptSegments);
  }
  changed = JSON.stringify(current) !== JSON.stringify(merged);
  settings_ACU.plotSettings.agentWorldbookControl = merged;
  return changed;
}

function normalizePromptLineEndings_ACU(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n') : '';
}

/** 严格按长度、role（大小写无关）与完整正文匹配提示词段数组；用户改写任意一字即返回 false。 */
function matchesPromptGroup_ACU(group: unknown, reference: unknown): boolean {
  if (!Array.isArray(group) || !Array.isArray(reference) || group.length === 0 || group.length !== reference.length) {
    return false;
  }
  return group.every((segment: any, index: number) => {
    const ref = (reference as any[])[index];
    return !!segment && typeof segment === 'object'
      && !!ref && typeof ref === 'object'
      && String(segment.role || '').trim().toLowerCase() === String(ref.role || '').trim().toLowerCase()
      && normalizePromptLineEndings_ACU(segment.content) === normalizePromptLineEndings_ACU(ref.content);
  });
}

function matchesAnyPromptGroup_ACU(group: unknown, references: readonly unknown[] | undefined): boolean {
  if (!Array.isArray(references) || references.length === 0) return false;
  return references.some((reference) => matchesPromptGroup_ACU(group, reference));
}

function matchesAnyPromptString_ACU(value: unknown, references: readonly unknown[] | undefined): boolean {
  if (typeof value !== 'string' || !Array.isArray(references) || references.length === 0) return false;
  const normalized = normalizePromptLineEndings_ACU(value);
  return references.some((ref) => typeof ref === 'string' && normalizePromptLineEndings_ACU(ref) === normalized);
}

/**
 * 判断已保存的内置时间召回预设是否未经过用户手动修改：
 * 仅当其 promptGroup 与 plotTasks 均精确命中已知内置/历史默认快照（或测试最小桩不含提示词组）时返回 true。
 */
function isUnmodifiedBuiltinTimeRecallPreset_ACU(current: any): boolean {
  if (!current || typeof current !== 'object') return false;
  const legacyV147 = (LEGACY_DEFAULT_PROMPTS_V147_ACU as any)?.timeRecallPromptGroups || [];
  const legacyCreative = CREATIVE_IDENTITY_LEGACY_PROMPTS_ACU as any;
  const currentDefault = DEFAULT_TIME_RECALL_PLOT_PRESET_ACU as any;
  const knownGroups = [
    currentDefault?.promptGroup,
    currentDefault?.plotTasks?.[0]?.promptGroup,
    legacyCreative?.timeRecallGroup,
    legacyCreative?.timeRecallTask,
    ...legacyV147,
  ].filter(Array.isArray);

  const hasPromptGroup = Array.isArray(current.promptGroup) && current.promptGroup.length > 0;
  const hasPlotTasks = Array.isArray(current.plotTasks) && current.plotTasks.length > 0;
  if (!hasPromptGroup && !hasPlotTasks) return true;
  if (hasPromptGroup && !matchesAnyPromptGroup_ACU(current.promptGroup, knownGroups)) return false;
  if (hasPlotTasks) {
    if (current.plotTasks.length !== 1) return false;
    const taskGroup = current.plotTasks[0]?.promptGroup;
    if (Array.isArray(taskGroup) && taskGroup.length > 0 && !matchesAnyPromptGroup_ACU(taskGroup, knownGroups)) {
      return false;
    }
  }
  return true;
}

function ensureBuiltinPlotPresets_ACU(): boolean {
  if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
    settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
  }
  if (!Array.isArray(settings_ACU.plotSettings.promptPresets)) {
    settings_ACU.plotSettings.promptPresets = [];
  }
  if (!Array.isArray(DEFAULT_BUILTIN_PLOT_PRESETS_ACU)) return false;

  let changed = false;
  for (const builtinPreset of DEFAULT_BUILTIN_PLOT_PRESETS_ACU) {
    const name = String((builtinPreset as any)?.name || '').trim();
    if (!name) continue;
    const idx = settings_ACU.plotSettings.promptPresets.findIndex((preset: any) => String(preset?.name || '').trim() === name);
    const cloned = JSON.parse(JSON.stringify(builtinPreset));
    if (idx < 0) {
      settings_ACU.plotSettings.promptPresets.push(cloned);
      changed = true;
      continue;
    }
    const current = settings_ACU.plotSettings.promptPresets[idx];
    if (
      current?._acuBuiltinPresetId === cloned._acuBuiltinPresetId
      && current?._acuBuiltinPresetVersion !== cloned._acuBuiltinPresetVersion
    ) {
      if (cloned._acuBuiltinPresetId === 'time-recall' && !isUnmodifiedBuiltinTimeRecallPreset_ACU(current)) {
        logDebug_ACU(`[剧情推进预设] 检测到用户已自定义内置预设「${name}」，保留用户改动不覆盖。`);
        continue;
      }
      settings_ACU.plotSettings.promptPresets[idx] = cloned;
      changed = true;
    }
  }
  return changed;
}

// 模板解析、默认签名比对与 DDL 放宽辅助已拆至 settings-template-loader.ts（只读无写回）。

// ═══════════════════════════════════════════════════════════════
// [剧情推进] 世界书选择以角色卡为单位持久化
//
// 权威副本：settings_ACU.plotWorldbookConfigByCharacter[<角色卡键>]
// 运行时投影：settings_ACU.plotSettings.plotWorldbookConfig（剧情引擎 / Agent / UI 一律读写这里）
//
// 加载设置、切换聊天时把当前角色卡的选择投影到运行时字段；保存设置时把运行时字段回写到
// 当前投影所属的角色卡槽位。这样同一张卡下切换/新建聊天，来源与手动选择保持不变，
// 且所有既有读取方无需改动。
// ═══════════════════════════════════════════════════════════════

type PlotWorldbookConfigShape_ACU = {
  source: 'character' | 'manual';
  manualSelection: string[];
  enabledEntries: Record<string, unknown>;
};

/** 当前 plotSettings.plotWorldbookConfig 投影所属的角色卡键；回写时优先使用，避免宿主状态漂移导致写错槽位。 */
let projectedPlotWorldbookScopeKey_ACU = '';

function ensurePlotSettingsObject_ACU(): Record<string, any> {
  if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
      settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
  }
  return settings_ACU.plotSettings as Record<string, any>;
}

function normalizePlotWorldbookConfig_ACU(raw: unknown): PlotWorldbookConfigShape_ACU {
  const normalized: PlotWorldbookConfigShape_ACU = buildDefaultPlotWorldbookConfig_ACU();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return normalized;
  const source = raw as Record<string, any>;
  normalized.source = source.source === 'manual' ? 'manual' : 'character';
  if (Array.isArray(source.manualSelection)) {
      for (const name of source.manualSelection) {
          const trimmed = String(name || '').trim();
          if (trimmed && !normalized.manualSelection.includes(trimmed)) normalized.manualSelection.push(trimmed);
      }
  }
  if (source.enabledEntries && typeof source.enabledEntries === 'object' && !Array.isArray(source.enabledEntries)) {
      normalized.enabledEntries = JSON.parse(JSON.stringify(source.enabledEntries));
  }
  return normalized;
}

function getPlotWorldbookConfigStore_ACU(): Record<string, PlotWorldbookConfigShape_ACU> | null {
  const store = settings_ACU.plotWorldbookConfigByCharacter;
  return store && typeof store === 'object' && !Array.isArray(store) ? store : null;
}

function ensurePlotWorldbookConfigStore_ACU(): Record<string, PlotWorldbookConfigShape_ACU> {
  const existing = getPlotWorldbookConfigStore_ACU();
  if (existing) return existing;
  settings_ACU.plotWorldbookConfigByCharacter = {};
  return settings_ACU.plotWorldbookConfigByCharacter;
}

export type PlotWorldbookSelectionApplyResult_ACU = {
  scopeKey: string;
  /** restored：恢复了该角色卡已保存的选择；migrated：升级后首次把现有全局选择归入当前卡；
   *  default：新角色卡从默认值开始；deferred：宿主角色状态未就绪且尚未建立按卡存储，本次保持旧全局行为。 */
  outcome: 'restored' | 'migrated' | 'default' | 'deferred';
};

/**
 * 把当前角色卡保存的剧情世界书选择投影到 plotSettings.plotWorldbookConfig。
 *
 * - 已有该角色卡的记录：恢复它（不再像旧逻辑那样强制打回"角色卡绑定世界书"）。
 * - 升级后首次遇到可靠的角色卡键（按卡存储尚不存在）：把现有全局选择作为该卡的初始值，避免升级后丢失用户选择。
 *   若此时宿主还取不到角色卡（启动早期），先不建立按卡存储，等 CHAT_CHANGED 再迁移，避免把选择归入错误的键。
 * - 之后新遇到的角色卡：从默认值（角色卡绑定世界书）开始。
 */
export function applyPlotWorldbookSelectionForCurrentCharacter_ACU(): PlotWorldbookSelectionApplyResult_ACU {
  const plotSettings = ensurePlotSettingsObject_ACU();
  const scope = resolveCurrentCharacterScope_ACU();
  const existingStore = getPlotWorldbookConfigStore_ACU();

  if (!existingStore && !scope.reliable) {
      plotSettings.plotWorldbookConfig = normalizePlotWorldbookConfig_ACU(plotSettings.plotWorldbookConfig);
      projectedPlotWorldbookScopeKey_ACU = '';
      return { scopeKey: '', outcome: 'deferred' };
  }

  const store = ensurePlotWorldbookConfigStore_ACU();
  const saved = store[scope.key];
  if (saved && typeof saved === 'object') {
      plotSettings.plotWorldbookConfig = normalizePlotWorldbookConfig_ACU(saved);
      store[scope.key] = normalizePlotWorldbookConfig_ACU(plotSettings.plotWorldbookConfig);
      projectedPlotWorldbookScopeKey_ACU = scope.key;
      return { scopeKey: scope.key, outcome: 'restored' };
  }

  const outcome = existingStore ? 'default' : 'migrated';
  plotSettings.plotWorldbookConfig = outcome === 'migrated'
      ? normalizePlotWorldbookConfig_ACU(plotSettings.plotWorldbookConfig)
      : buildDefaultPlotWorldbookConfig_ACU();
  store[scope.key] = normalizePlotWorldbookConfig_ACU(plotSettings.plotWorldbookConfig);
  projectedPlotWorldbookScopeKey_ACU = scope.key;
  logDebug_ACU(`[剧情推进] 角色卡 "${scope.key}" 尚无世界书选择记录，已${outcome === 'migrated' ? '沿用现有全局选择' : '使用默认值'}初始化。`);
  return { scopeKey: scope.key, outcome };
}

/**
 * 把运行时投影回写到其所属角色卡槽位（保存设置前调用）。
 * 尚未完成任何投影（deferred）时不回写，避免把内容归入错误的键。
 */
export function syncPlotWorldbookSelectionToCharacterStore_ACU(): string {
  if (!projectedPlotWorldbookScopeKey_ACU) return '';
  const plotSettings = settings_ACU.plotSettings;
  const cfg = plotSettings && typeof plotSettings === 'object' ? plotSettings.plotWorldbookConfig : null;
  if (!cfg || typeof cfg !== 'object') return '';
  ensurePlotWorldbookConfigStore_ACU()[projectedPlotWorldbookScopeKey_ACU] = normalizePlotWorldbookConfig_ACU(cfg);
  return projectedPlotWorldbookScopeKey_ACU;
}

/** 仅供测试重置模块级投影状态。 */
export const _reset_projectedPlotWorldbookScopeKey_ACU = () => { projectedPlotWorldbookScopeKey_ACU = ''; };

/**
 * 统一写入前置门禁：校验读取失败、延迟加载、后端陈旧及默认态首写服务器核对。
 * 返回 null 表示允许写入；否则返回阻断结果（不执行任何持久化写回）。
 */
function checkSettingsWriteGate_ACU(options: { triggerRetry?: boolean } = {}): SaveSettingsResult_ACU | null {
  const shouldTriggerRetry = options.triggerRetry !== false && !isLoadingSettingsFromStorage_ACU;
  if (settingsReadFailure_ACU) {
      if (shouldTriggerRetry) {
          void retrySettingsLoadAfterIdbFailure_ACU('save_after_read_locked');
      }
      return { saved: false, storageType: 'memory', code: 'storage_error', error: settingsReadFailure_ACU.message };
  }
  if (!settingsStorageReadyForSave_ACU) {
      if (isIndexedDbAvailable_ACU() && !configIdbCacheLoaded_ACU && !isConfigIdbCacheLoadFailed_ACU()) {
          scheduleSettingsReloadAfterIdbReady_ACU('save_before_config_cache_ready');
      } else if (shouldTriggerRetry && isIndexedDbAvailable_ACU() && isConfigIdbCacheLoadFailed_ACU()) {
          void retrySettingsLoadAfterIdbFailure_ACU('save_while_idb_failed');
      } else {
          void initTavernSettingsBridge_ACU();
      }
      logError_ACU('[设置保存] 设置尚未完成可靠加载，已拒绝本次保存以避免默认配置覆盖真实配置。');
      return {
          saved: false,
          storageType: 'memory',
          code: 'settings_loading',
          warning: '设置仍在加载中，本次保存已被阻止以避免覆盖原配置。请稍后重试。',
      };
  }
  // 内存配置来自本地副本，但酒馆设置现已可用：保存会用本地副本覆盖酒馆中的真实配置。
  // isConfigLoadBackendStale_ACU 返回 true 时已安排从酒馆设置重新加载。
  if (isConfigLoadBackendStale_ACU()) {
      settingsStorageReadyForSave_ACU = false;
      setSettingsStorageReadyForSave_ACU(false);
      logError_ACU('[设置保存] 已连接酒馆设置，但当前配置来自本地副本；已拒绝保存并从酒馆设置重新加载。');
      return {
          saved: false,
          storageType: 'memory',
          code: 'settings_loading',
          warning: '已连接酒馆设置，正在从酒馆重新加载配置，本次保存已被阻止以避免覆盖酒馆中的配置。请稍后重试。',
      };
  }
  // 本轮加载因配置缺失回落到默认值：首次写入酒馆设置前必须向服务器核对，避免覆盖其他设备配置。
  if (isCurrentSettingsLoadedFromDefaults_ACU()) {
      let store: any;
      try {
          store = getConfigStorage_ACU();
      } catch (error) {
          logError_ACU('Failed to probe config storage before first write:', error);
          return { saved: false, storageType: 'memory', code: 'storage_error', error: '保存设置时发生浏览器存储错误。' };
      }
      // 完好副本沿用合并读取，仍能发现加载后才出现的本地设置；重建后只核对酒馆。
      const gate = evaluateFirstWriteServerGate_ACU(store?.getTavernItem && configIdbRebuilt_ACU
          ? { _isTavern: store._isTavern, getItem: store.getTavernItem } : store);
      if ('code' in gate) {
          if (gate.driftDetected) {
              logWarn_ACU('[设置保存] 检测到酒馆设置命名空间已在加载后出现配置，已阻止默认配置覆盖并重新加载。');
              notify_ACU('warning', SERVER_CONFLICT_NOTICE_TEXT_ACU, { title: '配置防覆盖' });
              try {
                  reloadSettingsAfterServerConflict_ACU();
              } catch (reloadError) {
                  const errMsg = reloadError instanceof Error ? reloadError.message : '重新加载酒馆配置失败，已保持写入阻止。';
                  return { saved: false, storageType: 'memory', code: 'storage_error', error: errMsg };
              }
              return { saved: false, storageType: 'memory', code: 'server_conflict', error: gate.error };
          }
          if (gate.shouldStartCheck) {
              void verifySettingsWithServerBeforeFirstWrite_ACU();
          }
          return {
              saved: false,
              storageType: 'memory',
              code: gate.code,
              ...(gate.warning ? { warning: gate.warning } : {}),
              ...(gate.error ? { error: gate.error } : {}),
          };
      }
  }
  return null;
}

/** 供恢复默认等高影响操作在改动内存或聊天前预检设置是否可写入（不触发后台重试副作用）。 */
export function checkSettingsWritableForOperation_ACU(): SaveSettingsResult_ACU | null {
  return checkSettingsWriteGate_ACU({ triggerRetry: false });
}

export function saveSettings_ACU(): SaveSettingsResult_ACU {
  return saveSettingsWithGlobalMeta_ACU(null);
}

// 仅由已过写门禁的保存或加载末尾的受控迁移调用。全局与配置档是两次独立写入，
// 不用配置档保存结果推断全局迁移是否成功。
function persistSettingsGlobalMeta_ACU(fillModeUpgrade: Record<string, unknown> | null): void {
  const previous = globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU];
  if (fillModeUpgrade) globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = fillModeUpgrade;
  if (!saveGlobalMeta_ACU({ bypassWriteGate: true })) {
    if (fillModeUpgrade) globalMeta_ACU[FILL_MODE_PREFERENCES_KEY_ACU] = previous;
    if (isLoadingSettingsFromStorage_ACU) logWarn_ACU('[设置加载] 加载期全局元数据迁移未保存，下一次加载重试。');
  }
}

function saveSettingsWithGlobalMeta_ACU(fillModeUpgrade: Record<string, unknown> | null): SaveSettingsResult_ACU {
  const blocked = checkSettingsWriteGate_ACU();
  if (blocked) return blocked;

  // [剧情推进] 运行时世界书选择回写到当前角色卡槽位
  syncPlotWorldbookSelectionToCharacterStore_ACU();

  // 业务编排：固定默认配置档并持久化
  const writeSeqBefore = getSettingsPersistenceSnapshot_ACU().latestWriteSeq;
  if (settings_ACU && typeof settings_ACU === 'object') {
    settings_ACU.dataIsolationEnabled = false;
    settings_ACU.dataIsolationCode = '';
  }
  if (globalMeta_ACU && typeof globalMeta_ACU === 'object') {
    globalMeta_ACU.activeIsolationCode = '';
    persistSettingsGlobalMeta_ACU(fillModeUpgrade);
  }

  // 数据层：纯存储持久化（固定写入默认配置档 ''）
  if (persistSettingsToStorage_ACU(settings_ACU, '') === false) {
      return { saved: false, storageType: 'memory', code: 'storage_error', error: '设置持久化失败。' };
  }

  try {
      const store = (getConfigStorage_ACU)();
      if (store && !store._isTavern) {
          markSettingsFirstWriteCommitted_ACU();
          if ((isIndexedDbAvailable_ACU)()) {
              void (initTavernSettingsBridge_ACU)();
              return { saved: true, storageType: 'indexeddb', code: 'tavern_unavailable', warning: '当前未连接酒馆设置：已保存到 IndexedDB（仅本浏览器可用）。' };
          } else {
              void (initTavernSettingsBridge_ACU)();
              return { saved: true, storageType: 'memory', code: 'tavern_unavailable', warning: '⚠️ 当前未连接酒馆设置且 IndexedDB 不可用，本次修改刷新后会丢失。' };
          }
      }
      const persistence = getSettingsPersistenceSnapshot_ACU();
      if (persistence.lastFailedWriteSeq > writeSeqBefore) {
          return {
              saved: false,
              storageType: 'tavern',
              code: 'storage_error',
              error: '酒馆设置保存调用失败，本次修改未写入磁盘。',
              persistence: persistence.state,
              writeSeq: persistence.latestWriteSeq,
          };
      }
      markSettingsFirstWriteCommitted_ACU();
      if (!isLoadingSettingsFromStorage_ACU) {
          const idbLoadFailed = isConfigIdbCacheLoadFailed_ACU();
          if (idbLoadFailed || !isIndexedDbAvailable_ACU()) {
              scheduleLocalConfigCacheUnavailableNotice_ACU('save');
          }
          if (idbLoadFailed) {
              void retrySettingsLoadAfterIdbFailure_ACU('save_while_idb_degraded');
          }
      }
      return { saved: true, storageType: 'tavern', persistence: persistence.state, writeSeq: persistence.latestWriteSeq };
  } catch (error) {
      logError_ACU('Failed to save settings:', error);
      return { saved: false, storageType: 'memory', code: 'storage_error', error: '保存设置时发生浏览器存储错误。' };
  }
}

/** 非空表示处于加载期一次性升级阶段：保存请求只登记，由 loadSettingsFromStorage_ACU 统一保存一次。 */
let loadSaveDeferral_ACU: { requested: boolean } | null = null;

/**
 * 一次性升级的保存入口：加载期只登记，加载结束统一保存；其余时机直接保存。
 * 升级内容与版本标记同在 profile 设置，统一保存失败时两者都不落盘，下次加载重试。
 */
function saveSettingsOrDefer_ACU(): Pick<SaveSettingsResult_ACU, 'saved' | 'error' | 'warning'> {
    if (!loadSaveDeferral_ACU) return saveSettings_ACU();
    loadSaveDeferral_ACU.requested = true;
    return { saved: true };
}

/**
 * 探查目标配置档模板状态：
 * - 模板内容损坏（corrupt）在阶段 4 走隔离回退并保留原存储文本，不中断设置加载；
 * - 本地副本不可用且酒馆配置完整（allowLocalCacheFallback=true）时，模板 read_failed 返回 'read_failed'，
 *   由阶段 4 暂用默认模板并禁止写入全局模板；
 * - 其余存储读取失败保留结构化错误向上抛出，阻断加载与后续自动写回。
 */
function probeProfileTemplateStatus_ACU(
    code: string,
    options: { allowLocalCacheFallback?: boolean } = {},
): 'present' | 'missing' | 'corrupt' | 'read_failed' {
    try {
        return readAndValidateProfileTemplate_ACU(code).status;
    } catch (error) {
        if (error instanceof ConfigStorageReadError_ACU && error.reason === 'corrupt') {
            return 'corrupt';
        }
        if (options.allowLocalCacheFallback && error instanceof ConfigStorageReadError_ACU && error.reason === 'read_failed') {
            return 'read_failed';
        }
        throw error;
    }
}


export function loadSettings_ACU(): void {
    settingsStorageReadyForSave_ACU = false;
    setSettingsStorageReadyForSave_ACU(false);
    const loadStageRef = { current: 'settings_load' };
    isLoadingSettingsFromStorage_ACU = true;
    try {
        loadSettingsFromStorage_ACU(loadStageRef);
    } catch (error) {
        settingsStorageReadyForSave_ACU = false;
        setSettingsStorageReadyForSave_ACU(false);
        settingsReadFailure_ACU = error instanceof ConfigStorageReadError_ACU
            ? error
            : new ConfigStorageReadError_ACU('settings', 'read_failed', {
                stage: loadStageRef.current,
                causeName: extractSafeErrorName_ACU(error),
            });
        resetServerWriteVerificationState_ACU();
        cancelPendingLocalConfigCacheUnavailableNotice_ACU();
        logError_ACU(`[设置加载] 已停止加载与自动写回。${settingsReadFailure_ACU.message}`);
        throw settingsReadFailure_ACU;
    } finally {
        isLoadingSettingsFromStorage_ACU = false;
    }
}

function loadSettingsFromStorage_ACU(loadStageRef: { current: string } = { current: 'settings_load' }): void {
      // 确保酒馆设置桥接已就绪（best-effort，不阻塞）
      loadStageRef.current = 'idb_cache_check';
      void initTavernSettingsBridge_ACU();
      const localIdbFailed = isConfigIdbCacheLoadFailed_ACU();
      if (!configIdbCacheLoaded_ACU && !localIdbFailed && isIndexedDbAvailable_ACU()) {
          scheduleSettingsReloadAfterIdbReady_ACU('load_before_config_cache_ready');
          return;
      }
      _set_pendingSettingsReloadFromIdb_ACU(false);

      // 桥接未结束前读不到酒馆设置，不能当作“没有配置”而回落到本地副本或默认值。
      loadStageRef.current = 'bridge_check';
      const backendProbe = getConfigStorage_ACU();
      if (!backendProbe?._isTavern && !isTavernBridgeInitSettled_ACU()) {
          scheduleSettingsReloadAfterBridgeReady_ACU('load_before_tavern_bridge_ready');
          return;
      }
      const loadBackend: 'tavern' | 'local' = backendProbe?._isTavern ? 'tavern' : 'local';
      const isLocalCacheDegraded = loadBackend === 'tavern' && localIdbFailed;
      if (loadBackend === 'tavern') {
          markConfigLoadBackend_ACU('tavern');
      } else {
          markConfigLoadBackend_ACU('local');
          // 酒馆设置稍后可用时，丢弃本地副本并从酒馆设置重新加载。
          setConfigBackendStaleHandler_ACU(reloadSettingsFromTavernBackend_ACU);
          if (!localConfigBackendWarned_ACU) {
              localConfigBackendWarned_ACU = true;
              logWarn_ACU('[设置加载] 未连接酒馆设置，本次使用本浏览器的本地副本（IndexedDB）；该副本在其他浏览器或无痕窗口中不可见。');
          }
      }

      // ── 阶段 1：纯读取与结构校验（本阶段禁止任何持久化写回） ──
      // 1) 读取全局元信息
      loadStageRef.current = 'global_meta';
      loadGlobalMeta_ACU();
      const globalMetaMissingOnLoad = wasGlobalMetaMissingOnLoad_ACU();

      const store = getConfigStorage_ACU();
      const activeCode = '';
      // 先验证默认配置档的设置与模板，不能在确认读取可靠前迁移或写回任何键。
      loadStageRef.current = 'profile_settings';
      readProfileSettingsFromStorage_ACU(activeCode);
      loadStageRef.current = 'profile_template';
      probeProfileTemplateStatus_ACU(activeCode, { allowLocalCacheFallback: isLocalCacheDegraded });

      // 旧版单份配置键：当酒馆全局记录与当前配置档设置均完好但本地副本不可用时，
      // 只跳过读不到的旧版键（绝不放宽内容损坏拦截，不删除旧键，也不误标已迁移）。
      let legacySettingsObj: Record<string, any> | null = null;
      let legacySettingsUnreadable = false;
      loadStageRef.current = 'legacy_settings';
      try {
          migrateKeyToTavernStorageIfNeeded_ACU(STORAGE_KEY_ALL_SETTINGS_ACU);
          legacySettingsObj = readConfigObject_ACU(store, STORAGE_KEY_ALL_SETTINGS_ACU, 'legacy_settings');
      } catch (error) {
          if (isLocalCacheDegraded && error instanceof ConfigStorageReadError_ACU && error.reason === 'read_failed') {
              legacySettingsObj = null;
              legacySettingsUnreadable = true;
          } else {
              throw error;
          }
      }

      let legacyTemplateRaw: unknown = null;
      let legacyTemplateUnreadable = false;
      loadStageRef.current = 'legacy_template';
      try {
          migrateKeyToTavernStorageIfNeeded_ACU(STORAGE_KEY_CUSTOM_TEMPLATE_ACU);
          legacyTemplateRaw = store?.getItem?.(STORAGE_KEY_CUSTOM_TEMPLATE_ACU) ?? null;
      } catch (error) {
          if (isLocalCacheDegraded && error instanceof ConfigStorageReadError_ACU && error.reason === 'read_failed') {
              legacyTemplateRaw = null;
              legacyTemplateUnreadable = true;
          } else if (error instanceof ConfigStorageReadError_ACU) {
              throw error;
          } else {
              throw new ConfigStorageReadError_ACU(STORAGE_KEY_CUSTOM_TEMPLATE_ACU, 'read_failed', {
                  stage: 'legacy_template',
                  causeName: extractSafeErrorName_ACU(error),
              });
          }
      }

      // ── 阶段 2：一次性迁移（仅处理不带旧标识的旧版单份数据；带旧标识或旧设置读不到时整份跳过） ──
      loadStageRef.current = 'legacy_migration';
      const legacyHasIsolationCode = !!(
          typeof legacySettingsObj?.dataIsolationCode === 'string'
          && legacySettingsObj.dataIsolationCode.trim()
      );
      const hasLegacyTemplateContent = typeof legacyTemplateRaw === 'string'
          ? legacyTemplateRaw.trim().length > 0
          : Boolean(legacyTemplateRaw && String(legacyTemplateRaw).trim().length > 0);
      let didLegacyMigration = false;
      const onlyLocal = (key: string) => loadBackend === 'tavern' && typeof store?.getTavernItem === 'function'
          && configIdbRebuilt_ACU && store.getTavernItem(key) == null;
      if (
          !globalMeta_ACU.migratedLegacySingleStore
          && !legacySettingsUnreadable
          && !(legacySettingsObj && onlyLocal(STORAGE_KEY_ALL_SETTINGS_ACU))
          && !(hasLegacyTemplateContent && onlyLocal(STORAGE_KEY_CUSTOM_TEMPLATE_ACU))
          && !legacyHasIsolationCode
          && (legacySettingsObj || hasLegacyTemplateContent)
      ) {
          const targetCode = '';
          const hasProfileSettings = !!readProfileSettingsFromStorage_ACU(targetCode);
          const targetTemplateStatus = probeProfileTemplateStatus_ACU(targetCode, { allowLocalCacheFallback: isLocalCacheDegraded });
          const canWriteLegacyTemplate = targetTemplateStatus === 'missing';
          try {
              if (!hasProfileSettings && legacySettingsObj) {
                  const toSave = sanitizeSettingsForProfileSave_ACU(legacySettingsObj);
                  toSave.dataIsolationCode = '';
                  writeProfileSettingsToStorage_ACU(targetCode, toSave);
              }
              if (canWriteLegacyTemplate && hasLegacyTemplateContent) {
                  writeProfileTemplateToStorage_ACU(targetCode, String(legacyTemplateRaw));
              }
              globalMeta_ACU.activeIsolationCode = '';
              if (!legacyTemplateUnreadable) {
                  globalMeta_ACU.migratedLegacySingleStore = true;
                  saveGlobalMeta_ACU({ bypassWriteGate: true });
                  didLegacyMigration = true;
                  try { store?.removeItem?.(STORAGE_KEY_ALL_SETTINGS_ACU); } catch (e) {}
                  try { store?.removeItem?.(STORAGE_KEY_CUSTOM_TEMPLATE_ACU); } catch (e) {}
                  logDebug_ACU('[Profile] Migrated legacy single-store -> profile: (default)');
              } else {
                  saveGlobalMeta_ACU({ bypassWriteGate: true });
                  logWarn_ACU('[Profile] 本地配置副本不可用，存在未读取的旧版键，保留旧键且暂不标记 migratedLegacySingleStore。');
              }
          } catch (e) {
              logWarn_ACU('[Profile] Legacy migration failed (will keep legacy keys):', e);
          }
      }

      // ── 阶段 3：固定使用默认配置档（仅当全局元信息与默认配置档设置均真实存在时，才允许加载期写存储） ──
      loadStageRef.current = 'profile_recovery';
      globalMeta_ACU.activeIsolationCode = '';
      const savedSettingsAtStage3 = readProfileSettingsFromStorage_ACU(activeCode);
      const hasPersistedGlobalMeta = (!globalMetaMissingOnLoad || didLegacyMigration) && !onlyLocal(STORAGE_KEY_GLOBAL_META_ACU);
      const hasPersistedProfileSettings = savedSettingsAtStage3 !== null && !onlyLocal(getProfileSettingsKey_ACU(activeCode));
      const canPersistGlobalMetaDuringLoad = hasPersistedGlobalMeta && hasPersistedProfileSettings;
      const canPersistProfileSettingsDuringLoad = canPersistGlobalMetaDuringLoad;
      // getItem 可能回落到本地副本。在其他迁移写回前确认来源，只在阶段 6 合并升级。
      let fillModeUpgrade = canPersistGlobalMetaDuringLoad && loadBackend === 'tavern'
          ? buildHybridResultCountUpgrade_ACU() : null;
      if (fillModeUpgrade && typeof store?.getTavernItem === 'function'
          && (store.getTavernItem(STORAGE_KEY_GLOBAL_META_ACU) == null
              || store.getTavernItem(getProfileSettingsKey_ACU(activeCode)) == null)) {
          fillModeUpgrade = null;
      }
      let shouldPersistGlobalMetaAfterLoad_ACU = fillModeUpgrade !== null;

      // ── 阶段 4：加载模板（缺失时仅内存默认不写回；损坏/本地副本不可读时隔离暂用默认不覆盖；其余存储读取失败直接抛错） ──
      loadStageRef.current = 'template_load';
      const templateLoadResult = loadTemplateFromStorage_ACU(activeCode, {
          allowPersistMigration: canPersistGlobalMetaDuringLoad,
          allowLocalCacheFallback: isLocalCacheDegraded,
      });
      const profileTemplateMissing = templateLoadResult.loaded === 'default';

      // ── 阶段 5：加载设置（缺失时仅内存补齐默认与版本标记，绝不写回存储） ──
      loadStageRef.current = 'settings_apply';
      const defaultSettings = buildDefaultSettings_ACU();
      let shouldPersistSettingsAfterLoad_ACU = false;

      try {
          const savedSettings = savedSettingsAtStage3;
          if (savedSettings) {

              // [迁移逻辑] 检查旧的顶层 worldbookConfig
              if (savedSettings.worldbookConfig) {
                  logDebug_ACU('Migrating legacy worldbookConfig to character-specific settings.');
                  // 如果存在，并且没有 characterSettings，则创建一个
                  if (!savedSettings.characterSettings) {
                      savedSettings.characterSettings = {};
                  }
                  // 将旧配置迁移到当前角色卡键下，以便初次加载时使用
                  // 这里我们假设它应该成为所有未配置角色的基础，但为了简单起见，我们只处理当前角色
                  const charId = getCurrentCharacterScopeKey_ACU();
                  if (!savedSettings.characterSettings[charId]) {
                       savedSettings.characterSettings[charId] = { worldbookConfig: savedSettings.worldbookConfig };
                  }
                  // 删除顶层配置
                  delete savedSettings.worldbookConfig;
              }
              
              // Deep merge saved settings into defaults to ensure new properties are added
              _set_settings_ACU(deepMerge_ACU(defaultSettings, savedSettings));
              // 必须检查原始配置，不能让默认值补齐掩盖损坏的模块设置。
              if (Object.prototype.hasOwnProperty.call(savedSettings, 'independentModules')) {
                  settings_ACU.independentModules = savedSettings.independentModules;
              } else {
                  settings_ACU.independentModules = { enabled: {
                      // 卡级接管在加载设置后才异步读取。
                      agent: true,
                      continuation: savedSettings.continuationPageEnabled !== false,
                      worldSimulation: savedSettings.worldSimulationPageEnabled === true,
                      contentReplace: savedSettings.contentOptimizationSettings?.enabled === true,
                      developer: readDevOption('developerOptionsEnabled'),
                      externalImport: savedSettings.externalImportPageEnabled !== false,
                      sqlConsole: true,
                      deskPet: savedSettings.desktopPetEnabled !== false,
                  } };
                  shouldPersistSettingsAfterLoad_ACU = true;
              }
              delete settings_ACU.strictJsonTableFillEnabled;
              delete settings_ACU.strictJsonCharCardPrompt;
              delete settings_ACU.strictJsonSqlCharCardPrompt;
              delete settings_ACU.strictJsonTableFillForceDisableVersion;

              // [剧情推进] 迁移/兜底：确保 plotWorldbookConfig 存在且结构完整
              if (!settings_ACU.plotSettings) settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
              if (!settings_ACU.plotSettings.plotWorldbookConfig) {
                  // 兼容旧字段迁移：worldbookSource/selectedWorldbooks -> plotWorldbookConfig
                  const legacySource = settings_ACU.plotSettings.worldbookSource || 'character';
                  const legacyBooks = Array.isArray(settings_ACU.plotSettings.selectedWorldbooks) ? settings_ACU.plotSettings.selectedWorldbooks : [];
                  settings_ACU.plotSettings.plotWorldbookConfig = buildDefaultPlotWorldbookConfig_ACU();
                  settings_ACU.plotSettings.plotWorldbookConfig.source = (legacySource === 'manual') ? 'manual' : 'character';
                  settings_ACU.plotSettings.plotWorldbookConfig.manualSelection = legacyBooks;
              }
              // 旧版正文替换借用剧情的手选书。仅在首次读取旧配置时复制选择，后续独立编辑。
              const optimization = settings_ACU.contentOptimizationSettings;
              const plotBooks = settings_ACU.plotSettings.plotWorldbookConfig;
              if (optimization && typeof optimization === 'object' && optimization.worldbookConfig === undefined) {
                  optimization.worldbookConfig = plotBooks?.source === 'manual' && Array.isArray(plotBooks.manualSelection)
                      ? { source: 'manual', manualSelection: [...plotBooks.manualSelection] }
                      : { source: 'character', manualSelection: [] };
              }
              if (applyGlobalPlotEnabledSetting_ACU({ mutateGlobalMeta: canPersistGlobalMetaDuringLoad }).globalMetaMutated) {
                  shouldPersistGlobalMetaAfterLoad_ACU = true;
              }
              if (!settings_ACU.plotPresetBindings || typeof settings_ACU.plotPresetBindings !== 'object' || Array.isArray(settings_ACU.plotPresetBindings)) {
                  settings_ACU.plotPresetBindings = {};
              }
              if (!settings_ACU.plotTaskApiPresetOverridesById || typeof settings_ACU.plotTaskApiPresetOverridesById !== 'object' || Array.isArray(settings_ACU.plotTaskApiPresetOverridesById)) {
                  settings_ACU.plotTaskApiPresetOverridesById = {};
              }
              if (!settings_ACU.worldbookAutoSelectByCharacter || typeof settings_ACU.worldbookAutoSelectByCharacter !== 'object' || Array.isArray(settings_ACU.worldbookAutoSelectByCharacter)) {
                  settings_ACU.worldbookAutoSelectByCharacter = {} as CharacterWorldbookAutoSelectStore_ACU;
              }
              settings_ACU.currentTemplatePresetName = normalizeTemplatePresetSelectionValue_ACU(settings_ACU.currentTemplatePresetName || '');
              if (typeof settings_ACU.plotSettings.lastUsedPresetName !== 'string') {
                  settings_ACU.plotSettings.lastUsedPresetName = '';
              }

              // 固定默认配置档：忽略历史配置中残留的隔离字段
              settings_ACU.dataIsolationCode = '';
              settings_ACU.dataIsolationEnabled = false;

              // 0TK 全局偏好；向量管线由当前对话的填表模式决定，不再读取旧交火全局开关。
              if (typeof globalMeta_ACU.zeroTkOccupyModeGlobal === 'boolean') {
                  settings_ACU.zeroTkOccupyModeDefault = (globalMeta_ACU.zeroTkOccupyModeGlobal === true);
              } else if (canPersistGlobalMetaDuringLoad) {
                  globalMeta_ACU.zeroTkOccupyModeGlobal = (settings_ACU.zeroTkOccupyModeDefault === true);
                  shouldPersistGlobalMetaAfterLoad_ACU = true;
              }

              // 确保当前角色有配置
              getCurrentCharSettings_ACU();
              if (!settings_ACU.characterSettings || typeof settings_ACU.characterSettings !== 'object') {
                  settings_ACU.characterSettings = {};
              }
              const defaultWorldbookConfig = JSON.parse(JSON.stringify(defaultWorldbookConfig_ACU));
              Object.keys(settings_ACU.characterSettings).forEach((charId) => {
                  const charSettings = settings_ACU.characterSettings[charId];
                  if (!charSettings || typeof charSettings !== 'object') return;
                  const worldbookConfig = charSettings.worldbookConfig;
                  if (!worldbookConfig || typeof worldbookConfig !== 'object' || Array.isArray(worldbookConfig)) {
                      charSettings.worldbookConfig = JSON.parse(JSON.stringify(defaultWorldbookConfig));
                      return;
                  }
                  charSettings.worldbookConfig = deepMerge_ACU(
                      JSON.parse(JSON.stringify(defaultWorldbookConfig)),
                      worldbookConfig,
                  );
              });
              
          } else {
              // 未读取到已保存配置：仅在内存中使用默认值，绝不在此处写回 globalMeta 或 profile 设置。
              _set_settings_ACU(defaultSettings);
              // [剧情推进] 默认兜底
              if (!settings_ACU.plotSettings.plotWorldbookConfig) {
                  settings_ACU.plotSettings.plotWorldbookConfig = buildDefaultPlotWorldbookConfig_ACU();
              }
              applyGlobalPlotEnabledSetting_ACU({ mutateGlobalMeta: false });
              // 固定默认配置档
              settings_ACU.dataIsolationCode = '';
              settings_ACU.dataIsolationEnabled = false;
              if (typeof globalMeta_ACU.zeroTkOccupyModeGlobal === 'boolean') {
                  settings_ACU.zeroTkOccupyModeDefault = (globalMeta_ACU.zeroTkOccupyModeGlobal === true);
              }
          }
      } catch (error) {
          // 读取失败不是首次使用；外层关闭保存门禁并向调用方保留错误。
          throw error;
      }

      // [剧情推进] 世界书选择以角色卡为单位：把当前角色卡的记录投影到运行时字段。
      // 必须在本函数内任何 saveSettings_ACU 调用之前完成，否则会把上一张卡的选择回写进当前卡槽位。
      applyPlotWorldbookSelectionForCurrentCharacter_ACU();

      if (ensureAgentWorldbookControlDefaults_ACU() && canPersistProfileSettingsDuringLoad) {
          shouldPersistSettingsAfterLoad_ACU = true;
      }
      if (ensureAgentPromptTemplateDefaults_ACU() && canPersistProfileSettingsDuringLoad) {
          shouldPersistSettingsAfterLoad_ACU = true;
      }
      // [兼容] 旧标签排除字段自动迁移为新规则组结构
      ensureTagRulesCompat_ACU(settings_ACU);
      if (ensureBuiltinPlotPresets_ACU()) {
          if (canPersistProfileSettingsDuringLoad) {
              shouldPersistSettingsAfterLoad_ACU = true;
          }
          logDebug_ACU('[剧情推进预设] 已补齐内置预设：时间召回');
      }

      // 清理上一轮可能残留的默认态首写核对基线，确保本轮既有配置迁移可正常落盘，
      // 并在本轮加载末尾重新登记最新基线。
      resetServerWriteVerificationState_ACU();
      settingsStorageReadyForSave_ACU = true;
      settingsReadFailure_ACU = null;
      if (!pendingSettingsReloadFromIdb_ACU && !settingsReloadAfterBridgeScheduled_ACU) {
          setSettingsDeferredLoadPending_ACU(false);
      }

      // [交火模式配置] 权威配置存放在 globalMeta.vectorMemoryConfigGlobal（跨 profile 全局）。
      // settings_ACU.vectorMemoryConfig 只保留为运行时投影，兼容旧调用方。
      const hadPersistedVectorConfig = !!(
          globalMeta_ACU.vectorMemoryConfigGlobal
          && typeof globalMeta_ACU.vectorMemoryConfigGlobal === 'object'
          && !Array.isArray(globalMeta_ACU.vectorMemoryConfigGlobal)
      );
      let migratedVectorFromUserSettings = false;
      if (!hadPersistedVectorConfig) {
          let bestSource: any = null;
          if (hasPersistedProfileSettings) {
              if (settings_ACU.vectorMemoryConfig && typeof settings_ACU.vectorMemoryConfig === 'object' && !Array.isArray(settings_ACU.vectorMemoryConfig)) {
                  bestSource = settings_ACU.vectorMemoryConfig;
              }
              const charSettings = settings_ACU.characterSettings;
              if (!bestSource && charSettings && typeof charSettings === 'object') {
                  for (const charId of Object.keys(charSettings)) {
                      const vm = charSettings[charId]?.worldbookConfig?.vectorMemory;
                      if (vm && typeof vm === 'object' && !Array.isArray(vm)) {
                          // 优先选择 enabled=true 的配置
                          if (vm.enabled === true) {
                              bestSource = vm;
                              break;
                          }
                          // 其次选择第一个非空配置
                          if (!bestSource) {
                              bestSource = vm;
                          }
                      }
                  }
              }
          }
          globalMeta_ACU.vectorMemoryConfigGlobal = bestSource
              ? JSON.parse(JSON.stringify(bestSource))
              : JSON.parse(JSON.stringify(defaultVectorMemoryConfig_ACU));
          if (bestSource) {
              migratedVectorFromUserSettings = true;
              if (canPersistGlobalMetaDuringLoad) {
                  shouldPersistGlobalMetaAfterLoad_ACU = true;
              }
          }
          logDebug_ACU(bestSource
              ? '[交火模式配置] 已从旧 profile/角色配置迁移到全局 globalMeta.vectorMemoryConfigGlobal'
              : '[交火模式配置] 已在内存中初始化默认 globalMeta.vectorMemoryConfigGlobal（加载期不自动写回）');
      }
      settings_ACU.vectorMemoryConfig = globalMeta_ACU.vectorMemoryConfigGlobal;
      const canPersistVectorConfigDuringLoad = canPersistGlobalMetaDuringLoad
          && (hadPersistedVectorConfig || migratedVectorFromUserSettings);

      // [交火模式] 一次性补齐默认归档/召回/关键词提示词参数。
      // 只能补缺失字段，绝不能在版本刷新时覆盖用户已经填写的模型、API、召回参数或提示词。
      // 注意：vectorMemoryConfigGlobal 属于 globalMeta，迁移只标记 globalMeta 落盘，绝不顺带写回缺失的 profile 设置。
      if (globalMeta_ACU.vectorMemoryConfigGlobal && typeof globalMeta_ACU.vectorMemoryConfigGlobal === 'object' && !Array.isArray(globalMeta_ACU.vectorMemoryConfigGlobal)) {
          const vectorConfig = globalMeta_ACU.vectorMemoryConfigGlobal as any;
          const cloneDefaultValue_ACU = (value: any) => JSON.parse(JSON.stringify(value));
          const markVectorGlobalMetaDirty_ACU = () => {
              if (canPersistVectorConfigDuringLoad) {
                  shouldPersistGlobalMetaAfterLoad_ACU = true;
              }
          };
          const fillMissing_ACU = (key: string, value: any) => {
              if (typeof vectorConfig[key] === 'undefined' || vectorConfig[key] === null || vectorConfig[key] === '') {
                  vectorConfig[key] = cloneDefaultValue_ACU(value);
                  markVectorGlobalMetaDirty_ACU();
              }
          };
          // Rollout 闸门迁移：默认值已切换到 true。
          // 1) 缺字段的用户由 fillMissing 补为 true。
          // 2) 独立的 SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION marker 用于一次性强制反转
          //    此前显式保存过 false 的用户；marker 写入后用户手动再关会被永久保留。
          fillMissing_ACU('summaryIndexV2WriteEnabled', (defaultVectorMemoryConfig_ACU as any).summaryIndexV2WriteEnabled === true);
          if (vectorConfig.summaryIndexV2WriteForceEnableVersion !== SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU) {
              if (vectorConfig.summaryIndexV2WriteEnabled !== true) {
                  vectorConfig.summaryIndexV2WriteEnabled = true;
                  markVectorGlobalMetaDirty_ACU();
                  logDebug_ACU(`[交火模式配置] 一次性强制开启 V2 writer: ${SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU}`);
              }
              vectorConfig.summaryIndexV2WriteForceEnableVersion = SUMMARY_INDEX_V2_WRITER_FORCE_ENABLE_VERSION_ACU;
              markVectorGlobalMetaDirty_ACU();
          }
          fillMissing_ACU('summaryIndexV2WriteScopeAllowlist', (defaultVectorMemoryConfig_ACU as any).summaryIndexV2WriteScopeAllowlist || []);
          // P4 内容寻址 pack 写入：默认关闭。**不加**强制开启 marker（V2 writer 曾用一次性强制反转，
          // 但 pack 写入属于灰度能力，只允许显式开启，绝不自动打开）。
          fillMissing_ACU('summaryIndexContentPackWriteEnabled', (defaultVectorMemoryConfig_ACU as any).summaryIndexContentPackWriteEnabled === true);
          fillMissing_ACU('summaryIndexContentPackWriteScopeAllowlist', (defaultVectorMemoryConfig_ACU as any).summaryIndexContentPackWriteScopeAllowlist || []);
          if (vectorConfig.defaultsRefreshVersion !== VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU) {
              const fillMissingPromptGroup_ACU = (key: string, value: any[]) => {
                  if (!Array.isArray(vectorConfig[key]) || vectorConfig[key].length === 0) {
                      vectorConfig[key] = cloneDefaultValue_ACU(value || []);
                      markVectorGlobalMetaDirty_ACU();
                  }
              };
              const fillMissingOrLegacyDefault_ACU = (key: string, value: any, legacyValues: any[]) => {
                  const currentValue = vectorConfig[key];
                  const isMissing = typeof currentValue === 'undefined' || currentValue === null || currentValue === '';
                  const isLegacyDefault = legacyValues.some((legacyValue) => currentValue === legacyValue);
                  if (isMissing || isLegacyDefault) {
                      vectorConfig[key] = cloneDefaultValue_ACU(value);
                      markVectorGlobalMetaDirty_ACU();
                  }
              };

              fillMissing_ACU('archiveTriggerCount', defaultVectorMemoryConfig_ACU.archiveTriggerCount);
              fillMissing_ACU('archiveBatchSize', defaultVectorMemoryConfig_ACU.archiveBatchSize);
              fillMissing_ACU('archiveMaxConcurrency', defaultVectorMemoryConfig_ACU.archiveMaxConcurrency);
              // 每请求行数、字符预算和在飞请求数共同限定 embedding 成本。
              fillMissing_ACU('summaryIndexArchiveMaxConcurrency', (defaultVectorMemoryConfig_ACU as any).summaryIndexArchiveMaxConcurrency || 30);
              fillMissing_ACU('summaryIndexArchiveMaxInputChars', (defaultVectorMemoryConfig_ACU as any).summaryIndexArchiveMaxInputChars || 24000);
              fillMissing_ACU('summaryIndexArchiveEmbeddingConcurrency', (defaultVectorMemoryConfig_ACU as any).summaryIndexArchiveEmbeddingConcurrency || 3);
              // [spv3.5.21] 一次性覆盖：topK / recallCandidateLimit / summaryIndexKeywordMinRows 强制更新到新默认值
              const forceOverride_ACU = (key: string, newValue: any, legacyValues: any[]) => {
                  const current = vectorConfig[key];
                  const isLegacy = legacyValues.some((v) => current === v);
                  if (isLegacy) {
                      vectorConfig[key] = cloneDefaultValue_ACU(newValue);
                      markVectorGlobalMetaDirty_ACU();
                  }
              };
              fillMissingOrLegacyDefault_ACU('topK', defaultVectorMemoryConfig_ACU.topK, [10, 100]);
              forceOverride_ACU('topK', defaultVectorMemoryConfig_ACU.topK, [100]);
              fillMissingOrLegacyDefault_ACU('minScore', defaultVectorMemoryConfig_ACU.minScore, [0.4, 0.6]);
              fillMissingOrLegacyDefault_ACU('recallCandidateLimit', defaultVectorMemoryConfig_ACU.recallCandidateLimit, [100]);
              forceOverride_ACU('recallCandidateLimit', defaultVectorMemoryConfig_ACU.recallCandidateLimit, [100, 500]);
              fillMissingOrLegacyDefault_ACU('summaryIndexKeywordMinRows', (defaultVectorMemoryConfig_ACU as any).summaryIndexKeywordMinRows, [100]);
              forceOverride_ACU('summaryIndexKeywordMinRows', (defaultVectorMemoryConfig_ACU as any).summaryIndexKeywordMinRows, [100]);
              fillMissing_ACU('recentFixedInjectCount', (defaultVectorMemoryConfig_ACU as any).recentFixedInjectCount || 50);
              fillMissing_ACU('summaryIndexRollingDeltaEnabled', (defaultVectorMemoryConfig_ACU as any).summaryIndexRollingDeltaEnabled === true);
              fillMissing_ACU('summaryIndexRollingDeltaFoldThreshold', (defaultVectorMemoryConfig_ACU as any).summaryIndexRollingDeltaFoldThreshold || 15);
              fillMissing_ACU('hybridRetrievalEnabled', (defaultVectorMemoryConfig_ACU as any).hybridRetrievalEnabled !== false);
              fillMissing_ACU('bm25CandidateLimit', (defaultVectorMemoryConfig_ACU as any).bm25CandidateLimit || defaultVectorMemoryConfig_ACU.recallCandidateLimit || 1000);
              fillMissing_ACU('rrfK', (defaultVectorMemoryConfig_ACU as any).rrfK || 60);
              fillMissingPromptGroup_ACU('summaryPromptGroup', defaultVectorMemoryConfig_ACU.summaryPromptGroup || []);
              // [spv3.6.3] 关键词提示词：版本变更时无条件覆盖为最新默认值
              // 不做签名匹配——签名匹配在用户微调过提示词后必然失效，导致覆盖永远不触发
              vectorConfig.keywordPromptGroup = cloneDefaultValue_ACU(defaultVectorMemoryConfig_ACU.keywordPromptGroup || []);
              markVectorGlobalMetaDirty_ACU();
              logDebug_ACU('[交火模式配置] 已一次性覆盖关键词生成提示词为最新默认版本');
              fillMissing_ACU('keywordGenerationMaxAttempts', (defaultVectorMemoryConfig_ACU as any).keywordGenerationMaxAttempts || 3);
              vectorConfig.defaultsRefreshVersion = VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU;
              markVectorGlobalMetaDirty_ACU();
              logDebug_ACU(`[交火模式配置] 已补齐缺失默认参数并记录版本: ${VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU}`);
          }
          // [spv9.2] 源文本升级：embedding/BM25 改用"概览 + 纪要正文"。独立 marker，
          // 不复用 defaultsRefreshVersion——那条分支会无条件覆盖关键词提示词，不能因 minScore 迁移误触发。
          fillMissing_ACU('keywordGenerationEnabled', (defaultVectorMemoryConfig_ACU as any).keywordGenerationEnabled !== false);
          fillMissing_ACU('rerankBatchSize', (defaultVectorMemoryConfig_ACU as any).rerankBatchSize || 300);
          fillMissing_ACU('summaryIndexChunkChronicleBySentence', (defaultVectorMemoryConfig_ACU as any).summaryIndexChunkChronicleBySentence === true);
          if (vectorConfig.sourceTextUpgradeVersion !== VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU) {
              const currentMinScore = Number(vectorConfig.minScore);
              const isLegacyDefault = !Number.isFinite(currentMinScore)
                  || VECTOR_MEMORY_LEGACY_MIN_SCORE_DEFAULTS_ACU.some((legacy) => Math.abs(currentMinScore - legacy) < 1e-9);
              if (isLegacyDefault) {
                  vectorConfig.minScore = defaultVectorMemoryConfig_ACU.minScore;
                  logDebug_ACU(`[交火模式配置] 源文本升级：minScore 从旧默认值迁移为 ${defaultVectorMemoryConfig_ACU.minScore}`);
              }
              vectorConfig.sourceTextUpgradeVersion = VECTOR_MEMORY_SOURCE_TEXT_UPGRADE_VERSION_ACU;
              markVectorGlobalMetaDirty_ACU();
          }
          // [spv9.2] 召回参数一次性强制覆盖为新默认值：源文本升级后旧的阈值/TopK/候选上限/固定写入
          // 已不适配。只覆盖 VECTOR_MEMORY_RECALL_PARAM_KEYS_ACU 列出的召回参数；
          // API 地址、密钥、模型名、提示词、命名空间一律不动。marker 写入后用户再改会被永久保留。
          if (vectorConfig.recallParamsForceOverrideVersion !== VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU) {
              const changed: string[] = [];
              for (const key of VECTOR_MEMORY_RECALL_PARAM_KEYS_ACU) {
                  const nextValue = (defaultVectorMemoryConfig_ACU as any)[key];
                  if (typeof nextValue === 'undefined') continue;
                  if (vectorConfig[key] !== nextValue) {
                      vectorConfig[key] = cloneDefaultValue_ACU(nextValue);
                      changed.push(`${key}=${String(nextValue)}`);
                  }
              }
              vectorConfig.recallParamsForceOverrideVersion = VECTOR_MEMORY_RECALL_PARAMS_FORCE_OVERRIDE_VERSION_ACU;
              markVectorGlobalMetaDirty_ACU();
              logDebug_ACU(`[交火模式配置] 已一次性覆盖召回参数为 spv9.2 默认值${changed.length ? `：${changed.join(', ')}` : '（无变化）'}`);
          }
          if (vectorConfig.keywordPromptForceDefaultVersion !== USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU) {
              const previousGroup = vectorConfig.keywordPromptGroup;
              const previousVersion = vectorConfig.keywordPromptForceDefaultVersion;
              try {
                  vectorConfig.keywordPromptGroup = cloneDefaultValue_ACU(defaultVectorMemoryConfig_ACU.keywordPromptGroup);
                  vectorConfig.keywordPromptForceDefaultVersion = USER_PREFILL_VECTOR_FORCE_DEFAULT_VERSION_ACU;
                  if (canPersistVectorConfigDuringLoad && !saveGlobalMeta_ACU({ bypassWriteGate: true })) throw new Error('全局元数据保存失败');
              } catch (error) {
                  vectorConfig.keywordPromptGroup = previousGroup;
                  vectorConfig.keywordPromptForceDefaultVersion = previousVersion;
                  logWarn_ACU('[交火关键词提示词] 一次性覆盖未保存，下一次加载重试:', error);
              }
          }
          // [创作身份声明] 交火关键词与远记忆总结提示词：只替换仍是声明前默认原文的段，用户改写保留。
          if (vectorConfig.creativeIdentityPromptUpgradeVersion !== CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU) {
              const previousKeywordGroup = vectorConfig.keywordPromptGroup;
              const previousSummaryGroup = vectorConfig.summaryPromptGroup;
              const previousIdentityVersion = vectorConfig.creativeIdentityPromptUpgradeVersion;
              try {
                  applyCreativeIdentityVectorUpgrade_ACU(vectorConfig);
                  vectorConfig.creativeIdentityPromptUpgradeVersion = CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU;
                  if (canPersistVectorConfigDuringLoad && !saveGlobalMeta_ACU({ bypassWriteGate: true })) throw new Error('全局元数据保存失败');
              } catch (error) {
                  vectorConfig.keywordPromptGroup = previousKeywordGroup;
                  vectorConfig.summaryPromptGroup = previousSummaryGroup;
                  vectorConfig.creativeIdentityPromptUpgradeVersion = previousIdentityVersion;
                  logWarn_ACU('[创作身份声明] 交火提示词升级未保存，下一次加载重试:', error);
              }
          }
          if (vectorConfig.contentSafetyPromptForceDefaultVersion !== CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU) {
              const keys = ['keywordPromptGroup', 'summaryPromptGroup', 'contentSafetyPromptBackup', 'contentSafetyPromptForceDefaultVersion'] as const;
              const previous = keys.map(key => ({ key, had: Object.prototype.hasOwnProperty.call(vectorConfig, key), value: vectorConfig[key] }));
              try {
                  vectorConfig.contentSafetyPromptBackup ??= JSON.stringify({
                      keywordPromptGroup: vectorConfig.keywordPromptGroup,
                      summaryPromptGroup: vectorConfig.summaryPromptGroup,
                  });
                  vectorConfig.keywordPromptGroup = cloneDefaultValue_ACU(defaultVectorMemoryConfig_ACU.keywordPromptGroup);
                  vectorConfig.summaryPromptGroup = cloneDefaultValue_ACU(defaultVectorMemoryConfig_ACU.summaryPromptGroup);
                  vectorConfig.contentSafetyPromptForceDefaultVersion = CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU;
                  if (canPersistVectorConfigDuringLoad && !saveGlobalMeta_ACU({ bypassWriteGate: true })) throw new Error('全局元数据保存失败');
              } catch (error) {
                  for (const item of previous) {
                      if (item.had) vectorConfig[item.key] = item.value;
                      else delete vectorConfig[item.key];
                  }
                  logWarn_ACU('[内容声明] 交火默认提示词更新未保存，下一次加载重试:', error);
              }
          }
          // [T17] 交火关键词提示词无损平滑升级：仅当当前内容精确命中 1.4.7 历史默认快照时才刷新，用户自定义 100% 保留。
          if (vectorConfig.keywordPromptRefactorVersion !== VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU) {
              const previousGroup = vectorConfig.keywordPromptGroup;
              const previousVersion = vectorConfig.keywordPromptRefactorVersion;
              const hadVersion = Object.prototype.hasOwnProperty.call(vectorConfig, 'keywordPromptRefactorVersion');
              try {
                  if (matchesAnyPromptGroup_ACU(vectorConfig.keywordPromptGroup, LEGACY_VECTOR_KEYWORD_PROMPT_GROUPS_V147_ACU)) {
                      vectorConfig.keywordPromptGroup = cloneDefaultValue_ACU(defaultVectorMemoryConfig_ACU.keywordPromptGroup);
                      logDebug_ACU(`[交火关键词提示词] 已平滑升级未改动的旧默认提示词: ${VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU}`);
                  }
                  vectorConfig.keywordPromptRefactorVersion = VECTOR_MEMORY_KEYWORD_PROMPT_REFACTOR_VERSION_ACU;
                  if (canPersistVectorConfigDuringLoad && !saveGlobalMeta_ACU({ bypassWriteGate: true })) throw new Error('全局元数据保存失败');
              } catch (error) {
                  vectorConfig.keywordPromptGroup = previousGroup;
                  if (hadVersion) vectorConfig.keywordPromptRefactorVersion = previousVersion;
                  else delete vectorConfig.keywordPromptRefactorVersion;
                  logWarn_ACU('[交火关键词提示词] 平滑升级未保存，下一次加载重试:', error);
              }
          }
      }

      settings_ACU.vectorMemoryConfig = globalMeta_ACU.vectorMemoryConfigGlobal;

      settingsStorageReadyForSave_ACU = true;
      const loadSave = { requested: false };
      loadSaveDeferral_ACU = loadSave;
      try {
          forceApiPromptPostProcessingOnce_ACU();
          refreshDefaultTableTemplateOnce_ACU(activeCode, { allowPersistTemplate: canPersistGlobalMetaDuringLoad });
          forceDefaultTableFillPromptsOnce_ACU();
          upgradeTableFillToolPromptOnce_ACU();
          degradeTableFillToolPromptOnce_ACU();
          forceUserPrefillProfilePromptsOnce_ACU();
          forceDefaultTemplateAssistantPromptOnce_ACU();
          forceDisableStreamingOnce_ACU();
          upgradeCreativeIdentityPromptsOnce_ACU();
          const upgradedPlotSettings = upgradeTimeRecallPrefill_ACU(settings_ACU.plotSettings);
          if (upgradedPlotSettings) {
              settings_ACU.plotSettings = upgradedPlotSettings;
              if (canPersistProfileSettingsDuringLoad) {
                  shouldPersistSettingsAfterLoad_ACU = true;
              }
          }
          forceContentSafetyProfilePromptsOnce_ACU();
          restoreContentSafetyPlotPresetsOnce_ACU();
          backfillPresetContextToolTransportOnce_ACU();
          upgradeDefaultPromptsRefactorOnce_ACU();
      } finally {
          loadSaveDeferral_ACU = null;
      }

      if (!Number.isFinite(settings_ACU.maxConcurrentGroups) || settings_ACU.maxConcurrentGroups < 1) {
          settings_ACU.maxConcurrentGroups = 1;
      }

      // [API 绑定 reconcile] 存储重载后把当前聊天绑定重新投影到 apiMode/apiConfig/tavernProfile。
      // 覆盖三条路径：CHAT_CHANGED（resetScriptStateForNewChat）、profile 切换（switchIsolationProfile）、
      // IDB 延迟重载（scheduleSettingsReloadAfterIdbReady 内部重入 loadSettings）。
      // 修复 A→B→A 后运行时仍使用 profile 最后保存配置的缺陷（主计划 §4.1）。
      const bound = reconcileApiBindingForCurrentChat_ACU();
      if (bound.applied) {
          logDebug_ACU(`[API绑定] 已把当前聊天绑定投影到运行配置: ${bound.presetName}`);
      }

      // ── 阶段 6：按范围持久化既有数据迁移（绝不在缺失/恢复态写回默认值） ──
      if (canPersistProfileSettingsDuringLoad && (shouldPersistSettingsAfterLoad_ACU || loadSave.requested || bound.applied)) {
          const saved = saveSettingsWithGlobalMeta_ACU(fillModeUpgrade);
          if (saved.saved) logDebug_ACU(`[设置加载] 已统一保存加载期补齐与一次性升级，交火配置版本: ${VECTOR_MEMORY_DEFAULTS_REFRESH_VERSION_ACU}`);
          else logWarn_ACU('[设置加载] 加载期补齐与一次性升级未保存，下一次加载重试:', saved.error || saved.warning);
      } else if (canPersistGlobalMetaDuringLoad && shouldPersistGlobalMetaAfterLoad_ACU) {
          persistSettingsGlobalMeta_ACU(fillModeUpgrade);
      }

      // 登记本轮加载基线；若存在缺失回落默认值，首次写入酒馆设置前须先向服务器核对。
      recordSettingsLoadBaseline_ACU({
          store,
          backend: loadBackend,
          activeCode,
          globalMetaMissing: !hasPersistedGlobalMeta,
          profileSettingsMissing: !hasPersistedProfileSettings,
          profileTemplateMissing,
      });
      setSettingsStorageReadyForSave_ACU(true);

      const isLocalCacheUnavailableForNotice = loadBackend === 'tavern' && (localIdbFailed || !isIndexedDbAvailable_ACU());
      if (isLocalCacheUnavailableForNotice && templateLoadResult.loaded !== 'read_failed_fallback') {
          scheduleLocalConfigCacheUnavailableNotice_ACU('load');
      }

      logDebug_ACU('Settings loaded:', settings_ACU);
      // 静默模式与桌宠开关/位置随设置加载而变，通知气泡与桌宠重读。
      notifyNoticeSettingsChanged_ACU();
  }

  // loadSettingsAndRefreshUI_ACU 已搬到 presentation/components/settings-ui-helpers.ts


export   function loadTemplateFromStorage_ACU(
      _codeOverride: any = null,
      options: { allowPersistMigration?: boolean; allowLocalCacheFallback?: boolean } = {},
  ): { loaded: 'persisted' | 'default' | 'corrupt_fallback' | 'read_failed_fallback'; changed: boolean } {
      const code = '';

      // 严格只读读取与校验：
      // - 模板内容损坏（corrupt）记录读取失败状态并暂用内存默认模板，禁止写回覆盖原模板；
      // - 酒馆配置完整但本地副本不可用导致模板读不到（allowLocalCacheFallback=true）时，
      //   标记为 read_failed 并暂用内存默认模板，重试成功前禁止一切全局模板写入；
      // - 其余存储层读取失败保留结构化错误向上抛出。
      let readResult: ReturnType<typeof readAndValidateProfileTemplate_ACU>;
      try {
          readResult = readAndValidateProfileTemplate_ACU(code);
      } catch (error) {
          if (error instanceof ConfigStorageReadError_ACU && error.reason === 'corrupt') {
              markProfileTemplateReadFailed_ACU(code, 'corrupt');
              logError_ACU(`[Profile] 模板内容损坏（code=${code || '(default)'}），已暂用默认模板且保留原模板不写回：${error.message}`);
              notify_ACU('warning', TEMPLATE_CORRUPT_NOTICE_TEXT_ACU, { title: '表格模板' });
              _set_TABLE_TEMPLATE_ACU(buildInMemoryDefaultTemplate_ACU());
              return { loaded: 'corrupt_fallback', changed: false };
          }
          if (options.allowLocalCacheFallback && error instanceof ConfigStorageReadError_ACU && error.reason === 'read_failed') {
              markProfileTemplateReadFailed_ACU(code, 'read_failed');
              logWarn_ACU(`[Profile] 模板在本地副本不可用时读不到（code=${code || '(default)'}），已暂用默认模板并禁止写入全局模板：${error.message}`);
              notify_ACU('warning', TEMPLATE_READ_FAILED_NOTICE_TEXT_ACU, { title: '表格模板' });
              _set_TABLE_TEMPLATE_ACU(buildInMemoryDefaultTemplate_ACU());
              return { loaded: 'read_failed_fallback', changed: false };
          }
          throw error;
      }

      if (readResult.status === 'present') {
          clearProfileTemplateReadFailed_ACU(code);
          const normalizedTemplate = normalizeLoadedTemplateObject_ACU(readResult.parsed);
          _set_TABLE_TEMPLATE_ACU(normalizedTemplate);
          const changed = normalizedTemplate !== readResult.raw;
          if (changed && options.allowPersistMigration !== false) {
              writeProfileTemplateToStorage_ACU(code, normalizedTemplate);
          }
          logDebug_ACU(`[Profile] Template loaded for code: ${code || '(default)'}`);
          return { loaded: 'persisted', changed };
      }

      // 存储中无模板：仅在内存构建默认模板，加载期绝不写回默认值；本地副本失败时不得清除读失败标记。
      if (!isConfigIdbCacheLoadFailed_ACU()) {
          clearProfileTemplateReadFailed_ACU(code);
      }
      _set_TABLE_TEMPLATE_ACU(buildInMemoryDefaultTemplate_ACU());
      logDebug_ACU(`[Profile] No stored template found, using in-memory default without persisting for code: ${code || '(default)'}`);
      return { loaded: 'default', changed: false };
  }


const TEMPLATE_PROMPT_TEXT_FIELDS_ACU = ['note', 'initNode', 'insertNode', 'updateNode', 'deleteNode'] as const;

function parseTemplateObjectForDefaultMatch_ACU(templateStr: unknown): Record<string, any> | null {
      if (!templateStr) return null;
      try {
          const first = typeof templateStr === 'string' ? JSON.parse(templateStr) : templateStr;
          const obj = typeof first === 'string' ? JSON.parse(first) : first;
          return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
      } catch {
          return null;
      }
  }

function buildTemplatePromptFingerprintMap_ACU(
      sheets: Array<{ name?: unknown; headers?: unknown; content?: unknown; sourceData?: Record<string, unknown> }>,
  ): Map<string, string> {
      const map = new Map<string, string>();
      for (const sheet of sheets) {
          const headers = Array.isArray(sheet?.headers)
              ? sheet.headers
              : (Array.isArray((sheet?.content as any)?.[0]) ? (sheet.content as any)[0] : null);
          if (!sheet?.name || !headers) continue;
          const sd = sheet.sourceData && typeof sheet.sourceData === 'object' ? sheet.sourceData : {};
          const textFingerprint = JSON.stringify(
              TEMPLATE_PROMPT_TEXT_FIELDS_ACU.map((field) => normalizePromptLineEndings_ACU((sd as any)[field])),
          );
          map.set(`${String(sheet.name)}::${JSON.stringify(headers)}`, textFingerprint);
      }
      return map;
  }

function mapsEqual_ACU(left: Map<string, string>, right: Map<string, string>): boolean {
      if (left.size === 0 || left.size !== right.size) return false;
      for (const [key, value] of left.entries()) {
          if (right.get(key) !== value) return false;
      }
      return true;
  }

/**
 * 严格判定持久化模板是否为「从未修改过文案与结构的默认模板」：
 * 既要求表名与列头匹配，也要求每张表的 note/initNode/insertNode/updateNode/deleteNode
 * 精确匹配当前默认或 1.4.7 历史默认快照之一；用户改写任意一句即返回 false 并 100% 保留。
 */
function isUnmodifiedDefaultTableTemplate_ACU(existingTemplate: string): boolean {
      if (!isDefaultTableTemplateCandidate_ACU(existingTemplate)) return false;
      const existingObj = parseTemplateObjectForDefaultMatch_ACU(existingTemplate);
      if (!existingObj) return false;
      const existingSheets = Object.keys(existingObj)
          .filter((key) => key.startsWith('sheet_'))
          .map((key) => existingObj[key]);
      const existingMap = buildTemplatePromptFingerprintMap_ACU(existingSheets);
      if (existingMap.size === 0) return false;

      const referenceMaps: Map<string, string>[] = [];
      for (const candidateStr of [DEFAULT_TABLE_TEMPLATE_ACU, ORIGINAL_DEFAULT_TABLE_TEMPLATE_ACU]) {
          const parsed = parseTemplateObjectForDefaultMatch_ACU(candidateStr);
          if (!parsed) continue;
          const sheets = Object.keys(parsed)
              .filter((key) => key.startsWith('sheet_'))
              .map((key) => parsed[key]);
          const map = buildTemplatePromptFingerprintMap_ACU(sheets);
          if (map.size > 0) referenceMaps.push(map);
      }
      if (Array.isArray(LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU)) {
          for (const snapshotSheets of LEGACY_TABLE_TEMPLATE_SNAPSHOTS_V147_ACU as any[]) {
              if (!Array.isArray(snapshotSheets)) continue;
              const map = buildTemplatePromptFingerprintMap_ACU(snapshotSheets);
              if (map.size > 0) referenceMaps.push(map);
          }
      }
      return referenceMaps.some((refMap) => mapsEqual_ACU(existingMap, refMap));
  }

function refreshDefaultTableTemplateOnce_ACU(
      activeCode: string,
      options: { allowPersistTemplate?: boolean } = {},
  ) {
      try {
          if (!settings_ACU || typeof settings_ACU !== 'object') return;
          if (settings_ACU.tableTemplateDefaultsRefreshVersion === TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU) return;

          const currentPresetName = normalizeTemplatePresetSelectionValue_ACU(settings_ACU.currentTemplatePresetName || '');
          if (currentPresetName) {
              settings_ACU.tableTemplateDefaultsRefreshVersion = TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU;
              saveSettingsOrDefer_ACU();
              logDebug_ACU(`[模板默认值] 当前全局模板使用命名预设，跳过默认模板刷新并记录版本: ${TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU}`);
              return;
          }

          const code = '';
          if (isProfileTemplateReadFailed_ACU(code)) {
              logWarn_ACU(`[模板默认值] 当前 profile (${code || '(default)'}) 模板读取失败，已跳过默认模板刷新并保留原模板。`);
              return;
          }
          const existingTemplate = readProfileTemplateFromStorage_ACU(code);
          const defaultSnapshot = getDefaultTemplateSnapshot_ACU();
          if (!defaultSnapshot?.templateStr) {
              logWarn_ACU('[模板默认值] 默认表格模板快照无效，跳过一次性刷新。');
              return;
          }

          if (!existingTemplate || !existingTemplate.trim()) {
              // 缺失模板只更新内存版本标记，绝不在加载期把默认模板写回存储。
              settings_ACU.tableTemplateDefaultsRefreshVersion = TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU;
              saveSettingsOrDefer_ACU();
              logDebug_ACU(`[模板默认值] 当前 profile 尚无持久化模板，跳过写回并记录版本: ${TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU}`);
              return;
          }

          if (!isUnmodifiedDefaultTableTemplate_ACU(existingTemplate)) {
              settings_ACU.tableTemplateDefaultsRefreshVersion = TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU;
              saveSettingsOrDefer_ACU();
              logDebug_ACU(`[模板默认值] 当前 profile 已有用户自定义模板，保留并记录版本: ${TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU}`);
              return;
          }

          if (options.allowPersistTemplate === false) {
              logDebug_ACU('[模板默认值] 当前加载期不允许写回存储，跳过默认模板刷新待下次加载执行。');
              return;
          }

          _set_TABLE_TEMPLATE_ACU(defaultSnapshot.templateStr);
          writeProfileTemplateToStorage_ACU(code, defaultSnapshot.templateStr);
          settings_ACU.tableTemplateDefaultsRefreshVersion = TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[模板默认值] 已平滑刷新未改动的默认表格模板: ${TABLE_TEMPLATE_DEFAULTS_REFRESH_VERSION_ACU}`);
      } catch (error) {
          logWarn_ACU('[模板默认值] 默认表格模板一次性刷新失败:', error);
      }
  }

/**
 * [spv8.9.2] 一次性强制恢复全部填表提示词为当前版本默认值。
 * marker 写入后不再执行，用户后续仍可正常自定义。
 */
function forceDefaultTableFillPromptsOnce_ACU() {
      try {
          if (!settings_ACU || typeof settings_ACU !== 'object') return;
          if (settings_ACU.tableFillPromptForceDefaultVersion === TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU) return;

          settings_ACU.charCardPrompt = cloneDefaultValue_ACU(
              settings_ACU.storageMode === 'sqlite' ? DEFAULT_CHAR_CARD_PROMPT_SQL_ACU : DEFAULT_CHAR_CARD_PROMPT_ACU,
          );
          settings_ACU.tableFillPromptForceDefaultVersion = TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[填表提示词] 已一次性强制恢复默认提示词并记录版本: ${TABLE_FILL_PROMPT_FORCE_DEFAULT_VERSION_ACU}`);
      } catch (error) {
          logWarn_ACU('[填表提示词] 一次性强制恢复默认提示词失败:', error);
      }
  }

/**
 * [spv9.4] 填表默认提示词工具化（table_edit / table_sql）的一次性升级。
 * 仅当 charCardPrompt 主段（mainSlot A / isMain）正文与任一历史原生或 SQL 默认逐字相同时，
 * 替换为对应的新默认主段；用户改写过的主段与其余段、段元数据原样保留。
 * 保存失败时回滚内存且不写 marker，下次加载重试。
 */
function upgradeTableFillToolPromptOnce_ACU() {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.tableFillToolPromptUpgradeVersion === TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU) return;
      const previousPrompt = settings_ACU.charCardPrompt;
      const previousVersion = settings_ACU.tableFillToolPromptUpgradeVersion;
      try {
          if (Array.isArray(previousPrompt)) {
              const findMain = (segments: any[]) => segments.find((segment: any) => segment
                  && (String(segment.mainSlot || '').toUpperCase() === 'A' || segment.isMain));
              const main = findMain(previousPrompt);
              const content = typeof main?.content === 'string' ? main.content : null;
              const history = TABLE_FILL_MAIN_PROMPT_HISTORY_ACU as { native: readonly string[]; sql: readonly string[] };
              const target = content !== null && history.native.includes(content)
                  ? DEFAULT_CHAR_CARD_PROMPT_ACU
                  : content !== null && history.sql.includes(content)
                      ? DEFAULT_CHAR_CARD_PROMPT_SQL_ACU
                      : null;
              const targetContent = target ? findMain(target as any[])?.content : null;
              if (typeof targetContent === 'string' && targetContent !== content) {
                  settings_ACU.charCardPrompt = previousPrompt.map((segment: any) => (
                      segment === main ? { ...segment, content: targetContent } : segment
                  ));
              }
          }
          settings_ACU.tableFillToolPromptUpgradeVersion = TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[填表提示词] 工具化默认提示词一次性升级完成: ${TABLE_FILL_TOOL_PROMPT_UPGRADE_VERSION_ACU}`);
      } catch (error) {
          settings_ACU.charCardPrompt = previousPrompt;
          settings_ACU.tableFillToolPromptUpgradeVersion = previousVersion;
          logWarn_ACU('[填表提示词] 工具化默认提示词升级未保存，下一次加载重试:', error);
      }
  }

/**
 * [spv9.7] 填表工具调用改为默认关闭后，把仍是「工具版默认主段」的填表提示词降级回正文 <tableEdit> 默认。
 * 只替换与当前工具版默认逐字相同的主段（原生/SQL 两套都查），用户改写过的主段与其余段原样保留。
 * 保存失败时回滚内存且不写 marker，下次加载重试。
 */
function degradeTableFillToolPromptOnce_ACU() {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.tableFillToolDefaultOffVersion === TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU) return;
      const previousPrompt = settings_ACU.charCardPrompt;
      const previousVersion = settings_ACU.tableFillToolDefaultOffVersion;
      try {
          if (Array.isArray(previousPrompt) && settings_ACU.tableFillNativeToolEnabled !== true) {
              // charCardPrompt 里可能是原生或 SQL 任一套默认；两套依次过一遍，各自只替换逐字命中的主段。
              settings_ACU.charCardPrompt = adaptTableFillPromptSegmentsToToolMode_ACU(
                  adaptTableFillPromptSegmentsToToolMode_ACU(previousPrompt, false, false),
                  true,
                  false,
              );
          }
          settings_ACU.tableFillToolDefaultOffVersion = TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[填表提示词] 工具调用默认关闭的提示词降级完成: ${TABLE_FILL_TOOL_DEFAULT_OFF_VERSION_ACU}`);
      } catch (error) {
          settings_ACU.charCardPrompt = previousPrompt;
          settings_ACU.tableFillToolDefaultOffVersion = previousVersion;
          logWarn_ACU('[填表提示词] 工具调用默认关闭的提示词降级未保存，下一次加载重试:', error);
      }
  }

/**
 * [spv9.6] 各默认提示词第一条身份句融入创作身份声明的一次性升级。
 * 覆盖填表、剧情推进（含内置时间召回预设与前置控制 Agent 全局模板）、正文优化与合并纪要；
 * 只替换与声明前默认段逐字相同的段，用户改写与段元数据原样保留。保存失败时回滚内存且不写 marker。
 */
function upgradeCreativeIdentityPromptsOnce_ACU() {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.creativeIdentityPromptUpgradeVersion === CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU) return;
      const keys = ['charCardPrompt', 'plotSettings', 'contentOptimizationSettings', 'mergeSummaryPrompt'] as const;
      const previous = keys.map(key => [key, (settings_ACU as any)[key]] as const);
      const previousVersion = settings_ACU.creativeIdentityPromptUpgradeVersion;
      try {
          applyCreativeIdentityProfileUpgrade_ACU(settings_ACU as any);
          settings_ACU.creativeIdentityPromptUpgradeVersion = CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[创作身份声明] 默认提示词一次性升级完成: ${CREATIVE_IDENTITY_PROMPT_UPGRADE_VERSION_ACU}`);
      } catch (error) {
          for (const [key, value] of previous) (settings_ACU as any)[key] = value;
          settings_ACU.creativeIdentityPromptUpgradeVersion = previousVersion;
          logWarn_ACU('[创作身份声明] 默认提示词升级未保存，下一次加载重试:', error);
      }
  }

function forceContentSafetyProfilePromptsOnce_ACU(): void {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.contentSafetyPromptForceDefaultVersion === CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU) return;
      const settings = settings_ACU as Record<string, any>;
      const keys = [...CONTENT_SAFETY_PROFILE_PROMPT_KEYS_ACU, 'contentSafetyPromptBackup', 'contentSafetyPromptForceDefaultVersion'];
      const previous = keys.map(key => ({ key, had: Object.prototype.hasOwnProperty.call(settings, key), value: settings[key] }));
      try {
          settings.contentSafetyPromptBackup ??= JSON.stringify(Object.fromEntries(
              CONTENT_SAFETY_PROFILE_PROMPT_KEYS_ACU.map(key => [key, settings[key]]),
          ));
          applyContentSafetyProfileDefaults_ACU(settings);
          settings.contentSafetyPromptForceDefaultVersion = CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU;
          const saved = saveSettingsOrDefer_ACU();
          if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
          logDebug_ACU(`[内容声明] 默认提示词一次性更新完成: ${CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU}`);
      } catch (error) {
          for (const item of previous) {
              if (item.had) settings[item.key] = item.value;
              else delete settings[item.key];
          }
          logWarn_ACU('[内容声明] 默认提示词更新未保存，下一次加载重试:', error);
      }
  }

/**
 * 1.3.1 内容声明迁移曾把剧情预设的自定义提示词组整组换成默认组，任务标签要求却保留原值，切换预设后验收必然失败。
 * 迁移已完成且备份存在时，从备份恢复仍保持迁移结果的自定义组；之后改动过的组与内置默认组不变。
 */
function restoreContentSafetyPlotPresetsOnce_ACU(): void {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      const settings = settings_ACU as Record<string, any>;
      const markerKey = 'contentSafetyPlotPresetRestoreVersion';
      if (settings[markerKey] === CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU) return;
      if (settings.contentSafetyPromptForceDefaultVersion !== CONTENT_SAFETY_PROMPT_FORCE_DEFAULT_VERSION_ACU) return;
      const currentPlot = settings.plotSettings;
      if (!currentPlot || typeof currentPlot !== 'object' || typeof settings.contentSafetyPromptBackup !== 'string') {
          logDebug_ACU('[内容声明] 无迁移备份，剧情预设提示词保持不变。');
          return;
      }
      let backupPlot: unknown;
      try {
          backupPlot = JSON.parse(settings.contentSafetyPromptBackup)?.plotSettings;
      } catch (error) {
          logWarn_ACU('[内容声明] 迁移备份无法解析，剧情预设提示词未恢复:', error);
          return;
      }
      if (!backupPlot || typeof backupPlot !== 'object' || Array.isArray(backupPlot)) {
          logDebug_ACU('[内容声明] 迁移备份不含剧情设置，剧情预设提示词保持不变。');
          return;
      }
      const markerHad = Object.prototype.hasOwnProperty.call(settings, markerKey);
      const previousMarker = settings[markerKey];
      const { plotSettings, restoredCount } = restoreCustomPlotPromptGroups_ACU(currentPlot, backupPlot as Record<string, any>);
      settings[markerKey] = CONTENT_SAFETY_PLOT_PRESET_RESTORE_VERSION_ACU;
      if (restoredCount === 0) return;
      try {
          settings.plotSettings = plotSettings;
          const saved = saveSettingsOrDefer_ACU();
          if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
          logDebug_ACU(`[内容声明] 已从迁移备份恢复 ${restoredCount} 组剧情预设提示词。`);
      } catch (error) {
          settings.plotSettings = currentPlot;
          if (markerHad) settings[markerKey] = previousMarker;
          else delete settings[markerKey];
          logWarn_ACU('[内容声明] 剧情预设提示词恢复未保存，下一次加载重试:', error);
      }
  }

function forceUserPrefillProfilePromptsOnce_ACU() {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.userPrefillProfileForceDefaultVersion === USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU) return;
      const previous = {
          charCardPrompt: settings_ACU.charCardPrompt,
          plotSettings: settings_ACU.plotSettings,
          version: settings_ACU.userPrefillProfileForceDefaultVersion,
      };
      try {
          settings_ACU.charCardPrompt = cloneDefaultValue_ACU(
              settings_ACU.storageMode === 'sqlite' ? DEFAULT_CHAR_CARD_PROMPT_SQL_ACU : DEFAULT_CHAR_CARD_PROMPT_ACU,
          );
          if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object') {
              settings_ACU.plotSettings = cloneDefaultValue_ACU(DEFAULT_PLOT_SETTINGS_ACU);
          }
          settings_ACU.plotSettings = { ...settings_ACU.plotSettings, promptGroup: cloneDefaultValue_ACU(DEFAULT_PLOT_PROMPT_GROUP_ACU) };
          settings_ACU.userPrefillProfileForceDefaultVersion = USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU;
          const saved = saveSettingsOrDefer_ACU();
          if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
          logDebug_ACU(`[提示词预填充] 已一次性覆盖 profile 默认组: ${USER_PREFILL_PROFILE_FORCE_DEFAULT_VERSION_ACU}`);
      } catch (error) {
          settings_ACU.charCardPrompt = previous.charCardPrompt;
          settings_ACU.plotSettings = previous.plotSettings;
          settings_ACU.userPrefillProfileForceDefaultVersion = previous.version;
          logWarn_ACU('[提示词预填充] profile 覆盖未保存，下一次加载重试:', error);
      }
  }

/**
 * 一次性清除历史 AI 改表助手的自定义提示词，恢复内置伪 role 默认提示词。
 * marker 按 profile 持久化；写入后不再执行，用户随后保存的自定义提示词必须保留。
 */
function forceDefaultTemplateAssistantPromptOnce_ACU() {
      try {
          if (!settings_ACU || typeof settings_ACU !== 'object') return;
          if (settings_ACU.templateAssistantPromptForceDefaultVersion === TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU) return;

          // 空数组是既有运行时契约：buildTemplateAssistantMessages_ACU 回退到内置默认提示词。
          settings_ACU.templateAssistantPromptSegments = [];
          settings_ACU.templateAssistantPromptForceDefaultVersion = TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[AI 改表助手] 已一次性恢复内置默认提示词并记录版本: ${TEMPLATE_ASSISTANT_PROMPT_FORCE_DEFAULT_VERSION_ACU}`);
      } catch (error) {
          logWarn_ACU('[AI 改表助手] 一次性恢复默认提示词失败:', error);
      }
  }

/**
 * 一次性强制关闭流式传输。UI 开关已移除，底层能力与字段保留；
 * 同时清理各 API 预设 apiConfig 内可能残留的同名字段，避免历史值继续生效。
 * marker 写入后不再执行。
 */
function forceDisableStreamingOnce_ACU() {
      if (!settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.streamingForceDisableVersion === STREAMING_FORCE_DISABLE_VERSION_ACU) return;
      const previousStreaming = settings_ACU.streamingEnabled;
      const previousVersion = settings_ACU.streamingForceDisableVersion;
      const restorePresets: Array<{ config: Record<string, any>; value: unknown; had: boolean }> = [];
      try {
          settings_ACU.streamingEnabled = false;
          if (Array.isArray(settings_ACU.apiPresets)) {
              for (const preset of settings_ACU.apiPresets) {
                  const config = preset?.apiConfig;
                  if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
                  const had = Object.prototype.hasOwnProperty.call(config, 'streamingEnabled');
                  if (!had) continue;
                  restorePresets.push({ config, value: config.streamingEnabled, had });
                  delete config.streamingEnabled;
              }
          }
          settings_ACU.streamingForceDisableVersion = STREAMING_FORCE_DISABLE_VERSION_ACU;
          saveSettingsOrDefer_ACU();
          logDebug_ACU(`[流式传输] 已一次性强制关闭并记录版本: ${STREAMING_FORCE_DISABLE_VERSION_ACU}`);
      } catch (error) {
          settings_ACU.streamingEnabled = previousStreaming;
          settings_ACU.streamingForceDisableVersion = previousVersion;
          for (const item of restorePresets) {
              if (item.had) item.config.streamingEnabled = item.value;
          }
          logWarn_ACU('[流式传输] 一次性强制关闭未保存，下一次加载重试:', error);
      }
  }

/**
 * 「API工具调用」开关移入各 API 预设后的一次性迁移：把旧预设缺失（或非布尔）的
 * apiConfig.contextToolTransportEnabled 补为 true 并落盘。已保存的布尔值（含 false）原样保留，
 * 不读取已移除的全局开关。保存失败时恢复各预设原值与 marker，下一次加载重试。
 */
function backfillPresetContextToolTransportOnce_ACU() {
      if (!settingsStorageReadyForSave_ACU || !settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.apiPresetContextToolBackfillVersion === API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU) return;
      const markerHad = Object.prototype.hasOwnProperty.call(settings_ACU, 'apiPresetContextToolBackfillVersion');
      const marker = settings_ACU.apiPresetContextToolBackfillVersion;
      const restorePresets: Array<{ config: Record<string, any>; had: boolean; value: unknown }> = [];
      try {
          if (Array.isArray(settings_ACU.apiPresets)) {
              for (const preset of settings_ACU.apiPresets) {
                  const config = preset?.apiConfig;
                  if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
                  if (typeof config.contextToolTransportEnabled === 'boolean') continue;
                  restorePresets.push({ config, had: Object.prototype.hasOwnProperty.call(config, 'contextToolTransportEnabled'), value: config.contextToolTransportEnabled });
                  config.contextToolTransportEnabled = true;
              }
          }
          settings_ACU.apiPresetContextToolBackfillVersion = API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU;
          const saved = saveSettingsOrDefer_ACU();
          if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
          logDebug_ACU(`[API预设] API工具调用开关已补齐到 ${restorePresets.length} 个旧预设并记录版本: ${API_PRESET_CONTEXT_TOOL_BACKFILL_VERSION_ACU}`);
      } catch (error) {
          for (const item of restorePresets) {
              if (item.had) item.config.contextToolTransportEnabled = item.value;
              else delete item.config.contextToolTransportEnabled;
          }
          if (markerHad) settings_ACU.apiPresetContextToolBackfillVersion = marker;
          else delete settings_ACU.apiPresetContextToolBackfillVersion;
          logWarn_ACU('[API预设] API工具调用开关补齐未保存，下一次加载重试:', error);
      }
  }


function upgradePlotPromptContainerRefactor_ACU(holder: any): { next: any; changed: boolean } {
      if (!holder || typeof holder !== 'object' || Array.isArray(holder)) {
          return { next: holder, changed: false };
      }
      const legacy = LEGACY_DEFAULT_PROMPTS_V147_ACU as any;
      if (!legacy) return { next: holder, changed: false };
      let changed = false;
      const next: Record<string, any> = { ...holder };

      if (matchesAnyPromptGroup_ACU(holder.promptGroup, legacy.plotPromptGroups)) {
          next.promptGroup = cloneDefaultValue_ACU(DEFAULT_PLOT_PROMPT_GROUP_ACU);
          changed = true;
      } else if (matchesAnyPromptGroup_ACU(holder.promptGroup, legacy.timeRecallPromptGroups)) {
          next.promptGroup = cloneDefaultValue_ACU((DEFAULT_TIME_RECALL_PLOT_PRESET_ACU as any).promptGroup);
          changed = true;
      }

      if (Array.isArray(holder.plotTasks)) {
          let tasksChanged = false;
          const nextTasks = holder.plotTasks.map((task: any) => {
              if (!task || typeof task !== 'object') return task;
              if (matchesAnyPromptGroup_ACU(task.promptGroup, legacy.plotPromptGroups)) {
                  tasksChanged = true;
                  return { ...task, promptGroup: cloneDefaultValue_ACU(DEFAULT_PLOT_PROMPT_GROUP_ACU) };
              }
              if (matchesAnyPromptGroup_ACU(task.promptGroup, legacy.timeRecallPromptGroups)) {
                  tasksChanged = true;
                  return { ...task, promptGroup: cloneDefaultValue_ACU((DEFAULT_TIME_RECALL_PLOT_PRESET_ACU as any).plotTasks?.[0]?.promptGroup || (DEFAULT_TIME_RECALL_PLOT_PRESET_ACU as any).promptGroup) };
              }
              return task;
          });
          if (tasksChanged) {
              next.plotTasks = nextTasks;
              changed = true;
          }
      }

      const defaultPlotPrompts = Array.isArray((DEFAULT_PLOT_SETTINGS_ACU as any)?.prompts)
          ? (DEFAULT_PLOT_SETTINGS_ACU as any).prompts
          : [];
      const newPlotMainPrompt = defaultPlotPrompts.find((p: any) => p?.id === 'mainPrompt')?.content;
      const newPlotSystemPrompt = defaultPlotPrompts.find((p: any) => p?.id === 'systemPrompt')?.content;
      const newTimeRecallSystemPrompt = (DEFAULT_TIME_RECALL_PLOT_PRESET_ACU as any)?.systemPrompt;

      if (Array.isArray(holder.prompts)) {
          let promptsChanged = false;
          const nextPrompts = holder.prompts.map((item: any) => {
              if (!item || typeof item !== 'object') return item;
              if (item.id === 'mainPrompt' && typeof newPlotMainPrompt === 'string' && matchesAnyPromptString_ACU(item.content, legacy.plotMainPrompts)) {
                  promptsChanged = true;
                  return { ...item, content: newPlotMainPrompt };
              }
              if (item.id === 'systemPrompt') {
                  if (typeof newPlotSystemPrompt === 'string' && matchesAnyPromptString_ACU(item.content, legacy.plotSystemPrompts)) {
                      promptsChanged = true;
                      return { ...item, content: newPlotSystemPrompt };
                  }
                  if (typeof newTimeRecallSystemPrompt === 'string' && matchesAnyPromptString_ACU(item.content, legacy.timeRecallSystemPrompts)) {
                      promptsChanged = true;
                      return { ...item, content: newTimeRecallSystemPrompt };
                  }
              }
              return item;
          });
          if (promptsChanged) {
              next.prompts = nextPrompts;
              changed = true;
          }
      }

      if (typeof newPlotMainPrompt === 'string' && matchesAnyPromptString_ACU(holder.mainPrompt, legacy.plotMainPrompts)) {
          next.mainPrompt = newPlotMainPrompt;
          changed = true;
      }
      if (typeof newPlotSystemPrompt === 'string' && matchesAnyPromptString_ACU(holder.systemPrompt, legacy.plotSystemPrompts)) {
          next.systemPrompt = newPlotSystemPrompt;
          changed = true;
      } else if (typeof newTimeRecallSystemPrompt === 'string' && matchesAnyPromptString_ACU(holder.systemPrompt, legacy.timeRecallSystemPrompts)) {
          next.systemPrompt = newTimeRecallSystemPrompt;
          changed = true;
      }

      return { next: changed ? next : holder, changed };
  }

/**
 * [T17] 默认填表/剧情/合并提示词无损平滑升级：
 * 仅当用户当前保存的提示词精确匹配 1.4.7 历史默认快照时才刷新到新版默认；
 * 只要用户手动改动过任意一处，100% 原样保留绝不覆盖。
 * 保存失败时恢复原值与版本标记，下一次加载重试。
 */
function upgradeDefaultPromptsRefactorOnce_ACU(): void {
      if (!settingsStorageReadyForSave_ACU || !settings_ACU || typeof settings_ACU !== 'object') return;
      if (settings_ACU.defaultPromptsRefactorUpgradeVersion === DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU) return;
      const legacy = LEGACY_DEFAULT_PROMPTS_V147_ACU as any;
      if (!legacy) return;

      const markerHad = Object.prototype.hasOwnProperty.call(settings_ACU, 'defaultPromptsRefactorUpgradeVersion');
      const previousMarker = settings_ACU.defaultPromptsRefactorUpgradeVersion;
      const previousCharCard = settings_ACU.charCardPrompt;
      const previousMergeSummary = settings_ACU.mergeSummaryPrompt;
      const previousPlotSettings = settings_ACU.plotSettings;

      try {
          let mutated = false;
          const toolEnabled = settings_ACU.tableFillNativeToolEnabled === true;
          if (matchesAnyPromptGroup_ACU(settings_ACU.charCardPrompt, legacy.charCardNativeGroups)) {
              settings_ACU.charCardPrompt = buildTableFillDefaultPromptSegments_ACU(false, toolEnabled);
              mutated = true;
          } else if (matchesAnyPromptGroup_ACU(settings_ACU.charCardPrompt, legacy.charCardSqlGroups)) {
              settings_ACU.charCardPrompt = buildTableFillDefaultPromptSegments_ACU(true, toolEnabled);
              mutated = true;
          }

          if (matchesAnyPromptString_ACU(settings_ACU.mergeSummaryPrompt, legacy.mergeSummaryStrings)) {
              settings_ACU.mergeSummaryPrompt = DEFAULT_MERGE_SUMMARY_PROMPT_ACU;
              mutated = true;
          }

          if (settings_ACU.plotSettings && typeof settings_ACU.plotSettings === 'object' && !Array.isArray(settings_ACU.plotSettings)) {
              const rootUpgraded = upgradePlotPromptContainerRefactor_ACU(settings_ACU.plotSettings);
              let nextPlot = rootUpgraded.next;
              let plotChanged = rootUpgraded.changed;
              if (Array.isArray(nextPlot.promptPresets)) {
                  let presetsChanged = false;
                  const nextPresets = nextPlot.promptPresets.map((preset: any) => {
                      const upgradedPreset = upgradePlotPromptContainerRefactor_ACU(preset);
                      if (upgradedPreset.changed) presetsChanged = true;
                      return upgradedPreset.next;
                  });
                  if (presetsChanged) {
                      nextPlot = { ...nextPlot, promptPresets: nextPresets };
                      plotChanged = true;
                  }
              }
              if (plotChanged) {
                  settings_ACU.plotSettings = nextPlot;
                  mutated = true;
              }
          }

          settings_ACU.defaultPromptsRefactorUpgradeVersion = DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU;
          const saved = saveSettingsOrDefer_ACU();
          if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
          logDebug_ACU(`[默认提示词] T17 平滑升级完成${mutated ? '（已刷新未改动的旧默认）' : '（无旧默认需刷新）'}: ${DEFAULT_PROMPTS_REFACTOR_UPGRADE_VERSION_ACU}`);
      } catch (error) {
          settings_ACU.charCardPrompt = previousCharCard;
          settings_ACU.mergeSummaryPrompt = previousMergeSummary;
          settings_ACU.plotSettings = previousPlotSettings;
          if (markerHad) settings_ACU.defaultPromptsRefactorUpgradeVersion = previousMarker;
          else delete settings_ACU.defaultPromptsRefactorUpgradeVersion;
          logWarn_ACU('[默认提示词] T17 平滑升级未保存，下一次加载重试:', error);
      }
  }


export const API_POST_PROCESSING_UPGRADE_VERSION_ACU = 'api-merge-tools-v1';

/** 只覆盖一次后处理模式；备份不含端点、密钥或提示词，保存失败恢复原值与标记。 */
export function forceApiPromptPostProcessingOnce_ACU(): void {
    if (!settingsStorageReadyForSave_ACU
        || settings_ACU.apiPostProcessingUpgradeVersion === API_POST_PROCESSING_UPGRADE_VERSION_ACU) return;
    const configs = [settings_ACU.apiConfig, ...(Array.isArray(settings_ACU.apiPresets)
        ? settings_ACU.apiPresets.map((preset: any) => preset?.apiConfig) : [])]
        .filter(config => config && typeof config === 'object' && !Array.isArray(config));
    const previous = configs.map(config => ({ config, had: Object.prototype.hasOwnProperty.call(config, 'promptPostProcessing'), value: config.promptPostProcessing }));
    const markerHad = Object.prototype.hasOwnProperty.call(settings_ACU, 'apiPostProcessingUpgradeVersion');
    const marker = settings_ACU.apiPostProcessingUpgradeVersion;
    const backupHad = Object.prototype.hasOwnProperty.call(settings_ACU, 'apiPostProcessingUpgradeBackup');
    const backup = settings_ACU.apiPostProcessingUpgradeBackup;
    try {
        settings_ACU.apiPostProcessingUpgradeBackup = {
            current: settings_ACU.apiConfig?.promptPostProcessing ?? null,
            presets: (settings_ACU.apiPresets ?? []).map((preset: any) => ({
                name: preset.name, promptPostProcessing: preset.apiConfig?.promptPostProcessing ?? null,
            })),
        };
        for (const config of configs) config.promptPostProcessing = API_PROMPT_POST_PROCESSING_DEFAULT_ACU;
        settings_ACU.apiPostProcessingUpgradeVersion = API_POST_PROCESSING_UPGRADE_VERSION_ACU;
        const saved = saveSettingsOrDefer_ACU();
        if (!saved.saved) throw new Error(saved.error || saved.warning || '设置未保存');
    } catch (error) {
        for (const item of previous) {
            if (item.had) item.config.promptPostProcessing = item.value;
            else delete item.config.promptPostProcessing;
        }
        if (markerHad) settings_ACU.apiPostProcessingUpgradeVersion = marker;
        else delete settings_ACU.apiPostProcessingUpgradeVersion;
        if (backupHad) settings_ACU.apiPostProcessingUpgradeBackup = backup;
        else delete settings_ACU.apiPostProcessingUpgradeBackup;
        logWarn_ACU('[API预设] 后处理模式一次性升级未保存，下次加载重试。', error);
    }
}

export   function buildDefaultSettings_ACU() {
      return {
          independentModules: createDefaultIndependentModulesConfig_ACU(),
          apiConfig: { url: '', apiKey: '', model: '', useMainApi: true, sendViaTavern: true, max_tokens: 60000, temperature: 1.0, reasoningEffort: API_REASONING_EFFORT_DEFAULT_ACU, promptPostProcessing: API_PROMPT_POST_PROCESSING_DEFAULT_ACU, customApiFormat: 'openai_compat' },
          apiMode: 'custom',
          tavernProfile: '',
          streamingEnabled: false, // [新增] 流式传输开关（默认关闭）
          apiPresets: [] as any[],
          defaultApiPresetName: '',
          apiPresetBindingsByChat: {},
          tableApiPreset: '',
          plotApiPreset: '',
          // 默认关闭：部分渠道只要请求体带 tools 字段就直接报错，开启前需确认渠道支持工具调用。
          tableFillNativeToolEnabled: false,
          // 续写 / 推演的工具方案全局开关；关闭时请求不带 tools，提示词为纯 JSON 版。
          continuationNativeToolEnabled: false,
          worldSimulationNativeToolEnabled: false,
          discardUnauthorizedTableEditsEnabled: true,
          // [剧情推进] 按剧情任务ID保存的任务级 API 预设覆盖（key=taskId, value=presetName）
          // 不保存入聊天记录或剧情推进预设，只写进插件全局设置。
          plotTaskApiPresetOverridesById: {} as Record<string, string>,
          // [新增] 按表格名称保存的表级 API 预设覆盖（key=标准化表名, value=presetName）
          // 不保存入模板，只写进数据库插件设置；同名表跨模板复用
          tableApiPresetOverridesByName: {} as Record<string, string>,
          charCardPrompt: DEFAULT_CHAR_CARD_PROMPT_ACU,
          // [AI 改表助手] 可编辑提示词卡片段（空数组 = 使用默认硬编码提示词）
          templateAssistantPromptSegments: [] as any[],
          autoUpdateThreshold: DEFAULT_AUTO_UPDATE_THRESHOLD_ACU,
          autoUpdateFrequency: DEFAULT_AUTO_UPDATE_FREQUENCY_ACU,
          autoUpdateTokenThreshold: DEFAULT_AUTO_UPDATE_TOKEN_THRESHOLD_ACU,
          // 填表模型输出最小长度（原始字符数），0 关闭；与剧情回复门槛独立，旧配置经默认值合并为 0。
          tableFillMinResponseLength: 0,
          updateBatchSize: 3,
          maxConcurrentGroups: 1,
          autoUpdateEnabled: true,
          standardizedTableFillEnabled: true, // [新增] 规范填表功能
          toastMuteEnabled: false, // 旧「静默提示框」，已由 silentModeEnabled 取代，只保留不再读取
          silentModeEnabled: false, // [静默模式] 开启后不显示任何通知气泡（确认框/输入框不受影响）
          desktopPetEnabled: true, // [桌宠] 通知气泡锚定桌宠；关闭后气泡回到原通知位置
          deskPetJokesEnabled: true, // [桌宠] 冷笑话插播；仅在桌宠开启时生效，关闭后气泡不再插播冷笑话
          deskPetShowRealWork: false, // [桌宠] 直接展示已有通知与任务进度的真实内容
          plotSendDisguiseDisabled: false, // [剧情推进] 解除等待期发送伪装，不随预设切换
          zeroLayerWorldInfoScanRounds: 2, // [零层] 最近几轮逻辑对话参与世界书扫描，0 关闭
          // [桌宠] desktopPetPosition（按视口比例 {x,y}）刻意不放默认值：deepMerge 遇到 null 默认值会把已保存对象并成 {}。
          // [桌宠 / 气泡外观] deskPetAppearance、noticeBubbleAppearance 只存用户改过的项，缺省值在 shared/desk-pet-appearance，这里同样不放。
          // [剧情推进] 设置
          plotSettings: JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU)),
          plotPresetBindings: {}, // [剧情推进] 按聊天记录绑定剧情推进预设
          currentTemplatePresetName: '', // [模板预设] 当前模板预设名，空表示默认预设
          tableTemplateDefaultsRefreshVersion: '', // [模板预设] 默认表格模板一次性刷新版本
          tableFillPromptForceDefaultVersion: '', // [填表提示词] 一次性强制恢复默认提示词版本
          tableFillToolPromptUpgradeVersion: '', // [填表提示词] 工具化默认提示词一次性升级版本
          tableFillToolDefaultOffVersion: '', // [填表提示词] 工具调用默认关闭后的提示词降级版本
          apiPresetContextToolBackfillVersion: '', // [API预设] API工具调用开关补齐到各预设的一次性迁移版本
          creativeIdentityPromptUpgradeVersion: '', // [创作身份声明] 默认提示词身份句一次性升级版本
          defaultPromptsRefactorUpgradeVersion: '', // [T17] 默认填表/剧情/合并提示词无损平滑升级版本
          templateAssistantPromptForceDefaultVersion: '', // [AI 改表助手] 一次性强制恢复默认提示词版本
          // [填表功能] 正文标签提取，从上下文中提取指定标签的内容发送给AI，User回复不受影响
          tableContextExtractTags: '',
          tableContextExtractRules: [] as any[],
          // [填表功能] 正文标签排除：将指定标签内容从上下文中移除
          tableContextExcludeTags: '',
          tableContextExcludeRules: [] as any[],
          // [填表功能] 仅识别最后一对 <tableEdit> 标签
          tableEditLastPairOnly: true,
          removeTags: '',
          importSplitSize: 10000,
          importPromptExcludeImportedWorldbookEntries: true, // [新增] 仅外部导入时，填表提示词中的世界书占位符屏蔽所有带"外部导入-"标签的条目
          skipUpdateFloors: 0, // 跳过更新楼层（全局）
          retainRecentLayers: 100, // [新增] 保留最近N层本地数据 (0或空=全部保留)
          manualSelectedTables: [] as any[],
          // [新增] 表格更新锁定（按聊天+隔离标签存储；仅对 updateRow 生效）
          tableUpdateLocks: {},
          // [新增] 总结表/总体大纲"编码索引列"特殊锁定（默认锁定）
          specialIndexLocks: {},
          // [新增] 0TK占用模式全局默认值：新对话会继承这个值
          zeroTkOccupyModeDefault: false,
          // [Profile] dataIsolationEnabled/code 由当前 profile 决定；history 走 globalMeta
          dataIsolationCode: '',
          dataIsolationHistory: [] as any[], // legacy 字段保留但不再持久化
          characterSettings: {}, // Start with an empty object
          worldbookAutoSelectByCharacter: {} as CharacterWorldbookAutoSelectStore_ACU, // [世界书智能选择] 按角色卡记录优化/拒绝状态（独立字段）
          knownCustomEntryNames: [] as any[], // [新增] 记录已创建的自定义条目名称，用于清理
          mergeSummaryPrompt: DEFAULT_MERGE_SUMMARY_PROMPT_ACU, // [新增] 合并总结提示词
          mergeTargetCount: 1, // [新增] 合并目标条数
          mergeBatchSize: 5, // [新增] 合并批次大小
          mergeStartIndex: 1, // [新增] 合并起始条数
          mergeEndIndex: null as number | null, // [新增] 合并终止条数
          autoMergeEnabled: false, // [新增] 是否开启自动合并总结
          autoMergeThreshold: 20, // [新增] 自动合并总结楼层数
          autoMergeReserve: 0, // [新增] 保留固定楼层数
          deleteStartFloor: null as number | null, // [新增] 删除起始楼层 (null表示从头开始)
          deleteEndFloor: null as number | null, // [新增] 删除终止楼层 (null表示到末尾)
          // [新增] 酒馆提示词模板功能
          promptTemplateSettings: {
            enabled: true,           // 总开关
            maxNestingDepth: 10,     // 最大嵌套深度
            debugMode: false         // 调试模式
          },
          // [新增] 存储模式（默认原生模式，用户可切换到 SQLite）
          storageMode: 'native' as const,
          // [新增] 正文优化功能
          contentOptimizationSettings: {
            enabled: false,                    // 是否启用正文优化模块
            autoOptimize: true,                // AI回复后是否自动执行替换（与手动触发解耦）
            rewriteMode: 'replace' as 'replace' | 'rewrite', // 改写方式：replace=JSON局部词句替换，rewrite=全文重写
            apiPreset: '',                     // 优化使用的API预设（为空则使用当前配置）
            seamlessMode: true,                // 无感替换模式：显示遮罩，优化完成后直接显示结果
            autoApply: true,                   // 是否自动应用优化结果（关闭时显示对比让用户选择）
            showDiff: true,                    // 是否显示优化对比（非无感模式下有效）
            parallelMode: false,               // 填表与正文替换并行执行（默认关闭）
            minLength: 100,                    // 最小优化长度阈值
            maxOptimizations: 10,              // 单次最大优化项数
            loopCount: 1,                      // 循环优化次数
            retryCount: 3,                     // 自动重试次数（API调用失败时自动重试，默认3次）
            extractTags: '',                   // 正文标签提取（从正文中提取指定标签内容进行优化）
            extractRules: [] as any[],                  // 正文标签提取规则（结构化）
            excludeTags: '',                   // 标签排除（优化时排除指定标签内容）
            excludeRules: [] as any[],                  // 标签排除规则（结构化）
            promptGroup: buildDefaultContentOptimizationPromptGroup_ACU(), // 局部替换提示词组（段落编辑器）
            rewritePromptGroup: buildDefaultContentRewritePromptGroup_ACU(), // 全文重写提示词组（独立存储）
            promptPresets: [] as any[],                 // 提示词组预设列表
          },
          // [向量记忆] 全局配置，跟随数据库设置而非角色/对话
          vectorMemoryConfig: null as any,
      };
  }


export   function applyTemplateScopeForCurrentChat_ACU({ isolationKey = getCurrentIsolationKey_ACU(), readOnly = false } = {}) {
      const normalizedKey = normalizeTemplateScopeIsolationKey_ACU(isolationKey);
      const scopeOptions = { isolationKey: normalizedKey, readOnly: readOnly ? true : 'lenient' } as const;
      const migratedScopeState = migrateLegacyTemplateScopeForCurrentChat_ACU(scopeOptions);
      const scopeState = getCurrentChatTemplateScopeState_ACU(scopeOptions) || migratedScopeState;
      const selectedPresetName = normalizeTemplatePresetSelectionValue_ACU(scopeState?.presetName || '');
      let targetSnapshot = null;

      if (scopeState?.templateStr) {
          targetSnapshot = sanitizeTemplateSnapshotForChat_ACU(scopeState.templateStr);
      } else if (scopeState?.mode === 'preset_link') {
          if (selectedPresetName) {
              targetSnapshot = sanitizeTemplateSnapshotForChat_ACU(getTemplatePreset_ACU(selectedPresetName)?.templateStr || null);
          } else {
              targetSnapshot = getDefaultTemplateSnapshot_ACU();
          }
      }

      if (!targetSnapshot?.templateStr) {
          targetSnapshot = getEffectiveGlobalTemplateForChat_ACU(
              getGlobalTemplateSnapshotForCurrentProfile_ACU({ readOnly }), { isolationKey: normalizedKey },
          );
      }
      if (!targetSnapshot?.templateStr) return null;

      _set_TABLE_TEMPLATE_ACU(targetSnapshot.templateStr);
      if (scopeState?.mode === 'chat_override' && scopeState?.templateStr) {
          logDebug_ACU(`[TemplateScope] Applied chat template override for key [${normalizedKey || '默认'}].`);
          return {
              mode: 'chat_override',
              isolationKey: normalizedKey,
              presetName: scopeState.presetName || '',
          };
      }
      if (scopeState?.mode === 'preset_link') {
          logDebug_ACU(`[TemplateScope] Applied legacy preset_link fallback for key [${normalizedKey || '默认'}]: ${selectedPresetName || '默认预设'}.`);
          return {
              mode: 'chat_override',
              isolationKey: normalizedKey,
              presetName: selectedPresetName,
          };
      }

      logDebug_ACU(`[TemplateScope] Applied global template for key [${normalizedKey || '默认'}].`);
      return {
          mode: 'inherit_global',
          isolationKey: normalizedKey,
          presetName: getCurrentTemplatePresetName_ACU(settings_ACU, { requireExisting: false }),
      };
  }

// [从 data/repositories/template-preset-repo.ts 移入] 修改当前模板预设名 + 可选持久化
export function persistCurrentTemplatePresetName_ACU(settingsObj: any, presetName: any, { save = true } = {}): string {
    if (!settingsObj || typeof settingsObj !== 'object') return '';
    const normalizedPresetName = normalizeTemplatePresetSelectionValue_ACU(presetName);
    settingsObj.currentTemplatePresetName = normalizedPresetName;
    if (save) {
        const blocked = checkSettingsWriteGate_ACU();
        if (blocked) {
            logWarn_ACU('[设置保存] 模板预设名保存已被写入门禁阻止:', blocked.error || blocked.warning || blocked.code);
            return normalizedPresetName;
        }
        persistSettingsToStorage_ACU(settingsObj, '');
    }
    return normalizedPresetName;
}

// getCurrentCharSettings_ACU 和 getCurrentWorldbookConfig_ACU 已移至 settings-readers.ts
export function setGlobalPlotEnabled_ACU(modeEnabled: boolean): boolean {
    const enabled = !!modeEnabled;
    const blocked = checkSettingsWriteGate_ACU();
    if (blocked) {
        logWarn_ACU('[设置保存] 剧情全局开关保存已被写入门禁阻止:', blocked.error || blocked.warning || blocked.code);
        return settings_ACU.plotSettings?.enabled === true;
    }
    if (!settings_ACU.plotSettings || typeof settings_ACU.plotSettings !== 'object' || Array.isArray(settings_ACU.plotSettings)) {
        settings_ACU.plotSettings = JSON.parse(JSON.stringify(DEFAULT_PLOT_SETTINGS_ACU));
    }

    const previousSettingsEnabled = settings_ACU.plotSettings.enabled;
    const hadGlobalKey = Object.prototype.hasOwnProperty.call(globalMeta_ACU, 'plotEnabledGlobal');
    const previousGlobalEnabled = globalMeta_ACU.plotEnabledGlobal;
    settings_ACU.plotSettings.enabled = enabled;
    globalMeta_ACU.plotEnabledGlobal = enabled;
    const saved = saveGlobalMeta_ACU({ bypassWriteGate: true });
    if (saved === false) {
        settings_ACU.plotSettings.enabled = previousSettingsEnabled;
        if (hadGlobalKey) globalMeta_ACU.plotEnabledGlobal = previousGlobalEnabled;
        else delete globalMeta_ACU.plotEnabledGlobal;
        return settings_ACU.plotSettings.enabled === true;
    }
    notifyChatConfigurationChanged_ACU('fill-mode');
    return enabled;
}

// [从 popup-bindings.ts / api-registry.ts 提取] 切换 0TK 占用模式的完整业务流程
export function setZeroTkOccupyMode_ACU(modeEnabled: boolean) {
    const enabled = !!modeEnabled;
    const blocked = checkSettingsWriteGate_ACU();
    if (blocked) {
        logWarn_ACU('[设置保存] 0TK 占用模式保存已被写入门禁阻止:', blocked.error || blocked.warning || blocked.code);
        return;
    }
    settings_ACU.zeroTkOccupyModeDefault = enabled;
    globalMeta_ACU.zeroTkOccupyModeGlobal = enabled;

    // 0TK 只控制大纲注入条目本身，不再强制关闭交火模式。
    const cfg = getCurrentWorldbookConfig_ACU();
    cfg.zeroTkOccupyMode = enabled;
    cfg.outlineEntryEnabled = !enabled;
    saveGlobalMeta_ACU({ bypassWriteGate: true });
    saveSettings_ACU();
}

// ============================================================
// 合并配置导入
// ============================================================

/**
 * 导入合并配置中的 settings 字段
 * 纯业务逻辑：将 combinedData 中的各字段赋值到 settings 对象
 * 不涉及 UI（toast、DOM 更新由 presentation 层负责）
 * 事务语义：先快照，保存失败回滚全部字段后抛出错误，避免导入污染 settings。
 * 
 * @returns 被修改的字段名列表（供 presentation 层更新对应的 UI 元素）
 */
function normalizeAssistantPromptRoleForImport_ACU(raw: unknown): string {
    const role = String(raw || 'SYSTEM').trim();
    if (role === 'assistant') return 'assistant';
    if (role.toUpperCase() === 'SYSTEM') return 'SYSTEM';
    if (role.toUpperCase() === 'USER') return 'USER';
    if (role.toUpperCase() === 'ASSISTANT') return 'assistant';
    return 'SYSTEM';
}

/**
 * 归一化 AI 改表助手提示词段（与 template-assistant service 的 normalize 语义保持一致）
 * 避免导入的脏数据直接进 settings；空内容段会被过滤。
 */
function normalizeAssistantPromptSegmentsForImport_ACU(input: unknown): Array<{ role: string; content: string; deletable: boolean; pinned: boolean }> {
    if (!Array.isArray(input)) return [];
    return input
        .map((item: any) => ({
            role: normalizeAssistantPromptRoleForImport_ACU(item?.role),
            content: String(item?.content ?? ''),
            deletable: item?.deletable !== false,
            pinned: item?.pinned === true,
        }))
        .filter((seg) => !!seg.content.trim());
}

export function applyCombinedSettingsImport_ACU(combinedData: any): string[] {
    const modifiedFields: string[] = [];
    const FIELDS = [
        'charCardPrompt',
        'mergeSummaryPrompt',
        'templateAssistantPromptSegments',
        'mergeTargetCount',
        'mergeBatchSize',
        'mergeStartIndex',
        'mergeEndIndex',
        'autoMergeEnabled',
        'autoMergeThreshold',
        'autoMergeReserve',
        'deleteStartFloor',
        'deleteEndFloor',
    ];
    const snapshot: Record<string, unknown> = {};
    for (const field of FIELDS) {
        const value = (settings_ACU as Record<string, unknown>)[field];
        snapshot[field] = value && typeof value === 'object'
            ? JSON.parse(JSON.stringify(value))
            : value;
    }

    // 导入提示词
    if (Array.isArray(combinedData.prompt)) {
        settings_ACU.charCardPrompt = combinedData.prompt;
        modifiedFields.push('charCardPrompt');
    }

    // 导入合并提示词
    if (combinedData.mergeSummaryPrompt) {
        settings_ACU.mergeSummaryPrompt = combinedData.mergeSummaryPrompt;
        modifiedFields.push('mergeSummaryPrompt');
    }

    // 导入 AI 改表助手提示词段（须归一化后再入库，避免脏数据进 settings）
    if (Array.isArray(combinedData.templateAssistantPromptSegments)) {
        settings_ACU.templateAssistantPromptSegments =
            normalizeAssistantPromptSegmentsForImport_ACU(combinedData.templateAssistantPromptSegments);
        modifiedFields.push('templateAssistantPromptSegments');
    }

    // 导入合并设置
    if (typeof combinedData.mergeSummaryPrompt !== 'undefined' ||
        typeof combinedData.autoMergeEnabled !== 'undefined') {

        // 手动合并设置
        settings_ACU.mergeTargetCount = combinedData.mergeTargetCount || 1;
        settings_ACU.mergeBatchSize = combinedData.mergeBatchSize || 5;
        settings_ACU.mergeStartIndex = combinedData.mergeStartIndex || 1;
        settings_ACU.mergeEndIndex = combinedData.mergeEndIndex || null;
        modifiedFields.push('mergeTargetCount', 'mergeBatchSize', 'mergeStartIndex', 'mergeEndIndex');

        // 自动合并设置
        settings_ACU.autoMergeEnabled = combinedData.autoMergeEnabled || false;
        settings_ACU.autoMergeThreshold = combinedData.autoMergeThreshold || 20;
        settings_ACU.autoMergeReserve = combinedData.autoMergeReserve || 0;
        modifiedFields.push('autoMergeEnabled', 'autoMergeThreshold', 'autoMergeReserve');

        // 删除楼层范围设置
        settings_ACU.deleteStartFloor = combinedData.deleteStartFloor || null;
        settings_ACU.deleteEndFloor = combinedData.deleteEndFloor || null;
        modifiedFields.push('deleteStartFloor', 'deleteEndFloor');
    }

    let saveResult;
    try {
        saveResult = saveSettings_ACU();
    } catch (error) {
        // 保存过程抛异常同样视为失败：回滚后抛出
        for (const field of FIELDS) {
            (settings_ACU as Record<string, unknown>)[field] = snapshot[field];
        }
        logError_ACU('[合并配置导入] 保存异常，已回滚全部导入字段。', error);
        throw new Error('合并配置保存失败，已回滚。');
    }
    if (!saveResult.saved) {
        // 回滚全部已修改字段，避免导入失败污染 settings
        for (const field of FIELDS) {
            (settings_ACU as Record<string, unknown>)[field] = snapshot[field];
        }
        logError_ACU('[合并配置导入] 保存失败，已回滚全部导入字段。', saveResult.error || saveResult.warning || '');
        throw new Error(saveResult.warning || saveResult.error || '合并配置保存失败，已回滚。');
    }
    return modifiedFields;
}

// 单向注册全局元信息写入门禁（所有直接调用 saveGlobalMeta_ACU 的服务共享同一首写核对与读锁定守卫）
if (typeof setGlobalMetaWriteGateHandler_ACU === 'function') {
    setGlobalMetaWriteGateHandler_ACU(() => {
        const blocked = checkSettingsWriteGate_ACU();
        if (blocked) {
            logWarn_ACU('[GlobalMeta] 全局元信息保存已被写入门禁阻止:', blocked.error || blocked.warning || blocked.code);
            return false;
        }
        return true;
    });
}

// re-export data 层基础设施（供 presentation 层通过 service 层访问，避免 presentation→data 直接依赖）
export { getConfigStorage_ACU, persistTavernSettings_ACU } from '../../data/storage/tavern-storage';
export { saveCurrentProfileTemplate_ACU } from '../../data/repositories/profile-repo';
export { getCurrentSettingsLoadBaseline_ACU } from './settings-server-sync';
export { getSettingsLoadReadinessSnapshot_ACU } from '../../shared/settings-load-readiness';
