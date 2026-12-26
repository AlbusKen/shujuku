/**
 * tests/integration/config-read-reliability.test.ts
 * 步骤 1（J）配置读取可靠性端到端集成测试：
 * 使用真实 tavern-storage + profile-repo + isolation-repo + settings-load-readiness +
 * settings-service + template-preset-service + reset-defaults-service + chat-scope-sheet +
 * log-error-hints，仅在宿主边界模拟 indexedDB / SillyTavern extension_settings / chat-gateway。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockTopLevelWindow,
  mockIsIndexedDbAvailable,
  mockChatState,
  mockSaveChatToHost,
  mockToastr,
  mockLoadOrCreateTable,
  mockRefreshMerged,
  mockVisState,
} = vi.hoisted(() => ({
  mockTopLevelWindow: {} as any,
  mockIsIndexedDbAvailable: vi.fn(() => true),
  mockChatState: {
    chat: [] as any[],
  },
  mockSaveChatToHost: vi.fn(async () => undefined),
  mockToastr: vi.fn(),
  mockLoadOrCreateTable: vi.fn(async () => ({ ok: true })),
  mockRefreshMerged: vi.fn(async () => ({ ok: true })),
  mockVisState: {
    tempData: null as any,
    pendingDataOps: [],
    currentSheetKey: 'sheet_0',
  } as any,
}));

vi.mock('../../src/shared/env', () => ({
  topLevelWindow_ACU: mockTopLevelWindow,
  FORBID_BROWSER_LOCAL_STORAGE_FOR_CONFIG_ACU: true,
  ALLOW_LEGACY_LOCALSTORAGE_MIGRATION_ACU: false,
  legacyLocalStorage_ACU: null,
  storage_ACU: null,
}));

vi.mock('../../src/shared/runtime-env', () => ({
  isExtensionMode: () => false,
}));

vi.mock('../../src/shared/idb-import-temp', () => ({
  isIndexedDbAvailable_ACU: mockIsIndexedDbAvailable,
  idbWriteRequest_ACU: vi.fn(async (_tx: any, fn: (tx: any) => any) => {
    const req = fn(_tx);
    return req?.result;
  }),
  idbRequestToPromise_ACU: vi.fn((req: any) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  })),
}));

vi.mock('../../src/data/gateways/chat-gateway', () => ({
  getChatArray_ACU: () => mockChatState.chat,
  saveChatToHost_ACU: mockSaveChatToHost,
}));

vi.mock('../../src/service/chat/chat-service', () => ({
  getChatArray_ACU: () => mockChatState.chat,
  saveChatToHost_ACU: mockSaveChatToHost,
}));

vi.mock('../../src/data/storage/chat-history', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/data/storage/chat-history')>(),
  getActiveChatStorageIdentity_ACU: () => 'chat-reliability-1',
}));

vi.mock('../../src/service/table/table-service', () => ({
  loadOrCreateJsonTableFromChatHistory_ACU: mockLoadOrCreateTable,
}));

vi.mock('../../src/service/worldbook/pipeline', () => ({
  refreshMergedDataAndNotify_ACU: mockRefreshMerged,
  updateReadableLorebookEntry_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/presentation/components/pipeline-ui-helpers', () => ({
  refreshMergedDataAndNotifyWithUI_ACU: vi.fn(async () => undefined),
}));

vi.mock('../../src/presentation/theme/toast', () => ({
  showToastr_ACU: mockToastr,
}));

vi.mock('../../src/presentation/pages/visualizer', () => ({
  _acuVisState: mockVisState,
}));

vi.mock('../../src/presentation/pages/visualizer-sidebar', () => ({
  getOrderedSheetKeys_ACU: () => Object.keys(mockVisState.tempData || {}).filter((k: string) => k.startsWith('sheet_')),
}));

vi.mock('../../src/presentation/state/ui-refs', () => ({
  $popupInstance_ACU: null,
}));

vi.mock('../../src/presentation/window/window-system', () => ({
  closeACUWindow: vi.fn(),
}));

vi.mock('../../src/presentation/components/template-preset-ui', () => ({
  loadTemplatePresetSelect_ACU: vi.fn(),
}));

vi.mock('../../src/presentation/components/update-status-display', () => ({
  updateCardUpdateStatusDisplay_ACU: vi.fn(),
}));

vi.mock('../../src/service/table/storage-mode', () => ({
  isSqliteMode: () => false,
  getCurrentStorageMode: () => 'native',
}));

vi.mock('../../src/service/table/table-storage-strategy', () => ({
  reloadStorageProvider: vi.fn(async () => undefined),
  didSqliteFallbackAfterReload_ACU: () => false,
}));

vi.mock('../../src/service/fill-mode/fill-mode-gate', () => ({
  isVectorPipelineEnabledForCurrentChat_ACU: () => false,
}));

vi.mock('../../src/service/settings/character-scope', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/service/settings/character-scope')>(),
  getCurrentCharacterScopeKey_ACU: () => 'char_default',
  resolveCurrentCharacterScope_ACU: () => ({ key: 'char_default', reliable: true }),
}));

import {
  STORAGE_KEY_ALL_SETTINGS_ACU,
  STORAGE_KEY_CUSTOM_TEMPLATE_ACU,
  STORAGE_KEY_GLOBAL_META_ACU,
  STORAGE_KEY_TEMPLATE_PRESETS_ACU,
  getProfileSettingsKey_ACU,
  getProfileTemplateKey_ACU,
} from '../../src/shared/data-constants';
import { TABLE_TEMPLATE_ACU, _set_TABLE_TEMPLATE_ACU } from '../../src/shared/defaults-json.js';
import { __resetNoticeHubForTests_ACU, getNoticeHubSnapshot_ACU, runNoticeTaskAction_ACU } from '../../src/shared/notice-hub';
import { installSettingsPersistenceNotice_ACU, _resetSettingsPersistenceNotice_ACU } from '../../src/presentation-v2/bootstrap/settings-persistence-notice';
const confirmRepair = vi.hoisted(() => vi.fn(async (_options: any) => false));
vi.mock('../../src/presentation-v2/stores/dialog-store', () => ({ useDialogStore: () => ({ confirm: confirmRepair }) }));
vi.mock('../../src/presentation-v2/bootstrap/mount', () => ({ getAcuV2PiniaForBridge: () => ({}) }));
vi.mock('../../src/presentation-v2/composables/useSettingsRescue', async () => ({
  settingsRescueCandidate_ACU: (await import('vue')).shallowRef(null),
  isSettingsRescueChecked_ACU: () => true,
  refreshSettingsRescueCandidate_ACU: vi.fn(),
}));
import {
  clearProfileTemplateReadFailed_ACU,
  isProfileTemplateReadFailed_ACU,
  setSettingsStorageReadyForSave_ACU,
} from '../../src/shared/settings-load-readiness';
import {
  TAVERN_BRIDGE_GLOBAL_KEY_ACU,
  TAVERN_SETTINGS_NAMESPACE_ACU,
  _resetTavernStorageState_ACU,
  configIdbCache_ACU,
  configIdbDeletedKeys_ACU,
  ensureConfigIdbCacheLoaded_ACU,
  getConfigStorage_ACU,
  initTavernSettingsBridge_ACU,
} from '../../src/data/storage/tavern-storage';
import * as tavernStorageModule from '../../src/data/storage/tavern-storage';
import { _resetSettingsSaveConfirm_ACU } from '../../src/data/storage/settings-save-confirm';
import { globalMeta_ACU } from '../../src/data/repositories/profile-repo';
import { settings_ACU } from '../../src/service/runtime/state-manager';
import * as settingsServiceModule from '../../src/service/settings/settings-service';
import {
  loadSettings_ACU,
  saveSettings_ACU,
} from '../../src/service/settings/settings-service';
import {
  applyTemplateSnapshotToScope_ACU,
  deleteTemplatePreset_ACU,
  getLastTemplatePresetsError_ACU,
  getTemplatePreset_ACU,
  listTemplatePresetNames_ACU,
  upsertTemplatePreset_ACU,
} from '../../src/service/template/template-preset-service';
import { getTemplateSheetKeys_ACU } from '../../src/service/template/chat-scope/chat-scope-sheet';
import { resetAllDefaults_ACU } from '../../src/service/table/reset-defaults-service';
import { saveVisualizerTemplateChanges_ACU } from '../../src/presentation/pages/visualizer-main-save';
import { resolveErrorTextHint } from '../../src/presentation-v2/composables/log-error-hints';

const VALID_TEMPLATE_A = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '用户真实模板A',
    content: [['row_id', '字段1']],
    sourceData: { ddl: 'CREATE TABLE t_a (row_id INTEGER PRIMARY KEY, f1 TEXT);' },
  },
});

const VALID_TEMPLATE_B = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '目标新模板B',
    content: [['row_id', '新列']],
    sourceData: { ddl: 'CREATE TABLE t_b (row_id INTEGER PRIMARY KEY, f2 TEXT);' },
  },
});

const VALID_TEMPLATE_NO_ORDER = JSON.stringify({
  mate: { type: 'chatSheets', version: 1, updateConfigUiSentinel: -1 },
  sheet_0: {
    name: '缺少排序编号表',
    content: [['row_id', '字段']],
    sourceData: { ddl: 'CREATE TABLE t_no (row_id INTEGER PRIMARY KEY, f TEXT);' },
  },
});

interface FakeIdbController {
  deleted: string[];
  connections: number;
  unreadable: Set<string>;
  failKeys?: boolean;
  transient?: boolean;
  deleteMode?: 'blocked' | 'error' | 'defer';
  finishDelete?: () => void;
  mode: 'open-throw' | 'open-error' | 'cursor-error' | 'cursor-partial-error' | 'ok';
  data: Map<string, string>;
  openCalls: number;
  errorName: string;
  deferOpen: boolean;
  releaseDeferredOpen: () => void;
  install: () => void;
}

function createFakeIdbController(initialEntries: Array<[string, string]> = []): FakeIdbController {
  let pendingOpenCallbacks: Array<() => void> = [];
  const controller: FakeIdbController = {
    deleted: [],
    connections: 0,
    unreadable: new Set(),
    mode: 'ok',
    data: new Map(initialEntries),
    openCalls: 0,
    errorName: 'InvalidStateError',
    deferOpen: false,
    releaseDeferredOpen() {
      const callbacks = pendingOpenCallbacks;
      pendingOpenCallbacks = [];
      for (const cb of callbacks) cb();
    },
    install() {
      const read = (result: unknown, fail = false) => {
        const req: any = { result };
        queueMicrotask(() => fail ? req.onerror() : req.onsuccess());
        return req;
      };
      mockTopLevelWindow.indexedDB = {
        deleteDatabase(name: string) {
          controller.deleted.push(name);
          const req: any = {};
          controller.finishDelete = () => {
            controller.mode = 'ok';
            controller.data.clear();
            controller.unreadable.clear();
            req.onsuccess();
          };
          queueMicrotask(() => {
            if (controller.connections || controller.deleteMode === 'blocked') req.onblocked();
            else if (controller.deleteMode === 'error') req.onerror();
            else if (!controller.deleteMode) controller.finishDelete!();
          });
          return req;
        },
        open: () => {
          controller.openCalls += 1;
          if (controller.transient && controller.openCalls === 2) controller.mode = 'ok';
          if (controller.mode === 'open-throw') {
            const err = new Error('sensitive-token-should-not-leak');
            err.name = controller.errorName;
            throw err;
          }
          const openReq: any = {};
          const schedule = (fn: () => void) => {
            if (controller.deferOpen) {
              pendingOpenCallbacks.push(fn);
            } else {
              queueMicrotask(fn);
            }
          };
          if (controller.mode === 'open-error') {
            schedule(() => {
              const err = new Error('open-failed-secret-raw');
              err.name = controller.errorName;
              openReq.error = err;
              openReq.onerror?.();
            });
            return openReq;
          }
          controller.connections++;
          const db = {
            close() { controller.connections--; },
            objectStoreNames: { contains: () => true },
            createObjectStore: vi.fn(),
            transaction: () => ({
              objectStore: () => ({
                getAllKeys: () => read([...controller.data.keys()], controller.failKeys),
                get: (key: string) => read(controller.data.get(key), controller.unreadable.has(key)),
                openCursor: () => {
                  const cursorReq: any = {};
                  const entries = [...controller.data.entries()];
                  let index = 0;
                  const emitNext = () => {
                    queueMicrotask(() => {
                      if (controller.mode === 'cursor-error') {
                        const err = new Error('cursor-secret-raw');
                        err.name = controller.errorName;
                        cursorReq.error = err;
                        cursorReq.onerror?.();
                        return;
                      }
                      if (controller.mode === 'cursor-partial-error' && index === 1) {
                        const err = new Error('cursor-mid-secret-raw');
                        err.name = controller.errorName;
                        cursorReq.error = err;
                        cursorReq.onerror?.();
                        return;
                      }
                      if (index < entries.length) {
                        const [key, value] = entries[index++];
                        cursorReq.result = {
                          key,
                          value,
                          continue: emitNext,
                        };
                        cursorReq.onsuccess?.();
                      } else {
                        cursorReq.result = null;
                        cursorReq.onsuccess?.();
                      }
                    });
                  };
                  emitNext();
                  return cursorReq;
                },
                put: (value: any, key: string) => {
                  controller.data.set(key, String(value));
                  return { result: key };
                },
                delete: (key: string) => {
                  controller.data.delete(key);
                  return { result: undefined };
                },
              }),
            }),
          };
          openReq.result = db;
          schedule(() => openReq.onsuccess?.());
          return openReq;
        },
      };
    },
  };
  return controller;
}

function setupTavernNamespace(entries: Record<string, string>) {
  const ns: Record<string, any> = { ...entries };
  const saveFn = vi.fn();
  mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
    extension_settings: {
      __userscripts: {
        [TAVERN_SETTINGS_NAMESPACE_ACU]: ns,
      },
    },
    saveSettingsDebounced: saveFn,
  };
  return { ns, saveFn };
}

function resetAllRuntimeState() {
  _resetSettingsPersistenceNotice_ACU();
  vi.clearAllMocks();
  Object.keys(mockTopLevelWindow).forEach((k) => delete mockTopLevelWindow[k]);
  configIdbCache_ACU.clear();
  configIdbDeletedKeys_ACU.clear();
  _resetTavernStorageState_ACU();
  settingsServiceModule._resetLocalConfigCacheNoticeStateForTests_ACU();
  _resetSettingsSaveConfirm_ACU();
  __resetNoticeHubForTests_ACU();
  clearProfileTemplateReadFailed_ACU();
  setSettingsStorageReadyForSave_ACU(false);
  mockIsIndexedDbAvailable.mockReturnValue(true);
  mockChatState.chat = [];
  mockVisState.tempData = null;
  mockVisState.pendingDataOps = [];
}

beforeEach(() => {
  resetAllRuntimeState();
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  resetAllRuntimeState();
});

describe('L1 配置副本重建', () => {
  const template = getProfileTemplateKey_ACU('');
  const profile = getProfileSettingsKey_ACU('');
  function prepare() {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: '{"migratedLegacySingleStore":true}',
      [profile]: '{"apiPresets":[]}', [template]: VALID_TEMPLATE_B,
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: '{"presets":{}}',
    });
    const idb = createFakeIdbController([[template, VALID_TEMPLATE_A], [profile, 'sensitive-token-should-not-leak']]);
    idb.mode = 'cursor-error';
    idb.install();
    installSettingsPersistenceNotice_ACU();
    return { ns, idb };
  }
  async function start() {
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    try { loadSettings_ACU(); } catch (e) { expect(settingsServiceModule.getSettingsReadFailure_ACU()).toBe(e); }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  function task() {
    const repairs = getNoticeHubSnapshot_ACU().tasks.filter(t => t.action?.label === '处理');
    expect(repairs).toHaveLength(1);
    expect(repairs[0].dismissible).toBe(false);
    return repairs[0];
  }
  async function confirm() {
    confirmRepair.mockResolvedValueOnce(true);
    await runNoticeTaskAction_ACU(task().id);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  it('完好副本：酒馆无旧版单份设置和模板时仍迁移本地内容', async () => {
    const { ns } = setupTavernNamespace({});
    const idb = createFakeIdbController([
      [STORAGE_KEY_ALL_SETTINGS_ACU, JSON.stringify({ dataIsolationCode: '', autoUpdateThreshold: 17 })],
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU, VALID_TEMPLATE_A],
    ]);
    idb.install();
    await start();
    expect(settings_ACU.autoUpdateThreshold).toBe(17);
    expect(JSON.parse(ns[profile]).autoUpdateThreshold).toBe(17);
    expect(JSON.parse(ns[template]).sheet_0.name).toBe('用户真实模板A');
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).migratedLegacySingleStore).toBe(true);
    expect(idb.data.has(STORAGE_KEY_ALL_SETTINGS_ACU)).toBe(false);
    expect(idb.data.has(STORAGE_KEY_CUSTOM_TEMPLATE_ACU)).toBe(false);
    expect(idb.openCalls).toBe(1);
    expect(idb.deleted).toEqual([]);
  });
  it.each([profile, STORAGE_KEY_GLOBAL_META_ACU])('完好副本：%s 只在本地时仍能升级和首次直接保存', async key => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({ migratedLegacySingleStore: true, plotEnabledGlobal: false }),
      [profile]: JSON.stringify({ autoUpdateThreshold: 23 }),
      [template]: VALID_TEMPLATE_A,
    });
    const idb = createFakeIdbController([[key, ns[key]]]);
    delete ns[key];
    idb.install();
    await start();
    expect(settings_ACU.autoUpdateThreshold).toBe(23);
    expect(globalMeta_ACU.plotEnabledGlobal).toBe(false);
    const upgraded = ns[key];
    settings_ACU.autoUpdateThreshold = 24;
    expect(saveSettings_ACU()).toMatchObject({ saved: true, storageType: 'tavern' });
    expect(upgraded).toBeDefined();
    expect(JSON.parse(ns[profile]).autoUpdateThreshold).toBe(24);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).plotEnabledGlobal).toBe(false);
    expect(idb.openCalls).toBe(1);
    expect(idb.deleted).toEqual([]);
  });
  it('完好副本：加载后本地才出现缺失的设置时，首写仍检查本地变化并重新加载', async () => {
    const { ns } = setupTavernNamespace({ [STORAGE_KEY_GLOBAL_META_ACU]: '{"migratedLegacySingleStore":true}' });
    createFakeIdbController().install();
    await start();
    expect(ns[profile]).toBeUndefined();
    await tavernStorageModule.configIdbSetCached_ACU(profile, '{"autoUpdateThreshold":37}');
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'server_conflict' });
    expect(settings_ACU.autoUpdateThreshold).toBe(37);
  });
  it('重建后本页仍核对服务器，刷新后按完好副本加载', async () => {
    const { ns, idb } = prepare();
    delete ns[profile];
    idb.data.set(profile, '{"autoUpdateThreshold":31}');
    await start();
    await confirm();
    expect(settingsServiceModule.getCurrentSettingsLoadBaseline_ACU()?.profileSettingsMissing).toBe(true);
    expect(ns[profile]).toBeUndefined();
    _resetTavernStorageState_ACU();
    configIdbCache_ACU.clear();
    await start();
    expect(settings_ACU.autoUpdateThreshold).toBe(31);
    expect(saveSettings_ACU()).toMatchObject({ saved: true, storageType: 'tavern' });
    expect(JSON.parse(ns[profile]).autoUpdateThreshold).toBe(31);
    expect(idb.deleted).toHaveLength(1);
  });
  it('重建失败后再点处理，校验不改未保存的全局配置或预设库错误状态', async () => {
    const { ns, idb } = prepare();
    idb.deleteMode = 'error';
    await start();
    expect(idb.deleted).toHaveLength(1);
    const before = globalMeta_ACU;
    const edited = !before.plotEnabledGlobal;
    before.plotEnabledGlobal = edited;
    const presets = ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU];
    ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU] = '{"presets":false}';
    listTemplatePresetNames_ACU();
    const previousError = getLastTemplatePresetsError_ACU();
    expect(previousError).not.toBeNull();
    ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU] = presets;
    const original = { ...ns };
    await runNoticeTaskAction_ACU(task().id);
    expect(idb.deleted).toHaveLength(2);
    expect.soft(globalMeta_ACU.plotEnabledGlobal).toBe(edited);
    expect.soft(getLastTemplatePresetsError_ACU()).toBe(previousError);
    expect(globalMeta_ACU === before).toBe(true);
    expect(ns).toEqual(original);
  });

  it('1 四项齐全，同名不可读键可以回填；刷新一次正常读取且无新提醒', async () => {
    const { ns, idb } = prepare();
    idb.unreadable.add(profile);
    await start();
    expect(idb.deleted).toEqual([tavernStorageModule.CONFIG_IDB_DB_NAME_ACU]);
    expect(idb.data.get(template)).toBe(ns[template]);
    expect(idb.data.get(STORAGE_KEY_TEMPLATE_PRESETS_ACU)).toBe(ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU]);
    expect(getNoticeHubSnapshot_ACU().notices.map(n => n.text).filter(t => t.includes('副本'))).toEqual([expect.stringContaining('已重建')]);
    expect(confirmRepair).not.toHaveBeenCalled();
    const opens = idb.openCalls;
    _resetTavernStorageState_ACU();
    configIdbCache_ACU.clear();
    __resetNoticeHubForTests_ACU();
    await start();
    expect(idb.openCalls).toBe(opens + 1);
    expect(getNoticeHubSnapshot_ACU().notices.filter(n => n.text.includes('副本'))).toHaveLength(0);
  });
  it('2 首次失败重试成功，不删除', async () => {
    const { idb } = prepare();
    idb.transient = true;
    await start();
    expect(idb.openCalls).toBe(2);
    expect(idb.deleted).toEqual([]);
    expect(tavernStorageModule.isConfigIdbCacheLoadFailed_ACU()).toBe(false);
  });
  it('3 缺模板时确认才清除，保留本地模板，已有设置以酒馆为准', async () => {
    const { ns, idb } = prepare();
    delete ns[template];
    await start();
    expect(idb.deleted).toEqual([]);
    expect(confirmRepair).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringMatching(/酒馆.*当前模板[\s\S]*只在本地.*当前模板/), confirmLabel: '清除并重建', cancelLabel: '暂不处理',
    }));
    expect(JSON.stringify(confirmRepair.mock.calls)).not.toMatch(/sensitive-token|用户真实模板A|终止/);
    await confirm();
    expect(idb.deleted).toHaveLength(1);
    expect(idb.data.get(template)).toBe(VALID_TEMPLATE_A);
    expect(idb.data.get(profile)).toBe(ns[profile]);
    expect(ns[template]).toBeUndefined();
    expect(TABLE_TEMPLATE_ACU).toContain('用户真实模板A');
    expect(isProfileTemplateReadFailed_ACU('')).toBe(false);
  });
  it.each([STORAGE_KEY_GLOBAL_META_ACU, profile])('4 酒馆缺 %s，确认前锁定，确认后首次保存核对服务器', async key => {
    const { ns, idb } = prepare();
    delete ns[key];
    idb.data.delete(key);
    await start();
    expect(saveSettings_ACU().saved).toBe(false);
    await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU();
    expect(idb.deleted).toEqual([]);
    await confirm();
    expect(idb.deleted).toHaveLength(1);
    expect(settingsServiceModule.isSettingsReadLocked_ACU()).toBe(false);
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    expect(ns[key]).toBeUndefined();
  });
  it.each([STORAGE_KEY_GLOBAL_META_ACU, profile])('4b 抢救的 %s 不能当作酒馆中已存在，不能跳过服务器核对', async key => {
    const { ns, idb } = prepare();
    idb.data.set(key, ns[key]);
    delete ns[key];
    const original = { ...ns };
    await start();
    await confirm();
    expect(idb.data.has(key)).toBe(true);
    expect(ns).toEqual(original);
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'settings_loading' });
    expect(ns).toEqual(original);
  });
  it.each([
    [STORAGE_KEY_GLOBAL_META_ACU, '{"isolationCodeList":false}'], [profile, '[]'],
    [template, 'not-json'], [STORAGE_KEY_TEMPLATE_PRESETS_ACU, '{"presets":false}'],
  ])('校验不通过的 %s 不允许自动重建', async (key, raw) => {
    const { ns, idb } = prepare();
    ns[key] = raw;
    await start();
    expect(idb.deleted).toEqual([]);
    expect(ns[key]).toBe(raw);
    expect(confirmRepair).toHaveBeenCalledOnce();
  });
  it('已列出可以保留的内容，在确认时列键失败仍要保留', async () => {
    const { ns, idb } = prepare();
    delete ns[template];
    await start();
    idb.failKeys = true;
    await confirm();
    expect(idb.data.get(template)).toBe(VALID_TEMPLATE_A);
    expect(TABLE_TEMPLATE_ACU).toContain('用户真实模板A');
  });
  it('5 只有本地有的不可读键也需要确认', async () => {
    const { idb } = prepare();
    idb.data.set(STORAGE_KEY_CUSTOM_TEMPLATE_ACU, 'secret');
    idb.unreadable.add(STORAGE_KEY_CUSTOM_TEMPLATE_ACU);
    await start();
    expect(idb.deleted).toEqual([]);
    expect(confirmRepair.mock.calls[0]?.[0].message).toMatch(/读不出.*旧版模板/);
  });
  it.each(['open', 'keys'])('6 %s 失败不能确认内容，不自动清除', async stage => {
    const { idb } = prepare();
    if (stage === 'open') idb.mode = 'open-error';
    else idb.failKeys = true;
    await start();
    expect(idb.deleted).toEqual([]);
    expect(confirmRepair.mock.calls[0]?.[0].message).toContain('无法确认');
  });
  it('7 暂不处理不再自动弹，仍能点击处理', async () => {
    const { ns, idb } = prepare();
    delete ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU];
    await start();
    expect(saveSettings_ACU().saved).toBe(true);
    await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU();
    loadSettings_ACU();
    expect(confirmRepair).toHaveBeenCalledTimes(1);
    await runNoticeTaskAction_ACU(task().id);
    expect(confirmRepair).toHaveBeenCalledTimes(2);
    expect(idb.deleted).toEqual([]);
  });
  it.each(['blocked', 'error'] as const)('8 删除 %s 不挂起，仍能保存到酒馆', async mode => {
    const { idb } = prepare();
    idb.deleteMode = mode;
    await start();
    expect(idb.deleted).toHaveLength(1);
    expect(task().detail).toContain('关闭其他酒馆页面');
    expect(tavernStorageModule.isConfigIdbCacheLoadFailed_ACU()).toBe(true);
    expect(saveSettings_ACU().saved).toBe(true);
  });
  it('9 删除进行中保存新设置，不被旧值覆盖', async () => {
    const { ns, idb } = prepare();
    idb.deleteMode = 'defer';
    await initTavernSettingsBridge_ACU();
    const loading = ensureConfigIdbCacheLoaded_ACU();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(idb.finishDelete).toBeDefined();
    loadSettings_ACU();
    settings_ACU.apiPresets.push({ name: '重建期间新增' });
    expect(saveSettings_ACU().saved).toBe(true);
    expect(getNoticeHubSnapshot_ACU().notices.some(n => n.text.includes('暂不可用'))).toBe(false);
    idb.finishDelete!();
    await loading;
    await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU();
    expect(idb.data.get(profile)).toContain('重建期间新增');
    expect(idb.data.get(profile)).toBe(ns[profile]);
  });
  it('blocked 后的再次保存不排队等待，原删除迟到成功仍回填最新设置', async () => {
    const { ns, idb } = prepare();
    idb.deleteMode = 'blocked';
    await start();
    await runNoticeTaskAction_ACU(task().id);
    expect(task().detail).toContain('关闭其他酒馆页面');
    settings_ACU.apiPresets.push({ name: '等待期间新预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU();
    expect(idb.deleted).toHaveLength(1);
    idb.finishDelete!();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(idb.data.get(profile)).toBe(ns[profile]);
    expect(idb.data.get(profile)).toContain('等待期间新预设');
    expect(getNoticeHubSnapshot_ACU().tasks.filter(t => t.action?.label === '处理')).toEqual([]);
  });
});

describe('步骤 1（J）配置读取可靠性：真实 tavern-storage + 真实仓储集成', () => {
  it.each(['open-error', 'cursor-error'] as const)(
    '场景 1：酒馆配置完整，IndexedDB %s 时设置正常加载、提示本地副本不可用、API 预设可保存且重载后仍在',
    async (idbMode) => {
      const { ns, saveFn } = setupTavernNamespace({
        [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
          version: 1,
          activeIsolationCode: '',
          isolationCodeList: [],
          migratedLegacySingleStore: true,
        }),
        [getProfileSettingsKey_ACU('')]: JSON.stringify({
          dataIsolationCode: '',
          apiPresets: [{ name: '旧预设', apiMode: 'custom', apiConfig: { model: 'gpt-old' } }],
        }),
        [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
      });

      const idb = createFakeIdbController();
      idb.mode = idbMode;
      idb.install();
      await initTavernSettingsBridge_ACU();
      await ensureConfigIdbCacheLoaded_ACU();

      expect(() => loadSettings_ACU()).not.toThrow();
      expect(settings_ACU.apiPresets).toEqual([
        expect.objectContaining({ name: '旧预设' }),
      ]);
      expect(getNoticeHubSnapshot_ACU().notices.some((n) => n.text.includes('本地') && n.text.includes('不可用'))).toBe(true);

      // 新增并保存 API 预设
      settings_ACU.apiPresets.push({ name: '新预设', apiMode: 'custom', apiConfig: { model: 'gpt-new' } });
      const saveResult = saveSettings_ACU();
      expect(saveResult.saved).toBe(true);
      expect(saveResult.storageType).toBe('tavern');
      expect(saveFn).toHaveBeenCalled();

      // 重新载入后新保存的预设仍在
      expect(() => loadSettings_ACU()).not.toThrow();
      expect(settings_ACU.apiPresets.map((p: any) => p.name)).toContain('新预设');
      expect(JSON.parse(ns[getProfileSettingsKey_ACU('')]).apiPresets.map((p: any) => p.name)).toContain('新预设');
    },
  );

  it('场景 1b：migratedLegacySingleStore 为 false 且酒馆无旧版键（IDB 失败）时，不误标已迁移且不删旧键', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: false,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        apiPresets: [{ name: '现有预设' }],
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
    });

    const idb = createFakeIdbController([
      [STORAGE_KEY_ALL_SETTINGS_ACU, JSON.stringify({ dataIsolationCode: '', legacyOnly: true })],
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU, VALID_TEMPLATE_B],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).not.toThrow();
    expect(globalMeta_ACU.migratedLegacySingleStore).toBe(false);
    expect(JSON.parse(ns[STORAGE_KEY_GLOBAL_META_ACU]).migratedLegacySingleStore).toBe(false);
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_ALL_SETTINGS_ACU)).toBe(false);
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_CUSTOM_TEMPLATE_ACU)).toBe(false);
  });

  it.each(['missing-global-meta', 'missing-profile-settings', 'tavern-disconnected'] as const)(
    '场景 2：%s 且 IndexedDB 失败时继续禁止写入、零写入且不产生默认配置',
    async (scenario) => {
      let ns: Record<string, any> | null = null;
      let saveFn = vi.fn();
      if (scenario === 'missing-global-meta') {
        ({ ns, saveFn } = setupTavernNamespace({
          [getProfileSettingsKey_ACU('')]: JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: 'P1' }] }),
          [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
        }));
      } else if (scenario === 'missing-profile-settings') {
        ({ ns, saveFn } = setupTavernNamespace({
          [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
            version: 1,
            activeIsolationCode: '',
            isolationCodeList: [],
            migratedLegacySingleStore: true,
          }),
          [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
        }));
      }
      const beforeNs = ns ? { ...ns } : null;

      const idb = createFakeIdbController([
        [STORAGE_KEY_GLOBAL_META_ACU, JSON.stringify({ version: 1, activeIsolationCode: '', migratedLegacySingleStore: true })],
        [getProfileSettingsKey_ACU(''), JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: 'IDB真实配置' }] })],
      ]);
      idb.mode = 'open-error';
      idb.errorName = 'UnknownError';
      idb.install();
      await initTavernSettingsBridge_ACU();
      await ensureConfigIdbCacheLoaded_ACU();

      let caught: any;
      try {
        loadSettings_ACU();
      } catch (e) {
        caught = e;
      }
      expect(caught).toMatchObject({
        code: 'CONFIG_STORAGE_READ_FAILED',
        reason: 'read_failed',
        causeName: 'UnknownError',
      });
      expect(caught.stage).toBeTruthy();
      expect(String(caught)).not.toContain('open-failed-secret-raw');

      const saveRes = saveSettings_ACU();
      expect(saveRes.saved).toBe(false);
      expect(saveFn).not.toHaveBeenCalled();
      if (ns) expect(ns).toEqual(beforeNs);
    },
  );

  it('场景 3a：酒馆缺当前模板且 IndexedDB 失败时，设置可保存，但六条全局模板写入路径全部阻止且不改当前聊天，恢复读取后原模板仍在', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        apiPresets: [{ name: '原API预设' }],
      }),
      // 酒馆有预设库，便于单独验证模板写入保护（即使预设库在酒馆中存在，可视化编辑器也不应报告全局模板保存成功）
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: JSON.stringify({
        version: 1,
        presets: {
          已有预设: { templateStr: VALID_TEMPLATE_B, updatedAt: 100 },
        },
      }),
    });

    const idb = createFakeIdbController([
      [getProfileTemplateKey_ACU(''), VALID_TEMPLATE_A],
    ]);
    idb.mode = 'cursor-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    // 1. 加载成功，暂用默认模板并标记模板读取失败，但普通设置可保存
    expect(() => loadSettings_ACU()).not.toThrow();
    expect(isProfileTemplateReadFailed_ACU('')).toBe(true);
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();

    settings_ACU.apiPresets.push({ name: '降级期保存的API预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    // 等待上述保存触发的降级期重试结束（此时 IDB 仍不可用），再验证各写入路径与后续恢复
    await (settingsServiceModule as any).retrySettingsLoadAfterIdbFailure_ACU('settle_degraded_save_retry');

    // 2. 路径一：排序自动补写不写回模板
    _set_TABLE_TEMPLATE_ACU(VALID_TEMPLATE_NO_ORDER);
    getTemplateSheetKeys_ACU();
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    expect(idb.data.get(getProfileTemplateKey_ACU(''))).toBe(VALID_TEMPLATE_A);

    // 3. 路径二：默认模板刷新（重新 loadSettings 不会覆盖模板）
    loadSettings_ACU();
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    expect(isProfileTemplateReadFailed_ACU('')).toBe(true);

    // 4. 路径三：应用全局模板被阻止，且不先修改当前聊天
    mockChatState.chat = [{ is_user: false, mes: 'hello', TavernDB_ACU_ScopedConfig: { version: 1 } }];
    const chatBeforeApply = JSON.stringify(mockChatState.chat);
    const applyRes = await applyTemplateSnapshotToScope_ACU(VALID_TEMPLATE_B, {
      scope: 'global',
      source: 'test_global_apply',
      presetName: '已有预设',
      save: true,
    });
    expect(applyRes && typeof applyRes === 'object' && 'saved' in applyRes ? applyRes.saved : applyRes).toBe(false);
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    expect(JSON.stringify(mockChatState.chat)).toBe(chatBeforeApply);
    expect(mockSaveChatToHost).not.toHaveBeenCalled();

    // 6. 路径五：恢复默认被阻止，设置与聊天均不变
    const settingsBeforeReset = JSON.stringify(settings_ACU.tableKeyOrder);
    const resetRes = await resetAllDefaults_ACU({
      restoreTemplateAndPrompts: true,
      clearTemplateSnapshots: true,
      clearPlotSnapshots: true,
      clearTableLocks: true,
      clearTableOrder: true,
    });
    expect(resetRes.success).toBe(false);
    expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    expect(JSON.stringify(mockChatState.chat)).toBe(chatBeforeApply);
    expect(JSON.stringify(settings_ACU.tableKeyOrder)).toBe(settingsBeforeReset);
    expect(mockSaveChatToHost).not.toHaveBeenCalled();

    // 7. 路径六：可视化编辑器保存全局模板被阻止且不报成功
    const origPrompt = (globalThis as any).prompt;
    const origConfirm = (globalThis as any).confirm;
    (globalThis as any).prompt = () => '编辑器新预设';
    (globalThis as any).confirm = () => true;
    try {
      mockVisState.tempData = JSON.parse(VALID_TEMPLATE_B);
      mockToastr.mockClear();
      await saveVisualizerTemplateChanges_ACU('global');
      expect(mockToastr).toHaveBeenCalledWith('error', expect.any(String));
      expect(mockToastr).not.toHaveBeenCalledWith('success', expect.any(String));
      expect(ns[getProfileTemplateKey_ACU('')]).toBeUndefined();
    } finally {
      (globalThis as any).prompt = origPrompt;
      (globalThis as any).confirm = origConfirm;
    }

    // 8. IndexedDB 恢复并重试后，原模板完整读回且降级期保存的 API 预设仍在
    idb.mode = 'ok';
    const retryFn = (settingsServiceModule as any).retrySettingsLoadAfterIdbFailure_ACU;
    expect(typeof retryFn).toBe('function');
    const retryRes = await retryFn('test_recover_template');
    expect(retryRes.recovered).toBe(true);
    expect(isProfileTemplateReadFailed_ACU('')).toBe(false);
    expect(TABLE_TEMPLATE_ACU).toContain('用户真实模板A');
    expect(settings_ACU.apiPresets.map((p: any) => p.name)).toContain('降级期保存的API预设');
  });

  it('场景 3b：酒馆有当前模板但缺模板预设库且 IndexedDB 失败时，禁止写入预设库；恢复读取后原预设仍在', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
      // 刻意不含 STORAGE_KEY_TEMPLATE_PRESETS_ACU
    });

    const originalPresetsJson = JSON.stringify({
      version: 1,
      presets: {
        老预设: { templateStr: VALID_TEMPLATE_A, updatedAt: 1 },
      },
    });
    const idb = createFakeIdbController([
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU, originalPresetsJson],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).not.toThrow();

    // 预设库写入路径均应阻止，不得当成空库覆写
    expect(upsertTemplatePreset_ACU('新预设', VALID_TEMPLATE_B)).toBe(false);
    expect(deleteTemplatePreset_ACU('老预设')).toBe(false);
    expect(ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU]).toBeUndefined();
    expect(idb.data.get(STORAGE_KEY_TEMPLATE_PRESETS_ACU)).toBe(originalPresetsJson);

    // 恢复读取后原预设仍在且可正常读写
    idb.mode = 'ok';
    const retryFn = (settingsServiceModule as any).retrySettingsLoadAfterIdbFailure_ACU;
    expect(typeof retryFn).toBe('function');
    await retryFn('test_recover_presets');
    expect(listTemplatePresetNames_ACU()).toEqual(['老预设']);
    expect(getTemplatePreset_ACU('老预设')?.templateStr).toBe(VALID_TEMPLATE_A);
    expect(upsertTemplatePreset_ACU('恢复后新预设', VALID_TEMPLATE_B)).toBe(true);
    expect(listTemplatePresetNames_ACU()).toEqual(['恢复后新预设', '老预设']);
  });

  it('场景 1c：酒馆已有部分旧版键而另一旧键因 IDB 失败读不到时，照常处理已有旧键，但不误标已迁移也不删旧键', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: false,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        apiPresets: [{ name: '现有预设' }],
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
      // 酒馆已有旧版单份设置键，但没有旧版自定义模板键（留在 IDB 中）
      [STORAGE_KEY_ALL_SETTINGS_ACU]: JSON.stringify({
        dataIsolationCode: '',
        dataIsolationHistory: ['legacy_hist_code'],
      }),
    });

    const idb = createFakeIdbController([
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU, VALID_TEMPLATE_B],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).not.toThrow();
    // 另一旧键因本地副本不可用而读不到时，绝不标为已迁移也不删除旧键，也不再导入旧隔离历史
    expect(globalMeta_ACU.isolationCodeList).toEqual([]);
    expect(globalMeta_ACU.migratedLegacySingleStore).toBe(false);
    expect(ns[STORAGE_KEY_ALL_SETTINGS_ACU]).toBeDefined();
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_ALL_SETTINGS_ACU)).toBe(false);
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_CUSTOM_TEMPLATE_ACU)).toBe(false);
  });

  it('场景 1d：旧版设置键因 IDB 失败读不到时，即使酒馆已有旧版模板且默认模板空白也不迁模板、不删旧键、不标已迁移', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: false,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        apiPresets: [{ name: '现有预设' }],
      }),
      // 酒馆中默认模板为纯空白字符串（视为缺失，不会在阶段 1 触发 IDB 读失败），
      // 旧版模板在酒馆中可见，而旧版设置键缺失且 IDB 失败导致 legacySettingsUnreadable=true
      [getProfileTemplateKey_ACU('')]: '   ',
      [STORAGE_KEY_CUSTOM_TEMPLATE_ACU]: VALID_TEMPLATE_B,
    });

    const idb = createFakeIdbController([
      [STORAGE_KEY_ALL_SETTINGS_ACU, JSON.stringify({ dataIsolationCode: 'old_tag', autoUpdateFrequency: 9 })],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).not.toThrow();
    expect(ns[getProfileTemplateKey_ACU('')]).toBe('   ');
    expect(ns[STORAGE_KEY_CUSTOM_TEMPLATE_ACU]).toBe(VALID_TEMPLATE_B);
    expect(globalMeta_ACU.migratedLegacySingleStore).toBe(false);
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_ALL_SETTINGS_ACU)).toBe(false);
    expect(configIdbDeletedKeys_ACU.has(STORAGE_KEY_CUSTOM_TEMPLATE_ACU)).toBe(false);
  });

  it('场景 3c：预设库内容损坏时，upsert/delete 均阻止写入且保留损坏原文不被空库覆盖', async () => {
    const corruptPresetsRaw = '{"version":1,"presets":"not-an-object"';
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({ dataIsolationCode: '' }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
      [STORAGE_KEY_TEMPLATE_PRESETS_ACU]: corruptPresetsRaw,
    });

    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    loadSettings_ACU();

    expect(upsertTemplatePreset_ACU('试图覆盖', VALID_TEMPLATE_B)).toBe(false);
    expect(deleteTemplatePreset_ACU('任意预设')).toBe(false);
    expect(ns[STORAGE_KEY_TEMPLATE_PRESETS_ACU]).toBe(corruptPresetsRaw);
  });

  it('场景 4：IndexedDB 先失败（含游标部分读取失败）后恢复，不刷新即可恢复保存、并发重试只打开一次、不覆盖重试期本地写入', async () => {
    const idb = createFakeIdbController([
      [STORAGE_KEY_GLOBAL_META_ACU, JSON.stringify({ version: 1, activeIsolationCode: '', migratedLegacySingleStore: true })],
      [getProfileSettingsKey_ACU(''), JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: 'IDB旧预设' }] })],
      [getProfileTemplateKey_ACU(''), VALID_TEMPLATE_A],
    ]);
    idb.mode = 'cursor-partial-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    // 游标中途失败后，部分读取的内容不得进入缓存
    expect(configIdbCache_ACU.size).toBe(0);
    expect(() => loadSettings_ACU()).toThrow();
    expect(saveSettings_ACU().saved).toBe(false);
    // 等待上述失败保存触发的那一次重试彻底结束（期间 IDB 仍失败，不产生无限轮询）
    const retrySettingsFn = (settingsServiceModule as any).retrySettingsLoadAfterIdbFailure_ACU;
    const retryIdbFn = (tavernStorageModule as any).retryConfigIdbCacheLoad_ACU;
    expect(typeof retryIdbFn).toBe('function');
    expect(typeof retrySettingsFn).toBe('function');
    const stillFailed = await retrySettingsFn('wait_failed_retry');
    expect(stillFailed.recovered).toBe(false);

    // 恢复 IDB，并并发发起多次重试：只应打开一次
    idb.mode = 'ok';
    const openCallsBeforeRetry = idb.openCalls;

    const [r1, r2, r3] = await Promise.all([
      retrySettingsFn('concurrent_1'),
      retrySettingsFn('concurrent_2'),
      retryIdbFn(),
    ]);
    expect(r1.recovered).toBe(true);
    expect(r2.recovered).toBe(true);
    expect(r3).toBe(true);
    expect(idb.openCalls - openCallsBeforeRetry).toBe(1);

    // 不刷新即可恢复保存
    settings_ACU.apiPresets.push({ name: '恢复后保存的预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    expect(getConfigStorage_ACU().getItem(getProfileSettingsKey_ACU(''))).toContain('恢复后保存的预设');
  });

  it('场景 4c：锁定状态下 IDB 恢复后，用户再次保存即可触发重试并在完成后恢复保存（无需刷新页面）', async () => {
    const idb = createFakeIdbController([
      [STORAGE_KEY_GLOBAL_META_ACU, JSON.stringify({ version: 1, activeIsolationCode: '', migratedLegacySingleStore: true })],
      [getProfileSettingsKey_ACU(''), JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: '原预设' }] })],
      [getProfileTemplateKey_ACU(''), VALID_TEMPLATE_A],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();
    expect(() => loadSettings_ACU()).toThrow();

    // 模拟 IDB 此时已恢复，用户点击保存触发单次重试并自动重载设置
    idb.mode = 'ok';
    expect(saveSettings_ACU().saved).toBe(false);
    // 等待由保存触发的单飞重试完成
    await (settingsServiceModule as any).retrySettingsLoadAfterIdbFailure_ACU('await_save_triggered_retry');

    settings_ACU.apiPresets.push({ name: '重试恢复后新预设' });
    expect(saveSettings_ACU().saved).toBe(true);
  });

  it('场景 4d：非 IndexedDB 的一次性读取失败被锁定后，再次保存可触发重试并在恢复后正常保存', async () => {
    const profileKey = getProfileSettingsKey_ACU('');
    let failOnce = true;
    const ns: Record<string, any> = {
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
    };
    let storedProfile = JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: '原预设' }] });
    Object.defineProperty(ns, profileKey, {
      enumerable: true,
      configurable: true,
      get() {
        if (failOnce) {
          failOnce = false;
          throw new Error('transient-host-getter-failure');
        }
        return storedProfile;
      },
      set(val: string) {
        storedProfile = val;
      },
    });
    const saveFn = vi.fn();
    mockTopLevelWindow[TAVERN_BRIDGE_GLOBAL_KEY_ACU] = {
      extension_settings: { __userscripts: { [TAVERN_SETTINGS_NAMESPACE_ACU]: ns } },
      saveSettingsDebounced: saveFn,
    };

    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    // 首次加载触发一次性非 IDB 读取异常 -> 锁定，IDB 本身未失败
    expect(() => loadSettings_ACU()).toThrow(expect.objectContaining({ reason: 'read_failed' }));
    expect(tavernStorageModule.isConfigIdbCacheLoadFailed_ACU()).toBe(false);

    // 再次保存：本次被门禁阻止，同时触发异步重试重载（此时一次性异常已消失）
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    expect(saveFn).not.toHaveBeenCalled();

    const retryResult = await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU('await_non_idb_retry');
    expect(retryResult.recovered).toBe(true);
    expect(settingsServiceModule.isSettingsReadLocked_ACU()).toBe(false);

    settings_ACU.apiPresets.push({ name: '恢复后保存的预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    expect(storedProfile).toContain('恢复后保存的预设');
  });

  it('场景 4e：内容损坏锁定时重试只重新读取且仍保持锁定与原文不变，原文修好后重试可恢复', async () => {
    const profileKey = getProfileSettingsKey_ACU('');
    const corruptRaw = '{"apiPresets": [broken';
    const { ns, saveFn } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [profileKey]: corruptRaw,
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
    });

    const idb = createFakeIdbController();
    idb.mode = 'ok';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).toThrow(expect.objectContaining({ reason: 'corrupt' }));

    // 原文仍损坏时点击保存触发重试：保持锁定、零写入、损坏原文不被改写
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    const stillCorrupt = await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU('retry_while_still_corrupt');
    expect(stillCorrupt.recovered).toBe(false);
    expect(stillCorrupt.error?.reason).toBe('corrupt');
    expect(settingsServiceModule.isSettingsReadLocked_ACU()).toBe(true);
    expect(ns[profileKey]).toBe(corruptRaw);
    expect(saveFn).not.toHaveBeenCalled();

    // 外部修好原文后，再次保存触发重试即可自动解锁并恢复保存
    ns[profileKey] = JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: '修复后的预设' }] });
    expect(saveSettings_ACU()).toMatchObject({ saved: false, code: 'storage_error' });
    const recovered = await settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU('retry_after_repair');
    expect(recovered.recovered).toBe(true);
    expect(settingsServiceModule.isSettingsReadLocked_ACU()).toBe(false);
    expect(settings_ACU.apiPresets.map((p: any) => p.name)).toContain('修复后的预设');

    settings_ACU.apiPresets.push({ name: '修复后新增预设' });
    expect(saveSettings_ACU().saved).toBe(true);
    expect(ns[profileKey]).toContain('修复后新增预设');
  });

  it('场景 4f：降级保存触发后台重试期间，用户未保存的内存设置修改不被副本恢复覆盖，再次保存后落盘；且模板隔离在恢复后解除并换回原模板', async () => {
    const profileKey = getProfileSettingsKey_ACU('');
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [profileKey]: JSON.stringify({
        dataIsolationCode: '',
        autoUpdateThreshold: 3,
        apiPresets: [{ name: '初始预设' }],
      }),
      // 酒馆缺当前模板，使模板进入 read_failed 隔离态
    });

    const idb = createFakeIdbController([
      [getProfileTemplateKey_ACU(''), VALID_TEMPLATE_A],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    // 降级加载：设置可保存，模板处于 read_failed 隔离态
    expect(() => loadSettings_ACU()).not.toThrow();
    expect(isProfileTemplateReadFailed_ACU('')).toBe(true);
    expect(TABLE_TEMPLATE_ACU).not.toContain('用户真实模板A');

    // 准备让 IDB 恢复，但挂起 open 请求以模拟“重试未完成”窗口
    idb.mode = 'ok';
    idb.deferOpen = true;

    // 用户先做一次降级保存（触发后台 save_while_idb_degraded 重试）
    settings_ACU.apiPresets.push({ name: '第一次降级保存' });
    expect(saveSettings_ACU().saved).toBe(true);

    // 重试尚未完成时，用户在内存中继续修改未保存的设置
    settings_ACU.autoUpdateThreshold = 77;
    settings_ACU.apiPresets.push({ name: '重试期间未保存的内存修改' });

    // 放行 IDB 恢复并等待后台重试结束
    const inFlightRetry = settingsServiceModule.retrySettingsLoadAfterIdbFailure_ACU('join_in_flight_degraded_retry');
    idb.releaseDeferredOpen();
    const retryRes = await inFlightRetry;
    expect(retryRes.recovered).toBe(true);

    // 验证 1：重试恢复后，内存中未保存的设置修改完整保留，没有被整份重载覆盖
    expect(settings_ACU.autoUpdateThreshold).toBe(77);
    expect(settings_ACU.apiPresets.map((p: any) => p.name)).toContain('重试期间未保存的内存修改');

    // 验证 2：模板 read_failed 隔离态已解除，且换回 IDB 中的用户原模板
    expect(isProfileTemplateReadFailed_ACU('')).toBe(false);
    expect(TABLE_TEMPLATE_ACU).toContain('用户真实模板A');

    // 验证 3：再次保存后，上述未保存的内存修改正确落盘
    expect(saveSettings_ACU().saved).toBe(true);
    const persisted = JSON.parse(ns[profileKey]);
    expect(persisted.autoUpdateThreshold).toBe(77);
    expect(persisted.apiPresets.map((p: any) => p.name)).toContain('重试期间未保存的内存修改');
  });

  it('场景 4b：重试期间的本地写入不会被 IDB 中的旧值覆盖', async () => {
    const { ns } = setupTavernNamespace({
      [STORAGE_KEY_GLOBAL_META_ACU]: JSON.stringify({
        version: 1,
        activeIsolationCode: '',
        isolationCodeList: [],
        migratedLegacySingleStore: true,
      }),
      [getProfileSettingsKey_ACU('')]: JSON.stringify({
        dataIsolationCode: '',
        apiPresets: [{ name: '酒馆较新预设' }],
      }),
      [getProfileTemplateKey_ACU('')]: VALID_TEMPLATE_A,
    });

    const idb = createFakeIdbController([
      [getProfileSettingsKey_ACU(''), JSON.stringify({ dataIsolationCode: '', apiPresets: [{ name: 'IDB过时旧值' }] })],
      [getProfileTemplateKey_ACU(''), VALID_TEMPLATE_A],
    ]);
    idb.mode = 'open-error';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    loadSettings_ACU();
    settings_ACU.apiPresets = [{ name: '最新本地写入' }];
    expect(saveSettings_ACU().saved).toBe(true);
    expect(ns[getProfileSettingsKey_ACU('')]).toContain('最新本地写入');

    idb.mode = 'ok';
    const retryIdbFn = (tavernStorageModule as any).retryConfigIdbCacheLoad_ACU;
    expect(typeof retryIdbFn).toBe('function');
    await retryIdbFn();

    expect(configIdbCache_ACU.get(getProfileSettingsKey_ACU(''))).toContain('最新本地写入');
    expect(configIdbCache_ACU.get(getProfileSettingsKey_ACU(''))).not.toContain('IDB过时旧值');
  });

  it('场景 5：设置不能写入时点恢复默认，设置和聊天（含内存）均不变且返回真实原因', async () => {
    const idb = createFakeIdbController();
    idb.mode = 'open-error';
    idb.errorName = 'UnknownError';
    idb.install();
    await initTavernSettingsBridge_ACU();
    await ensureConfigIdbCacheLoaded_ACU();

    expect(() => loadSettings_ACU()).toThrow();

    settings_ACU.tableKeyOrder = ['sheet_keep'];
    mockChatState.chat = [{
      is_user: false,
      mes: 'keep me',
      TavernDB_ACU_ScopedConfig: { version: 1, template: { '': { mode: 'chat_override' } } },
    }];
    const chatSnapshotBefore = JSON.stringify(mockChatState.chat);

    const outcome = await resetAllDefaults_ACU();
    expect(outcome.success).toBe(false);
    expect(settings_ACU.tableKeyOrder).toEqual(['sheet_keep']);
    expect(JSON.stringify(mockChatState.chat)).toBe(chatSnapshotBefore);
    expect(mockSaveChatToHost).not.toHaveBeenCalled();
    expect(outcome.failures[0]?.error).toContain('配置读取失败');
  });

  it('场景 6：用户提示区分「读取失败」与「内容损坏」，且错误不含配置原文或密钥', () => {
    const readFailedHint = resolveErrorTextHint(
      'ConfigStorageReadError_ACU: 配置读取失败，已停止覆盖写入，请重试或重新加载。（stage=idb_open, cause=InvalidStateError）',
      'CONFIG_STORAGE_READ_FAILED',
    );
    const corruptHint = resolveErrorTextHint(
      'ConfigStorageReadError_ACU: 配置读取发现损坏，已停止覆盖写入，请恢复原始配置后重新加载。（stage=config_parse, cause=SyntaxError）',
      'CONFIG_STORAGE_READ_FAILED',
    );
    expect(readFailedHint.id).toBe('config-storage-read-failed');
    expect(corruptHint.id).toBe('config-storage');
    expect(readFailedHint.summary).not.toBe(corruptHint.summary);
  });
});
