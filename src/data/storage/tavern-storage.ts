/**
 * 酒馆设置存储桥接（Tavern Settings Bridge）
 *
 * 负责在 SillyTavern 的 extensionSettings 中读写脚本设置。
 */

import { topLevelWindow_ACU, FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU, ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU, legacyLocalStorage_ACU, storage_ACU } from '../../shared/env';
import { SCRIPT_ID_PREFIX_ACU } from '../../shared/constants';
import { logDebug_ACU, logError_ACU, logWarn_ACU } from '../../shared/utils';
import { isExtensionMode } from '../../shared/runtime-env';
import { ConfigStorageReadError_ACU, ConfigStorageWriteBlockedError_ACU, extractSafeErrorName_ACU } from './config-read';
import { getSettingsPersistenceState_ACU, noteSettingsWrite_ACU, noteSettingsWriteFailed_ACU } from './settings-save-confirm';

// ── 常量 ──
import { idbRequestToPromise_ACU, idbWriteRequest_ACU, isIndexedDbAvailable_ACU } from '../../shared/idb-import-temp';

export const USE_TAVERN_SETTINGS_STORAGE_ACU = true;
export const TAVERN_SETTINGS_NAMESPACE_ACU = `${SCRIPT_ID_PREFIX_ACU}__userscript_settings_v1`;
/** 命名空间内的写入标记：插件每次请求宿主保存前写入本地时间戳，用于判断保全副本是否新于宿主配置。 */
export const TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU = '__acuSettingsWrittenAt';
/** 本会话首次写入前命名空间里的写入标记，即宿主从磁盘加载的值；null 表示本会话尚未写入。 */
let loadedSettingsWrittenAt_ACU: number | null = null;
export let tavernSaveSettingsFn_ACU: any = null;
/** tavernSaveSettingsFn_ACU 是否为立即保存的 saveSettings（而非尾触发的 saveSettingsDebounced）。 */
let tavernSaveSettingsDirect_ACU = false;
export let tavernExtensionSettingsRoot_ACU: any = null;
export const TAVERN_BRIDGE_GLOBAL_KEY_ACU = '__ACU_USERSCRIPT_BRIDGE__';
export const TAVERN_BRIDGE_INJECTED_FLAG_ACU = '__ACU_USERSCRIPT_BRIDGE_INJECTED__';
export const sleep_ACU = (ms: number) => new Promise(r => setTimeout(r, ms));
export let tavernBridgeErrorReported_ACU = false;

// ── userscript 路径专用状态（插件路径不使用这些变量）──
/** userscript 模式下 bridge 初始化是否已完成（无论成功或失败） */
let _tavernBridgeInitCompleted_ACU = false;
/** userscript 模式下是否已报告过"根对象不可用"（防止重复刷屏） */
let _tavernRootUnavailableWarnReported_ACU = false;

// ── 桥接函数 ──
/**
 * 直接从宿主窗口的 SillyTavern.getContext() 同步读取设置根对象。
 * getContext().extensionSettings 与 scripts/extensions.js 导出的 extension_settings 是同一对象，
 * 由酒馆写入服务端 settings.json；同步读取可避免油猴模式启动时等待注入脚本造成的竞态。
 */
function tryReadHostContextSettings_ACU(): void {
    try {
        const st = (topLevelWindow_ACU as any)?.SillyTavern;
        if (!st || typeof st.getContext !== 'function') return;
        const ctx = st.getContext();
        if (ctx?.extensionSettings && !tavernExtensionSettingsRoot_ACU) tavernExtensionSettingsRoot_ACU = ctx.extensionSettings;
        if (!tavernSaveSettingsFn_ACU && typeof ctx?.saveSettingsDebounced === 'function') {
            tavernSaveSettingsFn_ACU = ctx.saveSettingsDebounced;
            tavernSaveSettingsDirect_ACU = false;
        }
    } catch (e) { /* ignore */ }
}

export function tryReadBridgeFromTop_ACU(): boolean {
    if (!tavernExtensionSettingsRoot_ACU) tryReadHostContextSettings_ACU();
    try {
        const bridge = (topLevelWindow_ACU as any)?.[TAVERN_BRIDGE_GLOBAL_KEY_ACU];
        if (bridge && typeof bridge === 'object') {
            if (bridge.error && !tavernBridgeErrorReported_ACU) {
                tavernBridgeErrorReported_ACU = true;
                console.warn(`[${SCRIPT_ID_PREFIX_ACU}] Tavern bridge 初始化失败：`, bridge.error);
            }
            if (bridge.extension_settings && !tavernExtensionSettingsRoot_ACU) tavernExtensionSettingsRoot_ACU = bridge.extension_settings;
            if (!tavernSaveSettingsFn_ACU) {
                tavernSaveSettingsFn_ACU = bridge.saveSettingsDebounced || bridge.saveSettings || null;
                tavernSaveSettingsDirect_ACU = !bridge.saveSettingsDebounced && !!bridge.saveSettings;
            }
            return !!(tavernExtensionSettingsRoot_ACU);
        }
    } catch (e) { /* ignore */ }
    return !!tavernExtensionSettingsRoot_ACU;
}

export async function injectTavernBridgeIntoTopWindow_ACU(): Promise<boolean> {
    try {
        if ((topLevelWindow_ACU as any)?.[TAVERN_BRIDGE_INJECTED_FLAG_ACU]) return true;
        (topLevelWindow_ACU as any)[TAVERN_BRIDGE_INJECTED_FLAG_ACU] = true;

        const doc = (topLevelWindow_ACU as any).document;
        if (!doc || !doc.createElement) return false;

        const s = doc.createElement('script');
        s.type = 'module';
        s.textContent = `
            (async () => {
                try {
                    const ext = await import('/scripts/extensions.js');
                    const main = await import('/script.js');
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'] = window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'] || {};
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'].extension_settings = ext?.extension_settings || null;
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'].saveSettingsDebounced = main?.saveSettingsDebounced || null;
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'].saveSettings = main?.saveSettings || null;
                } catch (e) {
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'] = window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'] || {};
                    window['${TAVERN_BRIDGE_GLOBAL_KEY_ACU}'].error = String(e && (e.message || e));
                }
            })();
        `;
        (doc.head || doc.documentElement || doc.body).appendChild(s);
        return true;
    } catch (e) {
        return false;
    }
}

// ── 桥接初始化去重与加载后端追踪 ──
let _tavernBridgeInitPromise_ACU: Promise<boolean> | null = null;
/** 至少一次桥接初始化已结束（无论成功或失败） */
let _tavernBridgeInitSettled_ACU = false;
/** 最近一次设置加载实际读取的后端：酒馆设置或本浏览器本地副本 */
let _configLoadBackend_ACU: 'tavern' | 'local' | null = null;
let _configBackendStaleNotified_ACU = false;
let _configBackendStaleHandler_ACU: (() => void) | null = null;

/** 并发调用共享同一次初始化，避免重复注入和重复轮询。 */
export function initTavernSettingsBridge_ACU(): Promise<boolean> {
    if (_tavernBridgeInitPromise_ACU) return _tavernBridgeInitPromise_ACU;
    const pending: Promise<boolean> = runTavernSettingsBridgeInit_ACU().finally(() => {
        _tavernBridgeInitSettled_ACU = true;
        if (_tavernBridgeInitPromise_ACU === pending) _tavernBridgeInitPromise_ACU = null;
        notifyConfigBackendStaleIfNeeded_ACU();
    });
    _tavernBridgeInitPromise_ACU = pending;
    return pending;
}

/** 是否已有一次桥接初始化结束；未结束前读不到酒馆设置不能当作“没有酒馆设置”。 */
export function isTavernBridgeInitSettled_ACU(): boolean {
    return _tavernBridgeInitSettled_ACU;
}

/** 由设置加载在读取存储前登记本轮实际使用的后端。 */
export function markConfigLoadBackend_ACU(backend: 'tavern' | 'local'): void {
    _configLoadBackend_ACU = backend;
    _configBackendStaleNotified_ACU = false;
}

/** 酒馆设置可用后，用于从酒馆设置重新加载的回调（由 service 层注册）。 */
export function setConfigBackendStaleHandler_ACU(handler: (() => void) | null): void {
    _configBackendStaleHandler_ACU = handler;
}

function isTavernRootAvailable_ACU(): boolean {
    tryReadBridgeFromTop_ACU();
    return !!tavernExtensionSettingsRoot_ACU;
}

function notifyConfigBackendStaleIfNeeded_ACU(): void {
    if (_configLoadBackend_ACU !== 'local' || _configBackendStaleNotified_ACU) return;
    if (!isTavernRootAvailable_ACU()) return;
    _configBackendStaleNotified_ACU = true;
    const handler = _configBackendStaleHandler_ACU;
    if (typeof handler !== 'function') return;
    setTimeout(() => {
        try { handler(); } catch (e) { logWarn_ACU('[TavernStorage] 从酒馆设置重新加载失败:', e); }
    }, 0);
}

/**
 * 内存中的配置来自本地副本，但酒馆设置现已可用：此时任何写入都会覆盖酒馆中的真实配置。
 * 返回 true 时会同时安排一次从酒馆设置的重新加载。
 */
export function isConfigLoadBackendStale_ACU(): boolean {
    if (_configLoadBackend_ACU !== 'local' || !isTavernRootAvailable_ACU()) return false;
    notifyConfigBackendStaleIfNeeded_ACU();
    return true;
}

async function runTavernSettingsBridgeInit_ACU(): Promise<boolean> {
    if (!USE_TAVERN_SETTINGS_STORAGE_ACU) return false;
    logDebug_ACU('[TavernStorage] 开始初始化酒馆设置桥接...');

    // ── 插件模式快速路径 ──
    // 插件运行在酒馆主窗口中。主窗口的 window.SillyTavern 只有 {libs, getContext}，
    // 所有真正的 API 都必须通过 SillyTavern.getContext() 这个函数调用来获取。
    // 酒馆源码证实：extensionSettings 和 saveSettingsDebounced 都在 getContext() 返回值中。
    if (isExtensionMode()) {
        logDebug_ACU('[TavernStorage] 插件模式：通过 SillyTavern.getContext() 获取设置对象...');

        try {
            const st = (window as any).SillyTavern;
            if (st && typeof st.getContext === 'function') {
                const ctx = st.getContext();
                if (ctx) {
                    if (ctx.extensionSettings) {
                        tavernExtensionSettingsRoot_ACU = ctx.extensionSettings;
                        logDebug_ACU('[TavernStorage] 插件模式：extensionSettings 获取成功');
                    } else {
                        logWarn_ACU('[TavernStorage] 插件模式：getContext().extensionSettings 为空');
                    }
                    if (typeof ctx.saveSettingsDebounced === 'function') {
                        tavernSaveSettingsFn_ACU = ctx.saveSettingsDebounced;
                        tavernSaveSettingsDirect_ACU = false;
                        logDebug_ACU('[TavernStorage] 插件模式：saveSettingsDebounced 获取成功');
                    } else {
                        logWarn_ACU('[TavernStorage] 插件模式：getContext().saveSettingsDebounced 不是函数');
                    }
                } else {
                    logWarn_ACU('[TavernStorage] 插件模式：getContext() 返回空值');
                }
            } else {
                logWarn_ACU('[TavernStorage] 插件模式：SillyTavern.getContext 不可用');
            }
        } catch (e) {
            logError_ACU('[TavernStorage] 插件模式：调用 getContext() 失败:', e);
        }

        logDebug_ACU(`[TavernStorage] 插件模式初始化完成: settings=${!!tavernExtensionSettingsRoot_ACU}, save=${!!tavernSaveSettingsFn_ACU}`);
        return !!tavernExtensionSettingsRoot_ACU;
    }

    // ── 油猴脚本模式（原有逻辑）──
    tryReadBridgeFromTop_ACU();
    try {
        if (typeof (topLevelWindow_ACU as any).saveSettingsDebounced === 'function') { tavernSaveSettingsFn_ACU = (topLevelWindow_ACU as any).saveSettingsDebounced; tavernSaveSettingsDirect_ACU = false; }
        else if (typeof (window as any).saveSettingsDebounced === 'function') { tavernSaveSettingsFn_ACU = (window as any).saveSettingsDebounced; tavernSaveSettingsDirect_ACU = false; }
        else if (typeof (topLevelWindow_ACU as any).saveSettings === 'function') { tavernSaveSettingsFn_ACU = (topLevelWindow_ACU as any).saveSettings; tavernSaveSettingsDirect_ACU = true; }
        else if (typeof (window as any).saveSettings === 'function') { tavernSaveSettingsFn_ACU = (window as any).saveSettings; tavernSaveSettingsDirect_ACU = true; }
    } catch (e) { /* ignore */ }

    tryReadBridgeFromTop_ACU();
    if (!tavernExtensionSettingsRoot_ACU) {
        await injectTavernBridgeIntoTopWindow_ACU();
        for (let i = 0; i < 40 && !tavernExtensionSettingsRoot_ACU; i++) {
            tryReadBridgeFromTop_ACU();
            if (tavernExtensionSettingsRoot_ACU) break;
            await sleep_ACU(50);
        }
    }

    try {
        const mod = await import('./script.js' as any);
        if (mod) {
            if (typeof mod.saveSettingsDebounced === 'function') { tavernSaveSettingsFn_ACU = mod.saveSettingsDebounced; tavernSaveSettingsDirect_ACU = false; }
            else if (typeof mod.saveSettings === 'function') { tavernSaveSettingsFn_ACU = mod.saveSettings; tavernSaveSettingsDirect_ACU = true; }
        }
    } catch (e) { /* ignore */ }
    try {
        const ext = await import('./scripts/extensions.js' as any);
        if (ext && ext.extension_settings) {
            tavernExtensionSettingsRoot_ACU = ext.extension_settings;
        }
    } catch (e) { /* ignore */ }
    // ── userscript 路径：标记 bridge 初始化已完成（无论是否成功获取 root）──
    _tavernBridgeInitCompleted_ACU = true;
    return !!tavernExtensionSettingsRoot_ACU;
}

function getTavernSettingsRoot_ACU(): any {
    tryReadBridgeFromTop_ACU();
    const root = tavernExtensionSettingsRoot_ACU;
    if (!root) {
        // ── 插件模式：保持原有行为（bridge 在 waitForTavernHelper 中已确保就绪）──
        if (isExtensionMode()) {
            logWarn_ACU('[TavernStorage] 酒馆设置根对象不可用, 返回 null');
            return null;
        }
        // ── userscript 模式：bridge 初始化未完成时安静降级，完成后只告警一次 ──
        if (!_tavernBridgeInitCompleted_ACU) {
            // bridge 还在初始化中，不打印任何告警，安静返回 null 让调用方走 IndexedDB/localStorage 回退
            return null;
        }
        // bridge 初始化已完成但仍拿不到 root → 只告警一次
        if (!_tavernRootUnavailableWarnReported_ACU) {
            _tavernRootUnavailableWarnReported_ACU = true;
            logWarn_ACU('[TavernStorage] 酒馆设置根对象不可用, 返回 null（后续将使用 IndexedDB/localStorage 降级存储）');
        }
        return null;
    }
    // root 可用 → 如果之前标记过不可用，清除标记以便后续状态变化能重新报告
    if (_tavernRootUnavailableWarnReported_ACU) {
        _tavernRootUnavailableWarnReported_ACU = false;
        logDebug_ACU('[TavernStorage] 酒馆设置根对象已恢复可用');
    }
    return root;
}

/**
 * 只读读取插件命名空间：缺失时返回 null，绝不修改宿主 `extensionSettings` 根对象（不挂 `__userscripts`）。
 * 读路径（getItem / keys / writtenAt 读取 / 快照导出）必须调用本函数，避免加载期污染宿主对象。
 */
export function readTavernSettingsNamespace_ACU(): Record<string, any> | null {
    const root = getTavernSettingsRoot_ACU();
    if (!root) return null;
    const userscripts = root.__userscripts;
    if (!userscripts || typeof userscripts !== 'object') return null;
    const ns = userscripts[TAVERN_SETTINGS_NAMESPACE_ACU];
    if (!ns || typeof ns !== 'object') return null;
    return ns;
}

/**
 * 写入路径获取插件命名空间：仅在确实需要写入/回填时才按需创建 `root.__userscripts[NS]`。
 */
export function getTavernSettingsNamespace_ACU(): any {
    const root = getTavernSettingsRoot_ACU();
    if (!root) return null;
    if (!root.__userscripts) root.__userscripts = {};
    if (!root.__userscripts[TAVERN_SETTINGS_NAMESPACE_ACU]) root.__userscripts[TAVERN_SETTINGS_NAMESPACE_ACU] = {};
    return root.__userscripts[TAVERN_SETTINGS_NAMESPACE_ACU];
}

/** 读取命名空间快照中的写入标记；缺失或无效时为 0。 */
export function readSettingsWrittenAt_ACU(entries: any): number {
    const raw = entries && typeof entries === 'object' ? entries[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU] : undefined;
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 0;
}

function stampTavernSettingsWrittenAt_ACU(): void {
    if (!tavernExtensionSettingsRoot_ACU) return;
    const ns = getTavernSettingsNamespace_ACU();
    if (!ns || typeof ns !== 'object') return;
    const previous = readSettingsWrittenAt_ACU(ns);
    if (loadedSettingsWrittenAt_ACU === null) loadedSettingsWrittenAt_ACU = previous;
    ns[TAVERN_SETTINGS_WRITTEN_AT_KEY_ACU] = Math.max(Date.now(), previous + 1);
}

/** 宿主从磁盘加载的写入标记：本会话首次写入前捕获；尚未写入时只读当前命名空间；酒馆设置不可用时为 null。 */
export function getLoadedTavernSettingsWrittenAt_ACU(): number | null {
    if (loadedSettingsWrittenAt_ACU !== null) return loadedSettingsWrittenAt_ACU;
    if (!tavernExtensionSettingsRoot_ACU) tryReadBridgeFromTop_ACU();
    if (!tavernExtensionSettingsRoot_ACU) return null;
    const ns = readTavernSettingsNamespace_ACU();
    return ns && typeof ns === 'object' ? readSettingsWrittenAt_ACU(ns) : 0;
}

/** 请求宿主保存设置并登记写入，返回写入序号；确认结果见 settings-save-confirm。 */
export function persistTavernSettings_ACU(): number {
    try {
        tryReadBridgeFromTop_ACU();
        stampTavernSettingsWrittenAt_ACU();
        const hostWindow = topLevelWindow_ACU as any;
        const localWindow: any = typeof window !== 'undefined' ? window : {};
        let save: (() => void) | null = null;
        let direct = false;
        if (typeof tavernSaveSettingsFn_ACU === 'function') {
            const fn = tavernSaveSettingsFn_ACU;
            save = () => { fn(); };
            direct = tavernSaveSettingsDirect_ACU;
        } else if (typeof hostWindow.saveSettingsDebounced === 'function') {
            save = () => { hostWindow.saveSettingsDebounced(); };
        } else if (typeof localWindow.saveSettingsDebounced === 'function') {
            save = () => { localWindow.saveSettingsDebounced(); };
        } else if (typeof hostWindow.saveSettings === 'function') {
            save = () => { hostWindow.saveSettings(); };
            direct = true;
        } else if (typeof localWindow.saveSettings === 'function') {
            save = () => { localWindow.saveSettings(); };
            direct = true;
        }
        if (!save) {
            logError_ACU('[TavernStorage] 找不到任何可用的 saveSettings 函数');
            return noteSettingsWriteFailed_ACU();
        }
        save();
        return noteSettingsWrite_ACU({ direct, resave: save });
    } catch (e) {
        logError_ACU('[TavernStorage] 持久化到酒馆设置失败, 回退到内存模式:', e);
        return noteSettingsWriteFailed_ACU();
    }
}

// ── IndexedDB 配置缓存 ──
export const CONFIG_IDB_DB_NAME_ACU = `${SCRIPT_ID_PREFIX_ACU}_config_v1`;
export const CONFIG_IDB_STORE_NAME_ACU = 'kv';
export let configIdbPromise_ACU: Promise<any> | null = null;
export const configIdbCache_ACU = new Map<string, any>();
export const configIdbDeletedKeys_ACU = new Set<string>();
const configIdbPendingSyncKeys_ACU = new Set<string>();
// 等待确认期间，下一次读取也可能失败。保留历次已抢救值，不向普通配置读取暴露部分结果。
const configIdbRescued_ACU = new Map<string, any>();
export let configIdbCacheLoaded_ACU = false;
// 仅本页成功重建过的副本可能包含刚抢救的值；正常打开和重试读取成功都不置位。
export let configIdbRebuilt_ACU = false;
export let configIdbCacheLoadingPromise_ACU: Promise<void> | null = null;
export let configIdbCacheLoadFailed_ACU = false;
export let configIdbCacheLastError_ACU: { stage: 'idb_open' | 'idb_cursor'; causeName?: string } | null = null;
export let pendingSettingsReloadFromIdb_ACU = false;

export type ConfigIdbWriteFailureEvent_ACU = {
    operation: 'set' | 'delete' | 'flush';
    causeName: string;
};

export type ConfigIdbSalvage_ACU = { readable: Map<string, any>; unreadable: string[] };
type DecideRepair_ACU = (salvage: ConfigIdbSalvage_ACU | null) => Promise<boolean>;
export type ConfigIdbStatusHandlers_ACU = {
    onReadFailure?: DecideRepair_ACU;
    onRebuildFailure?: () => void;
    onRebuilt?: () => void;
    onWriteFailure?: (event: ConfigIdbWriteFailureEvent_ACU) => void;
    onRecovered?: () => void;
};

let _configIdbStatusHandlers_ACU: ConfigIdbStatusHandlers_ACU | null = null;

/** 由 service 层注册本地副本状态回调（data 层不直接依赖界面或通知汇流口）。 */
export function setConfigIdbStatusHandlers_ACU(handlers: ConfigIdbStatusHandlers_ACU | null): void {
    _configIdbStatusHandlers_ACU = handlers;
}

function notifyConfigIdbWriteFailure_ACU(operation: 'set' | 'delete' | 'flush', causeName: string): void {
    const handler = _configIdbStatusHandlers_ACU?.onWriteFailure;
    if (typeof handler !== 'function') return;
    try {
        handler({ operation, causeName });
    } catch (e) {
        logWarn_ACU(`[TavernStorage] 本地副本写入失败回调异常 (cause=${extractSafeErrorName_ACU(e) || 'Error'})`);
    }
}

function notifyConfigIdbRecovered_ACU(): void {
    const handler = _configIdbStatusHandlers_ACU?.onRecovered;
    if (typeof handler !== 'function') return;
    try {
        handler();
    } catch (e) {
        logWarn_ACU(`[TavernStorage] 本地副本恢复回调异常 (cause=${extractSafeErrorName_ACU(e) || 'Error'})`);
    }
}

export function isConfigIdbCacheLoadFailed_ACU(): boolean {
    return configIdbCacheLoadFailed_ACU;
}

export function getConfigIdbCacheLastError_ACU(): { stage: 'idb_open' | 'idb_cursor'; causeName?: string } | null {
    return configIdbCacheLastError_ACU ? { ...configIdbCacheLastError_ACU } : null;
}

export function openConfigDb_ACU(): Promise<any> {
    if (!isIndexedDbAvailable_ACU()) return Promise.resolve(null);
    if (configIdbPromise_ACU) return configIdbPromise_ACU;
    const pending = new Promise((resolve, reject) => {
        try {
            const req = (topLevelWindow_ACU as any).indexedDB.open(CONFIG_IDB_DB_NAME_ACU, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(CONFIG_IDB_STORE_NAME_ACU)) {
                    db.createObjectStore(CONFIG_IDB_STORE_NAME_ACU);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
        } catch (e) {
            reject(e);
        }
    });
    const tracked = pending.catch((err) => {
        if (configIdbPromise_ACU === tracked) configIdbPromise_ACU = null;
        throw err;
    });
    configIdbPromise_ACU = tracked;
    return tracked;
}

async function flushPendingConfigIdbWrites_ACU(db: any): Promise<boolean> {
    if (!db || configIdbPendingSyncKeys_ACU.size === 0) return true;
    let flushed = true;
    const keys = [...configIdbPendingSyncKeys_ACU];
    configIdbPendingSyncKeys_ACU.clear();
    for (const key of keys) {
        try {
            if (configIdbDeletedKeys_ACU.has(key)) {
                const tx = db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readwrite');
                await idbWriteRequest_ACU(tx, t => t.objectStore(CONFIG_IDB_STORE_NAME_ACU).delete(key));
            } else if (configIdbCache_ACU.has(key)) {
                const value = configIdbCache_ACU.get(key);
                const tx = db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readwrite');
                await idbWriteRequest_ACU(tx, t => t.objectStore(CONFIG_IDB_STORE_NAME_ACU).put(value, key));
            }
        } catch (e) {
            const causeName = extractSafeErrorName_ACU(e) || 'Error';
            logError_ACU(`[TavernStorage] IndexedDB 配置回补同步失败 (cause=${causeName})`);
            flushed = false;
            configIdbPendingSyncKeys_ACU.add(key);
            notifyConfigIdbWriteFailure_ACU('flush', causeName);
        }
    }
    return flushed;
}

function closeConfigDb_ACU(db: IDBDatabase): void {
    configIdbPromise_ACU = null;
    db?.close?.();
}

function readConfigIdbCache_ACU(): Promise<void> {
    return new Promise<void>(async (resolve) => {
        let db: any;
        let stage: 'idb_open' | 'idb_cursor' = 'idb_open';
        const failLoad = (err: unknown, failStage: 'idb_open' | 'idb_cursor') => {
            const causeName = extractSafeErrorName_ACU(err);
            logError_ACU(`[TavernStorage] IndexedDB 配置缓存加载失败 (stage=${failStage}${causeName ? `, cause=${causeName}` : ''})`);
            configIdbCacheLastError_ACU = { stage: failStage, ...(causeName ? { causeName } : {}) };
            configIdbCacheLoadFailed_ACU = true;
            configIdbCacheLoaded_ACU = false;
            closeConfigDb_ACU(db);
            resolve();
        };
        try {
            db = await openConfigDb_ACU();
            if (!db) {
                configIdbCacheLoaded_ACU = true;
                configIdbCacheLoadFailed_ACU = false;
                configIdbCacheLastError_ACU = null;
                resolve();
                return;
            }
            stage = 'idb_cursor';
            const staged = new Map<string, any>();
            let settled = false;
            const settleOnce = (fn: () => void) => {
                if (settled) return;
                settled = true;
                fn();
            };
            const tx = db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readonly');
            const store = tx.objectStore(CONFIG_IDB_STORE_NAME_ACU);
            const req = store.openCursor();
            req.onsuccess = () => {
                const cursor = req.result;
                if (cursor) {
                    const key = cursor.key as string;
                    staged.set(key, cursor.value);
                    cursor.continue();
                } else {
                    settleOnce(() => {
                        const wasFailed = configIdbCacheLoadFailed_ACU;
                        // 仅在游标完整读完后合并；跳过已被删除或本地写入更新过的键，防止旧值覆盖新值。
                        for (const [key, value] of staged.entries()) {
                            if (!configIdbDeletedKeys_ACU.has(key) && !configIdbCache_ACU.has(key)) {
                                configIdbCache_ACU.set(key, value);
                            }
                        }
                        configIdbCacheLoadFailed_ACU = false;
                        configIdbCacheLastError_ACU = null;
                        configIdbCacheLoaded_ACU = true;
                        configIdbRescued_ACU.clear();
                        if (wasFailed) notifyConfigIdbRecovered_ACU();
                        void flushPendingConfigIdbWrites_ACU(db).then(() => resolve());
                    });
                }
            };
            req.onerror = () => {
                settleOnce(() => failLoad(req.error, 'idb_cursor'));
            };
            if (tx && typeof tx === 'object') {
                tx.onerror = () => settleOnce(() => failLoad(tx.error, 'idb_cursor'));
                tx.onabort = () => settleOnce(() => failLoad(tx.error || new Error('TransactionAborted'), 'idb_cursor'));
            }
        } catch (e) {
            failLoad(e, stage);
        }
    });
}

/** 每个键独立事务，避免丢失 blob 导致整批中止。 */
async function salvageConfigIdb_ACU(): Promise<ConfigIdbSalvage_ACU | null> {
    let db: any;
    try {
        db = await openConfigDb_ACU();
        const store = () => db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readonly').objectStore(CONFIG_IDB_STORE_NAME_ACU);
        const keys = await idbRequestToPromise_ACU(store().getAllKeys());
        if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string')) return null;
        const readable = new Map<string, any>();
        const unreadable: string[] = [];
        for (const key of keys) {
            try {
                readable.set(key, await idbRequestToPromise_ACU(store().get(key)));
            } catch {
                unreadable.push(key);
            }
        }
        return { readable, unreadable };
    } catch {
        return null;
    } finally {
        closeConfigDb_ACU(db);
    }
}

/** 删除成功后才回填。失败期间的本地修改（含删除）优先，直到重读成功才开放直接写入。 */
async function refillConfigIdb_ACU(entries: Map<string, any>): Promise<void> {
    for (const [key, value] of entries) {
        if (configIdbPendingSyncKeys_ACU.has(key) || configIdbDeletedKeys_ACU.has(key)) continue;
        configIdbCache_ACU.set(key, value);
        configIdbPendingSyncKeys_ACU.add(key);
    }
    const db = await openConfigDb_ACU();
    if (!db) throw new Error('IndexedDB unavailable');
    if (!await flushPendingConfigIdbWrites_ACU(db)) {
        closeConfigDb_ACU(db);
        throw new Error('IndexedDB refill failed');
    }
    await readConfigIdbCache_ACU();
    if (configIdbCacheLoadFailed_ACU) throw new Error('IndexedDB reload failed');
    configIdbRebuilt_ACU = true;
    _configIdbStatusHandlers_ACU?.onRebuilt?.();
}

// blocked 不是取消；不能再次排队打开或删除。其他页面关闭后原请求仍负责回填。
let configIdbDeleteRequest_ACU: IDBOpenDBRequest | null = null;

function rebuildConfigIdb_ACU(): Promise<void> {
    const entries = new Map(configIdbRescued_ACU);
    const ns = readTavernSettingsNamespace_ACU();
    if (ns) for (const [key, value] of Object.entries(ns)) {
        if (value != null) entries.set(key, value);
    }
    return new Promise<void>((resolve, reject) => {
        const request: IDBOpenDBRequest = (topLevelWindow_ACU as any).indexedDB.deleteDatabase(CONFIG_IDB_DB_NAME_ACU);
        configIdbDeleteRequest_ACU = request;
        request.onblocked = () => reject(new Error('IndexedDB blocked'));
        request.onerror = () => {
            configIdbDeleteRequest_ACU = null;
            reject(request.error);
        };
        request.onsuccess = () => {
            void refillConfigIdb_ACU(entries).catch(() => {
                _configIdbStatusHandlers_ACU?.onRebuildFailure?.();
            }).finally(() => {
                configIdbDeleteRequest_ACU = null;
                resolve();
            });
        };
    });
}

export function loadConfigIdbCache_ACU(options: { retry?: boolean; decideRepair?: DecideRepair_ACU } = {}): Promise<void> {
    const retry = options.retry === true;
    if (configIdbCacheLoadingPromise_ACU) return configIdbCacheLoadingPromise_ACU;
    if (configIdbDeleteRequest_ACU) return Promise.resolve();
    if (configIdbCacheLoaded_ACU && !configIdbCacheLoadFailed_ACU) return Promise.resolve();
    if (configIdbCacheLoadFailed_ACU && !retry) return Promise.resolve();
    if (!isIndexedDbAvailable_ACU()) {
        configIdbCacheLoaded_ACU = true;
        configIdbCacheLoadFailed_ACU = false;
        configIdbCacheLastError_ACU = null;
        return Promise.resolve();
    }
    const loadingPromise = (async () => {
        await readConfigIdbCache_ACU();
        if (configIdbCacheLoadFailed_ACU && !retry) await readConfigIdbCache_ACU();
        const decide = options.decideRepair ?? _configIdbStatusHandlers_ACU?.onReadFailure;
        if (!configIdbCacheLoadFailed_ACU || !decide) return;
        const salvage = await salvageConfigIdb_ACU();
        if (salvage) for (const [key, value] of salvage.readable) configIdbRescued_ACU.set(key, value);
        try {
            if (!await decide(salvage)) return;
        } catch (error) {
            // 无法核实酒馆内容时不能删除，保留原读失败状态并允许手动重试。
            logWarn_ACU(`[TavernStorage] 无法确认酒馆配置 (cause=${extractSafeErrorName_ACU(error) || 'Error'})`);
            _configIdbStatusHandlers_ACU?.onRebuildFailure?.();
            return;
        }
        try {
            await rebuildConfigIdb_ACU();
        } catch {
            _configIdbStatusHandlers_ACU?.onRebuildFailure?.();
        }
    })().finally(() => {
        if (configIdbCacheLoadingPromise_ACU === loadingPromise) {
            configIdbCacheLoadingPromise_ACU = null;
        }
    });
    configIdbCacheLoadingPromise_ACU = loadingPromise;
    return loadingPromise;
}

export function ensureConfigIdbCacheLoaded_ACU(): Promise<void> {
    return loadConfigIdbCache_ACU();
}

/** 显式重试打开并加载 IndexedDB 配置缓存；同一时间只执行一次。 */
export async function retryConfigIdbCacheLoad_ACU(decideRepair?: DecideRepair_ACU): Promise<boolean> {
    await loadConfigIdbCache_ACU({ retry: true, decideRepair });
    return configIdbCacheLoaded_ACU && !configIdbCacheLoadFailed_ACU;
}

export function configIdbGetCached_ACU(key: string): any {
    return configIdbCache_ACU.has(key) ? configIdbCache_ACU.get(key) : null;
}

export async function configIdbSetCached_ACU(key: string, value: any): Promise<void> {
    configIdbCache_ACU.set(key, value);
    configIdbDeletedKeys_ACU.delete(key);
    if (!isIndexedDbAvailable_ACU()) return;
    if (configIdbCacheLoadFailed_ACU) {
        configIdbPendingSyncKeys_ACU.add(key);
        return;
    }
    try {
        const db = await openConfigDb_ACU();
        if (!db) return;
        const tx = db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readwrite');
        await idbWriteRequest_ACU(tx, t => t.objectStore(CONFIG_IDB_STORE_NAME_ACU).put(value, key));
    } catch (e) {
        const causeName = extractSafeErrorName_ACU(e) || 'Error';
        logError_ACU(`[TavernStorage] IndexedDB 配置 set 失败 (cause=${causeName})`);
        notifyConfigIdbWriteFailure_ACU('set', causeName);
    }
}

export async function configIdbRemoveCached_ACU(key: string): Promise<void> {
    configIdbCache_ACU.delete(key);
    configIdbDeletedKeys_ACU.add(key);
    if (!isIndexedDbAvailable_ACU()) return;
    if (configIdbCacheLoadFailed_ACU) {
        configIdbPendingSyncKeys_ACU.add(key);
        return;
    }
    try {
        const db = await openConfigDb_ACU();
        if (!db) return;
        const tx = db.transaction(CONFIG_IDB_STORE_NAME_ACU, 'readwrite');
        await idbWriteRequest_ACU(tx, t => t.objectStore(CONFIG_IDB_STORE_NAME_ACU).delete(key));
    } catch (e) {
        const causeName = extractSafeErrorName_ACU(e) || 'Error';
        logError_ACU(`[TavernStorage] IndexedDB 配置 delete 失败 (cause=${causeName})`);
        notifyConfigIdbWriteFailure_ACU('delete', causeName);
    }
}

export function getConfigStorage_ACU(): any {
    // 读路径绝不在宿主根对象上创建 __userscripts；只要宿主根对象可用即认定连接酒馆设置后端。
    const hasTavern = USE_TAVERN_SETTINGS_STORAGE_ACU && !!getTavernSettingsRoot_ACU();
    const throwIdbReadError = (key: string): never => {
        const stage = configIdbCacheLoadFailed_ACU
            ? (configIdbCacheLastError_ACU?.stage || 'idb_read')
            : 'idb_pending';
        throw new ConfigStorageReadError_ACU(key, 'read_failed', {
            stage,
            causeName: configIdbCacheLoadFailed_ACU ? configIdbCacheLastError_ACU?.causeName : undefined,
        });
    };
    const missing = Symbol();
    const readHost = (key: string) => {
        const ns = hasTavern ? readTavernSettingsNamespace_ACU() : null;
        return ns && Object.prototype.hasOwnProperty.call(ns, key) ? ns[key] : missing;
    };
    const storage: any = {
        // 重建判断和重建后的首写核对不能把本地抢救值误认为酒馆已回填。
        getTavernItem: (key: string) => {
            const value = readHost(key);
            return value === missing ? null : value;
        },
        getItem: (key: string) => {
            const value = readHost(key);
            if (value !== missing) return value;
            // 缓存加载失败或仍未就绪不能作为键不存在的证据（也不能使用部分读取结果）。
            if (configIdbCacheLoadFailed_ACU || (!configIdbCacheLoaded_ACU && isIndexedDbAvailable_ACU())) {
                throwIdbReadError(key);
            }
            const cached = configIdbGetCached_ACU(key);
            if (cached !== null && typeof cached !== 'undefined') return cached;
            if (!FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU && storage_ACU?.getItem) return storage_ACU.getItem(key);
            return null;
        },
        setItem: (key: string, value: any) => {
            const v = String(value);
            if (hasTavern) {
                // 内存配置来自本地副本时写入酒馆设置，会用本地副本（无痕窗口里通常是默认值）覆盖服务端真实配置。
                if (_configLoadBackend_ACU === 'local') {
                    notifyConfigBackendStaleIfNeeded_ACU();
                    throw new ConfigStorageWriteBlockedError_ACU(key);
                }
                const ns = getTavernSettingsNamespace_ACU();
                if (ns) {
                    ns[key] = v;
                    persistTavernSettings_ACU();
                }
            } else if (!FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU && storage_ACU?.setItem) {
                storage_ACU.setItem(key, v);
            }
            void configIdbSetCached_ACU(key, v);
        },
        removeItem: (key: string) => {
            if (hasTavern) {
                if (_configLoadBackend_ACU === 'local') {
                    notifyConfigBackendStaleIfNeeded_ACU();
                    throw new ConfigStorageWriteBlockedError_ACU(key);
                }
                const ns = readTavernSettingsNamespace_ACU();
                if (ns && Object.prototype.hasOwnProperty.call(ns, key)) {
                    delete ns[key];
                    persistTavernSettings_ACU();
                }
            } else if (!FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU && storage_ACU?.removeItem) {
                storage_ACU.removeItem(key);
            }
            void configIdbRemoveCached_ACU(key);
        },
        _isTavern: hasTavern,
    };
    /** 酒馆模式下内容未变且没有未落盘写入时跳过，避免加载期重复请求宿主保存；未落盘时照常写入以便重试。 */
    storage.setItemIfChanged = (key: string, value: any): boolean => {
        const v = String(value);
        const ns = hasTavern ? readTavernSettingsNamespace_ACU() : null;
        if (ns && Object.prototype.hasOwnProperty.call(ns, key) && ns[key] === v) {
            const state = getSettingsPersistenceState_ACU();
            if (state === 'confirmed' || state === 'pending') return false;
        }
        storage.setItem(key, v);
        return true;
    };
    /** 列出配置键，与 getItem 同口径：宿主命名空间 ∪ 已加载的本地镜像；镜像未就绪或加载失败时不能证明键不存在。 */
    storage.keys = (): string[] => {
        if (configIdbCacheLoadFailed_ACU || (!configIdbCacheLoaded_ACU && isIndexedDbAvailable_ACU())) {
            throwIdbReadError('keys');
        }
        const ns = hasTavern ? readTavernSettingsNamespace_ACU() : null;
        const keys = new Set<string>(ns ? Object.keys(ns) : []);
        for (const key of configIdbCache_ACU.keys()) {
            if (!configIdbDeletedKeys_ACU.has(key)) keys.add(key);
        }
        return [...keys];
    };
    return storage;
}

export function migrateKeyToTavernStorageIfNeeded_ACU(key: string): boolean {
    const store = getConfigStorage_ACU();
    if (!store || !store._isTavern) return false;
    const cur = store.getItem(key);
    if (cur !== null && typeof cur !== 'undefined') return false;
    if (!ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU || !legacyLocalStorage_ACU) return false;
    const legacy = legacyLocalStorage_ACU.getItem(key);
    if (legacy !== null && typeof legacy !== 'undefined') {
        store.setItem(key, legacy);
        try { legacyLocalStorage_ACU.removeItem(key); } catch (e) { /* ignore */ }
        return true;
    }
    return false;
}

export function _set_pendingSettingsReloadFromIdb_ACU(v: any) { pendingSettingsReloadFromIdb_ACU = v; }

/** 测试用：重置模块级状态变量 */
export function _resetTavernStorageState_ACU(): void {
    tavernExtensionSettingsRoot_ACU = null;
    tavernSaveSettingsFn_ACU = null;
    tavernSaveSettingsDirect_ACU = false;
    loadedSettingsWrittenAt_ACU = null;
    tavernBridgeErrorReported_ACU = false;
    _tavernBridgeInitCompleted_ACU = false;
    _tavernRootUnavailableWarnReported_ACU = false;
    _tavernBridgeInitPromise_ACU = null;
    _tavernBridgeInitSettled_ACU = false;
    _configLoadBackend_ACU = null;
    _configBackendStaleNotified_ACU = false;
    _configBackendStaleHandler_ACU = null;
    configIdbPromise_ACU = null;
    configIdbCacheLoaded_ACU = false;
    configIdbRebuilt_ACU = false;
    configIdbCacheLoadingPromise_ACU = null;
    configIdbDeleteRequest_ACU = null;
    configIdbCacheLoadFailed_ACU = false;
    configIdbCacheLastError_ACU = null;
    pendingSettingsReloadFromIdb_ACU = false;
    configIdbRescued_ACU.clear();
    configIdbPendingSyncKeys_ACU.clear();
}